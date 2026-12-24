'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');
const { event, fixture, key, startBus } = require('./fixtures/v355_chrome');
const popup = require('./fixtures/v355_popup');
const facade = require('../js/core/settings_facade');
const stick = require('../js/ui/moodush_stick_ui');
const moodle = require('../js/adapters/moodle_v2_content');
const parser = require('../js/adapters/moodle_v2_parser');
const stepik = require('../js/adapters/stepik_content');
const { registerLmsV3WorkerPort } = require('../js/core/lms_v3_worker_bridge');
const { createClient } = require('../js/core/lms_v3_client');

const quiz = 'https://campus.test/mod/quiz/';
const choice = `<div class="que multichoice"><div class="formulation">
<div class="qtext">Which colour?</div><div class="answer">
<div class="r0"><input type="radio" name="q123:9_a" id="a"><label for="a">Blue</label></div>
<div class="r1"><input type="radio" name="q123:9_a" id="b"><label for="b">Green</label></div>
</div></div></div>`;
function page(t, url, html) {
    const { window } = new JSDOM('<body class="course-8 cmid-12" data-userid="123">' + html,
        { url, runScripts: 'outside-only', pretendToBeVisual: true });
    t.after(() => window.close());
    return window;
}
function press(w, code) {
    return w.document.body.dispatchEvent(new w.KeyboardEvent('keydown', {
        bubbles: true, cancelable: true, code, key: code === 'Escape' ? code : code.slice(-1).toLowerCase(),
        altKey: code !== 'Escape',
    }));
}
const tick = () => new Promise(resolve => setImmediate(resolve));
async function waitFor(ready) {
    const deadline = performance.now() + 2000;
    while (!ready() && performance.now() < deadline)
        await new Promise(resolve => setTimeout(resolve, 10));
}
async function update({ chrome, data }, patch) {
    const oldValue = data[key], newValue = data[key] = { ...oldValue, ...patch };
    await Promise.all(chrome.storage.onChanged.emit({ [key]: { oldValue, newValue } }, 'local'));
    await tick();
}

// Pair the real client and worker, replacing only the Chrome port transport.
function port(chrome, url) {
    const onMessage = event(), onDisconnect = event(), requests = event();
    chrome.runtime.onConnect.emit({
        name: 'moodush.lms.v3', sender: { id: chrome.runtime.id, frameId: 0, url, tab: { id: 1, url } },
        onMessage: requests, onDisconnect, postMessage: onMessage.emit,
    });
    return { onMessage, onDisconnect, postMessage: requests.emit, disconnect: onDisconnect.emit };
}

test('SyncShare preserves auto selections, delivers review, diagnostics and independent submissions but denies query', async t => {
    const env = fixture(), { data, chrome } = env;
    const calls = [], imports = [];
    const stop = registerLmsV3WorkerPort({ chrome, fetch: async (url, init) => {
        const items = init.body ? JSON.parse(init.body).items : [];
        calls.push({ url, items });
        return Response.json({ results: items.map(({ ref }) => ({ ref, status: 'accepted' })) },
            { headers: { 'X-Moodush-Lms-Capabilities': 'selection-stats-v1' } });
    } });
    t.after(stop);
    const start = w => moodle.start({ chrome, document: w.document, facade,
        loadLegacy: async path => imports.push(path),
        createClient: opts => createClient({ ...opts, connect: () => port(chrome, w.location.href) }),
    });
    const attempt = page(t, quiz + 'attempt.php?attempt=42', choice);
    const controller = await start(attempt);
    assert.ok(calls.some(c => c.url.endsWith('/query')));
    attempt.document.querySelector('#b').click();
    const pending = () => Object.keys(data).filter(k => k.startsWith('moodush.pending.'));
    assert.equal(pending().length, 1);
    const saved = pending()[0];
    calls.length = 0;
    await update(env, { moodle: { providerMode: 'syncshare' } });
    assert.equal(data[saved].slots.s9.selected, 'Green');
    assert.ok(imports.includes('js/content_logic.js'));
    controller.dispose();

    const review = page(t, quiz + 'review.php?attempt=42', `
        <table class="quizreviewsummary"><tr><td>Завершено</td></tr></table>
        <div class="que shortanswer correct" id="question-31-2"><div class="formulation">
        <div class="qtext">Colour?</div><input type="text" value="Green"></div></div>
        <div class="que customquiz" id="question-31-3"><div class="formulation">
        <div class="qtext">Unknown widget</div><input type="text"></div></div>`);
    const reviewer = await start(review);
    t.after(() => reviewer.dispose());
    const client = createClient({ storage: chrome.storage.local, connect: () => port(chrome, review.location.href) });
    t.after(() => client.dispose());
    const scope = { platform: 'moodle', siteHost: 'campus.test' };
    await client.send('rules', { scope, profileVersion: '1' });
    await assert.rejects(client.send('query', { scope, items: [{ ref: 'blocked', eventId: 'probe' }] }), { status: 400 });
    const attempts = () => calls.filter(c => c.url.endsWith('/attempts')).flatMap(c => c.items);
    await waitFor(() => !pending().length && attempts().length >= 2);
    assert.ok(calls.some(c => c.url.endsWith('/rules')));
    assert.ok(calls.some(c => c.url.includes('/rules?')));
    assert.ok(calls.some(c => c.url.endsWith('/unknown-tasks') && c.items.length));
    assert.ok(attempts().some(i => i.stage === 'review' && i.evidence.length));
    assert.ok(attempts().some(i => i.selectionOrigin === 'independent_submitted' && i.selected === 'Green'));
    assert.deepEqual(pending(), []);
    assert.ok(calls.every(c => !c.url.endsWith('/query')));
});

function liveUI(w) {
    const instances = [], themes = [];
    function createUI(options) {
        const ui = stick.createMoodushStickUI({ document: w.document, ...options });
        const setTheme = ui.setTheme;
        ui.setTheme = (...args) => { themes.push(args[0]); return setTheme(...args); };
        instances.push(ui);
        return ui;
    }
    return { createUI, instances, themes };
}
async function checkHidden(env, w, live, platform, code = 'KeyS') {
    const [ui] = live.instances;
    assert.equal(ui.isHidden(), false);
    press(w, code);
    assert.equal(ui.isHidden(), true);
    for (const theme of ['dark', 'light']) {
        const settings = env.data[key];
        await update(env, {
            ui: { ...settings.ui, theme, lastTab: platform },
            [platform]: { ...settings[platform], displayMode: theme === 'dark' ? 'sidebar' : 'popover',
                [platform === 'openedu' ? 'stickHotkey' : 'wandHotkey']: 'Alt+KeyD' },
        });
        assert.equal(live.instances.length, 1);
        assert.equal(live.themes.at(-1), theme);
        assert.equal(ui.getTheme().preference, theme);
        assert.equal(ui.isHidden(), true);
    }
    press(w, 'KeyD');
    assert.equal(ui.isHidden(), false);
}

for (const code of ['KeyS', 'KeyA', 'Escape']) {
    test('Stored collision ' + code + ' preserves hide priority across popup, Moodle V2 and legacy', async t => {
        const conflict = code === 'Escape' ? code : 'Alt+' + code;
        const keys = { wandHotkey: conflict, insertHotkey: conflict };
        const { $, writes } = await popup(t, keys);
        assert.equal($('wandKey').value, code === 'KeyA' ? 'Alt+A' : 'Alt+S');
        assert.equal($('moodleInsertKey').value, code === 'KeyA' ? 'Alt+I' : 'Alt+A');
        assert.deepEqual(writes, []);

        const env = fixture(), { data, chrome } = env;
        data[key].moodle = { ...keys, providerMode: 'moodush', displayMode: 'sidebar' };
        const w = page(t, quiz + 'attempt.php?attempt=54', choice);
        const live = liveUI(w), imports = [], urls = [];
        await startBus(chrome, async url => { urls.push(url); return Response.json({}); });
        const [bus] = chrome.runtime.onMessage.listeners;
        const url = w.location.href;
        await bus({ topic: 'quiz-bootstrap' }, { id: chrome.runtime.id, tab: { id: 1, url }, url });
        const [q] = await parser.parseQuestions(w.document);
        const answerKey = await parser.answerKey(q, 'Green');
        const stop = registerLmsV3WorkerPort({ chrome, fetch: async url => {
            urls.push(url);
            const results = url.endsWith('/query') ? [{ ref: q.ref, status: 'hit', autoAllowed: true, matchSource: 'exact',
                matchedQuestionKey: q.question.questionKey, answers: [{ answerKey, response: 'Green',
                    verified: 5, incorrect: 0, conflicts: 0 }] }] : [];
            return Response.json({ results });
        } });
        t.after(stop);
        const ctrl = await moodle.start({ chrome, document: w.document, facade, createUI: live.createUI,
            loadLegacy: async path => imports.push(path),
            createClient: opts => createClient({ ...opts, connect: () => port(chrome, w.location.href) }),
        });
        t.after(() => ctrl.dispose());
        if (code === 'Escape') {
            const [ui] = live.instances;
            const dialog = w.document.createElement('dialog');
            dialog.open = true;
            w.document.body.append(dialog);
            assert.equal(press(w, code), true);
            assert.equal(ui.getState().isOpen, true);
            dialog.remove();
            assert.equal(press(w, code), true);
            await tick();
            assert.equal(ui.getState().isOpen, false);
            assert.equal(ui.isHidden(), false);
            assert.equal(w.sessionStorage.getItem('moodush.moodle.hidden'), null);
            assert.equal(w.document.querySelector(':checked'), null);
        }
        await checkHidden(env, w, live, 'moodle', code === 'Escape' ? 'KeyS' : code);
        assert.equal(w.document.querySelector(':checked'), null);
        // Positive control: the same hit can be applied on a distinct insert key.
        await update(env, { moodle: { ...data[key].moodle, insertHotkey: 'Alt+KeyI' } });
        press(w, 'KeyI');
        await waitFor(() => w.document.querySelector(':checked'));
        assert.equal(w.document.querySelector(':checked')?.id, 'b');
        assert.deepEqual(imports, []);
        assert.ok(urls.some(url => url.endsWith('/query')));
        assert.ok(urls.every(url => new URL(url).hostname !== 'syncshare.naloaty.me'));

        const legacy = page(t, quiz + 'attempt.php?attempt=55', '<button class="icon magic"></button>');
        const raw = { ...data[key], moodle: { ...keys, providerMode: 'syncshare' } };
        legacy.ParamExtSettings = { ...facade, getSettings: async () => facade.normalizeSettings(raw) };
        legacy.chrome = chrome;
        let inserted = 0;
        legacy.ParamExtMoodleAutoInsert = { apply: () => ++inserted };
        await legacy.eval(fs.readFileSync('js/content_logic.js', 'utf8'));
        const button = legacy.document.querySelector('button');
        assert.equal(button.style.display, '');
        press(legacy, code);
        assert.equal(button.style.display, 'none');
        assert.equal(inserted, 0);
    });
}

test('Stepik keeps the live stick hidden through theme and display changes', async t => {
    const env = fixture(), { data, chrome } = env;
    data[key].platforms.stepik = { enabled: true };
    data[key].stepik = { collectEnabled: true, displayMode: 'popover' };
    const fixtures = require('./fixtures/stepik/stepik_fixtures.json');
    const c = fixtures.cases.choice_single_18269;
    const w = page(t, c.url, `<article class="step-show"><div class="quiz-show step-view">
        <div class="quiz-layout-head"><div class="step-inner"><div class="html-content rich-text-viewer">
        <p>${c.segments[0]}</p></div></div></div><div class="attempt-main"><div class="attempt-wrapper">
        <div class="attempt-wrapper__plugin choice-quiz"><div class="quiz-plugin__content"><div class="quiz-component choice-quiz">
        ${c.dataset.options.map(opt => `<label class="s-radio"><input type="radio" class="s-radio__input">
            <span class="choice-quiz-show__option">${opt}</span></label>`).join('')}
        </div></div></div></div></div></div></article>`);
    const live = liveUI(w);
    const ctrl = await stepik.start({ chrome, facade, document: w.document, window: w, createUI: live.createUI,
        createClient: () => ({ send: async () => [], dispose() {} }) });
    t.after(() => ctrl.dispose());
    function emit(resource, item) {
        w.dispatchEvent(new w.MessageEvent('message', { source: w, origin: w.location.origin,
            data: { type: 'MOODUSH_STEPIK_API_EVENT', v: 1, generation: ctrl.getGeneration(),
                resource, method: 'GET', items: [item] } }));
    }
    for (const name of ['unit', 'section', 'lesson']) emit(name + 's', fixtures.metadata[name]);
    emit('steps', c.step);
    emit('attempts', { id: 501, step: 18269, status: 'active', dataset: c.dataset });
    await ctrl.evaluateNow();
    await checkHidden(env, w, live, 'stepik');
});

test('OpenEdu keeps the live stick hidden through theme and display changes', async t => {
    const env = fixture(), { data, chrome } = env;
    data[key] = facade.normalizeSettings({ ...data[key], openedu: { displayMode: 'popover' } });
    const w = page(t, 'https://courses.openedu.ru/course/', '');
    const live = liveUI(w);
    w.chrome = chrome;
    w.ParamExtSettings = { ...facade, getSettings: async () => data[key], hasConsent: async () => true };
    w.MoodushStickUI = { ...stick, createMoodushStickUI: live.createUI };
    w.eval(fs.readFileSync('js/openedu_shared.js', 'utf8'));
    w.eval(fs.readFileSync('js/openedu_content.js', 'utf8'));
    await tick();
    await checkHidden(env, w, live, 'openedu');
});
