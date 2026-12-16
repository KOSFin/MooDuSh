(function (global) {
    const MAX_QUEUE_SIZE = 20;
    const RECOVERY_FLAG_KEY = '__moodush_context_recovery_ts';
    const AUTH_BLOCK_MS = 120000;
    const ERROR_BLOCK_MS = 15000;
    const queue = [];
    let handlersInstalled = false;
    let activeHandlerScope = 'bootstrap';
    let flushInFlight = false;
    let blockedUntil = 0;
    let rejectedToken = null;
    let cachedSettings = null;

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
            const last = Number(sessionStorage.getItem(RECOVERY_FLAG_KEY) || '0');
            if (Number.isFinite(last) && now - last < 10000) {
                return;
            }

            sessionStorage.setItem(RECOVERY_FLAG_KEY, String(now));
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
        if (platforms && typeof platforms === 'object') {
            if (platform === 'openedu') {
                return platforms.openedu?.enabled !== false;
            }
            if (platform === 'moodle') {
                return platforms.moodle?.enabled !== false;
            }
            // For 'unknown' (e.g. bootstrap before platform scope is attached), allow only if
            // at least one platform is enabled.
            const openeduOn = platforms.openedu?.enabled !== false;
            const moodleOn = platforms.moodle?.enabled !== false;
            return openeduOn || moodleOn;
        }
        return true;
    }

    function pickBackendConfig(settings, platform) {
        const backendPlatform = platform === 'moodle' ? 'moodle' : 'openedu';

        if (global.ParamExtSettings && typeof global.ParamExtSettings.getBackendByPlatform === 'function') {
            return global.ParamExtSettings.getBackendByPlatform(settings, backendPlatform);
        }

        const backend = settings?.backend || {};
        if (backend.moodle || backend.openedu) {
            return backendPlatform === 'moodle' ? (backend.moodle || {}) : (backend.openedu || {});
        }

        return backend;
    }

    function getClientMeta(scope) {
        const buildConfig = global.ParamExtBuildConfig || {};
        let clientId = '';
        try {
            clientId = localStorage.getItem('paramExtClientId') || '';
            if (!clientId) {
                clientId = 'client_' + Math.random().toString(36).slice(2) + Date.now().toString(36);
                localStorage.setItem('paramExtClientId', clientId);
            }
        } catch (_) {
            clientId = 'client_ephemeral';
        }
        return {
            platform: getPlatformFromScope(scope),
            extensionVersion: safeGetExtensionVersion(),
            buildId: String(buildConfig.buildId || 'local-dev'),
            parserVersion: String(buildConfig.parserVersion || 'openedu-parser-v2'),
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
            url: location.href,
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
                            headers: buildHeaders(token),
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
            system: buildSystemInfo(effectiveScope),
            client: getClientMeta(effectiveScope),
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

            push('error', {
                message: event.message,
                source: event.filename,
                line: event.lineno,
                column: event.colno,
                stack: event.error && event.error.stack ? String(event.error.stack) : ''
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

            push('unhandledrejection', {
                message: typeof reason === 'string' ? reason : (reason && reason.message ? String(reason.message) : 'unknown rejection'),
                stack: reason && reason.stack ? String(reason.stack) : ''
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
        installGlobalHandlers('bootstrap');
    }

    global.ParamExtTelemetry = {
        push,
        installGlobalHandlers,
        resetConnection,
        isTelemetryAllowed
    };
})(globalThis);
