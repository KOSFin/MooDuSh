(function (root, factory) {
    const api = factory(root);
    if (typeof module === 'object' && module.exports) {
        module.exports = api;
    }
    root.MoodushSettingsFacade = api;
})(typeof globalThis !== 'undefined' ? globalThis : (typeof self !== 'undefined' ? self : this), function (global) {
    'use strict';

    const policy = global.MoodushMoodleAutoPolicy ||
        (typeof require === 'function' ? require('./moodle_auto_policy.js') : null);
    const STORAGE_KEY = 'paramExtPlatformSettingsV2';
    const CONSENT_KEY = 'moodushConsentV1';
    async function hasConsent(overrideStorage) {
        const payload = await storageGet(CONSENT_KEY, overrideStorage).catch(() => ({}));
        return payload[CONSENT_KEY]?.accepted === true;
    }
    const LEGACY_KEY = 'paramExtSettings';
    const OLD_SETTINGS_KEY = 'settings';
    const SETTINGS_PORT_NAME = 'moodush.settings.v3';
    const WORKER_PORT_TIMEOUT_MS = 10000;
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

    // Shared cross-realm symbol key so multiple independent facade instances sharing
    // one storage object serialize writes in strict FIFO order (P1-11).
    const SHARED_QUEUE_SYMBOL = Symbol.for('moodush.settings.mutationQueue');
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

    /**
     * P0-1: Migrate URL and credential strictly as a pair.
     * If a stored non-empty apiBaseUrl fails validation, fall back to defaultUrl and
     * NEVER carry the old origin's apiToken onto the default server.
     */
    function sanitizeBackendPair(rawUrl, rawToken, defaultUrl) {
        const trimmedUrl = typeof rawUrl === 'string' ? rawUrl.trim() : '';
        const trimmedToken = typeof rawToken === 'string' ? rawToken.trim() : '';
        const validated = validateBackendUrl(trimmedUrl, defaultUrl);
        if (trimmedUrl.length > 0 && !validated.ok) {
            return {
                apiBaseUrl: defaultUrl,
                apiToken: '',
                rejectedApiBaseUrl: trimmedUrl,
                urlRejected: true
            };
        }
        return {
            apiBaseUrl: validated.normalized || defaultUrl,
            apiToken: trimmedToken,
            rejectedApiBaseUrl: '',
            urlRejected: false
        };
    }

    function createDefaultSettings() {
        return {
            meta: {
                connectionRevision: 0
            },
            platforms: {
                openedu: { enabled: true },
                moodle: { enabled: true },
                stepik: { enabled: true }
            },
            backend: {
                moodle: Object.assign(deepClone(DEFAULT_BACKEND_CONFIG), {
                    apiBaseUrl: getDefaultMoodleApiBaseUrl(),
                    tokenInheritedFromLegacy: false,
                    rejectedApiBaseUrl: ''
                }),
                openedu: Object.assign(deepClone(DEFAULT_BACKEND_CONFIG), {
                    apiBaseUrl: getDefaultOpeneduApiBaseUrl(),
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
                autoPolicy: { allowPopularity: true, minVotes: 5, minDiff: 3, minPercent: 70 },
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

        if (source.meta && typeof source.meta === 'object') {
            next.meta.connectionRevision = Math.max(0, Math.floor(toNumberOrFallback(source.meta.connectionRevision, 0)));
        }

        // Explicitly drop legacy activePlatform — never interpret it as disabling the other LMS.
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

        const defaultOpeneduUrl = getDefaultOpeneduApiBaseUrl();
        const defaultMoodleUrl = getDefaultMoodleApiBaseUrl();

        if (source.backend && typeof source.backend === 'object') {
            const backend = source.backend;
            const hasPlatformBackend = backend.moodle || backend.openedu;
            const defaultUrls = {
                moodle: defaultMoodleUrl,
                openedu: defaultOpeneduUrl
            };

            if (hasPlatformBackend) {
                ['moodle', 'openedu'].forEach((platform) => {
                    const current = backend[platform];
                    if (!current || typeof current !== 'object') {
                        return;
                    }
                    const pair = sanitizeBackendPair(current.apiBaseUrl, current.apiToken, defaultUrls[platform]);
                    next.backend[platform].apiBaseUrl = pair.apiBaseUrl;
                    next.backend[platform].apiToken = pair.apiToken;
                    next.backend[platform].rejectedApiBaseUrl = pair.urlRejected
                        ? pair.rejectedApiBaseUrl
                        : (typeof current.rejectedApiBaseUrl === 'string' && !pair.apiToken ? current.rejectedApiBaseUrl.trim() : '');
                    next.backend[platform].requestTimeoutMs = Math.max(
                        1000,
                        toNumberOrFallback(current.requestTimeoutMs, next.backend[platform].requestTimeoutMs)
                    );
                });

                const hasExplicitInheritedFlag = backend.moodle && typeof backend.moodle === 'object'
                    && Object.prototype.hasOwnProperty.call(backend.moodle, 'tokenInheritedFromLegacy');
                if (hasExplicitInheritedFlag) {
                    next.backend.moodle.tokenInheritedFromLegacy = Boolean(
                        backend.moodle.tokenInheritedFromLegacy
                        && next.backend.moodle.apiToken
                    );
                } else {
                    // P1-7: Historical V2 migrated through v3.2.4 (no tokenInheritedFromLegacy flag)
                    // copied a single legacy secret into both backend.openedu and backend.moodle.
                    const openTok = next.backend.openedu.apiToken;
                    const moodleTok = next.backend.moodle.apiToken;
                    const sameOrigin = isSameBackendOrigin(next.backend.openedu.apiBaseUrl, next.backend.moodle.apiBaseUrl);
                    const bothDefault = next.backend.openedu.apiBaseUrl === defaultOpeneduUrl
                        && next.backend.moodle.apiBaseUrl === defaultMoodleUrl;
                    next.backend.moodle.tokenInheritedFromLegacy = Boolean(
                        openTok && moodleTok && openTok === moodleTok && (sameOrigin || bothDefault)
                    );
                }
            } else {
                const openPair = sanitizeBackendPair(backend.apiBaseUrl, backend.apiToken, defaultUrls.openedu);
                const moodlePair = sanitizeBackendPair(backend.apiBaseUrl, backend.apiToken, defaultUrls.moodle);
                next.backend.openedu.apiBaseUrl = openPair.apiBaseUrl;
                next.backend.openedu.apiToken = openPair.apiToken;
                next.backend.openedu.rejectedApiBaseUrl = openPair.rejectedApiBaseUrl;
                next.backend.moodle.apiBaseUrl = moodlePair.apiBaseUrl;
                next.backend.moodle.apiToken = moodlePair.apiToken;
                next.backend.moodle.rejectedApiBaseUrl = moodlePair.rejectedApiBaseUrl;
                next.backend.moodle.tokenInheritedFromLegacy = Boolean(moodlePair.apiToken);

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
            if (moodle.providerMode === 'auto' || moodle.providerMode === 'moodush' || moodle.providerMode === 'syncshare') {
                next.moodle.providerMode = moodle.providerMode;
            }
            if (moodle.displayMode === 'popover' || moodle.displayMode === 'sidebar') {
                next.moodle.displayMode = moodle.displayMode;
            }
            if (Object.prototype.hasOwnProperty.call(moodle, 'screenshotButtonEnabled')) {
                next.moodle.screenshotButtonEnabled = moodle.screenshotButtonEnabled === true;
            }
            next.moodle.wandHotkey = normalizeToggleHotkey(moodle.wandHotkey, next.moodle.wandHotkey);
            next.moodle.insertHotkey = normalizeHotkey(moodle.insertHotkey, next.moodle.insertHotkey);
            next.moodle.autoPolicy = policy?.normalizeAutoPolicySettings(moodle.autoPolicy) ||
                { ...next.moodle.autoPolicy, ...moodle.autoPolicy };
            next.moodle.autoInsertOnLoad = moodle.autoInsertOnLoad !== false;
            const delay = moodle.autoAdvanceDelayMs;
            if (typeof delay === 'number' || (typeof delay === 'string' && delay.trim())) {
                next.moodle.autoAdvanceDelayMs = Math.min(60000, Math.max(0,
                    Math.round(toNumberOrFallback(delay, next.moodle.autoAdvanceDelayMs))));
            }
            if (typeof moodle.nextButtonText === 'string' && moodle.nextButtonText.trim().length > 0) {
                next.moodle.nextButtonText = moodle.nextButtonText.trim();
            }
            // P1-5: autoSolving is strictly per-tab runtime state, never persisted as active across tabs/reloads.
            next.moodle.autoSolving = false;
            next.moodle.hideWidgetByDefault = Boolean(moodle.hideWidgetByDefault);
            // Migrate legacy moodle.enabled=false once into canonical platforms.moodle.enabled
            // without leaving stale moodle.enabled=false that would block future re-enable.
            if (moodle.enabled === false) {
                next.platforms.moodle.enabled = false;
            }
        }

        if (source.stepik && typeof source.stepik === 'object') {
            const stepik = source.stepik;
            if (stepik.displayMode === 'popover' || stepik.displayMode === 'sidebar') {
                next.stepik.displayMode = stepik.displayMode;
            }
            if (Object.prototype.hasOwnProperty.call(stepik, 'screenshotButtonEnabled')) {
                next.stepik.screenshotButtonEnabled = stepik.screenshotButtonEnabled === true;
            }
            next.stepik.wandHotkey = normalizeToggleHotkey(stepik.wandHotkey, next.stepik.wandHotkey);
            // Normalize an optional legacy stepik.enabled only if canonical flag is absent.
            if (!hasCanonicalStepikEnabled && typeof stepik.enabled === 'boolean') {
                next.platforms.stepik.enabled = stepik.enabled;
            }
        }

        if (source.openedu && typeof source.openedu === 'object') {
            const openedu = source.openedu;
            if (openedu.mode === 'stick' || openedu.mode === 'assist' || openedu.mode === 'autoSolve') {
                next.openedu.mode = openedu.mode;
            }
            if (openedu.displayMode === 'sidebar' || openedu.displayMode === 'popover') {
                next.openedu.displayMode = openedu.displayMode;
            }
            if (Object.prototype.hasOwnProperty.call(openedu, 'screenshotButtonEnabled')) {
                next.openedu.screenshotButtonEnabled = openedu.screenshotButtonEnabled === true;
            }
            if (openedu.backendVersion === 'v1' || openedu.backendVersion === 'v2') {
                next.openedu.backendVersion = openedu.backendVersion;
            }
            next.openedu.stickHotkey = normalizeToggleHotkey(openedu.stickHotkey, next.openedu.stickHotkey);
            const rawCollapsedMode = openedu.collapsedMode ?? openedu.stickCollapsedMode ?? source.stickCollapsedMode;
            if (rawCollapsedMode === 'strip' || rawCollapsedMode === 'hidden') {
                next.openedu.collapsedMode = rawCollapsedMode;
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
            if (['openedu', 'moodle', 'stepik', 'stats', 'diagnostics'].includes(source.ui.lastTab)) {
                next.ui.lastTab = source.ui.lastTab;
            }
            if (['auto', 'light', 'dark'].includes(source.ui.theme)) {
                next.ui.theme = source.ui.theme;
            }
        }

        if (source.diagnostics && typeof source.diagnostics === 'object') {
            next.diagnostics.openeduDebugOverlay = Boolean(source.diagnostics.openeduDebugOverlay);
        }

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

    /**
     * P1-11 & P2-11: Public settings snapshot for tab broadcasts — literally deletes apiToken properties.
     */
    function toPublicSettings(raw) {
        const normalized = normalizeSettings(raw);
        const openeduHasToken = Boolean(normalized.backend.openedu.apiToken);
        const moodleHasToken = Boolean(normalized.backend.moodle.apiToken);
        delete normalized.backend.openedu.apiToken;
        delete normalized.backend.moodle.apiToken;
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

    // Only the worker creates IDs, including when several tabs and the popup start together.
    let installPromise;
    async function getInstallId() {
        if (!isRunningInServiceWorker()) {
            const result = await mutateViaWorkerPort('getInstallId', {}, 4000);
            return result.installId;
        }
        if (!installPromise) installPromise = (async () => {
            const storage = global.chrome.storage.local;
            const { moodushInstallId } = await storage.get('moodushInstallId');
            if (typeof moodushInstallId === 'string' && /^[A-Za-z0-9_-]{32}$/.test(moodushInstallId))
                return moodushInstallId;
            const bytes = global.crypto.getRandomValues(new Uint8Array(24));
            const id = global.btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_');
            await storage.set({ moodushInstallId: id });
            return id;
        })().catch(error => { installPromise = null; throw error; });
        return installPromise;
    }

    async function installHeaders(url, headers = {}) {
        const result = {};
        let authorized = false;
        for (const [name, value] of Object.entries(headers || {})) {
            if (/^x-install-id$/i.test(name)) continue;
            if (/^(authorization|x-api-token)$/i.test(name) && value) authorized = true;
            result[name] = value;
        }
        try {
            const trusted = new URL(global.ParamExtBuildConfig?.openeduApiBaseUrl || 'https://paramext.ruka.me');
            if (authorized && trusted.protocol === 'https:' && new URL(url).origin === trusted.origin) {
                const id = await getInstallId();
                if (typeof id === 'string' && /^[A-Za-z0-9_-]{32}$/.test(id)) result['X-Install-Id'] = id;
            }
        } catch { /* Optional device statistics must never block the request. */ }
        return result;
    }

    function isRunningInServiceWorker() {
        return Boolean(
            (global && global.__MOODUSH_SETTINGS_WORKER__ === true)
            || (typeof window === 'undefined' && typeof self !== 'undefined' && typeof importScripts === 'function')
        );
    }

    function canUseWorkerPort(overrideStorage) {
        if (overrideStorage) return false;
        if (isRunningInServiceWorker()) return false;
        return Boolean(
            typeof chrome !== 'undefined'
            && chrome.runtime
            && typeof chrome.runtime.connect === 'function'
        );
    }

    let settingsPort = null;
    let settingsPortSeq = 0;
    const pendingPortRequests = new Map();

    function rejectAllPendingPortRequests(code, message) {
        const entries = Array.from(pendingPortRequests.entries());
        pendingPortRequests.clear();
        entries.forEach(([, pending]) => {
            clearTimeout(pending.timer);
            const err = new Error(message || code || 'worker_port_disconnected');
            err.code = code || 'worker_port_disconnected';
            pending.reject(err);
        });
    }

    function ensureSettingsPort() {
        if (settingsPort) {
            return settingsPort;
        }
        const port = chrome.runtime.connect({ name: SETTINGS_PORT_NAME });
        if (!port || typeof port.postMessage !== 'function') {
            const err = new Error('Не удалось подключиться к фоновому процессу');
            err.code = 'worker_port_unavailable';
            throw err;
        }
        if (port.onMessage && typeof port.onMessage.addListener === 'function') {
            port.onMessage.addListener((msg) => {
                if (!msg || typeof msg !== 'object' || !msg.requestId) return;
                const pending = pendingPortRequests.get(String(msg.requestId));
                if (!pending) return;
                pendingPortRequests.delete(String(msg.requestId));
                clearTimeout(pending.timer);
                pending.resolve(msg);
            });
        }
        if (port.onDisconnect && typeof port.onDisconnect.addListener === 'function') {
            port.onDisconnect.addListener(() => {
                if (settingsPort !== port) return;
                settingsPort = null;
                const lastErr = chrome.runtime?.lastError?.message;
                rejectAllPendingPortRequests(
                    'worker_port_disconnected',
                    lastErr || 'Соединение с фоновым процессом прервано'
                );
            });
        }
        settingsPort = port;
        return port;
    }

    /**
     * P1-11: Route settings writes strictly through the dedicated named runtime.Port
     * ('moodush.settings.v3') handled by background_worker.js, completely bypassing
     * the legacy Bus onMessage handler in commons.js.
     * NEVER falls back to local storage.local.set after connecting/sending via port!
     */
    async function mutateViaWorkerPort(op, payload, timeoutMs) {
        try {
            return await sendWorkerRequest(op, payload, timeoutMs);
        } catch (error) {
            if (error.code !== 'worker_port_disconnected' &&
                !(op === 'getInstallId' && error.code === 'worker_port_timeout')) throw error;
            return sendWorkerRequest(op, payload, timeoutMs);
        }
    }

    function sendWorkerRequest(op, payload, timeoutMs) {
        const effectiveTimeout = Math.max(1000, toNumberOrFallback(timeoutMs, WORKER_PORT_TIMEOUT_MS));
        return new Promise((resolve, reject) => {
            let port;
            try {
                port = ensureSettingsPort();
            } catch (err) {
                reject(err);
                return;
            }
            const requestId = 'ms_' + Date.now() + '_' + (++settingsPortSeq);
            const timer = setTimeout(() => {
                if (!pendingPortRequests.has(requestId)) return;
                pendingPortRequests.delete(requestId);
                const err = new Error('Таймаут записи настроек в фоновый процесс');
                err.code = 'worker_port_timeout';
                if (settingsPort === port) {
                    settingsPort = null;
                    rejectAllPendingPortRequests('worker_port_disconnected');
                    try { port.disconnect(); } catch {}
                }
                reject(err);
            }, effectiveTimeout);
            pendingPortRequests.set(requestId, { resolve, reject, timer });
            try {
                port.postMessage({
                    requestId,
                    op: String(op || ''),
                    payload: payload && typeof payload === 'object' ? payload : {}
                });
            } catch (err) {
                pendingPortRequests.delete(requestId);
                clearTimeout(timer);
                if (settingsPort === port) {
                    settingsPort = null;
                }
                const wrapped = new Error((err && err.message) ? String(err.message) : 'Ошибка отправки в фоновый процесс');
                wrapped.code = 'worker_port_post_failed';
                reject(wrapped);
            }
        });
    }

    /**
     * Cross-realm FIFO write queue stored on the storage object itself via Symbol.for,
     * guaranteeing two independent facade instances sharing one storage serialize mutations.
     */
    function enqueueMutation(overrideStorage, taskFn) {
        const store = getChromeStorage(overrideStorage);
        let prev = defaultMutationQueue;
        if (store && (typeof store === 'object' || typeof store === 'function')) {
            prev = store[SHARED_QUEUE_SYMBOL] || Promise.resolve();
        }
        const run = prev.catch(() => {}).then(taskFn);
        const tail = run.catch(() => {});
        if (store && (typeof store === 'object' || typeof store === 'function')) {
            try {
                store[SHARED_QUEUE_SYMBOL] = tail;
            } catch (_) {
                defaultMutationQueue = tail;
            }
        } else {
            defaultMutationQueue = tail;
        }
        return run;
    }

    /**
     * P1-11: Pure conversion of legacy paramExtSettings and/or oldest `settings` key to V2 structure.
     * Performs ZERO storage writes so callers never race with worker mutations.
     */
    function convertLegacyToV2(legacy, oldSettings) {
        const hasLegacy = Boolean(legacy && typeof legacy === 'object');
        const hasOld = Boolean(oldSettings && typeof oldSettings === 'object');
        if (!hasLegacy && !hasOld) {
            return null;
        }
        const migrated = createDefaultSettings();
        if (hasLegacy) {
            if (legacy.mode === 'wand' || legacy.mode === 'autoInsert' || legacy.mode === 'autoSolve') {
                migrated.moodle.mode = legacy.mode;
            }
            if (typeof legacy.wandKey === 'string' && legacy.wandKey.trim().length > 0) {
                migrated.moodle.wandHotkey = normalizeToggleHotkey(legacy.wandKey.trim(), migrated.moodle.wandHotkey);
            }
            if (typeof legacy.insertKey === 'string' && legacy.insertKey.trim().length > 0) {
                migrated.moodle.insertHotkey = legacy.insertKey.trim();
            }
            if (Object.prototype.hasOwnProperty.call(legacy, 'autoInsertOnLoad')) {
                migrated.moodle.autoInsertOnLoad = legacy.autoInsertOnLoad !== false;
            }
            if (legacy.autoAdvanceDelayMs != null) migrated.moodle.autoAdvanceDelayMs = legacy.autoAdvanceDelayMs;
            if (typeof legacy.nextBtnText === 'string' && legacy.nextBtnText.trim().length > 0) {
                migrated.moodle.nextButtonText = legacy.nextBtnText.trim();
            }
            if (typeof legacy.moodleEnabled === 'boolean') {
                migrated.platforms.moodle.enabled = legacy.moodleEnabled;
            }
        }

        const privacyAccepted = Boolean(
            (hasLegacy && legacy.privacyPolicyAcceptedByUser === true)
            || (hasOld && oldSettings.privacyPolicyAcceptedByUser === true)
        );
        let allowTechnical = false;
        if (hasLegacy && Object.prototype.hasOwnProperty.call(legacy, 'allowTechnicalDataCollection')) {
            allowTechnical = legacy.allowTechnicalDataCollection === true;
        } else if (hasOld && Object.prototype.hasOwnProperty.call(oldSettings, 'allowTechnicalDataCollection')) {
            allowTechnical = oldSettings.allowTechnicalDataCollection === true;
        }
        migrated.onboarding.privacyAccepted = privacyAccepted;
        migrated.onboarding.allowTechnicalDataCollection = allowTechnical;
        migrated.onboarding.moodleOnly = false;

        if (hasLegacy && legacy.backend && typeof legacy.backend === 'object') {
            const openPair = sanitizeBackendPair(legacy.backend.apiBaseUrl, legacy.backend.apiToken, getDefaultOpeneduApiBaseUrl());
            const moodlePair = sanitizeBackendPair(legacy.backend.apiBaseUrl, legacy.backend.apiToken, getDefaultMoodleApiBaseUrl());
            migrated.backend.openedu.apiBaseUrl = openPair.apiBaseUrl;
            migrated.backend.openedu.apiToken = openPair.apiToken;
            migrated.backend.openedu.rejectedApiBaseUrl = openPair.rejectedApiBaseUrl;
            migrated.backend.moodle.apiBaseUrl = moodlePair.apiBaseUrl;
            migrated.backend.moodle.apiToken = moodlePair.apiToken;
            migrated.backend.moodle.rejectedApiBaseUrl = moodlePair.rejectedApiBaseUrl;
            migrated.backend.moodle.tokenInheritedFromLegacy = Boolean(moodlePair.apiToken);

            const timeoutMs = Math.max(
                1000,
                toNumberOrFallback(legacy.backend.requestTimeoutMs, migrated.backend.openedu.requestTimeoutMs)
            );
            migrated.backend.moodle.requestTimeoutMs = timeoutMs;
            migrated.backend.openedu.requestTimeoutMs = timeoutMs;
        }
        migrated.onboarding.completed = Boolean(migrated.onboarding.privacyAccepted && migrated.backend.openedu.apiToken);
        migrated.moodle.autoSolving = false;
        return normalizeSettings(migrated);
    }

    /**
     * Pure read of latest settings from storage (NEVER performs storageSet!).
     * If V2 does not exist yet, computes the migrated/default view in memory from
     * `paramExtSettings` and/or oldest `settings` key so mutations write only one
     * final snapshot and reads delegate initialization to worker ensureMigrated.
     */
    function applyStandaloneStickCollapsedMode(obj, standaloneMode, rawHasExplicitCollapsedMode) {
        if (standaloneMode !== 'strip' && standaloneMode !== 'hidden') {
            return obj;
        }
        if (rawHasExplicitCollapsedMode) {
            return obj;
        }
        return Object.assign({}, obj || {}, {
            openedu: Object.assign({}, obj?.openedu || {}, { collapsedMode: standaloneMode })
        });
    }

    function hasExplicitCollapsedMode(rawObj) {
        const mode = rawObj?.openedu?.collapsedMode ?? rawObj?.openedu?.stickCollapsedMode ?? rawObj?.stickCollapsedMode;
        return mode === 'strip' || mode === 'hidden';
    }

    async function readLatestSettingsRaw(overrideStorage) {
        const payload = await storageGet([STORAGE_KEY, LEGACY_KEY, OLD_SETTINGS_KEY, 'stickCollapsedMode'], overrideStorage);
        const standaloneMode = payload.stickCollapsedMode;
        if (payload[STORAGE_KEY]) {
            const explicitV2 = hasExplicitCollapsedMode(payload[STORAGE_KEY]);
            return {
                settings: normalizeSettings(applyStandaloneStickCollapsedMode(payload[STORAGE_KEY], standaloneMode, explicitV2)),
                legacyInStore: payload[LEGACY_KEY] || null,
                hadV2: true
            };
        }
        const legacy = payload[LEGACY_KEY];
        const oldSettings = payload[OLD_SETTINGS_KEY];
        const migrated = convertLegacyToV2(legacy, oldSettings);
        if (migrated) {
            const explicitLegacy = hasExplicitCollapsedMode(legacy);
            return {
                settings: normalizeSettings(applyStandaloneStickCollapsedMode(migrated, standaloneMode, explicitLegacy)),
                legacyInStore: legacy || null,
                hadV2: false
            };
        }
        const defaults = normalizeSettings(applyStandaloneStickCollapsedMode(createDefaultSettings(), standaloneMode, false));
        return {
            settings: defaults,
            legacyInStore: null,
            hadV2: false
        };
    }

    /**
     * P1-11: Serialized idempotent V2 initialization. Re-checks V2 inside the FIFO queue;
     * if V2 already exists, performs ZERO storageSet writes and returns existing V2.
     * Incorporates `paramExtSettings`, oldest `settings`, and standalone `stickCollapsedMode` when creating V2.
     */
    async function ensureMigratedLocal(overrideStorage) {
        return enqueueMutation(overrideStorage, async () => {
            const payload = await storageGet([STORAGE_KEY, LEGACY_KEY, OLD_SETTINGS_KEY, 'stickCollapsedMode'], overrideStorage);
            const standaloneMode = payload.stickCollapsedMode;
            if (payload[STORAGE_KEY]) {
                const explicitV2 = hasExplicitCollapsedMode(payload[STORAGE_KEY]);
                return {
                    ok: true,
                    migrated: false,
                    settings: normalizeSettings(applyStandaloneStickCollapsedMode(payload[STORAGE_KEY], standaloneMode, explicitV2))
                };
            }
            const legacy = payload[LEGACY_KEY];
            const base = convertLegacyToV2(legacy, payload[OLD_SETTINGS_KEY]);
            const explicitLegacy = Boolean(base) && hasExplicitCollapsedMode(legacy);
            const migrated = normalizeSettings(
                applyStandaloneStickCollapsedMode(base || createDefaultSettings(), standaloneMode, explicitLegacy)
            );
            await storageSet({
                [STORAGE_KEY]: migrated,
                [LEGACY_KEY]: toLegacySettings(migrated)
            }, overrideStorage);
            return {
                ok: true,
                migrated: true,
                settings: migrated
            };
        });
    }

    /**
     * Single serialized write shared by the popup and the full agreement page.
     * Patches ONLY onboarding consent fields on top of latest stored V2 (never overwrites
     * apiToken, connectionRevision, or other settings) and keeps legacy/old 'settings' synced.
     */
    async function acceptPrivacyConsentLocal(params, overrideStorage) {
        const opts = params && typeof params === 'object' ? params : {};
        const allowTechnical = opts.allowTechnicalDataCollection === true;
        return enqueueMutation(overrideStorage, async () => {
            const payload = await storageGet([STORAGE_KEY, LEGACY_KEY, OLD_SETTINGS_KEY, 'stickCollapsedMode'], overrideStorage);
            const standaloneMode = payload.stickCollapsedMode;
            let current;
            if (payload[STORAGE_KEY]) {
                current = normalizeSettings(applyStandaloneStickCollapsedMode(payload[STORAGE_KEY], standaloneMode, hasExplicitCollapsedMode(payload[STORAGE_KEY])));
            } else {
                const legacy = payload[LEGACY_KEY];
                const base = convertLegacyToV2(legacy, payload[OLD_SETTINGS_KEY]);
                current = normalizeSettings(applyStandaloneStickCollapsedMode(base || createDefaultSettings(), standaloneMode, Boolean(base) && hasExplicitCollapsedMode(legacy)));
            }
            const draft = deepClone(current);
            draft.onboarding.privacyAccepted = true;
            draft.onboarding.allowTechnicalDataCollection = allowTechnical;
            draft.onboarding.completed = Boolean(
                draft.onboarding.privacyAccepted
                && (draft.onboarding.moodleOnly || draft.backend?.openedu?.apiToken)
            );
            const normalized = normalizeSettings(draft);
            const oldSettings = Object.assign({
                widgetToggleHotkey: 'esc', widgetToggleDoubleClick: true,
                hideWidgetByDefault: false, hideNotifications: false
            }, payload[OLD_SETTINGS_KEY] || {}, {
                privacyPolicyAcceptedByUser: true,
                allowTechnicalDataCollection: allowTechnical
            });
            await storageSet({
                [STORAGE_KEY]: normalized,
                [LEGACY_KEY]: toLegacySettings(normalized),
                [OLD_SETTINGS_KEY]: oldSettings,
                [CONSENT_KEY]: { accepted: true, version: '2026-12-22', acceptedAt: Date.now() }
            }, overrideStorage);
            return {
                ok: true,
                settings: normalized
            };
        });
    }

    async function acceptPrivacyConsent(params, overrideStorage) {
        const opts = params && typeof params === 'object' ? params : {};
        const allowTechnical = opts.allowTechnicalDataCollection === true;
        if (canUseWorkerPort(overrideStorage)) {
            const workerRes = await mutateViaWorkerPort('acceptPrivacyConsent', {
                allowTechnicalDataCollection: allowTechnical
            });
            if (!workerRes || workerRes.ok !== true) {
                const err = new Error(workerRes?.error || 'accept_privacy_failed');
                err.code = workerRes?.code || 'accept_privacy_failed';
                throw err;
            }
            return normalizeSettings(workerRes.settings);
        }
        const res = await acceptPrivacyConsentLocal({ allowTechnicalDataCollection: allowTechnical }, overrideStorage);
        return res.settings;
    }

    async function getSettings(overrideStorage) {
        try {
            const { settings, legacyInStore, hadV2 } = await readLatestSettingsRaw(overrideStorage);
            const nextLegacy = toLegacySettings(settings);
            if (!hadV2) {
                if (canUseWorkerPort(overrideStorage)) {
                    try {
                        const workerRes = await mutateViaWorkerPort('ensureMigrated', {});
                        if (workerRes && workerRes.ok === true && workerRes.settings) {
                            return normalizeSettings(workerRes.settings);
                        }
                    } catch (_) {
                        // Never fall back to local storage.local.set when worker port is present.
                    }
                    return deepClone(settings);
                }
                const migratedRes = await ensureMigratedLocal(overrideStorage);
                return migratedRes.settings;
            }
            if (!canUseWorkerPort(overrideStorage) && JSON.stringify(legacyInStore) !== JSON.stringify(nextLegacy)) {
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

    function applyObjectPatch(target, patch) {
        if (!patch || typeof patch !== 'object') return target;
        Object.keys(patch).forEach((key) => {
            const val = patch[key];
            if (val && typeof val === 'object' && !Array.isArray(val) && target[key] && typeof target[key] === 'object' && !Array.isArray(target[key])) {
                applyObjectPatch(target[key], val);
            } else {
                target[key] = deepClone(val);
            }
        });
        return target;
    }

    /**
     * P1-11: Declarative patch mutation routed strictly through single worker port when
     * chrome.runtime.connect is available (NEVER falls back to local storage.local.set).
     * Local cross-realm storage queue is used only inside the worker itself or in
     * standalone tests without chrome.runtime.connect / with explicit overrideStorage.
     */
    async function patchSettingsObject(patch, overrideStorage) {
        if (canUseWorkerPort(overrideStorage)) {
            const workerRes = await mutateViaWorkerPort('patch', { patch: patch || {} });
            if (!workerRes || workerRes.ok !== true) {
                const err = new Error(workerRes?.error || 'worker_patch_failed');
                err.code = workerRes?.code || 'worker_patch_failed';
                throw err;
            }
            return normalizeSettings(workerRes.settings);
        }
        return updateSettings((draft) => applyObjectPatch(draft, patch), overrideStorage);
    }

    /**
     * P1-11: Serialized patch mutation against the latest stored revision.
     * Accepts either a declarative JSON patch object (routed via worker port when available)
     * or a mutator function (for worker-internal / local-storage mutations).
     */
    async function updateSettings(mutatorFn, overrideStorage) {
        if (mutatorFn && typeof mutatorFn === 'object' && !Array.isArray(mutatorFn)) {
            return patchSettingsObject(mutatorFn, overrideStorage);
        }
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
        if (canUseWorkerPort(overrideStorage)) {
            const workerRes = await mutateViaWorkerPort('clearBackendApiBaseUrl', { platform: selected });
            if (!workerRes || workerRes.ok !== true) {
                const err = new Error(workerRes?.error || 'clear_url_failed');
                err.code = workerRes?.code || 'clear_url_failed';
                throw err;
            }
            return normalizeSettings(workerRes.settings);
        }

        const defaultUrl = selected === 'moodle'
            ? getDefaultMoodleApiBaseUrl()
            : getDefaultOpeneduApiBaseUrl();

        return enqueueMutation(overrideStorage, async () => {
            const { settings: current } = await readLatestSettingsRaw(overrideStorage);
            const draft = deepClone(current);
            const prevUrl = draft.backend?.[selected]?.apiBaseUrl || defaultUrl;
            const originChanged = !isSameBackendOrigin(prevUrl, defaultUrl);
            let shouldClearPrivateCache = false;
            draft.backend[selected].apiBaseUrl = defaultUrl;
            draft.backend[selected].rejectedApiBaseUrl = '';
            if (originChanged) {
                draft.backend[selected].apiToken = '';
                draft.meta.connectionRevision = (draft.meta.connectionRevision || 0) + 1;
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
            const normalized = normalizeSettings(draft);
            await storageSet({
                [STORAGE_KEY]: normalized,
                [LEGACY_KEY]: toLegacySettings(normalized)
            }, overrideStorage);
            if (shouldClearPrivateCache) {
                await storageRemove(PRIVATE_OPENEDU_CACHE_KEYS, overrideStorage);
            }
            return normalized;
        });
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
            rejectedApiBaseUrl: openeduBackend.rejectedApiBaseUrl || '',
            backendVersion: normalized.openedu.backendVersion || 'v2',
            connectionRevision: normalized.meta.connectionRevision || 0,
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
     * P1-3, P0-1 & P1-11: Validate and atomically replace OpenEdu credential.
     * - Requires opts.verifyFn.
     * - Strictly validates target URL.
     * - Captures connectionRevision BEFORE verification and aborts write if another context
     *   modified/disconnected the connection while verification was in flight!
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

        // Always read fresh connectionRevision from storage so concurrent disconnect invalidates us!
        const latestAtStart = await getSettings(opts.storage);
        const startRevision = latestAtStart.meta.connectionRevision || 0;
        const current = opts.currentSettings
            ? normalizeSettings(opts.currentSettings)
            : latestAtStart;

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

        if (canUseWorkerPort(opts.storage)) {
            try {
                const workerRes = await mutateViaWorkerPort('commitCredential', {
                    token,
                    apiBaseUrl: validatedUrl.normalized,
                    backendVersion: targetVersion,
                    expectedConnectionRevision: startRevision
                });
                if (!workerRes || workerRes.ok !== true) {
                    return {
                        ok: false,
                        code: workerRes?.code || 'storage_error',
                        status: 0,
                        error: workerRes?.error || 'Не удалось сохранить токен'
                    };
                }
                const saved = normalizeSettings(workerRes.settings);
                return {
                    ok: true,
                    settings: saved,
                    connection: getConnectionStatus(saved)
                };
            } catch (err) {
                return {
                    ok: false,
                    code: err?.code || 'worker_port_error',
                    status: 0,
                    error: (err && err.message) ? String(err.message) : 'Не удалось сохранить токен'
                };
            }
        }

        return commitCredentialLocal({
            token,
            apiBaseUrl: validatedUrl.normalized,
            backendVersion: targetVersion,
            expectedConnectionRevision: startRevision
        }, opts.storage);
    }

    /**
     * Atomically commits a verified OpenEdu credential inside the serialized queue,
     * skipping storageSet completely if connectionRevision changed concurrently.
     */
    async function commitCredentialLocal(params, overrideStorage) {
        const opts = params && typeof params === 'object' ? params : {};
        const token = typeof opts.token === 'string' ? opts.token.trim() : '';
        const defaultUrl = getDefaultOpeneduApiBaseUrl();
        const validatedUrl = validateBackendUrl(opts.apiBaseUrl, defaultUrl);
        if (!token) {
            return { ok: false, code: 'empty_token', status: 0, error: 'Введите токен из @paramext_bot' };
        }
        if (!validatedUrl.ok) {
            return { ok: false, code: 'invalid_url', status: 0, error: validatedUrl.error };
        }
        const expectedRev = opts.expectedConnectionRevision;
        const hasExpectedRev = Number.isFinite(Number(expectedRev));
        const targetVersion = (opts.backendVersion === 'v1' || opts.backendVersion === 'v2')
            ? opts.backendVersion
            : null;
        try {
            return await enqueueMutation(overrideStorage, async () => {
                const { settings: fresh } = await readLatestSettingsRaw(overrideStorage);
                const currentRev = Number(fresh.meta?.connectionRevision || 0);
                if (hasExpectedRev && currentRev !== Number(expectedRev)) {
                    return {
                        ok: false,
                        code: 'connection_revision_changed',
                        status: 0,
                        error: 'Состояние подключения изменилось во время проверки'
                    };
                }
                const draft = deepClone(fresh);
                draft.backend.openedu.apiToken = token;
                draft.backend.openedu.apiBaseUrl = validatedUrl.normalized;
                draft.backend.openedu.rejectedApiBaseUrl = '';
                if (targetVersion) {
                    draft.openedu.backendVersion = targetVersion;
                }
                draft.onboarding.moodleOnly = false;
                draft.onboarding.completed = Boolean(draft.onboarding.privacyAccepted);
                draft.meta.connectionRevision = currentRev + 1;
                const normalized = normalizeSettings(draft);
                await storageSet({
                    [STORAGE_KEY]: normalized,
                    [LEGACY_KEY]: toLegacySettings(normalized)
                }, overrideStorage);
                return {
                    ok: true,
                    settings: normalized,
                    connection: getConnectionStatus(normalized)
                };
            });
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
     * Atomically commits an OpenEdu backend origin/URL change inside the serialized queue.
     */
    async function commitBackendOriginChangeLocal(params, overrideStorage) {
        const opts = params && typeof params === 'object' ? params : {};
        const defaultUrl = getDefaultOpeneduApiBaseUrl();
        const validated = validateBackendUrl(opts.apiBaseUrl, defaultUrl);
        if (!validated.ok) {
            return { ok: false, code: 'invalid_url', status: 0, error: validated.error };
        }
        const expectedRev = opts.expectedConnectionRevision;
        const hasExpectedRev = Number.isFinite(Number(expectedRev));
        try {
            return await enqueueMutation(overrideStorage, async () => {
                const { settings: fresh } = await readLatestSettingsRaw(overrideStorage);
                const currentRev = Number(fresh.meta?.connectionRevision || 0);
                if (hasExpectedRev && currentRev !== Number(expectedRev)) {
                    return {
                        ok: false,
                        code: 'connection_revision_changed',
                        status: 0,
                        error: 'Состояние подключения изменилось во время проверки'
                    };
                }
                const currentUrl = normalizeUrl(fresh.backend.openedu.apiBaseUrl) || defaultUrl;
                const originChanged = !isSameBackendOrigin(currentUrl, validated.normalized);
                if (originChanged && opts.allowDisconnectOnOriginChange !== true) {
                    return {
                        ok: false,
                        code: 'token_required_for_new_origin',
                        status: 0,
                        targetOrigin: validated.origin,
                        targetUrl: validated.normalized,
                        error: `Для нового сервера ${validated.origin} нужен отдельный токен`
                    };
                }
                const targetVersion = (opts.backendVersion === 'v1' || opts.backendVersion === 'v2')
                    ? opts.backendVersion
                    : (fresh.openedu.backendVersion || 'v2');
                const draft = deepClone(fresh);
                draft.backend.openedu.apiBaseUrl = validated.normalized;
                draft.backend.openedu.rejectedApiBaseUrl = '';
                draft.openedu.backendVersion = targetVersion;
                if (originChanged) {
                    draft.backend.openedu.apiToken = '';
                    draft.onboarding.moodleOnly = true;
                    draft.meta.connectionRevision = currentRev + 1;
                    if (draft.backend.moodle?.tokenInheritedFromLegacy) {
                        draft.backend.moodle.apiToken = '';
                        draft.backend.moodle.tokenInheritedFromLegacy = false;
                    }
                }
                const normalized = normalizeSettings(draft);
                await storageSet({
                    [STORAGE_KEY]: normalized,
                    [LEGACY_KEY]: toLegacySettings(normalized)
                }, overrideStorage);
                if (originChanged) {
                    await storageRemove(PRIVATE_OPENEDU_CACHE_KEYS, overrideStorage);
                }
                return {
                    ok: true,
                    originChanged,
                    disconnected: originChanged,
                    settings: normalized,
                    connection: getConnectionStatus(normalized)
                };
            });
        } catch (err) {
            return {
                ok: false,
                code: 'storage_error',
                status: 0,
                error: (err && err.message) ? `Не удалось сменить сервер: ${err.message}` : 'Не удалось сменить сервер'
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
        const startRevision = current.meta.connectionRevision || 0;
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

            if (canUseWorkerPort(opts.storage)) {
                try {
                    const workerRes = await mutateViaWorkerPort('changeBackendOrigin', {
                        apiBaseUrl: validated.normalized,
                        backendVersion: targetVersion,
                        allowDisconnectOnOriginChange: true,
                        expectedConnectionRevision: startRevision
                    });
                    if (!workerRes || workerRes.ok !== true) {
                        return {
                            ok: false,
                            code: workerRes?.code || 'storage_error',
                            status: 0,
                            error: workerRes?.error || 'Не удалось сменить сервер'
                        };
                    }
                    const saved = normalizeSettings(workerRes.settings);
                    return {
                        ok: true,
                        originChanged: Boolean(workerRes.originChanged),
                        disconnected: Boolean(workerRes.disconnected),
                        settings: saved,
                        connection: getConnectionStatus(saved)
                    };
                } catch (err) {
                    return {
                        ok: false,
                        code: err?.code || 'worker_port_error',
                        status: 0,
                        error: (err && err.message) ? String(err.message) : 'Не удалось сменить сервер'
                    };
                }
            }

            return commitBackendOriginChangeLocal({
                apiBaseUrl: validated.normalized,
                backendVersion: targetVersion,
                allowDisconnectOnOriginChange: true,
                expectedConnectionRevision: startRevision
            }, opts.storage);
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

        if (canUseWorkerPort(opts.storage)) {
            try {
                const workerRes = await mutateViaWorkerPort('changeBackendOrigin', {
                    apiBaseUrl: validated.normalized,
                    backendVersion: targetVersion,
                    allowDisconnectOnOriginChange: false,
                    expectedConnectionRevision: startRevision
                });
                if (!workerRes || workerRes.ok !== true) {
                    return {
                        ok: false,
                        code: workerRes?.code || 'storage_error',
                        status: 0,
                        error: workerRes?.error || 'Не удалось сохранить адрес сервера'
                    };
                }
                const saved = normalizeSettings(workerRes.settings);
                return {
                    ok: true,
                    originChanged: Boolean(workerRes.originChanged),
                    disconnected: Boolean(workerRes.disconnected),
                    settings: saved,
                    connection: getConnectionStatus(saved)
                };
            } catch (err) {
                return {
                    ok: false,
                    code: err?.code || 'worker_port_error',
                    status: 0,
                    error: (err && err.message) ? String(err.message) : 'Не удалось сохранить адрес сервера'
                };
            }
        }

        return commitBackendOriginChangeLocal({
            apiBaseUrl: validated.normalized,
            backendVersion: targetVersion,
            allowDisconnectOnOriginChange: false,
            expectedConnectionRevision: startRevision
        }, opts.storage);
    }

    /**
     * P1-7 & P1-11: Disconnect local OpenEdu token, increment connectionRevision (invalidating
     * any in-flight replaceCredential in other windows!), clear private cache and inherited legacy
     * Moodle token copy (including v3.2.4 historical V2 profiles), preserving independent Moodle tokens.
     */
    async function disconnect(options) {
        const opts = options && typeof options === 'object' ? options : {};
        if (canUseWorkerPort(opts.storage)) {
            try {
                const workerRes = await mutateViaWorkerPort('disconnect', {
                    privateCacheKeys: Array.isArray(opts.privateCacheKeys) ? opts.privateCacheKeys : []
                });
                if (!workerRes || workerRes.ok !== true) {
                    return {
                        ok: false,
                        code: workerRes?.code || 'storage_error',
                        error: workerRes?.error || 'Не удалось полностью очистить данные'
                    };
                }
                const saved = normalizeSettings(workerRes.settings);
                return {
                    ok: true,
                    settings: saved,
                    connection: getConnectionStatus(saved)
                };
            } catch (err) {
                return {
                    ok: false,
                    code: err?.code || 'worker_port_error',
                    error: (err && err.message) ? String(err.message) : 'Не удалось полностью очистить данные'
                };
            }
        }

        try {
            const saved = await enqueueMutation(opts.storage, async () => {
                const { settings: current } = await readLatestSettingsRaw(opts.storage);
                const draft = deepClone(current);
                draft.backend.openedu.apiToken = '';
                draft.backend.openedu.rejectedApiBaseUrl = '';
                draft.onboarding.moodleOnly = true;
                draft.onboarding.completed = Boolean(draft.onboarding.privacyAccepted);
                draft.meta.connectionRevision = (draft.meta.connectionRevision || 0) + 1;
                if (draft.backend.moodle?.tokenInheritedFromLegacy) {
                    draft.backend.moodle.apiToken = '';
                    draft.backend.moodle.tokenInheritedFromLegacy = false;
                }
                const normalized = normalizeSettings(draft);
                await storageSet({
                    [STORAGE_KEY]: normalized,
                    [LEGACY_KEY]: toLegacySettings(normalized)
                }, opts.storage);
                const keysToClear = PRIVATE_OPENEDU_CACHE_KEYS.concat(
                    'moodush.v3.sent_fingerprints', 'moodush.v3.moodle.drafts', 'moodushLmsRulesV1',
                    'moodushAnnouncementsCache', 'openeduRulesCache', 'moodush.v3.lms.outbox', 'paramExtClientId',
                    Array.isArray(opts.privateCacheKeys) ? opts.privateCacheKeys : []
                );
                await storageRemove(keysToClear, opts.storage);
                return normalized;
            });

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
        // Stepik explicitly uses the first-party MooDuSh (openedu) backend for connection status only.
        const selected = platform === 'moodle' ? 'moodle' : 'openedu';
        return deepClone(normalized.backend[selected]);
    }

    return {
        STORAGE_KEY, CONSENT_KEY, hasConsent,
        getInstallId,
        getLmsRuntimeRules: async platform => (await mutateViaWorkerPort('getLmsRuntimeRules', { platform }, 4000)).rules,
        installHeaders,
        LEGACY_KEY,
        SETTINGS_PORT_NAME,
        PRIVATE_OPENEDU_CACHE_KEYS,
        DEFAULT_SETTINGS,
        createDefaultSettings,
        getDefaultOpeneduApiBaseUrl,
        getDefaultMoodleApiBaseUrl,
        validateBackendUrl,
        sanitizeBackendPair,
        getUrlOrigin,
        isSameBackendOrigin,
        normalizeSettings,
        toLegacySettings,
        toPublicSettings,
        getSettings,
        saveSettings,
        updateSettings,
        patchSettingsObject,
        clearBackendApiBaseUrl,
        changeBackendOrigin,
        convertLegacyToV2,
        ensureMigratedLocal,
        acceptPrivacyConsent,
        acceptPrivacyConsentLocal,
        commitCredentialLocal,
        commitBackendOriginChangeLocal,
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
