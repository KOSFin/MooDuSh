(function (root, factory) {
    const api = factory(root);
    if (typeof module === 'object' && module.exports) {
        module.exports = api;
    }
    root.MoodushSettingsFacade = api;
})(typeof globalThis !== 'undefined' ? globalThis : (typeof self !== 'undefined' ? self : this), function (global) {
    'use strict';

    const STORAGE_KEY = 'paramExtPlatformSettingsV2';
    const LEGACY_KEY = 'paramExtSettings';
    const PRIVATE_OPENEDU_CACHE_KEYS = [
        'paramExtOpeneduStatsCache',
        'moodushOpeneduPrivateCache',
        'openeduStatsCache'
    ];

    const DEFAULT_BACKEND_CONFIG = {
        apiBaseUrl: 'https://syncshare.naloaty.me/api',
        apiToken: '',
        requestTimeoutMs: 4000
    };

    function getBuildConfig() {
        return (global && global.ParamExtBuildConfig && typeof global.ParamExtBuildConfig === 'object')
            ? global.ParamExtBuildConfig
            : {};
    }

    function deepClone(obj) {
        return JSON.parse(JSON.stringify(obj));
    }

    function normalizeUrl(value) {
        if (typeof value !== 'string') {
            return '';
        }
        return value.trim().replace(/\/+$/, '');
    }

    function getDefaultOpeneduApiBaseUrl() {
        const buildConfig = getBuildConfig();
        return normalizeUrl(buildConfig.openeduApiBaseUrl) || DEFAULT_BACKEND_CONFIG.apiBaseUrl;
    }

    function getDefaultMoodleApiBaseUrl() {
        const buildConfig = getBuildConfig();
        return normalizeUrl(buildConfig.moodleApiBaseUrl) || DEFAULT_BACKEND_CONFIG.apiBaseUrl;
    }

    function createDefaultSettings() {
        return {
            platforms: {
                openedu: { enabled: true },
                moodle: { enabled: true }
            },
            backend: {
                moodle: Object.assign(deepClone(DEFAULT_BACKEND_CONFIG), {
                    apiBaseUrl: getDefaultMoodleApiBaseUrl()
                }),
                openedu: Object.assign(deepClone(DEFAULT_BACKEND_CONFIG), {
                    apiBaseUrl: getDefaultOpeneduApiBaseUrl()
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

    function getRefreshPolicy(openedu) {
        const cfg = openedu && typeof openedu === 'object' ? openedu : {};
        if (cfg.activeTabRefreshEnabled) {
            return 'after_submit_or_empty';
        }
        if (cfg.activeTabPostSubmitRefreshEnabled) {
            return 'after_submit';
        }
        return 'never';
    }

    function applyRefreshPolicy(openedu, policy) {
        const target = openedu && typeof openedu === 'object' ? openedu : {};
        if (policy === 'never') {
            target.activeTabRefreshEnabled = false;
            target.activeTabPostSubmitRefreshEnabled = false;
        } else if (policy === 'after_submit') {
            target.activeTabRefreshEnabled = false;
            target.activeTabPostSubmitRefreshEnabled = true;
        } else {
            target.activeTabRefreshEnabled = true;
            target.activeTabPostSubmitRefreshEnabled = true;
        }
        return target;
    }

    function getAutoAccuracyPolicy(openedu) {
        const cfg = openedu && typeof openedu === 'object' ? openedu : {};
        if (!cfg.autoUseSimilarAnswers) {
            return 'verified_only';
        }
        if (cfg.autoUseFallbackAnswers) {
            return 'allow_fallback';
        }
        return 'verified_and_similar';
    }

    function applyAutoAccuracyPolicy(openedu, policy) {
        const target = openedu && typeof openedu === 'object' ? openedu : {};
        if (policy === 'allow_fallback') {
            target.autoUseSimilarAnswers = true;
            target.autoUseFallbackAnswers = true;
        } else if (policy === 'verified_and_similar') {
            target.autoUseSimilarAnswers = true;
            target.autoUseFallbackAnswers = false;
        } else {
            target.autoUseSimilarAnswers = false;
            target.autoUseFallbackAnswers = false;
        }
        return target;
    }

    function getAutoAdvancePolicy(openedu) {
        const cfg = openedu && typeof openedu === 'object' ? openedu : {};
        if (!cfg.autoAdvanceEnabled) {
            return 'off';
        }
        return cfg.requiredCompletionOnly !== false ? 'after_completion' : 'always';
    }

    function applyAutoAdvancePolicy(openedu, policy) {
        const target = openedu && typeof openedu === 'object' ? openedu : {};
        if (policy === 'always') {
            target.autoAdvanceEnabled = true;
            target.requiredCompletionOnly = false;
        } else if (policy === 'after_completion') {
            target.autoAdvanceEnabled = true;
            target.requiredCompletionOnly = true;
        } else {
            target.autoAdvanceEnabled = false;
        }
        return target;
    }

    function normalizeSettings(raw) {
        const next = createDefaultSettings();
        const source = raw && typeof raw === 'object' ? raw : {};

        // Explicitly drop legacy activePlatform — never interpret it as disabling the other LMS.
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
                    if (!current || typeof current !== 'object') {
                        return;
                    }
                    const cleanedUrl = normalizeUrl(current.apiBaseUrl);
                    if (cleanedUrl.length > 0) {
                        next.backend[platform].apiBaseUrl = cleanedUrl;
                    }
                    if (typeof current.apiToken === 'string') {
                        next.backend[platform].apiToken = current.apiToken.trim();
                    }
                    next.backend[platform].requestTimeoutMs = Math.max(
                        1000,
                        toNumberOrFallback(current.requestTimeoutMs, next.backend[platform].requestTimeoutMs)
                    );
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
                const timeoutMs = Math.max(
                    1000,
                    toNumberOrFallback(backend.requestTimeoutMs, next.backend.openedu.requestTimeoutMs)
                );
                next.backend.moodle.requestTimeoutMs = timeoutMs;
                next.backend.openedu.requestTimeoutMs = timeoutMs;
            }
        }

        if (source.moodle && typeof source.moodle === 'object') {
            const moodle = source.moodle;
            if (moodle.mode === 'wand' || moodle.mode === 'autoInsert' || moodle.mode === 'autoSolve') {
                next.moodle.mode = moodle.mode;
            }
            next.moodle.wandHotkey = normalizeHotkey(moodle.wandHotkey, next.moodle.wandHotkey);
            next.moodle.insertHotkey = normalizeHotkey(moodle.insertHotkey, next.moodle.insertHotkey);
            next.moodle.autoInsertOnLoad = moodle.autoInsertOnLoad !== false;
            if (typeof moodle.nextButtonText === 'string' && moodle.nextButtonText.trim().length > 0) {
                next.moodle.nextButtonText = moodle.nextButtonText.trim();
            }
            next.moodle.autoSolving = Boolean(moodle.autoSolving);
            next.moodle.hideWidgetByDefault = Boolean(moodle.hideWidgetByDefault);
        }

        if (source.openedu && typeof source.openedu === 'object') {
            const openedu = source.openedu;
            if (openedu.mode === 'stick' || openedu.mode === 'assist' || openedu.mode === 'autoSolve') {
                next.openedu.mode = openedu.mode;
            }
            if (openedu.backendVersion === 'v1' || openedu.backendVersion === 'v2') {
                next.openedu.backendVersion = openedu.backendVersion;
            }
            next.openedu.stickHotkey = normalizeHotkey(openedu.stickHotkey, next.openedu.stickHotkey);
            if (openedu.collapsedMode === 'strip' || openedu.collapsedMode === 'hidden') {
                next.openedu.collapsedMode = openedu.collapsedMode;
            }
            if (Object.prototype.hasOwnProperty.call(openedu, 'autoAdvanceEnabled')) {
                next.openedu.autoAdvanceEnabled = Boolean(openedu.autoAdvanceEnabled);
            }
            if (Object.prototype.hasOwnProperty.call(openedu, 'activeTabRefreshEnabled')) {
                next.openedu.activeTabRefreshEnabled = Boolean(openedu.activeTabRefreshEnabled);
            }
            if (Object.prototype.hasOwnProperty.call(openedu, 'activeTabPostSubmitRefreshEnabled')) {
                next.openedu.activeTabPostSubmitRefreshEnabled = Boolean(openedu.activeTabPostSubmitRefreshEnabled);
            }
            if (typeof openedu.refreshPolicy === 'string') {
                applyRefreshPolicy(next.openedu, openedu.refreshPolicy);
            }
            if (Object.prototype.hasOwnProperty.call(openedu, 'requiredCompletionOnly')) {
                next.openedu.requiredCompletionOnly = Boolean(openedu.requiredCompletionOnly);
            }
            if (typeof openedu.autoAdvancePolicy === 'string') {
                applyAutoAdvancePolicy(next.openedu, openedu.autoAdvancePolicy);
            }
            if (Object.prototype.hasOwnProperty.call(openedu, 'showFallbackStats')) {
                next.openedu.showFallbackStats = Boolean(openedu.showFallbackStats);
            }
            if (Object.prototype.hasOwnProperty.call(openedu, 'autoUseSimilarAnswers')) {
                next.openedu.autoUseSimilarAnswers = Boolean(openedu.autoUseSimilarAnswers);
            }
            if (Object.prototype.hasOwnProperty.call(openedu, 'autoUseFallbackAnswers')) {
                next.openedu.autoUseFallbackAnswers = Boolean(openedu.autoUseFallbackAnswers);
            }
            if (typeof openedu.autoAccuracyPolicy === 'string') {
                applyAutoAccuracyPolicy(next.openedu, openedu.autoAccuracyPolicy);
            }
            // Enforce invariant: fallback auto-use requires similar auto-use (RFC §1.5).
            if (!next.openedu.autoUseSimilarAnswers) {
                next.openedu.autoUseFallbackAnswers = false;
            }
            if (Object.prototype.hasOwnProperty.call(openedu, 'autoCheckAnswers')) {
                next.openedu.autoCheckAnswers = Boolean(openedu.autoCheckAnswers);
            }
            if (openedu.missingAnswerAction === 'stop' || openedu.missingAnswerAction === 'advance' || openedu.missingAnswerAction === 'alert') {
                next.openedu.missingAnswerAction = openedu.missingAnswerAction;
            }
            next.openedu.autoAdvanceDelayMs = Math.max(
                500,
                toNumberOrFallback(openedu.autoAdvanceDelayMs, next.openedu.autoAdvanceDelayMs)
            );
        }

        if (source.onboarding && typeof source.onboarding === 'object') {
            next.onboarding.privacyAccepted = Boolean(source.onboarding.privacyAccepted);
            next.onboarding.allowTechnicalDataCollection = source.onboarding.allowTechnicalDataCollection !== false;
            next.onboarding.completed = Boolean(source.onboarding.completed);
            next.onboarding.moodleOnly = Boolean(source.onboarding.moodleOnly);
        }

        if (source.ui && typeof source.ui === 'object') {
            if (['openedu', 'moodle', 'stats', 'diagnostics'].includes(source.ui.lastTab)) {
                next.ui.lastTab = source.ui.lastTab;
            }
            if (['auto', 'light', 'dark'].includes(source.ui.theme)) {
                next.ui.theme = source.ui.theme;
            }
        }

        if (source.diagnostics && typeof source.diagnostics === 'object') {
            next.diagnostics.openeduDebugOverlay = Boolean(source.diagnostics.openeduDebugOverlay);
        }

        const defaultOpeneduUrl = getDefaultOpeneduApiBaseUrl();
        const defaultMoodleUrl = getDefaultMoodleApiBaseUrl();
        const openeduTokenMissing = !next.backend.openedu.apiToken;
        const onboardingIncomplete = !next.onboarding.completed;
        if (
            onboardingIncomplete
            && openeduTokenMissing
            && defaultOpeneduUrl
            && defaultOpeneduUrl !== defaultMoodleUrl
            && next.backend.openedu.apiBaseUrl === defaultMoodleUrl
        ) {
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

    function getChromeStorage(overrideStorage) {
        if (overrideStorage) {
            return overrideStorage;
        }
        return (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local)
            ? chrome.storage.local
            : null;
    }

    function storageGet(key, overrideStorage) {
        const store = getChromeStorage(overrideStorage);
        if (!store || typeof store.get !== 'function') {
            return Promise.resolve({});
        }
        return new Promise((resolve, reject) => {
            let settled = false;
            const done = (result) => {
                if (settled) return;
                settled = true;
                const lastError = typeof chrome !== 'undefined' ? chrome.runtime?.lastError : null;
                if (lastError) {
                    reject(lastError);
                    return;
                }
                resolve(result || {});
            };
            try {
                const maybePromise = store.get(key, done);
                if (maybePromise && typeof maybePromise.then === 'function') {
                    maybePromise.then(done, (err) => {
                        if (!settled) {
                            settled = true;
                            reject(err);
                        }
                    });
                }
            } catch (err) {
                reject(err);
            }
        });
    }

    function storageSet(value, overrideStorage) {
        const store = getChromeStorage(overrideStorage);
        if (!store || typeof store.set !== 'function') {
            return Promise.resolve();
        }
        return new Promise((resolve, reject) => {
            let settled = false;
            const done = () => {
                if (settled) return;
                settled = true;
                const lastError = typeof chrome !== 'undefined' ? chrome.runtime?.lastError : null;
                if (lastError) {
                    reject(lastError);
                    return;
                }
                resolve();
            };
            try {
                const maybePromise = store.set(value, done);
                if (maybePromise && typeof maybePromise.then === 'function') {
                    maybePromise.then(done, (err) => {
                        if (!settled) {
                            settled = true;
                            reject(err);
                        }
                    });
                }
            } catch (err) {
                reject(err);
            }
        });
    }

    function storageRemove(keys, overrideStorage) {
        const store = getChromeStorage(overrideStorage);
        if (!store || typeof store.remove !== 'function') {
            return Promise.resolve();
        }
        return new Promise((resolve) => {
            let settled = false;
            const done = () => {
                if (!settled) {
                    settled = true;
                    resolve();
                }
            };
            try {
                const maybePromise = store.remove(keys, done);
                if (maybePromise && typeof maybePromise.then === 'function') {
                    maybePromise.then(done, done);
                }
            } catch (_) {
                done();
            }
        });
    }

    async function migrateFromLegacy(overrideStorage) {
        try {
            const payload = await storageGet(LEGACY_KEY, overrideStorage);
            const legacy = payload[LEGACY_KEY];
            if (!legacy || typeof legacy !== 'object') {
                return null;
            }

            const migrated = createDefaultSettings();
            if (legacy.mode === 'wand' || legacy.mode === 'autoInsert' || legacy.mode === 'autoSolve') {
                migrated.moodle.mode = legacy.mode;
            }
            if (typeof legacy.wandKey === 'string' && legacy.wandKey.trim().length > 0) {
                migrated.moodle.wandHotkey = legacy.wandKey.trim();
            }
            if (typeof legacy.insertKey === 'string' && legacy.insertKey.trim().length > 0) {
                migrated.moodle.insertHotkey = legacy.insertKey.trim();
            }
            if (Object.prototype.hasOwnProperty.call(legacy, 'autoInsertOnLoad')) {
                migrated.moodle.autoInsertOnLoad = legacy.autoInsertOnLoad !== false;
            }
            if (typeof legacy.nextBtnText === 'string' && legacy.nextBtnText.trim().length > 0) {
                migrated.moodle.nextButtonText = legacy.nextBtnText.trim();
            }
            if (typeof legacy.moodleEnabled === 'boolean') {
                migrated.platforms.moodle.enabled = legacy.moodleEnabled;
            }
            migrated.onboarding.privacyAccepted = Boolean(legacy.privacyPolicyAcceptedByUser);
            migrated.onboarding.allowTechnicalDataCollection = legacy.allowTechnicalDataCollection !== false;
            migrated.onboarding.completed = Boolean(legacy.privacyPolicyAcceptedByUser && legacy.backend?.apiToken);
            migrated.onboarding.moodleOnly = false;
            if (legacy.backend && typeof legacy.backend === 'object') {
                const cleanedUrl = normalizeUrl(legacy.backend.apiBaseUrl);
                if (cleanedUrl.length > 0) {
                    migrated.backend.moodle.apiBaseUrl = cleanedUrl;
                    migrated.backend.openedu.apiBaseUrl = cleanedUrl;
                }
                if (typeof legacy.backend.apiToken === 'string') {
                    const token = legacy.backend.apiToken.trim();
                    migrated.backend.moodle.apiToken = token;
                    migrated.backend.openedu.apiToken = token;
                }
                const timeoutMs = Math.max(
                    1000,
                    toNumberOrFallback(legacy.backend.requestTimeoutMs, migrated.backend.openedu.requestTimeoutMs)
                );
                migrated.backend.moodle.requestTimeoutMs = timeoutMs;
                migrated.backend.openedu.requestTimeoutMs = timeoutMs;
            }
            migrated.moodle.autoSolving = Boolean(legacy.autoSolving);

            await storageSet({
                [STORAGE_KEY]: migrated,
                [LEGACY_KEY]: toLegacySettings(migrated)
            }, overrideStorage);
            return migrated;
        } catch (_) {
            return null;
        }
    }

    async function getSettings(overrideStorage) {
        try {
            const payload = await storageGet([STORAGE_KEY, LEGACY_KEY], overrideStorage);
            if (payload[STORAGE_KEY]) {
                const normalized = normalizeSettings(payload[STORAGE_KEY]);
                const nextLegacy = toLegacySettings(normalized);
                if (JSON.stringify(payload[LEGACY_KEY] || null) !== JSON.stringify(nextLegacy)) {
                    await storageSet({ [LEGACY_KEY]: nextLegacy }, overrideStorage);
                }
                return normalized;
            }

            const migrated = await migrateFromLegacy(overrideStorage);
            if (migrated) {
                return normalizeSettings(migrated);
            }

            const defaults = createDefaultSettings();
            await storageSet({
                [STORAGE_KEY]: defaults,
                [LEGACY_KEY]: toLegacySettings(defaults)
            }, overrideStorage);
            return deepClone(defaults);
        } catch (_) {
            return createDefaultSettings();
        }
    }

    async function saveSettings(settings, overrideStorage) {
        const normalized = normalizeSettings(settings);
        await storageSet({
            [STORAGE_KEY]: normalized,
            [LEGACY_KEY]: toLegacySettings(normalized)
        }, overrideStorage);
        return normalized;
    }

    async function clearBackendApiBaseUrl(platform, overrideStorage) {
        const selected = platform === 'moodle' ? 'moodle' : 'openedu';
        const payload = await storageGet(STORAGE_KEY, overrideStorage);
        const raw = payload[STORAGE_KEY] && typeof payload[STORAGE_KEY] === 'object'
            ? deepClone(payload[STORAGE_KEY])
            : {};

        if (raw.backend && typeof raw.backend === 'object') {
            if (raw.backend[selected] && typeof raw.backend[selected] === 'object') {
                delete raw.backend[selected].apiBaseUrl;
            }
            if (Object.prototype.hasOwnProperty.call(raw.backend, 'apiBaseUrl')) {
                delete raw.backend.apiBaseUrl;
            }
        }

        const normalized = normalizeSettings(raw);
        await storageSet({
            [STORAGE_KEY]: normalized,
            [LEGACY_KEY]: toLegacySettings(normalized)
        }, overrideStorage);
        return normalized;
    }

    function isPlatformEnabled(settings, platform) {
        const normalized = normalizeSettings(settings);
        const key = platform === 'moodle' ? 'moodle' : 'openedu';
        return normalized.platforms[key].enabled !== false;
    }

    function setPlatformEnabled(settings, platform, enabled) {
        const normalized = normalizeSettings(settings);
        const key = platform === 'moodle' ? 'moodle' : 'openedu';
        normalized.platforms[key].enabled = Boolean(enabled);
        return normalized;
    }

    /**
     * Safe connection status DTO for UI rendering — never exposes raw apiToken.
     */
    function getConnectionStatus(settings) {
        const normalized = normalizeSettings(settings);
        const openeduBackend = normalized.backend.openedu || {};
        const defaultUrl = getDefaultOpeneduApiBaseUrl();
        const currentUrl = normalizeUrl(openeduBackend.apiBaseUrl) || defaultUrl;
        const connected = Boolean(openeduBackend.apiToken && openeduBackend.apiToken.trim().length > 0);
        return {
            platform: 'openedu',
            connected,
            isCustomBackend: Boolean(currentUrl && defaultUrl && currentUrl !== defaultUrl),
            apiBaseUrl: currentUrl,
            backendVersion: normalized.openedu.backendVersion || 'v2',
            moodleOnly: Boolean(normalized.onboarding.moodleOnly && !connected)
        };
    }

    /**
     * Validate and atomically replace OpenEdu credential.
     * Never writes to storage unless verifyFn (if provided) resolves with { ok: true }.
     */
    async function replaceCredential(options) {
        const opts = options && typeof options === 'object' ? options : {};
        const token = typeof opts.token === 'string' ? opts.token.trim() : '';
        if (!token) {
            return {
                ok: false,
                code: 'empty_token',
                status: 0,
                error: 'Введите токен из @paramext_bot'
            };
        }

        const current = opts.currentSettings
            ? normalizeSettings(opts.currentSettings)
            : await getSettings(opts.storage);
        const defaultUrl = getDefaultOpeneduApiBaseUrl();
        const targetUrl = Object.prototype.hasOwnProperty.call(opts, 'apiBaseUrl')
            ? (normalizeUrl(opts.apiBaseUrl) || defaultUrl)
            : (normalizeUrl(current.backend.openedu.apiBaseUrl) || defaultUrl);
        const targetVersion = (opts.backendVersion === 'v1' || opts.backendVersion === 'v2')
            ? opts.backendVersion
            : (current.openedu.backendVersion || 'v2');

        if (typeof opts.verifyFn === 'function') {
            let verification;
            try {
                verification = await opts.verifyFn({
                    token,
                    apiBaseUrl: targetUrl,
                    backendVersion: targetVersion
                });
            } catch (err) {
                return {
                    ok: false,
                    code: 'network_error',
                    status: 0,
                    error: (err && err.message) ? String(err.message) : 'Сервер временно недоступен'
                };
            }
            if (!verification || verification.ok !== true) {
                return {
                    ok: false,
                    code: verification?.code || (verification?.status === 401 ? 'invalid_token' : 'verify_failed'),
                    status: Number(verification?.status || 0),
                    error: verification?.error || (verification?.status === 401
                        ? 'Токен не подошёл — получите новый в @paramext_bot'
                        : 'Не удалось проверить подключение к серверу')
                };
            }
        }

        const next = deepClone(current);
        next.backend.openedu.apiToken = token;
        next.backend.openedu.apiBaseUrl = targetUrl;
        next.openedu.backendVersion = targetVersion;
        next.onboarding.moodleOnly = false;
        next.onboarding.completed = Boolean(next.onboarding.privacyAccepted);
        const saved = await saveSettings(next, opts.storage);
        return {
            ok: true,
            settings: saved,
            connection: getConnectionStatus(saved)
        };
    }

    /**
     * Disconnect local OpenEdu token and clear private OpenEdu cache while preserving
     * Moodle settings, consents, theme, and other user preferences.
     */
    async function disconnect(options) {
        const opts = options && typeof options === 'object' ? options : {};
        const current = opts.currentSettings
            ? normalizeSettings(opts.currentSettings)
            : await getSettings(opts.storage);
        const next = deepClone(current);
        next.backend.openedu.apiToken = '';
        next.onboarding.moodleOnly = true;
        next.onboarding.completed = Boolean(next.onboarding.privacyAccepted);

        const saved = await saveSettings(next, opts.storage);
        const keysToClear = PRIVATE_OPENEDU_CACHE_KEYS.concat(
            Array.isArray(opts.privateCacheKeys) ? opts.privateCacheKeys : []
        );
        await storageRemove(keysToClear, opts.storage);

        return {
            ok: true,
            settings: saved,
            connection: getConnectionStatus(saved)
        };
    }

    function subscribe(listener, options) {
        if (typeof listener !== 'function') {
            return () => {};
        }
        const onChanged = options?.onChanged
            || (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged);
        if (!onChanged || typeof onChanged.addListener !== 'function') {
            return () => {};
        }
        const handler = (changes, areaName) => {
            if (areaName !== 'local' || !changes || !Object.prototype.hasOwnProperty.call(changes, STORAGE_KEY)) {
                return;
            }
            const change = changes[STORAGE_KEY];
            const nextSettings = normalizeSettings(change?.newValue);
            const prevSettings = change?.oldValue ? normalizeSettings(change.oldValue) : null;
            listener(nextSettings, prevSettings, change);
        };
        onChanged.addListener(handler);
        return () => {
            if (typeof onChanged.removeListener === 'function') {
                onChanged.removeListener(handler);
            }
        };
    }

    function serializeHotkey(event) {
        const parts = [];
        if (event.ctrlKey) parts.push('Ctrl');
        if (event.altKey) parts.push('Alt');
        if (event.shiftKey) parts.push('Shift');
        if (event.metaKey) parts.push('Meta');

        const keyCode = event.code || event.key;
        if (!keyCode) {
            return parts.join('+');
        }

        const blockedModifierOnly = [
            'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight',
            'ShiftLeft', 'ShiftRight', 'MetaLeft', 'MetaRight'
        ];
        if (blockedModifierOnly.includes(keyCode)) {
            return parts.join('+');
        }

        parts.push(keyCode);
        return parts.join('+');
    }

    function parseHotkey(raw) {
        const normalized = normalizeHotkey(raw, '');
        if (!normalized) {
            return { ctrl: false, alt: false, shift: false, meta: false, key: '' };
        }
        const chunks = normalized.split('+').map((chunk) => chunk.trim()).filter(Boolean);
        const parsed = { ctrl: false, alt: false, shift: false, meta: false, key: '' };
        for (const chunk of chunks) {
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
        if (!hotkey.key) {
            return false;
        }
        return (
            event.ctrlKey === hotkey.ctrl &&
            event.altKey === hotkey.alt &&
            event.shiftKey === hotkey.shift &&
            event.metaKey === hotkey.meta &&
            (event.code === hotkey.key || event.key === hotkey.key)
        );
    }

    function getBackendByPlatform(settings, platform) {
        const normalized = normalizeSettings(settings);
        const selected = platform === 'moodle' ? 'moodle' : 'openedu';
        return deepClone(normalized.backend[selected]);
    }

    return {
        STORAGE_KEY,
        LEGACY_KEY,
        PRIVATE_OPENEDU_CACHE_KEYS,
        DEFAULT_SETTINGS,
        createDefaultSettings,
        getDefaultOpeneduApiBaseUrl,
        getDefaultMoodleApiBaseUrl,
        normalizeSettings,
        toLegacySettings,
        getSettings,
        saveSettings,
        clearBackendApiBaseUrl,
        isPlatformEnabled,
        setPlatformEnabled,
        getRefreshPolicy,
        applyRefreshPolicy,
        getAutoAccuracyPolicy,
        applyAutoAccuracyPolicy,
        getAutoAdvancePolicy,
        applyAutoAdvancePolicy,
        getConnectionStatus,
        replaceCredential,
        disconnect,
        subscribe,
        serializeHotkey,
        parseHotkey,
        hotkeyMatches,
        getBackendByPlatform
    };
});
