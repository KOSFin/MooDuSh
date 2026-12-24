'use strict';
const { hostSelector, stickShadow } = require('./stick_ui_dom_helpers.js');

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');

const REPO = path.resolve(__dirname, '..');
const SettingsFacade = require(path.join(REPO, 'js/core/settings_facade.js'));
const MoodushStickUI = require(path.join(REPO, 'js/ui/moodush_stick_ui.js'));
const MoodushScreenshot = require(path.join(REPO, 'js/ui/moodush_screenshot.js'));

function createMockChromeStorage(initial = {}) {
    const store = { moodushConsentV1: { accepted: true }, ...JSON.parse(JSON.stringify(initial)) };
    const listeners = [];
    const local = {
        get(keys, cb) {
            let out = {};
            if (keys == null) {
                out = JSON.parse(JSON.stringify(store));
            } else if (typeof keys === 'string') {
                if (Object.prototype.hasOwnProperty.call(store, keys)) {
                    out[keys] = JSON.parse(JSON.stringify(store[keys]));
                }
            } else if (Array.isArray(keys)) {
                keys.forEach((k) => {
                    if (Object.prototype.hasOwnProperty.call(store, k)) {
                        out[k] = JSON.parse(JSON.stringify(store[k]));
                    }
                });
            }
            if (typeof cb === 'function') cb(out);
            return Promise.resolve(out);
        },
        set(items, cb) {
            const changes = {};
            Object.keys(items || {}).forEach((k) => {
                const oldValue = Object.prototype.hasOwnProperty.call(store, k)
                    ? JSON.parse(JSON.stringify(store[k]))
                    : undefined;
                store[k] = JSON.parse(JSON.stringify(items[k]));
                changes[k] = { oldValue, newValue: JSON.parse(JSON.stringify(items[k])) };
            });
            if (typeof cb === 'function') cb();
            listeners.forEach((fn) => {
                try { fn(changes, 'local'); } catch (_) {}
            });
            return Promise.resolve();
        },
        remove(keys, cb) {
            const list = Array.isArray(keys) ? keys : [keys];
            list.forEach((k) => delete store[k]);
            if (typeof cb === 'function') cb();
            return Promise.resolve();
        }
    };
    return {
        store,
        local,
        onChanged: {
            addListener(fn) { listeners.push(fn); },
            removeListener(fn) {
                const idx = listeners.indexOf(fn);
                if (idx >= 0) listeners.splice(idx, 1);
            }
        }
    };
}

async function mountPopupHarness(initialSettingsPatch = {}, options = {}) {
    const html = fs.readFileSync(path.join(REPO, 'html/popup/popup_new.html'), 'utf8');
    const dom = new JSDOM(html, {
        url: 'chrome-extension://moodush/html/popup/popup_new.html',
        runScripts: 'outside-only'
    });
    const w = dom.window;
    const base = SettingsFacade.normalizeSettings({
        onboarding: { privacyAccepted: true, completed: true, allowTechnicalDataCollection: true },
        backend: { openedu: { apiToken: 'TOK-V340' } }
    });
    const merged = SettingsFacade.normalizeSettings(Object.assign({}, base, initialSettingsPatch, {
        platforms: Object.assign({}, base.platforms, initialSettingsPatch.platforms || {}),
        openedu: Object.assign({}, base.openedu, initialSettingsPatch.openedu || {}),
        moodle: Object.assign({}, base.moodle, initialSettingsPatch.moodle || {}),
        ui: Object.assign({}, base.ui, initialSettingsPatch.ui || {})
    }));
    const storage = createMockChromeStorage({
        [SettingsFacade.STORAGE_KEY]: merged
    });
    const sentTabMessages = [];
    const tabInfo = options.tab || { id: 101, url: 'https://apps.openedu.ru/learning/course/course-v1:Test/home' };
    const pingResponse = options.pingResponse !== undefined
        ? options.pingResponse
        : {
            platform: 'openedu',
            host: 'apps.openedu.ru',
            enabled: merged.platforms.openedu.enabled !== false,
            canShow: true,
            hidden: Boolean(options.tabHidden)
        };

    w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
    w.fetch = async () => ({
        ok: true,
        status: 200,
        redirected: false,
        json: async () => ({ ok: true, stats: { courses: 2, tests: 5, questions: 40, completions: 38 } })
    });
    w.chrome = {
        runtime: {
            id: 'moodush-test-id',
            lastError: null,
            getManifest: () => JSON.parse(fs.readFileSync(path.join(REPO, 'manifest.json'), 'utf8')),
            sendMessage(_msg, cb) { if (typeof cb === 'function') cb({ ok: true }); }
        },
        storage: { local: storage.local, onChanged: storage.onChanged },
        tabs: {
            query(_q, cb) { cb([tabInfo]); },
            sendMessage(tabId, msg, cb) {
                sentTabMessages.push({ tabId, msg });
                if (msg && msg.type === 'MOODUSH_PING_TAB') {
                    if (typeof cb === 'function') cb(pingResponse);
                    return;
                }
                if (msg && msg.type === 'MOODUSH_SHOW_STICK') {
                    if (typeof cb === 'function') cb({ ok: true });
                    return;
                }
                if (typeof cb === 'function') cb({ ok: true });
            }
        }
    };

    for (const rel of [
        'js/build_config.js',
        'js/core/settings_facade.js',
        'js/platform_settings.js',
        'js/telemetry.js',
        'js/openedu_rules_client.js',
        'js/ui/moodush_update_notice.js',
        'js/popup_new.js'
    ]) {
        w.eval(fs.readFileSync(path.join(REPO, rel), 'utf8'));
    }
    w.document.dispatchEvent(new w.Event('DOMContentLoaded', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 45));

    return {
        dom,
        w,
        storage,
        sentTabMessages,
        close() { dom.window.close(); }
    };
}

// =============================================================================
// 1. DESIGN.md, manifest guardrails, strict Buffer.equals parity
// =============================================================================
test('v3.4.0 #1: DESIGN.md exists, manifest is v3.5.4 without extra permissions, and Shadow CSS/JS/preview keep strict Buffer.equals parity', () => {
    const designMd = fs.readFileSync(path.join(REPO, 'DESIGN.md'), 'utf8');
    assert.match(designMd, /Всплывающее/i);
    assert.match(designMd, /Боковая панель/i);
    assert.match(designMd, /Alt\+S/i);
    assert.match(designMd, /\[BLANK 1\.\.4\]/i);
    assert.match(designMd, /96px/i);
    assert.match(designMd, /moodush\.capture\.v1/i);

    const manifest = JSON.parse(fs.readFileSync(path.join(REPO, 'manifest.json'), 'utf8'));
    assert.equal(manifest.version, '3.5.4', 'version matches v3.5.4 release');
    assert.deepEqual(manifest.permissions, ['storage', 'contextMenus', 'alarms'], 'zero new scary permissions');
    assert.deepEqual(manifest.host_permissions, ['<all_urls>'], 'MV3 captureVisibleTab requires <all_urls>');
    const openeduScriptEntry = manifest.content_scripts.find(
        (entry) => Array.isArray(entry.matches) && entry.matches.includes('https://*.openedu.ru/*') && entry.world !== 'MAIN'
    );
    assert.ok(openeduScriptEntry, 'OpenEdu content script entry exists');
    assert.ok(openeduScriptEntry.js.includes('js/ui/moodush_screenshot.js'), 'moodush_screenshot.js registered for OpenEdu');

    // Strict Buffer.equals parity (no trim, including final LF!) + zero-shift capturing CSS rules
    const cssBuf = fs.readFileSync(path.join(REPO, 'css/widgets/moodush_stick_shadow.css'));
    const cssText = cssBuf.toString('utf8');
    assert.match(cssText, /:host\(\[data-ui-host="root"\]\[data-ui-capturing="true"\]\)[\s\S]*display:\s*none\s*!important/i);
    const inlineBlockMatch = cssText.match(/:host\(\[data-ui-host="inline"\]\[data-ui-capturing="true"\]\)\s*\{([^}]*)\}/i);
    assert.ok(inlineBlockMatch, 'inline capturing CSS block exists');
    assert.match(inlineBlockMatch[1], /visibility:\s*hidden\s*!important/i);
    assert.match(inlineBlockMatch[1], /opacity:\s*0\s*!important/i);
    assert.doesNotMatch(inlineBlockMatch[1], /display:\s*none/i, 'inline capturing rule MUST NOT use display:none (zero layout shift!)');
    const jsBuf = fs.readFileSync(path.join(REPO, 'js/ui/moodush_stick_ui.js'));
    const embeddedCssBuf = Buffer.from(MoodushStickUI.DEFAULT_SHADOW_CSS, 'utf8');
    assert.equal(cssBuf.equals(embeddedCssBuf), true, 'css/widgets/moodush_stick_shadow.css === DEFAULT_SHADOW_CSS byte-for-byte');

    const previewHtml = fs.readFileSync(path.join(REPO, 'docs/stick-ui-preview.html'), 'utf8');
    const tag = '<script data-moodush-bundle="inline">';
    const start = previewHtml.indexOf(tag);
    const end = previewHtml.indexOf('</script>', start);
    assert.ok(start >= 0 && end > start);
    const embeddedJsBuf = Buffer.from(previewHtml.slice(start + tag.length, end), 'utf8');
    assert.equal(jsBuf.equals(embeddedJsBuf), true, 'js/ui/moodush_stick_ui.js === docs/stick-ui-preview.html byte-for-byte');
});

// =============================================================================
// 2. Settings contract & clean migration (settings_facade.js + platform_settings.js)
// =============================================================================
test('v3.4.0 #2: settings contract defaults, migration of legacy v3.3.1 profile, validation, and toPublicSettings preservation', () => {
    const defaults = SettingsFacade.createDefaultSettings();
    assert.equal(defaults.openedu.displayMode, 'sidebar');
    assert.equal(defaults.openedu.screenshotButtonEnabled, false);
    assert.equal(defaults.moodle.providerMode, 'auto');
    assert.equal(defaults.moodle.displayMode, 'popover');
    assert.equal(defaults.moodle.collectEnabled, true);
    assert.equal(defaults.moodle.screenshotButtonEnabled, false);

    // Migrate old v3.3.1 profile without losing existing preferences
    const oldProfile = {
        platforms: { openedu: { enabled: true }, moodle: { enabled: false } },
        backend: { openedu: { apiToken: 'OLD-SECRET', apiBaseUrl: 'https://syncshare.naloaty.me/api' } },
        openedu: { mode: 'assist', stickHotkey: 'Alt+KeyQ', autoCheckAnswers: true },
        moodle: { mode: 'autoInsert', wandHotkey: 'Alt+KeyW', nextButtonText: 'Далее' },
        ui: { theme: 'dark', lastTab: 'moodle' }
    };
    const migrated = SettingsFacade.normalizeSettings(oldProfile);
    assert.equal(migrated.backend.openedu.apiToken, 'OLD-SECRET');
    assert.equal(migrated.openedu.mode, 'assist');
    assert.equal(migrated.openedu.stickHotkey, 'Alt+KeyQ');
    assert.equal(migrated.openedu.displayMode, 'sidebar');
    assert.equal(migrated.openedu.screenshotButtonEnabled, false);
    assert.equal(migrated.moodle.mode, 'autoInsert');
    assert.equal(migrated.moodle.providerMode, 'auto');
    assert.equal(migrated.moodle.displayMode, 'popover');
    assert.equal(migrated.moodle.collectEnabled, true);
    assert.equal(migrated.moodle.screenshotButtonEnabled, false);
    assert.equal(migrated.ui.theme, 'dark');

    // Invalid values fall back safely; P2-1 strict opt-in (=== true) rejects truthy strings like "false" or 1!
    const sanitized = SettingsFacade.normalizeSettings({
        openedu: { displayMode: 'invalid-mode', screenshotButtonEnabled: 'false' },
        moodle: { providerMode: 'bogus', displayMode: 'bad', collectEnabled: false, screenshotButtonEnabled: 'false' }
    });
    assert.equal(sanitized.openedu.displayMode, 'sidebar');
    assert.equal(sanitized.openedu.screenshotButtonEnabled, false, 'string "false" must normalize strictly to false');
    assert.equal(sanitized.moodle.providerMode, 'auto');
    assert.equal(sanitized.moodle.displayMode, 'popover');
    assert.equal(sanitized.moodle.collectEnabled, true);
    assert.equal(sanitized.moodle.screenshotButtonEnabled, false, 'string "false" must normalize strictly to false on Moodle');

    // Public snapshot strips apiToken but preserves all v3.4.0 UI fields
    const pub = SettingsFacade.toPublicSettings(Object.assign({}, oldProfile, {
        openedu: { displayMode: 'popover', screenshotButtonEnabled: true },
        moodle: { providerMode: 'moodush', displayMode: 'sidebar', collectEnabled: false, screenshotButtonEnabled: true }
    }));
    assert.equal(Object.prototype.hasOwnProperty.call(pub.backend.openedu, 'apiToken'), false);
    assert.equal(pub.openedu.displayMode, 'popover');
    assert.equal(pub.openedu.screenshotButtonEnabled, true);
    assert.equal(pub.moodle.providerMode, 'moodush');
    assert.equal(pub.moodle.displayMode, 'sidebar');
    assert.equal(pub.moodle.collectEnabled, true);
    assert.equal(pub.moodle.screenshotButtonEnabled, true);

    // Standalone fallback in platform_settings.js (isolated sandbox without MoodushSettingsFacade)
    const sandbox = { globalThis: {} };
    sandbox.globalThis = sandbox;
    vm.runInNewContext(fs.readFileSync(path.join(REPO, 'js/platform_settings.js'), 'utf8'), sandbox);
    const fb = sandbox.ParamExtSettings.normalizeSettings({
        openedu: { displayMode: 'popover', screenshotButtonEnabled: 'false' },
        moodle: { providerMode: 'syncshare', displayMode: 'sidebar', collectEnabled: false, screenshotButtonEnabled: true }
    });
    assert.equal(fb.openedu.displayMode, 'popover');
    assert.equal(fb.openedu.screenshotButtonEnabled, false, 'platform_settings fallback enforces strict === true');
    assert.equal(fb.moodle.providerMode, 'syncshare');
    assert.equal(fb.moodle.displayMode, 'sidebar');
    assert.equal(fb.moodle.collectEnabled, true);
    assert.equal(fb.moodle.screenshotButtonEnabled, true);
});

// =============================================================================
// 3. Popup v3.4.0: zero duplicate platforms, dedicated OpenEdu/Moodle subscreens
// =============================================================================
test('v3.4.0 #3: Popup removes duplicate platforms, isolates OpenEdu & Moodle subscreens, and persists all new controls', async () => {
    const p = await mountPopupHarness();
    try {
        const doc = p.w.document;
        // Main screen visible, zero duplicate inline tabs
        assert.equal(doc.getElementById('appScreen').classList.contains('hidden'), false);
        assert.equal(doc.getElementById('platformTabs'), null, 'no duplicate inline platform tabs');
        assert.equal(doc.getElementById('openeduScreen').classList.contains('hidden'), true);
        assert.equal(doc.getElementById('moodleScreen').classList.contains('hidden'), true);

        const rows = Array.from(doc.querySelectorAll('#platformList .platform-row'));
        assert.deepEqual(rows.map((r) => r.getAttribute('data-platform')), ['openedu', 'moodle', 'stepik']);
        assert.equal(doc.getElementById('openBadgeOpenedu').classList.contains('hidden'), false);
        assert.equal(doc.getElementById('openeduSummary').textContent.trim(), 'Палочка · Боковая панель');
        assert.equal(doc.getElementById('moodleSummary').textContent.trim(), 'Авто (MooDuSh + SyncShare)');

        // Independent toggle does NOT navigate away from main screen
        doc.getElementById('toggleOpenedu').click();
        await new Promise((r) => setTimeout(r, 25));
        assert.equal(doc.getElementById('appScreen').classList.contains('hidden'), false);
        assert.equal(p.storage.store[SettingsFacade.STORAGE_KEY].platforms.openedu.enabled, false);

        // Gear button opens ← OpenEdu screen; settings remain editable while disabled!
        doc.getElementById('openeduGearBtn').click();
        await new Promise((r) => setTimeout(r, 25));
        assert.equal(doc.getElementById('openeduScreen').classList.contains('hidden'), false);
        assert.equal(doc.getElementById('appScreen').classList.contains('hidden'), true);
        assert.equal(doc.getElementById('openeduDisabledBadge').classList.contains('hidden'), false);

        // Switch OpenEdu to Popover + enable Screenshot button
        doc.getElementById('openeduDisplayPopover').click();
        await new Promise((r) => setTimeout(r, 25));
        assert.equal(doc.getElementById('openeduDisplayPopover').getAttribute('aria-checked'), 'true');
        assert.equal(doc.getElementById('openeduDisplayModeHint').textContent.trim(), 'Только иконка и выпадающее меню у вопроса');
        assert.equal(p.storage.store[SettingsFacade.STORAGE_KEY].openedu.displayMode, 'popover');

        doc.getElementById('openeduScreenshotToggle').click();
        await new Promise((r) => setTimeout(r, 25));
        assert.equal(doc.getElementById('openeduScreenshotToggle').getAttribute('aria-checked'), 'true');
        assert.equal(p.storage.store[SettingsFacade.STORAGE_KEY].openedu.screenshotButtonEnabled, true);

        // Return to main -> OpenEdu summary reflects "Палочка · Всплывающее"
        doc.getElementById('openeduBackBtn').click();
        assert.equal(doc.getElementById('appScreen').classList.contains('hidden'), false);
        assert.equal(doc.getElementById('openeduSummary').textContent.trim(), 'Палочка · Всплывающее');

        // Click left row of Moodle -> opens ← Moodle subscreen
        doc.getElementById('openMoodleBtn').click();
        await new Promise((r) => setTimeout(r, 25));
        assert.equal(doc.getElementById('moodleScreen').classList.contains('hidden'), false);
        assert.equal(doc.getElementById('moodleProviderMode').value, 'auto');
        assert.equal(doc.getElementById('moodleDisplayPopover').getAttribute('aria-checked'), 'true');
        assert.equal(doc.getElementById('moodleCollectToggle'), null);
        assert.equal(doc.getElementById('moodleScreenshotToggle').getAttribute('aria-checked'), 'false');

        // Switch Moodle provider to "moodush" + displayMode "sidebar" + collect off + screenshot on
        doc.getElementById('moodleProviderMode').value = 'moodush';
        doc.getElementById('moodleProviderMode').dispatchEvent(new p.w.Event('change', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 20));
        doc.getElementById('moodleDisplaySidebar').click();
        await new Promise((r) => setTimeout(r, 20));
        await new Promise((r) => setTimeout(r, 20));
        doc.getElementById('moodleScreenshotToggle').click();
        await new Promise((r) => setTimeout(r, 25));

        const savedMoodle = p.storage.store[SettingsFacade.STORAGE_KEY].moodle;
        assert.equal(savedMoodle.providerMode, 'moodush');
        assert.equal(savedMoodle.displayMode, 'sidebar');
        assert.equal(savedMoodle.collectEnabled, true);
        assert.equal(savedMoodle.screenshotButtonEnabled, true);

        // Switching provider to syncshare disables Moodle MooDuSh displayMode radio
        doc.getElementById('moodleProviderMode').value = 'syncshare';
        doc.getElementById('moodleProviderMode').dispatchEvent(new p.w.Event('change', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 20));
        assert.equal(doc.getElementById('moodleDisplayPopover').disabled, true);
        assert.equal(doc.getElementById('moodleDisplaySidebar').disabled, true);

        doc.getElementById('moodleBackBtn').click();
        assert.equal(doc.getElementById('moodleSummary').textContent.trim(), 'Только SyncShare');
    } finally {
        p.close();
    }
});

// =============================================================================
// 4. Unified Widget: displayMode 'popover' (no sidebar) vs 'sidebar' (focusQuestion scroll + filter reset + 1.6s highlight)
// =============================================================================
test('v3.4.0 #4a: displayMode="popover" mounts ZERO panel/toggle/cards/cameras in DOM, opens popover locally, Alt+S stealth, and clean popover<->sidebar transitions', () => {
    const dom = new JSDOM('<!doctype html><body><div id="a1">Q1</div><div id="a2">Q2</div></body>', {
        url: 'https://courses.openedu.ru/xblock/test'
    });
    const w = dom.window;
    w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

    let openPanelCallbackCalls = 0;
    const ui = MoodushStickUI.createMoodushStickUI({
        document: w.document,
        displayMode: 'popover',
        screenshotButtonEnabled: true,
        inlineOnly: false,
        initialOpen: true,
        onInlineTriggerOpen: () => { openPanelCallbackCalls += 1; }
    });

    try {
        ui.setQuestions([
            { id: 'q1', number: 1, prompt: 'Первый вопрос', answers: [{ id: 'a1', text: 'Верный 1', source: 'verified', count: 5 }] },
            { id: 'q2', number: 2, prompt: 'Второй вопрос', answers: [] }
        ]);
        const sr = ui.getShadowRoot();
        const popover = sr.querySelector('[data-testid="portal-popover"]');

        assert.equal(ui.getDisplayMode(), 'popover');
        // P2-2: ZERO .ms-panel, .ms-toggle, .ms-card, or hidden screenshot buttons in DOM while popover is closed!
        assert.equal(sr.querySelector('[data-testid="stick-panel"]'), null, 'NO .ms-panel mounted in popover mode');
        assert.equal(sr.querySelector('[data-testid="stick-toggle"]'), null, 'NO .ms-toggle mounted in popover mode');
        assert.equal(sr.querySelectorAll('.ms-card').length, 0, 'NO hidden sidebar cards in popover mode');
        assert.equal(sr.querySelectorAll('[data-testid="screenshot-question-btn"]').length, 0, 'NO hidden camera buttons before opening popover');

        // Calling openPanel/togglePanel in popover mode must keep panel unmounted
        ui.openPanel();
        ui.togglePanel(true);
        assert.equal(sr.querySelector('[data-testid="stick-panel"]'), null);
        assert.equal(ui.getState().isOpen, false);

        // Clicking inline trigger opens popover locally
        const trigger = ui.mountInlineTrigger(w.document.getElementById('a1'), 'q1');
        assert.equal(trigger.button.getAttribute('data-hidden'), 'false');
        trigger.button.click();
        assert.equal(openPanelCallbackCalls, 0);
        assert.equal(popover.getAttribute('data-open'), 'true');
        assert.equal(trigger.button.getAttribute('aria-expanded'), 'true');
        assert.equal(ui.getState().openPopoverQuestionId, 'q1');
        assert.equal(sr.querySelectorAll('[data-testid="screenshot-question-btn"]').length, 1, 'popover mounts 1 camera button when open');

        // P1-5: Switching popover -> sidebar while popover is open IMMEDIATELY closes popover & resets aria-expanded!
        ui.setDisplayMode('sidebar');
        assert.equal(popover.getAttribute('data-open'), 'false', 'switching to sidebar closes open popover');
        assert.equal(ui.getState().openPopoverQuestionId, null);
        assert.equal(trigger.button.getAttribute('aria-expanded'), 'false', 'aria-expanded reset on mode switch');
        assert.ok(sr.querySelector('[data-testid="stick-panel"]'), 'sidebar lazily mounts .ms-panel');
        assert.ok(sr.querySelector('[data-testid="stick-toggle"]'), 'sidebar lazily mounts .ms-toggle');

        // P1-5: In sidebar mode, clicking inline trigger opens & focuses sidebar and NEVER opens popover!
        trigger.button.click();
        assert.equal(ui.getState().isOpen, true);
        assert.equal(popover.getAttribute('data-open'), 'false', 'sidebar click MUST NEVER open popover');
        assert.equal(ui.isPopoverOpen(), false);

        // Switching back sidebar -> popover cleanly unmounts .ms-panel / .ms-toggle / cards!
        ui.setDisplayMode('popover');
        assert.equal(sr.querySelector('[data-testid="stick-panel"]'), null, 'switching back to popover unmounts .ms-panel');
        assert.equal(sr.querySelector('[data-testid="stick-toggle"]'), null, 'switching back to popover unmounts .ms-toggle');
        assert.equal(sr.querySelectorAll('.ms-card').length, 0);

        // Escape & Alt+S stealth cycle in popover mode
        trigger.button.click();
        assert.equal(popover.getAttribute('data-open'), 'true');
        w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        assert.equal(popover.getAttribute('data-open'), 'false');

        trigger.button.click();
        ui.setHidden(true);
        assert.equal(trigger.button.getAttribute('data-hidden'), 'true');
        assert.equal(popover.getAttribute('data-open'), 'false');
        ui.setHidden(false);
        assert.equal(trigger.button.getAttribute('data-hidden'), 'false');
        assert.equal(sr.querySelector('[data-testid="stick-panel"]'), null, 'restoring stealth in popover mode never mounts sidebar');
    } finally {
        ui.destroy();
        dom.window.close();
    }
});

test('v3.4.0 #4b: displayMode="sidebar" click on inline ✨ opens panel, resets blocking filter/search, scrolls .ms-body to upper third, and highlights card', () => {
    const dom = new JSDOM('<!doctype html><body><div id="a1">Q1</div><div id="a8">Q8</div></body>', {
        url: 'https://apps.openedu.ru/course/test'
    });
    const w = dom.window;
    w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

    const ui = MoodushStickUI.createMoodushStickUI({
        document: w.document,
        displayMode: 'sidebar',
        initialOpen: false
    });

    try {
        const qs = Array.from({ length: 10 }, (_, idx) => ({
            id: `q-${idx + 1}`,
            number: idx + 1,
            prompt: `Вопрос номер ${idx + 1}`,
            answers: idx === 7
                ? [{ id: 'a-8', text: 'Нужный ответ 8', source: 'verified', count: 4 }]
                : []
        }));
        ui.setQuestions(qs);
        const sr = ui.getShadowRoot();
        const bodyEl = sr.querySelector('[data-testid="stick-body"]');
        const scrollCalls = [];
        bodyEl.scrollTo = (opts) => {
            scrollCalls.push(opts);
            bodyEl.scrollTop = opts.top;
        };
        bodyEl.getBoundingClientRect = () => ({ top: 100, height: 400, bottom: 500, left: 0, width: 336 });
        const card8 = sr.querySelector('.ms-card[data-question-id="q-8"]');
        card8.getBoundingClientRect = () => ({ top: 920, height: 80, bottom: 1000, left: 0, width: 336 });

        // Activate a filter that hides q-8 (q-8 has an answer, filter='missing' hides it!) + search query
        ui.setFilter('missing');
        ui.setSearch('несуществующий');
        assert.equal(card8.getAttribute('data-filtered-out'), 'true', 'q-8 initially hidden by filter+search');

        const trigger8 = ui.mountInlineTrigger(w.document.getElementById('a8'), 'q-8');
        trigger8.button.click();

        assert.equal(ui.getState().isOpen, true, 'sidebar opens');
        assert.equal(card8.getAttribute('data-filtered-out'), 'false', 'blocking filter & search automatically reset');
        assert.equal(sr.querySelector('[data-testid="search-input"]').value, '', 'search cleared');
        assert.ok(scrollCalls.length >= 1, '.ms-body.scrollTo called');
        // offsetInBody = (920 - 100) + 0 = 820; upperThird = Math.round(400 * 0.28) = 112 -> target = 708
        assert.equal(scrollCalls[0].top, 708);
        assert.equal(scrollCalls[0].behavior, 'smooth');
        assert.equal(card8.classList.contains('ms-question-focused'), true, 'focused card highlighted');
    } finally {
        ui.destroy();
        dom.window.close();
    }
});

// =============================================================================
// 5. Bidirectional scroll across tall auto-resized apps.openedu.ru iframe (96px top offset)
// =============================================================================
test('v3.4.0 #5: Sidebar -> Question scroll in tall apps.openedu.ru iframe scrolls real scrollable ancestor to iframeRect.top + offsetTopInFrame - 96', async () => {
    const topHtml = `<!doctype html><html><body>
        <div id="scroll-shell" style="overflow-y:auto;height:800px;">
            <iframe id="unit-frame" src="https://courses.openedu.ru/xblock/unit"></iframe>
        </div>
    </body></html>`;
    const topDom = new JSDOM(topHtml, { url: 'https://apps.openedu.ru/learning/course/course-v1:Test/home', runScripts: 'outside-only' });
    const tw = topDom.window;
    const storage = createMockChromeStorage({
        [SettingsFacade.STORAGE_KEY]: SettingsFacade.normalizeSettings({
            onboarding: { privacyAccepted: true, completed: true },
            backend: { openedu: { apiToken: 'TOK-SCROLL' } }
        })
    });
    tw.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
    tw.chrome = {
        runtime: { id: 'ext', lastError: null, getManifest: () => ({ version: '3.5.4' }), onMessage: { addListener() {} }, sendMessage(_m, cb) { cb?.({ ok: true, status: 200, json: {} }); } },
        storage: { local: storage.local, onChanged: storage.onChanged }
    };

    const shell = tw.document.getElementById('scroll-shell');
    const iframe = tw.document.getElementById('unit-frame');
    Object.defineProperty(shell, 'scrollHeight', { value: 6000, configurable: true });
    Object.defineProperty(shell, 'clientHeight', { value: 800, configurable: true });
    shell.scrollTop = 100;
    shell.getBoundingClientRect = () => ({ top: 0, left: 0, width: 1200, height: 800 });
    const shellScrollCalls = [];
    shell.scrollTo = (opts) => {
        shellScrollCalls.push(opts);
        shell.scrollTop = opts.top;
    };
    iframe.getBoundingClientRect = () => ({ top: 120, left: 0, width: 1100, height: 5500 });
    let iframeScrollIntoViewCalls = 0;
    iframe.scrollIntoView = () => { iframeScrollIntoViewCalls += 1; };

    // Wire fake child contentWindow that responds with offsetTopInFrame = 1850
    const childWin = {
        postMessage(msg) {
            if (msg && msg.type === 'PARAMEXT_OPENEDU_SCROLL_QUESTION') {
                setTimeout(() => {
                    tw.dispatchEvent(new tw.MessageEvent('message', { origin: 'https://courses.openedu.ru',
                        source: childWin,
                        data: {
                            type: 'paramext-openedu-scroll-result',
                            requestId: msg.requestId,
                            frameId: 'frame-courses-1',
                            ok: true,
                            found: true,
                            offsetTopInFrame: 1850,
                            targetHeight: 220
                        }
                    }));
                }, 5);
            }
        }
    };
    Object.defineProperty(iframe, 'contentWindow', { value: childWin, configurable: true });

    for (const rel of [
        'js/build_config.js',
        'js/core/settings_facade.js',
        'js/platform_settings.js',
        'js/openedu_shared.js',
        'js/openedu_parser.js',
        'js/ui/moodush_screenshot.js',
        'js/ui/moodush_stick_ui.js',
        'js/openedu_content.js'
    ]) {
        tw.eval(fs.readFileSync(path.join(REPO, rel), 'utf8'));
    }
    await new Promise((r) => setTimeout(r, 40));

    try {
        // Sync iframe question #12 into top frame
        tw.dispatchEvent(new tw.MessageEvent('message', { origin: 'https://courses.openedu.ru',
            source: childWin,
            data: {
                type: 'PARAMEXT_OPENEDU_QUESTIONS_SYNC',
                frameId: 'frame-courses-1',
                questions: [{
                    questionKey: 'q2_iframe_q12',
                    frameId: 'frame-courses-1',
                    domId: 'problem_q12',
                    prompt: 'Двенадцатый вопрос глубоко внутри iframe',
                    fromIframe: true,
                    options: [{ answerKey: 'a1', answerText: 'Ответ 12', inputType: 'radio' }]
                }],
                stats: {
                    q2_iframe_q12: { verifiedAnswers: [{ answerKey: 'a1', answerText: 'Ответ 12', count: 3 }], fallbackAnswers: [], incorrectAnswers: [] }
                }
            }
        }));
        await new Promise((r) => setTimeout(r, 25));

        const host = tw.document.querySelector(hostSelector(tw.document, 'root'));
        const sr = stickShadow(host);
        const jumpBtn = sr.querySelector('[data-testid="jump-question-btn"]');
        assert.ok(jumpBtn, 'jump button rendered for iframe question');
        jumpBtn.click();
        await new Promise((r) => setTimeout(r, 40));

        assert.equal(iframeScrollIntoViewCalls, 0, 'must NOT blindly call iframe.scrollIntoView() to Q1');
        assert.equal(shellScrollCalls.length, 1, 'real scrollable ancestor scrolled once');
        // currentTop(100) + (iframeRect.top(120) + offsetTopInFrame(1850) - containerRect.top(0)) - 96 = 1974
        assert.equal(shellScrollCalls[0].top, 1974);
        assert.equal(shellScrollCalls[0].behavior, 'smooth');

        // Also test reverse direction: iframe sends PARAMEXT_OPENEDU_OPEN_PANEL -> opens sidebar & focuses q2_iframe_q12!
        const card = sr.querySelector('.ms-card[data-question-id="q2_iframe_q12"]');
        assert.equal(card.classList.contains('ms-question-focused'), false);
        tw.dispatchEvent(new tw.MessageEvent('message', { origin: 'https://courses.openedu.ru',
            source: childWin,
            data: {
                type: 'PARAMEXT_OPENEDU_OPEN_PANEL',
                frameId: 'frame-courses-1',
                questionId: 'q2_iframe_q12',
                questionKey: 'q2_iframe_q12'
            }
        }));
        await new Promise((r) => setTimeout(r, 25));
        assert.equal(sr.querySelector('[data-testid="stick-panel"]').getAttribute('data-open'), 'true');
        assert.equal(card.classList.contains('ms-question-focused'), true, 'iframe ✨ click highlights card in parent sidebar');
    } finally {
        topDom.window.close();
    }
});

// =============================================================================
// 6. Compound Inline Blanks Visual Grouping ([BLANK 1..4] -> 1 card + 1 inline ✨ 4 + group Undo + 100% unchanged V2 keys)
// =============================================================================
test('v3.4.0 #6: Compound inline blanks [BLANK 1..4] collapse into 1 card + 1 header ✨ 4 icon, keep V2 keys unchanged, and support single-slot & group apply/Undo', async () => {
    const pageHtml = `<!doctype html><html><body>
        <div class="vert" data-usage-id="block-v1:URFU+PM+2026+type@vertical+block@vert1">
            <div class="problems-wrapper" data-problem-id="prob-blanks-1">
                <div class="problem">
                    <p>Выберите верные варианты из выпадающего списка</p>
                    <div class="inline-optionresponse-text-wrap">
                        <p id="sentence-p">В данном контексте
                            <span class="wrapper-problem-response"><select id="sel_1" name="input_1"><option value="">Выберите...</option><option value="o1">фреймворк</option><option value="o2">процесс</option></select></span> — это
                            <span class="wrapper-problem-response"><select id="sel_2" name="input_2"><option value="">Выберите...</option><option value="o1">серия</option><option value="o2">схема</option></select></span> гибких ориентиров, а
                            <span class="wrapper-problem-response"><select id="sel_3" name="input_3"><option value="">Выберите...</option><option value="o1">процесс</option><option value="o2">фреймворк</option></select></span> проекта — более жесткая и негибкая
                            <span class="wrapper-problem-response"><select id="sel_4" name="input_4"><option value="">Выберите...</option><option value="o1">схема</option><option value="o2">серия</option></select></span>.
                        </p>
                    </div>
                </div>
            </div>
            <div class="problems-wrapper" data-problem-id="prob-radio-2">
                <div class="problem">
                    <p>Отдельный обычный вопрос</p>
                    <fieldset class="choicegroup">
                        <label><input type="radio" name="r1" value="a"> Да</label>
                        <label><input type="radio" name="r1" value="b"> Нет</label>
                    </fieldset>
                </div>
            </div>
        </div>
    </body></html>`;

    const dom = new JSDOM(pageHtml, { url: 'https://courses.openedu.ru/courses/course-v1:URFU+PM+2026/xblock/block-v1:URFU+PM+2026+type@vertical+block@vert1/handler/xmodule_handler/problem_check', runScripts: 'outside-only' });
    const w = dom.window;
    w.ParamExtOpeneduCourseApi = {
        extractBlockId: () => 'block-v1:URFU+PM+2026+type@vertical+block@vert1',
        findCourseId: () => 'course-v1:URFU+PM+2026',
        mergeCourseMaps: (_prev, next) => next || [],
        discoverCurrentCourse: async () => ({
            courseId: 'course-v1:URFU+PM+2026',
            verticals: [{
                courseId: 'course-v1:URFU+PM+2026',
                courseTitle: 'PM',
                chapterId: 'ch1',
                chapterTitle: 'Chapter 1',
                sequentialId: 'seq1',
                sequentialTitle: 'Seq 1',
                verticalId: 'block-v1:URFU+PM+2026+type@vertical+block@vert1',
                verticalTitle: 'Unit 1'
            }]
        })
    };
    const storage = createMockChromeStorage({
        [SettingsFacade.STORAGE_KEY]: SettingsFacade.normalizeSettings({
            onboarding: { privacyAccepted: true, completed: true },
            backend: { openedu: { apiToken: 'TOK-BLANKS', apiBaseUrl: 'https://syncshare.naloaty.me/api' } }
        })
    });

    const capturedQueryPayloads = [];
    w.HTMLElement.prototype.getBoundingClientRect = () => ({ width: 800, height: 30, top: 0, left: 0, right: 800, bottom: 30 });
    w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
    w.chrome = {
        runtime: {
            id: 'ext',
            lastError: null,
            getManifest: () => ({ version: '3.5.4' }),
            onMessage: { addListener() {} },
            sendMessage(msg, cb) {
                if (msg && msg.type === 'PARAMEXT_HTTP' && msg.request?.url?.includes('/v2/openedu/solutions/query')) {
                    const body = JSON.parse(msg.request.body || '{}');
                    capturedQueryPayloads.push(body);
                    const expectedAnswers = ['фреймворк', 'серия', 'процесс', 'схема', 'Да'];
                    const statsByQuestion = {};
                    (body.questions || []).forEach((q, idx) => {
                        const ansText = expectedAnswers[idx] || (q.answers?.[0] || 'Да');
                        statsByQuestion[q.questionKey] = {
                            completedCount: 1,
                            verifiedAnswers: [{ answerKey: '', answerText: ansText, count: 1 }],
                            fallbackAnswers: [],
                            incorrectAnswers: []
                        };
                    });
                    cb({ ok: true, status: 200, json: { ok: true, statsByQuestion } });
                    return;
                }
                cb?.({ ok: true, status: 200, json: { ok: true } });
            }
        },
        storage: { local: storage.local, onChanged: storage.onChanged }
    };

    for (const rel of [
        'js/build_config.js',
        'js/core/settings_facade.js',
        'js/platform_settings.js',
        'js/openedu_shared.js',
        'js/openedu_parser.js',
        'js/ui/moodush_screenshot.js',
        'js/ui/moodush_stick_ui.js',
        'js/openedu_content.js'
    ]) {
        w.eval(fs.readFileSync(path.join(REPO, rel), 'utf8'));
    }
    await new Promise((r) => setTimeout(r, 120));

    try {
        // 1. V2 API query MUST still send all 5 raw questions with untouched [ANSWER k]/[BLANK k] prompts & V2 keys!
        assert.ok(capturedQueryPayloads.length >= 1, 'V2 query sent');
        const queriedQuestions = capturedQueryPayloads[0].questions || [];
        assert.equal(queriedQuestions.length, 5, 'all 4 blank sub-questions + 1 radio question sent intact to V2 API');
        assert.match(queriedQuestions[0].prompt, /\[ANSWER 1\].*\[BLANK 2\].*\[BLANK 3\].*\[BLANK 4\]/);
        assert.match(queriedQuestions[1].prompt, /\[BLANK 1\].*\[ANSWER 2\].*\[BLANK 3\].*\[BLANK 4\]/);
        assert.ok(queriedQuestions.every((q) => /^q2_/.test(q.questionKey)), 'all V2 q2_ questionKeys unchanged');

        // 2. Visual UI collapses the 4 blanks into ONE card + 1 radio card = 2 cards total!
        const rootHost = w.document.querySelector(hostSelector(w.document, 'root'));
        const sr = stickShadow(rootHost);
        const cards = Array.from(sr.querySelectorAll('.ms-card'));
        assert.equal(cards.length, 2, '4 inline blanks + 1 radio render as 2 visual cards (not 5!)');
        assert.equal(sr.querySelector('[data-testid="header-count"]').textContent.trim(), '2/2');

        const groupedCard = cards[0];
        assert.equal(groupedCard.getAttribute('data-grouped-blanks'), 'true');
        assert.equal(
            groupedCard.querySelector('.ms-card__prompt').textContent.trim(),
            'В данном контексте [1] — это [2] гибких ориентиров, а [3] проекта — более жесткая и негибкая [4].'
        );
        const badges = Array.from(groupedCard.querySelectorAll('[data-testid="slot-badge"]')).map((el) => el.textContent.trim());
        assert.deepEqual(badges, ['[1]', '[2]', '[3]', '[4]']);
        const groupApplyBtn = groupedCard.querySelector('[data-testid="card-apply-question-btn"]');
        assert.equal(groupApplyBtn.textContent.trim(), 'Все верные (4)');

        // 3. On the page DOM: ONE inline trigger ✨ 4 on the instruction paragraph, ZERO pills inside #sentence-p!
        const prob1 = w.document.querySelector('[data-problem-id="prob-blanks-1"]');
        const sentenceP = w.document.getElementById('sentence-p');
        assert.equal(sentenceP.querySelectorAll(hostSelector(sentenceP, 'inline')).length, 0, 'ZERO pills inside sentence breaking text flow!');
        const prob1Triggers = prob1.querySelectorAll(hostSelector(prob1, 'inline'));
        assert.equal(prob1Triggers.length, 1, 'exactly ONE inline trigger for the 4-blank problem');
        const pillBtn = stickShadow(prob1Triggers[0]).querySelector('[data-testid="inline-trigger"]');
        assert.equal(pillBtn.querySelector('.ms-inline-trigger__count').textContent.trim(), '4', 'single inline pill shows count 4');

        // 4. Clicking individual slot [2] applies ONLY sel_2, and Undo restores it cleanly
        const slotButtons = Array.from(groupedCard.querySelectorAll('[data-testid="apply-answer-btn"]'));
        slotButtons[1].click();
        await new Promise((r) => setTimeout(r, 30));
        assert.equal(w.document.getElementById('sel_2').value, 'o1');
        assert.equal(w.document.getElementById('sel_1').value, '');
        const undoBtn = groupedCard.querySelector('[data-testid="undo-question-btn"]');
        assert.notEqual(undoBtn.style.display, 'none', 'real Undo appears after slot apply');
        undoBtn.click();
        await new Promise((r) => setTimeout(r, 30));
        assert.equal(w.document.getElementById('sel_2').value, '', 'Undo restored slot [2] to empty');

        // 5. Clicking "Все верные (4)" applies ALL 4 selects, and group Undo restores ALL 4 back to empty!
        groupApplyBtn.click();
        await new Promise((r) => setTimeout(r, 40));
        assert.equal(w.document.getElementById('sel_1').value, 'o1');
        assert.equal(w.document.getElementById('sel_2').value, 'o1');
        assert.equal(w.document.getElementById('sel_3').value, 'o1');
        assert.equal(w.document.getElementById('sel_4').value, 'o1');

        const groupUndoBtn = groupedCard.querySelector('[data-testid="undo-question-btn"]');
        assert.notEqual(groupUndoBtn.style.display, 'none', 'group Undo visible');
        groupUndoBtn.click();
        await new Promise((r) => setTimeout(r, 40));
        assert.equal(w.document.getElementById('sel_1').value, '');
        assert.equal(w.document.getElementById('sel_2').value, '');
        assert.equal(w.document.getElementById('sel_3').value, '');
        assert.equal(w.document.getElementById('sel_4').value, '');
    } finally {
        dom.window.close();
    }
});

// =============================================================================
// 7. Opt-in Question Screenshot (MoodushScreenshot + background_worker.js + MoodushStickUI)
// =============================================================================
test('v3.4.0 #7a: MoodushStickUI renders 0 screenshot buttons when disabled, and shows 📷 button with honest success/error when opted in', async () => {
    const dom = new JSDOM('<!doctype html><body><div id="a1">Q1</div></body>', { url: 'https://apps.openedu.ru/test' });
    const w = dom.window;
    w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

    let nextOutcome = { ok: true, message: 'Скриншот скопирован' };
    const calls = [];
    const ui = MoodushStickUI.createMoodushStickUI({
        document: w.document,
        initialOpen: true,
        screenshotButtonEnabled: false,
        onScreenshotQuestion: async (payload) => {
            calls.push(payload.questionId);
            return nextOutcome;
        }
    });

    try {
        ui.setQuestions([
            { id: 'q-manual', number: 1, prompt: 'Вопрос без ответа', answers: [] }
        ]);
        const sr = ui.getShadowRoot();
        ui.mountInlineTrigger(w.document.getElementById('a1'), 'q-manual');
        ui.openPopover('q-manual', w.document.getElementById('a1'));

        // Default false -> ZERO screenshot buttons in DOM (exam-clean!)
        assert.equal(sr.querySelectorAll('[data-testid="screenshot-question-btn"]').length, 0);

        // Enable opt-in -> renders in both card header and popover header
        ui.setScreenshotButtonEnabled(true);
        const shotBtns = sr.querySelectorAll('[data-testid="screenshot-question-btn"]');
        assert.equal(shotBtns.length, 2, '1 in sidebar card + 1 in popover header');

        // Success path
        shotBtns[0].click();
        await new Promise((r) => setTimeout(r, 20));
        assert.deepEqual(calls, ['q-manual']);
        assert.equal(sr.querySelector('[data-testid="apply-all-status"]').textContent, 'Скриншот скопирован');
        assert.equal(sr.querySelector('[data-testid="apply-all-status"]').getAttribute('data-status'), 'ok');

        // Clipboard denied path -> honest error (NO fake success!)
        nextOutcome = { ok: false, reason: 'clipboard_denied', message: 'Не удалось скопировать в буфер' };
        shotBtns[1].click();
        await new Promise((r) => setTimeout(r, 20));
        assert.equal(sr.querySelector('[data-testid="popover-status"]').textContent, 'Не удалось скопировать в буфер');
        assert.equal(sr.querySelector('[data-testid="popover-status"]').getAttribute('data-tone'), 'error');

        // Disabling removes all buttons cleanly
        ui.setScreenshotButtonEnabled(false);
        assert.equal(sr.querySelectorAll('[data-testid="screenshot-question-btn"]').length, 0);
    } finally {
        ui.destroy();
        dom.window.close();
    }
});

test('v3.4.0 #7b: MoodushScreenshot hides UI during capture, restores in finally, crops with DPR+8px padding, and fails honestly on clipboard denial', async () => {
    // Pure crop math verification (2x Retina DPR + 8px padding + viewport clamping)
    const crop = MoodushScreenshot.computeCropRect(
        { left: 4, top: 100, width: 300, height: 200 },
        { width: 1000, height: 800 },
        2,
        { width: 2000, height: 1600 },
        8
    );
    // left: max(0, 4-8)=0 -> sx=0; top: 100-8=92 -> sy=184; right: 304+8=312 -> ex=624; bottom: 300+8=308 -> ey=616
    assert.equal(crop.sx, 0);
    assert.equal(crop.sy, 184);
    assert.equal(crop.sw, 624);
    assert.equal(crop.sh, 432);

    const dom = new JSDOM(`<!doctype html><body>
        <div id="q-block">Question content</div>
        <div ${MoodushStickUI.HOST_ATTRIBUTE}="root" style="visibility:visible"></div>
        <span ${MoodushStickUI.HOST_ATTRIBUTE}="inline"></span>
    </body>`, { url: 'https://apps.openedu.ru/test' });
    const w = dom.window;
    Object.defineProperty(w, 'innerWidth', { value: 1000, configurable: true });
    Object.defineProperty(w, 'innerHeight', { value: 800, configurable: true });
    Object.defineProperty(w, 'devicePixelRatio', { value: 2, configurable: true });

    const qBlock = w.document.getElementById('q-block');
    qBlock.getBoundingClientRect = () => ({ left: 50, top: 100, width: 400, height: 180, right: 450, bottom: 280 });

    const rootHost = w.document.querySelector(hostSelector(w.document, 'root'));
    const inlineHost = w.document.querySelector(hostSelector(w.document, 'inline'));

    // Stub canvas 2d + toBlob + ClipboardItem + navigator.clipboard
    const drawCalls = [];
    const origCreate = w.document.createElement.bind(w.document);
    w.document.createElement = (tag) => {
        const el = origCreate(tag);
        if (String(tag).toLowerCase() === 'canvas') {
            el.getContext = () => ({
                drawImage(...args) { drawCalls.push(args); }
            });
            el.toBlob = (cb) => cb({ type: 'image/png', size: 1234 });
        }
        return el;
    };

    const writtenItems = [];
    w.ClipboardItem = class MockClipboardItem {
        constructor(data) { this.data = data; }
    };
    Object.defineProperty(w.navigator, 'clipboard', {
        configurable: true,
        value: {
            write: async (items) => { writtenItems.push(...items); }
        }
    });

    let capturingAttrDuringCapture = null;
    const resOk = await MoodushScreenshot.captureQuestionScreenshot({
        targetElement: qBlock,
        document: w.document,
        window: w,
        loadImageFn: async () => ({ naturalWidth: 2000, naturalHeight: 1600 }),
        captureVisibleTabFn: async () => {
            capturingAttrDuringCapture = {
                root: rootHost.getAttribute(MoodushStickUI.CAPTURE_ATTRIBUTE),
                inline: inlineHost.getAttribute(MoodushStickUI.CAPTURE_ATTRIBUTE)
            };
            return { ok: true, dataUrl: 'data:image/png;base64,iVBORw0KGgo=' };
        }
    });

    assert.equal(resOk.ok, true);
    assert.equal(resOk.message, 'Скриншот скопирован');
    assert.deepEqual(capturingAttrDuringCapture, { root: 'true', inline: 'true' }, 'MooDuSh Shadow hosts receive data-moodush-capturing="true" during capture');
    assert.equal(rootHost.getAttribute(MoodushStickUI.CAPTURE_ATTRIBUTE), null, 'root capturing attribute removed immediately after capture');
    assert.equal(inlineHost.getAttribute(MoodushStickUI.CAPTURE_ATTRIBUTE), null, 'inline host capturing attribute removed immediately');
    assert.equal(drawCalls.length, 1);
    assert.equal(writtenItems.length, 1);
    assert.ok(writtenItems[0].data['image/png']);

    // Off-screen / < 16px visible intersection MUST refuse honestly instead of 1px strip!
    const offscreenCrop = MoodushScreenshot.computeCropRect(
        { left: 100, top: 820, width: 600, height: 150 },
        { width: 1000, height: 800 },
        2,
        { width: 2000, height: 1600 },
        8
    );
    assert.equal(offscreenCrop.ok, false);
    assert.equal(offscreenCrop.reason, 'not_visible');

    // Failure case: capture throws -> UI STILL restored in finally!
    const resThrow = await MoodushScreenshot.captureQuestionScreenshot({
        targetElement: qBlock,
        document: w.document,
        window: w,
        captureVisibleTabFn: async () => { throw new Error('boom'); }
    });
    assert.equal(resThrow.ok, false);
    assert.equal(rootHost.getAttribute(MoodushStickUI.CAPTURE_ATTRIBUTE), null, 'capturing attribute removed even on capture exception');

    // Failure case: clipboard.write rejects -> honest clipboard_denied!
    Object.defineProperty(w.navigator, 'clipboard', {
        configurable: true,
        value: {
            write: async () => { throw new Error('NotAllowedError'); }
        }
    });
    const resDenied = await MoodushScreenshot.captureQuestionScreenshot({
        targetElement: qBlock,
        document: w.document,
        window: w,
        loadImageFn: async () => ({ naturalWidth: 2000, naturalHeight: 1600 }),
        captureVisibleTabFn: async () => ({ ok: true, dataUrl: 'data:image/png;base64,iVBORw0KGgo=' })
    });
    assert.equal(resDenied.ok, false);
    assert.equal(resDenied.reason, 'clipboard_denied');
    assert.equal(resDenied.message, 'Не удалось скопировать в буфер');

    dom.window.close();
});

test('v3.4.0 #7c: background_worker.js moodush.capture.v1 enforces sender/active-tab/opt-in, hides all frames, crops in SW OffscreenCanvas, and removes onMessage bypass', async () => {
    const connectListeners = [];
    const messageListeners = [];
    const captureCalls = [];
    let activeTabState = { id: 10, windowId: 42, active: true, url: 'https://apps.openedu.ru/learning/course/course-v1:URFU+TEST+2026/s1' };
    let storageState = {
        paramExtPlatformSettingsV2: {
            platforms: { openedu: { enabled: true } },
            openedu: { screenshotButtonEnabled: false }
        }
    };

    const drawCalls = [];
    const sandbox = {
        self: null,
        URL,
        addEventListener() {},
        importScripts() {},
        setTimeout,
        clearTimeout,
        btoa: (str) => Buffer.from(str, 'binary').toString('base64'),
        atob: (str) => Buffer.from(str, 'base64').toString('binary'),
        Blob: globalThis.Blob,
        createImageBitmap: async () => ({ width: 2000, height: 1600, close() {} }),
        OffscreenCanvas: class MockOffscreenCanvas {
            constructor(w, h) { this.width = w; this.height = h; }
            getContext() {
                return { drawImage: (...args) => drawCalls.push(args) };
            }
            async convertToBlob() {
                const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
                return { arrayBuffer: async () => pngBytes.buffer };
            }
        },
        chrome: {
            runtime: {
                id: 'moodush-own-id',
                lastError: null,
                getURL: (p) => 'chrome-extension://moodush-own-id' + p,
                onInstalled: { addListener() {} },
                onStartup: { addListener() {} },
                onConnect: { addListener(fn) { connectListeners.push(fn); } },
                onMessage: { addListener(fn) { messageListeners.push(fn); } }
            },
            storage: {
                local: {
                    get(_k, cb) { cb(JSON.parse(JSON.stringify(storageState))); },
                    set(_v, cb) { cb?.(); }
                }
            },
            tabs: {
                create() {},
                query(_q, cb) { cb([]); },
                get(id, cb) { cb(id === activeTabState.id ? Object.assign({}, activeTabState) : null); },
                update() {},
                onRemoved: { addListener() {} },
                captureVisibleTab(winId, opts, cb) {
                    captureCalls.push({ winId, opts });
                    cb('data:image/png;base64,FULL_TAB_SECRET_PNG');
                }
            },
            windows: { update() {} }
        }
    };
    sandbox.self = sandbox;
    vm.runInNewContext(fs.readFileSync(path.join(REPO, 'js/background_worker.js'), 'utf8'), sandbox);

    const onConnect = connectListeners[0];
    assert.ok(typeof onConnect === 'function');

    // Old onMessage bypass MOODUSH_CAPTURE_VISIBLE_TAB must no longer exist!
    let legacyResp = null;
    messageListeners[0]({ type: 'MOODUSH_CAPTURE_VISIBLE_TAB' }, { id: 'moodush-own-id', tab: { id: 10, windowId: 42 } }, (r) => { legacyResp = r; });
    assert.equal(legacyResp, null, 'legacy onMessage MOODUSH_CAPTURE_VISIBLE_TAB removed');
    assert.equal(captureCalls.length, 0);

    function createMockPort(sender) {
        const msgListeners = [];
        const discListeners = [];
        const postedToFrame = [];
        let disconnected = false;
        const port = {
            name: 'moodush.capture.v1',
            sender,
            postedToFrame,
            get disconnected() { return disconnected; },
            disconnect() {
                disconnected = true;
                discListeners.forEach((fn) => fn());
            },
            postMessage(m) {
                postedToFrame.push(m);
            },
            onMessage: { addListener(fn) { msgListeners.push(fn); } },
            onDisconnect: { addListener(fn) { discListeners.push(fn); } },
            sendFromFrame(m) {
                msgListeners.forEach((fn) => fn(m));
            }
        };
        onConnect(port);
        return port;
    }

    // 1. Reject foreign extension sender & missing tab/windowId
    const foreignPort = createMockPort({ id: 'evil-ext', tab: { id: 10, windowId: 42 }, frameId: 0 });
    assert.equal(foreignPort.disconnected, true, 'foreign sender disconnected immediately');
    const noTabPort = createMockPort({ id: 'moodush-own-id', frameId: 0 });
    assert.equal(noTabPort.disconnected, true, 'sender without tab disconnected immediately');

    // 2. Connect authorized top (frameId=0) & child (frameId=5) ports
    const topPort = createMockPort({ id: 'moodush-own-id', tab: { id: 10, windowId: 42 }, frameId: 0 });
    const childPort = createMockPort({ id: 'moodush-own-id', tab: { id: 10, windowId: 42 }, frameId: 5 });
    assert.equal(topPort.disconnected, false);
    assert.equal(childPort.disconnected, false);
    topPort.sendFromFrame({ type: 'CAPTURE_REGISTER', frameSyncId: 'top-1', platform: 'openedu' });
    childPort.sendFromFrame({ type: 'CAPTURE_REGISTER', frameSyncId: 'child-5', platform: 'openedu' });

    const rpcEvents = [];
    const origTopPost = topPort.postMessage.bind(topPort);
    topPort.postMessage = (m) => {
        origTopPost(m);
        if (m.type === 'CAPTURE_RPC') {
            rpcEvents.push({ frame: 'top', action: m.action });
            if (m.action === 'PREPARE_LOCAL_TARGET') {
                topPort.sendFromFrame({ type: 'CAPTURE_RPC_REPLY', callId: m.callId, result: { ok: true, rect: { left: 100, top: 120, width: 500, height: 140 }, viewport: { width: 1000, height: 800 }, dpr: 2, stickyTop: 64 } });
            } else if (m.action === 'HIDE_UI') {
                topPort.sendFromFrame({ type: 'CAPTURE_RPC_REPLY', callId: m.callId, result: { ok: true } });
            }
        } else if (m.type === 'CAPTURE_RESTORE_UI') {
            rpcEvents.push({ frame: 'top', action: 'RESTORE_UI' });
        }
    };
    const origChildPost = childPort.postMessage.bind(childPort);
    childPort.postMessage = (m) => {
        origChildPost(m);
        if (m.type === 'CAPTURE_RPC' && m.action === 'HIDE_UI') {
            rpcEvents.push({ frame: 'child', action: 'HIDE_UI' });
            childPort.sendFromFrame({ type: 'CAPTURE_RPC_REPLY', callId: m.callId, result: { ok: true } });
        } else if (m.type === 'CAPTURE_RESTORE_UI') {
            rpcEvents.push({ frame: 'child', action: 'RESTORE_UI' });
        }
    };

    const sendCaptureAndAwait = async (port, reqId) => {
        const before = port.postedToFrame.length;
        port.sendFromFrame({ type: 'CAPTURE_QUESTION', requestId: reqId, platform: 'openedu', target: { mode: 'local', questionRef: { questionKey: 'q1' } } });
        for (let i = 0; i < 40; i += 1) {
            await new Promise((r) => setTimeout(r, 5));
            const found = port.postedToFrame.slice(before).find((m) => m.type === 'CAPTURE_QUESTION_RESULT' && m.requestId === reqId);
            if (found) return found.result;
        }
        throw new Error('timeout waiting for CAPTURE_QUESTION_RESULT');
    };

    // 3. Reject when screenshotButtonEnabled === false (0 captureVisibleTab calls!)
    const deniedOptIn = await sendCaptureAndAwait(topPort, 'req-no-optin');
    assert.equal(deniedOptIn.ok, false);
    assert.equal(deniedOptIn.reason, 'not_opted_in');
    assert.equal(captureCalls.length, 0);

    // 4. Reject when screenshotButtonEnabled === "false" (strict === true!)
    storageState.paramExtPlatformSettingsV2.openedu.screenshotButtonEnabled = 'false';
    const deniedStrFalse = await sendCaptureAndAwait(topPort, 'req-str-false');
    assert.equal(deniedStrFalse.ok, false);
    assert.equal(deniedStrFalse.reason, 'not_opted_in');
    assert.equal(captureCalls.length, 0);

    // 5. Reject when tab is NOT active!
    storageState.paramExtPlatformSettingsV2.openedu.screenshotButtonEnabled = true;
    activeTabState.active = false;
    const deniedInactive = await sendCaptureAndAwait(topPort, 'req-inactive');
    assert.equal(deniedInactive.ok, false);
    assert.equal(deniedInactive.reason, 'inactive_tab');
    assert.equal(captureCalls.length, 0);

    // 6. Accept when active + opted-in: hides ALL frames (top + child), captures, restores ALL frames, crops in SW, returns ONLY croppedDataUrl!
    activeTabState.active = true;
    const okRes = await sendCaptureAndAwait(topPort, 'req-ok');
    assert.equal(okRes.ok, true);
    assert.equal(captureCalls.length, 1);
    assert.equal(captureCalls[0].winId, 42);
    assert.equal(drawCalls.length, 1, 'OffscreenCanvas cropped image inside SW');
    assert.ok(okRes.croppedDataUrl.startsWith('data:image/png;base64,'));
    assert.notEqual(okRes.croppedDataUrl, 'data:image/png;base64,FULL_TAB_SECRET_PNG', 'full-tab PNG never leaves Service Worker');
    assert.equal(okRes.dataUrl, undefined, 'raw full dataUrl not exposed');
    const firstHideIdx = rpcEvents.findIndex((e) => e.action === 'HIDE_UI');
    const firstPrepIdx = rpcEvents.findIndex((e) => e.action === 'PREPARE_LOCAL_TARGET');
    assert.ok(firstHideIdx >= 0 && firstPrepIdx > firstHideIdx, 'HIDE_UI strictly precedes target measurement (P1-3)');
    assert.ok(rpcEvents.some((e) => e.frame === 'top' && e.action === 'HIDE_UI'), 'top frame hidden');
    assert.ok(rpcEvents.some((e) => e.frame === 'child' && e.action === 'HIDE_UI'), 'child frame hidden');
    assert.ok(rpcEvents.some((e) => e.frame === 'top' && e.action === 'RESTORE_UI'), 'top frame restored');
    assert.ok(rpcEvents.some((e) => e.frame === 'child' && e.action === 'RESTORE_UI'), 'child frame restored');

    // 7. P1-2: Failed HIDE_UI ACK aborts captureVisibleTab & still restores ALL frames!
    let failChildHide = true;
    const prevChildPost = childPort.postMessage.bind(childPort);
    childPort.postMessage = (m) => {
        if (failChildHide && m.type === 'CAPTURE_RPC' && m.action === 'HIDE_UI') {
            origChildPost(m);
            rpcEvents.push({ frame: 'child', action: 'HIDE_UI_FAIL' });
            childPort.sendFromFrame({ type: 'CAPTURE_RPC_REPLY', callId: m.callId, result: { ok: false, reason: 'hide_timeout' } });
            return;
        }
        prevChildPost(m);
    };
    const beforeCapOnHideFail = captureCalls.length;
    const beforeRestores = rpcEvents.filter((e) => e.action === 'RESTORE_UI').length;
    const hideFailRes = await sendCaptureAndAwait(topPort, 'req-hide-fail');
    assert.equal(hideFailRes.ok, false, 'failed HIDE_UI ACK must abort capture');
    assert.equal(captureCalls.length, beforeCapOnHideFail, 'captureVisibleTab NOT called when HIDE_UI ACK fails');
    assert.ok(rpcEvents.filter((e) => e.action === 'RESTORE_UI').length > beforeRestores, 'RESTORE_UI still sent in finally after HIDE_UI failure');
    failChildHide = false;

    // 8. P1-3: Failed REMEASURE_CHILD_TARGET aborts captureVisibleTab (NEVER falls back to stale childPrep.rect!) & restores ALL frames!
    const topPostWithAlign = topPort.postMessage.bind(topPort);
    topPort.postMessage = (m) => {
        if (m.type === 'CAPTURE_RPC' && m.action === 'ALIGN_IFRAME_TARGET') {
            origTopPost(m);
            topPort.sendFromFrame({
                type: 'CAPTURE_RPC_REPLY',
                callId: m.callId,
                result: { ok: true, iframeRect: { left: 50, top: 80, width: 800, height: 2500 }, viewport: { width: 1250, height: 740 }, dpr: 2, stickyTop: 80 }
            });
            return;
        }
        topPostWithAlign(m);
    };
    const childPostWithRemeasureFail = childPort.postMessage.bind(childPort);
    childPort.postMessage = (m) => {
        if (m.type === 'CAPTURE_RPC' && m.action === 'PREPARE_CHILD_TARGET') {
            origChildPost(m);
            childPort.sendFromFrame({ type: 'CAPTURE_RPC_REPLY', callId: m.callId, result: { ok: true, rect: { left: 20, top: 100, width: 600, height: 100 } } });
            return;
        }
        if (m.type === 'CAPTURE_RPC' && m.action === 'REMEASURE_CHILD_TARGET') {
            origChildPost(m);
            childPort.sendFromFrame({ type: 'CAPTURE_RPC_REPLY', callId: m.callId, result: { ok: false, reason: 'detached' } });
            return;
        }
        childPostWithRemeasureFail(m);
    };
    const beforeCapOnRemeasure = captureCalls.length;
    const beforeRes2 = rpcEvents.filter((e) => e.action === 'RESTORE_UI').length;
    topPort.sendFromFrame({
        type: 'CAPTURE_QUESTION',
        requestId: 'req-remeasure-fail',
        platform: 'openedu',
        target: { mode: 'child_frame', targetFrameSyncId: 'child-5', questionRef: { questionKey: 'q12' } }
    });
    let remeasureRes = null;
    for (let i = 0; i < 40; i += 1) {
        await new Promise((r) => setTimeout(r, 5));
        const found = topPort.postedToFrame.find((m) => m.type === 'CAPTURE_QUESTION_RESULT' && m.requestId === 'req-remeasure-fail');
        if (found) { remeasureRes = found.result; break; }
    }
    assert.ok(remeasureRes);
    assert.equal(remeasureRes.ok, false, 'failed REMEASURE_CHILD_TARGET must abort capture');
    assert.equal(captureCalls.length, beforeCapOnRemeasure, 'captureVisibleTab NOT called when REMEASURE_CHILD_TARGET fails');
    assert.ok(rpcEvents.filter((e) => e.action === 'RESTORE_UI').length > beforeRes2, 'RESTORE_UI still sent in finally after REMEASURE failure');
});

test('v3.4.0 #7d: hideMoodushHosts is single-document only (never touches same-origin iframe) and strictly idempotent on overlapping hides', () => {
    const parentDom = new JSDOM(`<!doctype html><body><div ${MoodushStickUI.HOST_ATTRIBUTE}="root" id="p-root"></div><iframe id="same-origin-frame"></iframe></body>`, {
        url: 'https://apps.openedu.ru/course/test'
    });
    const childDom = new JSDOM(`<!doctype html><body><div ${MoodushStickUI.HOST_ATTRIBUTE}="root" id="c-root"></div><div ${MoodushStickUI.HOST_ATTRIBUTE}="inline" id="c-inline"></div></body>`, {
        url: 'https://apps.openedu.ru/child.html'
    });
    try {
        const pDoc = parentDom.window.document;
        const cDoc = childDom.window.document;
        const iframeEl = pDoc.getElementById('same-origin-frame');
        Object.defineProperty(iframeEl, 'contentDocument', { configurable: true, value: cDoc });

        // 1. Single-document ownership: hiding parentDoc MUST NOT touch same-origin childDoc!
        const restoreParent = MoodushScreenshot.hideMoodushHosts(pDoc);
        assert.equal(pDoc.getElementById('p-root').getAttribute(MoodushStickUI.CAPTURE_ATTRIBUTE), 'true');
        assert.equal(cDoc.getElementById('c-root').getAttribute(MoodushStickUI.CAPTURE_ATTRIBUTE), null, 'parent hide must NOT touch same-origin child root');
        assert.equal(cDoc.getElementById('c-inline').getAttribute(MoodushStickUI.CAPTURE_ATTRIBUTE), null, 'parent hide must NOT touch same-origin child inline');
        restoreParent();
        assert.equal(pDoc.getElementById('p-root').getAttribute(MoodushStickUI.CAPTURE_ATTRIBUTE), null);

        // 2. Idempotency: overlapping hide1 + hide2 -> restore1 then restore2 MUST NEVER re-apply 'true'!
        const r1 = MoodushScreenshot.hideMoodushHosts(cDoc);
        const r2 = MoodushScreenshot.hideMoodushHosts(cDoc);
        assert.equal(cDoc.querySelectorAll('[' + MoodushStickUI.CAPTURE_ATTRIBUTE + ']').length, 2);
        r1();
        assert.equal(cDoc.querySelectorAll('[' + MoodushStickUI.CAPTURE_ATTRIBUTE + ']').length, 0);
        r2();
        assert.equal(cDoc.querySelectorAll('[' + MoodushStickUI.CAPTURE_ATTRIBUTE + ']').length, 0, 'second restore must NEVER resurrect data-moodush-capturing="true"');
    } finally {
        parentDom.window.close();
        childDom.window.close();
    }
});

// =============================================================================
// 8. P1-4: Grouped Blanks single-slot vs group status, mixed 2000 plan, consistent 2222 counts
// =============================================================================
test('v3.4.0 #8: Grouped blanks single-slot [2] never claims "Вставлено (4)", mixed 2000 exposes both Empty(3) & Replace(4), and 2222 counts match across confirm & result', () => {
    const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://apps.openedu.ru/course/test' });
    const w = dom.window;
    w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

    const makeGroupQuestion = (slotStates) => {
        const answers = [
            { id: 's1:a1', slotNumber: 1, slotQuestionId: 'sub1', slotQuestionKey: 'k1', text: 'фреймворк', source: 'verified', count: 5 },
            { id: 's2:a2', slotNumber: 2, slotQuestionId: 'sub2', slotQuestionKey: 'k2', text: 'серия', source: 'verified', count: 5 },
            { id: 's3:a3', slotNumber: 3, slotQuestionId: 'sub3', slotQuestionKey: 'k3', text: 'процесс', source: 'verified', count: 5 },
            { id: 's4:a4', slotNumber: 4, slotQuestionId: 'sub4', slotQuestionKey: 'k4', text: 'схема', source: 'verified', count: 5 }
        ];
        const memberPlans = slotStates.map((st, idx) => ({
            questionId: `sub${idx + 1}`,
            questionKey: `k${idx + 1}`,
            canApplyEmpty: st === 0,
            canReplaceFilled: st === 2,
            alreadyMatchesVerified: st === 1,
            stateSignature: `sig-${idx + 1}-${st}`,
            verifiedTargetsFingerprint: `fp-${idx + 1}`
        }));
        return {
            id: 'group:sub1',
            number: 1,
            prompt: 'В данном контексте [1] — это [2] гибких ориентиров, а [3] проекта — более жесткая и негибкая [4].',
            allowsMultipleAnswers: true,
            isGroupedBlanks: true,
            slotCount: 4,
            slots: [1, 2, 3, 4].map((n) => ({ slotNumber: n, questionId: `sub${n}` })),
            memberPlans,
            canApplyEmpty: memberPlans.some((m) => m.canApplyEmpty),
            canReplaceFilled: memberPlans.some((m) => m.canReplaceFilled),
            alreadyMatchesVerified: memberPlans.every((m) => m.alreadyMatchesVerified),
            answers
        };
    };

    let lastBatchCall = null;
    const ui = MoodushStickUI.createMoodushStickUI({
        document: w.document,
        displayMode: 'sidebar',
        initialOpen: true,
        onApplyAnswer: () => ({ ok: true, appliedCount: 1, totalCount: 1, undoToken: 'undo-s2' }),
        onApplyQuestion: () => ({ ok: true, appliedCount: 4, totalCount: 4, undoToken: 'undo-all' }),
        onApplyAll: (payload) => {
            lastBatchCall = payload;
            return { ok: true, appliedCount: payload.targetPlan.length, totalCount: payload.targetPlan.length, undoToken: 'undo-batch' };
        },
        onUndo: () => ({ ok: true })
    });

    try {
        const sr = ui.getShadowRoot();

        // A. State 0000 -> click single slot [2]: group button MUST stay "Все верные (4)", NOT "✓ Вставлено (4)"!
        ui.setQuestions([makeGroupQuestion([0, 0, 0, 0])]);
        const answerBtns = sr.querySelectorAll('[data-testid="apply-answer-btn"]');
        assert.equal(answerBtns.length, 4);
        answerBtns[1].click();
        const groupBtn = sr.querySelector('[data-testid="card-apply-question-btn"]');
        const qStatus = sr.querySelector('[data-testid="question-apply-status"]');
        assert.equal(groupBtn.textContent, 'Все верные (4)', 'single slot click must NOT mark group button as "✓ Вставлено (4)"');
        assert.equal(qStatus.textContent, 'Вставлено 1 из 4');
        assert.equal(sr.querySelector('[data-testid="undo-question-btn"]').style.display, 'inline-block');

        // B. Mixed state 2000 (1 filled wrong + 3 empty): BOTH "Применить пустые (3)" AND "Заменить (4)" must be available!
        ui.setQuestions([makeGroupQuestion([2, 0, 0, 0])]);
        const applyAllBtn = sr.querySelector('[data-testid="apply-all-btn"]');
        const replaceAllBtn = sr.querySelector('[data-testid="replace-all-btn"]');
        assert.equal(applyAllBtn.textContent, 'Применить пустые (3)');
        assert.equal(replaceAllBtn.style.display, 'inline-flex', 'secondary Replace button visible in mixed 2000 state');
        assert.equal(replaceAllBtn.textContent, 'Заменить (4)');
        replaceAllBtn.click();
        assert.equal(sr.querySelector('[data-testid="replace-confirm-title"]').textContent, 'Заполним 3 пустых, заменим 1 заполненный');
        assert.equal(sr.querySelector('[data-testid="confirm-replace-btn"]').textContent, 'Заменить (4)');
        sr.querySelector('[data-testid="cancel-replace-btn"]').click();

        // C. State 2222 (4 filled wrong): confirm & result counts strictly consistent (4 === 4)!
        ui.setQuestions([makeGroupQuestion([2, 2, 2, 2])]);
        assert.equal(applyAllBtn.textContent, 'Заменить всё (4)');
        applyAllBtn.click();
        assert.equal(sr.querySelector('[data-testid="replace-confirm-title"]').textContent, 'Заменим 4 заполненных');
        assert.equal(sr.querySelector('[data-testid="confirm-replace-btn"]').textContent, 'Заменить (4)');
        sr.querySelector('[data-testid="confirm-replace-btn"]').click();
        assert.equal(lastBatchCall.targetPlan.length, 4);
        assert.match(sr.querySelector('[data-testid="apply-all-status"]').textContent, /4/);
    } finally {
        ui.destroy();
        dom.window.close();
    }
});

// =============================================================================
// 9. P1-5: Cross-document popover close + SETTINGS_UPDATED reload in openedu_content.js
// =============================================================================
test('v3.4.0 #9: Parent pointerdown/Esc closes child iframe popover (respecting LMS dialog/input) & SETTINGS_UPDATED switches sidebar->popover cleanly', async () => {
    const dom = new JSDOM('<!doctype html><body><div class="problem" data-problem-id="p1"><p>Вопрос 1</p><label><input type="radio" name="r1" value="a"> Да</label></div></body>', {
        url: 'https://courses.openedu.ru/xblock/test',
        runScripts: 'outside-only'
    });
    const w = dom.window;
    w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

    const runtimeMsgListeners = [];
    let currentSettings = SettingsFacade.normalizeSettings({
        platforms: { openedu: { enabled: true } },
        openedu: { mode: 'stick', displayMode: 'sidebar', screenshotButtonEnabled: false }
    });

    w.chrome = {
        runtime: {
            id: 'moodush-test',
            lastError: null,
            onMessage: { addListener(fn) { runtimeMsgListeners.push(fn); } },
            connect() {
                return {
                    postMessage() {},
                    disconnect() {},
                    onMessage: { addListener() {} },
                    onDisconnect: { addListener() {} }
                };
            }
        },
        storage: {
            local: {
                get(_k, cb) { cb({ moodushConsentV1: { accepted: true }, paramExtPlatformSettingsV2: JSON.parse(JSON.stringify(currentSettings)) }); },
                set(_v, cb) { cb?.(); }
            },
            onChanged: { addListener() {} }
        }
    };

    try {
        for (const rel of ['js/platform_settings.js', 'js/openedu_shared.js', 'js/openedu_course_api.js', 'js/openedu_parser.js', 'js/ui/moodush_screenshot.js', 'js/ui/moodush_stick_ui.js']) {
            w.eval(fs.readFileSync(path.join(REPO, rel), 'utf8'));
        }
        let contentCode = fs.readFileSync(path.join(REPO, 'js/openedu_content.js'), 'utf8');
        contentCode = contentCode
            .replace('const isTopFrame = window === window.top;', 'const isTopFrame = false;')
            .replace(
                '    boot();',
                '    dataConsent = true; settings = window.ParamExtSettings.normalizeSettings({ platforms: { openedu: { enabled: true } }, openedu: { mode: "stick", displayMode: "popover" } }); installRuntimeMessageBridge(); installPageMonitors(); ensureStickUi(); window.__childTest = { getUi: () => shadowStickUI, getSettings: () => settings };'
            );
        w.eval(contentCode);

        const ui = w.__childTest.getUi();
        ui.setQuestions([{ id: 'q1', number: 1, prompt: 'Вопрос 1', answers: [{ id: 'a1', text: 'Да', source: 'verified', count: 3 }] }]);
        const trigger = ui.mountInlineTrigger(w.document.querySelector('p'), 'q1');
        trigger.button.click();
        assert.equal(ui.isPopoverOpen(), true, 'child popover opened');

        // 1. Open LMS <dialog open> protects popover from PARAMEXT_OPENEDU_CLOSE_POPOVERS
        const dlg = w.document.createElement('dialog');
        dlg.setAttribute('open', '');
        w.document.body.appendChild(dlg);
        w.dispatchEvent(new w.MessageEvent('message', { origin: 'https://apps.openedu.ru', data: { type: 'PARAMEXT_OPENEDU_CLOSE_POPOVERS' } }));
        assert.equal(ui.isPopoverOpen(), true, 'LMS open dialog preserves popover');
        dlg.remove();

        // 2. Without open dialog/input focus, PARAMEXT_OPENEDU_CLOSE_POPOVERS closes child popover!
        w.dispatchEvent(new w.MessageEvent('message', { origin: 'https://apps.openedu.ru', data: { type: 'PARAMEXT_OPENEDU_CLOSE_POPOVERS' } }));
        assert.equal(ui.isPopoverOpen(), false, 'parent cross-doc close message closes child popover');

        // 3. Forged window.postMessage screenshot trigger must be completely ignored (zero response)!
        let forgedReplies = 0;
        w.dispatchEvent(new w.MessageEvent('message', {
            data: { type: 'PARAMEXT_OPENEDU_CAPTURE_IFRAME_SCREENSHOT', requestId: 'evil-1' },
            source: { postMessage() { forgedReplies += 1; } }
        }));
        assert.equal(forgedReplies, 0, 'forged page postMessage capture trigger ignored completely');

        // 4. SETTINGS_UPDATED reloads settings and switches displayMode popover -> sidebar -> popover!
        assert.ok(runtimeMsgListeners.length >= 1);
        currentSettings = SettingsFacade.normalizeSettings({
            platforms: { openedu: { enabled: true } },
            openedu: { mode: 'stick', displayMode: 'sidebar', screenshotButtonEnabled: false }
        });
        await new Promise((resolve) => {
            runtimeMsgListeners[0]({ type: 'SETTINGS_UPDATED' }, {}, () => resolve());
        });
        assert.equal(ui.getDisplayMode(), 'sidebar', 'SETTINGS_UPDATED switched displayMode to sidebar');

        currentSettings = SettingsFacade.normalizeSettings({
            platforms: { openedu: { enabled: true } },
            openedu: { mode: 'stick', displayMode: 'popover', screenshotButtonEnabled: false }
        });
        await new Promise((resolve) => {
            runtimeMsgListeners[0]({ type: 'SETTINGS_UPDATED' }, {}, () => resolve());
        });
        assert.equal(ui.getDisplayMode(), 'popover', 'SETTINGS_UPDATED switched displayMode back to popover');
        assert.equal(ui.getShadowRoot().querySelector('[data-testid="stick-panel"]'), null, 'panel unmounted after SETTINGS_UPDATED -> popover');
    } finally {
        dom.window.close();
    }
});
