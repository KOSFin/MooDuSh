"""Admin HTTP contracts with a disposable schema in LMS_TEST_DSN."""
import asyncio
import json
import os
import re
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import asyncpg
import httpx
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app import admin_lms_queries as reports
from app.admin import _diagnostic_text, admin_router
from app.database import database
from app.main import create_app
from app.security import ADMIN_COOKIE, create_admin_cookie_value, load_admin_session


def test_all_admin_routes_and_aliases_require_session():
    client = TestClient(create_app(app_env='development'), follow_redirects=False)
    for route in admin_router.routes:
        path = re.sub(r'\{[^}]+\}', '1', route.path)
        if path.endswith('/login'):
            continue
        if 'GET' in route.methods:
            response = client.get(path, headers={'Accept': 'text/html'})
        else:
            fields = {p.alias: 'test' for p in route.dependant.body_params}
            response = client.post(path, data=fields)
        assert response.status_code in (303, 401), (path, response.text)
        if response.status_code == 303:
            assert response.headers['location'] == '/admin/login'


@pytest.mark.parametrize('key', ['admin_secret', 'x_api_key', 'user_password', 'X-Cookie',
                                 'proxy-authorization', 'refresh_token'])
def test_diagnostic_text_masks_prefixed_keys(key):
    payload = json.dumps({key: 'first "middle", last', 'message': 'keep me'})
    text = _diagnostic_text(payload)
    assert 'keep me' in text
    assert '[скрыто]' in text or '<redacted>' in text
    assert not any(word in text for word in ('first', 'middle', 'last'))


@pytest.mark.parametrize('path', ['/admin/metrics', '/api/admin/metrics'])
def test_metrics_expired_session(path):
    client = TestClient(create_app(app_env='development'), follow_redirects=False)
    client.cookies.set(ADMIN_COOKIE, 'invalid')
    browser = {'Accept': 'text/html,application/xhtml+xml'}
    response = client.get(path, headers=browser)
    assert response.status_code == 303
    assert response.headers['location'] == '/admin/login'
    assert client.get(path, headers={'Accept': 'application/json'}).status_code == 401
    assert client.get(path + '?format=json', headers=browser).status_code == 401


@pytest.mark.parametrize('param', ['status', 'status_filter'])
def test_unknown_tasks_export_resolved_alias(monkeypatch, param):
    export = AsyncMock(return_value=[])
    monkeypatch.setattr(database, 'export_unknown_tasks', export)
    client = TestClient(create_app(app_env='development'))
    client.cookies.set(ADMIN_COOKIE, create_admin_cookie_value())
    response = client.get('/admin/unknown-tasks.json', params={param: ' Resolved '})
    assert response.status_code == 200
    assert response.json()['filters']['status'] == 'supported'
    assert export.await_args.kwargs['status_filter'] == 'supported'


@pytest.mark.asyncio
@pytest.mark.parametrize('listing', [True, False])
@pytest.mark.parametrize('error', [TimeoutError, asyncio.TimeoutError, asyncpg.QueryCanceledError])
async def test_admin_lms_database_busy(monkeypatch, listing, error):
    pool = MagicMock()
    monkeypatch.setattr(database, 'pool', pool)
    acquire = pool.acquire.return_value
    if error is asyncpg.QueryCanceledError:
        acquire.__aenter__.return_value.fetch = AsyncMock(side_effect=error)
    else:
        acquire.__aenter__.side_effect = error
    with pytest.raises(HTTPException) as exc:
        if listing:
            filters = dict.fromkeys(('platform', 'site_host', 'qtype', 'q', 'status'), '')
            await reports.listing(filters, 1, 10)
        else:
            await reports.dashboard()
    assert exc.value.status_code == 503
    assert exc.value.detail == 'Database busy'


SEED = """
INSERT INTO users(telegram_id,api_token,telegram_username) VALUES(1,'private-key','<script>alert(1)</script>');
INSERT INTO openedu_v2_courses(course_id,title) VALUES('course','<script>alert(1)</script>');
INSERT INTO openedu_v2_tests(test_key,course_id,host,path) VALUES('test','course','apps.openedu.ru','/');
INSERT INTO openedu_v2_questions(test_key,question_key,course_id) VALUES('test','q','course');
INSERT INTO openedu_v2_answers(test_key,question_key,answer_key,verified_count) VALUES('test','q','a',17);
INSERT INTO openedu_v2_query_metrics_daily(course_id,queries_total,verified_hits,fallback_hits)
VALUES('course',10,5,1);
INSERT INTO openedu_v2_unknown_tasks(structure_hash,sanitized_dom)
VALUES ('x','<script>alert(1)</script>'), ('y','<div>sample</div>');
INSERT INTO client_logs(kind,payload,url)
VALUES('<script>alert(1)</script>','{"token":"private-key"}','https://example.org/?token=private-key');
INSERT INTO lms_questions(platform,site_host,course_key,test_key,question_key,qtype,body) VALUES
 ('moodle','exam1.urfu.ru','course','t','q','multichoice','{"segments":["Prompt","<script>alert(1)</script>"]}'),
 ('stepik','stepik.org','course','t','q','match','{"segments":["Stepik prompt"]}'),
 ('moodle','<script>alert(1)</script>','course','t','q','match','{"segments":["Empty"]}');
INSERT INTO lms_answers(qid,answer_key,response,verified,incorrect,conflicts)
VALUES (1,'a','"<script>alert(1)</script>"',5,0,0),(1,'b','"other"',0,1,1),(2,'c','{"part":"result"}',2,0,0);
INSERT INTO lms_participant_state(qid,actor_hash) VALUES(1,'private-hash');
INSERT INTO lms_query_exposures(event_id,platform,site_host,course_key,test_key,question_key,
 qtype,actor_hash,eligible,verified_hit,created_at)
SELECT gen_random_uuid(),'moodle','exam1.urfu.ru','course','t','q','multichoice','private-hash',
 i!=3,i=1,now()-i*interval '1 day'+interval '1 hour' FROM generate_series(1,3)i;
INSERT INTO lms_apply_events(event_id,qid,actor_hash,platform,site_host,source,mode,result,applied,total)
VALUES (gen_random_uuid(),1,'private-hash','moodle','exam1.urfu.ru','exact','manual','full',1,1);
INSERT INTO lms_unknown_tasks(platform,site_host,course_key,test_key,qtype,reason,structure_hash,hits,sample)
VALUES('moodle','exam1.urfu.ru','course','t','match','parse_empty','h',10,'{"radio":5,"token":"private-key"}'),
 ('stepik','stepik.org','course','t','match','<script>alert(1)</script>','h',1,'{}');
"""


@pytest.mark.skipif(not os.getenv('LMS_TEST_DSN'), reason='requires LMS_TEST_DSN')
@pytest.mark.asyncio
async def test_live_admin_pages_filters_and_bulk_update(monkeypatch):
    schema = 'test_admin_' + uuid4().hex
    async with asyncpg.create_pool(os.environ['LMS_TEST_DSN'], min_size=1, max_size=2,
                                   server_settings={'search_path': schema}) as pool:
        monkeypatch.setattr(database, 'pool', pool)
        await pool.execute(f'CREATE SCHEMA {schema}')
        try:
            await database._init_schema()
            await pool.execute(SEED)
            await check_pages(pool)
        finally:
            await pool.execute(f'DROP SCHEMA {schema} CASCADE')


async def check_pages(pool):
    transport = httpx.ASGITransport(app=create_app(app_env='development'))
    async with httpx.AsyncClient(transport=transport, base_url='http://test',
                                 headers={'Accept': 'text/html'}) as client:
        login = await client.get('/admin/login')
        assert login.status_code == 200 and 'autocomplete="current-password"' in login.text
        cookie = create_admin_cookie_value()
        client.cookies.set(ADMIN_COOKIE, cookie)
        session = load_admin_session(SimpleNamespace(cookies={ADMIN_COOKIE: cookie}))

        async def page(path):
            response = await client.get('/admin' + path)
            assert response.status_code == 200, path
            html = response.text
            assert 'text/html' in response.headers['content-type']
            assert '<script>alert(1)</script>' not in html
            assert not any(value in html for value in ('private-key', 'private-hash', cookie))
            nav = html.split('<nav')[1].split('</nav>')[0]
            assert '/admin/questions' not in nav and '/admin/tests' not in nav
            visible = re.sub(r'<[^>]+>', '', html)
            assert not re.search(r'\bV[123]\b|legacy', visible, re.I)
            assert all(label in nav for label in ('OpenEdu', 'Moodle', 'Stepik', 'Новости в расширении')) and 'localStorage' in html
            return html

        for path in ('', '/lms', '/lms/questions', '/metrics', '/unknown-tasks',
                     '/unknown-tasks?tab=lms', '/v2/courses', '/v2/courses/course',
                     '/users', '/users/1', '/logs'):
            assert '&lt;script&gt;alert(1)&lt;/script&gt;' in await page(path), path
        for path in ('/rules', '/questions', '/tests', '/metrics?days=30'):
            await page(path)

        overview = await page('')
        assert 'Пользователи' in overview and '60,0%' in overview and 'OpenEdu' in overview and 'Moodle' in overview and 'Stepik' in overview
        assert '50,0%' in await page('/lms?platform=moodle')
        assert '100,0%' in await page('/lms?days=1')
        assert 'stepik.org' not in await page('/lms?site_host=exam1.urfu.ru')
        assert 'part → result' in await page('/lms/questions?platform=stepik&status=verified')
        assert 'Stepik prompt' not in await page('/lms/questions?status=conflict')
        assert 'Конфликты 1' in await page('/lms/questions?q=Prompt&qtype=multichoice')
        assert 'Записей нет' in await page('/lms/questions?q=%27%20OR%20true--')
        assert 'Записей нет' in await page('/lms/questions?page=2')
        assert 'radio' in await page('/unknown-tasks?tab=lms&reason=parse_empty')
        assert 'radio' not in await page('/unknown-tasks?tab=lms&platform=stepik&sort=last_seen_at')
        assert 'hit_rate_daily' in (await client.get('/admin/metrics?format=json')).json()

        await pool.execute("""
            INSERT INTO lms_quarantine(platform,site_host,reason,course_key,test_key,qtype,fingerprint,
                                       actor_hash,attempt_ref,payload)
            VALUES ('stepik','stepik.org','parse_failed','c','t','plugin','fp','actor','ref','{}')
        """)
        assert 'parse_failed' in await page('/lms')
        assert 'parse_failed' not in await page('/lms?platform=moodle')

        form = {'structure_hash': ['x', 'y'], 'status': 'resolved', 'csrf_token': 'bad'}
        url = '/admin/unknown-tasks/status'
        assert (await client.post(url, data=form)).status_code == 403
        form['csrf_token'] = session['csrf']
        assert (await client.post(url, data=form)).status_code == 303
        assert await pool.fetchval("SELECT count(*) FROM openedu_v2_unknown_tasks WHERE status='supported'") == 2
