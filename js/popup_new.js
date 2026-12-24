document.addEventListener('DOMContentLoaded', async () => {
    if (window.__moodushPopupInitialized) {
        return;
    }
    window.__moodushPopupInitialized = true;
    const facade = window.MoodushSettingsFacade || window.ParamExtSettings;
    if (!facade) {
        return;
    }

    const buildConfig = window.ParamExtBuildConfig || {};
    const manifest = chrome.runtime.getManifest();
    const $ = (id) => document.getElementById(id);

    if (window.ParamExtTelemetry) {
        window.ParamExtTelemetry.installGlobalHandlers('popup');
    }

    const refs = {
        mainBrandBar: $('mainBrandBar'),
        mainLogo: $('mainLogo'),
        telegramChannelLink: $('telegramChannelLink'),
        themeSelect: $('themeSelect'),

        privacyScreen: $('privacyScreen'),
        openPrivacyBtn: $('openPrivacyBtn'),
        acceptConsentBtn: $('acceptConsentBtn'),

        setupScreen: $('setupScreen'),
        setupSubHeader: $('setupSubHeader'),
        setupBackBtn: $('setupBackBtn'),
        setupTitle: $('setupTitle'),
        setupOnboardingTitle: $('setupOnboardingTitle'),
        setupSubtitle: $('setupSubtitle'),
        setupDescription: $('setupDescription'),
        botLink: $('botLink'),
        backendApiToken: $('backendApiToken'),
        setupError: $('setupError'),
        setupContinueBtn: $('setupContinueBtn'),

        appScreen: $('appScreen'),
        currentSiteCaption: $('currentSiteCaption'),
        currentSiteTitle: $('currentSiteTitle'),
        hiddenStickStrip: $('hiddenStickStrip'),
        showStickBtn: $('showStickBtn'),
        saveStatus: $('saveStatus'),
        platformSearchWrap: $('platformSearchWrap'),
        platformSearchInput: $('platformSearchInput'),
        platformList: $('platformList'),
        platformSearchEmpty: $('platformSearchEmpty'),
        openBadgeOpenedu: $('openBadgeOpenedu'),
        openBadgeMoodle: $('openBadgeMoodle'),
        openBadgeStepik: $('openBadgeStepik'),
        openeduSummary: $('openeduSummary'),
        moodleSummary: $('moodleSummary'),
        stepikSummary: $('stepikSummary'),
        openOpeneduBtn: $('openOpeneduBtn'),
        openMoodleBtn: $('openMoodleBtn'),
        openStepikBtn: $('openStepikBtn'),
        openeduGearBtn: $('openeduGearBtn'),
        moodleGearBtn: $('moodleGearBtn'),
        stepikGearBtn: $('stepikGearBtn'),
        toggleOpenedu: $('toggleOpenedu'),
        toggleMoodle: $('toggleMoodle'),
        toggleStepik: $('toggleStepik'),

        openeduScreen: $('openeduScreen'),
        openeduBackBtn: $('openeduBackBtn'),
        openeduDisabledBadge: $('openeduDisabledBadge'),
        openeduSaveStatus: $('openeduSaveStatus'),
        openeduSettings: $('openeduSettings'),
        openeduDisabledHint: $('openeduDisabledHint'),
        openeduMode: $('openeduMode'),
        openeduDisplayPopover: $('openeduDisplayPopover'),
        openeduDisplaySidebar: $('openeduDisplaySidebar'),
        openeduDisplayModeHint: $('openeduDisplayModeHint'),
        openeduHotkey: $('openeduHotkey'),
        openeduScreenshotToggle: $('openeduScreenshotToggle'),
        openeduAutoAccuracy: $('openeduAutoAccuracy'),
        openeduAutoCheckRow: $('openeduAutoCheckRow'),
        openeduAutoCheckAnswers: $('openeduAutoCheckAnswers'),
        openeduAutoSubmitHint: $('openeduAutoSubmitHint'),
        openeduMissingAnswerAction: $('openeduMissingAnswerAction'),
        openeduAutoAdvancePolicy: $('openeduAutoAdvancePolicy'),
        openeduAutoAdvanceDelaySec: $('openeduAutoAdvanceDelaySec'),

        moodleScreen: $('moodleScreen'),
        moodleBackBtn: $('moodleBackBtn'),
        moodleDisabledBadge: $('moodleDisabledBadge'),
        moodleSaveStatus: $('moodleSaveStatus'),
        moodleSettings: $('moodleSettings'),
        moodleDisabledHint: $('moodleDisabledHint'),
        moodleProviderMode: $('moodleProviderMode'),
        moodleProviderHint: $('moodleProviderHint'),
        moodleDisplayModeRow: $('moodleDisplayModeRow'),
        moodleDisplayPopover: $('moodleDisplayPopover'),
        moodleDisplaySidebar: $('moodleDisplaySidebar'),
        moodleDisplayModeHint: $('moodleDisplayModeHint'),
        moodleScreenshotToggle: $('moodleScreenshotToggle'),
        moodleThresholds: $('moodleThresholds'),
        allowPopularity: $('allowPopularity'),
        minVotes: $('minVotes'),
        minDiff: $('minDiff'),
        minPercent: $('minPercent'),
        moodleReload: $('moodleReload'),
        moodleMode: $('moodleMode'),
        moodleAutoAdvanceDelaySec: $('moodleAutoAdvanceDelaySec'),
        autoSolveControls: $('autoSolveControls'),
        btnMoodleAutoToggle: $('btnMoodleAutoToggle'),
        wandKey: $('wandKey'),
        moodleAutoInsertRow: $('moodleAutoInsertRow'),
        moodleAutoInsertOnLoad: $('moodleAutoInsertOnLoad'),
        moodleInsertKey: $('moodleInsertKey'),
        moodleNextBtnRow: $('moodleNextBtnRow'),
        nextBtnSelector: $('nextBtnSelector'),

        stepikScreen: $('stepikScreen'),
        stepikBackBtn: $('stepikBackBtn'),
        stepikDisabledBadge: $('stepikDisabledBadge'),
        stepikSaveStatus: $('stepikSaveStatus'),
        stepikSettings: $('stepikSettings'),
        stepikDisabledHint: $('stepikDisabledHint'),
        stepikDisplayPopover: $('stepikDisplayPopover'),
        stepikDisplaySidebar: $('stepikDisplaySidebar'),
        stepikDisplayModeHint: $('stepikDisplayModeHint'),
        stepikHotkey: $('stepikHotkey'),
        stepikScreenshotToggle: $('stepikScreenshotToggle'),

        openStatsBtn: $('openStatsBtn'),
        openSettingsBtn: $('openSettingsBtn'),

        settingsScreen: $('settingsScreen'),
        settingsBackBtn: $('settingsBackBtn'),
        connectionStatusText: $('connectionStatusText'),
        connectionStatusLabel: $('connectionStatusLabel'),
        connectionActionsConnected: $('connectionActionsConnected'),
        connectionActionsDisconnected: $('connectionActionsDisconnected'),
        changeTokenBtn: $('changeTokenBtn'),
        disconnectTokenBtn: $('disconnectTokenBtn'),
        connectTokenBtn: $('connectTokenBtn'),
        disconnectConfirmRow: $('disconnectConfirmRow'),
        cancelDisconnectBtn: $('cancelDisconnectBtn'),
        confirmDisconnectBtn: $('confirmDisconnectBtn'),
        openeduShowFallbackStats: $('openeduShowFallbackStats'),
        openeduRefreshPolicy: $('openeduRefreshPolicy'),
        remindersAutoOpen: $('reminders-auto-open'),
        openRemindersBtn: $('open-reminders'),
        openDevBtn: $('openDevBtn'),

        devScreen: $('devScreen'),
        devBackBtn: $('devBackBtn'),
        openeduBackendVersion: $('openeduBackendVersion'),
        backendApiBaseUrl: $('backendApiBaseUrl'),
        backendUrlError: $('backendUrlError'),
        backendPingBtn: $('backendPingBtn'),
        backendUrlApplyBtn: $('backendUrlApplyBtn'),
        backendPingStatus: $('backendPingStatus'),
        originChangeBox: $('originChangeBox'),
        originChangeDesc: $('originChangeDesc'),
        originChangeToken: $('originChangeToken'),
        originChangeError: $('originChangeError'),
        originChangeCancelBtn: $('originChangeCancelBtn'),
        originChangeDisconnectBtn: $('originChangeDisconnectBtn'),
        originChangeConfirmBtn: $('originChangeConfirmBtn'),
        openeduDebugOverlay: $('openeduDebugOverlay'),
        devVersion: $('devVersion'),
        rulesVersion: $('rulesVersion'),
        updateStatus: $('updateStatus'),
        updateCheckBtn: $('updateCheckBtn'),
        buildStatus: $('buildStatus'),
        resetRulesBtn: $('btn-reset-rules'),

        statsScreen: $('statsScreen'),
        statsBackBtn: $('statsBackBtn'),
        statsRefreshBtn: $('statsRefreshBtn'),
        statsEmptyHint: $('statsEmptyHint'),
        statsGrid: $('statsGrid'),
        statCourses: $('statCourses'),
        statTests: $('statTests'),
        statQuestions: $('statQuestions'),
        statCompletions: $('statCompletions'),

        updateNoticeBanner: $('updateNoticeBanner'),
        updateNoticeTitle: $('updateNoticeTitle'),
        updateNoticeLink: $('updateNoticeLink'),
        updateNoticeDismiss: $('updateNoticeDismiss')
    };

    let [settings, accepted] = await Promise.all([facade.getSettings(), facade.hasConsent()]);
    applyTheme(settings.ui?.theme || 'auto');
    let currentScreen = 'app'; // 'privacy' | 'setup' | 'app' | 'settings' | 'dev' | 'stats'
    let setupReturnScreen = null;
    let setupIntent = 'connect'; // 'connect' | 'replace'
    const originalProvider = settings.moodle.providerMode || 'auto';
    let pendingWrites = 0;
    const returnFocus = new Map();
    let detectedTab = { platform: 'none', host: '', tabId: null, confirmed: false, canShow: false, hidden: false, autoSolving: false };
    let activeTabMoodleAutoSolving = false;
    let saveStatusClearTimer = 0;
    let startupEventsReported = false;
    let activeUpdateVersion = '';
    let dismissedUpdateVersion = '';
    let backendUrlDraftDirty = false;
    let pendingOriginChange = null;
    let activeSetupAbortController = null;
    let activeOriginAbortController = null;
    let activePingAbortController = null;

    function normalizeUrl(value) {
        return String(value || '').trim().replace(/\/+$/, '');
    }

    function normalizeUpdateVersion(raw) {
        return typeof raw === 'string' || typeof raw === 'number'
            ? String(raw).trim().replace(/^v/i, '')
            : '';
    }

    function formatHotkeyDisplay(raw) {
        const text = String(raw || '').trim();
        if (!text) return '';
        return text
            .split('+')
            .map((part) => {
                if (/^Key([A-Z])$/.test(part)) return part.slice(3);
                if (/^Digit([0-9])$/.test(part)) return part.slice(5);
                return part;
            })
            .join('+');
    }

    function setHotkeyInputValue(input, rawCode) {
        if (!input) return;
        const code = String(rawCode || '').trim();
        input.dataset.rawHotkey = code;
        input.value = formatHotkeyDisplay(code);
    }

    function defaultOpeneduUrl() {
        return typeof facade.getDefaultOpeneduApiBaseUrl === 'function'
            ? facade.getDefaultOpeneduApiBaseUrl()
            : (normalizeUrl(buildConfig.openeduApiBaseUrl) || facade.DEFAULT_SETTINGS.backend.openedu.apiBaseUrl);
    }

    function validateUrlDraft(rawValue) {
        if (typeof facade.validateBackendUrl === 'function') {
            return facade.validateBackendUrl(rawValue, defaultOpeneduUrl());
        }
        const trimmed = normalizeUrl(rawValue);
        if (!trimmed) {
            const def = defaultOpeneduUrl();
            return { ok: true, normalized: def, origin: new URL(def).origin, isDefault: true, error: '' };
        }
        try {
            const parsed = new URL(trimmed);
            const isLocal = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
            if ((parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocal)) || parsed.username || parsed.password || parsed.search || parsed.hash) {
                return { ok: false, normalized: '', origin: '', isDefault: false, error: 'Некорректный адрес сервера' };
            }
            const norm = (parsed.origin + (parsed.pathname || '')).replace(/\/+$/, '');
            return { ok: true, normalized: norm, origin: parsed.origin, isDefault: norm === defaultOpeneduUrl(), error: '' };
        } catch (_) {
            return { ok: false, normalized: '', origin: '', isDefault: false, error: 'Укажите полный адрес вида https://example.com/api' };
        }
    }

    function getConnectionStatus() {
        if (typeof facade.getConnectionStatus === 'function') {
            return facade.getConnectionStatus(settings);
        }
        const token = settings.backend?.openedu?.apiToken || '';
        const url = normalizeUrl(settings.backend?.openedu?.apiBaseUrl) || defaultOpeneduUrl();
        let origin = '';
        try { origin = new URL(url).origin; } catch (_) {}
        return {
            platform: 'openedu',
            connected: Boolean(token),
            isCustomBackend: Boolean(url && url !== defaultOpeneduUrl()),
            apiBaseUrl: url,
            origin,
            backendVersion: settings.openedu?.backendVersion || 'v2',
            moodleOnly: Boolean(settings.onboarding?.moodleOnly && !token)
        };
    }

    function getPublicSettingsForTab(sourceSettings) {
        sourceSettings = { ...sourceSettings, moodle: { ...sourceSettings.moodle, ...safeMoodleKeys(sourceSettings.moodle) } };
        if (typeof facade.toPublicSettings === 'function') {
            return facade.toPublicSettings(sourceSettings);
        }
        const copy = facade.normalizeSettings(sourceSettings);
        copy.backend.openedu.apiToken = '';
        copy.backend.moodle.apiToken = '';
        return copy;
    }

    function resolveThemeMode(pref) {
        if (pref === 'light' || pref === 'dark') {
            return pref;
        }
        try {
            return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
        } catch (_) {
            return 'light';
        }
    }

    function applyTheme(pref) {
        if (!document || !document.documentElement) return;
        const normalized = (pref === 'light' || pref === 'dark') ? pref : 'auto';
        const resolved = resolveThemeMode(normalized);
        document.documentElement.setAttribute('data-theme', normalized);
        document.documentElement.setAttribute('data-resolved-theme', resolved);
        if (refs.themeSelect && refs.themeSelect.value !== normalized) {
            refs.themeSelect.value = normalized;
        }
    }

    try {
        const mql = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)');
        if (mql && typeof mql.addEventListener === 'function') {
            mql.addEventListener('change', () => {
                if ((settings.ui?.theme || 'auto') === 'auto') {
                    applyTheme('auto');
                }
            });
        }
    } catch (_) {
        // Ignore matchMedia listener failures in non-browser environments.
    }

    function savedOpeneduBaseUrl() {
        return normalizeUrl(settings?.backend?.openedu?.apiBaseUrl) || defaultOpeneduUrl();
    }

    function formatRulesVersion(version) {
        if (version === null || version === undefined || version === '') {
            return 'Встроенные правила';
        }
        const raw = String(version).trim();
        if (!raw) return 'Встроенные правила';
        return /^\d+$/.test(raw) ? ('Правила сервера v' + raw) : ('Правила: ' + raw);
    }

    async function updateRulesStatus() {
        if (!refs.rulesVersion) return;
        try {
            const payload = await chrome.storage.local.get('openeduRulesCache');
            refs.rulesVersion.textContent = formatRulesVersion(payload?.openeduRulesCache?.rulesVersion);
        } catch (_) {
            refs.rulesVersion.textContent = 'Встроенные правила';
        }
    }

    async function refreshRulesFromServer(force = false) {
        if (!accepted || !settings.platforms.openedu.enabled) return;
        const baseUrl = savedOpeneduBaseUrl();
        if (!baseUrl || !window.ParamExtOpeneduRules) {
            await updateRulesStatus();
            return;
        }
        try {
            await window.ParamExtOpeneduRules.start(baseUrl);
            if (force) await window.ParamExtOpeneduRules.forceRefresh(baseUrl);
        } catch (_) {
            // Keep cached or built-in rules offline.
        }
        await updateRulesStatus();
    }

    function showSaveStatus(message, isError = false) {
        const targets = [refs.saveStatus, refs.openeduSaveStatus, refs.moodleSaveStatus, refs.stepikSaveStatus].filter(Boolean);
        if (!targets.length) return;
        targets.forEach((el) => {
            el.textContent = message;
            el.setAttribute('data-error', String(Boolean(isError)));
        });
        if (saveStatusClearTimer) {
            clearTimeout(saveStatusClearTimer);
            saveStatusClearTimer = 0;
        }
        if (message && !isError) {
            saveStatusClearTimer = setTimeout(() => {
                saveStatusClearTimer = 0;
                targets.forEach((el) => {
                    if (el.getAttribute('data-error') !== 'true') {
                        el.textContent = '';
                    }
                });
            }, 1800);
        }
    }

    function sendToTab(tabId, message) {
        return new Promise((resolve) => {
            if (!chrome.tabs || typeof chrome.tabs.sendMessage !== 'function') {
                resolve(null);
                return;
            }
            const sendWithId = (id) => {
                if (id === null || id === undefined) {
                    resolve(null);
                    return;
                }
                try {
                    chrome.tabs.sendMessage(id, message, (resp) => {
                        if (chrome.runtime?.lastError) {
                            resolve(null);
                            return;
                        }
                        resolve(resp || null);
                    });
                } catch (_) {
                    resolve(null);
                }
            };
            if (typeof tabId === 'number') {
                sendWithId(tabId);
                return;
            }
            if (typeof chrome.tabs.query !== 'function') {
                resolve(null);
                return;
            }
            try {
                chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
                    const id = Array.isArray(tabs) && tabs[0] ? tabs[0].id : null;
                    sendWithId(id);
                });
            } catch (_) {
                resolve(null);
            }
        });
    }

    async function detectActiveTab() {
        const result = { platform: 'none', host: '', tabId: null, confirmed: false, canShow: false, hidden: false, autoSolving: false };
        if (!chrome.tabs || typeof chrome.tabs.query !== 'function') {
            return result;
        }
        const tab = await new Promise((resolve) => {
            try {
                chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
                    resolve(Array.isArray(tabs) && tabs[0] ? tabs[0] : null);
                });
            } catch (_) {
                resolve(null);
            }
        });
        if (!tab) return result;
        result.tabId = typeof tab.id === 'number' ? tab.id : null;

        // First try live confirmation from injected content script
        if (result.tabId !== null) {
            const ping = await sendToTab(result.tabId, { type: 'MOODUSH_PING_TAB' });
            if (ping && (ping.platform === 'openedu' || ping.platform === 'moodle' || ping.platform === 'stepik')) {
                result.platform = ping.platform;
                result.host = String(ping.host || '');
                result.confirmed = true;
                result.review = /\/mod\/quiz\/(review|summary)\.php(?:[?#]|$)/.test(tab.url || '');
                result.canShow = ping.canShow !== undefined ? Boolean(ping.canShow) : Boolean(ping.enabled !== false);
                result.hidden = Boolean(ping.hidden === true);
                result.autoSolving = Boolean(ping.autoSolving);
                return result;
            }
        }

        // Fallback to URL inspection ONLY for display label — confirmed/canShow stay false!
        const urlStr = String(tab.url || '');
        if (urlStr) {
            try {
                const parsed = new URL(urlStr);
                const host = parsed.hostname.toLowerCase();
                if (host === 'openedu.ru' || host.endsWith('.openedu.ru')) {
                    result.platform = 'openedu';
                    result.host = parsed.host;
                } else if (parsed.origin === 'https://stepik.org') {
                    result.platform = 'stepik';
                    result.host = 'stepik.org';
                } else if (/mod\/quiz\/(attempt|review|summary|view)\.php/i.test(parsed.pathname)) {
                    result.platform = 'moodle';
                    result.host = parsed.host;
                }
            } catch (_) {
                // Ignore invalid URL.
            }
        }
        return result;
    }

    function renderCurrentSiteBanner() {
        let showRestore = false;
        if (detectedTab.platform === 'openedu') {
            const enabled = settings.platforms?.openedu?.enabled !== false;
            refs.currentSiteCaption.textContent = 'Сейчас открыт OpenEdu';
            refs.currentSiteTitle.textContent = detectedTab.host || 'openedu.ru';
            showRestore = Boolean(detectedTab.confirmed && detectedTab.canShow && detectedTab.hidden === true && enabled);
        } else if (detectedTab.platform === 'moodle') {
            const enabled = settings.platforms?.moodle?.enabled !== false;
            refs.currentSiteCaption.textContent = 'Сейчас открыт Moodle';
            refs.currentSiteTitle.textContent = detectedTab.host || 'Moodle';
            showRestore = Boolean(detectedTab.confirmed && detectedTab.canShow && detectedTab.hidden === true && enabled);
        } else if (detectedTab.platform === 'stepik') {
            const enabled = settings.platforms?.stepik?.enabled !== false;
            refs.currentSiteCaption.textContent = 'Сейчас открыт Stepik';
            refs.currentSiteTitle.textContent = detectedTab.host || 'stepik.org';
            showRestore = Boolean(detectedTab.confirmed && detectedTab.canShow && detectedTab.hidden === true && enabled);
        } else {
            refs.currentSiteCaption.textContent = 'Текущая вкладка';
            refs.currentSiteTitle.textContent = 'Откройте OpenEdu, Moodle или Stepik';
            showRestore = false;
        }
        refs.currentSiteTitle.title = refs.currentSiteTitle.textContent;
        refs.hiddenStickStrip?.classList.toggle('hidden', !showRestore);
        refs.showStickBtn.classList.toggle('hidden', !showRestore);
    }

    function formatOpeneduSummary() {
        const modeMap = {
            stick: 'Палочка',
            assist: 'Авто-вставка',
            autoSolve: 'Авто-прохождение'
        };
        const displayMap = {
            popover: 'Всплывающее',
            sidebar: 'Боковая панель'
        };
        const modeLabel = modeMap[settings.openedu?.mode] || 'Палочка';
        const displayLabel = displayMap[settings.openedu?.displayMode] || 'Боковая панель';
        return `${modeLabel} · ${displayLabel}`;
    }

    function formatMoodleSummary() {
        const provider = settings.moodle?.providerMode || 'auto';
        const displayLabel = (settings.moodle?.displayMode || 'popover') === 'sidebar'
            ? 'Боковая панель'
            : 'Всплывающее';
        if (provider === 'syncshare') {
            return 'Только SyncShare';
        }
        if (provider === 'moodush') {
            return `Только MooDuSh · ${displayLabel}`;
        }
        return 'Авто (MooDuSh + SyncShare)';
    }

    function formatStepikSummary() {
        const displayLabel = (settings.stepik?.displayMode || 'popover') === 'sidebar'
            ? 'Боковая панель'
            : 'Всплывающее';
        if (settings.platforms?.stepik?.enabled === false) {
            return `Выключено · ${displayLabel}`;
        }
        return `Палочка · ${displayLabel}`;
    }

    function renderPlatformList() {
        const rows = Array.from(refs.platformList.querySelectorAll('.platform-row'));
        const showSearch = rows.length > 3;
        refs.platformSearchWrap.classList.toggle('hidden', !showSearch);

        // Stable order (OpenEdu, Moodle, Stepik) — NEVER reorder rows on open!
        refs.openBadgeOpenedu?.classList.toggle('hidden', detectedTab.platform !== 'openedu');
        refs.openBadgeMoodle?.classList.toggle('hidden', detectedTab.platform !== 'moodle');
        refs.openBadgeStepik?.classList.toggle('hidden', detectedTab.platform !== 'stepik');

        const openeduEnabled = settings.platforms?.openedu?.enabled !== false;
        const moodleEnabled = settings.platforms?.moodle?.enabled !== false;
        const stepikEnabled = settings.platforms?.stepik?.enabled !== false;
        refs.toggleOpenedu.setAttribute('aria-checked', String(openeduEnabled));
        refs.toggleMoodle.setAttribute('aria-checked', String(moodleEnabled));
        refs.toggleStepik?.setAttribute('aria-checked', String(stepikEnabled));

        if (refs.openeduSummary) {
            refs.openeduSummary.textContent = formatOpeneduSummary();
        }
        if (refs.moodleSummary) {
            refs.moodleSummary.textContent = formatMoodleSummary();
        }
        if (refs.stepikSummary) {
            refs.stepikSummary.textContent = formatStepikSummary();
        }

        rows.forEach((row) => {
            const id = row.getAttribute('data-platform');
            const enabled = id === 'moodle' ? moodleEnabled : (id === 'stepik' ? stepikEnabled : openeduEnabled);
            row.setAttribute('data-enabled', String(enabled));
        });

        refs.openeduDisabledHint?.classList.toggle('hidden', openeduEnabled);
        refs.openeduDisabledBadge?.classList.toggle('hidden', openeduEnabled);
        refs.moodleDisabledHint?.classList.toggle('hidden', moodleEnabled);
        refs.moodleDisabledBadge?.classList.toggle('hidden', moodleEnabled);
        refs.stepikDisabledHint?.classList.toggle('hidden', stepikEnabled);
        refs.stepikDisabledBadge?.classList.toggle('hidden', stepikEnabled);
    }

    function renderConnectionStrip() {
        const conn = getConnectionStatus();
        refs.connectionStatusText.setAttribute('data-connected', String(conn.connected));
        refs.connectionStatusLabel.textContent = conn.connected
            ? (conn.isCustomBackend ? 'Аккаунт подключён (свой сервер)' : 'Аккаунт подключён')
            : 'Аккаунт не подключён';
        refs.connectionActionsConnected.classList.toggle('hidden', !conn.connected);
        refs.connectionActionsDisconnected.classList.toggle('hidden', conn.connected);
        if (!conn.connected) {
            refs.disconnectConfirmRow.classList.add('hidden');
        }
    }

    function cancelInFlightAuthChecks() {
        if (activeSetupAbortController) {
            try { activeSetupAbortController.abort(); } catch (_) {}
            activeSetupAbortController = null;
        }
        if (activeOriginAbortController) {
            try { activeOriginAbortController.abort(); } catch (_) {}
            activeOriginAbortController = null;
        }
        if (refs.setupContinueBtn) refs.setupContinueBtn.disabled = false;
        if (refs.originChangeConfirmBtn) refs.originChangeConfirmBtn.disabled = false;
        if (refs.originChangeDisconnectBtn) refs.originChangeDisconnectBtn.disabled = false;
    }

    function hideOriginChangeBox(restoreDraft = false) {
        pendingOriginChange = null;
        refs.originChangeBox?.classList.add('hidden');
        if (refs.originChangeToken) refs.originChangeToken.value = '';
        setOriginChangeError('');
        if (restoreDraft && refs.backendApiBaseUrl) {
            const conn = getConnectionStatus();
            refs.backendApiBaseUrl.value = conn.isCustomBackend ? conn.apiBaseUrl : '';
            backendUrlDraftDirty = false;
            setBackendUrlError('');
        }
    }

    let closeNews, newsOrigin;
    function leaveNews() {
        if (currentScreen !== 'news') return;
        showScreen(newsOrigin);
        $('newsBanner').querySelector('.news-open')?.focus({ preventScroll: true });
    }
    $('newsBackBtn')?.addEventListener('click', leaveNews);
    function showScreen(screenName) {
        if (!accepted) screenName = 'privacy';
        if (currentScreen === 'setup' && screenName !== 'setup') {
            cancelInFlightAuthChecks();
        }
        if (currentScreen === 'dev' && screenName !== 'dev') {
            hideOriginChangeBox(true);
        }
        const returningFromNews = currentScreen === 'news' && screenName === newsOrigin;
        const previous = currentScreen;
        const origin = document.activeElement;
        currentScreen = screenName;
        $('newsScreen')?.classList.toggle('hidden', screenName !== 'news');
        $('newsBanner')?.classList.toggle('hidden', screenName === 'news');
        if (accepted && (screenName === 'app' || (screenName === 'setup' && !setupReturnScreen))) {
            closeNews ||= window.MoodushAnnouncementBanner?.mount($('newsBanner'), chrome, window.MoodushAnnouncements, {
                detail: $('newsDetail'),
                open() {
                    newsOrigin = currentScreen;
                    showScreen('news');
                    $('newsDetail').scrollTop = 0;
                    $('newsBackBtn').focus({ preventScroll: true });
                },
                back: leaveNews,
            });
        } else if (screenName !== 'news') {
            closeNews?.();
            closeNews = null;
        }
        const isMainHeaderVisible = screenName === 'app' || screenName === 'privacy' || (screenName === 'setup' && !setupReturnScreen);
        refs.mainBrandBar.classList.toggle('hidden', !isMainHeaderVisible);

        refs.privacyScreen.classList.toggle('hidden', screenName !== 'privacy');
        refs.setupScreen.classList.toggle('hidden', screenName !== 'setup');
        refs.appScreen.classList.toggle('hidden', screenName !== 'app');
        refs.openeduScreen?.classList.toggle('hidden', screenName !== 'platform-openedu');
        refs.moodleScreen?.classList.toggle('hidden', screenName !== 'platform-moodle');
        refs.stepikScreen?.classList.toggle('hidden', screenName !== 'platform-stepik');
        refs.settingsScreen.classList.toggle('hidden', screenName !== 'settings');
        refs.devScreen.classList.toggle('hidden', screenName !== 'dev');
        refs.statsScreen.classList.toggle('hidden', screenName !== 'stats');

        if (screenName === 'setup' && !returningFromNews) {
            const isSubView = Boolean(setupReturnScreen);
            refs.setupSubHeader.classList.toggle('hidden', !isSubView);
            refs.setupOnboardingTitle.classList.toggle('hidden', isSubView);
            const titleText = setupIntent === 'replace' ? 'Изменить токен' : 'Войти в MooDuSh';
            refs.setupTitle.textContent = titleText;
            refs.setupOnboardingTitle.textContent = titleText;
            refs.setupContinueBtn.textContent = setupIntent === 'replace' ? 'Сохранить токен' : 'Войти';
            refs.setupSubtitle?.classList.toggle('hidden', isSubView);
            // CRITICAL security invariant: NEVER populate stored raw token into DOM input!
            refs.backendApiToken.value = '';
            setSetupError('');
        }
        if (previous === screenName || returningFromNews || screenName === 'news') return;
        const target = returnFocus.get(previous);
        if (target?.screen === screenName && target.element.isConnected && !target.element.closest('.hidden')) {
            returnFocus.delete(previous);
            target.element.focus({ preventScroll: true });
        } else {
            if (origin && origin !== document.body) returnFocus.set(screenName, { screen: previous, element: origin });
            document.querySelector('.screen:not(.hidden) .back-btn')?.focus({ preventScroll: true });
        }
    }

    function setSetupError(message) {
        if (!refs.setupError) return;
        refs.setupError.textContent = String(message || '');
        refs.setupError.classList.toggle('hidden', !message);
    }

    function setBackendUrlError(message) {
        if (!refs.backendUrlError) return;
        refs.backendUrlError.textContent = String(message || '');
        refs.backendUrlError.classList.toggle('hidden', !message);
    }

    function setOriginChangeError(message) {
        if (!refs.originChangeError) return;
        refs.originChangeError.textContent = String(message || '');
        refs.originChangeError.classList.toggle('hidden', !message);
    }

    function routeInitial() {
        const conn = getConnectionStatus();
        if (!accepted) {
            showScreen('privacy');
        } else if (!conn.connected) {
            setupReturnScreen = null;
            setupIntent = 'connect';
            showScreen('setup');
        } else {
            showScreen('app');
        }
    }

    function updateModeVisibility() {
        const openeduMode = refs.openeduMode.value || settings.openedu.mode;
        const moodleMode = refs.moodleMode.value || settings.moodle.mode;

        function reveal(element, visible, selector) {
            if (!visible && element.contains(document.activeElement)) selector.focus({ preventScroll: true });
            element.toggleAttribute('inert', !visible);
            if (!element.classList.contains('mode-section')) element.classList.toggle('hidden', !visible);
        }
        reveal($('openeduContext'), openeduMode !== 'stick', refs.openeduMode);
        reveal($('openeduAdvance'), openeduMode === 'autoSolve', refs.openeduMode);
        reveal(refs.openeduAutoCheckRow, openeduMode === 'assist', refs.openeduMode);
        reveal(refs.openeduAutoSubmitHint, openeduMode === 'autoSolve', refs.openeduMode);

        const solvingMode = moodleMode === 'autoSolve';
        reveal($('moodleContext'), moodleMode !== 'wand', refs.moodleMode);
        reveal(refs.autoSolveControls, solvingMode, refs.moodleMode);
        reveal($('moodleDelay'), solvingMode, refs.moodleMode);
        reveal(refs.moodleNextBtnRow, solvingMode, refs.moodleMode);
        reveal(refs.moodleAutoInsertRow, moodleMode === 'autoInsert', refs.moodleMode);

        const moodleProvider = refs.moodleProviderMode?.value || settings.moodle.providerMode || 'auto';
        const moodleProviderHints = {
            auto: 'SyncShare помогает решать, а твои проверенные ответы пополняют базу MooDuSh',
            moodush: 'Только база и единый интерфейс MooDuSh',
            syncshare: 'Классический режим SyncShare'
        };
        if (refs.moodleProviderHint) {
            refs.moodleProviderHint.textContent = moodleProviderHints[moodleProvider] || moodleProviderHints.auto;
        }
        const reload = detectedTab.platform === 'moodle' && detectedTab.confirmed && moodleProvider !== originalProvider;
        refs.moodleReload.classList.toggle('hidden', !reload);
        refs.moodleProviderHint.classList.toggle('hidden', reload);
        const moodleDisplayDisabled = moodleProvider === 'syncshare';
        for (const control of [refs.moodleScreenshotToggle, refs.allowPopularity]) {
            control.disabled = moodleDisplayDisabled;
            control.closest('.setting-row').classList.toggle('setting-row--disabled', moodleDisplayDisabled);
        }
        $('wandHelp').textContent = moodleDisplayDisabled
            ? 'Esc скрывает кнопки SyncShare' : 'Esc сворачивает окно ответов';
        const thresholds = !moodleDisplayDisabled && refs.allowPopularity.getAttribute('aria-checked') === 'true';
        reveal(refs.moodleThresholds, thresholds, refs.moodleMode);
        reveal($('moodleAdvanced'), thresholds || solvingMode, refs.moodleMode);
        refs.moodleDisplayModeRow?.classList.toggle('setting-row--disabled', moodleDisplayDisabled);
        if (refs.moodleDisplayPopover) refs.moodleDisplayPopover.disabled = moodleDisplayDisabled;
        if (refs.moodleDisplaySidebar) refs.moodleDisplaySidebar.disabled = moodleDisplayDisabled;
        if (refs.moodleDisplayModeHint) {
            if (moodleDisplayDisabled) {
                refs.moodleDisplayModeHint.textContent = 'Доступно в режимах «Авто» и «Только MooDuSh»';
            } else {
                const dm = settings.moodle?.displayMode || 'popover';
                refs.moodleDisplayModeHint.textContent = dm === 'sidebar'
                    ? 'Боковая панель со списком и поиском'
                    : 'Только иконка и выпадающее меню у вопроса';
            }
        }

        const canStartMoodle = detectedTab.platform === 'moodle'
            && detectedTab.confirmed && detectedTab.canShow && !detectedTab.review
            && settings.platforms?.moodle?.enabled !== false;
        const solving = Boolean(activeTabMoodleAutoSolving && canStartMoodle);
        refs.btnMoodleAutoToggle.textContent = solving ? 'Стоп' : 'Старт';
        refs.btnMoodleAutoToggle.className = solving ? 'btn btn-sm btn-danger' : 'btn btn-sm btn-primary';
        refs.btnMoodleAutoToggle.disabled = !canStartMoodle;
        $('attemptHint').classList.toggle('hidden', canStartMoodle);
    }

    function hotkeyId(raw) {
        const { ctrl, alt, shift, meta, key } = facade.parseHotkey(raw);
        if (!key || /^(esc(ape)?|tab|(shift|control|alt|meta)(left|right)?)$/i.test(key)) return '';
        return [ctrl, alt, shift, meta, formatHotkeyDisplay(key).toLowerCase()].join('+');
    }

    function safeMoodleKeys(moodle) {
        const wandHotkey = hotkeyId(moodle.wandHotkey) ? moodle.wandHotkey : 'Alt+KeyS';
        const insert = hotkeyId(moodle.insertHotkey);
        const fallback = hotkeyId(wandHotkey) === hotkeyId('Alt+KeyA') ? 'Alt+KeyI' : 'Alt+KeyA';
        const insertHotkey = insert && insert !== hotkeyId(wandHotkey) ? moodle.insertHotkey : fallback;
        return { wandHotkey, insertHotkey };
    }

    function applyStateToUi() {
        if (pendingWrites) return;
        const keys = safeMoodleKeys(settings.moodle);
        applyTheme(settings.ui?.theme || 'auto');

        const conn = getConnectionStatus();
        // Self-host URL input: keep unsaved user draft intact while editing!
        if (!backendUrlDraftDirty && refs.backendApiBaseUrl) {
            refs.backendApiBaseUrl.value = conn.isCustomBackend ? conn.apiBaseUrl : '';
        }
        refs.openeduBackendVersion.value = settings.openedu.backendVersion || 'v2';

        // CRITICAL: Never pre-fill stored token into #backendApiToken!
        refs.openeduMode.value = settings.openedu.mode || 'stick';
        const openeduDisplayMode = settings.openedu.displayMode === 'popover' ? 'popover' : 'sidebar';
        refs.openeduDisplayPopover?.setAttribute('aria-checked', String(openeduDisplayMode === 'popover'));
        refs.openeduDisplaySidebar?.setAttribute('aria-checked', String(openeduDisplayMode === 'sidebar'));
        if (refs.openeduDisplayModeHint) {
            refs.openeduDisplayModeHint.textContent = openeduDisplayMode === 'popover'
                ? 'Только иконка и выпадающее меню у вопроса'
                : 'Боковая панель со списком и поиском';
        }
        refs.openeduScreenshotToggle?.setAttribute('aria-checked', String(settings.openedu.screenshotButtonEnabled === true));
        setHotkeyInputValue(refs.openeduHotkey, settings.openedu.stickHotkey || 'Alt+KeyS');

        const accuracyPolicy = typeof facade.getAutoAccuracyPolicy === 'function'
            ? facade.getAutoAccuracyPolicy(settings.openedu)
            : (!settings.openedu.autoUseSimilarAnswers ? 'verified_only' : (settings.openedu.autoUseFallbackAnswers ? 'allow_fallback' : 'verified_and_similar'));
        refs.openeduAutoAccuracy.value = accuracyPolicy;
        refs.openeduAutoCheckAnswers.checked = Boolean(settings.openedu.autoCheckAnswers);
        refs.openeduMissingAnswerAction.value = settings.openedu.missingAnswerAction || 'stop';

        const advancePolicy = typeof facade.getAutoAdvancePolicy === 'function'
            ? facade.getAutoAdvancePolicy(settings.openedu)
            : (!settings.openedu.autoAdvanceEnabled ? 'off' : (settings.openedu.requiredCompletionOnly !== false ? 'after_completion' : 'always'));
        refs.openeduAutoAdvancePolicy.value = advancePolicy;
        const delaySec = Math.max(0.5, Number(settings.openedu.autoAdvanceDelayMs || 1800) / 1000);
        refs.openeduAutoAdvanceDelaySec.value = String(Number(delaySec.toFixed(1)));

        refs.openeduShowFallbackStats.checked = settings.openedu.showFallbackStats !== false;
        const refreshPolicy = typeof facade.getRefreshPolicy === 'function'
            ? facade.getRefreshPolicy(settings.openedu)
            : (settings.openedu.activeTabRefreshEnabled ? 'after_submit_or_empty' : (settings.openedu.activeTabPostSubmitRefreshEnabled ? 'after_submit' : 'never'));
        refs.openeduRefreshPolicy.value = refreshPolicy;

        if (refs.moodleProviderMode) {
            refs.moodleProviderMode.value = settings.moodle.providerMode || 'auto';
        }
        const moodleDisplayMode = settings.moodle.displayMode === 'sidebar' ? 'sidebar' : 'popover';
        refs.moodleDisplayPopover?.setAttribute('aria-checked', String(moodleDisplayMode === 'popover'));
        refs.moodleDisplaySidebar?.setAttribute('aria-checked', String(moodleDisplayMode === 'sidebar'));
        refs.moodleScreenshotToggle?.setAttribute('aria-checked', String(settings.moodle.screenshotButtonEnabled === true));
        const policy = settings.moodle.autoPolicy || { minVotes: 5, minDiff: 3, minPercent: 70 };
        refs.allowPopularity.setAttribute('aria-checked', String(policy.allowPopularity !== false));
        for (const field of ['minVotes', 'minDiff', 'minPercent']) refs[field].value = policy[field];
        refs.moodleMode.value = settings.moodle.mode || 'wand';
        refs.moodleAutoAdvanceDelaySec.value = String((settings.moodle.autoAdvanceDelayMs ?? 1500) / 1000);
        setHotkeyInputValue(refs.wandKey, keys.wandHotkey);
        refs.moodleAutoInsertOnLoad.checked = settings.moodle.autoInsertOnLoad !== false;
        setHotkeyInputValue(refs.moodleInsertKey, keys.insertHotkey);
        refs.nextBtnSelector.value = settings.moodle.nextButtonText || 'Следующая страница';

        const stepikDisplayMode = settings.stepik?.displayMode === 'sidebar' ? 'sidebar' : 'popover';
        refs.stepikDisplayPopover?.setAttribute('aria-checked', String(stepikDisplayMode === 'popover'));
        refs.stepikDisplaySidebar?.setAttribute('aria-checked', String(stepikDisplayMode === 'sidebar'));
        if (refs.stepikDisplayModeHint) {
            refs.stepikDisplayModeHint.textContent = stepikDisplayMode === 'sidebar'
                ? 'Боковая панель со списком и поиском'
                : 'Только иконка и выпадающее меню у вопроса';
        }
        refs.stepikScreenshotToggle?.setAttribute('aria-checked', String(settings.stepik?.screenshotButtonEnabled === true));
        setHotkeyInputValue(refs.stepikHotkey, settings.stepik?.wandHotkey || 'Alt+KeyS');

        refs.openeduDebugOverlay.checked = Boolean(settings.diagnostics?.openeduDebugOverlay);

        renderCurrentSiteBanner();
        renderPlatformList();
        renderConnectionStrip();
        updateModeVisibility();
    }

    /**
     * P1-11: Serialized declarative JSON patch routed exclusively through the single worker
     * port ('moodush.settings.v3') via facade.patchSettingsObject.
     * Broadcasts ONLY public settings (never apiToken) to active tab, and rolls back UI on write failure.
     */
    async function patchSettings(patchOrMutator, reason) {
        pendingWrites++;
        try {
            let saved;
            if (patchOrMutator && typeof patchOrMutator === 'object' && !Array.isArray(patchOrMutator)) {
                if (typeof facade.patchSettingsObject === 'function') {
                    saved = await facade.patchSettingsObject(patchOrMutator);
                } else {
                    saved = await facade.updateSettings(patchOrMutator);
                }
            } else if (typeof facade.updateSettings === 'function') {
                saved = await facade.updateSettings(patchOrMutator);
            } else {
                const current = await facade.getSettings();
                const draft = JSON.parse(JSON.stringify(current));
                const next = patchOrMutator(draft) || draft;
                saved = await facade.saveSettings(next);
            }
            settings = saved;
            void sendToTab(detectedTab.tabId, {
                type: 'SETTINGS_UPDATED',
                settings: getPublicSettingsForTab(saved),
                reason: reason || 'popup'
            });
            showSaveStatus('Сохранено', false);
            return { ok: true, settings: saved };
        } catch (_) {
            showSaveStatus('Ошибка сохранения', true);
            return { ok: false, settings };
        } finally {
            pendingWrites--;
            applyStateToUi();
        }
    }

    // Keep cancellation on navigation and cover the response body with the same deadline.
    function request(url, options) {
        const controller = new AbortController();
        const abort = () => controller.abort();
        if (options.signal?.aborted) abort();
        else options.signal?.addEventListener('abort', abort, { once: true });
        const signal = controller.signal;
        const timer = setTimeout(abort, 8000);
        signal.addEventListener('abort', () => {
            clearTimeout(timer);
            options.signal?.removeEventListener('abort', abort);
        }, { once: true });
        return fetch(url, { ...options, signal, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' });
    }

    function telemetryAllowed() {
        return Boolean(accepted && settings.onboarding?.allowTechnicalDataCollection !== false);
    }

    async function reportExtensionEvent(eventName, onceKey, platformOverride) {
        if (!telemetryAllowed()) return;
        const key = 'paramExtExtensionEvent:' + onceKey;
        try {
            if (onceKey && localStorage.getItem(key)) return;
        } catch (_) {
            return;
        }
        const baseUrl = savedOpeneduBaseUrl();
        if (!baseUrl) return;
        const conn = getConnectionStatus();
        const payload = {
            eventName,
            extensionVersion: manifest.version || 'unknown',
            buildId: String(buildConfig.buildId || 'local-dev'),
            channel: String(buildConfig.buildChannel || 'local'),
            platform: platformOverride || 'unknown',
            authMode: conn.connected ? 'openedu-token' : (conn.moodleOnly ? 'moodle-only' : 'anonymous')
        };
        try {
            const response = await request(baseUrl + '/v2/extension/events', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
                cache: 'no-store'
            });
            if (response.ok && onceKey) {
                localStorage.setItem(key, new Date().toISOString());
            }
        } catch (_) {
            // Anonymous counters are best-effort only.
        }
    }

    function reportStartupEvents() {
        if (!telemetryAllowed() || startupEventsReported) return;
        startupEventsReported = true;
        const today = new Date().toISOString().slice(0, 10);
        void reportExtensionEvent('extension_installed', 'install-v1', 'unknown');
        void reportExtensionEvent('popup_opened', 'popup-opened-' + today, 'unknown');
    }

    /**
     * P0-1: Unauthenticated server availability check — NEVER sends any Bearer / X-API-Token header.
     */
    async function checkServerAvailability({ apiBaseUrl, signal }) {
        const validated = validateUrlDraft(apiBaseUrl);
        if (!validated.ok) {
            return { ok: false, status: 0, code: 'invalid_url', error: validated.error };
        }
        try {
            const response = await request(validated.normalized + '/v2/status', {
                method: 'GET',
                cache: 'no-store',
                redirect: 'error',
                signal
            });
            if (response.redirected) {
                return {
                    ok: false,
                    status: response.status,
                    code: 'redirect_blocked',
                    error: 'Сервер перенаправил запрос — проверьте адрес'
                };
            }
            if (response.ok && response.status !== 204) {
                return { ok: true, status: response.status, origin: validated.origin, normalized: validated.normalized };
            }
            return {
                ok: false,
                status: response.status,
                code: 'server_unreachable',
                error: 'Сервер недоступен (HTTP ' + response.status + ')'
            };
        } catch (err) {
            if (err && err.name === 'AbortError') {
                return { ok: false, status: 0, code: 'aborted', error: 'Проверка отменена' };
            }
            return { ok: false, status: 0, code: 'network_error', error: 'Сервер временно недоступен' };
        }
    }

    /**
     * P1-3: Protected token authorization check using /v2/users/me/stats (enforces require_api_token).
     * Rejects redirects, 204, HTML, non-JSON, and arbitrary 200 payloads — requires { ok: true, stats: <object> }.
     */
    async function verifyOpeneduAuth({ token, apiBaseUrl, signal }) {
        const cleanToken = String(token || '').trim();
        if (!cleanToken) {
            return { ok: false, status: 0, code: 'empty_token', error: 'Введите токен из @paramext_bot' };
        }
        const validated = validateUrlDraft(apiBaseUrl);
        if (!validated.ok) {
            return { ok: false, status: 0, code: 'invalid_url', error: validated.error };
        }
        try {
            const response = await request(validated.normalized + '/v2/users/me/stats', {
                method: 'GET',
                headers: globalThis.MoodushSettingsFacade?.installHeaders
                    ? await globalThis.MoodushSettingsFacade.installHeaders(validated.normalized, { Authorization: 'Bearer ' + cleanToken }) : { Authorization: 'Bearer ' + cleanToken },
                cache: 'no-store',
                redirect: 'error',
                signal
            });
            if (response.redirected) {
                return {
                    ok: false,
                    status: response.status,
                    code: 'redirect_blocked',
                    error: 'Запрос авторизации был перенаправлен — проверьте адрес сервера'
                };
            }
            if (response.status === 401 || response.status === 403) {
                return {
                    ok: false,
                    status: response.status,
                    code: 'invalid_token',
                    error: 'Токен не подошёл — получите новый в @paramext_bot'
                };
            }
            if (!response.ok || response.status === 204) {
                return {
                    ok: false,
                    status: response.status,
                    code: 'verify_failed',
                    error: 'Не удалось подтвердить авторизацию (HTTP ' + response.status + ')'
                };
            }
            let data;
            try {
                data = await response.json();
            } catch (_) {
                return {
                    ok: false,
                    status: response.status,
                    code: 'invalid_response',
                    error: 'Сервер вернул не JSON — проверьте адрес и токен'
                };
            }
            if (!data || data.ok !== true || !data.stats || typeof data.stats !== 'object' || Array.isArray(data.stats)) {
                return {
                    ok: false,
                    status: response.status,
                    code: 'invalid_contract',
                    error: 'Сервер не подтвердил авторизацию токена'
                };
            }
            return { ok: true, status: response.status };
        } catch (err) {
            if (err && err.name === 'AbortError') {
                return { ok: false, status: 0, code: 'aborted', error: 'Проверка отменена' };
            }
            return { ok: false, status: 0, code: 'network_error', error: 'Сервер временно недоступен' };
        }
    }

    function setBackendPingUi(text, ok) {
        if (!refs.backendPingStatus) return;
        refs.backendPingStatus.textContent = text;
        refs.backendPingStatus.classList.toggle('online', ok === true);
        refs.backendPingStatus.classList.toggle('offline', ok === false);
    }

    async function pingBackend() {
        if (activePingAbortController) {
            try { activePingAbortController.abort(); } catch (_) {}
        }
        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        activePingAbortController = controller;

        setBackendUrlError('');
        const validated = validateUrlDraft(refs.backendApiBaseUrl?.value || '');
        if (!validated.ok) {
            setBackendUrlError(validated.error);
            setBackendPingUi('Некорректный URL', false);
            return false;
        }

        const savedUrl = savedOpeneduBaseUrl();
        const sameOrigin = typeof facade.isSameBackendOrigin === 'function'
            ? facade.isSameBackendOrigin(savedUrl, validated.normalized)
            : (validated.origin === new URL(savedUrl).origin);
        const token = settings.backend?.openedu?.apiToken || '';

        setBackendPingUi('Проверка…', null);

        // P0-1: NEVER send stored token to a different origin!
        if (!sameOrigin || !token) {
            const avail = await checkServerAvailability({
                apiBaseUrl: validated.normalized,
                signal: controller ? controller.signal : undefined
            });
            if (avail.code === 'aborted') return false;
            if (avail.ok) {
                setBackendPingUi(sameOrigin ? 'Сервер доступен (нужен токен)' : 'Доступен · нужен новый токен', true);
            } else {
                setBackendPingUi(avail.error || 'Недоступен', false);
            }
            return avail.ok;
        }

        const auth = await verifyOpeneduAuth({
            token,
            apiBaseUrl: validated.normalized,
            signal: controller ? controller.signal : undefined
        });
        if (auth.code === 'aborted') return false;
        if (auth.ok) {
            setBackendPingUi('Подключено', true);
        } else {
            setBackendPingUi(auth.error || 'Недоступен', false);
        }
        return auth.ok;
    }

    async function refreshStats() {
        if (!accepted) return;
        const conn = getConnectionStatus();
        const token = settings.backend?.openedu?.apiToken || '';
        refs.statsEmptyHint.classList.toggle('hidden', conn.connected);
        if (!conn.connected || !token) {
            refs.statCourses.textContent = '0';
            refs.statTests.textContent = '0';
            refs.statQuestions.textContent = '0';
            refs.statCompletions.textContent = '0';
            return;
        }
        if ((settings.openedu.backendVersion || 'v2') !== 'v2') {
            refs.statQuestions.textContent = 'V1';
            return;
        }
        try {
            const response = await request(conn.apiBaseUrl + '/v2/users/me/stats', {
                headers: globalThis.MoodushSettingsFacade?.installHeaders
                    ? await globalThis.MoodushSettingsFacade.installHeaders(conn.apiBaseUrl, { Authorization: 'Bearer ' + token }) : { Authorization: 'Bearer ' + token },
                redirect: 'error',
                cache: 'no-store'
            });
            const data = await response.json();
            const stats = data.stats || {};
            refs.statCourses.textContent = String(stats.courses || 0);
            refs.statTests.textContent = String(stats.tests || 0);
            refs.statQuestions.textContent = String(stats.questions || 0);
            refs.statCompletions.textContent = String(stats.completions || 0);
        } catch (_) {
            refs.statQuestions.textContent = '!';
        }
    }

    function hideUpdateNoticeBanner() {
        activeUpdateVersion = '';
        refs.updateNoticeBanner?.classList.add('hidden');
    }

    function renderUpdateNoticeBanner(info) {
        if (!refs.updateNoticeBanner || !refs.updateNoticeTitle || !refs.updateNoticeLink) return false;
        const updateApi = window.MoodushUpdateNotice;
        const safeUrl = updateApi && info ? updateApi.sanitizeReleaseUrl(info.releaseUrl) : '';
        const latestVersion = normalizeUpdateVersion(info?.latestVersion);
        if (!info || !info.available || !latestVersion || !safeUrl || (dismissedUpdateVersion && dismissedUpdateVersion === latestVersion)) {
            hideUpdateNoticeBanner();
            return false;
        }
        activeUpdateVersion = latestVersion;
        refs.updateNoticeTitle.textContent = 'Доступна версия v' + latestVersion;
        refs.updateNoticeLink.href = safeUrl;
        refs.updateNoticeBanner.classList.remove('hidden');
        return true;
    }

    async function checkUpdate(force = false) {
        if (!accepted) return;
        const baseUrl = savedOpeneduBaseUrl();
        const currentVersion = manifest.version || '';
        const updateApi = window.MoodushUpdateNotice;

        refs.updateStatus.textContent = 'Проверка…';
        refs.updateStatus.classList.remove('online', 'offline');

        if (!updateApi || typeof updateApi.checkForExtensionUpdate !== 'function') {
            hideUpdateNoticeBanner();
            refs.updateStatus.textContent = 'Не проверено';
            return;
        }

        const result = await updateApi.checkForExtensionUpdate({
            baseUrl,
            updateCheckUrl: buildConfig.updateCheckUrl || '',
            buildId: buildConfig.buildId || '',
            currentVersion,
            force: Boolean(force)
        });

        const latestVersion = normalizeUpdateVersion(result.latestVersion);
        const dismissedExternally = Boolean(latestVersion && dismissedUpdateVersion && dismissedUpdateVersion === latestVersion);
        const effectiveResult = dismissedExternally
            ? Object.assign({}, result, { available: false, dismissed: true })
            : result;

        renderUpdateNoticeBanner(effectiveResult);

        if (effectiveResult.available && effectiveResult.latestVersion) {
            refs.updateStatus.textContent = 'Доступна v' + effectiveResult.latestVersion;
            refs.updateStatus.classList.add('offline');
        } else if (effectiveResult.dismissed && effectiveResult.latestVersion) {
            refs.updateStatus.textContent = 'Доступна v' + effectiveResult.latestVersion + ' (скрыто)';
        } else if (effectiveResult.latestVersion) {
            refs.updateStatus.textContent = 'Актуально';
            refs.updateStatus.classList.add('online');
        } else {
            refs.updateStatus.textContent = force ? 'Ошибка' : 'Не проверено';
            if (force) refs.updateStatus.classList.add('offline');
        }
    }

    function fieldHint(input, text) {
        const id = input.id + 'Hint';
        let hint = $(id);
        if (!hint && !text) return;
        if (!hint) {
            hint = document.createElement('div');
            hint.id = id;
            hint.className = 'field-hint';
            hint.setAttribute('role', 'status');
            const row = input.closest('.setting-row, #moodleThresholds');
            const stack = row.querySelector('.setting-label-stack');
            if (stack) stack.append(hint);
            else row.after(hint);
            input.setAttribute('aria-describedby', id);
        }
        hint.textContent = text;
        hint.hidden = !text;
        const help = hint.parentElement.querySelector(':scope > .setting-subhint');
        if (help) help.hidden = Boolean(text);
    }

    function bindHotkey(input, onSaveCode, peer) {
        if (!input) return;
        input.addEventListener('keydown', (event) => {
            if (event.key === 'Tab' || event.isComposing || event.keyCode === 229) return;
            event.preventDefault();
            if (event.repeat || ['Shift', 'Control', 'Alt', 'Meta', 'AltGraph'].includes(event.key)) return;
            fieldHint(input, '');
            if (event.key === 'Escape' || event.code === 'Escape') {
                fieldHint(input, 'Esc зарезервирован');
                return;
            }
            if (['Backspace', 'Delete'].includes(event.key) && !event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey) return;
            const value = facade.serializeHotkey(event);
            const id = hotkeyId(value);
            if (!id || id === hotkeyId(input.dataset.rawHotkey)) return;
            if (peer && (id === hotkeyId(peer.dataset.rawHotkey) || facade.hotkeyMatches(event, peer.dataset.rawHotkey))) {
                fieldHint(input, 'Эта комбинация уже занята');
                return;
            }
            setHotkeyInputValue(input, value);
            void onSaveCode(value);
        });
    }

    function bindField(input, savedValue, save) {
        let pending;
        function commit() {
            const numeric = input.type === 'number';
            const value = numeric ? input.valueAsNumber : input.value.trim();
            if (!input.validity.valid || (numeric ? !Number.isFinite(value) : !value)) {
                input.value = savedValue();
                fieldHint(input, numeric ? 'Введите число от ' + input.min + ' до ' + input.max : 'Введите текст кнопки');
                return;
            }
            input.value = String(value);
            if (pending === value || String(savedValue()) === input.value) return;
            fieldHint(input, '');
            pending = value;
            void save(value).finally(() => { if (pending === value) pending = undefined; });
        }
        input.addEventListener('input', () => fieldHint(input, ''));
        input.addEventListener('change', commit);
        input.addEventListener('blur', commit);
        input.addEventListener('keydown', event => {
            if (event.key === 'Enter' && !event.isComposing) {
                event.preventDefault();
                commit();
            }
        });
    }

    // Static metadata
    refs.devVersion.textContent = manifest.version || 'unknown';
    refs.buildStatus.textContent = String(buildConfig.buildChannel || 'local') + ' / ' + String(buildConfig.buildId || 'local-dev').slice(0, 8);
    const configuredBotLink = String(buildConfig.botLink || 'https://t.me/paramext_bot').trim();
    const configuredTelegramChannelLink = String(buildConfig.telegramChannelLink || buildConfig.telegramLink || '').trim();
    if (refs.telegramChannelLink) {
        refs.telegramChannelLink.href = configuredTelegramChannelLink || '#';
        refs.telegramChannelLink.classList.toggle('hidden', !configuredTelegramChannelLink);
    }
    refs.botLink.href = configuredBotLink || 'https://t.me/paramext_bot';
    refs.mainLogo?.addEventListener('error', () => {
        refs.mainLogo.src = '../../logo_main.png';
    });

    // Storage listeners (including V2 sync per P1-11)
    chrome.storage.onChanged?.addListener((changes, area) => {
        if (area !== 'local') return;
        if (changes.moodushConsentV1) {
            accepted = changes.moodushConsentV1.newValue?.accepted === true;
            if (!accepted) window.ParamExtOpeneduRules?.stop?.();
            routeInitial();
        }
        if (changes.openeduRulesCache) void updateRulesStatus();
        const dismissedKey = window.MoodushUpdateNotice?.DISMISSED_STORAGE_KEY || 'moodush_dismissed_update_version';
        if (changes[dismissedKey]) {
            dismissedUpdateVersion = normalizeUpdateVersion(changes[dismissedKey].newValue);
            if (activeUpdateVersion && dismissedUpdateVersion === activeUpdateVersion) {
                hideUpdateNoticeBanner();
                refs.updateStatus.textContent = 'Доступна v' + activeUpdateVersion + ' (скрыто)';
                refs.updateStatus.classList.remove('online', 'offline');
            }
        }
        const settingsKey = facade.STORAGE_KEY || 'paramExtPlatformSettingsV2';
        if (changes[settingsKey]) {
            settings = facade.normalizeSettings(changes[settingsKey].newValue);
            applyStateToUi();
            if (!getConnectionStatus().connected && accepted && currentScreen !== 'dev') {
                if (currentScreen !== 'setup' || setupReturnScreen || setupIntent !== 'connect') {
                    cancelInFlightAuthChecks();
                    setupReturnScreen = null;
                    setupIntent = 'connect';
                    showScreen('setup');
                }
            }
        }
    });

    // Privacy screen events
    refs.openPrivacyBtn.href = chrome.runtime.getURL?.('html/privacy_policy/index.html') || '../privacy_policy/index.html';
    refs.acceptConsentBtn.addEventListener('click', async () => {
        refs.acceptConsentBtn.disabled = true;
        $('consentError').textContent = '';
        try {
            settings = await facade.acceptPrivacyConsent({ allowTechnicalDataCollection: true });
            accepted = true;
            applyStateToUi();
            routeInitial();
            reportStartupEvents();
            void refreshRulesFromServer();
            void checkUpdate();
        } catch {
            $('consentError').textContent = 'Не удалось сохранить соглашение. Попробуйте ещё раз.';
        } finally {
            refs.acceptConsentBtn.disabled = false;
        }
    });

    // Theme selector (unified for popup + Stick UI!)
    refs.themeSelect.addEventListener('change', () => {
        const nextTheme = refs.themeSelect.value;
        applyTheme(nextTheme);
        void patchSettings({ ui: { theme: nextTheme } }, 'theme');
    });

    // Setup / Token connect & replace events
    refs.setupBackBtn.addEventListener('click', () => {
        cancelInFlightAuthChecks();
        if (!getConnectionStatus().connected) {
            setupReturnScreen = null;
            setupIntent = 'connect';
            showScreen('setup');
            return;
        }
        const target = setupReturnScreen || 'app';
        setupReturnScreen = null;
        showScreen(target);
    });
    refs.backendApiToken.addEventListener('input', () => {
        setSetupError('');
    });
    refs.setupContinueBtn.addEventListener('click', async () => {
        const token = refs.backendApiToken.value.trim();
        if (!token) {
            setSetupError('Введите токен из @paramext_bot');
            refs.backendApiToken.focus();
            return;
        }
        cancelInFlightAuthChecks();
        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        activeSetupAbortController = controller;
        refs.setupContinueBtn.disabled = true;
        setSetupError('');
        try {
            let outcome;
            if (typeof facade.replaceCredential === 'function') {
                outcome = await facade.replaceCredential({
                    token,
                    apiBaseUrl: savedOpeneduBaseUrl(),
                    backendVersion: settings.openedu?.backendVersion || 'v2',
                    verifyFn: verifyOpeneduAuth,
                    signal: controller ? controller.signal : undefined,
                    timeoutMs: 8000
                });
            } else {
                const check = await verifyOpeneduAuth({
                    token,
                    apiBaseUrl: savedOpeneduBaseUrl(),
                    signal: controller ? controller.signal : undefined
                });
                if (!check.ok) {
                    outcome = check;
                } else {
                    const res = await patchSettings({
                        backend: { openedu: { apiToken: token } },
                        onboarding: {
                            moodleOnly: false,
                            completed: Boolean(settings.onboarding?.privacyAccepted)
                        }
                    }, 'connect-token');
                    outcome = res.ok ? { ok: true, settings: res.settings } : { ok: false, error: 'Не удалось сохранить токен' };
                }
            }

            if (activeSetupAbortController !== controller || (controller && controller.signal.aborted)) {
                return;
            }

            if (!outcome.ok) {
                setSetupError(outcome.error || 'Не удалось проверить токен');
                refs.backendApiToken.focus();
                return;
            }

            settings = outcome.settings;
            refs.backendApiToken.value = '';
            const target = setupReturnScreen || 'app';
            setupReturnScreen = null;
            void sendToTab(detectedTab.tabId, {
                type: 'SETTINGS_UPDATED',
                settings: getPublicSettingsForTab(settings),
                reason: 'replace-credential'
            });
            applyStateToUi();
            showScreen(target);
            void reportExtensionEvent('openedu_connected', 'openedu-connected-v1', 'openedu');
            void refreshStats();
        } finally {
            if (activeSetupAbortController === controller) {
                activeSetupAbortController = null;
                refs.setupContinueBtn.disabled = false;
            }
        }
    });

    // Platform row navigation -> dedicated subscreens (OpenEdu / Moodle / Stepik)
    const openPlatformScreen = (platform) => {
        if (platform !== 'openedu' && platform !== 'moodle' && platform !== 'stepik') return;
        showScreen(
            platform === 'moodle'
                ? 'platform-moodle'
                : (platform === 'stepik' ? 'platform-stepik' : 'platform-openedu'),
        );
    };

    [refs.openOpeneduBtn, refs.openeduGearBtn].filter(Boolean).forEach((btn) => {
        btn.addEventListener('click', () => openPlatformScreen('openedu'));
    });
    [refs.openMoodleBtn, refs.moodleGearBtn].filter(Boolean).forEach((btn) => {
        btn.addEventListener('click', () => openPlatformScreen('moodle'));
    });
    [refs.openStepikBtn, refs.stepikGearBtn].filter(Boolean).forEach((btn) => {
        btn.addEventListener('click', () => openPlatformScreen('stepik'));
    });

    const backToMain = () => {
        if (!getConnectionStatus().connected) {
            setupReturnScreen = null;
            setupIntent = 'connect';
            showScreen('setup');
            return;
        }
        showScreen('app');
    };
    refs.openeduBackBtn?.addEventListener('click', backToMain);
    refs.moodleBackBtn?.addEventListener('click', backToMain);
    refs.stepikBackBtn?.addEventListener('click', backToMain);

    function bindSegmentedDisplayMode(popoverBtn, sidebarBtn, platform) {
        const applyChoice = (val, focusBtn) => {
            if (val !== 'popover' && val !== 'sidebar') return;
            popoverBtn?.setAttribute('aria-checked', String(val === 'popover'));
            sidebarBtn?.setAttribute('aria-checked', String(val === 'sidebar'));
            if (focusBtn) {
                (val === 'popover' ? popoverBtn : sidebarBtn)?.focus();
            }
            void patchSettings({ [platform]: { displayMode: val } }, platform + '-display-mode');
        };
        [popoverBtn, sidebarBtn].filter(Boolean).forEach((btn) => {
            const val = btn === popoverBtn ? 'popover' : 'sidebar';
            btn.addEventListener('click', () => {
                if (btn.disabled) return;
                applyChoice(val, false);
            });
            btn.addEventListener('keydown', (event) => {
                if (btn.disabled) return;
                if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
                    event.preventDefault();
                    applyChoice(val === 'popover' ? 'sidebar' : 'popover', true);
                } else if (event.key === 'Home') {
                    event.preventDefault();
                    applyChoice('popover', true);
                } else if (event.key === 'End') {
                    event.preventDefault();
                    applyChoice('sidebar', true);
                }
            });
        });
    }
    bindSegmentedDisplayMode(refs.openeduDisplayPopover, refs.openeduDisplaySidebar, 'openedu');
    bindSegmentedDisplayMode(refs.moodleDisplayPopover, refs.moodleDisplaySidebar, 'moodle');
    bindSegmentedDisplayMode(refs.stepikDisplayPopover, refs.stepikDisplaySidebar, 'stepik');

    refs.openeduScreenshotToggle?.addEventListener('click', () => {
        const nextVal = refs.openeduScreenshotToggle.getAttribute('aria-checked') !== 'true';
        refs.openeduScreenshotToggle.setAttribute('aria-checked', String(nextVal));
        void patchSettings({ openedu: { screenshotButtonEnabled: nextVal } }, 'openedu-screenshot-toggle');
    });
    refs.allowPopularity.addEventListener('click', () => {
        const allowPopularity = refs.allowPopularity.getAttribute('aria-checked') !== 'true';
        refs.allowPopularity.setAttribute('aria-checked', String(allowPopularity));
        updateModeVisibility();
        void patchSettings({ moodle: { autoPolicy: { allowPopularity } } }, 'moodle-policy');
    });
    for (const field of ['minVotes', 'minDiff', 'minPercent']) {
        bindField(refs[field], () => settings.moodle.autoPolicy[field],
            value => patchSettings({ moodle: { autoPolicy: { [field]: value } } }, 'moodle-policy'));
    }
    refs.moodleProviderMode?.addEventListener('change', () => {
        const val = refs.moodleProviderMode.value;
        updateModeVisibility();
        void patchSettings({ moodle: { providerMode: val } }, 'moodle-provider-mode');
    });
    refs.moodleScreenshotToggle?.addEventListener('click', () => {
        const nextVal = refs.moodleScreenshotToggle.getAttribute('aria-checked') !== 'true';
        refs.moodleScreenshotToggle.setAttribute('aria-checked', String(nextVal));
        void patchSettings({ moodle: { screenshotButtonEnabled: nextVal } }, 'moodle-screenshot-toggle');
    });
    refs.stepikScreenshotToggle?.addEventListener('click', () => {
        const nextVal = refs.stepikScreenshotToggle.getAttribute('aria-checked') !== 'true';
        refs.stepikScreenshotToggle.setAttribute('aria-checked', String(nextVal));
        void patchSettings({ stepik: { screenshotButtonEnabled: nextVal } }, 'stepik-screenshot-toggle');
    });

    refs.toggleOpenedu.addEventListener('click', () => {
        const nextEnabled = refs.toggleOpenedu.getAttribute('aria-checked') !== 'true';
        refs.toggleOpenedu.setAttribute('aria-checked', String(nextEnabled));
        void patchSettings({ platforms: { openedu: { enabled: nextEnabled } } }, 'toggle-openedu');
    });

    refs.toggleMoodle.addEventListener('click', () => {
        const nextEnabled = refs.toggleMoodle.getAttribute('aria-checked') !== 'true';
        refs.toggleMoodle.setAttribute('aria-checked', String(nextEnabled));
        if (!nextEnabled) {
            activeTabMoodleAutoSolving = false;
        }
        void patchSettings({ platforms: { moodle: { enabled: nextEnabled } } }, 'toggle-moodle');
    });

    refs.toggleStepik?.addEventListener('click', () => {
        const nextEnabled = refs.toggleStepik.getAttribute('aria-checked') !== 'true';
        refs.toggleStepik.setAttribute('aria-checked', String(nextEnabled));
        void patchSettings({ platforms: { stepik: { enabled: nextEnabled } } }, 'toggle-stepik');
    });

    refs.platformSearchInput?.addEventListener('input', () => {
        const q = refs.platformSearchInput.value.trim().toLowerCase();
        const rows = Array.from(refs.platformList.querySelectorAll('.platform-row'));
        let anyVisible = false;
        rows.forEach((row) => {
            const match = !q || row.textContent.toLowerCase().includes(q);
            row.classList.toggle('hidden', !match);
            if (match) anyVisible = true;
        });
        refs.platformSearchEmpty.classList.toggle('hidden', anyVisible);
    });

    refs.showStickBtn.addEventListener('click', async () => {
        const resp = await sendToTab(detectedTab.tabId, { type: 'MOODUSH_SHOW_STICK' });
        if (!resp || resp.ok !== true) {
            showSaveStatus('Не удалось показать на этой вкладке', true);
        } else {
            detectedTab.hidden = false;
            renderCurrentSiteBanner();
        }
    });

    // Subscreen navigation
    refs.openSettingsBtn.addEventListener('click', () => {
        refs.disconnectConfirmRow.classList.add('hidden');
        renderConnectionStrip();
        showScreen('settings');
    });
    refs.settingsBackBtn.addEventListener('click', () => {
        if (!getConnectionStatus().connected) {
            setupReturnScreen = null;
            setupIntent = 'connect';
            showScreen('setup');
            return;
        }
        showScreen('app');
    });

    refs.openDevBtn.addEventListener('click', () => {
        backendUrlDraftDirty = false;
        setBackendUrlError('');
        hideOriginChangeBox(true);
        showScreen('dev');
    });
    refs.devBackBtn.addEventListener('click', () => {
        if (!getConnectionStatus().connected) {
            setupReturnScreen = null;
            setupIntent = 'connect';
            showScreen('setup');
        } else {
            showScreen('settings');
        }
    });

    refs.openStatsBtn.addEventListener('click', () => {
        showScreen('stats');
        void refreshStats();
    });
    refs.statsBackBtn.addEventListener('click', () => {
        if (!getConnectionStatus().connected) {
            setupReturnScreen = null;
            setupIntent = 'connect';
            showScreen('setup');
            return;
        }
        showScreen('app');
    });
    refs.statsRefreshBtn.addEventListener('click', () => void refreshStats());

    // Connection management in Settings
    refs.changeTokenBtn.addEventListener('click', () => {
        setupReturnScreen = 'settings';
        setupIntent = 'replace';
        showScreen('setup');
        refs.backendApiToken.focus();
    });
    refs.connectTokenBtn.addEventListener('click', () => {
        setupReturnScreen = 'settings';
        setupIntent = 'connect';
        showScreen('setup');
        refs.backendApiToken.focus();
    });
    refs.disconnectTokenBtn.addEventListener('click', () => {
        refs.disconnectConfirmRow.classList.remove('hidden');
    });
    refs.cancelDisconnectBtn.addEventListener('click', () => {
        refs.disconnectConfirmRow.classList.add('hidden');
    });
    refs.confirmDisconnectBtn.addEventListener('click', async () => {
        refs.disconnectConfirmRow.classList.add('hidden');
        if (typeof facade.disconnect === 'function') {
            const res = await facade.disconnect();
            if (!res || !res.ok) {
                showSaveStatus(res?.error || 'Не удалось отвязать аккаунт', true);
                return;
            }
            settings = res.settings;
        } else {
            const res = await patchSettings({
                backend: { openedu: { apiToken: '' } },
                onboarding: { moodleOnly: false }
            }, 'disconnect');
            if (!res.ok) return;
        }
        void sendToTab(detectedTab.tabId, {
            type: 'SETTINGS_UPDATED',
            settings: getPublicSettingsForTab(settings),
            reason: 'disconnect'
        });
        applyStateToUi();
        setupReturnScreen = null;
        setupIntent = 'connect';
        showScreen('setup');
    });

    // P1-5: Per-tab Moodle Auto-Solve start/stop (never writes autoSolving: true into global storage!)
    refs.btnMoodleAutoToggle.addEventListener('click', async () => {
        if (detectedTab.platform !== 'moodle' || !detectedTab.confirmed || settings.platforms?.moodle?.enabled === false) {
            return;
        }
        const nextSolving = !activeTabMoodleAutoSolving;
        if (nextSolving && settings.moodle.mode !== 'autoSolve') {
            const saved = await patchSettings({ moodle: { mode: 'autoSolve' } }, 'moodle-mode');
            if (!saved.ok) {
                return;
            }
        }
        const resp = await sendToTab(detectedTab.tabId, {
            type: nextSolving ? 'START_AUTO_SOLVE' : 'STOP_AUTO_SOLVE'
        });
        if (!resp || resp.ok !== true) {
            showSaveStatus('Не удалось переключить вкладку', true);
            return;
        }
        activeTabMoodleAutoSolving = Boolean(resp.autoSolving);
        updateModeVisibility();
    });

    // Self-host URL draft & explicit origin change flow (P0-1)
    refs.backendApiBaseUrl?.addEventListener('input', () => {
        backendUrlDraftDirty = true;
        setBackendUrlError('');
        setBackendPingUi('Не проверено', null);
        hideOriginChangeBox(false);
    });

    refs.backendPingBtn.addEventListener('click', () => void pingBackend());

    refs.backendUrlApplyBtn?.addEventListener('click', async () => {
        setBackendUrlError('');
        const validated = validateUrlDraft(refs.backendApiBaseUrl.value);
        if (!validated.ok) {
            setBackendUrlError(validated.error);
            refs.backendApiBaseUrl.focus();
            return;
        }

        const currentUrl = savedOpeneduBaseUrl();
        const sameOrigin = typeof facade.isSameBackendOrigin === 'function'
            ? facade.isSameBackendOrigin(currentUrl, validated.normalized)
            : (validated.origin === new URL(currentUrl).origin);
        const hasToken = Boolean(settings.backend?.openedu?.apiToken);

        if (!sameOrigin && hasToken) {
            pendingOriginChange = validated;
            refs.originChangeDesc.textContent = validated.isDefault
                ? `Возврат к стандартному серверу (${validated.origin}). Старый токен не переносится — укажите токен для этого адреса или перейдите без токена.`
                : `Смена сервера на ${validated.origin}. Старый токен не переносится — укажите токен для нового сервера или перейдите без токена.`;
            refs.originChangeToken.value = '';
            setOriginChangeError('');
            refs.originChangeBox.classList.remove('hidden');
            refs.originChangeToken.focus();
            return;
        }

        if (typeof facade.changeBackendOrigin === 'function') {
            const res = await facade.changeBackendOrigin({
                apiBaseUrl: validated.normalized,
                backendVersion: refs.openeduBackendVersion.value === 'v1' ? 'v1' : 'v2',
                allowDisconnectOnOriginChange: true,
                verifyAvailabilityFn: checkServerAvailability
            });
            if (!res.ok) {
                setBackendUrlError(res.error || 'Не удалось сохранить адрес');
                return;
            }
            settings = res.settings;
            backendUrlDraftDirty = false;
            void sendToTab(detectedTab.tabId, {
                type: 'SETTINGS_UPDATED',
                settings: getPublicSettingsForTab(settings),
                reason: 'backend-url'
            });
            applyStateToUi();
            setBackendPingUi('Адрес сохранён', true);
        }
    });

    refs.originChangeCancelBtn?.addEventListener('click', () => {
        cancelInFlightAuthChecks();
        hideOriginChangeBox(true);
    });

    refs.originChangeConfirmBtn?.addEventListener('click', async () => {
        if (!pendingOriginChange) return;
        const token = refs.originChangeToken.value.trim();
        if (!token) {
            setOriginChangeError('Введите токен для ' + pendingOriginChange.origin);
            refs.originChangeToken.focus();
            return;
        }
        cancelInFlightAuthChecks();
        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        activeOriginAbortController = controller;
        refs.originChangeConfirmBtn.disabled = true;
        setOriginChangeError('');
        try {
            const res = await facade.changeBackendOrigin({
                apiBaseUrl: pendingOriginChange.normalized,
                token,
                backendVersion: refs.openeduBackendVersion.value === 'v1' ? 'v1' : 'v2',
                verifyAuthFn: verifyOpeneduAuth,
                signal: controller ? controller.signal : undefined,
                timeoutMs: 8000
            });
            if (activeOriginAbortController !== controller || (controller && controller.signal.aborted)) return;
            if (!res.ok) {
                setOriginChangeError(res.error || 'Не удалось проверить токен на новом сервере');
                return;
            }
            settings = res.settings;
            backendUrlDraftDirty = false;
            hideOriginChangeBox(false);
            void sendToTab(detectedTab.tabId, {
                type: 'SETTINGS_UPDATED',
                settings: getPublicSettingsForTab(settings),
                reason: 'origin-change'
            });
            applyStateToUi();
            setBackendPingUi('Подключено', true);
        } finally {
            if (activeOriginAbortController === controller) {
                activeOriginAbortController = null;
                refs.originChangeConfirmBtn.disabled = false;
            }
        }
    });

    refs.originChangeDisconnectBtn?.addEventListener('click', async () => {
        if (!pendingOriginChange) return;
        cancelInFlightAuthChecks();
        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        activeOriginAbortController = controller;
        refs.originChangeDisconnectBtn.disabled = true;
        setOriginChangeError('');
        try {
            const res = await facade.changeBackendOrigin({
                apiBaseUrl: pendingOriginChange.normalized,
                backendVersion: refs.openeduBackendVersion.value === 'v1' ? 'v1' : 'v2',
                allowDisconnectOnOriginChange: true,
                verifyAvailabilityFn: checkServerAvailability,
                signal: controller ? controller.signal : undefined,
                timeoutMs: 8000
            });
            if (activeOriginAbortController !== controller || (controller && controller.signal.aborted)) return;
            if (!res.ok) {
                setOriginChangeError(res.error || 'Новый сервер недоступен');
                return;
            }
            settings = res.settings;
            backendUrlDraftDirty = false;
            hideOriginChangeBox(false);
            void sendToTab(detectedTab.tabId, {
                type: 'SETTINGS_UPDATED',
                settings: getPublicSettingsForTab(settings),
                reason: 'origin-change-disconnected'
            });
            applyStateToUi();
            setBackendPingUi('Сервер сменён (без токена)', true);
        } finally {
            if (activeOriginAbortController === controller) {
                activeOriginAbortController = null;
                refs.originChangeDisconnectBtn.disabled = false;
            }
        }
    });

    refs.updateCheckBtn.addEventListener('click', () => void checkUpdate(true));
    refs.resetRulesBtn?.addEventListener('click', async () => {
        await window.ParamExtOpeneduRules?.reset();
        await refreshRulesFromServer(true);
    });

    // Reminders
    if (refs.remindersAutoOpen) {
        try {
            const rem = await chrome.storage.local.get('moodushRemindersAutoOpen');
            refs.remindersAutoOpen.checked = rem?.moodushRemindersAutoOpen === true;
        } catch (_) {
            refs.remindersAutoOpen.checked = false;
        }
        refs.remindersAutoOpen.addEventListener('change', () => {
            void chrome.storage.local.set({ moodushRemindersAutoOpen: refs.remindersAutoOpen.checked });
        });
    }
    refs.openRemindersBtn?.addEventListener('click', () => {
        chrome.runtime.sendMessage({ type: 'MOODUSH_OPEN_REMINDERS' }, () => {});
    });

    // Update Notice dismiss
    refs.updateNoticeDismiss?.addEventListener('click', async () => {
        const versionToDismiss = activeUpdateVersion;
        if (versionToDismiss) {
            dismissedUpdateVersion = normalizeUpdateVersion(versionToDismiss);
        }
        hideUpdateNoticeBanner();
        if (versionToDismiss && window.MoodushUpdateNotice) {
            await window.MoodushUpdateNotice.dismissExtensionUpdate(versionToDismiss);
            refs.updateStatus.textContent = 'Доступна v' + versionToDismiss + ' (скрыто)';
            refs.updateStatus.classList.remove('online', 'offline');
        }
    });

    // Per-field serialized worker-port JSON patch bindings (P1-11 — ZERO full-snapshot overwrites, ZERO URL draft autosave!)
    refs.openeduMode?.addEventListener('change', () => {
        const val = refs.openeduMode.value;
        updateModeVisibility();
        void patchSettings({ openedu: { mode: val } }, 'openedu-mode');
    });
    refs.openeduAutoAccuracy?.addEventListener('change', () => {
        const val = refs.openeduAutoAccuracy.value;
        const openeduPatch = {};
        if (typeof facade.applyAutoAccuracyPolicy === 'function') {
            facade.applyAutoAccuracyPolicy(openeduPatch, val);
        } else {
            openeduPatch.autoUseSimilarAnswers = val !== 'verified_only';
            openeduPatch.autoUseFallbackAnswers = val === 'allow_fallback';
        }
        void patchSettings({ openedu: openeduPatch }, 'openedu-accuracy');
    });
    refs.openeduAutoCheckAnswers?.addEventListener('change', () => {
        const checked = refs.openeduAutoCheckAnswers.checked;
        void patchSettings({ openedu: { autoCheckAnswers: checked } }, 'openedu-auto-check');
    });
    refs.openeduMissingAnswerAction?.addEventListener('change', () => {
        const val = refs.openeduMissingAnswerAction.value;
        void patchSettings({ openedu: { missingAnswerAction: val } }, 'openedu-missing-action');
    });
    refs.openeduAutoAdvancePolicy?.addEventListener('change', () => {
        const val = refs.openeduAutoAdvancePolicy.value;
        const openeduPatch = {};
        if (typeof facade.applyAutoAdvancePolicy === 'function') {
            facade.applyAutoAdvancePolicy(openeduPatch, val);
        } else {
            openeduPatch.autoAdvanceEnabled = val !== 'off';
            openeduPatch.requiredCompletionOnly = val !== 'always';
        }
        void patchSettings({ openedu: openeduPatch }, 'openedu-advance-policy');
    });
    bindField(refs.openeduAutoAdvanceDelaySec, () => (settings.openedu.autoAdvanceDelayMs ?? 1800) / 1000,
        seconds => patchSettings({ openedu: { autoAdvanceDelayMs: Math.round(seconds * 1000) } }, 'openedu-advance-delay'));
    refs.openeduShowFallbackStats?.addEventListener('change', () => {
        const checked = refs.openeduShowFallbackStats.checked;
        void patchSettings({ openedu: { showFallbackStats: checked } }, 'openedu-fallback-visibility');
    });
    refs.openeduRefreshPolicy?.addEventListener('change', () => {
        const val = refs.openeduRefreshPolicy.value;
        const openeduPatch = {};
        if (typeof facade.applyRefreshPolicy === 'function') {
            facade.applyRefreshPolicy(openeduPatch, val);
        } else {
            openeduPatch.activeTabRefreshEnabled = val === 'after_submit_or_empty';
            openeduPatch.activeTabPostSubmitRefreshEnabled = val !== 'never';
        }
        void patchSettings({ openedu: openeduPatch }, 'openedu-refresh-policy');
    });
    refs.moodleMode?.addEventListener('change', () => {
        const val = refs.moodleMode.value;
        if (val !== 'autoSolve') {
            activeTabMoodleAutoSolving = false;
        }
        updateModeVisibility();
        void patchSettings({ moodle: { mode: val } }, 'moodle-mode');
    });
    bindField(refs.moodleAutoAdvanceDelaySec, () => (settings.moodle.autoAdvanceDelayMs ?? 1500) / 1000,
        seconds => patchSettings({ moodle: { autoAdvanceDelayMs: Math.round(seconds * 1000) } }, 'moodle-advance-delay'));
    refs.moodleAutoInsertOnLoad?.addEventListener('change', () => {
        const checked = refs.moodleAutoInsertOnLoad.checked;
        void patchSettings({ moodle: { autoInsertOnLoad: checked } }, 'moodle-auto-insert');
    });
    bindField(refs.nextBtnSelector, () => settings.moodle.nextButtonText,
        nextButtonText => patchSettings({ moodle: { nextButtonText } }, 'moodle-next-btn'));
    refs.openeduBackendVersion?.addEventListener('change', () => {
        const val = refs.openeduBackendVersion.value === 'v1' ? 'v1' : 'v2';
        void patchSettings({ openedu: { backendVersion: val } }, 'openedu-backend-version');
    });
    refs.openeduDebugOverlay?.addEventListener('change', () => {
        const checked = refs.openeduDebugOverlay.checked;
        void patchSettings({ diagnostics: { openeduDebugOverlay: checked } }, 'debug-overlay');
    });

    bindHotkey(refs.openeduHotkey, (code) => patchSettings({ openedu: { stickHotkey: code } }, 'openedu-hotkey'));
    bindHotkey(refs.wandKey, (code) => patchSettings({ moodle: { wandHotkey: code } }, 'moodle-wand-hotkey'), refs.moodleInsertKey);
    bindHotkey(refs.moodleInsertKey, (code) => patchSettings({ moodle: { insertHotkey: code } }, 'moodle-insert-hotkey'), refs.wandKey);
    bindHotkey(refs.stepikHotkey, (code) => patchSettings({ stepik: { wandHotkey: code } }, 'stepik-hotkey'));

    // Boot
    detectedTab = await detectActiveTab();
    activeTabMoodleAutoSolving = Boolean(detectedTab.platform === 'moodle' && detectedTab.confirmed && detectedTab.autoSolving);
    applyStateToUi();
    routeInitial();
    if (closeNews?.initialRender) {
        await Promise.race([closeNews.initialRender, new Promise(resolve => setTimeout(resolve, 150))]);
    }
    $('popupShell').hidden = false;
    reportStartupEvents();
    window.ParamExtOpeneduRules?.onChange?.(() => {
        refs.rulesVersion.textContent = formatRulesVersion(window.ParamExtOpeneduRules.status()?.rulesVersion);
    });
    void updateRulesStatus();
    void refreshRulesFromServer();
    void checkUpdate();
});
