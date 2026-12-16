document.addEventListener('DOMContentLoaded', async () => {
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
        refreshPrivacyBtn: $('refreshPrivacyBtn'),

        setupScreen: $('setupScreen'),
        setupSubHeader: $('setupSubHeader'),
        setupBackBtn: $('setupBackBtn'),
        setupTitle: $('setupTitle'),
        setupOnboardingTitle: $('setupOnboardingTitle'),
        setupDescription: $('setupDescription'),
        botLink: $('botLink'),
        backendApiToken: $('backendApiToken'),
        setupError: $('setupError'),
        setupMoodleHint: $('setupMoodleHint'),
        setupContinueBtn: $('setupContinueBtn'),
        setupMoodleOnlyBtn: $('setupMoodleOnlyBtn'),

        appScreen: $('appScreen'),
        currentSiteCaption: $('currentSiteCaption'),
        currentSiteTitle: $('currentSiteTitle'),
        showStickBtn: $('showStickBtn'),
        saveStatus: $('saveStatus'),
        platformSearchWrap: $('platformSearchWrap'),
        platformSearchInput: $('platformSearchInput'),
        platformList: $('platformList'),
        platformSearchEmpty: $('platformSearchEmpty'),
        openeduTokenBadge: $('openeduTokenBadge'),
        moodleTokenBadge: $('moodleTokenBadge'),
        toggleOpenedu: $('toggleOpenedu'),
        toggleMoodle: $('toggleMoodle'),

        openeduSettings: $('openeduSettings'),
        openeduMode: $('openeduMode'),
        openeduStickOptions: $('openeduStickOptions'),
        openeduHotkey: $('openeduHotkey'),
        openeduCollapsedMode: $('openeduCollapsedMode'),
        openeduAssistOptions: $('openeduAssistOptions'),
        openeduAutoAccuracy: $('openeduAutoAccuracy'),
        openeduAutoCheckAnswers: $('openeduAutoCheckAnswers'),
        openeduMissingAnswerAction: $('openeduMissingAnswerAction'),
        openeduAutoOptions: $('openeduAutoOptions'),
        openeduAutoAdvancePolicy: $('openeduAutoAdvancePolicy'),
        openeduAutoAdvanceDelaySec: $('openeduAutoAdvanceDelaySec'),

        moodleSettings: $('moodleSettings'),
        moodleMode: $('moodleMode'),
        autoSolveControls: $('autoSolveControls'),
        btnMoodleAutoToggle: $('btnMoodleAutoToggle'),
        wandKey: $('wandKey'),
        moodleAutoInsertRow: $('moodleAutoInsertRow'),
        moodleAutoInsertOnLoad: $('moodleAutoInsertOnLoad'),
        moodleInsertKeyRow: $('moodleInsertKeyRow'),
        moodleInsertKey: $('moodleInsertKey'),
        moodleNextBtnRow: $('moodleNextBtnRow'),
        nextBtnSelector: $('nextBtnSelector'),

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
        backendPingBtn: $('backendPingBtn'),
        backendPingStatus: $('backendPingStatus'),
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

    let settings = await facade.getSettings();
    let currentScreen = 'app'; // 'privacy' | 'setup' | 'app' | 'settings' | 'dev' | 'stats'
    let setupReturnScreen = null;
    let setupIntent = 'connect'; // 'connect' | 'replace'
    let selectedPlatform = settings.ui?.lastTab === 'moodle' ? 'moodle' : 'openedu';
    let detectedTab = { platform: 'none', host: '', tabId: null };
    let saveTimer = 0;
    let saveStatusClearTimer = 0;
    let startupEventsReported = false;
    let activeUpdateVersion = '';
    let dismissedUpdateVersion = '';
    let saveChain = Promise.resolve();

    function normalizeUrl(value) {
        return String(value || '').trim().replace(/\/+$/, '');
    }

    function normalizeUpdateVersion(raw) {
        return typeof raw === 'string' || typeof raw === 'number'
            ? String(raw).trim().replace(/^v/i, '')
            : '';
    }

    function defaultOpeneduUrl() {
        return typeof facade.getDefaultOpeneduApiBaseUrl === 'function'
            ? facade.getDefaultOpeneduApiBaseUrl()
            : (normalizeUrl(buildConfig.openeduApiBaseUrl) || facade.DEFAULT_SETTINGS.backend.openedu.apiBaseUrl);
    }

    function getConnectionStatus() {
        if (typeof facade.getConnectionStatus === 'function') {
            return facade.getConnectionStatus(settings);
        }
        const token = settings.backend?.openedu?.apiToken || '';
        const url = normalizeUrl(settings.backend?.openedu?.apiBaseUrl) || defaultOpeneduUrl();
        return {
            platform: 'openedu',
            connected: Boolean(token),
            isCustomBackend: Boolean(url && url !== defaultOpeneduUrl()),
            apiBaseUrl: url,
            backendVersion: settings.openedu?.backendVersion || 'v2',
            moodleOnly: Boolean(settings.onboarding?.moodleOnly && !token)
        };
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

    function activeOpeneduBaseUrl() {
        const typed = normalizeUrl(refs.backendApiBaseUrl?.value);
        return typed || normalizeUrl(settings?.backend?.openedu?.apiBaseUrl) || defaultOpeneduUrl();
    }

    function endpointPrefix(version) {
        const v = version || refs.openeduBackendVersion?.value || settings.openedu?.backendVersion || 'v2';
        return v === 'v1' ? '/v1' : '/v2';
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
        const baseUrl = activeOpeneduBaseUrl();
        if (!baseUrl || !window.ParamExtOpeneduRules) {
            await updateRulesStatus();
            return;
        }
        try {
            await window.ParamExtOpeneduRules.start(baseUrl);
            if (force) await window.ParamExtOpeneduRules.forceRefresh(baseUrl);
            else await window.ParamExtOpeneduRules.refresh(baseUrl);
        } catch (_) {
            // Keep cached or built-in rules offline.
        }
        await updateRulesStatus();
    }

    function showSaveStatus(message, isError = false) {
        if (!refs.saveStatus) return;
        refs.saveStatus.textContent = message;
        refs.saveStatus.setAttribute('data-error', String(Boolean(isError)));
        if (saveStatusClearTimer) {
            clearTimeout(saveStatusClearTimer);
            saveStatusClearTimer = 0;
        }
        if (message && !isError) {
            saveStatusClearTimer = setTimeout(() => {
                saveStatusClearTimer = 0;
                if (refs.saveStatus.getAttribute('data-error') !== 'true') {
                    refs.saveStatus.textContent = '';
                }
            }, 1800);
        }
    }

    function sendToActiveTab(message) {
        if (!chrome.tabs || typeof chrome.tabs.query !== 'function') return;
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
            const tabId = tabs && tabs[0] ? tabs[0].id : null;
            if (!tabId) return;
            chrome.tabs.sendMessage(tabId, message, () => {
                void chrome.runtime.lastError;
            });
        });
    }

    async function detectActiveTab() {
        const result = { platform: 'none', host: '', tabId: null };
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

        // First try live confirmation from content script
        if (result.tabId !== null && typeof chrome.tabs.sendMessage === 'function') {
            const ping = await new Promise((resolve) => {
                try {
                    chrome.tabs.sendMessage(result.tabId, { type: 'MOODUSH_PING_TAB' }, (resp) => {
                        if (chrome.runtime.lastError) {
                            resolve(null);
                            return;
                        }
                        resolve(resp || null);
                    });
                } catch (_) {
                    resolve(null);
                }
            });
            if (ping && (ping.platform === 'openedu' || ping.platform === 'moodle')) {
                result.platform = ping.platform;
                result.host = String(ping.host || '');
                return result;
            }
        }

        // Fallback to URL inspection if available
        const urlStr = String(tab.url || '');
        if (urlStr) {
            try {
                const parsed = new URL(urlStr);
                const host = parsed.hostname.toLowerCase();
                if (host === 'openedu.ru' || host.endsWith('.openedu.ru')) {
                    result.platform = 'openedu';
                    result.host = parsed.host;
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
        if (detectedTab.platform === 'openedu') {
            refs.currentSiteCaption.textContent = 'Сейчас открыт OpenEdu';
            refs.currentSiteTitle.textContent = detectedTab.host || 'openedu.ru';
            refs.showStickBtn.classList.toggle('hidden', settings.platforms?.openedu?.enabled === false);
        } else if (detectedTab.platform === 'moodle') {
            refs.currentSiteCaption.textContent = 'Сейчас открыт Moodle';
            refs.currentSiteTitle.textContent = detectedTab.host || 'Moodle';
            refs.showStickBtn.classList.toggle('hidden', settings.platforms?.moodle?.enabled === false);
        } else {
            refs.currentSiteCaption.textContent = 'Текущая вкладка';
            refs.currentSiteTitle.textContent = 'На этой странице расширение не работает';
            refs.showStickBtn.classList.add('hidden');
        }
    }

    function renderPlatformList() {
        const rows = Array.from(refs.platformList.querySelectorAll('.platform-row'));
        // Auto-show search only when > 3 platforms exist
        const showSearch = rows.length > 3;
        refs.platformSearchWrap.classList.toggle('hidden', !showSearch);

        // Sort current tab's platform first
        if (detectedTab.platform === 'moodle' || detectedTab.platform === 'openedu') {
            const firstRow = refs.platformList.querySelector(`.platform-row[data-platform="${detectedTab.platform}"]`);
            if (firstRow && refs.platformList.firstElementChild !== firstRow) {
                refs.platformList.prepend(firstRow);
            }
        }

        const conn = getConnectionStatus();
        refs.openeduTokenBadge.textContent = conn.connected ? 'Токен подключён' : 'Нужен токен';
        refs.openeduTokenBadge.setAttribute('data-state', conn.connected ? 'ok' : 'warn');
        refs.moodleTokenBadge.textContent = 'Без токена';
        refs.moodleTokenBadge.setAttribute('data-state', 'muted');

        const openeduEnabled = settings.platforms?.openedu?.enabled !== false;
        const moodleEnabled = settings.platforms?.moodle?.enabled !== false;
        refs.toggleOpenedu.setAttribute('aria-checked', String(openeduEnabled));
        refs.toggleMoodle.setAttribute('aria-checked', String(moodleEnabled));

        rows.forEach((row) => {
            const id = row.getAttribute('data-platform');
            const isSel = id === selectedPlatform;
            row.setAttribute('data-selected', String(isSel));
            const btn = row.querySelector('.platform-select');
            if (btn) btn.setAttribute('aria-current', String(isSel));
        });

        refs.openeduSettings.classList.toggle('hidden', selectedPlatform !== 'openedu');
        refs.moodleSettings.classList.toggle('hidden', selectedPlatform !== 'moodle');
    }

    function renderConnectionStrip() {
        const conn = getConnectionStatus();
        refs.connectionStatusText.setAttribute('data-connected', String(conn.connected));
        refs.connectionStatusLabel.textContent = conn.connected
            ? (conn.isCustomBackend ? 'Токен OpenEdu подключён (свой сервер)' : 'Токен OpenEdu подключён')
            : 'Токен OpenEdu не подключён';
        refs.connectionActionsConnected.classList.toggle('hidden', !conn.connected);
        refs.connectionActionsDisconnected.classList.toggle('hidden', conn.connected);
        if (!conn.connected) {
            refs.disconnectConfirmRow.classList.add('hidden');
        }
    }

    function showScreen(screenName) {
        currentScreen = screenName;
        const isMainHeaderVisible = screenName === 'app' || screenName === 'privacy' || (screenName === 'setup' && !setupReturnScreen);
        refs.mainBrandBar.classList.toggle('hidden', !isMainHeaderVisible);

        refs.privacyScreen.classList.toggle('hidden', screenName !== 'privacy');
        refs.setupScreen.classList.toggle('hidden', screenName !== 'setup');
        refs.appScreen.classList.toggle('hidden', screenName !== 'app');
        refs.settingsScreen.classList.toggle('hidden', screenName !== 'settings');
        refs.devScreen.classList.toggle('hidden', screenName !== 'dev');
        refs.statsScreen.classList.toggle('hidden', screenName !== 'stats');

        if (screenName === 'setup') {
            const isSubView = Boolean(setupReturnScreen);
            refs.setupSubHeader.classList.toggle('hidden', !isSubView);
            refs.setupOnboardingTitle.classList.toggle('hidden', isSubView);
            const titleText = setupIntent === 'replace' ? 'Изменить токен OpenEdu' : 'Подключить OpenEdu';
            refs.setupTitle.textContent = titleText;
            refs.setupOnboardingTitle.textContent = titleText;
            refs.setupContinueBtn.textContent = setupIntent === 'replace' ? 'Сохранить токен' : 'Подключить';
            refs.setupMoodleOnlyBtn.classList.toggle('hidden', isSubView);
            refs.setupMoodleHint.classList.toggle('hidden', isSubView);
            // CRITICAL security invariant: NEVER populate stored raw token into DOM input!
            refs.backendApiToken.value = '';
            setSetupError('');
        }
    }

    function setSetupError(message) {
        if (!refs.setupError) return;
        refs.setupError.textContent = String(message || '');
        refs.setupError.classList.toggle('hidden', !message);
    }

    function routeInitial() {
        const accepted = Boolean(settings.onboarding?.privacyAccepted);
        const conn = getConnectionStatus();
        const moodleOnly = Boolean(settings.onboarding?.moodleOnly);
        if (!accepted) {
            showScreen('privacy');
        } else if (!conn.connected && !moodleOnly) {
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

        refs.openeduStickOptions.classList.toggle('hidden', openeduMode !== 'stick');
        refs.openeduAssistOptions.classList.toggle('hidden', openeduMode === 'stick');
        refs.openeduAutoOptions.classList.toggle('hidden', openeduMode !== 'autoSolve');

        refs.autoSolveControls.classList.toggle('hidden', moodleMode !== 'autoSolve');
        refs.moodleNextBtnRow.classList.toggle('hidden', moodleMode !== 'autoSolve');
        refs.moodleAutoInsertRow.classList.toggle('hidden', moodleMode === 'wand');
        refs.moodleInsertKeyRow.classList.toggle('hidden', moodleMode === 'wand');

        const solving = Boolean(settings.moodle?.autoSolving);
        refs.btnMoodleAutoToggle.textContent = solving ? 'Стоп' : 'Старт';
        refs.btnMoodleAutoToggle.className = solving ? 'btn btn-sm btn-danger' : 'btn btn-sm btn-primary';
    }

    function applyStateToUi() {
        applyTheme(settings.ui?.theme || 'auto');

        const conn = getConnectionStatus();
        // Self-host URL input: empty field = standard server (no separate custom checkbox!)
        refs.backendApiBaseUrl.value = conn.isCustomBackend ? conn.apiBaseUrl : '';
        refs.openeduBackendVersion.value = settings.openedu.backendVersion || 'v2';

        // CRITICAL: Never pre-fill stored token into #backendApiToken!
        refs.openeduMode.value = settings.openedu.mode || 'stick';
        refs.openeduHotkey.value = settings.openedu.stickHotkey || 'Alt+KeyS';
        refs.openeduCollapsedMode.value = settings.openedu.collapsedMode === 'hidden' ? 'hidden' : 'strip';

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

        refs.moodleMode.value = settings.moodle.mode || 'wand';
        refs.wandKey.value = settings.moodle.wandHotkey || 'Escape';
        refs.moodleAutoInsertOnLoad.checked = settings.moodle.autoInsertOnLoad !== false;
        refs.moodleInsertKey.value = settings.moodle.insertHotkey || 'Alt+KeyA';
        refs.nextBtnSelector.value = settings.moodle.nextButtonText || 'Следующая страница';

        refs.openeduDebugOverlay.checked = Boolean(settings.diagnostics?.openeduDebugOverlay);

        renderCurrentSiteBanner();
        renderPlatformList();
        renderConnectionStrip();
        updateModeVisibility();
    }

    function collectStateFromUi() {
        const next = JSON.parse(JSON.stringify(settings));
        next.ui = Object.assign({}, next.ui || {}, {
            lastTab: selectedPlatform,
            theme: refs.themeSelect?.value || next.ui?.theme || 'auto'
        });

        // Empty URL resets to default OpenEdu server cleanly
        const customUrl = normalizeUrl(refs.backendApiBaseUrl?.value);
        next.backend.openedu.apiBaseUrl = customUrl || defaultOpeneduUrl();
        next.openedu.backendVersion = refs.openeduBackendVersion?.value === 'v1' ? 'v1' : 'v2';

        next.openedu.mode = refs.openeduMode.value || next.openedu.mode;
        next.openedu.stickHotkey = refs.openeduHotkey.value.trim() || next.openedu.stickHotkey;
        next.openedu.collapsedMode = refs.openeduCollapsedMode.value === 'hidden' ? 'hidden' : 'strip';

        if (typeof facade.applyAutoAccuracyPolicy === 'function') {
            facade.applyAutoAccuracyPolicy(next.openedu, refs.openeduAutoAccuracy.value);
        } else {
            const p = refs.openeduAutoAccuracy.value;
            next.openedu.autoUseSimilarAnswers = p !== 'verified_only';
            next.openedu.autoUseFallbackAnswers = p === 'allow_fallback';
        }
        next.openedu.autoCheckAnswers = refs.openeduAutoCheckAnswers.checked;
        next.openedu.missingAnswerAction = refs.openeduMissingAnswerAction.value || 'stop';

        if (typeof facade.applyAutoAdvancePolicy === 'function') {
            facade.applyAutoAdvancePolicy(next.openedu, refs.openeduAutoAdvancePolicy.value);
        } else {
            const ap = refs.openeduAutoAdvancePolicy.value;
            next.openedu.autoAdvanceEnabled = ap !== 'off';
            next.openedu.requiredCompletionOnly = ap !== 'always';
        }
        const secVal = Number(refs.openeduAutoAdvanceDelaySec.value);
        if (Number.isFinite(secVal) && secVal >= 0.5) {
            next.openedu.autoAdvanceDelayMs = Math.max(500, Math.round(secVal * 1000));
        }

        next.openedu.showFallbackStats = refs.openeduShowFallbackStats.checked;
        if (typeof facade.applyRefreshPolicy === 'function') {
            facade.applyRefreshPolicy(next.openedu, refs.openeduRefreshPolicy.value);
        } else {
            const rp = refs.openeduRefreshPolicy.value;
            next.openedu.activeTabRefreshEnabled = rp === 'after_submit_or_empty';
            next.openedu.activeTabPostSubmitRefreshEnabled = rp !== 'never';
        }

        next.moodle.mode = refs.moodleMode.value || next.moodle.mode;
        next.moodle.wandHotkey = refs.wandKey.value.trim() || next.moodle.wandHotkey;
        next.moodle.autoInsertOnLoad = refs.moodleAutoInsertOnLoad.checked;
        next.moodle.insertHotkey = refs.moodleInsertKey.value.trim() || next.moodle.insertHotkey;
        next.moodle.nextButtonText = refs.nextBtnSelector.value.trim() || next.moodle.nextButtonText;

        next.diagnostics = Object.assign({}, next.diagnostics || {}, {
            openeduDebugOverlay: refs.openeduDebugOverlay.checked
        });

        return facade.normalizeSettings(next);
    }

    function persistSettings(next, reason) {
        const snapshot = facade.normalizeSettings(next);
        saveChain = saveChain.catch(() => {}).then(async () => {
            try {
                settings = await facade.saveSettings(snapshot);
                sendToActiveTab({ type: 'SETTINGS_UPDATED', settings, reason: reason || 'popup' });
                applyStateToUi();
                showSaveStatus('Сохранено', false);
            } catch (_) {
                showSaveStatus('Ошибка сохранения', true);
            }
        });
        return saveChain;
    }

    function scheduleAutoSave(reason) {
        if (saveTimer) clearTimeout(saveTimer);
        saveTimer = setTimeout(() => {
            saveTimer = 0;
            const next = collectStateFromUi();
            void persistSettings(next, reason);
        }, 180);
    }

    function flushPendingSave() {
        if (!saveTimer) return;
        clearTimeout(saveTimer);
        saveTimer = 0;
        const next = collectStateFromUi();
        void persistSettings(next, 'popup-close');
    }

    function telemetryAllowed() {
        return Boolean(settings.onboarding?.privacyAccepted && settings.onboarding?.allowTechnicalDataCollection !== false);
    }

    async function reportExtensionEvent(eventName, onceKey, platformOverride) {
        if (!telemetryAllowed()) return;
        const key = 'paramExtExtensionEvent:' + onceKey;
        try {
            if (onceKey && localStorage.getItem(key)) return;
        } catch (_) {
            return;
        }
        const baseUrl = normalizeUrl(settings.backend?.openedu?.apiBaseUrl || defaultOpeneduUrl());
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
            const response = await fetch(baseUrl + '/v2/extension/events', {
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

    async function verifyOpeneduConnection({ token, apiBaseUrl, backendVersion }) {
        const baseUrl = normalizeUrl(apiBaseUrl) || defaultOpeneduUrl();
        if (!baseUrl) {
            return { ok: false, status: 0, error: 'Не указан адрес сервера' };
        }
        try {
            const response = await fetch(baseUrl + endpointPrefix(backendVersion) + '/status', {
                headers: token ? { Authorization: 'Bearer ' + token } : {},
                cache: 'no-store'
            });
            if (response.ok) {
                return { ok: true, status: response.status };
            }
            return {
                ok: false,
                status: response.status,
                error: response.status === 401
                    ? 'Токен не подошёл — получите новый в @paramext_bot'
                    : 'Сервер временно недоступен'
            };
        } catch (_) {
            return { ok: false, status: 0, error: 'Сервер временно недоступен' };
        }
    }

    function setBackendPingUi(text, ok) {
        if (!refs.backendPingStatus) return;
        refs.backendPingStatus.textContent = text;
        refs.backendPingStatus.classList.toggle('online', ok === true);
        refs.backendPingStatus.classList.toggle('offline', ok === false);
    }

    async function pingBackend() {
        setBackendPingUi('Проверка…', null);
        const baseUrl = activeOpeneduBaseUrl();
        const token = settings.backend?.openedu?.apiToken || '';
        const res = await verifyOpeneduConnection({
            token,
            apiBaseUrl: baseUrl,
            backendVersion: refs.openeduBackendVersion?.value || settings.openedu.backendVersion
        });
        if (res.ok) {
            setBackendPingUi('Подключено', true);
        } else {
            setBackendPingUi(res.error || 'Недоступен', false);
        }
        return res.ok;
    }

    async function refreshStats() {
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
            const response = await fetch(conn.apiBaseUrl + '/v2/users/me/stats', {
                headers: { Authorization: 'Bearer ' + token },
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
        const baseUrl = settings.backend?.openedu?.apiBaseUrl || defaultOpeneduUrl();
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

    function bindHotkey(input) {
        if (!input) return;
        input.addEventListener('keydown', (event) => {
            if (event.key === 'Tab') return;
            event.preventDefault();
            if ((event.key === 'Backspace' || event.key === 'Delete') && !event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey) {
                input.value = '';
                scheduleAutoSave('hotkey-clear');
                return;
            }
            const value = facade.serializeHotkey(event);
            if (value) {
                input.value = value;
                scheduleAutoSave('hotkey');
            }
        });
    }

    // Static metadata
    refs.devVersion.textContent = manifest.version || 'unknown';
    refs.buildStatus.textContent = String(buildConfig.buildChannel || 'local') + ' / ' + String(buildConfig.buildId || 'local-dev').slice(0, 8);
    const configuredBotLink = String(buildConfig.botLink || 'https://t.me/paramext_bot').trim();
    const configuredTelegramChannelLink = String(buildConfig.telegramChannelLink || buildConfig.telegramLink || '').trim();
    refs.telegramChannelLink.href = configuredTelegramChannelLink || '#';
    refs.telegramChannelLink.classList.toggle('hidden', !configuredTelegramChannelLink);
    refs.botLink.href = configuredBotLink || 'https://t.me/paramext_bot';
    refs.mainLogo?.addEventListener('error', () => {
        refs.mainLogo.src = '../../logo_main.png';
    });

    // Storage listeners
    chrome.storage.onChanged?.addListener((changes, area) => {
        if (area !== 'local') return;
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
    });

    // Privacy screen events
    refs.openPrivacyBtn.addEventListener('click', () => {
        chrome.runtime.sendMessage({ type: 'PARAMEXT_OPEN_PRIVACY_POLICY' }, () => {});
    });
    refs.refreshPrivacyBtn.addEventListener('click', async () => {
        settings = await facade.getSettings();
        applyStateToUi();
        routeInitial();
    });

    // Theme selector (unified for popup + Stick UI!)
    refs.themeSelect.addEventListener('change', () => {
        const nextTheme = refs.themeSelect.value;
        applyTheme(nextTheme);
        const next = collectStateFromUi();
        next.ui.theme = nextTheme;
        void persistSettings(next, 'theme');
    });

    // Setup / Token connect & replace events
    refs.setupBackBtn.addEventListener('click', () => {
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
        refs.setupContinueBtn.disabled = true;
        setSetupError('');
        try {
            let outcome;
            if (typeof facade.replaceCredential === 'function') {
                outcome = await facade.replaceCredential({
                    token,
                    apiBaseUrl: settings.backend?.openedu?.apiBaseUrl || defaultOpeneduUrl(),
                    backendVersion: settings.openedu?.backendVersion || 'v2',
                    currentSettings: settings,
                    verifyFn: verifyOpeneduConnection
                });
            } else {
                const check = await verifyOpeneduConnection({
                    token,
                    apiBaseUrl: settings.backend?.openedu?.apiBaseUrl || defaultOpeneduUrl(),
                    backendVersion: settings.openedu?.backendVersion || 'v2'
                });
                if (!check.ok) {
                    outcome = check;
                } else {
                    const next = facade.normalizeSettings(settings);
                    next.backend.openedu.apiToken = token;
                    next.onboarding.moodleOnly = false;
                    next.onboarding.completed = true;
                    const saved = await facade.saveSettings(next);
                    outcome = { ok: true, settings: saved };
                }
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
            selectedPlatform = 'openedu';
            applyStateToUi();
            showScreen(target);
            void reportExtensionEvent('openedu_connected', 'openedu-connected-v1', 'openedu');
            void refreshStats();
        } finally {
            refs.setupContinueBtn.disabled = false;
        }
    });

    refs.setupMoodleOnlyBtn.addEventListener('click', async () => {
        const next = facade.normalizeSettings(settings);
        next.onboarding.moodleOnly = true;
        next.onboarding.completed = Boolean(next.onboarding.privacyAccepted);
        next.ui.lastTab = 'moodle';
        selectedPlatform = 'moodle';
        setupReturnScreen = null;
        await persistSettings(next, 'setup-moodle-only');
        showScreen('app');
        void reportExtensionEvent('moodle_only_enabled', 'moodle-only-v1', 'moodle');
    });

    // Main screen platform selection & independent switches
    refs.platformList.querySelectorAll('[data-select-platform]').forEach((btn) => {
        btn.addEventListener('click', () => {
            const p = btn.getAttribute('data-select-platform');
            if (p !== 'openedu' && p !== 'moodle') return;
            selectedPlatform = p;
            renderPlatformList();
            updateModeVisibility();
            scheduleAutoSave('select-platform');
        });
    });

    refs.toggleOpenedu.addEventListener('click', () => {
        const nextEnabled = refs.toggleOpenedu.getAttribute('aria-checked') !== 'true';
        const next = collectStateFromUi();
        next.platforms = next.platforms || { openedu: { enabled: true }, moodle: { enabled: true } };
        next.platforms.openedu = { enabled: nextEnabled };
        void persistSettings(next, 'toggle-openedu');
    });

    refs.toggleMoodle.addEventListener('click', () => {
        const nextEnabled = refs.toggleMoodle.getAttribute('aria-checked') !== 'true';
        const next = collectStateFromUi();
        next.platforms = next.platforms || { openedu: { enabled: true }, moodle: { enabled: true } };
        next.platforms.moodle = { enabled: nextEnabled };
        void persistSettings(next, 'toggle-moodle');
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

    refs.showStickBtn.addEventListener('click', () => {
        sendToActiveTab({ type: 'MOODUSH_SHOW_STICK' });
    });

    // Subscreen navigation
    refs.openSettingsBtn.addEventListener('click', () => {
        refs.disconnectConfirmRow.classList.add('hidden');
        renderConnectionStrip();
        showScreen('settings');
    });
    refs.settingsBackBtn.addEventListener('click', () => showScreen('app'));

    refs.openDevBtn.addEventListener('click', () => showScreen('dev'));
    refs.devBackBtn.addEventListener('click', () => showScreen('settings'));

    refs.openStatsBtn.addEventListener('click', () => {
        showScreen('stats');
        void refreshStats();
    });
    refs.statsBackBtn.addEventListener('click', () => showScreen('app'));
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
            const res = await facade.disconnect({ currentSettings: settings });
            if (res && res.settings) {
                settings = res.settings;
            }
        } else {
            const next = facade.normalizeSettings(settings);
            next.backend.openedu.apiToken = '';
            next.onboarding.moodleOnly = true;
            settings = await facade.saveSettings(next);
        }
        sendToActiveTab({ type: 'SETTINGS_UPDATED', settings, reason: 'disconnect' });
        applyStateToUi();
    });

    // Moodle Auto-Solve start/stop single toggle button
    refs.btnMoodleAutoToggle.addEventListener('click', async () => {
        const nextSolving = !settings.moodle.autoSolving;
        const next = collectStateFromUi();
        next.moodle.autoSolving = nextSolving;
        await persistSettings(next, nextSolving ? 'moodle-start' : 'moodle-stop');
        sendToActiveTab({ type: nextSolving ? 'START_AUTO_SOLVE' : 'STOP_AUTO_SOLVE' });
    });

    // Diagnostics & Self-host controls
    refs.backendPingBtn.addEventListener('click', () => void pingBackend());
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

    // Auto-save bindings for all settings controls (no Save button!)
    [
        refs.openeduMode,
        refs.openeduCollapsedMode,
        refs.openeduAutoAccuracy,
        refs.openeduAutoCheckAnswers,
        refs.openeduMissingAnswerAction,
        refs.openeduAutoAdvancePolicy,
        refs.openeduAutoAdvanceDelaySec,
        refs.openeduShowFallbackStats,
        refs.openeduRefreshPolicy,
        refs.moodleMode,
        refs.moodleAutoInsertOnLoad,
        refs.nextBtnSelector,
        refs.openeduBackendVersion,
        refs.backendApiBaseUrl,
        refs.openeduDebugOverlay
    ].forEach((control) => {
        if (!control) return;
        const ev = (control.tagName === 'INPUT' && control.type !== 'checkbox') ? 'input' : 'change';
        control.addEventListener(ev, () => {
            updateModeVisibility();
            scheduleAutoSave(control.id || 'change');
        });
    });

    bindHotkey(refs.openeduHotkey);
    bindHotkey(refs.wandKey);
    bindHotkey(refs.moodleInsertKey);

    document.addEventListener('visibilitychange', () => {
        if (document.hidden) flushPendingSave();
    });
    window.addEventListener('pagehide', flushPendingSave);

    // Boot
    detectedTab = await detectActiveTab();
    if (detectedTab.platform === 'openedu' || detectedTab.platform === 'moodle') {
        selectedPlatform = detectedTab.platform;
    } else if (settings.ui?.lastTab === 'moodle' || settings.ui?.lastTab === 'openedu') {
        selectedPlatform = settings.ui.lastTab;
    }

    applyStateToUi();
    routeInitial();
    reportStartupEvents();
    void updateRulesStatus();
    void refreshRulesFromServer();
    void checkUpdate();
});
