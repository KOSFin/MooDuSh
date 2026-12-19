from __future__ import annotations

from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient

from app.config import settings
from app.database import Database, database
from app.main import create_app
from app.security import ADMIN_COOKIE, create_admin_cookie_value
from conftest import FakeConnection, FakePool


def _admin_cookies() -> dict[str, str]:
    return {ADMIN_COOKIE: create_admin_cookie_value()}


def test_admin_metrics_route_requires_auth_and_returns_structured_json(monkeypatch):
    async def fake_get_metrics():
        return {
            'hit_rate_daily': [
                {
                    'metric_date': '2026-12-10',
                    'queries_total': 100,
                    'verified_hits': 75,
                    'fallback_hits': 15,
                    'incorrect_only_hits': 2,
                    'misses': 8,
                    'max_answers_len': 162,
                    'verified_hit_rate': 0.75,
                    'coverage_rate': 0.90,
                }
            ],
            'hit_rate_by_course': [],
            'hit_rate_by_question_type': [],
            'api_errors': {'totals_by_status': {'422': 12, '429': 4}, 'items': []},
            'quarantine_reasons': [{'reason': 'low_confidence', 'reports_count': 10}],
            'dau_wau_daily': [{'activity_date': '2026-12-10', 'dau': 143, 'wau': 386}],
            'contradictions': {'contradictory_answers': 5, 'contradictory_questions': 4, 'top_items': []},
        }

    monkeypatch.setattr(database, 'get_admin_metrics', fake_get_metrics)
    client = TestClient(create_app(app_env='development'))

    # Unauthorized without cookie
    assert client.get('/admin/metrics').status_code == 401

    auth_client = TestClient(create_app(app_env='development'), cookies=_admin_cookies())
    resp = auth_client.get('/admin/metrics')
    assert resp.status_code == 200
    data = resp.json()
    assert data['hit_rate_daily'][0]['verified_hit_rate'] == 0.75
    assert data['hit_rate_daily'][0]['max_answers_len'] == 162
    assert data['api_errors']['totals_by_status']['422'] == 12
    assert data['dau_wau_daily'][0]['dau'] == 143
    assert data['contradictions']['contradictory_answers'] == 5


def test_admin_logs_route_renders_filters_and_requires_auth(monkeypatch):
    captured_filters = {}

    async def fake_logs_page(**kwargs):
        captured_filters.update(kwargs)
        now = datetime.now(timezone.utc)
        return {
            'tab': kwargs.get('tab', 'all'),
            'kind': kwargs.get('kind', ''),
            'status_filter': kwargs.get('status_filter', ''),
            'reason': kwargs.get('reason', ''),
            'client_logs': [
                {
                    'id': 1,
                    'user_id': 7,
                    'kind': 'openedu_backend_error',
                    'severity': 'error',
                    'platform': 'openedu',
                    'extension_version': '3.1.1',
                    'build_id': 'abc',
                    'parser_version': 'openedu-parser-v2.0.0',
                    'scope': 'content',
                    'url': 'https://apps.openedu.ru/course/1',
                    'http_status': '422',
                    'api_path': '/v2/openedu/solutions/query',
                    'summary': 'too_long',
                    'created_at': now,
                    'telegram_username': 'student1',
                    'telegram_id': 12345,
                }
            ],
            'client_logs_total': 1,
            'parse_reports': [
                {
                    'id': 2,
                    'test_key': 't1',
                    'question_key': 'q1',
                    'course_id': 'urfu+ITS+fall_2026',
                    'vertical_id': 'v1',
                    'reason': 'low_confidence',
                    'prompt_preview': 'Preview text',
                    'question_type': 'matching_table',
                    'parser_version': 'openedu-parser-v2.0.0',
                    'parser_source': 'live_dom',
                    'parse_confidence': 0.35,
                    'created_at': now,
                }
            ],
            'parse_reports_total': 1,
            'available_kinds': ['openedu_backend_error'],
            'available_reasons': ['low_confidence'],
        }

    monkeypatch.setattr(database, 'get_admin_logs_page', fake_logs_page)
    client = TestClient(create_app(app_env='development'))

    # Redirects to login without cookie
    unauth = client.get('/admin/logs', follow_redirects=False)
    assert unauth.status_code == 303
    assert unauth.headers['location'] == '/admin/login'

    auth_client = TestClient(create_app(app_env='development'), cookies=_admin_cookies())
    resp = auth_client.get(
        '/admin/logs?tab=all&kind=openedu_backend_error&status=422&reason=low_confidence',
    )
    assert resp.status_code == 200
    assert 'openedu_backend_error' in resp.text
    assert 'low_confidence' in resp.text
    assert captured_filters['kind'] == 'openedu_backend_error'
    assert captured_filters['status_filter'] == '422'
    assert captured_filters['reason'] == 'low_confidence'


def test_admin_overview_and_data_expose_v2_metrics(monkeypatch):
    now = datetime.now(timezone.utc)

    async def fake_overview():
        return {
            'counters': {
                'users_count': 702,
                'active_users_24h': 143,
                'active_users_7d': 386,
                'tests_count': 129,
                'questions_count': 5697,
                'attempts_count': 7519,
                'attempts_24h': 0,
                'verified_answers_count': 27556,
                'incorrect_answers_count': 140,
                'fallback_answers_count': 42532,
                'v2_courses_count': 93,
                'v2_tests_count': 2119,
                'v2_questions_count': 39027,
                'v2_attempts_count': 149253,
                'v2_attempts_24h': 1850,
                'v2_attempts_7d': 12400,
                'v2_verified_answers_count': 91000,
                'v2_incorrect_answers_count': 1200,
                'v2_fallback_answers_count': 110000,
                'v2_parse_reports_count': 13864,
                'extension_installs_count': 1176,
                'anonymous_extension_installs_count': 1166,
                'moodle_only_count': 511,
                'popup_opens_today': 117,
            },
            'top_v2_courses': [
                {
                    'course_id': 'urfu+ITS+fall_2026',
                    'host': 'apps.openedu.ru',
                    'title': 'ITS',
                    'question_count': 1251,
                    'completed_count': 900,
                    'attempts_count': 22461,
                    'updated_at': now,
                }
            ],
            'top_v2_tests': [],
            'latest_v2_attempts': [],
            'top_tests': [],
            'latest_users': [],
            'latest_attempts': [],
        }

    monkeypatch.setattr(database, 'get_admin_overview', fake_overview)
    client = TestClient(create_app(app_env='development'), cookies=_admin_cookies())

    json_resp = client.get('/admin/data')
    assert json_resp.status_code == 200
    counters = json_resp.json()['counters']
    assert counters['v2_attempts_24h'] == 1850
    assert counters['v2_attempts_7d'] == 12400
    assert counters['v2_verified_answers_count'] == 91000

    html_resp = client.get('/admin')
    assert html_resp.status_code == 200
    assert 'Попытки OpenEdu за 24 ч' in html_resp.text
    assert '1850' in html_resp.text
    assert 'urfu+ITS+fall_2026' in html_resp.text


@pytest.mark.asyncio
async def test_admin_users_page_avoids_lateral_client_logs_scan_and_uses_v2():
    conn = FakeConnection()
    db = Database()
    db.pool = FakePool(conn)

    await db.get_admin_users_page(search='', limit=50, offset=0)
    assert len(conn.fetched) == 1
    sql = conn.fetched[0][0]
    assert 'WITH page_users AS' in sql
    assert 'openedu_v2_participant_question_state' in sql
    assert 'openedu_v2_attempts' in sql
    assert 'LATERAL' not in sql
    assert 'client_logs' not in sql
    assert 'openedu_participant_question_state' not in sql


@pytest.mark.asyncio
async def test_record_v2_query_metrics_tracks_hit_rate_and_user_activity():
    conn = FakeConnection()
    db = Database()
    db.pool = FakePool(conn)

    questions = [
        {'questionKey': 'q1', 'questionType': 'single_choice', 'rawAnswersLen': 4, 'course': {'courseId': 'c1'}},
        {'questionKey': 'q2', 'questionType': 'single_choice', 'rawAnswersLen': 5, 'course': {'courseId': 'c1'}},
        {'questionKey': 'q3', 'questionType': 'single_choice', 'rawAnswersLen': 3, 'course': {'courseId': 'c1'}},
        {'questionKey': 'q4', 'questionType': 'matching_table', 'rawAnswersLen': 162, 'course': {'courseId': 'c1'}},
    ]
    stats = {
        'q1': {'verifiedAnswers': [{'answerKey': 'a1', 'count': 5}], 'fallbackAnswers': [], 'incorrectAnswers': []},
        'q2': {'verifiedAnswers': [], 'fallbackAnswers': [{'answerKey': 'a2', 'count': 2}], 'incorrectAnswers': []},
        'q3': {'verifiedAnswers': [], 'fallbackAnswers': [], 'incorrectAnswers': [{'answerKey': 'a3', 'count': 1}]},
        'q4': {'verifiedAnswers': [], 'fallbackAnswers': [], 'incorrectAnswers': []},
    }

    await db.record_v2_query_metrics('t1', questions, stats, user_id=99)

    metric_inserts = [
        args
        for sql, args in conn.executed
        if 'INSERT INTO openedu_v2_query_metrics_daily' in sql
    ]
    by_type = {(args[0], args[1]): args[2:] for args in metric_inserts}
    # (queries_total, verified_hits, fallback_hits, incorrect_only_hits, misses, max_answers_len)
    assert by_type[('c1', 'single_choice')] == (3, 1, 1, 1, 0, 5)
    assert by_type[('c1', 'matching_table')] == (1, 0, 0, 0, 1, 162)

    activity_inserts = [
        args
        for sql, args in conn.executed
        if 'INSERT INTO user_daily_activity' in sql
    ]
    assert activity_inserts == [(99,)]


def test_v2_solutions_query_api_handles_162_answers_and_records_metrics(monkeypatch):
    from app import security

    monkeypatch.setattr(settings, 'api_bearer_token', '')
    monkeypatch.setattr(settings, 'api_token', '')
    monkeypatch.setattr(settings, 'app_env', 'development')
    security.set_database_ref(None)

    recorded_calls = []

    async def fake_touch_meta(uid, client_meta):
        return None

    async def fake_query_stats(test_key, question_keys, questions=None):
        assert questions is not None
        assert len(questions[0]['answers']) == 162
        return {
            'q_matrix': {
                'completedCount': 5,
                'verifiedAnswers': [{'answerKey': 'a1', 'answerText': 'Cell 1: Opt 1', 'count': 5}],
                'incorrectAnswers': [],
                'fallbackAnswers': [],
                'matchSource': 'exact',
            }
        }

    async def fake_record_metrics(test_key, questions, stats, user_id=None):
        recorded_calls.append((test_key, len(questions), questions[0]['rawAnswersLen'], stats))

    monkeypatch.setattr(database, 'update_user_client_meta', fake_touch_meta)
    monkeypatch.setattr(database, 'query_openedu_v2_stats', fake_query_stats)
    monkeypatch.setattr(database, 'record_v2_query_metrics', fake_record_metrics)

    client = TestClient(create_app(app_env='development'))
    resp = client.post(
        '/api/v2/openedu/solutions/query',
        json={
            'context': {
                'host': 'apps.openedu.ru',
                'path': '/course/physcult',
                'fullUrl': 'https://apps.openedu.ru/course/physcult',
                'title': 'Физическая культура',
                'testKey': 't_physcult',
                'participantKey': 'p1',
            },
            'client': {
                'platform': 'openedu',
                'extensionVersion': '3.1.1',
                'buildId': 'a2537cd8',
                'parserVersion': 'openedu-parser-v2.0.0',
                'clientId': 'c1',
            },
            'questionKeys': ['q_matrix'],
            'questions': [
                {
                    'questionKey': 'q_matrix',
                    'prompt': 'Установите соответствие',
                    'answers': [f'Cell {i}: Opt {i}' for i in range(162)],
                    'questionType': 'matching_table',
                    'course': {'courseId': 'urfu+PhysCult+fall_2026'},
                }
            ],
        },
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body['statsByQuestion']['q_matrix']['matchSource'] == 'exact'
    assert len(recorded_calls) == 1
    assert recorded_calls[0][0] == 't_physcult'
    assert recorded_calls[0][2] == 162
