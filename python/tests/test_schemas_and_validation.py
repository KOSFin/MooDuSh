from __future__ import annotations

import json
import logging

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.main import create_app
from app.schemas import (
    ClientMeta,
    ContextModel,
    ExtensionEventIn,
    OpenEduV2AnswerIn,
    OpenEduV2AttemptIn,
    OpenEduV2QuestionIn,
    OpenEduV2QuestionQueryItem,
    OpenEduV2SolutionsQueryIn,
)


def _sample_client() -> dict:
    return {
        'platform': 'openedu',
        'extensionVersion': '3.1.1',
        'buildId': 'abc1234',
        'parserVersion': 'openedu-parser-v2.0.0',
        'clientId': 'client-1',
    }


def _sample_context() -> dict:
    return {
        'host': 'apps.openedu.ru',
        'path': '/learning/course/course-v1:urfu+PhysCult+fall_2026/block-v1:x',
        'fullUrl': 'https://apps.openedu.ru/learning/course/course-v1:urfu+PhysCult+fall_2026/block-v1:x',
        'title': 'Физическая культура',
        'testKey': 'test-physcult-1',
        'participantKey': 'part-1',
    }


@pytest.mark.parametrize('count', [93, 100, 162, 500, 1000])
def test_v2_query_item_accepts_large_answer_lists(count: int):
    answers = [f'Cell {i}: Option {i}' for i in range(count)]
    item = OpenEduV2QuestionQueryItem(
        questionKey='q_matrix',
        prompt='Сопоставьте элементы таблицы',
        answers=answers,
        questionType='matching_table',
    )
    assert len(item.answers) == count
    assert item.raw_answers_len == count


def test_v2_query_item_dedupes_and_soft_caps_over_1000():
    raw = ['dup'] * 50 + [f'item_{i}' for i in range(1200)]
    item = OpenEduV2QuestionQueryItem(
        questionKey='q_huge',
        prompt='Огромная таблица',
        answers=raw,
        questionType='drag_table',
    )
    assert len(item.answers) == 1000
    assert item.answers[0] == 'dup'
    assert item.raw_answers_len == 1250


@pytest.mark.parametrize('count', [93, 100, 162, 500, 782, 810, 1000])
def test_v2_attempt_question_accepts_up_to_1000_answers(count: int):
    answers = [
        OpenEduV2AnswerIn(
            answerKey=f'a_{i}',
            answerText=f'Row {i}: Val {i}',
            selected=(i == 0),
            correct=(i == 0),
        )
        for i in range(count)
    ]
    q = OpenEduV2QuestionIn(
        questionKey='q_table',
        prompt='Установите соответствие',
        questionType='matching_table',
        parseConfidence=0.95,
        answers=answers,
    )
    assert len(q.answers) == count


def test_v2_attempt_question_rejects_over_1000_answers():
    answers = [
        {'answerKey': f'a_{i}', 'answerText': f'Opt {i}'}
        for i in range(1001)
    ]
    with pytest.raises(ValidationError) as exc_info:
        OpenEduV2QuestionIn(
            questionKey='q_over_1000',
            prompt='Too many',
            questionType='matching_table',
            answers=answers,
        )
    assert any(err['type'] == 'too_long' for err in exc_info.value.errors())


def test_v2_solutions_query_payload_accepts_162_answers():
    payload = OpenEduV2SolutionsQueryIn(
        context=ContextModel(**_sample_context()),
        client=ClientMeta(**_sample_client()),
        questionKeys=['q_1'],
        questions=[
            OpenEduV2QuestionQueryItem(
                questionKey='q_1',
                prompt='Матричный вопрос',
                answers=[f'Pair {i}' for i in range(162)],
                questionType='matching_table',
            )
        ],
    )
    assert len(payload.questions[0].answers) == 162


def test_extension_event_validation():
    ok = ExtensionEventIn(
        eventName='popup_opened',
        extensionVersion='3.1.1',
        buildId='a2537cd8',
        channel='stable',
        platform='openedu',
        authMode='openedu-token',
    )
    assert ok.extensionVersion == '3.1.1'
    assert ok.channel == 'stable'

    normalized = ExtensionEventIn(
        eventName='extension_installed',
        extensionVersion='unknown',
        buildId='local-dev',
        channel='unexpected-channel',
    )
    assert normalized.channel == 'unknown'

    with pytest.raises(ValidationError):
        ExtensionEventIn(
            eventName='popup_opened',
            extensionVersion='evil;drop table',
            buildId='ok',
        )

    with pytest.raises(ValidationError):
        ExtensionEventIn(
            eventName='popup_opened',
            extensionVersion='3.1.1',
            buildId='bad/build id!',
        )


def test_validation_error_handler_logs_summary_and_records_metric(monkeypatch, caplog):
    from app import main as main_module
    from app.database import database

    recorded_metrics: list[tuple[str, int, str]] = []

    async def fake_record_error(endpoint: str, status_code: int, error_type: str = ''):
        recorded_metrics.append((endpoint, status_code, error_type))

    monkeypatch.setattr(database, 'record_api_error_metric', fake_record_error)

    test_app = create_app(app_env='development')
    client = TestClient(test_app)

    bad_payload = {
        'context': _sample_context(),
        'client': _sample_client(),
        'questions': [
            {
                'questionKey': 'q1',
                'prompt': 'Test',
                'questionType': 'matching_table',
                'answers': [{'answerKey': f'k{i}', 'answerText': f't{i}'} for i in range(1001)],
            }
        ],
    }

    with caplog.at_level(logging.WARNING, logger='moodush.api'):
        resp = client.post('/api/v2/openedu/attempts', json=bad_payload)

    assert resp.status_code == 422
    body = resp.json()
    assert 'detail' in body
    assert body['detail'][0]['type'] == 'too_long'

    assert recorded_metrics == [('/v2/openedu/attempts', 422, 'too_long')]

    assert any('request_validation_error' in rec.message for rec in caplog.records)
    log_obj = json.loads(
        [rec.message for rec in caplog.records if 'request_validation_error' in rec.message][0]
    )
    assert log_obj['path'] == '/api/v2/openedu/attempts'
    assert log_obj['errors'][0]['type'] == 'too_long'
    assert log_obj['errors'][0]['input_len'] == 1001
    assert 'questions.0.answers' in log_obj['errors'][0]['loc']
