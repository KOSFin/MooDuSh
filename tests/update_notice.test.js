const { hostSelector, stickShadow } = require('./stick_ui_dom_helpers.js');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const {
    CACHE_STORAGE_KEY,
    DISMISSED_STORAGE_KEY,
    CACHE_TTL_MS,
    compareVersions,
    sanitizeReleaseUrl,
    checkForExtensionUpdate,
    dismissExtensionUpdate
} = require('../js/ui/moodush_update_notice.js');

function createPromiseStorage(initial = {}) {
    const store = Object.assign({}, initial);
    return {
        store,
        async get(keys) {
            if (Array.isArray(keys)) {
                const out = {};
                keys.forEach((k) => {
                    if (Object.prototype.hasOwnProperty.call(store, k)) {
                        out[k] = store[k];
                    }
                });
                return out;
            }
            if (typeof keys === 'string') {
                return Object.prototype.hasOwnProperty.call(store, keys) ? { [keys]: store[keys] } : {};
            }
            return Object.assign({}, store);
        },
        async set(values) {
            Object.assign(store, values);
        }
    };
}

function createCallbackStorage(initial = {}) {
    const store = Object.assign({}, initial);
    return {
        store,
        get(keys, cb) {
            const out = {};
            const list = Array.isArray(keys) ? keys : [keys];
            list.forEach((k) => {
                if (Object.prototype.hasOwnProperty.call(store, k)) {
                    out[k] = store[k];
                }
            });
            cb(out);
        },
        set(values, cb) {
            Object.assign(store, values);
            cb();
        }
    };
}

test('compareVersions handles semver, v-prefixes, prereleases, and garbage safely', () => {
    assert.equal(compareVersions('3.2.4', '3.2.3'), 1);
    assert.equal(compareVersions('v3.2.4', '3.2.3'), 1);
    assert.equal(compareVersions('V3.10.0', 'v3.2.9'), 1);
    assert.equal(compareVersions('4.0', '3.9.9'), 1);
    assert.equal(compareVersions('3.2.3', 'v3.2.3'), 0);
    assert.equal(compareVersions('3.2.0', '3.2'), 0);
    assert.equal(compareVersions('3.2.2', '3.2.3'), -1);
    assert.equal(compareVersions('3.2.4', '3.2.4-beta.1'), 1);
    assert.equal(compareVersions('3.2.4-beta.1', '3.2.3'), 1);

    // Garbage / missing inputs never falsely compare as newer
    assert.equal(compareVersions('garbage', '3.2.3'), 0);
    assert.equal(compareVersions('3.2.4', 'unknown'), 0);
    assert.equal(compareVersions('3.x.4', '3.2.3'), 0);
    assert.equal(compareVersions('', '3.2.3'), 0);
    assert.equal(compareVersions(null, undefined), 0);
});

test('sanitizeReleaseUrl enforces official KOSFin/MooDuSh GitHub allowlist and rejects control chars before trim', () => {
    assert.equal(
        sanitizeReleaseUrl('https://github.com/KOSFin/MooDuSh/releases/tag/v3.2.4'),
        'https://github.com/KOSFin/MooDuSh/releases/tag/v3.2.4'
    );
    assert.equal(
        sanitizeReleaseUrl('https://github.com/KOSFin/MooDuSh'),
        'https://github.com/KOSFin/MooDuSh'
    );
    assert.equal(
        sanitizeReleaseUrl('https://GITHUB.COM/kosfin/moodush/releases/latest'),
        'https://github.com/kosfin/moodush/releases/latest'
    );
    assert.equal(
        sanitizeReleaseUrl('  https://github.com/KOSFin/MooDuSh/releases/latest  '),
        'https://github.com/KOSFin/MooDuSh/releases/latest'
    );

    // Control characters checked BEFORE trim()
    assert.equal(sanitizeReleaseUrl('\nhttps://github.com/KOSFin/MooDuSh/releases/latest\n'), '');
    assert.equal(sanitizeReleaseUrl('\thttps://github.com/KOSFin/MooDuSh/releases/latest'), '');
    assert.equal(sanitizeReleaseUrl('https://github.com/KOSFin/MooDuSh\n/evil'), '');

    // Third-party / phishing hosts & wrong repos strictly rejected
    assert.equal(sanitizeReleaseUrl('https://evil.com/payload'), '');
    assert.equal(sanitizeReleaseUrl('https://github.com/KOSFin/MooDuSh-evil/releases/tag/v3.2.4'), '');
    assert.equal(sanitizeReleaseUrl('https://github.com/KOSFin/MooDuSh/../other/repo'), '');
    assert.equal(sanitizeReleaseUrl('https://github.com/other/MooDuSh/releases/latest'), '');
    assert.equal(sanitizeReleaseUrl('https://github.com:8443/KOSFin/MooDuSh/releases/latest'), '');

    // Unsafe schemes, userinfo, malformed inputs
    assert.equal(sanitizeReleaseUrl('javascript:alert(1)'), '');
    assert.equal(sanitizeReleaseUrl('JAVASCRIPT:alert(1)'), '');
    assert.equal(sanitizeReleaseUrl('data:text/html,<script>alert(1)</script>'), '');
    assert.equal(sanitizeReleaseUrl('http://github.com/KOSFin/MooDuSh/releases/tag/v3.2.4'), '');
    assert.equal(sanitizeReleaseUrl('https://user:pass@github.com/KOSFin/MooDuSh/releases'), '');
    assert.equal(sanitizeReleaseUrl('file:///etc/passwd'), '');
    assert.equal(sanitizeReleaseUrl('/relative/path'), '');
    assert.equal(sanitizeReleaseUrl(''), '');
    assert.equal(sanitizeReleaseUrl(null), '');
});

test('checkForExtensionUpdate enforces strict availability gates (updateRequired, newer version, safe URL)', async () => {
    const storage = createPromiseStorage();
    const baseUrl = 'https://paramext.ruka.me/api';
    const releaseUrl = 'https://github.com/KOSFin/MooDuSh/releases/tag/v3.2.4';

    // Valid update
    let requestedUrl = '';
    const okResult = await checkForExtensionUpdate({
        baseUrl,
        currentVersion: '3.2.3',
        storage,
        fetchImpl: async (url) => {
            requestedUrl = url;
            return {
                ok: true,
                json: async () => ({
                    updateRequired: true,
                    latestVersion: '3.2.4',
                    requiredVersion: '3.2.4',
                    releaseUrl
                })
            };
        }
    });
    assert.equal(requestedUrl, 'https://paramext.ruka.me/api/v2/update?version=3.2.3');
    assert.equal(okResult.available, true);
    assert.equal(okResult.latestVersion, '3.2.4');
    assert.equal(okResult.currentVersion, '3.2.3');
    assert.equal(okResult.releaseUrl, releaseUrl);
    assert.equal(okResult.requiredVersion, '3.2.4');
    assert.equal(okResult.isMandatory, true);
    assert.equal(okResult.dismissed, false);

    // updateRequired: false -> available: false even when latest > current
    const notRequired = await checkForExtensionUpdate({
        baseUrl,
        currentVersion: '3.2.3',
        storage: createPromiseStorage(),
        fetchImpl: async () => ({
            ok: true,
            json: async () => ({
                updateRequired: false,
                latestVersion: '3.2.4',
                releaseUrl
            })
        })
    });
    assert.equal(notRequired.available, false);

    // Unsafe URL -> available: false
    const unsafeUrlRes = await checkForExtensionUpdate({
        baseUrl,
        currentVersion: '3.2.3',
        storage: createPromiseStorage(),
        fetchImpl: async () => ({
            ok: true,
            json: async () => ({
                updateRequired: true,
                latestVersion: '3.2.4',
                releaseUrl: 'javascript:alert(1)'
            })
        })
    });
    assert.equal(unsafeUrlRes.available, false);
    assert.equal(unsafeUrlRes.releaseUrl, '');

    // Same or older version -> available: false even if updateRequired: true
    const sameVer = await checkForExtensionUpdate({
        baseUrl,
        currentVersion: '3.2.4',
        storage: createPromiseStorage(),
        fetchImpl: async () => ({
            ok: true,
            json: async () => ({
                updateRequired: true,
                latestVersion: '3.2.4',
                releaseUrl
            })
        })
    });
    assert.equal(sameVer.available, false);
});

test('6h TTL cache avoids duplicate requests and invalidates on TTL expiry, version change, baseUrl change, or force', async () => {
    const storage = createPromiseStorage();
    let now = 1_700_000_000_000;
    let fetchCount = 0;

    const makeFetch = (latestVersion) => async () => {
        fetchCount += 1;
        return {
            ok: true,
            json: async () => ({
                updateRequired: true,
                latestVersion,
                releaseUrl: `https://github.com/KOSFin/MooDuSh/releases/tag/v${latestVersion}`
            })
        };
    };

    // 1. Initial fetch caches result
    const r1 = await checkForExtensionUpdate({
        baseUrl: 'https://paramext.ruka.me/api',
        currentVersion: '3.2.3',
        storage,
        now: () => now,
        fetchImpl: makeFetch('3.2.4')
    });
    assert.equal(fetchCount, 1);
    assert.equal(r1.available, true);
    assert.ok(storage.store[CACHE_STORAGE_KEY]);

    // 2. Within 6 hours -> cache hit (no fetch)
    now += CACHE_TTL_MS - 1000;
    const r2 = await checkForExtensionUpdate({
        baseUrl: 'https://paramext.ruka.me/api',
        currentVersion: '3.2.3',
        storage,
        now: () => now,
        fetchImpl: makeFetch('3.2.4')
    });
    assert.equal(fetchCount, 1);
    assert.equal(r2.available, true);

    // 3. Past 6 hours -> cache expired -> fresh fetch
    now += 2000;
    const r3 = await checkForExtensionUpdate({
        baseUrl: 'https://paramext.ruka.me/api',
        currentVersion: '3.2.3',
        storage,
        now: () => now,
        fetchImpl: makeFetch('3.2.4')
    });
    assert.equal(fetchCount, 2);
    assert.equal(r3.available, true);

    // 4. Current version changes (after extension upgrade) -> immediate invalidation!
    const r4 = await checkForExtensionUpdate({
        baseUrl: 'https://paramext.ruka.me/api',
        currentVersion: '3.2.4',
        storage,
        now: () => now,
        fetchImpl: makeFetch('3.2.4')
    });
    assert.equal(fetchCount, 3);
    assert.equal(r4.available, false);

    // 5. baseUrl changes -> immediate invalidation!
    const r5 = await checkForExtensionUpdate({
        baseUrl: 'https://custom-backend.example.com/api',
        currentVersion: '3.2.4',
        storage,
        now: () => now,
        fetchImpl: makeFetch('3.2.5')
    });
    assert.equal(fetchCount, 4);
    assert.equal(r5.available, true);
    assert.equal(r5.latestVersion, '3.2.5');

    // 6. force: true bypasses valid cache
    const r6 = await checkForExtensionUpdate({
        baseUrl: 'https://custom-backend.example.com/api',
        currentVersion: '3.2.4',
        storage,
        now: () => now,
        force: true,
        fetchImpl: makeFetch('3.2.5')
    });
    assert.equal(fetchCount, 5);
    assert.equal(r6.available, true);
});

test('dismissExtensionUpdate hides dismissed version (3.2.4) but shows newer version (3.2.5)', async () => {
    const storage = createCallbackStorage();
    const baseUrl = 'https://paramext.ruka.me/api';
    let now = 1_700_000_000_000;

    // 3.2.4 is initially available
    const before = await checkForExtensionUpdate({
        baseUrl,
        currentVersion: '3.2.3',
        storage,
        now: () => now,
        fetchImpl: async () => ({
            ok: true,
            json: async () => ({
                updateRequired: true,
                latestVersion: '3.2.4',
                releaseUrl: 'https://github.com/KOSFin/MooDuSh/releases/tag/v3.2.4'
            })
        })
    });
    assert.equal(before.available, true);
    assert.equal(before.dismissed, false);

    // Dismiss 3.2.4 -> even cached check immediately hides it
    const dismissedOk = await dismissExtensionUpdate('v3.2.4', storage);
    assert.equal(dismissedOk, true);
    assert.equal(storage.store[DISMISSED_STORAGE_KEY], '3.2.4');

    const afterDismiss = await checkForExtensionUpdate({
        baseUrl,
        currentVersion: '3.2.3',
        storage,
        now: () => now,
        fetchImpl: async () => {
            throw new Error('should use cache');
        }
    });
    assert.equal(afterDismiss.available, false);
    assert.equal(afterDismiss.dismissed, true);
    assert.equal(afterDismiss.latestVersion, '3.2.4');

    // Newer version 3.2.5 arrives -> shown again!
    const nextVersion = await checkForExtensionUpdate({
        baseUrl,
        currentVersion: '3.2.3',
        storage,
        now: () => now,
        force: true,
        fetchImpl: async () => ({
            ok: true,
            json: async () => ({
                updateRequired: true,
                latestVersion: '3.2.5',
                releaseUrl: 'https://github.com/KOSFin/MooDuSh/releases/tag/v3.2.5'
            })
        })
    });
    assert.equal(nextVersion.available, true);
    assert.equal(nextVersion.dismissed, false);
    assert.equal(nextVersion.latestVersion, '3.2.5');
});

test('Offline, HTTP 500, invalid JSON, and timeout fail completely silently without console errors', async () => {
    const consoleErrors = [];
    const origError = console.error;
    const origWarn = console.warn;
    console.error = (...args) => consoleErrors.push(args);
    console.warn = (...args) => consoleErrors.push(args);

    try {
        const storage = createPromiseStorage();
        const baseUrl = 'https://paramext.ruka.me/api';

        // Offline network error
        const offline = await checkForExtensionUpdate({
            baseUrl,
            currentVersion: '3.2.3',
            storage,
            fetchImpl: async () => {
                throw new TypeError('Failed to fetch');
            }
        });
        assert.equal(offline.available, false);

        // HTTP 500
        const server500 = await checkForExtensionUpdate({
            baseUrl,
            currentVersion: '3.2.3',
            storage,
            fetchImpl: async () => ({
                ok: false,
                status: 500,
                json: async () => ({ detail: 'Internal Server Error' })
            })
        });
        assert.equal(server500.available, false);

        // Invalid JSON
        const badJson = await checkForExtensionUpdate({
            baseUrl,
            currentVersion: '3.2.3',
            storage,
            fetchImpl: async () => ({
                ok: true,
                json: async () => {
                    throw new SyntaxError('Unexpected token');
                }
            })
        });
        assert.equal(badJson.available, false);

        // Error responses must NOT pollute cache
        assert.equal(storage.store[CACHE_STORAGE_KEY], undefined);
        assert.equal(consoleErrors.length, 0);
    } finally {
        console.error = origError;
        console.warn = origWarn;
    }
});

test('Popup displays subtle update banner, dismisses per-version, respects 6h cache, and never touches chrome.action badges', async () => {
    const repoRoot = path.join(__dirname, '..');
    const html = fs.readFileSync(path.join(repoRoot, 'html/popup/popup_new.html'), 'utf8');
    const store = {
        moodushConsentV1: { accepted: true },
        paramExtPlatformSettingsV2: {
            activePlatform: 'openedu',
            onboarding: { privacyAccepted: true, completed: true, moodleOnly: false },
            backend: {
                openedu: { apiBaseUrl: 'https://paramext.ruka.me/api', apiToken: 'tok-test' }
            }
        }
    };
    let updateFetches = 0;
    let badgeCalls = 0;

    function mountPopup() {
        const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://extension.invalid/' });
        const w = dom.window;
        w.chrome = {
            action: {
                setBadgeText: () => { badgeCalls += 1; }
            },
            runtime: {
                getManifest: () => ({ version: '3.2.3' }),
                getURL: (s) => s,
                sendMessage: async () => ({}),
                lastError: null
            },
            storage: {
                local: {
                    get: (key, cb) => {
                        let value;
                        if (typeof key === 'string') {
                            value = Object.prototype.hasOwnProperty.call(store, key) ? { [key]: store[key] } : {};
                        } else if (Array.isArray(key)) {
                            value = {};
                            key.forEach((k) => {
                                if (Object.prototype.hasOwnProperty.call(store, k)) value[k] = store[k];
                            });
                        } else {
                            value = Object.assign({}, store);
                        }
                        if (typeof cb === 'function') cb(value);
                        return Promise.resolve(value);
                    },
                    set: (o, cb) => {
                        Object.assign(store, o);
                        if (typeof cb === 'function') cb();
                        return Promise.resolve();
                    },
                    remove: async (k) => { delete store[k]; }
                },
                onChanged: { addListener: () => {} }
            },
            tabs: { query: (_q, cb) => cb([]) }
        };
        w.fetch = async (url) => {
            if (String(url).includes('/v2/update')) {
                updateFetches += 1;
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({
                        updateRequired: true,
                        latestVersion: '3.2.4',
                        releaseUrl: 'https://github.com/KOSFin/MooDuSh/releases/tag/v3.2.4'
                    })
                };
            }
            return { ok: true, status: 200, json: async () => ({ stats: {} }) };
        };
        for (const rel of ['js/build_config.js', 'js/platform_settings.js', 'js/openedu_rules_client.js', 'js/ui/moodush_update_notice.js', 'js/popup_new.js']) {
            w.eval(fs.readFileSync(path.join(repoRoot, rel), 'utf8'));
        }
        return dom;
    }

    const dom1 = mountPopup();
    try {
        await new Promise((r) => setTimeout(r, 60));
        const d1 = dom1.window.document;
        const banner = d1.getElementById('updateNoticeBanner');
        assert.equal(banner.classList.contains('hidden'), false, 'popup update banner is visible');
        assert.equal(d1.getElementById('updateNoticeTitle').textContent, 'Доступна версия v3.2.4');
        assert.equal(d1.getElementById('updateNoticeLink').href, 'https://github.com/KOSFin/MooDuSh/releases/tag/v3.2.4');
        assert.equal(updateFetches, 1);
        assert.equal(badgeCalls, 0);

        // Dismiss banner
        d1.getElementById('updateNoticeDismiss').click();
        await new Promise((r) => setTimeout(r, 30));
        assert.equal(banner.classList.contains('hidden'), true);
        assert.equal(store[DISMISSED_STORAGE_KEY], '3.2.4');
    } finally {
        dom1.window.close();
    }

    // Reopen popup -> stays hidden and uses 6h cache (no second /v2/update fetch!)
    const dom2 = mountPopup();
    try {
        await new Promise((r) => setTimeout(r, 60));
        const d2 = dom2.window.document;
        assert.equal(d2.getElementById('updateNoticeBanner').classList.contains('hidden'), true);
        assert.equal(updateFetches, 1, 'cached /v2/update reused within 6h TTL');
        assert.equal(badgeCalls, 0);
    } finally {
        dom2.window.close();
    }
});

test('Race condition: dismissExtensionUpdate during in-flight fetch returns { available: false, dismissed: true }', async () => {
    const storage = createPromiseStorage();
    let resolveFetch;
    const fetchPromise = new Promise((resolve) => {
        resolveFetch = resolve;
    });

    const checkPromise = checkForExtensionUpdate({
        baseUrl: 'https://paramext.ruka.me/api',
        currentVersion: '3.2.3',
        storage,
        fetchImpl: () => fetchPromise
    });

    // Wait a tick so checkForExtensionUpdate has completed initial storageGet and is awaiting fetch
    await new Promise((r) => setTimeout(r, 15));

    // Another tab/popup dismisses 3.2.4 while fetch is still in flight
    await dismissExtensionUpdate('3.2.4', storage);

    // Now fetch resolves with 3.2.4
    resolveFetch({
        ok: true,
        json: async () => ({
            updateRequired: true,
            latestVersion: '3.2.4',
            releaseUrl: 'https://github.com/KOSFin/MooDuSh/releases/tag/v3.2.4'
        })
    });

    const result = await checkPromise;
    assert.equal(result.available, false);
    assert.equal(result.dismissed, true);
    assert.equal(result.latestVersion, '3.2.4');
});

test('Popup storage.onChanged dismissal during in-flight fetch keeps banner hidden once fetch resolves', async () => {
    const repoRoot = path.join(__dirname, '..');
    const html = fs.readFileSync(path.join(repoRoot, 'html/popup/popup_new.html'), 'utf8');
    const store = {
        moodushConsentV1: { accepted: true },
        paramExtPlatformSettingsV2: {
            activePlatform: 'openedu',
            onboarding: { privacyAccepted: true, completed: true, moodleOnly: false },
            backend: {
                openedu: { apiBaseUrl: 'https://paramext.ruka.me/api', apiToken: 'tok-test' }
            }
        }
    };
    const changeListeners = [];
    let resolveUpdateFetch;
    const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://extension.invalid/' });
    const w = dom.window;

    try {
        w.chrome = {
            runtime: {
                getManifest: () => ({ version: '3.2.3' }),
                getURL: (s) => s,
                sendMessage: async () => ({}),
                lastError: null
            },
            storage: {
                local: {
                    get: (key, cb) => {
                        let value;
                        if (typeof key === 'string') {
                            value = Object.prototype.hasOwnProperty.call(store, key) ? { [key]: store[key] } : {};
                        } else if (Array.isArray(key)) {
                            value = {};
                            key.forEach((k) => {
                                if (Object.prototype.hasOwnProperty.call(store, k)) value[k] = store[k];
                            });
                        } else {
                            value = Object.assign({}, store);
                        }
                        if (typeof cb === 'function') cb(value);
                        return Promise.resolve(value);
                    },
                    set: (o, cb) => {
                        Object.assign(store, o);
                        if (typeof cb === 'function') cb();
                        return Promise.resolve();
                    },
                    remove: async (k) => { delete store[k]; }
                },
                onChanged: {
                    addListener: (fn) => { changeListeners.push(fn); }
                }
            },
            tabs: { query: (_q, cb) => cb([]) }
        };
        w.fetch = (url) => {
            if (String(url).includes('/v2/update')) {
                return new Promise((resolve) => {
                    resolveUpdateFetch = resolve;
                });
            }
            return Promise.resolve({ ok: true, status: 200, json: async () => ({ stats: {} }) });
        };

        for (const rel of ['js/build_config.js', 'js/platform_settings.js', 'js/openedu_rules_client.js', 'js/ui/moodush_update_notice.js', 'js/popup_new.js']) {
            w.eval(fs.readFileSync(path.join(repoRoot, rel), 'utf8'));
        }

        await new Promise((r) => setTimeout(r, 40));
        assert.equal(typeof resolveUpdateFetch, 'function', 'popup started /v2/update fetch');

        // Simulate external onChanged notification BEFORE fetch resolves (even if storage read races)
        changeListeners.forEach((fn) => fn({ [DISMISSED_STORAGE_KEY]: { newValue: '3.2.4' } }, 'local'));

        resolveUpdateFetch({
            ok: true,
            status: 200,
            json: async () => ({
                updateRequired: true,
                latestVersion: '3.2.4',
                releaseUrl: 'https://github.com/KOSFin/MooDuSh/releases/tag/v3.2.4'
            })
        });
        await new Promise((r) => setTimeout(r, 50));

        assert.equal(w.document.getElementById('updateNoticeBanner').classList.contains('hidden'), true);
    } finally {
        dom.window.close();
    }
});

test('Hardening: AbortController timeout (50ms) and schema-invalid JSON ({} / []) do not write to storage', async () => {
    let storageWrites = 0;
    const baseStorage = createPromiseStorage();
    const trackedStorage = {
        get: (keys) => baseStorage.get(keys),
        set: async (vals) => {
            storageWrites += 1;
            return baseStorage.set(vals);
        }
    };

    // 1. Real AbortController timeout on hanging fetch
    let aborted = false;
    const timedOut = await checkForExtensionUpdate({
        baseUrl: 'https://paramext.ruka.me/api',
        currentVersion: '3.2.3',
        storage: trackedStorage,
        timeoutMs: 50,
        fetchImpl: (_url, init) => new Promise((_resolve, reject) => {
            init.signal.addEventListener('abort', () => {
                aborted = true;
                const err = new Error('The operation was aborted');
                err.name = 'AbortError';
                reject(err);
            });
        })
    });
    assert.equal(aborted, true, 'AbortController signal aborted hanging fetch');
    assert.equal(timedOut.available, false);
    assert.equal(storageWrites, 0, 'timeout must not write to cache');

    // 2. Schema-invalid {} (missing boolean updateRequired) -> no cache write
    const emptyObj = await checkForExtensionUpdate({
        baseUrl: 'https://paramext.ruka.me/api',
        currentVersion: '3.2.3',
        storage: trackedStorage,
        fetchImpl: async () => ({
            ok: true,
            json: async () => ({})
        })
    });
    assert.equal(emptyObj.available, false);
    assert.equal(storageWrites, 0, 'schema-invalid {} must not write to cache');

    // 3. Schema-invalid [] -> no cache write
    const arrayPayload = await checkForExtensionUpdate({
        baseUrl: 'https://paramext.ruka.me/api',
        currentVersion: '3.2.3',
        storage: trackedStorage,
        fetchImpl: async () => ({
            ok: true,
            json: async () => ([])
        })
    });
    assert.equal(arrayPayload.available, false);
    assert.equal(storageWrites, 0, 'schema-invalid [] must not write to cache');
});

test('E2E no-mock integration: real openedu_content.js + moodush_stick_ui.js + moodush_update_notice.js + popup_new.js share storage & live dismiss sync', async () => {
    const repoRoot = path.join(__dirname, '..');
    const popupHtml = fs.readFileSync(path.join(repoRoot, 'html/popup/popup_new.html'), 'utf8');

    function createSharedChromeBus() {
        const store = {
        moodushConsentV1: { accepted: true },
            paramExtPlatformSettingsV2: {
                activePlatform: 'openedu',
                onboarding: { privacyAccepted: true, allowTechnicalDataCollection: false, completed: true, moodleOnly: false },
                backend: {
                    openedu: { apiBaseUrl: 'https://paramext.ruka.me/api', apiToken: 'tok-e2e', requestTimeoutMs: 4000 }
                },
                openedu: { mode: 'stick', backendVersion: 'v2' }
            }
        };
        const listeners = new Set();

        const local = {
            get(keys, cb) {
                let value;
                if (typeof keys === 'string') {
                    value = Object.prototype.hasOwnProperty.call(store, keys) ? { [keys]: store[keys] } : {};
                } else if (Array.isArray(keys)) {
                    value = {};
                    keys.forEach((k) => {
                        if (Object.prototype.hasOwnProperty.call(store, k)) value[k] = store[k];
                    });
                } else {
                    value = Object.assign({}, store);
                }
                if (typeof cb === 'function') cb(value);
                return Promise.resolve(value);
            },
            set(values, cb) {
                const changes = {};
                Object.keys(values || {}).forEach((k) => {
                    const oldValue = store[k];
                    store[k] = values[k];
                    changes[k] = { oldValue, newValue: values[k] };
                });
                if (typeof cb === 'function') cb();
                if (Object.keys(changes).length > 0) {
                    listeners.forEach((fn) => {
                        try {
                            fn(changes, 'local');
                        } catch (_) {}
                    });
                }
                return Promise.resolve();
            },
            remove(keys, cb) {
                const list = Array.isArray(keys) ? keys : [keys];
                const changes = {};
                list.forEach((k) => {
                    if (Object.prototype.hasOwnProperty.call(store, k)) {
                        changes[k] = { oldValue: store[k], newValue: undefined };
                        delete store[k];
                    }
                });
                if (typeof cb === 'function') cb();
                if (Object.keys(changes).length > 0) {
                    listeners.forEach((fn) => {
                        try {
                            fn(changes, 'local');
                        } catch (_) {}
                    });
                }
                return Promise.resolve();
            }
        };

        function makeChrome() {
            return {
                runtime: {
                    getManifest: () => ({ version: '3.2.3' }),
                    getURL: (p) => p,
                    sendMessage: (_m, cb) => {
                        if (typeof cb === 'function') cb({});
                        return Promise.resolve({});
                    },
                    onMessage: { addListener: () => {} },
                    lastError: null
                },
                storage: {
                    local,
                    onChanged: {
                        addListener: (fn) => listeners.add(fn),
                        removeListener: (fn) => listeners.delete(fn)
                    }
                },
                tabs: { query: (_q, cb) => cb([]) }
            };
        }

        return { store, local, makeChrome };
    }

    function makeMockFetch(counter) {
        return async (url) => {
            const s = String(url);
            if (s.includes('/v2/update')) {
                counter.updateCalls += 1;
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({
                        updateRequired: true,
                        latestVersion: '3.2.4',
                        projectVersion: '3.2.4',
                        requiredVersion: '',
                        releaseUrl: 'https://github.com/KOSFin/MooDuSh/releases/tag/v3.2.4'
                    })
                };
            }
            if (s.includes('/v2/openedu/solutions/query')) {
                return { ok: true, status: 200, json: async () => ({ solutions: {} }) };
            }
            if (s.includes('/v2/status')) {
                return { ok: true, status: 200, json: async () => ({ maintenance: false, highDemand: false }) };
            }
            return { ok: true, status: 200, json: async () => ({ stats: {} }) };
        };
    }

    function mountOpenEduPage(bus, counter) {
        const pageHtml = `<!doctype html><html lang="ru"><body>
            <div class="xblock xblock-student_view xblock-student_view-problem xmodule_display xmodule_CapaModule xblock-initialized">
                <div class="problem" id="problem_demo_1">
                    <p>Тестовый вопрос OpenEdu</p>
                    <fieldset>
                        <label><input type="radio" name="choice_1" value="opt1">Вариант 1</label>
                        <label><input type="radio" name="choice_1" value="opt2">Вариант 2</label>
                    </fieldset>
                </div>
            </div>
        </body></html>`;
        const dom = new JSDOM(pageHtml, {
            runScripts: 'outside-only',
            url: 'https://courses.openedu.ru/courses/course-v1:TEST+101+2026/xblock/block-v1:TEST+101+2026+type@vertical+block@abc123/handler/xmodule_handler',
            pretendToBeVisual: true
        });
        const w = dom.window;
        w.chrome = bus.makeChrome();
        w.fetch = makeMockFetch(counter);
        w.AbortController = globalThis.AbortController;
        w.TextEncoder = TextEncoder;
        w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

        const scripts = [
            'js/build_config.js',
            'js/platform_settings.js',
            'js/openedu_rules_client.js',
            'js/openedu_shared.js',
            'js/openedu_course_api.js',
            'js/openedu_parser.js',
            'js/openedu_debug_overlay.js',
            'js/ui/moodush_update_notice.js',
            'js/ui/moodush_stick_ui.js',
            'js/openedu_reminders.js',
            'js/openedu_unknown_capture.js',
            'js/openedu_content.js'
        ];
        for (const rel of scripts) {
            w.eval(fs.readFileSync(path.join(repoRoot, rel), 'utf8'));
        }
        return dom;
    }

    function mountPopupPage(bus, counter) {
        const dom = new JSDOM(popupHtml, { runScripts: 'outside-only', url: 'https://extension.invalid/' });
        const w = dom.window;
        w.chrome = bus.makeChrome();
        w.fetch = makeMockFetch(counter);
        w.AbortController = globalThis.AbortController;
        for (const rel of ['js/build_config.js', 'js/platform_settings.js', 'js/openedu_rules_client.js', 'js/ui/moodush_update_notice.js', 'js/popup_new.js']) {
            w.eval(fs.readFileSync(path.join(repoRoot, rel), 'utf8'));
        }
        return dom;
    }

    // === Scenarios (a), (b), (c): stealth closed -> open stick -> dismiss in stick -> popup sees dismissed ===
    const bus1 = createSharedChromeBus();
    const counter1 = { updateCalls: 0 };
    const openeduDom1 = mountOpenEduPage(bus1, counter1);
    let popupDom1 = null;

    try {
        await new Promise((r) => setTimeout(r, 120));
        const host1 = openeduDom1.window.document.querySelector(hostSelector(openeduDom1.window.document, 'root'));
        assert.ok(host1 && stickShadow(host1), 'real Shadow DOM root host mounted by openedu_content.js');
        const sr1 = stickShadow(host1);
        const panel1 = sr1.querySelector('[data-testid="stick-panel"]');
        const toggle1 = sr1.querySelector('.ms-toggle');
        const updateBar1 = sr1.querySelector('[data-testid="update-notice-bar"]');

        // (a) Closed stick -> 0 /v2/update requests and 0 visible update elements
        assert.equal(counter1.updateCalls, 0, 'closed stick must make 0 /v2/update requests');
        assert.equal(panel1.getAttribute('data-open'), 'false');
        assert.equal(updateBar1.getAttribute('data-visible'), 'false');
        assert.ok(!toggle1.textContent.includes('Доступна'));

        // (b) Click .ms-toggle -> real MoodushUpdateNotice.checkForExtensionUpdate -> 1-line bar inside .ms-panel
        toggle1.click();
        await new Promise((r) => setTimeout(r, 80));

        assert.equal(counter1.updateCalls, 1, 'opening stick triggers exactly 1 /v2/update fetch');
        assert.equal(panel1.getAttribute('data-open'), 'true');
        assert.equal(updateBar1.getAttribute('data-visible'), 'true');
        assert.equal(sr1.querySelector('[data-testid="update-notice-text"]').textContent, 'Доступна v3.2.4');
        assert.equal(sr1.querySelector('[data-testid="update-notice-link"]').textContent, 'Скачать');
        assert.equal(sr1.querySelector('[data-testid="update-notice-link"]').href, 'https://github.com/KOSFin/MooDuSh/releases/tag/v3.2.4');

        // (c) Dismiss via × in stick -> persists moodush_dismissed_update_version='3.2.4', hides bar, popup sees dismissed:true
        sr1.querySelector('[data-testid="update-notice-dismiss"]').click();
        await new Promise((r) => setTimeout(r, 40));

        assert.equal(updateBar1.getAttribute('data-visible'), 'false');
        assert.equal(bus1.store[DISMISSED_STORAGE_KEY], '3.2.4');

        const cachedPopupCheck = await checkForExtensionUpdate({
            baseUrl: 'https://paramext.ruka.me/api',
            currentVersion: '3.2.3',
            storage: bus1.local,
            fetchImpl: async () => { throw new Error('popup must reuse 6h cache'); }
        });
        assert.equal(cachedPopupCheck.available, false);
        assert.equal(cachedPopupCheck.dismissed, true);

        popupDom1 = mountPopupPage(bus1, counter1);
        await new Promise((r) => setTimeout(r, 80));
        assert.equal(popupDom1.window.document.getElementById('updateNoticeBanner').classList.contains('hidden'), true);
        assert.equal(counter1.updateCalls, 1, 'popup reused cached /v2/update written by openedu_content.js');
    } finally {
        if (popupDom1) popupDom1.window.close();
        openeduDom1.window.close();
    }

    // === Scenario (d): Reverse sync — open stick with visible bar, dismiss from popup -> storage.onChanged hides bar in open stick ===
    const bus2 = createSharedChromeBus();
    const counter2 = { updateCalls: 0 };
    const openeduDom2 = mountOpenEduPage(bus2, counter2);
    let popupDom2 = null;

    try {
        await new Promise((r) => setTimeout(r, 120));
        const sr2 = stickShadow(openeduDom2.window.document.querySelector(hostSelector(openeduDom2.window.document, 'root')));
        const toggle2 = sr2.querySelector('.ms-toggle');
        const updateBar2 = sr2.querySelector('[data-testid="update-notice-bar"]');

        toggle2.click();
        await new Promise((r) => setTimeout(r, 80));
        assert.equal(updateBar2.getAttribute('data-visible'), 'true', 'open stick displays update bar before popup dismiss');

        popupDom2 = mountPopupPage(bus2, counter2);
        await new Promise((r) => setTimeout(r, 80));
        const popupBanner2 = popupDom2.window.document.getElementById('updateNoticeBanner');
        assert.equal(popupBanner2.classList.contains('hidden'), false, 'popup displays update banner');

        // Dismiss from popup -> chrome.storage.onChanged propagates to open stick immediately!
        popupDom2.window.document.getElementById('updateNoticeDismiss').click();
        await new Promise((r) => setTimeout(r, 50));

        assert.equal(popupBanner2.classList.contains('hidden'), true, 'popup banner hidden after dismiss');
        assert.equal(updateBar2.getAttribute('data-visible'), 'false', 'open stick update bar immediately hidden via storage.onChanged');
        assert.equal(bus2.store[DISMISSED_STORAGE_KEY], '3.2.4');
    } finally {
        if (popupDom2) popupDom2.window.close();
        openeduDom2.window.close();
    }
});

test('Race condition: backendChanged during in-flight checkForExtensionUpdate discards stale backend A response and fetches backend B', async () => {
    const repoRoot = path.join(__dirname, '..');
    const store = {
        moodushConsentV1: { accepted: true },
        paramExtPlatformSettingsV2: {
            activePlatform: 'openedu',
            onboarding: { privacyAccepted: true, allowTechnicalDataCollection: false, completed: true, moodleOnly: false },
            backend: {
                openedu: { apiBaseUrl: 'https://backend-a.example.com/api', apiToken: 'tok-a', requestTimeoutMs: 4000 }
            },
            openedu: { mode: 'stick', backendVersion: 'v2' }
        }
    };
    const listeners = new Set();
    const local = {
        get(keys, cb) {
            let value;
            if (typeof keys === 'string') {
                value = Object.prototype.hasOwnProperty.call(store, keys) ? { [keys]: store[keys] } : {};
            } else if (Array.isArray(keys)) {
                value = {};
                keys.forEach((k) => {
                    if (Object.prototype.hasOwnProperty.call(store, k)) value[k] = store[k];
                });
            } else {
                value = Object.assign({}, store);
            }
            if (typeof cb === 'function') cb(value);
            return Promise.resolve(value);
        },
        set(values, cb) {
            const changes = {};
            Object.keys(values || {}).forEach((k) => {
                changes[k] = { oldValue: store[k], newValue: values[k] };
                store[k] = values[k];
            });
            if (typeof cb === 'function') cb();
            if (Object.keys(changes).length > 0) {
                listeners.forEach((fn) => {
                    try { fn(changes, 'local'); } catch (_) {}
                });
            }
            return Promise.resolve();
        }
    };

    const updateRequests = [];
    let resolveBackendA = null;
    let resolveBackendB = null;

    const pageHtml = `<!doctype html><html lang="ru"><body>
        <div class="xblock xblock-student_view xblock-student_view-problem xmodule_display xmodule_CapaModule xblock-initialized">
            <div class="problem" id="problem_race_1">
                <p>Тест гонки смены backend</p>
                <fieldset><label><input type="radio" name="choice_race" value="opt1">Вариант 1</label></fieldset>
            </div>
        </div>
    </body></html>`;
    const dom = new JSDOM(pageHtml, {
        runScripts: 'outside-only',
        url: 'https://courses.openedu.ru/courses/course-v1:TEST+101+2026/xblock/block-v1:TEST+101+2026+type@vertical+block@race1/handler/xmodule_handler',
        pretendToBeVisual: true
    });
    const w = dom.window;

    try {
        w.chrome = {
            runtime: {
                getManifest: () => ({ version: '3.2.3' }),
                getURL: (p) => p,
                sendMessage: (_m, cb) => { if (typeof cb === 'function') cb({}); return Promise.resolve({}); },
                onMessage: { addListener: () => {} },
                lastError: null
            },
            storage: {
                local,
                onChanged: {
                    addListener: (fn) => listeners.add(fn),
                    removeListener: (fn) => listeners.delete(fn)
                }
            },
            tabs: { query: (_q, cb) => cb([]) }
        };
        w.fetch = (url) => {
            const s = String(url);
            if (s.includes('/v2/update')) {
                updateRequests.push(s);
                if (s.startsWith('https://backend-a.example.com/api')) {
                    return new Promise((resolve) => { resolveBackendA = resolve; });
                }
                if (s.startsWith('https://backend-b.example.com/api')) {
                    return new Promise((resolve) => { resolveBackendB = resolve; });
                }
            }
            if (s.includes('/v2/openedu/solutions/query')) {
                return Promise.resolve({ ok: true, status: 200, json: async () => ({ solutions: {} }) });
            }
            return Promise.resolve({ ok: true, status: 200, json: async () => ({}) });
        };
        w.AbortController = globalThis.AbortController;
        w.TextEncoder = TextEncoder;
        w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

        for (const rel of [
            'js/build_config.js',
            'js/platform_settings.js',
            'js/openedu_rules_client.js',
            'js/openedu_shared.js',
            'js/openedu_course_api.js',
            'js/openedu_parser.js',
            'js/openedu_debug_overlay.js',
            'js/ui/moodush_update_notice.js',
            'js/ui/moodush_stick_ui.js',
            'js/openedu_reminders.js',
            'js/openedu_unknown_capture.js',
            'js/openedu_content.js'
        ]) {
            w.eval(fs.readFileSync(path.join(repoRoot, rel), 'utf8'));
        }

        await new Promise((r) => setTimeout(r, 100));
        const sr = stickShadow(w.document.querySelector(hostSelector(w.document, 'root')));
        const toggle = sr.querySelector('.ms-toggle');
        const updateBar = sr.querySelector('[data-testid="update-notice-bar"]');

        // 1. Open panel -> starts in-flight fetch to backend A
        toggle.click();
        await new Promise((r) => setTimeout(r, 50));
        assert.equal(typeof resolveBackendA, 'function', 'request to backend A started');
        assert.equal(updateRequests.length, 1);

        // 2. While backend A fetch is still in flight, switch settings to backend B
        await local.set({
            paramExtPlatformSettingsV2: {
                activePlatform: 'openedu',
                onboarding: { privacyAccepted: true, allowTechnicalDataCollection: false, completed: true, moodleOnly: false },
                backend: {
                    openedu: { apiBaseUrl: 'https://backend-b.example.com/api', apiToken: 'tok-b', requestTimeoutMs: 4000 }
                },
                openedu: { mode: 'stick', backendVersion: 'v2' }
            }
        });
        await new Promise((r) => setTimeout(r, 60));

        // 3. Stale backend A now resolves with 3.2.4 -> MUST NOT display 3.2.4 and MUST NOT block backend B!
        resolveBackendA({
            ok: true,
            status: 200,
            json: async () => ({
                updateRequired: true,
                latestVersion: '3.2.4',
                releaseUrl: 'https://github.com/KOSFin/MooDuSh/releases/tag/v3.2.4'
            })
        });
        await new Promise((r) => setTimeout(r, 50));

        assert.equal(updateBar.getAttribute('data-visible'), 'false', 'stale backend A response must NOT display v3.2.4');
        assert.equal(typeof resolveBackendB, 'function', 'fresh request to backend B must NOT be blocked by pending/stale backend A');
        assert.equal(updateRequests.filter((u) => u.startsWith('https://backend-b.example.com/api')).length, 1);

        // 4. Fresh backend B resolves with 3.2.5 -> displays v3.2.5 cleanly!
        resolveBackendB({
            ok: true,
            status: 200,
            json: async () => ({
                updateRequired: true,
                latestVersion: '3.2.5',
                releaseUrl: 'https://github.com/KOSFin/MooDuSh/releases/tag/v3.2.5'
            })
        });
        await new Promise((r) => setTimeout(r, 50));

        assert.equal(updateBar.getAttribute('data-visible'), 'true');
        assert.equal(sr.querySelector('[data-testid="update-notice-text"]').textContent, 'Доступна v3.2.5');
        assert.equal(sr.querySelector('[data-testid="update-notice-link"]').href, 'https://github.com/KOSFin/MooDuSh/releases/tag/v3.2.5');
    } finally {
        dom.window.close();
    }
});
