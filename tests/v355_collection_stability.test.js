const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');
const parser = require('../js/adapters/moodle_v2_parser');
const submissions = require('../js/adapters/moodle_v2_summary');
const content = require('../js/adapters/moodle_v2_content');
const { compactAnswers } = require('../js/openedu_shared');
const base = 'https://campus.test/mod/quiz/';
const page = (html, path = 'attempt.php?attempt=42') => new JSDOM(
    '<body class="course-8 cmid-12" data-userid="123">' + html, { url: base + path }).window.document;
const choice = (name = 'q123:9_a') => `<div class="que multichoice"><div class="formulation">
<div class="qtext">Which colour?</div><span id="shared">Choose one</span><div class="answer">
<div class="r0"><input type="radio" name="${name}" id="a" aria-labelledby="shared"><label for="a">Blue</label></div>
<div class="r1"><input type="radio" name="${name}" id="b" aria-labelledby="shared"><label for="b">Green</label></div>
</div></div></div>`;
const settingsKey = 'paramExtPlatformSettingsV2';
function storage() {
    const data = { moodushConsentV1: { accepted: true }, [settingsKey]: {
        platforms: { moodle: { enabled: true } }, backend: { openedu: { hasToken: true } },
        moodle: { providerMode: 'moodush', insertHotkey: 'Alt+KeyS' },
    } };
    return { data, async get() { return structuredClone(data); }, async set(value) { Object.assign(data, structuredClone(value)); },
        async remove(key) { delete data[key]; } };
}
const pending = local => Object.entries(local.data).filter(([k]) => k.startsWith('moodush.pending.')).map(([, d]) => d);

test('Moodle shared ARIA recovers local labels and fallback references distinguish pages', async () => {
    const [q] = await parser.parseQuestions(page(choice()));
    assert.deepEqual(q.question.options, ['Blue', 'Green']);
    assert.equal(q.ref, 's9');
    const refs = new Set();
    const d = page(choice('custom'));
    for (let i = 0; i < 100; i++) {
        d.defaultView.history.replaceState({}, '', '?attempt=42&page=' + i);
        const [item] = await parser.parseQuestions(d);
        refs.add(item.ref);
    }
    assert.equal(refs.size, 100);
});

test('Moodle records during a blocked query and survives quota, hotkey collision and theme changes', async () => {
    const local = storage(), doc = page(choice()), win = doc.defaultView;
    const set = local.set;
    let writes = 0, calls = 0, hidden = false, theme, change;
    local.set = async data => {
        if (data['moodush.v3.moodle.drafts']) {
            writes++;
            throw new DOMException('quota', 'QuotaExceededError');
        }
        await set(data);
    };
    const deferred = () => { let resolve; return { promise: new Promise(r => { resolve = r; }), resolve }; };
    const started = deferred(), query = deferred();
    const running = content.start({ document: doc,
        chrome: { storage: { local, onChanged: { addListener(fn) { change = fn; }, removeListener() {} } } },
        facade: { hotkeyMatches: (e, k) => k === 'Alt+' + e.code && e.altKey },
        createClient: () => ({ dispose() {}, send(op) {
            assert.equal(op, 'query');
            calls++;
            started.resolve();
            return query.promise;
        } }),
        createUI: () => ({ setQuestions() {}, setState() {}, mountInlineTrigger() {}, destroy() {}, isHidden: () => hidden,
            setHidden(value) { hidden = value; }, setTheme(value) { theme = value; } }),
    });
    await started.promise;
    doc.querySelector('#b').click();
    assert.equal(pending(local)[0].slots.s9.selected, 'Green');
    assert.equal(writes, 2);
    query.resolve([]);
    const controller = await running;
    doc.body.dispatchEvent(new win.KeyboardEvent('keydown', { bubbles: true, altKey: true, code: 'KeyS' }));
    assert.equal(hidden, true);
    local.data[settingsKey].ui = { theme: 'dark', lastTab: 'stepik' };
    await change({ [settingsKey]: { newValue: local.data[settingsKey] } }, 'local');
    assert.equal(theme, 'dark');
    assert.equal(hidden, true);
    assert.equal(calls, 1);
    controller.dispose();
    win.close();
});

test('SyncShare parallel slots survive and only matching finished status releases them without summary', async () => {
    const opts = { providerMode: 'syncshare', enabled: true, connected: true, collectEnabled: true };
    const local = storage(), signal = new AbortController().signal;
    const docs = [page(choice()), page(choice('q123:10_a'))];
    const recorders = await Promise.all(docs.map(d => submissions.recorder(d, local, 1, opts,
        parser.extractScope(d.URL, d), 'opaque', signal)));
    for (const [i, d] of docs.entries()) {
        d.querySelector('#a').checked = true;
        recorders[i](await parser.parseQuestions(d));
    }
    assert.equal(pending(local).length, 2);
    const sent = [];
    const client = { supportsSelectionStats: true, async send(op, payload) {
        if (op === 'rules') return [];
        sent.push(...payload.items);
        return payload.items.map(({ ref }) => ({ ref, status: 'duplicate' }));
    } };
    const status = '<table class="quizreviewsummary"><tr><td>Завершено</td></tr></table>';
    for (const id of [43, 42]) {
        await submissions.processPage(page(status, 'review.php?attempt=' + id), local, 1, opts, 'review', client, signal);
        assert.equal(sent.length, id === 42 ? 2 : 0);
    }
    assert.equal(pending(local).length, 0);
});

test('Moodle isolates 422 and retries only busy, never acknowledging quarantined items', async () => {
    const calls = [];
    const results = await submissions.deliver(async items => {
        const ids = items.map(i => i.ref);
        calls.push(ids);
        if (ids.includes('bad')) throw Object.assign(new Error(), { status: 422 });
        return ids.map(ref => ({ ref, status: ref === 'hold' ? 'quarantined' :
            ref === 'busy' && ids.length > 1 ? 'busy' : 'accepted' }));
    }, ['ok', 'bad', 'busy', 'hold'].map(ref => ({ ref })), new AbortController().signal);
    assert.deepEqual(results.map(r => r.ref), ['ok', 'busy']);
    assert.deepEqual(calls.at(-1), ['busy']);
});

test('OpenEdu retains equal answers in different slots and drag positions', () => {
    const options = ['left', 'right'].map(answerKey => ({ answerKey, answerText: 'Да', selected: true }));
    assert.deepEqual(compactAnswers([...options, ...options], true), options);
    assert.equal(compactAnswers([1, 2].map(position => ({ ...options[0], position })), true).length, 2);
});

test('OpenEdu problem_check fetch and XHR expose only a completion signal on the same origin', async () => {
    const { window: w } = new JSDOM('', { url: 'https://courses.openedu.ru/', runScripts: 'outside-only' });
    const url = w.location.origin + '/courses/x/xblock/block-v1:Org+C+S+type@problem+block@abc/handler/xmodule_handler/problem_check?secret=1';
    const messages = [];
    w.postMessage = (data, origin) => messages.push([JSON.parse(JSON.stringify(data)), origin]);
    w.fetch = async () => ({ url, status: 200, clone() { assert.fail('must not inspect response'); } });
    w.XMLHttpRequest = class extends w.EventTarget {
        open() {}
        send() { this.status = 200; this.dispatchEvent(new w.Event('load')); }
    };
    w.eval(fs.readFileSync(require.resolve('../js/openedu_network_probe'), 'utf8'));
    await w.fetch(url);
    assert.equal(messages.length, 0);
    w.dispatchEvent(new w.MessageEvent('message', { source: w, origin: w.location.origin,
        data: { type: 'PARAMEXT_OPENEDU_PROBE_CONTROL', enabled: true } }));
    await w.fetch(url);
    const xhr = new w.XMLHttpRequest();
    xhr.open('POST', url);
    xhr.send();
    const expected = [{ type: 'PARAMEXT_OPENEDU_PROBLEM_CHECK', blockId: 'abc', status: 200 }, w.location.origin];
    assert.deepEqual(messages, [expected, expected]);
    w.close();
});

test('OpenEdu Enter snapshots the choice, rejects forged checks and detaches monitors on disable', async () => {
    const { window: w } = new JSDOM('<div class="problems-wrapper" data-problem-id="abc"><input></div>', {
        url: 'https://courses.openedu.ru/xblock/task?token=secret#hash', runScripts: 'outside-only',
    });
    try {
        w.ParamExtSettings = {};
        w.chrome = { runtime: {} };
        const code = fs.readFileSync(require.resolve('../js/openedu_content'), 'utf8');
        w.eval(code.replace('    boot();', `
            dataConsent = true;
            settings = { platforms: { openedu: { enabled: true } }, backend: { openedu: { apiToken: 'test' } } };
            const input = document.querySelector('input');
            window.sent = [];
            cycleInFlight = true;
            parseQuestions = () => [{ root: input.parentNode, questionKey: 'q',
                course: { courseId: 'c', chapterId: 'ch', sequentialId: 's', verticalId: 'v' },
                options: [{ selected: true, answerText: input.value, answerKey: 'a' }] }];
            pushAttemptSnapshot = async (questions, context) => {
                window.sent.push([questions[0].options[0].answerText, context.fullUrl]);
                return { ok: true };
            };
            installPageMonitors();
            window.disable = deactivateOpeneduRuntime;
        `));
        const input = w.document.querySelector('input');
        const enter = () => input.dispatchEvent(new w.KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }));
        const check = (origin, source) => w.dispatchEvent(new w.MessageEvent('message', {
            source, origin, data: { type: 'PARAMEXT_OPENEDU_PROBLEM_CHECK', blockId: 'abc', status: 200 },
        }));
        input.value = 'first';
        enter();
        input.value = 'second';
        check('https://courses.openedu.ru.example.com', w);
        check('http://courses.openedu.ru', w);
        check(w.location.origin, {});
        assert.equal(w.sent.length, 0);
        check(w.location.origin, w);
        assert.deepEqual(JSON.parse(JSON.stringify(w.sent)), [['first', 'https://courses.openedu.ru/xblock/task']]);
        w.disable();
        enter();
        check(w.location.origin, w);
        assert.equal(w.sent.length, 1);
    } finally { w.close(); }
});

test('exhausted unknown tasks release capacity and schedule a fresh batch', async () => {
    const { window: w } = new JSDOM('', { url: 'https://courses.openedu.ru/', runScripts: 'outside-only' });
    try {
        const timers = [], calls = [];
        w.setTimeout = cb => timers.push(cb);
        w.ParamExtOpeneduRules = { get: () => ({ flags: {} }), request: async request => {
            calls.push(JSON.parse(request.body).items);
            return { status: 500 };
        } };
        w.eval(fs.readFileSync(require.resolve('../js/openedu_unknown_capture'), 'utf8'));
        const api = w.ParamExtOpeneduUnknownCapture, config = { apiBaseUrl: 'https://api.test' };
        const run = async () => { timers.shift()(); await new Promise(resolve => setImmediate(resolve)); };
        for (let i = 0; i < 20; i++) api.enqueue('unknown-tasks', { structureHash: String(i) }, config);
        await run();
        await run();
        assert.equal(timers.length, 0);
        api.enqueue('unknown-tasks', { structureHash: 'new' }, config);
        await run();
        assert.deepEqual(calls.map(items => items.length), [20, 20, 1]);
        assert.equal(w.sessionStorage.length, 0);
    } finally { w.close(); }
});

test('Moodle records only changed ordering and reads live ddmatch chips and hidden inputs', async () => {
    const { types, markup } = require('./fixtures/moodle_qtypes');
    const doc = page(markup(types.indexOf('ordering'), false, false) + markup(types.indexOf('ddmatch'), true, false));
    const local = storage();
    const record = await submissions.recorder(doc, local, 1, { enabled: true, connected: true, collectEnabled: true },
        parser.extractScope(doc.URL, doc), 'opaque', new AbortController().signal);
    const questions = await parser.parseQuestions(doc);
    record(questions);
    assert.equal(pending(local).length, 1);
    const list = doc.querySelector('.sortablelist');
    list.prepend(list.lastElementChild);
    doc.querySelector('.matchdrag').textContent = 'Blue';
    doc.querySelector('.ddmatch-table input').value = '2';
    record(questions);
    const slots = Object.assign({}, ...pending(local).map(d => d.slots));
    assert.deepEqual(slots[questions[0].ref].selected, ['Blue', 'Red']);
    assert.deepEqual(slots[questions[1].ref].selected, { s1: 'Blue', s2: 'Red' });
});

test('Stepik prefetch never authorizes a submission until the matching lesson position is active', () => {
    const probe = require('../js/adapters/stepik_network_probe');
    const ctx = { route: { lessonId: 7, position: 1 }, generation: 1, method: 'GET',
        eligibleSteps: new Map(), stepAttempts: new Map(), eligibleAttempts: new Map(), boundSubmissions: new Map() };
    probe.projectResource('steps', { steps: [{ id: 8, lesson: 7, position: 2, worth: 1, variation: 1,
        block: { name: 'choice' } }] }, ctx);
    probe.projectResource('attempts', { attempts: [{ id: 9, step: 8, status: 'active',
        dataset: { is_multiple_choice: false, options: ['A', 'B'] } }] }, ctx);
    const body = { submissions: [{ id: 10, attempt: 9, status: 'evaluation', reply: { choices: [true, false] } }] };
    ctx.method = 'POST';
    assert.equal(probe.projectResource('submissions', body, ctx), null);
    ctx.route.position = 2;
    assert.equal(probe.projectResource('submissions', body, ctx)[0].id, 10);
    ctx.method = 'GET';
    ctx.generation++;
    assert.equal(probe.projectResource('submissions', body, ctx), null);
});
