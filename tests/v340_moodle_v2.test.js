'use strict';
const { uiFor, hostSelector } = require('./stick_ui_dom_helpers.js');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const { createHash } = require('node:crypto');
const parser = require('../js/adapters/moodle_v2_parser');
const gate = require('../js/adapters/moodle_legacy_gate');
const content = require('../js/adapters/moodle_v2_content');
const { createClient, chunks } = require('../js/core/lms_v3_client');
const { registerLmsV3WorkerPort } = require('../js/core/lms_v3_worker_bridge');
const versions = ['3', '4', 'urfu'];
const settingsKey = 'paramExtPlatformSettingsV2';
const url = (stage) => 'https://A.edu/learn/mod/quiz/' + stage + '.php?attempt=432';
const fixture = (version, stage = 'attempt') =>
    new JSDOM(fs.readFileSync(path.join(__dirname, 'fixtures', `moodle_${version}_${stage}.html`), 'utf8'), {
        url: url(stage),
    }).window.document;
const scope = { platform: 'moodle', siteHost: 'a.edu', courseKey: '/learn|course:42', testKey: 'cm:731' };
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function event() {
    const listeners = new Set();
    return {
        addListener: (fn) => listeners.add(fn),
        removeListener: (fn) => listeners.delete(fn),
        emit: (...args) => Promise.all([...listeners].map((fn) => fn(...args))),
        listeners,
    };
}
function storage(data = {}) {
    if (data[settingsKey]) {
        data.moodushConsentV1 = { accepted: true };
        data[settingsKey].platforms ??= { moodle: { enabled: true } };
    }
    return { data, get: async (k) => k === null || Array.isArray(k) ? data : ({ [k]: data[k] }), set: async (values) => Object.assign(data, values) };
}
function port(handler) {
    const channel = {
        name: 'moodush.lms.v3',
        onMessage: event(),
        onDisconnect: event(),
        disconnect: () => channel.onDisconnect.emit(),
        postMessage: (msg) => handler(msg, channel),
    };
    return channel;
}
function mock(handler) {
    return port(async (msg, channel) => {
        if (msg.cancel) return;
        const response = await handler(msg);
        await channel.onMessage.emit({ id: msg.id, ...response });
    });
}
const success = (msg) => ({
    ok: true,
    data: { results: msg.payload.items.map((i) => ({ ref: i.ref, status: 'accepted' })) },
});
test('canonical Unicode, Python ordering, synchronous SHA-256 and scoped opaque refs', async () => {
    assert.equal(parser.canonical({ z: 'e\u0301\xa0x', a: '-3.00' }), '{"a":"-3.00","z":"é x"}');
    for (const text of ['', 'abc', 'x'.repeat(56), 'Тест'.repeat(50)]) {
        assert.equal(
            parser.sha256(new TextEncoder().encode(text)),
            createHash('sha256').update(text).digest('hex'),
        );
    }
    const ctx = parser.context(url('attempt'));
    assert.notEqual(await parser.attemptRef(ctx, 'salt'), await parser.attemptRef(ctx, 'other'));
});
test('confirmed Moodle page, IDNA, conflicting scope and expiring review hints', () => {
    const doc = fixture('4', 'review'),
        u = url('review');
    assert.deepEqual(parser.extractScope(u, doc), scope);
    for (const bad of [
        u + '&preview=1',
        u + '&userid=1',
        u.replace('review', 'reviewquestion'),
        u.replace('review', 'report'),
        u + '&attempt=2',
    ])
        assert.equal(parser.matchPage(bad, doc), null);
    assert.equal(
        parser.extractScope(u.replace('A.edu', 'BÜCHER.DE.:8443'), doc).siteHost,
        'xn--bcher-kva.de:8443',
    );
    assert.equal(parser.extractScope(u.replace('A.edu', 'A.edu:443'), doc).siteHost, 'a.edu');
    assert.equal(parser.extractScope(u + '&cmid=22', doc), null);
    doc.body.classList.remove('cmid-731');
    doc.querySelector('nav').remove();
    const hint = { ...parser.context(u), ...scope, time: Date.now() };
    assert.equal(parser.extractScope(u, doc), null);
    assert.deepEqual(parser.extractScope(u, doc, [hint]), scope);
    for (const change of [{ origin: 'https://b.edu' }, { prefix: '/other' }, { id: '98' }, { time: 0 }])
        assert.equal(parser.extractScope(u, doc, [{ ...hint, ...change }]), null);
    assert.equal(parser.extractScope(u, doc, [hint, { ...hint, testKey: 'cm:33' }]), null);
    doc.body.classList.add('preview');
    assert.equal(parser.matchPage(u, doc), null);
});
for (const version of versions)
    test(
        'paired Moodle ' + version + ' identity, application, signals, verification, Undo and privacy',
        async () => {
            const doc = fixture(version),
                review = fixture(version, 'review');
            const before = await parser.parseQuestions(doc),
                after = await parser.parseQuestions(review);
            assert.equal(before.length, version === 'urfu' ? 4 : 5);
            for (const [i, q] of before.entries()) {
                const graded = after[i];
                if (q.unknown) {
                    assert.equal(q.unknown.qtype, 'localplugin');
                    assert.deepEqual(q.unknown.fieldSchema, { other: 1, textarea: 1 });
                    assert.doesNotMatch(JSON.stringify(q.unknown), /PRIVATE/);
                    continue;
                }
                assert.deepEqual(q.question, graded.question);
                assert.equal(parser.extractReviewEvidence(graded)[0].verdict, 'correct');
                assert.equal(parser.extractReviewEvidence(q).length, 0);
                const events = [];
                for (const e of ['input', 'change', 'click'])
                    q.node.addEventListener(e, () => events.push(e));
                const result = await content.applyMoodleAnswer(q, graded.selected);
                if (q.question.qtype === 'ordering' && !q.fields[0]?.orderInput) {
                    assert.equal(result.reason, 'manual_only');
                    assert.deepEqual((await parser.parseQuestion(q.node)).selected, q.selected);
                    continue;
                }
                assert.equal(result.status, 'full', q.question.qtype);
                assert.ok(events.includes('input') && events.includes('change'));
                if (q.fields[0].kind === 'radio') assert.ok(events.includes('click'));
                assert.deepEqual((await parser.parseQuestion(q.node)).selected, graded.selected);
                assert.equal(result.undo(), true);
                assert.deepEqual((await parser.parseQuestion(q.node)).initial, q.initial);
                assert.equal((await content.applyMoodleAnswer(graded, graded.selected)).status, 'failed');
            }
            if (version === '4') {
                assert.equal(after[0].selected, ' Ab C ');
                assert.equal(after[0].question.segments[0].match(/x\^2/g).length, 1);
                assert.doesNotMatch(JSON.stringify(after[1].question), /PRIVATE/);
                assert.deepEqual(after[4].selected, { p1: 'A', p2: 'A' });
            }
            if (version === '3') assert.equal(after[3].selected, 'true');
        },
    );
test('manual change before apply and after commit, invalid slot and cancelled native click', async () => {
    const [text, , match] = await parser.parseQuestions(fixture('4'));
    text.fields[0].el.value = 'manual';
    assert.equal((await content.applyMoodleAnswer(text, 'A')).reason, 'manual_input');
    text.fields[0].el.value = '';
    const applied = await content.applyMoodleAnswer(text, 'A');
    text.fields[0].el.value = 'manual';
    assert.equal(applied.undo(), false);
    assert.equal(text.fields[0].el.value, 'manual');
    assert.equal(
        (await content.applyMoodleAnswer(match, { p1: 'Blue', p2: 'foreign' })).reason,
        'incompatible',
    );
    assert.equal(match.fields[0].el.value, '0');
    const [radio] = await parser.parseQuestions(fixture('3'));
    radio.node.addEventListener('click', (e) => e.preventDefault());
    assert.equal((await content.applyMoodleAnswer(radio, 'C')).reason, 'rejected');
});
test('official answers, incorrect scalar or combination, partial row, hidden and contradictory states', async () => {
    const [single, , group] = await parser.parseQuestions(fixture('3', 'review'));
    for (const q of [single, group]) {
        q.node.classList.replace('correct', 'incorrect');
        assert.deepEqual(parser.extractReviewEvidence(q), []);
        q.node.querySelector('.grade').textContent = '0 из 1';
        assert.deepEqual(parser.extractReviewEvidence(q), [
            { scope: q === single ? 'question' : 'group', kind: 'state', verdict: 'incorrect' },
        ]);
    }
    single.node.classList.remove('incorrect');
    single.node.querySelector('.grade').remove();
    assert.deepEqual(parser.extractReviewEvidence(single), []);
    single.node.querySelector('.outcome').innerHTML = '<div class="rightanswer">Правильный ответ: A, B</div>';
    assert.equal(parser.extractReviewEvidence(single)[0].response, 'A, B');
    single.node.querySelector('.rightanswer').textContent = 'Правильный ответ: A, B, C';
    assert.deepEqual(parser.extractReviewEvidence(single), []);
    const [, , q] = await parser.parseQuestions(fixture('4', 'review'));
    q.node.classList.replace('correct', 'partiallycorrect');
    q.node.querySelector('.grade').textContent = '0.5 / 1';
    q.fields[0].el.classList.add('correct');
    assert.deepEqual(parser.extractReviewEvidence(q), [
        { scope: 'group', kind: 'state', verdict: 'partial' },
        { scope: 'slot', kind: 'feedback', verdict: 'correct', response: { p1: 'Red' } },
    ]);
});
test('actual FastAPI routes, Pydantic generic batches and service identities / votes / lookup', async (t) => {
    const python = process.env.MOODUSH_PYTHON || '/tmp/moodush-review312/bin/python';
    if (!fs.existsSync(python)) return t.skip('Set MOODUSH_PYTHON to the backend virtualenv interpreter');
    const packets = [];
    const client = createClient({
        connect: () =>
            mock((msg) => {
                packets.push([msg.op, msg.payload]);
                return success(msg);
            }),
    });
    for (const version of versions) {
        const attempt = fixture(version);
        const questions = await parser.parseQuestions(attempt);
        const graded = await parser.parseQuestions(fixture(version, 'review'));
        const ref = await parser.attemptRef(parser.context(attempt.URL), 'local-salt');
        const items = { attempts: [], query: [], apply_events: [], unknown_tasks: [] };
        for (const [i, q] of questions.entries()) {
            if (q.unknown) {
                items.unknown_tasks.push({ ...q.unknown, eventId: parser.uuid() });
                continue;
            }
            items.attempts.push(await parser.attemptItem(graded[i], 'review', ref));
            items.query.push(parser.queryItem(q));
            const result = await content.applyMoodleAnswer(q, graded[i].selected);
            items.apply_events.push(
                parser.applyEvent(
                    q,
                    { matchedQuestionKey: q.question.questionKey, matchSource: 'exact' },
                    result,
                    12,
                ),
            );
        }
        for (const [op, list] of Object.entries(items))
            if (list.length) await client.send(op, parser.batch(scope, list));
    }
    client.dispose();
    assert.equal(packets.length, 10);
    assert.doesNotMatch(
        JSON.stringify(packets),
        /attemptFingerprint|PRIVATE|password|sesskey|userId|outerHTML|cookie|coderunner|essay|description/i,
    );
    const code = String.raw`
import json,sys
from fastapi.testclient import TestClient
from app import lms_v3_service as svc,lms_v3_db as sql
from app.lms_v3_schemas import Batch, QueryItem, Attempt, UnknownTask, ApplyEvent
from app.config import settings
from app.database import database
from app.main import create_app
from conftest import FakePool, FakeConnection
models=dict(query=Batch[QueryItem], attempts=Batch[Attempt], unknown_tasks=Batch[UnknownTask], apply_events=Batch[ApplyEvent])
questions, answers = {}, {}
def handler(op,stmt,args):
    if 'SELECT 1 FROM lms_attempts' in stmt: return False
    if stmt==sql.INSERT_QUESTION:
        idx=len(questions)+1
        questions[args[4]]=dict(id=idx,question_key=args[4],qtype=args[5],variant=args[6],fingerprint=args[7],body=args[9])
        return idx
    if stmt==sql.EXACT: return questions.get(args[4])
    if stmt==sql.UPDATE_ANSWERS:
        answers[args[0]]=[dict(answer_key=args[1],response=args[2],verified=args[3],incorrect=args[4],conflicts=args[6])]
    if op=='fetch' and stmt in (sql.QUERY_SELECTION_STATS_BATCH, sql.QUERY_NEGATIVE_STATS_BATCH): return []
    if op=='fetch' and 'FROM lms_answers' in stmt: return answers[args[0]]
    if stmt==sql.UNKNOWN: return dict(status='new',id=1)
    if stmt==sql.APPLY: assert args[4] in questions
settings.api_bearer_token='test'
settings.lms_v3_enabled=True
database.pool=FakePool(FakeConnection(handler))
client=TestClient(create_app(),headers={'Authorization':'Bearer test'})
for op,payload in json.load(sys.stdin):
    batch=models[op].model_validate(payload)
    for item in batch.items:
        if op=='attempts':
            observation=svc.prepare(item,batch.scope.params(),batch.client.profileVersion,'actor')
            assert observation.verdict=='correct'
        if op=='query':
            _,fp,key=svc.identity(item,batch.client.profileVersion)
            assert not svc.invalid_question(item,fp,key)
    res=client.post('/api/v3/lms/'+op.replace('_','-'),json=payload)
    assert res.status_code==200,res.text
    for result in res.json()['results']:
        assert result['status']==dict(query='hit',attempts='accepted',apply_events='accepted',unknown_tasks='aggregated')[op],result
assert len(questions)==13
`;
    const result = spawnSync(python, ['-c', code], {
        cwd: path.join(__dirname, '../python'),
        env: { ...process.env, PYTHONPATH: '.:tests', PYTHONPYCACHEPREFIX: '/tmp/moodush-pycache' },
        input: JSON.stringify(packets),
        encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr + result.stdout);
});
test('worker checks sender, origin, operation, fixed trusted route, status mapping and cancellation', async () => {
    const onConnect = event(),
        sent = [],
        calls = [];
    const settings = {
        backend: { openedu: { apiBaseUrl: 'https://paramext.ruka.me/api', apiToken: 'worker' } },
    };
    const chrome = {
        runtime: { id: 'ours', onConnect },
        storage: { local: storage({ [settingsKey]: settings }) },
    };
    let status = 200;
    const unregister = registerLmsV3WorkerPort({
        chrome,
        timeoutMs: 20,
        fetch: async (url, init) => {
            calls.push({ url, init });
            if (status === 408)
                return new Promise((_, reject) =>
                    init.signal.addEventListener('abort', () => reject(init.signal.reason)),
                );
            return new Response('{"detail":"invalid","results":[]}', {
                status,
                headers: { 'Retry-After': '2' },
            });
        },
    });
    const sender = { id: 'ours', frameId: 0, tab: { id: 5 }, url: url('attempt') };
    for (const override of [
        { id: 'other' },
        { url: 'file:///tmp/x' },
        { tab: null },
        { frameId: 2 },
        { frameId: undefined },
        { origin: 'https://other.edu' },
    ]) {
        const bad = port(() => {});
        bad.sender = { ...sender, ...override };
        let blocked = false;
        bad.disconnect = () => (blocked = true);
        await onConnect.emit(bad);
        assert.equal(blocked, true);
    }
    const good = port((msg) => sent.push(msg));
    good.sender = sender;
    await onConnect.emit(good);
    async function send(op = 'query', payload = { scope, items: [] }) {
        await good.onMessage.emit({ id: 1, op, payload, url: 'https://other.edu', token: 'untrusted' });
        return sent.pop();
    }
    assert.equal((await send('query', { scope: { ...scope, siteHost: 'b.edu' } })).status, 400);
    assert.equal((await send('constructor')).status, 400);
    assert.equal(calls.length, 0);
    for (const op of ['query', 'attempts', 'apply_events', 'unknown_tasks', 'rules']) {
        assert.equal(
            (await send(op, op === 'rules' ? { scope, profileVersion: 'moodle-v2' } : undefined)).ok,
            true,
        );
        const { url, init } = calls.at(-1);
        assert.equal(new URL(url).pathname, '/api/v3/lms/' + op.replace('_', '-'));
        assert.equal(new URL(url).origin, 'https://paramext.ruka.me');
        assert.equal(init.method, op === 'rules' ? 'GET' : 'POST');
        assert.equal(init.credentials, 'omit');
        assert.equal(init.redirect, 'error');
        assert.equal(init.headers.Authorization, 'Bearer worker');
    }
    for (status of [401, 403]) assert.equal((await send()).authError, true);
    for (status of [429, 503]) assert.equal((await send()).retryAfterMs, 2000);
    status = 413;
    assert.equal((await send()).splitRequired, true);
    status = 422;
    assert.equal((await send()).detail, 'invalid');
    status = 408;
    assert.equal((await send()).status, 408);
    const count = calls.length;
    settings.backend.openedu.apiBaseUrl = 'https://paramext.ruka.me.evil.edu';
    assert.equal((await send()).status, 403);
    assert.equal(calls.length, count);
    unregister();
    assert.equal(onConnect.listeners.size, 0);
});
const items = (n) => Array.from({ length: n }, (_, i) => ({ eventId: parser.uuid(), ref: 'r' + i }));
test('chunks account for UTF-8 envelope, 413 split, retry jitter, cache survives reconnect', async () => {
    const large = parser.batch(
        scope,
        items(110).map((i) => ({ ...i, segments: ['漢'.repeat(3000)] })),
    );
    for (const part of chunks(large)) {
        assert.ok(part.length <= 50);
        assert.ok(Buffer.byteLength(JSON.stringify({ ...large, items: part })) <= 240 * 1024);
    }
    assert.deepEqual(
        chunks(parser.batch(scope, items(101))).map((c) => c.length),
        [50, 50, 1],
    );
    assert.deepEqual(chunks(parser.batch(scope, [{ name: 'a'.repeat(240 * 1024) }])), []);
    const disk = storage(),
        waits = [],
        sizes = [];
    let connects = 0;
    const deps = {
        storage: disk,
        sleep: async (n) => waits.push(n),
        connect: () => {
            if (!connects++) return port((_, c) => c.disconnect());
            return mock((msg) => {
                assert.ok(!JSON.stringify(msg).includes('attemptFingerprint'));
                const n = msg.payload.items.length;
                sizes.push(n);
                if (sizes.length <= 2)
                    return { ok: false, status: sizes.length === 1 ? 429 : 503, retryAfterMs: 2000 };
                return n > 2 ? { ok: false, status: 413 } : success(msg);
            });
        },
    };
    const client = createClient(deps),
        list = items(4),
        data = parser.batch(scope, [...list, list[0]]);
    assert.equal((await client.send('query', data)).length, 4);
    assert.deepEqual(sizes, [4, 4, 4, 2, 2]);
    assert.equal(waits.length, 2);
    assert.ok(waits.every((n) => n >= 2000 && n <= 2250));
    const a = parser.batch(scope, [{ ref: 'a', attemptFingerprint: 'same' }]);
    assert.equal((await client.send('attempts', a)).length, 1);
    assert.deepEqual(await client.send('attempts', a), []);
    client.dispose();
    const next = createClient(deps);
    assert.equal((await next.send('query', data)).length, 4);
    assert.deepEqual(await next.send('query', data), []);
    assert.deepEqual(
        disk.data['moodush.v3.sent_fingerprints'].map(([key]) => key),
        ['attempts:same'],
    );
    assert.deepEqual(await next.send('attempts', a), []);
    next.dispose();
});
test('auth halts pending requests, no 422 retries, bounded backoff and AbortSignal cancels worker', async () => {
    for (const status of [401, 403, 422, 503]) {
        let calls = 0;
        const client = createClient({
            connect: () =>
                mock(() => {
                    calls++;
                    return { ok: false, status };
                }),
            sleep: async () => {},
        });
        const data = parser.batch(scope, items(1));
        await assert.rejects(client.send('query', data), { status });
        if (status === 401 || status === 403) await assert.rejects(client.send('query', data), { status });
        assert.equal(calls, status === 503 ? 3 : 1);
        client.dispose();
    }
    const controller = new AbortController(),
        messages = [];
    const client = createClient({
        connect: () =>
            port((m) => {
                messages.push(m);
                if (!m.cancel) controller.abort();
            }),
    });
    await assert.rejects(client.send('query', parser.batch(scope, items(1)), { signal: controller.signal }), {
        name: 'AbortError',
    });
    assert.equal(messages[1].cancel, true);
    client.dispose();
});
async function mount(doc, moodle, connected = true, overrides = {}) {
    const ops = [],
        loaded = [],
        uis = [];
    const raw = { moodle, backend: { openedu: { hasToken: connected } } };
    const chrome = {
        runtime: { onMessage: event() },
        storage: { local: storage({ [settingsKey]: raw }), onChanged: event() },
    };
    let closed = 0;
    const instance = await content.start({
        chrome,
        document: doc,
        loadLegacy: async (name) => loaded.push(name),
        createClient: ({ onAuthError }) => ({
            dispose: () => closed++,
            send: async (op, data) => {
                ops.push({ op, data });
                if (overrides.failOnce && ops.length === 1) throw new Error('503');
                if (overrides.auth) {
                    onAuthError(401);
                    throw new Error('401');
                }
                return Promise.all(
                    data.items.map(async (q) => ({
                        ref: q.ref,
                        status: 'hit',
                        matchedQuestionKey: q.questionKey,
                        matchSource: 'exact',
                        answers: [
                            {
                                verified: 2,
                                response: 'C',
                                answerKey: await parser.answerKey({ question: q }, 'C'),
                            },
                        ],
                    })),
                );
            },
        }),
        createUI: (options) => {
            const ui = require('../js/ui/moodush_stick_ui').createMoodushStickUI(options);
            uis.push({ ui, options });
            return ui;
        },
    });
    return { instance, ops, loaded, uis, chrome, closed: () => closed };
}
test('auto is shadow for base and mixed, exclusive UI for advanced, disabled and disconnected are passive', async () => {
    const doc = fixture('3');
    const hybrid = await mount(doc, {});
    assert.equal(hybrid.uis.length, 0);
    assert.equal(hybrid.ops[0].data.items[0].mode, 'shadow');
    assert.deepEqual(hybrid.loaded, ['js/commons.js', 'js/quiz_attempt.js', 'js/content_logic.js']);
    assert.equal(hybrid.chrome.storage.local.data['moodush.v3.moodle.drafts'].length, 1);
    const first = doc.querySelector('.que');
    first.classList.replace('notyetanswered', 'correct');
    first.querySelector('.grade').textContent = '1 / 1';
    first.querySelector('input[type=radio]').checked = true;
    const deadline = Date.now() + 2500;
    while (hybrid.ops.length < 2 && Date.now() < deadline) await pause(30);
    assert.deepEqual(
        hybrid.ops.map((o) => o.op),
        ['query', 'attempts'],
    );
    hybrid.instance.dispose();
    const advanced = fixture('urfu');
    const mixed = await mount(advanced, {});
    assert.equal(mixed.uis.length, 0);
    mixed.instance.dispose();
    advanced.querySelectorAll('.multianswer,.coderunner,.localplugin').forEach((n) => n.remove());
    const own = await mount(advanced, {});
    assert.equal(own.uis.length, 1);
    assert.equal(own.loaded.length, 0);
    assert.equal(advanced.querySelectorAll(hostSelector(advanced, 'inline')).length, 2);
    own.instance.dispose();
    for (const opts of [{ enabled: false }, { providerMode: 'moodush' }]) {
        const off = await mount(fixture('4'), opts, opts.enabled === false);
        assert.equal(off.ops.length + off.loaded.length + off.uis.length, 0);
        off.instance.dispose();
    }
});
test('review stays read-only and unified consent supersedes old collection settings', async () => {
    for (const mode of ['moodush', 'auto', 'syncshare'])
        for (const collect of [true, false, undefined]) {
            const doc = fixture('urfu', 'review'),
                before = doc.body.innerHTML;
            const m = await mount(doc, { providerMode: mode, collectEnabled: collect });
            assert.equal(m.uis.length, 0);
            assert.equal(doc.body.innerHTML, before);
            assert.deepEqual(
                m.ops.map((o) => o.op),
                mode === 'syncshare' ? ['attempts'] : ['attempts', 'unknown_tasks'],
            );
            if (mode === 'moodush') assert.equal(m.loaded.length, 0);
            m.instance.dispose();
        }
    const only = await mount(fixture('3'), { providerMode: 'syncshare', collectEnabled: true });
    assert.equal(only.ops.length + only.uis.length, 0);
    only.instance.dispose();
});
test('MooDuSh UI, telemetry, stealth, screenshot opt-in, Undo, settings teardown and auth failure', async () => {
    const doc = fixture('3');
    const m = await mount(doc, {
        providerMode: 'moodush',
        displayMode: 'sidebar',
        screenshotButtonEnabled: true,
    });
    assert.equal(m.loaded.length, 0);
    const [{ ui, options }] = m.uis;
    assert.equal(options.inlineOnly, false);
    assert.equal(doc.querySelector('[' + uiFor(doc).CAPTURE_ATTRIBUTE + ']'), null);
    assert.equal(options.displayMode, 'sidebar');
    assert.equal(options.screenshotButtonEnabled, true);
    assert.deepEqual(await options.onScreenshotQuestion({ questionId: 's1' }), {
        ok: false,
        reason: 'unavailable',
    });
    doc.body.dispatchEvent(
        new doc.defaultView.KeyboardEvent('keydown', { code: 'KeyS', altKey: true, bubbles: true }),
    );
    assert.equal(ui.isHidden(), true);
    const q = ui.getQuestions()[0];
    const applied = await options.onApplyAnswer({ questionId: q.id, answer: q.answers[0].raw });
    assert.ok(applied.ok);
    assert.equal(m.ops.at(-1).op, 'apply_events');
    assert.equal(options.onUndo(applied), true);
    m.chrome.storage.local.data[settingsKey].moodle.enabled = false;
    await m.chrome.storage.onChanged.emit(
        { [settingsKey]: { newValue: { moodle: { enabled: false } } } },
        'local',
    );
    assert.equal(m.closed(), 1);
    assert.equal(doc.querySelectorAll(hostSelector(doc)).length, 0);
    m.instance.dispose();
    assert.equal(m.chrome.storage.onChanged.listeners.size, 0);
    const denied = await mount(fixture('3'), { providerMode: 'moodush' }, true, { auth: true });
    assert.equal(denied.closed(), 1);
    assert.equal(denied.uis.length, 0);
    denied.instance.dispose();
});
test('no legacy storage, DOM, traffic, message bus or unrestricted injection APIs', () => {
    for (const file of [
        'adapters/moodle_v2_parser',
        'adapters/moodle_legacy_gate',
        'adapters/moodle_v2_content',
        'core/lms_v3_client',
        'core/lms_v3_worker_bridge',
    ]) {
        const code = fs.readFileSync(path.join(__dirname, '../js', file + '.js'), 'utf8');
        assert.doesNotMatch(
            code,
            /syncshare\.naloaty\.me|ParamExtMoodleShadowRoots|authData|['"]settings['"]|outerHTML|\.shadowRoot|\.sendMessage\(|\.onMessageExternal|\.executeScript\(|\bBus\b/,
        );
    }
});
test('radio units, Cloze partial field and MathJax equivalence', async () => {
    const doc = fixture('4');
    const num = doc.querySelector('.numerical');
    num.querySelector('select').replaceWith(doc.createElement('span'));
    num.querySelector('.formulation').insertAdjacentHTML(
        'beforeend',
        '<label><input type="radio" name="unit">м</label><label><input type="radio" name="unit">км</label>',
    );
    const q = await parser.parseQuestion(num);
    const result = await parser.applyMoodleAnswer(q, '["1,50","км"]');
    assert.equal(result.status, 'full');
    assert.equal(result.undo(), true);
    const stem = doc.querySelector('.shortanswer');
    const key = (await parser.parseQuestion(stem)).question.questionKey;
    stem.querySelector('.qtext').innerHTML =
        'Запишите символ <span class="MathJax">duplicate</span><script type="math/tex">x^2</script>';
    assert.equal((await parser.parseQuestion(stem)).question.questionKey, key);
    const cloze = fixture('urfu', 'review').querySelector('.multianswer');
    cloze.classList.replace('correct', 'partiallycorrect');
    cloze.querySelector('.grade').textContent = '0.5 / 1';
    cloze.querySelector('.feedbackspan').classList.add('correct');
    assert.deepEqual(parser.extractReviewEvidence(await parser.parseQuestion(cloze)).at(-1).response, {
        p2: 'XYZ',
    });
});
test('review pseudonym survives reloads, revoked consent and provider changes stop the first session', async () => {
    const doc = fixture('3', 'review');
    const m = await mount(doc, { providerMode: 'moodush' });
    const first = m.ops[0].data.items[0].attemptRef;
    const change = async accepted => {
        m.chrome.storage.local.data.moodushConsentV1 = { accepted };
        await m.chrome.storage.onChanged.emit({ moodushConsentV1: { newValue: { accepted } } }, 'local');
        await pause(120);
    };
    await change(false);
    assert.equal(m.closed(), 1);
    assert.equal(m.ops.length, 1);
    await change(true);
    assert.equal(m.ops[1].data.items[0].attemptRef, first);
    m.instance.dispose();
    const claim = gate.createGate(async () => {}),
        signal = new AbortController().signal;
    assert.equal(await claim('attempt', fixture('3'), { providerMode: 'auto' }, signal), 'legacy');
    assert.equal(await claim('attempt', fixture('3'), { providerMode: 'moodush' }, signal), 'none');
});
test('bounded cache purges expired keys and unknown tasks never include private text', async () => {
    const key = 'moodush.v3.sent_fingerprints';
    const disk = storage({
        [key]: Array.from({ length: 2000 }, (_, i) => ['unknown_tasks:' + i, Date.now()]),
    });
    disk.data[key][0][1] = Date.now() - 86400001;
    const client = createClient({ storage: disk, connect: () => mock(success) });
    assert.equal(
        (
            await client.send(
                'unknown_tasks',
                parser.batch(scope, [
                    { ref: 'a', eventId: '0' },
                    { ref: 'b', eventId: '1' },
                    { ref: 'c', eventId: 'new' },
                ]),
            )
        ).length,
        2,
    );
    assert.equal(disk.data[key].length, 2000);
    client.dispose();
    const doc = fixture('4', 'review');
    doc.querySelector('.shortanswer input').value = 'student@example.edu';
    const [q] = await parser.parseQuestions(doc);
    assert.equal(q.selected, null);
    assert.equal(await parser.attemptItem(q, 'review', 'opaque'), null);
    // Item 131 P2: legitimate 3-word educational shortanswer values MUST be accepted
    for (const phrase of ['Лев Николаевич Толстой', 'Central Processing Unit']) {
        const eduDoc = fixture('4', 'review');
        eduDoc.querySelector('.shortanswer input').value = phrase;
        const [eq] = await parser.parseQuestions(eduDoc);
        assert.equal(eq.selected, phrase);
    }
});
test('multi-answer reference is uniquely decomposed, and unbound prose never creates a slot vote', async () => {
    const doc = fixture('3', 'review');
    const node = doc.querySelectorAll('.multichoice')[1];
    node.classList.remove('correct');
    node.querySelector('.grade').remove();
    const right = doc.createElement('div');
    right.className = 'rightanswer';
    right.textContent = 'The correct answers are: A, B';
    node.querySelector('.outcome').append(right);
    assert.deepEqual(parser.extractReviewEvidence(await parser.parseQuestion(node))[0].response, ['A', 'B']);
    node.querySelectorAll('label')[2].lastChild.data = 'A, B';
    right.textContent = 'The correct answers are: A, B, C';
    assert.deepEqual(parser.extractReviewEvidence(await parser.parseQuestion(node))[0].response, [
        'A, B',
        'C',
    ]);
    const [, , q] = await parser.parseQuestions(fixture('4', 'review'));
    q.node.querySelector('.outcome').append(right);
    assert.deepEqual(parser.extractReviewEvidence(q), [
        { scope: 'group', kind: 'grade', verdict: 'correct', grade: 1 },
    ]);
    q.node.classList.remove('correct');
    assert.deepEqual(parser.extractReviewEvidence(q), []);
});

test('academic titles in prompts, options, matching rows and widgets survive privacy filtering', async () => {
    const phrases = [
        'Central Processing Unit',
        'Hypertext Transfer Protocol',
        'New South Wales',
        'Лев Николаевич Толстой',
        'Уральский Федеральный Университет',
        'Конституция Российской Федерации',
    ];
    const choice = fixture('3').querySelector('.multichoice');
    for (const phrase of phrases) {
        choice.querySelector('.qtext').textContent = phrase;
        choice.querySelector('label').textContent = phrase;
        const info = choice.ownerDocument.createElement('span');
        info.className = 'info';
        info.textContent = 'PRIVATE';
        choice.querySelector('.qtext').append(info);
        const q = await parser.parseQuestion(choice);
        assert.equal(q.question.segments[0], phrase);
        assert.ok(q.question.options.includes(phrase));
    }
    const match = fixture('4').querySelector('.match');
    match.querySelector('.text').textContent = phrases[2];
    match.querySelector('option[value="1"]').textContent = phrases[3];
    const q = await parser.parseQuestion(match);
    assert.ok(q.question.segments.includes(phrases[2]));
    assert.ok(q.question.options.includes(phrases[3]));
    const doc = fixture('urfu');
    for (const [selector, phrase] of [
        ['.draghome', phrases[4]],
        ['.sortablelist li', phrases[5]],
    ]) {
        const el = doc.querySelector(selector);
        el.textContent = phrase;
        assert.ok((await parser.parseQuestion(el.closest('.que'))).question.options.includes(phrase));
    }
});
test('question media removes only usage and slot while keeping origin, context, area and item boundaries', async () => {
    async function parse(src, stage = 'attempt') {
        const node = fixture('4', stage).querySelector('.numerical');
        node.querySelector('img').src = src;
        return parser.parseQuestion(node);
    }
    for (const prefix of ['', '/moodle']) {
        const path = prefix + '/pluginfile.php/33/question/questiontext/';
        const first = await parse(path + '50001/1/77/charts/grid.png?token=PRIVATE');
        const second = await parse(path + '50002/3/77/charts/grid.png?signature=OTHER', 'review');
        assert.equal(first.question.questionKey, second.question.questionKey);
        assert.ok(first.question.segments[0].includes(path + '77/charts/grid.png'));
        assert.notEqual(
            first.question.questionKey,
            (await parse(path + '50002/3/78/charts/grid.png')).question.questionKey,
        );
        assert.equal(
            (await parse('https://b.edu' + path + '50001/1/77/grid.png')).unknown.reason,
            'parse_bad_image',
        );
    }
});
test('localized truefalse references, independent state fallback and explicit conflicts', async () => {
    const doc = fixture('3', 'review');
    const q = await parser.parseQuestion(doc.querySelector('.truefalse'));
    const right = doc.createElement('div');
    right.className = 'rightanswer';
    q.node.querySelector('.outcome').append(right);
    const grade = q.node.querySelector('.grade');
    for (const [text, truth] of [
        ["The correct answer is 'True'.", true],
        ["The correct answer is 'False'.", false],
        ['Правильный ответ: «Верно».', true],
        ['Правильный ответ: «Неверно».', false],
        ['The correct answer is: "False".', false],
    ]) {
        right.textContent = text;
        q.node.classList.toggle('correct', truth);
        q.node.classList.toggle('incorrect', !truth);
        grade.textContent = truth ? '1 / 1' : '0 / 1';
        const evidence = parser.extractReviewEvidence(q);
        assert.deepEqual(evidence[0], {
            scope: 'question',
            kind: 'rightanswer',
            verdict: 'correct',
            response: String(truth),
        });
        assert.equal(evidence[1].verdict, truth ? 'correct' : 'incorrect');
    }
    right.textContent = 'See course notes';
    assert.deepEqual(parser.extractReviewEvidence(q), [
        { scope: 'question', kind: 'state', verdict: 'incorrect' },
    ]);
    q.node.classList.replace('incorrect', 'correct');
    grade.textContent = '1 / 1';
    assert.deepEqual(parser.extractReviewEvidence(q), [
        { scope: 'question', kind: 'grade', verdict: 'correct', grade: 1 },
    ]);
    right.textContent = "The correct answer is 'False'.";
    assert.deepEqual(parser.extractReviewEvidence(q), []);
    const free = await parser.parseQuestion(fixture('4', 'review').querySelector('.shortanswer'));
    free.node.querySelector('.outcome').append(right);
    for (const text of ['Unexpected prose', 'The correct answer is: Ab C']) {
        right.textContent = text;
        assert.equal(parser.extractReviewEvidence(free)[0].kind, 'grade');
    }
});
test('inline Cloze without qtext replaces each shuffled answer block with one slot', async () => {
    async function parse(stage) {
        const node = fixture('urfu', stage).querySelector('.multianswer');
        const choices = stage === 'review' ? ['Beta', 'Alpha'] : ['Alpha', 'Beta'];
        const group = (kind) =>
            choices
                .map(
                    (name, i) =>
                        `<span class="r${i}"><input type="${kind}" id="${kind}${i}" name="q2:1_${kind}${kind === 'checkbox' ? '_choice' + i : ''}"><label for="${kind}${i}">${name}</label></span>`,
                )
                .join('');
        node.querySelector('.formulation').innerHTML =
            `Значение: <span class="subquestion"><span class="answer">${group('radio')}</span></span> и <span class="subquestion">${group('checkbox')}</span>`;
        return parser.parseQuestion(node);
    }
    const a = await parse('attempt'),
        b = await parse('review');
    assert.equal(a.question.segments[0], 'Значение: □ и □');
    assert.equal(a.question.questionKey, b.question.questionKey);
    assert.deepEqual(a.question.options, ['Alpha', 'Beta']);
});
test('scope prefers non-empty cmid in the Moodle quiz form and rejects genuine conflicts', () => {
    const doc = fixture('3');
    doc.body.insertAdjacentHTML('beforeend', '<form><input name="cmid" value="  "></form>');
    assert.deepEqual(parser.extractScope(doc.URL, doc), scope);
    doc.querySelector('body > form input').value = '999';
    assert.deepEqual(parser.extractScope(doc.URL, doc), scope);
    doc.querySelector('#responseform input[name=cmid]').value = '888';
    assert.equal(parser.extractScope(doc.URL, doc), null);
});

// A pair of independent Port endpoints keeps client requests and worker replies separate.
function workerPair(settings, options = {}) {
    const chrome = {
        runtime: { id: 'ours', onConnect: event(), onMessage: event() },
        storage: { local: storage({ [settingsKey]: settings }), onChanged: event() },
    };
    const replies = [];
    const stop = registerLmsV3WorkerPort({ chrome, ...options });
    function connect() {
        const client = port((msg) => worker.onMessage.emit(msg));
        const worker = port((msg) => {
            replies.push(msg);
            return client.onMessage.emit(msg);
        });
        worker.sender = { id: 'ours', url: url('attempt'), tab: { id: 5 }, frameId: 0 };
        client.disconnect = () => worker.onDisconnect.emit();
        chrome.runtime.onConnect.emit(worker);
        return client;
    }
    return { chrome, connect, replies, stop };
}
function connectedSettings() {
    return {
        moodle: { providerMode: 'moodush' },
        platforms: { moodle: { enabled: true } },
        meta: { connectionRevision: 0 },
        backend: {
            openedu: { apiToken: 'worker', hasToken: true, apiBaseUrl: 'https://paramext.ruka.me/api' },
        },
    };
}
test('in-flight disabled policy response permits same-revision re-enable without reloading the document', async () => {
    const settings = connectedSettings();
    let fetches = 0;
    const pair = workerPair(settings, {
        fetch: async (_, init) => {
            fetches++;
            return Response.json({
                results: JSON.parse(init.body).items.map(({ ref }) => ({ ref, status: 'miss' })),
            });
        },
    });
    const { chrome, connect, replies } = pair;
    const local = chrome.storage.local,
        original = local.get;
    let started, resume;
    const pending = new Promise((resolve) => {
        started = resolve;
    });
    const release = new Promise((resolve) => {
        resume = resolve;
    });
    let settingsReads = 0;
    local.get = async (key) => {
        if ([key].flat().includes(settingsKey) && ++settingsReads === 2) {
            started();
            await release;
        }
        return original(key);
    };
    const doc = fixture('3');
    const mounting = content.start({
        chrome,
        document: doc,
        createClient: (deps) => createClient({ ...deps, connect }),
        createUI: require('../js/ui/moodush_stick_ui').createMoodushStickUI,
    });
    await pending;
    settings.platforms.moodle.enabled = false;
    resume();
    const instance = await mounting;
    assert.deepEqual(replies[0], { id: 1, ok: false, status: 400, code: 'disabled', authError: false });
    assert.equal(fetches, 0);
    const changed = () => chrome.storage.onChanged.emit({ [settingsKey]: { newValue: settings } }, 'local');
    await changed();
    assert.equal(doc.querySelector(hostSelector(doc)), null);
    settings.platforms.moodle.enabled = true;
    await changed();
    assert.equal(fetches, 1);
    assert.ok(doc.querySelector(hostSelector(doc)));
    instance.dispose();
    settings.moodle.enabled = false;
    settings.backend.openedu.apiToken = '';
    const client = createClient({ connect });
    await assert.rejects(client.send('query', parser.batch(scope, items(1))), {
        status: 400,
        authError: false,
        code: 'disabled',
    });
    client.dispose();
    pair.stop();
});
test('non-auth 403 leaves queue usable and local/server oversized results isolate just one ref', async () => {
    let calls = 0,
        auth = 0;
    const client = createClient({
        onAuthError: () => auth++,
        connect: () =>
            mock((msg) => {
                calls++;
                if (calls === 1) return { ok: false, status: 403, authError: false };
                assert.ok(msg.payload.items.every((item) => item.ref !== 'r1'));
                if (msg.payload.items.some((item) => item.ref === 'r2')) return { ok: false, status: 413 };
                return success(msg);
            }),
    });
    await assert.rejects(client.send('query', parser.batch(scope, items(1))), { status: 403 });
    assert.equal(auth, 0);
    const list = items(4);
    list[1].segments = ['漢'.repeat(82000)];
    const results = await client.send('query', parser.batch(scope, list));
    assert.deepEqual(
        results.map((x) => [x.ref, x.status]),
        [
            ['r0', 'accepted'],
            ['r1', 'oversized'],
            ['r2', 'oversized'],
            ['r3', 'accepted'],
        ],
    );
    client.dispose();
});
test('build origin, custom HTTPS policy, rules validation, ETag 304 and non-JSON 422', async (t) => {
    const old = globalThis.ParamExtBuildConfig;
    globalThis.ParamExtBuildConfig = { openeduApiBaseUrl: 'https://school.example:8443/api' };
    t.after(() => {
        if (old === undefined) delete globalThis.ParamExtBuildConfig;
        else globalThis.ParamExtBuildConfig = old;
    });
    const settings = connectedSettings();
    settings.backend.openedu.apiBaseUrl = globalThis.ParamExtBuildConfig.openeduApiBaseUrl;
    let calls = 0;
    const fetch = async (url, init) => {
        calls++;
        if (init.method === 'POST') return new Response('bad gateway', { status: 422 });
        if (init.headers['If-None-Match'] === '"v1"') return new Response(null, { status: 304 });
        return Response.json({ revision: 1 }, { headers: { ETag: '"v1"' } });
    };
    const pair = workerPair(settings, { fetch });
    const client = createClient({ connect: pair.connect });
    for (const version of [42, undefined, 'bad value'])
        await assert.rejects(client.send('rules', { scope, profileVersion: version }), { status: 400 });
    assert.equal(calls, 0);
    const request = { scope, profileVersion: 'moodle-v2' };
    const rules = await client.send('rules', request);
    assert.equal(rules.etag, '"v1"');
    assert.equal(rules.data.revision, 1);
    assert.deepEqual(await client.send('rules', { ...request, ifNoneMatch: rules.etag }), {
        status: 304,
        etag: rules.etag,
        data: null,
        notModified: true,
    });
    await assert.rejects(client.send('query', parser.batch(scope, items(1))), { status: 422 });
    client.dispose();
    pair.stop();
    for (const config of [{ trustedOrigin: 'https://private.example' }, { allowCustomHttpsOrigin: true }]) {
        const self = workerPair(settings, { fetch, ...config });
        const custom = createClient({ connect: self.connect });
        settings.backend.openedu.apiBaseUrl = 'https://private.example/api';
        assert.equal((await custom.send('rules', request)).status, 200);
        settings.backend.openedu.apiBaseUrl = 'http://private.example/api';
        await assert.rejects(custom.send('rules', request), { status: 403 });
        custom.dispose();
        self.stop();
    }
});
test('worker tolerates a closed port when delivering a response', async () => {
    const pair = workerPair(connectedSettings(), { fetch: async () => Response.json({ results: [] }) });
    const worker = port(() => {
        throw new Error('disconnected');
    });
    worker.sender = { id: 'ours', url: url('attempt'), tab: { id: 5 }, frameId: 0 };
    await pair.chrome.runtime.onConnect.emit(worker);
    await worker.onMessage.emit({ id: 9, op: 'query', payload: parser.batch(scope, items(1)) });
    pair.stop();
});
async function popup(m, type) {
    const replies = [];
    await m.chrome.runtime.onMessage.emit({ type }, {}, (x) => replies.push(x));
    return replies;
}
test('popup restore for sidebar/popover, single legacy owner, screenshot delegate and hotkey isolation', async (t) => {
    const old = globalThis.MoodushScreenshot;
    t.after(() => {
        if (old === undefined) delete globalThis.MoodushScreenshot;
        else globalThis.MoodushScreenshot = old;
    });
    for (const displayMode of ['sidebar', 'popover']) {
        const doc = fixture('3'),
            m = await mount(doc, { providerMode: 'moodush', displayMode, screenshotButtonEnabled: true });
        const [{ ui, options }] = m.uis;
        const key = (target) =>
            target.dispatchEvent(
                new doc.defaultView.KeyboardEvent('keydown', {
                    code: 'KeyS',
                    altKey: true,
                    composed: true,
                    bubbles: true,
                }),
            );
        const host = doc.createElement('div');
        doc.body.append(host);
        const input = doc.createElement('input');
        host.attachShadow({ mode: 'open' }).append(input);
        key(input);
        assert.equal(ui.isHidden(), false);
        host.setAttribute('contenteditable', 'true');
        key(host);
        assert.equal(ui.isHidden(), false);
        host.setAttribute('contenteditable', 'false');
        key(host);
        assert.deepEqual(await popup(m, 'MOODUSH_PING_TAB'), [
            { ok: true, platform: 'moodle', host: 'a.edu', enabled: true, canShow: true, hidden: true },
        ]);
        const opened = [];
        ui.setOpen = (value) => opened.push(value);
        assert.deepEqual(await popup(m, 'MOODUSH_SHOW_STICK'), [{ ok: true }]);
        assert.equal(ui.isHidden(), false);
        assert.deepEqual(opened, displayMode === 'sidebar' ? [true] : []);
        const node = doc.querySelector('.que');
        globalThis.MoodushScreenshot = { captureQuestionElement: (el) => ({ ok: el === node }) };
        assert.deepEqual(await options.onScreenshotQuestion({ questionId: 's1' }), { ok: true });
        globalThis.MoodushScreenshot = {
            captureQuestionScreenshot: ({ targetElement }) => ({ ok: targetElement === node }),
        };
        assert.deepEqual(await options.onScreenshotQuestion({ id: 's1' }), { ok: true });
        m.instance.dispose();
        assert.equal(m.chrome.runtime.onMessage.listeners.size, 0);
        assert.deepEqual(await options.onScreenshotQuestion({ id: 's1' }), {
            ok: false,
            reason: 'unavailable',
        });
    }
    for (const providerMode of ['syncshare', 'auto']) {
        const m = await mount(fixture('3'), { providerMode });
        assert.deepEqual(m.loaded, ['js/commons.js', 'js/quiz_attempt.js', 'js/content_logic.js']);
        assert.deepEqual(await popup(m, 'MOODUSH_PING_TAB'), []);
        assert.deepEqual(await popup(m, 'MOODUSH_SHOW_STICK'), []);
        m.instance.dispose();
    }
    for (const field of ['hotkey', 'wandHotkey'])
        for (const value of ['Escape', 'esc', 'Alt+ESC'])
            assert.equal(gate.publicOptions({ moodle: { [field]: value } }).hotkey, 'Alt+KeyS');
});
test('failed query retries on scan and settings listener survives a transient draft read failure', async () => {
    const doc = fixture('3'),
        m = await mount(doc, { providerMode: 'moodush' }, true, { failOnce: true });
    const change = async () => {
        doc.querySelector('.que').classList.toggle('refreshed');
        await pause(350);
    };
    assert.equal(m.ops.length, 1);
    await change();
    assert.equal(m.ops.length, 2);
    await change();
    assert.equal(m.ops.length, 2);
    const { local, onChanged } = m.chrome.storage,
        read = local.get;
    const reload = () => onChanged.emit({ [settingsKey]: { newValue: local.data[settingsKey] } }, 'local');
    local.get = async () => {
        throw new Error('storage unavailable');
    };
    await reload();
    assert.equal(onChanged.listeners.size, 1);
    local.get = read;
    await reload();
    assert.equal(m.ops.length, 3);
    assert.equal(m.uis.length, 2);
    m.instance.dispose();
});
