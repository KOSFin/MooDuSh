(function (root) {
    'use strict';
    const STEPIK_ORIGIN = 'https://stepik.org';
    const STEPIK_HOST = 'stepik.org';
    const STEPIK_LESSON_PATH_RE = /^\/lesson\/[1-9][0-9]*\/step\/[1-9][0-9]*\/?$/;
    const paths = new Map(
        Object.entries({
            query: 'query',
            attempts: 'attempts',
            quarantine: 'quarantine',
            unknown_tasks: 'unknown-tasks',
            apply_events: 'apply-events',
            rules: 'rules',
        }),
    );
    const WRITE_OPS = new Set(['attempts', 'quarantine', 'unknown_tasks', 'apply_events']);
    const PLATFORM_POLICIES = {
        moodle: {
            allowedOps: new Set(['query', 'attempts', 'quarantine', 'unknown_tasks', 'apply_events', 'rules']),
            validateSender(_host, senderOrigin, _senderUrl, tabUrl) {
                // Reject Moodle claims originating from Stepik.
                if (senderOrigin === STEPIK_ORIGIN) return false;
                if (tabUrl && tabUrl.origin !== senderOrigin) return false;
                return true;
            },
            authorize(settings, op, payload) {
                if (settings?.platforms?.moodle?.enabled === false || settings?.moodle?.enabled === false) {
                    return { ok: false, status: 400, authError: false, code: 'disabled' };
                }
                if (op === 'quarantine' && (settings?.onboarding?.privacyAccepted !== true ||
                    settings?.onboarding?.allowTechnicalDataCollection !== true)) return { ok: false, status: 400 };
                const policy = settings?.moodle || {};
                if (
                    (policy.collectEnabled === false && WRITE_OPS.has(op)) ||
                    (policy.providerMode === 'syncshare' &&
                        (op !== 'attempts' ||
                            policy.collectEnabled !== true ||
                            !payload.items?.every((item) => item.stage === 'review')))
                ) {
                    return { ok: false, status: 400 };
                }
                return { ok: true };
            },
        },
        stepik: {
            // Signed profile rules remain Moodle-only. Public rules travel over the settings port.
            allowedOps: new Set(['query', 'attempts', 'quarantine', 'unknown_tasks', 'apply_events']),
            validateSender(host, senderOrigin, _senderUrl, tabUrl) {
                // Keep strict origin check on BOTH sender & tab, but check live lesson route on tabUrl
                // so SPA pushState from /catalog -> /lesson/<id>/step/<n> works without page reload (P1-B).
                if (senderOrigin !== STEPIK_ORIGIN || host !== STEPIK_HOST) return false;
                if (!tabUrl || tabUrl.origin !== STEPIK_ORIGIN || !STEPIK_LESSON_PATH_RE.test(tabUrl.pathname || '')) {
                    return false;
                }
                return true;
            },
            authorize(settings) {
                // Require affirmative privacyAccepted === true AND allowTechnicalDataCollection === true (P0-1)
                if (
                    settings?.onboarding?.privacyAccepted !== true ||
                    settings?.onboarding?.allowTechnicalDataCollection !== true ||
                    (settings?.platforms?.stepik?.enabled ?? settings?.stepik?.enabled ?? true) !== true ||
                    (settings?.stepik?.collectEnabled ?? true) !== true
                ) {
                    return { ok: false, status: 400, authError: false, code: 'disabled' };
                }
                return { ok: true };
            },
        },
    };
    function registerLmsV3WorkerPort(deps = {}) {
        const chrome = deps.chrome || root.chrome;
        const fetcher = deps.fetch || root.fetch.bind(root);
        const key = root.MoodushSettingsFacade?.STORAGE_KEY || 'paramExtPlatformSettingsV2';
        const configured =
            deps.trustedOrigin || root.ParamExtBuildConfig?.openeduApiBaseUrl || 'https://paramext.ruka.me';
        let trusted;
        try {
            trusted = new URL(configured).origin;
        } catch {
            // Invalid build configuration must not silently authorize another origin.
            trusted = null;
        }
        const activeConnections = new Set();
        const statsOrigins = new Set();

        function onStorageChanged(changes, area) {
            if (area !== 'local' || !changes?.[key]) return;
            const prev = changes[key].oldValue || {};
            const next = changes[key].newValue || {};
            const prevToken = String(prev?.backend?.openedu?.apiToken || '').trim();
            const nextToken = String(next?.backend?.openedu?.apiToken || '').trim();
            const prevRev = Number(prev?.meta?.connectionRevision || 0);
            const nextRev = Number(next?.meta?.connectionRevision || 0);
            const credentialReplaced = (prevToken && nextToken !== prevToken) || nextRev !== prevRev;

            if (credentialReplaced || next.moodle?.collectEnabled !== true ||
                next.platforms?.moodle?.enabled === false || next.moodle?.providerMode === 'syncshare') {
                statsOrigins.clear();
                const local = chrome.storage.local;
                local.getKeys?.().then(keys => local.remove(keys.filter(k => k.startsWith('moodush.pending.')))).catch(() => {});
            }
            for (const entry of activeConnections) {
                for (const req of entry.pending.values()) {
                    const policy = PLATFORM_POLICIES[req.platform];
                    if (
                        !nextToken ||
                        credentialReplaced ||
                        !policy ||
                        !policy.authorize(next, req.op, req.payload).ok
                    ) {
                        req.controller.abort();
                    }
                }
            }
        }
        chrome.storage?.onChanged?.addListener?.(onStorageChanged);

        function getTabById(tabId) {
            return new Promise((resolve) => {
                if (!chrome?.tabs || typeof chrome.tabs.get !== 'function' || !Number.isInteger(tabId)) {
                    resolve(null);
                    return;
                }
                try {
                    chrome.tabs.get(tabId, (tab) => {
                        if (chrome.runtime?.lastError) {
                            resolve(null);
                            return;
                        }
                        resolve(tab || null);
                    });
                } catch {
                    resolve(null);
                }
            });
        }

        async function handle({ op, payload }, senderInfo, signal) {
            const { host, senderOrigin, senderUrl, tabId, initialTabUrl } = senderInfo;
            const platform = payload?.scope?.platform;
            const policy = Object.prototype.hasOwnProperty.call(PLATFORM_POLICIES, platform)
                ? PLATFORM_POLICIES[platform]
                : null;
            if (!policy || !paths.has(op) || !policy.allowedOps.has(op) || payload?.scope?.siteHost !== host)
                return { ok: false, status: 400 };

            // Resolve live tab URL when chrome.tabs.get is available, falling back to sender.tab.url
            let effectiveTabUrl = initialTabUrl;
            const liveTab = await getTabById(tabId);
            if (liveTab && typeof liveTab.url === 'string') {
                try {
                    effectiveTabUrl = new URL(liveTab.url);
                } catch {
                    return { ok: false, status: 403, authError: false };
                }
            }
            if (!policy.validateSender(host, senderOrigin, senderUrl, effectiveTabUrl))
                return { ok: false, status: 403, authError: false };

            if (op === 'quarantine' && platform === 'moodle' &&
                !/\/mod\/quiz\/review\.php$/.test(effectiveTabUrl?.pathname || senderUrl.pathname))
                return { ok: false, status: 400 };
            const settings = (await chrome.storage.local.get(key))[key];
            const authz = policy.authorize(settings, op, payload);
            if (!authz.ok) return authz;
            // Only the first-party credential pair. Never fall back to legacy Moodle or Stepik tokens.
            const backend = settings?.backend?.openedu;
            const token = backend?.apiToken?.trim();
            if (!token) return { ok: false, status: 401, authError: true };
            let base;
            try {
                base = new URL(backend.apiBaseUrl);
            } catch {
                return { ok: false, status: 403, authError: true };
            }
            if (
                base.protocol !== 'https:' ||
                (base.origin !== trusted && deps.allowCustomHttpsOrigin !== true) ||
                base.username ||
                base.password
            )
                return { ok: false, status: 403, authError: true };
            if (platform === 'moodle' && op === 'attempts' && payload.items?.some(item =>
                item.selectionOrigin === 'independent_submitted' || item.evidence?.every(e => e.verdict === 'unknown')) &&
                (!statsOrigins.has(base.origin) || settings?.moodle?.collectEnabled !== true ||
                    settings.moodle.providerMode === 'syncshare' ||
                    !/\/mod\/quiz\/(review|view)\.php$/.test(effectiveTabUrl?.pathname || senderUrl.pathname)))
                return { ok: false, status: 400 };
            const url = new URL('/api/v3/lms/' + paths.get(op), base);
            const init = {
                method: 'GET',
                headers: { Authorization: 'Bearer ' + token },
                signal,
                credentials: 'omit',
                redirect: 'error',
                referrerPolicy: 'no-referrer',
                cache: 'no-store',
            };
            // The unscoped public document exists even when this campus has no signed profile.
            const probe = op === 'rules' && payload.capabilitiesOnly === true;
            if (probe) {
                init.headers = {};
            } else if (op === 'rules') {
                if (
                    typeof payload.profileVersion !== 'string' ||
                    !/^[a-zA-Z0-9_.+-]{1,64}$/.test(payload.profileVersion)
                )
                    return { ok: false, status: 400 };
                const tag = payload.ifNoneMatch ?? payload.etag;
                if (tag != null) {
                    if (typeof tag !== 'string' || tag.length > 512 || /[\r\n]/.test(tag))
                        return { ok: false, status: 400 };
                    init.headers['If-None-Match'] = tag;
                }
                url.search = new URLSearchParams({
                    platform,
                    siteHost: host,
                    profileVersion: payload.profileVersion,
                });
            } else {
                if (Object.keys(payload).some((k) => !['scope', 'client', 'items'].includes(k)))
                    return { ok: false, status: 400 };
                init.method = 'POST';
                init.headers['Content-Type'] = 'application/json';
                init.body = JSON.stringify(payload);
            }
            if (!probe && root.MoodushSettingsFacade?.installHeaders)
                init.headers = await root.MoodushSettingsFacade.installHeaders(url.href, init.headers);
            signal.throwIfAborted();
            const response = await fetcher(url.href, init);
            const { status } = response;
            const supportsSelectionStats = platform === 'moodle' && (response.ok || status === 304) &&
                !!response.headers?.get?.('X-Moodush-Lms-Capabilities')?.split(/[,\s]+/).includes('selection-stats-v1');
            if (platform === 'moodle' && ['rules', 'query', 'attempts'].includes(op)) {
                if (supportsSelectionStats) statsOrigins.add(base.origin);
                else statsOrigins.delete(base.origin);
            }
            if (status === 401 || status === 403) return { ok: false, status, authError: true };
            if (status === 413) return { ok: false, status, splitRequired: true };
            if (status === 429 || status === 503) {
                const after = response.headers.get('Retry-After');
                const ms = /^\d+$/.test(after) ? Number(after) * 1000 : Date.parse(after) - Date.now();
                return { ok: false, status, retryAfterMs: Math.max(0, ms || 0) };
            }
            if (status === 422) {
                try {
                    return { ok: false, status, detail: (await response.json()).detail };
                } catch {
                    return { ok: false, status };
                }
            }
            if (op === 'rules' && (response.ok || status === 304)) {
                const etag =
                    response.headers.get('ETag') || (status === 304 ? init.headers['If-None-Match'] : null);
                return {
                    ok: true,
                    status,
                    etag,
                    supportsSelectionStats,
                    notModified: status === 304,
                    data: probe || status === 304 ? null : await response.json(),
                };
            }
            if (!response.ok) return { ok: false, status };
            return { ok: true, status, supportsSelectionStats, data: await response.json() };
        }

        function connect(port) {
            if (port.name !== 'moodush.lms.v3') return;
            const sender = port.sender;
            let url;
            try {
                url = new URL(sender?.url);
            } catch {
                return port.disconnect();
            }
            if (
                sender.id !== chrome.runtime.id ||
                !sender.tab ||
                !Number.isInteger(sender.tab.id) ||
                !/^https?:$/.test(url.protocol) ||
                (sender.origin && sender.origin !== url.origin) ||
                sender.frameId !== 0
            )
                return port.disconnect();
            let initialTabUrl = null;
            if (sender.tab.url !== undefined) {
                try {
                    initialTabUrl = new URL(sender.tab.url);
                } catch {
                    return port.disconnect();
                }
                if (initialTabUrl.origin !== url.origin) {
                    return port.disconnect();
                }
            }
            const senderOrigin = url.origin;
            const host = url.hostname.replace(/\.$/, '') + (url.port ? ':' + url.port : '');
            const senderInfo = {
                host,
                senderOrigin,
                senderUrl: url,
                tabId: sender.tab.id,
                initialTabUrl,
            };
            const pending = new Map();
            const connEntry = { pending };
            activeConnections.add(connEntry);
            port.onDisconnect.addListener(() => {
                activeConnections.delete(connEntry);
                for (const req of pending.values()) req.controller.abort();
                pending.clear();
            });
            port.onMessage.addListener(async (msg) => {
                const id = msg?.id;
                if (!Number.isSafeInteger(id)) return;
                if (msg.cancel === true) {
                    pending.get(id)?.controller.abort();
                    return;
                }
                if (pending.has(id)) return;
                const controller = new AbortController();
                pending.set(id, {
                    controller,
                    platform: msg?.payload?.scope?.platform,
                    op: msg?.op,
                    payload: msg?.payload,
                });
                const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? 15000);
                let result;
                try {
                    result = await handle(msg, senderInfo, controller.signal);
                } catch {
                    result = { ok: false, status: controller.signal.aborted ? 408 : 0 };
                } finally {
                    clearTimeout(timer);
                }
                if (pending.delete(id)) {
                    try {
                        port.postMessage({ id, ...result });
                    } catch {
                        /* The tab disconnected while the response was being delivered. */
                    }
                }
            });
        }
        chrome.runtime.onConnect.addListener(connect);
        return () => {
            chrome.runtime.onConnect.removeListener(connect);
            chrome.storage?.onChanged?.removeListener?.(onStorageChanged);
        };
    }
    const api = { registerLmsV3WorkerPort };
    if (typeof module !== 'undefined') module.exports = api;
    else root.MoodushLmsV3WorkerBridge = api;
})(globalThis);
