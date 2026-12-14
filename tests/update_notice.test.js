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
        assert.equal(d1.getElementById('updateNoticeSub').textContent, 'Установлена v3.2.3');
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
