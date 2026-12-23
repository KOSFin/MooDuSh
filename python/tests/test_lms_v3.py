"""Item 120. Set LMS_TEST_DSN to also exercise a temporary schema on PostgreSQL 16."""
import asyncio
import json
import os
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timezone
from uuid import uuid4

import asyncpg
import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app import lms_v3_db as sql, lms_v3_service as svc, security
from app.config import settings
from app.database import Database, database
from app.lms_v3_schemas import (
    ApplyEvent, Attempt, Batch, QueryItem, Rules, UnknownTask, canonical_host,
)
from app.main import create_app
from conftest import FakeConnection, FakePool

SCOPE = dict(platform='moodle', siteHost='A.EDU.:443', courseKey='/learn|course:42', testKey='cm:731')
CLIENT = dict(extensionVersion='3.5.4', parserVersion='2', profileVersion='moodle-v2')
RULES = dict(schema=1, revision=7, platform='generic', siteHost='a.edu', profile='html-choice-v1',
             pathPrefix='/quiz/', selectors={'root': 'form.quiz', 'prompt': 'div.question > .prompt'},
             features={'apply': False, 'collect': True}, ttlSeconds=3600)


def question(qtype='multichoice', variant='', options=None, slots=None, bank=None, multi=False):
    options = ['B', 'A'] if options is None else options
    schema = {'multi': True, 'slots': slots or []} if multi else slots or []
    fp = svc.digest(['moodle-v2', qtype, ['x + 2'], schema, sorted(options), variant])
    return dict(qtype=qtype, segments=['x + 2'], slots=slots or [], options=options, variant=variant,
                fingerprint=fp, questionKey='mq2_' + svc.digest([fp, bank]), bankId=bank, multi=multi)


def query(**kwargs):
    return dict(question(**kwargs), ref='query', eventId=str(uuid4()))


def attempt(revision=1, selected='A', verdict='correct', **kwargs):
    return dict(ref=f'a{revision}', attemptRef='opaque', stage='review', slot='slot1',
                question=question(**kwargs), selected=selected, revision=revision,
                evidence=[dict(scope='question', kind='state', verdict=verdict)])


def payload(*items, host=None):
    return dict(scope=dict(SCOPE, siteHost=host or SCOPE['siteHost']), client=CLIENT.copy(), items=list(items))


def unknown():
    return dict(ref='x', eventId=str(uuid4()), qtype='plugin', reason='parse_failed',
                structureHash='a'*64, fieldSchema={'radio': 2})


def apply():
    return dict(ref='x', eventId=str(uuid4()), questionKey=question()['questionKey'],
                mode='stick', matchSource='exact', applied=2, total=2, result='full')


@pytest.fixture(autouse=True)
def reset_sites():
    security._lms_site_buckets.clear()
    yield
    security._lms_site_buckets.clear()


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setattr(settings, 'api_bearer_token', 'test')
    monkeypatch.setattr(settings, 'lms_v3_enabled', True)
    monkeypatch.setattr(database, 'pool', FakePool(FakeConnection()))
    return TestClient(create_app(), headers={'Authorization': 'Bearer test'})


@pytest.mark.parametrize('bad', ['x y', 'https://a.edu', 'a.edu/', 'a.edu:65536', 'a..edu', 'x@y', 'x#y', '.', '..', 'a:0', 'a_b.edu', 'a.edu:99999'])
def test_scope(bad):
    assert canonical_host('BÜCHER.DE.:443') == 'xn--bcher-kva.de'
    assert canonical_host('EXAMPLE.com.:8443') == 'example.com:8443'
    with pytest.raises(ValueError):
        canonical_host(bad)


def test_batch_validation_and_auth(client, monkeypatch):
    url = '/api/v3/lms/query'
    for data in (payload(*[query()]*51), payload(dict(query(), extra=1)),
                 dict(payload(query()), extra=1), payload(dict(query(), fingerprint=''))):
        assert client.post(url, json=data).status_code == 422
    assert client.post(url, content=iter([b' '*262144, b'x'])).status_code == 413
    assert client.post(url, headers={'authorization': ''}, json=payload(query())).status_code == 401
    monkeypatch.setattr(settings, 'lms_v3_rate_limit_per_minute', 1)
    limited = client.post(url, json=payload(query()))
    assert limited.status_code == 429 and limited.headers['Retry-After']
    monkeypatch.setattr(settings, 'lms_v3_enabled', False)
    assert client.post(url, json=payload(query())).status_code == 503
    assert client.get('/v3/lms/rules').status_code == 503
    assert client.post('/api/v2/openedu/attempts', json={}).status_code == 422


def test_site_limit_and_alias(client, monkeypatch):
    monkeypatch.setattr(settings, 'lms_v3_site_rate_limit_per_minute', 1)
    response = client.post('/v3/lms/query', json=payload(query(), dict(query(), ref='second')))
    assert response.status_code == 200 and response.json()['requestId']
    assert [r['ref'] for r in response.json()['results']] == ['query', 'second']
    response = client.post('/api/v3/lms/query', json=payload(query(), host='a.edu'))
    assert response.status_code == 429 and response.headers['Retry-After']


@pytest.mark.parametrize('change', [
    {'fieldSchema': {'text': '<div>'}}, {'fieldSchema': {'email': 'a@b.edu'}},
    {'fieldSchema': {'radio': 500000}}, {'reason': '<html>'}, {'raw': 'secret'},
])
def test_unknown_privacy(client, change):
    assert client.post('/api/v3/lms/unknown-tasks', json=payload(dict(unknown(), **change))).status_code == 422


@pytest.mark.parametrize('counts', [(1, 2), (0, 0), (3, 2), (-1, 1)])
def test_full_invariant(client, counts):
    event = dict(apply(), applied=counts[0], total=counts[1])
    assert client.post('/api/v3/lms/apply-events', json=payload(event)).status_code == 422


@pytest.mark.parametrize('selector', ['*', '[hidden]', 'a[href]', ':has(input)', '.password',
                                      '.token', 'https://x', 'javascript:alert(1)', 'div,body',
                                      'input', '.a + .b', '.a ~ .b', '.'+'a'*128])
def test_selector_allowlist(selector):
    with pytest.raises(ValidationError):
        Rules(**dict(RULES, selectors={'root': 'form.quiz', 'prompt': selector}))
    with pytest.raises(ValidationError):
        Rules(**dict(RULES, selectors={'root': 'form.quiz', **{f's{i}': '.x' for i in range(16)}}))


def test_rules_cache(client, monkeypatch):
    row = dict(rules=json.dumps(RULES), revision=7, signature='', expires_at=datetime(2030, 1, 1, tzinfo=timezone.utc))
    database.pool.conn._handler = lambda op, stmt, args: row if 'FROM lms_rules' in stmt else None
    monkeypatch.setattr(settings, 'lms_v3_signing_secret', 'test')
    url = '/api/v3/lms/rules?platform=generic&siteHost=A.edu&profileVersion=html-choice-v1'
    response = client.get(url)
    assert response.status_code == 200 and len(response.json()['signature']) == 64
    headers = {'If-None-Match': response.headers['ETag']}
    assert client.get(url, headers=headers).status_code == 304
    assert client.get(url+'x').status_code == 404
    assert client.get(url+'&unknown=x').status_code == 422
    row['rules'] = json.dumps(dict(RULES, selectors={'root': '*'}))
    assert client.get(url, headers=headers).status_code == 404
    row.clear()
    assert client.get(url).status_code == 404


@pytest.mark.parametrize('url', ['/admin/api/v3/metrics', '/api/admin/api/v3/metrics'])
def test_admin_json_contract(client, url, monkeypatch):
    response = client.get(url, follow_redirects=False)
    assert response.status_code == 401 and response.json()['detail']
    client.cookies.set(security.ADMIN_COOKIE, security.create_admin_cookie_value())
    assert client.get(url).json() == {'windowDays': 7, 'results': []}
    assert database.pool.conn.fetched[-1][0] == sql.METRICS

    def cancel(op, stmt, args):
        if stmt == sql.METRICS:
            raise asyncpg.QueryCanceledError()

    database.pool.conn._handler = cancel
    assert client.get(url).status_code == 503

    @asynccontextmanager
    async def timeout(timeout=None):
        raise TimeoutError()
        yield

    monkeypatch.setattr(database.pool, 'acquire', timeout)
    assert client.get(url).status_code == 503
    monkeypatch.setattr(database, 'pool', None)
    assert client.get(url).status_code == 503


def test_bounded_branches_and_dedup():
    fp, prompt = sql.CANDIDATES.split('UNION ALL')
    for branch, field in ((fp, 'fingerprint'), (prompt, 'prompt_hash')):
        assert sql.SCOPE in branch and f"{field} != ''" in branch
        assert 'ORDER BY completed_count DESC, updated_at DESC, id DESC LIMIT 250)' in branch
        assert 'lms_answers' not in branch
    for stmt in (sql.UNKNOWN, sql.APPLY, sql.EXPOSURE):
        assert 'ON CONFLICT (event_id) DO NOTHING' in stmt
    assert "ON CONFLICT (fingerprint) WHERE fingerprint != '' DO NOTHING RETURNING id" in sql.INSERT_ATTEMPT


@pytest.mark.asyncio
@pytest.mark.parametrize('lock', ['lms_attempt:', 'lms_pstate:'])
async def test_busy_rolls_back_before_attempt(lock):
    events = []

    class Conn(FakeConnection):
        @asynccontextmanager
        async def transaction(self):
            events.append('begin')
            try:
                yield
            except svc.Reject:
                events.append('rollback')
                raise

    def handle(op, stmt, args):
        if 'SELECT 1 FROM lms_attempts' in stmt:
            assert not events and "fingerprint != ''" in stmt
            events.append('precheck')
            return False
        if 'pg_try_advisory_xact_lock' in stmt:
            return lock not in stmt
        assert stmt != sql.INSERT_ATTEMPT

    db = Database()
    db.pool = FakePool(Conn(handle))
    results = await svc.ingest_lms_v3_attempts(db, Batch[Attempt](**payload(attempt(), attempt())), None)
    assert [r['status'] for r in results] == ['busy', 'busy']
    assert events == ['precheck', 'begin', 'rollback']
    obs = svc.prepare(Attempt(**attempt()), (), 'moodle-v2', 'actor')
    obs.fingerprint = ''
    with pytest.raises(svc.Reject, match='empty_fingerprint'):
        await svc.write_observation(db.pool.conn, obs)


@pytest.mark.asyncio
@pytest.mark.parametrize('qtype', sorted(svc.PARAMETRIC))
async def test_variant_and_scope(qtype):
    q = QueryItem(**query(qtype=qtype, variant='a'*64))
    body, fp, key = svc.identity(q, 'moodle-v2')
    row = dict(id=1, question_key=key, body=json.dumps(body), fingerprint=fp, variant=q.variant, qtype=qtype)
    answer = dict(answer_key='a', response='"A"', verified=1, incorrect=0, conflicts=0)

    def handle(op, stmt, args):
        if 'lms_questions' in stmt:
            assert sql.SCOPE in stmt
            if args[1] == 'a.edu':
                return row if stmt == sql.EXACT else [row]
        else:
            return [answer]

    async def lookup(host='a.edu'):
        return (await svc.lookup(FakeConnection(handle), ('moodle', host, 'course:42', 'cm:731'),
                                 'moodle-v2', q))[0]

    assert (await lookup('b.edu'))['status'] == 'miss'
    assert not (await lookup())['autoAllowed']
    answer['verified'] = 2
    assert (await lookup())['autoAllowed']
    for field in ('incorrect', 'conflicts'):
        answer[field] = 1
        assert not (await lookup())['autoAllowed']
        answer[field] = 0
    row['variant'] = 'b'*64
    assert (await lookup())['status'] == 'miss'
    row['variant'] = q.variant
    for field in ('options', 'slots', 'segments'):
        row['body'] = json.dumps(dict(body, **{field: ['other']}))
        assert not (await lookup())['answers']


def test_whole_group_delta_and_conflict():
    item = Attempt(**attempt(selected=['B', 'A'], multi=True))
    _, votes, verdict = svc.contributions(item)
    assert verdict == 'correct' and len(votes) == 1
    assert svc.deltas(1, votes, votes, True)[0][2:] == ('["A","B"]', 0, 0, 0, 0, True)
    item.evidence[0].verdict = 'incorrect'
    _, negative, _ = svc.contributions(item)
    assert len(negative) == 1 and next(iter(negative.values()))['incorrect'] == 1
    item.evidence[0].scope = 'option'
    assert next(iter(svc.contributions(item)[1].values()))['incorrect'] == 0
    item.evidence[0].scope = 'question'
    item.evidence.append(item.evidence[0].model_copy(update={'verdict': 'correct'}))
    assert svc.contributions(item)[2] == 'conflict'


@asynccontextmanager
async def pg_database():
    schema = 'test_lms_' + uuid4().hex
    db = Database()
    async with asyncpg.create_pool(os.environ['LMS_TEST_DSN'], min_size=1, max_size=6,
                                   server_settings={'search_path': schema}) as pool:
        db.pool = pool
        await pool.execute(f'CREATE SCHEMA {schema}')
        try:
            async with pool.acquire() as conn:
                await db._execute_schema_step(conn, sql.LMS_SCHEMA)
                await db._execute_schema_step(conn, sql.LMS_SCHEMA)
                await conn.execute("""CREATE TABLE user_daily_activity (
                    activity_date date, user_id bigint, PRIMARY KEY (activity_date, user_id))""")
                await conn.execute("""CREATE TABLE users (
                    id bigint, latest_extension_version text, latest_build_id text,
                    latest_parser_version text, latest_client_platform text,
                    latest_client_id text, latest_client_seen_at timestamptz)""")
            yield db
        finally:
            await pool.execute(f'DROP SCHEMA {schema} CASCADE')


pg = pytest.mark.skipif(not os.getenv('LMS_TEST_DSN'), reason='requires LMS_TEST_DSN')


@pg
@pytest.mark.asyncio
async def test_pg_votes_scope_telemetry_metrics_and_cleanup():
    async with pg_database() as db:
        pool = db.pool

        async def submit(*items, actor=1):
            results = await svc.ingest_lms_v3_attempts(db, Batch[Attempt](**payload(*items)), actor)
            return [r['status'] for r in results]

        async def lookup(item, host='a.edu'):
            return (await svc.query_lms_v3_solutions(db, Batch[QueryItem](**payload(item, host=host)), 1))[0]

        item = query()
        assert (await lookup(item))['status'] == 'miss'
        assert await submit(attempt(), attempt()) == ['accepted', 'duplicate']
        assert await submit(attempt()) == ['duplicate']
        assert (await lookup(item))['status'] == 'hit'
        assert (await lookup(query(), 'b.edu'))['status'] == 'miss'
        assert await submit(attempt(3, 'B')) == ['accepted']
        assert await submit(attempt(2, 'A')) == ['quarantined']
        assert await pool.fetchval('SELECT count(*) FROM lms_attempts') == 2
        assert await pool.fetchval('SELECT revision FROM lms_participant_state') == 3
        assert (await lookup(query()))['answers'][0]['response'] == 'B'
        assert await submit(attempt(1, 'B'), actor=2) == ['accepted']
        matched = await lookup(query(bank='other'))
        assert matched['matchSource'] == 'fingerprint' and matched['autoAllowed']
        assert await submit(attempt(1, 'B', 'incorrect'), actor=3) == ['accepted']
        assert not (await lookup(query()))['autoAllowed']
        diagnostic = await lookup(query(options=['A', 'B', 'C']))
        assert diagnostic == dict(ref='query', status='miss', matchSource='prompt_only',
                                  answers=[], autoAllowed=False)
        await lookup(dict(query(), questionKey='invalid'))
        task = unknown()
        tasks = Batch[UnknownTask](**payload(task, task, dict(task, eventId=str(uuid4()))))
        assert [r['status'] for r in await svc.record_unknown(db, tasks)] == ['aggregated', 'duplicate', 'aggregated']
        assert await pool.fetchval('SELECT hits FROM lms_unknown_tasks') == 2
        event = apply()
        events = Batch[ApplyEvent](**payload(event, event))
        assert [r['status'] for r in await svc.record_apply(db, events, 1)] == ['accepted', 'duplicate']
        with pytest.raises(ValueError):
            await svc.record_apply(db, Batch[ApplyEvent](**payload(apply(), host='b.edu')), 1)
        with pytest.raises(ValueError):
            mixed = [dict(apply(), eventId=f'00000000-0000-0000-0000-00000000000{i}') for i in [1, 2]]
            mixed[1]['questionKey'] = 'missing'
            await svc.record_apply(db, Batch[ApplyEvent](**payload(*mixed)), 1)
        rows = await pool.fetch(sql.METRICS)
        assert len(rows) == 3
        a, unknown_row, b = rows
        assert a['verified_answers'] == a['wau'] == a['applies'] == a['full_rate'] == 1
        assert a['exposures'] == 6 and a['eligible'] == 5
        assert a['verified_hits'] == 2 and a['coverage'] == 0.4
        assert unknown_row['unknown_tasks'] == 1
        assert b['questions'] == 0 and b['exposures'] == 1 and b['coverage'] == 0
        for table in ('lms_query_exposures', 'lms_apply_events', 'lms_event_dedup'):
            await pool.execute(f"UPDATE {table} SET created_at=now()-interval '31 days'")
            async with pool.acquire() as conn:
                await sql.cleanup_lms_events(conn)
            assert not await pool.fetchval(f'SELECT count(*) FROM {table}')


@pg
@pytest.mark.asyncio
async def test_pg_locks_group_and_concurrency():
    async with pg_database() as db:
        pool = db.pool

        async def submit(revision, actor=1, verdict='correct'):
            item = attempt(revision, ['B', 'A'], verdict, multi=True)
            result = await svc.ingest_lms_v3_attempts(db, Batch[Attempt](**payload(item)), actor)
            return result[0]['status']

        batch = Batch[Attempt](**payload(attempt(selected=['B', 'A'], multi=True)))
        obs = svc.prepare(batch.items[0], batch.scope.params(), CLIENT['profileVersion'], svc.actor_hash(1))
        async with pool.acquire() as conn:
            tx = conn.transaction()
            await tx.start()
            await conn.execute("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
                               'lms_attempt:' + obs.fingerprint)
            assert await submit(1) == 'busy'
            await tx.rollback()
            assert await submit(1) == 'accepted'
            qid = await conn.fetchval('SELECT id FROM lms_questions')
            async with conn.transaction():
                await conn.execute("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
                                   f'lms_pstate:{qid}:{obs.actor}')
                assert await submit(2) == 'busy'
            await conn.execute('UPDATE lms_answers SET incorrect=8')
            assert await submit(2) == 'accepted'
            assert await conn.fetchval('SELECT incorrect FROM lms_answers') == 0
            async with conn.transaction():
                await conn.execute('SELECT * FROM lms_answers FOR UPDATE')
                assert await submit(3) == 'busy'
            assert await submit(3) == 'accepted'
        results = await asyncio.gather(*(submit(4) for _ in range(5)))
        assert results.count('accepted') == 1 and set(results) <= {'accepted', 'duplicate', 'busy'}
        assert await asyncio.gather(*(submit(1, i) for i in range(2, 6))) == ['accepted']*4
        assert await submit(1, 6, 'incorrect') == 'accepted'
        row = await pool.fetchrow('SELECT * FROM lms_answers')
        assert row['verified'] == 5 and row['incorrect'] == 0 and row['conflicts'] == 1
        assert await pool.fetchval('SELECT count(*) FROM lms_answers') == 1
        assert await submit(2, 6) == 'accepted'
        assert await pool.fetchval('SELECT conflicts FROM lms_answers') == 0
        await pool.execute(sql.UPDATE_ANSWERS, qid, row['answer_key'], row['response'], -9, -9, -9, -9, True)
        counts = await pool.fetchrow('SELECT verified, incorrect, selected, conflicts FROM lms_answers')
        assert tuple(counts) == (0, 0, 0, 0)


def test_revision_replaces_vote_and_preserves_input_order(client):
    state = {}
    changes = []

    def handle(op, stmt, args):
        if 'SELECT 1 FROM lms_attempts' in stmt:
            return False
        if 'SELECT revision, contribution' in stmt:
            return state.copy() or None
        if stmt == sql.UPDATE_STATE:
            state.update(revision=args[2], contribution=args[3])
            return args[2]
        if stmt == sql.UPDATE_ANSWERS:
            changes.append(args)

    database.pool.conn._handler = handle
    url = '/v3/lms/attempts'
    first = attempt(1, 'A', 'incorrect')
    second = attempt(2, 'B')
    response = client.post(url, json=payload(second, first, second))
    assert [(r['ref'], r['status']) for r in response.json()['results']] == [
        ('a2', 'accepted'), ('a1', 'accepted'), ('a2', 'duplicate')]
    assert state['revision'] == 2 and len(changes) == 3
    assert {row[2]: row[3:7] for row in changes[1:]} == {'"A"': (0, -1, -1, 0), '"B"': (1, 0, 1, 0)}
    assert changes[1][1] < changes[2][1]
    stale = client.post(url, json=payload(attempt(1)))
    assert stale.json()['results'][0]['reason'] == 'stale_revision'
    assert len(changes) == 3


def test_recompute_identity_and_verdict(client):
    forged = attempt()
    forged['question']['questionKey'] = 'forged'
    missing = attempt(qtype='calculated')
    result = client.post('/api/v3/lms/attempts', json=payload(forged, missing)).json()['results']
    assert [r['reason'] for r in result] == ['identity_mismatch', 'missing_variant']
    item = Attempt(**attempt())
    item.evidence[0].grade = 0.5
    assert svc.contributions(item)[2] == 'conflict'
    item.evidence[0].kind = 'feedback'
    assert svc.contributions(item)[2] == 'unknown'
    assert question(multi=True)['fingerprint'] != question()['fingerprint']


@pytest.mark.asyncio
async def test_retention_and_event_primary_keys():
    db = Database()
    db.pool = FakePool(FakeConnection())
    await db.cleanup_old_records()
    for table in ('lms_query_exposures', 'lms_apply_events', 'lms_event_dedup'):
        stmt, = [s for s, _ in db.pool.conn.executed if 'DELETE FROM ' + table in s]
        assert 'WHERE event_id IN' in stmt and 'SELECT event_id' in stmt
        assert 'LIMIT 5000 FOR UPDATE SKIP LOCKED' in stmt


def test_independent_students_share_site(client, monkeypatch):
    class Users:
        async def get_user_by_token(self, token):
            return {'id': int(token)}

        async def touch_user_activity(self, user_id):
            pass

    monkeypatch.setattr(security, '_db', Users())
    monkeypatch.setattr(settings, 'lms_v3_rate_limit_per_minute', 2)

    def send(user_id):
        return client.post('/api/v3/lms/query', headers={'Authorization': f'Bearer {user_id}'},
                           json=payload(query(), host='elearn.urfu.ru'))

    assert [send(1).status_code for _ in range(3)] == [200, 200, 429]
    assert send(2).status_code == 200
    assert len(security._lms_site_buckets['lms:site:elearn.urfu.ru']) == 3
    assert 'lms:site:elearn.urfu.ru' not in security._rate_buckets


def test_site_lru_capacity_expiration_and_exam_load(monkeypatch):
    from fastapi import HTTPException
    from types import SimpleNamespace
    now = 100
    monkeypatch.setattr(security, 'time', SimpleNamespace(monotonic=lambda: now))
    monkeypatch.setattr(settings, 'lms_v3_site_rate_limit_per_minute', 3000)
    security._rate_buckets['user:1'] = [now]
    for i in range(20001):
        security.enforce_lms_site_limit(f'{i}.edu')
    sites = security._lms_site_buckets
    assert len(sites) == security.LMS_SITE_BUCKETS_MAX_KEYS
    assert security._rate_buckets == {'user:1': [now]}
    assert 'lms:site:0.edu' not in sites
    for _ in range(3000):
        security.enforce_lms_site_limit('exam.edu')
    with pytest.raises(HTTPException) as limited:
        security.enforce_lms_site_limit('exam.edu')
    assert limited.value.status_code == 429
    now += 60
    security.enforce_lms_site_limit('exam.edu')
    assert list(sites['lms:site:exam.edu']) == [now]


def test_unsigned_rules_and_profile_lookup(client, monkeypatch):
    monkeypatch.setattr(settings, 'lms_v3_signing_secret', '')
    row = dict(revision=7, signature='', expires_at=datetime(2030, 1, 1, tzinfo=timezone.utc))

    def handle(op, stmt, args):
        if 'FROM lms_rules' in stmt:
            assert 'profile=$3' in stmt and args[:2] == ('generic', 'a.edu')
            return dict(row, rules=json.dumps(dict(RULES, profile=args[2])))

    database.pool.conn._handler = handle
    url = '/v3/lms/rules?platform=generic&siteHost=a.edu&profileVersion=html-choice-v'
    assert client.get('/api' + url + '1').status_code == 404
    row['signature'] = '   '
    assert client.get(url+'1', headers={'If-None-Match': '*'}).status_code == 404
    row['signature'] = 'published'
    v1 = client.get(url+'1')
    assert v1.status_code == 200 and v1.json()['signature'] == 'published'
    v2 = client.get(url+'2', headers={'If-None-Match': v1.headers['ETag']})
    assert v2.status_code == 200 and v2.json()['profile'] == 'html-choice-v2'


@pytest.mark.asyncio
async def test_real_prompt_only_never_loads_answers():
    q = QueryItem(**query(options=['A', 'B', 'C']))
    previous = QueryItem(**query())
    body, fp, _ = svc.identity(previous, CLIENT['profileVersion'])
    assert fp != q.fingerprint

    def handle(op, stmt, args):
        if stmt == sql.CANDIDATES:
            return [dict(source='prompt_only', body=json.dumps(body), fingerprint=fp)]
        assert stmt == sql.EXACT

    conn = FakeConnection(handle)
    result, verified, eligible = await svc.lookup(conn, (), CLIENT['profileVersion'], q)
    assert result == dict(ref='query', status='miss', matchSource='prompt_only', answers=[], autoAllowed=False)
    assert not verified and eligible
    body['segments'] = ['different']
    assert (await svc.lookup(conn, (), CLIENT['profileVersion'], q))[0]['matchSource'] == 'miss'


def test_ineligible_exposures(client):
    invalid = [query(qtype='calculated'), query(qtype='stack'), dict(query(), questionKey='forged'),
               query(options=[]), query(qtype='unsupported'), query(qtype='essay'), query(qtype='match')]
    response = client.post('/v3/lms/query', json=payload(*invalid, query()))
    assert response.status_code == 200
    rows = [args for stmt, args in database.pool.conn.executed if stmt == sql.EXPOSURE]
    assert len(rows) == len(invalid) + 1 and sum(row[8] for row in rows) == 1
    assert not any(row[9] for row in rows)
    assert {str(row[4]) for row in rows if not row[8]} == {q['eventId'] for q in invalid}


@pytest.mark.parametrize('qtype', [
    'ddmatch', 'match', 'randomsamatch', 'gapselect', 'ddwtos', 'ddimageortext', 'ddmarker',
    'multianswer', 'kprime', 'matrix',
])
def test_group_requires_slots(qtype):
    item = Attempt(**attempt(qtype=qtype, selected=None))
    with pytest.raises(ValueError, match='missing_slots'):
        svc.prepare(item, (), CLIENT['profileVersion'], 'actor')


@pytest.mark.parametrize('qtype,multi,selected', [
    ('multichoiceset', False, ['B', 'A']), ('multichoiceset', True, ['B', 'A']),
    ('oumultiresponse', False, ['B', 'A']), ('oumultiresponse', True, ['B', 'A']),
    ('ordering', False, ['B', 'A']), ('calculated', False, '12.3'),
    ('calculatedsimple', False, '42'), ('calculatedmulti', False, 'B'),
    ('calculatedmulti', True, ['B', 'A']),
])
def test_round_trip_without_slots(client, qtype, multi, selected):
    fields = dict(qtype=qtype, multi=multi, options=['A', 'B'], slots=[])
    if qtype in svc.CALCULATED:
        fields['variant'] = 'b' * 64
        if qtype != 'calculatedmulti':
            fields['options'] = []
    stored = {}
    answers = []

    def handle(op, stmt, args):
        if 'SELECT 1 FROM lms_attempts' in stmt:
            return False
        if stmt == sql.INSERT_QUESTION:
            stored.update(id=1, question_key=args[4], qtype=args[5], variant=args[6],
                          fingerprint=args[7], body=args[9])
        if stmt == sql.EXACT:
            return stored or None
        if stmt == sql.UPDATE_ANSWERS:
            answers.append(dict(answer_key=args[1], response=args[2], verified=args[3],
                                incorrect=args[4], conflicts=args[6]))
        if op == 'fetch' and 'FROM lms_answers' in stmt:
            return answers

    database.pool.conn._handler = handle
    observation = attempt(selected=selected, **fields)
    saved = client.post('/api/v3/lms/attempts', json=payload(observation))
    assert saved.json()['results'][0]['status'] == 'accepted'
    response = client.post('/api/v3/lms/query', json=payload(query(**fields)))
    result, = response.json()['results']
    assert result['status'] == 'hit' and result['matchSource'] == 'exact'
    answer, = result['answers']
    assert answer['response'] == (sorted(selected) if isinstance(selected, list) and qtype != 'ordering' else selected)
    exposure, = [args for stmt, args in database.pool.conn.executed if stmt == sql.EXPOSURE]
    assert exposure[8:10] == (True, True)


def test_ordering_and_mixed_cloze():
    item = Attempt(**attempt(qtype='ordering', slots=[], options=[], selected=None))
    with pytest.raises(ValueError, match='missing_options'):
        svc.prepare(item, (), CLIENT['profileVersion'], 'actor')
    answer = {'text': 'free text', 'dropdown': 'B'}
    item = Attempt(**attempt(qtype='multianswer', slots=list(answer), selected=answer))
    assert svc.contributions(item)[2] == 'correct'
    with pytest.raises(ValueError, match='incomplete_slots'):
        svc.response_for(item.question, {'dropdown': 'B'})
    with pytest.raises(ValueError, match='invalid_slot'):
        svc.response_for(item.question, dict(answer, dropdown=['foreign']))


@pytest.mark.parametrize('grade', [0, 0.5, 1])
@pytest.mark.parametrize('verdict', ['correct', 'partial', 'incorrect'])
def test_grade_verdict_consistency(grade, verdict):
    item = Attempt(**attempt(verdict=verdict))
    item.evidence[0].kind = 'grade'
    item.evidence[0].grade = grade
    _, votes, actual = svc.contributions(item)
    expected = {0: 'incorrect', 0.5: 'partial', 1: 'correct'}[grade]
    if verdict == expected:
        assert actual == verdict
    else:
        vote, = votes.values()
        assert actual == 'conflict' and vote['conflicts'] == 1
        assert vote['incorrect'] == vote['verified'] == 0


def test_selector_tokens():
    for value in ('div.description', 'span.subscript', 'div.curly'):
        Rules(**dict(RULES, selectors={'root': 'form.quiz', 'prompt': value}))
    for value in ('div.hidden', 'div.accessToken', 'div.password-field', '.sesskey', 'div.url',
                  'div.some-url', 'script', '.script', 'div[title]', 'div.javascript'):
        with pytest.raises(ValidationError):
            Rules(**dict(RULES, selectors={'root': 'form.quiz', 'prompt': value}))


@pytest.mark.parametrize('error', [asyncpg.DeadlockDetectedError, asyncpg.SerializationError])
def test_apply_retryable_db_error(client, error):
    def fail(op, stmt, args):
        if stmt == sql.APPLY:
            raise error()

    database.pool.conn._handler = fail
    response = client.post('/v3/lms/apply-events', json=payload(apply()))
    assert response.status_code == 503 and response.headers['Retry-After'] == '2'


@pg
@pytest.mark.asyncio
async def test_pg_rule_profiles_fresh_and_upgrade():
    async with pg_database() as db, db.pool.acquire() as conn:
        async def insert(profile, revision=7):
            await conn.execute("""
                INSERT INTO lms_rules (platform, site_host, profile, revision, rules, signature, expires_at, active)
                VALUES ('generic', 'a.edu', $1, $2, $3::jsonb, 'signed', now()+interval '1 hour', true)
            """, profile, revision, json.dumps(dict(RULES, profile=profile, revision=revision)))

        await insert('html-choice-v1')
        await insert('html-choice-v2')
        with pytest.raises(asyncpg.UniqueViolationError):
            await insert('html-choice-v2', 8)
        # Recreate the preview schema with one valid and one malformed active document.
        await conn.execute("""
            DELETE FROM lms_rules WHERE profile='html-choice-v2';
            ALTER TABLE lms_rules DROP COLUMN profile;
            ALTER TABLE lms_rules ADD PRIMARY KEY (platform, site_host, revision);
            CREATE UNIQUE INDEX idx_lms_rules_current ON lms_rules (platform, site_host) WHERE active;
            INSERT INTO lms_rules (platform, site_host, revision, rules, expires_at, active)
                VALUES ('generic', 'b.edu', 1, '{}', now(), true);
        """)
        await sql.upgrade_rules_profile(conn)
        await sql.upgrade_rules_profile(conn)
        await db._execute_schema_step(conn, sql.LMS_SCHEMA)
        assert not await conn.fetchval("SELECT active FROM lms_rules WHERE site_host='b.edu'")
        await insert('html-choice-v2')
        assert await conn.fetchval('SELECT count(*) FROM lms_rules WHERE active') == 2
        with pytest.raises(asyncpg.UniqueViolationError):
            await insert('html-choice-v1', 8)


def test_http_size_boundary_and_nested_rejections(client):
    url = '/v3/lms/query'
    raw = json.dumps(payload(query())).encode().ljust(262144)
    for size, expected in [(262144, 200), (262145, 413)]:
        data = raw.ljust(size)
        for body in (data, iter([data[:131072], data[131072:]])):
            response = client.post(url, content=body, headers={'content-type': 'application/json'})
            assert response.status_code == expected
    for target in ('scope', 'client', 'item', 'question', 'evidence'):
        data = payload(attempt())
        item = data['items'][0]
        obj = dict(scope=data['scope'], client=data['client'], item=item, question=item['question'],
                   evidence=item['evidence'][0])[target]
        obj['extra'] = 1
        assert client.post('/api/v3/lms/attempts', json=data).status_code == 422
    headers = {'Authorization': '', 'X-Api-Token': 'test'}
    assert client.post(url, json={}, headers=headers).status_code == 401
    assert client.get('/v3/lms/rules', headers=headers).status_code == 401


@pytest.mark.parametrize('host,expected', [
    ('faß.de', 'xn--fa-hia.de'), ('a。edu', 'a.edu'), ('[::1]:443', '[::1]'),
    ('a.edu:00001', 'a.edu:1'), ('a.edu:8443', 'a.edu:8443'),
])
def test_host_review_cases(host, expected):
    assert canonical_host(host) == expected


@pytest.mark.parametrize('qtype', ['calculated', 'calculatedsimple', 'calculatedmulti'])
def test_calculated_invalid_shapes_and_unknown(client, qtype):
    fields = dict(qtype=qtype, variant='b'*64)
    cases = [
        (attempt(qtype=qtype), 'missing_variant'),
        (attempt(**fields, slots=['x'], selected={'x': 'A'}), 'unexpected_slots'),
        (attempt(**fields, selected=['A']), 'invalid_choice' if qtype == 'calculatedmulti' else 'invalid_scalar'),
    ]
    if qtype == 'calculatedmulti':
        cases.extend([(attempt(**fields, options=[]), 'missing_options'),
                      (attempt(**fields, selected='C'), 'invalid_choice')])
    response = client.post('/api/v3/lms/attempts', json=payload(*(item for item, _ in cases)))
    assert [(r['status'], r['reason']) for r in response.json()['results']] == [
        ('quarantined', reason) for _, reason in cases]
    assert not database.pool.conn.fetchrowed
    database.pool.conn._handler = lambda op, stmt, args: dict(id=1, status='new') if stmt == sql.UNKNOWN else None
    response = client.post('/api/v3/lms/unknown-tasks', json=payload(dict(unknown(), qtype=qtype)))
    assert response.json()['results'][0]['status'] == 'aggregated'
    assert database.pool.conn.fetchrowed[-1][1][5] == qtype


@pytest.mark.parametrize('prefix', ['/admin/api/v3', '/api/admin/api/v3'])
def test_admin_unknown_auth_filters_and_privacy(client, prefix, monkeypatch):
    url = prefix + '/unknown-tasks'
    for cookie in ('', 'invalid'):
        client.cookies.set(security.ADMIN_COOKIE, cookie)
        denied = client.get(url, follow_redirects=False)
        metrics = client.get(prefix + '/metrics', follow_redirects=False)
        assert denied.status_code == metrics.status_code == 401
        assert denied.json() == metrics.json()
    assert not database.pool.conn.fetched
    client.cookies.set(security.ADMIN_COOKIE, security.create_admin_cookie_value())
    assert client.get(url).json() == dict(windowDays=14, total=0, items=[], summary={'by_qtype_reason': []})
    assert database.pool.conn.fetched[-1][1] == (14, None, None, None, None, None, 100)

    filters = dict(platform='moodle', site_host='a.edu', qtype='match', reason='parse_failed', status='new')
    client.get(url, params=dict.fromkeys(filters, ''))
    assert database.pool.conn.fetched[-1][1] == (14, None, None, None, None, None, 100)
    group = dict(site_host='a.edu', qtype='match', reason='parse_failed', tasks_count=2, occurrences_total=11)
    row = dict(filters, id=1, occurrences=8, first_seen_at='first', last_seen_at='last')

    def handle(op, stmt, args):
        if stmt == sql.UNKNOWN_SUMMARY:
            return [dict(group, total=2)]
        if stmt == sql.UNKNOWN_ITEMS:
            sample = dict(radio=2, text='secret', slots=True, number=12345678, token='secret',
                          user_id=789, extensionVersion='3.5.4', parserVersion='secret')
            return [dict(row, user_id=789, actor_hash='secret', course_key='private', sample=json.dumps(sample))]

    database.pool.conn._handler = handle
    response = client.get(url, params=dict(filters, days=180, limit=0))
    assert response.json() == dict(windowDays=90, total=2, summary={'by_qtype_reason': [group]},
                                   items=[dict(row, sample_summary={'radio': 2},
                                               extension_version='3.5.4', parser_version=None)])
    assert database.pool.conn.fetched[-1][1] == (90, *filters.values(), 1)
    client.get(url, params={'days': 0, 'limit': 501})
    assert database.pool.conn.fetched[-1][1] == (1, None, None, None, None, None, 500)
    monkeypatch.setattr(database, 'pool', None)
    assert client.get(url).status_code == 503


@pytest.mark.parametrize('sample,counts', [
    ({'radio': 2, 'token': 'secret'}, {'radio': 2}), ('bad json', {}), (42, {}), ('[]', {}),
])
def test_unknown_item_sample_formats(sample, counts):
    row = dict(id=1, platform='moodle', site_host='a.edu', qtype='match', reason='parse_failed',
               status='new', occurrences=1, first_seen_at='first', last_seen_at='last', sample=sample)
    assert svc._unknown_item(row)['sample_summary'] == counts


@pg
@pytest.mark.asyncio
async def test_pg_calculated_and_unknown_admin(monkeypatch):
    monkeypatch.setattr(settings, 'api_bearer_token', 'test')
    monkeypatch.setattr(settings, 'lms_v3_enabled', True)
    async with pg_database() as db, httpx.AsyncClient(
        transport=httpx.ASGITransport(app=create_app()), base_url='https://test',
        headers={'Authorization': 'Bearer test'},
        cookies={security.ADMIN_COOKIE: security.create_admin_cookie_value()},
    ) as api:
        monkeypatch.setattr(database, 'pool', db.pool)
        for qtype, value in [('calculated', '12'), ('calculatedsimple', '3.2'), ('calculatedmulti', 'A')]:
            fields = dict(qtype=qtype, variant='a'*64, options=['A', 'B'] if qtype == 'calculatedmulti' else [])
            saved = await api.post('/api/v3/lms/attempts', json=payload(attempt(**fields, selected=value)))
            assert saved.json()['results'][0]['status'] == 'accepted'
            hit = await api.post('/api/v3/lms/query', json=payload(query(**fields)))
            assert hit.json()['results'][0]['answers'][0]['response'] == value
            report = await api.post('/api/v3/lms/unknown-tasks', json=payload(dict(unknown(), qtype=qtype)))
            assert report.json()['results'][0]['status'] == 'aggregated'
        await api.post('/api/v3/lms/unknown-tasks', json=payload(
            dict(unknown(), qtype='calculated'), dict(unknown(), qtype='calculated', structureHash='b'*64)))
        await db.pool.execute("""
            INSERT INTO lms_unknown_tasks(platform,site_host,course_key,test_key,qtype,reason,structure_hash,
                                          last_seen,sample)
            SELECT 'moodle','a.edu','private','private','plugin'||i,'parse_failed','hash',
                   now() - i * interval '1 day', jsonb_build_object('token',repeat('x',4096))
            FROM generate_series(1,32) i
        """)
        url = '/admin/api/v3/unknown-tasks'
        data = (await api.get(url, params={'days': 90})).json()
        assert data['total'] == len(data['items']) == 36
        assert len(data['summary']['by_qtype_reason']) == 30
        assert data['items'][0]['occurrences'] == 2
        assert data['items'][-1]['qtype'] == 'plugin32'
        assert data['items'][-1]['sample_summary'] == {}
        assert 'private' not in json.dumps(data)
        assert (await api.get(url, params={'days': 1})).json()['total'] == 4
        filters = dict(platform='moodle', site_host='a.edu', qtype='calculated', reason='parse_failed', status='new')
        filtered = (await api.get(url, params=dict(filters, limit=1))).json()
        assert filtered['total'] == 2
        assert filtered['summary']['by_qtype_reason'] == [
            dict(site_host='a.edu', qtype='calculated', reason='parse_failed', tasks_count=2, occurrences_total=3)]
        item, = filtered['items']
        assert item['sample_summary']['radio'] == 2 and item['occurrences'] == 2
        assert item['extension_version'] == '3.5.4' and item['parser_version'] == '2'
        for key in filters:
            assert (await api.get(url, params={key: 'nonmatching'})).json()['total'] == 0


@pytest.mark.parametrize('qtype', sorted(svc.CHOICES - {'truefalse'}))
def test_empty_stored_choice_combination_is_invalid(qtype):
    item = QueryItem(**query(qtype=qtype, multi=True, options=['1: the', '2: the'], variant='a' * 64))
    # Lookup reads stored JSON directly, without the Attempt schema's minimum length.
    with pytest.raises(ValueError, match='invalid_combination'):
        svc.response_for(item, [])


def test_wordselect_position_identity_and_whole_set():
    fields = dict(qtype='wordselect', multi=True, options=['1: the', '2: the'])
    item = Attempt(**attempt(**fields, selected=['2: the', '1: the']))
    obs = svc.prepare(item, (), 'moodle-v2', 'actor')
    assert svc.whole_group(item.question)
    assert list(obs.votes.values())[0]['response'] == '["1: the","2: the"]'
    for overrides in [dict(multi=False), dict(slots=['s1']), dict(options=['1: a', '1: b']),
                      dict(options=[]), dict(selected=[]), dict(selected=['1: the'] * 2), dict(selected='1: the'),
                      dict(selected=['3: the'])]:
        with pytest.raises(ValueError):
            svc.prepare(Attempt(**attempt(**(fields | overrides))), (), 'moodle-v2', 'actor')


@pytest.mark.parametrize('qtype', ['ddmatch', 'ddimageortext', 'stack'])
def test_complete_moodle_response_maps(qtype):
    fields = dict(qtype=qtype, slots=['p1', 'p2'], variant='a' * 64)
    answer = dict(p1='A', p2='B')
    item = Attempt(**attempt(**fields, selected=answer))
    assert svc.prepare(item, (), 'moodle-v2', 'actor').verdict == 'correct'
    item.evidence[0].scope = 'slot'
    assert svc.prepare(item, (), 'moodle-v2', 'actor').verdict == 'unknown'
    for bad in ['A', dict(p1='A'), dict(p1='A', p2='C')]:
        with pytest.raises(ValueError):
            svc.prepare(Attempt(**attempt(**fields, selected=bad)), (), 'moodle-v2', 'actor')
    if qtype == 'ddmatch':
        assert svc.whole_group(item.question)
        for overrides in [dict(options=[]), dict(options=['A', 'A']), dict(slots=['p1', 'p1']),
                          dict(selected=dict(p1=['A'], p2='B'))]:
            with pytest.raises(ValueError):
                svc.prepare(Attempt(**attempt(**(fields | overrides))), (), 'moodle-v2', 'actor')
    if qtype == 'stack':
        scalar = Attempt(**attempt(qtype='stack', variant='b' * 64, selected='2*x', options=[]))
        assert svc.prepare(scalar, (), 'moodle-v2', 'actor').verdict == 'correct'
        scalar.question.variant = ''
        with pytest.raises(ValueError, match='missing_variant'):
            svc.prepare(scalar, (), 'moodle-v2', 'actor')


def test_partial_contradiction_contributions_and_rightanswer():
    cloze_fields = {'qtype': 'multianswer', 'slots': ['p1', 'p2'], 'options': ['A', 'B', 'C']}
    selected_x = {'p1': 'A', 'p2': 'B'}
    ref_y = {'p1': 'A', 'p2': 'C'}

    item = Attempt(**attempt(selected=selected_x, verdict='partial', **cloze_fields))
    _, votes, verdict = svc.contributions(item)
    assert verdict == 'partial'
    (vote_x,) = votes.values()
    assert vote_x['selected'] == 1 and vote_x['conflicts'] == 1
    assert vote_x['verified'] == 0 and vote_x['incorrect'] == 0

    grade_item = Attempt(**attempt(selected=['B', 'A'], verdict='partial', multi=True, options=['A', 'B', 'C']))
    grade_item.evidence[0].kind = 'grade'
    grade_item.evidence[0].grade = 0.5
    _, grade_votes, grade_verdict = svc.contributions(grade_item)
    assert grade_verdict == 'partial'
    (grade_vote,) = grade_votes.values()
    assert grade_vote['conflicts'] == 1 and grade_vote['incorrect'] == 0 and grade_vote['verified'] == 0

    with_ref = Attempt(**attempt(selected=selected_x, verdict='partial', **cloze_fields))
    with_ref.evidence.append(
        with_ref.evidence[0].model_copy(
            update={'scope': 'group', 'kind': 'rightanswer', 'verdict': 'correct', 'response': ref_y}
        )
    )
    _, ref_votes, ref_verdict = svc.contributions(with_ref)
    assert ref_verdict == 'correct'
    by_resp = {json.loads(v['response'])['p2']: v for v in ref_votes.values()}
    assert by_resp['B']['conflicts'] == 1 and by_resp['B']['verified'] == 0 and by_resp['B']['incorrect'] == 0
    assert by_resp['C']['verified'] == 1 and by_resp['C']['conflicts'] == 0 and by_resp['C']['incorrect'] == 0

    same_ref = Attempt(**attempt(selected=selected_x, verdict='partial', **cloze_fields))
    same_ref.evidence.append(
        same_ref.evidence[0].model_copy(
            update={'scope': 'group', 'kind': 'rightanswer', 'verdict': 'correct', 'response': selected_x}
        )
    )
    _, same_votes, same_verdict = svc.contributions(same_ref)
    assert same_verdict == 'conflict'
    (same_vote,) = same_votes.values()
    assert same_vote['verified'] == 0 and same_vote['conflicts'] == 1

    local_only = Attempt(**attempt(selected=selected_x, verdict='partial', **cloze_fields))
    local_only.evidence[0].scope = 'slot'
    _, local_votes, local_verdict = svc.contributions(local_only)
    assert local_verdict == 'unknown'
    assert next(iter(local_votes.values()))['conflicts'] == 0


@pg
@pytest.mark.asyncio
@pytest.mark.parametrize(
    ('fields', 'ans_x', 'ans_y'),
    [
        (
            {'qtype': 'multianswer', 'slots': ['p1', 'p2'], 'options': ['A', 'B', 'C']},
            {'p1': 'A', 'p2': 'B'},
            {'p1': 'A', 'p2': 'C'},
        ),
        (
            {'qtype': 'multichoice', 'multi': True, 'options': ['A', 'B', 'C']},
            ['B', 'A'],
            ['C', 'A'],
        ),
    ],
    ids=['multianswer', 'multichoice-multi'],
)
async def test_pg_partial_contradiction_reversibility_and_rightanswer(fields, ans_x, ans_y):
    async with pg_database() as db:
        pool = db.pool

        async def submit(item, actor):
            res = await svc.ingest_lms_v3_attempts(db, Batch[Attempt](**payload(item)), actor)
            return res[0]['status']

        async def lookup(**extra):
            q_item = query(**(fields | extra))
            return (await svc.query_lms_v3_solutions(db, Batch[QueryItem](**payload(q_item)), 1))[0]

        # 1 correct + 1 partial on the exact same complete response -> ambiguous, conflicts == 1.
        assert await submit(attempt(1, ans_x, 'correct', **fields), actor=1) == 'accepted'
        hit1 = await lookup()
        assert hit1['status'] == 'hit' and not hit1['autoAllowed']
        assert hit1['answers'][0]['verified'] == 1 and hit1['answers'][0]['conflicts'] == 0

        assert await submit(attempt(1, ans_x, 'partial', **fields), actor=2) == 'accepted'
        amb1 = await lookup()
        assert amb1['status'] == 'ambiguous' and not amb1['autoAllowed']
        assert amb1['answers'][0]['verified'] == 1
        assert amb1['answers'][0]['incorrect'] == 0
        assert amb1['answers'][0]['conflicts'] == 1
        verdicts = {r['verdict'] for r in await pool.fetch('SELECT verdict FROM lms_attempts')}
        assert verdicts == {'correct', 'partial'}

        # 2 correct + 1 partial on the exact same complete response -> still ambiguous, autoAllowed False.
        assert await submit(attempt(1, ans_x, 'correct', **fields), actor=3) == 'accepted'
        amb2 = await lookup()
        assert amb2['status'] == 'ambiguous' and not amb2['autoAllowed']
        assert amb2['answers'][0]['verified'] == 2
        assert amb2['answers'][0]['incorrect'] == 0
        assert amb2['answers'][0]['conflicts'] == 1

        # Actor 2 revises from partial on X to correct on X -> conflicts returns to 0, autoAllowed True.
        assert await submit(attempt(2, ans_x, 'correct', **fields), actor=2) == 'accepted'
        restored = await lookup()
        assert restored['status'] == 'hit' and restored['autoAllowed']
        assert restored['answers'][0]['verified'] == 3
        assert restored['answers'][0]['incorrect'] == 0
        assert restored['answers'][0]['conflicts'] == 0

        # Actor 2 switches back to partial on X, then revises to a different response Y -> X recovers cleanly.
        assert await submit(attempt(3, ans_x, 'partial', **fields), actor=2) == 'accepted'
        assert (await lookup())['status'] == 'ambiguous'
        assert await submit(attempt(4, ans_y, 'incorrect', **fields), actor=2) == 'accepted'
        switched = await lookup()
        assert switched['status'] == 'hit' and switched['autoAllowed']
        assert switched['answers'][0]['verified'] == 2 and switched['answers'][0]['conflicts'] == 0

        # Explicit rightanswer Y on a partial attempt for X keeps Y clean while recording conflict on X.
        ref_fields = fields | {'bank': 'partial_ref'}
        partial_with_ref = attempt(1, ans_x, 'partial', **ref_fields)
        partial_with_ref['evidence'].append(
            {'scope': 'group', 'kind': 'rightanswer', 'verdict': 'correct', 'response': ans_y}
        )
        assert await submit(partial_with_ref, actor=2) == 'accepted'
        ref_hit = await lookup(bank='partial_ref')
        assert ref_hit['status'] == 'hit' and not ref_hit['autoAllowed']
        expected_y = sorted(ans_y) if isinstance(ans_y, list) else ans_y
        expected_x = sorted(ans_x) if isinstance(ans_x, list) else ans_x
        assert ref_hit['answers'][0]['response'] == expected_y
        assert ref_hit['answers'][0]['verified'] == 1
        assert ref_hit['answers'][0]['conflicts'] == 0

        ref_qid = await pool.fetchval(
            'SELECT id FROM lms_questions WHERE question_key=$1',
            question(**ref_fields)['questionKey'],
        )
        rows = await pool.fetch(
            'SELECT response, verified, incorrect, selected, conflicts FROM lms_answers WHERE qid=$1',
            ref_qid,
        )
        by_resp = {svc.canonical(json.loads(r['response'])): r for r in rows}
        row_x = by_resp[svc.canonical(expected_x)]
        row_y = by_resp[svc.canonical(expected_y)]
        assert (row_x['verified'], row_x['incorrect'], row_x['selected'], row_x['conflicts']) == (0, 0, 1, 1)
        assert (row_y['verified'], row_y['incorrect'], row_y['selected'], row_y['conflicts']) == (1, 0, 0, 0)

        # Even if a later actor verifies X on a whole_group question, UPDATE_ANSWERS must preserve conflicts on X.
        assert await submit(attempt(1, ans_x, 'correct', **ref_fields), actor=1) == 'accepted'
        ref_amb = await lookup(bank='partial_ref')
        assert ref_amb['status'] == 'ambiguous' and not ref_amb['autoAllowed']
        by_ans = {svc.canonical(a['response']): a for a in ref_amb['answers']}
        assert by_ans[svc.canonical(expected_x)]['conflicts'] == 1
        assert by_ans[svc.canonical(expected_x)]['incorrect'] == 0
        assert by_ans[svc.canonical(expected_y)]['conflicts'] == 0

        # Revising both actors to correct on Y removes X's partial conflict and yields a clean autoAllowed hit on Y.
        assert await submit(attempt(2, ans_y, 'correct', **ref_fields), actor=2) == 'accepted'
        assert await submit(attempt(2, ans_y, 'correct', **ref_fields), actor=1) == 'accepted'
        final_hit = await lookup(bank='partial_ref')
        assert final_hit['status'] == 'hit' and final_hit['autoAllowed']
        assert len(final_hit['answers']) == 1
        assert final_hit['answers'][0]['response'] == expected_y
        assert final_hit['answers'][0]['verified'] == 2 and final_hit['answers'][0]['conflicts'] == 0
        assert (
            await pool.fetchval(
                'SELECT conflicts FROM lms_answers WHERE qid=$1 AND response=$2::jsonb',
                ref_qid,
                svc.canonical(expected_x),
            )
            == 0
        )


def test_capability_header_and_selection_schema_validation(client, monkeypatch):
    cap_header = 'X-Moodush-Lms-Capabilities'
    cap_value = 'selection-stats-v1'

    for prefix in ('/v3/lms', '/api/v3/lms'):
        q_resp = client.post(f'{prefix}/query', json=payload(query()))
        assert q_resp.status_code == 200
        assert q_resp.headers.get(cap_header) == cap_value

        a_resp = client.post(f'{prefix}/attempts', json=payload(attempt()))
        assert a_resp.status_code == 200
        assert a_resp.headers.get(cap_header) == cap_value

    # Unscoped GET /rules (200 and 304) and scoped profile GET /rules (200 and 304).
    row = {
        'rules': json.dumps(RULES),
        'revision': 7,
        'signature': '',
        'expires_at': datetime(2030, 1, 1, tzinfo=UTC),
    }
    database.pool.conn._handler = lambda op, stmt, args: row if 'FROM lms_rules' in stmt else None
    monkeypatch.setattr(settings, 'lms_v3_signing_secret', 'test')

    for prefix in ('/v3/lms', '/api/v3/lms'):
        r_unscoped = client.get(f'{prefix}/rules')
        assert r_unscoped.status_code == 200
        assert r_unscoped.headers.get(cap_header) == cap_value
        r_unscoped_304 = client.get(f'{prefix}/rules', headers={'If-None-Match': r_unscoped.headers['ETag']})
        assert r_unscoped_304.status_code == 304
        assert r_unscoped_304.headers.get(cap_header) == cap_value

        profile_url = f'{prefix}/rules?platform=generic&siteHost=A.edu&profileVersion=html-choice-v1'
        r_scoped = client.get(profile_url)
        assert r_scoped.status_code == 200
        assert r_scoped.headers.get(cap_header) == cap_value
        r_scoped_304 = client.get(profile_url, headers={'If-None-Match': r_scoped.headers['ETag']})
        assert r_scoped_304.status_code == 304
        assert r_scoped_304.headers.get(cap_header) == cap_value

    # CORS exposes the capability header alongside ETag on actual cross-origin responses.
    cors = client.post(
        '/api/v3/lms/query',
        headers={'Origin': 'https://paramext.ruka.me'},
        json=payload(query()),
    )
    assert cors.status_code == 200
    assert cors.headers.get(cap_header) == cap_value
    assert 'X-Moodush-Lms-Capabilities' in cors.headers.get('access-control-expose-headers', '')

    # Backward-compatible optional fields + strict validation.
    legacy = Attempt(**attempt())
    assert legacy.selectionOrigin is None and legacy.attemptSubmitted is None
    valid = Attempt(**(attempt() | {'selectionOrigin': 'independent_submitted', 'attemptSubmitted': True}))
    assert valid.selectionOrigin == 'independent_submitted' and valid.attemptSubmitted is True
    for bad in (
        {'selectionOrigin': 'scraped'},
        {'attemptSubmitted': 'true'},
        {'attemptSubmitted': 1},
        {'unknownExtra': True},
    ):
        assert client.post('/api/v3/lms/attempts', json=payload(attempt() | bad)).status_code == 422


@pg
@pytest.mark.asyncio
async def test_pg_selection_stats_invariants_and_graded_protection():
    async with pg_database() as db:
        pool = db.pool

        def sel_item(
            revision,
            selected,
            *,
            origin='independent_submitted',
            submitted=True,
            evidence=None,
            stage='attempt',
            attempt_ref='att1',
            **q_kwargs,
        ):
            item = {
                'ref': f'r{revision}',
                'attemptRef': attempt_ref,
                'slot': 'slot1',
                'stage': stage,
                'question': question(**q_kwargs),
                'selected': selected,
                'revision': revision,
                'evidence': [] if evidence is None else evidence,
            }
            if origin is not None:
                item['selectionOrigin'] = origin
            if submitted is not None:
                item['attemptSubmitted'] = submitted
            return item

        async def submit(item, actor, *, platform='moodle'):
            data = payload(item)
            data['scope']['platform'] = platform
            res = await svc.ingest_lms_v3_attempts(db, Batch[Attempt](**data), actor)
            return res[0]['status']

        async def lookup(*, platform='moodle', **q_kwargs):
            data = payload(query(**q_kwargs))
            data['scope']['platform'] = platform
            return (await svc.query_lms_v3_solutions(db, Batch[QueryItem](**data), 1))[0]

        # 1. Verified A must NEVER be erased by a later empty-evidence or unknown submission on A or B.
        mc = {'qtype': 'multichoice', 'options': ['A', 'B', 'C']}
        assert await submit(attempt(1, 'A', 'correct', **mc), actor=1) == 'accepted'
        assert (await lookup(**mc))['status'] == 'hit'
        assert (
            await submit(sel_item(2, 'A', evidence=[], attempt_ref='att-empty-a', **mc), actor=1)
            == 'accepted'
        )
        assert (
            await submit(sel_item(3, 'B', evidence=[], attempt_ref='att-empty-b', **mc), actor=1)
            == 'accepted'
        )
        assert (
            await submit(
                sel_item(
                    4,
                    'C',
                    origin=None,
                    submitted=None,
                    evidence=[{'scope': 'question', 'kind': 'state', 'verdict': 'unknown'}],
                    attempt_ref='att-legacy-unknown',
                    **mc,
                ),
                actor=1,
            )
            == 'accepted'
        )
        after_empty = await lookup(**mc)
        assert after_empty['status'] == 'hit' and not after_empty['autoAllowed']
        assert after_empty['answers'][0]['response'] == 'A'
        assert after_empty['answers'][0]['verified'] == 1
        assert after_empty['selectionStats']['totalVotes'] == 1
        assert after_empty['selectionStats']['complete'] is True
        assert after_empty['selectionStats']['items'] == [
            {
                'answerKey': svc.digest(['multichoice', '', 'B']),
                'response': 'B',
                'votes': 1,
                'verified': 0,
                'incorrect': 0,
                'conflicts': 0,
            }
        ]

        # 2. Idempotent repeat, revision switch A -> B, stale revision ignored, assisted/unsubmitted ignored.
        mc2 = {'qtype': 'multichoice', 'options': ['A', 'B', 'C'], 'bank': 'invariants'}
        assert await submit(sel_item(1, 'A', attempt_ref='u2-1', **mc2), actor=2) == 'accepted'
        assert await submit(sel_item(2, 'A', attempt_ref='u2-2', **mc2), actor=2) == 'accepted'
        q2 = await lookup(**mc2)
        assert q2['status'] == 'miss' and q2['answers'] == [] and not q2['autoAllowed']
        assert q2['selectionStats']['totalVotes'] == 1
        assert q2['selectionStats']['items'][0]['response'] == 'A'
        assert q2['selectionStats']['items'][0]['votes'] == 1

        # Switch A -> B with higher revision: A becomes 0 (deleted), B becomes 1.
        assert await submit(sel_item(3, 'B', attempt_ref='u2-3', **mc2), actor=2) == 'accepted'
        q2_sw = await lookup(**mc2)
        assert q2_sw['selectionStats']['totalVotes'] == 1
        assert [(i['response'], i['votes']) for i in q2_sw['selectionStats']['items']] == [('B', 1)]

        # Older revision is ignored for selection stats.
        assert await submit(sel_item(2, 'C', attempt_ref='u2-stale', **mc2), actor=2) == 'accepted'
        q2_stale = await lookup(**mc2)
        assert [(i['response'], i['votes']) for i in q2_stale['selectionStats']['items']] == [('B', 1)]

        # Assisted, none, or attemptSubmitted=False do NOT write to lms_selection_stats.
        assert await submit(sel_item(1, 'C', origin='assisted', attempt_ref='u3', **mc2), actor=3) == 'accepted'
        assert await submit(sel_item(1, 'C', origin='none', attempt_ref='u4', **mc2), actor=4) == 'accepted'
        assert await submit(sel_item(1, 'C', submitted=False, attempt_ref='u5', **mc2), actor=5) == 'accepted'
        assert await submit(sel_item(1, 'C', origin=None, submitted=None, attempt_ref='u6', **mc2), actor=6) == 'accepted'
        q2_guarded = await lookup(**mc2)
        assert q2_guarded['selectionStats']['totalVotes'] == 1

        # Contradicting incorrect/partial on selected in the same observation does NOT add a selection vote.
        assert (
            await submit(
                sel_item(
                    1,
                    'C',
                    stage='review',
                    attempt_ref='u7',
                    evidence=[{'scope': 'question', 'kind': 'state', 'verdict': 'incorrect'}],
                    **mc2,
                ),
                actor=7,
            )
            == 'accepted'
        )
        assert (
            await submit(
                sel_item(
                    1,
                    'A',
                    stage='review',
                    attempt_ref='u8',
                    evidence=[{'scope': 'question', 'kind': 'state', 'verdict': 'partial'}],
                    **mc2,
                ),
                actor=8,
            )
            == 'accepted'
        )
        q2_neg = await lookup(**mc2)
        assert q2_neg['selectionStats']['totalVotes'] == 1
        assert q2_neg['selectionStats']['complete'] is True
        assert q2_neg['incorrectStats'] == [
            {'answerKey': svc.digest(['multichoice', '', 'C']), 'response': 'C', 'incorrect': 1},
        ]
        assert q2_neg['incorrectStatsQuestionKey'] == question(**mc2)['questionKey']
        sel_by_resp = {i['response']: i for i in q2_neg['selectionStats']['items']}
        assert sel_by_resp['B']['votes'] == 1
        assert sel_by_resp['C']['votes'] == 0 and sel_by_resp['C']['incorrect'] == 1
        assert sel_by_resp['A']['votes'] == 0 and sel_by_resp['A']['conflicts'] == 1

        # Actor 2 gets graded incorrect on B -> B keeps its 1 selection vote AND joins incorrect=1 in selectionStats.
        assert (
            await submit(
                attempt(4, 'B', 'incorrect', **mc2) | {'attemptRef': 'u2-3'},
                actor=2,
            )
            == 'accepted'
        )
        q2_joined = await lookup(**mc2)
        assert q2_joined['selectionStats']['items'][0]['response'] == 'B'
        assert q2_joined['selectionStats']['items'][0]['votes'] == 1
        assert q2_joined['selectionStats']['items'][0]['incorrect'] == 1
        assert {i['response'] for i in q2_joined['incorrectStats']} == {'B', 'C'}
        assert all(i['incorrect'] > 0 for i in q2_joined['incorrectStats'])

        # Review mismatch retraction: actor 9 submits independent A for att-retract, then review shows B -> A retracted.
        assert await submit(sel_item(1, 'A', attempt_ref='att-retract', **mc2), actor=9) == 'accepted'
        assert (await lookup(**mc2))['selectionStats']['totalVotes'] == 2
        review_mismatch = attempt(2, 'B', 'incorrect', **mc2) | {'attemptRef': 'att-retract', 'stage': 'review'}
        assert await submit(review_mismatch, actor=9) == 'accepted'
        q2_retracted = await lookup(**mc2)
        assert q2_retracted['selectionStats']['totalVotes'] == 1
        retracted_by_resp = {i['response']: i for i in q2_retracted['selectionStats']['items']}
        assert retracted_by_resp['B']['votes'] == 1
        assert retracted_by_resp['A']['votes'] == 0 and retracted_by_resp['A']['conflicts'] == 1
        assert retracted_by_resp['C']['votes'] == 0 and retracted_by_resp['C']['incorrect'] == 1

        # Non-exact fingerprint fallback (different bankId) and prompt_only NEVER return selectionStats/incorrectStats.
        fallback_fp = await lookup(qtype='multichoice', options=['A', 'B', 'C'], bank='different-bank')
        assert 'selectionStats' not in fallback_fp and 'incorrectStats' not in fallback_fp
        prompt_only = await lookup(qtype='multichoice', options=['A', 'B', 'C', 'D'], bank='invariants')
        assert prompt_only['matchSource'] == 'prompt_only'
        assert 'selectionStats' not in prompt_only and 'incorrectStats' not in prompt_only

        # Stepik remains completely untouched.
        assert (
            await submit(
                sel_item(1, 'A', attempt_ref='st1', **mc2),
                actor=10,
                platform='stepik',
            )
            == 'accepted'
        )
        stepik_res = await lookup(platform='stepik', **mc2)
        assert stepik_res == {'ref': 'query', 'status': 'miss', 'matchSource': 'miss', 'answers': [], 'autoAllowed': False}
        assert not await pool.fetchval(
            """SELECT count(*) FROM lms_selection_stats s
               JOIN lms_questions q ON q.id=s.qid WHERE q.platform='stepik'"""
        )


@pg
@pytest.mark.asyncio
async def test_pg_selection_stats_100_votes_truncation_and_freetext_block():
    async with pg_database() as db:
        pool = db.pool

        async def submit(item, actor):
            res = await svc.ingest_lms_v3_attempts(db, Batch[Attempt](**payload(item)), actor)
            return res[0]['status']

        async def lookup(**q_kwargs):
            return (await svc.query_lms_v3_solutions(db, Batch[QueryItem](**payload(query(**q_kwargs))), 1))[0]

        def independent(selected, actor_tag, **q_kwargs):
            return {
                'ref': 's1',
                'attemptRef': f'att-{actor_tag}',
                'slot': 'slot1',
                'stage': 'attempt',
                'question': question(**q_kwargs),
                'selected': selected,
                'revision': 1,
                'evidence': [],
                'selectionOrigin': 'independent_submitted',
                'attemptSubmitted': True,
            }

        # 1. 100 independent votes with 0 verified -> status == 'miss', autoAllowed == False, totalVotes == 100.
        mc = {'qtype': 'multichoice', 'options': ['A', 'B'], 'bank': 'hundred'}
        for actor in range(1, 101):
            choice = 'A' if actor <= 80 else 'B'
            assert await submit(independent(choice, f'h-{actor}', **mc), actor=actor) == 'accepted'
        res_100 = await lookup(**mc)
        assert res_100['status'] == 'miss'
        assert res_100['matchSource'] == 'miss'
        assert res_100['answers'] == []
        assert res_100['autoAllowed'] is False
        stats_100 = res_100['selectionStats']
        assert stats_100['questionKey'] == question(**mc)['questionKey']
        assert stats_100['totalVotes'] == 100
        assert stats_100['complete'] is True
        assert [(i['response'], i['votes']) for i in stats_100['items']] == [('A', 80), ('B', 20)]
        assert not await pool.fetchval(
            'SELECT verified_hit FROM lms_query_exposures WHERE question_key=$1 ORDER BY created_at DESC LIMIT 1',
            question(**mc)['questionKey'],
        )

        # 2. >20 unique answers -> len(items) == 20, complete is False, totalVotes is exact across all 22 answers.
        many_opts = [f'Opt{i:02d}' for i in range(1, 23)]
        mc_many = {'qtype': 'multichoice', 'options': many_opts, 'bank': 'many22'}
        actor_id = 1000
        for idx, opt in enumerate(many_opts):
            votes_for_opt = 3 if idx == 0 else 2 if idx == 1 else 1
            for _ in range(votes_for_opt):
                actor_id += 1
                assert await submit(independent(opt, f'm-{actor_id}', **mc_many), actor=actor_id) == 'accepted'
        res_many = await lookup(**mc_many)
        stats_many = res_many['selectionStats']
        assert stats_many['complete'] is False
        assert stats_many['totalVotes'] == 3 + 2 + 20
        assert len(stats_many['items']) == 20
        assert stats_many['items'][0]['response'] == 'Opt01' and stats_many['items'][0]['votes'] == 3
        assert stats_many['items'][1]['response'] == 'Opt02' and stats_many['items'][1]['votes'] == 2

        # 3. Free-text qtypes and text-Cloze are excluded from lms_selection_stats / selectionStats / incorrectStats.
        free_cases = [
            ({'qtype': 'shortanswer', 'options': [], 'bank': 'ft-sa'}, 'my secret essay'),
            ({'qtype': 'numerical', 'options': [], 'bank': 'ft-num'}, '42.5'),
            ({'qtype': 'calculated', 'options': [], 'variant': 'a' * 64, 'bank': 'ft-calc'}, '12.3'),
            ({'qtype': 'calculatedsimple', 'options': [], 'variant': 'b' * 64, 'bank': 'ft-cs'}, '9'),
            ({'qtype': 'calculatedmulti', 'options': ['A', 'B'], 'variant': 'c' * 64, 'bank': 'ft-cm'}, 'A'),
            ({'qtype': 'stack', 'options': [], 'variant': 'd' * 64, 'bank': 'ft-stack'}, 'x^2 + 1'),
            ({'qtype': 'multianswer', 'slots': ['p1'], 'options': [], 'bank': 'ft-cloze-text'}, {'p1': 'typed prose'}),
            (
                {'qtype': 'multianswer', 'slots': ['p1', 'p2'], 'options': ['A', 'B'], 'bank': 'ft-cloze-mixed'},
                {'p1': 'typed prose', 'p2': 'A'},
            ),
        ]
        for q_fields, ans in free_cases:
            assert await submit(independent(ans, q_fields['bank'], **q_fields), actor=500) == 'accepted'
            assert await submit(attempt(1, ans, 'incorrect', **q_fields), actor=501) == 'accepted'
            q_res = await lookup(**q_fields)
            assert 'selectionStats' not in q_res, q_fields
            assert 'incorrectStats' not in q_res, q_fields

        # Closed-choice multianswer (all slot values from options) IS stored and returned.
        closed_cloze = {'qtype': 'multianswer', 'slots': ['p1', 'p2'], 'options': ['A', 'B'], 'bank': 'cloze-closed'}
        assert await submit(independent({'p1': 'A', 'p2': 'B'}, 'cc-1', **closed_cloze), actor=600) == 'accepted'
        res_closed = await lookup(**closed_cloze)
        assert res_closed['selectionStats']['totalVotes'] == 1
        assert res_closed['selectionStats']['items'][0]['response'] == {'p1': 'A', 'p2': 'B'}


@pg
@pytest.mark.asyncio
async def test_pg_p0_empty_options_blocked_and_all_closed_qtypes_allowed():
    async with pg_database() as db:
        pool = db.pool

        async def submit(item, actor):
            res = await svc.ingest_lms_v3_attempts(db, Batch[Attempt](**payload(item)), actor)
            return res[0]['status']

        async def lookup(**q_kwargs):
            return (await svc.query_lms_v3_solutions(db, Batch[QueryItem](**payload(query(**q_kwargs))), 1))[0]

        def independent(selected, tag, **q_kwargs):
            return {
                'ref': 's1',
                'attemptRef': f'att-{tag}',
                'slot': 'slot1',
                'stage': 'attempt',
                'question': question(**q_kwargs),
                'selected': selected,
                'revision': 1,
                'evidence': [],
                'selectionOrigin': 'independent_submitted',
                'attemptSubmitted': True,
            }

        # P0-1: Slotted structured types with empty options must NEVER publish prose in selectionStats/incorrectStats.
        for qtype in ('match', 'randomsamatch', 'gapselect', 'ddwtos', 'ddimageortext'):
            q_fields = {'qtype': qtype, 'slots': ['p1'], 'options': [], 'bank': f'empty-{qtype}'}
            prose = {'p1': 'sample prose'}
            assert await submit(independent(prose, f'ind-{qtype}', **q_fields), actor=1) == 'accepted'
            assert await submit(attempt(1, prose, 'incorrect', **q_fields), actor=2) == 'accepted'
            res = await lookup(**q_fields)
            assert 'selectionStats' not in res, qtype
            assert 'incorrectStats' not in res, qtype
        assert await pool.fetchval('SELECT count(*) FROM lms_selection_stats') == 0

        # Valid closed-choice submissions across all 13 allowed qtypes succeed and round-trip in selectionStats.
        valid_cases = [
            ({'qtype': 'multichoice', 'options': ['A', 'B'], 'bank': 'ok-mc'}, 'A'),
            ({'qtype': 'multichoice', 'multi': True, 'options': ['A', 'B'], 'bank': 'ok-mcm'}, ['A', 'B']),
            ({'qtype': 'multichoiceset', 'multi': True, 'options': ['A', 'B'], 'bank': 'ok-mcs'}, ['A', 'B']),
            ({'qtype': 'oumultiresponse', 'multi': True, 'options': ['A', 'B'], 'bank': 'ok-ou'}, ['A']),
            ({'qtype': 'truefalse', 'options': ['False', 'True'], 'bank': 'ok-tf'}, 'True'),
            ({'qtype': 'wordselect', 'multi': True, 'options': ['1: cat', '2: dog'], 'bank': 'ok-ws'}, ['1: cat']),
            ({'qtype': 'ordering', 'options': ['A', 'B'], 'bank': 'ok-ord'}, ['B', 'A']),
            ({'qtype': 'match', 'slots': ['p1'], 'options': ['Blue', 'Red'], 'bank': 'ok-m'}, {'p1': 'Blue'}),
            ({'qtype': 'randomsamatch', 'slots': ['p1'], 'options': ['Blue', 'Red'], 'bank': 'ok-rm'}, {'p1': 'Red'}),
            ({'qtype': 'gapselect', 'slots': ['p1'], 'options': ['Blue', 'Red'], 'bank': 'ok-gs'}, {'p1': 'Blue'}),
            ({'qtype': 'ddwtos', 'slots': ['p1'], 'options': ['Blue', 'Red'], 'bank': 'ok-ddw'}, {'p1': 'Red'}),
            ({'qtype': 'ddmatch', 'slots': ['p1'], 'options': ['Blue', 'Red'], 'bank': 'ok-ddm'}, {'p1': 'Blue'}),
            (
                {'qtype': 'ddimageortext', 'slots': ['p1'], 'options': ['Blue', 'Red'], 'bank': 'ok-ddi'},
                {'p1': 'Red'},
            ),
            (
                {'qtype': 'multianswer', 'slots': ['p1'], 'options': ['Blue', 'Red'], 'bank': 'ok-ma'},
                {'p1': 'Blue'},
            ),
        ]
        for q_fields, ans in valid_cases:
            assert await submit(independent(ans, q_fields['bank'], **q_fields), actor=10) == 'accepted'
            res = await lookup(**q_fields)
            assert res['selectionStats']['totalVotes'] == 1, q_fields
            assert res['selectionStats']['items'][0]['response'] == ans, q_fields


@pg
@pytest.mark.asyncio
async def test_pg_p0_batched_query_constant_stats_roundtrips():
    async with pg_database() as db:
        pool = db.pool
        questions = [
            {'qtype': 'multichoice', 'options': ['A', 'B'], 'bank': f'batch-q-{i}'}
            for i in range(20)
        ]
        for i, q_fields in enumerate(questions):
            ind = {
                'ref': f's{i}',
                'attemptRef': f'att-{i}',
                'slot': 'slot1',
                'stage': 'attempt',
                'question': question(**q_fields),
                'selected': 'A',
                'revision': 1,
                'evidence': [],
                'selectionOrigin': 'independent_submitted',
                'attemptSubmitted': True,
            }
            assert (await svc.ingest_lms_v3_attempts(db, Batch[Attempt](**payload(ind)), 1))[0]['status'] == 'accepted'
            assert (
                await svc.ingest_lms_v3_attempts(db, Batch[Attempt](**payload(attempt(1, 'B', 'incorrect', **q_fields))), 2)
            )[0]['status'] == 'accepted'

        batch_items = [query(**q_fields) | {'ref': f'q{i}'} for i, q_fields in enumerate(questions)]
        async with pool.acquire() as conn:
            log_queries = []

            def on_query(record):
                log_queries.append(record.query)

            conn.add_query_logger(on_query)

            class SingleConnPool:
                @asynccontextmanager
                async def acquire(self, timeout=None):
                    yield conn

            logged_db = Database()
            logged_db.pool = SingleConnPool()
            results = await svc.query_lms_v3_solutions(logged_db, Batch[QueryItem](**payload(*batch_items)), 1)
            conn.remove_query_logger(on_query)

        assert len(results) == 20
        for res in results:
            assert res['selectionStats']['totalVotes'] == 1
            by_resp = {item['response']: item for item in res['selectionStats']['items']}
            assert by_resp['A']['votes'] == 1 and by_resp['B']['votes'] == 0 and by_resp['B']['incorrect'] == 1
            assert res['incorrectStats'][0]['response'] == 'B'

        sel_queries = [q for q in log_queries if q == sql.QUERY_SELECTION_STATS_BATCH]
        neg_queries = [q for q in log_queries if q == sql.QUERY_NEGATIVE_STATS_BATCH]
        assert len(sel_queries) == 1
        assert len(neg_queries) == 1
        assert len(sel_queries) + len(neg_queries) <= 2


@pg
@pytest.mark.asyncio
async def test_pg_p1_zero_vote_conflicts_tombstone_review_dedup_stepik_and_ambiguous_extras():
    async with pg_database() as db:
        pool = db.pool

        async def submit(item, actor, *, platform='moodle'):
            data = payload(item)
            data['scope']['platform'] = platform
            return (await svc.ingest_lms_v3_attempts(db, Batch[Attempt](**data), actor))[0]

        async def lookup(*, platform='moodle', **q_kwargs):
            data = payload(query(**q_kwargs))
            data['scope']['platform'] = platform
            return (await svc.query_lms_v3_solutions(db, Batch[QueryItem](**data), 1))[0]

        def sel_item(
            revision,
            selected,
            *,
            origin='independent_submitted',
            submitted=True,
            evidence=None,
            stage='attempt',
            attempt_ref='att1',
            **q_kwargs,
        ):
            item = {
                'ref': f'r{revision}',
                'attemptRef': attempt_ref,
                'slot': 'slot1',
                'stage': stage,
                'question': question(**q_kwargs),
                'selected': selected,
                'revision': revision,
                'evidence': [] if evidence is None else evidence,
            }
            if origin is not None:
                item['selectionOrigin'] = origin
            if submitted is not None:
                item['attemptSubmitted'] = submitted
            return item

        # P1-1 + R2-2: Vote on A + partial conflict (0 votes) on B surfaces B in selectionStats.items (votes=0)
        # without polluting incorrectStats (which strictly requires incorrect > 0).
        p1_q = {'qtype': 'multichoice', 'options': ['A', 'B'], 'bank': 'p1-1-zero-vote-conflict'}
        assert (await submit(sel_item(1, 'A', attempt_ref='a1', **p1_q), actor=1))['status'] == 'accepted'
        assert (await submit(attempt(1, 'B', 'partial', **p1_q), actor=2))['status'] == 'accepted'
        res_p1 = await lookup(**p1_q)
        assert res_p1['selectionStats']['totalVotes'] == 1
        assert res_p1['selectionStats']['complete'] is True
        items_p1 = {i['response']: i for i in res_p1['selectionStats']['items']}
        assert items_p1['A']['votes'] == 1 and items_p1['A']['conflicts'] == 0
        assert items_p1['B']['votes'] == 0 and items_p1['B']['conflicts'] == 1 and items_p1['B']['incorrect'] == 0
        assert 'incorrectStats' not in res_p1
        assert 'conflictStats' not in res_p1

        # P1-2: Retraction keeps a revision tombstone so a delayed lower-revision retry cannot resurrect A.
        p2_q = {'qtype': 'multichoice', 'options': ['A', 'B', 'C'], 'bank': 'p1-2-tombstone'}
        assert (await submit(sel_item(5, 'A', attempt_ref='att-t', **p2_q), actor=1))['status'] == 'accepted'
        assert (await lookup(**p2_q))['selectionStats']['totalVotes'] == 1
        rev_b = attempt(6, 'B', 'incorrect', **p2_q) | {'attemptRef': 'att-t', 'stage': 'review'}
        assert (await submit(rev_b, actor=1))['status'] == 'accepted'
        assert 'selectionStats' not in await lookup(**p2_q)
        # Delayed lower-revision retry (rev 4) must NOT resurrect A.
        assert (await submit(sel_item(4, 'A', attempt_ref='att-t-old', **p2_q), actor=1))['status'] == 'accepted'
        assert 'selectionStats' not in await lookup(**p2_q)
        # A strictly newer independent submission (rev 7) CAN record C cleanly.
        assert (await submit(sel_item(7, 'C', attempt_ref='att-t-new', **p2_q), actor=1))['status'] == 'accepted'
        res_p2 = await lookup(**p2_q)
        assert res_p2['selectionStats']['totalVotes'] == 1
        assert {i['response']: i['votes'] for i in res_p2['selectionStats']['items']}['C'] == 1

        # P1-3a: Independent A at rev 5 followed by qualifying independent submitted correct review B at rev 5
        # for the same attempt must replace A with B (not retain A).
        p3a_q = {'qtype': 'multichoice', 'options': ['A', 'B'], 'bank': 'p1-3a-qualifying-review'}
        assert (await submit(sel_item(5, 'A', attempt_ref='att-same', **p3a_q), actor=1))['status'] == 'accepted'
        qual_rev = sel_item(
            5,
            'B',
            stage='review',
            attempt_ref='att-same',
            evidence=[{'scope': 'question', 'kind': 'state', 'verdict': 'correct'}],
            **p3a_q,
        )
        assert (await submit(qual_rev, actor=1))['status'] == 'accepted'
        res_p3a = await lookup(**p3a_q)
        assert res_p3a['status'] == 'hit' and res_p3a['answers'][0]['response'] == 'B'
        assert res_p3a['selectionStats']['totalVotes'] == 1
        assert [(i['response'], i['votes']) for i in res_p3a['selectionStats']['items']] == [('B', 1)]

        # P1-3b: Independent selection channel and graded channel have separate revision histories.
        p3b_q = {'qtype': 'multichoice', 'options': ['A', 'B'], 'bank': 'p1-3b-decoupled-revisions'}
        assert (await submit(attempt(10, 'A', 'correct', **p3b_q), actor=1))['status'] == 'accepted'
        # Lower revision graded+independent observation (rev 5 < graded rev 10) must NOT alter graded state
        # AND must STILL record the independent selection vote.
        low_rev_both = sel_item(
            5,
            'B',
            stage='review',
            attempt_ref='att-decoupled',
            evidence=[{'scope': 'question', 'kind': 'state', 'verdict': 'correct'}],
            **p3b_q,
        )
        assert (await submit(low_rev_both, actor=1))['status'] == 'accepted'
        res_p3b = await lookup(**p3b_q)
        assert res_p3b['status'] == 'hit' and res_p3b['answers'][0]['response'] == 'A'
        assert res_p3b['selectionStats']['totalVotes'] == 1
        assert [(i['response'], i['votes']) for i in res_p3b['selectionStats']['items']] == [('B', 1)]
        # Pure stale graded retry (no selection mutation) is still quarantined as stale_revision.
        stale_only = await submit(attempt(5, 'B', 'correct', **p3b_q) | {'attemptRef': 'att-stale-only'}, actor=1)
        assert stale_only['status'] == 'quarantined' and stale_only['reason'] == 'stale_revision'

        # P1-4: Legacy same-stage empty attempt followed by graded correct on identical fields must NOT dedup the grade.
        p4_q = {'qtype': 'multichoice', 'options': ['A', 'B'], 'bank': 'p1-4-legacy-dedup'}
        empty_legacy = attempt(1, 'A', 'correct', **p4_q) | {'stage': 'attempt', 'evidence': []}
        graded_legacy = attempt(1, 'A', 'correct', **p4_q) | {'stage': 'attempt'}
        assert (await submit(empty_legacy, actor=1))['status'] == 'accepted'
        assert (await submit(empty_legacy, actor=1))['status'] == 'duplicate'
        assert (await submit(graded_legacy, actor=1))['status'] == 'accepted'
        assert (await submit(graded_legacy, actor=1))['status'] == 'duplicate'
        assert (await lookup(**p4_q))['status'] == 'hit'

        # P1-5: Stepik retains exact origin/main behavior on partial (conflicts == 0) and unknown (replaces state).
        p5_q = {'qtype': 'multichoice', 'options': ['A', 'B'], 'bank': 'p1-5-stepik'}
        assert (await submit(attempt(1, 'A', 'correct', **p5_q), actor=1, platform='stepik'))['status'] == 'accepted'
        assert (await submit(attempt(1, 'A', 'partial', **p5_q), actor=2, platform='stepik'))['status'] == 'accepted'
        stepik_after_partial = await lookup(platform='stepik', **p5_q)
        assert stepik_after_partial['status'] == 'hit'
        assert stepik_after_partial['answers'][0]['conflicts'] == 0
        stepik_unknown = attempt(2, 'A', 'correct', **p5_q) | {'evidence': []}
        assert (await submit(stepik_unknown, actor=1, platform='stepik'))['status'] == 'accepted'
        assert (await lookup(platform='stepik', **p5_q))['status'] == 'miss'

        # P1-6a: 51+ verified buckets (ambiguous early exit) still returns selectionStats/incorrectStats.
        opts_55 = [f'O{i:02d}' for i in range(55)]
        p6_q = {'qtype': 'multichoice', 'options': opts_55, 'bank': 'p1-6-overflow'}
        assert (await submit(sel_item(1, 'O00', attempt_ref='ov-s', **p6_q), actor=1))['status'] == 'accepted'
        p6_qid = await pool.fetchval(
            'SELECT id FROM lms_questions WHERE question_key=$1',
            question(**p6_q)['questionKey'],
        )
        for i in range(51):
            resp = opts_55[i]
            ak = svc.digest(['multichoice', '', resp])
            await pool.execute(
                'INSERT INTO lms_answers(qid, answer_key, response, verified) VALUES($1,$2,$3::jsonb,1)',
                p6_qid,
                ak,
                svc.canonical(resp),
            )
        res_p6_ov = await lookup(**p6_q)
        assert res_p6_ov['status'] == 'ambiguous' and res_p6_ov['autoAllowed'] is False
        assert res_p6_ov['selectionStats']['totalVotes'] == 1
        assert res_p6_ov['selectionStats']['items'][0]['response'] == 'O00'

        # P1-6b: Invalid verified row (ambiguous early exit) still returns selectionStats.
        p6b_q = {'qtype': 'multichoice', 'options': ['A', 'B'], 'bank': 'p1-6-invalid-verified'}
        assert (await submit(sel_item(1, 'A', attempt_ref='iv-s', **p6b_q), actor=1))['status'] == 'accepted'
        p6b_qid = await pool.fetchval(
            'SELECT id FROM lms_questions WHERE question_key=$1',
            question(**p6b_q)['questionKey'],
        )
        await pool.execute(
            'INSERT INTO lms_answers(qid, answer_key, response, verified) VALUES($1,$2,$3::jsonb,1)',
            p6b_qid,
            'bad-key',
            '"NOT_AN_OPTION"',
        )
        res_p6_inv = await lookup(**p6b_q)
        assert res_p6_inv['status'] == 'ambiguous' and res_p6_inv['answers'] == [] and not res_p6_inv['autoAllowed']
        assert res_p6_inv['selectionStats']['totalVotes'] == 1
        assert res_p6_inv['selectionStats']['items'][0]['response'] == 'A'

        # P1-6c: When ALL selection rows fail validation while totalVotes > 0, expose incomplete empty distribution.
        p6c_q = {'qtype': 'multichoice', 'options': ['A', 'B'], 'bank': 'p1-6-all-invalid-sel'}
        assert (await submit(sel_item(1, 'A', attempt_ref='is-s', **p6c_q), actor=1))['status'] == 'accepted'
        p6c_qid = await pool.fetchval(
            'SELECT id FROM lms_questions WHERE question_key=$1',
            question(**p6c_q)['questionKey'],
        )
        await pool.execute(
            """UPDATE lms_selection_stats SET response_json='"STALE_INVALID"'::jsonb WHERE qid=$1""",
            p6c_qid,
        )
        res_p6_all_inv = await lookup(**p6c_q)
        assert res_p6_all_inv['status'] == 'miss' and not res_p6_all_inv['autoAllowed']
        assert res_p6_all_inv['selectionStats'] == {
            'questionKey': question(**p6c_q)['questionKey'],
            'totalVotes': 1,
            'complete': False,
            'items': [],
        }


@pg
@pytest.mark.asyncio
async def test_pg_round3_cap20_conflict_stats_older_review_malformed_verified_and_stepik_evidence():
    async with pg_database() as db:
        pool = db.pool

        async def submit(item, actor, *, platform='moodle'):
            data = payload(item)
            data['scope']['platform'] = platform
            return (await svc.ingest_lms_v3_attempts(db, Batch[Attempt](**data), actor))[0]

        async def lookup_batch(items, *, platform='moodle'):
            data = payload(*items)
            data['scope']['platform'] = platform
            return await svc.query_lms_v3_solutions(db, Batch[QueryItem](**data), 1)

        async def lookup(*, platform='moodle', **q_kwargs):
            return (await lookup_batch([query(**q_kwargs)], platform=platform))[0]

        def sel_item(
            revision,
            selected,
            *,
            origin='independent_submitted',
            submitted=True,
            evidence=None,
            stage='attempt',
            attempt_ref='att1',
            **q_kwargs,
        ):
            item = {
                'ref': f'r{revision}',
                'attemptRef': attempt_ref,
                'slot': 'slot1',
                'stage': stage,
                'question': question(**q_kwargs),
                'selected': selected,
                'revision': revision,
                'evidence': [] if evidence is None else evidence,
            }
            if origin is not None:
                item['selectionOrigin'] = origin
            if submitted is not None:
                item['attemptSubmitted'] = submitted
            return item

        # R2-1a: 20 positive answers + 1 separate zero-vote incorrect -> len(items) == 20, complete == False.
        opts_21 = [f'Opt{i:02d}' for i in range(1, 22)]
        q_cap = {'qtype': 'multichoice', 'options': opts_21, 'bank': 'r2-1a-cap20'}
        for idx in range(20):
            assert (
                await submit(sel_item(1, opts_21[idx], attempt_ref=f'c-{idx}', **q_cap), actor=100 + idx)
            )['status'] == 'accepted'
        assert (await submit(attempt(1, opts_21[20], 'incorrect', **q_cap), actor=200))['status'] == 'accepted'
        res_cap = await lookup(**q_cap)
        assert len(res_cap['selectionStats']['items']) == 20
        assert res_cap['selectionStats']['totalVotes'] == 20
        assert res_cap['selectionStats']['complete'] is False
        assert res_cap['incorrectStats'] == [
            {'answerKey': svc.digest(['multichoice', '', opts_21[20]]), 'response': opts_21[20], 'incorrect': 1}
        ]
        assert res_cap['incorrectStatsQuestionKey'] == question(**q_cap)['questionKey']

        # R2-1b: 21 positive answers with negative mark on the 21st (lowest-voted) -> never fabricated as votes=0.
        q_21 = {'qtype': 'multichoice', 'options': opts_21, 'bank': 'r2-1b-21st-pos'}
        actor_seq = 300
        for idx in range(20):
            for _ in range(2):
                actor_seq += 1
                assert (
                    await submit(sel_item(1, opts_21[idx], attempt_ref=f'p21-{actor_seq}', **q_21), actor=actor_seq)
                )['status'] == 'accepted'
        assert (await submit(sel_item(1, opts_21[20], attempt_ref='p21-tail', **q_21), actor=900))['status'] == 'accepted'
        assert (await submit(attempt(1, opts_21[20], 'incorrect', **q_21), actor=901))['status'] == 'accepted'
        res_21 = await lookup(**q_21)
        assert len(res_21['selectionStats']['items']) == 20
        assert res_21['selectionStats']['totalVotes'] == 41
        assert res_21['selectionStats']['complete'] is False
        assert all(i['response'] != opts_21[20] for i in res_21['selectionStats']['items'])
        assert all(i['votes'] > 0 for i in res_21['selectionStats']['items'])
        assert res_21['incorrectStats'][0]['response'] == opts_21[20]

        # R2-1c + R2-2: 20 positive answers + 1 zero-vote partial conflict -> len(items) == 20, complete == False,
        # conflictStats + conflictStatsQuestionKey exposes the overflow conflict-only row without polluting incorrectStats.
        q_ov_conf = {'qtype': 'multichoice', 'options': opts_21, 'bank': 'r2-1c-ov-conf'}
        for idx in range(20):
            assert (
                await submit(sel_item(1, opts_21[idx], attempt_ref=f'oc-{idx}', **q_ov_conf), actor=1000 + idx)
            )['status'] == 'accepted'
        assert (await submit(attempt(1, opts_21[20], 'partial', **q_ov_conf), actor=1100))['status'] == 'accepted'
        res_ov_conf = await lookup(**q_ov_conf)
        assert len(res_ov_conf['selectionStats']['items']) == 20
        assert res_ov_conf['selectionStats']['complete'] is False
        assert 'incorrectStats' not in res_ov_conf
        assert res_ov_conf['conflictStats'] == [
            {'answerKey': svc.digest(['multichoice', '', opts_21[20]]), 'response': opts_21[20], 'conflicts': 1}
        ]
        assert res_ov_conf['conflictStatsQuestionKey'] == question(**q_ov_conf)['questionKey']

        # R2-2 + R2-5: Negative-only miss cases (incorrect-only and conflict-only) include exact keys while keeping miss.
        q_neg_inc = {'qtype': 'multichoice', 'options': ['A', 'B'], 'bank': 'r2-5-inc-only'}
        assert (await submit(attempt(1, 'A', 'incorrect', **q_neg_inc), actor=1))['status'] == 'accepted'
        res_neg_inc = await lookup(**q_neg_inc)
        assert res_neg_inc['status'] == 'miss' and res_neg_inc['matchSource'] == 'miss'
        assert res_neg_inc['answers'] == [] and res_neg_inc['autoAllowed'] is False
        assert 'selectionStats' not in res_neg_inc
        assert res_neg_inc['incorrectStats'] == [
            {'answerKey': svc.digest(['multichoice', '', 'A']), 'response': 'A', 'incorrect': 1}
        ]
        assert res_neg_inc['incorrectStatsQuestionKey'] == question(**q_neg_inc)['questionKey']
        assert not await pool.fetchval(
            'SELECT verified_hit FROM lms_query_exposures WHERE question_key=$1 ORDER BY created_at DESC LIMIT 1',
            question(**q_neg_inc)['questionKey'],
        )

        q_neg_conf = {'qtype': 'multichoice', 'options': ['A', 'B'], 'bank': 'r2-2-conf-only'}
        assert (await submit(attempt(1, 'B', 'partial', **q_neg_conf), actor=1))['status'] == 'accepted'
        res_neg_conf = await lookup(**q_neg_conf)
        assert res_neg_conf['status'] == 'miss' and res_neg_conf['matchSource'] == 'miss'
        assert res_neg_conf['answers'] == [] and res_neg_conf['autoAllowed'] is False
        assert 'selectionStats' not in res_neg_conf and 'incorrectStats' not in res_neg_conf
        assert res_neg_conf['conflictStats'] == [
            {'answerKey': svc.digest(['multichoice', '', 'B']), 'response': 'B', 'conflicts': 1}
        ]
        assert res_neg_conf['conflictStatsQuestionKey'] == question(**q_neg_conf)['questionKey']

        # R2-3: Strictly older reviews (rev 4 and rev 3 after rev 10) must NOT override or retract newer selection A.
        q_old_rev = {'qtype': 'multichoice', 'options': ['A', 'B'], 'bank': 'r2-3-older-review'}
        rev10_a = sel_item(
            10,
            'A',
            stage='review',
            attempt_ref='att-r23',
            evidence=[{'scope': 'question', 'kind': 'state', 'verdict': 'correct'}],
            **q_old_rev,
        )
        assert (await submit(rev10_a, actor=1))['status'] == 'accepted'
        rev4_b = sel_item(
            4,
            'B',
            stage='review',
            attempt_ref='att-r23',
            evidence=[{'scope': 'question', 'kind': 'state', 'verdict': 'correct'}],
            **q_old_rev,
        )
        res_rev4 = await submit(rev4_b, actor=1)
        assert res_rev4['status'] == 'quarantined' and res_rev4['reason'] == 'stale_revision'
        rev3_b = attempt(3, 'B', 'incorrect', **q_old_rev) | {'attemptRef': 'att-r23', 'stage': 'review'}
        res_rev3 = await submit(rev3_b, actor=1)
        assert res_rev3['status'] == 'quarantined' and res_rev3['reason'] == 'stale_revision'
        after_old = await lookup(**q_old_rev)
        assert after_old['status'] == 'hit' and after_old['answers'][0]['response'] == 'A'
        assert [(i['response'], i['votes']) for i in after_old['selectionStats']['items']] == [('A', 1)]

        # Also when no prior graded state exists, a strictly older non-qualifying review (rev 3 < sel rev 10)
        # must NOT retract the newer independent selection A.
        q_old_ungraded = {'qtype': 'multichoice', 'options': ['A', 'B'], 'bank': 'r2-3-older-ungraded'}
        assert (await submit(sel_item(10, 'A', attempt_ref='att-r23u', **q_old_ungraded), actor=1))['status'] == 'accepted'
        old_review_b = attempt(3, 'B', 'incorrect', **q_old_ungraded) | {'attemptRef': 'att-r23u', 'stage': 'review'}
        assert (await submit(old_review_b, actor=1))['status'] == 'accepted'
        after_old_u = await lookup(**q_old_ungraded)
        assert after_old_u['selectionStats']['totalVotes'] == 1
        assert {i['response']: i['votes'] for i in after_old_u['selectionStats']['items']}['A'] == 1

        # R2-4: Malformed stored verified JSONB [{}] on multichoice multi must return ambiguous + selectionStats
        # instead of crashing the batch with TypeError.
        q_mal = {'qtype': 'multichoice', 'multi': True, 'options': ['A', 'B'], 'bank': 'r2-4-malformed-jsonb'}
        q_ok = {'qtype': 'multichoice', 'options': ['A', 'B'], 'bank': 'r2-4-healthy-sibling'}
        assert (await submit(sel_item(1, ['A', 'B'], attempt_ref='mal-s', **q_mal), actor=1))['status'] == 'accepted'
        assert (await submit(attempt(1, 'A', 'correct', **q_ok), actor=1))['status'] == 'accepted'
        mal_qid = await pool.fetchval(
            'SELECT id FROM lms_questions WHERE question_key=$1',
            question(**q_mal)['questionKey'],
        )
        await pool.execute(
            """INSERT INTO lms_answers(qid, answer_key, response, verified)
               VALUES($1, 'malformed-key', '[{}]'::jsonb, 1)""",
            mal_qid,
        )
        r_mal, r_ok = await lookup_batch([query(**q_mal) | {'ref': 'm1'}, query(**q_ok) | {'ref': 'm2'}])
        assert r_mal['status'] == 'ambiguous' and r_mal['answers'] == [] and r_mal['autoAllowed'] is False
        assert r_mal['selectionStats']['totalVotes'] == 1
        assert r_mal['selectionStats']['items'][0]['response'] == ['A', 'B']
        assert r_ok['status'] == 'hit' and r_ok['answers'][0]['response'] == 'A'

        # P2: Stepik attempts serialize exact origin/main evidence keys and ignore optional Moodle fingerprint suffix.
        q_st = {'qtype': 'multichoice', 'options': ['A', 'B'], 'bank': 'r2-p2-stepik'}
        st_legacy = attempt(1, 'A', 'correct', **q_st)
        st_with_opt = st_legacy | {'selectionOrigin': 'independent_submitted', 'attemptSubmitted': True}
        assert (await submit(st_legacy, actor=1, platform='stepik'))['status'] == 'accepted'
        assert (await submit(st_with_opt, actor=1, platform='stepik'))['status'] == 'duplicate'
        st_evidence = json.loads(
            await pool.fetchval(
                """SELECT a.evidence FROM lms_attempts a
                   JOIN lms_questions q ON q.id=a.qid
                   WHERE q.platform='stepik' AND q.question_key=$1""",
                question(**q_st)['questionKey'],
            )
        )
        assert set(st_evidence) == {'revision', 'slot', 'selected', 'evidence'}

        # R3-1a: Zero-vote negative items in selectionStats.items sort strictly by votes DESC, answerKey ASC
        # regardless of unequal negative counts (C [1 vote], B [0 votes, inc=2], A [0 votes, conf=1] -> [C, A, B]).
        q_order = {'qtype': 'multichoice', 'options': ['A', 'B', 'C'], 'bank': 'r3-1a-zero-vote-order'}
        key_a = svc.digest(['multichoice', '', 'A'])
        key_b = svc.digest(['multichoice', '', 'B'])
        assert key_a < key_b
        assert (await submit(sel_item(1, 'C', attempt_ref='ord-c', **q_order), actor=1))['status'] == 'accepted'
        assert (await submit(attempt(1, 'B', 'incorrect', **q_order), actor=2))['status'] == 'accepted'
        assert (await submit(attempt(1, 'B', 'incorrect', **q_order), actor=3))['status'] == 'accepted'
        assert (await submit(attempt(1, 'A', 'partial', **q_order), actor=4))['status'] == 'accepted'
        res_order = await lookup(**q_order)
        assert res_order['selectionStats']['totalVotes'] == 1
        assert res_order['selectionStats']['complete'] is True
        assert [(i['response'], i['votes'], i['incorrect'], i['conflicts']) for i in res_order['selectionStats']['items']] == [
            ('C', 1, 0, 0),
            ('A', 0, 0, 1),
            ('B', 0, 2, 0),
        ]
        assert res_order['incorrectStats'] == [{'answerKey': key_b, 'response': 'B', 'incorrect': 2}]

        # R3-1b: With >20 zero-vote negative rows, SQL zero_rn still preserves the lexicographically earliest
        # answerKeys for selectionStats.items (while incorrectStats keeps incorrect DESC, answerKey ASC).
        opts_26 = [f'Z{i:02d}' for i in range(26)]
        q_order25 = {'qtype': 'multichoice', 'options': opts_26, 'bank': 'r3-1b-zero-vote-overflow-order'}
        assert (await submit(sel_item(1, opts_26[0], attempt_ref='o25-c', **q_order25), actor=1))['status'] == 'accepted'
        neg_opts = opts_26[1:]
        neg_by_key = sorted((svc.digest(['multichoice', '', opt]), opt) for opt in neg_opts)
        # Give higher incorrect counts (2) to the LAST 20 keys and 1 to the FIRST 5 keys so rn <= 20 alone
        # would drop the earliest 5 keys; zero_rn <= 20 must keep them in selectionStats.items.
        for idx, (_, opt) in enumerate(neg_by_key):
            assert (await submit(attempt(1, opt, 'incorrect', **q_order25), actor=2000 + idx))['status'] == 'accepted'
            if idx >= 5:
                assert (await submit(attempt(1, opt, 'incorrect', **q_order25), actor=3000 + idx))['status'] == 'accepted'
        res_o25 = await lookup(**q_order25)
        sel_o25 = res_o25['selectionStats']
        assert sel_o25['totalVotes'] == 1 and sel_o25['complete'] is False
        assert len(sel_o25['items']) == 20
        assert sel_o25['items'][0]['response'] == opts_26[0] and sel_o25['items'][0]['votes'] == 1
        assert [i['answerKey'] for i in sel_o25['items'][1:]] == [k for k, _ in neg_by_key[:19]]
        assert len(res_o25['incorrectStats']) == 20
        assert all(i['incorrect'] == 2 for i in res_o25['incorrectStats'])
