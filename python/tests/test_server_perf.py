"""Regression cases for production stalls, interrupted uploads and write amplification."""
import os
from time import process_time
from unittest.mock import AsyncMock
from uuid import uuid4

import asyncpg
import pytest
from fastapi import HTTPException, Request
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app import bot
from app.database import Database, database, sanitize_question_prompt
from app.lms_v3_router import router
from app.lms_v3_schemas import Question
from app.main import create_app
from app.schemas import OpenEduV2QuestionIn, OpenEduV2QuestionQueryItem
from conftest import FakeConnection, FakePool


@pytest.mark.asyncio
async def test_disconnect_mid_lms_upload():
    route = next(r for r in router.routes if r.path.endswith('/query'))
    receive = AsyncMock(side_effect=[
        {'type': 'http.request', 'body': b'{', 'more_body': True},
        {'type': 'http.disconnect'},
    ])
    with pytest.raises(HTTPException) as error:
        await route.get_route_handler()(Request({'type': 'http'}, receive))
    assert error.value.status_code == 499


@pytest.mark.parametrize('path', ['/api/v2/openedu/attempts', '/v2/openedu/solutions/query'])
def test_limit_before_json(path):
    client = TestClient(create_app())
    assert client.post(path, content=iter([b' ' * (4 << 20), b'x'])).status_code == 413


def test_limits_for_legacy_and_cloze():
    for model in (OpenEduV2QuestionIn, OpenEduV2QuestionQueryItem):
        assert len(model(questionKey='q', prompt='я' * 13806).prompt) == 13806
        with pytest.raises(ValidationError):
            model(questionKey='q', prompt='a' * 16001)
    q = dict(qtype='multianswer', questionKey='q', fingerprint='a' * 64, segments=['я' * 16000])
    assert Question(**q).segments == q['segments']
    for extra in ({'segments': ['x' * 16001]}, {'options': ['x' * 4097]}, {'options': ['a'] * 129}):
        with pytest.raises(ValidationError):
            Question(**(q | extra))


def test_long_prompt_cpu_budget():
    started = process_time()
    assert sanitize_question_prompt('?' * 12000) == '?' * 12000
    assert sanitize_question_prompt(' ' * 12000 + 'x') == 'x'
    assert sanitize_question_prompt(r'\(' * 6000) == '(' * 6000
    assert process_time() - started < 0.5


@pytest.mark.asyncio
async def test_debounce_retry_expiry_and_version_reversion(monkeypatch):
    from types import SimpleNamespace
    now = 0
    monkeypatch.setattr('app.database.time', SimpleNamespace(monotonic=lambda: now))
    conn = FakeConnection()
    conn.is_in_transaction = lambda: False
    conn.execute = AsyncMock(side_effect=[TimeoutError(), 'UPDATE 0'] + ['UPDATE 1'] * 10)
    db = Database()
    db.pool = FakePool(conn)
    for _ in range(100):
        await db.touch_user_activity(1)
    assert conn.execute.await_count == 3
    for version in ['3.1.1'] * 100 + ['3.5.0', '3.1.1']:
        await db.update_user_client_meta(1, {'extensionVersion': version})
    assert conn.execute.await_count == 6
    now += 301
    await db.touch_user_activity(1)
    await db.update_user_client_meta(1, {'extensionVersion': '3.1.1'})
    assert conn.execute.await_count == 8


@pytest.mark.asyncio
async def test_telegram_proxy_reset(caplog):
    message = AsyncMock()
    message.answer.side_effect = ConnectionResetError('private')
    assert not await bot._safe_answer(message, 'private')
    assert 'ConnectionResetError' in caplog.text and 'private' not in caplog.text
    assert all(r.exc_info is None for r in caplog.records)


def test_failed_health_probe_does_not_query_metrics(monkeypatch):
    monkeypatch.setattr(database, 'check_health', AsyncMock(return_value=False))
    monkeypatch.setattr(database, 'record_api_error_metric', AsyncMock())
    assert TestClient(create_app()).get('/healthz').status_code == 503
    database.record_api_error_metric.assert_not_awaited()


@pytest.mark.skipif(not os.getenv('LMS_TEST_DSN'), reason='requires LMS_TEST_DSN')
@pytest.mark.asyncio
async def test_pg_indexes_batch_and_latest_correct_order():
    schema = 'test_perf_' + uuid4().hex
    db = Database()
    async with asyncpg.create_pool(os.environ['LMS_TEST_DSN'], min_size=1, max_size=4,
                                   server_settings={'search_path': schema}) as pool:
        db.pool = pool
        await pool.execute(f'CREATE SCHEMA {schema}')
        try:
            await db._init_schema()
            await db._init_schema()
            user = await db.create_user(1234, 'user', 'first')
            await db.update_user_client_meta(user['id'], {'extensionVersion': '3.5.0'})
            db._client_meta.clear()
            await db.get_user_by_token(user['api_token'])
            assert db._active_until[user['id']] > 0
            assert not db._pending_meta(user['id'], {'extensionVersion': '3.5.0'})
            assert db._pending_meta(user['id'], {'extensionVersion': '3.1.1'})
            names = {r[0] for r in await pool.fetch("""
                SELECT indexname FROM pg_indexes WHERE schemaname = current_schema()
            """)}
            assert {'idx_openedu_v2_attempts_fingerprint', 'idx_openedu_v2_participant_test_question_updated',
                    'idx_openedu_v2_questions_fingerprint', 'idx_openedu_v2_questions_course_fingerprint',
                    'idx_openedu_v2_questions_test_prompt_norm', 'idx_openedu_v2_questions_course_prompt_norm',
                    'idx_lms_questions_fp', 'idx_lms_questions_prompt'} <= names
            q = dict(prompt='Выберите правильный ответ', questionType='single_choice', isCorrect=True,
                     parseConfidence=0.9, answers=[dict(answerKey='a', answerText='Ответ', selected=True, correct=True)])
            payload = dict(context=dict(host='h', testKey='t', path='/', participantKey='p'), completed=True,
                           questions=[dict(q, questionKey=k) for k in ('b', 'a', 'a')])
            assert (await db.upsert_openedu_v2_attempt(payload))['accepted'] == 3
            assert (await db.upsert_openedu_v2_attempt(payload))['duplicate'] == 1
            assert await pool.fetchval('SELECT sum(verified_count) FROM openedu_v2_answers') == 2
            await pool.execute("""INSERT INTO openedu_v2_participant_question_state
                (test_key, participant_key, question_key, is_correct, verified_answer_keys)
                VALUES ('t','p2','a',false,'{other}'), ('t','p3','a',true,'{}')""")
            stats = await db.query_openedu_v2_stats('t', ['a', 'b'])
            assert stats['a']['verifiedAnswers'][0]['orderIndex'] == 0
            async with pool.acquire() as conn:
                _, orders = await db._fetch_v2_stats_for_pairs(conn, [('t','a')])
                assert orders == {('t','a'): {'a': 0}}
        finally:
            await pool.execute(f'DROP SCHEMA {schema} CASCADE')


@pytest.mark.asyncio
async def test_partial_lms_meta_preserves_openedu_fields():
    db = Database()
    conn = FakeConnection()
    conn.is_in_transaction = lambda: False
    conn.execute = AsyncMock(return_value='UPDATE 1')
    full = dict(buildId='build', platform='openedu', clientId='desktop', extensionVersion='3.5.0')
    await db._touch_user_client_meta(conn, 1, full)
    await db._touch_user_client_meta(conn, 1, dict(extensionVersion='3.5.1', parserVersion='2'))
    assert not db._pending_meta(1, dict(full, extensionVersion='3.5.1', parserVersion='2'))
    assert conn.execute.await_count == 2


def test_openedu_timeout_retry_after():
    from fastapi import APIRouter, FastAPI
    from app.main import OpenEduDataRoute

    app = FastAPI()
    routes = APIRouter(route_class=OpenEduDataRoute)

    @routes.post('/busy')
    async def busy():
        raise TimeoutError()

    app.include_router(routes)
    response = TestClient(app).post('/busy')
    assert response.status_code == 503 and response.headers['retry-after'] == '2'
