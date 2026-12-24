const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const REPO = path.join(__dirname, '..');
const SettingsFacade = require('../js/core/settings_facade.js');
const MoodushStickUI = require('../js/ui/moodush_stick_ui.js');

function createMockStorage(initial = {}, opts = {}) {
    const store = { moodushConsentV1: { accepted: true }, ...JSON.parse(JSON.stringify(initial)) };
    const listeners = new Set();
    const local = {
        get(keys, cb) {
            let value;
            if (typeof keys === 'string') {
                value = Object.prototype.hasOwnProperty.call(store, keys) ? { [keys]: JSON.parse(JSON.stringify(store[keys])) } : {};
            } else if (Array.isArray(keys)) {
                value = {};
                keys.forEach((k) => {
                    if (Object.prototype.hasOwnProperty.call(store, k)) value[k] = JSON.parse(JSON.stringify(store[k]));
                });
            } else {
                value = JSON.parse(JSON.stringify(store));
            }
            const finish = () => {
                if (typeof cb === 'function') cb(value);
                return value;
            };
            if (opts.asyncDelayMs) {
                return new Promise((resolve) => setTimeout(() => resolve(finish()), opts.asyncDelayMs));
            }
            return Promise.resolve(finish());
        },
        set(values, cb) {
            const doWrite = () => {
                if (opts.failSet) {
                    const err = new Error(opts.failSet);
                    return Promise.reject(err);
                }
                const changes = {};
                Object.keys(values || {}).forEach((k) => {
                    changes[k] = { oldValue: store[k], newValue: JSON.parse(JSON.stringify(values[k])) };
                    store[k] = JSON.parse(JSON.stringify(values[k]));
                });
                if (typeof cb === 'function') cb();
                if (Object.keys(changes).length > 0) {
                    listeners.forEach((fn) => fn(changes, 'local'));
                }
                return Promise.resolve();
            };
            if (opts.asyncDelayMs) {
                return new Promise((resolve, reject) => setTimeout(() => doWrite().then(resolve, reject), opts.asyncDelayMs));
            }
            return doWrite();
        },
        remove(keys, cb) {
            if (opts.failRemove) {
                return Promise.reject(new Error(opts.failRemove));
            }
            const list = Array.isArray(keys) ? keys : [keys];
            list.forEach((k) => { delete store[k]; });
            if (typeof cb === 'function') cb();
            return Promise.resolve();
        }
    };
    const onChanged = {
        addListener(fn) { listeners.add(fn); },
        removeListener(fn) { listeners.delete(fn); },
        emit(changes) { listeners.forEach((fn) => fn(changes, 'local')); }
    };
    return { store, local, onChanged };
}

async function mountPopup(initialSettings, options = {}) {
    const popupHtml = fs.readFileSync(path.join(REPO, 'html/popup/popup_new.html'), 'utf8');
    const mock = options.mock || createMockStorage({
        [SettingsFacade.STORAGE_KEY]: SettingsFacade.normalizeSettings(initialSettings)
    }, options.storageOpts);
    const fetchLog = [];
    const sentMessages = [];
    const dom = new JSDOM(popupHtml, { runScripts: 'outside-only', url: 'https://extension.invalid/' });
    const w = dom.window;
    w.AbortController = globalThis.AbortController;
    w.chrome = {
        runtime: {
            getManifest: () => ({ version: '3.2.4' }),
            getURL: (s) => s,
            sendMessage: (m, cb) => {
                sentMessages.push({ target: 'runtime', message: m });
                if (typeof cb === 'function') cb({});
                return Promise.resolve({});
            },
            lastError: null
        },
        storage: { local: mock.local, onChanged: mock.onChanged },
        tabs: {
            query: (_q, cb) => cb([options.tab || { id: 7, url: 'https://courses.openedu.ru/courses/course-v1:TEST+1+2026/course/' }]),
            sendMessage: (id, msg, cb) => {
                sentMessages.push({ target: 'tab', tabId: id, message: msg });
                if (typeof options.onTabMessage === 'function') {
                    const res = options.onTabMessage(id, msg);
                    if (typeof cb === 'function') cb(res);
                    return;
                }
                if (msg && msg.type === 'MOODUSH_PING_TAB') {
                    if (typeof cb === 'function') cb(options.pingResponse !== undefined ? options.pingResponse : { platform: 'openedu', host: 'courses.openedu.ru', enabled: true, canShow: true });
                    return;
                }
                if (typeof cb === 'function') cb({ ok: true });
            }
        }
    };
    w.fetch = async (url, init = {}) => {
        fetchLog.push({ url: String(url), method: init.method || 'GET', headers: Object.assign({}, init.headers || {}) });
        if (typeof options.onFetch === 'function') {
            return options.onFetch(String(url), init);
        }
        return { ok: true, status: 200, redirected: false, json: async () => ({ ok: true, stats: {} }) };
    };
    for (const rel of ['js/build_config.js', 'js/core/settings_facade.js', 'js/platform_settings.js', 'js/telemetry.js', 'js/openedu_rules_client.js', 'js/ui/moodush_update_notice.js', 'js/popup_new.js']) {
        w.eval(fs.readFileSync(path.join(REPO, rel), 'utf8'));
    }
    await new Promise((r) => setTimeout(r, 80));
    return { dom, w, mock, fetchLog, sentMessages };
}

test('Moodle delay is visible only in autoSolve and persists seconds as milliseconds', async t => {
    const { dom, w, mock } = await mountPopup({ moodle: { mode: 'wand' }, backend: { openedu: { apiToken: 'test' } } });
    t.after(() => dom.window.close());
    const row = w.document.querySelector('#moodleScreen #moodleAutoAdvanceDelayRow');
    const input = row.querySelector('#moodleAutoAdvanceDelaySec');
    assert.deepEqual([input.type, input.min, input.max, input.step, input.value], ['number', '0', '60', '0.1', '1.5']);
    const change = async (el, value) => {
        el.value = value;
        el.dispatchEvent(new w.Event('change', { bubbles: true }));
        await new Promise(resolve => setTimeout(resolve, 20));
    };
    for (const mode of ['wand', 'autoInsert', 'autoSolve']) {
        await change(w.document.querySelector('#moodleMode'), mode);
        assert.equal(row.classList.contains('hidden'), mode !== 'autoSolve');
    }
    for (const seconds of ['0', '1.5', '2.7']) {
        await change(input, seconds);
        const saved = await mock.local.get(SettingsFacade.STORAGE_KEY);
        assert.equal(saved[SettingsFacade.STORAGE_KEY].moodle.autoAdvanceDelayMs, Number(seconds) * 1000);
        assert.equal(input.value, seconds);
    }
});

test('v3.3.0 migration drops activePlatform without disabling either LMS and preserves all user data', async () => {
    for (const legacyPlatform of ['openedu', 'moodle']) {
        const legacyRaw = {
            activePlatform: legacyPlatform,
            onboarding: {
                privacyAccepted: true,
                allowTechnicalDataCollection: false,
                completed: true,
                moodleOnly: false
            },
            backend: {
                openedu: { apiBaseUrl: 'https://custom.example.org/api/', apiToken: 'tok-secret-123', requestTimeoutMs: 6500 },
                moodle: { apiBaseUrl: 'https://moodle-api.example.org/api', apiToken: 'mtok', requestTimeoutMs: 5000 }
            },
            openedu: {
                mode: 'assist',
                stickHotkey: 'Alt+KeyQ',
                autoAdvanceDelayMs: 2400,
                showFallbackStats: false
            },
            moodle: {
                mode: 'autoInsert',
                wandHotkey: 'F2',
                insertHotkey: 'Alt+KeyZ',
                nextButtonText: 'Далее >',
                autoSolving: true
            },
            ui: { lastTab: legacyPlatform }
        };

        const normalized = SettingsFacade.normalizeSettings(legacyRaw);
        assert.equal(Object.prototype.hasOwnProperty.call(normalized, 'activePlatform'), false, 'activePlatform must be removed');
        assert.equal(normalized.platforms.openedu.enabled, true, 'openedu stays enabled');
        assert.equal(normalized.platforms.moodle.enabled, true, 'moodle stays enabled');
        assert.equal(normalized.backend.openedu.apiToken, 'tok-secret-123');
        assert.equal(normalized.backend.openedu.apiBaseUrl, 'https://custom.example.org/api');
        assert.equal(normalized.openedu.mode, 'assist');
        assert.equal(normalized.openedu.stickHotkey, 'Alt+KeyQ');
        assert.equal(normalized.openedu.showFallbackStats, false);
        assert.equal(normalized.moodle.mode, 'autoInsert');
        assert.equal(normalized.moodle.wandHotkey, 'F2');
        assert.equal(normalized.moodle.nextButtonText, 'Далее >');
        assert.equal(normalized.moodle.autoSolving, false, 'P1-5: persisted autoSolving must always normalize to false');
        assert.equal(normalized.onboarding.allowTechnicalDataCollection, false);

        const mock = createMockStorage({ [SettingsFacade.STORAGE_KEY]: legacyRaw });
        const loaded = await SettingsFacade.getSettings(mock.local);
        const saved = await SettingsFacade.saveSettings(loaded, mock.local);
        assert.equal(Object.prototype.hasOwnProperty.call(mock.store[SettingsFacade.STORAGE_KEY], 'activePlatform'), false);
        assert.equal(saved.platforms.openedu.enabled, true);
        assert.equal(saved.platforms.moodle.enabled, true);
        assert.equal(mock.store[SettingsFacade.LEGACY_KEY].wandKey, 'F2');
        assert.equal(mock.store[SettingsFacade.LEGACY_KEY].moodleEnabled, true);
        assert.equal(mock.store[SettingsFacade.LEGACY_KEY].autoSolving, false);
    }

    // moodleOnly without token keeps both platforms enabled and does NOT clobber saved ui.lastTab
    const moodleOnlyNorm = SettingsFacade.normalizeSettings({
        activePlatform: 'moodle',
        onboarding: { privacyAccepted: true, completed: true, moodleOnly: true },
        ui: { lastTab: 'openedu' }
    });
    assert.equal(moodleOnlyNorm.onboarding.moodleOnly, true);
    assert.equal(moodleOnlyNorm.platforms.openedu.enabled, true);
    assert.equal(moodleOnlyNorm.platforms.moodle.enabled, true);
    assert.equal(moodleOnlyNorm.ui.lastTab, 'openedu', 'normalizeSettings must not mutate stored ui.lastTab');
});

test('v3.3.0 collapsed settings: refresh policy (00/01/10/11), auto-accuracy policy, auto-advance policy, and empty URL default', () => {
    assert.equal(SettingsFacade.getRefreshPolicy({ activeTabRefreshEnabled: false, activeTabPostSubmitRefreshEnabled: false }), 'never');
    assert.equal(SettingsFacade.getRefreshPolicy({ activeTabRefreshEnabled: false, activeTabPostSubmitRefreshEnabled: true }), 'after_submit');
    assert.equal(SettingsFacade.getRefreshPolicy({ activeTabRefreshEnabled: true, activeTabPostSubmitRefreshEnabled: false }), 'after_submit_or_empty');
    assert.equal(SettingsFacade.getRefreshPolicy({ activeTabRefreshEnabled: true, activeTabPostSubmitRefreshEnabled: true }), 'after_submit_or_empty');

    assert.deepEqual(SettingsFacade.applyRefreshPolicy({}, 'never'), { activeTabRefreshEnabled: false, activeTabPostSubmitRefreshEnabled: false });
    assert.deepEqual(SettingsFacade.applyRefreshPolicy({}, 'after_submit'), { activeTabRefreshEnabled: false, activeTabPostSubmitRefreshEnabled: true });
    assert.deepEqual(SettingsFacade.applyRefreshPolicy({}, 'after_submit_or_empty'), { activeTabRefreshEnabled: true, activeTabPostSubmitRefreshEnabled: true });

    assert.equal(SettingsFacade.getAutoAccuracyPolicy({ autoUseSimilarAnswers: false, autoUseFallbackAnswers: false }), 'verified_only');
    assert.equal(SettingsFacade.getAutoAccuracyPolicy({ autoUseSimilarAnswers: false, autoUseFallbackAnswers: true }), 'verified_only');
    assert.equal(SettingsFacade.getAutoAccuracyPolicy({ autoUseSimilarAnswers: true, autoUseFallbackAnswers: false }), 'verified_and_similar');
    assert.equal(SettingsFacade.getAutoAccuracyPolicy({ autoUseSimilarAnswers: true, autoUseFallbackAnswers: true }), 'allow_fallback');

    const normalizedBadPair = SettingsFacade.normalizeSettings({
        openedu: { autoUseSimilarAnswers: false, autoUseFallbackAnswers: true }
    });
    assert.equal(normalizedBadPair.openedu.autoUseSimilarAnswers, false);
    assert.equal(normalizedBadPair.openedu.autoUseFallbackAnswers, false);

    assert.equal(SettingsFacade.getAutoAdvancePolicy({ autoAdvanceEnabled: false, requiredCompletionOnly: true }), 'off');
    assert.equal(SettingsFacade.getAutoAdvancePolicy({ autoAdvanceEnabled: true, requiredCompletionOnly: true }), 'after_completion');
    assert.equal(SettingsFacade.getAutoAdvancePolicy({ autoAdvanceEnabled: true, requiredCompletionOnly: false }), 'always');

    const withEmptyUrl = SettingsFacade.normalizeSettings({
        backend: { openedu: { apiBaseUrl: '   ', apiToken: 'tok-1' } }
    });
    assert.equal(withEmptyUrl.backend.openedu.apiBaseUrl, SettingsFacade.getDefaultOpeneduApiBaseUrl());
});

test('P0-1: URL draft never autosaves, invalid URLs rejected, and stored Bearer token NEVER leaks across origins (both directions)', async () => {
    // Strict validateBackendUrl checks
    assert.equal(SettingsFacade.validateBackendUrl('abc').ok, false);
    assert.equal(SettingsFacade.validateBackendUrl('http://other.example/api').ok, false);
    assert.equal(SettingsFacade.validateBackendUrl('https://user:pass@other.example/api').ok, false);
    assert.equal(SettingsFacade.validateBackendUrl('https://other.example/api?x=1').ok, false);
    assert.equal(SettingsFacade.validateBackendUrl('https://other.example/api#frag').ok, false);
    assert.equal(SettingsFacade.validateBackendUrl('http://localhost:8000/api').ok, true);
    assert.equal(SettingsFacade.validateBackendUrl('https://other.example/api/').normalized, 'https://other.example/api');
    assert.equal(SettingsFacade.validateBackendUrl('').isDefault, true);

    const p = await mountPopup({
        onboarding: { privacyAccepted: true, completed: true, moodleOnly: false },
        backend: { openedu: { apiBaseUrl: 'https://server-a.example/api', apiToken: 'SECRET-TOKEN-A' } }
    });
    try {
        const { w, mock, fetchLog } = p;
        w.document.getElementById('openSettingsBtn').click();
        w.document.getElementById('openDevBtn').click();

        const urlInput = w.document.getElementById('backendApiBaseUrl');
        urlInput.value = 'https://other.invalid/api';
        urlInput.dispatchEvent(new w.Event('input', { bubbles: true }));

        // Even after waiting 250ms, URL draft is NOT autosaved to storage!
        await new Promise((r) => setTimeout(r, 250));
        assert.equal(mock.store[SettingsFacade.STORAGE_KEY].backend.openedu.apiBaseUrl, 'https://server-a.example/api');

        // Ping on new origin MUST NOT send Authorization or X-API-Token from server A!
        fetchLog.length = 0;
        w.document.getElementById('backendPingBtn').click();
        await new Promise((r) => setTimeout(r, 40));
        const pingReq = fetchLog.find((r) => r.url.startsWith('https://other.invalid/api'));
        assert.ok(pingReq, 'availability ping sent to new origin');
        assert.equal(pingReq.headers.Authorization, undefined, 'MUST NOT send stored Bearer token to new origin');
        assert.equal(pingReq.headers['X-API-Token'], undefined, 'MUST NOT send stored X-API-Token to new origin');

        // Invalid input 'abc' is rejected with error and never written
        urlInput.value = 'abc';
        urlInput.dispatchEvent(new w.Event('input', { bubbles: true }));
        w.document.getElementById('backendUrlApplyBtn').click();
        await new Promise((r) => setTimeout(r, 20));
        assert.equal(w.document.getElementById('backendUrlError').classList.contains('hidden'), false);
        assert.equal(mock.store[SettingsFacade.STORAGE_KEY].backend.openedu.apiBaseUrl, 'https://server-a.example/api');

        // Clearing URL back to default origin requires origin confirmation and NEVER carries token A to default server!
        urlInput.value = '';
        urlInput.dispatchEvent(new w.Event('input', { bubbles: true }));
        w.document.getElementById('backendUrlApplyBtn').click();
        await new Promise((r) => setTimeout(r, 20));
        assert.equal(w.document.getElementById('originChangeBox').classList.contains('hidden'), false);
        assert.equal(mock.store[SettingsFacade.STORAGE_KEY].backend.openedu.apiBaseUrl, 'https://server-a.example/api');

        // Facade clearBackendApiBaseUrl ALSO clears token when origin changes back to default
        await SettingsFacade.clearBackendApiBaseUrl('openedu', mock.local);
        assert.equal(mock.store[SettingsFacade.STORAGE_KEY].backend.openedu.apiBaseUrl, SettingsFacade.getDefaultOpeneduApiBaseUrl());
        assert.equal(mock.store[SettingsFacade.STORAGE_KEY].backend.openedu.apiToken, '', 'clearing URL across origins must NOT carry over old token');
    } finally {
        p.dom.window.close();
    }
});

test('P0-2: OpenEdu cancels 250ms/650ms submit timers, aborts late responses, and keeps old generation dead across off->on', async () => {
    const html = `
        <div class="problem" data-problem-id="p_capa">
            <p>Выберите верные пункты</p>
            <fieldset class="choicegroup">
                <label><input type="checkbox" name="c1" value="a"> Alpha</label>
                <label><input type="checkbox" name="c1" value="b"> Beta</label>
                <label><input type="checkbox" name="c1" value="c"> Gamma</label>
            </fieldset>
            <button type="button" class="submit btn-brand">Отправить</button>
        </div>`;
    const dom = new JSDOM('<!doctype html><html><body>' + html + '</body></html>', {
        url: 'https://courses.openedu.ru/xblock/block-v1:urfu+T+2026+type@vertical+block@v1',
        runScripts: 'outside-only'
    });
    const w = dom.window;
    let submitClicks = 0;
    try {
        w.TextEncoder = TextEncoder;
        w.AbortController = globalThis.AbortController;
        w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
        w.HTMLElement.prototype.getBoundingClientRect = () => ({ width: 800, height: 30, top: 0, left: 0 });
        w.chrome = {
            runtime: { getManifest: () => ({ version: '3.2.4' }), onMessage: { addListener() {} }, sendMessage: async () => ({ ok: true, status: 200, json: {} }) },
            storage: { local: { get: (_k, cb) => { cb?.({}); return Promise.resolve({}); }, set: (_o, cb) => { cb?.(); return Promise.resolve(); } }, onChanged: { addListener() {} } }
        };
        w.document.querySelector('button.submit').addEventListener('click', () => { submitClicks += 1; });

        for (const rel of ['js/core/settings_facade.js', 'js/platform_settings.js', 'js/openedu_rules_client.js', 'js/openedu_shared.js', 'js/openedu_course_api.js', 'js/openedu_parser.js', 'js/openedu_unknown_capture.js']) {
            w.eval(fs.readFileSync(path.join(REPO, rel), 'utf8'));
        }
        const contentCode = fs.readFileSync(path.join(REPO, 'js/openedu_content.js'), 'utf8').replace(
            '    boot();',
            `dataConsent = true; settings = window.ParamExtSettings.normalizeSettings({
                platforms: { openedu: { enabled: true }, moodle: { enabled: true } },
                backend: { openedu: { apiBaseUrl: 'https://api.example.test', apiToken: 'tok-1' } },
                openedu: { mode: 'autoSolve' }
            });
            window.__p02 = {
                parseQuestions,
                runOpeneduAutoActions,
                deactivateOpeneduRuntime,
                setEnabled: (val) => { settings.platforms.openedu.enabled = Boolean(val); }
            };`
        );
        w.eval(contentCode);

        const qs = w.__p02.parseQuestions();
        assert.equal(qs.length, 1);
        const stats = {
            [qs[0].questionKey]: {
                matchSource: 'exact',
                verifiedAnswers: [
                    { answerKey: qs[0].options[0].answerKey, answerText: 'Alpha', count: 10 },
                    { answerKey: qs[0].options[1].answerKey, answerText: 'Beta', count: 9 }
                ]
            }
        };

        // Start autoSolve actions (schedules 650ms submit), immediately deactivate -> must NEVER click Submit!
        w.__p02.runOpeneduAutoActions(qs, stats);
        w.__p02.setEnabled(false);
        w.__p02.deactivateOpeneduRuntime();

        // Even with rapid off -> on before 650ms, old generation must remain dead!
        w.__p02.setEnabled(true);

        await new Promise((r) => setTimeout(r, 750));
        assert.equal(submitClicks, 0, 'Submit MUST NOT be clicked after deactivateOpeneduRuntime even after fast off->on');
    } finally {
        dom.window.close();
    }
});

test('P1-3: token replacement verifies against auth-protected /v2/users/me/stats (not public /status), facade requires verifyFn, and Back aborts in-flight check', async () => {
    const mock = createMockStorage({
        [SettingsFacade.STORAGE_KEY]: SettingsFacade.normalizeSettings({
            onboarding: { privacyAccepted: true, completed: true, moodleOnly: false },
            backend: { openedu: { apiToken: 'OLD-GOOD-TOKEN' } }
        })
    });

    // Facade without verifyFn MUST fail and leave OLD-GOOD-TOKEN untouched
    const noVerifier = await SettingsFacade.replaceCredential({ token: 'NEW-UNVERIFIED', storage: mock.local });
    assert.equal(noVerifier.ok, false);
    assert.equal(noVerifier.code, 'verifier_required');
    assert.equal(mock.store[SettingsFacade.STORAGE_KEY].backend.openedu.apiToken, 'OLD-GOOD-TOKEN');

    // Popup against server where /v2/status returns 200 for ANY token, while /v2/users/me/stats enforces 401!
    let resolveSlowAuth;
    let slowMode = false;
    const p = await mountPopup({
        onboarding: { privacyAccepted: true, completed: true, moodleOnly: false },
        backend: { openedu: { apiToken: 'OLD-GOOD-TOKEN' } },
        openedu: { backendVersion: 'v1' }
    }, {
        mock,
        onFetch: async (url, init) => {
            if (url.endsWith('/v2/status')) {
                return { ok: true, status: 200, json: async () => ({ maintenance: false, highDemand: false }) };
            }
            if (url.endsWith('/v2/users/me/stats')) {
                if (slowMode) {
                    return new Promise((resolve, reject) => {
                        init.signal?.addEventListener('abort', () => {
                            const err = new Error('aborted');
                            err.name = 'AbortError';
                            reject(err);
                        });
                        resolveSlowAuth = () => resolve({ ok: true, status: 200, redirected: false, json: async () => ({ ok: true, stats: {} }) });
                    });
                }
                const auth = init.headers?.Authorization || '';
                if (auth === 'Bearer VALID-NEW') {
                    return { ok: true, status: 200, redirected: false, json: async () => ({ ok: true, stats: {} }) };
                }
                return { ok: false, status: 401, json: async () => ({ detail: 'Unauthorized' }) };
            }
            return { ok: false, status: 404, json: async () => ({}) };
        }
    });
    try {
        const { w } = p;
        w.document.getElementById('openSettingsBtn').click();
        w.document.getElementById('changeTokenBtn').click();

        // Try invalid token -> must be rejected (401 on /v2/users/me/stats) and keep OLD-GOOD-TOKEN!
        w.document.getElementById('backendApiToken').value = 'INVALID-TEST';
        w.document.getElementById('setupContinueBtn').click();
        await new Promise((r) => setTimeout(r, 40));
        assert.equal(mock.store[SettingsFacade.STORAGE_KEY].backend.openedu.apiToken, 'OLD-GOOD-TOKEN');
        assert.equal(w.document.getElementById('setupError').classList.contains('hidden'), false);

        // Start slow auth and click Back -> in-flight verify aborted, never writes even if server resolves later!
        slowMode = true;
        w.document.getElementById('backendApiToken').value = 'VALID-NEW';
        w.document.getElementById('setupContinueBtn').click();
        await new Promise((r) => setTimeout(r, 15));
        w.document.getElementById('setupBackBtn').click();
        resolveSlowAuth?.();
        await new Promise((r) => setTimeout(r, 30));
        assert.equal(mock.store[SettingsFacade.STORAGE_KEY].backend.openedu.apiToken, 'OLD-GOOD-TOKEN', 'aborted verify must never write token');

        // Normal valid token replaces atomically
        slowMode = false;
        w.document.getElementById('changeTokenBtn').click();
        w.document.getElementById('backendApiToken').value = 'VALID-NEW';
        w.document.getElementById('setupContinueBtn').click();
        await new Promise((r) => setTimeout(r, 40));
        assert.equal(mock.store[SettingsFacade.STORAGE_KEY].backend.openedu.apiToken, 'VALID-NEW');
    } finally {
        p.dom.window.close();
    }
});

test('P1-4: disabled Moodle neutralizes legacy projection while preserving V2 mode and hides asynchronously inserted .icon.magic buttons', async () => {
    const disabledV2 = SettingsFacade.normalizeSettings({
        platforms: { openedu: { enabled: true }, moodle: { enabled: false } },
        moodle: { mode: 'autoInsert', autoInsertOnLoad: true, hideWidgetByDefault: false }
    });
    const legacy = SettingsFacade.toLegacySettings(disabledV2);
    assert.equal(legacy.moodleEnabled, false);
    assert.equal(legacy.mode, 'wand', 'legacy projection neutralized to wand');
    assert.equal(legacy.autoInsertOnLoad, false, 'legacy autoInsertOnLoad neutralized');
    assert.equal(legacy.autoSolving, false, 'legacy autoSolving neutralized');
    assert.equal(legacy.hideWidgetByDefault, true, 'legacy hideWidgetByDefault neutralized');
    assert.equal(disabledV2.moodle.mode, 'autoInsert', 'V2 preserves real user mode');

    // Asynchronously added .icon.magic button in content_logic.js while Moodle disabled is auto-hidden
    const mock = createMockStorage({ [SettingsFacade.STORAGE_KEY]: disabledV2 });
    const dom = new JSDOM('<!doctype html><body><div class="que"></div></body>', {
        runScripts: 'outside-only',
        url: 'https://moodle.example.edu/mod/quiz/attempt.php?attempt=9'
    });
    const w = dom.window;
    try {
        w.chrome = {
            runtime: { onMessage: { addListener: () => {} }, lastError: null },
            storage: { local: mock.local, onChanged: mock.onChanged }
        };
        w.eval(fs.readFileSync(path.join(REPO, 'js/core/settings_facade.js'), 'utf8'));
        w.eval(fs.readFileSync(path.join(REPO, 'js/platform_settings.js'), 'utf8'));
        w.eval(fs.readFileSync(path.join(REPO, 'js/content_logic.js'), 'utf8'));
        await new Promise((r) => setTimeout(r, 30));

        const host = w.document.createElement('div');
        const root = host.attachShadow({ mode: 'open' });
        root.innerHTML = '<button class="icon magic"></button>';
        w.document.body.appendChild(host);
        await new Promise((r) => setTimeout(r, 30));
        assert.equal(root.querySelector('.icon.magic').style.display, 'none', 'async legacy button hidden while Moodle disabled');
    } finally {
        dom.window.close();
    }
});

test('P1-5: Moodle Start in Tab 0 never starts auto-navigation in Tab 1 (strictly per-tab state)', async () => {
    const mock = createMockStorage({
        [SettingsFacade.STORAGE_KEY]: SettingsFacade.normalizeSettings({
            platforms: { openedu: { enabled: true }, moodle: { enabled: true } },
            moodle: { mode: 'autoSolve', nextButtonText: 'Следующая страница' }
        })
    });

    async function makeMoodleTab(attemptId) {
        const dom = new JSDOM('<!doctype html><body><div class="que"><input type="text" value="ans"></div><input type="submit" value="Следующая страница"></body>', {
            runScripts: 'outside-only',
            url: `https://moodle.example.edu/mod/quiz/attempt.php?attempt=${attemptId}`
        });
        const w = dom.window;
        let clicked = false;
        let msgListener = null;
        const timers = new Map();
        let nextTimerId = 1;
        w.document.querySelector('input[type="submit"]').addEventListener('click', () => { clicked = true; });
        w.setTimeout = (fn) => {
            const id = nextTimerId++;
            timers.set(id, fn);
            return id;
        };
        w.clearTimeout = (id) => { timers.delete(id); };
        w.chrome = {
            runtime: { onMessage: { addListener: (fn) => { msgListener = fn; } }, lastError: null },
            storage: { local: mock.local, onChanged: mock.onChanged }
        };
        w.eval(fs.readFileSync(path.join(REPO, 'js/core/settings_facade.js'), 'utf8'));
        w.eval(fs.readFileSync(path.join(REPO, 'js/platform_settings.js'), 'utf8'));
        w.eval(fs.readFileSync(path.join(REPO, 'js/content_logic.js'), 'utf8'));
        await new Promise((r) => setImmediate(r));
        return {
            dom,
            w,
            msgListener,
            fireTimer: () => {
                const pending = Array.from(timers.entries());
                timers.clear();
                pending.forEach(([, fn]) => fn());
            },
            isClicked: () => clicked
        };
    }

    const tab0 = await makeMoodleTab(101);
    const tab1 = await makeMoodleTab(202);
    try {
        // Send START_AUTO_SOLVE ONLY to tab0
        tab0.msgListener({ type: 'START_AUTO_SOLVE' }, {}, () => {});
        tab0.fireTimer();
        tab1.fireTimer();
        assert.equal(tab0.isClicked(), true, 'Tab 0 advances after START_AUTO_SOLVE');
        assert.equal(tab1.isClicked(), false, 'Tab 1 MUST NOT advance when Start was clicked in Tab 0');
        assert.equal(mock.store[SettingsFacade.STORAGE_KEY].moodle.autoSolving, false, 'global storage never persists autoSolving=true');
    } finally {
        tab0.dom.window.close();
        tab1.dom.window.close();
    }
});

test('P1-6: disabled OpenEdu + declined telemetry produces 0 rules banner, 0 reminders scan, 0 telemetry packets, and single error handler when enabled', async () => {
    const mock = createMockStorage({
        [SettingsFacade.STORAGE_KEY]: SettingsFacade.normalizeSettings({
            platforms: { openedu: { enabled: false }, moodle: { enabled: true } },
            onboarding: { privacyAccepted: true, allowTechnicalDataCollection: false, completed: true },
            backend: { openedu: { apiBaseUrl: 'https://api.example.test', apiToken: 'tok-1' } }
        })
    });
    const httpCalls = [];
    const reminderCalls = [];

    const dom = new JSDOM('<!doctype html><body><div class="problem" id="p1" data-block-type="lti"><iframe></iframe></div></body>', {
        runScripts: 'outside-only',
        url: 'https://courses.openedu.ru/courses/course-v1:T+1+2026/xblock/block-v1:T+1+2026+type@vertical+block@v1'
    });
    const w = dom.window;
    try {
        w.TextEncoder = TextEncoder;
        w.AbortController = globalThis.AbortController;
        w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
        w.chrome = {
            runtime: {
                getManifest: () => ({ version: '3.2.4' }),
                sendMessage: (msg, cb) => {
                    if (msg?.type === 'PARAMEXT_HTTP') httpCalls.push(msg.request);
                    if (msg?.type === 'MOODUSH_OPENEDU_REMINDER') reminderCalls.push(msg);
                    if (typeof cb === 'function') cb({ ok: true, status: 200, json: {} });
                    return Promise.resolve({ ok: true, status: 200, json: {} });
                },
                onMessage: { addListener() {} },
                lastError: null
            },
            storage: { local: mock.local, onChanged: mock.onChanged }
        };

        for (const rel of [
            'js/build_config.js',
            'js/core/settings_facade.js',
            'js/platform_settings.js',
            'js/telemetry.js',
            'js/openedu_rules_client.js',
            'js/openedu_shared.js',
            'js/openedu_course_api.js',
            'js/openedu_parser.js',
            'js/openedu_debug_overlay.js',
            'js/ui/moodush_update_notice.js',
            'js/ui/moodush_stick_ui.js',
            'js/openedu_reminders.js',
            'js/openedu_unknown_capture.js',
            'js/openedu_content.js'
        ]) {
            w.eval(fs.readFileSync(path.join(REPO, rel), 'utf8'));
        }
        await new Promise((r) => setTimeout(r, 80));

        // Rules cache update with notice.enabled=true MUST NOT render #moodush-rules-notice while OpenEdu is disabled!
        mock.onChanged.emit({
            openeduRulesCache: {
                newValue: {
                    rules: { schemaVersion: 1, notice: { enabled: true, level: 'warning', text: 'TEST BANNER' } }
                }
            }
        });
        assert.equal(w.document.getElementById('moodush-rules-notice'), null, 'disabled OpenEdu must not render rules banner');
        assert.equal(w.ParamExtOpeneduReminders.isActive(), false, 'reminders must stay inactive while OpenEdu disabled');
        assert.equal(reminderCalls.length, 0, '0 reminder messages sent while disabled');

        // Synthetic ErrorEvent MUST send 0 telemetry packets when declined/disabled!
        w.dispatchEvent(new w.ErrorEvent('error', { message: 'boom-disabled' }));
        await new Promise((r) => setTimeout(r, 40));
        assert.equal(httpCalls.filter((r) => r.url.includes('/v2/logs/client')).length, 0, '0 telemetry packets when declined/disabled');

        // Re-enable OpenEdu + allow technical data -> ONE ErrorEvent sends strictly ONE packet (not 2 duplicated!)
        await SettingsFacade.updateSettings((d) => {
            d.platforms.openedu.enabled = true;
            d.onboarding.allowTechnicalDataCollection = true;
            return d;
        }, mock.local);
        await new Promise((r) => setTimeout(r, 50));
        const beforeLogs = httpCalls.filter((r) => r.url.includes('/v2/logs/client')).length;
        w.dispatchEvent(new w.ErrorEvent('error', { message: 'boom-enabled' }));
        await new Promise((r) => setTimeout(r, 40));
        const afterLogs = httpCalls.filter((r) => r.url.includes('/v2/logs/client')).length;
        assert.equal(afterLogs - beforeLogs, 1, 'exactly ONE telemetry error packet per ErrorEvent (zero duplicate handlers)');
    } finally {
        w.MoodushStickUI?.getRegistry().getInstances().forEach((ui) => ui.destroy());
        dom.window.close();
    }
});

test('P1-7: disconnect cancels queued apply-events/unknown-tasks via connectionEpoch, clears inherited legacy secret, preserves independent Moodle token, and reports storage.remove error', async () => {
    // 1. Legacy single-backend migration tags moodle token as inherited -> disconnect clears BOTH openedu and inherited legacy projection
    const legacyMock = createMockStorage({
        [SettingsFacade.LEGACY_KEY]: {
            mode: 'autoInsert',
            wandKey: 'F4',
            privacyPolicyAcceptedByUser: true,
            backend: { apiBaseUrl: 'https://api.example.test', apiToken: 'SHARED-LEGACY-SECRET' }
        }
    });
    const migrated = await SettingsFacade.getSettings(legacyMock.local);
    assert.equal(migrated.backend.openedu.apiToken, 'SHARED-LEGACY-SECRET');
    assert.equal(migrated.backend.moodle.tokenInheritedFromLegacy, true);

    const disc = await SettingsFacade.disconnect({ storage: legacyMock.local });
    assert.equal(disc.ok, true);
    assert.equal(legacyMock.store[SettingsFacade.STORAGE_KEY].backend.openedu.apiToken, '');
    assert.equal(legacyMock.store[SettingsFacade.STORAGE_KEY].backend.moodle.apiToken, '', 'inherited legacy copy cleared on disconnect');
    assert.equal(legacyMock.store[SettingsFacade.LEGACY_KEY].backend.apiToken, '', 'legacy projection cleared on disconnect');
    assert.equal(legacyMock.store[SettingsFacade.STORAGE_KEY].moodle.mode, 'autoInsert');

    // 2. Independent Moodle token MUST survive OpenEdu disconnect
    const indepMock = createMockStorage({
        [SettingsFacade.STORAGE_KEY]: SettingsFacade.normalizeSettings({
            onboarding: { privacyAccepted: true, completed: true },
            backend: {
                openedu: { apiToken: 'OPENEDU-ONLY' },
                moodle: { apiToken: 'INDEPENDENT-MOODLE-TOKEN' }
            }
        })
    });
    const disc2 = await SettingsFacade.disconnect({ storage: indepMock.local });
    assert.equal(disc2.ok, true);
    assert.equal(indepMock.store[SettingsFacade.STORAGE_KEY].backend.openedu.apiToken, '');
    assert.equal(indepMock.store[SettingsFacade.STORAGE_KEY].backend.moodle.apiToken, 'INDEPENDENT-MOODLE-TOKEN');

    // 3. Failing storage.remove MUST NOT falsely report ok: true
    const failingMock = createMockStorage({
        [SettingsFacade.STORAGE_KEY]: SettingsFacade.normalizeSettings({
            backend: { openedu: { apiToken: 'TOK' } }
        })
    }, { failRemove: 'disk_full' });
    const discFail = await SettingsFacade.disconnect({ storage: failingMock.local });
    assert.equal(discFail.ok, false);
    assert.equal(discFail.code, 'storage_error');

    // 4. UnknownCapture resetConnection cancels queued timers so old Bearer is never sent
    const dom = new JSDOM('<!doctype html><body><input></body>', { runScripts: 'outside-only', url: 'https://courses.openedu.ru/test' });
    const w = dom.window;
    try {
        w.TextEncoder = TextEncoder;
        w.eval(fs.readFileSync(path.join(REPO, 'js/openedu_rules_client.js'), 'utf8'));
        w.eval(fs.readFileSync(path.join(REPO, 'js/openedu_unknown_capture.js'), 'utf8'));
        let sentCount = 0;
        w.ParamExtOpeneduRules.request = async () => { sentCount += 1; return { status: 200 }; };
        w.ParamExtOpeneduUnknownCapture.enqueue('apply-events', { status: 'full' }, { apiBaseUrl: 'https://api.example.test', apiToken: 'OLD-BEARER' });
        w.ParamExtOpeneduUnknownCapture.resetConnection();
        await w.ParamExtOpeneduUnknownCapture.flush('apply-events', { apiBaseUrl: 'https://api.example.test', apiToken: 'OLD-BEARER' });
        await new Promise((r) => setTimeout(r, 30));
        assert.equal(sentCount, 0, 'resetConnection must clear pending apply-events so old Bearer is never sent');
    } finally {
        dom.window.close();
    }
});

test('P1-8: Apply All excludes already-answered manual questions and verified+incorrect conflicts; direct replacement supports Undo', async () => {
    const html = `
        <div class="problem" data-problem-id="p1">
            <p>Вопрос с ручным выбором</p>
            <fieldset class="choicegroup">
                <label><input type="checkbox" name="c1" value="a"> Alpha</label>
                <label><input type="checkbox" name="c1" value="b"> Beta</label>
                <label><input type="checkbox" name="c1" value="c" checked> Gamma</label>
            </fieldset>
        </div>
        <div class="problem" data-problem-id="p2">
            <p>Вопрос с конфликтом verified+incorrect</p>
            <fieldset class="choicegroup">
                <label><input type="radio" name="r2" value="a"> Alpha</label>
                <label><input type="radio" name="r2" value="b"> Delta</label>
            </fieldset>
        </div>`;
    const dom = new JSDOM('<!doctype html><html><body>' + html + '</body></html>', {
        url: 'https://courses.openedu.ru/xblock/block-v1:urfu+T+2026+type@vertical+block@v2',
        runScripts: 'outside-only'
    });
    const w = dom.window;
    try {
        w.TextEncoder = TextEncoder;
        w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
        w.HTMLElement.prototype.getBoundingClientRect = () => ({ width: 800, height: 30, top: 0, left: 0 });
        w.chrome = {
            runtime: { getManifest: () => ({ version: '3.2.4' }), onMessage: { addListener() {} }, sendMessage: async () => ({ ok: true, status: 200, json: {} }) },
            storage: { local: { get: (_k, cb) => { cb?.({}); return Promise.resolve({}); }, set: (_o, cb) => { cb?.(); return Promise.resolve(); } }, onChanged: { addListener() {} } }
        };
        for (const rel of ['js/core/settings_facade.js', 'js/platform_settings.js', 'js/openedu_rules_client.js', 'js/openedu_shared.js', 'js/openedu_course_api.js', 'js/openedu_parser.js', 'js/openedu_unknown_capture.js', 'js/ui/moodush_stick_ui.js']) {
            w.eval(fs.readFileSync(path.join(REPO, rel), 'utf8'));
        }
        const contentCode = fs.readFileSync(path.join(REPO, 'js/openedu_content.js'), 'utf8').replace(
            '    boot();',
            `dataConsent = true; settings = window.ParamExtSettings.normalizeSettings({
                backend: { openedu: { apiBaseUrl: 'https://api.example.test', apiToken: 'tok-1' } },
                openedu: { mode: 'stick' }
            });
            window.__p18 = { parseQuestions, renderShadowStick, ensureShadowStickUI };`
        );
        w.eval(contentCode);

        const qs = w.__p18.parseQuestions();
        assert.equal(qs.length, 2);
        const stats = {
            [qs[0].questionKey]: {
                matchSource: 'exact',
                verifiedAnswers: [
                    { answerKey: qs[0].options[0].answerKey, answerText: 'Alpha', count: 14 },
                    { answerKey: qs[0].options[1].answerKey, answerText: 'Beta', count: 12 }
                ]
            },
            [qs[1].questionKey]: {
                matchSource: 'exact',
                verifiedAnswers: [
                    { answerKey: qs[1].options[0].answerKey, answerText: 'Alpha', count: 8 }
                ],
                incorrectAnswers: [
                    { answerKey: qs[1].options[0].answerKey, answerText: 'Alpha', count: 5 }
                ]
            }
        };
        const ui = w.__p18.ensureShadowStickUI();
        ui.openPanel();
        w.__p18.renderShadowStick(stats, qs);
        const sr = ui.getShadowRoot();

        // q1 already has Gamma checked (differs from verified Alpha+Beta), q2 has Alpha conflicting with incorrect ->
        // Header shows calm outline "Заменить всё (1)" (opening confirmation, NOT overwriting silently!)
        const applyAllBtn = sr.querySelector('[data-testid="apply-all-btn"]');
        assert.equal(applyAllBtn.disabled, false);
        assert.equal(applyAllBtn.textContent, 'Заменить всё (1)');
        assert.equal(applyAllBtn.getAttribute('data-variant'), 'replace');

        // q2 must NOT duplicate Alpha as verified — only single incorrect row!
        const q2Rows = sr.querySelectorAll(`[data-question-id="${qs[1].questionKey}"] .ms-answer`);
        assert.equal(q2Rows.length, 1);
        assert.equal(q2Rows[0].getAttribute('data-source'), 'incorrect');

        // Direct click on q1 Alpha replaces Gamma and exposes single question-level Undo button which restores Gamma!
        const gammaInput = w.document.querySelector('input[value="c"]');
        const alphaInput = w.document.querySelector('input[value="a"]');
        assert.equal(gammaInput.checked, true);
        const q1AlphaBtn = sr.querySelector(`[data-question-id="${qs[0].questionKey}"] [data-testid="apply-answer-btn"]`);
        q1AlphaBtn.click();
        await new Promise((r) => setTimeout(r, 20));
        assert.equal(alphaInput.checked, true);
        const undoBtn = sr.querySelector(`[data-question-id="${qs[0].questionKey}"] [data-testid="undo-question-btn"]`);
        assert.equal(undoBtn.style.display, 'inline-block', 'Question-level Undo button visible after replacing existing selection');
        undoBtn.click();
        await new Promise((r) => setTimeout(r, 20));
        assert.equal(gammaInput.checked, true, 'Undo restores original manual Gamma selection');
        assert.equal(alphaInput.checked, false, 'Undo reverts Alpha');
    } finally {
        w.MoodushStickUI?.getRegistry().getInstances().forEach((inst) => inst.destroy());
        dom.window.close();
    }
});

test('P1-9 & P2-12(#6-#8): keyboard 1-9/arrows scoped strictly to Stick panel, excludes incorrect, non-destructive Esc, quiet counts (14/×5) and similar+fallback trust', () => {
    const dom = new JSDOM('<!doctype html><body><div id="closed-host"></div><dialog id="lms-dialog" open><input id="dlg-in"></dialog></body>', {
        url: 'https://courses.openedu.ru/course/test',
        pretendToBeVisual: true
    });
    const { window } = dom;
    const { document } = window;
    window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

    const closedRoot = document.getElementById('closed-host').attachShadow({ mode: 'closed' });
    closedRoot.innerHTML = '<input id="secret-input" type="text">';

    const appliedIds = [];
    const ui = MoodushStickUI.createMoodushStickUI({
        document,
        initialOpen: true,
        showFallbackStats: true,
        onApplyAnswer: ({ answer }) => {
            appliedIds.push(answer.id);
            return { ok: true, appliedCount: 1, totalCount: 1 };
        }
    });

    try {
        ui.setQuestions([
            {
                id: 'q1', number: 1, prompt: 'Вопрос 1',
                answers: [
                    { id: 'v1', text: 'Верный 1', source: 'verified', count: 14 },
                    { id: 'i1', text: 'Неверный 1', source: 'incorrect', count: 5 }
                ]
            },
            {
                id: 'q2', number: 2, prompt: 'Вопрос 2', isSimilar: true, similarity: 0.91,
                answers: [
                    { id: 'f1', text: 'Популярный на похожем', source: 'fallback', isSimilar: true, similarity: 0.91, count: 9 }
                ]
            }
        ]);
        ui.setState('partial');

        const sr = ui.getShadowRoot();

        // P2-12 #8: Quiet counts rendered (14 and ×5) and similar+fallback keeps BOTH 91% and "не проверено"!
        const q1Counts = Array.from(sr.querySelectorAll('[data-question-id="q1"] [data-testid="answer-count"]')).map((el) => el.textContent);
        assert.deepEqual(q1Counts, ['14', '×5']);
        const q2Meta = sr.querySelector('[data-question-id="q2"] [data-testid="answer-meta"]').textContent;
        assert.ok(q2Meta.includes('похожий · 91%'), 'real matchedScore % shown');
        assert.ok(q2Meta.includes('не проверено'), 'fallback on similar question preserves unverified warning');

        // showFallbackStats=false still hides fallback on similar question!
        ui.setShowFallbackStats(false);
        assert.equal(sr.querySelector('[data-question-id="q2"] [data-answer-id="f1"]'), null);
        ui.setShowFallbackStats(true);

        // P1-9: Digit 1 while focus is OUTSIDE Stick panel (e.g. closed Shadow DOM input) MUST NOT apply!
        closedRoot.getElementById('secret-input').focus();
        document.getElementById('closed-host').dispatchEvent(new window.KeyboardEvent('keydown', { key: '1', bubbles: true }));
        assert.deepEqual(appliedIds, [], 'digit 1 outside panel must never steal input');

        // Focus INSIDE panel -> ArrowDown moves across ONLY non-incorrect rows (v1 -> f1, skipping i1!)
        const rows = sr.querySelectorAll('button.ms-ans-row');
        assert.equal(rows.length, 2, 'only non-incorrect rows render as buttons');
        rows[0].focus();
        assert.equal(sr.activeElement, rows[0]);
        rows[0].dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, composed: true }));
        assert.equal(sr.activeElement, rows[1], 'ArrowDown must skip non-interactive incorrect row i1 and move directly to f1');

        // Digit 2 inside panel clicks 2nd non-incorrect row (f1), NEVER incorrect row (i1)!
        sr.activeElement.dispatchEvent(new window.KeyboardEvent('keydown', { key: '2', bubbles: true, composed: true }));
        assert.deepEqual(appliedIds, ['f1']);

        // Digit 1 inside panel search input MUST NOT apply
        sr.querySelector('[data-testid="search-toggle-btn"]').click();
        const searchInput = sr.querySelector('[data-testid="search-input"]');
        searchInput.focus();
        searchInput.dispatchEvent(new window.KeyboardEvent('keydown', { key: '1', bubbles: true, composed: true }));
        assert.deepEqual(appliedIds, ['f1']);

        // v3.3.1: Escape while focus is inside native LMS <dialog open> is NOT intercepted!
        const dlgIn = document.getElementById('dlg-in');
        dlgIn.focus();
        const escEvent = new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
        dlgIn.dispatchEvent(escEvent);
        assert.equal(ui.isHidden(), false, 'Escape inside native LMS <dialog> does not hide Stick UI');
        assert.equal(ui.getState().isOpen, true, 'Escape inside native LMS <dialog> leaves Stick panel untouched');
        assert.equal(escEvent.defaultPrevented, false, 'Escape outside Stick UI must not preventDefault native <dialog>');
    } finally {
        ui.destroy();
        dom.window.close();
    }
});

test('P1-10: Esc is strictly idempotent hide on Moodle, theme change keeps hidden, popup reserves Escape and hides Show on unconfirmed summary.php', async () => {
    const mock = createMockStorage({
        [SettingsFacade.STORAGE_KEY]: SettingsFacade.normalizeSettings({
            platforms: { openedu: { enabled: true }, moodle: { enabled: true } },
            moodle: { mode: 'wand', wandHotkey: 'Alt+KeyS' }
        })
    });

    const dom = new JSDOM('<!doctype html><body><div id="h"></div></body>', {
        runScripts: 'outside-only',
        url: 'https://moodle.example.edu/mod/quiz/attempt.php?attempt=5'
    });
    const w = dom.window;
    let msgListener;
    try {
        const root = w.document.getElementById('h').attachShadow({ mode: 'closed' });
        root.innerHTML = '<button class="icon magic"></button>';
        w.ParamExtMoodleShadowRoots = new Set([root]);
        w.chrome = {
            runtime: { onMessage: { addListener: (fn) => { msgListener = fn; } }, lastError: null },
            storage: { local: mock.local, onChanged: mock.onChanged }
        };
        w.eval(fs.readFileSync(path.join(REPO, 'js/core/settings_facade.js'), 'utf8'));
        w.eval(fs.readFileSync(path.join(REPO, 'js/platform_settings.js'), 'utf8'));
        w.eval(fs.readFileSync(path.join(REPO, 'js/content_logic.js'), 'utf8'));
        await new Promise((r) => setTimeout(r, 30));

        const btn = root.querySelector('.icon.magic');
        // Esc -> hidden; second Esc -> STAYS hidden!
        w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
        assert.equal(btn.style.display, 'none');
        w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
        assert.equal(btn.style.display, 'none', 'second Escape MUST NOT re-open wands');

        // Unrelated theme change in storage MUST NOT unhide wands!
        await SettingsFacade.updateSettings((d) => { d.ui.theme = 'dark'; return d; }, mock.local);
        await new Promise((r) => setTimeout(r, 30));
        assert.equal(btn.style.display, 'none', 'theme switch must preserve user-hidden state');

        // MOODUSH_SHOW_STICK explicitly restores wands
        msgListener({ type: 'MOODUSH_SHOW_STICK' }, {}, () => {});
        assert.equal(btn.style.display, '');
    } finally {
        dom.window.close();
    }

    // Popup on unconfirmed /mod/quiz/summary.php MUST NOT show dead "Показать" button, and Escape rejected as toggle hotkey
    const p = await mountPopup({
        onboarding: { privacyAccepted: true, completed: true, moodleOnly: true }
    }, {
        tab: { id: 9, url: 'https://moodle.example.edu/mod/quiz/summary.php?attempt=5' },
        pingResponse: null
    });
    try {
        assert.equal(p.w.document.getElementById('showStickBtn').classList.contains('hidden'), true, 'unconfirmed summary.php hides Показать');
        const hotkeyInput = p.w.document.getElementById('openeduHotkey');
        const before = hotkeyInput.value;
        hotkeyInput.dispatchEvent(new p.w.KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
        assert.equal(hotkeyInput.value, before, 'Escape cannot be bound as toggle hotkey');
    } finally {
        p.dom.window.close();
    }
});

test('P1-11: rapid toggleOpenedu + toggleMoodle preserves both clicks (false/false) and SETTINGS_UPDATED omits apiToken', async () => {
    const p = await mountPopup({
        platforms: { openedu: { enabled: true }, moodle: { enabled: true } },
        onboarding: { privacyAccepted: true, completed: true, moodleOnly: false },
        backend: { openedu: { apiToken: 'SUPER-SECRET-SHOULD-NOT-BROADCAST' } }
    }, {
        storageOpts: { asyncDelayMs: 25 },
        tab: { id: 12, url: 'https://moodle.example.edu/mod/quiz/attempt.php?attempt=1' },
        pingResponse: { platform: 'moodle', host: 'moodle.example.edu', enabled: true, canShow: true }
    });
    try {
        const { w, mock, sentMessages } = p;
        // Fire both toggles synchronously before the first async storage write completes!
        w.document.getElementById('toggleOpenedu').click();
        w.document.getElementById('toggleMoodle').click();

        const deadline = Date.now() + 2000;
        while (Date.now() < deadline) {
            const cur = mock.store[SettingsFacade.STORAGE_KEY];
            const updatesReady = sentMessages.some((m) => m.target === 'tab' && m.message?.type === 'SETTINGS_UPDATED');
            if (cur?.platforms?.openedu?.enabled === false && cur?.platforms?.moodle?.enabled === false && updatesReady) {
                break;
            }
            await new Promise((r) => setTimeout(r, 15));
        }
        const stored = mock.store[SettingsFacade.STORAGE_KEY];
        assert.equal(stored.platforms.openedu.enabled, false, 'first click (OpenEdu off) preserved');
        assert.equal(stored.platforms.moodle.enabled, false, 'second click (Moodle off) preserved');

        const updates = sentMessages.filter((m) => m.target === 'tab' && m.message?.type === 'SETTINGS_UPDATED');
        assert.ok(updates.length >= 1);
        for (const msg of updates) {
            assert.equal(Object.hasOwn(msg.message.settings.backend.openedu, 'apiToken'), false, 'P2-11: SETTINGS_UPDATED must literally omit openedu.apiToken property');
            assert.equal(Object.hasOwn(msg.message.settings.backend.moodle, 'apiToken'), false, 'P2-11: SETTINGS_UPDATED must literally omit moodle.apiToken property');
            assert.equal(msg.message.settings.backend.openedu.hasToken, true);
            assert.equal(JSON.stringify(msg.message).includes('SUPER-SECRET-SHOULD-NOT-BROADCAST'), false);
        }
    } finally {
        p.dom.window.close();
    }
});

test('P2-12 & P2-13: popup visual polish structure, conditional fields, hygiene, and unified strict releaseUrl sanitizer', async () => {
    const popupHtml = fs.readFileSync(path.join(REPO, 'html/popup/popup_new.html'), 'utf8');
    const popupCss = fs.readFileSync(path.join(REPO, 'css/popup/popup_new.css'), 'utf8');
    const popupJs = fs.readFileSync(path.join(REPO, 'js/popup_new.js'), 'utf8');
    const stickCss = fs.readFileSync(path.join(REPO, 'css/widgets/moodush_stick_shadow.css'), 'utf8');
    const stickJs = fs.readFileSync(path.join(REPO, 'js/ui/moodush_stick_ui.js'), 'utf8');

    assert.ok(!popupHtml.includes('bootstrap.min.css'));
    assert.ok(popupHtml.includes('<meta name="color-scheme" content="light dark">'));
    assert.ok(!popupHtml.includes('Сделать активным'));
    assert.ok(!popupHtml.includes('btnSave'));
    for (const [name, content] of [['popup.html', popupHtml], ['popup.css', popupCss], ['popup.js', popupJs], ['stick.css', stickCss], ['stick.js', stickJs]]) {
        assert.ok(!content.includes('bugs.naloaty.me'), `${name} must not contain bugs.naloaty.me`);
        assert.ok(!content.includes('fonts.googleapis.com'), `${name} must not request Google Fonts`);
    }

    const p = await mountPopup({
        onboarding: { privacyAccepted: true, completed: true, moodleOnly: false },
        backend: { openedu: { apiToken: 'tok-xyz' } },
        openedu: { mode: 'stick', stickHotkey: 'Alt+KeyS' },
        moodle: { mode: 'wand', wandHotkey: 'Alt+KeyS' },
        ui: { theme: 'dark' }
    });
    try {
        const { w } = p;
        // Header has NO telegram icon; telegram icon lives inside .tools-bar
        assert.equal(w.document.querySelector('#mainBrandBar #telegramChannelLink'), null, 'Telegram link removed from header');
        assert.ok(w.document.querySelector('.tools-bar #telegramChannelLink'), 'Telegram link placed in tools-bar');

        // Formatted compact hotkey Alt+S and unified mandatory auth ("Войти в MooDuSh", no Moodle-only skip)
        assert.equal(w.document.getElementById('openeduHotkey').value, 'Alt+S');
        assert.equal(w.document.getElementById('setupMoodleOnlyBtn'), null, 'Moodle-only skip button removed');
        assert.equal(w.document.getElementById('setupOnboardingTitle').textContent.trim(), 'Войти в MooDuSh');
        assert.equal(w.document.getElementById('setupSubtitle').textContent.trim(), 'Один аккаунт для OpenEdu, Moodle и будущих сайтов.');
        assert.equal(w.document.getElementById('openeduTokenBadge'), null, 'OpenEdu token badge removed from platform row');
        assert.equal(w.document.getElementById('moodleTokenBadge'), null, 'Moodle token badge removed from platform row');
        assert.ok(w.document.getElementById('connectionStatusLabel').textContent.trim().startsWith('Аккаунт подключён'));
        assert.equal(w.document.getElementById('backendApiToken').value, '');

        // Conditional OpenEdu autoCheck row: visible in assist, hidden in autoSolve!
        w.document.getElementById('openeduMode').value = 'assist';
        w.document.getElementById('openeduMode').dispatchEvent(new w.Event('change', { bubbles: true }));
        assert.equal(w.document.getElementById('openeduAutoCheckRow').classList.contains('hidden'), false);
        assert.equal(w.document.getElementById('openeduAutoSubmitHint').classList.contains('hidden'), true);

        w.document.getElementById('openeduMode').value = 'autoSolve';
        w.document.getElementById('openeduMode').dispatchEvent(new w.Event('change', { bubbles: true }));
        assert.equal(w.document.getElementById('openeduAutoCheckRow').classList.contains('hidden'), true, 'autoCheck hidden in autoSolve');
        assert.equal(w.document.getElementById('openeduAutoSubmitHint').classList.contains('hidden'), false);

        // Conditional Moodle autoInsertOnLoad: visible ONLY in autoInsert!
        w.document.getElementById('moodleMode').value = 'autoSolve';
        w.document.getElementById('moodleMode').dispatchEvent(new w.Event('change', { bubbles: true }));
        assert.equal(w.document.getElementById('moodleAutoInsertRow').classList.contains('hidden'), true);
        w.document.getElementById('moodleMode').value = 'autoInsert';
        w.document.getElementById('moodleMode').dispatchEvent(new w.Event('change', { bubbles: true }));
        assert.equal(w.document.getElementById('moodleAutoInsertRow').classList.contains('hidden'), false);
        await new Promise((r) => setTimeout(r, 30));
    } finally {
        p.dom.window.close();
    }

    // P2-13: Direct setUpdateInfo rejects non-standard ports and encoded separators
    const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://courses.openedu.ru/test' });
    dom.window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
    const ui = MoodushStickUI.createMoodushStickUI({ document: dom.window.document, initialOpen: true });
    try {
        const sr = ui.getShadowRoot();
        ui.setUpdateInfo({ available: true, latestVersion: '4.0.0', releaseUrl: 'https://github.com:8443/KOSFin/MooDuSh/releases' });
        assert.equal(sr.querySelector('[data-testid="update-notice-bar"]').getAttribute('data-visible'), 'false', 'non-standard port :8443 rejected');

        ui.setUpdateInfo({ available: true, latestVersion: '4.0.0', releaseUrl: 'https://github.com/KOSFin%2fMooDuSh' });
        assert.equal(sr.querySelector('[data-testid="update-notice-bar"]').getAttribute('data-visible'), 'false', 'encoded slash rejected');

        ui.setUpdateInfo({ available: true, latestVersion: '4.0.0', releaseUrl: 'https://github.com/KOSFin/MooDuSh/releases/tag/v4.0.0' });
        assert.equal(sr.querySelector('[data-testid="update-notice-bar"]').getAttribute('data-visible'), 'true', 'valid KOSFin/MooDuSh URL accepted');
    } finally {
        ui.destroy();
        dom.window.close();
    }
});

test('P2-14: real parseQuestions() golden questionKey, questionFingerprint, and answerKeys match v3.2.4 byte-for-byte + full preview parity', () => {
    const EXPECTED_V324_GOLDEN = {
        'tests/fixtures/openedu-inline-selects.html': [
            {
                questionKey: 'q2_67d0592cec191e838c456fb1742aa669',
                questionFingerprint: 'c7121b15c93672f0b1e82776d54bc5be',
                answerKeys: ['1568946569', '335512750', '607747399', '1823002008']
            },
            {
                questionKey: 'q2_c9909b76420bc4245f0a4e6412134492',
                questionFingerprint: '22ceb18bcc3d5d6dfc2aad4b01eacae7',
                answerKeys: ['290351797', '737510738', '2043871565', '2049726796']
            }
        ],
        'tests/fixtures/openedu-inline-sentence-blanks.html': [
            {
                questionKey: 'q2_8a12aa2cd838b293f2111881be6a7899',
                questionFingerprint: 'c7420cc0fa4ffaac0d8524f3bfb4fd7e',
                answerKeys: ['826889328']
            },
            {
                questionKey: 'q2_bf0c6c6c8cbebc9aee0484fb058e47d8',
                questionFingerprint: '06fcb677516061fc1010f91c8212d0b6',
                answerKeys: ['1838003506']
            }
        ],
        'tests/fixtures/openedu-mixed-unsupported.html': [
            {
                questionKey: 'q2_e46905d61e5ab652b1389861f5995230',
                questionFingerprint: '0075919f4dc68fff9a49e204a0efa54d',
                answerKeys: [
                    'match:id_iZTpCzKR:id_fbYzSayN', 'match:id_iZTpCzKR:id_90htPO8x',
                    'match:id_iZTpCzKR:id_coVykFNL', 'match:id_iZTpCzKR:id_nzb98C6m',
                    'match:id_o52b6E0u:id_fbYzSayN', 'match:id_o52b6E0u:id_90htPO8x',
                    'match:id_o52b6E0u:id_coVykFNL', 'match:id_o52b6E0u:id_nzb98C6m',
                    'match:id_nCrbWFJk:id_fbYzSayN', 'match:id_nCrbWFJk:id_90htPO8x',
                    'match:id_nCrbWFJk:id_coVykFNL', 'match:id_nCrbWFJk:id_nzb98C6m',
                    'match:id_ZOsI9WCG:id_fbYzSayN', 'match:id_ZOsI9WCG:id_90htPO8x',
                    'match:id_ZOsI9WCG:id_coVykFNL', 'match:id_ZOsI9WCG:id_nzb98C6m'
                ]
            },
            {
                questionKey: 'q2_2ddc4e8bee37b379f4d3086611fdb3cf',
                questionFingerprint: '996ab856e4a78bd2c8925d7f6e19329c',
                answerKeys: ['1906103899', '898952297']
            }
        ]
    };

    const sharedCode = fs.readFileSync(path.join(REPO, 'js/openedu_shared.js'), 'utf8');
    const parserCode = fs.readFileSync(path.join(REPO, 'js/openedu_parser.js'), 'utf8');
    const contentCode = fs.readFileSync(path.join(REPO, 'js/openedu_content.js'), 'utf8').replace('    boot();', 'window.__parse = parseQuestions;');

    for (const [fixtureRel, expected] of Object.entries(EXPECTED_V324_GOLDEN)) {
        const html = fs.readFileSync(path.join(REPO, fixtureRel), 'utf8');
        const dom = new JSDOM(html, {
            url: 'https://courses.openedu.ru/xblock/block-v1:urfu+Test+2026+type@vertical+block@abc',
            runScripts: 'outside-only'
        });
        const w = dom.window;
        try {
            w.TextEncoder = TextEncoder;
            w.chrome = {
                runtime: { getManifest: () => ({ version: '3.2.4' }), onMessage: { addListener() {} }, sendMessage: async () => ({}) },
                storage: { local: { get: (_k, cb) => cb?.({}), set: (_o, cb) => cb?.() }, onChanged: { addListener() {} } }
            };
            w.ParamExtSettings = { STORAGE_KEY: SettingsFacade.STORAGE_KEY, getSettings: async () => SettingsFacade.createDefaultSettings() };
            w.eval(sharedCode);
            w.eval(parserCode);
            w.eval(contentCode);
            const actual = JSON.parse(JSON.stringify(w.__parse().map((q) => ({
                questionKey: q.questionKey,
                questionFingerprint: q.questionFingerprint,
                answerKeys: (q.options || []).map((o) => o.answerKey)
            }))));
            assert.deepEqual(actual, expected, `${fixtureRel} MUST match v3.2.4 golden keys byte-for-byte`);
        } finally {
            dom.window.close();
        }
    }

    // Full exact byte-for-byte CSS + JS parity (strict Buffer.equals without trim) in moodush_stick_ui.js and docs/stick-ui-preview.html
    const stickCssBuf = fs.readFileSync(path.join(REPO, 'css/widgets/moodush_stick_shadow.css'));
    const stickJsBuf = fs.readFileSync(path.join(REPO, 'js/ui/moodush_stick_ui.js'));
    const previewHtml = fs.readFileSync(path.join(REPO, 'docs/stick-ui-preview.html'), 'utf8');
    const embeddedCssBuf = Buffer.from(MoodushStickUI.DEFAULT_SHADOW_CSS, 'utf8');
    assert.equal(
        stickCssBuf.equals(embeddedCssBuf),
        true,
        `DEFAULT_SHADOW_CSS (${embeddedCssBuf.length}B) must match shadow CSS (${stickCssBuf.length}B) byte-for-byte without trim`
    );
    const bundleStartTag = '<script data-moodush-bundle="inline">';
    const bundleStartIdx = previewHtml.indexOf(bundleStartTag);
    const bundleEndIdx = previewHtml.indexOf('</script>', bundleStartIdx);
    assert.ok(bundleStartIdx >= 0 && bundleEndIdx > bundleStartIdx, 'inline bundle script tag exists in docs/stick-ui-preview.html');
    const embeddedJsBuf = Buffer.from(previewHtml.slice(bundleStartIdx + bundleStartTag.length, bundleEndIdx), 'utf8');
    assert.equal(
        stickJsBuf.equals(embeddedJsBuf),
        true,
        `docs/stick-ui-preview.html inline JS (${embeddedJsBuf.length}B) must match js/ui/moodush_stick_ui.js (${stickJsBuf.length}B) byte-for-byte without trim`
    );
});


// =============================================================================
// Astra Round-2 Review Reproducer Regression Tests (all 12 edge-case items)
// =============================================================================

test('Round-2 P0-1: invalid stored URL in raw V2, flat backend, and legacy NEVER attaches old token to default origin', async () => {
    for (const badUrl of ['http://campus.invalid/api', 'https://campus.invalid/api?my=1']) {
        // 1. Raw V2 per-platform
        const rawV2 = {
            onboarding: { privacyAccepted: true, completed: true, moodleOnly: false },
            backend: { openedu: { apiBaseUrl: badUrl, apiToken: 'CAMPUS' } }
        };
        const normV2 = SettingsFacade.normalizeSettings(rawV2);
        assert.equal(normV2.backend.openedu.apiBaseUrl, SettingsFacade.getDefaultOpeneduApiBaseUrl());
        assert.equal(normV2.backend.openedu.apiToken, '', `raw V2 with ${badUrl} must clear apiToken`);
        assert.equal(normV2.backend.openedu.rejectedApiBaseUrl, badUrl);

        // 2. Flat backend shape
        const normFlat = SettingsFacade.normalizeSettings({
            backend: { apiBaseUrl: badUrl, apiToken: 'CAMPUS' }
        });
        assert.equal(normFlat.backend.openedu.apiToken, '', `flat backend with ${badUrl} must clear openedu token`);
        assert.equal(normFlat.backend.moodle.apiToken, '', `flat backend with ${badUrl} must clear moodle token`);

        // 3. Legacy paramExtSettings migration
        const legMock = createMockStorage({
            [SettingsFacade.LEGACY_KEY]: {
                privacyPolicyAcceptedByUser: true,
                backend: { apiBaseUrl: badUrl, apiToken: 'CAMPUS' }
            }
        });
        const migrated = await SettingsFacade.getSettings(legMock.local);
        assert.equal(migrated.backend.openedu.apiToken, '', `legacy with ${badUrl} must clear openedu token`);
        assert.equal(migrated.backend.moodle.apiToken, '', `legacy with ${badUrl} must clear moodle token`);

        // 4. Opening popup Dev screen & clicking "Проверить" on raw V2 sends ZERO Authorization: Bearer CAMPUS!
        const rawMock = createMockStorage({ [SettingsFacade.STORAGE_KEY]: rawV2 });
        const p = await mountPopup(rawV2, { mock: rawMock });
        try {
            p.w.document.getElementById('openSettingsBtn').click();
            p.w.document.getElementById('openDevBtn').click();
            p.fetchLog.length = 0;
            p.w.document.getElementById('backendPingBtn').click();
            await new Promise((r) => setTimeout(r, 40));
            const leaked = p.fetchLog.filter((r) => JSON.stringify(r.headers).includes('CAMPUS'));
            assert.equal(leaked.length, 0, `CAMPUS token must NEVER be sent to default origin for ${badUrl}`);
        } finally {
            p.dom.window.close();
        }
    }
});

test('Round-2 P0-2a: storage.onChanged synchronously cancels 250ms assist & 650ms autoSolve timers BEFORE slow getSettings resolves (including off->on)', async () => {
    for (const mode of ['assist', 'autoSolve']) {
        const html = `
            <div class="problem" data-problem-id="p_capa">
                <p>Выберите верные пункты</p>
                <fieldset class="choicegroup">
                    <label><input type="checkbox" name="c1" value="a"> Alpha</label>
                    <label><input type="checkbox" name="c1" value="b"> Beta</label>
                </fieldset>
                <button type="button" class="submit btn-brand">Отправить</button>
            </div>`;
        const dom = new JSDOM('<!doctype html><html><body>' + html + '</body></html>', {
            url: 'https://courses.openedu.ru/xblock/block-v1:urfu+T+2026+type@vertical+block@v1',
            runScripts: 'outside-only'
        });
        const w = dom.window;
        let submitClicks = 0;
        let storageListener = null;
        let getSettingsDelayMs = 120;
        let currentStoredEnabled = true;
        try {
            w.TextEncoder = TextEncoder;
            w.AbortController = globalThis.AbortController;
            w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
            w.HTMLElement.prototype.getBoundingClientRect = () => ({ width: 800, height: 30, top: 0, left: 0 });
            w.document.querySelector('button.submit').addEventListener('click', () => { submitClicks += 1; });
            w.chrome = {
                runtime: { getManifest: () => ({ version: '3.2.4' }), onMessage: { addListener() {} }, sendMessage: async () => ({ ok: true, status: 200, json: {} }) },
                storage: {
                    local: { get: (_k, cb) => { cb?.({}); return Promise.resolve({}); }, set: (_o, cb) => { cb?.(); return Promise.resolve(); } },
                    onChanged: { addListener: (fn) => { storageListener = fn; } }
                }
            };
            for (const rel of ['js/core/settings_facade.js', 'js/platform_settings.js', 'js/openedu_rules_client.js', 'js/openedu_shared.js', 'js/openedu_course_api.js', 'js/openedu_parser.js', 'js/openedu_unknown_capture.js']) {
                w.eval(fs.readFileSync(path.join(REPO, rel), 'utf8'));
            }
            const origGetSettings = w.ParamExtSettings.getSettings;
            w.ParamExtSettings.getSettings = () => new Promise((resolve) => {
                setTimeout(() => resolve(w.ParamExtSettings.normalizeSettings({
                    platforms: { openedu: { enabled: currentStoredEnabled }, moodle: { enabled: true } },
                    backend: { openedu: { apiBaseUrl: 'https://api.example.test', apiToken: 'tok-1' } },
                    openedu: { mode, autoCheckAnswers: true }
                })), getSettingsDelayMs);
            });
            const contentCode = fs.readFileSync(path.join(REPO, 'js/openedu_content.js'), 'utf8').replace(
                '    boot();',
                `dataConsent = true; settings = window.ParamExtSettings.normalizeSettings({
                    platforms: { openedu: { enabled: true }, moodle: { enabled: true } },
                    backend: { openedu: { apiBaseUrl: 'https://api.example.test', apiToken: 'tok-1' } },
                    openedu: { mode: ${JSON.stringify(mode)}, autoCheckAnswers: true }
                });
                installStorageSync();
                window.__p02a = { parseQuestions, runOpeneduAutoActions };`
            );
            w.eval(contentCode);

            const qs = w.__p02a.parseQuestions();
            const stats = {
                [qs[0].questionKey]: {
                    matchSource: 'exact',
                    verifiedAnswers: [
                        { answerKey: qs[0].options[0].answerKey, answerText: 'Alpha', count: 10 },
                        { answerKey: qs[0].options[1].answerKey, answerText: 'Beta', count: 9 }
                    ]
                }
            };
            w.__p02a.runOpeneduAutoActions(qs, stats);

            // Fire storage.onChanged with enabled=false 50ms before timer (while getSettings takes 120ms!),
            // followed immediately by enabled=true before the first getSettings finishes!
            const triggerAt = mode === 'assist' ? 200 : 600;
            await new Promise((r) => setTimeout(r, triggerAt));
            currentStoredEnabled = false;
            storageListener({
                [SettingsFacade.STORAGE_KEY]: {
                    newValue: { platforms: { openedu: { enabled: false }, moodle: { enabled: true } } }
                }
            }, 'local');
            currentStoredEnabled = true;
            storageListener({
                [SettingsFacade.STORAGE_KEY]: {
                    newValue: { platforms: { openedu: { enabled: true }, moodle: { enabled: true } } }
                }
            }, 'local');

            await new Promise((r) => setTimeout(r, 250));
            assert.equal(submitClicks, 0, `${mode}: 0 submit/check clicks when disabled via storage.onChanged before slow getSettings`);
            void origGetSettings;
        } finally {
            dom.window.close();
        }
    }
});

test('Round-2 P0-2b: scheduleContinueAfterManualAnswer timers are cancelled by deactivateOpeneduRuntime (0 .next-btn clicks)', async () => {
    const html = `
        <div class="problem" data-problem-id="p_last">
            <p>Последний ручной вопрос</p>
            <input type="text" id="ans_last" value="student answer">
        </div>
        <button type="button" class="next-btn">Далее</button>`;
    const dom = new JSDOM('<!doctype html><html><body>' + html + '</body></html>', {
        url: 'https://courses.openedu.ru/courses/course-v1:T+1+2026/xblock/block-v1:T+1+2026+type@vertical+block@v9',
        runScripts: 'outside-only'
    });
    const w = dom.window;
    let nextClicks = 0;
    try {
        w.TextEncoder = TextEncoder;
        w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
        w.HTMLElement.prototype.getBoundingClientRect = () => ({ width: 800, height: 30, top: 0, left: 0 });
        w.document.querySelector('.next-btn').addEventListener('click', () => { nextClicks += 1; });
        w.chrome = {
            runtime: { getManifest: () => ({ version: '3.2.4' }), onMessage: { addListener() {} }, sendMessage: async () => ({ ok: true, status: 200, json: {} }) },
            storage: { local: { get: (_k, cb) => { cb?.({}); return Promise.resolve({}); }, set: (_o, cb) => { cb?.(); return Promise.resolve(); } }, onChanged: { addListener() {} } }
        };
        for (const rel of ['js/core/settings_facade.js', 'js/platform_settings.js', 'js/openedu_rules_client.js', 'js/openedu_shared.js', 'js/openedu_course_api.js', 'js/openedu_parser.js', 'js/openedu_unknown_capture.js']) {
            w.eval(fs.readFileSync(path.join(REPO, rel), 'utf8'));
        }
        const contentCode = fs.readFileSync(path.join(REPO, 'js/openedu_content.js'), 'utf8').replace(
            '    boot();',
            `dataConsent = true; settings = window.ParamExtSettings.normalizeSettings({
                platforms: { openedu: { enabled: true }, moodle: { enabled: true } },
                backend: { openedu: { apiBaseUrl: 'https://api.example.test', apiToken: 'tok-1' } },
                openedu: { mode: 'autoSolve', autoAdvanceEnabled: true, autoAdvanceDelayMs: 500, missingAnswerAction: 'alert' }
            });
            window.__p02b = {
                parseQuestions,
                setPending: (q) => { pendingManualAnswerQuestion = q; },
                scheduleContinueAfterManualAnswer,
                deactivate: () => { settings.platforms.openedu.enabled = false; deactivateOpeneduRuntime(); }
            };`
        );
        w.eval(contentCode);

        const qs = w.__p02b.parseQuestions();
        w.__p02b.setPending(qs[0]);
        w.__p02b.scheduleContinueAfterManualAnswer('input');
        w.__p02b.deactivate();

        await new Promise((r) => setTimeout(r, 1150));
        assert.equal(nextClicks, 0, '.next-btn MUST NOT be clicked after deactivateOpeneduRuntime');
    } finally {
        dom.window.close();
    }
});

test('Round-2 P0-2c: postWithRetry never retries stale POST onto new server/token after off->deactivate->on + resetConnectionState', async () => {
    const dom = new JSDOM('<!doctype html><body></body>', {
        url: 'https://courses.openedu.ru/xblock/block-v1:urfu+T+2026+type@vertical+block@v3',
        runScripts: 'outside-only'
    });
    const w = dom.window;
    const sentHttp = [];
    let releaseFirst;
    try {
        w.TextEncoder = TextEncoder;
        w.AbortController = globalThis.AbortController;
        w.chrome = {
            runtime: {
                getManifest: () => ({ version: '3.2.4' }),
                onMessage: { addListener() {} },
                sendMessage: (msg, cb) => {
                    if (msg?.type === 'PARAMEXT_HTTP') {
                        sentHttp.push(msg.request);
                        if (sentHttp.length === 1) {
                            releaseFirst = () => cb({ ok: true, status: 200, json: {} });
                            return;
                        }
                        cb({ ok: true, status: 200, json: {} });
                    }
                },
                lastError: null
            },
            storage: { local: { get: (_k, cb) => { cb?.({}); return Promise.resolve({}); }, set: (_o, cb) => { cb?.(); return Promise.resolve(); } }, onChanged: { addListener() {} } }
        };
        for (const rel of ['js/core/settings_facade.js', 'js/platform_settings.js', 'js/openedu_rules_client.js', 'js/openedu_shared.js', 'js/openedu_course_api.js', 'js/openedu_parser.js', 'js/openedu_unknown_capture.js']) {
            w.eval(fs.readFileSync(path.join(REPO, rel), 'utf8'));
        }
        const contentCode = fs.readFileSync(path.join(REPO, 'js/openedu_content.js'), 'utf8').replace(
            '    boot();',
            `dataConsent = true; settings = window.ParamExtSettings.normalizeSettings({
                platforms: { openedu: { enabled: true }, moodle: { enabled: true } },
                backend: { openedu: { apiBaseUrl: 'https://old.invalid/api', apiToken: 'OLD-TOK' } }
            });
            window.__p02c = {
                postWithRetry,
                switchServer: () => {
                    settings.platforms.openedu.enabled = false;
                    deactivateOpeneduRuntime();
                    settings.backend.openedu.apiBaseUrl = 'https://new.invalid/api';
                    settings.backend.openedu.apiToken = 'NEW-TOK';
                    resetConnectionState('switch');
                    settings.platforms.openedu.enabled = true;
                }
            };`
        );
        w.eval(contentCode);

        const pendingPromise = w.__p02c.postWithRetry('/v2/openedu/attempts', { test: 'prior' }, 1);
        await new Promise((r) => setTimeout(r, 20));
        assert.equal(sentHttp.length, 1);

        w.__p02c.switchServer();
        releaseFirst();
        const res = await pendingPromise;
        await new Promise((r) => setTimeout(r, 50));

        assert.equal(res.ok, false);
        assert.equal(res.error, 'aborted_stale_connection');
        assert.equal(sentHttp.length, 1, 'ZERO retry POSTs may be sent to new.invalid after connection/generation change');
    } finally {
        dom.window.close();
    }
});

test('Round-2 P1-3: verifyOpeneduAuth rejects HTML 200, redirected 200, 204, and non-contract JSON 200 without overwriting OLD token', async () => {
    const mock = createMockStorage({
        [SettingsFacade.STORAGE_KEY]: SettingsFacade.normalizeSettings({
            onboarding: { privacyAccepted: true, completed: true, moodleOnly: false },
            backend: { openedu: { apiToken: 'OLD-WORKING-TOKEN' } }
        })
    });
    const badResponses = [
        { ok: true, status: 200, redirected: true, json: async () => { throw new SyntaxError('Unexpected token <'); } },
        { ok: true, status: 200, redirected: false, json: async () => { throw new SyntaxError('HTML login page'); } },
        { ok: true, status: 204, redirected: false, json: async () => null },
        { ok: true, status: 200, redirected: false, json: async () => ({ hello: 'world' }) }
    ];
    let idx = 0;
    const p = await mountPopup({}, {
        mock,
        onFetch: async (url) => {
            if (url.endsWith('/v2/users/me/stats')) {
                return badResponses[idx++] || badResponses[badResponses.length - 1];
            }
            return { ok: true, status: 200, redirected: false, json: async () => ({}) };
        }
    });
    try {
        p.w.document.getElementById('openSettingsBtn').click();
        p.w.document.getElementById('changeTokenBtn').click();

        for (let i = 0; i < badResponses.length; i += 1) {
            p.w.document.getElementById('backendApiToken').value = 'INVALID-' + i;
            p.w.document.getElementById('setupContinueBtn').click();
            await new Promise((r) => setTimeout(r, 30));
            assert.equal(mock.store[SettingsFacade.STORAGE_KEY].backend.openedu.apiToken, 'OLD-WORKING-TOKEN', `case ${i} must keep OLD token`);
            assert.equal(p.w.document.getElementById('setupError').classList.contains('hidden'), false);
        }
    } finally {
        p.dom.window.close();
    }
});

test('Round-2 P1-4: disabled Moodle hides dynamically inserted .icon.magic inside already-registered closed shadow root', async () => {
    const mock = createMockStorage({
        [SettingsFacade.STORAGE_KEY]: SettingsFacade.normalizeSettings({
            platforms: { openedu: { enabled: true }, moodle: { enabled: false } },
            moodle: { mode: 'wand' }
        })
    });
    const dom = new JSDOM('<!doctype html><body><div id="existing-host"></div></body>', {
        runScripts: 'outside-only',
        url: 'https://moodle.example.edu/mod/quiz/attempt.php?attempt=77'
    });
    const w = dom.window;
    try {
        w.chrome = {
            runtime: { onMessage: { addListener: () => {} }, lastError: null },
            storage: { local: mock.local, onChanged: mock.onChanged }
        };
        w.eval(fs.readFileSync(path.join(REPO, 'js/core/settings_facade.js'), 'utf8'));
        w.eval(fs.readFileSync(path.join(REPO, 'js/platform_settings.js'), 'utf8'));
        w.eval(fs.readFileSync(path.join(REPO, 'js/content_logic.js'), 'utf8'));
        await new Promise((r) => setTimeout(r, 30));

        // Create closed shadow root on EXISTING div (no document childList mutation!) and register it
        const closedRoot = w.document.getElementById('existing-host').attachShadow({ mode: 'closed' });
        w.ParamExtMoodleShadowRoots.add(closedRoot);

        // Dynamically append button.icon.magic INSIDE the closed shadow root
        const btn = w.document.createElement('button');
        btn.className = 'icon magic';
        closedRoot.appendChild(btn);

        await new Promise((r) => setTimeout(r, 40));
        assert.equal(btn.style.display, 'none', 'dynamic .icon.magic inside closed shadow root must be hidden when Moodle disabled');
    } finally {
        dom.window.close();
    }
});

test('Round-2 P1-5: background_worker isolates Moodle Start by (tabId, attemptId) so window.open child never starts, while page 2 of owner tab applies queue and advances', async () => {
    // Load real background_worker.js message handler in minimal worker context
    const vm = require('node:vm');
    let workerMsgListener = null;
    let tabRemovedListener = null;
    const workerCtx = vm.createContext({
        console,
        setTimeout,
        clearTimeout,
        addEventListener: () => {},
        AbortController: globalThis.AbortController,
        fetch: async () => ({ ok: true, status: 200, text: async () => '{}', headers: { get: () => '' } }),
        importScripts: (...files) => {
            for (const f of files) {
                if (f === 'background.js' || f === 'reminders_background.js') continue;
                vm.runInContext(fs.readFileSync(path.join(REPO, 'js', f), 'utf8'), workerCtx);
            }
        },
        chrome: {
            runtime: {
                getURL: (p) => p,
                onInstalled: { addListener() {} },
                onStartup: { addListener() {} },
                onMessage: { addListener: (fn) => { workerMsgListener = fn; } },
                lastError: null
            },
            storage: { local: createMockStorage().local },
            tabs: {
                create: () => {},
                query: (_q, cb) => cb([]),
                update: () => {},
                onRemoved: { addListener: (fn) => { tabRemovedListener = fn; } }
            }
        }
    });
    workerCtx.self = workerCtx;
    workerCtx.globalThis = workerCtx;
    vm.runInContext(fs.readFileSync(path.join(REPO, 'js/background_worker.js'), 'utf8'), workerCtx);
    assert.ok(workerMsgListener, 'background_worker registered onMessage listener');

    const mock = createMockStorage({
        [SettingsFacade.STORAGE_KEY]: SettingsFacade.normalizeSettings({
            platforms: { openedu: { enabled: true }, moodle: { enabled: true } },
            moodle: { mode: 'autoSolve', nextButtonText: 'Следующая страница' }
        })
    });

    async function bootMoodlePage(tabId, url, initialValue, autoInsertFn) {
        const dom = new JSDOM(`<!doctype html><body><div class="que"><input type="text" value="${initialValue}"></div><input type="submit" value="Следующая страница"></body>`, {
            runScripts: 'outside-only',
            url
        });
        const w = dom.window;
        let clicked = false;
        let msgListener = null;
        let applyCalls = 0;
        w.document.querySelector('input[type="submit"]').addEventListener('click', () => { clicked = true; });
        if (autoInsertFn) {
            w.ParamExtMoodleAutoInsert = {
                apply: () => {
                    applyCalls += 1;
                    return autoInsertFn(w.document.querySelector('input[type="text"]'));
                }
            };
        }
        w.chrome = {
            runtime: {
                onMessage: { addListener: (fn) => { msgListener = fn; } },
                sendMessage: (msg, cb) => {
                    workerMsgListener(msg, { tab: { id: tabId } }, (resp) => cb && cb(resp));
                },
                lastError: null
            },
            storage: { local: mock.local, onChanged: mock.onChanged }
        };
        w.eval(fs.readFileSync(path.join(REPO, 'js/core/settings_facade.js'), 'utf8'));
        w.eval(fs.readFileSync(path.join(REPO, 'js/platform_settings.js'), 'utf8'));
        w.eval(fs.readFileSync(path.join(REPO, 'js/content_logic.js'), 'utf8'));
        await new Promise((r) => setTimeout(r, 30));
        return { dom, w, msgListener, isClicked: () => clicked, getApplyCalls: () => applyCalls };
    }

    // 1. Tab 10 starts autoSolve on attempt=42
    const tabA1 = await bootMoodlePage(10, 'https://moodle.example.edu/mod/quiz/attempt.php?attempt=42', 'filled');
    tabA1.msgListener({ type: 'START_AUTO_SOLVE' }, {}, () => {});

    // 2. window.open child Tab 11 opens exact same URL/attempt with filled field -> MUST NOT inherit active autoSolve!
    const tabChild = await bootMoodlePage(11, 'https://moodle.example.edu/mod/quiz/attempt.php?attempt=42', 'filled');
    let pingChild = null;
    tabChild.msgListener({ type: 'MOODUSH_PING_TAB' }, {}, (r) => { pingChild = r; });
    assert.equal(pingChild.autoSolving, false, 'window.open child tab (tabId=11) must NOT inherit Start from tab 10');

    // 3. Tab 10 navigates to &page=2 with EMPTY field and queued answer -> applies queue once and marks active!
    tabA1.dom.window.close();
    const tabA2 = await bootMoodlePage(10, 'https://moodle.example.edu/mod/quiz/attempt.php?attempt=42&page=2', '', (input) => {
        input.value = 'queued-answer';
        return 1;
    });
    let pingA2 = null;
    tabA2.msgListener({ type: 'MOODUSH_PING_TAB' }, {}, (r) => { pingA2 = r; });
    assert.equal(pingA2.autoSolving, true, 'owner tab page 2 keeps active autoSolve');
    assert.equal(tabA2.getApplyCalls(), 1, 'owner tab page 2 applies ParamExtMoodleAutoInsert queue once');
    assert.equal(tabA2.w.document.querySelector('input[type="text"]').value, 'queued-answer');

    // Clean up timers & test tab removal clears worker entry
    tabA2.msgListener({ type: 'STOP_AUTO_SOLVE' }, {}, () => {});
    tabRemovedListener?.(10);
    tabA2.dom.window.close();
    tabChild.dom.window.close();
});

test('Round-2 P1-6: MAIN world openedu_network_probe starts disabled and publishes ZERO payloads until enabled via control signal', async () => {
    const dom = new JSDOM('<!doctype html><body></body>', {
        runScripts: 'outside-only',
        url: 'https://courses.openedu.ru/course/demo'
    });
    const w = dom.window;
    const posted = [];
    let clonedCount = 0;
    try {
        w.fetch = async (url) => ({
            url: String(url),
            clone: () => {
                clonedCount += 1;
                return { json: async () => ({ blocks: { b1: { type: 'problem' } } }) };
            }
        });
        w.addEventListener('message', (ev) => {
            if (ev.data?.type === 'PARAMEXT_OPENEDU_COURSE_PAYLOAD') {
                posted.push(ev.data);
            }
        });
        w.eval(fs.readFileSync(path.join(REPO, 'js/openedu_network_probe.js'), 'utf8'));

        // Starts disabled -> ordinary page fetch MUST NOT clone or post payload!
        await w.fetch('https://courses.openedu.ru/api/courseware/course/demo');
        await new Promise((r) => setTimeout(r, 30));
        assert.equal(clonedCount, 0, 'disabled probe must not clone response');
        assert.equal(posted.length, 0, 'disabled probe must post 0 course payloads');

        // Enable probe -> fetch captures and posts payload (dispatch MessageEvent with source===window matching browser semantics)
        w.dispatchEvent(new w.MessageEvent('message', {
            data: { type: 'PARAMEXT_OPENEDU_PROBE_CONTROL', enabled: true },
            source: w,
            origin: w.location.origin
        }));
        await new Promise((r) => setTimeout(r, 20));
        await w.fetch('https://courses.openedu.ru/api/courseware/course/demo');
        await new Promise((r) => setTimeout(r, 30));
        assert.equal(clonedCount, 1);
        assert.equal(posted.length, 1);

        // Disable probe again -> stops capturing immediately
        w.dispatchEvent(new w.MessageEvent('message', {
            data: { type: 'PARAMEXT_OPENEDU_PROBE_CONTROL', enabled: false },
            source: w,
            origin: w.location.origin
        }));
        await new Promise((r) => setTimeout(r, 20));
        await w.fetch('https://courses.openedu.ru/api/courseware/course/demo');
        await new Promise((r) => setTimeout(r, 30));
        assert.equal(clonedCount, 1);
        assert.equal(posted.length, 1);
    } finally {
        dom.window.close();
    }
});

test('Round-2 P1-7: historical V2 profile migrated through v3.2.4 (without tokenInheritedFromLegacy) clears shared legacy secret on disconnect', async () => {
    // Exact shape produced by 8d3ed00:js/platform_settings.js:274-295 during legacy -> v3.2.4 migration
    const v324MigratedV2 = {
        activePlatform: 'openedu',
        onboarding: { privacyAccepted: true, allowTechnicalDataCollection: true, completed: true, moodleOnly: false },
        backend: {
            openedu: { apiBaseUrl: 'https://shared.example/api', apiToken: 'SHARED-324', requestTimeoutMs: 4000 },
            moodle: { apiBaseUrl: 'https://shared.example/api', apiToken: 'SHARED-324', requestTimeoutMs: 4000 }
        },
        moodle: { mode: 'autoInsert', wandHotkey: 'F2', insertHotkey: 'Alt+KeyA', autoInsertOnLoad: true, nextButtonText: 'Далее', autoSolving: false }
    };
    const mock = createMockStorage({
        [SettingsFacade.STORAGE_KEY]: v324MigratedV2,
        [SettingsFacade.LEGACY_KEY]: { mode: 'autoInsert', backend: { apiBaseUrl: 'https://shared.example/api', apiToken: 'SHARED-324' } }
    });

    const disc = await SettingsFacade.disconnect({ storage: mock.local });
    assert.equal(disc.ok, true);
    assert.equal(mock.store[SettingsFacade.STORAGE_KEY].backend.openedu.apiToken, '');
    assert.equal(mock.store[SettingsFacade.STORAGE_KEY].backend.moodle.apiToken, '', 'v3.2.4 duplicated legacy secret cleared from backend.moodle');
    assert.equal(mock.store[SettingsFacade.LEGACY_KEY].backend.apiToken, '', 'v3.2.4 duplicated legacy secret cleared from paramExtSettings.backend');
    assert.equal(mock.store[SettingsFacade.STORAGE_KEY].moodle.mode, 'autoInsert', 'Moodle mode preserved');
});

test('Round-2 P1-9: incorrect answer row is non-interactive (<div role=note>), unfocusable, and cannot be activated by click/Enter/Space', () => {
    const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://courses.openedu.ru/course/test' });
    dom.window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
    const applied = [];
    const ui = MoodushStickUI.createMoodushStickUI({
        document: dom.window.document,
        initialOpen: true,
        onApplyAnswer: ({ answer }) => { applied.push(answer.id); return true; }
    });
    try {
        ui.setQuestions([{
            id: 'q1', number: 1, prompt: 'Вопрос',
            answers: [
                { id: 'v1', text: 'Верный A', source: 'verified', count: 5 },
                { id: 'i1', text: 'Неверный B', source: 'incorrect', count: 3 }
            ]
        }]);
        const sr = ui.getShadowRoot();
        const incEl = sr.querySelector('[data-source="incorrect"] [data-testid="incorrect-answer-row"]');
        assert.ok(incEl);
        assert.equal(incEl.tagName, 'DIV');
        assert.equal(incEl.getAttribute('role'), 'note');
        assert.equal(incEl.getAttribute('aria-label').includes('Вставить ответ'), false);
        assert.equal(sr.querySelector('[data-source="incorrect"] [data-testid="apply-answer-btn"]'), null);
        const visibleIncBtns = Array.from(sr.querySelectorAll('[data-source="incorrect"] button')).filter((b) => b.style.display !== 'none');
        assert.equal(visibleIncBtns.length, 0);

        incEl.click();
        incEl.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        incEl.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: ' ', bubbles: true }));
        assert.deepEqual(applied, [], 'incorrect row must never trigger onApplyAnswer');
    } finally {
        ui.destroy();
        dom.window.close();
    }
});

test('Round-2 P1-10: Moodle Esc hides even when focus is inside <dialog><input type=search> without preventDefault, and OpenEdu iframe return opens panel in collapsedMode=hidden', async () => {
    // 1. Moodle Esc inside native <dialog><input type="search">
    const mock = createMockStorage({
        [SettingsFacade.STORAGE_KEY]: SettingsFacade.normalizeSettings({
            platforms: { openedu: { enabled: true }, moodle: { enabled: true } },
            moodle: { mode: 'wand', wandHotkey: 'Alt+KeyS' }
        })
    });
    const mDom = new JSDOM('<!doctype html><body><div id="h"></div><dialog open><input type="search" id="dlg-search"></dialog></body>', {
        runScripts: 'outside-only',
        url: 'https://moodle.example.edu/mod/quiz/attempt.php?attempt=8'
    });
    const mw = mDom.window;
    try {
        const root = mw.document.getElementById('h').attachShadow({ mode: 'closed' });
        root.innerHTML = '<button class="icon magic"></button>';
        mw.ParamExtMoodleShadowRoots = new Set([root]);
        mw.chrome = {
            runtime: { onMessage: { addListener: () => {} }, lastError: null },
            storage: { local: mock.local, onChanged: mock.onChanged }
        };
        mw.eval(fs.readFileSync(path.join(REPO, 'js/core/settings_facade.js'), 'utf8'));
        mw.eval(fs.readFileSync(path.join(REPO, 'js/platform_settings.js'), 'utf8'));
        mw.eval(fs.readFileSync(path.join(REPO, 'js/content_logic.js'), 'utf8'));
        await new Promise((r) => setTimeout(r, 30));

        const searchEl = mw.document.getElementById('dlg-search');
        searchEl.focus();
        const escEv = new mw.KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true });
        searchEl.dispatchEvent(escEv);
        assert.equal(root.querySelector('.icon.magic').style.display, 'none', 'Esc hides Moodle button even from focused search input inside dialog');
        assert.equal(escEv.defaultPrevented, false, 'Esc MUST NOT call preventDefault so native <dialog> closes');
    } finally {
        mDom.window.close();
    }

    // 2. OpenEdu top frame in collapsedMode=hidden receiving child PARAMEXT_OPENEDU_WANDS_VISIBILITY true -> false
    const oDom = new JSDOM('<!doctype html><body></body>', {
        runScripts: 'outside-only',
        url: 'https://courses.openedu.ru/courses/course-v1:T+1+2026/course/'
    });
    const ow = oDom.window;
    try {
        ow.TextEncoder = TextEncoder;
        ow.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
        ow.chrome = {
            runtime: { getManifest: () => ({ version: '3.2.4' }), onMessage: { addListener() {} }, sendMessage: async () => ({}) },
            storage: { local: { get: (_k, cb) => { cb?.({}); return Promise.resolve({}); }, set: (_o, cb) => { cb?.(); return Promise.resolve(); } }, onChanged: { addListener() {} } }
        };
        for (const rel of ['js/core/settings_facade.js', 'js/platform_settings.js', 'js/openedu_rules_client.js', 'js/openedu_shared.js', 'js/openedu_course_api.js', 'js/openedu_parser.js', 'js/openedu_unknown_capture.js', 'js/ui/moodush_stick_ui.js']) {
            ow.eval(fs.readFileSync(path.join(REPO, rel), 'utf8'));
        }
        const contentCode = fs.readFileSync(path.join(REPO, 'js/openedu_content.js'), 'utf8').replace(
            '    boot();',
            `dataConsent = true; settings = window.ParamExtSettings.normalizeSettings({
                platforms: { openedu: { enabled: true }, moodle: { enabled: true } },
                openedu: { mode: 'stick', collapsedMode: 'hidden' }
            });
            installPageMonitors();
            window.__o10 = { ensureShadowStickUI };`
        );
        ow.eval(contentCode);

        const ui = ow.__o10.ensureShadowStickUI();
        ui.openPanel();
        ow.dispatchEvent(new ow.MessageEvent('message', { origin: ow.location.origin, data: { type: 'PARAMEXT_OPENEDU_WANDS_VISIBILITY', hidden: true } }));
        assert.equal(ui.isHidden(), true);
        assert.equal(ui.getState().isOpen, false);

        ow.dispatchEvent(new ow.MessageEvent('message', { origin: ow.location.origin, data: { type: 'PARAMEXT_OPENEDU_WANDS_VISIBILITY', hidden: false } }));
        assert.equal(ui.isHidden(), false);
        assert.equal(ui.getState().isOpen, true, 'child visibility restore in collapsedMode=hidden MUST explicitly open top panel');
    } finally {
        ow.MoodushStickUI?.getRegistry().getInstances().forEach((u) => u.destroy());
        oDom.window.close();
    }
});

test('Round-2 P1-11 + P2-11: two independent facade instances serialize disconnect vs theme update, concurrent disconnect aborts in-flight replaceCredential, and toPublicSettings deletes apiToken', async () => {
    const vm = require('node:vm');
    const facadeCode = fs.readFileSync(path.join(REPO, 'js/core/settings_facade.js'), 'utf8');
    const sharedMock = createMockStorage({
        [SettingsFacade.STORAGE_KEY]: SettingsFacade.normalizeSettings({
            onboarding: { privacyAccepted: true, completed: true, moodleOnly: false },
            backend: { openedu: { apiToken: 'OLD-SECRET' } },
            ui: { theme: 'light' }
        })
    }, { asyncDelayMs: 12 });

    function createIsolatedFacade() {
        const ctx = vm.createContext({
            console, setTimeout, clearTimeout, URL, AbortController: globalThis.AbortController,
            chrome: { storage: { local: sharedMock.local, onChanged: sharedMock.onChanged }, runtime: { lastError: null } }
        });
        ctx.globalThis = ctx;
        vm.runInContext(facadeCode, ctx);
        return ctx.MoodushSettingsFacade;
    }

    const facadeA = createIsolatedFacade();
    const facadeB = createIsolatedFacade();

    // 1. Parallel disconnect in Window A + theme update in Window B -> theme=dark AND apiToken='' (no token resurrection!)
    const [discRes, themeRes] = await Promise.all([
        facadeA.disconnect({}),
        facadeB.updateSettings((d) => { d.ui.theme = 'dark'; return d; })
    ]);
    assert.equal(discRes.ok, true);
    assert.equal(themeRes.ui.theme, 'dark');
    assert.equal(sharedMock.store[SettingsFacade.STORAGE_KEY].ui.theme, 'dark');
    assert.equal(sharedMock.store[SettingsFacade.STORAGE_KEY].backend.openedu.apiToken, '', 'parallel theme update must NEVER resurrect disconnected token');

    // 2. Delayed verifyFn in Window B while Window A runs disconnect -> Window B aborts on connectionRevision mismatch!
    await facadeA.updateSettings((d) => { d.backend.openedu.apiToken = 'PRE-VERIFY'; return d; });
    let releaseVerify;
    const replacePromise = facadeB.replaceCredential({
        token: 'ZOMBIE-NEW',
        verifyFn: () => new Promise((resolve) => { releaseVerify = () => resolve({ ok: true, status: 200 }); })
    });
    await new Promise((r) => setTimeout(r, 30));
    await facadeA.disconnect({});
    releaseVerify();
    const repRes = await replacePromise;
    assert.equal(repRes.ok, false);
    assert.equal(repRes.code, 'connection_revision_changed', 'concurrent disconnect must invalidate in-flight replaceCredential');
    assert.equal(sharedMock.store[SettingsFacade.STORAGE_KEY].backend.openedu.apiToken, '', 'ZOMBIE-NEW must never be written after concurrent disconnect');

    // 3. P2-11: toPublicSettings literally deletes apiToken properties
    const pub = SettingsFacade.toPublicSettings({
        backend: { openedu: { apiToken: 'SECRET-1' }, moodle: { apiToken: 'SECRET-2' } }
    });
    assert.equal(Object.hasOwn(pub.backend.openedu, 'apiToken'), false);
    assert.equal(Object.hasOwn(pub.backend.moodle, 'apiToken'), false);
    assert.equal(pub.backend.openedu.hasToken, true);
    assert.equal(pub.backend.moodle.hasToken, true);
});

test('Round-3 P1-11: chrome.runtime.connect(moodush.settings.v3) bypasses legacy Bus, serializes 15 parallel disconnect vs theme races with 1 write/op, rejects foreign sender, and never falls back locally', async () => {
    const vm = require('node:vm');
    const EXT_ID = 'moodush-ext-id-1234';
    const sharedStore = {};
    const workerSetLog = [];
    const clientSetLog = [];
    let jitterToggle = 0;

    function makeWrappedStorage(setLog) {
        return {
            get(keys, cb) {
                const res = {};
                const list = Array.isArray(keys) ? keys : (typeof keys === 'string' ? [keys] : Object.keys(sharedStore));
                for (const k of list) {
                    if (Object.prototype.hasOwnProperty.call(sharedStore, k)) {
                        res[k] = JSON.parse(JSON.stringify(sharedStore[k]));
                    }
                }
                setTimeout(() => cb && cb(res), 2);
            },
            set(items, cb) {
                jitterToggle = (jitterToggle + 1) % 3;
                const delay = jitterToggle === 0 ? 1 : (jitterToggle === 1 ? 8 : 3);
                setLog.push({
                    keys: Object.keys(items),
                    v2Rev: items[SettingsFacade.STORAGE_KEY]?.meta?.connectionRevision,
                    token: items[SettingsFacade.STORAGE_KEY]?.backend?.openedu?.apiToken
                });
                setTimeout(() => {
                    for (const [k, v] of Object.entries(items)) {
                        sharedStore[k] = JSON.parse(JSON.stringify(v));
                    }
                    cb && cb();
                }, delay);
            },
            remove(keys, cb) {
                const list = Array.isArray(keys) ? keys : [keys];
                setTimeout(() => {
                    for (const k of list) delete sharedStore[k];
                    cb && cb();
                }, 1);
            }
        };
    }

    const onConnectListeners = [];
    const onMessageListeners = [];

    function createPortPair(name, senderId) {
        const clientMsgListeners = [];
        const clientDiscListeners = [];
        const serverMsgListeners = [];
        const serverDiscListeners = [];
        let closed = false;
        const clientPort = {
            name,
            postMessage(msg) {
                if (closed) throw new Error('Port closed');
                const cloned = JSON.parse(JSON.stringify(msg));
                setTimeout(() => {
                    if (!closed) serverMsgListeners.forEach((fn) => fn(cloned));
                }, 0);
            },
            disconnect() {
                if (closed) return;
                closed = true;
                setTimeout(() => serverDiscListeners.forEach((fn) => fn()), 0);
            },
            onMessage: { addListener: (fn) => clientMsgListeners.push(fn) },
            onDisconnect: { addListener: (fn) => clientDiscListeners.push(fn) }
        };
        const serverPort = {
            name,
            sender: { id: senderId },
            postMessage(msg) {
                if (closed) throw new Error('Port closed');
                const cloned = JSON.parse(JSON.stringify(msg));
                setTimeout(() => {
                    if (!closed) clientMsgListeners.forEach((fn) => fn(cloned));
                }, 0);
            },
            disconnect() {
                if (closed) return;
                closed = true;
                setTimeout(() => clientDiscListeners.forEach((fn) => fn()), 0);
            },
            onMessage: { addListener: (fn) => serverMsgListeners.push(fn) },
            onDisconnect: { addListener: (fn) => serverDiscListeners.push(fn) }
        };
        return { clientPort, serverPort, isClosed: () => closed };
    }

    // Boot real background_worker.js with simulated legacy commons.js Bus onMessage interference!
    const workerCtx = vm.createContext({
        console,
        setTimeout,
        clearTimeout,
        URL,
        addEventListener: () => {},
        AbortController: globalThis.AbortController,
        fetch: async () => ({ ok: true, status: 200, text: async () => '{}', headers: { get: () => '' } }),
        importScripts: (...files) => {
            for (const f of files) {
                if (f === 'background.js') {
                    // Simulate legacy commons.js Bus.messageHandler replying synchronously with error to non-parcel messages!
                    onMessageListeners.push((_msg, _sender, sendResponse) => {
                        sendResponse({ error_type: 'Bus.messageHandler isParcel ==> false' });
                    });
                    continue;
                }
                if (f === 'reminders_background.js') continue;
                vm.runInContext(fs.readFileSync(path.join(REPO, 'js', f), 'utf8'), workerCtx);
            }
        },
        chrome: {
            runtime: {
                id: EXT_ID,
                getURL: (p) => p,
                onInstalled: { addListener() {} },
                onStartup: { addListener() {} },
                onMessage: { addListener: (fn) => onMessageListeners.push(fn) },
                onConnect: { addListener: (fn) => onConnectListeners.push(fn) },
                lastError: null
            },
            storage: { local: makeWrappedStorage(workerSetLog) },
            tabs: {
                create: () => {},
                query: (_q, cb) => cb([]),
                update: () => {},
                onRemoved: { addListener() {} }
            }
        }
    });
    workerCtx.self = workerCtx;
    workerCtx.globalThis = workerCtx;
    vm.runInContext(fs.readFileSync(path.join(REPO, 'js/background_worker.js'), 'utf8'), workerCtx);

    // Verify foreign sender.id is rejected/disconnected by worker onConnect!
    const foreignPair = createPortPair('moodush.settings.v3', 'evil-other-extension');
    onConnectListeners.forEach((fn) => fn(foreignPair.serverPort));
    assert.equal(foreignPair.isClosed(), true, 'foreign sender.id port must be disconnected immediately');

    // Create TWO completely independent extension page contexts (separate chrome.storage.local objects!)
    function createExtensionWindowFacade() {
        const ctx = vm.createContext({
            console,
            setTimeout,
            clearTimeout,
            URL,
            chrome: {
                runtime: {
                    id: EXT_ID,
                    lastError: null,
                    sendMessage: (msg, cb) => {
                        // Legacy Bus listener fires first and responds with isParcel==>false!
                        let responded = false;
                        for (const fn of onMessageListeners) {
                            fn(msg, { id: EXT_ID }, (resp) => {
                                if (!responded) {
                                    responded = true;
                                    cb && cb(resp);
                                }
                            });
                        }
                    },
                    connect: ({ name }) => {
                        const pair = createPortPair(name, EXT_ID);
                        onConnectListeners.forEach((fn) => fn(pair.serverPort));
                        return pair.clientPort;
                    }
                },
                storage: { local: makeWrappedStorage(clientSetLog) }
            }
        });
        ctx.window = ctx;
        ctx.globalThis = ctx;
        vm.runInContext(fs.readFileSync(path.join(REPO, 'js/core/settings_facade.js'), 'utf8'), ctx);
        return ctx.MoodushSettingsFacade;
    }

    const winA = createExtensionWindowFacade();
    const winB = createExtensionWindowFacade();

    // Run 15 real parallel disconnect() vs patchSettingsObject({ ui: { theme: 'dark' } }) races!
    for (let i = 0; i < 15; i += 1) {
        sharedStore[SettingsFacade.STORAGE_KEY] = SettingsFacade.normalizeSettings({
            meta: { connectionRevision: i * 10 },
            onboarding: { privacyAccepted: true, completed: true, moodleOnly: false },
            ui: { theme: 'light' },
            backend: { openedu: { apiBaseUrl: 'https://paramext.ruka.me/api', apiToken: `OLD-${i}` } }
        });
        sharedStore[SettingsFacade.LEGACY_KEY] = SettingsFacade.toLegacySettings(sharedStore[SettingsFacade.STORAGE_KEY]);
        const setsBefore = workerSetLog.length;

        const [discRes, patchRes] = await Promise.all([
            winA.disconnect(),
            winB.patchSettingsObject({ ui: { theme: 'dark' } })
        ]);
        assert.equal(discRes.ok, true, `run ${i}: disconnect ok`);
        assert.equal(patchRes.ui.theme, 'dark', `run ${i}: patch ok`);

        const finalV2 = sharedStore[SettingsFacade.STORAGE_KEY];
        assert.equal(finalV2.backend.openedu.apiToken, '', `run ${i}: OLD-${i} must NEVER resurrect after parallel disconnect + theme change`);
        assert.equal(finalV2.ui.theme, 'dark', `run ${i}: dark theme must survive`);
        assert.equal(finalV2.meta.connectionRevision, i * 10 + 1, `run ${i}: connectionRevision must advance monotonically`);
        assert.equal(workerSetLog.length - setsBefore, 2, `run ${i}: exactly 1 storage.local.set per operation (2 total, 0 double writes)`);
    }
    assert.equal(clientSetLog.length, 0, 'client contexts must perform ZERO direct storage.local.set writes when worker port exists');

    // Verify changeBackendOrigin also routes strictly through worker port with 0 client storage writes!
    const originRes = await winB.changeBackendOrigin({
        apiBaseUrl: 'https://selfhost.example.edu/api',
        allowDisconnectOnOriginChange: true,
        verifyAvailabilityFn: async () => ({ ok: true, status: 200 })
    });
    assert.equal(originRes.ok, true);
    assert.equal(originRes.originChanged, true);
    assert.equal(sharedStore[SettingsFacade.STORAGE_KEY].backend.openedu.apiBaseUrl, 'https://selfhost.example.edu/api');
    assert.equal(clientSetLog.length, 0, 'changeBackendOrigin must also perform ZERO direct client storage writes');

    // Verify port disconnect mid-flight NEVER falls back to local storage.local.set!
    const brokenClientSets = [];
    const brokenCtx = vm.createContext({
        console,
        setTimeout,
        clearTimeout,
        URL,
        chrome: {
            runtime: {
                id: EXT_ID,
                lastError: null,
                connect: () => {
                    const discListeners = [];
                    return {
                        postMessage: () => {
                            setTimeout(() => discListeners.forEach((fn) => fn()), 5);
                        },
                        onMessage: { addListener() {} },
                        onDisconnect: { addListener: (fn) => discListeners.push(fn) }
                    };
                }
            },
            storage: { local: makeWrappedStorage(brokenClientSets) }
        }
    });
    brokenCtx.window = brokenCtx;
    brokenCtx.globalThis = brokenCtx;
    vm.runInContext(fs.readFileSync(path.join(REPO, 'js/core/settings_facade.js'), 'utf8'), brokenCtx);
    await assert.rejects(
        () => brokenCtx.MoodushSettingsFacade.patchSettingsObject({ ui: { theme: 'light' } }),
        (err) => err && err.code === 'worker_port_disconnected'
    );
    assert.equal(brokenClientSets.length, 0, 'port failure must NEVER fall back to local storage.local.set');
});

test('Round-3 P1-4 / P1-5: Moodle storage.onChanged synchronously cancels 3500ms next-page click BEFORE 600ms delayed getSettings resolves (including rapid off->on)', async () => {
    const initial = SettingsFacade.normalizeSettings({
        platforms: { openedu: { enabled: true }, moodle: { enabled: true } },
        moodle: { mode: 'autoSolve', autoAdvanceDelayMs: 3500, nextButtonText: 'Следующая страница' }
    });
    const mock = createMockStorage({ [SettingsFacade.STORAGE_KEY]: initial });
    let getDelayMs = 0;
    const delayedLocal = {
        get(keys, cb) {
            setTimeout(() => mock.local.get(keys, cb), getDelayMs);
        },
        set: mock.local.set,
        remove: mock.local.remove
    };

    const dom = new JSDOM('<!doctype html><body><div class="que"><input type="text" value="already-filled"></div><input type="submit" value="Следующая страница"></body>', {
        runScripts: 'outside-only',
        url: 'https://moodle.example.edu/mod/quiz/attempt.php?attempt=77'
    });
    const w = dom.window;
    let nextClicks = 0;
    const workerActions = [];
    let msgListener = null;
    w.document.querySelector('input[type="submit"]').addEventListener('click', () => { nextClicks += 1; });

    w.chrome = {
        runtime: {
            onMessage: { addListener: (fn) => { msgListener = fn; } },
            sendMessage: (msg, cb) => {
                if (msg?.type === 'MOODUSH_MOODLE_AUTOSOLVE_STATE') {
                    workerActions.push(msg.action);
                    cb && cb({ ok: true, active: msg.action === 'start' });
                    return;
                }
                cb && cb({ ok: true });
            },
            lastError: null
        },
        storage: { local: delayedLocal, onChanged: mock.onChanged }
    };

    try {
        w.eval(fs.readFileSync(path.join(REPO, 'js/core/settings_facade.js'), 'utf8'));
        w.eval(fs.readFileSync(path.join(REPO, 'js/platform_settings.js'), 'utf8'));
        w.eval(fs.readFileSync(path.join(REPO, 'js/content_logic.js'), 'utf8'));
        await new Promise((r) => setTimeout(r, 40));

        // Now delay getSettings by 600ms (matching Astra Chromium reproducer) and start auto-solve (3500ms timer)
        getDelayMs = 600;
        msgListener({ type: 'START_AUTO_SOLVE' }, {}, () => {});

        // Wait 3300ms (200ms before 3500ms click timer), then deliver storage.onChanged enabled=false
        await new Promise((r) => setTimeout(r, 3300));
        const disabledV2 = SettingsFacade.normalizeSettings({
            platforms: { openedu: { enabled: true }, moodle: { enabled: false } },
            moodle: { mode: 'autoSolve', nextButtonText: 'Следующая страница' }
        });
        mock.local.set({ [SettingsFacade.STORAGE_KEY]: disabledV2 });

        // Rapid off -> on 40ms later (still before 600ms getSettings finishes!)
        await new Promise((r) => setTimeout(r, 40));
        mock.local.set({ [SettingsFacade.STORAGE_KEY]: initial });

        // Wait well past both the original 3500ms timer and the 600ms delayed getSettings
        await new Promise((r) => setTimeout(r, 900));
        assert.equal(nextClicks, 0, 'synchronous storage.onChanged cancel must produce ZERO next-page clicks even across 600ms getSettings delay and off->on');
        assert.ok(workerActions.includes('stop'), 'worker must receive STOP synchronously on disable');
        let ping = null;
        msgListener({ type: 'MOODUSH_PING_TAB' }, {}, (r) => { ping = r; });
        assert.equal(ping.autoSolving, false, 'autoSolving stays false after off->on');
    } finally {
        dom.window.close();
    }
});

test('Round-3 P1-5: Page 2 Moodle drains incrementally arriving 2-question queue (0ms + 380ms) with 1 call per question, preserves manual input, clicks Next once, and pauses on timeout', async () => {
    const initial = SettingsFacade.normalizeSettings({
        platforms: { openedu: { enabled: true }, moodle: { enabled: true } },
        moodle: { mode: 'autoSolve', nextButtonText: 'Следующая страница' }
    });
    const mock = createMockStorage({ [SettingsFacade.STORAGE_KEY]: initial });

    // Part A: 2 questions on &page=2, item 1 immediate, item 2 after 380ms
    const domA = new JSDOM(`<!doctype html><body>
        <div class="que"><input id="q1" type="text" value=""></div>
        <div class="que"><input id="q2" type="text" value=""></div>
        <input type="submit" value="Следующая страница">
    </body>`, {
        runScripts: 'outside-only',
        url: 'https://moodle.example.edu/mod/quiz/attempt.php?attempt=88&page=2'
    });
    const wA = domA.window;
    let clicksA = 0;
    let q1Calls = 0;
    let q2Calls = 0;
    wA.document.querySelector('input[type="submit"]').addEventListener('click', () => { clicksA += 1; });

    // Exact quiz_attempt.js ParamExtMoodleAutoInsert shape
    const apiA = {
        items: [],
        apply() {
            let count = 0;
            this.items.forEach((fn) => { fn(); count += 1; });
            return count;
        },
        clear() { this.items = []; }
    };
    apiA.items.push(() => {
        q1Calls += 1;
        wA.document.getElementById('q1').value = 'A';
    });
    wA.ParamExtMoodleAutoInsert = apiA;

    wA.chrome = {
        runtime: {
            onMessage: { addListener() {} },
            sendMessage: (msg, cb) => {
                if (msg?.type === 'MOODUSH_MOODLE_AUTOSOLVE_STATE' && msg.action === 'get') {
                    cb && cb({ ok: true, active: true, tabId: 50, attemptId: msg.attemptId });
                    return;
                }
                cb && cb({ ok: true, active: false });
            },
            lastError: null
        },
        storage: { local: mock.local, onChanged: mock.onChanged }
    };

    try {
        wA.eval(fs.readFileSync(path.join(REPO, 'js/core/settings_facade.js'), 'utf8'));
        wA.eval(fs.readFileSync(path.join(REPO, 'js/platform_settings.js'), 'utf8'));
        wA.eval(fs.readFileSync(path.join(REPO, 'js/content_logic.js'), 'utf8'));

        // Item 2 arrives asynchronously after 380ms
        await new Promise((r) => setTimeout(r, 380));
        assert.equal(wA.document.getElementById('q1').value, 'A');
        assert.equal(q1Calls, 1, 'Q1 applied exactly once while waiting for Q2');
        assert.equal(clicksA, 0, 'must not click Next while Q2 is still empty');

        apiA.items.push(() => {
            q2Calls += 1;
            wA.document.getElementById('q2').value = 'B';
        });

        // Wait for next 200ms poll + next-page timer
        await new Promise((r) => setTimeout(r, 3950));
        assert.deepEqual(
            [wA.document.getElementById('q1').value, wA.document.getElementById('q2').value],
            ['A', 'B'],
            'both incremental answers must be applied'
        );
        assert.equal(q1Calls, 1, 'Q1 callback must NEVER be invoked a second time');
        assert.equal(q2Calls, 1, 'Q2 callback must be invoked exactly once');
        assert.equal(clicksA, 1, 'exactly one Next page click after all questions are filled');
    } finally {
        domA.window.close();
    }

    // Part B: Manual answer protection + timeout pause when Q2 never arrives
    const domB = new JSDOM(`<!doctype html><body>
        <div class="que"><input id="q1" type="text" value="MANUAL_X"></div>
        <div class="que"><input id="q2" type="text" value=""></div>
        <input type="submit" value="Следующая страница">
    </body>`, {
        runScripts: 'outside-only',
        url: 'https://moodle.example.edu/mod/quiz/attempt.php?attempt=89&page=2'
    });
    const wB = domB.window;
    let clicksB = 0;
    let msgListenerB = null;
    const workerActionsB = [];
    wB.document.querySelector('input[type="submit"]').addEventListener('click', () => { clicksB += 1; });
    wB.ParamExtMoodleAutoInsert = {
        items: [
            () => { wB.document.getElementById('q1').value = 'SHOULD_NOT_OVERWRITE'; }
        ],
        apply() { this.items.forEach((fn) => fn()); return this.items.length; }
    };
    wB.chrome = {
        runtime: {
            onMessage: { addListener: (fn) => { msgListenerB = fn; } },
            sendMessage: (msg, cb) => {
                if (msg?.type === 'MOODUSH_MOODLE_AUTOSOLVE_STATE') {
                    workerActionsB.push(msg.action);
                    cb && cb({ ok: true, active: msg.action === 'get' });
                    return;
                }
                cb && cb({ ok: true });
            },
            lastError: null
        },
        storage: { local: mock.local, onChanged: mock.onChanged }
    };

    try {
        wB.eval(fs.readFileSync(path.join(REPO, 'js/core/settings_facade.js'), 'utf8'));
        wB.eval(fs.readFileSync(path.join(REPO, 'js/platform_settings.js'), 'utf8'));
        wB.eval(fs.readFileSync(path.join(REPO, 'js/content_logic.js'), 'utf8'));

        // Accelerate the 60 wait ticks in this scenario.
        const timer = wB.setTimeout.bind(wB);
        wB.setTimeout = (fn, delay) => timer(fn, delay === 200 ? 1 : delay);
        await new Promise((r) => setTimeout(r, 500));
        assert.equal(wB.document.getElementById('q1').value, 'MANUAL_X', 'already-answered manual field must not be overwritten');
        assert.equal(clicksB, 0, 'incomplete page must never click Next');
        assert.ok(!workerActionsB.includes('stop'), 'timeout must keep the session for the next page');
        let pingB = null;
        msgListenerB({ type: 'MOODUSH_PING_TAB' }, {}, (r) => { pingB = r; });
        assert.equal(pingB.autoSolving, true, 'popup can still stop the active tab session');
    } finally {
        domB.window.close();
    }
});

test('Round-4 P1-11: pure legacy migration via worker ensureMigrated & privacy_policy port-only consent prevent token resurrection (Reproducers A & B)', async () => {
    const vm = require('node:vm');
    const EXT_ID = 'moodush-ext-r4';
    const sharedStore = {};
    const workerV2SetLog = [];
    const clientV2SetLog = [];
    const onConnectListeners = [];

    // Verify html/privacy_policy/index.html loads settings_facade.js before privacy_policy.js
    const ppHtml = fs.readFileSync(path.join(REPO, 'html/privacy_policy/index.html'), 'utf8');
    const facadeIdx = ppHtml.indexOf('js/core/settings_facade.js');
    const bridgeIdx = ppHtml.indexOf('js/privacy_policy.js');
    assert.ok(facadeIdx > 0 && bridgeIdx > facadeIdx, 'privacy_policy/index.html must load core/settings_facade.js before privacy_policy.js');

    function makeStorage(logTarget, holdNextGetRef) {
        return {
            get(keys, cb) {
                const res = {};
                const list = Array.isArray(keys) ? keys : (typeof keys === 'string' ? [keys] : Object.keys(sharedStore));
                for (const k of list) {
                    if (Object.prototype.hasOwnProperty.call(sharedStore, k)) {
                        res[k] = JSON.parse(JSON.stringify(sharedStore[k]));
                    }
                }
                const deliver = () => cb && cb(res);
                if (holdNextGetRef && holdNextGetRef.hold) {
                    holdNextGetRef.hold = false;
                    holdNextGetRef.release = deliver;
                    return;
                }
                setTimeout(deliver, 1);
            },
            set(items, cb) {
                if (Object.prototype.hasOwnProperty.call(items || {}, SettingsFacade.STORAGE_KEY)) {
                    logTarget.push({
                        v2Rev: items[SettingsFacade.STORAGE_KEY]?.meta?.connectionRevision,
                        token: items[SettingsFacade.STORAGE_KEY]?.backend?.openedu?.apiToken
                    });
                }
                setTimeout(() => {
                    for (const [k, v] of Object.entries(items || {})) {
                        sharedStore[k] = JSON.parse(JSON.stringify(v));
                    }
                    cb && cb();
                }, 2);
            },
            remove(keys, cb) {
                const list = Array.isArray(keys) ? keys : [keys];
                setTimeout(() => {
                    for (const k of list) delete sharedStore[k];
                    cb && cb();
                }, 1);
            }
        };
    }

    function createPortPair(name) {
        const clientMsgs = [];
        const clientDiscs = [];
        const serverMsgs = [];
        const serverDiscs = [];
        let closed = false;
        const clientPort = {
            name,
            postMessage(msg) {
                if (closed) throw new Error('Port closed');
                const cloned = JSON.parse(JSON.stringify(msg));
                setTimeout(() => { if (!closed) serverMsgs.forEach((fn) => fn(cloned)); }, 0);
            },
            disconnect() {
                if (closed) return;
                closed = true;
                setTimeout(() => serverDiscs.forEach((fn) => fn()), 0);
            },
            onMessage: { addListener: (fn) => clientMsgs.push(fn) },
            onDisconnect: { addListener: (fn) => clientDiscs.push(fn) }
        };
        const serverPort = {
            name,
            sender: { id: EXT_ID },
            postMessage(msg) {
                if (closed) throw new Error('Port closed');
                const cloned = JSON.parse(JSON.stringify(msg));
                setTimeout(() => { if (!closed) clientMsgs.forEach((fn) => fn(cloned)); }, 0);
            },
            disconnect() {
                if (closed) return;
                closed = true;
                setTimeout(() => clientDiscs.forEach((fn) => fn()), 0);
            },
            onMessage: { addListener: (fn) => serverMsgs.push(fn) },
            onDisconnect: { addListener: (fn) => serverDiscs.push(fn) }
        };
        return { clientPort, serverPort };
    }

    // Boot real background_worker.js
    const workerCtx = vm.createContext({
        console,
        setTimeout,
        clearTimeout,
        URL,
        addEventListener: () => {},
        AbortController: globalThis.AbortController,
        fetch: async () => ({ ok: true, status: 200, text: async () => '{}', headers: { get: () => '' } }),
        importScripts: (...files) => {
            for (const f of files) {
                if (f === 'background.js' || f === 'reminders_background.js') continue;
                vm.runInContext(fs.readFileSync(path.join(REPO, 'js', f), 'utf8'), workerCtx);
            }
        },
        chrome: {
            runtime: {
                id: EXT_ID,
                getURL: (p) => p,
                onInstalled: { addListener() {} },
                onStartup: { addListener() {} },
                onMessage: { addListener() {} },
                onConnect: { addListener: (fn) => onConnectListeners.push(fn) },
                lastError: null
            },
            storage: { local: makeStorage(workerV2SetLog, null) },
            tabs: { create: () => {}, query: (_q, cb) => cb([]), update: () => {}, onRemoved: { addListener() {} } }
        }
    });
    workerCtx.self = workerCtx;
    workerCtx.globalThis = workerCtx;
    vm.runInContext(fs.readFileSync(path.join(REPO, 'js/background_worker.js'), 'utf8'), workerCtx);

    function createClientFacade(holdGetRef) {
        const ctx = vm.createContext({
            console,
            setTimeout,
            clearTimeout,
            URL,
            chrome: {
                runtime: {
                    id: EXT_ID,
                    lastError: null,
                    connect: ({ name }) => {
                        const pair = createPortPair(name);
                        onConnectListeners.forEach((fn) => fn(pair.serverPort));
                        return pair.clientPort;
                    }
                },
                storage: { local: makeStorage(clientV2SetLog, holdGetRef) }
            }
        });
        ctx.window = ctx;
        ctx.globalThis = ctx;
        vm.runInContext(fs.readFileSync(path.join(REPO, 'js/core/settings_facade.js'), 'utf8'), ctx);
        return ctx.MoodushSettingsFacade;
    }

    // --- Reproducer A: two delayed legacy migrations vs disconnect ---
    sharedStore[SettingsFacade.LEGACY_KEY] = {
        privacyPolicyAcceptedByUser: true,
        allowTechnicalDataCollection: true,
        backend: { apiBaseUrl: 'https://test.invalid/api', apiToken: 'SHARED', requestTimeoutMs: 4000 }
    };
    delete sharedStore[SettingsFacade.STORAGE_KEY];

    const holdB = { hold: true, release: null };
    const winA = createClientFacade(null);
    const winB = createClientFacade(holdB);

    // Window B begins getSettings() and holds its stale legacy read callback
    const winBGetPromise = winB.getSettings();
    assert.equal(typeof holdB.release, 'function', 'Window B legacy read captured');

    // Window A runs getSettings() (migrates via worker ensureMigrated) and disconnect()
    const winASettings = await winA.getSettings();
    assert.equal(winASettings.backend.openedu.apiToken, 'SHARED');
    const discA = await winA.disconnect();
    assert.equal(discA.ok, true);
    assert.equal(sharedStore[SettingsFacade.STORAGE_KEY].backend.openedu.apiToken, '');
    assert.equal(sharedStore[SettingsFacade.STORAGE_KEY].backend.moodle.apiToken, '');
    assert.equal(sharedStore[SettingsFacade.LEGACY_KEY].backend.apiToken, '');
    assert.equal(sharedStore[SettingsFacade.STORAGE_KEY].meta.connectionRevision, 1);

    const workerWritesBeforeRelease = workerV2SetLog.length;
    // Release Window B's stale pre-migration legacy read!
    holdB.release();
    const winBSettings = await winBGetPromise;
    assert.equal(winBSettings.backend.openedu.apiToken, '', 'Window B receives fresh disconnected V2');
    assert.equal(sharedStore[SettingsFacade.STORAGE_KEY].backend.openedu.apiToken, '', 'Reproducer A: SHARED must NOT resurrect in openedu');
    assert.equal(sharedStore[SettingsFacade.STORAGE_KEY].backend.moodle.apiToken, '', 'Reproducer A: SHARED must NOT resurrect in moodle');
    assert.equal(sharedStore[SettingsFacade.LEGACY_KEY].backend.apiToken, '', 'Reproducer A: SHARED must NOT resurrect in legacy');
    assert.equal(sharedStore[SettingsFacade.STORAGE_KEY].meta.connectionRevision, 1, 'Reproducer A: connectionRevision must remain 1');
    assert.equal(clientV2SetLog.length, 0, 'Reproducer A: ZERO client V2 writes');
    assert.equal(workerV2SetLog.length, workerWritesBeforeRelease, 'Reproducer A: second ensureMigrated must perform ZERO redundant writes');

    // Also verify single-write mutation directly from legacy without prior V2 (no intermediate migration write)
    delete sharedStore[SettingsFacade.STORAGE_KEY];
    sharedStore[SettingsFacade.LEGACY_KEY] = {
        privacyPolicyAcceptedByUser: true,
        backend: { apiBaseUrl: 'https://test.invalid/api', apiToken: 'DIRECT-LEG' }
    };
    const writesBeforeDirect = workerV2SetLog.length;
    await winA.disconnect();
    assert.equal(workerV2SetLog.length - writesBeforeDirect, 1, 'direct mutation from legacy must write V2 exactly ONCE (no intermediate snapshot)');
    assert.equal(sharedStore[SettingsFacade.STORAGE_KEY].backend.openedu.apiToken, '');

    // --- Reproducer B: delayed read in privacy_policy/index.html with already-accepted consent vs disconnect ---
    sharedStore[SettingsFacade.STORAGE_KEY] = SettingsFacade.normalizeSettings({
        meta: { connectionRevision: 0 },
        onboarding: { privacyAccepted: true, allowTechnicalDataCollection: true, completed: true, moodleOnly: false },
        backend: { openedu: { apiBaseUrl: 'https://paramext.ruka.me/api', apiToken: 'OLD' } }
    });
    sharedStore[SettingsFacade.LEGACY_KEY] = SettingsFacade.toLegacySettings(sharedStore[SettingsFacade.STORAGE_KEY]);

    const holdPP = { hold: true, release: null };
    const domPP = new JSDOM(ppHtml, { runScripts: 'outside-only', url: `chrome-extension://${EXT_ID}/html/privacy_policy/index.html` });
    const wPP = domPP.window;
    let ppClosed = false;
    wPP.close = () => { ppClosed = true; };
    wPP.chrome = {
        runtime: {
            id: EXT_ID,
            lastError: null,
            connect: ({ name }) => {
                const pair = createPortPair(name);
                onConnectListeners.forEach((fn) => fn(pair.serverPort));
                return pair.clientPort;
            }
        },
        storage: { local: makeStorage(clientV2SetLog, holdPP) }
    };
    try {
        wPP.eval(fs.readFileSync(path.join(REPO, 'js/core/settings_facade.js'), 'utf8'));
        wPP.eval(fs.readFileSync(path.join(REPO, 'js/privacy_policy.js'), 'utf8'));
        wPP.document.dispatchEvent(new wPP.Event('DOMContentLoaded'));
        assert.equal(typeof holdPP.release, 'function', 'privacy_policy initial read captured');

        // Popup disconnects while privacy_policy read is delayed
        const discB = await winA.disconnect();
        assert.equal(discB.ok, true);
        assert.equal(sharedStore[SettingsFacade.STORAGE_KEY].backend.openedu.apiToken, '');
        assert.equal(sharedStore[SettingsFacade.STORAGE_KEY].meta.connectionRevision, 1);

        const workerWritesBeforePPRelease = workerV2SetLog.length;
        holdPP.release();
        await new Promise((r) => setTimeout(r, 30));
        assert.equal(ppClosed, false, 'privacy policy remains readable');
        assert.equal(sharedStore[SettingsFacade.STORAGE_KEY].backend.openedu.apiToken, '', 'Reproducer B: OLD must NOT resurrect');
        assert.equal(sharedStore[SettingsFacade.STORAGE_KEY].meta.connectionRevision, 1, 'Reproducer B: connectionRevision must stay 1');
        assert.equal(clientV2SetLog.length, 0, 'Reproducer B: ZERO client V2 writes');
        assert.equal(workerV2SetLog.length, workerWritesBeforePPRelease, 'Reproducer B: already-accepted load must NOT rewrite V2');

        // Also test explicit click on #acceptBtn in parallel with disconnect -> consent-only patch via port!
        sharedStore[SettingsFacade.STORAGE_KEY] = SettingsFacade.normalizeSettings({
            meta: { connectionRevision: 5 },
            onboarding: { privacyAccepted: false, allowTechnicalDataCollection: true, completed: false, moodleOnly: false },
            backend: { openedu: { apiBaseUrl: 'https://paramext.ruka.me/api', apiToken: 'RACE-TOK' } }
        });
        ppClosed = false;
        wPP.document.getElementById('acceptBtn').click();
        await winA.disconnect();
        await new Promise((r) => setTimeout(r, 40));
        assert.equal(sharedStore[SettingsFacade.STORAGE_KEY].onboarding.privacyAccepted, true, 'explicit acceptBtn sets privacyAccepted via worker port');
        assert.equal(sharedStore[SettingsFacade.STORAGE_KEY].backend.openedu.apiToken, '', 'explicit acceptBtn never resurrects disconnected token');
        assert.equal(sharedStore[SettingsFacade.STORAGE_KEY].meta.connectionRevision, 6, 'connectionRevision stays monotonic');
        assert.equal(clientV2SetLog.length, 0, 'explicit acceptBtn performs ZERO client V2 writes');
    } finally {
        domPP.window.close();
    }
});

test('Round-4 P1-5: composite .que Moodle handles (1) 2 ready checkboxes, (2) 2 staggered checkboxes (0/380ms), and (3) 2 text inputs with field1=MANUAL_X + field2 empty (0/380ms)', async () => {
    const initial = SettingsFacade.normalizeSettings({
        platforms: { openedu: { enabled: true }, moodle: { enabled: true } },
        moodle: { mode: 'autoSolve', nextButtonText: 'Следующая страница' }
    });
    const mock = createMockStorage({ [SettingsFacade.STORAGE_KEY]: initial });

    function bootCompositePage(html, url) {
        const dom = new JSDOM(html, { runScripts: 'outside-only', url });
        const w = dom.window;
        let nextClicks = 0;
        w.document.querySelector('input[type="submit"]').addEventListener('click', () => { nextClicks += 1; });
        const api = {
            items: [],
            apply() { let n = 0; this.items.forEach((fn) => { fn(); n += 1; }); return n; },
            clear() { this.items = []; }
        };
        w.ParamExtMoodleAutoInsert = api;
        w.chrome = {
            runtime: {
                onMessage: { addListener() {} },
                sendMessage: (msg, cb) => {
                    if (msg?.type === 'MOODUSH_MOODLE_AUTOSOLVE_STATE' && msg.action === 'get') {
                        cb && cb({ ok: true, active: true, tabId: 91, attemptId: msg.attemptId });
                        return;
                    }
                    cb && cb({ ok: true, active: false });
                },
                lastError: null
            },
            storage: { local: mock.local, onChanged: mock.onChanged }
        };
        const run = () => {
            w.eval(fs.readFileSync(path.join(REPO, 'js/core/settings_facade.js'), 'utf8'));
            w.eval(fs.readFileSync(path.join(REPO, 'js/platform_settings.js'), 'utf8'));
            w.eval(fs.readFileSync(path.join(REPO, 'js/content_logic.js'), 'utf8'));
        };
        return { dom, w, api, run, getNextClicks: () => nextClicks };
    }

    const waitForNextClick = async (p, timeoutMs = 7000) => {
        const deadline = Date.now() + timeoutMs;
        while (p.getNextClicks() < 1 && Date.now() < deadline) {
            await new Promise((r) => setTimeout(r, 50));
        }
    };

    // Run all 3 composite scenarios concurrently so total wall-clock test time stays ~4.2s!
    await Promise.all([
        // Scenario 1: Single .que, 2 checkboxes, BOTH commands already in queue -> [true, true], calls [1, 1], 1 transition
        (async () => {
            const p = bootCompositePage(
                `<!doctype html><body><div class="que">
                    <input id="c1" type="checkbox"><input id="c2" type="checkbox">
                </div><input type="submit" value="Следующая страница"></body>`,
                'https://moodle.example.edu/mod/quiz/attempt.php?attempt=91&page=2'
            );
            const calls = [0, 0];
            p.api.items.push(() => { calls[0] += 1; p.w.document.getElementById('c1').checked = true; });
            p.api.items.push(() => { calls[1] += 1; p.w.document.getElementById('c2').checked = true; });
            try {
                p.run();
                await waitForNextClick(p);
                assert.deepEqual(
                    [p.w.document.getElementById('c1').checked, p.w.document.getElementById('c2').checked],
                    [true, true],
                    'Scenario 1: both checkboxes must remain checked'
                );
                assert.deepEqual(calls, [1, 1], 'Scenario 1: each checkbox callback invoked once');
                assert.equal(p.getNextClicks(), 1, 'Scenario 1: exactly 1 transition');
            } finally {
                p.dom.window.close();
            }
        })(),

        // Scenario 2: Single .que, 2 checkboxes, 2nd arrives at 380ms -> [true, true], calls [1, 1], 1 transition
        (async () => {
            const p = bootCompositePage(
                `<!doctype html><body><div class="que">
                    <input id="c1" type="checkbox"><input id="c2" type="checkbox">
                </div><input type="submit" value="Следующая страница"></body>`,
                'https://moodle.example.edu/mod/quiz/attempt.php?attempt=92&page=2'
            );
            const calls = [0, 0];
            p.api.items.push(() => { calls[0] += 1; p.w.document.getElementById('c1').checked = true; });
            try {
                p.run();
                await new Promise((r) => setTimeout(r, 380));
                p.api.items.push(() => { calls[1] += 1; p.w.document.getElementById('c2').checked = true; });
                await waitForNextClick(p);
                assert.deepEqual(
                    [p.w.document.getElementById('c1').checked, p.w.document.getElementById('c2').checked],
                    [true, true],
                    'Scenario 2: staggered 2nd checkbox (380ms) must also be checked before transition'
                );
                assert.deepEqual(calls, [1, 1], 'Scenario 2: each checkbox callback invoked once');
                assert.equal(p.getNextClicks(), 1, 'Scenario 2: exactly 1 transition');
            } finally {
                p.dom.window.close();
            }
        })(),

        // Scenario 3: Single .que with 2 text inputs (field1=MANUAL_X, field2=""), answers A (0ms) and B (380ms) -> ["MANUAL_X", "B"], 1 transition
        (async () => {
            const p = bootCompositePage(
                `<!doctype html><body><div class="que">
                    <input id="t1" type="text" value="MANUAL_X"><input id="t2" type="text" value="">
                </div><input type="submit" value="Следующая страница"></body>`,
                'https://moodle.example.edu/mod/quiz/attempt.php?attempt=93&page=2'
            );
            const calls = [0, 0];
            p.api.items.push(() => { calls[0] += 1; p.w.document.getElementById('t1').value = 'A'; });
            try {
                p.run();
                await new Promise((r) => setTimeout(r, 380));
                assert.equal(p.w.document.getElementById('t1').value, 'MANUAL_X', 'Scenario 3: field1 manual value protected even while field2 is empty');
                p.api.items.push(() => { calls[1] += 1; p.w.document.getElementById('t2').value = 'B'; });
                await waitForNextClick(p);
                assert.deepEqual(
                    [p.w.document.getElementById('t1').value, p.w.document.getElementById('t2').value],
                    ['MANUAL_X', 'B'],
                    'Scenario 3: manual field1 preserved and empty field2 filled with B'
                );
                assert.deepEqual(calls, [1, 1], 'Scenario 3: each callback invoked once');
                assert.equal(p.getNextClicks(), 1, 'Scenario 3: exactly 1 transition');
            } finally {
                p.dom.window.close();
            }
        })()
    ]);
});

test('Round-5 #1: oldest settings-only migration preserves allowTechnicalDataCollection=false, V2=false vs settings=true keeps policy page open, and write error stays open with alert', async () => {
    const vm = require('node:vm');
    const EXT_ID = 'moodush-ext-r5';
    const sharedStore = {};
    const workerV2SetLog = [];
    const clientV2SetLog = [];
    const onConnectListeners = [];
    const ppHtml = fs.readFileSync(path.join(REPO, 'html/privacy_policy/index.html'), 'utf8');

    function makeStorage(logTarget) {
        return {
            get(keys, cb) {
                const res = {};
                const list = Array.isArray(keys) ? keys : (typeof keys === 'string' ? [keys] : Object.keys(sharedStore));
                for (const k of list) {
                    if (Object.prototype.hasOwnProperty.call(sharedStore, k)) {
                        res[k] = JSON.parse(JSON.stringify(sharedStore[k]));
                    }
                }
                setTimeout(() => cb && cb(res), 1);
            },
            set(items, cb) {
                if (Object.prototype.hasOwnProperty.call(items || {}, SettingsFacade.STORAGE_KEY)) {
                    logTarget.push(JSON.parse(JSON.stringify(items[SettingsFacade.STORAGE_KEY])));
                }
                setTimeout(() => {
                    for (const [k, v] of Object.entries(items || {})) {
                        sharedStore[k] = JSON.parse(JSON.stringify(v));
                    }
                    cb && cb();
                }, 1);
            },
            remove(keys, cb) {
                const list = Array.isArray(keys) ? keys : [keys];
                setTimeout(() => {
                    for (const k of list) delete sharedStore[k];
                    cb && cb();
                }, 1);
            }
        };
    }

    function createPortPair(name) {
        const cMsgs = [];
        const cDisc = [];
        const sMsgs = [];
        const sDisc = [];
        let closed = false;
        const clientPort = {
            name,
            postMessage(msg) {
                if (closed) throw new Error('closed');
                const cloned = JSON.parse(JSON.stringify(msg));
                setTimeout(() => { if (!closed) sMsgs.forEach((fn) => fn(cloned)); }, 0);
            },
            disconnect() { if (!closed) { closed = true; setTimeout(() => sDisc.forEach((fn) => fn()), 0); } },
            onMessage: { addListener: (fn) => cMsgs.push(fn) },
            onDisconnect: { addListener: (fn) => cDisc.push(fn) }
        };
        const serverPort = {
            name,
            sender: { id: EXT_ID },
            postMessage(msg) {
                if (closed) throw new Error('closed');
                const cloned = JSON.parse(JSON.stringify(msg));
                setTimeout(() => { if (!closed) cMsgs.forEach((fn) => fn(cloned)); }, 0);
            },
            disconnect() { if (!closed) { closed = true; setTimeout(() => cDisc.forEach((fn) => fn()), 0); } },
            onMessage: { addListener: (fn) => sMsgs.push(fn) },
            onDisconnect: { addListener: (fn) => sDisc.push(fn) }
        };
        return { clientPort, serverPort };
    }

    const workerCtx = vm.createContext({
        console, setTimeout, clearTimeout, URL, addEventListener: () => {},
        AbortController: globalThis.AbortController,
        fetch: async () => ({ ok: true, status: 200, text: async () => '{}', headers: { get: () => '' } }),
        importScripts: (...files) => {
            for (const f of files) {
                if (f === 'background.js' || f === 'reminders_background.js') continue;
                vm.runInContext(fs.readFileSync(path.join(REPO, 'js', f), 'utf8'), workerCtx);
            }
        },
        chrome: {
            runtime: {
                id: EXT_ID, getURL: (p) => p,
                onInstalled: { addListener() {} }, onStartup: { addListener() {} },
                onMessage: { addListener() {} },
                onConnect: { addListener: (fn) => onConnectListeners.push(fn) },
                lastError: null
            },
            storage: { local: makeStorage(workerV2SetLog) },
            tabs: { create: () => {}, query: (_q, cb) => cb([]), update: () => {}, onRemoved: { addListener() {} } }
        }
    });
    workerCtx.self = workerCtx;
    workerCtx.globalThis = workerCtx;
    vm.runInContext(fs.readFileSync(path.join(REPO, 'js/background_worker.js'), 'utf8'), workerCtx);

    // Part A: First run with ONLY oldest `settings` key (no paramExtSettings, no V2)
    sharedStore.settings = { privacyPolicyAcceptedByUser: true, allowTechnicalDataCollection: false };
    const popupCtx = vm.createContext({
        console, setTimeout, clearTimeout, URL,
        chrome: {
            runtime: {
                id: EXT_ID, lastError: null,
                connect: ({ name }) => {
                    const pair = createPortPair(name);
                    onConnectListeners.forEach((fn) => fn(pair.serverPort));
                    return pair.clientPort;
                }
            },
            storage: { local: makeStorage(clientV2SetLog) }
        }
    });
    popupCtx.window = popupCtx;
    popupCtx.globalThis = popupCtx;
    vm.runInContext(fs.readFileSync(path.join(REPO, 'js/core/settings_facade.js'), 'utf8'), popupCtx);

    const migrated = await popupCtx.MoodushSettingsFacade.getSettings();
    assert.equal(migrated.onboarding.privacyAccepted, true, 'Part A: oldest settings consent migrated into V2');
    assert.equal(migrated.onboarding.allowTechnicalDataCollection, false, 'Part A: opt-out of technical telemetry preserved');
    assert.equal(sharedStore[SettingsFacade.STORAGE_KEY].onboarding.privacyAccepted, true);
    assert.equal(sharedStore[SettingsFacade.STORAGE_KEY].onboarding.allowTechnicalDataCollection, false);
    assert.equal(sharedStore[SettingsFacade.LEGACY_KEY].privacyPolicyAcceptedByUser, true);
    assert.equal(sharedStore[SettingsFacade.LEGACY_KEY].allowTechnicalDataCollection, false);
    assert.equal(clientV2SetLog.length, 0, 'Part A: 0 direct client V2 writes');

    // Part B: Divergence V2=false while oldest `settings=true` -> privacy policy MUST NOT auto-close!
    sharedStore[SettingsFacade.STORAGE_KEY] = SettingsFacade.normalizeSettings({
        onboarding: { privacyAccepted: false, allowTechnicalDataCollection: false, completed: false, moodleOnly: false }
    });
    sharedStore.settings = { privacyPolicyAcceptedByUser: true, allowTechnicalDataCollection: false };
    const domB = new JSDOM(ppHtml, { runScripts: 'outside-only', url: `chrome-extension://${EXT_ID}/html/privacy_policy/index.html` });
    const wB = domB.window;
    let closedB = false;
    wB.close = () => { closedB = true; };
    wB.chrome = {
        runtime: {
            id: EXT_ID, lastError: null,
            connect: ({ name }) => {
                const pair = createPortPair(name);
                onConnectListeners.forEach((fn) => fn(pair.serverPort));
                return pair.clientPort;
            }
        },
        storage: { local: makeStorage(clientV2SetLog) }
    };
    try {
        wB.eval(fs.readFileSync(path.join(REPO, 'js/core/settings_facade.js'), 'utf8'));
        wB.eval(fs.readFileSync(path.join(REPO, 'js/privacy_policy.js'), 'utf8'));
        wB.document.dispatchEvent(new wB.Event('DOMContentLoaded'));
        await new Promise((r) => setTimeout(r, 30));
        assert.equal(closedB, false, 'Part B: must NOT auto-close when V2.privacyAccepted is false even if old settings=true');
        assert.equal(wB.document.getElementById('technicalConsent'), null);

        // Explicit acceptance uses the worker and leaves the acknowledgement visible.
        wB.document.getElementById('acceptBtn').click();
        await new Promise((r) => setTimeout(r, 30));
        assert.equal(closedB, false, 'Part B: acknowledgement stays visible');
        assert.equal(wB.document.getElementById('acceptedStatus').hidden, false);
        assert.equal(sharedStore.moodushConsentV1.accepted, true);
        assert.equal(sharedStore[SettingsFacade.STORAGE_KEY].onboarding.privacyAccepted, true);
        assert.equal(clientV2SetLog.length, 0);
    } finally {
        domB.window.close();
    }

    // Part C: Port write error on explicit Accept -> stays open, re-enables button, shows visible alert!
    const domC = new JSDOM(ppHtml, { runScripts: 'outside-only', url: `chrome-extension://${EXT_ID}/html/privacy_policy/index.html` });
    const wC = domC.window;
    let closedC = false;
    wC.close = () => { closedC = true; };
    wC.chrome = {
        runtime: {
            id: EXT_ID, lastError: null,
            connect: () => {
                const disc = [];
                return {
                    postMessage: () => setTimeout(() => disc.forEach((fn) => fn()), 5),
                    disconnect() {},
                    onMessage: { addListener() {} },
                    onDisconnect: { addListener: (fn) => disc.push(fn) }
                };
            }
        },
        storage: { local: makeStorage(clientV2SetLog) }
    };
    delete sharedStore.moodushConsentV1;
    sharedStore[SettingsFacade.STORAGE_KEY].onboarding.privacyAccepted = false;
    try {
        wC.eval(fs.readFileSync(path.join(REPO, 'js/core/settings_facade.js'), 'utf8'));
        wC.eval(fs.readFileSync(path.join(REPO, 'js/privacy_policy.js'), 'utf8'));
        wC.document.dispatchEvent(new wC.Event('DOMContentLoaded'));
        await new Promise((r) => setTimeout(r, 20));
        const btn = wC.document.getElementById('acceptBtn');
        btn.click();
        await new Promise((r) => setTimeout(r, 30));
        assert.equal(closedC, false, 'Part C: must NOT close window when consent write fails');
        assert.equal(btn.disabled, false, 'Part C: acceptBtn re-enabled for retry');
        const errEl = wC.document.getElementById('consentError');
        assert.ok(errEl && errEl.getAttribute('role') === 'alert' && errEl.textContent.trim().length > 0, 'Part C: visible alert shown on failure');
    } finally {
        domC.window.close();
    }
});

test('Round-5 #2 + Round-6 P1-5: silent late manual assignment (input1.value = MANUAL_X at 300ms) locks protected instance during callback so ZERO input/change reach window/document capture before or after content script, while t2 gets input(B)+change(B) and descriptors restore', async () => {
    const initial = SettingsFacade.normalizeSettings({
        platforms: { openedu: { enabled: true }, moodle: { enabled: true } },
        moodle: { mode: 'autoSolve', nextButtonText: 'Следующая страница' }
    });
    const mock = createMockStorage({ [SettingsFacade.STORAGE_KEY]: initial });
    const dom = new JSDOM(`<!doctype html><body><div class="que">
        <input id="t1" type="text" value=""><input id="t2" type="text" value="">
        <select id="s1"><option value="">--</option><option value="k1" selected>Keep1</option><option value="k2">Other2</option></select>
    </div><input type="submit" value="Следующая страница"></body>`, {
        runScripts: 'outside-only',
        url: 'https://moodle.example.edu/mod/quiz/attempt.php?attempt=94&page=2'
    });
    const w = dom.window;
    let nextClicks = 0;
    const preWinCap = [];
    const preDocCap = [];
    const postWinCap = [];
    const pageEventLog = [];
    const t1 = w.document.getElementById('t1');
    const t2 = w.document.getElementById('t2');
    const s1 = w.document.getElementById('s1');

    // Register window capture AND document capture BEFORE loading content_logic.js!
    for (const type of ['input', 'change']) {
        w.addEventListener(type, (e) => preWinCap.push(`${e.target.id}:${type}(${e.target.value})`), true);
        w.document.addEventListener(type, (e) => preDocCap.push(`${e.target.id}:${type}(${e.target.value})`), true);
    }
    w.document.querySelector('input[type="submit"]').addEventListener('click', () => { nextClicks += 1; });
    t1.addEventListener('input', (e) => pageEventLog.push(`t1:input(${e.target.value})`));
    t1.addEventListener('change', (e) => pageEventLog.push(`t1:change(${e.target.value})`));
    t2.addEventListener('input', (e) => pageEventLog.push(`t2:input(${e.target.value})`));
    t2.addEventListener('change', (e) => pageEventLog.push(`t2:change(${e.target.value})`));

    const api = { items: [], apply() { this.items.forEach((fn) => fn()); return this.items.length; } };
    w.ParamExtMoodleAutoInsert = api;
    w.chrome = {
        runtime: {
            onMessage: { addListener() {} },
            sendMessage: (msg, cb) => {
                if (msg?.type === 'MOODUSH_MOODLE_AUTOSOLVE_STATE' && msg.action === 'get') {
                    cb && cb({ ok: true, active: true, tabId: 94, attemptId: msg.attemptId });
                    return;
                }
                cb && cb({ ok: true, active: false });
            },
            lastError: null
        },
        storage: { local: mock.local, onChanged: mock.onChanged }
    };

    try {
        // 1. Load content_logic.js while BOTH text fields are empty (select s1 starts at Keep1)
        w.eval(fs.readFileSync(path.join(REPO, 'js/core/settings_facade.js'), 'utf8'));
        w.eval(fs.readFileSync(path.join(REPO, 'js/platform_settings.js'), 'utf8'));
        w.eval(fs.readFileSync(path.join(REPO, 'js/content_logic.js'), 'utf8'));

        // Also register window capture AFTER loading content_logic.js (exact Astra reproducer!)
        for (const type of ['input', 'change']) {
            w.addEventListener(type, (e) => postWinCap.push(`${e.target.id}:${type}(${e.target.value})`), true);
        }

        // 2. After 300ms, assign MANUAL_X directly WITHOUT input/change events, then push A (+select overwrite) at 0ms and B at +380ms
        await new Promise((r) => setTimeout(r, 300));
        t1.value = 'MANUAL_X';
        api.items.push(() => {
            t1.value = 'A';
            t1.dispatchEvent(new w.Event('input', { bubbles: true }));
            t1.dispatchEvent(new w.Event('change', { bubbles: true }));
            s1.options[2].selected = true;
            s1.selectedIndex = 2;
            s1.dispatchEvent(new w.Event('change', { bubbles: true }));
        });

        await new Promise((r) => setTimeout(r, 380));
        assert.equal(t1.value, 'MANUAL_X', 'silent late MANUAL_X must survive item A');
        assert.equal(s1.selectedIndex, 1, 'protected select must retain index 1');
        assert.equal(Object.prototype.hasOwnProperty.call(t1, 'value'), false, 'temporary own value descriptor must be cleaned up in finally');
        assert.equal(Object.prototype.hasOwnProperty.call(t1, 'dispatchEvent'), false, 'temporary own dispatchEvent descriptor must be cleaned up in finally');
        assert.equal(Object.prototype.hasOwnProperty.call(s1.options[2], 'selected'), false, 'temporary own option.selected descriptor must be cleaned up in finally');

        api.items.push(() => {
            t2.value = 'B';
            t2.dispatchEvent(new w.Event('input', { bubbles: true }));
            t2.dispatchEvent(new w.Event('change', { bubbles: true }));
        });

        await new Promise((r) => setTimeout(r, 4050));
        assert.deepEqual(
            [t1.value, t2.value],
            ['MANUAL_X', 'B'],
            'final values must be ["MANUAL_X", "B"]'
        );
        // Strictly ZERO events on protected t1 or s1 across EVERY listener phase (pre/post window capture, early doc capture, target)!
        for (const [label, log] of [['preWinCap', preWinCap], ['preDocCap', preDocCap], ['postWinCap', postWinCap], ['target', pageEventLog]]) {
            assert.equal(log.some((e) => e.startsWith('t1:') || e.startsWith('s1:')), false, `${label} must see ZERO events on protected t1/s1, got: ${JSON.stringify(log)}`);
            assert.ok(log.includes('t2:input(B)'), `${label} must receive t2:input(B)`);
            assert.ok(log.includes('t2:change(B)'), `${label} must receive t2:change(B)`);
        }
        assert.equal(nextClicks, 1, 'exactly 1 transition');
    } finally {
        dom.window.close();
    }
});

test('Round-5 #3: clearing a field during armed transition resumes bounded wait (re-entering EDIT transitions once; leaving empty pauses the page)', async () => {
    const initial = SettingsFacade.normalizeSettings({
        platforms: { openedu: { enabled: true }, moodle: { enabled: true } },
        moodle: { mode: 'autoSolve', nextButtonText: 'Следующая страница' }
    });
    const mock = createMockStorage({ [SettingsFacade.STORAGE_KEY]: initial });

    function bootEditPage(attemptId) {
        const dom = new JSDOM(`<!doctype html><body><div class="que">
            <input id="t1" type="text" value="MANUAL_X"><input id="t2" type="text" value="">
        </div><input type="submit" value="Следующая страница"></body>`, {
            runScripts: 'outside-only',
            url: `https://moodle.example.edu/mod/quiz/attempt.php?attempt=${attemptId}&page=2`
        });
        const w = dom.window;
        let nextClicks = 0;
        let msgListener = null;
        let workerActive = true;
        w.document.querySelector('input[type="submit"]').addEventListener('click', () => { nextClicks += 1; });
        const api = {
            items: [
                () => { w.document.getElementById('t1').value = 'A'; },
                () => { w.document.getElementById('t2').value = 'B'; }
            ],
            apply() { this.items.forEach((fn) => fn()); return this.items.length; }
        };
        w.ParamExtMoodleAutoInsert = api;
        w.chrome = {
            runtime: {
                onMessage: { addListener: (fn) => { msgListener = fn; } },
                sendMessage: (msg, cb) => {
                    if (msg?.type === 'MOODUSH_MOODLE_AUTOSOLVE_STATE') {
                        if (msg.action === 'stop') workerActive = false;
                        if (msg.action === 'start') workerActive = true;
                        cb && cb({ ok: true, active: workerActive, tabId: attemptId, attemptId: msg.attemptId });
                        return;
                    }
                    cb && cb({ ok: true });
                },
                lastError: null
            },
            storage: { local: mock.local, onChanged: mock.onChanged }
        };
        w.eval(fs.readFileSync(path.join(REPO, 'js/core/settings_facade.js'), 'utf8'));
        w.eval(fs.readFileSync(path.join(REPO, 'js/platform_settings.js'), 'utf8'));
        w.eval(fs.readFileSync(path.join(REPO, 'js/content_logic.js'), 'utf8'));
        return {
            dom,
            w,
            getNextClicks: () => nextClicks,
            isWorkerActive: () => workerActive,
            ping: () => {
                let res = null;
                msgListener({ type: 'MOODUSH_PING_TAB' }, {}, (r) => { res = r; });
                return res;
            }
        };
    }

    await Promise.all([
        // Branch A: clear field 2 at 850ms, re-enter 'EDIT' 450ms later -> ["MANUAL_X", "EDIT"] + 1 transition
        (async () => {
            const p = bootEditPage(95);
            try {
                await new Promise((r) => setTimeout(r, 850));
                assert.equal(p.w.document.getElementById('t2').value, 'B');
                const t2 = p.w.document.getElementById('t2');
                t2.value = '';
                t2.dispatchEvent(new p.w.Event('input', { bubbles: true }));

                // Wait 450ms (longer than 150ms drain tick so timer cancels and enters bounded wait loop)
                await new Promise((r) => setTimeout(r, 450));
                assert.equal(p.getNextClicks(), 0);
                t2.value = 'EDIT';
                t2.dispatchEvent(new p.w.Event('input', { bubbles: true }));

                // Wait past the transition delay
                await new Promise((r) => setTimeout(r, 3900));
                assert.deepEqual(
                    [p.w.document.getElementById('t1').value, p.w.document.getElementById('t2').value],
                    ['MANUAL_X', 'EDIT'],
                    'Branch A: edited values preserved'
                );
                assert.equal(p.getNextClicks(), 1, 'Branch A: exactly 1 transition after re-entering EDIT');
            } finally {
                p.dom.window.close();
            }
        })(),

        // Branch B: clear field 2 at 850ms and leave empty -> pauses cleanly after budget expires
        (async () => {
            const p = bootEditPage(96);
            try {
                await new Promise((r) => setTimeout(r, 850));
                const t2 = p.w.document.getElementById('t2');
                t2.value = '';
                t2.dispatchEvent(new p.w.Event('input', { bubbles: true }));

                const timer = p.w.setTimeout.bind(p.w);
                p.w.setTimeout = (fn, delay) => timer(fn, delay === 200 ? 1 : delay);
                await new Promise((r) => setTimeout(r, 500));
                assert.equal(p.getNextClicks(), 0, 'Branch B: never transitions when field remains empty');
                assert.equal(p.ping().autoSolving, true, 'Branch B: content PING reports an active session after the page pauses');
                assert.equal(p.isWorkerActive(), true, 'Branch B: next page can resume the same attempt');
            } finally {
                p.dom.window.close();
            }
        })()
    ]);
});

test('Item 122: unified mandatory auth "Войти в MooDuSh", moodleOnly upgrade preserves settings, disconnect returns to login, and Stick UI visual polish tokens/icons', async () => {
    // 1. Existing moodleOnly=true user without token sees "Войти в MooDuSh" login screen;
    //    after entering a valid token, all prior Moodle & OpenEdu settings are preserved untouched;
    //    disconnecting in Settings clears token via port and returns to "Войти в MooDuSh".
    const mock = createMockStorage({
        [SettingsFacade.STORAGE_KEY]: SettingsFacade.normalizeSettings({
            onboarding: { privacyAccepted: true, completed: true, moodleOnly: true },
            ui: { theme: 'dark', lastTab: 'moodle' },
            platforms: { openedu: { enabled: false }, moodle: { enabled: true } },
            openedu: { mode: 'assist', stickHotkey: 'Alt+KeyQ' },
            moodle: { mode: 'autoInsert', wandHotkey: 'Alt+KeyM', nextButtonText: 'Вперёд' },
            backend: { openedu: { apiToken: '' } }
        })
    });

    const p = await mountPopup({}, {
        mock,
        tab: { id: 1, url: 'https://example.com/' },
        pingResponse: null,
        onFetch: async (url, init) => {
            if (url.endsWith('/v2/users/me/stats') && init?.headers?.Authorization === 'Bearer UNIFIED-TOK') {
                return { ok: true, status: 200, redirected: false, json: async () => ({ ok: true, stats: { courses: 3, tests: 7, questions: 42, completions: 39 } }) };
            }
            return { ok: false, status: 401, redirected: false, json: async () => ({ detail: 'Unauthorized' }) };
        }
    });

    try {
        const { w } = p;
        // Lands on unified login screen despite legacy moodleOnly: true
        assert.equal(w.document.getElementById('setupScreen').classList.contains('hidden'), false, 'moodleOnly without token shows setupScreen');
        assert.equal(w.document.getElementById('appScreen').classList.contains('hidden'), true, 'appScreen stays hidden until signed in');
        assert.equal(w.document.getElementById('setupOnboardingTitle').textContent.trim(), 'Войти в MooDuSh');
        assert.equal(w.document.getElementById('setupContinueBtn').textContent.trim(), 'Войти');
        assert.equal(w.document.getElementById('setupMoodleOnlyBtn'), null);

        // Sign in with valid token -> opens main screen and preserves ALL previous settings!
        w.document.getElementById('backendApiToken').value = 'UNIFIED-TOK';
        w.document.getElementById('setupContinueBtn').click();
        await new Promise((r) => setTimeout(r, 60));

        assert.equal(w.document.getElementById('appScreen').classList.contains('hidden'), false, 'signed-in user reaches appScreen');
        assert.equal(w.document.getElementById('setupScreen').classList.contains('hidden'), true);
        const savedAfterLogin = mock.store[SettingsFacade.STORAGE_KEY];
        assert.equal(savedAfterLogin.backend.openedu.apiToken, 'UNIFIED-TOK');
        assert.equal(savedAfterLogin.onboarding.moodleOnly, false);
        assert.equal(savedAfterLogin.platforms.openedu.enabled, false, 'previous OpenEdu enabled state preserved');
        assert.equal(savedAfterLogin.platforms.moodle.enabled, true, 'previous Moodle enabled state preserved');
        assert.equal(savedAfterLogin.openedu.mode, 'assist', 'previous OpenEdu mode preserved');
        assert.equal(savedAfterLogin.moodle.mode, 'autoInsert', 'previous Moodle mode preserved');
        assert.equal(savedAfterLogin.moodle.nextButtonText, 'Вперёд', 'previous Moodle nextButtonText preserved');
        assert.equal(savedAfterLogin.ui.lastTab, 'moodle', 'previous lastTab preserved');
        assert.equal(w.document.querySelectorAll('#platformList .platform-row').length, 3, 'single deduplicated platform list');

        // Open Settings -> check unified connection label -> Disconnect -> returns to setupScreen while preserving platform settings
        w.document.getElementById('openSettingsBtn').click();
        assert.ok(w.document.getElementById('connectionStatusLabel').textContent.trim().startsWith('Аккаунт подключён'));
        w.document.getElementById('disconnectTokenBtn').click();
        assert.equal(w.document.getElementById('disconnectConfirmRow').classList.contains('hidden'), false);
        w.document.getElementById('confirmDisconnectBtn').click();
        await new Promise((r) => setTimeout(r, 60));

        assert.equal(w.document.getElementById('setupScreen').classList.contains('hidden'), false, 'disconnect returns to unified login screen');
        assert.equal(w.document.getElementById('settingsScreen').classList.contains('hidden'), true);
        const savedAfterDisc = mock.store[SettingsFacade.STORAGE_KEY];
        assert.equal(savedAfterDisc.backend.openedu.apiToken, '', 'token cleared on disconnect');
        assert.equal(savedAfterDisc.moodle.mode, 'autoInsert', 'Moodle settings preserved after disconnect');
        assert.equal(savedAfterDisc.openedu.mode, 'assist', 'OpenEdu settings preserved after disconnect');
    } finally {
        p.dom.window.close();
    }

    // 2. Popup CSS alignment rule check + Stick UI visual polish (weights, semantic counter tokens, SVG person icon on verified)
    const popupCss = fs.readFileSync(path.join(REPO, 'css/popup/popup_new.css'), 'utf8');
    assert.match(popupCss, /\.platform-row\s*\{[^}]*align-items:\s*center;/s, 'platform-row centers items vertically');
    assert.match(popupCss, /\.platform-controls\s*\{[^}]*align-items:\s*center;/s, 'platform-controls centers gear and toggle vertically');

    const stickCss = fs.readFileSync(path.join(REPO, 'css/widgets/moodush_stick_shadow.css'), 'utf8');
    assert.match(stickCss, /\.ms-card__prompt\s*\{[^}]*font-weight:\s*600;/s, 'question prompt is font-weight 600');
    assert.match(stickCss, /\.ms-answer__text\s*\{[^}]*font-weight:\s*400;/s, 'answer text is calm font-weight 400');
    assert.ok(stickCss.includes('--ms-verified-count: #16794b;'), 'light verified green token');
    assert.ok(stickCss.includes('--ms-verified-count: #5cc996;'), 'dark verified green token');
    assert.ok(stickCss.includes('--ms-incorrect-count: #b91c1c;'), 'light incorrect red token');
    assert.ok(stickCss.includes('--ms-incorrect-count: #e57373;'), 'dark incorrect red token');
    assert.ok(stickCss.includes('--ms-incorrect-strike: rgba(185, 28, 28, 0.55);'), 'light red strikethrough token');
    assert.ok(stickCss.includes('--ms-incorrect-strike: rgba(229, 115, 115, 0.6);'), 'dark red strikethrough token');

    const stickDom = new JSDOM('<!doctype html><body></body>', { url: 'https://courses.openedu.ru/test' });
    try {
        const ui = MoodushStickUI.createMoodushStickUI({ document: stickDom.window.document, initialOpen: true });
        ui.setQuestions([
            {
                id: 'q1',
                number: 1,
                prompt: 'Принцип критического рационализма К. Поппера',
                answers: [
                    { id: 'v1', text: 'Принцип фальсифицируемости', source: 'verified', count: 14 },
                    { id: 'i1', text: 'Принцип верификации', source: 'incorrect', count: 5 },
                    { id: 'f1', text: 'Индукция', source: 'fallback', count: 3 }
                ]
            }
        ]);
        const sr = ui.getShadowRoot();
        const vCount = sr.querySelector('[data-answer-id="v1"] [data-testid="answer-count"]');
        const iCount = sr.querySelector('[data-answer-id="i1"] [data-testid="answer-count"]');
        const fCount = sr.querySelector('[data-answer-id="f1"] [data-testid="answer-count"]');

        assert.equal(vCount.textContent, '14', 'verified count textContent stays clean numeric string');
        assert.ok(vCount.querySelector('svg.ms-ans-count__icon'), 'verified count includes minimalist person SVG icon');
        assert.equal(iCount.textContent, '×5', 'incorrect count renders ×5');
        assert.equal(iCount.querySelector('svg'), null, 'incorrect count does not render person SVG icon');
        assert.equal(fCount.textContent, '3');
        assert.equal(fCount.querySelector('svg'), null, 'fallback count does not render person SVG icon');
        ui.destroy();
    } finally {
        stickDom.window.close();
    }
});

test('Item 122 delta P1: external storage.onChanged disconnect during token replace aborts check, hides Back, and blocks returning to settings/app without token', async () => {
    const initialSettings = SettingsFacade.normalizeSettings({
        onboarding: { privacyAccepted: true, completed: true, moodleOnly: false },
        backend: { openedu: { apiToken: 'EXISTING-TOKEN' } },
        platforms: { openedu: { enabled: true }, moodle: { enabled: true } }
    });
    const mock = createMockStorage({
        [SettingsFacade.STORAGE_KEY]: initialSettings
    });

    let slowAborted = false;
    let resolveSlowFetch = null;
    const p = await mountPopup({}, {
        mock,
        onFetch: async (url, init) => {
            if (url.endsWith('/v2/users/me/stats')) {
                return new Promise((resolve, reject) => {
                    init?.signal?.addEventListener('abort', () => {
                        slowAborted = true;
                        const err = new Error('aborted');
                        err.name = 'AbortError';
                        reject(err);
                    });
                    resolveSlowFetch = () => resolve({
                        ok: true,
                        status: 200,
                        redirected: false,
                        json: async () => ({ ok: true, stats: {} })
                    });
                });
            }
            return { ok: true, status: 200, redirected: false, json: async () => ({}) };
        }
    });

    try {
        const { w } = p;
        // 1. Open Settings -> "Изменить" (replace mode with visible Back sub-header)
        w.document.getElementById('openSettingsBtn').click();
        assert.equal(w.document.getElementById('settingsScreen').classList.contains('hidden'), false);
        w.document.getElementById('changeTokenBtn').click();
        assert.equal(w.document.getElementById('setupScreen').classList.contains('hidden'), false);
        assert.equal(w.document.getElementById('setupSubHeader').classList.contains('hidden'), false, 'Back sub-header visible in replace mode');

        // 2. Start an in-flight token replacement check
        w.document.getElementById('backendApiToken').value = 'NEW-IN-FLIGHT-TOKEN';
        w.document.getElementById('setupContinueBtn').click();
        await new Promise((r) => setTimeout(r, 20));
        assert.equal(w.document.getElementById('setupContinueBtn').disabled, true);

        // 3. External context disconnects token via chrome.storage.local (fires storage.onChanged) while privacyAccepted=true
        const disconnected = SettingsFacade.normalizeSettings({
            ...initialSettings,
            backend: { openedu: { apiToken: '' } }
        });
        await mock.local.set({ [SettingsFacade.STORAGE_KEY]: disconnected });
        await new Promise((r) => setTimeout(r, 20));

        // 4. Verify in-flight check was aborted, Back button hidden, and screen switched to mandatory "Войти в MooDuSh"
        assert.equal(slowAborted, true, 'in-flight token replace verify aborted on external disconnect');
        assert.equal(w.document.getElementById('setupScreen').classList.contains('hidden'), false);
        assert.equal(w.document.getElementById('setupSubHeader').classList.contains('hidden'), true, 'Back sub-header hidden after external disconnect');
        assert.equal(w.document.getElementById('mainBrandBar').classList.contains('hidden'), false, 'main brand header restored for mandatory login');
        assert.equal(w.document.getElementById('setupOnboardingTitle').classList.contains('hidden'), false);
        assert.equal(w.document.getElementById('setupOnboardingTitle').textContent.trim(), 'Войти в MooDuSh');
        assert.equal(w.document.getElementById('setupContinueBtn').textContent.trim(), 'Войти');
        assert.equal(w.document.getElementById('setupContinueBtn').disabled, false);

        // 5. Even programmatic clicks on setupBackBtn and settingsBackBtn CANNOT open settingsScreen or appScreen without token!
        w.document.getElementById('setupBackBtn').click();
        assert.equal(w.document.getElementById('setupScreen').classList.contains('hidden'), false, 'setupBackBtn cannot leave mandatory login');
        assert.equal(w.document.getElementById('settingsScreen').classList.contains('hidden'), true);
        assert.equal(w.document.getElementById('appScreen').classList.contains('hidden'), true);

        w.document.getElementById('settingsBackBtn').click();
        assert.equal(w.document.getElementById('setupScreen').classList.contains('hidden'), false, 'settingsBackBtn cannot open appScreen without token');
        assert.equal(w.document.getElementById('appScreen').classList.contains('hidden'), true);

        // 6. Late resolution of aborted fetch never resurrects token
        resolveSlowFetch?.();
        await new Promise((r) => setTimeout(r, 30));
        assert.equal(mock.store[SettingsFacade.STORAGE_KEY].backend.openedu.apiToken, '');
    } finally {
        p.dom.window.close();
    }
});
