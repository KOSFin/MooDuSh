'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');
const { markup } = require('./fixtures/moodle_qtypes');
const policy = require('../js/core/moodle_auto_policy');
const parser = require('../js/adapters/moodle_v2_parser');
const gate = require('../js/adapters/moodle_legacy_gate');
const content = require('../js/adapters/moodle_v2_content');
const submissions = require('../js/adapters/moodle_v2_summary');
const { createMoodushStickUI } = require('../js/ui/moodush_stick_ui');
const { createClient } = require('../js/core/lms_v3_client');
const read = file => fs.readFileSync(file, 'utf8');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const key = 'paramExtPlatformSettingsV2';
const doc = (body, stage = 'attempt', id = '11') => new JSDOM(
    '<!doctype html><body class="course-42 cmid-731" data-userid="12">' + body,
    { url: 'https://campus.test/mod/quiz/' + stage + '.php?' +
        (stage === 'view' ? 'id=731' : 'attempt=' + id), runScripts: 'outside-only' }).window.document;
function storage(data = {}) {
    return { data, getKeys: async () => Object.keys(data),
        get: async keys => Object.fromEntries([keys].flat().map(k => [k, data[k]])),
        set: async patch => Object.assign(data, structuredClone(patch)),
        remove: async k => delete data[k] };
}
function event() {
    const handlers = new Set();
    return { addListener: fn => handlers.add(fn), removeListener: fn => handlers.delete(fn),
        emit: (...args) => [...handlers].forEach(fn => fn(...args)) };
}
const candidate = (answerKey, votes, status = 'unknown', verified = 0) =>
    ({ answerKey, data: answerKey, votes, status, verified, incorrect: 0, conflicts: 0 });
const choose = (rows, extra = {}, settings) => policy.decideMoodleAutoAnswer({
    source: 'legacy', candidates: rows, totalVotes: rows.reduce((n, r) => n + r.votes, 0),
    distributionComplete: true, ...extra,
}, settings);
for (const [votes, reason] of [[[4], 'low_votes'], [[5, 2], 'popularity'], [[6, 5], 'close_spread'],
    [[7, 3], 'popularity'], [[8, 3, 2], 'low_share'], [[5, 3], 'close_spread'], [[5, 5], 'close_spread']]) {
    test('policy ' + votes.join('-'), () => {
        const result = choose(votes.map((n, i) => candidate(String(i), n)));
        assert.equal(result.reason, reason);
        assert.equal(result.metrics.top2Votes, votes[1] || 0);
        assert.equal(result.action, reason === 'popularity' ? 'apply' : 'manual');
    });
}
test('negative denominator, canonical conflicts, locks, incomplete distributions and V2 minimum', () => {
    const result = choose([candidate('X', 20, 'incorrect'), candidate('A', 6), candidate('B', 1)]);
    assert.equal(result.action, 'manual');
    assert.equal(result.metrics.totalVotes, 27);
    assert.equal(result.metrics.top2Votes, 20);
    const correct = candidate('A', 2, 'correct');
    assert.equal(choose([correct, candidate('B', 30)]).candidate.data, 'A');
    assert.equal(choose([correct, candidate('A', 0, 'correct')]).tier, 'verified');
    for (const other of [candidate('B', 1, 'correct'), candidate('A', 0, 'partial'), candidate('A', 0, 'incorrect')])
        assert.equal(choose([correct, other]).reason, 'conflict');
    assert.equal(choose([correct], { locked: true }).reason, 'locked');
    for (const extra of [{ distributionComplete: false }, { totalVotes: 99 }])
        assert.equal(choose([candidate('A', 8)], extra).reason, 'incomplete_distribution');
    assert.equal(choose([candidate('A', 8)], {}, { allowPopularity: false }).action, 'manual');
    for (const verified of [1, 2, 3]) for (const autoAllowed of [false, true])
        assert.equal(choose([{ ...correct, verified }, candidate('B', 30)], { source: 'moodush_v2', autoAllowed }).action,
            verified >= 2 && autoAllowed ? 'apply' : 'manual');
    assert.deepEqual(policy.normalizeAutoPolicySettings({ minVotes: 1, minDiff: 55, minPercent: 0 }),
        { allowPopularity: true, minVotes: 2, minDiff: 50, minPercent: 51 });
});

test('legacy update message is dismissible and reserved once per service version', async () => {
    const source = read('js/background.js');
    const config = source.slice(source.indexOf('c={title:', source.indexOf('child("UpdateMessage")')) + 2,
        source.indexOf(';t.default=class', source.indexOf('child("UpdateMessage")')));
    const method = source.slice(source.indexOf('async getUpdateMessage()'), source.indexOf('}},5107:'));
    for (const lang of ['ru', 'en']) {
        const locale = require('../_locales/' + lang + '/messages.json');
        const chrome = { storage: { local: storage() } };
        const service = Function('chrome', 'n', 'const c=' + config + ';return {' + method + '}')(
            chrome, { default: { i18n: { getMessage: k => locale[k.toLowerCase()]?.message || locale[k]?.message } } });
        const update = { updateRequired: true, latestVersion: 'A' };
        service.systemApi = { checkUpdate: async () => update };
        const [modal, repeated] = await Promise.all([service.getUpdateMessage(), service.getUpdateMessage()]);
        assert.equal(repeated, null);
        assert.match(modal.title, /^SyncShare:/);
        assert.ok(modal.keyboard && modal.headerClose && modal.backdrop === true);
        assert.equal(modal.buttons[0].text, lang === 'ru' ? 'Закрыть' : 'Close');
        assert.equal(modal.buttons[0].attr['data-dismiss'], 'modal');
        assert.equal(modal.buttons[0].tag, undefined);
        assert.equal(modal.buttons[1].tag, 'url');
        update.latestVersion = 'B';
        assert.ok(await service.getUpdateMessage());
    }
});
test('all four page registrations isolate legacy boot before any webpack entry point', async () => {
    for (const stage of ['attempt', 'review', 'view', 'summary']) {
        const scripts = require('../manifest.json').content_scripts.find(cs =>
            cs.include_globs?.includes('*mod/quiz/' + stage + '.php*')).js;
        assert.ok(scripts.indexOf('js/core/moodle_auto_policy.js') < scripts.indexOf('js/adapters/moodle_legacy_gate.js'));
        assert.ok(!scripts.some(s => /commons|quiz_(board|attempt|overview)/.test(s)));
        for (const opts of [{ enabled: false }, { providerMode: 'moodush' }]) {
            const loads = [];
            await gate.createGate(name => loads.push(name))(stage, doc(markup(0)), opts, new AbortController().signal);
            assert.deepEqual(loads, []);
        }
    }
});
function legacy(body, mode = 'autoInsert') {
    const d = doc('<div class="que" id="question-800-4">' + body + '</div>');
    const w = d.defaultView;
    const raw = { moodle: { mode } };
    const runtime = { onMessage: event(), sendMessage(msg, done) { done({ ok: true, active: false }); } };
    w.chrome = { storage: { local: storage({ [key]: raw }), onChanged: event() }, runtime };
    w.ParamExtSettings = { getSettings: async () => raw, hotkeyMatches: () => false };
    w.MoodushMoodleLegacyGate = gate;
    w.MoodushMoodleAutoPolicy = policy;
    w.MoodushMoodleSubmissions = submissions;
    w.eval(read('js/adapters/moodle_legacy_auto.js'));
    const question = { container: d.querySelector('.que'), autofillSupported: true };
    return { d, w, question, handle: solution => w.MoodushLegacyAuto.handleSolution(question, solution) };
}
test('legacy admission precedes queuing, manual menu preserved, exact select and comma grades', async () => {
    const { d, w, handle, question } = legacy('<select><option value="">?</option><option value="1">Blue</option></select>');
    const queue = w.ParamExtMoodleAutoInsert;
    for (const item of [{ data: 'Blue', correctness: 0, confidence: 0.01 }, { data: 'Blu', correctness: 2 },
        { data: 'Blue', correctness: 1 }, { data: 'Blue', correctness: -1, count: 100 }])
        await handle({ suggestions: [item] });
    await handle({ suggestionsLock: {}, suggestions: [{ data: 'Blue', correctness: 2 }] });
    assert.equal(queue.items.length, 0);
    await handle({ submissions: [{ data: 'Red', count: 7, correctness: 0 }, { data: 'Blue', count: 4, correctness: 2 }] });
    assert.equal(d.querySelector('select').value, '1');
    assert.ok([...global.__moodushAssistedQuestions].some(k => k.includes(question.container.id)));
    let clicked = false;
    w.MoodushLegacyAuto.manual(question.container, () => { clicked = true; });
    assert.equal(clicked, true);
    const bundle = read('js/quiz_attempt.js');
    assert.equal(bundle.match(/action:\(\)=>applyManual\(t.data\)/g).length, 4);
    assert.match(bundle, /t.count.toString/);
    assert.doesNotMatch(bundle, /Font Awesome Pro/);
    const parse = Function('e', 'return ' + bundle.match(/parseFloat\(e\[0\].*?\)\)/)[0]);
    assert.deepEqual(['0,50', '1,50'].map(v => parse([v])), [0.5, 1.5]);
    w.close();
});
test('legacy low votes and close spread block Next even with a prechecked checkbox', async () => {
    for (const counts of [[4], [6, 5]]) {
        const { d, w, handle } = legacy('<input type="checkbox" checked><button>Следующая страница</button>', 'autoSolve');
        let clicks = 0;
        d.querySelector('button').onclick = () => clicks++;
        await handle({ submissions: counts.map((count, i) => ({ data: String(i), count, correctness: -1 })),
            complete: true, totalVotes: counts.reduce((x, y) => x + y) });
        w.setTimeout = fn => { w.queueMicrotask(fn); return 1; };
        await w.eval(read('js/content_logic.js'));
        w.chrome.runtime.onMessage.emit({ type: 'START_AUTO_SOLVE' }, {}, () => {});
        await wait(10);
        assert.equal(clicks, 0);
        assert.match(d.querySelector('[data-moodush-manual]').textContent, /голосов|разброс/);
        w.close();
    }
});
test('review never fuses feedback lines or treats negative signals as full credit', async () => {
    const evidence = async html => parser.extractReviewEvidence((await parser.parseQuestions(doc(html, 'review')))[0]);
    const short = markup(2, true).replace('correct"', 'incorrect"').replace('1 / 1', '0 / 1')
        .replace('<div class="info">', '<div class="outcome"><div class="rightanswer">Правильный ответ: good<br>Explanation</div></div><div class="info">');
    assert.ok(!(await evidence(short)).some(e => e.kind === 'rightanswer'));
    for (const state of ['Partially correct', 'Частично правильный', 'Неверно'])
        assert.deepEqual(await evidence(markup(0, true).replace('class="info">', 'class="info"><div class="state">' + state + '</div>')), []);
    for (const [icon, answer] of [['<img alt="Incorrect">', 'York'], ['', 'New<br>York']]) {
        const html = '<div id="question-3-1" class="que multianswer partiallycorrect"><div class="formulation"><div class="qtext">City ' +
            '<span class="subquestion correct"><input type="text" value="a">' + icon + '</span>' +
            '<span class="subquestion"><input type="text" class="incorrect" value="b"><span class="feedbackspan">Correct answer: ' +
            answer + '</span></span></div></div></div>';
        assert.ok(!(await evidence(html)).some(e => e.kind === 'rightanswer'));
    }
});
test('ddwtos binds visible places across reversed hidden inputs', async () => {
    const make = async order => (await parser.parseQuestions(doc('<div class="que ddwtos" id="question-42-1"><div class="formulation">' +
        '<div class="qtext">Place <span class="drop place1 group1"></span> then <span class="drop place2 group1"></span></div>' +
        '<span class="draghome choice1 group1">Blue</span><span class="draghome choice2 group1">Red</span>' +
        order.map(n => '<input type="hidden" class="placeinput place' + n + ' group1" value="0">').join('') + '</div></div>')))[0];
    const q = await make([2, 1]);
    assert.equal(q.question.questionKey, (await make([1, 2])).question.questionKey);
    const result = await parser.applyMoodleAnswer(q, { p1: 'Blue', p2: 'Red' });
    assert.ok(result.undo);
    assert.equal(q.node.querySelector('input.place1').value, '1');
    assert.equal(q.node.querySelector('input.place2').value, '2');
});
async function mount(t, mode, opts = {}) {
    const d = doc(markup(0) + '<button name="next">Next page</button>', 'attempt', '55');
    const onMessage = event(), actions = [];
    const local = storage({ [key]: { moodle: { mode, providerMode: 'moodush', displayMode: 'sidebar',
        collectEnabled: true, ...opts.settings }, backend: { openedu: { hasToken: true } } } });
    const chrome = { storage: { local, onChanged: event() }, runtime: { onMessage,
        sendMessage: m => { actions.push(m.action); return { active: false }; } } };
    let ui, callbacks, clicks = 0;
    d.querySelector('button').onclick = () => clicks++;
    const instance = await content.start({ document: d, chrome,
        createClient: () => ({ supportsSelectionStats: true, dispose() {}, async send(op, data) {
            if (op !== 'query') return [];
            const [q] = data.items;
            const row = async (response, votes) => ({ answerKey: await parser.answerKey({ question: q }, response),
                response, votes, verified: 0, incorrect: 0, conflicts: 0 });
            const blue = await row('Blue', opts.votes ?? 7);
            const red = await row('Red', 0);
            return [{ ref: q.ref, matchedQuestionKey: q.questionKey, matchSource: 'exact',
                status: opts.verified ? 'hit' : 'miss', autoAllowed: opts.verified >= 2,
                answers: opts.verified ? [{ ...blue, verified: opts.verified }] : [],
                selectionStats: { questionKey: opts.badKey ? 'wrong' : q.questionKey, totalVotes: blue.votes,
                    complete: opts.complete !== false, items: [blue] },
                incorrectStats: [{ answerKey: red.answerKey, response: red.response, incorrect: 2 }] }];
        } }),
        createUI: options => { callbacks = options; ui = createMoodushStickUI(options); return ui; },
    });
    t.after(() => { instance.dispose(); d.defaultView.close(); });
    return { d, ui, callbacks, actions, local, onMessage, clicks: () => clicks };
}
test('V2 neutral and negative counts, fresh controls, bulk Undo, Alt+A and on-load', async t => {
    const { d, ui, callbacks, local } = await mount(t, 'wand');
    const shadow = ui.getShadowRoot();
    assert.match(shadow.textContent, /Выбрали 7 участников · правильность не проверена/);
    assert.match(shadow.textContent, /Отмечено неверным/);
    assert.match(shadow.querySelector('[data-source=selection] button').getAttribute('aria-label'), /Выбрать вариант из статистики/);
    assert.equal(shadow.querySelectorAll('[data-source=verified]').length, 0);
    const old = d.querySelector('.answer');
    old.replaceWith(old.cloneNode(true));
    const bulk = await callbacks.onApplyAll();
    assert.equal(bulk.appliedCount, 1);
    assert.ok(!old.querySelector('input').checked && d.querySelector('input').checked);
    const stored = Object.keys(local.data).find(k => k.startsWith('moodush.pending.'));
    assert.ok(local.data[stored].slots.s1.assisted);
    assert.equal(callbacks.onUndo(bulk), true);
    assert.equal(d.querySelector('input').checked, false);
    d.body.dispatchEvent(new d.defaultView.KeyboardEvent('keydown', { bubbles: true, altKey: true, code: 'KeyA' }));
    for (let i = 0; i < 50 && !d.querySelector('input').checked; i++) await wait(10);
    assert.ok(d.querySelector('input').checked);
    for (const [opts, applied] of [[{}, true], [{ verified: 2 }, true], [{ verified: 1 }, false],
        [{ complete: false }, false], [{ badKey: true }, false], [{ settings: { autoPolicy: { allowPopularity: false } } }, false]]) {
        const other = await mount(t, 'autoInsert', opts);
        assert.equal(other.d.querySelector('input').checked, applied, JSON.stringify(opts));
    }
});
test('V2 autoSolve stops at unresolved questions and keeps calm feedback', async t => {
    const m = await mount(t, 'autoSolve', { votes: 4 });
    m.onMessage.emit({ type: 'START_AUTO_SOLVE' }, {}, () => {});
    await wait(30);
    assert.ok(m.actions.includes('stop'));
    assert.equal(m.clicks(), 0);
    assert.match(m.d.querySelector('[data-moodush-inline-host]').shadowRoot.textContent, /Мало голосов: 4 из 5/);
});
test('capability is opt-in per client and cannot send unknown evidence to old servers', async () => {
    const sent = [];
    const port = { onMessage: event(), onDisconnect: event(), disconnect() {}, postMessage(m) {
        sent.push(m.op);
        port.onMessage.emit({ id: m.id, ok: true, data: { results: [] } });
    } };
    const client = createClient({ connect: () => port });
    const scope = { platform: 'moodle' };
    await client.send('rules', { scope });
    assert.equal(client.supportsSelectionStats, false);
    await client.send('attempts', { scope, items: [{ selectionOrigin: 'independent_submitted', evidence: [] }] });
    assert.deepEqual(sent, ['rules']);
    client.dispose();
});
for (const stage of ['review', 'view']) test('independent submission requires matching finished ' + stage, async () => {
    const local = storage(), signal = new AbortController().signal;
    const d = doc(markup(0, true, false) + markup(1, true, false) + markup(2, true, false) + markup(4, true, false));
    const opts = { connected: true, enabled: true, collectEnabled: true, providerMode: 'auto' };
    const scope = parser.extractScope(d.URL, d);
    const record = await submissions.recorder(d, local, 0, opts, scope, 'opaque', signal);
    const qs = await parser.parseQuestions(d);
    record(qs);
    submissions.mark(qs[1].node);
    d.querySelector('select').selectedIndex = 0;
    record(qs);
    const sent = [];
    const client = { supportsSelectionStats: false, send: async (op, payload) => {
        if (op === 'attempts') {
            sent.push(...payload.items);
            return payload.items.map(item => ({ ref: item.ref, status: 'accepted' }));
        }
        assert.equal(payload.capabilitiesOnly, true);
        return [];
    } };
    const check = (page, type) => submissions.processPage(page, local, 0, opts, type, client, signal,
        type === 'review' ? parser.extractScope(page.URL, page) : null);
    const summary = doc('<form action="processattempt.php"><input name="attempt" value="11">' +
        '<input name="finishattempt" value="1"></form>', 'summary');
    const finish = (status, id = '11') => doc((stage === 'review' ? markup(0, true) : '') +
        '<table class="quizattemptsummary"><tr><td>' + status + '</td><td><a href="review.php?attempt=' +
        id + '">Review</a></td></tr></table>', stage, id);
    await check(summary, 'summary');
    await check(finish('Finished'), stage);
    summary.querySelector('form').dispatchEvent(new summary.defaultView.Event('submit', { bubbles: true }));
    await check(finish('Finished'), stage);
    client.supportsSelectionStats = true;
    await check(finish('In progress'), stage);
    await check(finish('Finished', '22'), stage);
    assert.equal(sent.length, 0);
    await check(finish('Finished'), stage);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].ref, 's1');
    assert.equal(sent[0].selected, 'Blue');
    assert.equal(sent[0].selectionOrigin, 'independent_submitted');
    assert.equal(sent[0].attemptSubmitted, true);
    assert.deepEqual(sent[0].evidence, []);
    assert.deepEqual(await local.getKeys(), []);
});
test('MV3 popup light and dark main screen, wand and both auto modes', {
    skip: !process.env.MOODUSH_CHROMIUM, timeout: 60000,
}, async t => {
    const { chromium } = require('playwright');
    const root = process.cwd();
    const context = await chromium.launchPersistentContext('', {
        executablePath: process.env.MOODUSH_CHROMIUM, headless: true, viewport: { width: 380, height: 600 },
        args: ['--disable-extensions-except=' + root, '--load-extension=' + root, '--no-proxy-server',
            '--host-resolver-rules=MAP * ~NOTFOUND'],
    });
    t.after(() => context.close());
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
    const page = await context.newPage();
    const screenshot = async name => {
        if (process.env.MOODUSH_SCREENSHOTS)
            await page.screenshot({ path: process.env.MOODUSH_SCREENSHOTS + '/' + name + '.png', fullPage: true });
    };
    for (const theme of ['light', 'dark']) {
        await worker.evaluate(async theme => chrome.storage.local.set({ paramExtPlatformSettingsV2: {
            ui: { theme }, onboarding: { completed: true, privacyAccepted: true },
            moodle: { providerMode: 'moodush', mode: 'wand' },
            backend: { openedu: { apiToken: 'fixture', apiBaseUrl: 'https://paramext.ruka.me/api' } },
        } }), theme);
        await page.goto(new URL('/html/popup/popup_new.html', worker.url()).href);
        await page.locator('#moodleGearBtn').waitFor();
        assert.equal(await page.locator('html').getAttribute('data-resolved-theme'), theme);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
            document.documentElement.scrollHeight <= innerHeight));
        await screenshot(theme + '-main');
        await page.click('#moodleGearBtn');
        assert.equal(await page.locator('#minVotes').isVisible(), false);
        await screenshot(theme + '-wand');
        for (const mode of ['autoInsert', 'autoSolve']) {
            await page.selectOption('#moodleMode', mode);
            await page.locator('#minVotes').waitFor();
            const rects = await page.locator('#moodleThresholds input').evaluateAll(nodes =>
                nodes.map(el => el.getBoundingClientRect().toJSON()));
            assert.equal(rects.length, 3);
            assert.ok(rects.every(r => r.y === rects[0].y && Math.abs(r.width - rects[0].width) < 1 && r.right <= 380));
            await screenshot(theme + '-' + mode);
        }
        await page.click('#allowPopularity');
        await page.locator('#minVotes').waitFor({ state: 'hidden' });
    }
});

test('worker relays capabilities, refreshes the public rules probe, and closes the gate on downgrade', async () => {
    const { registerLmsV3WorkerPort } = require('../js/core/lms_v3_worker_bridge');
    const onConnect = event();
    const settings = { moodle: { collectEnabled: true }, backend: { openedu: {
        apiToken: 'fixture', apiBaseUrl: 'https://paramext.ruka.me/api',
    } } };
    const chrome = { runtime: { id: 'extension', onConnect }, storage: {
        local: storage({ [key]: settings }), onChanged: event(),
    } };
    let advertised = true;
    const calls = [];
    const dispose = registerLmsV3WorkerPort({ chrome, fetch: async (url, init) => {
        calls.push({ url, init });
        return new Response('{}', { headers: advertised ?
            { 'X-Moodush-Lms-Capabilities': 'other, selection-stats-v1' } : {} });
    } });
    const url = 'https://campus.test/mod/quiz/view.php?id=731';
    const port = { name: 'moodush.lms.v3', sender: { id: 'extension', frameId: 0, url, tab: { id: 1, url } },
        onMessage: event(), onDisconnect: event() };
    onConnect.emit(port);
    const scope = { platform: 'moodle', siteHost: 'campus.test' };
    const send = (op, payload) => new Promise(resolve => {
        port.postMessage = resolve;
        port.onMessage.emit({ id: 1, op, payload: { scope, ...payload } });
    });
    const items = [{ selectionOrigin: 'independent_submitted', attemptSubmitted: true, evidence: [] }];
    assert.equal((await send('attempts', { items })).ok, false);
    assert.equal(calls.length, 0);
    assert.equal((await send('rules', { capabilitiesOnly: true })).supportsSelectionStats, true);
    assert.equal(calls[0].url, 'https://paramext.ruka.me/api/v3/lms/rules');
    assert.deepEqual(calls[0].init.headers, {});
    assert.equal((await send('attempts', { items })).ok, true);
    advertised = false;
    assert.equal((await send('query', { items: [] })).supportsSelectionStats, false);
    assert.equal((await send('attempts', { items })).ok, false);
    assert.equal(calls.length, 3);
    dispose();
});
test('V2 Next requires a live readback and never finishes the attempt', async t => {
    const cases = [];
    for (const kind of ['next', 'finish', 'edited']) {
        const m = await mount(t, 'autoSolve', { verified: 2 });
        if (kind === 'finish') m.d.querySelector('button').textContent = 'Finish attempt';
        m.onMessage.emit({ type: 'START_AUTO_SOLVE' }, {}, () => {});
        cases.push(m);
    }
    await wait(300);
    cases[2].d.querySelectorAll('input')[1].checked = true;
    await wait(4200);
    assert.deepEqual(cases.map(m => m.clicks()), [1, 0, 0]);
});
