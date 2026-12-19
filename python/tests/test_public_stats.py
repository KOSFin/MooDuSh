import asyncio
import os
from datetime import datetime
from decimal import Decimal
from unittest.mock import AsyncMock
from uuid import uuid4
from xml.etree import ElementTree

import asyncpg
import pytest
from fastapi.testclient import TestClient

from app import public_stats
from app.database import Database, database
from app.main import create_app

ROOT = '/api/v2/public'
FRESH = 'public, max-age=300, s-maxage=300'
ROW = dict(verified_answers=253661, questions=47955, courses=107, tests=2338,
           coverage_rate_7d=Decimal('0.915'), users=100, wau=50, installations=20,
           active_users=3, site_host='private.example', token='secret')


@pytest.fixture
def query(monkeypatch):
    fetch = AsyncMock(return_value=ROW.copy())
    monkeypatch.setattr(database, 'get_public_stats', fetch)
    return fetch


@pytest.fixture
def client(query):
    return TestClient(create_app(app_env='production'))


@pytest.mark.parametrize('prefix', ['/api/v2/public', '/v2/public'])
@pytest.mark.parametrize('path', ['/stats', '/badge/questions', '/stats-card.svg'])
def test_public_get_and_head(client, query, prefix, path):
    response = client.get(prefix + path)
    head = client.head(prefix + path)
    assert head.content == b''
    assert head.headers['content-length'] == response.headers['content-length']
    for result in (head, response):
        assert result.status_code == 200
        assert result.headers['cache-control'] == FRESH
        assert result.headers['x-content-type-options'] == 'nosniff'
        assert 'set-cookie' not in result.headers
    query.assert_awaited_once()
    if path == '/stats':
        data = response.json()
        datetime.strptime(data.pop('updatedAt'), '%Y-%m-%dT%H:%M:%SZ')
        assert data == {
            'verifiedAnswers': 253661, 'questions': 47955, 'courses': 107, 'tests': 2338,
            'coveragePercent': 92, 'platforms': ['openedu', 'moodle', 'stepik'],
        }


@pytest.mark.parametrize('metric,label,message,color', [
    ('verified_answers', 'Проверенных ответов', '253 661', '0f766e'),
    ('questions', 'Вопросов в базе', '47 955', '0284c7'),
    ('courses', 'Курсов', '107', '0f766e'),
    ('tests', 'Тестов', '2 338', '475569'),
    ('coverage', 'Покрытие базы', '92%', '16a34a'),
])
def test_badges(client, metric, label, message, color):
    response = client.get(f'{ROOT}/badge/{metric}')
    assert response.status_code == 200
    assert response.json() == dict(schemaVersion=1, label=label, message=message, color=color, cacheSeconds=300)


def test_unknown_badges_skip_db(client, query):
    for key in ('users', 'wau', 'active_users', 'installations', 'moodle_only', 'updated_at', 'invalid'):
        response = client.get(f'{ROOT}/badge/{key}')
        assert response.status_code == 404
        assert response.json() == {'detail': 'Unknown metric'}
    query.assert_not_awaited()


@pytest.mark.parametrize('theme', ['light', 'dark', '<script>alert(1)</script>&"'])
def test_card(client, theme):
    url = ROOT + '/stats-card.svg'
    response = client.get(url, params={'theme': theme})
    assert response.status_code == 200
    assert response.headers['content-type'] == 'image/svg+xml; charset=utf-8'
    assert response.headers['cache-control'] == FRESH
    svg = ElementTree.fromstring(response.content)
    assert [svg.get(k) for k in ('width', 'height', 'viewBox')] == ['840', '86', '0 0 840 86']
    assert svg.findtext('{*}title') == 'Статистика базы MooDuSh'
    assert 'обновляется автоматически' not in response.text
    assert 'Живая' not in response.text
    assert '<circle' not in response.text
    assert all(n.tag.split('}')[-1] in {'svg', 'title', 'rect', 'text', 'path', 'g'} for n in svg.iter())
    assert not any(term in response.text.lower() for term in
                   ('script', 'foreignobject', 'href', 'url(', 'secret', 'private.example', 'users', 'wau'))
    rect = svg.find('{*}rect')
    text = svg.findall('.//{*}text')
    assert rect.get('rx') == '10'
    if theme == 'dark':
        frame = ['#161b22', '#30363d', '#262c34']
        colors = ['#5ecdb0', '#f0f6fc', '#f0f6fc', '#3fb950']
        label = '#8b949e'
    else:
        frame = ['#ffffff', '#d0d7de', '#e5ebf0']
        colors = ['#0f766e', '#172026', '#172026', '#1a7f37']
        label = '#57606a'
    assert [rect.get('fill'), rect.get('stroke'), svg.find('{*}path').get('stroke')] == frame
    assert [n.get('fill') for n in text[::2]] == colors
    assert all(n.get('fill') == label for n in text[1::2])
    assert [n.text for n in text] == [
        '253 661', 'Проверенных ответов', '47 955', 'Вопросов в базе',
        '2 338', 'Тестов в 107 курсах', '92%', 'Покрытие за 7 дн.',
    ]
    if theme != 'dark':
        assert response.content == client.get(url).content


@pytest.mark.parametrize('courses,word', [(1, 'курсе'), (11, 'курсах'), (21, 'курсе'), (111, 'курсах')])
def test_course_declension(client, query, courses, word):
    query.return_value['courses'] = courses
    assert f'Тестов в {courses} {word}<' in client.get(ROOT + '/stats-card.svg').text


def test_large_counts_and_no_coverage(client, query):
    query.return_value.update(verified_answers=9999999, questions=9999999, tests=9999999,
                              courses=9999999, coverage_rate_7d=None)
    assert client.get(ROOT + '/stats').json()['coveragePercent'] is None
    assert client.get(ROOT + '/badge/coverage').json()['message'] == '—'
    svg = client.get(ROOT + '/stats-card.svg').text
    assert svg.count('9 999 999') == 4
    assert '>—</text>' in svg


@pytest.mark.asyncio
async def test_single_refresh_under_load(query):
    async def delayed():
        await asyncio.sleep(0)
        return ROW

    query.side_effect = delayed
    cache = public_stats.StatsCache()
    results = await asyncio.gather(*(cache.read() for _ in range(25)))
    assert all(stats.questions == 47955 and not stale for stats, stale in results)
    query.assert_awaited_once()


@pytest.mark.parametrize('warm', [False, True])
def test_expiration_failure_backoff_and_recovery(client, query, monkeypatch, warm):
    clock = 0
    monkeypatch.setattr(public_stats, 'monotonic', lambda: clock)
    if warm:
        prior = client.get(ROOT + '/stats').json()
        clock = 299.99
        assert client.get('/v2/public/badge/questions').json()['message'] == '47 955'
        query.assert_awaited_once()
    clock = 300
    query.side_effect = RuntimeError('secret DB error')
    card = client.get(ROOT + '/stats-card.svg')
    badge = client.get(ROOT + '/badge/questions')
    stats = client.get(ROOT + '/stats')
    for response in (card, badge, stats):
        assert response.status_code == 200
        assert response.headers['cache-control'] == 'no-store'
        assert 'secret' not in response.text
    ElementTree.fromstring(card.content)
    message = '47 955' if warm else '—'
    assert message in card.text
    assert badge.json()['message'] == message
    assert stats.json()['stale'] is True
    if warm:
        assert stats.json() == {**prior, 'stale': True}
    else:
        assert '>Тестов</text>' in card.text
        assert stats.json()['verifiedAnswers'] == 0
        assert stats.json()['updatedAt'] is None
        assert stats.json()['coveragePercent'] is None
    assert query.await_count == 1 + int(warm)
    clock += public_stats.RETRY_SECONDS
    query.side_effect = None
    query.return_value.update(questions=42)
    recovered = client.get(ROOT + '/stats')
    assert recovered.headers['cache-control'] == FRESH
    assert recovered.json()['questions'] == 42
    assert 'stale' not in recovered.json()


@pytest.mark.asyncio
async def test_get_public_stats_sql_includes_stepik_and_excludes_users():
    captured_sql = []

    class FakeConn:
        async def fetchrow(self, sql):
            captured_sql.append(sql)
            return dict(
                verified_answers=13, questions=9, courses=6, tests=7,
                coverage_rate_7d=Decimal('0.92'),
            )

    class FakeAcquire:
        async def __aenter__(self):
            return FakeConn()

        async def __aexit__(self, exc_type, exc, tb):
            return False

    class FakePool:
        def acquire(self, timeout=None):
            return FakeAcquire()

    db = Database()
    db.pool = FakePool()
    result = await db.get_public_stats()

    assert set(result.keys()) == {
        'verified_answers', 'questions', 'courses', 'tests', 'coverage_rate_7d',
    }
    assert len(captured_sql) == 1
    sql = ' '.join(captured_sql[0].split())
    assert sql.count("platform IN ('moodle', 'stepik')") == 2
    assert 'COUNT(DISTINCT (platform, site_host, course_key))' in sql
    assert 'COUNT(DISTINCT (platform, site_host, course_key, test_key))' in sql
    assert 'COUNT(*) FROM lms_answers a JOIN lms_questions q ON q.id = a.qid WHERE q.platform IN (\'moodle\', \'stepik\') AND a.verified > 0' in sql
    assert 'users' not in sql.lower()


def test_stats_payload_lists_stepik_and_strips_private_fields(client):
    data = client.get(ROOT + '/stats').json()
    assert data['platforms'] == ['openedu', 'moodle', 'stepik']
    for forbidden in ('users', 'wau', 'installations', 'active_users', 'site_host', 'token'):
        assert forbidden not in data


@pytest.mark.skipif(not os.getenv('LMS_TEST_DSN'), reason='requires LMS_TEST_DSN')
@pytest.mark.asyncio
async def test_postgres_aggregate_scope_and_seven_calendar_days():
    schema = 'test_public_' + uuid4().hex
    db = Database()
    async with asyncpg.create_pool(os.environ['LMS_TEST_DSN'], min_size=1, max_size=1,
                                   server_settings={'search_path': schema}) as pool:
        db.pool = pool
        await pool.execute(f'CREATE SCHEMA {schema}')
        try:
            await db._init_schema()
            assert (await db.get_public_stats())['coverage_rate_7d'] is None
            await pool.execute("""
                INSERT INTO openedu_v2_courses(course_id) VALUES ('c');
                INSERT INTO openedu_v2_tests(test_key, host, path) VALUES ('t','example.org','/');
                INSERT INTO openedu_v2_questions(test_key, question_key) VALUES ('t','q');
                INSERT INTO openedu_v2_answers(test_key, question_key, answer_key, verified_count)
                VALUES ('t','q','a',5), ('t','q','b',0);
                INSERT INTO lms_questions(platform, site_host, course_key, test_key, question_key, qtype)
                VALUES ('moodle','a.test','c','t','q','choice'), ('moodle','a.test','c','t','r','choice'),
                       ('moodle','a.test','c','u','s','choice'), ('moodle','a.test','d','t','q','choice'),
                       ('moodle','b.test','c','t','q','choice'),
                       ('stepik','a.test','c','t','q','choice'), ('stepik','a.test','c','t','r','choice'),
                       ('stepik','stepik.org','course-1','lesson-2','q1','choice'),
                       ('generic','a.test','c','t','q','choice'),
                       ('canvas','canvas.test','c9','t9','q9','choice');
                INSERT INTO lms_answers(qid,answer_key,response,verified)
                SELECT id,'a','{}',3 FROM lms_questions;
                INSERT INTO lms_answers(qid,answer_key,response,verified)
                SELECT id,'b','{}',0 FROM lms_questions;
                INSERT INTO openedu_v2_query_metrics_daily(metric_date,queries_total,verified_hits,fallback_hits)
                VALUES (CURRENT_DATE,90,80,5), (CURRENT_DATE-6,10,5,2),
                       (CURRENT_DATE-7,100,0,0), (CURRENT_DATE+1,100,0,0);
            """)
            stats = await db.get_public_stats()
            assert stats == dict(
                verified_answers=13, questions=9, courses=6, tests=7, coverage_rate_7d=Decimal('0.92'),
            )
            assert not any(k in stats for k in ('users', 'wau', 'active_users', 'installations'))
            for hits, expected in [(200, 1), (-200, 0), (0, None)]:
                await pool.execute('UPDATE openedu_v2_query_metrics_daily SET verified_hits=$1, queries_total=$2',
                                   hits, 100 if hits else 0)
                assert (await db.get_public_stats())['coverage_rate_7d'] == expected
        finally:
            await pool.execute(f'DROP SCHEMA {schema} CASCADE')
