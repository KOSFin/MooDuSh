(function (root) {
    'use strict';
    const paths = new Map(
        Object.entries({
            query: 'query',
            attempts: 'attempts',
            unknown_tasks: 'unknown-tasks',
            apply_events: 'apply-events',
            rules: 'rules',
        }),
    );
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

        async function handle({ op, payload }, host, signal) {
            if (!paths.has(op) || payload?.scope?.siteHost !== host || payload.scope.platform !== 'moodle')
                return { ok: false, status: 400 };
            const settings = (await chrome.storage.local.get(key))[key];
            if (settings?.platforms?.moodle?.enabled === false || settings?.moodle?.enabled === false)
                return { ok: false, status: 400, authError: false, code: 'disabled' };
            // Only the first-party credential pair. Never fall back to the legacy Moodle origin.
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
            const policy = settings.moodle || {};
            if (
                (policy.collectEnabled === false &&
                    ['attempts', 'unknown_tasks', 'apply_events'].includes(op)) ||
                (policy.providerMode === 'syncshare' &&
                    (op !== 'attempts' ||
                        policy.collectEnabled !== true ||
                        !payload.items?.every((item) => item.stage === 'review')))
            )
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
            if (op === 'rules') {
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
                    platform: 'moodle',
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
            signal.throwIfAborted();
            const response = await fetcher(url.href, init);
            const { status } = response;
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
                    notModified: status === 304,
                    data: status === 304 ? null : await response.json(),
                };
            }
            if (!response.ok) return { ok: false, status };
            return { ok: true, status, data: await response.json() };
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
                !/^https?:$/.test(url.protocol) ||
                (sender.origin && sender.origin !== url.origin) ||
                sender.frameId !== 0
            )
                return port.disconnect();
            const host = url.hostname.replace(/\.$/, '') + (url.port ? ':' + url.port : '');
            const pending = new Map();
            port.onDisconnect.addListener(() => {
                for (const controller of pending.values()) controller.abort();
                pending.clear();
            });
            port.onMessage.addListener(async (msg) => {
                const id = msg?.id;
                if (!Number.isSafeInteger(id)) return;
                if (msg.cancel === true) {
                    pending.get(id)?.abort();
                    return;
                }
                if (pending.has(id)) return;
                const controller = new AbortController();
                pending.set(id, controller);
                const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? 15000);
                let result;
                try {
                    result = await handle(msg, host, controller.signal);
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
        return () => chrome.runtime.onConnect.removeListener(connect);
    }
    const api = { registerLmsV3WorkerPort };
    if (typeof module !== 'undefined') module.exports = api;
    else root.MoodushLmsV3WorkerBridge = api;
})(globalThis);
