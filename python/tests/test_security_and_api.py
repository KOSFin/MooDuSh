from __future__ import annotations

import asyncio
import logging
import time
from pathlib import Path
from types import SimpleNamespace

import httpx
import pytest
from aiogram.exceptions import TelegramForbiddenError
from aiogram.methods import SendMessage
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app import admin, bot, security, telegram
from app.config import settings
from app.database import Database
from app.main import create_app, is_version_outdated
from conftest import FakeConnection, FakePool


def _make_request(client_host: str, headers: dict[str, str] | None = None):
    hdrs = {k.lower(): v for k, v in (headers or {}).items()}
    return SimpleNamespace(
        client=SimpleNamespace(host=client_host),
        headers=hdrs,
        state=SimpleNamespace(),
    )


@pytest.mark.parametrize(
    ('current', 'target', 'expected'),
    [
        ('3.1.1', '2.9.6', False),
        ('2.9.6', '3.1.1', True),
        ('3.1.1', '3.1.1', False),
        ('3.1.0-beta.1', '3.1.0', True),
        ('3.1.0', '3.1.0-beta.1', False),
        ('3.10.0', '3.2.0', False),
        ('3.2.0', '3.10.0', True),
        ('v3.1.1', '3.1.1', False),
    ],
)
def test_semver_comparison(current: str, target: str, expected: bool):
    assert is_version_outdated(current, target) is expected


def test_v2_update_endpoint_semver(monkeypatch):
    monkeypatch.setattr(settings, 'extension_project_version', '2.9.6')
    monkeypatch.setattr(settings, 'extension_latest_version', '2.9.6')
    monkeypatch.setattr(settings, 'extension_required_version', '')

    client = TestClient(create_app(app_env='development'))
    r_newer = client.get('/api/v2/update?version=3.1.1')
    assert r_newer.status_code == 200
    assert r_newer.json()['updateRequired'] is False

    r_older = client.get('/api/v2/update?version=2.9.5')
    assert r_older.status_code == 200
    assert r_older.json()['updateRequired'] is True


def test_healthz_checks_db_and_returns_503_when_down(monkeypatch):
    from app.database import database

    client = TestClient(create_app(app_env='development'))

    async def ok_health(timeout: float = 2.0):
        return True

    monkeypatch.setattr(database, 'check_health', ok_health)
    r_ok = client.get('/healthz')
    assert r_ok.status_code == 200
    assert r_ok.json()['status'] == 'ok'
    assert r_ok.json()['database'] == 'ok'

    async def bad_health(timeout: float = 2.0):
        return False

    monkeypatch.setattr(database, 'check_health', bad_health)
    r_bad = client.get('/healthz')
    assert r_bad.status_code == 503
    assert r_bad.json()['status'] == 'degraded'
    assert r_bad.json()['database'] == 'unavailable'


def test_docs_disabled_in_production_and_enabled_in_dev():
    prod_client = TestClient(create_app(app_env='production'))
    assert prod_client.get('/docs').status_code == 404
    assert prod_client.get('/redoc').status_code == 404
    assert prod_client.get('/openapi.json').status_code == 404

    dev_client = TestClient(create_app(app_env='development'))
    assert dev_client.get('/openapi.json').status_code == 200


def test_get_client_ip_proxy_vs_spoofed_xff():
    # Direct public peer cannot spoof X-Forwarded-For
    req_public = _make_request('203.0.113.10', {'X-Forwarded-For': '8.8.8.8'})
    assert security.get_client_ip(req_public) == '203.0.113.10'
    assert admin._client_key(req_public) == '203.0.113.10'

    # Behind private proxies (Traefik 10.0.1.27 or Docker 172.18.0.2), rightmost non-private IP wins
    # so a client-spoofed prefix (8.8.8.8) cannot bypass throttling.
    for proxy_peer in ('10.0.1.27', '172.18.0.2'):
        req_proxy = _make_request(proxy_peer, {'X-Forwarded-For': '8.8.8.8, 1.1.1.1'})
        assert security.get_client_ip(req_proxy) == '1.1.1.1'
        assert admin._client_key(req_proxy) == '1.1.1.1'


def test_dockerfile_disables_wildcard_uvicorn_proxy_headers():
    dockerfile_path = Path(__file__).resolve().parents[1] / 'Dockerfile'
    content = dockerfile_path.read_text(encoding='utf-8')
    assert '--forwarded-allow-ips' not in content
    assert '"--proxy-headers"' not in content
    assert '--no-proxy-headers' in content


@pytest.mark.asyncio
async def test_spoofed_xff_prefix_cannot_bypass_throttling_via_real_asgi_scope(monkeypatch):
    from fastapi import Request

    monkeypatch.setattr(settings, 'extension_events_rate_limit_per_minute', 2)

    def _asgi_request(peer_ip: str, xff: str) -> Request:
        scope = {
            'type': 'http',
            'method': 'POST',
            'path': '/api/v2/extension/events',
            'headers': [(b'x-forwarded-for', xff.encode('latin-1'))],
            'client': (peer_ip, 51234),
            'scheme': 'http',
            'server': ('localhost', 8000),
            'query_string': b'',
        }
        return Request(scope)

    # Rotate spoofed leftmost prefix while real client IP (1.1.1.1) stays behind proxy 172.18.0.2
    security.enforce_ip_rate_limit(_asgi_request('172.18.0.2', '8.8.8.8, 1.1.1.1'), 'extension_events', 2)
    security.enforce_ip_rate_limit(_asgi_request('172.18.0.2', '9.9.9.9, 1.1.1.1'), 'extension_events', 2)
    with pytest.raises(HTTPException) as exc_info:
        security.enforce_ip_rate_limit(_asgi_request('172.18.0.2', '4.2.2.1, 1.1.1.1'), 'extension_events', 2)
    assert exc_info.value.status_code == 429

    # Same protection for admin login rate-limit
    for idx in range(admin.LOGIN_MAX_ATTEMPTS):
        admin._record_failed_login(_asgi_request('10.0.1.27', f'8.8.8.{idx + 1}, 1.1.1.1'))
    assert admin._login_limited(_asgi_request('10.0.1.27', '9.9.9.9, 1.1.1.1')) is True


@pytest.mark.asyncio
async def test_healthcheck_times_out_when_pool_acquire_hangs():
    from contextlib import asynccontextmanager

    class StalledPool:
        @asynccontextmanager
        async def acquire(self):
            await asyncio.sleep(5.0)
            yield None

    db = Database()
    db.pool = StalledPool()

    started = time.monotonic()
    ok = await db.check_health(timeout=0.05)
    elapsed = time.monotonic() - started
    assert ok is False
    assert elapsed < 0.5


@pytest.mark.asyncio
async def test_telegram_http_client_supports_http_and_socks5_proxies(monkeypatch):
    await telegram.close_telegram_http_client()
    try:
        for proxy_url in ('http://127.0.0.1:8080', 'socks5://127.0.0.1:1080'):
            monkeypatch.setattr(settings, 'telegram_proxy_url', proxy_url)
            client = await telegram._get_http_client()
            assert isinstance(client, httpx.AsyncClient)
            assert not client.is_closed
    finally:
        await telegram.close_telegram_http_client()


@pytest.mark.asyncio
async def test_rate_limit_separates_users_behind_same_proxy_and_cleans_ttl(monkeypatch):
    monkeypatch.setattr(settings, 'v2_rate_limit_per_minute', 10)
    monkeypatch.setattr(settings, 'api_bearer_token', 'master-secret')
    monkeypatch.setattr(settings, 'app_env', 'production')

    users = {
        'tok-1': {'id': 101},
        'tok-2': {'id': 202},
    }

    class FakeAuthDB:
        async def get_user_by_token(self, tok: str):
            return users.get(tok)

        async def touch_user_activity(self, uid: int):
            return None

    security.set_database_ref(FakeAuthDB())

    # User 1 exhausts their 10 req/min limit behind shared proxy IP
    for _ in range(10):
        req1 = _make_request('10.0.1.27', {'X-Forwarded-For': '198.51.100.5'})
        uid = await security.require_api_token(req1, authorization='Bearer tok-1', x_api_token=None)
        assert uid == 101

    with pytest.raises(HTTPException) as exc_info:
        req1 = _make_request('10.0.1.27', {'X-Forwarded-For': '198.51.100.5'})
        await security.require_api_token(req1, authorization='Bearer tok-1', x_api_token=None)
    assert exc_info.value.status_code == 429

    # User 2 behind the SAME NAT/proxy IP is completely unaffected!
    req2 = _make_request('10.0.1.27', {'X-Forwarded-For': '198.51.100.5'})
    uid2 = await security.require_api_token(req2, authorization='Bearer tok-2', x_api_token=None)
    assert uid2 == 202

    # Master token works via constant-time compare_digest
    req_m = _make_request('10.0.1.27', {'X-Forwarded-For': '198.51.100.9'})
    assert await security.require_api_token(req_m, authorization='Bearer master-secret', x_api_token=None) is None
    assert req_m.state.auth_token_type == 'master'

    # TTL cleanup evicts expired buckets
    future = time.monotonic() + 120
    removed = security.cleanup_rate_buckets(now=future)
    assert removed >= 3
    assert len(security._rate_buckets) == 0


def test_admin_login_attempts_ttl_cleanup():
    req = _make_request('203.0.113.55')
    admin._record_failed_login(req)
    assert '203.0.113.55' in admin._login_attempts
    removed = admin.cleanup_login_attempts(now=time.monotonic() + admin.LOGIN_WINDOW_SECONDS + 10)
    assert removed == 1
    assert len(admin._login_attempts) == 0


def test_extension_events_rate_limited(monkeypatch):
    from app.database import database

    monkeypatch.setattr(settings, 'extension_events_rate_limit_per_minute', 3)
    recorded = []

    async def fake_record(data: dict):
        recorded.append(data)

    monkeypatch.setattr(database, 'record_extension_event', fake_record)

    client = TestClient(create_app(app_env='development'))
    payload = {
        'eventName': 'popup_opened',
        'extensionVersion': '3.1.1',
        'buildId': 'abc123',
        'channel': 'stable',
        'platform': 'openedu',
        'authMode': 'openedu-token',
    }
    for _ in range(3):
        assert client.post('/api/v2/extension/events', json=payload).status_code == 200
    assert client.post('/api/v2/extension/events', json=payload).status_code == 429
    assert len(recorded) == 3


@pytest.mark.asyncio
async def test_create_user_uses_on_conflict_and_init_schema_is_non_blocking(monkeypatch):
    conn = FakeConnection()
    db = Database()
    db.pool = FakePool(conn)

    # create_user uses ON CONFLICT (telegram_id) DO UPDATE ... RETURNING *
    await db.create_user(123456, 'alice', 'Alice')
    assert len(conn.fetchrowed) == 1
    sql = conn.fetchrowed[0][0]
    assert 'ON CONFLICT (telegram_id)' in sql
    assert 'DO UPDATE SET' in sql
    assert 'RETURNING *' in sql

    # _init_schema creates required indexes & tables and does NOT call repair_openedu_data synchronously
    repair_called = False

    async def fail_if_called():
        nonlocal repair_called
        repair_called = True
        raise AssertionError('repair_openedu_data must not run synchronously in _init_schema')

    monkeypatch.setattr(db, 'repair_openedu_data', fail_if_called)
    await db._init_schema()
    assert repair_called is False

    all_ddl = '\n'.join(s for s, _ in conn.executed)
    for expected in (
        'openedu_v2_query_metrics_daily',
        'user_daily_activity',
        'api_error_metrics_daily',
        'openedu_v2_unknown_tasks',
        'openedu_runtime_rules',
        'openedu_v2_apply_metrics_daily',
        'idx_openedu_v2_parse_reports_course_created',
        'idx_openedu_v2_parse_reports_created',
        'idx_openedu_v2_parse_reports_reason',
        'idx_openedu_participant_state_user_id',
        'idx_users_last_active_at',
        'idx_client_logs_created_at',
        'idx_openedu_v2_participant_test_question_updated',
        'idx_openedu_v2_unknown_tasks_last_seen',
        'idx_openedu_v2_unknown_tasks_status',
        'idx_openedu_v2_unknown_tasks_reason',
        'idx_openedu_v2_unknown_tasks_course_id',
        'idx_openedu_v2_apply_metrics_date',
    ):
        assert expected in all_ddl

    # cleanup_old_records executes retention deletes (and only deletes ignored unknown tasks > 60d)
    conn.executed.clear()
    removed = await db.cleanup_old_records()
    assert set(removed.keys()) == {'client_logs', 'parse_reports', 'unknown_tasks_ignored'}
    assert any('DELETE FROM client_logs' in s for s, _ in conn.executed)
    assert any('DELETE FROM openedu_v2_parse_reports' in s for s, _ in conn.executed)
    unknown_deletes = [s for s, _ in conn.executed if 'DELETE FROM openedu_v2_unknown_tasks' in s]
    assert len(unknown_deletes) == 1
    assert "status = 'ignored'" in unknown_deletes[0]
    assert "INTERVAL '60 days'" in unknown_deletes[0]


@pytest.mark.asyncio
async def test_telegram_reuses_client_redacts_v1_dedupes_tracks_tasks_and_logs_errors(monkeypatch, caplog):
    monkeypatch.setattr(settings, 'telegram_bot_token', '123:test')
    monkeypatch.setattr(settings, 'telegram_chat_id', '-100123')
    monkeypatch.setattr(settings, 'telegram_topic_id', 0)

    posted: list[dict] = []

    class FakeResponse:
        def __init__(self, status_code: int = 200, text: str = 'ok'):
            self.status_code = status_code
            self.text = text

    class FakeHttpClient:
        is_closed = False

        async def post(self, url: str, json: dict):
            posted.append({'url': url, 'json': json})
            if len(posted) == 2:
                return FakeResponse(status_code=500, text='bad gateway')
            return FakeResponse(status_code=200)

        async def aclose(self):
            self.is_closed = True

    fake_client = FakeHttpClient()
    monkeypatch.setattr(telegram, '_http_client', fake_client)
    monkeypatch.setattr(telegram, '_http_client_proxy', settings.telegram_proxy_url or None)

    # V1 forward redacts secrets and dedupes duplicates
    await telegram.forward_log_to_telegram(
        'openedu_error',
        {'error': 'fail', 'authorization': 'Bearer super_secret_tok'},
        {'scope': 'content', 'url': 'https://openedu.ru'},
    )
    await telegram.forward_log_to_telegram(
        'openedu_error',
        {'error': 'fail', 'authorization': 'Bearer super_secret_tok'},
        {'scope': 'content', 'url': 'https://openedu.ru'},
    )
    assert len(posted) == 1
    assert 'super_secret_tok' not in posted[0]['json']['text']
    assert '<redacted>' in posted[0]['json']['text']

    # Non-2xx response logs warning instead of silently ignoring
    with caplog.at_level(logging.WARNING, logger='app.telegram'):
        await telegram.forward_log_to_telegram(
            'openedu_error_2',
            {'error': 'other'},
            {'scope': 'content'},
        )
    assert any('Telegram forward failed' in rec.message for rec in caplog.records)

    # Background task set tracks and discards completed tasks
    task = telegram.spawn_forward('non_error_event', {}, {})
    assert task in telegram._background_tasks
    await task
    await asyncio.sleep(0)
    assert task not in telegram._background_tasks

    # Forward cache TTL cleanup works
    removed = telegram.cleanup_forward_cache(now=time.monotonic() + 120, ttl=60)
    assert removed >= 2
    assert len(telegram._forward_cache) == 0


@pytest.mark.asyncio
async def test_bot_handles_forbidden_error_and_stats_shows_v2():
    sent_messages: list[str] = []

    class FakeMessage:
        def __init__(self, fail_forbidden: bool = False):
            self.from_user = SimpleNamespace(id=555, username='tester', first_name='Test')
            self._fail_forbidden = fail_forbidden

        async def answer(self, text: str, **kwargs):
            if self._fail_forbidden:
                raise TelegramForbiddenError(
                    method=SendMessage(chat_id=555, text=text),
                    message='Forbidden: bot was blocked by the user',
                )
            sent_messages.append(text)

    class FakeBotDB:
        async def get_user_stats(self, telegram_id: int):
            return {
                'courses': 3,
                'tests': 12,
                'questions': 140,
                'completions': 120,
                'attempts': 45,
                'source': 'v2',
            }

    bot._set_db(FakeBotDB())

    # Normal /stats includes V2 metrics (courses, tests, questions, completions, attempts)
    await bot.cmd_stats(FakeMessage(fail_forbidden=False))
    assert len(sent_messages) == 1
    assert 'Курсов: <b>3</b>' in sent_messages[0]
    assert 'Попыток: <b>45</b>' in sent_messages[0]

    # TelegramForbiddenError is swallowed cleanly without raising
    await bot.cmd_stats(FakeMessage(fail_forbidden=True))
