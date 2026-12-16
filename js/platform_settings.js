(function (global) {
    // Compatibility facade: delegates to MoodushSettingsFacade (js/core/settings_facade.js)
    // when loaded (manifest.json / popup_new.html), with a full standalone fallback for
    // isolated tests that load js/platform_settings.js directly.
    if (global.MoodushSettingsFacade) {
        global.ParamExtSettings = global.MoodushSettingsFacade;
        return;
    }

    if (typeof require === 'function') {
        try {
            const loaded = require('./core/settings_facade.js');
            if (loaded) {
                global.MoodushSettingsFacade = loaded;
                global.ParamExtSettings = loaded;
                return;
            }
        } catch (_) {
            // Fall back to inline compatible implementation below.
        }
    }

    const STORAGE_KEY = 'paramExtPlatformSettingsV2';
    const LEGACY_KEY = 'paramExtSettings';

    const DEFAULT_BACKEND_CONFIG = {
        apiBaseUrl: 'https://syncshare.naloaty.me/api',
        apiToken: '',
        requestTimeoutMs: 4000
    };

    function getBuildConfig() {
        return (global.ParamExtBuildConfig && typeof global.ParamExtBuildConfig === 'object')
            ? global.ParamExtBuildConfig
            : {};
    }

    function deepClone(obj) {
        return JSON.parse(JSON.stringify(obj));
    }

    function normalizeUrl(value) {
        return typeof value === 'string' ? value.trim().replace(/\/+$/, '') : '';
    }

    function createDefaultSettings() {
        const buildConfig = getBuildConfig();
        return {
            platforms: {
                openedu: { enabled: true },
                moodle: { enabled: true }
            },
            backend: {
                moodle: Object.assign(deepClone(DEFAULT_BACKEND_CONFIG), {
                    apiBaseUrl: normalizeUrl(buildConfig.moodleApiBaseUrl) || DEFAULT_BACKEND_CONFIG.apiBaseUrl
                }),
                openedu: Object.assign(deepClone(DEFAULT_BACKEND_CONFIG), {
                    apiBaseUrl: normalizeUrl(buildConfig.openeduApiBaseUrl) || DEFAULT_BACKEND_CONFIG.apiBaseUrl
                })
            },
            onboarding: {
                privacyAccepted: false,
                allowTechnicalDataCollection: true,
                completed: false,
                moodleOnly: false
            },
            ui: {
                lastTab: 'openedu',
                theme: 'auto'
            },
            moodle: {
                mode: 'wand',
                wandHotkey: 'Escape',
                insertHotkey: 'Alt+KeyA',
                autoInsertOnLoad: true,
                nextButtonText: 'Следующая страница',
                autoSolving: false,
                hideWidgetByDefault: false
            },
            openedu: {
                mode: 'stick',
                backendVersion: 'v2',
                stickHotkey: 'Alt+KeyS',
                collapsedMode: 'strip',
                autoAdvanceEnabled: false,
                activeTabRefreshEnabled: true,
                activeTabPostSubmitRefreshEnabled: false,
                autoAdvanceDelayMs: 1800,
                requiredCompletionOnly: true,
                showFallbackStats: true,
                autoUseSimilarAnswers: false,
                autoUseFallbackAnswers: false,
                autoCheckAnswers: false,
                missingAnswerAction: 'stop'
            },
            diagnostics: {
                openeduDebugOverlay: false
            }
        };
    }

    const DEFAULT_SETTINGS = createDefaultSettings();

    function toNumberOrFallback(value, fallback) {
        const num = Number(value);
        return Number.isFinite(num) ? num : fallback;
    }

    function normalizeHotkey(value, fallback) {
        if (typeof value !== 'string') {
            return fallback;
        }
        const normalized = value.trim();
        return normalized.length > 0 ? normalized : fallback;
    }

    function normalizeSettings(raw) {
        const next = createDefaultSettings();
        const source = raw && typeof raw === 'object' ? raw : {};

        if (source.platforms && typeof source.platforms === 'object') {
            ['openedu', 'moodle'].forEach((platform) => {
                const entry = source.platforms[platform];
                if (entry && typeof entry === 'object' && typeof entry.enabled === 'boolean') {
                    next.platforms[platform].enabled = entry.enabled;
                }
            });
        }

        if (source.backend && typeof source.backend === 'object') {
            const backend = source.backend;
            const hasPlatformBackend = backend.moodle || backend.openedu;
            if (hasPlatformBackend) {
                ['moodle', 'openedu'].forEach((platform) => {
                    const current = backend[platform];
                    if (!current || typeof current !== 'object') return;
                    const cleanedUrl = normalizeUrl(current.apiBaseUrl);
                    if (cleanedUrl.length > 0) next.backend[platform].apiBaseUrl = cleanedUrl;
                    if (typeof current.apiToken === 'string') next.backend[platform].apiToken = current.apiToken.trim();
                    next.backend[platform].requestTimeoutMs = Math.max(1000, toNumberOrFallback(current.requestTimeoutMs, next.backend[platform].requestTimeoutMs));
                });
            } else {
                const cleanedUrl = normalizeUrl(backend.apiBaseUrl);
                if (cleanedUrl.length > 0) {
                    next.backend.moodle.apiBaseUrl = cleanedUrl;
                    next.backend.openedu.apiBaseUrl = cleanedUrl;
                }
                if (typeof backend.apiToken === 'string') {
                    const token = backend.apiToken.trim();
                    next.backend.moodle.apiToken = token;
                    next.backend.openedu.apiToken = token;
                }
                const timeoutMs = Math.max(1000, toNumberOrFallback(backend.requestTimeoutMs, next.backend.openedu.requestTimeoutMs));
                next.backend.moodle.requestTimeoutMs = timeoutMs;
                next.backend.openedu.requestTimeoutMs = timeoutMs;
            }
        }

        if (source.moodle && typeof source.moodle === 'object') {
            const moodle = source.moodle;
            if (moodle.mode === 'wand' || moodle.mode === 'autoInsert' || moodle.mode === 'autoSolve') next.moodle.mode = moodle.mode;
            next.moodle.wandHotkey = normalizeHotkey(moodle.wandHotkey, next.moodle.wandHotkey);
            next.moodle.insertHotkey = normalizeHotkey(moodle.insertHotkey, next.moodle.insertHotkey);
            next.moodle.autoInsertOnLoad = moodle.autoInsertOnLoad !== false;
            if (typeof moodle.nextButtonText === 'string' && moodle.nextButtonText.trim().length > 0) next.moodle.nextButtonText = moodle.nextButtonText.trim();
            next.moodle.autoSolving = Boolean(moodle.autoSolving);
            next.moodle.hideWidgetByDefault = Boolean(moodle.hideWidgetByDefault);
        }

        if (source.openedu && typeof source.openedu === 'object') {
            const openedu = source.openedu;
            if (openedu.mode === 'stick' || openedu.mode === 'assist' || openedu.mode === 'autoSolve') next.openedu.mode = openedu.mode;
            if (openedu.backendVersion === 'v1' || openedu.backendVersion === 'v2') next.openedu.backendVersion = openedu.backendVersion;
            next.openedu.stickHotkey = normalizeHotkey(openedu.stickHotkey, next.openedu.stickHotkey);
            if (openedu.collapsedMode === 'strip' || openedu.collapsedMode === 'hidden') next.openedu.collapsedMode = openedu.collapsedMode;
            if (Object.prototype.hasOwnProperty.call(openedu, 'autoAdvanceEnabled')) next.openedu.autoAdvanceEnabled = Boolean(openedu.autoAdvanceEnabled);
            if (Object.prototype.hasOwnProperty.call(openedu, 'activeTabRefreshEnabled')) next.openedu.activeTabRefreshEnabled = Boolean(openedu.activeTabRefreshEnabled);
            if (Object.prototype.hasOwnProperty.call(openedu, 'activeTabPostSubmitRefreshEnabled')) next.openedu.activeTabPostSubmitRefreshEnabled = Boolean(openedu.activeTabPostSubmitRefreshEnabled);
            if (Object.prototype.hasOwnProperty.call(openedu, 'requiredCompletionOnly')) next.openedu.requiredCompletionOnly = Boolean(openedu.requiredCompletionOnly);
            if (Object.prototype.hasOwnProperty.call(openedu, 'showFallbackStats')) next.openedu.showFallbackStats = Boolean(openedu.showFallbackStats);
            if (Object.prototype.hasOwnProperty.call(openedu, 'autoUseSimilarAnswers')) next.openedu.autoUseSimilarAnswers = Boolean(openedu.autoUseSimilarAnswers);
            if (Object.prototype.hasOwnProperty.call(openedu, 'autoUseFallbackAnswers')) next.openedu.autoUseFallbackAnswers = Boolean(openedu.autoUseFallbackAnswers);
            if (!next.openedu.autoUseSimilarAnswers) next.openedu.autoUseFallbackAnswers = false;
            if (Object.prototype.hasOwnProperty.call(openedu, 'autoCheckAnswers')) next.openedu.autoCheckAnswers = Boolean(openedu.autoCheckAnswers);
            if (openedu.missingAnswerAction === 'stop' || openedu.missingAnswerAction === 'advance' || openedu.missingAnswerAction === 'alert') next.openedu.missingAnswerAction = openedu.missingAnswerAction;
            next.openedu.autoAdvanceDelayMs = Math.max(500, toNumberOrFallback(openedu.autoAdvanceDelayMs, next.openedu.autoAdvanceDelayMs));
        }

        if (source.onboarding && typeof source.onboarding === 'object') {
            next.onboarding.privacyAccepted = Boolean(source.onboarding.privacyAccepted);
            next.onboarding.allowTechnicalDataCollection = source.onboarding.allowTechnicalDataCollection !== false;
            next.onboarding.completed = Boolean(source.onboarding.completed);
            next.onboarding.moodleOnly = Boolean(source.onboarding.moodleOnly);
        }

        if (source.ui && typeof source.ui === 'object') {
            if (['openedu', 'moodle', 'stats', 'diagnostics'].includes(source.ui.lastTab)) next.ui.lastTab = source.ui.lastTab;
            if (['auto', 'light', 'dark'].includes(source.ui.theme)) next.ui.theme = source.ui.theme;
        }

        if (source.diagnostics && typeof source.diagnostics === 'object') {
            next.diagnostics.openeduDebugOverlay = Boolean(source.diagnostics.openeduDebugOverlay);
        }

        const buildConfig = getBuildConfig();
        const defaultOpeneduUrl = normalizeUrl(buildConfig.openeduApiBaseUrl) || DEFAULT_SETTINGS.backend.openedu.apiBaseUrl;
        const defaultMoodleUrl = normalizeUrl(buildConfig.moodleApiBaseUrl) || DEFAULT_SETTINGS.backend.moodle.apiBaseUrl;
        if (!next.onboarding.completed && !next.backend.openedu.apiToken && defaultOpeneduUrl && defaultOpeneduUrl !== defaultMoodleUrl && next.backend.openedu.apiBaseUrl === defaultMoodleUrl) {
            next.backend.openedu.apiBaseUrl = defaultOpeneduUrl;
        }
        if (next.onboarding.moodleOnly && !next.backend.openedu.apiToken && next.ui.lastTab === 'openedu') {
            next.ui.lastTab = 'moodle';
        }
        return next;
    }

    function toLegacySettings(raw) {
        const normalized = normalizeSettings(raw);
        return {
            mode: normalized.moodle.mode,
            wandKey: normalized.moodle.wandHotkey,
            insertKey: normalized.moodle.insertHotkey,
            autoInsertOnLoad: normalized.moodle.autoInsertOnLoad,
            nextBtnText: normalized.moodle.nextButtonText,
            autoSolving: normalized.moodle.autoSolving,
            hideWidgetByDefault: normalized.moodle.hideWidgetByDefault,
            moodleEnabled: normalized.platforms.moodle.enabled,
            privacyPolicyAcceptedByUser: normalized.onboarding.privacyAccepted,
            allowTechnicalDataCollection: normalized.onboarding.allowTechnicalDataCollection,
            backend: {
                apiBaseUrl: normalized.backend.moodle.apiBaseUrl,
                apiToken: normalized.backend.moodle.apiToken,
                requestTimeoutMs: normalized.backend.moodle.requestTimeoutMs
            }
        };
    }

    function storageGet(key) {
        return new Promise((resolve, reject) => {
            chrome.storage.local.get(key, (result) => {
                const lastError = chrome.runtime.lastError;
                if (lastError) { reject(lastError); return; }
                resolve(result || {});
            });
        });
    }

    function storageSet(value) {
        return new Promise((resolve, reject) => {
            chrome.storage.local.set(value, () => {
                const lastError = chrome.runtime.lastError;
                if (lastError) { reject(lastError); return; }
                resolve();
            });
        });
    }

    async function getSettings() {
        try {
            const payload = await storageGet([STORAGE_KEY, LEGACY_KEY]);
            if (payload[STORAGE_KEY]) {
                const normalized = normalizeSettings(payload[STORAGE_KEY]);
                const nextLegacy = toLegacySettings(normalized);
                if (JSON.stringify(payload[LEGACY_KEY] || null) !== JSON.stringify(nextLegacy)) {
                    await storageSet({ [LEGACY_KEY]: nextLegacy });
                }
                return normalized;
            }
            const defaults = createDefaultSettings();
            await storageSet({ [STORAGE_KEY]: defaults, [LEGACY_KEY]: toLegacySettings(defaults) });
            return deepClone(defaults);
        } catch (_) {
            return createDefaultSettings();
        }
    }

    async function saveSettings(settings) {
        const normalized = normalizeSettings(settings);
        await storageSet({ [STORAGE_KEY]: normalized, [LEGACY_KEY]: toLegacySettings(normalized) });
        return normalized;
    }

    async function clearBackendApiBaseUrl(platform) {
        const selected = platform === 'moodle' ? 'moodle' : 'openedu';
        const payload = await storageGet(STORAGE_KEY);
        const raw = payload[STORAGE_KEY] && typeof payload[STORAGE_KEY] === 'object' ? deepClone(payload[STORAGE_KEY]) : {};
        if (raw.backend && typeof raw.backend === 'object') {
            if (raw.backend[selected] && typeof raw.backend[selected] === 'object') delete raw.backend[selected].apiBaseUrl;
            if (Object.prototype.hasOwnProperty.call(raw.backend, 'apiBaseUrl')) delete raw.backend.apiBaseUrl;
        }
        const normalized = normalizeSettings(raw);
        await storageSet({ [STORAGE_KEY]: normalized, [LEGACY_KEY]: toLegacySettings(normalized) });
        return normalized;
    }

    function serializeHotkey(event) {
        const parts = [];
        if (event.ctrlKey) parts.push('Ctrl');
        if (event.altKey) parts.push('Alt');
        if (event.shiftKey) parts.push('Shift');
        if (event.metaKey) parts.push('Meta');
        const keyCode = event.code || event.key;
        if (!keyCode) return parts.join('+');
        if (['ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'ShiftLeft', 'ShiftRight', 'MetaLeft', 'MetaRight'].includes(keyCode)) return parts.join('+');
        parts.push(keyCode);
        return parts.join('+');
    }

    function parseHotkey(raw) {
        const normalized = normalizeHotkey(raw, '');
        if (!normalized) return { ctrl: false, alt: false, shift: false, meta: false, key: '' };
        const parsed = { ctrl: false, alt: false, shift: false, meta: false, key: '' };
        for (const chunk of normalized.split('+').map((c) => c.trim()).filter(Boolean)) {
            if (chunk === 'Ctrl') parsed.ctrl = true;
            else if (chunk === 'Alt') parsed.alt = true;
            else if (chunk === 'Shift') parsed.shift = true;
            else if (chunk === 'Meta') parsed.meta = true;
            else parsed.key = chunk;
        }
        return parsed;
    }

    function hotkeyMatches(event, hotkeyRaw) {
        const hotkey = parseHotkey(hotkeyRaw);
        if (!hotkey.key) return false;
        return event.ctrlKey === hotkey.ctrl && event.altKey === hotkey.alt && event.shiftKey === hotkey.shift && event.metaKey === hotkey.meta && (event.code === hotkey.key || event.key === hotkey.key);
    }

    function getBackendByPlatform(settings, platform) {
        const normalized = normalizeSettings(settings);
        return deepClone(normalized.backend[platform === 'moodle' ? 'moodle' : 'openedu']);
    }

    function isPlatformEnabled(settings, platform) {
        const normalized = normalizeSettings(settings);
        return normalized.platforms[platform === 'moodle' ? 'moodle' : 'openedu'].enabled !== false;
    }

    global.ParamExtSettings = {
        STORAGE_KEY,
        LEGACY_KEY,
        DEFAULT_SETTINGS,
        normalizeSettings,
        toLegacySettings,
        getSettings,
        saveSettings,
        clearBackendApiBaseUrl,
        isPlatformEnabled,
        serializeHotkey,
        parseHotkey,
        hotkeyMatches,
        getBackendByPlatform
    };
})(globalThis);
