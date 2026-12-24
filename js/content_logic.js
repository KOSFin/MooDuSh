(async function () {
    if (window.ParamExtTelemetry) {
        window.ParamExtTelemetry.installGlobalHandlers('moodle-content');
    }

    let autoSolveTimer = null;
    let autoSolveQueueTimer = null;
    let disabledHideObserver = null;
    let tabAutoSolving = false;
    let autoSolvePagePaused = false;
    let autoSolvePageEdited = false;
    let moodleRuntimeGeneration = 0;
    let storageSyncSeq = 0;
    const appliedQueueItems = new WeakSet();
    let appliedFallbackWithoutItems = false;
    const MAX_AUTO_SOLVE_WAIT_ATTEMPTS = 60;
    const isMoodleTerminalPage = /\/mod\/quiz\/(review|summary)\.php$/.test(location.pathname);
    const lastKnownControlValue = new WeakMap();
    const autoFilledControls = new WeakSet();
    const protectedControls = new Map();
    const protectedRadioGroups = new Map();
    let isApplyingQueueItem = false;
    let userHiddenWands = false;
    let lastAppliedEnabled = null;
    const observedShadowRoots = new WeakMap();

    let settings = {
        enabled: true,
        mode: 'wand',
        wandHotkey: 'Alt+KeyS',
        insertHotkey: 'Alt+KeyA',
        autoInsertOnLoad: true,
        autoAdvanceDelayMs: 1500,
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
                enabled: merged.platforms?.moodle?.enabled !== false && merged.moodle.providerMode !== 'moodush',
                mode: merged.moodle.mode || settings.mode,
                wandHotkey: normalizeToggleHotkey(merged.moodle.wandHotkey, settings.wandHotkey),
                insertHotkey: merged.moodle.insertHotkey || settings.insertHotkey,
                autoInsertOnLoad: merged.moodle.autoInsertOnLoad !== false,
                autoAdvanceDelayMs: merged.moodle.autoAdvanceDelayMs ?? 1500,
                nextButtonText: merged.moodle.nextButtonText || settings.nextButtonText,
                hideWidgetByDefault: Boolean(merged.moodle.hideWidgetByDefault)
            };
        }
        return settings;
    }

    async function loadSettings(expectedSeq) {
        const capturedSeq = typeof expectedSeq === 'number' ? expectedSeq : storageSyncSeq;
        if (window.ParamExtSettings) {
            const merged = await window.ParamExtSettings.getSettings();
            if (capturedSeq !== storageSyncSeq) {
                return null;
            }
            settings = extractMoodleSettings(merged);
            return settings;
        }

        try {
            const data = await chrome.storage.local.get('paramExtSettings');
            if (capturedSeq !== storageSyncSeq) {
                return null;
            }
            if (data.paramExtSettings) {
                settings = {
                    enabled: data.paramExtSettings.moodleEnabled !== false,
                    mode: data.paramExtSettings.mode || settings.mode,
                    wandHotkey: normalizeToggleHotkey(data.paramExtSettings.wandKey, settings.wandHotkey),
                    insertHotkey: data.paramExtSettings.insertKey || settings.insertHotkey,
                    autoInsertOnLoad: data.paramExtSettings.autoInsertOnLoad !== false,
                    autoAdvanceDelayMs: data.paramExtSettings.autoAdvanceDelayMs ?? 1500,
                    nextButtonText: data.paramExtSettings.nextBtnText || settings.nextButtonText,
                    hideWidgetByDefault: Boolean(data.paramExtSettings.hideWidgetByDefault)
                };
            }
            return settings;
        } catch (_) {
            // Keep defaults if storage cannot be read.
            return capturedSeq === storageSyncSeq ? settings : null;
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
        window.MoodushLegacyAuto?.setVisible(show);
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
        if (/finish|submit all|заверш|законч|отправить/i.test(settings.nextButtonText)) return;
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
            const applied = Number(api.apply()) || 0;
            document.querySelectorAll('.que:not(.description)').forEach(q => window.MoodushLegacyAuto?.unresolved(q, true));
            return applied;
        } catch (error) {
            console.error(error);
            return 0;
        }
    }

    function isQuestionAnswered(q) {
        if (!q || typeof q.querySelectorAll !== 'function') return false;
        if (window.MoodushLegacyAuto?.unresolved(q, false)) return false;
        const fields = Array.from(q.querySelectorAll('textarea, input[type="text"], input[type="number"], select')).filter(e => !e.disabled && !e.closest('[hidden]'));
        if (fields.some(e => !String(e.value || '').trim() || (e.tagName === 'SELECT' && e.selectedIndex <= 0))) return false;
        const choices = Array.from(q.querySelectorAll('input[type="radio"], input[type="checkbox"]')).filter(e => !e.disabled && !e.closest('.qtype_multichoice_clearchoice,[hidden]'));
        const radios = choices.filter(e => e.type === 'radio');
        const groups = new Set(radios.map(e => e.name));
        const checks = choices.filter(e => e.type === 'checkbox');
        return (fields.length + choices.length > 0) && [...groups].every(name => radios.some(e => e.name === name && e.checked))
            && (!checks.length || checks.some(e => e.checked));
    }

    function readControlState(el) {
        if (!el) return null;
        if (el.type === 'checkbox') {
            return { kind: 'checkbox', checked: Boolean(el.checked) };
        }
        if (el.type === 'radio') {
            return { kind: 'radio', checked: Boolean(el.checked) };
        }
        if (el.tagName === 'SELECT') {
            return { kind: 'select', selectedIndex: el.selectedIndex, value: String(el.value ?? '') };
        }
        return { kind: 'value', value: String(el.value ?? '') };
    }

    function isControlStateEqual(a, b) {
        if (!a || !b || a.kind !== b.kind) return false;
        if (a.kind === 'checkbox' || a.kind === 'radio') {
            return a.checked === b.checked;
        }
        if (a.kind === 'select') {
            return a.selectedIndex === b.selectedIndex && a.value === b.value;
        }
        return a.value === b.value;
    }

    function isControlStateNonEmpty(state) {
        if (!state) return false;
        if (state.kind === 'checkbox' || state.kind === 'radio') return Boolean(state.checked);
        if (state.kind === 'select') return state.selectedIndex > 0;
        return String(state.value || '').trim().length > 0;
    }

    function isControlProtected(el) {
        if (!el) return false;
        if (protectedControls.has(el)) return true;
        if (el.type === 'radio') {
            const q = typeof el.closest === 'function' ? el.closest('.que') : null;
            const byGroup = q ? protectedRadioGroups.get(q) : null;
            if (byGroup && byGroup.has(String(el.name || ''))) {
                return true;
            }
        }
        return false;
    }

    function restoreSingleProtectedControl(el) {
        if (!el || !el.isConnected) return;
        const entry = protectedControls.get(el);
        if (entry) {
            if (entry.kind === 'checkbox') {
                if (Boolean(el.checked) !== entry.checked) el.checked = entry.checked;
            } else if (entry.kind === 'select') {
                if (el.selectedIndex !== entry.selectedIndex) el.selectedIndex = entry.selectedIndex;
            } else if (el.value !== entry.value) {
                el.value = entry.value;
            }
            return;
        }
        if (el.type === 'radio') {
            const q = typeof el.closest === 'function' ? el.closest('.que') : null;
            const byGroup = q ? protectedRadioGroups.get(q) : null;
            const stateMap = byGroup ? byGroup.get(String(el.name || '')) : null;
            if (stateMap) {
                for (const [radio, checked] of stateMap.entries()) {
                    if (radio && radio.isConnected && Boolean(radio.checked) !== checked) {
                        radio.checked = checked;
                    }
                }
            }
        }
    }

    function recordProtectedRadioGroup(q, groupName) {
        if (!q || typeof q.querySelectorAll !== 'function') return;
        const key = String(groupName || '');
        const radios = Array.from(q.querySelectorAll('input[type="radio"]')).filter(
            (r) => !r.disabled && String(r.name || '') === key
        );
        if (radios.length === 0) return;
        let byGroup = protectedRadioGroups.get(q);
        if (!byGroup) {
            byGroup = new Map();
            protectedRadioGroups.set(q, byGroup);
        }
        const stateMap = new Map();
        radios.forEach((r) => {
            stateMap.set(r, Boolean(r.checked));
            autoFilledControls.delete(r);
            lastKnownControlValue.set(r, readControlState(r));
        });
        byGroup.set(key, stateMap);
    }

    function refreshLastKnownControlValues() {
        if (typeof document === 'undefined' || !document) return;
        document.querySelectorAll('.que input:not([type="hidden"]), .que textarea, .que select').forEach((el) => {
            if (el.disabled) return;
            lastKnownControlValue.set(el, readControlState(el));
        });
    }

    /**
     * P1-5: Per-control live provenance synchronization.
     * Compares every control's live DOM state against lastKnownControlValue BEFORE each
     * queue item runs — detecting both pre-populated HTML values AND silent late external
     * assignments (e.g. `input.value = 'MANUAL_X'` without input/change events), while
     * never treating values written by our own ParamExtMoodleAutoInsert queue as manual.
     */
    function syncExternalControlChanges() {
        if (typeof document === 'undefined' || !document) return;
        const questions = Array.from(document.querySelectorAll('.que'));
        questions.forEach((q) => {
            const radios = Array.from(q.querySelectorAll('input[type="radio"]')).filter((e) => !e.disabled);
            const radioGroups = new Map();
            radios.forEach((r) => {
                const key = String(r.name || '');
                if (!radioGroups.has(key)) radioGroups.set(key, []);
                radioGroups.get(key).push(r);
            });
            radioGroups.forEach((groupRadios, groupName) => {
                let anyNewOrChanged = false;
                groupRadios.forEach((r) => {
                    const live = readControlState(r);
                    const prev = lastKnownControlValue.get(r);
                    if (!prev || !isControlStateEqual(prev, live)) {
                        anyNewOrChanged = true;
                        lastKnownControlValue.set(r, live);
                        if (prev) autoFilledControls.delete(r);
                    }
                });
                if (!anyNewOrChanged) return;
                const anyManualChecked = groupRadios.some((r) => r.checked && !autoFilledControls.has(r));
                if (anyManualChecked) {
                    recordProtectedRadioGroup(q, groupName);
                }
            });

            const controls = Array.from(q.querySelectorAll('textarea, input[type="text"], input[type="number"], select, input[type="checkbox"]')).filter((e) => !e.disabled);
            controls.forEach((el) => {
                const live = readControlState(el);
                const prev = lastKnownControlValue.get(el);
                if (!prev) {
                    lastKnownControlValue.set(el, live);
                    if (!autoFilledControls.has(el) && isControlStateNonEmpty(live)) {
                        protectedControls.set(el, live);
                    }
                    return;
                }
                if (!isControlStateEqual(prev, live)) {
                    // External change detected (including silent `.value = ...` without events)!
                    lastKnownControlValue.set(el, live);
                    autoFilledControls.delete(el);
                    if (live.kind === 'checkbox') {
                        protectedControls.set(el, live);
                    } else if (isControlStateNonEmpty(live)) {
                        protectedControls.set(el, live);
                    } else {
                        protectedControls.delete(el);
                    }
                }
            });
        });
    }

    function handleUserControlEdit(event) {
        const el = event && event.target;
        if (!el || typeof el.matches !== 'function') return;
        if (!el.matches('textarea, input[type="text"], input[type="number"], select, input[type="checkbox"], input[type="radio"]')) {
            return;
        }
        const q = typeof el.closest === 'function' ? el.closest('.que') : null;
        if (!q) return;

        // Capture-phase protection: if our own queue callback dispatches input/change on an
        // already-protected manual control, restore its protected value and suppress the
        // spurious event BEFORE page listeners see the clobbered value!
        if (isApplyingQueueItem) {
            if (isControlProtected(el)) {
                restoreSingleProtectedControl(el);
                if (typeof event.stopImmediatePropagation === 'function') {
                    event.stopImmediatePropagation();
                }
            }
            return;
        }

        const live = readControlState(el);
        lastKnownControlValue.set(el, live);
        autoFilledControls.delete(el);
        if (el.type === 'radio') {
            recordProtectedRadioGroup(q, el.name || '');
        } else if (el.type === 'checkbox') {
            protectedControls.set(el, live);
        } else if (isControlStateNonEmpty(live)) {
            protectedControls.set(el, live);
        } else {
            protectedControls.delete(el);
        }

        if (window.MoodushLegacyAuto) {
            window.MoodushLegacyAuto.edited(q);
            markAutoSolvePageEdited();
            return;
        }
        // If the page is currently in the resumed wait loop after a clear and the user just
        // restored full page completion, arm the single transition immediately.
        if (tabAutoSolving && settings.enabled && settings.mode === 'autoSolve' && autoSolveTimer === null && autoSolveQueueTimer !== null && hasAnsweredDataOnPage()) {
            scheduleAutoSolveNextPage(moodleRuntimeGeneration);
        }
    }

    if (typeof document !== 'undefined' && document && typeof document.addEventListener === 'function') {
        document.addEventListener('input', handleUserControlEdit, true);
        document.addEventListener('change', handleUserControlEdit, true);
    }

    function captureUnprotectedControlStates() {
        const states = [];
        if (typeof document === 'undefined' || !document) return states;
        document.querySelectorAll('.que input:not([type="hidden"]), .que textarea, .que select').forEach((el) => {
            if (el.disabled || isControlProtected(el)) return;
            states.push({ el, state: readControlState(el) });
        });
        return states;
    }

    function markAutoFilledChanges(beforeStates) {
        beforeStates.forEach((entry) => {
            const el = entry.el;
            if (!el || !el.isConnected || isControlProtected(el)) return;
            const after = readControlState(el);
            if (!isControlStateEqual(entry.state, after)) {
                autoFilledControls.add(el);
            }
            lastKnownControlValue.set(el, after);
        });
    }

    function restoreProtectedControls() {
        for (const [el, entry] of protectedControls.entries()) {
            if (!el || !el.isConnected) {
                protectedControls.delete(el);
                continue;
            }
            if (entry.kind === 'checkbox') {
                if (Boolean(el.checked) !== entry.checked) {
                    el.checked = entry.checked;
                }
            } else if (entry.kind === 'select') {
                if (el.selectedIndex !== entry.selectedIndex) {
                    el.selectedIndex = entry.selectedIndex;
                }
            } else if (el.value !== entry.value) {
                el.value = entry.value;
            }
            lastKnownControlValue.set(el, readControlState(el));
        }
        for (const [q, byGroup] of protectedRadioGroups.entries()) {
            if (!q || !q.isConnected) {
                protectedRadioGroups.delete(q);
                continue;
            }
            for (const [, stateMap] of byGroup.entries()) {
                for (const [radio, checked] of stateMap.entries()) {
                    if (radio && radio.isConnected && Boolean(radio.checked) !== checked) {
                        radio.checked = checked;
                    }
                    if (radio && radio.isConnected) {
                        lastKnownControlValue.set(radio, readControlState(radio));
                    }
                }
            }
        }
    }

    /**
     * P1-5: Temporarily lock protected manual control instances (NEVER global prototypes!)
     * during synchronous invocation of an opaque legacy queue callback so neither value
     * mutations nor synthetic input/change events can ever reach window/document capture
     * listeners on protected controls. Original own descriptors are guaranteed to be
     * restored by the returned cleanup function inside `finally`.
     */
    function lockProtectedControlsForSyncCall() {
        const cleanups = [];
        const defineOwnGuarded = (target, prop, descriptor) => {
            if (!target) return;
            const hadOwn = Object.prototype.hasOwnProperty.call(target, prop);
            const prevDesc = hadOwn ? Object.getOwnPropertyDescriptor(target, prop) : null;
            try {
                Object.defineProperty(target, prop, Object.assign({ configurable: true }, descriptor));
                cleanups.push(() => {
                    try {
                        if (hadOwn && prevDesc) {
                            Object.defineProperty(target, prop, prevDesc);
                        } else {
                            delete target[prop];
                        }
                    } catch (_) {}
                });
            } catch (_) {}
        };

        for (const [el, entry] of protectedControls.entries()) {
            if (!el || !el.isConnected) continue;
            defineOwnGuarded(el, 'dispatchEvent', { value: () => false, writable: true });
            defineOwnGuarded(el, 'click', { value: () => {}, writable: true });
            if (entry.kind === 'checkbox') {
                const lockedChecked = Boolean(entry.checked);
                defineOwnGuarded(el, 'checked', {
                    get: () => lockedChecked,
                    set: () => {}
                });
            } else if (entry.kind === 'select') {
                const lockedIdx = entry.selectedIndex;
                const lockedVal = entry.value;
                defineOwnGuarded(el, 'selectedIndex', {
                    get: () => lockedIdx,
                    set: () => {}
                });
                defineOwnGuarded(el, 'value', {
                    get: () => lockedVal,
                    set: () => {}
                });
                if (el.options && el.options.length) {
                    Array.from(el.options).forEach((opt) => {
                        const lockedSelected = Boolean(opt.selected);
                        defineOwnGuarded(opt, 'selected', {
                            get: () => lockedSelected,
                            set: () => {}
                        });
                    });
                }
            } else {
                const lockedVal = entry.value;
                defineOwnGuarded(el, 'value', {
                    get: () => lockedVal,
                    set: () => {}
                });
            }
        }

        for (const [q, byGroup] of protectedRadioGroups.entries()) {
            if (!q || !q.isConnected) continue;
            for (const [, stateMap] of byGroup.entries()) {
                for (const [radio, checked] of stateMap.entries()) {
                    if (!radio || !radio.isConnected) continue;
                    const lockedChecked = Boolean(checked);
                    defineOwnGuarded(radio, 'dispatchEvent', { value: () => false, writable: true });
                    defineOwnGuarded(radio, 'click', { value: () => {}, writable: true });
                    defineOwnGuarded(radio, 'checked', {
                        get: () => lockedChecked,
                        set: () => {}
                    });
                }
            }
        }

        return () => {
            for (let i = cleanups.length - 1; i >= 0; i -= 1) {
                cleanups[i]();
            }
        };
    }

    /**
     * P1-5: Apply only newly-arrived items from window.ParamExtMoodleAutoInsert.items,
     * syncing external/silent manual changes immediately before EACH item, locking
     * protected control instances for the synchronous callback duration, and never
     * treating auto-filled controls as manual.
     */
    function applyPendingQueuedAnswersForAutoSolve() {
        if (!settings.enabled) {
            return 0;
        }
        const api = window.ParamExtMoodleAutoInsert;
        if (!api) {
            syncExternalControlChanges();
            return 0;
        }
        if (Array.isArray(api.items)) {
            let appliedCount = 0;
            for (let i = 0; i < api.items.length; i += 1) {
                const item = api.items[i];
                if (typeof item !== 'function' || appliedQueueItems.has(item)) {
                    continue;
                }
                syncExternalControlChanges();
                appliedQueueItems.add(item);
                const beforeStates = captureUnprotectedControlStates();
                const unlockProtected = lockProtectedControlsForSyncCall();
                isApplyingQueueItem = true;
                try {
                    item();
                    appliedCount += 1;
                } catch (error) {
                    console.error(error);
                } finally {
                    unlockProtected();
                    isApplyingQueueItem = false;
                }
                restoreProtectedControls();
                markAutoFilledChanges(beforeStates);
                refreshLastKnownControlValues();
            }
            return appliedCount;
        }
        if (typeof api.apply === 'function' && !appliedFallbackWithoutItems) {
            syncExternalControlChanges();
            const beforeStates = captureUnprotectedControlStates();
            const unlockProtected = lockProtectedControlsForSyncCall();
            isApplyingQueueItem = true;
            let count = 0;
            try {
                count = applyQueuedAnswers();
            } finally {
                unlockProtected();
                isApplyingQueueItem = false;
            }
            restoreProtectedControls();
            markAutoFilledChanges(beforeStates);
            refreshLastKnownControlValues();
            if (count > 0) {
                appliedFallbackWithoutItems = true;
            }
            return count;
        }
        syncExternalControlChanges();
        return 0;
    }

    function hasAnsweredDataOnPage() {
        if (typeof document === 'undefined' || !document) return false;
        const questions = autoSolveQuestions();
        return questions.length > 0 && questions.map(isQuestionAnswered).every(Boolean);
    }

    function autoSolveQuestions() {
        return [...document.querySelectorAll('.que:not(.description)')].filter(q =>
            window.MoodushLegacyAuto || q.querySelector('input:not([type="hidden"]), textarea, select'));
    }

    function canAutoSolve(generation) {
        return generation === moodleRuntimeGeneration && settings.enabled && tabAutoSolving &&
            settings.mode === 'autoSolve' && !isMoodleTerminalPage;
    }

    function pauseAutoSolvePage() {
        autoSolvePagePaused = true;
        clearAutoSolveTimers();
    }

    function markAutoSolvePageEdited() {
        if (!canAutoSolve(moodleRuntimeGeneration) || autoSolvePagePaused) return;
        autoSolvePageEdited = true;
        if (autoSolveTimer !== null) {
            clearAutoSolveTimers();
            runTabAutoSolveStep();
        }
    }

    function deactivateMoodleRuntime(options) {
        const opts = options && typeof options === 'object' ? options : {};
        moodleRuntimeGeneration += 1;
        settings.enabled = false;
        tabAutoSolving = false;
        clearAutoSolveTimers();
        setWandsVisible(false, { fromUser: false });
        ensureDisabledHideObserver();
        lastAppliedEnabled = false;
        if (opts.stopWorker !== false) {
            void queryWorkerAutoSolve('stop');
        }
    }

    /**
     * P1-5: Continue draining late-arriving queue items (e.g. 2nd checkbox in a multi-checkbox
     * .que arriving 380ms after the 1st) while the next-page timer is armed.
     */
    function scheduleQueueDrainWhileArmed(expectedGen) {
        if (autoSolveQueueTimer !== null) {
            clearTimeout(autoSolveQueueTimer);
            autoSolveQueueTimer = null;
        }
        if (!canAutoSolve(expectedGen) || autoSolvePagePaused || autoSolveTimer === null) {
            return;
        }
        autoSolveQueueTimer = setTimeout(() => {
            autoSolveQueueTimer = null;
            if (!canAutoSolve(expectedGen) || autoSolvePagePaused || autoSolveTimer === null) {
                return;
            }
            applyPendingQueuedAnswersForAutoSolve();
            if (!canAutoSolve(expectedGen) || autoSolvePagePaused) {
                return;
            }
            if (!hasAnsweredDataOnPage()) {
                if (autoSolveTimer !== null) {
                    clearTimeout(autoSolveTimer);
                    autoSolveTimer = null;
                }
                runTabAutoSolveStep(0, expectedGen);
                return;
            }
            scheduleQueueDrainWhileArmed(expectedGen);
        }, 150);
    }

    function scheduleAutoSolveNextPage(expectedGen) {
        if (autoSolveTimer !== null) {
            clearTimeout(autoSolveTimer);
            autoSolveTimer = null;
        }
        const gen = typeof expectedGen === 'number' ? expectedGen : moodleRuntimeGeneration;
        if (!canAutoSolve(gen) || autoSolvePagePaused) {
            return;
        }
        autoSolveTimer = setTimeout(() => {
            autoSolveTimer = null;
            if (autoSolveQueueTimer !== null) {
                clearTimeout(autoSolveQueueTimer);
                autoSolveQueueTimer = null;
            }
            if (!canAutoSolve(gen) || autoSolvePagePaused) {
                return;
            }
            applyPendingQueuedAnswersForAutoSolve();
            if (!canAutoSolve(gen) || autoSolvePagePaused || autoSolvePageEdited) {
                return;
            }
            if (hasAnsweredDataOnPage()) {
                clickNextButton();
            } else {
                runTabAutoSolveStep(0, gen);
            }
        }, Math.max(150, settings.autoAdvanceDelayMs));
        scheduleQueueDrainWhileArmed(gen);
    }

    function checkAutoSolvePage(expectedGen, timedOut = false) {
        if (!canAutoSolve(expectedGen)) return true;
        applyPendingQueuedAnswersForAutoSolve();
        if (!canAutoSolve(expectedGen)) return true;
        const questions = autoSolveQuestions();
        const unanswered = questions.filter(q => !isQuestionAnswered(q));
        const legacy = window.MoodushLegacyAuto;
        unanswered.forEach(q => legacy?.unresolved(q, true, timedOut));
        if (autoSolvePagePaused) return true;
        if (questions.length && !unanswered.length) {
            clearAutoSolveTimers();
            if (autoSolvePageEdited) pauseAutoSolvePage();
            else scheduleAutoSolveNextPage(expectedGen);
            return true;
        }
        if (timedOut || (legacy && unanswered.length && unanswered.every(legacy.hasResult))) {
            pauseAutoSolvePage();
            return true;
        }
        return false;
    }

    function runTabAutoSolveStep(attemptCount = 0, expectedGen = moodleRuntimeGeneration) {
        if (checkAutoSolvePage(expectedGen, attemptCount >= MAX_AUTO_SOLVE_WAIT_ATTEMPTS)) return;
        autoSolveQueueTimer = setTimeout(() => {
            autoSolveQueueTimer = null;
            runTabAutoSolveStep(attemptCount + 1, expectedGen);
        }, 200);
    }

    document.addEventListener('moodush-legacy-solution', () => {
        if (autoSolveTimer === null) checkAutoSolvePage(moodleRuntimeGeneration);
    });
    document.addEventListener('moodush-legacy-manual', markAutoSolvePageEdited);

    function applySettings() {
        clearAutoSolveTimers();

        if (!settings.enabled) {
            deactivateMoodleRuntime({ stopWorker: true });
            return;
        }

        if (userHiddenWands) {
            ensureDisabledHideObserver();
        } else {
            stopDisabledHideObserver();
        }
        if (window.MoodushLegacyAuto && settings.mode === 'wand')
            window.MoodushLegacyAuto.clearNotes();
        if (window.MoodushLegacyAuto && settings.mode === 'autoInsert' && settings.autoInsertOnLoad) {
            setTimeout(() => {
                if (settings.enabled && settings.mode === 'autoInsert' && !userHiddenWands)
                    document.querySelectorAll('.que:not(.description)').forEach(q => window.MoodushLegacyAuto.unresolved(q, true));
            }, 2000);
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
            moodleRuntimeGeneration += 1;
            tabAutoSolving = false;
            void queryWorkerAutoSolve('stop');
        }

        if (settings.mode === 'autoSolve' && tabAutoSolving) {
            runTabAutoSolveStep(0, moodleRuntimeGeneration);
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
            storageSyncSeq += 1;
            if (message.settings && message.settings.moodle) {
                settings = extractMoodleSettings(message.settings);
            } else if (message.settings) {
                settings = {
                    enabled: message.settings.moodleEnabled !== false,
                    mode: message.settings.mode || settings.mode,
                    wandHotkey: normalizeToggleHotkey(message.settings.wandKey, settings.wandHotkey),
                    insertHotkey: message.settings.insertKey || settings.insertHotkey,
                    autoInsertOnLoad: message.settings.autoInsertOnLoad !== false,
                    autoAdvanceDelayMs: message.settings.autoAdvanceDelayMs ?? 1500,
                    nextButtonText: message.settings.nextBtnText || settings.nextButtonText,
                    hideWidgetByDefault: Boolean(message.settings.hideWidgetByDefault)
                };
            }
            applySettings();
            return;
        }

        if (message.type === 'START_AUTO_SOLVE') {
            if (!settings.enabled || settings.mode !== 'autoSolve' || isMoodleTerminalPage) {
                if (typeof sendResponse === 'function') sendResponse({ ok: false });
                return;
            }
            moodleRuntimeGeneration += 1;
            tabAutoSolving = true;
            autoSolvePagePaused = false;
            autoSolvePageEdited = false;
            appliedFallbackWithoutItems = false;
            void queryWorkerAutoSolve('start');
            applySettings();
            if (typeof sendResponse === 'function') sendResponse({ ok: true, autoSolving: true });
            return;
        }

        if (message.type === 'STOP_AUTO_SOLVE') {
            moodleRuntimeGeneration += 1;
            tabAutoSolving = false;
            appliedFallbackWithoutItems = false;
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
            if (changes.moodushConsentV1 && changes.moodushConsentV1.newValue?.accepted !== true) {
                ++storageSyncSeq;
                deactivateMoodleRuntime({ stopWorker: true });
                return;
            }
            if (!Object.prototype.hasOwnProperty.call(changes, watchKey)) {
                return;
            }
            const seq = ++storageSyncSeq;
            const rawNew = changes[watchKey]?.newValue;
            const syncDisabled = Boolean(
                (rawNew && rawNew.platforms && rawNew.platforms.moodle && rawNew.platforms.moodle.enabled === false)
                || rawNew?.moodle?.providerMode === 'moodush'
                || (rawNew && rawNew.moodleEnabled === false)
            );
            const syncMode = rawNew?.moodle?.mode || rawNew?.mode || null;
            if (syncDisabled) {
                // P1-4 / P1-5: Synchronously invalidate generation, cancel both timers, hide buttons,
                // and STOP worker BEFORE any async loadSettings() await!
                deactivateMoodleRuntime({ stopWorker: true });
            } else if (syncMode && syncMode !== 'autoSolve') {
                moodleRuntimeGeneration += 1;
                tabAutoSolving = false;
                clearAutoSolveTimers();
                void queryWorkerAutoSolve('stop');
            }
            const genAfterSync = moodleRuntimeGeneration;
            loadSettings(seq).then((loaded) => {
                if (!loaded || seq !== storageSyncSeq || genAfterSync !== moodleRuntimeGeneration) {
                    return;
                }
                applySettings();
            }).catch(() => {});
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
            if (!(window.ParamExtSettings.hotkeyMatches(event, settings.wandHotkey)) && (window.ParamExtSettings.hotkeyMatches(event, settings.insertHotkey))) {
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

        if (!(event.code === settings.wandHotkey || event.key === settings.wandHotkey) && (event.code === settings.insertHotkey || event.key === settings.insertHotkey)) {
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

    syncExternalControlChanges();
    const bootGen = moodleRuntimeGeneration;
    while (bootGen === moodleRuntimeGeneration) {
        const bootSeq = storageSyncSeq;
        if (!await loadSettings(bootSeq)) continue;
        if (bootGen !== moodleRuntimeGeneration) return;
        const workerState = settings.enabled && settings.mode === 'autoSolve' && !isMoodleTerminalPage
            ? await queryWorkerAutoSolve('get')
            : null;
        if (bootGen !== moodleRuntimeGeneration) return;
        if (bootSeq !== storageSyncSeq) continue;
        tabAutoSolving = workerState?.ok === true && workerState.active === true;
        break;
    }
    if (bootGen !== moodleRuntimeGeneration) return;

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
