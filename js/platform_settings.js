(function (global) {
    // Compatibility facade: delegates to MoodushSettingsFacade (js/core/settings_facade.js)
    // when loaded (manifest.json / popup_new.html), with a standalone compatible fallback for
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

    function getUrlOrigin(rawUrl) {
        if (typeof rawUrl !== 'string' || !rawUrl.trim()) return '';
        try { return new URL(rawUrl.trim()).origin; } catch (_) { return ''; }
    }

    function isSameBackendOrigin(urlA, urlB) {
        const a = getUrlOrigin(urlA);
        const b = getUrlOrigin(urlB);
        return Boolean(a && b && a === b);
    }

    function validateBackendUrl(rawUrl, fallbackUrl) {
        const buildConfig = getBuildConfig();
        const defaultUrl = normalizeUrl(fallbackUrl) || normalizeUrl(buildConfig.openeduApiBaseUrl) || DEFAULT_BACKEND_CONFIG.apiBaseUrl;
        const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
        if (!trimmed) {
            return { ok: true, normalized: defaultUrl, origin: getUrlOrigin(defaultUrl), isDefault: true, error: '' };
        }
        if (/[\u0000-\u001F\u007F\s]/.test(trimmed)) {
            return { ok: false, normalized: '', origin: '', isDefault: false, error: 'Недопустимые символы в адресе сервера' };
        }
        let parsed;
        try { parsed = new URL(trimmed); } catch (_) {
            return { ok: false, normalized: '', origin: '', isDefault: false, error: 'Укажите полный адрес вида https://example.com/api' };
        }
        const isLocal = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1' || parsed.hostname === '[::1]';
        if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocal)) {
            return { ok: false, normalized: '', origin: '', isDefault: false, error: 'Разрешён только HTTPS' };
        }
        if (parsed.username || parsed.password || parsed.search || parsed.hash) {
            return { ok: false, normalized: '', origin: '', isDefault: false, error: 'Запрещены userinfo, query и fragment' };
        }
        const normalized = (parsed.origin + (parsed.pathname || '')).replace(/\/+$/, '');
        return { ok: true, normalized, origin: parsed.origin, isDefault: normalized === defaultUrl, error: '' };
    }

    function sanitizeBackendPair(rawUrl, rawToken, defaultUrl) {
        const trimmedUrl = typeof rawUrl === 'string' ? rawUrl.trim() : '';
        const trimmedToken = typeof rawToken === 'string' ? rawToken.trim() : '';
        const validated = validateBackendUrl(trimmedUrl, defaultUrl);
        if (trimmedUrl.length > 0 && !validated.ok) {
            return { apiBaseUrl: defaultUrl, apiToken: '', rejectedApiBaseUrl: trimmedUrl, urlRejected: true };
        }
        return { apiBaseUrl: validated.normalized || defaultUrl, apiToken: trimmedToken, rejectedApiBaseUrl: '', urlRejected: false };
    }

    function createDefaultSettings() {
        const buildConfig = getBuildConfig();
        return {
            meta: { connectionRevision: 0 },
            platforms: {
                openedu: { enabled: true },
                moodle: { enabled: true },
                stepik: { enabled: true }
            },
            backend: {
                moodle: Object.assign(deepClone(DEFAULT_BACKEND_CONFIG), {
                    apiBaseUrl: normalizeUrl(buildConfig.moodleApiBaseUrl) || DEFAULT_BACKEND_CONFIG.apiBaseUrl,
                    tokenInheritedFromLegacy: false,
                    rejectedApiBaseUrl: ''
                }),
                openedu: Object.assign(deepClone(DEFAULT_BACKEND_CONFIG), {
                    apiBaseUrl: normalizeUrl(buildConfig.openeduApiBaseUrl) || DEFAULT_BACKEND_CONFIG.apiBaseUrl,
                    rejectedApiBaseUrl: ''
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
                providerMode: 'auto',
                displayMode: 'popover',
                collectEnabled: true,
                screenshotButtonEnabled: false,
                wandHotkey: 'Alt+KeyS',
                insertHotkey: 'Alt+KeyA',
                autoInsertOnLoad: true,
                autoAdvanceDelayMs: 1500,
                nextButtonText: 'Следующая страница',
                autoSolving: false,
                hideWidgetByDefault: false
            },
            stepik: {
                displayMode: 'popover',
                collectEnabled: true,
                screenshotButtonEnabled: false,
                wandHotkey: 'Alt+KeyS'
            },
            openedu: {
                mode: 'stick',
                displayMode: 'sidebar',
                screenshotButtonEnabled: false,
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
        if (typeof value !== 'string') return fallback;
        const normalized = value.trim();
        return normalized.length > 0 ? normalized : fallback;
    }

    function normalizeToggleHotkey(value, fallback) {
        const normalized = normalizeHotkey(value, fallback);
        return (normalized.toLowerCase() === 'escape' || normalized.toLowerCase() === 'esc') ? fallback : normalized;
    }

    function normalizeSettings(raw) {
        const next = createDefaultSettings();
        const source = raw && typeof raw === 'object' ? raw : {};

        let hasCanonicalStepikEnabled = false;
        if (source.platforms && typeof source.platforms === 'object') {
            ['openedu', 'moodle', 'stepik'].forEach((platform) => {
                const entry = source.platforms[platform];
                if (entry && typeof entry === 'object' && typeof entry.enabled === 'boolean') {
                    next.platforms[platform].enabled = entry.enabled;
                    if (platform === 'stepik') {
                        hasCanonicalStepikEnabled = true;
                    }
                }
            });
        }

        if (source.meta && typeof source.meta === 'object') {
            next.meta.connectionRevision = Math.max(0, Math.floor(toNumberOrFallback(source.meta.connectionRevision, 0)));
        }

        if (source.backend && typeof source.backend === 'object') {
            const backend = source.backend;
            const hasPlatformBackend = backend.moodle || backend.openedu;
            const defaultOpeneduUrl = next.backend.openedu.apiBaseUrl;
            const defaultMoodleUrl = next.backend.moodle.apiBaseUrl;
            if (hasPlatformBackend) {
                ['moodle', 'openedu'].forEach((platform) => {
                    const current = backend[platform];
                    if (!current || typeof current !== 'object') return;
                    const pair = sanitizeBackendPair(current.apiBaseUrl, current.apiToken, next.backend[platform].apiBaseUrl);
                    next.backend[platform].apiBaseUrl = pair.apiBaseUrl;
                    next.backend[platform].apiToken = pair.apiToken;
                    next.backend[platform].rejectedApiBaseUrl = pair.rejectedApiBaseUrl;
                    next.backend[platform].requestTimeoutMs = Math.max(1000, toNumberOrFallback(current.requestTimeoutMs, next.backend[platform].requestTimeoutMs));
                });
                const hasExplicit = backend.moodle && Object.prototype.hasOwnProperty.call(backend.moodle, 'tokenInheritedFromLegacy');
                if (hasExplicit) {
                    next.backend.moodle.tokenInheritedFromLegacy = Boolean(backend.moodle.tokenInheritedFromLegacy && next.backend.moodle.apiToken);
                } else {
                    const openTok = next.backend.openedu.apiToken;
                    const moodleTok = next.backend.moodle.apiToken;
                    const sameOrigin = isSameBackendOrigin(next.backend.openedu.apiBaseUrl, next.backend.moodle.apiBaseUrl);
                    const bothDefault = next.backend.openedu.apiBaseUrl === defaultOpeneduUrl && next.backend.moodle.apiBaseUrl === defaultMoodleUrl;
                    next.backend.moodle.tokenInheritedFromLegacy = Boolean(openTok && moodleTok && openTok === moodleTok && (sameOrigin || bothDefault));
                }
            } else {
                const openPair = sanitizeBackendPair(backend.apiBaseUrl, backend.apiToken, defaultOpeneduUrl);
                const moodlePair = sanitizeBackendPair(backend.apiBaseUrl, backend.apiToken, defaultMoodleUrl);
                next.backend.openedu.apiBaseUrl = openPair.apiBaseUrl;
                next.backend.openedu.apiToken = openPair.apiToken;
                next.backend.openedu.rejectedApiBaseUrl = openPair.rejectedApiBaseUrl;
                next.backend.moodle.apiBaseUrl = moodlePair.apiBaseUrl;
                next.backend.moodle.apiToken = moodlePair.apiToken;
                next.backend.moodle.rejectedApiBaseUrl = moodlePair.rejectedApiBaseUrl;
                next.backend.moodle.tokenInheritedFromLegacy = Boolean(moodlePair.apiToken);
                const timeoutMs = Math.max(1000, toNumberOrFallback(backend.requestTimeoutMs, next.backend.openedu.requestTimeoutMs));
                next.backend.moodle.requestTimeoutMs = timeoutMs;
                next.backend.openedu.requestTimeoutMs = timeoutMs;
            }
        }

        if (source.moodle && typeof source.moodle === 'object') {
            const moodle = source.moodle;
            if (moodle.mode === 'wand' || moodle.mode === 'autoInsert' || moodle.mode === 'autoSolve') next.moodle.mode = moodle.mode;
            if (moodle.providerMode === 'auto' || moodle.providerMode === 'moodush' || moodle.providerMode === 'syncshare') next.moodle.providerMode = moodle.providerMode;
            if (moodle.displayMode === 'popover' || moodle.displayMode === 'sidebar') next.moodle.displayMode = moodle.displayMode;
            if (Object.prototype.hasOwnProperty.call(moodle, 'screenshotButtonEnabled')) next.moodle.screenshotButtonEnabled = moodle.screenshotButtonEnabled === true;
            next.moodle.wandHotkey = normalizeToggleHotkey(moodle.wandHotkey, next.moodle.wandHotkey);
            next.moodle.insertHotkey = normalizeHotkey(moodle.insertHotkey, next.moodle.insertHotkey);
            next.moodle.autoInsertOnLoad = moodle.autoInsertOnLoad !== false;
            const delay = moodle.autoAdvanceDelayMs;
            if (typeof delay === 'number' || (typeof delay === 'string' && delay.trim())) {
                next.moodle.autoAdvanceDelayMs = Math.min(60000, Math.max(0,
                    Math.round(toNumberOrFallback(delay, next.moodle.autoAdvanceDelayMs))));
            }
            if (typeof moodle.nextButtonText === 'string' && moodle.nextButtonText.trim().length > 0) next.moodle.nextButtonText = moodle.nextButtonText.trim();
            next.moodle.autoSolving = false;
            next.moodle.hideWidgetByDefault = Boolean(moodle.hideWidgetByDefault);
        }

        if (source.stepik && typeof source.stepik === 'object') {
            const stepik = source.stepik;
            if (stepik.displayMode === 'popover' || stepik.displayMode === 'sidebar') next.stepik.displayMode = stepik.displayMode;
            if (Object.prototype.hasOwnProperty.call(stepik, 'screenshotButtonEnabled')) next.stepik.screenshotButtonEnabled = stepik.screenshotButtonEnabled === true;
            next.stepik.wandHotkey = normalizeToggleHotkey(stepik.wandHotkey, next.stepik.wandHotkey);
            if (!hasCanonicalStepikEnabled && typeof stepik.enabled === 'boolean') {
                next.platforms.stepik.enabled = stepik.enabled;
            }
        }

        if (source.openedu && typeof source.openedu === 'object') {
            const openedu = source.openedu;
            if (openedu.mode === 'stick' || openedu.mode === 'assist' || openedu.mode === 'autoSolve') next.openedu.mode = openedu.mode;
            if (openedu.displayMode === 'sidebar' || openedu.displayMode === 'popover') next.openedu.displayMode = openedu.displayMode;
            if (Object.prototype.hasOwnProperty.call(openedu, 'screenshotButtonEnabled')) next.openedu.screenshotButtonEnabled = openedu.screenshotButtonEnabled === true;
            if (openedu.backendVersion === 'v1' || openedu.backendVersion === 'v2') next.openedu.backendVersion = openedu.backendVersion;
            next.openedu.stickHotkey = normalizeToggleHotkey(openedu.stickHotkey, next.openedu.stickHotkey);
            const rawCollapsedMode = openedu.collapsedMode ?? openedu.stickCollapsedMode ?? source.stickCollapsedMode;
            if (rawCollapsedMode === 'strip' || rawCollapsedMode === 'hidden') next.openedu.collapsedMode = rawCollapsedMode;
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
        } else if (source.stickCollapsedMode === 'strip' || source.stickCollapsedMode === 'hidden') {
            next.openedu.collapsedMode = source.stickCollapsedMode;
        }

        if (source.onboarding && typeof source.onboarding === 'object') {
            next.onboarding.privacyAccepted = source.onboarding.privacyAccepted === true;
            next.onboarding.allowTechnicalDataCollection = source.onboarding.allowTechnicalDataCollection === true;
            next.onboarding.completed = Boolean(source.onboarding.completed);
            next.onboarding.moodleOnly = Boolean(source.onboarding.moodleOnly);
        }

        if (source.ui && typeof source.ui === 'object') {
            if (['openedu', 'moodle', 'stepik', 'stats', 'diagnostics'].includes(source.ui.lastTab)) next.ui.lastTab = source.ui.lastTab;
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
        return next;
    }

    function toLegacySettings(raw) {
        const normalized = normalizeSettings(raw);
        const moodleEnabled = normalized.platforms.moodle.enabled !== false;
        return {
            mode: moodleEnabled ? normalized.moodle.mode : 'wand',
            wandKey: normalized.moodle.wandHotkey,
            insertKey: normalized.moodle.insertHotkey,
            autoInsertOnLoad: moodleEnabled ? normalized.moodle.autoInsertOnLoad : false,
            autoAdvanceDelayMs: normalized.moodle.autoAdvanceDelayMs,
            nextBtnText: normalized.moodle.nextButtonText,
            autoSolving: false,
            hideWidgetByDefault: moodleEnabled ? normalized.moodle.hideWidgetByDefault : true,
            moodleEnabled,
            privacyPolicyAcceptedByUser: normalized.onboarding.privacyAccepted,
            allowTechnicalDataCollection: normalized.onboarding.allowTechnicalDataCollection,
            backend: {
                apiBaseUrl: normalized.backend.moodle.apiBaseUrl,
                apiToken: normalized.backend.moodle.apiToken,
                requestTimeoutMs: normalized.backend.moodle.requestTimeoutMs
            }
        };
    }

    function toPublicSettings(raw) {
        const normalized = normalizeSettings(raw);
        normalized.backend.openedu.hasToken = Boolean(normalized.backend.openedu.apiToken);
        normalized.backend.moodle.hasToken = Boolean(normalized.backend.moodle.apiToken);
        delete normalized.backend.openedu.apiToken;
        delete normalized.backend.moodle.apiToken;
        return normalized;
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
            const payload = await storageGet([STORAGE_KEY, LEGACY_KEY, 'stickCollapsedMode']);
            const rawLegacyMode = payload.stickCollapsedMode;
            const applyLegacyMode = (obj, hasExplicit) => {
                if ((rawLegacyMode === 'strip' || rawLegacyMode === 'hidden') && !hasExplicit) {
                    return Object.assign({}, obj || {}, {
                        openedu: Object.assign({}, obj?.openedu || {}, { collapsedMode: rawLegacyMode })
                    });
                }
                return obj;
            };
            if (payload[STORAGE_KEY]) {
                const rawV2 = payload[STORAGE_KEY];
                const rawMode = rawV2?.openedu?.collapsedMode ?? rawV2?.openedu?.stickCollapsedMode ?? rawV2?.stickCollapsedMode;
                const hasExplicit = rawMode === 'strip' || rawMode === 'hidden';
                const normalized = normalizeSettings(applyLegacyMode(rawV2, hasExplicit));
                const nextLegacy = toLegacySettings(normalized);
                if (JSON.stringify(payload[LEGACY_KEY] || null) !== JSON.stringify(nextLegacy)) {
                    await storageSet({ [LEGACY_KEY]: nextLegacy });
                }
                return normalized;
            }
            const defaults = normalizeSettings(applyLegacyMode(createDefaultSettings(), false));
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

    async function updateSettings(mutatorFn) {
        const current = await getSettings();
        const draft = deepClone(current);
        const mutated = typeof mutatorFn === 'function' ? mutatorFn(draft) : draft;
        return saveSettings(mutated && typeof mutated === 'object' ? mutated : draft);
    }

    async function clearBackendApiBaseUrl(platform) {
        const selected = platform === 'moodle' ? 'moodle' : 'openedu';
        return updateSettings((draft) => {
            const defaultUrl = DEFAULT_SETTINGS.backend[selected].apiBaseUrl;
            const prevUrl = draft.backend[selected].apiBaseUrl || defaultUrl;
            const originChanged = !isSameBackendOrigin(prevUrl, defaultUrl);
            draft.backend[selected].apiBaseUrl = defaultUrl;
            if (originChanged) {
                draft.backend[selected].apiToken = '';
                if (selected === 'openedu') {
                    draft.onboarding.moodleOnly = true;
                    if (draft.backend.moodle?.tokenInheritedFromLegacy) {
                        draft.backend.moodle.apiToken = '';
                        draft.backend.moodle.tokenInheritedFromLegacy = false;
                    }
                }
            }
            return draft;
        });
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
        const key = platform === 'moodle' ? 'moodle' : (platform === 'stepik' ? 'stepik' : 'openedu');
        return normalized.platforms[key].enabled !== false;
    }

    function setPlatformEnabled(settings, platform, enabled) {
        const normalized = normalizeSettings(settings);
        const key = platform === 'moodle' ? 'moodle' : (platform === 'stepik' ? 'stepik' : 'openedu');
        normalized.platforms[key].enabled = Boolean(enabled);
        if (key === 'moodle' && normalized.moodle && Object.prototype.hasOwnProperty.call(normalized.moodle, 'enabled')) {
            delete normalized.moodle.enabled;
        }
        if (key === 'stepik' && normalized.stepik && Object.prototype.hasOwnProperty.call(normalized.stepik, 'enabled')) {
            delete normalized.stepik.enabled;
        }
        return normalized;
    }

    global.ParamExtSettings = {
        STORAGE_KEY,
        hasConsent: async () => (await storageGet('moodushConsentV1')).moodushConsentV1?.accepted === true,
        LEGACY_KEY,
        DEFAULT_SETTINGS,
        validateBackendUrl,
        getUrlOrigin,
        isSameBackendOrigin,
        normalizeSettings,
        toLegacySettings,
        toPublicSettings,
        getSettings,
        saveSettings,
        updateSettings,
        clearBackendApiBaseUrl,
        isPlatformEnabled,
        setPlatformEnabled,
        serializeHotkey,
        parseHotkey,
        hotkeyMatches,
        getBackendByPlatform
    };
})(globalThis);
