(function () {
    const HOST_RE = /(^|\.)openedu\.ru$/i;
    if (!HOST_RE.test(location.hostname)) return;
    const findUnsupportedTasks = window.ParamExtOpeneduShared.findUnsupportedTasks;

    let timer = null;
    let intervalId = null;
    let observer = null;
    let active = false;
    let explicitlyStopped = false;
    let lastSignature = '';
    let savedSignature = '';
    let savedFrame = null;
    let inFlight = false;
    let retryAt = 0;

    function taskSignature() {
        const tasks = findUnsupportedTasks(document);
        if (!tasks.length) return '';
        const vertical = document.querySelector('[data-block-type="vertical"][data-usage-id]')?.getAttribute('data-usage-id') || '';
        return location.href + '|' + vertical + '|' + tasks.map(t => t.getAttribute('data-problem-id') || t.getAttribute('data-usage-id') || t.id).join('|');
    }

    function pageSignature() {
        const tabs = [...document.querySelectorAll('.sequence-navigation-tabs button')];
        return location.href + '|' + tabs.findIndex(tab => tab.classList.contains('active'))
            + '|' + [...document.querySelectorAll('iframe[src]')].map(frame => frame.src).join('|');
    }

    function hasSavedUnsupportedTask() {
        if (!active) return false;
        if (savedSignature && savedSignature === taskSignature()) return true;
        return Boolean(savedFrame && savedFrame.page === pageSignature()
            && [...document.querySelectorAll('iframe[src]')].some(frame => frame.src === savedFrame.url));
    }

    async function scan() {
        if (!globalThis.chrome?.runtime?.id) return stop();
        if (!active || inFlight || document.hidden) return;
        const signature = taskSignature();
        if (!signature) { lastSignature = ''; savedSignature = ''; return; }
        if (signature === lastSignature && Date.now() < retryAt) return;
        const vertical = document.querySelector('[data-block-type="vertical"][data-usage-id]')?.getAttribute('data-usage-id') || '';
        inFlight = true;
        try {
            const result = await chrome.runtime.sendMessage({ type: 'MOODUSH_OPENEDU_REMINDER', vertical });
            if (!active || signature !== taskSignature()) return;
            lastSignature = signature;
            savedSignature = result?.ok ? signature : '';
            retryAt = result?.ok ? Infinity : Date.now() + 30000;
        } catch (error) {
            if (/extension context invalidated/i.test(error?.message)) return stop();
            if (!active) return;
            retryAt = Date.now() + 30000;
            lastSignature = signature;
        } finally { inFlight = false; }
    }

    function schedule() {
        if (!active) return;
        clearTimeout(timer);
        timer = setTimeout(scan, 600);
    }

    function start() {
        explicitlyStopped = false;
        if (active) return;
        active = true;
        if (document.documentElement && !observer) {
            observer = new MutationObserver(schedule);
            observer.observe(document.documentElement, {
                childList: true, subtree: true, attributes: true,
                attributeFilter: ['data-content', 'data-usage-id', 'class', 'src']
            });
        }
        if (!intervalId) {
            intervalId = setInterval(scan, 5000);
        }
        schedule();
    }

    function stop() {
        explicitlyStopped = true;
        active = false;
        if (timer) { clearTimeout(timer); timer = null; }
        if (intervalId) { clearInterval(intervalId); intervalId = null; }
        if (observer) { try { observer.disconnect(); } catch (_) {} observer = null; }
        lastSignature = '';
        savedSignature = '';
        savedFrame = null;
        retryAt = 0;
    }

    window.ParamExtOpeneduReminders = {
        findUnsupportedTasks,
        hasSavedUnsupportedTask,
        start,
        stop,
        isActive: () => active
    };
    // Remove any notice left by an older content-script version.
    document.getElementById('moodush-openedu-reminder')?.remove();
    if (window === window.top && typeof chrome !== 'undefined' && chrome.runtime?.onMessage?.addListener) {
        chrome.runtime.onMessage.addListener(message => {
            if (!active) return;
            if (message?.type !== 'MOODUSH_OPENEDU_REMINDER_STATUS' || !message.result?.ok
                || message.pageUrl !== location.href) return;
            if (![...document.querySelectorAll('iframe[src]')].some(frame => frame.src === message.frameUrl)) return;
            savedFrame = { page: pageSignature(), url: message.frameUrl };
        });
    }

    if (window.ParamExtSettings && typeof window.ParamExtSettings.getSettings === 'function') {
        window.ParamExtSettings.getSettings().then(async (loaded) => {
            if (!await window.ParamExtSettings.hasConsent()) return;
            if (explicitlyStopped) return;
            const enabled = typeof window.ParamExtSettings.isPlatformEnabled === 'function'
                ? window.ParamExtSettings.isPlatformEnabled(loaded, 'openedu')
                : (loaded?.platforms?.openedu?.enabled !== false);
            if (enabled) {
                start();
            }
        }).catch(() => {});
    } else {
        start();
    }
})();
