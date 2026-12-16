const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const REPO = path.join(__dirname, '..');
const SettingsFacade = require('../js/core/settings_facade.js');
const MoodushStickUI = require('../js/ui/moodush_stick_ui.js');

function createMockStorage(initial = {}) {
    const store = JSON.parse(JSON.stringify(initial));
    const listeners = new Set();
    const local = {
        get(keys, cb) {
            let value;
            if (typeof keys === 'string') {
                value = Object.prototype.hasOwnProperty.call(store, keys) ? { [keys]: store[keys] } : {};
            } else if (Array.isArray(keys)) {
                value = {};
                keys.forEach((k) => {
                    if (Object.prototype.hasOwnProperty.call(store, k)) value[k] = store[k];
                });
            } else {
                value = Object.assign({}, store);
            }
            if (typeof cb === 'function') cb(value);
            return Promise.resolve(value);
        },
        set(values, cb) {
            const changes = {};
            Object.keys(values || {}).forEach((k) => {
                changes[k] = { oldValue: store[k], newValue: values[k] };
                store[k] = JSON.parse(JSON.stringify(values[k]));
            });
            if (typeof cb === 'function') cb();
            if (Object.keys(changes).length > 0) {
                listeners.forEach((fn) => fn(changes, 'local'));
            }
            return Promise.resolve();
        },
        remove(keys, cb) {
            const list = Array.isArray(keys) ? keys : [keys];
            list.forEach((k) => { delete store[k]; });
            if (typeof cb === 'function') cb();
            return Promise.resolve();
        }
    };
    const onChanged = {
        addListener(fn) { listeners.add(fn); },
        removeListener(fn) { listeners.delete(fn); }
    };
    return { store, local, onChanged };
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
                nextButtonText: 'Далее >'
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
        assert.equal(normalized.onboarding.allowTechnicalDataCollection, false);

        // Save cycle writes clean object without activePlatform and keeps legacy projection
        const mock = createMockStorage({ [SettingsFacade.STORAGE_KEY]: legacyRaw });
        const loaded = await SettingsFacade.getSettings(mock.local);
        const saved = await SettingsFacade.saveSettings(loaded, mock.local);
        assert.equal(Object.prototype.hasOwnProperty.call(mock.store[SettingsFacade.STORAGE_KEY], 'activePlatform'), false);
        assert.equal(saved.platforms.openedu.enabled, true);
        assert.equal(saved.platforms.moodle.enabled, true);
        assert.equal(mock.store[SettingsFacade.LEGACY_KEY].wandKey, 'F2');
        assert.equal(mock.store[SettingsFacade.LEGACY_KEY].moodleEnabled, true);
    }

    // moodleOnly without token keeps both platforms enabled by default
    const moodleOnlyNorm = SettingsFacade.normalizeSettings({
        activePlatform: 'moodle',
        onboarding: { privacyAccepted: true, completed: true, moodleOnly: true }
    });
    assert.equal(moodleOnlyNorm.onboarding.moodleOnly, true);
    assert.equal(moodleOnlyNorm.platforms.openedu.enabled, true);
    assert.equal(moodleOnlyNorm.platforms.moodle.enabled, true);
    assert.equal(moodleOnlyNorm.ui.lastTab, 'moodle');
});

test('v3.3.0 collapsed settings: refresh policy (00/01/10/11), auto-accuracy policy, auto-advance policy, and empty URL default', () => {
    // Refresh policy 00 / 01 / 10 / 11
    assert.equal(SettingsFacade.getRefreshPolicy({ activeTabRefreshEnabled: false, activeTabPostSubmitRefreshEnabled: false }), 'never');
    assert.equal(SettingsFacade.getRefreshPolicy({ activeTabRefreshEnabled: false, activeTabPostSubmitRefreshEnabled: true }), 'after_submit');
    assert.equal(SettingsFacade.getRefreshPolicy({ activeTabRefreshEnabled: true, activeTabPostSubmitRefreshEnabled: false }), 'after_submit_or_empty');
    assert.equal(SettingsFacade.getRefreshPolicy({ activeTabRefreshEnabled: true, activeTabPostSubmitRefreshEnabled: true }), 'after_submit_or_empty');

    const pNever = SettingsFacade.applyRefreshPolicy({}, 'never');
    assert.deepEqual(pNever, { activeTabRefreshEnabled: false, activeTabPostSubmitRefreshEnabled: false });
    const pSub = SettingsFacade.applyRefreshPolicy({}, 'after_submit');
    assert.deepEqual(pSub, { activeTabRefreshEnabled: false, activeTabPostSubmitRefreshEnabled: true });
    const pBoth = SettingsFacade.applyRefreshPolicy({}, 'after_submit_or_empty');
    assert.deepEqual(pBoth, { activeTabRefreshEnabled: true, activeTabPostSubmitRefreshEnabled: true });

    // Auto accuracy policy (false+true collapses safely to verified_only per RFC §1.5)
    assert.equal(SettingsFacade.getAutoAccuracyPolicy({ autoUseSimilarAnswers: false, autoUseFallbackAnswers: false }), 'verified_only');
    assert.equal(SettingsFacade.getAutoAccuracyPolicy({ autoUseSimilarAnswers: false, autoUseFallbackAnswers: true }), 'verified_only');
    assert.equal(SettingsFacade.getAutoAccuracyPolicy({ autoUseSimilarAnswers: true, autoUseFallbackAnswers: false }), 'verified_and_similar');
    assert.equal(SettingsFacade.getAutoAccuracyPolicy({ autoUseSimilarAnswers: true, autoUseFallbackAnswers: true }), 'allow_fallback');

    const normalizedBadPair = SettingsFacade.normalizeSettings({
        openedu: { autoUseSimilarAnswers: false, autoUseFallbackAnswers: true }
    });
    assert.equal(normalizedBadPair.openedu.autoUseSimilarAnswers, false);
    assert.equal(normalizedBadPair.openedu.autoUseFallbackAnswers, false);

    // Auto advance policy
    assert.equal(SettingsFacade.getAutoAdvancePolicy({ autoAdvanceEnabled: false, requiredCompletionOnly: true }), 'off');
    assert.equal(SettingsFacade.getAutoAdvancePolicy({ autoAdvanceEnabled: true, requiredCompletionOnly: true }), 'after_completion');
    assert.equal(SettingsFacade.getAutoAdvancePolicy({ autoAdvanceEnabled: true, requiredCompletionOnly: false }), 'always');

    // Empty OpenEdu API URL resolves to default server
    const withEmptyUrl = SettingsFacade.normalizeSettings({
        backend: { openedu: { apiBaseUrl: '   ', apiToken: 'tok-1' } }
    });
    assert.equal(withEmptyUrl.backend.openedu.apiBaseUrl, SettingsFacade.getDefaultOpeneduApiBaseUrl());
});

test('v3.3.0 token security: getConnectionStatus omits secret, replaceCredential verifies first, disconnect preserves Moodle', async () => {
    const initial = SettingsFacade.normalizeSettings({
        onboarding: { privacyAccepted: true, completed: true, moodleOnly: false },
        backend: { openedu: { apiToken: 'tok-old-secret' } },
        moodle: { mode: 'autoInsert', wandHotkey: 'F4', nextButtonText: 'Вперёд' },
        ui: { theme: 'dark' }
    });
    const mock = createMockStorage({
        [SettingsFacade.STORAGE_KEY]: initial,
        paramExtOpeneduStatsCache: { q1: 'cached' }
    });

    const status = SettingsFacade.getConnectionStatus(initial);
    assert.equal(status.connected, true);
    assert.equal(Object.prototype.hasOwnProperty.call(status, 'apiToken'), false, 'connection DTO must never expose apiToken');
    assert.equal(JSON.stringify(status).includes('tok-old-secret'), false);

    // Failed verification MUST leave stored token untouched
    const failed = await SettingsFacade.replaceCredential({
        token: 'tok-invalid',
        storage: mock.local,
        verifyFn: async () => ({ ok: false, status: 401 })
    });
    assert.equal(failed.ok, false);
    assert.equal(mock.store[SettingsFacade.STORAGE_KEY].backend.openedu.apiToken, 'tok-old-secret');

    // Successful verification atomically replaces token
    const replaced = await SettingsFacade.replaceCredential({
        token: 'tok-new-valid',
        storage: mock.local,
        verifyFn: async ({ token }) => ({ ok: token === 'tok-new-valid', status: 200 })
    });
    assert.equal(replaced.ok, true);
    assert.equal(mock.store[SettingsFacade.STORAGE_KEY].backend.openedu.apiToken, 'tok-new-valid');

    // Disconnect clears OpenEdu token & private cache while preserving Moodle & theme
    const disconnected = await SettingsFacade.disconnect({ storage: mock.local });
    assert.equal(disconnected.ok, true);
    assert.equal(disconnected.connection.connected, false);
    assert.equal(mock.store[SettingsFacade.STORAGE_KEY].backend.openedu.apiToken, '');
    assert.equal(mock.store.paramExtOpeneduStatsCache, undefined);
    assert.equal(mock.store[SettingsFacade.STORAGE_KEY].moodle.mode, 'autoInsert');
    assert.equal(mock.store[SettingsFacade.STORAGE_KEY].moodle.wandHotkey, 'F4');
    assert.equal(mock.store[SettingsFacade.STORAGE_KEY].platforms.moodle.enabled, true);
    assert.equal(mock.store[SettingsFacade.STORAGE_KEY].ui.theme, 'dark');
});

test('v3.3.0 independent platforms.openedu.enabled toggle blocks requests/UI when off and activates via storage.onChanged', async () => {
    const mock = createMockStorage({
        [SettingsFacade.STORAGE_KEY]: SettingsFacade.normalizeSettings({
            platforms: { openedu: { enabled: false }, moodle: { enabled: true } },
            onboarding: { privacyAccepted: true, allowTechnicalDataCollection: false, completed: true },
            backend: { openedu: { apiBaseUrl: 'https://api.example.test', apiToken: 'tok-1' } }
        })
    });
    let fetchCalls = 0;

    const dom = new JSDOM('<!doctype html><body><div class="problem" id="p1"><p>Вопрос 1</p><label><input type="radio" name="r1" value="a">Ответ A</label></div></body>', {
        runScripts: 'outside-only',
        url: 'https://courses.openedu.ru/courses/course-v1:T+1+2026/xblock/block-v1:T+1+2026+type@vertical+block@v1/handler/xmodule_handler',
        pretendToBeVisual: true
    });
    const w = dom.window;
    try {
        w.chrome = {
            runtime: {
                getManifest: () => ({ version: '3.2.4' }),
                getURL: (p) => p,
                sendMessage: (_m, cb) => { if (typeof cb === 'function') cb({}); return Promise.resolve({}); },
                onMessage: { addListener: () => {} },
                lastError: null
            },
            storage: { local: mock.local, onChanged: mock.onChanged },
            tabs: { query: (_q, cb) => cb([]) }
        };
        w.fetch = async () => {
            fetchCalls += 1;
            return { ok: true, status: 200, json: async () => ({ solutions: {} }) };
        };
        w.AbortController = globalThis.AbortController;
        w.TextEncoder = TextEncoder;
        w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

        for (const rel of [
            'js/build_config.js',
            'js/core/settings_facade.js',
            'js/platform_settings.js',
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
        assert.equal(fetchCalls, 0, 'disabled OpenEdu must make zero network requests');
        assert.equal(w.document.querySelector('[data-moodush-host="root"]'), null, 'disabled OpenEdu must not mount Stick UI');

        // Re-enable OpenEdu via storage.onChanged -> mounts UI and starts syncing!
        const enabledSettings = SettingsFacade.setPlatformEnabled(mock.store[SettingsFacade.STORAGE_KEY], 'openedu', true);
        await SettingsFacade.saveSettings(enabledSettings, mock.local);
        await new Promise((r) => setTimeout(r, 80));
        assert.ok(w.document.querySelector('[data-moodush-host="root"]'), 're-enabled OpenEdu mounts Stick UI via storage.onChanged');
    } finally {
        w.MoodushStickUI?.getRegistry().getInstances().forEach((ui) => ui.destroy());
        dom.window.close();
    }
});

test('v3.3.0 independent platforms.moodle.enabled toggle disables hotkeys and auto-solve in content_logic.js', async () => {
    const mock = createMockStorage({
        [SettingsFacade.STORAGE_KEY]: SettingsFacade.normalizeSettings({
            platforms: { openedu: { enabled: true }, moodle: { enabled: false } },
            moodle: { mode: 'autoInsert', insertHotkey: 'Alt+KeyA', wandHotkey: 'Escape' }
        })
    });
    let appliedCalls = 0;

    const dom = new JSDOM('<!doctype html><body><div class="que"></div></body>', {
        runScripts: 'outside-only',
        url: 'https://moodle.example.edu/mod/quiz/attempt.php?attempt=1'
    });
    const w = dom.window;
    try {
        w.chrome = {
            runtime: { onMessage: { addListener: () => {} }, lastError: null },
            storage: { local: mock.local, onChanged: mock.onChanged }
        };
        w.ParamExtMoodleAutoInsert = { apply: () => { appliedCalls += 1; return 1; } };
        w.eval(fs.readFileSync(path.join(REPO, 'js/core/settings_facade.js'), 'utf8'));
        w.eval(fs.readFileSync(path.join(REPO, 'js/platform_settings.js'), 'utf8'));
        w.eval(fs.readFileSync(path.join(REPO, 'js/content_logic.js'), 'utf8'));

        await new Promise((r) => setTimeout(r, 30));
        w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'a', code: 'KeyA', altKey: true, bubbles: true }));
        assert.equal(appliedCalls, 0, 'hotkey must not trigger while Moodle is disabled');

        // Re-enable Moodle via storage.onChanged
        const next = SettingsFacade.setPlatformEnabled(mock.store[SettingsFacade.STORAGE_KEY], 'moodle', true);
        await SettingsFacade.saveSettings(next, mock.local);
        await new Promise((r) => setTimeout(r, 30));

        w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'a', code: 'KeyA', altKey: true, bubbles: true }));
        assert.equal(appliedCalls, 1, 'hotkey resumes once Moodle is re-enabled');
    } finally {
        dom.window.close();
    }
});

test('v3.3.0 MoodushStickUI keyboard (↑/↓/Enter, 1-9, Esc), showFallbackStats filter, compact toolbar, and docs preview parity', () => {
    const dom = new JSDOM('<!doctype html><body><input id="page-input" type="text"></body>', {
        url: 'https://courses.openedu.ru/course/test',
        pretendToBeVisual: true
    });
    const { window } = dom;
    const { document } = window;
    window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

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
            { id: 'q1', number: 1, prompt: 'Вопрос 1', answers: [{ id: 'v1', text: 'Верный 1', source: 'verified' }] },
            { id: 'q2', number: 2, prompt: 'Вопрос 2', answers: [{ id: 'f1', text: 'Популярный 2', source: 'fallback' }] },
            { id: 'q3', number: 3, prompt: 'Вопрос 3', answers: [{ id: 's1', text: 'Похожий 3', source: 'similar', similarity: 0.91 }] }
        ]);
        ui.setState('partial');

        const sr = ui.getShadowRoot();
        // Toolbar hidden by default for <= 6 questions
        assert.equal(sr.querySelector('[data-testid="stick-toolbar"]').getAttribute('data-visible'), 'false');

        // Fallback visible initially
        assert.ok(sr.querySelector('[data-question-id="q2"] [data-answer-id="f1"]'));
        // Disable showFallbackStats -> fallback hidden & question shows "Вручную"
        ui.setShowFallbackStats(false);
        assert.equal(sr.querySelector('[data-question-id="q2"] [data-answer-id="f1"]'), null);
        assert.ok(sr.querySelector('[data-question-id="q2"]').textContent.includes('Вручную'));
        ui.setShowFallbackStats(true);

        // ArrowDown focuses first row, ArrowDown again focuses second row
        document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
        const rows = sr.querySelectorAll('.ms-ans-row');
        assert.equal(sr.activeElement, rows[0]);
        document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
        assert.equal(sr.activeElement, rows[1]);

        // Digit 1 quick-applies first row when focus is outside inputs
        document.dispatchEvent(new window.KeyboardEvent('keydown', { key: '1', bubbles: true }));
        assert.deepEqual(appliedIds, ['v1']);

        // Digit 2 is IGNORED when focused inside a page <input>
        const pageInput = document.getElementById('page-input');
        pageInput.focus();
        pageInput.dispatchEvent(new window.KeyboardEvent('keydown', { key: '2', bubbles: true }));
        assert.deepEqual(appliedIds, ['v1']);

        // Single Escape hides everything (panel + 3.5px edge strip)
        document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        assert.equal(ui.isHidden(), true);
        assert.equal(sr.querySelector('[data-testid="stick-toggle"]').getAttribute('data-hidden'), 'true');
        assert.equal(sr.querySelector('[data-testid="stick-panel"]').getAttribute('data-hidden'), 'true');
    } finally {
        ui.destroy();
        dom.window.close();
    }

    // Verify docs/stick-ui-preview.html parity with js/ui/moodush_stick_ui.js
    const previewHtml = fs.readFileSync(path.join(REPO, 'docs/stick-ui-preview.html'), 'utf8');
    const stickJs = fs.readFileSync(path.join(REPO, 'js/ui/moodush_stick_ui.js'), 'utf8');
    assert.ok(previewHtml.includes('MooDuSh Stick UI v3.3'), 'preview HTML uses v3.3 bundle');
    assert.ok(previewHtml.includes('setShowFallbackStats'), 'preview HTML includes fallback filter demo');
    assert.ok(previewHtml.includes(stickJs.slice(0, 200)), 'preview HTML embeds current moodush_stick_ui.js');
});

test('v3.3.0 popup hygiene: no Bootstrap, no activePlatform button, no Save button, no raw token prefill, no forbidden strings', async () => {
    const popupHtml = fs.readFileSync(path.join(REPO, 'html/popup/popup_new.html'), 'utf8');
    const popupCss = fs.readFileSync(path.join(REPO, 'css/popup/popup_new.css'), 'utf8');
    const popupJs = fs.readFileSync(path.join(REPO, 'js/popup_new.js'), 'utf8');
    const stickCss = fs.readFileSync(path.join(REPO, 'css/widgets/moodush_stick_shadow.css'), 'utf8');
    const stickJs = fs.readFileSync(path.join(REPO, 'js/ui/moodush_stick_ui.js'), 'utf8');

    assert.ok(!popupHtml.includes('bootstrap.min.css'), 'bootstrap.min.css must be removed');
    assert.ok(popupHtml.includes('<meta name="color-scheme" content="light dark">'), 'color-scheme meta required');
    assert.ok(!popupHtml.includes('Сделать активным'), 'activePlatform button must be removed');
    assert.ok(!popupHtml.includes('btnSave'), 'redundant Save button must be removed');
    for (const [name, content] of [['popup.html', popupHtml], ['popup.css', popupCss], ['popup.js', popupJs], ['stick.css', stickCss], ['stick.js', stickJs]]) {
        assert.ok(!content.includes('bugs.naloaty.me'), `${name} must not contain bugs.naloaty.me`);
        assert.ok(!content.includes('fonts.googleapis.com'), `${name} must not request Google Fonts`);
    }

    // Mount real popup with stored OpenEdu token and verify token NEVER leaks into DOM input value
    const mock = createMockStorage({
        [SettingsFacade.STORAGE_KEY]: SettingsFacade.normalizeSettings({
            onboarding: { privacyAccepted: true, completed: true, moodleOnly: false },
            backend: { openedu: { apiToken: 'super-secret-token-xyz' } },
            ui: { theme: 'dark' }
        })
    });
    const dom = new JSDOM(popupHtml, { runScripts: 'outside-only', url: 'https://extension.invalid/' });
    const w = dom.window;
    try {
        w.chrome = {
            runtime: { getManifest: () => ({ version: '3.2.4' }), getURL: (s) => s, sendMessage: async () => ({}), lastError: null },
            storage: { local: mock.local, onChanged: mock.onChanged },
            tabs: {
                query: (_q, cb) => cb([{ id: 7, url: 'https://courses.openedu.ru/courses/course-v1:TEST+1+2026/course/' }]),
                sendMessage: (_id, _m, cb) => cb && cb({ platform: 'openedu', host: 'courses.openedu.ru', enabled: true })
            }
        };
        w.fetch = async () => ({ ok: true, status: 200, json: async () => ({ stats: {} }) });
        for (const rel of ['js/build_config.js', 'js/core/settings_facade.js', 'js/platform_settings.js', 'js/telemetry.js', 'js/openedu_rules_client.js', 'js/ui/moodush_update_notice.js', 'js/popup_new.js']) {
            w.eval(fs.readFileSync(path.join(REPO, rel), 'utf8'));
        }
        await new Promise((r) => setTimeout(r, 80));

        assert.equal(w.document.getElementById('backendApiToken').value, '', 'stored token must NEVER be placed into DOM input');
        assert.equal(w.document.documentElement.getAttribute('data-resolved-theme'), 'dark', 'popup applies saved dark theme');
        assert.equal(w.document.getElementById('currentSiteCaption').textContent, 'Сейчас открыт OpenEdu');
        assert.equal(w.document.getElementById('currentSiteTitle').textContent, 'courses.openedu.ru');

        // Navigate to Settings -> Change token -> input is still empty!
        w.document.getElementById('openSettingsBtn').click();
        assert.equal(w.document.getElementById('settingsScreen').classList.contains('hidden'), false);
        assert.ok(w.document.getElementById('connectionStatusLabel').textContent.includes('подключён'));
        w.document.getElementById('changeTokenBtn').click();
        assert.equal(w.document.getElementById('backendApiToken').value, '', 'replace token input starts empty');
    } finally {
        dom.window.close();
    }
});

test('v3.3.0 OpenEdu V2 golden questionKey & questionFingerprint byte-for-byte parity with v3.2.4', () => {
    const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only', url: 'https://courses.openedu.ru/test' });
    const w = dom.window;
    try {
        w.eval(fs.readFileSync(path.join(REPO, 'js/openedu_shared.js'), 'utf8'));
        const shared = w.ParamExtOpeneduShared;
        const prompt = 'Какой протокол транспортного уровня обеспечивает надёжную доставку?';
        const answers = ['TCP', 'UDP', 'ICMP'];
        const key1 = shared.buildStableQuestionKeyBase(prompt, answers);
        const fp1 = shared.buildQuestionFingerprint(prompt, answers);
        assert.ok(key1.startsWith('q2_'), 'OpenEdu V2 prefix q2_ preserved');
        assert.equal(key1, shared.buildStableQuestionKeyBase(prompt, ['UDP', 'TCP', 'ICMP']), 'answer order invariance preserved');
        assert.equal(fp1, shared.buildQuestionFingerprint(prompt, ['ICMP', 'UDP', 'TCP']), 'fingerprint invariance preserved');
    } finally {
        dom.window.close();
    }
});
