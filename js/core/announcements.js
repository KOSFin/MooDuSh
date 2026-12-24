(function (root) {
    'use strict';
    const CACHE = 'moodushAnnouncementsCache';
    const DISMISSED = 'moodushDismissedAnnouncements';
    const SETTINGS = 'paramExtPlatformSettingsV2';
    const CONSENT = 'moodushConsentV1';
    const KEYS = [CACHE, DISMISSED, SETTINGS, CONSENT];
    const REFRESH = 'MOODUSH_ANNOUNCEMENTS_REFRESH';
    const TTL = 600000;
    const POPUP_TTL = 120000;
    const keyOf = item => String(item.id) + ':' + String(item.updatedAt || '');

    function baseOf(data) {
        if (data[CONSENT]?.accepted !== true) return '';
        const settings = data[SETTINGS];
        if (settings?.platforms && !['openedu', 'stepik', 'moodle'].some(name =>
            settings.platforms[name]?.enabled === true && settings[name]?.enabled !== false)) return '';
        const value = data[SETTINGS]?.backend?.openedu?.apiBaseUrl || root.ParamExtBuildConfig?.openeduApiBaseUrl;
        try {
            const url = new URL(value);
            if (url.hostname.replace(/\.$/, '') === 'syncshare.naloaty.me' || url.username || url.password || url.search || url.hash ||
                (url.protocol !== 'https:' && !(url.protocol === 'http:' &&
                    ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) return '';
            return url.href.replace(/\/+$/, '');
        } catch { return ''; }
    }

    function validLink(value) {
        if (typeof value !== 'string' || value.length > 500 || !/^https?:\/\//i.test(value) ||
            /[\s\\\x00-\x1f\x7f]/.test(value)) return '';
        try {
            const url = new URL(value);
            return !url.username && !url.password ? url.href : '';
        } catch { return ''; }
    }

    function normalize(item, base) {
        if (!item || !Number.isSafeInteger(item.id) || item.id < 1 ||
            typeof item.title !== 'string' || !item.title.trim() || [...item.title].length > 120 ||
            typeof (item.body ?? '') !== 'string' || [...(item.body || '')].length > 600 ||
            typeof (item.updatedAt ?? '') !== 'string' ||
            !['info', 'warning', 'critical'].includes(item.severity ?? 'info')) return null;
        const imagePath = typeof item.imagePath === 'string' &&
            /^\/api\/v3\/announcements\/media\/[a-f0-9]{16,64}$/.test(item.imagePath) ? item.imagePath : '';
        const label = typeof item.ctaLabel === 'string' ? item.ctaLabel.trim() : '';
        const ctaUrl = label && [...label].length <= 48 ? validLink(item.ctaUrl) : '';
        return {
            id: item.id, updatedAt: item.updatedAt || '', severity: item.severity ?? 'info',
            title: item.title.trim(), body: (item.body || '').trim(), imagePath,
            resolvedImageUrl: imagePath ? new URL(imagePath, base).href : '',
            ctaLabel: ctaUrl ? label : '', ctaUrl, dismissible: item.dismissible !== false,
            showInStick: item.showInStick === true
        };
    }

    function parse(items, base) {
        if (!Array.isArray(items) || items.length > 5) return null;
        const list = items.map(item => normalize(item, base));
        return list.every(Boolean) && new Set(list.map(item => item.id)).size === list.length ? list : null;
    }

    function visible(data) {
        const base = baseOf(data), cache = data[CACHE];
        if (!base || base !== cache?.apiBaseUrl) return [];
        const dismissed = new Set(Array.isArray(data[DISMISSED]) ? data[DISMISSED] : []);
        return (parse(cache.announcements, base) || []).filter(item => !dismissed.has(keyOf(item)));
    }

    async function dismiss(item, storage = root.chrome.storage.local) {
        if (!item.dismissible) return;
        try {
            const old = (await storage.get(DISMISSED))[DISMISSED];
            const key = keyOf(item);
            const list = (Array.isArray(old) ? old : []).filter(k => typeof k === 'string' && k !== key);
            await storage.set({ [DISMISSED]: [...list, key].slice(-50) });
        } catch { /* The notice remains visible if the write failed. */ }
    }

    // Subscriptions are local only. Close the subscription when a sidebar collapses.
    function observe(render, chrome = root.chrome) {
        let revision = 0;
        async function read() {
            const id = ++revision;
            try {
                const data = await chrome.storage.local.get(KEYS);
                if (revision === id) render(visible(data));
            } catch { /* No extension context in standalone previews. */ }
        }
        const changed = (changes, area) => {
            if (area === 'local' && KEYS.some(key => changes[key])) void read();
        };
        chrome.storage.onChanged.addListener(changed);
        void read();
        return () => {
            revision++;
            chrome.storage.onChanged.removeListener(changed);
        };
    }

    function createRefresh(chrome, fetcher, now = Date.now) {
        const pending = new Map();
        async function update(base, cache) {
            const url = new URL('/api/v3/announcements', base);
            url.searchParams.set('version', chrome.runtime.getManifest().version);
            const headers = {};
            if (cache?.etag) headers['If-None-Match'] = cache.etag;
            const response = await fetcher(url.href, {
                method: 'GET', headers, credentials: 'omit', redirect: 'error', cache: 'no-store',
                referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(7000)
            });
            let next;
            if (response.status === 304 && cache) next = { ...cache, fetchedAt: now() };
            else if (response.status === 200) {
                const announcements = parse((await response.json()).announcements, base);
                if (!announcements) return;
                next = { apiBaseUrl: base, etag: response.headers.get('etag') || '', fetchedAt: now(), announcements };
            }
            if (next && baseOf(await chrome.storage.local.get([SETTINGS, CONSENT])) === base)
                await chrome.storage.local.set({ [CACHE]: next });
        }
        return async function refresh(popup = false) {
            try {
                const data = await chrome.storage.local.get([SETTINGS, CONSENT, CACHE]);
                const base = baseOf(data);
                if (!base) return;
                const raw = data[CACHE];
                const cache = raw?.apiBaseUrl === base && parse(raw.announcements, base) ? raw : null;
                const age = now() - cache?.fetchedAt;
                if (age >= 0 && age < (popup ? POPUP_TTL : TTL)) return;
                if (!pending.has(base)) pending.set(base, update(base, cache).finally(() => pending.delete(base)));
                await pending.get(base);
            } catch { /* Older servers and offline clients have no announcements. */ }
        };
    }

    function install(chrome) {
        const refresh = createRefresh(chrome, root.fetch.bind(root));
        chrome.runtime.onMessage.addListener((message, sender, reply) => {
            if (message?.type !== REFRESH || sender.url !== chrome.runtime.getURL('html/popup/popup_new.html')) return;
            refresh(true).then(() => reply(true));
            return true;
        });
        const name = 'moodush-news';
        chrome.alarms.onAlarm.addListener(alarm => { if (alarm.name === name) void refresh(); });
        const schedule = () => chrome.alarms.create(name, { periodInMinutes: TTL / 60000 });
        chrome.runtime.onInstalled.addListener(schedule);
        chrome.runtime.onStartup.addListener(schedule);
    }

    const api = { CACHE, DISMISSED, REFRESH, observe, dismiss, visible, keyOf, createRefresh, install };
    if (typeof module !== 'undefined') module.exports = api;
    else root.MoodushAnnouncements = api;
})(globalThis);
