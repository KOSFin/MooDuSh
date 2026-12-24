'use strict';
const { hostSelector, stickShadow } = require('./stick_ui_dom_helpers.js');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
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
        get: async keys => keys === null ? data : Object.fromEntries([keys].flat().map(k => [k, data[k]])),
        set: async patch => Object.assign(data, structuredClone(patch)),
        remove: async k => delete data[k] };
}
function event() {
    const handlers = new Set();
    return { addListener: fn => handlers.add(fn), removeListener: fn => handlers.delete(fn),
        emit: (...args) => [...handlers].forEach(fn => fn(...args)) };
}
function clock(window) {
    let now = 0, id = 0;
    const jobs = new Map();
    window.setTimeout = (fn, delay = 0) => {
        jobs.set(++id, { fn, at: now + delay });
        return id;
    };
    window.clearTimeout = id => jobs.delete(id);
    return {
        tick(ms) {
            const end = now + ms;
            while (true) {
                const next = [...jobs].sort((a, b) => a[1].at - b[1].at)[0];
                if (!next || next[1].at > end) break;
                const [id, { at, fn }] = next;
                jobs.delete(id);
                now = at;
                fn();
            }
            now = end;
        },
        get pending() { return jobs.size; },
    };
}
function worker(session) {
    let listener, removed, updated;
    const ctx = vm.createContext({
        URL, console, setTimeout, clearTimeout, AbortController, addEventListener() {}, importScripts() {},
        chrome: {
            storage: { local: storage(), session },
            runtime: {
                onMessage: { addListener(fn) { listener = fn; } },
                onInstalled: event(), onStartup: event(), onConnect: event(),
            },
            tabs: {
                onRemoved: { addListener(fn) { removed = fn; } },
                onUpdated: { addListener(fn) { updated = fn; } },
            },
        },
    });
    ctx.self = ctx;
    vm.runInContext(read('js/background_worker.js'), ctx);
    return {
        send(message, tabId = 9) {
            return new Promise(resolve => {
                assert.equal(listener({ type: 'MOODUSH_MOODLE_AUTOSOLVE_STATE', ...message },
                    { tab: { id: tabId } }, resolve), true);
            });
        },
        enqueue: ctx.withMoodleAutoSolveTab,
        removed: tabId => removed(tabId),
        updated: (tabId, url) => updated(tabId, { url }),
    };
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
            cs.matches?.includes('*://*/*mod/quiz/' + stage + '.php*')).js;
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
    const d = doc('<div class="que" id="question-800-4"><div class="info"></div>' + body + '</div>');
    const w = d.defaultView;
    const raw = { platforms: { moodle: { enabled: true } }, moodle: { mode } };
    const runtime = { onMessage: event(), sendMessage(msg, done) { done({ ok: true, active: false }); } };
    w.chrome = { storage: { local: storage({ moodushConsentV1: { accepted: true }, [key]: raw }), onChanged: event() }, runtime };
    w.ParamExtSettings = { getSettings: async () => raw, hotkeyMatches: () => false };
    w.MoodushMoodleLegacyGate = gate;
    w.MoodushMoodleAutoPolicy = policy;
    w.MoodushMoodleSubmissions = submissions;
    w.eval(read('js/adapters/moodle_legacy_auto.js'));
    const question = { container: d.querySelector('.que'), autofillSupported: true };
    return { d, w, raw, question, handle: solution => w.MoodushLegacyAuto.handleSolution(question, solution) };
}
test('Moodle delay defaults and bounds agree across facade, fallback and gate', () => {
    const context = vm.createContext({});
    vm.runInContext(read('js/platform_settings.js'), context);
    vm.runInContext(read('js/core/settings_facade.js'), context);
    for (const api of [context.MoodushSettingsFacade, context.ParamExtSettings]) {
        for (const [value, expected] of [[undefined, 1500], [null, 1500], ['', 1500], [false, 1500],
            [Infinity, 1500], ['bad', 1500], [0, 0], ['0', 0], [-4, 0], [1234.6, 1235], [80000, 60000]]) {
            const raw = { moodle: { autoAdvanceDelayMs: value } };
            assert.equal(api.normalizeSettings(raw).moodle.autoAdvanceDelayMs, expected);
            assert.equal(api.toLegacySettings(raw).autoAdvanceDelayMs, expected);
            assert.equal(gate.publicOptions(raw, api).autoAdvanceDelayMs, expected);
        }
    }
});

test('SyncShare merges canonical rows, accepts missing correctness and rejects malformed or contradictory data', () => {
    const { w } = legacy('');
    const row = (data, count, correctness) => ({ data, count, correctness });
    const choose = (submissions, extra) => w.MoodushLegacyAuto.decide({ submissions, ...extra });
    const split = [row('Blue', 5), row(' Blue ', 2, null), row('Red', 3, 0)];
    for (const extra of [{}, { totalVotes: 10 }]) {
        const result = choose(split, extra);
        assert.equal(result.tier, 'popularity');
        assert.equal(result.metrics.top1Votes, 7);
        assert.equal(result.metrics.top2Votes, 3);
        assert.equal(result.metrics.totalVotes, 10);
    }
    for (const correctness of [undefined, null, -1, 1]) {
        const result = choose([row('Blue', 5, correctness), row('Blue', 2, 2)]);
        assert.equal(result.tier, 'verified');
        assert.equal(result.candidate.votes, 7);
    }
    for (const rows of [[row('Blue', 5, 0), row('Blue', 2, 2)],
        [row('Blue', 2, 2), row('Blue', 0, 0), row('Red', 30)]])
        assert.equal(choose(rows).reason, 'conflict');
    assert.equal(choose([row('Blue', 5, 0), row('Blue', 2, 1)]).reason, 'incorrect_only');
    for (const rejected of [row(null, 5), row(undefined, 5), row('Blue', 5, '2'),
        ...[null, undefined, -1, 2.5, '2', Infinity, Number.MAX_SAFE_INTEGER + 1].map(n => row('Blue', n))])
        assert.equal(choose([row('Blue', 2, 2), rejected]).reason, 'no_data');
    assert.equal(choose([row('Blue', Number.MAX_SAFE_INTEGER), row('Blue', 1)]).reason, 'no_data');
    const suggestions = [{ data: 'Blue', correctness: null }, { data: 'Red' }];
    assert.equal(choose(split, { suggestions }).tier, 'popularity');
    assert.equal(choose(split, { suggestions: [{ data: 'Blue', correctness: 0 }, { data: 'Blue', correctness: 2 }] }).reason, 'conflict');
    w.close();
});

test('auto policy explains every SyncShare rejection with its own reason', () => {
    const a = candidate('a', 8);
    for (const [result, message, settings] of [
        [choose([candidate('a', 4)]), 'Мало голосов: 4 из 5'],
        [choose([a, candidate('b', 6)]), 'Близкий разброс: 8 vs 6 — выберите вручную'],
        [choose([candidate('a', 2, 'correct'), candidate('a', 0, 'incorrect')]), 'Ответы расходятся — выберите вручную'],
        [choose([a, candidate('b', 2)], {}, { minPercent: 90 }), 'Доля ответа 80% (нужно от 90%) — выберите вручную', { minPercent: 90 }],
        [choose([]), 'Нет ответа в базе — выберите вручную'],
        [choose([candidate('a', 8, 'incorrect')]), 'Только неверные ответы — выберите вручную'],
        [choose([a], { distributionComplete: false }), 'Неполная статистика — выберите вручную'],
        [choose([a], { locked: true }), 'Ответ скрыт SyncShare — выберите вручную'],
    ]) assert.equal(policy.explain(result, settings), message);
});

test('radio fuzzy fallback accepts a unique typography or spelling match and refuses ambiguous matches', async () => {
    for (const [labels, anchor, expected] of [
        [['Движение планеты', 'Вращение спутника'], 'Движение «планеты».', 0],
        [['Движение планеты', 'Вращение спутника'], 'Движение планети', 0],
        [['Движение планеты', 'Движение планети'], 'Движение планети', 1],
        [['Движение планеты', 'Движение планеты'], 'Движение планеты', -1],
        [['Движение планеты', 'Движение «планеты»'], 'Движение планеты!', -1],
        [['Движение планеты', 'Движение планети'], 'Движение планету', -1],
        [['Движение планеты', 'Вращение спутника'], 'Движение не планеты', -1],
        [['Скорость 100', 'Направление движения'], 'Скорость 101', -1],
        [['асинхронный', 'параллельный'], 'синхронный', -1],
        [['симметричный', 'равномерный'], 'асимметричный', -1],
        [['Синий', 'Зелёный'], 'Синий и красный', -1],
    ]) {
        const m = legacy(labels.map(() => '<input type="radio" name="answer">').join(''));
        const controls = [...m.d.querySelectorAll('input')];
        m.question.wrapper = { answerOptions: labels.map((label, i) => ({
            getAnchor: () => [label], getControl: () => controls[i],
        })) };
        await m.handle({ suggestions: [{ data: { anchor: [anchor] }, correctness: 2 }] });
        assert.equal(controls.findIndex(control => control.checked), expected, JSON.stringify({ labels, anchor }));
        m.w.close();
    }
});
test('real SyncShare distribution and Moodle clear controls and placeholders', async () => {
    const { w } = legacy('');
    const choose = (a, b, correctness = -1, extra = {}) => w.MoodushLegacyAuto.decide({
        anchor: 'q', suggestions: [], submissions: [
            { data: 'Blue', label: 'Blue', count: a, correctness },
            { data: 'Red', label: 'Red', count: b, correctness: -1 },
        ], ...extra,
    });
    assert.equal(choose(45, 2).tier, 'popularity');
    assert.equal(choose(4, 0).reason, 'low_votes');
    assert.equal(choose(6, 5).reason, 'close_spread');
    assert.equal(choose(20, 6, 0).action, 'manual');
    for (const extra of [{ complete: false }, { distributionComplete: false }, { totalVotes: 99 },
        { suggestionsLock: true }])
        assert.equal(choose(45, 2, -1, extra).action, 'manual');
    for (const count of [1.5, null, -1]) assert.equal(choose(45, count).action, 'manual');
    w.close();
    for (const attr of ['checked name="answer"', '']) {
        const m = legacy('<input type="radio" name="answer"><input hidden type="radio" checked>' +
            '<div class="qtype_multichoice_clearchoice"><input type="radio" ' + attr + '></div>');
        const radio = m.d.querySelector('input');
        m.question.wrapper = { answerOptions: [{ getAnchor: () => ['Blue'], getControl: () => radio }] };
        await m.handle({ suggestions: [{ data: { anchor: ['Blue'] }, correctness: 2 }] });
        assert.equal(radio.checked, true);
        m.w.close();
    }
    for (const value of ['0', '-1', 'user']) {
        const m = legacy('<select><option selected value="' + value + '">Choose...</option><option value="1">Blue</option></select>');
        await m.handle({ suggestions: [{ data: 'Blue', correctness: 2 }] });
        assert.equal(m.d.querySelector('select').value, value === 'user' ? 'user' : '1');
        m.w.close();
    }
});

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
        assert.match(d.querySelector('.que .info small, .que > small').textContent, /голосов|разброс/);
        w.close();
    }
});
const acceptedText = { suggestions: [{ data: 'auto', correctness: 2 }] };
const lowVotes = { submissions: [{ data: 'auto', count: 4, correctness: null }] };
const attemptId = 'https://campus.test/mod/quiz/attempt.php#11';

function legacyAutoSolve(t, session) {
    const m = legacy('<input type="text"><button>Следующая страница</button>', 'autoSolve');
    const { d, w } = m;
    const timer = clock(w);
    const actions = [];
    let active = true, clicks = 0;
    w.chrome.runtime.sendMessage = (message, done) => {
        actions.push(message.action);
        if (session) return session.send(message).then(done);
        if (message.action === 'stop') active = false;
        if (message.action === 'start') active = true;
        done({ ok: true, active });
    };
    d.querySelector('button').onclick = () => clicks++;
    t.after(() => w.close());
    const input = d.querySelector('input');
    return { ...m, actions, timer, input, clicks: () => clicks,
        boot: () => w.eval(read('js/content_logic.js')),
        note: (node = m.question.container) => node.querySelector('.info small')?.textContent,
        edit(value) {
            input.value = value;
            input.dispatchEvent(new w.Event('input', { bubbles: true }));
        },
        message(type) {
            let state;
            w.chrome.runtime.onMessage.emit({ type }, {}, response => { state = response; });
            return state;
        },
    };
}
test('legacy waits for SyncShare before showing notes and accepts a response after 4 seconds', async t => {
    const m = legacyAutoSolve(t);
    await m.boot();
    assert.equal(m.note(), undefined);
    m.timer.tick(5000);
    assert.equal(m.input.value, '');
    assert.equal(m.note(), undefined);
    assert.equal(m.clicks(), 0);
    await m.handle(acceptedText);
    assert.equal(m.input.value, 'auto');
    assert.equal(m.note(), undefined);
    m.timer.tick(1499);
    assert.equal(m.clicks(), 0);
    m.timer.tick(1);
    assert.equal(m.clicks(), 1);
    assert.deepEqual(m.actions, ['get']);
});

test('legacy starts the delay only after the last question and supports explicit restart after timeout', async t => {
    for (const delay of [0, 2300]) {
        const m = legacyAutoSolve(t);
        m.raw.moodle.autoAdvanceDelayMs = delay;
        const second = m.d.createElement('div');
        second.className = 'que';
        second.innerHTML = '<input type="text">';
        m.d.body.append(second);
        await m.boot();
        await m.handle(acceptedText);
        m.timer.tick(3000);
        assert.equal(m.clicks(), 0);
        await m.w.MoodushLegacyAuto.handleSolution({ container: second, autofillSupported: true }, acceptedText);
        assert.equal(second.querySelector('input').value, 'auto');
        m.timer.tick(Math.max(150, delay) - 1);
        assert.equal(m.clicks(), 0);
        m.timer.tick(1);
        assert.equal(m.clicks(), 1);
    }
    const m = legacyAutoSolve(t);
    await m.boot();
    m.timer.tick(12000);
    await m.handle(acceptedText);
    m.message('STOP_AUTO_SOLVE');
    m.message('START_AUTO_SOLVE');
    m.timer.tick(1500);
    assert.equal(m.clicks(), 1);
});

test('missing SyncShare anchor settles immediately without filling or navigating', async t => {
    const m = legacyAutoSolve(t);
    await m.boot();
    const method = read('js/quiz_attempt.js').match(/handleSolution\(e,t\).*?(?=handleOrphans\(e,t\))/s)[0];
    const { handleSolution } = vm.runInNewContext('({' + method + '})', { MoodushLegacyAuto: m.w.MoodushLegacyAuto });
    handleSolution.call({ ...m.question, createWidgetAnchor: () => null }, acceptedText);
    await wait(0);
    assert.match(m.note(), /выберите вручную/);
    assert.equal(m.input.value, '');
    assert.equal(m.timer.pending, 0);
    assert.equal(m.clicks(), 0);
});

test('the legacy SyncShare request path marks an empty response as settled', async t => {
    const m = legacyAutoSolve(t);
    await m.boot();
    const method = read('js/quiz_attempt.js').match(/async processAttempt\(\).*?(?=async processReview)/)[0];
    const context = vm.createContext({
        MoodushLegacyAuto: m.w.MoodushLegacyAuto, window: m.w,
        c: { default: { SolutionRequest: 'solution-request' } }, j: { info() {} },
        z: { extras: x => x }, S: { isArray: Array.isArray }, O: {},
        F: { isSolution: value => Boolean(value && 'anchor' in value) },
        v: { default: { i18n: { getMessage: () => '' } } }, k: {},
    });
    const { processAttempt } = vm.runInContext('({' + method + '})', context);
    let response;
    await processAttempt.call({
        questions: [{ ...m.question, handleOrphans() {} }],
        incorrectQuestions: [],
        bus: { publishToBackground: () => new Promise(resolve => { response = resolve; }) },
    });
    assert.equal(m.note(), undefined);
    response([]);
    await wait(0);
    assert.equal(m.note(), 'Нет ответа в базе — выберите вручную');
    assert.equal(m.timer.pending, 0);
    assert.deepEqual(m.actions, ['get']);
});

test('legacy waits for outstanding questions, then pauses immediately and resumes in the next document', async t => {
    const persisted = storage();
    const firstWorker = worker(persisted);
    await firstWorker.send({ action: 'start', attemptId });
    const m = legacyAutoSolve(t, firstWorker);
    const second = m.d.createElement('div');
    second.className = 'que';
    second.innerHTML = '<div class="info"></div><input type="text">';
    m.d.body.append(second);
    await m.boot();
    await m.handle(lowVotes);
    assert.equal(m.note(), 'Мало голосов: 4 из 5');
    assert.equal(m.note(second), undefined);
    assert.equal(m.timer.pending, 1, 'there is still an outstanding SyncShare result');
    await m.w.MoodushLegacyAuto.handleSolution({ container: second, autofillSupported: true }, {});
    assert.equal(m.note(second), 'Нет ответа в базе — выберите вручную');
    assert.equal(m.timer.pending, 0, 'all results arrived and the page paused immediately');
    assert.equal(m.message('MOODUSH_PING_TAB').autoSolving, true);
    m.edit('manual');
    const secondInput = second.querySelector('input');
    secondInput.value = 'also manual';
    secondInput.dispatchEvent(new m.w.Event('change', { bubbles: true }));
    m.timer.tick(12000);
    assert.equal(m.clicks(), 0);
    assert.deepEqual(m.actions, ['get']);

    const next = legacyAutoSolve(t, worker(persisted));
    next.w.history.replaceState({}, '', '?attempt=11&page=2');
    await next.boot();
    await next.handle(acceptedText);
    assert.equal(next.input.value, 'auto');
    next.timer.tick(1500);
    assert.equal(next.clicks(), 1);
});

test('legacy timeout keeps late answers usable and leaves a paused page under manual navigation', async t => {
    for (const [solution, edit, expected, note] of [
        [acceptedText, undefined, 'auto', undefined],
        [acceptedText, 'manual', 'manual', undefined],
        [acceptedText, '', '', undefined],
        [lowVotes, undefined, '', 'Мало голосов: 4 из 5'],
    ]) {
        const m = legacyAutoSolve(t);
        await m.boot();
        m.timer.tick(11999);
        assert.equal(m.note(), undefined);
        m.timer.tick(1);
        assert.match(m.note(), /Истекло время ожидания/);
        assert.equal(m.timer.pending, 0);
        if (edit !== undefined) m.edit(edit);
        await m.handle(solution);
        assert.equal(m.input.value, expected);
        assert.equal(m.note(), note);
        m.timer.tick(5000);
        assert.equal(m.clicks(), 0);
        assert.ok(!m.actions.includes('stop'));
    }
});

test('legacy manual edit cancels even the zero-delay timer until explicit restart', async t => {
    const m = legacyAutoSolve(t);
    m.raw.moodle.autoAdvanceDelayMs = 0;
    await m.boot();
    await m.handle(acceptedText);
    m.timer.tick(149);
    m.edit('manual');
    assert.equal(m.timer.pending, 0);
    m.timer.tick(1000);
    assert.equal(m.clicks(), 0);
    m.message('STOP_AUTO_SOLVE');
    m.message('START_AUTO_SOLVE');
    m.timer.tick(150);
    assert.equal(m.input.value, 'manual');
    assert.equal(m.clicks(), 1);
});

test('legacy Stop and mode changes cancel Next and do not drain newly arrived answers', async t => {
    for (const stop of ['STOP_AUTO_SOLVE', 'mode change']) {
        const m = legacyAutoSolve(t);
        m.raw.moodle.autoAdvanceDelayMs = 0;
        await m.boot();
        await m.handle(acceptedText);
        assert.equal(m.input.value, 'auto');
        m.timer.tick(149);
        assert.equal(m.timer.pending, 2);
        if (stop === 'STOP_AUTO_SOLVE') m.message(stop);
        else m.w.chrome.storage.onChanged.emit({ [key]: { newValue: { moodle: { mode: 'wand' } } } }, 'local');
        assert.equal(m.timer.pending, 0);
        const next = m.d.createElement('div');
        next.className = 'que';
        next.innerHTML = '<input type="text">';
        m.d.body.append(next);
        await m.w.MoodushLegacyAuto.handleSolution({ container: next, autofillSupported: true }, acceptedText);
        assert.equal(next.querySelector('input').value, '');
        m.timer.tick(12000);
        assert.equal(m.clicks(), 0);
        assert.ok(m.actions.includes('stop'));
    }
});

test('legacy boot restores the worker session despite updates during settings and worker reads', async t => {
    for (const when of ['settings', 'worker']) {
        const m = legacyAutoSolve(t);
        let release, blocked = new Promise(resolve => { release = resolve; });
        const changed = () => m.w.chrome.storage.onChanged.emit({ [key]: {
            newValue: { ...m.raw, appearance: { theme: 'dark' } },
        } }, 'local');
        if (when === 'settings') {
            let calls = 0;
            m.w.ParamExtSettings.getSettings = async () => {
                if (++calls === 1) { changed(); await blocked; }
                return m.raw;
            };
        } else {
            let calls = 0;
            const send = m.w.chrome.runtime.sendMessage;
            m.w.chrome.runtime.sendMessage = async (msg, reply) => {
                if (++calls === 1) { changed(); await blocked; }
                send(msg, reply);
            };
        }
        const boot = m.boot();
        release();
        await boot;
        assert.equal(m.message('MOODUSH_PING_TAB').autoSolving, true);
        await m.handle(acceptedText);
        assert.equal(m.input.value, 'auto');
    }
});

test('worker ignores invalid URLs and continues the tab queue after rejection', async () => {
    const sw = worker(storage());
    await sw.send({ action: 'start', attemptId });
    sw.updated(9, 'malformed');
    const failed = sw.enqueue(9, () => { throw new Error('test rejection'); });
    const recovery = sw.enqueue(9, () => 'ok');
    await assert.rejects(failed, /test rejection/);
    assert.equal(await recovery, 'ok');
    assert.equal((await sw.send({ action: 'get', attemptId })).active, true);
});

test('worker persists tab sessions across restarts and clears them on Stop, navigation and tab close', async () => {
    const session = storage();
    let sw = worker(session);
    const start = () => sw.send({ action: 'start', attemptId });
    const get = (tabId = 9, attempt = attemptId) => sw.send({ action: 'get', attemptId: attempt }, tabId);
    await start();
    sw = worker(session);
    assert.equal((await get()).active, true);
    assert.equal((await get(10)).active, false);
    assert.equal((await sw.send({ action: 'get', attemptId, tabId: 9 }, 10)).active, false);
    assert.equal((await get(9, attemptId + '2')).active, false);
    assert.equal((await get()).active, false);
    await start();
    sw.updated(9, 'https://campus.test/mod/quiz/attempt.php?attempt=11&page=2');
    assert.equal((await get()).active, true);
    for (const stage of ['review', 'summary']) {
        sw.updated(9, 'https://campus.test/mod/quiz/' + stage + '.php?attempt=11');
        assert.equal((await get()).active, false);
        sw = worker(session);
        assert.equal((await get()).active, false);
        await start();
    }
    sw.removed(9);
    assert.equal((await get()).active, false);
    sw = worker(session);
    assert.equal((await get()).active, false);
    const [started, stopped, readAfterStop] = await Promise.all([start(), sw.send({ action: 'stop' }), get()]);
    assert.equal(started.active, true);
    assert.equal(stopped.active, false);
    assert.equal(readAfterStop.active, false);
    assert.equal((await worker(session).send({ action: 'get', attemptId })).active, false);
    sw = worker();
    await start();
    assert.equal((await get()).active, true);
    await sw.send({ action: 'stop' });
    assert.equal((await get()).active, false);
});
test('review never fuses feedback lines or treats negative signals as full credit', async () => {
    const evidence = async html => parser.extractReviewEvidence((await parser.parseQuestions(doc(html, 'review')))[0]);
    const short = markup(2, true).replace('correct"', 'incorrect"').replace('1 / 1', '0 / 1')
        .replace('<div class="info">', '<div class="outcome"><div class="rightanswer">Правильный ответ: good<br>Explanation</div></div><div class="info">');
    assert.ok(!(await evidence(short)).some(e => e.kind === 'rightanswer'));
    const blocks = short.replace('Правильный ответ: good<br>Explanation', '<p>Правильный ответ: good</p><p>Explanation</p>');
    assert.ok(!(await evidence(blocks)).some(e => e.kind === 'rightanswer'));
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
    const d = doc((opts.body || markup(0)) + '<div class="que description" id="question-800-8"></div><button name="next">Next page</button>', 'attempt', '55');
    if (opts.page) d.defaultView.history.replaceState({}, '', '?attempt=55&page=' + opts.page);
    const timer = opts.useClock ? clock(d.defaultView) : null;
    const onMessage = event(), actions = [];
    const local = storage({ moodushConsentV1: { accepted: true }, [key]: { platforms: { moodle: { enabled: true } }, moodle: { mode, providerMode: 'moodush', displayMode: 'sidebar',
        collectEnabled: true, ...opts.settings }, backend: { openedu: { hasToken: true } } } });
    const onChanged = event();
    const chrome = { storage: { local, onChanged }, runtime: { onMessage,
        sendMessage: m => { actions.push(m.action); return opts.worker?.send(m) ?? { active: false }; } } };
    let ui, callbacks, clicks = 0;
    d.querySelector('button').onclick = () => clicks++;
    const instance = await content.start({ document: d, chrome,
        createClient: () => ({ supportsSelectionStats: true, dispose() {}, async send(op, data) {
            if (op !== 'query') return [];
            if (opts.query) return Promise.all(data.items.map(opts.query));
            const [q] = data.items;
            const row = async (response, votes) => ({ answerKey: await parser.answerKey({ question: q }, response),
                response, votes, verified: 0, incorrect: 0, conflicts: 0 });
            const blue = await row('Blue', opts.votes ?? 7);
            const red = await row('Red', 0);
            if (opts.negativeOnly) return [{ ref: q.ref, matchSource: 'miss', status: 'miss', answers: [],
                incorrectStatsQuestionKey: q.questionKey, incorrectStats: [{ ...red, incorrect: 2 }],
                conflictStatsQuestionKey: q.questionKey, conflictStats: [{ ...blue, conflicts: 1 }] }];
            return [{ ref: q.ref, matchedQuestionKey: q.questionKey, matchSource: 'exact',
                status: opts.verified ? 'hit' : 'miss', autoAllowed: opts.verified >= 2,
                answers: opts.verified ? [{ ...blue, verified: opts.verified }] : [],
                selectionStats: { questionKey: opts.badKey ? 'wrong' : q.questionKey, totalVotes: blue.votes,
                    complete: opts.complete !== false, items: [blue] },
                incorrectStatsQuestionKey: q.questionKey, incorrectStats: [{ answerKey: red.answerKey, response: red.response, incorrect: 2 }] }];
        } }),
        createUI: options => {
            callbacks = options;
            ui = createMoodushStickUI(options);
            opts.onMounted?.({ d, ui, timer, onMessage });
            return ui;
        },
    });
    t.after(() => { instance.dispose(); d.defaultView.close(); });
    return { d, ui, callbacks, actions, local, timer, onMessage, onChanged, clicks: () => clicks };
}
test('negative-only misses require independent exact question keys and block conflicting popularity', async () => {
    const [q] = await parser.parseQuestions(doc(markup(0)));
    const row = { response: 'Blue', answerKey: await parser.answerKey(q, 'Blue') };
    for (const [field, counter] of [['incorrectStats', 'incorrect'], ['conflictStats', 'conflicts']]) {
        const hit = { ref: q.ref, status: 'miss', matchSource: 'miss', [field]: [{ ...row, [counter]: 1 }] };
        for (const key of [undefined, 'wrong', q.question.questionKey]) {
            hit[field + 'QuestionKey'] = key;
            const parsed = await content.readHit(q, hit);
            if (key !== q.question.questionKey) assert.ok(!parsed);
            else assert.equal(parsed[field][0][counter], 1);
        }
        hit.selectionStats = { questionKey: q.question.questionKey, totalVotes: 20, complete: true,
            items: [{ ...row, votes: 20, verified: 0, incorrect: 0, conflicts: 0 }] };
        assert.equal(content.decide(await content.readHit(q, hit)).action, 'manual');
    }
});
test('negative-only miss shows both read-only reasons without verified or popular actions', async t => {
    const m = await mount(t, 'autoInsert', { negativeOnly: true });
    const panel = m.ui.getShadowRoot();
    assert.match(panel.textContent, /Ответы расходятся/);
    assert.match(panel.textContent, /Отмечено неверным/);
    assert.equal(panel.querySelectorAll('[data-source=incorrect] > button,[data-source=selection],[data-source=verified]').length, 0);
    assert.equal(m.d.querySelector('input').checked, false);
});
test('neutral rows remain clickable after automatic skips', async t => {
    for (const mode of ['autoInsert', 'autoSolve']) {
        const m = await mount(t, mode, { votes: 4 });
        assert.ok(!m.d.querySelector('input').checked);
        m.ui.getShadowRoot().querySelector('[data-source=selection] button').click();
        for (let i = 0; i < 50 && !m.d.querySelector('input').checked; i++) await wait(10);
        assert.ok(m.d.querySelector('input').checked);
    }
});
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
test('one verification enables manual header bulk apply and Undo, never automatic insertion', async t => {
    const body = markup(0) + markup(0).replace('123-1', '123-2').replaceAll('name="r0"', 'name="r1"')
        .replace('Question 1', 'Question 2');
    const query = async q => ({
        ref: q.ref, status: 'hit', matchedQuestionKey: q.questionKey, matchSource: 'exact', autoAllowed: false,
        answers: [{ answerKey: await parser.answerKey({ question: q }, 'Blue'), response: 'Blue',
            verified: 1, incorrect: 0, conflicts: 0 }],
    });
    const checked = m => m.d.querySelectorAll('.answer input:checked').length;
    for (const mode of ['autoInsert', 'autoSolve']) {
        const m = await mount(t, mode, { body, query, settings: { autoInsertOnLoad: true } });
        for (const q of await parser.parseQuestions(m.d)) {
            const hit = await content.readHit(q, await query(parser.queryItem(q)));
            assert.equal(content.decide(hit).reason, 'low_verified');
        }
        if (mode === 'autoSolve') {
            m.onMessage.emit({ type: 'START_AUTO_SOLVE' }, {}, () => {});
            await wait(30);
            assert.ok(!m.actions.includes('stop'));
        }
        assert.equal(checked(m), 0);
        m.d.body.dispatchEvent(new m.d.defaultView.KeyboardEvent('keydown', { bubbles: true, altKey: true, code: 'KeyA' }));
        await wait(30);
        assert.equal(checked(m), 0);
        assert.equal(m.clicks(), 0);
        const header = [...m.ui.getShadowRoot().querySelectorAll('button')]
            .find(el => el.textContent === 'Применить пустые (2)');
        assert.ok(header && !header.disabled);
        const bulk = await m.callbacks.onApplyAll({ questions: [{ id: 's1' }, { id: 's2' }] });
        assert.equal(bulk.appliedCount, 2);
        assert.equal(checked(m), 2);
        assert.equal(m.callbacks.onUndo(bulk), true);
        assert.equal(checked(m), 0);
    }
    for (const reason of ['ambiguous', 'incorrect', 'conflicts', 'otherConflict']) {
        const m = await mount(t, 'wand', { query: async q => {
            const hit = await query(q);
            if (reason === 'ambiguous') hit.status = reason;
            else if (reason === 'otherConflict') {
                hit.conflictStatsQuestionKey = q.questionKey;
                hit.conflictStats = [{ answerKey: await parser.answerKey({ question: q }, 'Red'),
                    response: 'Red', conflicts: 1 }];
            } else hit.answers[0][reason] = 1;
            return hit;
        } });
        assert.equal((await m.callbacks.onApplyAll()).appliedCount, 0, reason);
        assert.equal(checked(m), 0);
    }
});
test('V2 autoSolve pauses at unresolved questions and keeps the tab session active', async t => {
    const m = await mount(t, 'autoSolve', { votes: 4 });
    m.onMessage.emit({ type: 'START_AUTO_SOLVE' }, {}, () => {});
    await wait(30);
    assert.ok(!m.actions.includes('stop'));
    m.onMessage.emit({ type: 'MOODUSH_PING_TAB' }, {}, state => assert.equal(state.autoSolving, true));
    assert.equal(m.clicks(), 0);
    assert.match(stickShadow(m.d.querySelector(hostSelector(m.d, 'inline'))).textContent, /Мало голосов: 4 из 5/);
});
test('V2 continues on the next page after a manual answer on a paused page', async t => {
    const session = storage();
    const m = await mount(t, 'autoSolve', { votes: 4, worker: worker(session), useClock: true });
    m.onMessage.emit({ type: 'START_AUTO_SOLVE' }, {}, () => {});
    await wait(30);
    assert.match(m.ui.getShadowRoot().textContent, /Мало голосов: 4 из 5/);
    m.d.querySelectorAll('input')[1].click();
    m.timer.tick(12000);
    assert.equal(m.clicks(), 0);
    assert.ok(!m.actions.includes('stop'));

    const next = await mount(t, 'autoSolve', { verified: 2, worker: worker(session), page: 2, useClock: true });
    assert.equal(next.d.querySelector('input').checked, true);
    next.timer.tick(1499);
    await wait(20);
    assert.equal(next.clicks(), 0);
    next.timer.tick(1);
    for (let i = 0; i < 50 && !next.clicks(); i++) await wait(10);
    assert.equal(next.clicks(), 1);
});

test('V2 waits for both questions and uses a 150ms buffer for zero delay', async t => {
    const body = markup(0) + markup(0).replace('123-1', '123-2').replaceAll('name="r0"', 'name="r1"')
        .replace('Question 1', 'Question 2');
    const sw = worker(storage());
    await sw.send({ action: 'start', attemptId: attemptId.replace('#11', '#55') });
    const m = await mount(t, 'autoSolve', { worker: sw, body, useClock: true, settings: { autoAdvanceDelayMs: 0 },
        query: async q => ({ ref: q.ref, status: 'hit', matchSource: 'exact', matchedQuestionKey: q.questionKey,
            autoAllowed: true, answers: [{ response: 'Blue', answerKey: await parser.answerKey({ question: q }, 'Blue'),
                verified: 2, incorrect: 0, conflicts: 0 }] }) });
    assert.equal(m.d.querySelectorAll('.answer input:checked').length, 2);
    m.timer.tick(149);
    await wait(20);
    assert.equal(m.clicks(), 0);
    m.timer.tick(1);
    for (let i = 0; i < 50 && !m.clicks(); i++) await wait(10);
    assert.equal(m.clicks(), 1);
});

test('V2 shows timeout feedback only when due and still applies an answer that arrives after pausing', async t => {
    let provide, onMounted;
    const mounted = new Promise(resolve => { onMounted = resolve; });
    const delayed = new Promise(resolve => { provide = resolve; });
    const sw = worker(storage());
    await sw.send({ action: 'start', attemptId: attemptId.replace('#11', '#55') });
    const loading = mount(t, 'autoSolve', { worker: sw, useClock: true, onMounted, query: async q => {
        await delayed;
        return { ref: q.ref, status: 'hit', matchSource: 'exact', matchedQuestionKey: q.questionKey, autoAllowed: true,
            answers: [{ response: 'Blue', answerKey: await parser.answerKey({ question: q }, 'Blue'),
                verified: 2, incorrect: 0, conflicts: 0 }] };
    } });
    const m = await mounted;
    try {
        assert.doesNotMatch(m.ui.getShadowRoot().textContent, /выберите вручную|Нет ответа в базе/i);
        m.timer.tick(11999);
        assert.doesNotMatch(m.ui.getShadowRoot().textContent, /Истекло время ожидания/);
        m.timer.tick(1);
        assert.match(m.ui.getShadowRoot().textContent, /Истекло время ожидания/);
    } finally { provide(); }
    const done = await loading;
    assert.equal(done.d.querySelector('input').checked, true);
    assert.doesNotMatch(done.ui.getShadowRoot().textContent, /Истекло время ожидания/);
    done.timer.tick(8000);
    assert.equal(done.clicks(), 0);
    assert.ok(!done.actions.includes('stop'));
    done.onMessage.emit({ type: 'STOP_AUTO_SOLVE' }, {}, () => {});
    done.onMessage.emit({ type: 'START_AUTO_SOLVE' }, {}, () => {});
    await wait(50);
    done.timer.tick(1500);
    for (let i = 0; i < 50 && !done.clicks(); i++) await wait(10);
    assert.equal(done.clicks(), 1);
});
test('V2 Stop and mode changes cancel an armed Next timer and clear the session', async t => {
    const id = attemptId.replace('#11', '#55');
    for (const stop of ['STOP_AUTO_SOLVE', 'mode change']) {
        const sw = worker(storage());
        await sw.send({ action: 'start', attemptId: id });
        const m = await mount(t, 'autoSolve', { worker: sw, verified: 2, useClock: true, settings: { autoAdvanceDelayMs: 0 } });
        assert.equal(m.d.querySelector('input').checked, true);
        m.timer.tick(149);
        assert.ok(m.timer.pending);
        if (stop === 'STOP_AUTO_SOLVE') m.onMessage.emit({ type: stop }, {}, () => {});
        else {
            const oldValue = m.local.data[key];
            const newValue = { ...oldValue, moodle: { ...oldValue.moodle, mode: 'wand' } };
            await m.local.set({ [key]: newValue });
            m.onChanged.emit({ [key]: { oldValue, newValue } }, 'local');
        }
        m.timer.tick(4000);
        assert.equal((await sw.send({ action: 'get', attemptId: id })).active, false);
        assert.ok(m.actions.includes('stop'));
        assert.equal(m.clicks(), 0);
    }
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
    await check(finish('Finished<span class="statedetails">Submitted today</span>'), stage);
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
    assert.equal(context.pages().some(p => p.url().includes('/html/privacy_policy/')), false);
    const page = await context.newPage();
    const requests = [];
    page.on('request', request => { if (/^https?:/.test(request.url())) requests.push(request.url()); });
    const screenshot = async name => {
        if (process.env.MOODUSH_SCREENSHOTS)
            await page.screenshot({ path: process.env.MOODUSH_SCREENSHOTS + '/' + name + '.png', fullPage: true });
    };
    for (const theme of ['light', 'dark']) {
        await page.goto('about:blank');
        await worker.evaluate(async () => chrome.storage.local.remove(['moodushConsentV1', 'settings']));
        await worker.evaluate(async theme => chrome.storage.local.set({ paramExtPlatformSettingsV2: {
            ui: { theme }, onboarding: { completed: true, privacyAccepted: true },
            moodle: { providerMode: 'moodush', mode: 'wand' },
            backend: { openedu: { apiToken: 'fixture', apiBaseUrl: 'https://paramext.ruka.me/api' } },
        } }), theme);
        requests.length = 0;
        await page.goto(new URL('/html/popup/popup_new.html', worker.url()).href);
        await page.locator('#acceptConsentBtn').waitFor();
        await screenshot(theme + '-consent');
        assert.deepEqual(requests, []);
        assert.equal(await page.locator('#openPrivacyBtn').getAttribute('href'),
            new URL('/html/privacy_policy/index.html', worker.url()).href);
        await page.click('#acceptConsentBtn');
        await page.locator('#moodleGearBtn').waitFor();
        const saved = await worker.evaluate(() => chrome.storage.local.get(null));
        assert.equal(saved.moodushConsentV1.accepted, true);
        assert.equal(saved.moodushConsentV1.version, '2026-12-22');
        assert.ok(saved.moodushConsentV1.acceptedAt);
        assert.equal(saved.settings.privacyPolicyAcceptedByUser, true);
        assert.equal(saved.settings.allowTechnicalDataCollection, true);
        assert.equal(saved[key].backend.openedu.apiToken, 'fixture');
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
        await page.goto('about:blank');
        await worker.evaluate(async () => chrome.storage.local.remove(['moodushConsentV1', 'settings']));
        await page.setViewportSize({ width: 1100, height: 900 });
        await page.goto(new URL('/html/privacy_policy/index.html', worker.url()).href);
        await page.waitForSelector('html[data-resolved-theme=' + theme + ']');
        await screenshot(theme + '-privacy-page');
        await page.click('#acceptBtn');
        await page.locator('#acceptedStatus').waitFor();
        assert.equal(await worker.evaluate(async () => {
            const data = await chrome.storage.local.get(null);
            return data.settings.privacyPolicyAcceptedByUser && data.moodushConsentV1.accepted;
        }), true);
        await page.setViewportSize({ width: 380, height: 600 });
    }
});

test('worker relays capabilities, refreshes the public rules probe, and closes the gate on downgrade', async () => {
    const { registerLmsV3WorkerPort } = require('../js/core/lms_v3_worker_bridge');
    const onConnect = event();
    const settings = { platforms: { moodle: { enabled: true } }, moodle: { collectEnabled: true }, backend: { openedu: {
        apiToken: 'fixture', apiBaseUrl: 'https://paramext.ruka.me/api',
    } } };
    const chrome = { runtime: { id: 'extension', onConnect }, storage: {
        local: storage({ moodushConsentV1: { accepted: true }, [key]: settings }), onChanged: event(),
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
    const state = chrome.storage.local.data;
    const items = [{ selectionOrigin: 'independent_submitted', attemptSubmitted: true, evidence: [] }];
    delete state.moodushConsentV1;
    for (const op of ['query', 'attempts', 'rules']) assert.equal((await send(op, { items })).ok, false);
    state.moodushConsentV1 = { accepted: true };
    settings.platforms.moodle.enabled = false;
    assert.equal((await send('query', { items: [] })).ok, false);
    settings.platforms.moodle.enabled = true;
    settings.moodle.collectEnabled = false;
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
    for (const kind of ['next', 'finish', 'edited', 'end']) {
        const m = await mount(t, 'autoSolve', { verified: 2, settings: { nextButtonText: 'Закончить попытку' } });
        if (kind === 'end') m.d.querySelector('button').textContent = 'Закончить попытку';
        if (kind === 'finish') m.d.querySelector('button').textContent = 'Finish attempt';
        m.onMessage.emit({ type: 'START_AUTO_SOLVE' }, {}, () => {});
        cases.push(m);
    }
    await wait(300);
    cases[2].d.querySelectorAll('input')[1].checked = true;
    await wait(4200);
    assert.deepEqual(cases.map(m => m.clicks()), [1, 0, 0, 0]);
});

test('Undo restores the unanswered sentinel through Moodle’s clear link when disabled', async () => {
    const d = doc(markup(0).replace('</label></div>', '</label></div>' +
        '<div class="qtype_multichoice_clearchoice visually-hidden"><input type="radio" name="r0" value="-1" checked><a href="#">Clear</a></div>'));
    const sentinel = d.querySelector('input[value="-1"]');
    d.querySelector('.answer input').onclick = () => { sentinel.disabled = true; };
    d.querySelector('.qtype_multichoice_clearchoice a').onclick = event => {
        event.preventDefault();
        sentinel.disabled = false;
        sentinel.checked = true;
    };
    const [q] = await parser.parseQuestions(d);
    const result = await parser.applyMoodleAnswer(q, 'Blue');
    assert.equal(result.status, 'full');
    assert.equal(sentinel.checked, false);
    assert.equal(sentinel.disabled, true);
    assert.ok(result.undo());
    assert.equal(sentinel.checked, true);
    assert.equal(sentinel.disabled, false);
});

test('Moodle client reads real FastAPI/PG selection and negative-only misses with exact keys', {
    skip: !process.env.LMS_TEST_DSN || !process.env.MOODUSH_PYTHON,
}, async () => {
    const d = doc([1, 2, 3].map(n => markup(0).replace('123-1', '123-' + n)
        .replace('Question 1', 'Color choice ' + n).replaceAll('name="r0"', 'name="r' + n + '"')).join(''));
    const questions = await parser.parseQuestions(d);
    assert.equal(questions.length, 3);
    const batch = parser.batch(parser.extractScope(d.URL, d, []), questions.map(q => parser.queryItem(q, 'stick')));
    const result = require('node:child_process').execFileSync(process.env.MOODUSH_PYTHON, ['-c', `
import asyncio, json, sys, httpx
from test_lms_v3 import pg_database, settings, database, svc, Batch, Attempt, create_app

async def run():
    settings.api_bearer_token = 'fixture'
    settings.lms_v3_enabled = True
    payload = json.load(sys.stdin)
    async with pg_database() as db:
        database.pool = db.pool
        for q, verdict in zip(payload['items'], [None, 'incorrect', 'partial']):
            item = dict(ref=q['ref'], attemptRef='localdemo', slot=q['ref'], revision=1,
                        question={k:v for k,v in q.items() if k not in ('ref','eventId','mode')},
                        selected='Blue', stage='review', evidence=[])
            if verdict:
                item['evidence'] = [dict(scope='question', kind='state', verdict=verdict)]
            else:
                item.update(stage='attempt', selectionOrigin='independent_submitted', attemptSubmitted=True)
            ack = await svc.ingest_lms_v3_attempts(db, Batch[Attempt](**dict(payload, items=[item])), 1)
            assert ack[0]['status'] == 'accepted', ack
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=create_app()),
                                     base_url='https://test', headers={'Authorization':'Bearer fixture'}) as client:
            response = await client.post('/api/v3/lms/query', json=payload)
            assert response.status_code == 200, response.text
            assert 'selection-stats-v1' in response.headers['X-Moodush-Lms-Capabilities']
            print(json.dumps(response.json()['results']))
asyncio.run(run())
`], { input: JSON.stringify(batch), encoding: 'utf8', env: { ...process.env,
        PYTHONDONTWRITEBYTECODE: '1', PYTHONPATH: ['python', 'python/tests'].join(require('node:path').delimiter) } });
    const hits = JSON.parse(result.trim().split('\n').at(-1));
    const parsed = await Promise.all(questions.map((q, i) => content.readHit(q, hits[i])));
    assert.equal(parsed[0].selectionStats.items[0].votes, 1);
    for (const [i, field, count] of [[1, 'incorrectStats', 'incorrect'], [2, 'conflictStats', 'conflicts']]) {
        assert.equal(hits[i].status, 'miss');
        assert.equal(hits[i][field + 'QuestionKey'], questions[i].question.questionKey);
        assert.equal(parsed[i][field][0][count], 1);
        assert.equal(parsed[i].answers.length, 0);
    }
});
