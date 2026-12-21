"""Integration tests use a unique schema in the explicit LMS_TEST_DSN database."""

import json
import os
import subprocess
from pathlib import Path
from typing import get_args
from uuid import uuid4

import asyncpg
import httpx
import pytest
import pytest_asyncio
from app import db_maintenance as maintenance
from app import security
from app.config import settings
from app.database import database
from app.lms_v3_service import canonical, digest
from app.main import create_app
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[2]
API = '/api/admin/maintenance'
ACTIONS = list(get_args(maintenance.Action))
TOKEN = 'unit-test-only'
URL = '/pluginfile.php/100177/question/questiontext/6132203/2/249667/audio.mp3'
CHROME = 'Видеоплеер загружается. Текущее время 0:00 Тип потока ПРЯМОЙ ЭФИР Закрыть модальное окно.'
STEM = f'Listen. https://a.edu{URL} {CHROME} Country: □'


def test_auth_and_validation(monkeypatch):
    monkeypatch.setattr(settings, 'admin_token', TOKEN)
    client = TestClient(create_app(), follow_redirects=False)
    for response in (
        client.get(API + '/audit'),
        client.post(API + '/cleanup'),
        client.get(API + '/audit', headers={'X-Admin-Token': 'wrong'}),
    ):
        assert response.status_code == 401 and response.json()['detail']
    client.cookies.set(security.ADMIN_COOKIE, security.create_admin_cookie_value())
    assert client.post(API + '/cleanup', json={'actions': ACTIONS}).status_code == 403
    client.cookies.clear()
    for payload in (
        {'actions': ['drop']},
        {'actions': []},
        {'dry_run': False},
        {'actions': ACTIONS, 'batch_limit': 2001},
        {'actions': ACTIONS, 'dry_run': 'false'},
        {'actions': ACTIONS, 'params': {'client_logs_older_than_days': 6}},
        {'actions': ACTIONS, 'params': {'only_zero_verified': 0}},
    ):
        response = client.post(API + '/cleanup', json=payload, headers={'X-Admin-Token': TOKEN})
        assert response.status_code == 422


@pytest_asyncio.fixture
async def pg(monkeypatch):
    if not os.getenv('LMS_TEST_DSN'):
        pytest.skip('requires LMS_TEST_DSN')
    schema = 'maintenance_' + uuid4().hex
    async with asyncpg.create_pool(
        os.environ['LMS_TEST_DSN'], min_size=1, max_size=4, server_settings={'search_path': schema}
    ) as pool:
        monkeypatch.setattr(database, 'pool', pool)
        monkeypatch.setattr(settings, 'admin_token', TOKEN)
        await pool.execute(f'CREATE SCHEMA {schema}')
        try:
            await database._init_schema()
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=create_app()),
                base_url='http://test',
                headers={'Authorization': 'Bearer ' + TOKEN},
            ) as client:
                yield pool, client
        finally:
            await pool.execute(f'DROP SCHEMA {schema} CASCADE')


def js_question(url=URL):
    script = """
    const {JSDOM}=require('jsdom');
    const parser=require('./js/adapters/moodle_v2_parser');
    const dom=new JSDOM(`<body class="course-1016 cmid-24510">
       <div id="question-6132203-2" class="que multianswer deferredfeedback notyetanswered">
       <div class="content"><div class="formulation"><div class="qtext">
       <p>Listen.</p><div class="video-js vjs-audio"><audio><source src="${process.argv[1]}"></audio>
       <div class="vjs-control-bar">${process.argv[2]}</div></div>
       <p>Country: <span class="subquestion"><input type="text" name="q6132203:2_sub1"></span></p>
       </div></div></div></div></body>`,{url:'https://a.edu/mod/quiz/attempt.php?attempt=777&cmid=24510'});
    parser.parseQuestions(dom.window.document).then(([q])=>console.log(JSON.stringify(q.question)));
    """
    return json.loads(subprocess.check_output(['node', '-e', script, url, CHROME], cwd=ROOT, text=True))


async def insert_question(pool, stem=STEM, verified=1, mixed=False, actor='source'):
    slots = ['p1', 'p2'] if mixed else ['p1']
    schema = [['text', []], ['select-one', ['A']]] if mixed else [['text', []]]
    body = {
        'profile': 'moodle-v2',
        'segments': [stem],
        'options': ['A'] if mixed else [],
        'slots': slots,
        'multi': False,
    }
    variant = digest([[stem], schema])
    fp = digest(['moodle-v2', 'multianswer', [stem], slots, body['options'], variant])
    key = 'mq2_' + digest([fp, None])
    qid = await pool.fetchval(
        """INSERT INTO lms_questions
        (platform,site_host,course_key,test_key,question_key,qtype,variant,fingerprint,body,completed_count)
        VALUES ('moodle','a.edu','c','t',$1,'multianswer',$2,$3,$4,1) RETURNING id""",
        key,
        variant,
        fp,
        canonical(body),
    )
    response = {'p1': 'Spain'}
    answer = digest(['multianswer', variant, response])
    await pool.execute(
        """INSERT INTO lms_answers(qid,answer_key,response,verified,selected)
        VALUES($1,$2,$3,$4,1)""",
        qid,
        answer,
        canonical(response),
        verified,
    )
    votes = {
        answer: {
            'response': canonical(response),
            'verified': verified,
            'selected': 1,
            'incorrect': 0,
            'conflicts': 0,
        }
    }
    await pool.execute(
        'INSERT INTO lms_participant_state(qid,actor_hash,contribution) VALUES($1,$2,$3)',
        qid,
        actor,
        canonical(votes),
    )
    await pool.execute(
        """INSERT INTO lms_attempts(qid,actor_hash,attempt_ref,fingerprint,stage,verdict)
        VALUES($1,$2,'x','','review','correct')""",
        qid,
        actor,
    )
    await pool.execute(
        """INSERT INTO lms_apply_events(event_id,qid,actor_hash,platform,site_host,source,
        mode,result,applied,total) VALUES($1,$2,$3,'moodle','a.edu','exact','stick','full',1,1)""",
        uuid4(),
        qid,
        actor,
    )
    return qid


async def cleanup(client, actions=ACTIONS, **kwargs):
    response = await client.post(API + '/cleanup', json=dict(actions=actions, **kwargs))
    assert response.status_code == 200, response.text
    return response.json()


@pytest.mark.asyncio
@pytest.mark.parametrize('collision', [False, True])
async def test_rehash_js_and_children(pg, collision):
    pool, client = pg
    expected = js_question()
    source = await insert_question(pool)
    dst = await insert_question(pool, expected['segments'][0], 3, actor='target') if collision else source
    action = 'rehash_moodle_dirty_verifiable'
    result = (await cleanup(client, [action]))['results'][action]
    assert result['samples'][0]['collision'] == collision
    for name in ('variant', 'fingerprint', 'question_key'):
        assert result['samples'][0]['new_' + name] == expected['questionKey' if name == 'question_key' else name]
    applied = (await cleanup(client, [action], dry_run=False))['results'][action]
    assert applied['affected'] == 1 and applied['merged'] == int(collision)
    (row,) = await pool.fetch('SELECT * FROM lms_questions')
    assert (
        row['id'] == dst
        and row['variant'] == expected['variant']
        and row['question_key'] == expected['questionKey']
    )
    assert row['prompt_hash'] == digest(expected['segments'])
    (answer,) = await pool.fetch('SELECT * FROM lms_answers')
    assert answer['answer_key'] == digest(['multianswer', row['variant'], {'p1': 'Spain'}])
    assert answer['verified'] == (4 if collision else 1)
    for table in ('lms_attempts', 'lms_apply_events', 'lms_participant_state'):
        assert await pool.fetchval(f'SELECT count(*) FROM {table} WHERE qid=$1', dst) == 1 + collision
    for r in await pool.fetch('SELECT contribution FROM lms_participant_state'):
        assert list(json.loads(r['contribution'])) == [answer['answer_key']]
    assert (await cleanup(client, [action]))['results'][action]['matched'] == 0


def test_parser_url_boundaries():
    normalize = maintenance.moodle.normalize_segment
    for url in (URL, URL.replace('/249667', ''), URL.replace('/pluginfile.php', '/tokenpluginfile.php/secret')):
        assert normalize(STEM.replace(URL, url), 'a.edu', True) == js_question(url)['segments'][0]
    assert normalize('[img:/pluginfile.php/2/qtype_ddimageortext/bgimage/99/1/32/a.png]', 'a.edu', False) == (
        '[img:/pluginfile.php/2/qtype_ddimageortext/bgimage/32/a.png]'
    )
    assert normalize('x □ Баллов: 1,00 из 1,00 y', 'a.edu', True) == 'x □ y'


async def seed(pool):
    await pool.execute("""
        INSERT INTO openedu_v2_questions(test_key,question_key,question_type,prompt) VALUES
        ('t','empty','unknown',''),('t','preload','unknown','MatchingTableVueApp'),
        ('t','safe','multiple_choice','MatchingTableVueApp'),('t','math','text','2+2'),
        ('t','other','text','Загрузка...');
        INSERT INTO openedu_v2_answers(test_key,question_key,answer_key,verified_count,incorrect_count)
        VALUES ('t','safe','a',2,1),('t','other','b',1,1),('t','empty','z',0,0);
        INSERT INTO openedu_v2_unknown_tasks(structure_hash,block_type,status) VALUES
        ('x','openassessment','new'),('y','custom','in_progress');
        INSERT INTO client_logs(kind,severity,created_at) SELECT 'issue','warn',now()-interval '16 days'
        FROM generate_series(1,3);
        INSERT INTO client_logs(kind) VALUES('recent');
        INSERT INTO lms_unknown_tasks(platform,site_host,course_key,test_key,qtype,reason,structure_hash,sample)
        SELECT 'moodle','a.edu','c','t','multianswer','parse_stem_too_long',i::text,s FROM (VALUES
        (1,'{"extensionVersion":"3.5.0"}'::jsonb),(2,'{"extensionVersion":"3.5.1"}'),
        (3,'{"extensionVersion":"3.5.0","domSkeleton":[]}'),(4,'{}')) AS v(i,s);
        INSERT INTO lms_quarantine(platform,site_host,course_key,test_key,qtype,reason,fingerprint,
            actor_hash,attempt_ref,payload) VALUES('stepik','a.edu','c','t','test','parse_failed',
            'hash','private','ref','{"extensionVersion":"3.5.1"}');
    """)
    for key in ('recoverable', 'none', 'recovered'):
        q = {
            'prompt': 'Select the best answer',
            'questionType': 'multiple_choice',
            'parseConfidence': 1,
            'answers': [{'answerKey': 'a', 'answerText': 'hello', 'selected': key != 'none'}],
        }
        await pool.execute(
            """INSERT INTO openedu_v2_parse_reports(test_key,question_key,reason,
            prompt_preview,payload,recovered_at) VALUES('t',$1,'empty_prompt',
            'student@example.com token=superprivate',$2,CASE WHEN $1='recovered' THEN now() END)""",
            key,
            canonical({'question': q}),
        )
    await insert_question(pool)
    for v in (0, 1):
        await insert_question(pool, f'{v} □ Баллов: 1 из 1 □', v, True)


@pytest.mark.asyncio
async def test_audit_and_all_actions(pg):
    pool, client = pg
    await seed(pool)
    response = await client.get(API + '/audit')
    assert response.status_code == 200, response.text
    assert 'student@example' not in response.text and 'superprivate' not in response.text
    data = response.json()
    assert data['openedu_quarantine']['by_status'] == {'pending': 2, 'recovered': 1}
    assert data['openedu_quarantine']['by_current_validation'] == {
        'recoverable': 1,
        'no_selected_answers': 1,
        'recovered': 1,
        'still_quarantined:empty_prompt': 0,
        'still_quarantined:unknown_question_type': 0,
    }
    assert data['openedu_questions']['contradictory_answers'] == {'mc': 1, 'non_mc': 1}
    assert data['moodle_lms_questions']['classifications']['dead_unmatchable'] == {
        'has_verified': 1,
        'zero_verified': 1,
    }
    assert data['lms_quarantine']['by_platform'] == {'stepik': 1}
    assert data['client_logs']['by_age'] == {'14-30d': 3, '<7d': 1}
    assert data['database_bytes'] > 0 and data['openedu_questions']['legacy']
    preview = await cleanup(client)
    assert preview['dry_run'] and 'superprivate' not in str(preview)
    for action, expected in zip(ACTIONS, [2, 1, 1, 2, 1, 1, 1, 3], strict=True):
        result = preview['results'][action]
        assert result['matched'] == expected and result['samples'], result
        assert result['affected'] == result['deleted'] == result['merged'] == 0
    assert (await cleanup(client)) == preview
    actual = (await cleanup(client, ACTIONS[:-1], dry_run=False))['results']
    assert all(r['affected'] == r['matched'] for r in actual.values())
    assert await pool.fetchval('SELECT question_key FROM openedu_v2_parse_reports') == 'recoverable'
    assert await pool.fetchval('SELECT count(*) FROM openedu_v2_parse_reports') == 1
    assert {r[0] for r in await pool.fetch('SELECT question_key FROM openedu_v2_questions')} == {
        'safe',
        'math',
        'other',
    }
    assert await pool.fetchval("SELECT incorrect_count FROM openedu_v2_answers WHERE question_key='safe'") == 0
    assert await pool.fetchval("SELECT incorrect_count FROM openedu_v2_answers WHERE question_key='other'") == 1
    assert await pool.fetchval('SELECT count(*) FROM lms_unknown_tasks') == 3
    assert await pool.fetchval('SELECT count(*) FROM lms_questions') == 2
    assert await pool.fetchval('SELECT min(verified) FROM lms_answers') == 1
    assert await pool.fetchval('SELECT count(*) FROM client_logs') == 4
    action = 'prune_client_logs'
    for matched in (3, 1, 0):
        result = (await cleanup(client, [action], dry_run=False, batch_limit=2))['results'][action]
        assert result['matched'] == matched and result['has_more'] == (matched > 2)
        assert result['affected'] == min(matched, 2)
    assert await pool.fetchval('SELECT kind FROM client_logs') == 'recent'


@pytest.mark.asyncio
async def test_cookie_and_explicit_retention(pg):
    pool, client = pg
    await seed(pool)
    del client.headers['Authorization']
    cookie = security.create_admin_cookie_value()
    client.cookies.set(security.ADMIN_COOKIE, cookie)
    client.headers['X-CSRF-Token'] = security._get_signer().loads(cookie)['csrf']
    action = 'purge_openedu_quarantine_unrecoverable'
    await pool.execute("""UPDATE openedu_v2_parse_reports SET created_at=now()-interval '31 days'""")
    result = await cleanup(client, [action], dry_run=False, params={'quarantine_older_than_days': 30})
    assert result['results'][action]['deleted'] == 1
    assert {r[0] for r in await pool.fetch('SELECT question_key FROM openedu_v2_parse_reports')} == {
        'recovered',
        'recoverable',
    }
    action = 'purge_moodle_dirty_unrehashable'
    result = await cleanup(client, [action], dry_run=False, params={'only_zero_verified': False})
    assert result['results'][action]['deleted'] == 2
    assert await pool.fetchval('SELECT count(*) FROM lms_questions') == 1


@pytest.mark.asyncio
async def test_overlap_and_ambiguous_chrome(pg):
    pool, client = pg
    await insert_question(pool)
    target = await insert_question(pool, maintenance.moodle.normalize_segment(STEM, 'a.edu', True))
    ambiguous = await insert_question(pool, 'Video Player is loading. Question follows □', 0, True)
    result = await cleanup(
        client, ['rehash_moodle_dirty_verifiable', 'purge_moodle_dirty_unrehashable'], dry_run=False
    )
    assert result['results']['rehash_moodle_dirty_verifiable']['merged'] == 1
    assert result['results']['purge_moodle_dirty_unrehashable']['matched'] == 0
    assert await pool.fetchval('SELECT verified FROM lms_answers WHERE qid=$1', target) == 1
    assert await pool.fetchval('SELECT count(*) FROM lms_attempts WHERE qid=$1', target) == 2
    assert await pool.fetchval('SELECT count(*) FROM lms_questions WHERE id=$1', ambiguous) == 1


@pytest.mark.asyncio
async def test_conflicting_target_and_stepik_preserved(pg):
    pool, client = pg
    source = await insert_question(pool)
    target = await insert_question(pool, maintenance.moodle.normalize_segment(STEM, 'a.edu', True))
    await pool.execute("UPDATE lms_questions SET variant='' WHERE id=$1", target)
    stepik = await insert_question(pool, 'y □ Баллов: 1 из 1 □', 0, True)
    await pool.execute("UPDATE lms_questions SET platform='stepik' WHERE id=$1", stepik)
    result = await cleanup(
        client, ['rehash_moodle_dirty_verifiable', 'purge_moodle_dirty_unrehashable'], dry_run=False
    )
    assert sum(r['affected'] for r in result['results'].values()) == 0
    assert {r[0] for r in await pool.fetch('SELECT id FROM lms_questions')} == {source, target, stepik}


@pytest.mark.asyncio
async def test_quarantine_uses_current_validation_and_keeps_malformed(pg):
    pool, client = pg
    for key, prompt, qtype in [
        ('empty', '', 'unknown'),
        ('unknown', 'Some question', 'unknown'),
        ('low', 'Some question', 'multiple_choice'),
    ]:
        q = {
            'prompt': prompt,
            'questionType': qtype,
            'parseConfidence': 0.1,
            'answers': [{'answerKey': 'a', 'answerText': 'hello', 'selected': True}],
        }
        await pool.execute(
            """INSERT INTO openedu_v2_parse_reports(test_key,question_key,reason,payload)
            VALUES('t',$1,'old_reason',$2)""",
            key,
            canonical({'question': q}),
        )
    await pool.execute("""INSERT INTO openedu_v2_parse_reports(test_key,question_key,reason)
            VALUES('t','invalid','empty_prompt')""")
    action = 'purge_openedu_quarantine_unrecoverable'
    result = await cleanup(client, [action], dry_run=False)
    assert result['results'][action]['deleted'] == 2
    assert {r[0] for r in await pool.fetch('SELECT question_key FROM openedu_v2_parse_reports')} == {
        'invalid',
        'low',
    }


@pytest.mark.asyncio
async def test_locked_row_is_not_reported_as_deleted(pg):
    pool, client = pg
    await pool.execute("INSERT INTO client_logs(kind,created_at) VALUES('locked', now()-interval '16 days')")
    action = 'prune_client_logs'
    async with pool.acquire() as conn, conn.transaction():
        await conn.fetch('SELECT * FROM client_logs FOR UPDATE')
        result = (await cleanup(client, [action], dry_run=False))['results'][action]
        assert result['matched'] == result['skipped'] == 1 and result['has_more'] and result['deleted'] == 0
    assert (await cleanup(client, [action], dry_run=False))['results'][action]['deleted'] == 1
