"""Integration tests use a unique schema in the explicit LMS_TEST_DSN database."""

import asyncio
import json
import os
import subprocess
import threading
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


RU_PLAYER = (
    'Видеоплеер загружается. Текущее время 0:00 настройки субтитров, откроется диалог '
    'Полноэкранный режим Это модальное окно. Начало диалогового окна. '
    'Сбросить все настройки к значениям по умолчанию Готово Закрыть модальное окно. Конец диалогового окна.'
)
EN_PLAYER = (
    'Video Player is loading. captions settings Fullscreen This is a modal window. '
    'Beginning of dialog window. Reset restore all settings to the default values '
    'Done Close Modal Dialog. End of dialog window.'
)


def dirty_row(segments, qtype='multianswer', *, slots=None, host='a.edu'):
    matching = qtype in ('match', 'randomsamatch', 'ddmatch')
    labels = ['Blue', 'Red'] if matching else []
    slots = slots or (['p1', 'p2'] if matching else ['p1'])
    schema = [['select-one' if matching else 'text', labels]] * len(slots)
    variant = digest([segments, schema])
    fp = digest(['moodle-v2', qtype, segments, slots, labels, variant])
    return {
        'platform': 'moodle',
        'site_host': host,
        'qtype': qtype,
        'fingerprint': fp,
        'variant': variant,
        'question_key': 'mq2_' + digest([fp, None]),
        'body': canonical(
            {'profile': 'moodle-v2', 'slots': slots, 'segments': segments, 'options': labels, 'multi': False}
        ),
    }


@pytest.fixture(scope='module')
def parser_probes():
    script = """
    const {JSDOM}=require('jsdom');
    const parser=require('./js/adapters/moodle_v2_parser');
    const [url,ru,en,short]=process.argv.slice(1);
    const media=(src,text)=>`<div class="video-js vjs-audio"><audio><source src="${src}"></audio>
         <div class="vjs-control-bar">${text}</div></div>`;
    const q=(id,content,type='multianswer',rows='')=>`
       <div id="question-6132203-${id}" class="que ${type} deferredfeedback notyetanswered">
       <div class="content"><div class="formulation"><div class="qtext">
       ${content.replace('□',`<span class="subquestion"><input type="text" name="q6132203:${id}_sub1"></span>`)}
       </div>${rows}</div></div></div>`;
    const tr=(text,i)=>`<tr><td class="text">${text}</td><td class="control"><select name="q6132203:6_sub${i}">
        <option value="0">Choose</option><option value="1">Blue</option><option value="2">Red</option>
        </select></td></tr>`;
    const html=[ru,en,short].map((t,i)=>q(i+1,`Listen. ${media(url,t)} Country: □`));
    html.push(q(4,'The capital is □ Баллов: 1 из 1.'));
    html.push(q(5,`Listen. ${media('/moodle'+url,'')} Country: □`));
    html.push(q(6,'Match:','match',`<table class="answer">${tr('beta',1)}${tr(media(url,''),2)}</table>`));
    html.push(q(7,`Listen. ${media(url,'')} ${'word '.repeat(830)}Country: □`));
    const dom=new JSDOM('<body class="course-1016 cmid-24510">'+html.join('')+'</body>',
         {url:'https://a.edu/mod/quiz/attempt.php?attempt=777&cmid=24510'});
    parser.parseQuestions(dom.window.document).then(qs=>console.log(JSON.stringify(qs.map(q=>q.question||q.reason))));
    """
    return json.loads(
        subprocess.check_output(['node', '-e', script, URL, RU_PLAYER, EN_PLAYER, CHROME], cwd=ROOT, text=True)
    )


@pytest.mark.parametrize(
    ('index', 'stem'),
    [
        (0, STEM.replace(CHROME, RU_PLAYER)),
        (1, STEM.replace(CHROME, EN_PLAYER)),
        (3, 'The capital is □ Баллов: 1 из 1.'),
        (4, f'Listen. /moodle{URL} Country: □'),
    ],
    ids=['1A-ru', '1B-en', '1D-inline', '1E-subpath'],
)
def test_proven_parser_parity(parser_probes, index, stem):
    expected = parser_probes[index]
    kind, _, plan = maintenance.moodle.classify(dirty_row([stem]))
    assert kind == 'rehash_verifiable'
    assert plan['body']['segments'] == expected['segments']
    assert plan['variant'] == expected['variant']
    assert plan['question_key'] == expected['questionKey']


def test_missing_media_and_unsafe_boundaries(parser_probes):
    # 1C: v3.5.0 retained the player's text but lost the source URL.
    assert '[audio:' in parser_probes[2]['segments'][0]
    kind, _, plan = maintenance.moodle.classify(dirty_row([f'Listen. {CHROME} Country: □']))
    assert kind == 'dead_unmatchable' and plan is None
    # 1F: the new first context used to belong to p2.
    assert parser_probes[5]['segments'][1].startswith('[audio:')
    assert parser_probes[5]['segments'][2] == 'beta'
    for qtype in ('match', 'randomsamatch', 'ddmatch'):
        row = dirty_row(['Match:', 'beta', 'https://a.edu' + URL], qtype)
        assert maintenance.moodle.classify(row)[0] == 'review'
    # 1G: the first chunk ends at a different word after canonicalization.
    text = 'Listen. https://a.edu' + URL + ' ' + 'word ' * 830 + 'Country: □'
    cut = text.rfind(' ', 0, 4097)
    segments = [text[:cut], text[cut + 1 :]]
    assert len(parser_probes[6]['segments']) == 2
    assert parser_probes[6]['segments'][1] != segments[1]
    assert maintenance.moodle.classify(dirty_row(segments))[0] == 'review'


@pytest.mark.parametrize(
    'fragment',
    [
        'модальное окно',
        'диалогового окна',
        'Сбросить все настройки',
        'Полноэкранный режим',
        'modal window',
        'dialog window',
        'Close Modal Dialog',
        'End of dialog',
        'Reset restore all settings',
        'captions settings',
        'MediaElement',
    ],
)
def test_residual_player_forces_review(fragment):
    assert maintenance.moodle.classify(dirty_row([STEM + ' ' + fragment]))[0] == 'review'


@pytest.mark.parametrize(
    'placeholder',
    [
        'change_me_admin_password',
        'changeme',
        'changeme-admin-token',
        'change-me-admin-password',
        'TEST_Change_Me_123',
    ],
)
def test_placeholder_header_auth(monkeypatch, placeholder):
    monkeypatch.setattr(settings, 'admin_token', placeholder)
    client = TestClient(create_app())
    assert client.get(API + '/audit', headers={'X-Admin-Token': placeholder}).status_code == 401
    assert client.post(API + '/cleanup', headers={'Authorization': 'Bearer ' + placeholder}).status_code == 401


@pytest.mark.asyncio
async def test_locked_mc_and_moodle_target_do_not_abort_batch(pg):
    pool, client = pg
    await pool.execute("""
        INSERT INTO openedu_v2_questions(test_key,question_key,question_type)
            VALUES('t','a','multiple_choice'),('t','b','multiple_choice');
        INSERT INTO openedu_v2_answers(test_key,question_key,answer_key,verified_count,incorrect_count)
            VALUES('t','a','x',1,1),('t','b','y',1,1);
    """)
    other = await insert_question(pool, STEM.replace('audio.mp3', 'other.mp3'))
    src = await insert_question(pool)
    dst = await insert_question(pool, maintenance.moodle.normalize_segment(STEM, 'a.edu', True))
    actions = ['cleanup_openedu_mc_contradictions', 'rehash_moodle_dirty_verifiable']
    async with pool.acquire() as conn, conn.transaction():
        await conn.fetch("SELECT * FROM openedu_v2_answers WHERE question_key='a' FOR UPDATE")
        await conn.fetch('SELECT * FROM lms_questions WHERE id=$1 FOR UPDATE', dst)
        results = (await cleanup(client, actions, dry_run=False))['results']
        for action in actions:
            result = results[action]
            assert result['matched'] == 2 and result['affected'] == result['skipped'] == 1 and result['has_more']
        assert await conn.fetchval("SELECT incorrect_count FROM openedu_v2_answers WHERE question_key='a'") == 1
        assert await conn.fetchval("SELECT incorrect_count FROM openedu_v2_answers WHERE question_key='b'") == 0
        assert (
            CHROME
            in json.loads(await conn.fetchval('SELECT body FROM lms_questions WHERE id=$1', src))['segments'][0]
        )
        assert (
            CHROME
            not in json.loads(await conn.fetchval('SELECT body FROM lms_questions WHERE id=$1', other))[
                'segments'
            ][0]
        )
    results = (await cleanup(client, actions, dry_run=False))['results']
    assert results[actions[1]]['merged'] == 1 and results[actions[0]]['affected'] == 1


@pytest.mark.asyncio
async def test_inventory_and_hash_samples(pg, monkeypatch):
    pool, client = pg
    key = 'q2_' + '1234abcd' * 8
    await pool.execute("INSERT INTO openedu_v2_questions(test_key,question_key) VALUES('t',$1)", key)
    queries = []
    original = maintenance.ShortReads.fetch

    async def record(self, sql, *args, **kwargs):
        queries.append(sql)
        return await original(self, sql, *args, **kwargs)

    monkeypatch.setattr(maintenance.ShortReads, 'fetch', record)
    data = (await client.get(API + '/audit')).json()
    tables = {r['name']: r for r in data['tables']}
    assert 'openedu_v2_questions' in tables
    legacy = data['openedu_questions']['legacy']
    assert legacy and all(t['estimated'] and t['rows'] == tables[t['name']]['n_live_tup'] for t in legacy)
    assert not any('count(*) from openedu_questions' in sql.lower() for sql in queries)
    sample = data['openedu_questions']['categories']['empty']['samples'][0]
    assert sample['question_key'] == key
    action = 'purge_openedu_garbage_questions'
    assert (await cleanup(client, [action]))['results'][action]['samples'][0]['question_key'] == key
    assert (
        maintenance.sample({'question_key': 'student@example.org'}, 'question_key')['question_key']
        != 'student@example.org'
    )
    assert maintenance.safe(key) != key


@pytest.mark.asyncio
async def test_null_answers_keyset_and_concurrent_change(pg, monkeypatch):
    pool, client = pg
    await pool.execute("""INSERT INTO openedu_v2_parse_reports(test_key,question_key,payload)
        SELECT 't',i::text,'{"question":{"answers":null}}'::jsonb FROM generate_series(1,510) i""")
    action = 'purge_openedu_quarantine_unrecoverable'
    assert (await cleanup(client, [action]))['results'][action]['matched'] == 510
    checked = []
    original = maintenance.validate_reports

    def track(rows):
        checked.extend(r['id'] for r in rows)
        return original(rows)

    monkeypatch.setattr(maintenance, 'validate_reports', track)
    first = (await cleanup(client, [action], dry_run=False, batch_limit=250))['results'][action]
    assert first['affected'] == 250 and first['has_more'] and len(checked) == 250
    before = first['next_before_id']
    assert before == min(checked)
    checked.clear()
    second = (await cleanup(client, [action], dry_run=False, batch_limit=250, params={'before_id': before}))[
        'results'
    ][action]
    assert second['deleted'] == 250 and max(checked) < before
    # Change a tuple after validation but before the write transaction.
    batch = maintenance.Batch(action, maintenance.Cleanup(actions=[action], dry_run=False))
    await maintenance.quarantine(maintenance.ShortReads(), batch)
    await pool.execute("UPDATE openedu_v2_parse_reports SET payload='{}' WHERE id=$1", batch.ids[0])
    async with pool.acquire() as conn, conn.transaction():
        await maintenance.apply_reports(conn, batch)
    assert batch.skipped == 1 and batch.deleted == 9
    assert await pool.fetchval('SELECT id FROM openedu_v2_parse_reports') == batch.ids[0]


@pytest.mark.asyncio
async def test_paged_audit_loop_lag_and_destinations(pg, monkeypatch):
    pool, client = pg
    await pool.execute("""INSERT INTO openedu_v2_parse_reports(test_key,question_key,payload)
        SELECT 't',i::text,'{"question":{"prompt":"Select your answer","questionType":"multiple_choice",
            "parseConfidence":1,"answers":[{"answerKey":"a","answerText":"hello","selected":true}]}}'::jsonb
        FROM generate_series(1,2100) i;
        INSERT INTO openedu_v2_questions(test_key,question_key,prompt)
        SELECT 't',i::text,'Normal prompt' FROM generate_series(1,501) i;
    """)
    await insert_question(pool)
    await insert_question(pool, STEM.replace('audio.mp3', 'other.mp3'))
    await insert_question(pool, maintenance.moodle.normalize_segment(STEM, 'a.edu', True))
    calls = []
    main_thread = threading.get_ident()

    def monitor(fn):
        def wrapped(rows, *args):
            assert threading.get_ident() != main_thread
            assert pool.get_idle_size() == pool.get_size()
            assert 0 < len(rows) <= 250
            calls.append(fn.__name__)
            return fn(rows, *args)

        return wrapped

    for name in ('classify_page', 'scan_questions', 'validate_reports'):
        monkeypatch.setattr(maintenance, name, monitor(getattr(maintenance, name)))
    original = maintenance.ShortReads.fetch

    async def record(self, sql, *args, **kwargs):
        if 'AS pairs(src,new_key)' in sql:
            calls.append('targets')
            assert len(args[0]) == 2
        return await original(self, sql, *args, **kwargs)

    monkeypatch.setattr(maintenance.ShortReads, 'fetch', record)
    loop = asyncio.get_running_loop()
    task = asyncio.create_task(client.get(API + '/audit'))
    lag = []
    while not task.done():
        start = loop.time()
        await asyncio.sleep(0.02)
        lag.append(loop.time() - start - 0.02)
    response = await task
    assert response.status_code == 200, response.text
    data = response.json()
    assert data['openedu_quarantine']['by_current_validation']['recoverable'] == 2100
    assert data['openedu_questions']['total'] == 501
    assert data['moodle_lms_questions']['collisions'] == 1
    assert calls.count('targets') == calls.count('classify_page') == 1
    assert calls.count('scan_questions') == 3 and calls.count('validate_reports') == 9
    print(f'20ms ticker, {len(lag)} ticks, max lag {max(lag) * 1000:.1f} ms')
    assert len(lag) >= 5 and max(lag) < 0.150


@pytest.mark.asyncio
async def test_audit_sections_are_lazy_and_strict(pg, monkeypatch):
    pool, client = pg
    await seed(pool)
    assert set((await client.get(API + '/audit')).json()) == maintenance.SECTIONS
    queries = []
    original = maintenance.ShortReads.fetch

    async def record(self, sql, *args, **kwargs):
        queries.append(sql)
        return await original(self, sql, *args, **kwargs)

    monkeypatch.setattr(maintenance.ShortReads, 'fetch', record)
    for query in ('bogus', 'tables,unknown', 'tables,', '', 'tables&sections=bogus', 'bad&sections=tables'):
        assert (await client.get(API + '/audit?sections=' + query)).status_code == 422
    assert not queries
    selected = 'tables,openedu_questions,moodle_lms_questions'
    response = await client.get(API + '/audit?sections=' + selected)
    assert response.status_code == 200
    assert set(response.json()) == set(selected.split(','))
    assert not any('client_logs' in sql or 'parse_reports' in sql for sql in queries)
    for name in maintenance.SECTIONS:
        assert set((await client.get(API + '/audit?sections=' + name)).json()) == {name}


@pytest.mark.asyncio
async def test_client_logs_single_scan(pg, monkeypatch):
    pool, client = pg
    await pool.execute("""INSERT INTO client_logs(kind,severity,created_at)
        VALUES ('a','warn',now()),('a','warn',now()-interval '10 days'),
               ('a','warn',now()-interval '18 days'),('a','error',now()-interval '31 days'),
               ('b','error',now()),('b','error',now()-interval '12 days')""")
    scans = []
    original = maintenance.ShortReads.fetch

    async def record(self, sql, *args, **kwargs):
        if 'FROM client_logs' in sql:
            scans.append(sql)
            assert kwargs['log_aggregate']
        return await original(self, sql, *args, **kwargs)

    monkeypatch.setattr(maintenance.ShortReads, 'fetch', record)
    response = await client.get(API + '/audit?sections=client_logs')
    assert response.status_code == 200
    assert len(scans) == 1 and 'GROUP BY 1, 2, 3' in scans[0] and 'GROUPING SETS' not in scans[0]
    logs = response.json()['client_logs']
    assert logs['total'] == 6 and logs['total_bytes'] > 0
    assert logs['by_kind'] == {'a': 4, 'b': 2}
    assert logs['by_level'] == {'warn': 3, 'error': 3}
    assert logs['by_age'] == {'<7d': 2, '7-14d': 2, '14-30d': 1, '>30d': 1}
    assert (
        logs['top']
        == logs['top_kind_level']
        == [
            {'kind': 'a', 'level': 'warn', 'count': 3},
            {'kind': 'b', 'level': 'error', 'count': 2},
            {'kind': 'a', 'level': 'error', 'count': 1},
        ]
    )


@pytest.mark.asyncio
async def test_moodle_review_reconciles_rehash_skips(pg):
    pool, client = pg
    await insert_question(pool)
    await insert_question(pool, 'Video Player is loading. Question follows □')
    await insert_question(pool, STEM + ' captions settings')
    await insert_question(pool, 'Mixed □ Баллов: 1 из 1 □', mixed=True)
    await insert_question(pool, STEM.replace('audio.mp3', 'conflict.mp3'))
    target = await insert_question(
        pool, maintenance.moodle.normalize_segment(STEM, 'a.edu', True).replace('audio.mp3', 'conflict.mp3')
    )
    await pool.execute("UPDATE lms_questions SET variant='' WHERE id=$1", target)
    stepik = await insert_question(pool, 'Stepik □ Баллов: 1 из 1')
    await pool.execute("UPDATE lms_questions SET platform='stepik' WHERE id=$1", stepik)
    data = (await client.get(API + '/audit?sections=moodle_lms_questions')).json()['moodle_lms_questions']
    assert data['review_by_reason'] == {
        'residual_noise': 2,
        'unsupported_profile': 1,
    }
    assert data['review_by_flag'] == {'player': 2, 'personal_url': 1, 'cloze_review': 1}
    assert {s['review_reason'] for s in data['samples']['review_has_verified']} == set(data['review_by_reason'])
    assert data['rehash_skipped_by_reason'] == {
        'residual_noise': 2,
        'dead_unmatchable': 1,
        'incompatible_target': 1,
    }
    action = 'rehash_moodle_dirty_verifiable'
    result = (await cleanup(client, [action]))['results'][action]
    assert result['matched'] == 1 and result['skipped'] == sum(data['rehash_skipped_by_reason'].values())


KET_HOST = 'exam1.urfu.ru'
KET_PATH = '/pluginfile.php/100177/question/questiontext/'
KET_URL = f'https://{KET_HOST}{KET_PATH}6138597/1/16471237/KET-Test3_1-'
RU_BAR = (
    'Видеоплеер загружается. Текущее время 0:00 Продолжительность 0:32 Загрузка: 15.11% '
    'Тип потока ПРЯМОЙ ЭФИР Оставшееся время 0:32 1x 2x 1.75x 1.5x 1.25x 1x, выбрано 0.75x 0.5x '
    'Главы Отключить описания, выбрано настройки субтитров, откроется диалог настройки субтитров '
    'Субтитры выкл., выбрано'
)
EN_BAR = (
    'Video Player is loading. Current Time 0:00 Duration 0:32 Loaded: 15.11% Stream Type LIVE '
    'Remaining Time 0:32 1x Chapters captions settings, opens captions settings dialog captions off, selected'
)
RU_MODAL = ' Это модальное окно. Начало диалогового окна. Готово Закрыть модальное окно. Конец диалогового окна.'
EN_MODAL = ' This is a modal window. Beginning of dialog window. Done Close Modal Dialog. End of dialog window.'


@pytest.mark.parametrize(
    ('first', 'second'),
    [
        (RU_BAR, RU_BAR.replace('0:32', '0:28').replace('15.11%', '23.76%')),
        (EN_BAR, EN_BAR + ' Fullscreen'),
        (RU_BAR.replace('0:32', '-:-').replace('15.11%', '0%'), RU_BAR + ' Полноэкранный режим' + RU_MODAL),
        (EN_BAR, EN_BAR + ' Fullscreen' + EN_MODAL),
    ],
    ids=['ru-live', 'en-no-modal', 'ru-second-modal', 'en-second-modal'],
)
def test_ket_two_recordings_match_real_parser(first, second):
    script = """
    const {JSDOM}=require('jsdom');
    const parser=require('./js/adapters/moodle_v2_parser');
    const parts=JSON.parse(process.argv[1]);
    const html=parts.map(({url,bar,img,prompt},i)=>`
        <div class="video-js vjs-audio">
          <audio><source src="${url}" type="audio/mpeg"><a href="${url}">${url}</a></audio>
          <div class="vjs-control-bar">${bar}</div>
        </div>
        <img src="${img}">
        <p>${prompt} <span class="subquestion"><input type="text" name="q6138597:1_sub${i+1}"></span></p>
    `).join('');
    const dom=new JSDOM(`<body class="course-1016 cmid-24510">
       <div id="question-6138597-1" class="que multianswer deferredfeedback notyetanswered">
       <div class="content"><div class="formulation"><div class="qtext">${html}</div></div></div></div>
       </body>`,{url:'https://exam1.urfu.ru/mod/quiz/attempt.php?attempt=777&cmid=24510'});
    parser.parseQuestions(dom.window.document).then(([q])=>console.log(JSON.stringify(q.question||q.reason)));
    """
    parts = [
        {
            'url': f'{KET_URL}{number}.mp3',
            'bar': bar,
            'img': f'{KET_PATH}16471237/image%20%28{number + 1}%29.png',
            'prompt': prompt,
        }
        for number, bar, prompt in (
            (3, first, '3. Which postcard does the woman choose?'),
            (5, second, "5. What did the girl leave at Ben's flat?"),
        )
    ]
    expected = json.loads(
        subprocess.check_output(['node', '-e', script, json.dumps(parts, ensure_ascii=False)], cwd=ROOT, text=True)
    )
    stem = ' '.join('{url} {bar} [img:{img}] {prompt} □'.format(**part) for part in parts)
    row = dirty_row([stem], slots=['p1', 'p2'], host=KET_HOST)
    kind, _, plan, reason = maintenance.moodle.classify_with_reason(row)
    assert kind == 'rehash_verifiable', reason
    assert plan['body']['segments'] == expected['segments']
    assert plan['variant'] == expected['variant']
    assert plan['fingerprint'] == expected['fingerprint']
    assert plan['question_key'] == expected['questionKey']
    (clean,) = plan['body']['segments']
    assert clean.count('[audio:') == clean.count('[img:') == clean.count('□') == 2
    assert all(part['prompt'] in clean for part in parts)


@pytest.mark.parametrize(
    'bar',
    [
        RU_BAR,
        EN_BAR,
        RU_BAR + ' Полноэкранный режим Субтитры выкл. Аудиодорожки',
        EN_BAR + ' Fullscreen' + EN_MODAL,
        RU_BAR + RU_MODAL,
    ],
)
@pytest.mark.parametrize(
    'suffix', ['[img:/pluginfile.php/1/question/questiontext/3/a.png]', ' Look at the six sentences... □']
)
def test_control_bar_boundary(bar, suffix):
    cleaned = maintenance.moodle.normalize_segment(f'{KET_URL}3.mp3 {bar}{suffix}', KET_HOST, True)
    assert cleaned == f'[audio:{KET_PATH}16471237/KET-Test3_1-3.mp3] {suffix.strip()}'


def test_second_dialog_cannot_consume_first_question():
    # No image or blank to stop a loose regex, and the second player lost its URL.
    stem = f'{KET_URL}3.mp3 {RU_BAR} Look at the six sentences... {RU_BAR}{RU_MODAL} Answer □'
    bars = maintenance.moodle.CHROME.findall(stem)
    assert bars == [RU_BAR, RU_BAR + RU_MODAL]
    for prefix in ('', f'{KET_URL}5.mp3 '):
        row = dirty_row([prefix + stem], host=KET_HOST)
        kind, _, plan, why = maintenance.moodle.classify_with_reason(row)
        assert (kind, plan, why) == ('review', None, 'missing_media_tokens')


@pytest.mark.parametrize('fragment', ['[img:/exam.png]', '□', 'captions settings', 'Это модальное окно.'])
def test_malformed_bar_is_review_only(fragment):
    bar = RU_BAR.replace('Главы', fragment) if fragment.startswith(('[', '□')) else RU_BAR + ' ' + fragment
    row = dirty_row([f'{KET_URL}3.mp3 {bar} Question □'], host=KET_HOST)
    kind, _, plan, why = maintenance.moodle.classify_with_reason(row)
    assert (kind, plan, why) == ('review', None, 'residual_noise')


def test_control_bar_still_requires_matching_old_schema():
    stem = f'{KET_URL}3.mp3 {RU_BAR} Question □'
    row = dirty_row([stem], host=KET_HOST)
    row['variant'] = digest([[stem], [['text', [], {'blank': 'lost'}]]])
    row['fingerprint'] = digest(['moodle-v2', 'multianswer', [stem], ['p1'], [], row['variant']])
    row['question_key'] = 'mq2_' + digest([row['fingerprint'], None])
    assert maintenance.moodle.classify(row)[0] == 'dead_unmatchable'


@pytest.mark.parametrize(('bar', 'modal'), [(RU_BAR, RU_MODAL), (EN_BAR, EN_MODAL)])
def test_dialog_after_question_text_is_not_part_of_bar(bar, modal):
    stem = f'{KET_URL}3.mp3 {bar} Look at the six sentences...{modal} Answer □'
    assert maintenance.moodle.CHROME.findall(stem) == [bar]
    cleaned = maintenance.moodle.normalize_segment(stem, KET_HOST, True)
    assert 'Look at the six sentences...' in cleaned
    kind, _, plan, why = maintenance.moodle.classify_with_reason(dirty_row([stem], host=KET_HOST))
    assert (kind, plan, why) == ('review', None, 'residual_noise')


@pytest.mark.asyncio
async def test_rekey_preserves_and_reconciles_partial_conflicts(pg):
    from app import lms_v3_service as svc
    from app.lms_v3_schemas import Attempt, Batch, QueryItem

    pool, client = pg
    clean_stem = maintenance.moodle.normalize_segment(STEM, 'a.edu', True)

    def make_question(stem):
        schema = [['text', []]]
        variant = digest([[stem], schema])
        fp = digest(['moodle-v2', 'multianswer', [stem], ['p1'], [], variant])
        return {
            'qtype': 'multianswer',
            'segments': [stem],
            'slots': ['p1'],
            'options': [],
            'variant': variant,
            'fingerprint': fp,
            'questionKey': 'mq2_' + digest([fp, None]),
            'multi': False,
        }

    def make_batch(items, test_key):
        return {
            'scope': {'platform': 'moodle', 'siteHost': 'a.edu', 'courseKey': 'c', 'testKey': test_key},
            'client': {'extensionVersion': '3.5.1', 'parserVersion': '2', 'profileVersion': 'moodle-v2'},
            'items': items,
        }

    async def submit(stem, test_key, actor, revision, verdict):
        item = {
            'ref': f'r{revision}',
            'attemptRef': f'att-{test_key}-{actor}-{revision}',
            'slot': 's1',
            'stage': 'review',
            'question': make_question(stem),
            'selected': {'p1': 'Spain'},
            'revision': revision,
            'evidence': [{'scope': 'question', 'kind': 'state', 'verdict': verdict}],
        }
        res = await svc.ingest_lms_v3_attempts(database, Batch[Attempt](**make_batch([item], test_key)), actor)
        assert res[0]['status'] == 'accepted'

    async def query_clean(test_key):
        q_item = make_question(clean_stem) | {'ref': 'q', 'eventId': str(uuid4())}
        res = await svc.query_lms_v3_solutions(database, Batch[QueryItem](**make_batch([q_item], test_key)), 1)
        return res[0]

    # Case 1: non-overlapping actors (dirty src has partial from actor 2, clean dst has correct from actor 1).
    await submit(STEM, 't-nonoverlap', actor=2, revision=1, verdict='partial')
    await submit(clean_stem, 't-nonoverlap', actor=1, revision=1, verdict='correct')

    # Case 2: overlapping actor where clean target has newer correct revision (rev 2 > rev 1 partial).
    await submit(STEM, 't-target-wins', actor=2, revision=1, verdict='partial')
    await submit(clean_stem, 't-target-wins', actor=1, revision=1, verdict='correct')
    await submit(clean_stem, 't-target-wins', actor=2, revision=2, verdict='correct')

    # Case 3: overlapping actor where dirty source has newer partial revision (rev 2 > rev 1 correct).
    await submit(STEM, 't-source-wins', actor=2, revision=2, verdict='partial')
    await submit(clean_stem, 't-source-wins', actor=1, revision=1, verdict='correct')
    await submit(clean_stem, 't-source-wins', actor=2, revision=1, verdict='correct')

    action = 'rehash_moodle_dirty_verifiable'
    applied = (await cleanup(client, [action], dry_run=False))['results'][action]
    assert applied['affected'] == 3 and applied['merged'] == 3

    async def counts(test_key):
        row = await pool.fetchrow(
            """SELECT a.verified, a.incorrect, a.selected, a.conflicts
               FROM lms_answers a JOIN lms_questions q ON q.id=a.qid
               WHERE q.test_key=$1""",
            test_key,
        )
        return tuple(row)

    # Case 1: non-overlapping partial conflict is preserved and remains reversible on a later revision.
    assert await counts('t-nonoverlap') == (1, 0, 2, 1)
    q1 = await query_clean('t-nonoverlap')
    assert q1['status'] == 'ambiguous' and not q1['autoAllowed'] and q1['answers'][0]['conflicts'] == 1
    await submit(clean_stem, 't-nonoverlap', actor=2, revision=2, verdict='correct')
    assert await counts('t-nonoverlap') == (2, 0, 2, 0)
    q1_fixed = await query_clean('t-nonoverlap')
    assert q1_fixed['status'] == 'hit' and q1_fixed['autoAllowed']

    # Case 2: superseded partial conflict from older source revision was subtracted cleanly.
    assert await counts('t-target-wins') == (2, 0, 2, 0)
    q2 = await query_clean('t-target-wins')
    assert q2['status'] == 'hit' and q2['autoAllowed']

    # Case 3: newer partial conflict from source superseded older correct revision in target.
    assert await counts('t-source-wins') == (1, 0, 2, 1)
    q3 = await query_clean('t-source-wins')
    assert q3['status'] == 'ambiguous' and not q3['autoAllowed'] and q3['answers'][0]['conflicts'] == 1


@pytest.mark.asyncio
async def test_rekey_merges_selection_stats_and_participant_selections(pg):
    from app import lms_v3_service as svc
    from app.lms_v3_schemas import Attempt, Batch, QueryItem

    pool, client = pg
    clean_stem = maintenance.moodle.normalize_segment(STEM, 'a.edu', True)

    def make_question(stem):
        labels = ['France', 'Spain']
        schema = [['select-one', labels]]
        variant = digest([[stem], schema])
        fp = digest(['moodle-v2', 'multianswer', [stem], ['p1'], labels, variant])
        return {
            'qtype': 'multianswer',
            'segments': [stem],
            'slots': ['p1'],
            'options': labels,
            'variant': variant,
            'fingerprint': fp,
            'questionKey': 'mq2_' + digest([fp, None]),
            'multi': False,
        }

    def make_batch(items, test_key):
        return {
            'scope': {'platform': 'moodle', 'siteHost': 'a.edu', 'courseKey': 'c', 'testKey': test_key},
            'client': {'extensionVersion': '3.5.2', 'parserVersion': '2', 'profileVersion': 'moodle-v2'},
            'items': items,
        }

    async def vote(stem, test_key, actor, revision, country):
        item = {
            'ref': f's{revision}',
            'attemptRef': f'att-{test_key}-{actor}-{revision}',
            'slot': 's1',
            'stage': 'attempt',
            'question': make_question(stem),
            'selected': {'p1': country},
            'revision': revision,
            'evidence': [],
            'selectionOrigin': 'independent_submitted',
            'attemptSubmitted': True,
        }
        res = await svc.ingest_lms_v3_attempts(database, Batch[Attempt](**make_batch([item], test_key)), actor)
        assert res[0]['status'] == 'accepted'

    async def query_clean(test_key):
        q_item = make_question(clean_stem) | {'ref': 'q', 'eventId': str(uuid4())}
        res = await svc.query_lms_v3_solutions(database, Batch[QueryItem](**make_batch([q_item], test_key)), 1)
        return res[0]

    # Case 1: in-place rekey without target collision preserves selection stats and reversibility.
    await vote(STEM, 'sel-inplace', actor=1, revision=1, country='Spain')
    await vote(STEM, 'sel-inplace', actor=2, revision=1, country='France')

    # Case 2: non-overlapping merge sums votes from source and target.
    await vote(STEM, 'sel-nonoverlap', actor=2, revision=1, country='Spain')
    await vote(clean_stem, 'sel-nonoverlap', actor=1, revision=1, country='Spain')
    await vote(clean_stem, 'sel-nonoverlap', actor=3, revision=1, country='France')

    # Case 3: overlapping actor where clean target wins (rev 2 Spain > rev 1 France).
    await vote(STEM, 'sel-target-wins', actor=2, revision=1, country='France')
    await vote(clean_stem, 'sel-target-wins', actor=2, revision=2, country='Spain')

    # Case 4: overlapping actor where dirty source wins (rev 2 France > rev 1 Spain).
    await vote(STEM, 'sel-source-wins', actor=2, revision=2, country='France')
    await vote(clean_stem, 'sel-source-wins', actor=2, revision=1, country='Spain')

    action = 'rehash_moodle_dirty_verifiable'
    applied = (await cleanup(client, [action], dry_run=False))['results'][action]
    assert applied['affected'] == 4 and applied['merged'] == 3

    def summary(result):
        stats = result['selectionStats']
        return stats['totalVotes'], [(i['response']['p1'], i['votes']) for i in stats['items']]

    # Case 1: in-place rekeyed keys match clean query and allow later revision switches.
    total_inplace, items_inplace = summary(await query_clean('sel-inplace'))
    assert total_inplace == 2 and dict(items_inplace) == {'France': 1, 'Spain': 1}
    await vote(clean_stem, 'sel-inplace', actor=2, revision=2, country='Spain')
    assert summary(await query_clean('sel-inplace')) == (2, [('Spain', 2)])

    # Case 2: non-overlapping merge summed Spain=2, France=1.
    assert summary(await query_clean('sel-nonoverlap')) == (3, [('Spain', 2), ('France', 1)])

    # Case 3: target's newer revision won and source's France vote was subtracted/deleted.
    assert summary(await query_clean('sel-target-wins')) == (1, [('Spain', 1)])
    assert (
        await pool.fetchval(
            """SELECT count(*) FROM lms_selection_stats s
               JOIN lms_questions q ON q.id=s.qid WHERE q.test_key='sel-target-wins'"""
        )
        == 1
    )

    # Case 4: source's newer revision won and target's Spain vote was subtracted/deleted.
    assert summary(await query_clean('sel-source-wins')) == (1, [('France', 1)])
    assert (
        await pool.fetchval(
            """SELECT count(*) FROM lms_selection_stats s
               JOIN lms_questions q ON q.id=s.qid WHERE q.test_key='sel-source-wins'"""
        )
        == 1
    )

    # Case 5: tombstone retraction survives rekey/merge and still blocks delayed lower-revision retries.
    await vote(STEM, 'sel-tombstone-merge', actor=2, revision=5, country='France')
    retract_review = {
        'ref': 'rev6',
        'attemptRef': 'att-sel-tombstone-merge-2-5',
        'slot': 's1',
        'stage': 'review',
        'question': make_question(STEM),
        'selected': {'p1': 'Spain'},
        'revision': 6,
        'evidence': [{'scope': 'question', 'kind': 'state', 'verdict': 'incorrect'}],
    }
    res_ret = await svc.ingest_lms_v3_attempts(
        database, Batch[Attempt](**make_batch([retract_review], 'sel-tombstone-merge')), 2
    )
    assert res_ret[0]['status'] == 'accepted'
    # Clean target has older live vote (rev 5) for the same actor; source's rev 6 tombstone must win on merge.
    await vote(clean_stem, 'sel-tombstone-merge', actor=2, revision=5, country='France')
    applied_tomb = (await cleanup(client, [action], dry_run=False))['results'][action]
    assert applied_tomb['affected'] == 1 and applied_tomb['merged'] == 1
    assert 'selectionStats' not in await query_clean('sel-tombstone-merge')
    # Delayed lower-revision retry (rev 4) against merged clean question must still be blocked by the tombstone.
    await vote(clean_stem, 'sel-tombstone-merge', actor=2, revision=4, country='France')
    assert 'selectionStats' not in await query_clean('sel-tombstone-merge')
    assert (
        await pool.fetchval(
            """SELECT count(*) FROM lms_selection_stats s
               JOIN lms_questions q ON q.id=s.qid WHERE q.test_key='sel-tombstone-merge'"""
        )
        == 0
    )
