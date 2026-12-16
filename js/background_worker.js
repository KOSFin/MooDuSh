function isMissingReceiverError(error) {
    const message = String(error && error.message ? error.message : error || '');
    return message.includes('Could not establish connection')
        && message.includes('Receiving end does not exist');
}

self.addEventListener('unhandledrejection', (event) => {
    if (isMissingReceiverError(event.reason)) {
        event.preventDefault();
    }
});

const PRIVACY_POLICY_PATH = '/html/privacy_policy/index.html';
let nativeTabsCreate = null;
let nativeTabsQuery = null;
let nativeTabsUpdate = null;
let nativeWindowsUpdate = null;
let privacyPolicyCreateGuardInFlight = false;

function isPrivacyPolicyUrl(url) {
    const value = String(url || '');
    return value.includes(PRIVACY_POLICY_PATH) || value.includes('/html/privacy_policy/index.html');
}

function installPrivacyPolicyTabsGuard() {
    if (typeof chrome === 'undefined' || !chrome.tabs || typeof chrome.tabs.create !== 'function') {
        return;
    }

    nativeTabsCreate = chrome.tabs.create.bind(chrome.tabs);
    nativeTabsQuery = typeof chrome.tabs.query === 'function' ? chrome.tabs.query.bind(chrome.tabs) : null;
    nativeTabsUpdate = typeof chrome.tabs.update === 'function' ? chrome.tabs.update.bind(chrome.tabs) : null;
    nativeWindowsUpdate = chrome.windows && typeof chrome.windows.update === 'function'
        ? chrome.windows.update.bind(chrome.windows)
        : null;

    chrome.tabs.create = (createProperties, callback) => {
        const url = createProperties && typeof createProperties === 'object' ? createProperties.url : '';
        if (!isPrivacyPolicyUrl(url)) {
            return nativeTabsCreate(createProperties, callback);
        }

        openPrivacyPolicyTabGuarded(url, callback);
        return undefined;
    };
}

function openPrivacyPolicyTabGuarded(url, callback) {
    if (privacyPolicyCreateGuardInFlight) {
        if (typeof callback === 'function') {
            callback();
        }
        return;
    }

    privacyPolicyCreateGuardInFlight = true;
    const finalUrl = url || chrome.runtime.getURL(PRIVACY_POLICY_PATH);
    const done = (tab) => {
        privacyPolicyCreateGuardInFlight = false;
        if (typeof callback === 'function') {
            callback(tab);
        }
    };

    if (!nativeTabsQuery) {
        nativeTabsCreate({ url: finalUrl }, done);
        return;
    }

    nativeTabsQuery({ url: finalUrl }, (tabs) => {
        if (!chrome.runtime.lastError && Array.isArray(tabs) && tabs[0] && typeof tabs[0].id === 'number') {
            const tab = tabs[0];
            if (nativeTabsUpdate) {
                nativeTabsUpdate(tab.id, { active: true }, () => {});
            }
            if (nativeWindowsUpdate && typeof tab.windowId === 'number') {
                nativeWindowsUpdate(tab.windowId, { focused: true }, () => {});
            }
            done(tab);
            return;
        }
        nativeTabsCreate({ url: finalUrl }, done);
    });
}

installPrivacyPolicyTabsGuard();
if (typeof importScripts === 'function') {
    importScripts('build_config.js', 'core/settings_facade.js');
}
importScripts('background.js');

const moodleAutoSolveByTab = new Map();

if (typeof chrome !== 'undefined' && chrome.tabs && chrome.tabs.onRemoved && typeof chrome.tabs.onRemoved.addListener === 'function') {
    chrome.tabs.onRemoved.addListener((tabId) => {
        moodleAutoSolveByTab.delete(tabId);
    });
}

function handleMoodleAutoSolveMessage(message, sender) {
    const tabId = (typeof message.tabId === 'number')
        ? message.tabId
        : (typeof sender?.tab?.id === 'number' ? sender.tab.id : null);
    if (tabId === null) {
        return { ok: false, active: false, error: 'missing_tab_id' };
    }
    const attemptId = String(message.attemptId || '').trim();
    const action = String(message.action || 'get');
    if (action === 'start') {
        if (!attemptId) {
            return { ok: false, active: false, error: 'missing_attempt_id' };
        }
        moodleAutoSolveByTab.set(tabId, { attemptId, active: true });
        return { ok: true, active: true, tabId, attemptId };
    }
    if (action === 'stop') {
        moodleAutoSolveByTab.delete(tabId);
        return { ok: true, active: false, tabId };
    }
    const entry = moodleAutoSolveByTab.get(tabId);
    if (!entry || !entry.active) {
        return { ok: true, active: false, tabId };
    }
    if (attemptId && entry.attemptId !== attemptId) {
        moodleAutoSolveByTab.delete(tabId);
        return { ok: true, active: false, tabId };
    }
    return { ok: true, active: true, tabId, attemptId: entry.attemptId };
}

async function handleWorkerSettingsMutate(message) {
    const facade = self.MoodushSettingsFacade;
    if (!facade) {
        return { handledByWorker: false, ok: false, error: 'facade_unavailable' };
    }
    try {
        const op = String(message.op || '');
        if (op === 'patch') {
            const saved = await facade.patchSettingsObject(message.patch || {});
            return { handledByWorker: true, ok: true, settings: saved };
        }
        if (op === 'clearBackendApiBaseUrl') {
            const saved = await facade.clearBackendApiBaseUrl(message.platform || 'openedu');
            return { handledByWorker: true, ok: true, settings: saved };
        }
        if (op === 'disconnect') {
            const res = await facade.disconnect({
                privateCacheKeys: Array.isArray(message.privateCacheKeys) ? message.privateCacheKeys : []
            });
            return Object.assign({ handledByWorker: true }, res);
        }
        if (op === 'commitCredential') {
            const expectedRev = Number(message.expectedConnectionRevision);
            let conflict = false;
            const saved = await facade.updateSettings((draft) => {
                const currentRev = Number(draft.meta?.connectionRevision || 0);
                if (Number.isFinite(expectedRev) && currentRev !== expectedRev) {
                    conflict = true;
                    return draft;
                }
                draft.backend.openedu.apiToken = String(message.token || '').trim();
                draft.backend.openedu.apiBaseUrl = String(message.apiBaseUrl || draft.backend.openedu.apiBaseUrl);
                draft.backend.openedu.rejectedApiBaseUrl = '';
                if (message.backendVersion === 'v1' || message.backendVersion === 'v2') {
                    draft.openedu.backendVersion = message.backendVersion;
                }
                draft.onboarding.moodleOnly = false;
                draft.onboarding.completed = Boolean(draft.onboarding.privacyAccepted);
                draft.meta = Object.assign({}, draft.meta || {}, { connectionRevision: currentRev + 1 });
                return draft;
            });
            if (conflict) {
                return {
                    handledByWorker: true,
                    ok: false,
                    code: 'connection_revision_changed',
                    error: 'Состояние подключения изменилось во время проверки'
                };
            }
            return { handledByWorker: true, ok: true, settings: saved };
        }
        return { handledByWorker: true, ok: false, error: 'unknown_op' };
    } catch (err) {
        return {
            handledByWorker: true,
            ok: false,
            code: 'storage_error',
            error: (err && err.message) ? String(err.message) : 'storage_error'
        };
    }
}

const PARAMEXT_SETTINGS_KEY = 'paramExtPlatformSettingsV2';
const PARAMEXT_LEGACY_SETTINGS_KEY = 'paramExtSettings';
const PARAMEXT_OLD_SETTINGS_KEY = 'settings';
let privacyPolicyOpenInFlight = false;

function getLocalStorage(keys) {
    return new Promise((resolve) => {
        chrome.storage.local.get(keys, (result) => resolve(result || {}));
    });
}

function queryPrivacyPolicyTabs(url) {
    return new Promise((resolve) => {
        if (!chrome.tabs || typeof chrome.tabs.query !== 'function') {
            resolve([]);
            return;
        }
        chrome.tabs.query({ url }, (tabs) => {
            if (chrome.runtime.lastError) {
                resolve([]);
                return;
            }
            resolve(Array.isArray(tabs) ? tabs : []);
        });
    });
}

async function openPrivacyPolicyTab() {
    if (privacyPolicyOpenInFlight) {
        return;
    }
    privacyPolicyOpenInFlight = true;
    const url = chrome.runtime.getURL('/html/privacy_policy/index.html');
    const existing = await queryPrivacyPolicyTabs(url);
    const tab = existing[0];
    if (tab && typeof tab.id === 'number') {
        chrome.tabs.update(tab.id, { active: true }, () => {});
        if (typeof tab.windowId === 'number') {
            chrome.windows?.update?.(tab.windowId, { focused: true }, () => {});
        }
    } else {
        chrome.tabs.create({ url });
    }
    setTimeout(() => {
        privacyPolicyOpenInFlight = false;
    }, 2000);
}

async function seedOldPrivacySettings() {
    const payload = await getLocalStorage([PARAMEXT_SETTINGS_KEY, PARAMEXT_LEGACY_SETTINGS_KEY, PARAMEXT_OLD_SETTINGS_KEY]);
    const accepted = Boolean(
        payload?.[PARAMEXT_SETTINGS_KEY]?.onboarding?.privacyAccepted
        || payload?.[PARAMEXT_LEGACY_SETTINGS_KEY]?.privacyPolicyAcceptedByUser
        || payload?.[PARAMEXT_OLD_SETTINGS_KEY]?.privacyPolicyAcceptedByUser
    );
    if (!accepted) {
        return false;
    }
    const oldSettings = Object.assign({}, payload[PARAMEXT_OLD_SETTINGS_KEY] || {}, {
        privacyPolicyAcceptedByUser: true
    });
    chrome.storage.local.set({ [PARAMEXT_OLD_SETTINGS_KEY]: oldSettings }, () => {});
    return true;
}

async function ensurePrivacyPolicyTab() {
    const payload = await getLocalStorage([PARAMEXT_SETTINGS_KEY, PARAMEXT_LEGACY_SETTINGS_KEY, PARAMEXT_OLD_SETTINGS_KEY]);
    const accepted = Boolean(
        payload?.[PARAMEXT_SETTINGS_KEY]?.onboarding?.privacyAccepted
        || payload?.[PARAMEXT_LEGACY_SETTINGS_KEY]?.privacyPolicyAcceptedByUser
        || payload?.[PARAMEXT_OLD_SETTINGS_KEY]?.privacyPolicyAcceptedByUser
    );
    if (!accepted) {
        await openPrivacyPolicyTab();
    }
}

chrome.runtime.onInstalled.addListener(() => {
    seedOldPrivacySettings().catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
    seedOldPrivacySettings().catch(() => {});
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message && message.type === 'PARAMEXT_OPEN_PRIVACY_POLICY') {
        openPrivacyPolicyTab();
        sendResponse({ ok: true });
        return;
    }

    if (message && message.type === 'MOODUSH_MOODLE_AUTOSOLVE_STATE') {
        sendResponse(handleMoodleAutoSolveMessage(message, sender));
        return;
    }

    if (message && message.type === 'MOODUSH_SETTINGS_MUTATE') {
        handleWorkerSettingsMutate(message).then(sendResponse, (err) => {
            sendResponse({
                handledByWorker: true,
                ok: false,
                code: 'storage_error',
                error: (err && err.message) ? String(err.message) : 'storage_error'
            });
        });
        return true;
    }

    if (!message || message.type !== 'PARAMEXT_HTTP' || !message.request || typeof message.request.url !== 'string') {
        return;
    }

    const request = message.request;
    const timeoutMsRaw = Number(request.timeoutMs);
    const timeoutMs = Number.isFinite(timeoutMsRaw) ? Math.max(500, timeoutMsRaw) : 4000;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    fetch(request.url, {
        method: typeof request.method === 'string' ? request.method : 'GET',
        headers: request.headers && typeof request.headers === 'object' ? request.headers : undefined,
        body: typeof request.body === 'string' ? request.body : undefined,
        mode: 'cors',
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'follow',
        referrerPolicy: 'no-referrer',
        signal: controller.signal
    }).then(async (response) => {
        let text = '';
        try {
            text = await response.text();
        } catch (_) {
            text = '';
        }

        let json = null;
        if (text) {
            try {
                json = JSON.parse(text);
            } catch (_) {
                json = null;
            }
        }

        sendResponse({
            ok: response.ok,
            status: response.status,
            etag: response.headers.get('ETag') || '',
            retryAfter: response.headers.get('Retry-After') || '',
            responseType: response.type,
            redirected: response.redirected,
            finalUrl: response.url || request.url,
            error: (!response.ok && Number(response.status || 0) === 0)
                ? ('status_0_' + String(response.type || 'unknown'))
                : '',
            json,
            text
        });
    }).catch((error) => {
        const isTimeout = controller.signal.aborted;
        sendResponse({
            ok: false,
            status: 0,
            error: isTimeout
                ? 'request_timeout'
                : (error && error.message ? error.message : 'request_failed'),
            errorName: error && error.name ? String(error.name) : '',
            isTimeout
        });
    }).finally(() => {
        clearTimeout(timer);
    });

    return true;
});

importScripts("reminders_background.js");
