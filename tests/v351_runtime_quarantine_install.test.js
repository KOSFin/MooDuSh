'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const { execFileSync } = require('node:child_process');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const runtime = require('../js/core/lms_runtime');
const moodle = require('../js/adapters/moodle_v2_parser');
const stepik = require('../js/adapters/stepik_parser');
const fixtures = require('./fixtures/stepik/stepik_fixtures.json');
const { html } = require('./fixtures/moodle_qtypes');
const python = process.env.MOODUSH_PYTHON;
const py = (code, input) => JSON.parse(execFileSync(python, ['-c', code], {
    input: JSON.stringify(input), cwd: path.resolve(__dirname, '../python/tests'),
    env: { ...process.env, PYTHONPATH: path.resolve(__dirname, '../python'), PYTHONDONTWRITEBYTECODE: '1' },
}));
const scope = { platform: 'moodle', siteHost: 'campus.test', courseKey: '|course:42', testKey: 'cm:731' };
const url = 'https://campus.test/mod/quiz/review.php?attempt=11';
const config = defaults => ({ schemaVersion: 1, version: 1, defaults, platforms: { moodle: {}, stepik: {} }, siteOverrides: {} });
const origin = 'https://paramext.ruka.me';
const choice = (stem = 'x + 2', state = 'correct') => `<body class="course-42 cmid-731" data-userid="12">
<div class="que multichoice ${state}" id="question-123-1"><div class="info"><div class="grade">1 / 1</div></div>
<div class="formulation"><div class="qtext">${stem}</div><div class="answer">
<label><input name="r" type="radio" checked>A</label><label><input name="r" type="radio">B</label></div></div></div>`;
function review(body = choice(), cfg) {
    const doc = new JSDOM(body, { url }).window.document;
    if (cfg) runtime.documents.set(doc, runtime.resolve(cfg, 'moodle', url));
    return doc;
}

test('public GET shares in-flight request, preserves quoted ETag, extends TTL on 304 and fails open', async () => {
    const doc = config({}), data = {};
    const storage = { get: async () => data, set: async obj => Object.assign(data, obj) };
    const seen = [];
    const fetcher = async (url, opts) => {
        seen.push([url, opts]);
        return seen.length === 1 ? Response.json(doc, { headers: { ETag: '"v1"' } }) : new Response(null, { status: 304 });
    };
    const load = () => runtime.load(storage, fetcher, origin);
    assert.deepEqual(await Promise.all([load(), load()]), [doc, doc]);
    assert.deepEqual(await load(), doc);
    assert.equal(seen.length, 1);
    assert.equal(seen[0][0], origin + '/api/v3/lms/rules');
    assert.deepEqual(seen[0][1].headers, {});
    assert.equal(seen[0][1].credentials, 'omit');
    const saved = data.moodushLmsRulesV1;
    saved.expires = 0;
    assert.deepEqual(await load(), doc);
    assert.deepEqual(seen[1][1].headers, { 'If-None-Match': '"v1"' });
    assert.equal(data.moodushLmsRulesV1.doc, saved.doc);
    assert.ok(data.moodushLmsRulesV1.expires > Date.now() + 7199000);
    data.moodushLmsRulesV1.expires = 0;
    for (const bad of [() => new Response('{'), () => Response.json({}), () => { throw Error('offline'); }])
        assert.equal(await runtime.load(storage, bad, origin), null);
});

test('three rule layers on live DOM, literal replacements, safe selectors, PII and strict secrets', async () => {
    const cfg = config({ stripSelectors: ['.ad', '.video-js', '[]'], stripTextPatterns: ['Noise'],
        limits: { maxOptions: 1 }, piiRules: { extraBlockPatterns: ['falseAlarm', 'sensitive'] } });
    cfg.platforms.moodle = { stripTextPatterns: ['Hint'], limits: { maxOptions: 2 },
        selectors: { extraCorrectSelectors: ['.passed'], extraOptionLabelSelectors: ['.custom'] } };
    cfg.siteOverrides['campus.test'] = { piiRules: { allowPatterns: ['falseAlarm'] },
        urlNormalizers: [{ pattern: 'Old', replace: '$&New' }] };
    for (const pat of ['(a+)+', 'a.*.*', 'a\\d+\\d+', 'a|b', 'a'.repeat(161), '[', 'x\\1']) assert.equal(runtime.compile(pat), null);
    const rules = runtime.resolve(cfg, 'moodle', 'https://CAMPUS.test.:443/a');
    assert.equal(rules.clean('NoiseHintOldOld'), '$&New$&New');
    assert.equal(runtime.resolve(cfg, 'moodle', 'campus.test.:8443').clean('Old'), 'Old');
    const d = review(choice('Noise Hint falseAlarm <span class="ad">X</span> Old', 'passed'), cfg);
    const [q] = await moodle.parseQuestions(d);
    assert.deepEqual(q.question.segments, ['falseAlarm $&New']);
    assert.equal(moodle.extractReviewEvidence(q)[0].verdict, 'correct');
    for (const s of ['sensitive', 'falseAlarm sesskey=123', 'falseAlarm token=abcdef', 'falseAlarm password=abc',
        'falseAlarm Bearer abcdef', 'falseAlarm 123-456-789 01']) {
        const [bad] = await moodle.parseQuestions(review(choice(s), cfg));
        assert.equal(bad.unknown.reason, 'parse_pii_stem');
        assert.equal(moodle.quarantineItem(bad.unknown, 'opaque'), null);
    }
    const el = review('<div class="video-js ad"><audio></audio></div>').querySelector('div');
    assert.equal(rules.strip(el), false);
    const [long] = await moodle.parseQuestions(review(choice('x '.repeat(3000)), cfg));
    assert.equal(long.question.segments.length, 2);
    const [limited] = await moodle.parseQuestions(review(choice(), config({ limits: { maxStemLength: 3 } })));
    assert.equal(limited.unknown.reason, 'parse_stem_too_long');
});

test('default server document preserves 17 exact origin/main Moodle keys', { skip: !python }, async () => {
    const cfg = py('import json; from app.lms_runtime import baseline; print(json.dumps(baseline()))');
    const expected = [
        "mq2_26f95cbb60efd76592bd61dd3f03e698cb65f94aa5f17df514554140c0db1557",
        "mq2_0c1fdf83c5be7c6cf7b201839522ecd8746521bada3571ed970b4a46b74f0ae0",
        "mq2_b328a2f1318b18987fb38e7a840c8e1c9cb30dd751cfa704d11ea2b96d93f704",
        "mq2_5cad92a88a9a2bbb9dee93d5ac228a6b2e73eba1987aca67ff78daa1249e09b4",
        "mq2_11363a854e5de25f412c38fdc801aa87fa73d92d2c656da171ab459eeb60e9c1",
        "mq2_5d6c8592ac4825e01026f9dbf633ff51d472e6a9ea46d636f8e0b34ec1949b30",
        "mq2_515d99afd1c925e1c42a2d79385c30926e537cab37e3248e96705afd1437433e",
        "mq2_9700110af5ce1a8eb6fe5c2172aaf10429635cb307e5cbf465e84f93ed515c5c",
        "mq2_35536cf09f7b7349139b611d3380a1a9e0455e9f2ef46f02325d9811fae14c92",
        "mq2_e4786e2d41d9d5dc4926a99af1f4523a0aef88f6831aeaac106b5b114f8f6445",
        "mq2_13553a30e44bde93ac6451988f9fe82753329be099f0e7bfb4559bdf2ffa19b9",
        "mq2_90d4685a2ef529496879ded164effbb9e016eeaf81b9354080bb525374fcf2f6",
        "mq2_7b676c17037addc2a53eaf9fa4930570352c64552ddb04473d3fd8b58cf46e93",
        "mq2_087a6bb53bdfc58890224ae32688174b199c4562cd89d603da61ce206291a7f5",
        "mq2_e53e0cbf65fe8e15ba70270dc7d1233e7097ac60b2d0a0e3b682bc9d0d74db3f",
        "mq2_647c44d361ad8fc3ad125cc9bf06fe45fc3a91d2254d2548f90ceec7b4c3a7ae",
        "mq2_13afc2950b7cb3dfdabf7284785a50ae916ace1ec85cdd1b9a4a58772a1eb93e"
    ];
    const parsed = await moodle.parseQuestions(review(html(true), cfg));
    assert.deepEqual(parsed.map(q => q.question?.questionKey), expected);
});

test('structural diagnostics bound depth, classes, nodes and bytes and omit identifying attributes and text', () => {
    const node = review(`<div class="formulation ${Array.from({ length: 20 }, (_, i) => 'c' + i).join(' ')}"
        data-userid="123456" aria-label="Иван Петров" role="group"><input type="radio" label="A" value="PRIVATE">
        <a href="https://private.test" aria-label="a@example.org">PRIVATE</a>
        <span aria-label="123-456-789 01"></span><span label="token=abc"></span>
        ${'<div>'.repeat(30)}${'</div>'.repeat(30)}${'<span class="answer"></span>'.repeat(500)}</div>`).querySelector('div');
    const sk = runtime.buildDomSkeleton(node);
    assert.equal(sk.classes.length, 12);
    assert.deepEqual(sk.children[0], { tag: 'input', type: 'radio', label: 'A' });
    const data = JSON.stringify(sk);
    assert.doesNotMatch(data, /PRIVATE|Иван|123456|token|@|https|789|innerHTML|userid|href|value/);
    assert.ok(Buffer.byteLength(data) < 9216);
    let count = 0;
    function walk(n, level) {
        assert.ok(level <= 12 && ++count <= 256);
        for (const c of n.children || []) walk(c, level + 1);
    }
    walk(sk, 1);
});

test('worker creates one random ID across races, token changes and restarts, never forwards it outside paramext', async () => {
    const store = {};
    let writes = 0;
    function worker() {
        const sandbox = { __MOODUSH_SETTINGS_WORKER__: true, URL, crypto, btoa,
            chrome: { storage: { local: { get: async () => store, set: async obj => { Object.assign(store, obj); writes++; } } } } };
        vm.runInNewContext(fs.readFileSync(require.resolve('../js/core/settings_facade'), 'utf8'), sandbox);
        return sandbox.MoodushSettingsFacade;
    }
    const w = worker();
    const ids = await Promise.all(Array.from({ length: 20 }, () => w.getInstallId()));
    assert.equal(new Set(ids).size, 1);
    assert.match(ids[0], /^[A-Za-z0-9_-]{32}$/);
    assert.equal(writes, 1);
    for (const token of ['a', 'b']) for (const route of ['v2/users/me/stats', 'v2/logs/client', 'v2/solutions/query',
        'v2/attempts', 'v2/status', 'v2/version', 'v2/update', 'v2/extension/events', 'v3/lms/quarantine']) {
        const h = await worker().installHeaders(origin + '/api/' + route, { Authorization: 'Bearer ' + token });
        assert.equal(h['X-Install-Id'], ids[0]);
    }
    assert.equal((await w.installHeaders(origin, {}))['X-Install-Id'], undefined);
    for (const host of ['openedu.ru', 'campus.test', 'stepik.org', 'syncshare.naloaty.me', 'github.com', 'paramext.ruka.me.other.test']) {
        const h = await w.installHeaders('https://' + host, { Authorization: 'Bearer fake', 'x-install-id': ids[0] });
        assert.equal(Object.keys(h).length, 1);
    }
});

const consent = { privacyAccepted: true, allowTechnicalDataCollection: true };
const cfg = config({ limits: { maxOptions: 1 }, stripTextPatterns: ['Noise'] });
const settings = { platforms: { moodle: { enabled: true }, stepik: { enabled: true } }, onboarding: consent, backend: { openedu: { apiToken: 'fixture', hasToken: true } },
    moodle: { enabled: true, providerMode: 'moodush', collectEnabled: true } };
async function runMoodle(raw, body = choice()) {
    const doc = review(body);
    const sent = [];
    const storage = { get: async () => ({ paramExtPlatformSettingsV2: raw, moodushConsentV1: { accepted: raw.onboarding.privacyAccepted } }), set: async () => {} };
    const session = await require('../js/adapters/moodle_v2_content').start({
        document: doc, chrome: { storage: { local: storage } },
        createClient: () => ({ send: async (op, payload) => { sent.push({ op, payload }); return []; }, dispose() {} }),
    });
    session.dispose();
    doc.defaultView.close();
    return sent;
}

test('Moodle and Stepik verified diagnostics round-trip through real Pydantic, rebuild and PostgreSQL recovery', async t => {
    const old = global.MoodushSettingsFacade;
    t.after(() => { global.MoodushSettingsFacade = old; });
    global.MoodushSettingsFacade = { getLmsRuntimeRules: async () => cfg };
    for (const raw of [{ ...settings, onboarding: {} }, { ...settings, backend: {} },
        { ...settings, moodle: { ...settings.moodle, enabled: false } },
        { ...settings, platforms: { moodle: { enabled: false } } }]) {
        assert.equal((await runMoodle(raw)).some(x => x.op === 'quarantine'), false);
    }
    for (const body of [choice('token=abc'), choice('<img src="https://other.invalid/img">'), choice('x', 'incorrect'),
        choice() + '<table class="quizreviewsummary"><tr><th>User</th><td><a href="/user/view.php?id=99">U</a></td></tr></table>']) {
        assert.equal((await runMoodle(settings, body)).some(x => x.op === 'quarantine'), false);
    }
    const sent = await runMoodle(settings);
    const m = sent.find(x => x.op === 'quarantine')?.payload;
    assert.ok(m, JSON.stringify(sent));
    assert.deepEqual(m.items[0].fieldSchema, [['radio', ['A', 'B']]]);
    assert.equal(m.items[0].rightAnswerRaw, 'A');
    const [normal] = await moodle.parseQuestions(review());
    assert.equal(normal.question.questionKey, 'mq2_3181e670aee743d4518f7b614ce2cedbce53eb3db5159abb8e1517624f338527');

    const c = fixtures.cases.choice_single_18269;
    const { window } = new JSDOM(`<article class="step-show"><div class="quiz-show step-view">
        <div class="quiz-layout-head"><div class="step-inner"><div class="html-content rich-text-viewer">
        <p>Noise ${c.segments[0]}</p></div></div></div><div class="attempt-main"><div class="attempt-wrapper">
        <div class="attempt-wrapper__plugin choice-quiz"><div class="quiz-plugin__content"><div class="quiz-component choice-quiz">
        ${c.dataset.options.map(opt => `<label class="s-radio"><input type="radio" class="s-radio__input">
            <span class="choice-quiz-show__option">${opt}</span></label>`).join('')}
        </div></div></div></div></div></div></article>`, { url: c.url });
    const ctrl = await require('../js/adapters/stepik_content').start({
        document: window.document, window, chrome: { storage: { local: { get: async () => ({ paramExtPlatformSettingsV2: settings, moodushConsentV1: { accepted: true } }) } } },
        createClient: () => ({ send: async (op, payload) => { sent.push({ op, payload }); return []; }, dispose() {} }),
    });
    t.after(() => { ctrl.dispose(); window.close(); });
    function emit(resource, item, method = 'GET') {
        window.dispatchEvent(new window.MessageEvent('message', { source: window, origin: 'https://stepik.org',
            data: { type: 'MOODUSH_STEPIK_API_EVENT', v: 1, generation: ctrl.getGeneration(), resource, method, items: [item] } }));
    }
    for (const name of ['unit', 'section', 'lesson']) emit(name + 's', fixtures.metadata[name]);
    emit('steps', c.step);
    emit('attempts', { id: 501, step: 18269, status: 'active', dataset: c.dataset });
    await ctrl.evaluateNow();
    assert.equal(ctrl.getActiveRun()?.diagnosticReason, 'parse_too_many_options');
    const submit = (id, score) => emit('submissions', { id, attempt: 501, status: 'correct', score,
        time: '2026-12-19T12:00:00Z', reply: c.reply }, 'POST');
    submit(41, 0.5);
    submit(42, 1);
    for (let i = 0; i < 100 && sent.filter(x => x.op === 'quarantine').length < 2; i++)
        await new Promise(resolve => setTimeout(resolve, 20));
    submit(42, 1);
    await new Promise(resolve => setTimeout(resolve, 40));
    assert.equal(sent.filter(x => x.op === 'quarantine').length, 2);
    assert.ok(sent.every(x => x.op === 'quarantine' || x.op === 'unknown_tasks'));
    const batches = sent.filter(x => x.op === 'quarantine').map(x => x.payload);
    assert.equal(batches[1].items[0].rightAnswerRaw, 'blue');
    assert.equal(batches[1].items[0].variant, c.expectedVariant);
    const unknown = sent.filter(x => x.op === 'unknown_tasks').map(x => x.payload);
    assert.equal(unknown.length, 2);
    assert.ok(unknown.every(b => b.items[0].domSkeleton));
    if (!python) return t.diagnostic('Set MOODUSH_PYTHON for Python validation');
    const keys = py(`
import asyncio, json, os, sys
from app import lms_quarantine as quarantine, lms_runtime
from app.lms_v3_schemas import Batch, UnknownTask
data = json.load(sys.stdin)
for batch in data['unknown']:
    assert Batch[UnknownTask].model_validate(batch).items[0].domSkeleton
out = []
for batch in data['batches']:
    b = quarantine.Intake.model_validate(batch)
    item = b.items[0]
    row = dict(zip(('platform','site_host','course_key','test_key'), b.scope.params()),
        actor_hash='a'*64, attempt_ref='b'*64, qtype=item.qtype,
        payload=json.dumps(quarantine.sanitized(item, b.client)))
    q = quarantine.rebuild(row, lms_runtime.baseline()).item.question
    out.append([q.variant, q.fingerprint, q.questionKey])
async def live():
    from test_lms_runtime import live as fixture, SEND, RECOVER
    from pytest import MonkeyPatch
    with MonkeyPatch.context() as mp:
        async for api, pool, csrf in fixture.__wrapped__(mp):
            for batch in data['batches']:
                res = await api.post(SEND, json=batch)
                assert res.status_code == 200 and res.json()['accepted'] == 1, res.text
            res = await api.post(RECOVER, json={'dry_run': False}, headers={'X-CSRF-Token': csrf})
            assert res.status_code == 200 and res.json()['recovered'] == 2, res.text
            assert sorted(x['question_key'] for x in res.json()['results']) == sorted(x[2] for x in out)
if os.getenv('LMS_TEST_DSN'):
    asyncio.run(live())
print(json.dumps(out))
`, { batches, unknown });
    assert.deepEqual(keys, [[normal.question.variant, normal.question.fingerprint, normal.question.questionKey],
        [c.expectedVariant, c.expectedFingerprint, c.expectedQuestionKey]]);
});

test('quarantine transport caps batches at 20, isolates failures, and bypasses the normal write queue', async () => {
    const { createClient } = require('../js/core/lms_v3_client');
    const seen = [], listeners = new Set();
    const event = { addListener: fn => listeners.add(fn), removeListener: fn => listeners.delete(fn) };
    const client = createClient({ connect: () => ({
        onMessage: event, onDisconnect: { addListener() {}, removeListener() {} }, disconnect() {},
        postMessage({ id, op, payload }) {
            seen.push([op, payload.items.length]);
            const ok = payload.items[0].ref !== 'bad';
            const data = op === 'quarantine' ? { accepted: payload.items.length }
                : { results: payload.items.map(x => ({ ref: x.ref, status: 'miss' })) };
            for (const fn of listeners) fn({ id, ok, status: ok ? 200 : 401, data });
        },
    }) });
    await client.send('quarantine', moodle.batch(scope, Array.from({ length: 41 }, (_, i) => ({ ref: 's' + i }))));
    await assert.rejects(client.send('quarantine', moodle.batch(scope, [{ ref: 'bad' }])));
    await client.send('query', moodle.batch(scope, [{ ref: 'q', eventId: moodle.uuid() }]));
    assert.deepEqual(seen, [['quarantine', 20], ['quarantine', 20], ['quarantine', 1], ['quarantine', 1], ['query', 1]]);
    client.dispose();
});

test('Moodle fallback selectors resolve account/course, custom labels and complete reference without weakening hard gates', async () => {
    const configDoc = config({ selectors: {
        extraUserIdSelectors: ['.account'], extraCourseIdSelectors: ['.course'],
        extraOptionLabelSelectors: ['.caption'], extraRightAnswerSelectors: ['.solution'],
    }, piiRules: { allowPatterns: ['falseAlarm'] } });
    const body = choice('falseAlarm', 'incorrect').replace('1 / 1', '0 / 1')
        .replace('course-42 ', '').replace('data-userid="12"', '')
        .replace('<div class="answer">', '<section>')
        .replaceAll('<label>', '<aside>').replaceAll('</label>', '</span></aside>')
        .replace('checked>A', 'checked><span class="caption">A').replace('radio">B', 'radio"><span class="caption">B')
        .replace('</div></div></div>', '</section></div><div class="solution">Correct answer: B</div></div>') +
        '<div class="account" data-userid="12"></div><div class="course" data-courseid="42"></div>' +
        '<div class="quizreviewsummary" data-userid="12"></div>';
    const d = review(body, configDoc);
    assert.deepEqual(moodle.extractScope(url, d), scope);
    const [q] = await moodle.parseQuestions(d);
    assert.deepEqual(q.question.options, ['A', 'B']);
    assert.equal(moodle.extractReviewEvidence(q).find(e => e.kind === 'rightanswer').response, 'B');
    d.querySelector('.account').dataset.userid = '13';
    assert.equal(moodle.matchPage(url, d), null);
    const [bad] = await moodle.parseQuestions(review(choice('falseAlarm own@example.org') +
        '<div class="usermenu">own@example.org</div>', configDoc));
    assert.equal(bad.unknown.reason, 'parse_pii_stem');
});

test('quarantine keeps complete review schemas, never guesses secret or partial answers', async () => {
    const get = async (body, rules) => {
        const [q] = await moodle.parseQuestions(review(body, rules));
        return moodle.quarantineItem(q.unknown, 'opaque');
    };
    const long = await get(choice('word '.repeat(5100)));
    assert.ok(long.rawStem.length > 6 && long.rawStem.every(s => s.length <= 4096));
    assert.equal((await get(choice().replace('multichoice', 'plugin'))).rightAnswerRaw, 'A');
    assert.equal(await get(choice().replace('>B</label>', '>A</label>')), null);
    const noLabel = choice().replace(/<label>/g, '').replace(/>([AB])<\/label>/g, ' aria-label="$1">');
    assert.equal((await get(noLabel)).rightAnswerRaw, 'A');
    assert.equal(await get(choice().replace('checked>', 'checked value="token=abcdef">'), cfg), null);
    assert.equal(await get(choice().replace('1 / 1', '0 / 1'), cfg), null);
    assert.equal((await get(choice().replace('1 / 1', ''), cfg)).rightAnswerRaw, 'A');
});

test('P1-1 Moodle quarantine rejects duplicate labels and hybrid plugins, skips hidden choices', async () => {
    const duplicate = choice().replace('>B</label>', '>A</label>');
    for (const body of [duplicate, duplicate.replaceAll('radio', 'checkbox').replace('type="checkbox">A', 'type="checkbox" checked>A')]) {
        const [q] = await moodle.parseQuestions(review(body));
        assert.equal(q.unknown.reason, 'parse_dup_options');
        assert.equal(moodle.quarantineItem(q.unknown, 'opaque'), null);
    }
    const plugin = choice().replace('multichoice', 'plugin');
    async function fallback(extra) {
        const doc = review(plugin.replace('<div class="answer">', '<div class="answer">' + extra));
        const [q] = await moodle.parseQuestions(doc);
        assert.equal(q.unknown.reason, 'unsupported');
        return moodle.quarantineItem(q.unknown, 'opaque');
    }
    const entry = await fallback('<label><input style="display:none" type="radio" name="r">Hidden</label>' +
        '<label style="visibility:hidden"><input type="radio" name="r">HiddenAncestor</label>');
    assert.deepEqual(entry.rawOptions, ['A', 'B']);
    assert.deepEqual(entry.fieldSchema, [['radio', ['A', 'B']]]);
    for (const type of ['number', 'email', 'url', 'search', 'text', 'date'])
        assert.equal(await fallback(`<input type="${type}" value="42">`), null, type);
    assert.equal(await fallback('<select></select>'), null);
    assert.equal(await fallback('<textarea></textarea>'), null);
});

test('P1-2 Moodle attempts keep live rules for passive SyncShare collection until disabled', async t => {
    const previous = global.MoodushSettingsFacade;
    t.after(() => { global.MoodushSettingsFacade = previous; });
    let calls = 0;
    global.MoodushSettingsFacade = { getLmsRuntimeRules: async platform => {
        assert.equal(platform, 'moodle');
        calls++;
        return config({ stripTextPatterns: ['Noise'] });
    } };
    for (const next of [{ providerMode: 'syncshare' }, { enabled: false }]) {
        const doc = new JSDOM(choice('Noise x + 2', 'notyetanswered'), {
            url: url.replace('review.php', 'attempt.php'),
        }).window.document;
        const raw = { ...settings, moodle: { ...settings.moodle, collectEnabled: false } };
        const key = 'paramExtPlatformSettingsV2';
        let changed;
        const ops = [];
        const session = await require('../js/adapters/moodle_v2_content').start({
            document: doc,
            chrome: { storage: { local: { get: async () => ({ [key]: raw, moodushConsentV1: { accepted: true } }), set: async () => {} },
                onChanged: { addListener(fn) { changed = fn; }, removeListener() {} } } },
            createUI: () => ({ setQuestions() {}, setState() {}, mountInlineTrigger() {}, destroy() {} }),
            createClient: () => ({ send: async (op, payload) => { ops.push({ op, payload }); return []; }, dispose() {} }),
            loadLegacy: async () => {},
        });
        try {
            assert.ok(runtime.documents.has(doc));
            assert.deepEqual(ops.map(x => x.op), ['query']);
            assert.deepEqual(ops[0].payload.items[0].segments, ['x + 2']);
            Object.assign(raw.moodle, next);
            await changed({ [key]: { newValue: { ...raw, moodle: { ...raw.moodle, ...next } } } }, 'local');
            assert.equal(runtime.documents.has(doc), next.providerMode === 'syncshare');
            assert.equal(ops.length, 1);
        } finally {
            session.dispose();
            doc.defaultView.close();
        }
    }
    assert.equal(calls, 3);
});

test('P1-3 whole-stem rules precede length validation and segmentation, including quarantine', async () => {
    const base = 'x'.repeat(22500);
    const noisy = base + 'Noise'.repeat(660);
    assert.equal(noisy.length, 25800);
    const [q] = await moodle.parseQuestions(review(choice(noisy), config({ stripTextPatterns: ['Noise'] })));
    assert.equal(q.question.segments.join(''), base);
    assert.ok(q.question.segments.every(s => s.length <= 4096));

    const phrase = 'FOOBAR MARKER';
    const raw = ('x'.repeat(4089) + ' ' + phrase + ' ').padEnd(25104, 'y');
    assert.equal(raw.slice(4090, 4096), 'FOOBAR');
    const [bad] = await moodle.parseQuestions(review(choice(raw), config({ piiRules: { extraBlockPatterns: [phrase] } })));
    assert.equal(bad.unknown.reason, 'parse_pii_stem');
    assert.equal(moodle.quarantineItem(bad.unknown, 'opaque'), null);
    const [normalized] = await moodle.parseQuestions(review(choice(raw), config({
        urlNormalizers: [{ pattern: 'FOOBAR', replace: 'token=' }],
    })));
    assert.equal(normalized.unknown.reason, 'parse_pii_stem');
    const [long] = await moodle.parseQuestions(review(choice(raw), config({
        urlNormalizers: [{ pattern: 'FOOBAR', replace: 'PUBLIC' }],
    })));
    assert.equal(long.unknown.reason, 'parse_stem_too_long');
    assert.ok(moodle.quarantineItem(long.unknown, 'opaque').rawStem[0].endsWith('PUBLIC'));
});

test('P2-1 NBSP cannot prefix a repeated whitespace class', () => {
    assert.equal(runtime.compile('\u00a0\\s+a'), null);
    assert.ok(runtime.compile('x\\s+a'));
    if (python) assert.equal(py(`
from app.lms_runtime import safe_pattern
try:
    safe_pattern(chr(160) + r'\\s+a')
except ValueError:
    print('false')
else:
    print('true')
`), false);
});

test('P2-2 anchored Stepik privacy rules match raw values at any depth, never property names', () => {
    const rules = runtime.resolve(config({ piiRules: { extraBlockPatterns: ['^foo$'] } }), 'stepik', 'stepik.org');
    const blocked = value => runtime.someString(value, s => rules.blocked(s, false));
    assert.equal(blocked('foo'), true);
    assert.equal(blocked({ b1: ['ok', 'foo'] }), true);
    assert.equal(blocked({ foo: ['foobar', 'ok'] }), false);
});
