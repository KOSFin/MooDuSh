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
const LmsV3Client = require(path.join(REPO, 'js/core/lms_v3_client.js'));
const SettingsFacade = require(path.join(REPO, 'js/core/settings_facade.js'));
const Fixtures = JSON.parse(
    fs.readFileSync(path.join(REPO, 'tests/fixtures/stepik/stepik_fixtures.json'), 'utf8'),
);

function resolvePythonForContractTest() {
    const explicit = process.env.MOODUSH_PYTHON;
    const isCI = process.env.CI === 'true' || process.env.CI === '1';
    const candidates = explicit ? [explicit] : ['python3', 'python'];
    for (const bin of candidates) {
        try {
            execFileSync(bin, ['-c', 'import pydantic, idna'], { stdio: 'ignore' });
            return { bin, required: Boolean(explicit || isCI) };
        } catch (_) {}
    }
    return { bin: null, required: Boolean(explicit || isCI), explicit };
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

    // Shuffling options must produce the EXACT same identity
    const shuffled = await Parser.buildStepikQuestion({
        step: c.step,
        dataset: { is_multiple_choice: false, options: ['underground', 'blue', 'pink'] },
        segments: c.segments,
    });
    assert.equal(shuffled.question.variant, c.expectedVariant);
    assert.equal(shuffled.question.fingerprint, c.expectedFingerprint);
    assert.equal(shuffled.question.questionKey, c.expectedQuestionKey);

    // Editing the prompt or updateDate changes identity
    const edited = await Parser.buildStepikQuestion({
        step: c.step,
        dataset: c.dataset,
        segments: ['The ocean is ...?'],
    });
    assert.notEqual(edited.question.fingerprint, c.expectedFingerprint);
    assert.notEqual(edited.question.questionKey, c.expectedQuestionKey);

    const updated = await Parser.buildStepikQuestion({
        step: { ...c.step, updateDate: '2021-01-01T00:00:00Z' },
        dataset: c.dataset,
        segments: c.segments,
    });
    assert.notEqual(updated.question.variant, c.expectedVariant);
    assert.notEqual(updated.question.questionKey, c.expectedQuestionKey);

    const decoded = Parser.decodeReply(built, c.reply);
    assert.equal(decoded.ok, true);
    assert.equal(decoded.selected, 'blue');
});

test('v3.5.0 Stepik #2: Code-point ordering (Cyrillic + astral), NBSP/NFC normalization, and route/scope resolution', async () => {
    const items = ['\u{1F600}', '\uE000', 'ёлка', 'Яблоко', 'Абрикос', 'яблоко'];
    const sorted = items.slice().sort(Parser.compareCodePoints);
    assert.deepEqual(sorted, ['Абрикос', 'Яблоко', 'яблоко', 'ёлка', '\uE000', '\u{1F600}']);

    const nfd = 'И\u0306\u00a0тест';
    const nfc = 'Й тест';
    assert.equal(Parser.clean(nfd), Parser.clean(nfc));
    assert.equal(await Parser.digest(Parser.clean(nfd)), await Parser.digest(Parser.clean(nfc)));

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

    const store = Parser.createMetadataStore();
    store.ingest('units', [Fixtures.metadata.unit]);
    store.ingest('sections', [Fixtures.metadata.section]);
    assert.deepEqual(Parser.resolveScope(r1, store), {
        ready: true,
        scope: Fixtures.metadata.scope,
    });

    const conflictRoute = Parser.parseRoute('https://stepik.org/lesson/9999/step/1?unit=1716');
    const conflictRes = Parser.resolveScope(conflictRoute, store);
    assert.equal(conflictRes.ready, false);
    assert.equal(conflictRes.suspended, true);
    assert.equal(conflictRes.reason, 'unit_lesson_conflict');

    const noUnitRoute = Parser.parseRoute('https://stepik.org/lesson/9171/step/2');
    assert.deepEqual(Parser.resolveScope(noUnitRoute, store).scope, Fixtures.metadata.scope);

    const standaloneRoute = Parser.parseRoute('https://stepik.org/lesson/55555/step/1');
    assert.deepEqual(Parser.resolveScope(standaloneRoute, store).scope, {
        platform: 'stepik',
        siteHost: 'stepik.org',
        courseKey: 'lesson_55555',
        testKey: 'lesson_55555',
    });

    store.ingest('units', [{ id: 8001, lesson: 8002, section: 8003, position: 1 }]);
    store.ingest('sections', [{ id: 8003, course: 8004, units: [8001], is_exam: true }]);
    const examRes = Parser.resolveScope(Parser.parseRoute('https://stepik.org/lesson/8002/step/1?unit=8001'), store);
    assert.equal(examRes.ready, false);
    assert.equal(examRes.excluded, true);
});

test('v3.5.0 Stepik #3: All 7 Phase 1 types decode cleanly; grading, strict variation, unique active attempt, and exclusions fail closed (P1-2)', async () => {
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

    // P1-2: Unconditionally reject is_graded=false, worth=0, unknown grading, and missing variation!
    const baseStep = Fixtures.cases.choice_single_18269.step;
    const baseDs = Fixtures.cases.choice_single_18269.dataset;
    const ungradedFalse = await Parser.buildStepikQuestion({
        step: { ...baseStep, isGraded: false, worth: 1 },
        dataset: baseDs,
        segments: ['Prompt'],
    });
    assert.equal(ungradedFalse.ok, false);
    assert.equal(ungradedFalse.reason, 'ungraded_or_unknown_grading');

    const unknownGrading = await Parser.buildStepikQuestion({
        step: { ...baseStep, worth: null, cost: null, isGraded: null },
        dataset: baseDs,
        segments: ['Prompt'],
    });
    assert.equal(unknownGrading.ok, false);
    assert.equal(unknownGrading.reason, 'ungraded_or_unknown_grading');

    const worthZero = await Parser.buildStepikQuestion({
        step: { ...baseStep, worth: 0, isGraded: null },
        dataset: baseDs,
        segments: ['Prompt'],
    });
    assert.equal(worthZero.ok, false);

    // Missing variation with variations_count=2 MUST fail closed (never default to 1!)
    const missingVariation = await Parser.buildStepikQuestion({
        step: { ...baseStep, variation: null, variationsCount: 2 },
        dataset: baseDs,
        segments: ['Prompt'],
    });
    assert.equal(missingVariation.ok, false);
    assert.equal(missingVariation.reason, 'missing_variation');

    // P1-D: String variation "1" MUST be rejected (strict integer only!)
    const stringVariation = await Parser.buildStepikQuestion({
        step: { ...baseStep, variation: '1', variationsCount: 1 },
        dataset: baseDs,
        segments: ['Prompt'],
    });
    assert.equal(stringVariation.ok, false);
    assert.equal(stringVariation.reason, 'missing_variation');

    // P1-2: Unique active attempt only — completed-only or >1 active fails closed!
    const store = Parser.createMetadataStore();
    store.ingest('attempts', [{ id: 1001, step: 18269, status: 'completed', dataset: baseDs }]);
    assert.equal(Parser.resolveActiveAttempt(18269, store), null, 'completed-only attempt must NOT be selected');
    store.ingest('attempts', [{ id: 1002, step: 18269, status: 'active', dataset: baseDs }]);
    assert.equal(Parser.resolveActiveAttempt(18269, store)?.id, 1002, 'single active attempt selected');
    store.ingest('attempts', [{ id: 1003, step: 18269, status: 'active', dataset: baseDs }]);
    assert.equal(Parser.resolveActiveAttempt(18269, store), null, 'ambiguous multiple active attempts fail closed');

    // P1-3 & P1-D: Unbounded item lists, {components:[null]}, unknown kind with 5000-char option, and string variation rejected!
    const hugeList = Array.from({ length: 51 }, (_, i) => ({ id: i + 1, steps: [] }));
    assert.equal(store.ingest('lessons', hugeList), false, 'lessons > 50 rejected');
    const hugeAttempts = Array.from({ length: 21 }, (_, i) => ({ id: i + 1, step: 1, status: 'active', dataset: '' }));
    assert.equal(store.ingest('attempts', hugeAttempts), false, 'attempts > 20 rejected');
    assert.equal(Parser.validateProjectedDataset({ components: [null] }), false, '{components:[null]} rejected');
    assert.equal(Parser.validateProjectedDataset({ kind: 'fill-blanks', components: [null] }), false, 'fill-blanks null component rejected');
    assert.equal(Parser.validateProjectedDataset({ kind: 'unknown-kind', options: ['a'.repeat(5000)] }), false, 'unknown kind + 5000-char option rejected');
    assert.equal(Parser.validateProjectedDataset({ kind: 'choice', is_multiple_choice: false, options: ['a'.repeat(5000)] }), false, 'choice 5000-char option rejected');
    assert.equal(store.ingest('attempts', [{ id: 9998, step: 1, status: 'active', dataset: { components: [null] } }]), false);
    assert.equal(store.ingest('attempts', [{ id: 9999, step: 1, status: 'active', dataset: { kind: 'custom', options: ['x'.repeat(5000)] } }]), false);
    store.ingest('steps', [{ id: 77777, lesson: 9171, position: 9, blockName: 'choice', updateDate: '2020-05-15T11:52:09Z', worth: 1, variation: '1', variationsCount: 1 }]);
    assert.equal(store.steps.get(77777)?.variation, null, 'string variation "1" rejected in store.ingest');

    // Empty checkbox row in matrix table MUST be skipped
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

    // String rejects attachments, multiline, long text, and PII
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

    for (const badBlock of ['free-answer', 'code', 'dataset', 'random-tasks', 'math', 'unknown-future']) {
        const res = await Parser.buildStepikQuestion({
            step: { id: 99001, lesson: 9171, position: 1, blockName: badBlock, updateDate: '2021-01-01T00:00:00Z', worth: 1, variation: 1 },
            dataset: '',
            segments: ['Prompt'],
        });
        assert.equal(res.ok, false, `${badBlock} rejected`);
        assert.equal(res.excluded, true, `${badBlock} marked excluded`);
    }
});

test('v3.5.0 Stepik #4: Submission joiner enforces numeric score===1, single-item GET, bound POST, and resetAll on consent transition (P0-1, P1-2)', async () => {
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

    // 1. Arbitrary GET history rejected
    assert.equal((await joiner.processSubmissions({
        method: 'GET',
        submissions: [{ id: 100, attempt: 5001, status: 'correct', score: 1, time: '2026-12-19T10:00:00Z', reply: c.reply }],
        activeRun,
    })).length, 0);

    // 2. Partial credit and malformed/non-exact scores rejected; strict decimal string "1.0" accepted (v3.5.1 live Stepik API parity)
    assert.equal((await joiner.processSubmissions({
        method: 'POST',
        submissions: [{ id: 101, attempt: 5001, status: 'correct', score: 0.5, time: '2026-12-19T10:01:00Z', reply: c.reply }],
        activeRun,
    })).length, 0);
    assert.equal((await joiner.processSubmissions({
        method: 'POST',
        submissions: [{ id: 102, attempt: 5001, status: 'correct', score: '0.5', time: '2026-12-19T10:01:30Z', reply: c.reply }],
        activeRun,
    })).length, 0);
    assert.equal((await joiner.processSubmissions({
        method: 'POST',
        submissions: [{ id: 1021, attempt: 5001, status: 'correct', score: ' 1.0 ', time: '2026-12-19T10:01:45Z', reply: c.reply }],
        activeRun,
    })).length, 0);
    assert.equal((await joiner.processSubmissions({
        method: 'POST',
        submissions: [{ id: 1022, attempt: 5001, status: 'correct', score: '1.00', time: '2026-12-19T10:02:00Z', reply: c.reply }],
        activeRun,
    })).length, 1);

    // 3. Mixed multi-item GET containing a bound submission MUST be rejected (P1-2)
    await joiner.processSubmissions({
        method: 'POST',
        submissions: [{ id: 103, attempt: 5001, status: 'evaluation', score: null, time: '2026-12-19T10:03:00Z', reply: c.reply }],
        activeRun,
    });
    const mixedGet = await joiner.processSubmissions({
        method: 'GET',
        submissions: [
            { id: 103, attempt: 5001, status: 'correct', score: 1, time: '2026-12-19T10:03:05Z', reply: null },
            { id: 99, attempt: 5001, status: 'wrong', score: 0, time: '2026-12-19T09:00:00Z', reply: c.reply },
        ],
        activeRun,
    });
    assert.equal(mixedGet.length, 0, 'mixed multi-item GET MUST be rejected');

    // 4. Single-item GET poll with numeric score === 1 succeeds
    const pollOut = await joiner.processSubmissions({
        method: 'GET',
        submissions: [{ id: 103, attempt: 5001, status: 'correct', score: 1, time: '2026-12-19T10:03:05Z', reply: null }],
        activeRun,
    });
    assert.equal(pollOut.length, 1);
    assert.equal(pollOut[0].selected, 'blue');
    assert.deepEqual(pollOut[0].evidence, [{ scope: 'question', kind: 'state', verdict: 'correct', grade: 1 }]);

    // 5. P0-1: POST (evaluation) -> resetAll (collect OFF -> ON) -> reply-less GET (correct) MUST produce ZERO emissions!
    await joiner.processSubmissions({
        method: 'POST',
        submissions: [{ id: 104, attempt: 5001, status: 'evaluation', score: null, time: '2026-12-19T10:04:00Z', reply: c.reply }],
        activeRun,
    });
    assert.equal(joiner.getPendingCount(), 1);
    joiner.resetAll();
    assert.equal(joiner.getPendingCount(), 0);
    const afterRevoke = await joiner.processSubmissions({
        method: 'GET',
        submissions: [{ id: 104, attempt: 5001, status: 'correct', score: 1, time: '2026-12-19T10:04:05Z', reply: null }],
        activeRun: { ...activeRun, generation: 2 },
    });
    assert.equal(afterRevoke.length, 0);

    // 6. Expired pending join (>120s) rejected
    await joiner.processSubmissions({
        method: 'POST',
        submissions: [{ id: 105, attempt: 5001, status: 'evaluation', score: null, time: '2026-12-19T10:05:00Z', reply: c.reply }],
        activeRun,
    });
    fakeNow += 121000;
    const expired = await joiner.processSubmissions({
        method: 'GET',
        submissions: [{ id: 105, attempt: 5001, status: 'correct', score: 1, time: '2026-12-19T10:07:05Z', reply: c.reply }],
        activeRun,
    });
    assert.equal(expired.length, 0);
});

test('v3.5.0 Stepik #5: MAIN probe enforces start-to-end consent generation, route/block submission gating, streaming byte limit, JSON Content-Type, and XHR redirect rejection (P0-1, P0-2, P2)', async () => {
    // 5A. P0-2: On /catalog with collectEnabled=true, a wrong GET /api/submissions MUST produce 0 postMessage events!
    {
        const catDom = new JSDOM('<!doctype html><html><body></body></html>', {
            url: 'https://stepik.org/catalog',
        });
        const win = catDom.window;
        const posted = [];
        win.postMessage = (msg) => posted.push(msg);
        win.fetch = async (url) => ({
            ok: true,
            status: 200,
            redirected: false,
            url: String(url),
            headers: { get: (k) => (k.toLowerCase() === 'content-type' ? 'application/json' : null) },
            clone: () => ({ text: async () => JSON.stringify({ submissions: [{ id: 901, attempt: 5001, status: 'wrong', score: 0, reply: { text: 'oops' } }] }) }),
        });
        const h = Probe.installStepikNetworkProbe(win);
        win.dispatchEvent(new win.MessageEvent('message', {
            source: win,
            origin: 'https://stepik.org',
            data: { type: Probe.CONTROL_EVENT, v: 1, enabled: true, collectEnabled: true, generation: 1 },
        }));
        await win.fetch('https://stepik.org/api/submissions?attempt=5001');
        await new Promise((r) => setTimeout(r, 20));
        assert.equal(posted.filter((m) => m.type === Probe.API_EVENT).length, 0, 'catalog submission MUST emit 0 API events');
        h.dispose();
        catDom.window.close();
    }

    // 5B. P0-1 delayed POST (started with collect=false, enabled BEFORE response arrives) MUST emit 0 submission events!
    // Also tests P0-2 bound active attempt + block-scoped reply projection, P2 streaming byte limit, missing Content-Type, and XHR redirect!
    const dom = new JSDOM('<!doctype html><html><body></body></html>', {
        url: 'https://stepik.org/lesson/9171/step/2?unit=1716',
    });
    const win = dom.window;
    const posted = [];
    win.postMessage = (msg, targetOrigin) => posted.push({ msg, targetOrigin });

    let releaseDelayedPost = null;
    let streamCancelled = false;
    win.fetch = (url, init) => {
        const u = String(url);
        if (u.includes('delayed=1')) {
            return new Promise((resolve) => {
                releaseDelayedPost = () => resolve({
                    ok: true,
                    status: 201,
                    redirected: false,
                    url: 'https://stepik.org/api/submissions',
                    headers: { get: (k) => (k.toLowerCase() === 'content-type' ? 'application/json' : null) },
                    clone: () => ({ text: async () => JSON.stringify({ submissions: [{ id: 700, attempt: 5001, status: 'correct', score: 1, time: '2026-12-19T10:00:00Z', reply: { choices: [false, true, false] } }] }) }),
                });
            });
        }
        if (u.includes('oversize=1')) {
            return Promise.resolve({
                ok: true,
                status: 200,
                redirected: false,
                url: 'https://stepik.org/api/steps/18269',
                headers: { get: (k) => (k.toLowerCase() === 'content-type' ? 'application/json' : null) },
                clone: () => ({
                    body: {
                        getReader() {
                            let i = 0;
                            return {
                                async read() {
                                    i += 1;
                                    if (i > 10) return { done: true, value: undefined };
                                    return { done: false, value: new Uint8Array(100 * 1024) };
                                },
                                async cancel() {
                                    streamCancelled = true;
                                },
                            };
                        },
                    },
                }),
            });
        }
        if (u.includes('noct=1')) {
            return Promise.resolve({
                ok: true,
                status: 200,
                redirected: false,
                url: 'https://stepik.org/api/steps/18269',
                headers: { get: () => null },
                clone: () => ({ text: async () => JSON.stringify({ steps: [{ id: 18269, lesson: 9171, position: 2, worth: 1, variation: 1, block: { name: 'choice' } }] }) }),
            });
        }
        let body = {};
        if (u.includes('/api/steps')) {
            body = { steps: [{ id: 18269, lesson: 9171, position: 2, update_date: '2020-05-15T11:52:09Z', worth: 1, variation: 1, variations_count: 1, block: { name: 'choice', text: '<p>RAW HTML</p>', options: { is_multiple_choice: false } } }] };
        } else if (u.includes('/api/attempts')) {
            body = { attempts: [{ id: 5001, step: 18269, status: 'active', dataset: { is_multiple_choice: false, options: ['pink', 'blue', 'underground'] } }] };
        } else if (u.includes('/api/submissions') && init?.method === 'POST') {
            body = { submissions: [{ id: 777, attempt: 5001, status: 'correct', score: 1, time: '2026-12-19T10:00:00Z', hint: 'PRIVATE', user: 123, reply: { choices: [false, true, false] } }] };
        } else if (u.includes('/api/submissions')) {
            body = { submissions: [{ id: 888, attempt: 5001, status: 'wrong', score: 0, time: '2026-12-19T09:00:00Z', reply: { choices: [true, false, false] } }] };
        }
        return Promise.resolve({
            ok: true,
            status: 200,
            redirected: false,
            url: u,
            headers: { get: (k) => (k.toLowerCase() === 'content-type' ? 'application/json; charset=utf-8' : null) },
            clone: () => ({ text: async () => JSON.stringify(body) }),
        });
    };

    const handle = Probe.installStepikNetworkProbe(win);
    // Enable observation WITHOUT collectEnabled
    win.dispatchEvent(new win.MessageEvent('message', {
        source: win,
        origin: 'https://stepik.org',
        data: { type: Probe.CONTROL_EVENT, v: 1, enabled: true, collectEnabled: false, generation: 1 },
    }));
    await win.fetch('https://stepik.org/api/steps/18269');
    await win.fetch('https://stepik.org/api/attempts?step=18269');
    await new Promise((r) => setTimeout(r, 20));

    // Start delayed submission POST while collectEnabled=false
    const delayedPromise = win.fetch('https://stepik.org/api/submissions?delayed=1', { method: 'POST' });
    // Now turn collectEnabled=true BEFORE response resolves!
    win.dispatchEvent(new win.MessageEvent('message', {
        source: win,
        origin: 'https://stepik.org',
        data: { type: Probe.CONTROL_EVENT, v: 1, enabled: true, collectEnabled: true, generation: 2 },
    }));
    releaseDelayedPost();
    await delayedPromise;
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(posted.filter((p) => p.msg.type === Probe.API_EVENT && p.msg.resource === 'submissions').length, 0, 'delayed POST started under collect=false MUST NOT emit');

    // Re-seed step/attempt under gen 2, then verify wrong/unbound GET submission is dropped in MAIN!
    await win.fetch('https://stepik.org/api/steps/18269');
    await win.fetch('https://stepik.org/api/attempts?step=18269');
    await new Promise((r) => setTimeout(r, 20));
    await win.fetch('https://stepik.org/api/submissions?attempt=5001');
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(posted.filter((p) => p.msg.type === Probe.API_EVENT && p.msg.resource === 'submissions').length, 0, 'wrong/unbound GET submission dropped in MAIN');

    // Valid bound POST under gen 2 succeeds with minimal projection
    await win.fetch('https://stepik.org/api/submissions', { method: 'POST' });
    await new Promise((r) => setTimeout(r, 20));
    const subEvents = posted.filter((p) => p.msg.type === Probe.API_EVENT && p.msg.resource === 'submissions');
    assert.equal(subEvents.length, 1);
    assert.equal(subEvents[0].msg.items[0].id, 777);
    assert.equal(subEvents[0].msg.items[0].hint, undefined);

    // P2: Streaming fetch > 512 KiB cancels reader immediately
    await win.fetch('https://stepik.org/api/steps/18269?oversize=1');
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(streamCancelled, true, 'oversize streaming fetch clone cancelled reader');

    // P2: Missing Content-Type & application/problem+json (+json suffix) both rejected!
    assert.equal(Probe.isJsonContentType('application/json'), true);
    assert.equal(Probe.isJsonContentType('application/json; charset=utf-8'), true);
    assert.equal(Probe.isJsonContentType('application/problem+json'), false, '+json suffix MUST be rejected');
    assert.equal(Probe.isJsonContentType(null), false);
    const beforeNoCt = posted.length;
    await win.fetch('https://stepik.org/api/steps/18269?noct=1');
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(posted.length, beforeNoCt, 'response missing application/json Content-Type rejected');

    // P1-C: MAIN drops eligibleAttempts & boundSubmissions when attempt becomes completed OR 2nd active arrives!
    const mainSteps = new Map();
    const mainStepAttempts = new Map();
    const mainEligAtt = new Map();
    const mainBound = new Map();
    const routeCtx = { lessonId: 9171, position: 2, key: '9171:2' };
    Probe.projectResource('steps', { steps: [{ id: 18269, lesson: 9171, position: 2, worth: 1, variation: 1, block: { name: 'choice' } }] }, { route: routeCtx, eligibleSteps: mainSteps });
    Probe.projectResource('attempts', { attempts: [{ id: 5001, step: 18269, status: 'active', dataset: { is_multiple_choice: false, options: ['pink', 'blue'] } }] }, { route: routeCtx, eligibleSteps: mainSteps, stepAttempts: mainStepAttempts, eligibleAttempts: mainEligAtt, boundSubmissions: mainBound });
    assert.equal(mainEligAtt.has(5001), true);
    // Bind an evaluation POST
    Probe.projectResource('submissions', { submissions: [{ id: 601, attempt: 5001, status: 'evaluation', score: null, reply: { choices: [false, true] } }] }, { route: routeCtx, method: 'POST', generation: 1, eligibleAttempts: mainEligAtt, boundSubmissions: mainBound });
    assert.equal(mainBound.has(601), true);
    // Transition 5001 to completed -> MUST clear eligibleAttempts & boundSubmissions!
    Probe.projectResource('attempts', { attempts: [{ id: 5001, step: 18269, status: 'completed', dataset: { is_multiple_choice: false, options: ['pink', 'blue'] } }] }, { route: routeCtx, eligibleSteps: mainSteps, stepAttempts: mainStepAttempts, eligibleAttempts: mainEligAtt, boundSubmissions: mainBound });
    assert.equal(mainEligAtt.has(5001), false, 'completed attempt evicted from MAIN eligibleAttempts');
    assert.equal(mainBound.has(601), false, 'completed attempt invalidated MAIN boundSubmissions');
    // Subsequent GET correct for 601 MUST be dropped in MAIN!
    assert.equal(Probe.projectResource('submissions', { submissions: [{ id: 601, attempt: 5001, status: 'correct', score: 1, time: '2026-12-19T12:00:00Z', reply: null }] }, { route: routeCtx, method: 'GET', generation: 1, eligibleAttempts: mainEligAtt, boundSubmissions: mainBound }), null);
    // Two active attempts for same step -> BOTH evicted!
    Probe.projectResource('attempts', { attempts: [{ id: 5002, step: 18269, status: 'active', dataset: { is_multiple_choice: false, options: ['pink', 'blue'] } }] }, { route: routeCtx, eligibleSteps: mainSteps, stepAttempts: mainStepAttempts, eligibleAttempts: mainEligAtt, boundSubmissions: mainBound });
    assert.equal(mainEligAtt.has(5002), true);
    Probe.projectResource('attempts', { attempts: [{ id: 5003, step: 18269, status: 'active', dataset: { is_multiple_choice: false, options: ['pink', 'blue'] } }] }, { route: routeCtx, eligibleSteps: mainSteps, stepAttempts: mainStepAttempts, eligibleAttempts: mainEligAtt, boundSubmissions: mainBound });
    assert.equal(mainEligAtt.size, 0, '2 active attempts for same step evicted ALL eligibleAttempts in MAIN');

    // P0-2: Block-strict reply projection never accepts reply.text for non-string blocks
    assert.equal(Probe.projectReplyForBlock('choice', { text: 'short text' }), null);
    assert.equal(Probe.projectReplyForBlock('code', { text: 'short text' }), null);
    assert.deepEqual(Probe.projectReplyForBlock('string', { text: 'Paris' }), { text: 'Paris' });

    // P2: XHR same-path query redirect rejection & application/problem+json rejection
    const xhrDom = new JSDOM('<!doctype html><html><body></body></html>', {
        url: 'https://stepik.org/lesson/9171/step/2?unit=1716',
    });
    const xWin = xhrDom.window;
    const xPosted = [];
    xWin.postMessage = (m) => xPosted.push(m);
    class MockXHR {
        constructor() { this._listeners = []; this.responseType = ''; this.status = 200; this.responseText = ''; this.responseURL = ''; this._ct = 'application/json'; }
        open() {}
        addEventListener(type, fn) { if (type === 'loadend') this._listeners.push(fn); }
        getResponseHeader(name) { return name.toLowerCase() === 'content-type' ? this._ct : null; }
        send() { this._listeners.forEach((fn) => fn.call(this)); }
    }
    xWin.XMLHttpRequest = MockXHR;
    const xHandle = Probe.installStepikNetworkProbe(xWin);
    xWin.dispatchEvent(new xWin.MessageEvent('message', {
        source: xWin,
        origin: 'https://stepik.org',
        data: { type: Probe.CONTROL_EVENT, v: 1, enabled: true, collectEnabled: false, generation: 1 },
    }));
    // Same-path query redirect (/api/lessons?a=1 -> /api/lessons?b=2) MUST be rejected!
    const samePathRedirectXhr = new xWin.XMLHttpRequest();
    samePathRedirectXhr.open('GET', 'https://stepik.org/api/lessons?a=1');
    samePathRedirectXhr.responseURL = 'https://stepik.org/api/lessons?b=2';
    samePathRedirectXhr.responseText = JSON.stringify({ lessons: [{ id: 9171, steps: [18269] }] });
    samePathRedirectXhr.send();

    const problemJsonXhr = new xWin.XMLHttpRequest();
    problemJsonXhr.open('GET', 'https://stepik.org/api/steps/18269');
    problemJsonXhr.responseURL = 'https://stepik.org/api/steps/18269';
    problemJsonXhr._ct = 'application/problem+json';
    problemJsonXhr.responseText = JSON.stringify({ steps: [{ id: 18269, lesson: 9171, position: 2, worth: 1, variation: 1, block: { name: 'choice' } }] });
    problemJsonXhr.send();
    assert.equal(xPosted.filter((m) => m.type === Probe.API_EVENT).length, 0, 'same-path XHR redirect and application/problem+json both rejected');

    xHandle.dispose();
    xhrDom.window.close();
    handle.dispose();
    dom.window.close();
});

test('v3.5.0 Stepik #6: lms_v3_worker_bridge enforces affirmative technical consent, tab.url origin/route check, credential-change abort, and partitioned v3 cache (P0-1, P1-1, P1-3)', async () => {
    const store = {
        [SettingsFacade.STORAGE_KEY]: {
            meta: { connectionRevision: 1 },
            onboarding: { privacyAccepted: true, allowTechnicalDataCollection: true },
            platforms: { moodle: { enabled: true } }, // Upgraded profile without Stepik settings
            moodle: { collectEnabled: true, providerMode: 'auto' },
            backend: { openedu: { apiBaseUrl: 'https://paramext.ruka.me/api', apiToken: 'TOK-1' } },
        },
    };
    const connectListeners = [];
    const changeListeners = [];
    const mockChrome = {
        runtime: {
            id: 'ext-id',
            onConnect: { addListener: (fn) => connectListeners.push(fn), removeListener: () => {} },
        },
        storage: {
            local: { get: async (k) => ({ [k]: store[k] }) },
            onChanged: { addListener: (fn) => changeListeners.push(fn), removeListener: () => {} },
        },
    };

    const fetched = [];
    let abortedSlow = false;
    const unregister = Bridge.registerLmsV3WorkerPort({
        chrome: mockChrome,
        trustedOrigin: 'https://paramext.ruka.me',
        fetch: async (url, init) => {
            fetched.push({ url, init });
            if (init.body && init.body.includes('slow-abort')) {
                await new Promise((_resolve, reject) => {
                    init.signal.addEventListener('abort', () => {
                        abortedSlow = true;
                        reject(new Error('aborted'));
                    }, { once: true });
                });
            }
            return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ results: [] }) };
        },
    });

    function openPort(senderUrl, tabUrl = senderUrl) {
        const msgListeners = [];
        const discListeners = [];
        const received = [];
        let disconnected = false;
        const port = {
            name: 'moodush.lms.v3',
            sender: {
                id: 'ext-id',
                tab: { id: 1, ...(tabUrl !== null ? { url: tabUrl } : {}) },
                frameId: 0,
                url: senderUrl,
                origin: new URL(senderUrl).origin,
            },
            postMessage: (m) => received.push(m),
            disconnect: () => { disconnected = true; discListeners.forEach((fn) => fn()); },
            get disconnected() { return disconnected; },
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

    // 1. P1-3: Mismatched sender.tab.url disconnects immediately; missing tab.url or non-lesson route on Stepik rejected with 403!
    const badTabPort = openPort('https://stepik.org/lesson/9171/step/2', 'https://evil.example/page');
    assert.equal(badTabPort.disconnected, true, 'sender.tab.url origin mismatch disconnects immediately');

    const catalogStepikPort = openPort('https://stepik.org/catalog', 'https://stepik.org/catalog');
    const catalogDenied = await call(catalogStepikPort, 1, 'query', {
        scope: Fixtures.metadata.scope,
        client: { extensionVersion: '3.5.0', parserVersion: '1.0.0', profileVersion: 'stepik.1' },
        items: [],
    });
    assert.equal(catalogDenied.ok, false);
    assert.equal(catalogDenied.status, 403);

    const noTabUrlStepikPort = openPort('https://stepik.org/lesson/9171/step/2', null);
    const noTabUrlDenied = await call(noTabUrlStepikPort, 1, 'query', {
        scope: Fixtures.metadata.scope,
        client: { extensionVersion: '3.5.0', parserVersion: '1.0.0', profileVersion: 'stepik.1' },
        items: [],
    });
    assert.equal(noTabUrlDenied.ok, false);
    assert.equal(noTabUrlDenied.status, 403);

    // 2. P1-B: SPA pushState from /catalog -> /lesson/9171/step/2 leaves sender.url=/catalog while tab.url=/lesson/9171/step/2 -> MUST succeed!
    const spaStepikPort = openPort('https://stepik.org/catalog', 'https://stepik.org/lesson/9171/step/2?unit=1716');
    const spaRes = await call(spaStepikPort, 1, 'query', {
        scope: Fixtures.metadata.scope,
        client: { extensionVersion: '3.5.0', parserVersion: '1.0.0', profileVersion: 'stepik.1' },
        items: [],
    });
    assert.equal(spaRes.ok, true, 'SPA pushState from /catalog to lesson allowed when tab.url is lesson route');

    // 3. Valid Stepik lesson port succeeds
    const stepikPort = openPort('https://stepik.org/lesson/9171/step/2?unit=1716');
    const qRes = await call(stepikPort, 1, 'query', {
        scope: Fixtures.metadata.scope,
        client: { extensionVersion: '3.5.0', parserVersion: '1.0.0', profileVersion: 'stepik.1' },
        items: [],
    });
    assert.equal(qRes.ok, true);

    const profile = store[SettingsFacade.STORAGE_KEY];
    const payload = { scope: Fixtures.metadata.scope, items: [] };
    assert.equal((await call(stepikPort, 10, 'attempts', payload)).ok, true);
    assert.deepEqual(fetched.map(({ url }) => new URL(url).pathname),
        ['/api/v3/lms/query', '/api/v3/lms/query', '/api/v3/lms/attempts']);

    let id = 11;
    for (const denied of [
        { platforms: { stepik: { enabled: false } } },
        { stepik: { enabled: false } },
        { stepik: { collectEnabled: false } },
        { onboarding: { allowTechnicalDataCollection: true } },
        { onboarding: { privacyAccepted: true } },
        { onboarding: { privacyAccepted: true, allowTechnicalDataCollection: false } },
        { onboarding: { privacyAccepted: false, allowTechnicalDataCollection: true } },
    ]) {
        store[SettingsFacade.STORAGE_KEY] = { ...profile, ...denied };
        for (const op of ['query', 'attempts', 'apply_events', 'unknown_tasks']) {
            const result = await call(stepikPort, id++, op, payload);
            assert.equal(result.code, 'disabled', op);
        }
        assert.equal(fetched.length, 3, 'no network traffic when either toggle or consent is off');
    }
    store[SettingsFacade.STORAGE_KEY] = profile;

    // 3. P0-1: Missing allowTechnicalDataCollection in storage MUST deny Stepik (affirmative consent!)
    delete store[SettingsFacade.STORAGE_KEY].onboarding.allowTechnicalDataCollection;
    const missingTech = await call(stepikPort, 2, 'query', {
        scope: Fixtures.metadata.scope,
        client: { extensionVersion: '3.5.0', parserVersion: '1.0.0', profileVersion: 'stepik.1' },
        items: [],
    });
    assert.equal(missingTech.ok, false);
    assert.equal(missingTech.code, 'disabled');
    store[SettingsFacade.STORAGE_KEY].onboarding.allowTechnicalDataCollection = true;

    // 4. P1-1: Replacing apiToken / connectionRevision aborts in-flight request immediately!
    const oldSnap = JSON.parse(JSON.stringify(store[SettingsFacade.STORAGE_KEY]));
    stepikPort.send({
        id: 3,
        op: 'query',
        payload: {
            scope: Fixtures.metadata.scope,
            client: { extensionVersion: '3.5.0', parserVersion: '1.0.0', profileVersion: 'stepik.1' },
            items: [{ marker: 'slow-abort' }],
        },
    });
    await new Promise((r) => setTimeout(r, 20));
    store[SettingsFacade.STORAGE_KEY].backend.openedu.apiToken = 'TOK-2';
    store[SettingsFacade.STORAGE_KEY].meta.connectionRevision = 2;
    changeListeners.forEach((fn) => fn({
        [SettingsFacade.STORAGE_KEY]: { oldValue: oldSnap, newValue: store[SettingsFacade.STORAGE_KEY] },
    }, 'local'));
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(abortedSlow, true, 'credential replacement aborted in-flight request');

    // 5. P1-1: Partitioned v3 client cache isolates Stepik revisions and never collides with Moodle keys!
    const cacheStore = { 'moodush.v3.sent_fingerprints': [['attempts:moodle_fp_1', Date.now()]] };
    const fakeStorage = {
        get: async (k) => ({ [k]: cacheStore[k] }),
        set: async (o) => Object.assign(cacheStore, o),
    };
    const mkClient = (partition) => LmsV3Client.createClient({
        storage: fakeStorage,
        cachePartition: partition,
        connect: () => {
            const listeners = [];
            return {
                onMessage: { addListener: (fn) => listeners.push(fn), removeListener: () => {} },
                onDisconnect: { addListener: () => {}, removeListener: () => {} },
                disconnect: () => {},
                postMessage: (m) => setTimeout(() => {
                    listeners.forEach((fn) => fn({
                        id: m.id,
                        ok: true,
                        status: 200,
                        data: { results: m.payload.items.map((it) => ({ ref: it.ref, status: 'accepted' })) },
                    }));
                }, 0),
            };
        },
    });
    const cRev1 = mkClient('stepik:rev_1');
    const rRev1 = await cRev1.send('attempts', { scope: Fixtures.metadata.scope, client: {}, items: [{ ref: 'step_1', attemptFingerprint: 'same_fp' }] });
    assert.equal(rRev1.length, 1);
    const cRev2 = mkClient('stepik:rev_2');
    const rRev2 = await cRev2.send('attempts', { scope: Fixtures.metadata.scope, client: {}, items: [{ ref: 'step_1', attemptFingerprint: 'same_fp' }] });
    assert.equal(rRev2.length, 1, 'different account revision partition is NOT suppressed by rev_1 cache');
    assert.ok(cacheStore['moodush.v3.sent_fingerprints'].some(([k]) => k === 'attempts:moodle_fp_1'), 'existing Moodle cache entry preserved');

    unregister();
});

test('v3.5.0 Stepik #7: Live Node -> Python contract test passes python/app/lms_v3_schemas.py & lms_v3_service.py for ALL 7 Stepik types (11 shapes) (P1-6)', async (t) => {
    const py = resolvePythonForContractTest();
    if (!py.bin) {
        if (py.required) {
            assert.fail(`Python with pydantic & idna is required (CI or MOODUSH_PYTHON=${py.explicit || ''}), but unavailable`);
        }
        t.skip('Local Python without pydantic/idna (set MOODUSH_PYTHON or run in CI venv)');
        return;
    }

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
            queryBatch: Parser.batch(Fixtures.metadata.scope, [qItem], { extensionVersion: '3.5.0' }),
            attemptBatch: Parser.batch(Fixtures.metadata.scope, [wireAttempt], { extensionVersion: '3.5.0' }),
            applyBatch: Parser.batch(Fixtures.metadata.scope, [applyEvt], { extensionVersion: '3.5.0' }),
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
    assert svc._diagnostic_version(qb.client.extensionVersion) == '3.5.0'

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

    const stdout = execFileSync(py.bin, ['-B', '-c', pyScript], {
        input: JSON.stringify(payloadCases),
        encoding: 'utf8',
    });
    const parsed = JSON.parse(stdout);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.count, 11);
    const step18269 = parsed.results.find((r) => r.name === 'choice_single_18269');
    assert.equal(step18269.questionKey, Fixtures.cases.choice_single_18269.expectedQuestionKey);
});

test('v3.5.0 Stepik #8: Round 4 micro-fixes (P1-A attempts->steps order, P1-C dataset-less 2nd active, P2-D strict schema keys)', () => {
    // P2-D: Extra unknown keys on dataset MUST be rejected by validateProjectedDataset and NEVER cached in store.attempts
    const bloatedStringDs = {
        kind: 'string',
        is_text_disabled: false,
        is_file_disabled: true,
        extra: 'x'.repeat(5000),
    };
    assert.equal(Parser.validateProjectedDataset(bloatedStringDs), false, 'string dataset with extra 5000-char field rejected');
    assert.equal(
        Parser.validateProjectedDataset({ kind: 'choice', is_multiple_choice: false, options: ['a'], extra: 'boom' }),
        false,
        'choice dataset with extra key rejected',
    );
    assert.equal(
        Parser.validateProjectedDataset({ kind: 'matching', pairs: [{ first: 'a', second: 'b', extra: 1 }] }),
        false,
        'matching pair with extra key rejected',
    );
    assert.equal(
        Parser.validateProjectedDataset({ kind: 'fill-blanks', components: [{ type: 'text', text: 'x', options: [], extra: 1 }] }),
        false,
        'fill-blanks component with extra key rejected',
    );
    const storeP2D = Parser.createMetadataStore();
    assert.equal(
        storeP2D.ingest('attempts', [{ id: 8888, step: 18256, status: 'active', dataset: bloatedStringDs }]),
        false,
        'store.ingest rejects dataset with extra unknown keys',
    );
    assert.equal(storeP2D.attempts.has(8888), false, 'extra field never cached in store.attempts');

    // P1-A: Arrival order independence: attempts BEFORE steps still reconciles eligibleAttempts and allows direct POST submission!
    const ctxReverse = {
        method: 'GET',
        generation: 1,
        route: { lessonId: 9171, position: 2 },
        eligibleSteps: new Map(),
        stepAttempts: new Map(),
        eligibleAttempts: new Map(),
        boundSubmissions: new Map(),
    };
    const attProj = Probe.projectResource(
        'attempts',
        {
            attempts: [{
                id: 5001,
                step: 18269,
                status: 'active',
                dataset: { is_multiple_choice: false, options: ['pink', 'blue', 'underground'] },
            }],
        },
        ctxReverse,
    );
    assert.equal(attProj.length, 1);
    assert.equal(ctxReverse.eligibleAttempts.has(5001), false, 'not eligible before steps arrives');
    const stepProj = Probe.projectResource(
        'steps',
        {
            steps: [{
                id: 18269,
                lesson: 9171,
                position: 2,
                variation: 1,
                variations_count: 1,
                worth: 1,
                block: { name: 'choice', text: '<p>What colour is the sky?</p>' },
            }],
        },
        ctxReverse,
    );
    assert.equal(stepProj.length, 1);
    assert.equal(ctxReverse.eligibleAttempts.has(5001), true, 'reconciled eligibleAttempts once steps arrived after attempts (P1-A)');
    const subProj = Probe.projectResource(
        'submissions',
        {
            submissions: [{
                id: 9101,
                attempt: 5001,
                status: 'correct',
                score: 1,
                time: '2026-12-19T12:10:00Z',
                reply: { choices: [false, true, false] },
            }],
        },
        { ...ctxReverse, method: 'POST' },
    );
    assert.equal(subProj.length, 1, 'direct POST submission projected after attempts->steps order');
    assert.deepEqual(subProj[0].reply, { choices: [false, true, false] });

    // P1-C: 2nd active attempt WITHOUT dataset forwards statusOnly record to ISOLATED and evicts eligibleAttempts in MAIN
    const secondNoDsProj = Probe.projectResource(
        'attempts',
        { attempts: [{ id: 5002, step: 18269, status: 'active' }] },
        ctxReverse,
    );
    assert.deepEqual(secondNoDsProj, [{ id: 5002, step: 18269, status: 'active', dataset: null, statusOnly: true }]);
    assert.equal(ctxReverse.eligibleAttempts.has(5001), false, '2nd dataset-less active evicted 5001 from eligibleAttempts');
    // Also verify explicit dataset: null is treated as dataset-less (NOT empty number/string dataset)
    const explicitNullDs = Probe.projectResource(
        'attempts',
        { attempts: [{ id: 5003, step: 18269, status: 'active', dataset: null }] },
        ctxReverse,
    );
    assert.deepEqual(explicitNullDs, [{ id: 5003, step: 18269, status: 'active', dataset: null, statusOnly: true }]);

    // ISOLATED store: ingesting 2nd active attempt with statusOnly:true makes resolveActiveAttempt return null!
    const storeP1C = Parser.createMetadataStore();
    storeP1C.ingest('attempts', attProj);
    assert.equal(Parser.resolveActiveAttempt(18269, storeP1C)?.id, 5001);
    assert.equal(storeP1C.ingest('attempts', secondNoDsProj), true);
    assert.equal(Parser.resolveActiveAttempt(18269, storeP1C), null, '2nd dataset-less active attempt invalidates unique active attempt');

    // Single active attempt with statusOnly:true (no dataset ever received) MUST also return null!
    const storeOnlyStatus = Parser.createMetadataStore();
    storeOnlyStatus.ingest('attempts', [{ id: 5002, step: 18269, status: 'active', dataset: null, statusOnly: true }]);
    assert.equal(Parser.resolveActiveAttempt(18269, storeOnlyStatus), null);
});
