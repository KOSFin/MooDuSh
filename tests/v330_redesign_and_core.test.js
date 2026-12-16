const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const REPO = path.join(__dirname, '..');
const SettingsFacade = require('../js/core/settings_facade.js');
const MoodushStickUI = require('../js/ui/moodush_stick_ui.js');

function createMockStorage(initial = {}, opts = {}) {
    const store = JSON.parse(JSON.stringify(initial));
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
        return { ok: true, status: 200, json: async () => ({ stats: {} }) };
    };
    for (const rel of ['js/build_config.js', 'js/core/settings_facade.js', 'js/platform_settings.js', 'js/telemetry.js', 'js/openedu_rules_client.js', 'js/ui/moodush_update_notice.js', 'js/popup_new.js']) {
        w.eval(fs.readFileSync(path.join(REPO, rel), 'utf8'));
    }
    await new Promise((r) => setTimeout(r, 80));
    return { dom, w, mock, fetchLog, sentMessages };
}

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
            `settings = window.ParamExtSettings.normalizeSettings({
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
                        resolveSlowAuth = () => resolve({ ok: true, status: 200, json: async () => ({ stats: {} }) });
                    });
                }
                const auth = init.headers?.Authorization || '';
                if (auth === 'Bearer VALID-NEW') {
                    return { ok: true, status: 200, json: async () => ({ stats: {} }) };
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
        let timerFn = null;
        w.document.querySelector('input[type="submit"]').addEventListener('click', () => { clicked = true; });
        w.setTimeout = (fn) => { timerFn = fn; return 42; };
        w.clearTimeout = () => { timerFn = null; };
        w.chrome = {
            runtime: { onMessage: { addListener: (fn) => { msgListener = fn; } }, lastError: null },
            storage: { local: mock.local, onChanged: mock.onChanged }
        };
        w.eval(fs.readFileSync(path.join(REPO, 'js/core/settings_facade.js'), 'utf8'));
        w.eval(fs.readFileSync(path.join(REPO, 'js/platform_settings.js'), 'utf8'));
        w.eval(fs.readFileSync(path.join(REPO, 'js/content_logic.js'), 'utf8'));
        await new Promise((r) => setImmediate(r));
        return { dom, w, msgListener, fireTimer: () => timerFn && timerFn(), isClicked: () => clicked };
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
            `settings = window.ParamExtSettings.normalizeSettings({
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

        // Apply All MUST be disabled (0): q1 already has Gamma checked; q2 has Alpha conflicting with incorrect!
        const applyAllBtn = sr.querySelector('[data-testid="apply-all-btn"]');
        assert.equal(applyAllBtn.disabled, true);
        assert.ok(applyAllBtn.textContent.includes('(0)'));

        // q2 must NOT duplicate Alpha as verified — only single incorrect row!
        const q2Rows = sr.querySelectorAll(`[data-question-id="${qs[1].questionKey}"] .ms-answer`);
        assert.equal(q2Rows.length, 1);
        assert.equal(q2Rows[0].getAttribute('data-source'), 'incorrect');

        // Direct click on q1 Alpha replaces Gamma and exposes Undo button which restores Gamma!
        const gammaInput = w.document.querySelector('input[value="c"]');
        const alphaInput = w.document.querySelector('input[value="a"]');
        assert.equal(gammaInput.checked, true);
        const q1AlphaBtn = sr.querySelector(`[data-question-id="${qs[0].questionKey}"] [data-testid="apply-answer-btn"]`);
        q1AlphaBtn.click();
        await new Promise((r) => setTimeout(r, 20));
        assert.equal(alphaInput.checked, true);
        const undoBtn = sr.querySelector(`[data-question-id="${qs[0].questionKey}"] [data-testid="undo-answer-btn"]`);
        assert.equal(undoBtn.style.display, 'inline-block', 'Undo button visible after replacing existing selection');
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
        const rows = sr.querySelectorAll('.ms-ans-row');
        rows[0].focus();
        assert.equal(sr.activeElement, rows[0]);
        rows[0].dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, composed: true }));
        assert.equal(sr.activeElement, rows[2], 'ArrowDown must skip incorrect row i1 and move directly to f1');

        // Digit 2 inside panel clicks 2nd non-incorrect row (f1), NEVER incorrect row (i1)!
        sr.activeElement.dispatchEvent(new window.KeyboardEvent('keydown', { key: '2', bubbles: true, composed: true }));
        assert.deepEqual(appliedIds, ['f1']);

        // Digit 1 inside panel search input MUST NOT apply
        sr.querySelector('[data-testid="search-toggle-btn"]').click();
        const searchInput = sr.querySelector('[data-testid="search-input"]');
        searchInput.focus();
        searchInput.dispatchEvent(new window.KeyboardEvent('keydown', { key: '1', bubbles: true, composed: true }));
        assert.deepEqual(appliedIds, ['f1']);

        // P1-9: Escape while focus is OUTSIDE Stick UI (on LMS dialog) hides Stick WITHOUT preventDefault!
        const dlgIn = document.getElementById('dlg-in');
        dlgIn.focus();
        const escEvent = new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
        dlgIn.dispatchEvent(escEvent);
        assert.equal(ui.isHidden(), true, 'Escape hides Stick UI');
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

        await new Promise((r) => setTimeout(r, 180));
        const stored = mock.store[SettingsFacade.STORAGE_KEY];
        assert.equal(stored.platforms.openedu.enabled, false, 'first click (OpenEdu off) preserved');
        assert.equal(stored.platforms.moodle.enabled, false, 'second click (Moodle off) preserved');

        const updates = sentMessages.filter((m) => m.target === 'tab' && m.message?.type === 'SETTINGS_UPDATED');
        assert.ok(updates.length >= 1);
        for (const msg of updates) {
            assert.equal(msg.message.settings.backend.openedu.apiToken, '', 'SETTINGS_UPDATED must NEVER broadcast openedu apiToken');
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

        // Formatted compact hotkey Alt+S and single onboarding button "Только Moodle"
        assert.equal(w.document.getElementById('openeduHotkey').value, 'Alt+S');
        assert.equal(w.document.getElementById('setupMoodleOnlyBtn').textContent.trim(), 'Только Moodle');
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

    // Full exact byte-for-byte CSS + JS parity in moodush_stick_ui.js and docs/stick-ui-preview.html
    const stickCss = fs.readFileSync(path.join(REPO, 'css/widgets/moodush_stick_shadow.css'), 'utf8');
    const stickJs = fs.readFileSync(path.join(REPO, 'js/ui/moodush_stick_ui.js'), 'utf8');
    const previewHtml = fs.readFileSync(path.join(REPO, 'docs/stick-ui-preview.html'), 'utf8');
    assert.equal(MoodushStickUI.DEFAULT_SHADOW_CSS.trim(), stickCss.trim(), 'DEFAULT_SHADOW_CSS matches shadow CSS byte-for-byte');
    assert.ok(previewHtml.includes(stickJs.trimEnd()), 'docs/stick-ui-preview.html embeds full moodush_stick_ui.js byte-for-byte');
});
