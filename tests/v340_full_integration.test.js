'use strict';
const { uiFor, hostSelector, stickShadow } = require('./stick_ui_dom_helpers.js');

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');

const REPO = path.resolve(__dirname, '..');
const SettingsFacade = require('../js/core/settings_facade.js');
const MoodushStickUI = require('../js/ui/moodush_stick_ui.js');
const MoodushScreenshot = require('../js/ui/moodush_screenshot.js');
const MoodleParser = require('../js/adapters/moodle_v2_parser.js');
const MoodleContent = require('../js/adapters/moodle_v2_content.js');
const MoodleLegacyGate = require('../js/adapters/moodle_legacy_gate.js');
const LmsV3Client = require('../js/core/lms_v3_client.js');

// =============================================================================
// 1. Real manifest.json 3-point integration contract & strict parity
// =============================================================================
test('v3.4.0 integration #1: manifest.json wires Moodle V2 content scripts, web_accessible_resources, is v3.5.4, and keeps strict Buffer.equals parity', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(REPO, 'manifest.json'), 'utf8'));
    assert.equal(manifest.version, '3.5.4');
    assert.deepEqual(manifest.permissions, ['storage', 'contextMenus', 'alarms']);
    assert.deepEqual(manifest.host_permissions, ['<all_urls>']);

    const moodleEntry = manifest.content_scripts.find(
        (cs) => Array.isArray(cs.matches) && cs.matches.includes('*://*/*mod/quiz/attempt.php*')
    );
    assert.ok(moodleEntry, 'Moodle attempt/review content script registration exists');
    assert.deepEqual(moodleEntry.js, [
        'js/build_config.js',
        'js/core/moodle_auto_policy.js',
        'js/core/settings_facade.js',
        'js/platform_settings.js',
        'js/telemetry.js',
        'js/core/lms_runtime.js',
        'js/core/lms_v3_client.js',
        'js/adapters/moodle_v2_parser.js',
        'js/adapters/moodle_legacy_gate.js',
        'js/ui/moodush_screenshot.js',
        'js/core/announcements.js',
        'js/ui/moodush_stick_ui.js',
        'js/adapters/moodle_legacy_auto.js',
        'js/adapters/moodle_v2_summary.js',
        'js/adapters/moodle_v2_content.js'
    ]);
    assert.equal(moodleEntry.run_at, 'document_idle');

    const war = manifest.web_accessible_resources[1];
    assert.deepEqual(manifest.web_accessible_resources[0].matches, ['https://openedu.ru/*', 'https://*.openedu.ru/*']);
    assert.deepEqual(manifest.web_accessible_resources[0].resources, ['css/widgets/openedu_stick.css']);
    assert.ok(war, 'web_accessible_resources exists');
    assert.equal(war.use_dynamic_url, true);
    for (const res of ['js/commons.js', 'js/quiz_attempt.js', 'js/content_logic.js']) {
        assert.ok(war.resources.includes(res), `web_accessible_resources includes ${res}`);
    }

    // Strict Buffer.equals parity
    const cssBuf = fs.readFileSync(path.join(REPO, 'css/widgets/moodush_stick_shadow.css'));
    const jsBuf = fs.readFileSync(path.join(REPO, 'js/ui/moodush_stick_ui.js'));
    assert.equal(cssBuf.equals(Buffer.from(MoodushStickUI.DEFAULT_SHADOW_CSS, 'utf8')), true);
    const previewHtml = fs.readFileSync(path.join(REPO, 'docs/stick-ui-preview.html'), 'utf8');
    const tag = '<script data-moodush-bundle="inline">';
    const s = previewHtml.indexOf(tag) + tag.length;
    const e = previewHtml.indexOf('</script>', s);
    assert.equal(jsBuf.equals(Buffer.from(previewHtml.slice(s, e), 'utf8')), true);
});

// =============================================================================
// 2. Real background_worker.js hosting all 3 ports simultaneously
// =============================================================================
test('v3.4.0 integration #2: background_worker.js co-hosts moodush.settings.v3, moodush.capture.v1 (OpenEdu + Moodle platform binding), and moodush.lms.v3 without conflict', async () => {
    const connectListeners = [];
    const fetchCalls = [];
    const captureCalls = [];
    const storageData = {
        moodushConsentV1: { accepted: true }, paramExtPlatformSettingsV2: SettingsFacade.normalizeSettings({
            platforms: { openedu: { enabled: true }, moodle: { enabled: true } },
            backend: {
                openedu: { apiBaseUrl: 'https://paramext.ruka.me/api', apiToken: 'INTEGRATION-TOKEN-340' }
            },
            openedu: { displayMode: 'sidebar', screenshotButtonEnabled: true },
            moodle: { providerMode: 'moodush', displayMode: 'popover', collectEnabled: true, screenshotButtonEnabled: false }
        })
    };
    let activeTab = { id: 21, windowId: 7, active: true, url: 'https://elearn.urfu.ru/mod/quiz/attempt.php?attempt=10&cmid=55' };

    const sandbox = {
        self: null,
        globalThis: null,
        URL,
        AbortController,
        setTimeout,
        clearTimeout,
        btoa: (str) => Buffer.from(str, 'binary').toString('base64'),
        atob: (str) => Buffer.from(str, 'base64').toString('binary'),
        Blob: globalThis.Blob,
        createImageBitmap: async () => ({ width: 2000, height: 1400, close() {} }),
        OffscreenCanvas: class MockOffscreenCanvas {
            constructor(w, h) { this.width = w; this.height = h; }
            getContext() { return { drawImage() {} }; }
            async convertToBlob() {
                return { arrayBuffer: async () => new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]).buffer };
            }
        },
        fetch: async (url, init) => {
            fetchCalls.push({ url: String(url), init });
            return {
                ok: true,
                status: 200,
                headers: { get: () => null },
                text: async () => JSON.stringify({ items: [] }),
                json: async () => ({ items: [] })
            };
        },
        addEventListener() {},
        importScripts(...files) {
            for (const f of files) {
                if (f === 'background.js') continue;
                const full = path.join(REPO, 'js', f);
                vm.runInContext(fs.readFileSync(full, 'utf8'), ctx);
            }
        },
        chrome: {
            runtime: {
                id: 'moodush-integrated-id',
                lastError: null,
                getURL: (p) => 'chrome-extension://moodush-integrated-id' + p,
                onInstalled: { addListener() {} },
                onStartup: { addListener() {} },
                onConnect: { addListener(fn) { connectListeners.push(fn); } },
                onMessage: { addListener() {} }
            },
            storage: {
                local: {
                    get(keys, cb) {
                        const out = {};
                        const list = Array.isArray(keys) ? keys : [keys];
                        for (const k of list) if (k in storageData) out[k] = JSON.parse(JSON.stringify(storageData[k]));
                        if (cb) cb(out);
                        return Promise.resolve(out);
                    },
                    set(items, cb) {
                        Object.assign(storageData, JSON.parse(JSON.stringify(items)));
                        if (cb) cb();
                        return Promise.resolve();
                    }
                }
            },
            tabs: {
                create() {},
                query(_q, cb) { cb([]); },
                get(id, cb) { cb(id === activeTab.id ? Object.assign({}, activeTab) : null); },
                update() {},
                onRemoved: { addListener() {} },
                captureVisibleTab(winId, _opts, cb) {
                    captureCalls.push(winId);
                    cb('data:image/png;base64,iVBORw0KGgo=');
                }
            },
            windows: { update() {} }
        }
    };
    sandbox.self = sandbox;
    sandbox.globalThis = sandbox;
    const ctx = vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(path.join(REPO, 'js/background_worker.js'), 'utf8'), ctx);

    assert.ok(connectListeners.length >= 2, 'both background_worker.js and lms_v3_worker_bridge.js registered onConnect listeners');

    function openPort(name, sender) {
        const msgListeners = [];
        const discListeners = [];
        const received = [];
        let disconnected = false;
        const port = {
            name,
            sender,
            received,
            get disconnected() { return disconnected; },
            disconnect() {
                disconnected = true;
                discListeners.forEach((fn) => fn());
            },
            postMessage(m) { received.push(m); },
            onMessage: { addListener(fn) { msgListeners.push(fn); } },
            onDisconnect: { addListener(fn) { discListeners.push(fn); } },
            send(m) { msgListeners.forEach((fn) => fn(m)); }
        };
        connectListeners.forEach((fn) => fn(port));
        return port;
    }

    // A. moodush.capture.v1 binds Moodle tab URL strictly to moodle.screenshotButtonEnabled (OpenEdu=true does NOT unlock Moodle!)
    const capPort = openPort('moodush.capture.v1', {
        id: 'moodush-integrated-id',
        tab: { id: 21, windowId: 7 },
        frameId: 0
    });
    const origCapPost = capPort.postMessage.bind(capPort);
    capPort.postMessage = (m) => {
        origCapPost(m);
        if (m.type === 'CAPTURE_RPC') {
            if (m.action === 'HIDE_UI') {
                capPort.send({ type: 'CAPTURE_RPC_REPLY', callId: m.callId, result: { ok: true } });
            } else if (m.action === 'PREPARE_LOCAL_TARGET') {
                capPort.send({
                    type: 'CAPTURE_RPC_REPLY',
                    callId: m.callId,
                    result: { ok: true, rect: { left: 40, top: 100, width: 620, height: 180 }, viewport: { width: 1200, height: 800 }, dpr: 2, stickyTop: 60 }
                });
            }
        }
    };
    capPort.send({ type: 'CAPTURE_REGISTER', frameSyncId: 'moodle-top', platform: 'moodle' });

    const awaitCapture = async (reqId, platformArg) => {
        capPort.send({ type: 'CAPTURE_QUESTION', requestId: reqId, platform: platformArg, target: { mode: 'local', questionRef: { id: 'q1' } } });
        for (let i = 0; i < 40; i++) {
            await new Promise((r) => setTimeout(r, 5));
            const m = capPort.received.find((x) => x.type === 'CAPTURE_QUESTION_RESULT' && x.requestId === reqId);
            if (m) return m.result;
        }
        throw new Error('capture timeout');
    };

    // Even if caller claims platform='openedu' on a Moodle URL, worker resolves 'moodle' and rejects while moodle.screenshotButtonEnabled=false!
    const deniedMoodle = await awaitCapture('m-deny', 'openedu');
    assert.equal(deniedMoodle.ok, false);
    assert.equal(deniedMoodle.reason, 'not_opted_in');
    assert.equal(captureCalls.length, 0);

    // B. Use moodush.settings.v3 port to enable moodle.screenshotButtonEnabled = true
    const setPort = openPort('moodush.settings.v3', { id: 'moodush-integrated-id' });
    setPort.send({
        type: 'MOODUSH_SETTINGS_MUTATE',
        requestId: 'set-1',
        op: 'patch',
        payload: { patch: { moodle: { screenshotButtonEnabled: true } } }
    });
    await new Promise((r) => setTimeout(r, 30));
    const setReply = setPort.received.find((x) => x.requestId === 'set-1');
    assert.equal(setReply?.ok, true);
    assert.equal(storageData.paramExtPlatformSettingsV2.moodle.screenshotButtonEnabled, true);

    // Now Moodle capture succeeds via SW OffscreenCanvas!
    const okMoodle = await awaitCapture('m-ok', 'moodle');
    assert.equal(okMoodle.ok, true);
    assert.equal(captureCalls.length, 1);
    assert.ok(okMoodle.croppedDataUrl.startsWith('data:image/png;base64,'));

    // C. moodush.lms.v3 port dispatches /api/v3/lms/query with Bearer token from backend.openedu.apiToken
    const lmsPort = openPort('moodush.lms.v3', {
        id: 'moodush-integrated-id',
        tab: { id: 21, windowId: 7 },
        frameId: 0,
        url: 'https://elearn.urfu.ru/mod/quiz/attempt.php?attempt=10&cmid=55'
    });
    lmsPort.send({ id: 1, op: 'query', payload: { scope: { platform: 'moodle', siteHost: 'elearn.urfu.ru' }, items: [] } });
    for (let i = 0; i < 40 && !lmsPort.received.length; i++) {
        await new Promise((r) => setTimeout(r, 5));
    }
    assert.equal(lmsPort.received[0]?.ok, true);
    assert.equal(fetchCalls.length, 1);
    assert.match(fetchCalls[0].url, /\/v3\/lms\/query$/);
    assert.equal(fetchCalls[0].init.headers.Authorization, 'Bearer INTEGRATION-TOKEN-340');

    // Item 199 P1-2 / P2-3: public read-only Moodle rules must use the worker fetch receiver.
    const raw = storageData.paramExtPlatformSettingsV2;
    raw.moodle.collectEnabled = false;
    raw.stepik = { enabled: true, collectEnabled: false };
    const getRules = platform => ctx.handleWorkerSettingsMutate({ op: 'getLmsRuntimeRules', payload: { platform } });
    let requests = 0;
    ctx.AbortSignal = AbortSignal;
    ctx.TextEncoder = TextEncoder;
    ctx.fetch = async function (url, init) {
        assert.equal(this.chrome, sandbox.chrome);
        assert.equal(url, 'https://paramext.ruka.me/api/v3/lms/rules');
        assert.equal(Object.keys(init.headers).length, 0);
        requests++;
        return Response.json({ schemaVersion: 1, version: 1, defaults: { stripTextPatterns: ['Noise'] },
            platforms: { moodle: {}, stepik: {} }, siteOverrides: {} });
    };
    delete storageData.moodushConsentV1;
    for (const platform of ['moodle', 'stepik']) assert.equal((await getRules(platform)).ok, false);
    assert.equal(requests, 0);
    storageData.moodushConsentV1 = { accepted: true };
    const reply = await getRules('moodle');
    assert.equal(reply.ok, true);
    assert.deepEqual(reply.rules.defaults.stripTextPatterns, ['Noise']);
    assert.equal((await getRules('stepik')).ok, true);
    raw.moodle.providerMode = 'syncshare';
    assert.equal((await getRules('moodle')).ok, true);
    raw.moodle.providerMode = 'moodush';
    raw.platforms.moodle.enabled = false;
    assert.equal((await getRules('moodle')).ok, false);
    assert.equal(requests, 1);
});

// =============================================================================
// 3. Item 131 P2 + Item 130 P2 regressions
// =============================================================================
test('v3.4.0 integration #3: Item 131 P2 (3-word shortanswer accepted, prefilled invalid text never overwritten) & Item 130 P2 (screenshot error survives setQuestions)', async () => {
    // Part A: Item 131 P2
    const html = fs.readFileSync(path.join(REPO, 'tests/fixtures/moodle_4_attempt.html'), 'utf8');
    const dom = new JSDOM(html, { url: 'https://elearn.urfu.ru/mod/quiz/attempt.php?attempt=99&cmid=42' });
    try {
        const doc = dom.window.document;
        const input = doc.querySelector('.shortanswer input[type="text"]');
        // 1. Legitimate 3-word educational answers pass parsing & selection
        input.value = 'Лев Николаевич Толстой';
        let [q] = await MoodleParser.parseQuestions(doc);
        assert.equal(q.selected, 'Лев Николаевич Толстой');

        input.value = 'Central Processing Unit';
        [q] = await MoodleParser.parseQuestions(doc);
        assert.equal(q.selected, 'Central Processing Unit');

        // 2. PII email still blocked for collection (selected === null), YET applyMoodleAnswer refuses to treat prefilled text field as empty!
        input.value = 'student@example.edu';
        [q] = await MoodleParser.parseQuestions(doc);
        assert.equal(q.selected, null, 'email stays blocked from collection');
        const applyRes = await MoodleParser.applyMoodleAnswer(q, 'Central Processing Unit');
        assert.equal(applyRes.status, 'failed');
        assert.equal(applyRes.reason, 'manual_input', 'prefilled text input must NEVER be treated as empty');
        assert.equal(input.value, 'student@example.edu', 'user text untouched');
    } finally {
        dom.window.close();
    }

    // Part B: Item 130 P2 — screenshot error persists across immediate setQuestions rerender
    const uiDom = new JSDOM('<!doctype html><body></body>', { url: 'https://apps.openedu.ru/course/test' });
    const w = uiDom.window;
    w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
    const ui = MoodushStickUI.createMoodushStickUI({
        document: w.document,
        displayMode: 'sidebar',
        initialOpen: true,
        screenshotButtonEnabled: true,
        onScreenshotQuestion: async () => ({ ok: false, reason: 'missing_target', message: 'Вопрос не найден на экране' })
    });
    try {
        ui.setQuestions([
            { id: 'q1', number: 1, prompt: 'Вопрос 1', answers: [] },
            { id: 'q2', number: 2, prompt: 'Вопрос 2', answers: [] }
        ]);
        const sr = ui.getShadowRoot();
        sr.querySelector('[data-testid="screenshot-question-btn"]').click();
        await new Promise((r) => setTimeout(r, 20));
        assert.equal(sr.querySelector('[data-testid="apply-all-status"]').textContent, 'Вопрос не найден на экране');

        // Immediately remove q1 via setQuestions -> screenshot error MUST survive!
        ui.setQuestions([{ id: 'q2', number: 1, prompt: 'Вопрос 2', answers: [] }]);
        assert.equal(
            sr.querySelector('[data-testid="apply-all-status"]').textContent,
            'Вопрос не найден на экране',
            'screenshot error feedback must NOT be overwritten immediately by setQuestions'
        );
    } finally {
        ui.destroy();
        uiDom.window.close();
    }
});

// =============================================================================
// 4. Moodle V2 controller wired directly with real MoodushStickUI + MoodushScreenshot port + Popup ping/show
// =============================================================================
test('v3.4.0 integration #4: moodle_v2_content wires real MoodushStickUI, real MoodushScreenshot port client, and MOODUSH_PING_TAB/SHOW_STICK', async () => {
    const html = fs.readFileSync(path.join(REPO, 'tests/fixtures/moodle_3_attempt.html'), 'utf8');
    const dom = new JSDOM(html, { url: 'https://elearn.urfu.ru/learn/mod/quiz/attempt.php?attempt=77&cmid=731' });
    const w = dom.window;
    w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
    w.MoodushStickUI = MoodushStickUI;
    w.MoodushScreenshot = MoodushScreenshot;
    w.MoodushSettingsFacade = SettingsFacade;

    const msgListeners = [];
    const connectedPorts = [];
    const stored = {
        moodushConsentV1: { accepted: true }, paramExtPlatformSettingsV2: SettingsFacade.normalizeSettings({
            platforms: { moodle: { enabled: true }, openedu: { enabled: true } },
            backend: { openedu: { apiBaseUrl: 'https://paramext.ruka.me/api', apiToken: 'TOK' } },
            moodle: { providerMode: 'moodush', displayMode: 'sidebar', collectEnabled: true, screenshotButtonEnabled: true }
        })
    };

    const mockChrome = {
        runtime: {
            id: 'moodush-test',
            onMessage: {
                addListener(fn) { msgListeners.push(fn); },
                removeListener(fn) { const i = msgListeners.indexOf(fn); if (i >= 0) msgListeners.splice(i, 1); }
            },
            connect({ name }) {
                const port = {
                    name,
                    posted: [],
                    postMessage(m) { this.posted.push(m); },
                    disconnect() {},
                    onMessage: { addListener() {} },
                    onDisconnect: { addListener() {} }
                };
                connectedPorts.push(port);
                return port;
            }
        },
        storage: {
            local: {
                async get(k) {
                    const keys = Array.isArray(k) ? k : [k];
                    const out = {};
                    keys.forEach((key) => { if (key in stored) out[key] = JSON.parse(JSON.stringify(stored[key])); });
                    return out;
                },
                async set(items) { Object.assign(stored, JSON.parse(JSON.stringify(items))); }
            },
            onChanged: { addListener() {}, removeListener() {} }
        }
    };

    const prevStick = globalThis.MoodushStickUI;
    const prevShot = globalThis.MoodushScreenshot;
    globalThis.MoodushStickUI = MoodushStickUI;
    globalThis.MoodushScreenshot = MoodushScreenshot;

    let ctrl;
    try {
        ctrl = await MoodleContent.start({
            document: w.document,
            chrome: mockChrome,
            facade: SettingsFacade,
            loadLegacy: async () => { throw new Error('legacy must NOT load in providerMode=moodush'); },
            createClient: () => ({
                send: async () => [],
                dispose() {}
            })
        });
        await new Promise((r) => setTimeout(r, 40));

        // Capture port connected for platform='moodle'!
        const capPort = connectedPorts.find((p) => p.name === 'moodush.capture.v1');
        assert.ok(capPort, 'Moodle V2 connected moodush.capture.v1 port when screenshotButtonEnabled=true');
        assert.equal(capPort.posted[0]?.type, 'CAPTURE_REGISTER');
        assert.equal(capPort.posted[0]?.platform, 'moodle');

        // Real MoodushStickUI mounted with sidebar + camera buttons!
        const rootHost = w.document.querySelector(hostSelector(w.document, 'root'));
        assert.ok(rootHost && stickShadow(rootHost), 'real MoodushStickUI mounted on Moodle');
        assert.ok(stickShadow(rootHost).querySelector('[data-testid="stick-panel"]'));
        assert.ok(stickShadow(rootHost).querySelectorAll('[data-testid="screenshot-question-btn"]').length >= 1);

        // Alt+S hides UI, MOODUSH_PING_TAB reports hidden:true, MOODUSH_SHOW_STICK restores sidebar!
        w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 's', code: 'KeyS', altKey: true, bubbles: true }));
        let pingRes = null;
        msgListeners.forEach((fn) => fn({ type: 'MOODUSH_PING_TAB' }, {}, (r) => { pingRes = r; }));
        assert.equal(pingRes?.platform, 'moodle');
        assert.equal(pingRes?.hidden, true);

        let showRes = null;
        msgListeners.forEach((fn) => fn({ type: 'MOODUSH_SHOW_STICK' }, {}, (r) => { showRes = r; }));
        assert.equal(showRes?.ok, true);
        assert.equal(stickShadow(rootHost).querySelector('[data-testid="stick-panel"]').getAttribute('data-open'), 'true');

        // P1 content guard: History API pushState off /mod/quiz/attempt.php rejects screenshot & unmounts UI (0 port requests, clipboard untouched)!
        let clipboardWrites = 0;
        const prevClipboard = w.navigator.clipboard;
        Object.defineProperty(w.navigator, 'clipboard', {
            configurable: true,
            value: { write: async () => { clipboardWrites++; } }
        });
        const postedBefore = capPort.posted.length;
        w.history.pushState({}, '', '/learn/course/view.php?id=42');
        const camBtn = stickShadow(rootHost).querySelector('[data-testid="screenshot-question-btn"]');
        assert.ok(camBtn);
        // Fire trusted-like direct handler check via button click (content guard runs before port call)
        camBtn.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 25));
        assert.equal(
            capPort.posted.slice(postedBefore).filter((m) => m.type === 'CAPTURE_QUESTION').length,
            0,
            'History API navigation off quiz path must send 0 CAPTURE_QUESTION requests'
        );
        assert.equal(clipboardWrites, 0, 'clipboard must stay untouched after History API navigation off quiz path');
        assert.equal(w.document.querySelector(hostSelector(w.document, 'root')), null, 'Moodle V2 UI unmounts when URL leaves quiz path');
        if (prevClipboard !== undefined) {
            Object.defineProperty(w.navigator, 'clipboard', { configurable: true, value: prevClipboard });
        }
    } finally {
        ctrl?.dispose();
        globalThis.MoodushStickUI = prevStick;
        globalThis.MoodushScreenshot = prevShot;
        dom.window.close();
    }
});

// =============================================================================
// 5. P1 strict URL binding in background_worker.js (missing/malformed/unsupported/suffix/mid-capture URL change)
// =============================================================================
test('v3.4.0 integration #5: moodush.capture.v1 rejects missing, malformed, unsupported, suffix-bypass, and mid-capture changed URLs with 0 captureVisibleTab calls', async () => {
    const connectListeners = [];
    const captureCalls = [];
    let storageReads = 0;
    const storageData = {
        moodushConsentV1: { accepted: true }, paramExtPlatformSettingsV2: SettingsFacade.normalizeSettings({
            platforms: { openedu: { enabled: true }, moodle: { enabled: true } },
            openedu: { displayMode: 'sidebar', screenshotButtonEnabled: true },
            moodle: { providerMode: 'moodush', displayMode: 'sidebar', collectEnabled: true, screenshotButtonEnabled: true }
        })
    };
    let activeTab = { id: 33, windowId: 9, active: true, url: '' };
    let mutateTabUrlDuringPrepare = null;

    const sandbox = {
        self: null,
        globalThis: null,
        URL,
        AbortController,
        setTimeout,
        clearTimeout,
        btoa: (str) => Buffer.from(str, 'binary').toString('base64'),
        atob: (str) => Buffer.from(str, 'base64').toString('binary'),
        Blob: globalThis.Blob,
        createImageBitmap: async () => ({ width: 2000, height: 1400, close() {} }),
        OffscreenCanvas: class MockOffscreenCanvas {
            constructor(w, h) { this.width = w; this.height = h; }
            getContext() { return { drawImage() {} }; }
            async convertToBlob() {
                return { arrayBuffer: async () => new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]).buffer };
            }
        },
        addEventListener() {},
        fetch: async () => ({ ok: true, status: 200, headers: { get: () => null }, text: async () => '{}', json: async () => ({}) }),
        importScripts(...files) {
            for (const f of files) {
                if (f === 'background.js') continue;
                vm.runInContext(fs.readFileSync(path.join(REPO, 'js', f), 'utf8'), ctx);
            }
        },
        chrome: {
            runtime: {
                id: 'moodush-strict-url-id',
                lastError: null,
                getURL: (p) => 'chrome-extension://moodush-strict-url-id' + p,
                onInstalled: { addListener() {} },
                onStartup: { addListener() {} },
                onConnect: { addListener(fn) { connectListeners.push(fn); } },
                onMessage: { addListener() {} }
            },
            storage: {
                local: {
                    get(keys, cb) {
                        storageReads++;
                        const out = {};
                        const list = Array.isArray(keys) ? keys : [keys];
                        for (const k of list) if (k in storageData) out[k] = JSON.parse(JSON.stringify(storageData[k]));
                        if (cb) cb(out);
                        return Promise.resolve(out);
                    },
                    set(items, cb) {
                        Object.assign(storageData, JSON.parse(JSON.stringify(items)));
                        if (cb) cb();
                        return Promise.resolve();
                    }
                }
            },
            tabs: {
                create() {},
                query(_q, cb) { cb([]); },
                get(id, cb) { cb(id === activeTab.id ? Object.assign({}, activeTab) : null); },
                update() {},
                onRemoved: { addListener() {} },
                captureVisibleTab(winId, _opts, cb) {
                    captureCalls.push(winId);
                    cb('data:image/png;base64,iVBORw0KGgo=');
                }
            },
            windows: { update() {} }
        }
    };
    sandbox.self = sandbox;
    sandbox.globalThis = sandbox;
    const ctx = vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(path.join(REPO, 'js/background_worker.js'), 'utf8'), ctx);

    // Direct function contract checks
    assert.equal(sandbox.resolveCapturePlatform(''), null);
    assert.equal(sandbox.resolveCapturePlatform(undefined), null);
    assert.equal(sandbox.resolveCapturePlatform('not-a-url'), null);
    assert.equal(sandbox.resolveCapturePlatform('chrome-extension://abc/mod/quiz/attempt.php'), null);
    assert.equal(sandbox.resolveCapturePlatform('file:///learn/mod/quiz/attempt.php'), null);
    assert.equal(sandbox.resolveCapturePlatform('https://elearn.urfu.ru/learn/course/view.php?id=42'), null);
    assert.equal(sandbox.resolveCapturePlatform('https://elearn.urfu.ru/learn/mod/quiz/attempt.phpfoo'), null);
    assert.equal(sandbox.resolveCapturePlatform('https://elearn.urfu.ru/learn/mod/quiz/review.php/extra'), null);
    assert.equal(sandbox.resolveCapturePlatform('https://elearn.urfu.ru/learn/mod/quiz/attempt.php?attempt=237&cmid=731'), 'moodle');
    assert.equal(sandbox.resolveCapturePlatform('https://elearn.urfu.ru/learn/mod/quiz/review.php?attempt=237'), 'moodle');
    assert.equal(sandbox.resolveCapturePlatform('https://apps.openedu.ru/learning/course/x'), 'openedu');
    assert.equal(sandbox.resolveCapturePlatform('https://openedu.ru/course/x'), 'openedu');
    assert.equal(await sandbox.isScreenshotOptedInForPlatform(null), false, 'null platform never falls back to openedu');
    assert.equal(await sandbox.isScreenshotOptedInForPlatform('unknown'), false, 'unknown platform never falls back to openedu');

    // Connect capture port
    const msgListeners = [];
    const discListeners = [];
    const received = [];
    const capPort = {
        name: 'moodush.capture.v1',
        sender: { id: 'moodush-strict-url-id', tab: { id: 33, windowId: 9 }, frameId: 0 },
        received,
        disconnect() { discListeners.forEach((fn) => fn()); },
        postMessage(m) {
            received.push(m);
            if (m.type === 'CAPTURE_RPC') {
                if (m.action === 'HIDE_UI') {
                    msgListeners.forEach((fn) => fn({ type: 'CAPTURE_RPC_REPLY', callId: m.callId, result: { ok: true } }));
                } else if (m.action === 'PREPARE_LOCAL_TARGET') {
                    if (mutateTabUrlDuringPrepare !== null) {
                        activeTab = Object.assign({}, activeTab, { url: mutateTabUrlDuringPrepare });
                        mutateTabUrlDuringPrepare = null;
                    }
                    msgListeners.forEach((fn) => fn({
                        type: 'CAPTURE_RPC_REPLY',
                        callId: m.callId,
                        result: { ok: true, rect: { left: 40, top: 100, width: 620, height: 180 }, viewport: { width: 1200, height: 800 }, dpr: 2, stickyTop: 60 }
                    }));
                }
            }
        },
        onMessage: { addListener(fn) { msgListeners.push(fn); } },
        onDisconnect: { addListener(fn) { discListeners.push(fn); } },
        send(m) { msgListeners.forEach((fn) => fn(m)); }
    };
    connectListeners.forEach((fn) => fn(capPort));
    capPort.send({ type: 'CAPTURE_REGISTER', frameSyncId: 'moodle-top', platform: 'moodle' });

    const runCapture = async (reqId, platformArg) => {
        capPort.send({ type: 'CAPTURE_QUESTION', requestId: reqId, platform: platformArg, target: { mode: 'local', questionRef: { id: 'q1' } } });
        for (let i = 0; i < 40; i++) {
            await new Promise((r) => setTimeout(r, 5));
            const m = received.find((x) => x.type === 'CAPTURE_QUESTION_RESULT' && x.requestId === reqId);
            if (m) return m.result;
        }
        throw new Error('capture timeout: ' + reqId);
    };

    // 1..5: Missing, malformed, non-http, unsupported course view, and suffix bypass — rejected BEFORE reading storage & with 0 captures!
    const badUrls = [
        ['missing-empty', ''],
        ['missing-undef', undefined],
        ['malformed', 'http://[invalid'],
        ['non-http', 'chrome-extension://moodush-strict-url-id/mod/quiz/attempt.php'],
        ['course-view-claim-moodle', 'https://elearn.urfu.ru/learn/course/view.php?id=42', 'moodle'],
        ['course-view-claim-openedu', 'https://elearn.urfu.ru/learn/course/view.php?id=42', 'openedu'],
        ['suffix-bypass', 'https://elearn.urfu.ru/learn/mod/quiz/attempt.phpfoo', 'moodle']
    ];
    for (const [label, url, claimed] of badUrls) {
        activeTab = { id: 33, windowId: 9, active: true, url };
        const readsBefore = storageReads;
        const res = await runCapture('bad-' + label, claimed || 'moodle');
        assert.equal(res.ok, false, label + ' must be rejected');
        assert.equal(res.reason, 'unsupported_url', label + ' must return unsupported_url');
        assert.equal(storageReads, readsBefore, label + ' must reject before reading opt-in permissions');
        assert.equal(captureCalls.length, 0, label + ' must never call captureVisibleTab');
    }

    // 6: Mid-capture URL changes via History API / navigation during PREPARE_LOCAL_TARGET
    // (course view, attempt=237 -> attempt=238, and attempt.php -> review.php) -> url_changed, 0 captureVisibleTab calls, UI restored in finally!
    const midCaptureTransitions = [
        ['course-view', 'https://elearn.urfu.ru/learn/course/view.php?id=42'],
        ['other-attempt', 'https://elearn.urfu.ru/learn/mod/quiz/attempt.php?attempt=238&cmid=731'],
        ['switch-review', 'https://elearn.urfu.ru/learn/mod/quiz/review.php?attempt=237&cmid=731']
    ];
    for (const [label, nextUrl] of midCaptureTransitions) {
        activeTab = { id: 33, windowId: 9, active: true, url: 'https://elearn.urfu.ru/learn/mod/quiz/attempt.php?attempt=237&cmid=731' };
        mutateTabUrlDuringPrepare = nextUrl;
        const restoreCountBefore = received.filter((m) => m.type === 'CAPTURE_RESTORE_UI').length;
        const changedRes = await runCapture('mid-capture-nav-' + label, 'moodle');
        assert.equal(changedRes.ok, false, label + ' must fail');
        assert.equal(changedRes.reason, 'url_changed', label + ' must return url_changed');
        assert.equal(captureCalls.length, 0, label + ' must prevent captureVisibleTab');
        assert.equal(
            received.filter((m) => m.type === 'CAPTURE_RESTORE_UI').length,
            restoreCountBefore + 1,
            label + ' must still dispatch CAPTURE_RESTORE_UI in finally after url_changed abort'
        );
    }
});

// =============================================================================
// 6. P2 end-to-end real adapter PREPARE_LOCAL_TARGET + real SW + real MoodushScreenshot port client:
//    mid-scroll History API URL change delivers exact reason='url_changed' immediately (never 6s capture_timeout),
//    and unexpected disconnect() settles pending requests immediately with reason='port_disconnected'
// =============================================================================
test('v3.4.0 integration #6: real adapter PREPARE_LOCAL_TARGET mid-scroll URL change returns exact url_changed immediately & disconnect() settles pending immediately', async () => {
    const MoodleContent = require(path.join(REPO, 'js/adapters/moodle_v2_content.js'));
    const MoodushStickUI = require(path.join(REPO, 'js/ui/moodush_stick_ui.js'));
    const MoodushScreenshot = require(path.join(REPO, 'js/ui/moodush_screenshot.js'));

    // Part A: Real background_worker.js <-> real moodle_v2_content.js + MoodushScreenshot over bidirectional port
    for (const [label, nextPath] of [
        ['attempt-237-to-238', '/learn/mod/quiz/attempt.php?attempt=238&cmid=731'],
        ['attempt-to-review', '/learn/mod/quiz/review.php?attempt=237&cmid=731']
    ]) {
        const html = fs.readFileSync(path.join(REPO, 'tests/fixtures/moodle_3_attempt.html'), 'utf8');
        const dom = new JSDOM(html, { url: 'https://elearn.urfu.ru/learn/mod/quiz/attempt.php?attempt=237&cmid=731' });
        const w = dom.window;
        if (!w.crypto?.subtle) Object.defineProperty(w, 'crypto', { value: globalThis.crypto });
        w.requestAnimationFrame = (cb) => setTimeout(cb, 0);

        const swConnectListeners = [];
        const captureCalls = [];
        const storageData = {
            moodushConsentV1: { accepted: true }, paramExtPlatformSettingsV2: SettingsFacade.normalizeSettings({
                platforms: { openedu: { enabled: true }, moodle: { enabled: true } },
                backend: { openedu: { apiBaseUrl: 'https://paramext.ruka.me/api', apiToken: 'TOK-P2' } },
                openedu: { displayMode: 'sidebar', screenshotButtonEnabled: false },
                moodle: { providerMode: 'moodush', displayMode: 'sidebar', collectEnabled: true, screenshotButtonEnabled: true }
            })
        };

        const swSandbox = {
            self: null,
            globalThis: null,
            URL,
            AbortController,
            setTimeout,
            clearTimeout,
            btoa: (str) => Buffer.from(str, 'binary').toString('base64'),
            atob: (str) => Buffer.from(str, 'base64').toString('binary'),
            Blob: globalThis.Blob,
            fetch: async () => ({ ok: true, status: 200, headers: { get: () => null }, text: async () => '{}', json: async () => ({}) }),
            createImageBitmap: async () => ({ width: 2000, height: 1400, close() {} }),
            OffscreenCanvas: class MockOffscreenCanvas {
                constructor(ww, hh) { this.width = ww; this.height = hh; }
                getContext() { return { drawImage() {} }; }
                async convertToBlob() { return { arrayBuffer: async () => new Uint8Array([137, 80, 78, 71]).buffer }; }
            },
            addEventListener() {},
            importScripts(...files) {
                for (const f of files) {
                    if (f === 'background.js') continue;
                    vm.runInContext(fs.readFileSync(path.join(REPO, 'js', f), 'utf8'), swCtx);
                }
            },
            chrome: {
                runtime: {
                    id: 'moodush-p2-id',
                    lastError: null,
                    getURL: (p) => 'chrome-extension://moodush-p2-id' + p,
                    onInstalled: { addListener() {} },
                    onStartup: { addListener() {} },
                    onConnect: { addListener(fn) { swConnectListeners.push(fn); } },
                    onMessage: { addListener() {} }
                },
                storage: {
                    local: {
                        get(keys, cb) {
                            const out = {};
                            const list = Array.isArray(keys) ? keys : [keys];
                            for (const k of list) if (k in storageData) out[k] = JSON.parse(JSON.stringify(storageData[k]));
                            if (cb) cb(out);
                            return Promise.resolve(out);
                        },
                        set(items, cb) {
                            Object.assign(storageData, JSON.parse(JSON.stringify(items)));
                            if (cb) cb();
                            return Promise.resolve();
                        }
                    }
                },
                tabs: {
                    create() {},
                    query(_q, cb) { cb([]); },
                    get(id, cb) { cb(id === 44 ? { id: 44, windowId: 11, active: true, url: w.location.href } : null); },
                    update() {},
                    onRemoved: { addListener() {} },
                    captureVisibleTab(winId, _opts, cb) {
                        captureCalls.push(winId);
                        cb('data:image/png;base64,iVBORw0KGgo=');
                    }
                },
                windows: { update() {} }
            }
        };
        swSandbox.self = swSandbox;
        swSandbox.globalThis = swSandbox;
        const swCtx = vm.createContext(swSandbox);
        vm.runInContext(fs.readFileSync(path.join(REPO, 'js/background_worker.js'), 'utf8'), swCtx);

        // Bidirectional in-memory port pair bridging content <-> SW
        const createPortPair = (name) => {
            const cMsg = [], cDisc = [], sMsg = [], sDisc = [];
            let closed = false;
            const clientPort = {
                name,
                postMessage(m) {
                    if (closed) return;
                    const copy = JSON.parse(JSON.stringify(m));
                    setTimeout(() => { if (!closed) sMsg.forEach((fn) => fn(copy)); }, 0);
                },
                disconnect() {
                    if (closed) return;
                    closed = true;
                    sDisc.forEach((fn) => fn());
                },
                onMessage: { addListener(fn) { cMsg.push(fn); } },
                onDisconnect: { addListener(fn) { cDisc.push(fn); } }
            };
            const swPort = {
                name,
                sender: { id: 'moodush-p2-id', tab: { id: 44, windowId: 11 }, frameId: 0 },
                postMessage(m) {
                    if (closed) return;
                    const copy = JSON.parse(JSON.stringify(m));
                    setTimeout(() => { if (!closed) cMsg.forEach((fn) => fn(copy)); }, 0);
                },
                disconnect() {
                    if (closed) return;
                    closed = true;
                    cDisc.forEach((fn) => fn());
                },
                onMessage: { addListener(fn) { sMsg.push(fn); } },
                onDisconnect: { addListener(fn) { sDisc.push(fn); } }
            };
            swConnectListeners.forEach((fn) => fn(swPort));
            return clientPort;
        };

        const mockContentChrome = {
            runtime: {
                id: 'moodush-p2-id',
                connect: ({ name }) => createPortPair(name),
                onMessage: { addListener() {}, removeListener() {} }
            },
            storage: {
                local: {
                    get: async (k) => {
                        const out = {};
                        const list = Array.isArray(k) ? k : [k];
                        for (const key of list) if (key in storageData) out[key] = JSON.parse(JSON.stringify(storageData[key]));
                        return out;
                    },
                    set: async (v) => Object.assign(storageData, JSON.parse(JSON.stringify(v)))
                },
                onChanged: { addListener() {}, removeListener() {} }
            }
        };

        // Place first question off-screen (top = -250) so PREPARE_LOCAL_TARGET triggers auto-scroll,
        // and mutate History API URL during scrollTo (exact Astra reproducer!)
        const firstQue = w.document.querySelector('.que');
        firstQue.getBoundingClientRect = () => ({ left: 40, top: -250, right: 660, bottom: -50, width: 620, height: 200 });
        w.scrollTo = () => {
            w.history.pushState({}, '', nextPath);
        };

        let capturedOnScreenshot = null;
        let clipboardWrites = 0;
        Object.defineProperty(w.navigator, 'clipboard', {
            configurable: true,
            value: { write: async () => { clipboardWrites++; } }
        });

        const prevStick = globalThis.MoodushStickUI;
        const prevShot = globalThis.MoodushScreenshot;
        globalThis.MoodushStickUI = MoodushStickUI;
        globalThis.MoodushScreenshot = MoodushScreenshot;

        let ctrl;
        try {
            ctrl = await MoodleContent.start({
                document: w.document,
                chrome: mockContentChrome,
                facade: SettingsFacade,
                loadLegacy: async () => { throw new Error('legacy forbidden'); },
                createClient: () => ({ send: async () => [], dispose() {} }),
                createUI: (opts) => {
                    capturedOnScreenshot = opts.onScreenshotQuestion;
                    return MoodushStickUI.createMoodushStickUI(opts);
                }
            });
            await new Promise((r) => setTimeout(r, 40));
            assert.equal(typeof capturedOnScreenshot, 'function');

            const t0 = Date.now();
            const res = await capturedOnScreenshot({ id: 's1', isTrusted: true });
            const elapsedMs = Date.now() - t0;

            assert.equal(res.ok, false, label + ' must fail');
            assert.equal(res.reason, 'url_changed', label + ' must return exact reason url_changed (never capture_timeout/port_disconnected)');
            assert.ok(elapsedMs < 1500, label + ' must settle immediately without 6s timeout, got ' + elapsedMs + 'ms');
            assert.equal(captureCalls.length, 0, label + ' must make 0 captureVisibleTab calls');
            assert.equal(clipboardWrites, 0, label + ' must leave clipboard untouched');
            assert.equal(w.document.querySelectorAll('[' + uiFor(w.document).CAPTURE_ATTRIBUTE + '=true]').length, 0, label + ' must leave 0 hidden hosts');
            assert.equal(w.document.querySelector(hostSelector(w.document, 'root')), null, label + ' must unmount UI cleanly');
        } finally {
            ctrl?.dispose();
            globalThis.MoodushStickUI = prevStick;
            globalThis.MoodushScreenshot = prevShot;
            dom.window.close();
        }
    }

    // Part B: Direct MoodushScreenshot disconnect() settles pending requests immediately with port_disconnected (not 6s capture_timeout)
    const domB = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://elearn.urfu.ru/learn/mod/quiz/attempt.php?attempt=1' });
    try {
        const silentChrome = {
            runtime: {
                connect: () => ({
                    postMessage() {},
                    disconnect() {},
                    onMessage: { addListener() {} },
                    onDisconnect: { addListener() {} }
                })
            }
        };
        const client = MoodushScreenshot.createCapturePortClient({
            document: domB.window.document,
            window: domB.window,
            chrome: silentChrome,
            platform: 'moodle'
        });
        const t0 = Date.now();
        const pendingPromise = client.captureQuestionViaPort({ isTrusted: true, target: { mode: 'local' } });
        client.disconnect();
        const res = await pendingPromise;
        const elapsedMs = Date.now() - t0;
        assert.equal(res.ok, false);
        assert.equal(res.reason, 'port_disconnected');
        assert.ok(elapsedMs < 500, 'disconnect() must settle pending immediately, got ' + elapsedMs + 'ms');
    } finally {
        domB.window.close();
    }
});
