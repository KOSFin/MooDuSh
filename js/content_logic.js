(async function () {
    if (window.ParamExtTelemetry) {
        window.ParamExtTelemetry.installGlobalHandlers('moodle-content');
    }

    let autoSolveTimer = null;
    let settings = {
        enabled: true,
        mode: 'wand',
        wandHotkey: 'Escape',
        insertHotkey: 'Alt+KeyA',
        autoInsertOnLoad: true,
        nextButtonText: 'Следующая страница',
        autoSolving: false
    };

    function extractMoodleSettings(merged) {
        if (merged && merged.moodle) {
            return {
                enabled: merged.platforms?.moodle?.enabled !== false,
                mode: merged.moodle.mode || settings.mode,
                wandHotkey: merged.moodle.wandHotkey || settings.wandHotkey,
                insertHotkey: merged.moodle.insertHotkey || settings.insertHotkey,
                autoInsertOnLoad: merged.moodle.autoInsertOnLoad !== false,
                nextButtonText: merged.moodle.nextButtonText || settings.nextButtonText,
                autoSolving: Boolean(merged.moodle.autoSolving)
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
                    wandHotkey: data.paramExtSettings.wandKey || settings.wandHotkey,
                    insertHotkey: data.paramExtSettings.insertKey || settings.insertHotkey,
                    autoInsertOnLoad: data.paramExtSettings.autoInsertOnLoad !== false,
                    nextButtonText: data.paramExtSettings.nextBtnText || settings.nextButtonText,
                    autoSolving: Boolean(data.paramExtSettings.autoSolving)
                };
            }
        } catch (_) {
            // Keep defaults if storage cannot be read.
        }
    }

    function getAllShadowRoots(node) {
        const rootNode = node || document.body;
        const shadowRoots = [];
        const walker = document.createTreeWalker(rootNode, NodeFilter.SHOW_ELEMENT);
        while (walker.nextNode()) {
            const element = walker.currentNode;
            if (element.shadowRoot) {
                shadowRoots.push(element.shadowRoot);
                const nested = getAllShadowRoots(element.shadowRoot);
                nested.forEach((item) => shadowRoots.push(item));
            }
        }
        return shadowRoots;
    }

    function getMagicButtons() {
        const buttons = [];
        const registered = window.ParamExtMoodleShadowRoots || new Set();
        for (const root of registered) if (!root.host.isConnected) registered.delete(root);
        const roots = [...getAllShadowRoots(), ...registered];
        roots.forEach((root) => {
            const button = root.querySelector('.icon.magic');
            if (button) {
                buttons.push(button);
            }
        });
        return buttons;
    }

    function setWandsVisible(visible) {
        window.MoodushStickUI?.getRegistry().setAllHidden(!visible);
        getMagicButtons().forEach((button) => {
            button.style.display = visible ? '' : 'none';
        });
    }

    function toggleWands() {
        const buttons = getMagicButtons();
        const hasHidden = buttons.some((button) => button.style.display === 'none');
        setWandsVisible(hasHidden);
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

    function applySettings() {
        clearTimeout(autoSolveTimer);
        autoSolveTimer = null;

        if (!settings.enabled) {
            setWandsVisible(false);
            return;
        }

        if (settings.mode === 'wand') {
            setWandsVisible(true);
        }

        if (settings.mode === 'autoSolve' && settings.autoSolving) {
            autoSolveTimer = setTimeout(() => {
                if (settings.enabled && settings.autoSolving && settings.mode === 'autoSolve' && hasAnsweredDataOnPage()) {
                    clickNextButton();
                }
            }, 3500);
        }
    }

    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
        if (!message || typeof message !== 'object') {
            return;
        }

        if (message.type === 'MOODUSH_PING_TAB') {
            if (typeof sendResponse === 'function') {
                sendResponse({ platform: 'moodle', host: location.host, enabled: settings.enabled });
            }
            return;
        }

        if (message.type === 'MOODUSH_SHOW_STICK') {
            if (settings.enabled) {
                setWandsVisible(true);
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
                    wandHotkey: message.settings.wandKey || settings.wandHotkey,
                    insertHotkey: message.settings.insertKey || settings.insertHotkey,
                    autoInsertOnLoad: message.settings.autoInsertOnLoad !== false,
                    nextButtonText: message.settings.nextBtnText || settings.nextButtonText,
                    autoSolving: Boolean(message.settings.autoSolving)
                };
            }
            applySettings();
        }

        if (message.type === 'START_AUTO_SOLVE') {
            if (!settings.enabled) {
                return;
            }
            settings.autoSolving = true;
            if (settings.mode === 'autoSolve') {
                window.location.reload();
            }
        }

        if (message.type === 'STOP_AUTO_SOLVE') {
            settings.autoSolving = false;
            clearTimeout(autoSolveTimer);
            autoSolveTimer = null;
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
        if (event.composedPath().some(node => node?.matches?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])'))) return;
        if (window.ParamExtSettings) {
            if (window.ParamExtSettings.hotkeyMatches(event, settings.insertHotkey)) {
                event.preventDefault();
                applyQueuedAnswers();
                return;
            }
            if (window.ParamExtSettings.hotkeyMatches(event, settings.wandHotkey)) {
                toggleWands();
            }
            return;
        }

        if (event.code === settings.insertHotkey || event.key === settings.insertHotkey) {
            event.preventDefault();
            applyQueuedAnswers();
            return;
        }

        if (event.code === settings.wandHotkey || event.key === settings.wandHotkey) {
            toggleWands();
        }
    });

    await loadSettings();

    if (settings.enabled && window.ParamExtTelemetry) {
        window.ParamExtTelemetry.push('system_state', {
            platform: 'moodle',
            mode: settings.mode,
            autoSolving: settings.autoSolving,
            autoInsertOnLoad: settings.autoInsertOnLoad,
            host: location.host
        }, 'moodle-content');
    }

    applySettings();
})();
