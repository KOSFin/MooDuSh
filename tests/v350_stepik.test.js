'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { JSDOM } = require('jsdom');

const REPO = path.resolve(__dirname, '..');
const Parser = require(path.join(REPO, 'js/adapters/stepik_parser.js'));
const Probe = require(path.join(REPO, 'js/adapters/stepik_network_probe.js'));
const Bridge = require(path.join(REPO, 'js/core/lms_v3_worker_bridge.js'));
const SettingsFacade = require(path.join(REPO, 'js/core/settings_facade.js'));
const Fixtures = JSON.parse(
    fs.readFileSync(path.join(REPO, 'tests/fixtures/stepik/stepik_fixtures.json'), 'utf8'),
);

function findPythonWithPydantic() {
    const candidates = [
        process.env.MOODUSH_PYTHON,
        '/tmp/moodush-review312/bin/python',
        'python3',
        'python',
    ].filter(Boolean);
    for (const bin of candidates) {
        try {
            execFileSync(bin, ['-c', 'import pydantic, idna'], { stdio: 'ignore' });
            return bin;
        } catch (_) {}
    }
    return null;
}

test('v3.5.0 Stepik #1: Golden Vector Step 18269 matches RFC SHA-256 hashes bit-for-bit', async () => {
    const c = Fixtures.cases.choice_single_18269;
    const built = await Parser.buildStepikQuestion({
        step: c.step,
        dataset: c.dataset,
        segments: c.segments,
    });
    assert.equal(built.ok, true);
    assert.equal(built.question.qtype, 'multichoice');
    assert.equal(built.question.multi, false);
    assert.equal(built.question.bankId, 'step_18269');
    assert.deepEqual(built.question.options, ['blue', 'pink', 'underground']);
    assert.equal(built.question.variant, c.expectedVariant);
    assert.equal(built.question.fingerprint, c.expectedFingerprint);
    assert.equal(built.question.questionKey, c.expectedQuestionKey);

    // Shuffling options must produce the EXACT same identity!
    const shuffled = await Parser.buildStepikQuestion({
        step: c.step,
        dataset: { is_multiple_choice: false, options: ['underground', 'blue', 'pink'] },
        segments: c.segments,
    });
    assert.equal(shuffled.question.variant, c.expectedVariant);
    assert.equal(shuffled.question.fingerprint, c.expectedFingerprint);
    assert.equal(shuffled.question.questionKey, c.expectedQuestionKey);

    // Editing the prompt must change fingerprint & questionKey!
    const edited = await Parser.buildStepikQuestion({
        step: c.step,
        dataset: c.dataset,
        segments: ['The ocean is ...?'],
    });
    assert.notEqual(edited.question.fingerprint, c.expectedFingerprint);
    assert.notEqual(edited.question.questionKey, c.expectedQuestionKey);

    // Changing updateDate changes variant & questionKey
    const updated = await Parser.buildStepikQuestion({
        step: { ...c.step, updateDate: '2021-01-01T00:00:00Z' },
        dataset: c.dataset,
        segments: c.segments,
    });
    assert.notEqual(updated.question.variant, c.expectedVariant);
    assert.notEqual(updated.question.questionKey, c.expectedQuestionKey);

    // Decode reply against original dataset order
    const decoded = Parser.decodeReply(built, c.reply);
    assert.equal(decoded.ok, true);
    assert.equal(decoded.selected, 'blue');
});

test('v3.5.0 Stepik #2: Code-point ordering (Cyrillic + astral), NBSP/NFC normalization, and route/scope resolution', async () => {
    // Code-point sorting matches Python sorted(), NOT UTF-16 code units
    const items = ['\u{1F600}', '\uE000', 'ёлка', 'Яблоко', 'Абрикос', 'яблоко'];
    const sorted = items.slice().sort(Parser.compareCodePoints);
    assert.equal(sorted[0], 'Абрикос');
    assert.equal(sorted[1], 'Яблоко');
    assert.equal(sorted[2], 'яблоко');
    assert.equal(sorted[3], 'ёлка'); // U+0451 > U+044F
    assert.equal(sorted[4], '\uE000'); // U+E000 < U+1F600
    assert.equal(sorted[5], '\u{1F600}');

    // NBSP + NFD -> NFC canonical equivalence
    const nfd = 'И\u0306\u00a0тест';
    const nfc = 'Й тест';
    assert.equal(Parser.clean(nfd), Parser.clean(nfc));
    assert.equal(await Parser.digest(Parser.clean(nfd)), await Parser.digest(Parser.clean(nfc)));

    // Strict route parsing
    const r1 = Parser.parseRoute('https://stepik.org/lesson/9171/step/2?unit=1716&foo=bar#hash');
    assert.deepEqual(r1, {
        origin: 'https://stepik.org',
        siteHost: 'stepik.org',
        lessonId: 9171,
        position: 2,
        unitId: 1716,
        canonicalPath: '/lesson/9171/step/2',
    });
    assert.equal(Parser.parseRoute('http://stepik.org/lesson/9171/step/2'), null);
    assert.equal(Parser.parseRoute('https://sub.stepik.org/lesson/9171/step/2'), null);
    assert.equal(Parser.parseRoute('https://stepik.org/lesson/0/step/2'), null);
    assert.equal(Parser.parseRoute('https://stepik.org/lesson/9171/step/2?unit=1&unit=2'), null);
    assert.equal(Parser.parseRoute('https://stepik.org/catalog'), null);

    // Scope resolution: explicit unit, conflicting unit, no-unit single course, no-unit standalone fallback, exam exclusion
    const store = Parser.createMetadataStore();
    store.ingest('units', [Fixtures.metadata.unit]);
    store.ingest('sections', [Fixtures.metadata.section]);
    assert.deepEqual(Parser.resolveScope(r1, store), {
        ready: true,
        scope: Fixtures.metadata.scope,
    });

    // Conflicting explicit unit suspends run
    const conflictRoute = Parser.parseRoute('https://stepik.org/lesson/9999/step/1?unit=1716');
    const conflictRes = Parser.resolveScope(conflictRoute, store);
    assert.equal(conflictRes.ready, false);
    assert.equal(conflictRes.suspended, true);
    assert.equal(conflictRes.reason, 'unit_lesson_conflict');

    // No explicit unit -> single unambiguous linked course
    const noUnitRoute = Parser.parseRoute('https://stepik.org/lesson/9171/step/2');
    assert.deepEqual(Parser.resolveScope(noUnitRoute, store).scope, Fixtures.metadata.scope);

    // Standalone lesson with no units -> courseKey = lesson_<id>
    const standaloneRoute = Parser.parseRoute('https://stepik.org/lesson/55555/step/1');
    assert.deepEqual(Parser.resolveScope(standaloneRoute, store).scope, {
        platform: 'stepik',
        siteHost: 'stepik.org',
        courseKey: 'lesson_55555',
        testKey: 'lesson_55555',
    });

    // Exam section excluded
    store.ingest('units', [{ id: 8001, lesson: 8002, section: 8003, position: 1 }]);
    store.ingest('sections', [{ id: 8003, course: 8004, units: [8001], is_exam: true }]);
    const examRes = Parser.resolveScope(Parser.parseRoute('https://stepik.org/lesson/8002/step/1?unit=8001'), store);
    assert.equal(examRes.ready, false);
    assert.equal(examRes.excluded, true);
});

test('v3.5.0 Stepik #3: All 7 Phase 1 types decode cleanly; invalid/PII/empty-matrix/excluded blocks fail closed', async () => {
    for (const [name, c] of Object.entries(Fixtures.cases)) {
        const built = await Parser.buildStepikQuestion({
            step: c.step,
            dataset: c.dataset,
            segments: c.segments,
        });
        assert.equal(built.ok, true, `${name} builds`);
        const decoded = Parser.decodeReply(built, c.reply);
        assert.equal(decoded.ok, true, `${name} decodes`);
        assert.deepEqual(decoded.selected, c.expectedSelected, `${name} selected matches`);
        assert.equal(Parser.validateResponseForQuestion(built, decoded.selected), true, `${name} validates`);
    }

    // Empty checkbox row in matrix table MUST be skipped (v3 rejects empty slot lists)
    const tableBuilt = await Parser.buildStepikQuestion({
        step: Fixtures.cases.table_checkbox_34220.step,
        dataset: Fixtures.cases.table_checkbox_34220.dataset,
        segments: Fixtures.cases.table_checkbox_34220.segments,
    });
    const emptyRowReply = {
        choices: [
            { name_row: 'Массив', columns: [{ name: 'O(1) доступ', answer: true }, { name: 'Упорядоченность', answer: false }] },
            { name_row: 'Хеш-таблица', columns: [{ name: 'O(1) доступ', answer: false }, { name: 'Упорядоченность', answer: false }] },
        ],
    };
    assert.equal(Parser.decodeReply(tableBuilt, emptyRowReply).ok, false);
    assert.equal(Parser.decodeReply(tableBuilt, emptyRowReply).reason, 'empty_table_checkbox_row');

    // Fill-blanks per-slot option membership rejects an option valid only in another slot
    const fbBuilt = await Parser.buildStepikQuestion({
        step: Fixtures.cases.fill_blanks_select_82213.step,
        dataset: Fixtures.cases.fill_blanks_select_82213.dataset,
        segments: Fixtures.cases.fill_blanks_select_82213.segments,
    });
    assert.equal(Parser.decodeReply(fbBuilt, { blanks: ['DELETE', 'GET'] }).ok, false);
    assert.equal(Parser.validateResponseForQuestion(fbBuilt, { b1: 'DELETE', b2: 'GET' }), false);

    // String rejects attachments, multiline, long text, and PII (email/token/phone)
    const strBuilt = await Parser.buildStepikQuestion({
        step: Fixtures.cases.string_18256.step,
        dataset: Fixtures.cases.string_18256.dataset,
        segments: Fixtures.cases.string_18256.segments,
    });
    assert.equal(Parser.decodeReply(strBuilt, { text: 'Paris', files: [{ name: 'a.txt' }] }).ok, false);
    assert.equal(Parser.decodeReply(strBuilt, { text: 'line1\nline2' }).ok, false);
    assert.equal(Parser.decodeReply(strBuilt, { text: 'x'.repeat(250) }).ok, false);
    assert.equal(Parser.decodeReply(strBuilt, { text: 'student@example.com' }).ok, false);
    assert.equal(Parser.decodeReply(strBuilt, { text: 'token: secret123' }).ok, false);

    // Excluded blocks fail closed
    for (const badBlock of ['free-answer', 'code', 'dataset', 'random-tasks', 'math', 'unknown-future']) {
        const res = await Parser.buildStepikQuestion({
            step: { id: 99001, lesson: 9171, position: 1, blockName: badBlock, updateDate: '2021-01-01T00:00:00Z', variation: 1 },
            dataset: '',
            segments: ['Prompt'],
        });
        assert.equal(res.ok, false, `${badBlock} rejected`);
        assert.equal(res.excluded, true, `${badBlock} marked excluded`);
    }

    // Duplicate option labels fail closed
    const dupRes = await Parser.buildStepikQuestion({
        step: Fixtures.cases.choice_single_18269.step,
        dataset: { is_multiple_choice: false, options: ['Blue', 'Blue'] },
        segments: ['Prompt'],
    });
    assert.equal(dupRes.ok, false);
});

test('v3.5.0 Stepik #4: Submission joiner strictly enforces bound full-credit (status=correct & score=1) and rejects partial/wrong/history/stale', async () => {
    const c = Fixtures.cases.choice_single_18269;
    const built = await Parser.buildStepikQuestion({
        step: c.step,
        dataset: c.dataset,
        segments: c.segments,
    });
    let fakeNow = 1700000000000;
    const joiner = Parser.createSubmissionJoiner({ now: () => fakeNow });
    const activeRun = {
        built,
        scope: Fixtures.metadata.scope,
        attemptId: 5001,
        generation: 1,
    };

    // 1. Arbitrary GET history entry without fresh POST MUST be rejected!
    const historyOut = await joiner.processSubmissions({
        method: 'GET',
        submissions: [{ id: 100, attempt: 5001, status: 'correct', score: 1, time: '2026-12-19T10:00:00Z', reply: c.reply }],
        activeRun,
    });
    assert.equal(historyOut.length, 0);

    // 2. Partial credit (status='correct', score=0.5 or '0.5') MUST be rejected!
    const partialNum = await joiner.processSubmissions({
        method: 'POST',
        submissions: [{ id: 101, attempt: 5001, status: 'correct', score: 0.5, time: '2026-12-19T10:01:00Z', reply: c.reply }],
        activeRun,
    });
    assert.equal(partialNum.length, 0);

    const partialStr = await joiner.processSubmissions({
        method: 'POST',
        submissions: [{ id: 102, attempt: 5001, status: 'correct', score: '0.50', time: '2026-12-19T10:02:00Z', reply: c.reply }],
        activeRun,
    });
    assert.equal(partialStr.length, 0);

    // 3. Wrong / pending / evaluation NEVER emitted
    const wrongOut = await joiner.processSubmissions({
        method: 'POST',
        submissions: [{ id: 103, attempt: 5001, status: 'wrong', score: 0, time: '2026-12-19T10:03:00Z', reply: c.reply }],
        activeRun,
    });
    assert.equal(wrongOut.length, 0);

    // 4. Async evaluation -> GET poll binds reply by identical (submission.id, attempt.id) and emits on score='1.0'
    const evalOut = await joiner.processSubmissions({
        method: 'POST',
        submissions: [{ id: 104, attempt: 5001, status: 'evaluation', score: null, time: '2026-12-19T10:04:00Z', reply: c.reply }],
        activeRun,
    });
    assert.equal(evalOut.length, 0);
    assert.equal(joiner.getPendingCount(), 1);

    const pollOut = await joiner.processSubmissions({
        method: 'GET',
        submissions: [{ id: 104, attempt: 5001, status: 'correct', score: '1.0', time: '2026-12-19T10:04:05Z', reply: null }],
        activeRun,
    });
    assert.equal(pollOut.length, 1);
    assert.equal(pollOut[0].selected, 'blue');
    assert.deepEqual(pollOut[0].evidence, [{ scope: 'question', kind: 'state', verdict: 'correct', grade: 1 }]);
    assert.equal(pollOut[0].revision, Date.parse('2026-12-19T10:04:05Z'));
    assert.match(pollOut[0].attemptFingerprint, /^[a-f0-9]{64}$/);

    // 5. Repeat poll for settled submission ID or stale/tied revision MUST be suppressed
    const dupPoll = await joiner.processSubmissions({
        method: 'GET',
        submissions: [{ id: 104, attempt: 5001, status: 'correct', score: 1, time: '2026-12-19T10:04:05Z', reply: c.reply }],
        activeRun,
    });
    assert.equal(dupPoll.length, 0);

    const staleRev = await joiner.processSubmissions({
        method: 'POST',
        submissions: [{ id: 105, attempt: 5001, status: 'correct', score: 1, time: '2026-12-19T10:04:05Z', reply: c.reply }],
        activeRun,
    });
    assert.equal(staleRev.length, 0);

    // 6. Foreign attempt ID rejected
    const foreign = await joiner.processSubmissions({
        method: 'POST',
        submissions: [{ id: 106, attempt: 9999, status: 'correct', score: 1, time: '2026-12-19T10:06:00Z', reply: c.reply }],
        activeRun,
    });
    assert.equal(foreign.length, 0);

    // 7. Pending join expires after 120s TTL
    await joiner.processSubmissions({
        method: 'POST',
        submissions: [{ id: 107, attempt: 5001, status: 'evaluation', score: null, time: '2026-12-19T10:07:00Z', reply: c.reply }],
        activeRun,
    });
    assert.equal(joiner.getPendingCount(), 1);
    fakeNow += 121000;
    const expired = await joiner.processSubmissions({
        method: 'GET',
        submissions: [{ id: 107, attempt: 5001, status: 'correct', score: 1, time: '2026-12-19T10:09:00Z', reply: c.reply }],
        activeRun,
    });
    assert.equal(expired.length, 0);
});

test('v3.5.0 Stepik #5: MAIN network probe starts dormant, never clones submissions without collectEnabled, projects minimal fields, and preserves fetch/XHR', async () => {
    const dom = new JSDOM('<!doctype html><html><body></body></html>', {
        url: 'https://stepik.org/lesson/9171/step/2?unit=1716',
    });
    const win = dom.window;
    const posted = [];
    const origPost = win.postMessage.bind(win);
    win.postMessage = (msg, targetOrigin) => {
        posted.push({ msg, targetOrigin });
        origPost(msg, targetOrigin);
    };

    let fetchCalls = 0;
    let cloneCalls = 0;
    win.fetch = async (url) => {
        fetchCalls += 1;
        let body = {};
        if (String(url).includes('/api/steps')) {
            body = {
                steps: [{
                    id: 18269,
                    lesson: 9171,
                    position: 2,
                    update_date: '2020-05-15T11:52:09Z',
                    variation: 1,
                    block: { name: 'choice', text: '<p>RAW HTML MUST NOT CROSS</p>', options: { is_multiple_choice: false } },
                    secret_url: 'https://stepik.org/private',
                }],
            };
        } else if (String(url).includes('/api/submissions')) {
            body = {
                submissions: [{
                    id: 777,
                    attempt: 5001,
                    status: 'correct',
                    score: 1,
                    time: '2026-12-19T10:00:00Z',
                    hint: 'PRIVATE HINT',
                    feedback: 'PRIVATE FEEDBACK',
                    reply_url: 'https://stepik.org/reply/secret',
                    user: 12345,
                    reply: { choices: [false, true, false] },
                }],
            };
        }
        return {
            ok: true,
            status: 200,
            redirected: false,
            url: String(url),
            headers: { get: (k) => (k.toLowerCase() === 'content-type' ? 'application/json' : null) },
            clone() {
                cloneCalls += 1;
                return { text: async () => JSON.stringify(body) };
            },
            json: async () => body,
        };
    };

    const handle = Probe.installStepikNetworkProbe(win);
    assert.equal(handle.isEnabled(), false);

    // 1. Dormant: fetch does NOT clone or post API events
    await win.fetch('https://stepik.org/api/steps/18269');
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(fetchCalls, 1);
    assert.equal(cloneCalls, 0);
    assert.equal(posted.filter((p) => p.msg.type === Probe.API_EVENT).length, 0);

    // 2. Enable observation WITHOUT collectEnabled -> steps projected minimally, submissions NOT cloned!
    win.dispatchEvent(new win.MessageEvent('message', {
        source: win,
        origin: 'https://stepik.org',
        data: { type: Probe.CONTROL_EVENT, v: 1, enabled: true, collectEnabled: false, generation: 2 },
    }));
    assert.equal(handle.isEnabled(), true);
    assert.equal(handle.isCollectEnabled(), false);

    await win.fetch('https://stepik.org/api/steps/18269');
    await win.fetch('https://stepik.org/api/submissions', { method: 'POST' });
    await new Promise((r) => setTimeout(r, 25));

    assert.equal(cloneCalls, 1, 'only /api/steps cloned; /api/submissions NOT cloned while collectEnabled=false');
    const stepEvt = posted.find((p) => p.msg.type === Probe.API_EVENT && p.msg.resource === 'steps');
    assert.ok(stepEvt);
    assert.equal(stepEvt.targetOrigin, 'https://stepik.org');
    assert.equal(stepEvt.msg.items[0].blockName, 'choice');
    assert.equal(stepEvt.msg.items[0].block, undefined, 'no raw HTML block crosses worlds');
    assert.equal(stepEvt.msg.items[0].secret_url, undefined);

    // 3. Enable collectEnabled -> submissions projected with hint/feedback/user/reply_url stripped
    win.dispatchEvent(new win.MessageEvent('message', {
        source: win,
        origin: 'https://stepik.org',
        data: { type: Probe.CONTROL_EVENT, v: 1, enabled: true, collectEnabled: true, generation: 3 },
    }));
    await win.fetch('https://stepik.org/api/submissions', { method: 'POST' });
    await new Promise((r) => setTimeout(r, 25));

    const subEvt = posted.find((p) => p.msg.type === Probe.API_EVENT && p.msg.resource === 'submissions');
    assert.ok(subEvt);
    assert.equal(subEvt.msg.items[0].id, 777);
    assert.equal(subEvt.msg.items[0].hint, undefined);
    assert.equal(subEvt.msg.items[0].feedback, undefined);
    assert.equal(subEvt.msg.items[0].user, undefined);
    assert.equal(subEvt.msg.items[0].reply_url, undefined);
    assert.deepEqual(subEvt.msg.items[0].reply, { choices: [false, true, false] });

    // 4. Route change signal emitted after pushState
    win.history.pushState({}, '', '/lesson/9171/step/3?unit=1716');
    await new Promise((r) => setTimeout(r, 15));
    assert.ok(posted.some((p) => p.msg.type === Probe.ROUTE_EVENT));

    // 5. Excluded code reply dropped at source
    assert.equal(Probe.projectReply({ code: 'print(1)', language: 'python3' }), null);
    assert.equal(Probe.projectReply({ text: '<p>Essay</p>' }), null);
    assert.equal(Probe.projectReply({ text: 'ok', files: [{ name: 'a.pdf' }] }), null);

    // 6. Strict allowlist path checks
    assert.deepEqual(Probe.parseAllowlistedApi('https://stepik.org/api/attempts', 'POST'), { resource: 'attempts', method: 'POST' });
    assert.equal(Probe.parseAllowlistedApi('https://stepik.org/api/attempts/123', 'POST'), null);
    assert.equal(Probe.parseAllowlistedApi('https://stepik.org/api/steps', 'POST'), null);
    assert.equal(Probe.parseAllowlistedApi('https://evil.stepik.org/api/steps/1', 'GET'), null);
    assert.equal(Probe.parseAllowlistedApi('https://stepik.org/api/users/1', 'GET'), null);

    handle.dispose();
    dom.window.close();
});

test('v3.5.0 Stepik #6: lms_v3_worker_bridge enforces strict https://stepik.org origin, consent gates, cross-platform isolation, and live revocation', async () => {
    const store = {
        [SettingsFacade.STORAGE_KEY]: {
            onboarding: { privacyAccepted: true, allowTechnicalDataCollection: true },
            platforms: { moodle: { enabled: true }, stepik: { enabled: true } },
            stepik: { collectEnabled: false },
            moodle: { collectEnabled: true, providerMode: 'auto' },
            backend: { openedu: { apiBaseUrl: 'https://paramext.ruka.me/api', apiToken: 'TOK-1' } },
        },
    };
    const connectListeners = [];
    const changeListeners = [];
    const mockChrome = {
        runtime: {
            id: 'ext-id',
            onConnect: {
                addListener: (fn) => connectListeners.push(fn),
                removeListener: () => {},
            },
        },
        storage: {
            local: { get: async (k) => ({ [k]: store[k] }) },
            onChanged: {
                addListener: (fn) => changeListeners.push(fn),
                removeListener: () => {},
            },
        },
    };

    const fetched = [];
    let holdResolve = null;
    const unregister = Bridge.registerLmsV3WorkerPort({
        chrome: mockChrome,
        trustedOrigin: 'https://paramext.ruka.me',
        fetch: async (url, init) => {
            fetched.push({ url, init });
            if (url.includes('slow-test')) {
                await new Promise((resolve, reject) => {
                    holdResolve = resolve;
                    init.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
                });
            }
            return {
                ok: true,
                status: 200,
                headers: { get: () => null },
                json: async () => ({ results: [] }),
            };
        },
    });

    function openPort(senderUrl) {
        const msgListeners = [];
        const discListeners = [];
        const received = [];
        const port = {
            name: 'moodush.lms.v3',
            sender: { id: 'ext-id', tab: { id: 1 }, frameId: 0, url: senderUrl, origin: new URL(senderUrl).origin },
            postMessage: (m) => received.push(m),
            disconnect: () => discListeners.forEach((fn) => fn()),
            onMessage: { addListener: (fn) => msgListeners.push(fn) },
            onDisconnect: { addListener: (fn) => discListeners.push(fn) },
            send: (m) => msgListeners.forEach((fn) => fn(m)),
            received,
        };
        connectListeners.forEach((fn) => fn(port));
        return port;
    }

    async function call(port, id, op, payload) {
        port.send({ id, op, payload });
        for (let i = 0; i < 40; i += 1) {
            const hit = port.received.find((m) => m.id === id);
            if (hit) return hit;
            await new Promise((r) => setTimeout(r, 5));
        }
        throw new Error('timeout');
    }

    // 1. Valid Stepik query from https://stepik.org succeeds
    const stepikPort = openPort('https://stepik.org/lesson/9171/step/2?unit=1716');
    const qRes = await call(stepikPort, 1, 'query', {
        scope: Fixtures.metadata.scope,
        client: { extensionVersion: '3.4.0', parserVersion: '1.0.0', profileVersion: 'stepik.1' },
        items: [],
    });
    assert.equal(qRes.ok, true);
    assert.equal(fetched.length, 1);

    // 2. Stepik attempts rejected while collectEnabled=false
    const attDenied = await call(stepikPort, 2, 'attempts', {
        scope: Fixtures.metadata.scope,
        client: { extensionVersion: '3.4.0', parserVersion: '1.0.0', profileVersion: 'stepik.1' },
        items: [],
    });
    assert.equal(attDenied.ok, false);
    assert.equal(attDenied.code, 'disabled');

    // 3. Stepik rules op disallowed
    const rulesDenied = await call(stepikPort, 3, 'rules', {
        scope: Fixtures.metadata.scope,
        profileVersion: 'stepik.1',
    });
    assert.equal(rulesDenied.ok, false);
    assert.equal(rulesDenied.status, 400);

    // 4. Moodle claim from https://stepik.org MUST be rejected with 403!
    const moodleSpoof = await call(stepikPort, 4, 'query', {
        scope: { platform: 'moodle', siteHost: 'stepik.org', courseKey: 'c1', testKey: 't1' },
        client: { extensionVersion: '3.4.0', parserVersion: '2.1.0', profileVersion: 'moodle-v2' },
        items: [],
    });
    assert.equal(moodleSpoof.ok, false);
    assert.equal(moodleSpoof.status, 403);

    // 5. Stepik claim from http://stepik.org or another origin MUST be rejected with 403!
    const httpStepikPort = openPort('http://stepik.org/lesson/9171/step/2');
    const httpDenied = await call(httpStepikPort, 5, 'query', {
        scope: Fixtures.metadata.scope,
        client: { extensionVersion: '3.4.0', parserVersion: '1.0.0', profileVersion: 'stepik.1' },
        items: [],
    });
    assert.equal(httpDenied.ok, false);
    assert.equal(httpDenied.status, 403);

    const otherOriginPort = openPort('https://evil.example/lesson/9171/step/2');
    const evilDenied = await call(otherOriginPort, 6, 'query', {
        scope: { platform: 'stepik', siteHost: 'evil.example', courseKey: 'course_1', testKey: 'lesson_9171' },
        client: { extensionVersion: '3.4.0', parserVersion: '1.0.0', profileVersion: 'stepik.1' },
        items: [],
    });
    assert.equal(evilDenied.ok, false);
    assert.equal(evilDenied.status, 403);

    // 6. Enable collectEnabled -> attempts accepted
    store[SettingsFacade.STORAGE_KEY].stepik.collectEnabled = true;
    const attOk = await call(stepikPort, 7, 'attempts', {
        scope: Fixtures.metadata.scope,
        client: { extensionVersion: '3.4.0', parserVersion: '1.0.0', profileVersion: 'stepik.1' },
        items: [],
    });
    assert.equal(attOk.ok, true);

    // 7. Revoking privacyAccepted or stepik.enabled blocks queries
    store[SettingsFacade.STORAGE_KEY].onboarding.privacyAccepted = false;
    const noPrivacy = await call(stepikPort, 8, 'query', {
        scope: Fixtures.metadata.scope,
        client: { extensionVersion: '3.4.0', parserVersion: '1.0.0', profileVersion: 'stepik.1' },
        items: [],
    });
    assert.equal(noPrivacy.ok, false);
    assert.equal(noPrivacy.code, 'disabled');

    unregister();
});

test('v3.5.0 Stepik #7: Live Node -> Python contract test passes python/app/lms_v3_schemas.py & lms_v3_service.py for ALL 7 Stepik types (11 shapes)', async () => {
    const pyBin = findPythonWithPydantic();
    assert.ok(pyBin, 'Python interpreter with pydantic & idna must be available for live contract test');

    const payloadCases = [];
    let rev = 1766100000000;
    for (const [name, c] of Object.entries(Fixtures.cases)) {
        const built = await Parser.buildStepikQuestion({
            step: c.step,
            dataset: c.dataset,
            segments: c.segments,
        });
        assert.equal(built.ok, true, `build ${name}`);
        const decoded = Parser.decodeReply(built, c.reply);
        assert.equal(decoded.ok, true, `decode ${name}`);

        const qItem = Parser.queryItem(built, 'stick');
        const attItem = await Parser.attemptItem(built, Fixtures.metadata.scope, 5000 + payloadCases.length, decoded.selected, rev++);
        const { attemptFingerprint, ...wireAttempt } = attItem;
        assert.match(attemptFingerprint, /^[a-f0-9]{64}$/);

        const applyEvt = Parser.applyEvent(
            built,
            { matchedQuestionKey: built.question.questionKey, matchSource: 'exact' },
            { status: 'full', reason: '', applied: 1, total: 1 },
            42,
        );

        payloadCases.push({
            name,
            queryBatch: Parser.batch(Fixtures.metadata.scope, [qItem], { extensionVersion: '3.4.0' }),
            attemptBatch: Parser.batch(Fixtures.metadata.scope, [wireAttempt], { extensionVersion: '3.4.0' }),
            applyBatch: Parser.batch(Fixtures.metadata.scope, [applyEvt], { extensionVersion: '3.4.0' }),
            jsAnswerKey: await Parser.answerKey(built.question, decoded.selected),
        });
    }

    const pyScript = `
import json, sys
sys.path.insert(0, ${JSON.stringify(path.join(REPO, 'python'))})
from app.lms_v3_schemas import Attempt, ApplyEvent, Batch, QueryItem
from app import lms_v3_service as svc

cases = json.loads(sys.stdin.read())
out = []
for c in cases:
    qb = Batch[QueryItem].model_validate(c['queryBatch'])
    ab = Batch[Attempt].model_validate(c['attemptBatch'])
    eb = Batch[ApplyEvent].model_validate(c['applyBatch'])
    assert svc._diagnostic_version(qb.client.parserVersion) == '1.0.0', f"non-numeric parserVersion: {qb.client.parserVersion}"
    assert svc._diagnostic_version(qb.client.extensionVersion) == '3.4.0'

    q = qb.items[0]
    body, fp, key = svc.identity(q, qb.client.profileVersion)
    err = svc.invalid_question(q, fp, key)
    assert err == '', f"{c['name']}: invalid_question={err}"
    assert fp == q.fingerprint, f"{c['name']}: fingerprint mismatch"
    assert key == q.questionKey, f"{c['name']}: questionKey mismatch"

    obs = svc.prepare(ab.items[0], ab.scope.params(), ab.client.profileVersion, 'actor_test')
    assert obs.verdict == 'correct', f"{c['name']}: verdict={obs.verdict}"
    assert len(obs.votes) == 1, f"{c['name']}: votes={obs.votes}"
    py_answer_key = next(iter(obs.votes.keys()))
    assert py_answer_key == c['jsAnswerKey'], f"{c['name']}: answerKey mismatch js={c['jsAnswerKey']} py={py_answer_key}"
    assert obs.votes[py_answer_key]['verified'] == 1
    out.append({'name': c['name'], 'questionKey': key, 'verdict': obs.verdict, 'answerKey': py_answer_key})

print(json.dumps({'ok': True, 'count': len(out), 'results': out}))
`;

    const stdout = execFileSync(pyBin, ['-c', pyScript], {
        input: JSON.stringify(payloadCases),
        encoding: 'utf8',
    });
    const parsed = JSON.parse(stdout);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.count, 11);
    const step18269 = parsed.results.find((r) => r.name === 'choice_single_18269');
    assert.equal(step18269.questionKey, Fixtures.cases.choice_single_18269.expectedQuestionKey);
});
