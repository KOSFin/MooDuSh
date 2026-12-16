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
        'openeduStatsCache',
        'paramExtOpeneduCourseDiscoveryCache',
        'paramExtOpeneduPendingApplyEvents',
        'paramExtOpeneduUnknownQueue'
    ];

    const DEFAULT_BACKEND_CONFIG = {
        apiBaseUrl: 'https://syncshare.naloaty.me/api',
        apiToken: '',
        requestTimeoutMs: 4000
    };

    const mutationQueues = new WeakMap();
    let defaultMutationQueue = Promise.resolve();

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

    function getUrlOrigin(rawUrl) {
        if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
            return '';
        }
        try {
            return new URL(rawUrl.trim()).origin;
        } catch (_) {
            return '';
        }
    }

    function isSameBackendOrigin(urlA, urlB) {
        const originA = getUrlOrigin(urlA);
        const originB = getUrlOrigin(urlB);
        return Boolean(originA && originB && originA === originB);
    }

    function getDefaultOpeneduApiBaseUrl() {
        const buildConfig = getBuildConfig();
        return normalizeUrl(buildConfig.openeduApiBaseUrl) || DEFAULT_BACKEND_CONFIG.apiBaseUrl;
    }

    function getDefaultMoodleApiBaseUrl() {
        const buildConfig = getBuildConfig();
        return normalizeUrl(buildConfig.moodleApiBaseUrl) || DEFAULT_BACKEND_CONFIG.apiBaseUrl;
    }

    /**
     * Strict validation of backend API base URL (P0-1):
     * - Empty input means the default server.
     * - Non-empty input must be an absolute URL with https: (or http: strictly on localhost/127.0.0.1/[::1]).
     * - Userinfo (user:pass@), query (?...) and fragment (#...) are forbidden.
     */
    function validateBackendUrl(rawUrl, fallbackUrl) {
        const defaultUrl = normalizeUrl(fallbackUrl) || getDefaultOpeneduApiBaseUrl();
        const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
        if (!trimmed) {
            return {
                ok: true,
                normalized: defaultUrl,
                origin: getUrlOrigin(defaultUrl),
                isDefault: true,
                error: ''
            };
        }

        if (/[\u0000-\u001F\u007F\s]/.test(trimmed)) {
            return {
                ok: false,
                normalized: '',
                origin: '',
                isDefault: false,
                error: 'Адрес сервера не должен содержать пробелы или управляющие символы'
            };
        }

        let parsed;
        try {
            parsed = new URL(trimmed);
        } catch (_) {
            return {
                ok: false,
                normalized: '',
                origin: '',
                isDefault: false,
                error: 'Укажите полный адрес вида https://example.com/api'
            };
        }

        const isLocalDevHost = parsed.hostname === 'localhost'
            || parsed.hostname === '127.0.0.1'
            || parsed.hostname === '[::1]';
        const allowedProtocol = parsed.protocol === 'https:'
            || (parsed.protocol === 'http:' && isLocalDevHost);
        if (!allowedProtocol) {
            return {
                ok: false,
                normalized: '',
                origin: '',
                isDefault: false,
                error: 'Разрешён только HTTPS (или http://localhost для локальной разработки)'
            };
        }

        if (parsed.username || parsed.password) {
            return {
                ok: false,
                normalized: '',
                origin: '',
                isDefault: false,
                error: 'Адрес сервера не должен содержать логин или пароль'
            };
        }

        if (parsed.search || parsed.hash) {
            return {
                ok: false,
                normalized: '',
                origin: '',
                isDefault: false,
                error: 'Адрес сервера не должен содержать параметры (?query) или #фрагмент'
            };
        }

        if (!parsed.hostname) {
            return {
                ok: false,
                normalized: '',
                origin: '',
                isDefault: false,
                error: 'Укажите корректный домен сервера'
            };
        }

        const normalizedPath = (parsed.pathname || '').replace(/\/+$/, '');
        const normalized = parsed.origin + normalizedPath;
        return {
            ok: true,
            normalized,
            origin: parsed.origin,
            isDefault: normalized === defaultUrl,
            error: ''
        };
    }

    function createDefaultSettings() {
        return {
            platforms: {
                openedu: { enabled: true },
                moodle: { enabled: true }
            },
            backend: {
                moodle: Object.assign(deepClone(DEFAULT_BACKEND_CONFIG), {
                    apiBaseUrl: getDefaultMoodleApiBaseUrl(),
                    tokenInheritedFromLegacy: false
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
                wandHotkey: 'Alt+KeyS',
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

    function normalizeToggleHotkey(value, fallback) {
        const normalized = normalizeHotkey(value, fallback);
        if (normalized.toLowerCase() === 'escape' || normalized.toLowerCase() === 'esc') {
            return fallback;
        }
        return normalized;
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
            const defaultUrls = {
                moodle: getDefaultMoodleApiBaseUrl(),
                openedu: getDefaultOpeneduApiBaseUrl()
            };

            if (hasPlatformBackend) {
                ['moodle', 'openedu'].forEach((platform) => {
                    const current = backend[platform];
                    if (!current || typeof current !== 'object') {
                        return;
                    }
                    const validated = validateBackendUrl(current.apiBaseUrl, defaultUrls[platform]);
                    if (validated.ok && validated.normalized) {
                        next.backend[platform].apiBaseUrl = validated.normalized;
                    }
                    if (typeof current.apiToken === 'string') {
                        next.backend[platform].apiToken = current.apiToken.trim();
                    }
                    next.backend[platform].requestTimeoutMs = Math.max(
                        1000,
                        toNumberOrFallback(current.requestTimeoutMs, next.backend[platform].requestTimeoutMs)
                    );
                });
                next.backend.moodle.tokenInheritedFromLegacy = Boolean(
                    backend.moodle?.tokenInheritedFromLegacy
                    && next.backend.moodle.apiToken
                );
            } else {
                const validatedOpenedu = validateBackendUrl(backend.apiBaseUrl, defaultUrls.openedu);
                const validatedMoodle = validateBackendUrl(backend.apiBaseUrl, defaultUrls.moodle);
                if (validatedOpenedu.ok && validatedOpenedu.normalized) {
                    next.backend.openedu.apiBaseUrl = validatedOpenedu.normalized;
                }
                if (validatedMoodle.ok && validatedMoodle.normalized) {
                    next.backend.moodle.apiBaseUrl = validatedMoodle.normalized;
                }
                if (typeof backend.apiToken === 'string') {
                    const token = backend.apiToken.trim();
                    next.backend.openedu.apiToken = token;
                    next.backend.moodle.apiToken = token;
                    next.backend.moodle.tokenInheritedFromLegacy = Boolean(token);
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
            next.moodle.wandHotkey = normalizeToggleHotkey(moodle.wandHotkey, next.moodle.wandHotkey);
            next.moodle.insertHotkey = normalizeHotkey(moodle.insertHotkey, next.moodle.insertHotkey);
            next.moodle.autoInsertOnLoad = moodle.autoInsertOnLoad !== false;
            if (typeof moodle.nextButtonText === 'string' && moodle.nextButtonText.trim().length > 0) {
                next.moodle.nextButtonText = moodle.nextButtonText.trim();
            }
            // P1-5: autoSolving is strictly per-tab runtime state, never persisted as active across tabs/reloads.
            next.moodle.autoSolving = false;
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
            next.openedu.stickHotkey = normalizeToggleHotkey(openedu.stickHotkey, next.openedu.stickHotkey);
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

        return next;
    }

    /**
     * Legacy SyncShare bundle projection (paramExtSettings).
     * P1-4: when platforms.moodle.enabled is false, neutralize auto-actions in the legacy projection
     * while preserving real user preferences in paramExtPlatformSettingsV2.
     * P1-5: autoSolving is never persisted as true.
     */
    function toLegacySettings(raw) {
        const normalized = normalizeSettings(raw);
        const moodleEnabled = normalized.platforms.moodle.enabled !== false;
        return {
            mode: moodleEnabled ? normalized.moodle.mode : 'wand',
            wandKey: normalized.moodle.wandHotkey,
            insertKey: normalized.moodle.insertHotkey,
            autoInsertOnLoad: moodleEnabled ? normalized.moodle.autoInsertOnLoad : false,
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

    /**
     * P1-11: Public settings snapshot for tab broadcasts — strips secret tokens.
     */
    function toPublicSettings(raw) {
        const normalized = normalizeSettings(raw);
        const openeduHasToken = Boolean(normalized.backend.openedu.apiToken);
        const moodleHasToken = Boolean(normalized.backend.moodle.apiToken);
        normalized.backend.openedu.apiToken = '';
        normalized.backend.moodle.apiToken = '';
        normalized.backend.openedu.hasToken = openeduHasToken;
        normalized.backend.moodle.hasToken = moodleHasToken;
        return normalized;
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
                const maybePromise = store.remove(keys, done);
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

    function enqueueMutation(overrideStorage, taskFn) {
        const store = getChromeStorage(overrideStorage);
        const prev = store ? (mutationQueues.get(store) || Promise.resolve()) : defaultMutationQueue;
        const run = prev.catch(() => {}).then(taskFn);
        const tail = run.catch(() => {});
        if (store) {
            mutationQueues.set(store, tail);
        } else {
            defaultMutationQueue = tail;
        }
        return run;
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
                const validatedOpenedu = validateBackendUrl(legacy.backend.apiBaseUrl, getDefaultOpeneduApiBaseUrl());
                const validatedMoodle = validateBackendUrl(legacy.backend.apiBaseUrl, getDefaultMoodleApiBaseUrl());
                if (validatedOpenedu.ok && validatedOpenedu.normalized) {
                    migrated.backend.openedu.apiBaseUrl = validatedOpenedu.normalized;
                }
                if (validatedMoodle.ok && validatedMoodle.normalized) {
                    migrated.backend.moodle.apiBaseUrl = validatedMoodle.normalized;
                }
                if (typeof legacy.backend.apiToken === 'string') {
                    const token = legacy.backend.apiToken.trim();
                    migrated.backend.openedu.apiToken = token;
                    migrated.backend.moodle.apiToken = token;
                    migrated.backend.moodle.tokenInheritedFromLegacy = Boolean(token);
                }
                const timeoutMs = Math.max(
                    1000,
                    toNumberOrFallback(legacy.backend.requestTimeoutMs, migrated.backend.openedu.requestTimeoutMs)
                );
                migrated.backend.moodle.requestTimeoutMs = timeoutMs;
                migrated.backend.openedu.requestTimeoutMs = timeoutMs;
            }
            // P1-5: never resume old autoSolving flag on migration.
            migrated.moodle.autoSolving = false;

            await storageSet({
                [STORAGE_KEY]: migrated,
                [LEGACY_KEY]: toLegacySettings(migrated)
            }, overrideStorage);
            return migrated;
        } catch (_) {
            return null;
        }
    }

    async function readLatestSettingsRaw(overrideStorage) {
        const payload = await storageGet([STORAGE_KEY, LEGACY_KEY], overrideStorage);
        if (payload[STORAGE_KEY]) {
            return {
                settings: normalizeSettings(payload[STORAGE_KEY]),
                legacyInStore: payload[LEGACY_KEY] || null,
                hadV2: true
            };
        }
        const migrated = await migrateFromLegacy(overrideStorage);
        if (migrated) {
            return {
                settings: normalizeSettings(migrated),
                legacyInStore: toLegacySettings(migrated),
                hadV2: true
            };
        }
        const defaults = createDefaultSettings();
        return {
            settings: defaults,
            legacyInStore: null,
            hadV2: false
        };
    }

    async function getSettings(overrideStorage) {
        try {
            const { settings, legacyInStore, hadV2 } = await readLatestSettingsRaw(overrideStorage);
            const nextLegacy = toLegacySettings(settings);
            if (!hadV2) {
                await storageSet({
                    [STORAGE_KEY]: settings,
                    [LEGACY_KEY]: nextLegacy
                }, overrideStorage);
                return deepClone(settings);
            }
            if (JSON.stringify(legacyInStore) !== JSON.stringify(nextLegacy)) {
                await storageSet({ [LEGACY_KEY]: nextLegacy }, overrideStorage);
            }
            return settings;
        } catch (_) {
            return createDefaultSettings();
        }
    }

    async function saveSettings(settings, overrideStorage) {
        return enqueueMutation(overrideStorage, async () => {
            const normalized = normalizeSettings(settings);
            await storageSet({
                [STORAGE_KEY]: normalized,
                [LEGACY_KEY]: toLegacySettings(normalized)
            }, overrideStorage);
            return normalized;
        });
    }

    /**
     * P1-11: Serialized patch mutation against the latest stored revision.
     */
    async function updateSettings(mutatorFn, overrideStorage) {
        if (typeof mutatorFn !== 'function') {
            return getSettings(overrideStorage);
        }
        return enqueueMutation(overrideStorage, async () => {
            const { settings: current } = await readLatestSettingsRaw(overrideStorage);
            const draft = deepClone(current);
            const mutated = mutatorFn(draft);
            const candidate = (mutated && typeof mutated === 'object') ? mutated : draft;
            const normalized = normalizeSettings(candidate);
            await storageSet({
                [STORAGE_KEY]: normalized,
                [LEGACY_KEY]: toLegacySettings(normalized)
            }, overrideStorage);
            return normalized;
        });
    }

    /**
     * P0-1: Clearing/resetting backend API URL NEVER carries over a token across origins.
     */
    async function clearBackendApiBaseUrl(platform, overrideStorage) {
        const selected = platform === 'moodle' ? 'moodle' : 'openedu';
        const defaultUrl = selected === 'moodle'
            ? getDefaultMoodleApiBaseUrl()
            : getDefaultOpeneduApiBaseUrl();

        let shouldClearPrivateCache = false;
        const saved = await updateSettings((draft) => {
            const prevUrl = draft.backend?.[selected]?.apiBaseUrl || defaultUrl;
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
                    shouldClearPrivateCache = true;
                } else {
                    draft.backend.moodle.tokenInheritedFromLegacy = false;
                }
            }
            return draft;
        }, overrideStorage);

        if (shouldClearPrivateCache) {
            await storageRemove(PRIVATE_OPENEDU_CACHE_KEYS, overrideStorage);
        }

        return saved;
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
            origin: getUrlOrigin(currentUrl),
            backendVersion: normalized.openedu.backendVersion || 'v2',
            moodleOnly: Boolean(normalized.onboarding.moodleOnly && !connected)
        };
    }

    async function runWithTimeoutAndAbort(taskFn, timeoutMs, externalSignal) {
        if (externalSignal && externalSignal.aborted) {
            const err = new Error('Проверка отменена');
            err.code = 'aborted';
            throw err;
        }
        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        let timedOut = false;
        let timer = null;
        const onExternalAbort = () => {
            if (controller) {
                try { controller.abort(); } catch (_) {}
            }
        };
        if (externalSignal && typeof externalSignal.addEventListener === 'function') {
            externalSignal.addEventListener('abort', onExternalAbort, { once: true });
        }
        const limitMs = Math.max(500, Number(timeoutMs || 8000));
        const timeoutPromise = new Promise((_, reject) => {
            timer = setTimeout(() => {
                timedOut = true;
                if (controller) {
                    try { controller.abort(); } catch (_) {}
                }
                const err = new Error('Превышено время ожидания ответа сервера');
                err.code = 'timeout';
                reject(err);
            }, limitMs);
        });
        try {
            const result = await Promise.race([
                Promise.resolve().then(() => taskFn(controller ? controller.signal : undefined)),
                timeoutPromise
            ]);
            if (externalSignal && externalSignal.aborted) {
                const err = new Error('Проверка отменена');
                err.code = 'aborted';
                throw err;
            }
            return result;
        } catch (err) {
            if (externalSignal && externalSignal.aborted) {
                const abortErr = new Error('Проверка отменена');
                abortErr.code = 'aborted';
                throw abortErr;
            }
            if (timedOut) {
                const timeoutErr = new Error('Превышено время ожидания ответа сервера');
                timeoutErr.code = 'timeout';
                throw timeoutErr;
            }
            throw err;
        } finally {
            if (timer !== null) {
                clearTimeout(timer);
            }
            if (externalSignal && typeof externalSignal.removeEventListener === 'function') {
                externalSignal.removeEventListener('abort', onExternalAbort);
            }
        }
    }

    /**
     * P1-3 & P0-1: Validate and atomically replace OpenEdu credential.
     * - Requires opts.verifyFn (never blindly writes an unverified token).
     * - Strictly validates target URL.
     * - Respects timeoutMs & external AbortSignal.
     * - Applies write as a serialized patch against fresh storage and reports storage errors honestly.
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

        if (typeof opts.verifyFn !== 'function') {
            return {
                ok: false,
                code: 'verifier_required',
                status: 0,
                error: 'Невозможно сохранить токен без проверки авторизации'
            };
        }

        const current = opts.currentSettings
            ? normalizeSettings(opts.currentSettings)
            : await getSettings(opts.storage);
        const defaultUrl = getDefaultOpeneduApiBaseUrl();
        const rawTargetUrl = Object.prototype.hasOwnProperty.call(opts, 'apiBaseUrl')
            ? opts.apiBaseUrl
            : (current.backend.openedu.apiBaseUrl || defaultUrl);
        const validatedUrl = validateBackendUrl(rawTargetUrl, defaultUrl);
        if (!validatedUrl.ok) {
            return {
                ok: false,
                code: 'invalid_url',
                status: 0,
                error: validatedUrl.error
            };
        }

        const targetVersion = (opts.backendVersion === 'v1' || opts.backendVersion === 'v2')
            ? opts.backendVersion
            : (current.openedu.backendVersion || 'v2');

        let verification;
        try {
            verification = await runWithTimeoutAndAbort(
                (signal) => opts.verifyFn({
                    token,
                    apiBaseUrl: validatedUrl.normalized,
                    backendVersion: targetVersion,
                    signal
                }),
                opts.timeoutMs || 8000,
                opts.signal
            );
        } catch (err) {
            if (err && err.code === 'aborted') {
                return {
                    ok: false,
                    code: 'aborted',
                    status: 0,
                    error: 'Проверка отменена'
                };
            }
            if (err && err.code === 'timeout') {
                return {
                    ok: false,
                    code: 'timeout',
                    status: 0,
                    error: err.message
                };
            }
            return {
                ok: false,
                code: 'network_error',
                status: 0,
                error: (err && err.message) ? String(err.message) : 'Сервер временно недоступен'
            };
        }

        if (opts.signal && opts.signal.aborted) {
            return {
                ok: false,
                code: 'aborted',
                status: 0,
                error: 'Проверка отменена'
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

        try {
            const saved = await updateSettings((draft) => {
                draft.backend.openedu.apiToken = token;
                draft.backend.openedu.apiBaseUrl = validatedUrl.normalized;
                draft.openedu.backendVersion = targetVersion;
                draft.onboarding.moodleOnly = false;
                draft.onboarding.completed = Boolean(draft.onboarding.privacyAccepted);
                return draft;
            }, opts.storage);
            return {
                ok: true,
                settings: saved,
                connection: getConnectionStatus(saved)
            };
        } catch (err) {
            return {
                ok: false,
                code: 'storage_error',
                status: 0,
                error: (err && err.message) ? `Не удалось сохранить токен: ${err.message}` : 'Не удалось сохранить токен'
            };
        }
    }

    /**
     * P0-1: Change OpenEdu backend API URL/origin safely without ever sending an existing token
     * to a different origin.
     */
    async function changeBackendOrigin(options) {
        const opts = options && typeof options === 'object' ? options : {};
        const defaultUrl = getDefaultOpeneduApiBaseUrl();
        const validated = validateBackendUrl(opts.apiBaseUrl, defaultUrl);
        if (!validated.ok) {
            return {
                ok: false,
                code: 'invalid_url',
                status: 0,
                error: validated.error
            };
        }

        const current = await getSettings(opts.storage);
        const currentUrl = normalizeUrl(current.backend.openedu.apiBaseUrl) || defaultUrl;
        const originChanged = !isSameBackendOrigin(currentUrl, validated.normalized);
        const targetVersion = (opts.backendVersion === 'v1' || opts.backendVersion === 'v2')
            ? opts.backendVersion
            : (current.openedu.backendVersion || 'v2');
        const incomingToken = typeof opts.token === 'string' ? opts.token.trim() : '';

        if (originChanged) {
            if (incomingToken) {
                return replaceCredential({
                    token: incomingToken,
                    apiBaseUrl: validated.normalized,
                    backendVersion: targetVersion,
                    verifyFn: opts.verifyAuthFn || opts.verifyFn,
                    timeoutMs: opts.timeoutMs,
                    signal: opts.signal,
                    storage: opts.storage
                });
            }

            if (opts.allowDisconnectOnOriginChange !== true) {
                return {
                    ok: false,
                    code: 'token_required_for_new_origin',
                    status: 0,
                    targetOrigin: validated.origin,
                    targetUrl: validated.normalized,
                    error: `Для нового сервера ${validated.origin} нужен отдельный токен`
                };
            }

            if (typeof opts.verifyAvailabilityFn === 'function') {
                let availability;
                try {
                    availability = await runWithTimeoutAndAbort(
                        (signal) => opts.verifyAvailabilityFn({
                            apiBaseUrl: validated.normalized,
                            backendVersion: targetVersion,
                            signal
                        }),
                        opts.timeoutMs || 8000,
                        opts.signal
                    );
                } catch (err) {
                    return {
                        ok: false,
                        code: err?.code === 'aborted' ? 'aborted' : (err?.code === 'timeout' ? 'timeout' : 'network_error'),
                        status: 0,
                        error: err?.message || 'Сервер недоступен'
                    };
                }
                if (!availability || availability.ok !== true) {
                    return {
                        ok: false,
                        code: availability?.code || 'server_unreachable',
                        status: Number(availability?.status || 0),
                        error: availability?.error || 'Не удалось связаться с новым сервером'
                    };
                }
            }

            try {
                const saved = await updateSettings((draft) => {
                    draft.backend.openedu.apiBaseUrl = validated.normalized;
                    draft.backend.openedu.apiToken = '';
                    draft.openedu.backendVersion = targetVersion;
                    draft.onboarding.moodleOnly = true;
                    if (draft.backend.moodle?.tokenInheritedFromLegacy) {
                        draft.backend.moodle.apiToken = '';
                        draft.backend.moodle.tokenInheritedFromLegacy = false;
                    }
                    return draft;
                }, opts.storage);
                await storageRemove(PRIVATE_OPENEDU_CACHE_KEYS, opts.storage);
                return {
                    ok: true,
                    originChanged: true,
                    disconnected: true,
                    settings: saved,
                    connection: getConnectionStatus(saved)
                };
            } catch (err) {
                return {
                    ok: false,
                    code: 'storage_error',
                    status: 0,
                    error: (err && err.message) ? `Не удалось сменить сервер: ${err.message}` : 'Не удалось сменить сервер'
                };
            }
        }

        if (incomingToken) {
            return replaceCredential({
                token: incomingToken,
                apiBaseUrl: validated.normalized,
                backendVersion: targetVersion,
                verifyFn: opts.verifyAuthFn || opts.verifyFn,
                timeoutMs: opts.timeoutMs,
                signal: opts.signal,
                storage: opts.storage
            });
        }

        try {
            const saved = await updateSettings((draft) => {
                draft.backend.openedu.apiBaseUrl = validated.normalized;
                draft.openedu.backendVersion = targetVersion;
                return draft;
            }, opts.storage);
            return {
                ok: true,
                originChanged: false,
                disconnected: false,
                settings: saved,
                connection: getConnectionStatus(saved)
            };
        } catch (err) {
            return {
                ok: false,
                code: 'storage_error',
                status: 0,
                error: (err && err.message) ? `Не удалось сохранить адрес сервера: ${err.message}` : 'Не удалось сохранить адрес сервера'
            };
        }
    }

    /**
     * P1-7: Disconnect local OpenEdu token and clear private OpenEdu cache while preserving
     * independent Moodle settings, consents, theme, and other user preferences.
     * Clears inherited shared legacy token copy in backend.moodle without touching independent Moodle tokens.
     * Surfaces storage write/remove errors honestly.
     */
    async function disconnect(options) {
        const opts = options && typeof options === 'object' ? options : {};
        try {
            const saved = await updateSettings((draft) => {
                draft.backend.openedu.apiToken = '';
                draft.onboarding.moodleOnly = true;
                draft.onboarding.completed = Boolean(draft.onboarding.privacyAccepted);
                if (draft.backend.moodle?.tokenInheritedFromLegacy) {
                    draft.backend.moodle.apiToken = '';
                    draft.backend.moodle.tokenInheritedFromLegacy = false;
                }
                return draft;
            }, opts.storage);

            const keysToClear = PRIVATE_OPENEDU_CACHE_KEYS.concat(
                Array.isArray(opts.privateCacheKeys) ? opts.privateCacheKeys : []
            );
            await storageRemove(keysToClear, opts.storage);

            return {
                ok: true,
                settings: saved,
                connection: getConnectionStatus(saved)
            };
        } catch (err) {
            return {
                ok: false,
                code: 'storage_error',
                error: (err && err.message) ? `Не удалось полностью очистить данные: ${err.message}` : 'Не удалось полностью очистить данные'
            };
        }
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
        changeBackendOrigin,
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
