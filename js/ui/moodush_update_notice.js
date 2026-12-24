/**
 * MooDuSh Update Notice Helper
 *
 * Stealth / exam-safe update checker with 6h cache, strict HTTPS URL sanitization,
 * per-version dismissal, and completely silent offline/error handling.
 * Zero runtime dependencies; UMD compatible (browser global + CommonJS for tests).
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.MoodushUpdateNotice = factory();
    }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof self !== 'undefined' ? self : this), function () {
    'use strict';

    const CACHE_STORAGE_KEY = 'moodush_update_check_cache_v1';
    const DISMISSED_STORAGE_KEY = 'moodush_dismissed_update_version';
    const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
    const DEFAULT_TIMEOUT_MS = 4000;

    function normalizeVersionString(raw) {
        if (typeof raw !== 'string' && typeof raw !== 'number') {
            return '';
        }
        return String(raw).trim().replace(/^v/i, '');
    }

    function parseVersion(raw) {
        const cleaned = normalizeVersionString(raw);
        if (!cleaned) {
            return null;
        }
        const match = cleaned.match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/);
        if (!match) {
            return null;
        }
        const core = [];
        for (let i = 1; i <= 4; i += 1) {
            if (match[i] !== undefined) {
                const num = Number(match[i]);
                if (!Number.isSafeInteger(num) || num < 0) {
                    return null;
                }
                core.push(num);
            }
        }
        if (core.length === 0) {
            return null;
        }
        return {
            core,
            prerelease: match[5] ? match[5].split('.') : null
        };
    }

    /**
     * Safe semver comparator. Returns 1 if a > b, -1 if a < b, 0 if equal or either input is invalid.
     */
    function compareVersions(a, b) {
        const pa = parseVersion(a);
        const pb = parseVersion(b);
        if (!pa || !pb) {
            return 0;
        }
        const len = Math.max(pa.core.length, pb.core.length);
        for (let i = 0; i < len; i += 1) {
            const va = i < pa.core.length ? pa.core[i] : 0;
            const vb = i < pb.core.length ? pb.core[i] : 0;
            if (va > vb) {
                return 1;
            }
            if (va < vb) {
                return -1;
            }
        }
        if (!pa.prerelease && !pb.prerelease) {
            return 0;
        }
        if (!pa.prerelease && pb.prerelease) {
            return 1;
        }
        if (pa.prerelease && !pb.prerelease) {
            return -1;
        }
        const preLen = Math.max(pa.prerelease.length, pb.prerelease.length);
        for (let i = 0; i < preLen; i += 1) {
            if (i >= pa.prerelease.length) {
                return -1;
            }
            if (i >= pb.prerelease.length) {
                return 1;
            }
            const segA = pa.prerelease[i];
            const segB = pb.prerelease[i];
            const numA = /^\d+$/.test(segA) ? Number(segA) : null;
            const numB = /^\d+$/.test(segB) ? Number(segB) : null;
            if (numA !== null && numB !== null) {
                if (numA > numB) return 1;
                if (numA < numB) return -1;
            } else if (numA !== null && numB === null) {
                return -1;
            } else if (numA === null && numB !== null) {
                return 1;
            } else if (segA !== segB) {
                return segA > segB ? 1 : -1;
            }
        }
        return 0;
    }

    /**
     * Strictly allows safe https: URLs pointing to the official KOSFin/MooDuSh GitHub repo.
     * Checks control characters BEFORE trim(); blocks javascript:, data:, http:, userinfo,
     * non-standard ports, and any third-party hosts/repos.
     */
    function sanitizeReleaseUrl(url) {
        if (typeof url !== 'string' || /[\u0000-\u001f\u007f]/.test(url)) {
            return '';
        }
        const trimmed = url.trim();
        if (!trimmed) {
            return '';
        }
        try {
            const parsed = new URL(trimmed);
            if (parsed.protocol !== 'https:') {
                return '';
            }
            if (parsed.username || parsed.password || parsed.port) {
                return '';
            }
            if (parsed.hostname.toLowerCase() !== 'github.com') {
                return '';
            }
            if (/%2f|%5c|\\/i.test(parsed.pathname)) {
                return '';
            }
            const lowerPath = parsed.pathname.toLowerCase();
            if (lowerPath !== '/kosfin/moodush' && !lowerPath.startsWith('/kosfin/moodush/')) {
                return '';
            }
            return parsed.href;
        } catch (_) {
            return '';
        }
    }

    function resolveStorage(customStorage) {
        if (customStorage && typeof customStorage.get === 'function' && typeof customStorage.set === 'function') {
            return customStorage;
        }
        if (typeof chrome !== 'undefined' && chrome && chrome.storage && chrome.storage.local) {
            return chrome.storage.local;
        }
        return null;
    }

    function isNativeChromeStorage(storage) {
        return Boolean(
            typeof chrome !== 'undefined'
            && chrome
            && chrome.storage
            && chrome.storage.local
            && storage === chrome.storage.local
        );
    }

    function storageGet(storage, keys) {
        if (!storage) {
            return Promise.resolve({});
        }
        return new Promise((resolve) => {
            let settled = false;
            const finish = (value) => {
                if (settled) {
                    return;
                }
                settled = true;
                resolve(value && typeof value === 'object' ? value : {});
            };
            try {
                if (isNativeChromeStorage(storage) || storage.get.length >= 2) {
                    const maybePromise = storage.get(keys, (res) => {
                        if (typeof chrome !== 'undefined' && chrome && chrome.runtime && chrome.runtime.lastError) {
                            finish({});
                            return;
                        }
                        finish(res);
                    });
                    if (maybePromise && typeof maybePromise.then === 'function') {
                        maybePromise.then(finish, () => finish({}));
                    }
                } else {
                    const maybePromise = storage.get(keys);
                    if (maybePromise && typeof maybePromise.then === 'function') {
                        maybePromise.then(finish, () => finish({}));
                    } else {
                        finish(maybePromise);
                    }
                }
            } catch (_) {
                finish({});
            }
        });
    }

    function storageSet(storage, payload) {
        if (!storage) {
            return Promise.resolve(false);
        }
        return new Promise((resolve) => {
            let settled = false;
            const finish = (ok) => {
                if (settled) {
                    return;
                }
                settled = true;
                resolve(Boolean(ok));
            };
            try {
                if (isNativeChromeStorage(storage) || storage.set.length >= 2) {
                    const maybePromise = storage.set(payload, () => {
                        if (typeof chrome !== 'undefined' && chrome && chrome.runtime && chrome.runtime.lastError) {
                            finish(false);
                            return;
                        }
                        finish(true);
                    });
                    if (maybePromise && typeof maybePromise.then === 'function') {
                        maybePromise.then(() => finish(true), () => finish(false));
                    }
                } else {
                    const maybePromise = storage.set(payload);
                    if (maybePromise && typeof maybePromise.then === 'function') {
                        maybePromise.then(() => finish(true), () => finish(false));
                    } else {
                        finish(true);
                    }
                }
            } catch (_) {
                finish(false);
            }
        });
    }

    function emptyResult(currentVersion) {
        return {
            available: false,
            latestVersion: '',
            currentVersion: normalizeVersionString(currentVersion),
            releaseUrl: '',
            requiredVersion: '',
            isMandatory: false,
            dismissed: false
        };
    }

    function evaluateUpdatePayload(payload, currentVersion, dismissedVersion) {
        const cleanCurrent = normalizeVersionString(currentVersion);
        const cleanLatest = normalizeVersionString(payload?.latestVersion || payload?.projectVersion || '');
        const cleanRequired = normalizeVersionString(payload?.requiredVersion || '');
        const safeReleaseUrl = sanitizeReleaseUrl(payload?.releaseUrl || '');
        const updateRequired = payload?.updateRequired === true;

        const isNewer = Boolean(cleanLatest && cleanCurrent && compareVersions(cleanLatest, cleanCurrent) > 0);
        const isMandatory = Boolean(cleanRequired && cleanCurrent && compareVersions(cleanRequired, cleanCurrent) > 0);
        const cleanDismissed = normalizeVersionString(dismissedVersion);
        const dismissed = Boolean(cleanLatest && cleanDismissed && cleanDismissed === cleanLatest);
        const available = Boolean(updateRequired && isNewer && safeReleaseUrl && !dismissed);

        return {
            available,
            latestVersion: cleanLatest,
            currentVersion: cleanCurrent,
            releaseUrl: safeReleaseUrl,
            requiredVersion: cleanRequired,
            isMandatory,
            dismissed
        };
    }

    function buildRequestUrl(baseUrl, updateCheckUrl, currentVersion, buildId) {
        const cleanUpdateUrl = String(updateCheckUrl || '').trim();
        const cleanBaseUrl = String(baseUrl || '').trim().replace(/\/+$/, '');
        const endpoint = cleanUpdateUrl || (cleanBaseUrl ? (cleanBaseUrl + '/v2/update') : '');
        if (!endpoint) {
            return '';
        }
        const sep = endpoint.includes('?') ? '&' : '?';
        let full = endpoint + sep + 'version=' + encodeURIComponent(currentVersion);
        if (buildId) {
            full += '&build_id=' + encodeURIComponent(String(buildId));
        }
        return full;
    }

    async function fetchJsonWithTimeout(fetchFn, url, timeoutMs) {
        const parsedTimeout = Number(timeoutMs);
        const ms = Number.isFinite(parsedTimeout) && parsedTimeout > 0
            ? parsedTimeout
            : DEFAULT_TIMEOUT_MS;
        let controller = null;
        let timer = null;
        try {
            const init = { cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' };
            if (typeof AbortController === 'function') {
                controller = new AbortController();
                init.signal = controller.signal;
                timer = setTimeout(() => {
                    try {
                        controller.abort();
                    } catch (_) {
                        // Ignore abort errors.
                    }
                }, ms);
            }
            const response = await fetchFn(url, init);
            if (!response || !response.ok) {
                return null;
            }
            const data = await response.json();
            if (!data || typeof data !== 'object' || Array.isArray(data) || typeof data.updateRequired !== 'boolean') {
                return null;
            }
            return data;
        } catch (_) {
            return null;
        } finally {
            if (timer) {
                clearTimeout(timer);
            }
        }
    }

    async function checkForExtensionUpdate(options) {
        const opts = options && typeof options === 'object' ? options : {};
        const cleanCurrent = normalizeVersionString(opts.currentVersion);
        const cleanBaseUrl = String(opts.baseUrl || '').trim().replace(/\/+$/, '');
        const cleanUpdateUrl = String(opts.updateCheckUrl || '').trim();
        const cacheScopeUrl = cleanUpdateUrl || cleanBaseUrl;

        if (!cleanCurrent || !cacheScopeUrl) {
            return emptyResult(cleanCurrent);
        }

        const storage = resolveStorage(opts.storage);
        const nowMs = typeof opts.now === 'function'
            ? Number(opts.now())
            : (typeof opts.now === 'number' ? opts.now : Date.now());
        const ttlMs = typeof opts.cacheTtlMs === 'number' && opts.cacheTtlMs > 0
            ? opts.cacheTtlMs
            : CACHE_TTL_MS;

        const stored = await storageGet(storage, [CACHE_STORAGE_KEY, DISMISSED_STORAGE_KEY]);
        const dismissedVersion = normalizeVersionString(stored[DISMISSED_STORAGE_KEY]);

        if (!opts.force) {
            const cached = stored[CACHE_STORAGE_KEY];
            const age = cached && typeof cached.checkedAt === 'number' ? (nowMs - cached.checkedAt) : Infinity;
            if (
                cached
                && typeof cached === 'object'
                && cached.baseUrl === cacheScopeUrl
                && cached.currentVersion === cleanCurrent
                && age >= 0
                && age < ttlMs
                && cached.data
                && typeof cached.data === 'object'
            ) {
                return evaluateUpdatePayload(cached.data, cleanCurrent, dismissedVersion);
            }
        }

        const fetchFn = typeof opts.fetchImpl === 'function'
            ? opts.fetchImpl
            : (typeof fetch === 'function' ? fetch : null);
        if (!fetchFn) {
            return emptyResult(cleanCurrent);
        }

        const requestUrl = buildRequestUrl(cleanBaseUrl, cleanUpdateUrl, cleanCurrent, opts.buildId);
        if (!requestUrl) {
            return emptyResult(cleanCurrent);
        }

        const rawData = await fetchJsonWithTimeout(fetchFn, requestUrl, opts.timeoutMs);
        if (!rawData) {
            return emptyResult(cleanCurrent);
        }

        const normalizedPayload = {
            updateRequired: rawData.updateRequired === true,
            latestVersion: normalizeVersionString(rawData.latestVersion || rawData.projectVersion || ''),
            requiredVersion: normalizeVersionString(rawData.requiredVersion || ''),
            releaseUrl: sanitizeReleaseUrl(rawData.releaseUrl || '')
        };

        await storageSet(storage, {
            [CACHE_STORAGE_KEY]: {
                checkedAt: nowMs,
                baseUrl: cacheScopeUrl,
                currentVersion: cleanCurrent,
                data: normalizedPayload
            }
        });

        const freshStored = await storageGet(storage, [DISMISSED_STORAGE_KEY]);
        const freshDismissedVersion = normalizeVersionString(freshStored[DISMISSED_STORAGE_KEY]);

        return evaluateUpdatePayload(normalizedPayload, cleanCurrent, freshDismissedVersion);
    }

    async function dismissExtensionUpdate(version, customStorage) {
        const normalized = normalizeVersionString(version);
        if (!normalized) {
            return false;
        }
        const storage = resolveStorage(customStorage);
        return storageSet(storage, {
            [DISMISSED_STORAGE_KEY]: normalized
        });
    }

    return {
        CACHE_STORAGE_KEY,
        DISMISSED_STORAGE_KEY,
        CACHE_TTL_MS,
        compareVersions,
        sanitizeReleaseUrl,
        checkForExtensionUpdate,
        dismissExtensionUpdate
    };
});
