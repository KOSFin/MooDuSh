(async function () {
    if (window.ParamExtTelemetry) {
        window.ParamExtTelemetry.installGlobalHandlers('moodle-content');
    }

    let autoSolveTimer = null;
    let autoSolveQueueTimer = null;
    let disabledHideObserver = null;
    let tabAutoSolving = false;
    let appliedQueueOnThisPage = false;
    let userHiddenWands = false;
    let lastAppliedEnabled = null;
    const observedShadowRoots = new WeakMap();

    let settings = {
        enabled: true,
        mode: 'wand',
        wandHotkey: 'Alt+KeyS',
        insertHotkey: 'Alt+KeyA',
        autoInsertOnLoad: true,
        nextButtonText: 'Следующая страница',
        hideWidgetByDefault: false
    };

    function getMoodleAttemptKey() {
        try {
            const params = new URLSearchParams(location.search || '');
            const attempt = params.get('attempt') || params.get('cmid') || '';
            return location.origin + location.pathname + (attempt ? ('#' + attempt) : '');
        } catch (_) {
            return String(location.pathname || 'moodle');
        }
    }

    /**
     * P1-5: Tab-scoped Moodle auto-solve state coordinated by background_worker.js
     * keyed strictly by (sender.tab.id, attemptId) — NEVER stored in sessionStorage
     * (which would leak into window.open() child tabs with opener).
     */
    function queryWorkerAutoSolve(action) {
        return new Promise((resolve) => {
            if (typeof chrome === 'undefined' || !chrome.runtime || typeof chrome.runtime.sendMessage !== 'function') {
                resolve(null);
                return;
            }
            try {
                let settled = false;
                const done = (resp) => {
                    if (settled) return;
                    settled = true;
                    if (chrome.runtime?.lastError) {
                        resolve(null);
                        return;
                    }
                    resolve(resp || null);
                };
                const maybePromise = chrome.runtime.sendMessage({
                    type: 'MOODUSH_MOODLE_AUTOSOLVE_STATE',
                    action,
                    attemptId: getMoodleAttemptKey()
                }, done);
                if (maybePromise && typeof maybePromise.then === 'function') {
                    maybePromise.then(done, () => done(null));
                }
            } catch (_) {
                resolve(null);
            }
        });
    }

    function normalizeToggleHotkey(raw, fallback) {
        const val = typeof raw === 'string' ? raw.trim() : '';
        if (!val || val.toLowerCase() === 'escape' || val.toLowerCase() === 'esc') {
            return fallback;
        }
        return val;
    }

    function extractMoodleSettings(merged) {
        if (merged && merged.moodle) {
            return {
                enabled: merged.platforms?.moodle?.enabled !== false,
                mode: merged.moodle.mode || settings.mode,
                wandHotkey: normalizeToggleHotkey(merged.moodle.wandHotkey, settings.wandHotkey),
                insertHotkey: merged.moodle.insertHotkey || settings.insertHotkey,
                autoInsertOnLoad: merged.moodle.autoInsertOnLoad !== false,
                nextButtonText: merged.moodle.nextButtonText || settings.nextButtonText,
                hideWidgetByDefault: Boolean(merged.moodle.hideWidgetByDefault)
            };
        }
        return settings;
    }

    async function loadSettings() {
        if (window.ParamExtSettings) {
            const merged = await window.ParamExtSettings.getSettings();
            settings = extractMoodleSettings(merged);
            return;
        }

        try {
            const data = await chrome.storage.local.get('paramExtSettings');
            if (data.paramExtSettings) {
                settings = {
                    enabled: data.paramExtSettings.moodleEnabled !== false,
                    mode: data.paramExtSettings.mode || settings.mode,
                    wandHotkey: normalizeToggleHotkey(data.paramExtSettings.wandKey, settings.wandHotkey),
                    insertHotkey: data.paramExtSettings.insertKey || settings.insertHotkey,
                    autoInsertOnLoad: data.paramExtSettings.autoInsertOnLoad !== false,
                    nextButtonText: data.paramExtSettings.nextBtnText || settings.nextButtonText,
                    hideWidgetByDefault: Boolean(data.paramExtSettings.hideWidgetByDefault)
                };
            }
        } catch (_) {
            // Keep defaults if storage cannot be read.
        }
    }

    function shouldWandsBeVisible() {
        return Boolean(settings.enabled && !userHiddenWands);
    }

    function applyVisibilityToShadowRoot(root, visible) {
        if (!root || typeof root.querySelectorAll !== 'function') return;
        root.querySelectorAll('.icon.magic').forEach((button) => {
            button.style.display = visible ? '' : 'none';
        });
    }

    /**
     * P1-4: Observe each registered (including closed) shadow root directly so dynamically
     * inserted .icon.magic buttons are immediately hidden when Moodle is disabled or Esc-hidden.
     */
    function watchShadowRoot(root) {
        if (!root || typeof root !== 'object') return;
        applyVisibilityToShadowRoot(root, shouldWandsBeVisible());
        if (observedShadowRoots.has(root) || typeof MutationObserver !== 'function') {
            return;
        }
        try {
            const obs = new MutationObserver(() => {
                if (!shouldWandsBeVisible()) {
                    applyVisibilityToShadowRoot(root, false);
                }
            });
            obs.observe(root, { childList: true, subtree: true });
            observedShadowRoots.set(root, obs);
        } catch (_) {
            // Ignore non-Node mocks.
        }
    }

    function wrapShadowRootsCollection(collection) {
        if (!collection || typeof collection !== 'object') return collection;
        if (typeof collection.forEach === 'function') {
            collection.forEach((root) => watchShadowRoot(root));
        }
        if (typeof collection.add === 'function' && !collection.__moodushWrapped) {
            const origAdd = collection.add.bind(collection);
            collection.add = function wrappedAdd(root) {
                const res = origAdd(root);
                watchShadowRoot(root);
                return res;
            };
            try {
                Object.defineProperty(collection, '__moodushWrapped', { value: true, enumerable: false });
            } catch (_) {
                collection.__moodushWrapped = true;
            }
        }
        if (typeof collection.push === 'function' && !collection.__moodushWrapped) {
            const origPush = collection.push.bind(collection);
            collection.push = function wrappedPush(...items) {
                const res = origPush(...items);
                items.forEach((root) => watchShadowRoot(root));
                return res;
            };
            try {
                Object.defineProperty(collection, '__moodushWrapped', { value: true, enumerable: false });
            } catch (_) {
                collection.__moodushWrapped = true;
            }
        }
        return collection;
    }

    function installShadowRootsHook() {
        let currentSet = wrapShadowRootsCollection(window.ParamExtMoodleShadowRoots || new Set());
        try {
            const desc = Object.getOwnPropertyDescriptor(window, 'ParamExtMoodleShadowRoots');
            if (!desc || desc.configurable) {
                Object.defineProperty(window, 'ParamExtMoodleShadowRoots', {
                    configurable: true,
                    enumerable: true,
                    get() {
                        return currentSet;
                    },
                    set(nextVal) {
                        currentSet = wrapShadowRootsCollection(nextVal || new Set());
                    }
                });
            } else {
                window.ParamExtMoodleShadowRoots = currentSet;
            }
        } catch (_) {
            window.ParamExtMoodleShadowRoots = currentSet;
        }
    }

    installShadowRootsHook();

    function getAllShadowRoots(node) {
        if (typeof document === 'undefined' || !document) return [];
        const rootNode = node || document.body;
        if (!rootNode) return [];
        const shadowRoots = [];
        const walker = document.createTreeWalker(rootNode, NodeFilter.SHOW_ELEMENT);
        while (walker.nextNode()) {
            const element = walker.currentNode;
            if (element.shadowRoot) {
                watchShadowRoot(element.shadowRoot);
                shadowRoots.push(element.shadowRoot);
                const nested = getAllShadowRoots(element.shadowRoot);
                nested.forEach((item) => shadowRoots.push(item));
            }
        }
        return shadowRoots;
    }

    function getMagicButtons() {
        if (typeof document === 'undefined' || !document) return [];
        const buttons = [];
        const seen = new Set();
        const registered = window.ParamExtMoodleShadowRoots || new Set();
        for (const root of registered) {
            if (!root.host || !root.host.isConnected) {
                const obs = observedShadowRoots.get(root);
                if (obs) {
                    try { obs.disconnect(); } catch (_) {}
                    observedShadowRoots.delete(root);
                }
                if (typeof registered.delete === 'function') registered.delete(root);
            } else {
                watchShadowRoot(root);
            }
        }
        const roots = [...getAllShadowRoots(), ...registered];
        roots.forEach((root) => {
            const found = root.querySelectorAll ? root.querySelectorAll('.icon.magic') : [];
            found.forEach((button) => {
                if (button && !seen.has(button)) {
                    seen.add(button);
                    buttons.push(button);
                }
            });
        });
        document.querySelectorAll('.icon.magic').forEach((button) => {
            if (button && !seen.has(button)) {
                seen.add(button);
                buttons.push(button);
            }
        });
        return buttons;
    }

    function setWandsVisible(visible, options) {
        if (typeof document === 'undefined' || !document) return;
        const show = Boolean(visible);
        if (options && options.fromUser) {
            userHiddenWands = !show;
        }
        window.MoodushStickUI?.getRegistry?.().setAllHidden(!show);
        getMagicButtons().forEach((button) => {
            button.style.display = show ? '' : 'none';
        });
    }

    function toggleWands() {
        const buttons = getMagicButtons();
        const hasHidden = userHiddenWands || buttons.some((button) => button.style.display === 'none');
        setWandsVisible(hasHidden, { fromUser: true });
    }

    function ensureDisabledHideObserver() {
        if (disabledHideObserver || typeof MutationObserver !== 'function' || typeof document === 'undefined' || !document?.documentElement) {
            return;
        }
        disabledHideObserver = new MutationObserver(() => {
            if (typeof document === 'undefined' || !document || !document.body) return;
            if (!shouldWandsBeVisible()) {
                setWandsVisible(false, { fromUser: false });
            }
        });
        disabledHideObserver.observe(document.documentElement, {
            childList: true,
            subtree: true
        });
    }

    function stopDisabledHideObserver() {
        if (disabledHideObserver) {
            try { disabledHideObserver.disconnect(); } catch (_) {}
            disabledHideObserver = null;
        }
    }

    function clearAutoSolveTimers() {
        if (autoSolveTimer !== null) {
            clearTimeout(autoSolveTimer);
            autoSolveTimer = null;
        }
        if (autoSolveQueueTimer !== null) {
            clearTimeout(autoSolveQueueTimer);
            autoSolveQueueTimer = null;
        }
    }

    function clickNextButton() {
        const byValue = document.querySelector('input[type="submit"][value="' + settings.nextButtonText + '"]');
        if (byValue) {
            byValue.click();
            return;
        }

        const byText = Array.from(document.querySelectorAll('button, input[type="submit"]')).find((element) => {
            if (!(element instanceof HTMLElement)) {
                return false;
            }

            if (element instanceof HTMLInputElement) {
                return element.value.trim() === settings.nextButtonText;
            }

            return (element.textContent || '').trim() === settings.nextButtonText;
        });

        if (byText && byText instanceof HTMLElement) {
            byText.click();
        }
    }

    function applyQueuedAnswers() {
        if (!settings.enabled) {
            return 0;
        }
        const api = window.ParamExtMoodleAutoInsert;
        if (!api || typeof api.apply !== 'function') {
            return 0;
        }

        try {
            return Number(api.apply()) || 0;
        } catch (error) {
            console.error(error);
            return 0;
        }
    }

    function hasAnsweredDataOnPage() {
        const questions = Array.from(document.querySelectorAll('.que')).filter(q => q.querySelector('input:not([type="hidden"]), textarea, select'));
        return questions.length > 0 && questions.every(q => {
            const fields = Array.from(q.querySelectorAll('textarea, input[type="text"], input[type="number"], select')).filter(e => !e.disabled);
            if (fields.some(e => !String(e.value || '').trim() || (e.tagName === 'SELECT' && e.selectedIndex <= 0))) return false;
            const choices = Array.from(q.querySelectorAll('input[type="radio"], input[type="checkbox"]')).filter(e => !e.disabled);
            const radios = choices.filter(e => e.type === 'radio');
            const groups = new Set(radios.map(e => e.name));
            const checks = choices.filter(e => e.type === 'checkbox');
            return [...groups].every(name => radios.some(e => e.name === name && e.checked))
                && (!checks.length || checks.some(e => e.checked));
        });
    }

    function scheduleAutoSolveNextPage() {
        if (autoSolveTimer !== null) {
            clearTimeout(autoSolveTimer);
            autoSolveTimer = null;
        }
        if (!settings.enabled || !tabAutoSolving || settings.mode !== 'autoSolve') {
            return;
        }
        autoSolveTimer = setTimeout(() => {
            autoSolveTimer = null;
            if (settings.enabled && tabAutoSolving && settings.mode === 'autoSolve' && hasAnsweredDataOnPage()) {
                clickNextButton();
            }
        }, 3500);
    }

    /**
     * P1-5: On every page of an active tab's auto-solve attempt (including page 2+),
     * wait for ParamExtMoodleAutoInsert queue readiness, apply it once, and only then
     * schedule navigation after verifying full page completion.
     */
    function runTabAutoSolveStep(attemptCount = 0) {
        if (!settings.enabled || !tabAutoSolving || settings.mode !== 'autoSolve') {
            return;
        }
        if (hasAnsweredDataOnPage()) {
            scheduleAutoSolveNextPage();
            return;
        }
        if (!appliedQueueOnThisPage) {
            const applied = applyQueuedAnswers();
            if (applied > 0) {
                appliedQueueOnThisPage = true;
                if (hasAnsweredDataOnPage()) {
                    scheduleAutoSolveNextPage();
                    return;
                }
            }
        }
        if (attemptCount < 15) {
            autoSolveQueueTimer = setTimeout(() => {
                autoSolveQueueTimer = null;
                runTabAutoSolveStep(attemptCount + 1);
            }, 200);
            return;
        }
        if (hasAnsweredDataOnPage()) {
            scheduleAutoSolveNextPage();
        }
    }

    function applySettings() {
        clearAutoSolveTimers();

        if (!settings.enabled) {
            if (tabAutoSolving) {
                tabAutoSolving = false;
                void queryWorkerAutoSolve('stop');
            }
            setWandsVisible(false, { fromUser: false });
            ensureDisabledHideObserver();
            lastAppliedEnabled = false;
            return;
        }

        if (userHiddenWands) {
            ensureDisabledHideObserver();
        } else {
            stopDisabledHideObserver();
        }

        // P1-10: Do not unhide wands on unrelated setting changes (e.g. theme switch)
        // when the user explicitly hid them with Esc or toggle hotkey.
        if (lastAppliedEnabled === null) {
            userHiddenWands = Boolean(settings.hideWidgetByDefault);
            setWandsVisible(!userHiddenWands, { fromUser: false });
        } else if (lastAppliedEnabled === false) {
            if (!userHiddenWands) {
                setWandsVisible(true, { fromUser: false });
            }
        }
        lastAppliedEnabled = true;

        if (settings.mode !== 'autoSolve' && tabAutoSolving) {
            tabAutoSolving = false;
            void queryWorkerAutoSolve('stop');
        }

        if (settings.mode === 'autoSolve' && tabAutoSolving) {
            runTabAutoSolveStep(0);
        }
    }

    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
        if (!message || typeof message !== 'object') {
            return;
        }

        if (message.type === 'MOODUSH_PING_TAB') {
            if (typeof sendResponse === 'function') {
                sendResponse({
                    platform: 'moodle',
                    host: location.host,
                    enabled: settings.enabled,
                    canShow: settings.enabled,
                    hidden: Boolean(userHiddenWands),
                    autoSolving: Boolean(tabAutoSolving && settings.enabled && settings.mode === 'autoSolve')
                });
            }
            return;
        }

        if (message.type === 'MOODUSH_SHOW_STICK') {
            if (settings.enabled) {
                stopDisabledHideObserver();
                setWandsVisible(true, { fromUser: true });
            }
            if (typeof sendResponse === 'function') {
                sendResponse({ ok: settings.enabled });
            }
            return;
        }

        if (message.type === 'SETTINGS_UPDATED') {
            if (message.settings && message.settings.moodle) {
                settings = extractMoodleSettings(message.settings);
            } else if (message.settings) {
                settings = {
                    enabled: message.settings.moodleEnabled !== false,
                    mode: message.settings.mode || settings.mode,
                    wandHotkey: normalizeToggleHotkey(message.settings.wandKey, settings.wandHotkey),
                    insertHotkey: message.settings.insertKey || settings.insertHotkey,
                    autoInsertOnLoad: message.settings.autoInsertOnLoad !== false,
                    nextButtonText: message.settings.nextBtnText || settings.nextButtonText,
                    hideWidgetByDefault: Boolean(message.settings.hideWidgetByDefault)
                };
            }
            applySettings();
            return;
        }

        if (message.type === 'START_AUTO_SOLVE') {
            if (!settings.enabled || settings.mode !== 'autoSolve') {
                if (typeof sendResponse === 'function') sendResponse({ ok: false });
                return;
            }
            tabAutoSolving = true;
            appliedQueueOnThisPage = false;
            void queryWorkerAutoSolve('start');
            applySettings();
            if (typeof sendResponse === 'function') sendResponse({ ok: true, autoSolving: true });
            return;
        }

        if (message.type === 'STOP_AUTO_SOLVE') {
            tabAutoSolving = false;
            appliedQueueOnThisPage = false;
            clearAutoSolveTimers();
            void queryWorkerAutoSolve('stop');
            if (typeof sendResponse === 'function') sendResponse({ ok: true, autoSolving: false });
        }
    });

    if (chrome?.storage?.onChanged?.addListener) {
        chrome.storage.onChanged.addListener((changes, areaName) => {
            if (areaName !== 'local') {
                return;
            }
            const v2Key = window.ParamExtSettings?.STORAGE_KEY || 'paramExtPlatformSettingsV2';
            const watchKey = window.ParamExtSettings ? v2Key : 'paramExtSettings';
            if (!Object.prototype.hasOwnProperty.call(changes, watchKey)) {
                return;
            }
            loadSettings().then(() => applySettings()).catch(() => {});
        });
    }

    document.addEventListener('keydown', (event) => {
        if (!settings.enabled) {
            return;
        }
        if (event.repeat || event.isComposing) {
            return;
        }

        // P1-10: Escape ALWAYS hides Moodle buttons — even when focus is inside an input or native <dialog>,
        // strictly WITHOUT preventDefault() or stopPropagation() so native dialogs still close normally.
        if (event.key === 'Escape' || event.code === 'Escape') {
            setWandsVisible(false, { fromUser: true });
            ensureDisabledHideObserver();
            return;
        }

        if (event.composedPath().some(node => node?.matches?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])'))) return;

        if (window.ParamExtSettings) {
            if (window.ParamExtSettings.hotkeyMatches(event, settings.insertHotkey)) {
                event.preventDefault();
                applyQueuedAnswers();
                return;
            }
            if (window.ParamExtSettings.hotkeyMatches(event, settings.wandHotkey)) {
                event.preventDefault();
                toggleWands();
                if (userHiddenWands) ensureDisabledHideObserver();
                else stopDisabledHideObserver();
            }
            return;
        }

        if (event.code === settings.insertHotkey || event.key === settings.insertHotkey) {
            event.preventDefault();
            applyQueuedAnswers();
            return;
        }

        if (event.code === settings.wandHotkey || event.key === settings.wandHotkey) {
            event.preventDefault();
            toggleWands();
            if (userHiddenWands) ensureDisabledHideObserver();
            else stopDisabledHideObserver();
        }
    });

    await loadSettings();
    const workerState = settings.enabled && settings.mode === 'autoSolve'
        ? await queryWorkerAutoSolve('get')
        : null;
    tabAutoSolving = Boolean(workerState && workerState.ok === true && workerState.active === true);

    if (settings.enabled && window.ParamExtTelemetry) {
        window.ParamExtTelemetry.push('system_state', {
            platform: 'moodle',
            mode: settings.mode,
            autoSolving: tabAutoSolving,
            autoInsertOnLoad: settings.autoInsertOnLoad,
            host: location.host
        }, 'moodle-content');
    }

    applySettings();
})();
