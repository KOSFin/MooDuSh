from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from jinja2 import Environment, FileSystemLoader, StrictUndefined
from pydantic import ValidationError

from app import security
from app.config import settings
from app.database import (
    Database,
    _QUESTION_UI_PHRASES,
    database,
    prepare_unknown_task_record,
    redact_unknown_task_text,
)
from app.main import create_app
from app.runtime_rules import (
    DEFAULT_OPENEDU_RUNTIME_RULES,
    compute_rules_etag,
    get_default_runtime_rules,
    validate_runtime_rules,
)
from app.schemas import ApplyEventsBatchIn, UnknownTasksBatchIn
from app.security import ADMIN_COOKIE, create_admin_cookie_value, load_admin_session
from conftest import FakeConnection, FakePool


def _admin_session_cookie_and_csrf() -> tuple[dict[str, str], str]:
    cookie_val = create_admin_cookie_value()
    from types import SimpleNamespace

    session = load_admin_session(SimpleNamespace(cookies={ADMIN_COOKIE: cookie_val}))
    assert session is not None
    return {ADMIN_COOKIE: cookie_val}, str(session['csrf'])


def _assert_sql_placeholders_match(sql: str, args: tuple[Any, ...]) -> None:
    nums = [int(m) for m in re.findall(r'\$(\d+)', sql)]
    expected_count = max(nums) if nums else 0
    assert expected_count == len(args), f'Placeholder mismatch: max=${expected_count} vs args={len(args)} in SQL:\n{sql}'
    if nums:
        assert set(nums) == set(range(1, expected_count + 1)), f'Gapped placeholders {sorted(set(nums))} in SQL:\n{sql}'


# ── 1. Unknown Tasks ──────────────────────────────────────────────


def test_unknown_task_redaction_truncation_and_fallback_hash():
    raw_dom = (
        '<div data-token="secret123">Authorization: Bearer super_secret_tok_999 '
        'email student.ivanov@urfu.ru phone 79991234567 '
        'jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signature1234567890 '
        + ('КириллическийТекст' * 2000)
        + '</div>'
    )
    rec = prepare_unknown_task_record(
        {
            'platform': 'openedu',
            'courseId': 'course-v1:urfu+ITS+fall_2026',
            'verticalId': 'vert-1',
            'testKey': 'test-1',
            'blockType': 'drag-and-drop-v2',
            'reason': 'complex_table',
            'sampleUrl': 'https://apps.openedu.ru/learning/123456789?token=mySecret&email=a@b.ru&tab=1',
            'promptPreview': 'Контакт student@urfu.ru, Bearer abcdef123456, ID 987654321 ' + ('x' * 600),
            'sanitizedDom': raw_dom,
            'structureSummary': {
                'tags': {'table': 2, 'select': 12},
                'note': 'Authorization: Bearer topsecret_in_summary user@example.com 1234567890',
            },
        },
        user_id=42,
        client={
            'platform': 'openedu',
            'extensionVersion': '3.2.0',
            'parserVersion': 'openedu-parser-v2.1.0',
        },
    )

    # Fallback hash SHA-256[:32]
    assert len(rec['structure_hash']) == 32
    assert re.fullmatch(r'[0-9a-f]{32}', rec['structure_hash'])

    # PII/secret redaction across prompt_preview, sanitized_dom, sample_url, structure_summary
    for field in (rec['prompt_preview'], rec['sanitized_dom'], rec['sample_url'], rec['structure_summary_json']):
        assert 'super_secret_tok_999' not in field
        assert 'abcdef123456' not in field
        assert 'student.ivanov@urfu.ru' not in field
        assert 'student@urfu.ru' not in field
        assert 'user@example.com' not in field
        assert 'a@b.ru' not in field
        assert 'mySecret' not in field
        assert '79991234567' not in field
        assert '987654321' not in field
        assert '1234567890' not in field
        assert 'eyJhbGciOiJIUzI1NiJ9' not in field

    assert '<email>' in rec['prompt_preview']
    assert '<id>' in rec['prompt_preview']
    assert len(rec['prompt_preview']) <= 400
    assert len(rec['sanitized_dom'].encode('utf-8')) <= 24000
    assert rec['extension_version'] == '3.2.0'
    assert rec['parser_version'] == 'openedu-parser-v2.1.0'
    assert rec['last_user_id'] == 42


@pytest.mark.asyncio
async def test_upsert_unknown_tasks_dedup_sql_and_placeholders():
    conn = FakeConnection()
    db = Database()
    db.pool = FakePool(conn)

    res = await db.upsert_openedu_v2_unknown_tasks(
        [
            {
                'structureHash': 'abc123def456',
                'platform': 'openedu',
                'courseId': 'c1',
                'blockType': 'custom_xblock',
                'reason': 'unsupported_xblock',
                'promptPreview': 'Prompt 1',
                'sanitizedDom': '<div>1</div>',
                'structureSummary': {'tags': {'div': 1}},
            },
            {
                'structureHash': 'abc123def456',
                'platform': 'openedu',
                'courseId': 'c1',
                'blockType': 'custom_xblock',
                'reason': 'unsupported_xblock',
                'promptPreview': '',
                'sanitizedDom': '',
                'structureSummary': {},
            },
        ],
        user_id=77,
    )
    assert res == {'accepted': 2}
    inserts = [(sql, args) for sql, args in conn.executed if 'INSERT INTO openedu_v2_unknown_tasks' in sql]
    assert len(inserts) == 2
    for sql, args in inserts:
        _assert_sql_placeholders_match(sql, args)
        assert 'ON CONFLICT (structure_hash)' in sql
        assert 'occurrence_count = openedu_v2_unknown_tasks.occurrence_count + 1' in sql
        assert 'last_seen_at = NOW()' in sql
        assert "CASE WHEN EXCLUDED.sanitized_dom != ''" in sql
        assert "CASE WHEN EXCLUDED.structure_summary != '{}'::jsonb" in sql
        # Status must NOT be reset on conflict
        assert 'status = EXCLUDED.status' not in sql


def test_post_unknown_tasks_api_auth_validation_and_rate_limit(monkeypatch):
    monkeypatch.setattr(settings, 'api_bearer_token', 'secret-master')
    monkeypatch.setattr(settings, 'app_env', 'production')
    monkeypatch.setattr(settings, 'unknown_tasks_rate_limit_per_minute', 2)
    security.set_database_ref(None)

    captured: list[dict[str, Any]] = []

    async def fake_upsert(items, user_id=None, client=None):
        captured.append({'items': items, 'user_id': user_id, 'client': client})
        return {'accepted': len(items)}

    monkeypatch.setattr(database, 'upsert_openedu_v2_unknown_tasks', fake_upsert)

    client = TestClient(create_app(app_env='development'))
    payload = {
        'items': [
            {
                'courseId': 'urfu+ITS+fall_2026',
                'blockType': 'problem',
                'reason': 'complex_table',
                'promptPreview': 'Test email@example.com',
                'sanitizedDom': '<table><tr><td>1</td></tr></table>',
                'structureSummary': {'tables': 1},
            }
        ]
    }

    # Unauthenticated -> 401
    assert client.post('/v2/openedu/unknown-tasks', json=payload).status_code == 401

    headers = {'Authorization': 'Bearer secret-master'}
    r1 = client.post('/v2/openedu/unknown-tasks', json=payload, headers=headers)
    assert r1.status_code == 200
    assert r1.json() == {'ok': True, 'accepted': 1}

    r2 = client.post('/api/v2/openedu/unknown-tasks', json=payload, headers=headers)
    assert r2.status_code == 200

    # 3rd request hits dedicated unknown_tasks rate limit
    r3 = client.post('/v2/openedu/unknown-tasks', json=payload, headers=headers)
    assert r3.status_code == 429

    # Batch > 20 rejected with 422
    with pytest.raises(ValidationError):
        UnknownTasksBatchIn(items=[{'reason': 'unknown'} for _ in range(21)])


def test_admin_unknown_tasks_page_export_and_csrf_status_update(monkeypatch):
    now = datetime.now(timezone.utc)
    cookies, csrf = _admin_session_cookie_and_csrf()

    async def fake_page(**kwargs):
        return {
            'status_filter': kwargs.get('status_filter', ''),
            'reason': kwargs.get('reason', ''),
            'course_id': kwargs.get('course_id', ''),
            'block_type': kwargs.get('block_type', ''),
            'total': 1,
            'status_counts': {'new': 1, 'triaged': 0, 'supported': 0, 'ignored': 0},
            'items': [
                {
                    'structure_hash': 'hash_001',
                    'platform': 'openedu',
                    'course_id': 'urfu+ITS+fall_2026',
                    'vertical_id': 'v1',
                    'test_key': 't1',
                    'block_type': 'drag_and_drop',
                    'reason': 'unsupported_xblock',
                    'parser_version': 'openedu-parser-v2.1.0',
                    'extension_version': '3.2.0',
                    'sample_url': 'https://apps.openedu.ru/course/1',
                    'prompt_preview': 'Перетащите элементы',
                    'sanitized_dom': '<div class="dnd-root"><span>slot</span></div>',
                    'structure_summary': {'tags': {'div': 1, 'span': 1}},
                    'structure_summary_pretty': '{\n  "tags": {\n    "div": 1\n  }\n}',
                    'occurrence_count': 7,
                    'status': 'new',
                    'last_user_id': 12,
                    'first_seen_at': now,
                    'last_seen_at': now,
                }
            ],
            'available_reasons': ['unsupported_xblock'],
            'available_courses': ['urfu+ITS+fall_2026'],
            'available_block_types': ['drag_and_drop'],
        }

    async def fake_export(**kwargs):
        return [{'structure_hash': 'hash_001', 'status': 'new', 'reason': 'unsupported_xblock'}]

    updated_calls: list[tuple[str, str]] = []

    async def fake_update_status(h: str, st: str):
        updated_calls.append((h, st))
        return True

    monkeypatch.setattr(database, 'get_admin_unknown_tasks_page', fake_page)
    monkeypatch.setattr(database, 'export_unknown_tasks', fake_export)
    monkeypatch.setattr(database, 'update_unknown_task_status', fake_update_status)

    unauth = TestClient(create_app(app_env='development'))
    assert unauth.get('/admin/unknown-tasks', follow_redirects=False).status_code == 303
    assert unauth.get('/admin/unknown-tasks.json').status_code == 401

    auth = TestClient(create_app(app_env='development'), cookies=cookies)
    page_resp = auth.get('/admin/unknown-tasks?status=new&reason=unsupported_xblock')
    assert page_resp.status_code == 200
    assert 'unsupported_xblock' in page_resp.text
    assert 'dnd-root' in page_resp.text
    assert 'structure_summary' in page_resp.text

    export_resp = auth.get('/admin/unknown-tasks.json?status=new')
    assert export_resp.status_code == 200
    assert export_resp.json()['count'] == 1
    assert export_resp.json()['items'][0]['structure_hash'] == 'hash_001'

    # Bad CSRF -> 403
    bad_csrf = auth.post(
        '/admin/unknown-tasks/status',
        data={'structure_hash': 'hash_001', 'status': 'triaged', 'csrf_token': 'wrong'},
        follow_redirects=False,
    )
    assert bad_csrf.status_code == 403

    # Invalid status -> 400
    bad_status = auth.post(
        '/admin/unknown-tasks/status',
        data={'structure_hash': 'hash_001', 'status': 'invalid_state', 'csrf_token': csrf},
        follow_redirects=False,
    )
    assert bad_status.status_code == 400

    # Valid CSRF + valid status -> 303 redirect & DB updated
    ok_resp = auth.post(
        '/admin/unknown-tasks/status',
        data={'structure_hash': 'hash_001', 'status': 'supported', 'csrf_token': csrf},
        follow_redirects=False,
    )
    assert ok_resp.status_code == 303
    assert updated_calls == [('hash_001', 'supported')]


# ── 2. Dynamic Runtime Rules ──────────────────────────────────────


def test_default_runtime_rules_valid_and_synced_with_ui_phrases():
    validated = validate_runtime_rules(DEFAULT_OPENEDU_RUNTIME_RULES)
    assert validated['schemaVersion'] == 1
    assert validated['uiNoisePhrases'] == list(_QUESTION_UI_PHRASES)
    assert validated['limits']['unknownCaptureMaxBytes'] == 24000
    assert validated['flags']['unknownCaptureEnabled'] is True
    assert validated['flags']['applyTelemetryEnabled'] is True
    assert validated['flags']['courseFallbackEnabled'] is True
    assert validated['flags']['autoSolveVerifiedOnlyDefault'] is True


def test_get_openedu_rules_etag_and_304(monkeypatch):
    rules = get_default_runtime_rules()

    async def fake_get_rules():
        return {
            'rulesVersion': 3,
            'updatedAt': '2026-12-10T20:00:00Z',
            'updatedBy': 'admin',
            'rules': rules,
        }

    monkeypatch.setattr(database, 'get_openedu_runtime_rules', fake_get_rules)
    client = TestClient(create_app(app_env='development'))

    origin = 'https://courses.openedu.ru'
    preflight = client.options('/v2/openedu/rules', headers={
        'Origin': origin, 'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Headers': 'If-None-Match',
    })
    assert preflight.status_code == 200
    assert 'if-none-match' in preflight.headers['access-control-allow-headers'].lower()
    r1 = client.get('/v2/openedu/rules', headers={'Origin': origin})
    assert 'etag' in r1.headers['access-control-expose-headers'].lower()
    assert r1.status_code == 200
    assert r1.headers['cache-control'] == 'public, max-age=300'
    expected_etag = compute_rules_etag(3, rules)
    assert r1.headers['etag'] == expected_etag
    body = r1.json()
    assert body['rulesVersion'] == 3
    assert body['updatedAt'] == '2026-12-10T20:00:00Z'
    assert body['rules']['schemaVersion'] == 1

    # Exact If-None-Match -> 304 Not Modified
    r_304 = client.get('/api/v2/openedu/rules', headers={'If-None-Match': expected_etag})
    assert r_304.status_code == 304
    assert r_304.content == b''
    assert r_304.headers['etag'] == expected_etag

    # Weak ETag match -> 304
    r_304_weak = client.get('/v2/openedu/rules', headers={'If-None-Match': f'W/{expected_etag}'})
    assert r_304_weak.status_code == 304

    # Non-matching ETag -> 200
    r_200 = client.get('/v2/openedu/rules', headers={'If-None-Match': '"rules-v1-000000000000"'})
    assert r_200.status_code == 200


def test_admin_rules_validation_csrf_and_version_increment(monkeypatch):
    cookies, csrf = _admin_session_cookie_and_csrf()
    state = {
        'rulesVersion': 1,
        'updatedAt': '2026-12-10T20:00:00Z',
        'updatedBy': 'system',
        'rules': get_default_runtime_rules(),
    }

    async def fake_get_rules():
        return dict(state)

    async def fake_update_rules(rules_dict, updated_by='admin'):
        validated = validate_runtime_rules(rules_dict)
        state['rulesVersion'] += 1
        state['updatedBy'] = updated_by
        state['rules'] = validated
        return dict(state)

    monkeypatch.setattr(database, 'get_openedu_runtime_rules', fake_get_rules)
    monkeypatch.setattr(database, 'update_openedu_runtime_rules', fake_update_rules)

    auth = TestClient(create_app(app_env='development'), cookies=cookies)

    get_resp = auth.get('/admin/rules')
    assert get_resp.status_code == 200
    assert 'v1' in get_resp.text
    assert 'extraQuestionRoots' in get_resp.text

    # Bad CSRF -> 403
    bad_csrf = auth.post(
        '/admin/rules',
        data={'rules_json': json.dumps(get_default_runtime_rules()), 'csrf_token': 'bad'},
        follow_redirects=False,
    )
    assert bad_csrf.status_code == 403

    # Broken regex syntax -> 400
    broken_regex_rules = get_default_runtime_rules()
    broken_regex_rules['genericInstructionPatterns'] = ['[unclosed_group']
    r_bad_re = auth.post(
        '/admin/rules',
        data={'rules_json': json.dumps(broken_regex_rules), 'csrf_token': csrf},
        follow_redirects=False,
    )
    assert r_bad_re.status_code == 400
    assert 'invalid regex' in r_bad_re.text

    # Catastrophic nested quantifier regex -> 400
    evil_regex_rules = get_default_runtime_rules()
    evil_regex_rules['placeholderOptionPatterns'] = ['(a+)+$']
    r_evil_re = auth.post(
        '/admin/rules',
        data={'rules_json': json.dumps(evil_regex_rules), 'csrf_token': csrf},
        follow_redirects=False,
    )
    assert r_evil_re.status_code == 400
    assert 'nested quantifier' in r_evil_re.text

    # Valid update increments rulesVersion
    valid_rules = get_default_runtime_rules()
    valid_rules['selectors']['extraTableRootSelectors'] = ['.custom-table-problem']
    valid_rules['notice'] = {'enabled': True, 'level': 'info', 'text': 'Обновлены селекторы таблиц'}
    r_ok = auth.post(
        '/admin/rules',
        data={'rules_json': json.dumps(valid_rules), 'csrf_token': csrf},
        follow_redirects=False,
    )
    assert r_ok.status_code == 303
    assert r_ok.headers['location'] == '/admin/rules?saved=1'
    assert state['rulesVersion'] == 2
    assert state['rules']['selectors']['extraTableRootSelectors'] == ['.custom-table-problem']


@pytest.mark.asyncio
async def test_update_openedu_runtime_rules_sql_increments_version():
    now = datetime.now(timezone.utc)

    def handler(op, sql, args):
        if op == 'fetchrow' and 'INSERT INTO openedu_runtime_rules' in sql:
            _assert_sql_placeholders_match(sql, args)
            return {
                'rules_version': 2,
                'rules_json': args[0],
                'updated_at': now,
                'updated_by': args[1],
            }
        return None

    conn = FakeConnection(handler=handler)
    db = Database()
    db.pool = FakePool(conn)

    res = await db.update_openedu_runtime_rules(get_default_runtime_rules(), updated_by='admin')
    assert res['rulesVersion'] == 2
    assert res['updatedBy'] == 'admin'
    sql = conn.fetchrowed[0][0]
    assert 'ON CONFLICT (id)' in sql
    assert 'rules_version = openedu_runtime_rules.rules_version + 1' in sql


# ── 3. Apply Telemetry Events & Metrics ───────────────────────────


@pytest.mark.asyncio
async def test_record_apply_events_aggregates_and_upserts():
    conn = FakeConnection()
    db = Database()
    db.pool = FakePool(conn)

    res = await db.record_openedu_v2_apply_events(
        [
            {'courseId': 'c1', 'questionType': 'matching_table', 'matchSource': 'exact', 'applyMode': 'auto', 'status': 'full', 'appliedCount': 6, 'totalCount': 6},
            {'courseId': 'c1', 'questionType': 'matching_table', 'matchSource': 'exact', 'applyMode': 'auto', 'status': 'partial', 'appliedCount': 4, 'totalCount': 6},
            {'courseId': 'c1', 'questionType': 'matching_table', 'matchSource': 'exact', 'applyMode': 'auto', 'status': 'failed', 'appliedCount': 0, 'totalCount': 6},
            {'courseId': 'c1', 'questionType': 'text_input', 'matchSource': 'course_fallback', 'applyMode': 'manual', 'status': 'full', 'appliedCount': 1, 'totalCount': 1},
        ],
        user_id=5,
    )
    assert res == {'accepted': 4}

    inserts = [
        (sql, args)
        for sql, args in conn.executed
        if 'INSERT INTO openedu_v2_apply_metrics_daily' in sql
    ]
    assert len(inserts) == 2
    by_key = {}
    for sql, args in inserts:
        _assert_sql_placeholders_match(sql, args)
        assert 'ON CONFLICT (metric_date, course_id, question_type, match_source, apply_mode)' in sql
        by_key[args[:4]] = args[4:]

    assert by_key[('c1', 'matching_table', 'exact', 'auto')] == (3, 1, 1, 1)
    assert by_key[('c1', 'text_input', 'course_fallback', 'manual')] == (1, 1, 0, 0)


def test_post_apply_events_api_and_admin_metrics_integration(monkeypatch):
    monkeypatch.setattr(settings, 'api_bearer_token', 'secret-master')
    monkeypatch.setattr(settings, 'app_env', 'production')
    monkeypatch.setattr(settings, 'apply_events_rate_limit_per_minute', 3)
    security.set_database_ref(None)

    recorded: list[list[dict[str, Any]]] = []

    async def fake_record_apply(items, user_id=None, client=None):
        recorded.append(items)
        return {'accepted': len(items)}

    monkeypatch.setattr(database, 'record_openedu_v2_apply_events', fake_record_apply)

    client = TestClient(create_app(app_env='development'))
    payload = {
        'items': [
            {
                'courseId': 'urfu+ITS+fall_2026',
                'questionType': 'drag_table',
                'matchSource': 'exact',
                'applyMode': 'auto',
                'status': 'full',
                'appliedCount': 5,
                'totalCount': 5,
            }
        ]
    }
    assert client.post('/v2/openedu/apply-events', json=payload).status_code == 401
    headers = {'Authorization': 'Bearer secret-master'}
    assert client.post('/v2/openedu/apply-events', json=payload, headers=headers).status_code == 200
    assert client.post('/api/v2/openedu/apply-events', json=payload, headers=headers).status_code == 200
    assert len(recorded) == 2

    # Batch > 50 rejected with 422
    with pytest.raises(ValidationError):
        ApplyEventsBatchIn(items=[{'status': 'full', 'applyMode': 'auto'} for _ in range(51)])


@pytest.mark.asyncio
async def test_get_admin_metrics_includes_apply_metrics_and_unknown_tasks_summary():
    def handler(op, sql, args):
        if op == 'fetch' and 'FROM openedu_v2_unknown_tasks' in sql and 'GROUP BY status' in sql:
            return [{'status': 'new', 'tasks_count': 4}, {'status': 'supported', 'tasks_count': 2}]
        if op == 'fetch' and 'FROM openedu_v2_unknown_tasks' in sql and 'GROUP BY reason' in sql:
            return [{'reason': 'complex_table', 'tasks_count': 3, 'occurrences_total': 19}]
        if op == 'fetch' and 'FROM openedu_v2_unknown_tasks' in sql and 'GROUP BY block_type' in sql:
            return [{'block_type': 'drag_table', 'tasks_count': 3, 'occurrences_total': 19}]
        if op == 'fetch' and 'FROM openedu_v2_apply_metrics_daily' in sql and 'GROUP BY question_type\n' in sql:
            return [
                {'question_type': 'matching_table', 'attempts_count': 10, 'full_success_count': 8, 'partial_count': 1, 'failed_count': 1},
            ]
        if op == 'fetch' and 'FROM openedu_v2_apply_metrics_daily' in sql and 'GROUP BY match_source' in sql:
            return [
                {'match_source': 'exact', 'attempts_count': 10, 'full_success_count': 8, 'partial_count': 1, 'failed_count': 1},
            ]
        if op == 'fetch' and 'FROM openedu_v2_apply_metrics_daily' in sql and 'GROUP BY question_type, match_source, apply_mode' in sql:
            return [
                {'question_type': 'matching_table', 'match_source': 'exact', 'apply_mode': 'auto', 'attempts_count': 10, 'full_success_count': 8, 'partial_count': 1, 'failed_count': 1},
            ]
        return None

    conn = FakeConnection(handler=handler)
    db = Database()
    db.pool = FakePool(conn)

    metrics = await db.get_admin_metrics()
    assert metrics['unknown_tasks']['new_count'] == 4
    assert metrics['unknown_tasks']['total_count'] == 6
    assert metrics['unknown_tasks']['top_reasons'][0]['reason'] == 'complex_table'
    assert metrics['apply_metrics']['totals']['attempts_count'] == 10
    assert metrics['apply_metrics']['totals']['full_success_rate'] == 0.8
    assert metrics['apply_metrics']['totals']['usable_success_rate'] == 0.9
    assert metrics['apply_metrics']['by_question_type'][0]['question_type'] == 'matching_table'
    assert metrics['apply_metrics']['by_match_source'][0]['match_source'] == 'exact'


# ── 4. Version 3.5.5 & Backward Compatibility ────────────────────


def test_version_3_5_5_defaults_and_backward_compat(monkeypatch):
    monkeypatch.setattr(settings, 'extension_project_version', '')
    monkeypatch.setattr(settings, 'extension_latest_version', '3.5.5')
    monkeypatch.setattr(settings, 'extension_required_version', '')

    client = TestClient(create_app(app_env='development'))
    ver = client.get('/v2/version')
    assert ver.status_code == 200
    assert ver.json()['latestVersion'] == '3.5.5'
    assert ver.json()['projectVersion'] == '3.5.5'

    for old_ver in ('3.1.1', '3.2.0', '3.2.1', '3.2.2', '3.2.3', '3.2.4', '3.3.0', '3.3.1', '3.4.0', '3.4.1', '3.5.0', '3.5.1', '3.5.2', '3.5.3', '3.5.4'):
        upd_old = client.get(f'/v2/update?version={old_ver}')
        assert upd_old.status_code == 200
        assert upd_old.json()['latestVersion'] == '3.5.5'
        assert upd_old.json()['updateRequired'] is True

    upd_cur = client.get('/v2/update?version=3.5.5')
    assert upd_cur.status_code == 200
    assert upd_cur.json()['updateRequired'] is False

    repo_root = Path(__file__).resolve().parents[2]
    assert '3.5.5' in (repo_root / 'docker-compose.yml').read_text(encoding='utf-8')
    assert '3.5.5' in (repo_root / 'env.example').read_text(encoding='utf-8')


# ── 5. All HTML Jinja Templates Render Strictly Without UndefinedError ──


def test_all_html_jinja_templates_render_without_undefined_error():
    templates_dir = Path(__file__).resolve().parents[1] / 'app' / 'templates'
    template_files = sorted(p.name for p in templates_dir.glob('*.html'))
    assert len(template_files) == 14

    env = Environment(
        loader=FileSystemLoader(str(templates_dir)),
        undefined=StrictUndefined,
        autoescape=True,
    )
    now = datetime.now(timezone.utc)
    base_ctx = {
        'active_page': 'overview',
        'csrf_token': 'csrf_test_token',
        'app_env': 'development',
    }

    contexts: dict[str, dict[str, Any]] = {
        'admin_base.html': dict(base_ctx),
        'admin_login.html': {'error': None},
        'admin_overview.html': {
            **base_ctx,
            'data': {
                'counters': {
                    'users_count': 10,
                    'active_users_24h': 5,
                    'active_users_7d': 8,
                    'v2_attempts_24h': 20,
                    'v2_attempts_7d': 100,
                    'v2_courses_count': 3,
                    'v2_tests_count': 12,
                    'v2_questions_count': 80,
                    'v2_verified_answers_count': 60,
                    'v2_incorrect_answers_count': 4,
                    'v2_fallback_answers_count': 50,
                    'v2_parse_reports_count': 2,
                    'unknown_tasks_new_count': 3,
                    'extension_installs_count': 30,
                    'anonymous_extension_installs_count': 10,
                    'moodle_only_count': 5,
                    'popup_opens_today': 14,
                },
                'top_v2_courses': [],
                'latest_users': [],
                'top_v2_tests': [],
                'latest_v2_attempts': [],
            },
        },
        'admin_logs.html': {
            **base_ctx,
            'active_page': 'logs',
            'page': 1,
            'page_size': 50,
            'data': {
                'tab': 'all',
                'kind': '',
                'status_filter': '',
                'reason': '',
                'client_logs': [],
                'client_logs_total': 0,
                'parse_reports': [],
                'parse_reports_total': 0,
                'available_kinds': [],
                'available_reasons': [],
            },
        },
        'admin_unknown_tasks.html': {
            **base_ctx,
            'active_page': 'unknown_tasks',
            'page': 1,
            'page_size': 50,
            'total_pages': 1,
            'statuses': ('new', 'triaged', 'supported', 'ignored'),
            'filter_query': '',
            'data': {
                'status_filter': '',
                'reason': '',
                'course_id': '',
                'block_type': '',
                'total': 1,
                'status_counts': {'new': 1, 'triaged': 0, 'supported': 0, 'ignored': 0},
                'items': [
                    {
                        'structure_hash': 'abcdef0123456789abcdef0123456789',
                        'platform': 'openedu',
                        'course_id': 'c1',
                        'block_type': 'problem',
                        'reason': 'complex_table',
                        'parser_version': 'v2.1',
                        'extension_version': '3.2.0',
                        'sample_url': 'https://apps.openedu.ru/c1',
                        'prompt_preview': 'Prompt',
                        'sanitized_dom': '<table></table>',
                        'structure_summary': {'tables': 1},
                        'structure_summary_pretty': '{"tables": 1}',
                        'occurrence_count': 2,
                        'status': 'new',
                        'last_seen_at': now,
                    }
                ],
                'available_reasons': ['complex_table'],
                'available_courses': ['c1'],
                'available_block_types': ['problem'],
            },
        },
        'admin_rules.html': {
            **base_ctx,
            'active_page': 'rules',
            'rules_version': 1,
            'updated_at': '2026-12-10T20:00:00Z',
            'updated_by': 'system',
            'etag': '"rules-v1-1234567890ab"',
            'rules_json_text': json.dumps(get_default_runtime_rules(), ensure_ascii=False, indent=2),
            'default_rules_json': json.dumps(get_default_runtime_rules(), ensure_ascii=False, indent=2),
            'error': None,
            'saved': True,
        },
        'admin_quarantine.html': {
            **base_ctx, 'active_page': 'unknown_tasks', 'page': 1, 'more': False,
            'filters': dict(site_host='', qtype='', reason='', status=''), 'rows': [], 'report': None,
        },
        'admin_users.html': {
            'suspicious': False, 'install_threshold': 3, 'network_threshold': 5,
            **base_ctx,
            'active_page': 'users',
            'page': 1,
            'page_size': 50,
            'search': '',
            'search_url': '',
            'data': {'total': 0, 'users': []},
        },
        'admin_user_detail.html': {
            **base_ctx,
            'active_page': 'users',
            'data': {
                'user': {
                    'id': 1,
                    'telegram_id': 123,
                    'telegram_username': 'user1',
                    'telegram_first_name': 'Ivan',
                    'is_active': True,
                    'latest_extension_version': '3.2.0',
                    'latest_parser_version': 'openedu-parser-v2.0.0',
                    'latest_build_id': 'build123',
                    'latest_client_seen_at': now,
                    'last_active_at': now,
                    'created_at': now,
                },
                'counters': {
                    'tests_count': 1,
                    'questions_count': 2,
                    'completions_count': 2,
                    'attempts_count': 3,
                    'attempts_24h': 1,
                },
                'tests': [],
                'attempts': [],
            },
        },
        'admin_tests.html': {
            **base_ctx,
            'active_page': 'tests',
            'page': 1,
            'page_size': 50,
            'search': '',
            'search_url': '',
            'data': {'total': 0, 'tests': []},
        },
        'admin_test_detail.html': {
            **base_ctx,
            'active_page': 'tests',
            'page': 1,
            'page_size': 50,
            'data': {
                'test': {'test_key': 't1', 'title': 'Test 1', 'host': 'openedu.ru', 'path': '/t1'},
                'counters': {'questions_count': 0, 'completed_count': 0, 'attempts_count': 0, 'unique_users': 0},
                'questions': [],
                'total_questions': 0,
                'users': [],
            },
        },
        'admin_questions.html': {
            **base_ctx,
            'active_page': 'questions',
            'page': 1,
            'page_size': 50,
            'search': '',
            'search_url': '',
            'data': {'total': 0, 'questions': []},
        },
        'admin_v2_courses.html': {
            **base_ctx,
            'active_page': 'v2_courses',
            'page': 1,
            'page_size': 50,
            'search': '',
            'search_url': '',
            'data': {'total': 0, 'courses': []},
        },
        'admin_v2_course_detail.html': {
            **base_ctx,
            'active_page': 'v2_courses',
            'data': {
                'course': {'course_id': 'c1', 'title': 'Course 1', 'host': 'apps.openedu.ru'},
                'counters': {'chapters': 0, 'sequentials': 0, 'verticals': 0, 'questions': 0, 'parse_reports': 0},
                'version_stats': [],
                'type_stats': [],
                'chapters': [],
                'orphan_questions': [],
                'reports': [],
            },
        },
    }

    assert set(contexts.keys()) == set(template_files)
    for name in template_files:
        rendered = env.get_template(name).render(**contexts[name])
        assert rendered.strip(), f'Template {name} rendered empty output'


@pytest.mark.asyncio
async def test_wave3_db_queries_placeholder_and_syntax_alignment():
    conn = FakeConnection()
    db = Database()
    db.pool = FakePool(conn)

    await db.get_admin_unknown_tasks_page(
        status_filter='new',
        reason='complex_table',
        course_id='c1',
        block_type='problem',
        limit=50,
        offset=0,
    )
    await db.export_unknown_tasks(
        status_filter='triaged',
        reason='parse_failed',
        course_id='c1',
        block_type='table',
        limit=100,
    )
    await db.update_unknown_task_status('hash123', 'supported')
    await db.get_openedu_runtime_rules()
    await db.get_admin_overview()

    for sql, args in conn.executed + conn.fetched + conn.fetchrowed + conn.fetchvaled:
        _assert_sql_placeholders_match(sql, args)


def test_browser_contracts_against_server_models_and_rules():
    """Exercise actual JS producers/consumers against the Python wire contract."""
    import subprocess
    script = r'''
const fs = require('fs');
const {JSDOM} = require('jsdom');
const dom = new JSDOM('<body><input type="text"></body>', {runScripts:'outside-only', url:'https://courses.openedu.ru/test'});
const w = dom.window;
w.TextEncoder = TextEncoder;
w.setTimeout = () => 0;
for (const name of ['openedu_rules_client', 'openedu_unknown_capture']) w.eval(fs.readFileSync('js/'+name+'.js','utf8'));
const envelope = JSON.parse(fs.readFileSync(0,'utf8'));
let captured;
w.chrome = {runtime:{sendMessage:async () => ({status:200,etag:'"contract"',json:envelope})}};
(async () => {
 await w.ParamExtOpeneduRules.refresh('https://example.test');
 const rules = w.ParamExtOpeneduRules.get();
 w.ParamExtOpeneduRules.request = async r => { captured=JSON.parse(r.body); return {status:200}; };
 w.ParamExtOpeneduUnknownCapture.capture(w.document.body,'parse_failed',{apiBaseUrl:'https://example.test'});
 await w.ParamExtOpeneduUnknownCapture.flush('unknown-tasks',{apiBaseUrl:'https://example.test'});
 console.log(JSON.stringify({rules,cache:w.ParamExtOpeneduRules.status(),captured}));
 dom.window.close();
})();
'''
    rules = get_default_runtime_rules()
    rules['selectors']['extraQuestionRoots'] = ['.contract-root']
    envelope = {'rulesVersion': 42, 'updatedAt': '2026-12-10T00:00:00Z', 'rules': rules}
    result = subprocess.run(['node', '-e', script], input=json.dumps(envelope), text=True,
                            capture_output=True, check=True, cwd=Path(__file__).resolve().parents[2])
    output = json.loads(result.stdout)
    for key in ('selectors', 'uiNoisePhrases', 'genericInstructionPatterns', 'placeholderOptionPatterns', 'limits', 'flags'):
        assert output['rules'][key] == rules[key]
    assert output['cache']['rulesVersion'] == 42
    assert output['cache']['updatedAt'] == envelope['updatedAt']
    batch = UnknownTasksBatchIn.model_validate(output['captured'])
    assert batch.items[0].promptPreview == ''
    assert batch.items[0].reason == 'parse_failed'
    assert json.loads(batch.items[0].sanitizedDom)['tag'] == 'body'
    assert batch.items[0].structureSummary['inputTypes'] == {'text': 1}


def test_v2_prompt_indexes_and_fallback_use_bounded_hash_with_exact_guard():
    source = (Path(__file__).resolve().parents[1] / 'app/database.py').read_text()
    for name, prefix in [('test', 'test_key'), ('course', 'course_id')]:
        statement = re.search(
            rf'CREATE INDEX IF NOT EXISTS idx_openedu_v2_questions_{name}_prompt_norm[^;]+;', source
        ).group(0)
        assert f'({prefix}, md5(prompt_norm))' in statement
        assert "prompt_norm != ''" in statement
    # Both same-test and course fallback retain full equality to exclude hash collisions.
    guarded = 'md5(prompt_norm) = ANY($4::text[]) AND prompt_norm = ANY($3::text[])'
    assert source.count(guarded) == 2
    assert len(('длинный вопрос ' * 1000).encode()) > 2704
