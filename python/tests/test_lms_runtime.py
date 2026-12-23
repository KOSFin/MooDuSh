import asyncio
import json
import os
from datetime import datetime, timezone
from types import SimpleNamespace
from uuid import uuid4

import asyncpg
import httpx
import pytest
import pytest_asyncio
from starlette.requests import Request

from app import devices, lms_runtime, lms_v3_db, lms_v3_service as svc, security
from app.config import settings
from app.database import database
from app.lms_privacy import redact, skeleton
from app.main import create_app
from test_lms_v3 import payload, unknown, question

pg = pytest.mark.skipif(not os.getenv('LMS_TEST_DSN'), reason='requires LMS_TEST_DSN')
RULES = '/api/v3/lms/rules'
EDITOR = '/admin/rules?tab=lms'
SEND = '/api/v3/lms/quarantine'
RECOVER = '/api/admin/lms/quarantine/recover'


@pytest_asyncio.fixture
async def live(monkeypatch):
    schema = 'runtime_' + uuid4().hex
    monkeypatch.setattr(settings, 'api_bearer_token', 'test')
    monkeypatch.setattr(security, '_db', database)
    monkeypatch.setattr(devices, '_seen', devices.OrderedDict())
    async with asyncpg.create_pool(os.environ['LMS_TEST_DSN'], min_size=1, max_size=6,
                                   server_settings={'search_path': schema}) as pool:
        monkeypatch.setattr(database, 'pool', pool)
        await pool.execute(f'CREATE SCHEMA {schema}')
        try:
            await database._init_schema()
            await database._init_schema()
            cookie = security.create_admin_cookie_value()
            cookies = {security.ADMIN_COOKIE: cookie}
            csrf = security.load_admin_session(SimpleNamespace(cookies=cookies))['csrf']
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=create_app()),
                    base_url='http://test', cookies=cookies, headers={'authorization': 'Bearer test'}) as api:
                yield api, pool, csrf
        finally:
            if devices._writers:
                await asyncio.gather(*devices._writers)
            await pool.execute(f'DROP SCHEMA {schema} CASCADE')


@pytest.mark.parametrize('bad', ['(a+)+$', '[', 'a.*.*', '(a|aa)+', r'a\d+\d+', 'a'*161, r'(x)\1'])
def test_unsafe_regex(bad):
    doc = lms_runtime.baseline()
    doc['defaults']['stripTextPatterns'] = [bad]
    with pytest.raises(ValueError):
        lms_runtime.validate(json.dumps(doc))


def test_rule_bounds():
    for key, value in [('siteOverrides', {'EXAMPLE.COM': {}}), ('schemaVersion', True),
                       ('defaults', {'limits': {'maxOptions': 129}}),
                       ('defaults', {'stripSelectors': ['.foo'] * 49}), ('bad', {})]:
        with pytest.raises(ValueError):
            lms_runtime.validate(json.dumps({**lms_runtime.baseline(), key: value}))


@pg
@pytest.mark.asyncio
async def test_rules_cache_editor(live):
    api, pool, csrf = live
    response = await api.get(RULES)
    doc, etag = response.json(), response.headers['etag']
    assert doc['version'] == 1 and not doc['siteOverrides']
    del api.headers['authorization']
    await pool.execute("UPDATE lms_runtime_rules SET rules_json='{}'")
    assert (await api.get(RULES, headers={'If-None-Match': etag})).status_code == 304
    await pool.execute("UPDATE lms_runtime_rules SET rules_json=$1", json.dumps(doc))
    assert 'Сбросить к базовым' in (await api.get(EDITOR)).text
    form = dict(csrf_token=csrf, rules_json=json.dumps(doc))
    assert (await api.post(EDITOR, data={**form, 'csrf_token': 'bad'})).status_code == 403
    assert (await api.post(EDITOR, data={**form, 'rules_json': '{}'})).status_code == 400
    assert (await api.post(EDITOR, data=form)).status_code == 303
    saved = await api.get(RULES, headers={'If-None-Match': etag})
    assert saved.json()['version'] == 2 and saved.headers['etag'] != etag


def test_skeleton_limits():
    assert not skeleton([dict(tag='input', label='я'*48)]*110)
    assert skeleton('<div id="secret" class="box">mail@example.com</div>') == [
        dict(tag='div', classes=['box'])]


@pg
@pytest.mark.asyncio
async def test_sanitized_unknown(live):
    api, pool, _ = live
    dom = dict(tag='input', type='radio', value='secret', classes=['answer'], label='mail@school.edu',
               children=[dict(tag='span', label=v) for v in ['+7 (900) 123-45-67', 'sesskey=abc',
                         'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.abcdefghij', '/x?userid=123']])
    for extra in [dict(dom_skeleton=json.dumps(dom)), {}]:
        response = await api.post('/api/v3/lms/unknown-tasks', json=payload(dict(unknown(), **extra)))
        assert response.status_code == 200
    sample = json.loads(await pool.fetchval('SELECT sample FROM lms_unknown_tasks'))
    assert sample['domSkeleton'] == dict(tag='input', type='radio', classes=['answer'], children=[{'tag':'span'}]*4)
    assert 'DOM-скелет' in (await api.get('/admin/unknown-tasks?tab=lms')).text


@pg
@pytest.mark.asyncio
async def test_quarantine_recovery(live):
    api, pool, csrf = live
    item = dict(qtype='multichoice', reason='noise', rawStem='x + 2 Баллов: 1 из 2',
                rawOptions=['A','B'], selectedRaw='A', rightAnswerRaw='A',
                controlSchema=[['radio',['A','B']]], attemptRef='opaque')
    assert (await api.post(SEND, json=payload(*[item]*21))).status_code == 422
    assert (await api.post(SEND, json=payload(item), headers={'authorization':''})).status_code == 401
    unsafe = dict(item, rawStem='sesskey=abc mail@example.org +79001234567')
    missing = dict(item, controlSchema=None)
    response = await api.post(SEND, json=payload(item, item, missing, unsafe))
    assert response.json() == dict(accepted=3, deduplicated=1, skipped=0)
    assert 'example.org' not in str(await pool.fetch('SELECT payload FROM lms_quarantine'))
    assert 'Восстановить в базу' in (await api.get('/admin/unknown-tasks?tab=lms_quarantine&reason=noise')).text
    assert (await api.post(RECOVER, json={})).status_code == 403
    form = dict(csrf_token=csrf, dry_run=True)
    assert (await api.post(RECOVER, json=dict(form, limit=201))).status_code == 422
    preview = (await api.post(RECOVER, json=form)).json()
    assert preview['skipped'] == 2 and not await pool.fetchval('SELECT count(*) FROM lms_questions')
    assert not await pool.fetchval('SELECT count(recovery_error) FROM lms_quarantine')
    variant = svc.digest([['x + 2'], item['controlSchema']])
    expected = question(variant=variant)
    assert next(r for r in preview['results'] if 'question_key' in r)['question_key'] == expected['questionKey']
    assert 'Проверка без записи' in (await api.post(RECOVER[4:], data=dict(form, dry_run='true'))).text
    applied = await asyncio.gather(*(api.post(RECOVER, json=dict(form, dry_run=False)) for _ in range(2)))
    assert sum(r.json()['recovered'] for r in applied) == 1
    assert (await api.post(RECOVER, json=dict(form, dry_run=False))).json()['recovered'] == 0
    q = await pool.fetchrow('SELECT * FROM lms_questions')
    assert (q['variant'], q['fingerprint'], q['question_key']) == (variant, expected['fingerprint'], expected['questionKey'])
    assert await pool.fetchval('SELECT sum(verified) FROM lms_answers') == 1
    assert await pool.fetchval('SELECT count(*) FROM lms_attempts') == 1
    await pool.execute("UPDATE lms_quarantine SET created_at=now()-interval '46 days'")
    async with pool.acquire() as conn:
        await lms_v3_db.cleanup_lms_events(conn)
    assert not await pool.fetchval('SELECT count(*) FROM lms_quarantine')


def req(ip, **headers):
    return Request(dict(type='http', client=(ip,1),
                        headers=[(k.replace('_','-').encode(), v.encode()) for k,v in headers.items()]))


def test_trust(monkeypatch):
    monkeypatch.setattr(settings, 'trusted_proxy_cidrs','10.0.0.0/8')
    h = devices.subnet_hash
    target = h(req('203.0.113.1'))
    assert target == h(req('203.0.113.19', x_forwarded_for='8.8.8.8'))
    assert target == h(req('10.0.0.1', x_forwarded_for='8.8.8.8,203.0.113.10,10.0.0.2'))
    assert target == h(req('10.0.0.1', x_real_ip='203.0.113.2'))
    assert h(req('2001:db8:1::1')) == h(req('2001:db8:1:abcd::2')) != h(req('2001:db8:2::1'))


@pg
@pytest.mark.asyncio
async def test_analytics(live, monkeypatch):
    api, pool, _ = live
    uid = await pool.fetchval("INSERT INTO users(telegram_id,api_token) VALUES(1,'real-user') RETURNING id")
    await pool.execute("INSERT INTO users(telegram_id,api_token,telegram_username) VALUES(2,'other','other-user')")
    for install in ['bad', 'A'*16, 'A'*16, 'B'*16, 'C'*16]:
        response = await api.post('/api/v3/lms/unknown-tasks', json=payload(unknown()),
                                 headers={'authorization':'Bearer real-user','X-Install-Id':install})
        assert response.status_code == 200
        await asyncio.gather(*devices._writers)
    assert await pool.fetchval('SELECT sum(hits) FROM user_install_devices') == 3
    assert await pool.fetchval('SELECT count(*) FROM user_subnet_daily') == 0  # trusted loopback without forwarding
    request = req('203.0.113.10', x_install_id='A'*16)
    for day in [1,1,2]:
        monkeypatch.setattr(devices, 'datetime', SimpleNamespace(now=lambda tz: datetime(2026,1,day,tzinfo=timezone.utc)))
        devices.observe(database, request, uid)
        await asyncio.gather(*devices._writers)
    assert await pool.fetchval('SELECT count(*) FROM user_subnet_daily') == 2
    assert await pool.fetchval('SELECT sum(hits) FROM user_install_devices') == 5
    html = (await api.get('/admin/users?suspicious=1')).text
    tbody = html.split('<tbody>', 1)[1].split('</tbody>', 1)[0]
    assert '2 актив.' in tbody and 'other-user' not in tbody
    assert ' бр' not in tbody and 'сет.' not in tbody
    assert 'AAAAAAAA…' in (await api.get(f'/admin/users/{uid}')).text


@pg
@pytest.mark.asyncio
async def test_rules_override_and_stepik(live):
    api, pool, csrf = live
    doc = lms_runtime.baseline()
    doc['siteOverrides']['a.edu'] = dict(
        stripTextPatterns=['Noise'], limits=dict(maxOptions=2),
        urlNormalizers=[dict(pattern=r'pluginfile\.php/\d+/', replace='pluginfile.php/')],
    )
    await lms_runtime.save(pool, doc)
    item = dict(qtype='multichoice', reason='noise', rawStem=['Noise /pluginfile.php/123/x', 'More'],
                rawOptions=['A','B'], selectedRaw='A', fieldSchema=[['radio',['A','B']]])
    bad = dict(item, rawOptions=['A','B','C'], fieldSchema=[['radio',['A','B','C']]])
    assert (await api.post(SEND, json=payload(item, bad))).json()['accepted'] == 2
    data = payload(dict(item, reason='stepik', bankId='step_2345678', variant='b'*64, rawStem='Question'))
    data['scope']['platform'] = 'stepik'
    data['client']['profileVersion'] = 'stepik.1'
    assert (await api.post(SEND, json=data)).json()['accepted'] == 1
    form = dict(csrf_token=csrf, dry_run=False)
    report = (await api.post(RECOVER, json=dict(form, reason='noise'))).json()
    assert report['recovered'] == 1 and report['skipped'] == 1
    assert await pool.fetchval("SELECT recovery_error FROM lms_quarantine WHERE status='new' AND reason='noise'") == 'limit_exceeded'
    variant = svc.digest([['/pluginfile.php/x', 'More'], item['fieldSchema']])
    assert await pool.fetchval("SELECT variant FROM lms_questions WHERE platform='moodle'") == variant
    assert (await api.post(RECOVER, json=dict(form, reason='stepik'))).json()['recovered'] == 1
    fp = svc.digest(['stepik.1','multichoice',['Question'],[],['A','B'],'b'*64])
    assert await pool.fetchval("SELECT question_key FROM lms_questions WHERE platform='stepik'") == (
        'mq2_' + svc.digest([fp,'step_2345678']))


@pytest.mark.asyncio
async def test_debounce_limits_and_fail_open(monkeypatch):
    from unittest.mock import AsyncMock
    seen = devices.OrderedDict()
    monkeypatch.setattr(devices, '_seen', seen)
    monkeypatch.setattr(devices, 'MAX_KEYS', 2)
    clock = SimpleNamespace(monotonic=lambda: now)
    monkeypatch.setattr(devices, 'time', clock)
    request = req('203.0.113.1', x_install_id='bad')
    db = SimpleNamespace(pool=None)
    now = 0
    devices.observe(db, request, 1)
    await asyncio.gather(*devices._writers)
    assert next(iter(seen))[1] is None
    write = AsyncMock()
    monkeypatch.setattr(devices, '_write', write)
    for now, user in [(599,1), (600,1), (601,2), (602,3)]:
        devices.observe(db, request, user)
        await asyncio.gather(*devices._writers)
    assert write.await_count == 3 and [key[0] for key in seen] == [2,3]


@pg
@pytest.mark.asyncio
async def test_network_filter_for_legacy_users(live):
    api, pool, _ = live
    user = await pool.fetchval("INSERT INTO users(telegram_id,api_token,telegram_username) VALUES(3,'legacy','old-browser') RETURNING id")
    for n in range(5):
        devices.observe(database, req(f'203.0.{n}.1'), user)
        await asyncio.gather(*devices._writers)
    data = await database.get_admin_users_page(search='old-browser', suspicious=True)
    assert data['total'] == 1 and data['users'][0]['networks'] == 5 and not data['users'][0]['devices']
    assert '— · 5 сетей' in (await api.get('/admin/users?suspicious=1&q=old-browser')).text
    await pool.execute("UPDATE user_subnet_daily SET metric_date=metric_date-7")
    assert not (await database.get_admin_users_page(suspicious=True))['total']


def test_moodle_defaults_preserve_player_and_media_path():
    rules = lms_runtime.baseline()['platforms']['moodle']
    assert rules['urlNormalizers'] == []
    assert set(rules['stripSelectors']) == {
        '.vjs-control-bar', '.vjs-modal-dialog', '.vjs-text-track-display', '.vjs-loading-spinner',
        '.vjs-error-display', '.vjs-poster', '.vjs-big-play-button', '.vjs-control-text',
        '.mejs-controls', '.mejs__controls', '.mejs-layers', '.mejs__layers', '.feedbackspan',
    }


@pytest.mark.parametrize('safe', [
    'lms.academy.eltex-co.ru', 'cm:1234567', 'step_2345678', 'java.util.ArrayList',
    'A1_Countries_and_nationalities_2.mp3', 'Вычислите 1000000 + 2', '6132203',
    'https://exam1.urfu.ru/pluginfile.php/100177/question/questiontext/6132203/2/249667/file.mp3',
    '[audio:/pluginfile.php/100177/question/questiontext/249667/A1_Countries_and_nationalities_2_extended.mp3]',
])
def test_redaction_preserves_question_content(safe):
    assert redact(safe) == safe


@pytest.mark.parametrize('secret', [
    'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.abcdefghij', 'sesskey=hidden', 'student@example.edu',
    '+7 (999) 123-45-67', '+12025550123', '89991234567', '999 123-45-67', 'abCD1234' * 6,
])
def test_redaction_still_masks_secrets(secret):
    assert redact(f'prefix {secret} suffix') == 'prefix [redacted] suffix'


@pg
@pytest.mark.asyncio
async def test_real_moodle_host_media_and_technical_ids(live):
    api, pool, csrf = live
    segments = ['java.util.ArrayList 1000000',
                '[audio:/pluginfile.php/100177/question/questiontext/249667/A1_Countries_and_nationalities_2.mp3]']
    controls = [['radio', ['A', 'B']]]
    variant = svc.digest([segments, controls])
    item = dict(qtype='multichoice', reason='noise', rawStem=segments, rawOptions=['A', 'B'],
                selectedRaw='A', fieldSchema=controls, variant=variant)
    batch = payload(item, dict(item, bankId='password123'), dict(item, reason='sesskey'),
                    host='lms.academy.eltex-co.ru')
    batch['scope'].update(courseKey='/learn|course:1234567', testKey='cm:1234567')
    assert (await api.post(SEND, json=batch)).json() == dict(accepted=1, skipped=2, deduplicated=0)
    report = (await api.post(RECOVER, json=dict(csrf_token=csrf, dry_run=False))).json()
    assert report['recovered'] == 1
    fp = svc.digest(['moodle-v2', item['qtype'], segments, [], ['A', 'B'], variant])
    assert await pool.fetchval('SELECT question_key FROM lms_questions') == 'mq2_' + svc.digest([fp, None])


@pg
@pytest.mark.asyncio
async def test_parser_segments_at_aggregate_limit(live):
    api, pool, csrf = live
    doc = (await api.get(RULES)).json()
    assert doc['defaults']['limits']['maxStemLength'] == 24576
    doc['defaults']['limits']['maxStemLength'] += 1
    with pytest.raises(ValueError):
        lms_runtime.validate(json.dumps(doc))
    segments = ['abc ' * 1023 + 'test'] * 6
    controls = [['text', []]]
    item = dict(qtype='shortanswer', reason='length', rawStem=segments, selectedRaw='yes', fieldSchema=controls)
    assert (await api.post(SEND, json=payload(item, dict(item, rawStem=segments+['x'])))).json()['accepted'] == 2
    report = (await api.post(RECOVER, json=dict(csrf_token=csrf, dry_run=False))).json()
    assert report['recovered'] == 1 and report['skipped'] == 1
    assert await pool.fetchval("SELECT recovery_error FROM lms_quarantine WHERE status='new'") == 'limit_exceeded'
    assert await pool.fetchval('SELECT variant FROM lms_questions') == svc.digest([segments, controls])


def test_trust_ipv4_mapped_proxies_and_loopback(monkeypatch):
    from app.config import Settings
    monkeypatch.setattr(settings, 'trusted_proxy_cidrs', Settings.model_fields['trusted_proxy_cidrs'].default)
    target = devices.subnet_hash(req('203.0.113.1'))
    chain = '8.8.8.8, ::ffff:203.0.113.9, ::ffff:172.18.0.2'
    assert devices.subnet_hash(req('::ffff:10.0.1.27', x_forwarded_for=chain)) == target
    assert devices.subnet_hash(req('::1', x_real_ip='::ffff:203.0.113.7')) == target
    assert devices.subnet_hash(req('::ffff:203.0.113.1', x_forwarded_for='8.8.8.8')) == target


@pg
@pytest.mark.asyncio
async def test_admin_summary_excludes_large_skeleton(live):
    api, pool, _ = live
    dom = [dict(tag='input', type='radio', classes=['answer']) for _ in range(60)]
    data = payload(dict(unknown(), domSkeleton=dom))
    assert (await api.post('/api/v3/lms/unknown-tasks', json=data)).status_code == 200
    assert await pool.fetchval("SELECT octet_length((sample->'domSkeleton')::text) FROM lms_unknown_tasks") > 2048
    item = (await api.get('/admin/api/v3/unknown-tasks')).json()['items'][0]
    assert item['sample_summary']['radio'] == 2
    assert item['extension_version'] == data['client']['extensionVersion']
    assert item['parser_version'] == data['client']['parserVersion']
    assert 'domSkeleton' not in json.dumps(item)


@pg
@pytest.mark.asyncio
async def test_admin_controls_spacing_and_timestamp(live):
    api, pool, csrf = live
    await pool.execute("UPDATE lms_runtime_rules SET updated_at='2026-12-21 09:08:07.123456+00'")
    editor = (await api.get(EDITOR)).text
    assert '21.12.2026 09:08' in editor and '07.123456' not in editor
    users = (await api.get('/admin/users')).text
    assert '.search-row input:not([type=checkbox]) {width:168px}' in users
    assert '.search-row input[type=checkbox] {width:auto; padding:0}' in users
    assert '.search-row input:only-of-type' not in users
    report = (await api.post(RECOVER[4:], data={'csrf_token': csrf})).text
    assert 'method="post" class="search-row padded"' in report and '<details class="padded" open>' in report


@pg
@pytest.mark.asyncio
async def test_admin_auth_and_missing_rules_row(live):
    api, pool, csrf = live
    doc = (await api.get(RULES)).json()
    await pool.execute('DELETE FROM lms_runtime_rules')
    doc['version'] = 999
    doc['siteOverrides']['a.edu'] = dict(stripSelectors=['.dust'])
    form = dict(csrf_token=csrf, rules_json=json.dumps(doc))
    for version in (1, 2):
        assert (await api.post(EDITOR, data=form)).status_code == 303
        assert (await api.get(RULES)).json() == dict(doc, version=version)
        assert await pool.fetchval('SELECT version FROM lms_runtime_rules WHERE id=1') == version
    api.cookies.clear()
    assert (await api.post(RECOVER, json={})).status_code == 401
    assert (await api.post(RECOVER[4:], data={})).status_code == 303


@pg
@pytest.mark.asyncio
async def test_admin_moodle_exposures_without_collected_questions(live):
    api, pool, _ = live
    uid = await pool.fetchval("""
        INSERT INTO users(telegram_id,api_token,telegram_username)
        VALUES(11,'view-token','viewer') RETURNING id
    """)
    await pool.execute("""
        INSERT INTO lms_query_exposures(event_id, platform, site_host, course_key, test_key,
                                        qtype, question_key, actor_hash, created_at)
        SELECT gen_random_uuid(), 'moodle', 'md.vtgt.ru', 'course', 'quiz', 'multichoice', 'q',
               $1, CASE WHEN n=0 THEN now()-interval '31 days' ELSE now() END
        FROM generate_series(0,1473) n
    """, svc.actor_hash(uid))
    await pool.execute("""
        INSERT INTO user_subnet_daily(user_id,metric_date,subnet_hash)
        SELECT $1, (now() AT TIME ZONE 'UTC')::date, n::text FROM generate_series(1,5) n
    """, uid)
    for path in ('/admin/users?q=viewer', '/admin/users?suspicious=1&q=viewer', f'/admin/users/{uid}'):
        response = await api.get(path)
        assert response.status_code == 200
        assert 'Показов LMS за 30д' in response.text and '1 473' in response.text
    assert 'Moodle и Stepik' in response.text and 'md.vtgt.ru' in response.text
    assert 'quiz' in response.text
    assert not (await database.get_admin_users_page(offset=1, suspicious=True))['users']
    row = (await database.get_admin_users_page())['users'][0]
    assert row['lms_portals_30d'] == 1
    assert row['questions_count'] == row['tests_count'] == row['attempts_count'] == 0


@pg
@pytest.mark.asyncio
async def test_combined_admin_counts_and_lms_daily_writes(live):
    from test_lms_v3 import apply, attempt, query

    api, pool, _ = live
    uid = await pool.fetchval("INSERT INTO users(telegram_id,api_token) VALUES(12,'mixed') RETURNING id")
    await pool.execute("""
        INSERT INTO openedu_v2_participant_question_state(test_key,participant_key,question_key,user_id,is_correct)
        VALUES('t','p','q',$1,true)
    """, uid)
    await pool.execute("INSERT INTO openedu_v2_attempts(test_key,user_id) VALUES('t',$1)", uid)
    stepik = payload(attempt(verdict='incorrect'))
    stepik['scope']['platform'] = 'stepik'
    for route, data in [('query', payload(query())), ('attempts', payload(attempt())),
                        ('apply-events', payload(apply())), ('attempts', stepik)]:
        await pool.execute('DELETE FROM user_daily_activity')
        response = await api.post('/api/v3/lms/' + route, json=data, headers={'authorization': 'Bearer mixed'})
        assert response.status_code == 200, response.text
        assert await pool.fetchval("""
            SELECT count(*) FROM user_daily_activity
            WHERE user_id=$1 AND activity_date=(now() AT TIME ZONE 'UTC')::date
        """, uid) == 1
    detail = await database.get_admin_user_detail(uid)
    assert detail['counters']['attempts_24h'] == 3
    assert {t['platform'] for t in detail['lms_tests']} == {'moodle', 'stepik'}
    for row in (detail['counters'], (await database.get_admin_users_page())['users'][0]):
        assert row['tests_count'] == row['questions_count'] == row['attempts_count'] == 3
        assert row['completions_count'] == 2
        assert row['lms_exposures_30d'] == 1


@pg
@pytest.mark.asyncio
async def test_admin_chart_backfills_lms_and_deduplicates_utc_days(live):
    from app.admin_metrics import fetch_daily_series

    api, pool, _ = live
    uid = await pool.fetchval("INSERT INTO users(telegram_id,api_token) VALUES(13,'chart') RETURNING id")
    await pool.execute("INSERT INTO user_install_devices(user_id,install_id) VALUES($1,'device')", uid)
    await pool.execute("""
        INSERT INTO user_daily_activity(activity_date,user_id)
        VALUES((now() AT TIME ZONE 'UTC')::date,$1)
    """, uid)
    await pool.execute("""
        INSERT INTO lms_query_exposures(event_id,platform,site_host,course_key,test_key,qtype,question_key,
                                        actor_hash,created_at)
        SELECT gen_random_uuid(),'moodle','a.edu','c','t','multichoice','q',actor,
               ((now() AT TIME ZONE 'UTC')::date - days)::timestamp AT TIME ZONE 'UTC'
        FROM unnest($1::varchar[]) actor CROSS JOIN unnest(ARRAY[0,6,7]) days
    """, [svc.actor_hash(uid), svc.actor_hash(uid), svc.actor_hash(None)])
    async with pool.acquire() as conn, conn.transaction():
        await conn.execute("SET LOCAL TIME ZONE 'America/New_York'")
        series = await fetch_daily_series(conn)
    assert [r['active_users'] for r in series] == [1, 0, 0, 0, 0, 0, 1]
    assert f"{series[0]['label']}: 1 активных пользователей" in (await api.get('/admin')).text


@pg
@pytest.mark.asyncio
async def test_prepare_quarantine_private_dedup_and_failure_isolation(live):
    from test_lms_v3 import attempt

    api, pool, _ = live
    bad = attempt()
    bad['attemptRef'] = 'private-reference'
    bad['question']['segments'] = ['private@example.org']
    for _ in range(2):
        response = await api.post('/api/v3/lms/attempts', json=payload(bad))
        assert response.json()['results'][0]['status'] == 'quarantined'
    row, = await pool.fetch('SELECT * FROM lms_quarantine')
    assert row['reason'] == 'identity_mismatch' and row['occurrences'] == 2
    assert 'private' not in str(row) and json.loads(row['payload'])['redacted']
    assert not await pool.fetchval('SELECT count(*) FROM lms_attempts')
    await pool.execute('DROP TABLE lms_quarantine')
    response = await api.post('/api/v3/lms/attempts', json=payload(bad, attempt(2)))
    assert [r['status'] for r in response.json()['results']] == ['quarantined', 'accepted']
