'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const { spawn, execFileSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const parser = require('../js/adapters/moodle_v2_parser');
const gate = require('../js/adapters/moodle_legacy_gate');
const content = require('../js/adapters/moodle_v2_content');
const python = process.env.MOODUSH_PYTHON;
const pg = process.env.LMS_TEST_DSN;
const root = path.resolve(__dirname, '..');
const pythonOpts = { cwd: path.join(root, 'python', 'tests'), env: { ...process.env, PYTHONPATH: path.join(root, 'python'), PYTHONDONTWRITEBYTECODE: '1' } };
const url = (stage) => 'https://campus.test/mod/quiz/' + stage + '.php?attempt=11';
const scope = { platform: 'moodle', siteHost: 'campus.test', courseKey: '|course:42', testKey: 'cm:731' };
const types = ['multichoice', 'truefalse', 'shortanswer', 'numerical', 'match', 'gapselect', 'multianswer',
    'ddwtos', 'ordering', 'calculated', 'calculatedsimple', 'calculatedmulti',
    'ddmatch', 'wordselect', 'ddimageortext', 'stack', 'stack'];
const expected = ['Blue', 'true', 'sky', '42', { p1: 'Blue' }, { p1: 'Blue' }, { p1: 'sky' },
    { p1: 'Blue' }, ['Blue', 'Red'], '42', '42', 'Blue', { s1: 'Red', s2: 'Blue' },
    ['1: the', '3: the'], { p1: 'Blue', p2: '[img:/pluginfile.php/33/question/dragimage/56/red.svg]' },
    'x^2', { ans1: 'x^2', ans2: 'Blue', ans3: 'x+1' }];
const manual = new Set(['ddimageortext', 'ddmatch']);
function markup(i, filled = false, graded = filled) {
    const type = types[i];
    const value = (s) => filled ? s : '';
    const checked = value('checked');
    const select = `<select name="q2:${i}_ans2"><option value="">Choose</option>
        <option value="1" ${value('selected')}>Blue</option><option value="2">Red</option></select>`;
    const image = (area, filename) =>
        `/tokenpluginfile.php/PRIVATE/33/question/${area}/${graded ? 123 : 456}/5/56/${filename}?sesskey=PRIVATE`;
    const answer = () => {
        switch (type) {
            case 'truefalse':
            case 'multichoice':
            case 'calculatedmulti':
                return `<div class="answer"><label><input type="radio" name="r${i}" ${checked}>${type === 'truefalse' ? 'True' : 'Blue'}</label>
                    <label><input type="radio" name="r${i}">${type === 'truefalse' ? 'False' : 'Red'}</label></div>`;
            case 'match':
                return `<table class="answer"><tr><td class="text">Sky</td><td class="control">${select}</td></tr></table>`;
            case 'gapselect': return select;
            case 'shortanswer':
            case 'multianswer': return `<input type="text" value="${value('sky')}">`;
            case 'ddwtos': return `<span class="drop place1 group1"></span><span class="draghome choice1 group1">Blue</span><input type="hidden" class="placeinput place1 group1" value="${value(1)}">`;
            case 'ordering': return filled
                ? '<ul class="sortablelist"><li id="ord1">Blue</li><li id="ord2">Red</li></ul><input type="hidden" name="q2:8_response_1" value="ord1,ord2">'
                : '<ul class="sortablelist"><li id="ord2">Red</li><li id="ord1">Blue</li></ul><input type="hidden" name="q2:8_response_1" value="ord2,ord1">';
            case 'ddmatch': {
                const sky = `<tr><td class="c0">Sky</td><td class="c1"><input type="hidden" name="q2:13_sub1" value="${value(1)}"></td></tr>`;
                const rose = `<tr><td class="text">Rose</td><td class="control">${value('<div class="matchdrag">Red</div>')}</td></tr>`;
                return `<table class="ddmatch-table">${graded ? rose + sky : sky + rose}</table>
                    <ul class="matchorigin"><li data-id="1">Blue</li><li data-id="2">Red</li></ul>`;
            }
            case 'wordselect': return `<span class="selectable" data-name="word1">the<input type="checkbox" ${checked}></span>
                <span class="selectable">sky<input type="checkbox"></span>
                <span class="selectable ${value('selected')}" role="checkbox" aria-checked="${filled}">the</span>`;
            case 'ddimageortext': return `<div class="ddarea"><img class="dropbackground" src="${image('bgimage', 'map.svg')}">
                <div class="dropzones"><input type="hidden" class="placeinput place1" name="q2:15_p1" value="${value(1)}">
                <input type="hidden" class="placeinput place2" name="q2:15_p2" value="${value(2)}"></div>
                <div class="draghomes"><div class="draghome choice1" aria-hidden="true">Blue</div>
                <div class="draghome choice2" aria-hidden="true"><img src="${image('dragimage', 'red.svg')}"></div></div></div>`;
            case 'stack': return `<math><msup><mi>x</mi><mn>2</mn></msup></math><span> and </span><script type="math/tex">x+1</script>
                <input name="q2:16_ans1" value="${value('x^2')}"><input type="hidden" name="q2:16_ans1_val" value="PRIVATE">
                <input name="q2:16_ans1_score" value="PRIVATE"><span class="stackinputfeedback">${value('PRIVATE')}</span>
                ${i === 15 ? '' : select + '<textarea name="q2:16_ans3">' + value('x+1') + '</textarea>'}`;
            default: return `<input type="text" value="${value(42)}">`;
        }
    };
    return `<div class="que ${type} ${graded ? 'correct' : 'notyetanswered'}" id="question-123-${i + 1}">
        <div class="info"><div class="grade">${graded ? '1 / 1' : ''}</div></div>
        <div class="formulation"><div class="qtext">Question ${i + 1}
        <span class="profile"><math><mi>PRIVATE</mi></math></span><span data-userid="12">PRIVATE</span></div>
        ${answer()}</div></div>`;
}
const html = (filled, graded = filled) => '<!doctype html><body class="course-42 cmid-731" data-userid="12"><form id="responseform">' +
    types.map((_, i) => markup(i, filled, graded)).join('') + '</form></body>';
function doc(stage, body = html(stage === 'review')) {
    const d = new JSDOM(body, { url: url(stage) }).window.document;
    d.querySelector('[role=checkbox]')?.addEventListener('click', ({ target }) =>
        target.setAttribute('aria-checked', String(target.getAttribute('aria-checked') !== 'true')));
    return d;
}
test('16 types, stable identities, interactive grades, review, apply, readback and undo', async () => {
    const [blank, filled, graded, review] = await Promise.all([
        doc('attempt'), doc('attempt', html(true, false)), doc('attempt', html(true)), doc('review'),
    ].map(parser.parseQuestions));
    assert.deepEqual(blank.map((q) => q.question?.qtype || q.unknown), types);
    for (const [i, q] of blank.entries()) {
        for (const other of [filled[i], graded[i], review[i]]) {
            assert.deepEqual(other.question, q.question);
            assert.deepEqual(other.selected, expected[i]);
        }
        for (const [stage, parsed] of [['review', review], ['attempt', graded]]) {
            const item = await parser.attemptItem(parsed[i], stage, 'opaque');
            assert.equal(item.evidence[0].grade, 1);
            assert.doesNotMatch(JSON.stringify(item), /PRIVATE|userid|sesskey|tokenpluginfile/i);
        }
        const events = [];
        for (const name of ['input', 'change']) q.node.addEventListener(name, () => events.push(name));
        const result = await parser.applyMoodleAnswer(q, expected[i]);
        if (manual.has(types[i])) {
            assert.equal(result.reason, 'manual_only');
        } else {
            assert.equal(result.status, 'full', types[i]);
            assert.deepEqual((await parser.parseQuestion(q.node)).selected, expected[i]);
            if (types[i] === 'stack') assert.deepEqual(events, q.fields.flatMap(() => ['input', 'change']));
            assert.equal(result.undo(), true);
        }
        assert.deepEqual((await parser.parseQuestion(q.node)).initial, q.initial);
    }
});
test('ddmatch preserves slot bindings and identity across shuffled rows', async () => {
    const [attempt] = await parser.parseQuestions(doc('attempt', markup(12, true, false)));
    const [review] = await parser.parseQuestions(doc('review', markup(12, true)));
    assert.deepEqual(attempt.fields.map((f) => [f.slot, f.context]), [['s1', 'Rose'], ['s2', 'Sky']]);
    assert.deepEqual(attempt.question, review.question);
    assert.deepEqual(attempt.selected, expected[12]);
    assert.deepEqual(review.selected, expected[12]);
});
test('ddimageortext scopes repeated choice IDs to each group and rejects ambiguous bindings', async () => {
    const d = doc('review', markup(14, true));
    d.querySelector('.place1').classList.add('group1');
    d.querySelector('.place2').classList.add('group2');
    d.querySelectorAll('.draghome').forEach((el) => el.classList.add('group1'));
    d.querySelector('.draghomes').insertAdjacentHTML('beforeend', `
        <div class="draghome group2 choice1" aria-hidden="true">Oak</div>
        <div class="draghome group2 choice2" aria-hidden="true">Pine</div>`);
    const [q] = await parser.parseQuestions(d);
    assert.deepEqual(q.selected, { p1: 'Blue', p2: 'Pine' });
    assert.deepEqual([...q.fields[1].options.values()], ['Oak', 'Pine']);
    assert.equal(parser.extractReviewEvidence(q)[0].grade, 1);
    d.querySelector('.place2').classList.remove('group2');
    assert.equal((await parser.parseQuestions(d))[0].unknown.reason, 'parse_dup_options');
    d.querySelector('.place2').classList.add('group2');
    d.querySelector('.group2.choice2').classList.replace('choice2', 'choice1');
    assert.equal((await parser.parseQuestions(d))[0].unknown.reason, 'parse_dup_options');
});
test('drag origins ignore hidden templates without exposing private labels', async () => {
    for (const i of [12, 14]) {
        const d = doc('review', markup(i, true));
        const [before] = await parser.parseQuestions(d);
        d.querySelector('.matchorigin,.draghomes').insertAdjacentHTML('beforeend', `
            <div class="draghome choice1 d-none">PRIVATE</div>
            <div class="d-none"><div class="draghome choice2">PRIVATE</div></div>
            <div class="profile"><div class="draghome choice1">PRIVATE</div></div>
            <div class="draghome choice2" data-userid="12" aria-hidden="true">PRIVATE</div>`);
        const [after] = await parser.parseQuestions(d);
        assert.deepEqual(after.question, before.question);
        assert.deepEqual(after.selected, expected[i]);
    }
});
test('Auto ownership, ambiguous bindings, private math and foreign images fail closed', async () => {
    for (let i = 12; i < types.length; i++) {
        const d = doc('attempt', markup(i));
        assert.equal(gate.owner('attempt', d, {}), 'moodush');
        assert.equal(gate.owner('attempt', d, { providerMode: 'syncshare' }), 'legacy');
        d.querySelector('.qtext').innerHTML = '<math><mrow data-userid="1">PRIVATE</mrow></math>';
        assert.equal((await parser.parseQuestions(d))[0].unknown.reason, 'parse_bad_math');
    }
    for (const body of [markup(12).replace('>Red', '>Blue'), markup(14).replace('src="/', 'src="https://other.test/'),
        markup(14).replace('place2', 'place1'), markup(16).replace('_ans3', '_ans1')]) {
        assert.ok((await parser.parseQuestions(doc('attempt', body)))[0].unknown);
    }
    const parse = async (s) => (await parser.parseQuestions(doc('review', s)))[0];
    const select = await parse(markup(4, true).replace('que match', 'que ddmatch'));
    assert.deepEqual(select.selected, { s1: 'Blue' });
    const q = await parse(markup(12, false, true).replace(/<\/div>$/, '<div class="rightanswer"><li data-slot="s1">Red</li><li data-slot="s2">Blue</li></div></div>'));
    assert.deepEqual(parser.extractReviewEvidence(q)[0].response, expected[12]);
    q.node.querySelector('li[data-slot]').dataset.slot = 's2';
    assert.deepEqual(parser.extractReviewEvidence(q), []);
    q.node.querySelector('.rightanswer').textContent = 'Правильный ответ: Rose → Red, Sky → Blue';
    assert.deepEqual(parser.extractReviewEvidence(q)[0].response, expected[12]);
    q.node.querySelector('.rightanswer').textContent = 'Sky → Red, Sky → Blue';
    assert.deepEqual(parser.extractReviewEvidence(q), []);
    const stack = await parse(markup(15, true));
    assert.match(stack.question.variant, /^[a-f0-9]{64}$/);
    assert.notEqual(stack.question.variant, (await parse(markup(15, true).replace('>2</mn>', '>3</mn>'))).question.variant);
    assert.notEqual(stack.question.variant, (await parse(markup(15, true).replace('x+1', 'x-1'))).question.variant);
});
test('rejected word click rolls back and STACK preserves edits', async () => {
    const d = doc('attempt');
    const qs = await parser.parseQuestions(d);
    d.querySelector('[role=checkbox]').addEventListener('click', (e) => e.stopImmediatePropagation(), true);
    assert.equal((await parser.applyMoodleAnswer(qs[13], expected[13])).reason, 'rejected');
    assert.equal(d.querySelector('.selectable input').checked, false);
    const simple = doc('attempt', markup(13).replace('role="checkbox" aria-checked="false"', ''));
    simple.querySelectorAll('.selectable')[2].onclick = (e) => e.target.classList.toggle('selected');
    const [words] = await parser.parseQuestions(simple);
    const click = await parser.applyMoodleAnswer(words, ['3: the']);
    assert.equal(click.status, 'full');
    assert.equal(click.undo(), true);
    const stack = qs[16];
    const applied = await parser.applyMoodleAnswer(stack, expected[16]);
    stack.fields[2].el.value = 'manual';
    assert.equal(applied.undo(), false);
    assert.equal((await parser.applyMoodleAnswer(stack, expected[16])).reason, 'manual_input');
});

test('legacy ownership preserves opt-in attempt drafts and verified review collection', async () => {
    for (const providerMode of ['auto', 'syncshare']) {
        const data = { paramExtPlatformSettingsV2: { moodle: { providerMode, collectEnabled: true },
            backend: { openedu: { hasToken: true } } } };
        const local = { get: async () => data, set: async (o) => Object.assign(data, o) };
        for (const stage of ['attempt', 'review']) {
            const ops = [];
            const instance = await content.start({
                document: doc(stage, html(true)), chrome: { storage: { local } },
                loadLegacy: async () => {},
                createUI: () => assert.fail('second UI'),
                createClient: () => ({ dispose() {}, send: async (op, batch) => {
                    assert.equal(batch.items.length, types.length);
                    ops.push(op);
                    return [];
                } }),
            });
            assert.deepEqual(ops, stage === 'review' ? ['attempts'] : providerMode === 'auto' ? ['query', 'attempts'] : []);
            assert.deepEqual(Object.values(data['moodush.v3.moodle.drafts'][0].slots).map((s) => s.selected), expected);
            instance.dispose();
        }
    }
});

test('16 types through Pydantic, prepare and optional PostgreSQL 16 ingest and query', { skip: !python }, async () => {
    const attempts = await parser.parseQuestions(doc('attempt', html(true)));
    const query = await parser.parseQuestions(doc('attempt'));
    const items = await Promise.all(attempts.map(async (q) => {
        const { attemptFingerprint, ...item } = await parser.attemptItem(q, 'attempt', 'opaque');
        return item;
    }));
    const packets = [parser.batch(scope, items), parser.batch(scope, query.map((q) => parser.queryItem(q)))];
    const code = `
import asyncio, json, os, sys
from test_lms_v3 import pg_database, svc, Batch, Attempt, QueryItem
a, q = json.load(sys.stdin)
attempts, queries = Batch[Attempt](**a), Batch[QueryItem](**q)
for item, query in zip(attempts.items, queries.items, strict=True):
    obs = svc.prepare(item, attempts.scope.params(), attempts.client.profileVersion, 'actor')
    assert obs.verdict == 'correct' and item.question.questionKey == query.questionKey
async def run():
    async with pg_database() as db:
        assert (await db.pool.fetchval('SHOW server_version_num')).startswith('16')
        results = await svc.ingest_lms_v3_attempts(db, attempts, 1)
        assert all(r['status'] == 'accepted' for r in results), results
        hits = await svc.query_lms_v3_solutions(db, queries, 2)
        for hit, item in zip(hits, attempts.items, strict=True):
            assert hit['status'] == 'hit' and hit['answers'][0]['verified'] >= 1, hit
            assert hit['answers'][0]['response'] == item.selected
if os.getenv('LMS_TEST_DSN'):
    asyncio.run(run())
`;
    execFileSync(python, ['-c', code], { ...pythonOpts, input: JSON.stringify(packets) });
});

// Opt in with MOODUSH_CHROMIUM (full Chromium executable), Playwright,
// MOODUSH_PYTHON, LMS_TEST_DSN and openssl. No manifest or bundle rewriting.
test('unpacked MV3 review → local HTTPS FastAPI/PG → dynamic attempt, StickUI and undo', {
    skip: !process.env.MOODUSH_CHROMIUM || !pg || !python, timeout: 90000,
}, async (t) => {
    const { chromium } = require('playwright');
    const { once } = require('node:events');
    const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'moodle-mv3-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const key = path.join(dir, 'key.pem'), cert = path.join(dir, 'cert.pem');
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
        '-subj', '/CN=localhost', '-keyout', key, '-out', cert], { stdio: 'ignore' });
    const server = spawn(python, ['-u', '-c', `
import asyncio, sys, uvicorn
from test_lms_v3 import pg_database, settings, database
from fastapi import FastAPI
from app.lms_v3_router import router
async def main():
    async with pg_database() as db:
        database.pool = db.pool
        settings.api_bearer_token = 'fixture'
        app = FastAPI()
        app.include_router(router, prefix='/api')
        # The legacy bundle polls feature flags on extension startup.
        @app.get('/api/v2/feature-flags')
        async def flags():
            return dict(flags=[], ttl=3600)
        config = uvicorn.Config(app, host='127.0.0.1', port=0, log_level='error',
                                ssl_keyfile=sys.argv[1], ssl_certfile=sys.argv[2])
        server = uvicorn.Server(config)
        task = asyncio.create_task(server.serve())
        while not server.started:
            await asyncio.sleep(.01)
        print(server.servers[0].sockets[0].getsockname()[1])
        await asyncio.to_thread(sys.stdin.readline)
        server.should_exit = True
        await task
asyncio.run(main())
`, key, cert], { ...pythonOpts, stdio: ['pipe', 'pipe', 'inherit'] });
    t.after(async () => {
        if (server.exitCode === null) {
            const exit = once(server, 'exit');
            server.stdin.end('\n');
            await exit;
        }
        assert.equal(server.exitCode, 0);
    });
    const [port] = await Promise.race([once(server.stdout, 'data'), once(server, 'exit')]);
    assert.match(String(port).trim(), /^\d{2,5}$/);
    const context = await chromium.launchPersistentContext('', {
        executablePath: process.env.MOODUSH_CHROMIUM, headless: true,
        args: ['--disable-extensions-except=' + root, '--load-extension=' + root,
            '--no-proxy-server', '--ignore-certificate-errors',
            '--host-resolver-rules=MAP *.me 127.0.0.1:' + String(port).trim() + ', MAP * ~NOTFOUND'],
    });
    t.after(() => context.close());
    const errors = [];
    context.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
    await worker.evaluate(async () => {
        await chrome.storage.local.set({ paramExtPlatformSettingsV2: {
            moodle: { enabled: true, collectEnabled: true, providerMode: 'moodush', displayMode: 'sidebar' },
            backend: { openedu: { apiToken: 'fixture', apiBaseUrl: 'https://paramext.ruka.me/api' } },
        } });
    });
    const page = await context.newPage();
    page.on('pageerror', (err) => errors.push(err.message));
    page.setDefaultTimeout(10000);
    await page.route('**/*', (route) => {
        const u = route.request().url();
        if (u === url('review') || u === url('attempt'))
            return route.fulfill({ contentType: 'text/html', body: u === url('review') ? html(true) :
                '<!doctype html><body class="course-42 cmid-731" data-userid="12">' + markup(0) + '</body>' });
        return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg"/>' });
    });
    await page.goto(url('review'));
    const poll = async (fn) => {
        for (let i = 0; i < 100; i++) {
            if (await fn()) return;
            await page.waitForTimeout(100);
        }
        assert.fail(JSON.stringify({ errors, storage: await worker.evaluate(async () =>
            Object.keys(await chrome.storage.local.get(null))) }));
    };
    await poll(() => worker.evaluate(async (n) => Object.values(await chrome.storage.local.get(null)).some(
        (v) => Array.isArray(v) && v.filter((x) => String(x[0]).startsWith('attempts:')).length === n), types.length));
    assert.equal(await page.locator('[data-moodush-host]').count(), 0);
    await page.goto(url('attempt'));
    await page.locator('[data-moodush-inline-host]').first().waitFor({ state: 'attached' });
    await page.evaluate((rest) => {
        document.body.insertAdjacentHTML('beforeend', rest);
        document.querySelector('[role=checkbox]').onclick = ({ target }) =>
            target.setAttribute('aria-checked', String(target.getAttribute('aria-checked') !== 'true'));
    }, types.slice(1).map((_, i) => markup(i + 1)).join(''));
    await poll(async () => (await page.locator('article.ms-card .ms-ans-row').count()) === types.length);
    for (const [i, type] of types.entries()) {
        const card = page.locator(`article.ms-card[data-question-id="s${i + 1}"]`);
        const button = card.locator('.ms-ans-row');
        const node = page.locator('#question-123-' + (i + 1));
        const values = () => node.evaluate((el) => Array.from(el.querySelectorAll('input,select,textarea,[role=checkbox]'),
            (e) => e.getAttribute('aria-checked') ?? (e.type === 'checkbox' || e.type === 'radio' ? e.checked : e.value)));
        const before = await values();
        assert.equal((await button.innerText()).includes('Введите вручную'), manual.has(type));
        await button.click();
        if (!manual.has(type)) {
            const undo = card.locator('[data-testid=undo-question-btn]');
            await undo.waitFor();
            assert.notDeepEqual(await values(), before);
            await undo.click();
        }
        await poll(async () => JSON.stringify(await values()) === JSON.stringify(before));
    }
    assert.deepEqual(errors, []);
});
