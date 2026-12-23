(function (global) {
    const MAX_QUEUE_SIZE = 20;
    let recoveryAt = 0, clientId = '';
    const AUTH_BLOCK_MS = 120000;
    const ERROR_BLOCK_MS = 15000;
    const MOODLE_PARSER_VERSION = 'moodle-parser-v2.1.0';
    const EXTENSION_URL_SCHEME_RE = /^(?:chrome-extension|moz-extension|safari-web-extension|ms-browser-extension):\/\//i;
    const EXTERNAL_HTTP_URL_RE = /^https?:\/\//i;
    const FRAME_URL_SCAN_RE = /(?:blob:)?(?:https?|chrome-extension|moz-extension|safari-web-extension|ms-browser-extension|file|resource):\/\/[^\s)'",]+/gi;
    const GECKO_FRAME_RE = /^(?:(?!:\/\/)[^@])*@((?:blob:)?(?:https?|chrome-extension|moz-extension|safari-web-extension|ms-browser-extension|file|resource):\/\/[^\s]+)$/i;
    const queue = [];
    let handlersInstalled = false;
    let activeHandlerScope = 'bootstrap';
    let flushInFlight = false;
    let blockedUntil = 0;
    let rejectedToken = null;
    let cachedSettings = null;

    function safeGetExtensionUrlPrefix() {
        try {
            if (typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.getURL === 'function') {
                const base = String(chrome.runtime.getURL('') || '').trim();
                if (base) {
                    return base.endsWith('/') ? base : (base + '/');
                }
            }
        } catch (_) {
            // Unavailable in minimal test environments or invalidated context.
        }
        return '';
    }

    function normalizeFrameUrl(raw) {
        const value = String(raw || '').trim();
        if (!value) {
            return '';
        }
        return value.replace(/[),;]+$/, '').replace(/:\d+(?::\d+)?$/, '');
    }

    function extractErrorLocationUrls(stack, filename) {
        const urls = [];
        const add = (candidate) => {
            const normalized = normalizeFrameUrl(candidate);
            if (normalized) {
                urls.push(normalized);
            }
        };

        if (typeof filename === 'string' && filename.trim()) {
            add(filename);
        }

        if (typeof stack === 'string' && stack.trim()) {
            const lines = stack.split(/\r?\n/);
            for (const rawLine of lines) {
                const line = rawLine.trim();
                if (!line) {
                    continue;
                }
                if (/^at\s+/i.test(line)) {
                    FRAME_URL_SCAN_RE.lastIndex = 0;
                    let match;
                    while ((match = FRAME_URL_SCAN_RE.exec(line)) !== null) {
                        add(match[0]);
                    }
                    continue;
                }
                const geckoMatch = line.match(GECKO_FRAME_RE);
                if (geckoMatch && geckoMatch[1]) {
                    add(geckoMatch[1]);
                }
            }
        }

        return urls;
    }

    function isOwnExtensionUrl(url, extensionPrefix) {
        const value = String(url || '');
        if (!value) {
            return false;
        }
        if (extensionPrefix) {
            return value.toLowerCase().startsWith(extensionPrefix.toLowerCase());
        }
        return EXTENSION_URL_SCHEME_RE.test(value);
    }

    function isStrictlyPageOnlyError(stack, filename) {
        const urls = extractErrorLocationUrls(stack, filename);
        if (urls.length === 0) {
            return false;
        }
        const extensionPrefix = safeGetExtensionUrlPrefix();
        if (urls.some((url) => isOwnExtensionUrl(url, extensionPrefix))) {
            return false;
        }
        return urls.some((url) => EXTERNAL_HTTP_URL_RE.test(url));
    }

    function inferInitialScopeFromLocation(loc) {
        try {
            const target = loc || (typeof location !== 'undefined' ? location : null);
            if (!target) {
                return 'bootstrap';
            }
            const hostname = String(target.hostname || '').toLowerCase().replace(/\.$/, '');
            if (/(^|\.)openedu\.ru$/i.test(hostname)) {
                return 'openedu-content';
            }
            const pathname = String(target.pathname || '');
            if (/\/mod\/quiz\/(?:attempt|review)\.php$/i.test(pathname)) {
                return 'moodle-content';
            }
        } catch (_) {
            // Fall back to bootstrap when location cannot be inspected.
        }
        return 'bootstrap';
    }

    function safeGetExtensionVersion() {
        try {
            if (!chrome || !chrome.runtime || typeof chrome.runtime.getManifest !== 'function') {
                return 'unknown';
            }
            return chrome.runtime.getManifest().version || 'unknown';
        } catch (_) {
            return 'invalidated';
        }
    }

    function getEventMessage(value) {
        if (!value) {
            return '';
        }
        if (typeof value === 'string') {
            return value;
        }
        if (value instanceof Error && value.message) {
            return String(value.message);
        }
        if (typeof value.message === 'string') {
            return value.message;
        }
        return '';
    }

    function isExtensionContextInvalidated(value) {
        const message = getEventMessage(value).toLowerCase();
        return message.includes('extension context invalidated');
    }

    function recoverInvalidContext(scope, source) {
        try {
            if (window !== window.top) {
                return;
            }

            const now = Date.now();
            const last = recoveryAt;
            if (Number.isFinite(last) && now - last < 10000) {
                return;
            }

            recoveryAt = now;
            setTimeout(() => {
                location.reload();
            }, 150);
        } catch (_) {
            // Keep recovery best-effort only.
        }

        try {
            console.warn('[MooDuSh] Extension context invalidated, reloading tab...', {
                scope,
                source
            });
        } catch (_) {
            // Ignore console failures.
        }
    }

    async function getSettingsSafe() {
        try {
            if (!global.ParamExtSettings || typeof global.ParamExtSettings.getSettings !== 'function') {
                return null;
            }
            const loaded = await global.ParamExtSettings.getSettings();
            cachedSettings = loaded || null;
            return cachedSettings;
        } catch (_) {
            return null;
        }
    }

    function normalizeBaseUrl(raw) {
        if (!raw || typeof raw !== 'string') {
            return '';
        }
        return raw.trim().replace(/\/$/, '');
    }

    function buildHeaders(token) {
        const headers = {
            'Content-Type': 'application/json'
        };

        if (token && token.length > 0) {
            headers.Authorization = 'Bearer ' + token;
            headers['X-API-Token'] = token;
        }

        return headers;
    }

    function getPlatformFromScope(scope) {
        if (typeof scope === 'string') {
            const lower = scope.toLowerCase();
            if (lower.includes('moodle')) {
                return 'moodle';
            }
            if (lower.includes('openedu')) {
                return 'openedu';
            }
        }
        return 'unknown';
    }

    function isTelemetryAllowed(settings, platform) {
        if (!settings || typeof settings !== 'object') {
            return true;
        }
        if (settings.onboarding && settings.onboarding.allowTechnicalDataCollection === false) {
            return false;
        }
        const platforms = settings.platforms;
        const moodleDisabledInSection = settings.moodle && settings.moodle.enabled === false;
        const openeduOn = !platforms || typeof platforms !== 'object'
            ? true
            : platforms.openedu?.enabled !== false;
        const moodleOn = (!platforms || typeof platforms !== 'object'
            ? true
            : platforms.moodle?.enabled !== false) && !moodleDisabledInSection;

        if (platform === 'openedu') {
            return openeduOn;
        }
        if (platform === 'moodle') {
            return moodleOn;
        }
        // For 'unknown' (e.g. bootstrap before platform scope is attached), allow only if
        // at least one platform is enabled.
        return openeduOn || moodleOn;
    }

    function isSyncShareBaseUrl(url) {
        const raw = normalizeBaseUrl(url);
        if (!raw) {
            return false;
        }
        try {
            const host = new URL(raw).hostname.toLowerCase().replace(/\.$/, '');
            return host === 'syncshare.naloaty.me' || host.endsWith('.syncshare.naloaty.me');
        } catch (_) {
            return /syncshare\.naloaty\.me/i.test(raw);
        }
    }

    function pickBackendConfig(settings) {
        // MooDuSh client logs (/v2/logs/client) always use the configured MooDuSh/paramext
        // backend (backend.openedu), never the legacy SyncShare backend (backend.moodle).
        let config = null;
        if (global.ParamExtSettings && typeof global.ParamExtSettings.getBackendByPlatform === 'function') {
            config = global.ParamExtSettings.getBackendByPlatform(settings, 'openedu');
        } else {
            const backend = settings?.backend || {};
            if (backend.moodle || backend.openedu) {
                config = backend.openedu || {};
            } else {
                config = backend;
            }
        }
        if (!config || isSyncShareBaseUrl(config.apiBaseUrl)) {
            return {};
        }
        return config;
    }

    function getParserVersionForPlatform(platform, buildConfig) {
        if (platform === 'moodle') {
            const moodleVersion = global.MoodushMoodleV2Parser?.TELEMETRY_PARSER_VERSION
                || buildConfig?.moodleParserVersion
                || MOODLE_PARSER_VERSION;
            return String(moodleVersion);
        }
        return String(buildConfig?.parserVersion || 'openedu-parser-v2');
    }

    function getClientMeta(scope) {
        const buildConfig = global.ParamExtBuildConfig || {};
        const platform = getPlatformFromScope(scope);
        clientId ||= 'client_' + Math.random().toString(36).slice(2) + Date.now().toString(36);
        return {
            platform,
            extensionVersion: safeGetExtensionVersion(),
            buildId: String(buildConfig.buildId || 'local-dev'),
            parserVersion: getParserVersionForPlatform(platform, buildConfig),
            clientId,
            sessionId: String(Date.now()),
            channel: String(buildConfig.buildChannel || 'local')
        };
    }

    function buildSystemInfo(scope) {
        return {
            scope,
            extensionVersion: safeGetExtensionVersion(),
            userAgent: navigator.userAgent,
            language: navigator.language,
            platform: navigator.platform,
            url: location.origin + location.pathname,
            timestamp: new Date().toISOString()
        };
    }

    async function requestViaBackground(request) {
        return await new Promise((resolve) => {
            try {
                if (!chrome || !chrome.runtime || typeof chrome.runtime.sendMessage !== 'function') {
                    resolve(null);
                    return;
                }
            } catch (_) {
                resolve(null);
                return;
            }

            chrome.runtime.sendMessage({
                type: 'PARAMEXT_HTTP',
                request
            }, (response) => {
                const lastError = chrome.runtime.lastError;
                if (lastError) {
                    resolve(null);
                    return;
                }
                resolve(response || null);
            });
        });
    }

    function pruneDisallowedFromQueue(settings) {
        for (let i = queue.length - 1; i >= 0; i -= 1) {
            const entry = queue[i];
            const platform = entry?.client?.platform || getPlatformFromScope(entry?.system?.scope);
            if (!isTelemetryAllowed(settings, platform)) {
                queue.splice(i, 1);
            }
        }
    }

    async function flushQueue() {
        if (queue.length === 0) {
            return;
        }

        if (flushInFlight) {
            return;
        }

        if (blockedUntil > Date.now() && rejectedToken === null) {
            return;
        }

        flushInFlight = true;

        try {
            if (!await global.ParamExtSettings?.hasConsent?.()) {
                queue.length = 0;
                return;
            }
            const settings = await getSettingsSafe();
            if (!settings) {
                return;
            }

            pruneDisallowedFromQueue(settings);
            if (queue.length === 0) {
                return;
            }

            while (queue.length > 0) {
                const packet = queue[0];
                if (!packet) {
                    queue.shift();
                    continue;
                }

                const packetPlatform = packet?.client?.platform || getPlatformFromScope(packet?.system?.scope);
                if (!isTelemetryAllowed(settings, packetPlatform)) {
                    queue.shift();
                    continue;
                }

                const backendConfig = pickBackendConfig(settings, packetPlatform);
                const baseUrl = normalizeBaseUrl(backendConfig?.apiBaseUrl);
                if (!baseUrl) {
                    queue.shift();
                    continue;
                }

                const token = backendConfig?.apiToken || '';
                if (!token) {
                    queue.shift();
                    continue;
                }
                if (token === rejectedToken) {
                    queue.shift();
                    continue;
                }
                if (rejectedToken !== null) {
                    rejectedToken = null;
                    blockedUntil = 0;
                }
                const timeoutMs = Number(backendConfig?.requestTimeoutMs || 4000);

                const controller = new AbortController();
                const timer = setTimeout(() => controller.abort(), timeoutMs);

                let delivered = false;

                try {
                    const bgResponse = await requestViaBackground({
                        url: baseUrl + '/v2/logs/client',
                        method: 'POST',
                        headers: buildHeaders(token),
                        body: JSON.stringify(packet),
                        timeoutMs
                    });

                    if (bgResponse) {
                        if (bgResponse.ok) {
                            delivered = true;
                        } else {
                            const status = Number(bgResponse.status || 0);
                            if (status === 401 || status === 403) {
                                rejectedToken = token;
                                blockedUntil = Date.now() + AUTH_BLOCK_MS;
                                queue.shift();
                                break;
                            }

                            blockedUntil = Date.now() + ERROR_BLOCK_MS;
                            break;
                        }
                    } else {
                        const response = await fetch(baseUrl + '/v2/logs/client', {
                            method: 'POST',
                            headers: globalThis.MoodushSettingsFacade?.installHeaders
                                ? await globalThis.MoodushSettingsFacade.installHeaders(baseUrl, buildHeaders(token))
                                : buildHeaders(token),
                            redirect: 'error',
                            credentials: 'omit',
                            referrerPolicy: 'no-referrer',
                            body: JSON.stringify(packet),
                            signal: controller.signal
                        });

                        if (response.ok) {
                            delivered = true;
                        } else {
                            if (response.status === 401 || response.status === 403) {
                                rejectedToken = token;
                                blockedUntil = Date.now() + AUTH_BLOCK_MS;
                                queue.shift();
                                break;
                            }

                            blockedUntil = Date.now() + ERROR_BLOCK_MS;
                            break;
                        }
                    }
                } catch (_) {
                    blockedUntil = Date.now() + ERROR_BLOCK_MS;
                    break;
                } finally {
                    clearTimeout(timer);
                }

                if (delivered) {
                    queue.shift();
                }
            }
        } finally {
            flushInFlight = false;
        }
    }

    function push(kind, payload, scope) {
        const effectiveScope = scope || activeHandlerScope || 'global';
        const platform = getPlatformFromScope(effectiveScope);
        if (cachedSettings && !isTelemetryAllowed(cachedSettings, platform)) {
            return false;
        }

        const kindText = String(kind || '').toLowerCase();
        const packet = {
            kind,
            payload,
            // Empty-review diagnostics must never include location.href or persistent client IDs.
            system: kind === 'review_collect_empty' ? { scope: effectiveScope } : buildSystemInfo(effectiveScope),
            client: kind === 'review_collect_empty'
                ? { ...getClientMeta(effectiveScope), clientId: 'anonymous', sessionId: '' }
                : getClientMeta(effectiveScope),
            severity: kindText.includes('warning')
                ? 'warning'
                : ((kindText.includes('error') || kindText.includes('rejection') || kindText.includes('exception'))
                    ? 'error'
                    : 'info')
        };

        queue.push(packet);
        if (queue.length > MAX_QUEUE_SIZE) {
            queue.splice(0, queue.length - MAX_QUEUE_SIZE);
        }

        flushQueue();
        return true;
    }

    function resetConnection() {
        recoveryAt = 0;
        clientId = '';
        queue.length = 0;
        rejectedToken = null;
        blockedUntil = 0;
    }

    function installGlobalHandlers(scope) {
        const finalScope = scope || 'global';
        activeHandlerScope = finalScope;
        if (handlersInstalled) {
            return;
        }
        handlersInstalled = true;

        window.addEventListener('error', (event) => {
            const currentScope = activeHandlerScope;
            const errMessage = getEventMessage(event && event.error) || getEventMessage(event && event.message);
            if (isExtensionContextInvalidated(errMessage)) {
                if (typeof event.preventDefault === 'function') {
                    event.preventDefault();
                }
                recoverInvalidContext(currentScope, 'error');
                return;
            }

            const stack = event.error && event.error.stack ? String(event.error.stack) : '';
            if (errMessage.trim() === 'Script error.' && !stack.trim() && !event.filename &&
                !event.lineno && !event.colno) return;
            if (isStrictlyPageOnlyError(stack, event.filename)) {
                return;
            }

            push('error', {
                message: event.message,
                source: event.filename,
                line: event.lineno,
                column: event.colno,
                stack
            }, currentScope);
        });

        window.addEventListener('unhandledrejection', (event) => {
            const currentScope = activeHandlerScope;
            const reason = event.reason;
            if (isExtensionContextInvalidated(reason)) {
                if (typeof event.preventDefault === 'function') {
                    event.preventDefault();
                }
                recoverInvalidContext(currentScope, 'unhandledrejection');
                return;
            }

            const stack = reason && reason.stack ? String(reason.stack) : '';
            if (isStrictlyPageOnlyError(stack, '')) {
                return;
            }

            push('unhandledrejection', {
                message: typeof reason === 'string' ? reason : (reason && reason.message ? String(reason.message) : 'unknown rejection'),
                stack
            }, currentScope);
        });
    }

    try {
        if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged && typeof chrome.storage.onChanged.addListener === 'function') {
            chrome.storage.onChanged.addListener((changes, areaName) => {
                if (areaName !== 'local') {
                    return;
                }
                const key = global.ParamExtSettings?.STORAGE_KEY || 'paramExtPlatformSettingsV2';
                if (!changes || !Object.prototype.hasOwnProperty.call(changes, key)) {
                    return;
                }
                const nextRaw = changes[key]?.newValue;
                if (!nextRaw?.backend?.openedu?.apiToken) {
                    clientId = '';
                    recoveryAt = 0;
                }
                cachedSettings = (global.ParamExtSettings && typeof global.ParamExtSettings.normalizeSettings === 'function')
                    ? global.ParamExtSettings.normalizeSettings(nextRaw)
                    : (nextRaw || null);
                if (cachedSettings) {
                    pruneDisallowedFromQueue(cachedSettings);
                }
            });
        }
    } catch (_) {
        // Ignore storage listener errors in minimal test contexts.
    }

    if (typeof window !== 'undefined') {
        const scope = inferInitialScopeFromLocation(global.location);
        if (scope !== 'bootstrap') installGlobalHandlers(scope);
    }

    global.ParamExtTelemetry = {
        push,
        installGlobalHandlers,
        resetConnection,
        isTelemetryAllowed,
        extractErrorLocationUrls,
        isStrictlyPageOnlyError,
        inferInitialScopeFromLocation,
        getActiveScope: () => activeHandlerScope
    };
})(globalThis);
