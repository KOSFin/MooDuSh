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
    const PLATFORM_POLICIES = {
        moodle: {
            allowedOps: new Set(['query', 'attempts', 'quarantine', 'unknown_tasks', 'apply_events', 'rules']),
            validateSender(_host, senderOrigin, _senderUrl, tabUrl) {
                // Reject Moodle claims originating from Stepik.
                if (senderOrigin === STEPIK_ORIGIN) return false;
                if (tabUrl && tabUrl.origin !== senderOrigin) return false;
                return true;
            },
            authorize(settings, op) {
                if (settings?.platforms?.moodle?.enabled !== true || settings?.moodle?.enabled === false) {
                    return { ok: false, status: 400, authError: false, code: 'disabled' };
                }
                // SyncShare owns hints only. Passive collection still uses the first-party backend.
                if (settings.moodle?.providerMode === 'syncshare' && op === 'query') {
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
                if (settings?.platforms?.stepik?.enabled !== true || settings?.stepik?.enabled === false) {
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

        const OUTBOX = 'moodush.v3.lms.outbox';
        const MAX_BATCHES = 50;
        const OUTBOX_TTL = 24 * 60 * 60 * 1000;
        const STATS = 'moodush.v3.lms.statsOrigins';
        const local = chrome.storage.local;
        const session = chrome.storage.session;
        const delivering = new Map();
        let generation = 0;
        let tail = Promise.resolve();
        const restored = session?.get(STATS).then(data => {
            if (!generation) for (const origin of data[STATS] || []) statsOrigins.add(origin);
        }).catch(() => {});

        let alarmAt = 0;
        async function schedule(queue) {
            if (!queue.length) {
                alarmAt = 0;
                await chrome.alarms?.clear?.(OUTBOX);
                return;
            }
            const when = Math.max(Date.now() + 30000, Math.min(...queue.map(job => Math.min(job.after, job.expiresAt))));
            if (alarmAt > Date.now() && alarmAt <= when) return;
            await chrome.alarms?.create(OUTBOX, { when });
            alarmAt = when;
        }

        // Serialize read-modify-write only. Network waits must never delay another tab's enqueue.
        function updateQueue(change) {
            const task = tail.then(async () => {
                const now = Date.now();
                const stored = (await local.get(OUTBOX))[OUTBOX] || [];
                // Older workers persisted only the next retry time. Migrate once.
                for (const job of stored) job.expiresAt ??= now + OUTBOX_TTL;
                const queue = stored.filter(job => job.expiresAt > now).slice(0, MAX_BATCHES);
                const result = change(queue);
                if (queue.length) await local.set({ [OUTBOX]: queue });
                else await local.remove(OUTBOX);
                await schedule(queue);
                return result;
            });
            tail = task.catch(() => {});
            return task;
        }

        function invalidate(platform) {
            if (!platform || platform === 'moodle') {
                generation++;
                statsOrigins.clear();
                session?.remove(STATS).catch(() => {});
                clearPending();
            }
            for (const entry of delivering.values())
                if (!platform || entry.platform === platform) entry.controller.abort();
            updateQueue(queue => {
                for (let i = queue.length - 1; i >= 0; i--)
                    if (!platform || queue[i].payload.scope.platform === platform) queue.splice(i, 1);
            }).catch(() => {});
        }

        async function enqueue(payload, settings, base) {
            const job = {
                id: crypto.randomUUID(), payload, origin: base.origin,
                revision: settings.meta?.connectionRevision || 0, after: Date.now(), failures: 0,
                expiresAt: Date.now() + OUTBOX_TTL,
            };
            const serialized = JSON.stringify(payload);
            const existing = await updateQueue(queue => {
                const duplicate = queue.find(row => row.origin === job.origin && row.revision === job.revision &&
                    JSON.stringify(row.payload) === serialized);
                if (duplicate) return duplicate;
                // Never evict an acknowledged batch to make room for a new one.
                if (queue.length >= MAX_BATCHES) return null;
                queue.push(job);
                return job;
            });
            if (!existing) return { ok: false, status: 503 };
            if (existing.after > Date.now()) return queued(payload.items);
            return deliver(existing);
        }

        async function deliver(job) {
            if (delivering.has(job.id)) return delivering.get(job.id).promise;
            const platform = job.payload.scope.platform;
            const controller = new AbortController();
            const promise = processJob(job, controller).finally(() => delivering.delete(job.id));
            delivering.set(job.id, { controller, platform, promise });
            return promise;
        }

        function queued(items) {
            return { ok: true, status: 202, data: { results: items.map(({ ref }) => ({ ref, status: 'queued' })) } };
        }

        async function processJob(job, controller) {
            const { payload, revision, origin } = job;
            const { platform, siteHost } = payload.scope;
            const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? 15000);
            const retry = [];
            let retryAfter = 0;
            async function send(items) {
                const data = await local.get([key, 'moodushConsentV1', OUTBOX]);
                const settings = data[key], backend = settings?.backend?.openedu;
                let backendOrigin;
                try { backendOrigin = new URL(backend?.apiBaseUrl).origin; }
                catch { return { ok: false, status: 400 }; }
                if (job.expiresAt <= Date.now() || !data[OUTBOX]?.some(row => row.id === job.id) ||
                    data.moodushConsentV1?.accepted !== true || !backend?.apiToken?.trim() ||
                    (settings.meta?.connectionRevision || 0) !== revision ||
                    backendOrigin !== origin ||
                    !origin.startsWith('https://') || (origin !== trusted && deps.allowCustomHttpsOrigin !== true) ||
                    !PLATFORM_POLICIES[platform].authorize(settings, 'attempts', payload).ok)
                    return { ok: false, status: 400 };
                let response;
                try {
                    response = await transmit('attempts', { ...payload, items }, platform, siteHost,
                        new URL(origin), backend.apiToken.trim(), controller.signal);
                } catch {
                    response = { ok: false, status: 0 };
                }
                const { status, data: body } = response;
                if (status === 422 || status === 413) {
                    // A schema error can reject a whole batch. Isolate bad rows by bisection.
                    if (items.length > 1) {
                        const mid = Math.floor(items.length / 2);
                        const left = await send(items.slice(0, mid));
                        const right = await send(items.slice(mid));
                        if (!left.ok || !right.ok) return !left.ok ? left : right;
                        return { ...right, data: { results: [...left.data.results, ...right.data.results] } };
                    }
                    return { ok: true, status: 200, data: { results: items.map(({ ref }) =>
                        ({ ref, status: status === 413 ? 'oversized' : 'invalid' })) } };
                }
                if (!status || status === 408 || status === 429 || status >= 500) {
                    retry.push(...items);
                    retryAfter = Math.max(retryAfter, response.retryAfterMs || 0);
                    return queued(items);
                }
                if (response.ok) {
                    // The worker owns these retries. Keep adapters from resubmitting busy rows.
                    items.forEach((item, i) => {
                        const result = body?.results?.[i];
                        if (!result || result.ref !== item.ref || result.status === 'busy') {
                            retry.push(item);
                            if (result?.status === 'busy') result.status = 'queued';
                        }
                    });
                }
                return response;
            }
            try {
                const response = await send(payload.items);
                await updateQueue(queue => {
                    const index = queue.findIndex(row => row.id === job.id);
                    if (index < 0) return; // Revoked or disconnected while awaiting the server.
                    if (!retry.length) queue.splice(index, 1);
                    else queue[index] = { ...job, payload: { ...payload, items: retry }, failures: job.failures + 1,
                        after: Date.now() + Math.max(retryAfter, Math.min(3600000, 30000 * 2 ** job.failures)) };
                });
                return response;
            } finally { clearTimeout(timer); }
        }

        async function resume() {
            await restored;
            if (!(await local.get(OUTBOX))[OUTBOX]?.length) return;
            const jobs = await updateQueue(queue => queue);
            for (const job of jobs) if (job.after <= Date.now()) await deliver(job);
        }
        const alarm = event => {
            if (event.name !== OUTBOX) return;
            alarmAt = 0;
            void resume().catch(() => {});
        };
        chrome.alarms?.onAlarm?.addListener(alarm);
        void resume().catch(() => {});

        function clearPending() {
            local.get(null).then(data => local.remove(Object.keys(data).filter(k => k.startsWith('moodush.pending.')))).catch(() => {});
        }

        function onStorageChanged(changes, area) {
            if (area !== 'local') return;
            if (changes.moodushConsentV1 && changes.moodushConsentV1.newValue?.accepted !== true) {
                invalidate();
                for (const entry of activeConnections)
                    for (const req of entry.pending.values()) req.controller.abort();
            }
            if (!changes?.[key]) return;
            const prev = changes[key].oldValue || {};
            const next = changes[key].newValue || {};
            const prevToken = String(prev?.backend?.openedu?.apiToken || '').trim();
            const nextToken = String(next?.backend?.openedu?.apiToken || '').trim();
            const prevRev = Number(prev?.meta?.connectionRevision || 0);
            const nextRev = Number(next?.meta?.connectionRevision || 0);
            const credentialReplaced = (prevToken && nextToken !== prevToken) || nextRev !== prevRev ||
                (prev.backend?.openedu?.apiBaseUrl && prev.backend.openedu.apiBaseUrl !== next.backend?.openedu?.apiBaseUrl);

            if (credentialReplaced) invalidate();
            else for (const platform of ['moodle', 'stepik']) {
                const enabled = s => s.platforms?.[platform]?.enabled === true && s[platform]?.enabled !== false;
                if (enabled(prev) && !enabled(next)) invalidate(platform);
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
            const data = await chrome.storage.local.get([key, 'moodushConsentV1']);
            if (data.moodushConsentV1?.accepted !== true) return { ok: false, status: 400, code: 'disabled' };
            const settings = data[key];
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
            await restored;
            if (platform === 'moodle' && op === 'attempts' && payload.items?.some(item =>
                item.selectionOrigin === 'independent_submitted' || item.evidence?.every(e => e.verdict === 'unknown')) &&
                (!statsOrigins.has(base.origin) ||
                    !/\/mod\/quiz\/(review|view)\.php$/.test(effectiveTabUrl?.pathname || senderUrl.pathname)))
                return { ok: false, status: 400 };
            if (op === 'attempts') {
                if (!Array.isArray(payload.items) || Object.keys(payload).some(k => !['scope','client','items'].includes(k)))
                    return { ok: false, status: 400 };
                if (payload.items.length) return enqueue(payload, settings, base);
            }
            return transmit(op, payload, platform, host, base, token, signal);
        }

        async function transmit(op, payload, platform, host, base, token, signal) {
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
            signal.throwIfAborted();
            const { status } = response;
            const supportsSelectionStats = platform === 'moodle' && (response.ok || status === 304) &&
                !!response.headers?.get?.('X-Moodush-Lms-Capabilities')?.split(/[,\s]+/).includes('selection-stats-v1');
            if ((response.ok || status === 304) && platform === 'moodle' && ['rules', 'query', 'attempts'].includes(op)) {
                if (supportsSelectionStats) statsOrigins.add(base.origin);
                else statsOrigins.delete(base.origin);
                await session?.set({ [STATS]: [...statsOrigins] }).catch(() => {});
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
                for (const req of pending.values()) if (req.op !== 'attempts') req.controller.abort();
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
            chrome.alarms?.onAlarm?.removeListener?.(alarm);
            chrome.storage?.onChanged?.removeListener?.(onStorageChanged);
        };
    }
    const api = { registerLmsV3WorkerPort };
    if (typeof module !== 'undefined') module.exports = api;
    else root.MoodushLmsV3WorkerBridge = api;
})(globalThis);
