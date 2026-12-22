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
self.__MOODUSH_SETTINGS_WORKER__ = true;
if (typeof importScripts === 'function') {
    importScripts('build_config.js', 'core/moodle_auto_policy.js', 'core/settings_facade.js', 'core/lms_runtime.js', 'core/lms_v3_worker_bridge.js');
    if (
        globalThis.MoodushLmsV3WorkerBridge
        && typeof globalThis.MoodushLmsV3WorkerBridge.registerLmsV3WorkerPort === 'function'
        && typeof chrome !== 'undefined'
        && chrome.runtime?.onConnect?.addListener
    ) {
        globalThis.MoodushLmsV3WorkerBridge.registerLmsV3WorkerPort();
    }
}
importScripts('background.js');

const SETTINGS_PORT_NAME = 'moodush.settings.v3';
const CAPTURE_PORT_NAME = 'moodush.capture.v1';
const CAPTURE_MIN_VISIBLE_CSS_PX = 16;
const CAPTURE_DEFAULT_PADDING_PX = 8;
const CAPTURE_HIDE_FAILSAFE_MS = 3000;
const capturePortsByTab = new Map();
let captureRpcSeq = 0;

function uint8ArrayToBase64(bytes) {
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
        const sub = bytes.subarray(i, Math.min(bytes.length, i + chunkSize));
        binary += String.fromCharCode.apply(null, sub);
    }
    return btoa(binary);
}

async function blobToPngDataUrl(blob) {
    const ab = await blob.arrayBuffer();
    const bytes = new Uint8Array(ab);
    return 'data:image/png;base64,' + uint8ArrayToBase64(bytes);
}

function getTabById(tabId) {
    return new Promise((resolve) => {
        if (!chrome?.tabs || typeof chrome.tabs.get !== 'function') {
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
        } catch (_) {
            resolve(null);
        }
    });
}

function captureVisibleTabPng(windowId) {
    return new Promise((resolve) => {
        if (!chrome?.tabs || typeof chrome.tabs.captureVisibleTab !== 'function') {
            resolve({ ok: false, error: 'capture_unavailable' });
            return;
        }
        try {
            chrome.tabs.captureVisibleTab(windowId, { format: 'png' }, (dataUrl) => {
                const lastErr = chrome.runtime?.lastError;
                if (lastErr || !dataUrl) {
                    resolve({
                        ok: false,
                        error: (lastErr && lastErr.message) ? String(lastErr.message) : 'capture_failed'
                    });
                    return;
                }
                resolve({ ok: true, dataUrl });
            });
        } catch (err) {
            resolve({
                ok: false,
                error: (err && err.message) ? String(err.message) : 'capture_exception'
            });
        }
    });
}

function computeWorkerCropRect(cssRect, viewport, dpr, imageSize, clipBounds, paddingPx) {
    const pad = Number.isFinite(Number(paddingPx)) ? Math.max(0, Number(paddingPx)) : CAPTURE_DEFAULT_PADDING_PX;
    const vw = Math.max(1, Number(viewport?.width) || 1);
    const vh = Math.max(1, Number(viewport?.height) || 1);
    const fallbackDpr = Number.isFinite(Number(dpr)) && Number(dpr) > 0 ? Number(dpr) : 1;
    const imgW = Math.max(1, Math.round(Number(imageSize?.width) || Math.round(vw * fallbackDpr)));
    const imgH = Math.max(1, Math.round(Number(imageSize?.height) || Math.round(vh * fallbackDpr)));

    const scaleX = Number(imageSize?.width) > 0 ? (imgW / vw) : fallbackDpr;
    const scaleY = Number(imageSize?.height) > 0 ? (imgH / vh) : fallbackDpr;

    const clipLeft = Math.max(0, Math.min(vw, Number(clipBounds?.left ?? 0)));
    const clipTop = Math.max(0, Math.min(vh, Number(clipBounds?.top ?? 0)));
    const clipRight = Math.max(clipLeft, Math.min(vw, Number(clipBounds?.right ?? vw)));
    const clipBottom = Math.max(clipTop, Math.min(vh, Number(clipBounds?.bottom ?? vh)));

    const rawLeft = Number(cssRect?.left ?? 0);
    const rawTop = Number(cssRect?.top ?? 0);
    const rawW = Math.max(0, Number(cssRect?.width ?? 0));
    const rawH = Math.max(0, Number(cssRect?.height ?? 0));
    const rawRight = rawLeft + rawW;
    const rawBottom = rawTop + rawH;

    // Check true visible intersection BEFORE padding!
    const visLeft = Math.max(clipLeft, rawLeft);
    const visTop = Math.max(clipTop, rawTop);
    const visRight = Math.min(clipRight, rawRight);
    const visBottom = Math.min(clipBottom, rawBottom);
    const visW = visRight - visLeft;
    const visH = visBottom - visTop;

    if (visW < CAPTURE_MIN_VISIBLE_CSS_PX || visH < CAPTURE_MIN_VISIBLE_CSS_PX) {
        return { ok: false, reason: 'not_visible', visW, visH };
    }

    const paddedLeft = Math.max(clipLeft, visLeft - pad);
    const paddedTop = Math.max(clipTop, visTop - pad);
    const paddedRight = Math.min(clipRight, visRight + pad);
    const paddedBottom = Math.min(clipBottom, visBottom + pad);

    const sx = Math.max(0, Math.min(imgW - 1, Math.floor(paddedLeft * scaleX)));
    const sy = Math.max(0, Math.min(imgH - 1, Math.floor(paddedTop * scaleY)));
    const ex = Math.max(sx + 1, Math.min(imgW, Math.ceil(paddedRight * scaleX)));
    const ey = Math.max(sy + 1, Math.min(imgH, Math.ceil(paddedBottom * scaleY)));
    const sw = ex - sx;
    const sh = ey - sy;

    if (sw < CAPTURE_MIN_VISIBLE_CSS_PX || sh < CAPTURE_MIN_VISIBLE_CSS_PX) {
        return { ok: false, reason: 'not_visible', sw, sh };
    }

    return { ok: true, sx, sy, sw, sh, scaleX, scaleY, visW, visH };
}

function pngDataUrlToBlobInWorker(dataUrl) {
    const str = String(dataUrl || '');
    const commaIdx = str.indexOf(',');
    if (commaIdx < 0) {
        throw new Error('invalid_data_url');
    }
    const binary = atob(str.slice(commaIdx + 1));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: 'image/png' });
}

async function cropPngDataUrlInWorker(dataUrl, cssRect, viewport, dpr, clipBounds, paddingPx) {
    if (typeof createImageBitmap !== 'function' || typeof OffscreenCanvas !== 'function') {
        return { ok: false, reason: 'worker_crop_unavailable', message: 'Не удалось обработать скриншот' };
    }
    const fullBlob = pngDataUrlToBlobInWorker(dataUrl);
    const bitmap = await createImageBitmap(fullBlob);
    try {
        const imgW = Number(bitmap.width || 0);
        const imgH = Number(bitmap.height || 0);
        if (!imgW || !imgH) {
            return { ok: false, reason: 'empty_screenshot', message: 'Не удалось обработать скриншот' };
        }
        const crop = computeWorkerCropRect(cssRect, viewport, dpr, { width: imgW, height: imgH }, clipBounds, paddingPx);
        if (!crop.ok) {
            return { ok: false, reason: crop.reason || 'not_visible', message: 'Вопрос вне видимой области' };
        }
        const canvas = new OffscreenCanvas(crop.sw, crop.sh);
        const ctx = canvas.getContext('2d');
        if (!ctx || typeof ctx.drawImage !== 'function') {
            return { ok: false, reason: 'canvas_unavailable', message: 'Не удалось обработать скриншот' };
        }
        ctx.drawImage(bitmap, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, crop.sw, crop.sh);
        const croppedBlob = await canvas.convertToBlob({ type: 'image/png' });
        const croppedDataUrl = await blobToPngDataUrl(croppedBlob);
        return {
            ok: true,
            croppedDataUrl,
            width: crop.sw,
            height: crop.sh,
            crop
        };
    } finally {
        try { bitmap.close(); } catch (_) {}
    }
}

function callCaptureFrameRpc(entry, rpcAction, payload, timeoutMs = 2200) {
    if (!entry || entry.disconnected || !entry.port) {
        return Promise.resolve({ ok: false, reason: 'port_disconnected' });
    }
    const callId = 'cap_rpc_' + (++captureRpcSeq) + '_' + Date.now();
    return new Promise((resolve) => {
        const timer = setTimeout(() => {
            entry.pendingCalls.delete(callId);
            resolve({ ok: false, reason: 'rpc_timeout' });
        }, timeoutMs);
        entry.pendingCalls.set(callId, {
            resolve(res) {
                clearTimeout(timer);
                entry.pendingCalls.delete(callId);
                resolve(res || { ok: false });
            }
        });
        try {
            entry.port.postMessage({
                type: 'CAPTURE_RPC',
                callId,
                action: rpcAction,
                payload: payload || {}
            });
        } catch (_) {
            clearTimeout(timer);
            entry.pendingCalls.delete(callId);
            resolve({ ok: false, reason: 'post_failed' });
        }
    });
}

function resolveCapturePlatform(tabUrl) {
    const rawUrl = String(tabUrl || '').trim();
    if (!rawUrl) {
        return null;
    }
    try {
        const parsed = new URL(rawUrl);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            return null;
        }
        const host = String(parsed.hostname || '').toLowerCase();
        if (host === 'openedu.ru' || host.endsWith('.openedu.ru')) {
            return 'openedu';
        }
        if (
            parsed.origin === 'https://stepik.org'
            && /^\/lesson\/[1-9][0-9]*\/step\/[1-9][0-9]*\/?$/.test(parsed.pathname || '')
        ) {
            return 'stepik';
        }
        if (/\/mod\/quiz\/(?:attempt|review)\.php$/i.test(parsed.pathname || '')) {
            return 'moodle';
        }
    } catch (_) {}
    return null;
}

async function isScreenshotOptedInForPlatform(platformKey) {
    if (platformKey !== 'openedu' && platformKey !== 'moodle' && platformKey !== 'stepik') {
        return false;
    }
    const key = platformKey;
    const data = await getLocalStorage([PARAMEXT_SETTINGS_KEY]);
    const stored = data?.[PARAMEXT_SETTINGS_KEY];
    if (!stored || typeof stored !== 'object') {
        return false;
    }
    if (key === 'stepik') {
        return Boolean(
            stored.onboarding?.privacyAccepted === true
            && (stored.platforms?.stepik?.enabled ?? stored.stepik?.enabled ?? true) === true
            && stored.stepik?.screenshotButtonEnabled === true
        );
    }
    const platformEnabled = stored.platforms?.[key]?.enabled !== false && stored[key]?.enabled !== false;
    const optedIn = stored[key]?.screenshotButtonEnabled === true;
    return Boolean(platformEnabled && optedIn);
}

async function handleTrustedCaptureRequest(initiatorEntry, msg) {
    const expectedExtId = chrome.runtime?.id;
    if (
        typeof expectedExtId !== 'string' || !expectedExtId
        || !initiatorEntry
        || initiatorEntry.disconnected
        || initiatorEntry.senderId !== expectedExtId
        || !Number.isInteger(initiatorEntry.tabId)
        || !Number.isInteger(initiatorEntry.windowId)
    ) {
        return { ok: false, reason: 'unauthorized_sender', message: 'Не удалось снять экран вкладки' };
    }

    const tabId = initiatorEntry.tabId;
    const windowId = initiatorEntry.windowId;

    // 1. Strict active tab check
    const activeTab = await getTabById(tabId);
    if (!activeTab || activeTab.active !== true || activeTab.windowId !== windowId) {
        return { ok: false, reason: 'inactive_tab', message: 'Вкладка не активна' };
    }

    // 2. Strict platform binding solely by recognized active tab HTTP(S) URL + opt-in verification
    const initialTabUrl = String(activeTab.url || '');
    const platformKey = resolveCapturePlatform(initialTabUrl);
    if (!platformKey) {
        return { ok: false, reason: 'unsupported_url', message: 'Скриншот доступен только на странице теста' };
    }
    const optedIn = await isScreenshotOptedInForPlatform(platformKey);
    if (!optedIn) {
        return { ok: false, reason: 'not_opted_in', message: 'Кнопка скриншота отключена в настройках' };
    }
    if (
        (initiatorEntry.platform && initiatorEntry.platform !== platformKey)
        || (msg?.platform && msg.platform !== platformKey)
        || (platformKey === 'stepik' && initiatorEntry.frameId !== 0)
    ) {
        return { ok: false, reason: 'platform_mismatch', message: 'Скриншот доступен только на странице теста' };
    }

    const tabPorts = Array.from(capturePortsByTab.get(tabId) || []).filter((e) => !e.disconnected);
    const topEntry = tabPorts.find((e) => e.frameId === 0) || null;
    const target = msg?.target && typeof msg.target === 'object' ? msg.target : {};
    const targetMode = String(target.mode || 'local');
    const questionRef = target.questionRef && typeof target.questionRef === 'object' ? target.questionRef : {};
    const isGroupedBlanks = target.isGroupedBlanks === true;
    const isLocalTop = initiatorEntry.frameId === 0 && targetMode === 'local';

    let childEntry = null;
    const targetFrameSyncId = String(target.targetFrameSyncId || initiatorEntry.frameSyncId || '').trim();
    if (!isLocalTop) {
        childEntry = initiatorEntry.frameId !== 0
            ? initiatorEntry
            : (tabPorts.find((e) => e.frameId !== 0 && targetFrameSyncId && e.frameSyncId === targetFrameSyncId)
                || tabPorts.find((e) => e.frameId !== 0 && Number.isInteger(target.targetBrowserFrameId) && e.frameId === target.targetBrowserFrameId)
                || null);
        if (!childEntry || !topEntry) {
            return { ok: false, reason: 'frame_not_connected', message: 'Не удалось найти фрейм вопроса' };
        }
    }

    let cssRect = null;
    let viewport = null;
    let dpr = 1;
    let clipBounds = null;
    let captureRes = null;

    // 3. Hide MooDuSh UI across ALL connected frames FIRST, verify EVERY ACK,
    //    then align & measure strictly on the hidden stable layout, then capture,
    //    and ALWAYS restore UI in finally!
    const livePorts = Array.from(capturePortsByTab.get(tabId) || []).filter((e) => !e.disconnected);
    if (!livePorts.length) {
        return { ok: false, reason: 'no_connected_frames', message: 'Не удалось скрыть интерфейс перед снимком' };
    }
    try {
        const hideResults = await Promise.all(
            livePorts.map(async (entry) => {
                const res = await callCaptureFrameRpc(entry, 'HIDE_UI', { failsafeMs: CAPTURE_HIDE_FAILSAFE_MS }, 1800);
                return { entry, res };
            })
        );
        const failedHide = hideResults.find((item) => !item.res || item.res.ok !== true);
        if (failedHide) {
            return {
                ok: false,
                reason: String(failedHide.res?.reason || 'hide_ui_failed'),
                message: 'Не удалось скрыть интерфейс перед снимком'
            };
        }

        if (isLocalTop) {
            const prep = await callCaptureFrameRpc(initiatorEntry, 'PREPARE_LOCAL_TARGET', {
                questionRef,
                isGroupedBlanks
            });
            if (!prep || prep.ok !== true || !prep.rect) {
                return { ok: false, reason: prep?.reason || 'missing_target', message: prep?.message || 'Вопрос не найден на экране' };
            }
            cssRect = prep.rect;
            viewport = prep.viewport;
            dpr = Number(prep.dpr) > 0 ? Number(prep.dpr) : 1;
            const stickyTop = Math.max(0, Number(prep.stickyTop || 0));
            clipBounds = {
                left: 0,
                top: stickyTop,
                right: Number(viewport?.width || 1280),
                bottom: Number(viewport?.height || 800)
            };
        } else {
            // Step A1: Measure & instant-scroll inside child frame on the hidden layout
            const childPrep = await callCaptureFrameRpc(childEntry, 'PREPARE_CHILD_TARGET', {
                questionRef,
                isGroupedBlanks
            });
            if (!childPrep || childPrep.ok !== true || !childPrep.rect) {
                return { ok: false, reason: childPrep?.reason || 'missing_target', message: childPrep?.message || 'Вопрос не найден на экране' };
            }

            // Step A2: Instant-scroll top frame so child target sits below sticky header, wait compositor commit, re-measure iframeRect
            const topAlign = await callCaptureFrameRpc(topEntry, 'ALIGN_IFRAME_TARGET', {
                targetFrameSyncId: childEntry.frameSyncId || targetFrameSyncId,
                childRect: childPrep.rect
            });
            if (!topAlign || topAlign.ok !== true || !topAlign.iframeRect) {
                return { ok: false, reason: topAlign?.reason || 'iframe_not_found', message: 'Не удалось найти фрейм вопроса' };
            }

            // Step A3: Strictly re-measure child target after top scroll settled (NEVER fall back to stale childPrep.rect!)
            const childFinal = await callCaptureFrameRpc(childEntry, 'REMEASURE_CHILD_TARGET', {
                questionRef,
                isGroupedBlanks
            });
            if (!childFinal || childFinal.ok !== true || !childFinal.rect) {
                return {
                    ok: false,
                    reason: String(childFinal?.reason || 'remeasure_failed'),
                    message: 'Вопрос не найден на экране'
                };
            }
            const finalChildRect = childFinal.rect;
            const iframeRect = topAlign.iframeRect;
            viewport = topAlign.viewport;
            dpr = Number(topAlign.dpr) > 0 ? Number(topAlign.dpr) : 1;
            const stickyTop = Math.max(0, Number(topAlign.stickyTop || 0));

            cssRect = {
                left: Number(iframeRect.left || 0) + Number(finalChildRect.left || 0),
                top: Number(iframeRect.top || 0) + Number(finalChildRect.top || 0),
                width: Math.max(0, Number(finalChildRect.width || 0)),
                height: Math.max(0, Number(finalChildRect.height || 0))
            };
            clipBounds = {
                left: Math.max(0, Number(iframeRect.left || 0)),
                top: Math.max(stickyTop, Number(iframeRect.top || 0)),
                right: Math.min(Number(viewport?.width || 1280), Number(iframeRect.left || 0) + Math.max(0, Number(iframeRect.width || 0))),
                bottom: Math.min(Number(viewport?.height || 800), Number(iframeRect.top || 0) + Math.max(0, Number(iframeRect.height || 0)))
            };
        }

        // Verify visible intersection (>= 16x16 CSS px) on the final hidden-layout coordinates
        const preCheck = computeWorkerCropRect(cssRect, viewport, dpr, null, clipBounds, CAPTURE_DEFAULT_PADDING_PX);
        if (!preCheck.ok) {
            return { ok: false, reason: 'not_visible', message: 'Вопрос вне видимой области' };
        }

        // Re-verify tab is still active, belongs to same window, and remains on the exact same initial URL
        const tabBeforeShot = await getTabById(tabId);
        if (!tabBeforeShot || tabBeforeShot.active !== true || tabBeforeShot.windowId !== windowId) {
            return { ok: false, reason: 'inactive_tab', message: 'Вкладка не активна' };
        }
        if (String(tabBeforeShot.url || '') !== initialTabUrl || resolveCapturePlatform(tabBeforeShot.url) !== platformKey) {
            return { ok: false, reason: 'url_changed', message: 'Адрес страницы изменился' };
        }

        captureRes = await captureVisibleTabPng(windowId);
    } finally {
        const restorePorts = Array.from(capturePortsByTab.get(tabId) || []).filter((e) => !e.disconnected);
        restorePorts.forEach((entry) => {
            try {
                entry.port.postMessage({ type: 'CAPTURE_RESTORE_UI' });
            } catch (_) {}
        });
    }

    if (!captureRes || captureRes.ok !== true || !captureRes.dataUrl) {
        return {
            ok: false,
            reason: String(captureRes?.error || 'capture_failed'),
            message: 'Не удалось снять экран вкладки'
        };
    }

    // Post-capture verification BEFORE cropping or returning PNG to content script (P1-5):
    // Discard frame immediately if active tab, window, URL, platform, or opt-in consent changed during capture!
    const tabAfterShot = await getTabById(tabId);
    if (!tabAfterShot || tabAfterShot.active !== true || tabAfterShot.windowId !== windowId) {
        return { ok: false, reason: 'tab_changed', message: 'Вкладка изменилась во время снимка' };
    }
    if (String(tabAfterShot.url || '') !== initialTabUrl || resolveCapturePlatform(tabAfterShot.url) !== platformKey) {
        return { ok: false, reason: 'url_changed', message: 'Адрес страницы изменился' };
    }
    const stillOptedIn = await isScreenshotOptedInForPlatform(platformKey);
    if (!stillOptedIn) {
        return { ok: false, reason: 'opt_in_revoked', message: 'Кнопка скриншота отключена в настройках' };
    }

    // Crop strictly inside Service Worker — full-tab PNG NEVER leaves background_worker.js!
    try {
        const cropped = await cropPngDataUrlInWorker(
            captureRes.dataUrl,
            cssRect,
            viewport,
            dpr,
            clipBounds,
            CAPTURE_DEFAULT_PADDING_PX
        );
        if (!cropped || cropped.ok !== true) {
            return cropped;
        }
        // In Chromium, cross-origin child iframes without allow="clipboard-write" cannot call
        // navigator.clipboard.write directly; try writing the ALREADY-CROPPED question PNG from top frame first!
        if (initiatorEntry.frameId !== 0 && topEntry && !topEntry.disconnected) {
            const topClip = await callCaptureFrameRpc(topEntry, 'WRITE_CROPPED_TO_CLIPBOARD', {
                croppedDataUrl: cropped.croppedDataUrl
            }, 2000);
            if (topClip && topClip.ok === true) {
                return {
                    ok: true,
                    copiedByWorkerRelay: true,
                    width: cropped.width,
                    height: cropped.height,
                    crop: cropped.crop,
                    message: 'Скриншот скопирован'
                };
            }
        }
        return cropped;
    } catch (err) {
        return {
            ok: false,
            reason: (err && err.message) ? String(err.message) : 'crop_failed',
            message: 'Не удалось обработать скриншот'
        };
    }
}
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
        return { handledByWorker: false, ok: false, code: 'facade_unavailable', error: 'facade_unavailable' };
    }
    try {
        const op = String(message?.op || '');
        const payload = (message && message.payload && typeof message.payload === 'object')
            ? message.payload
            : (message || {});
        if (op === 'getInstallId') {
            return { ok: true, installId: await facade.getInstallId() };
        }
        if (op === 'getLmsRuntimeRules') {
            const platform = payload.platform;
            if (!['moodle', 'stepik'].includes(platform)) return { ok: false };
            const key = facade.STORAGE_KEY;
            const settings = (await chrome.storage.local.get(key))[key];
            if (!settings || settings.platforms?.[platform]?.enabled === false ||
                settings[platform]?.enabled === false ||
                (platform === 'moodle' && settings.moodle?.providerMode === 'syncshare') ||
                (platform === 'stepik' && settings.stepik?.collectEnabled === false))
                return { ok: false };
            const origin = new URL(ParamExtBuildConfig.openeduApiBaseUrl).origin;
            return { ok: true, rules: await MoodushLmsRuntime.load(chrome.storage.local, fetch.bind(self), origin) };
        }
        if (op === 'patch') {
            const saved = await facade.patchSettingsObject(payload.patch || {});
            return { handledByWorker: true, ok: true, settings: saved };
        }
        if (op === 'ensureMigrated') {
            const res = await facade.ensureMigratedLocal();
            return Object.assign({ handledByWorker: true }, res);
        }
        if (op === 'acceptPrivacyConsent') {
            const res = await facade.acceptPrivacyConsentLocal({
                allowTechnicalDataCollection: payload.allowTechnicalDataCollection === true
            });
            return Object.assign({ handledByWorker: true }, res);
        }
        if (op === 'clearBackendApiBaseUrl') {
            const saved = await facade.clearBackendApiBaseUrl(payload.platform || 'openedu');
            return { handledByWorker: true, ok: true, settings: saved };
        }
        if (op === 'disconnect') {
            const res = await facade.disconnect({
                privateCacheKeys: Array.isArray(payload.privateCacheKeys) ? payload.privateCacheKeys : []
            });
            return Object.assign({ handledByWorker: true }, res);
        }
        if (op === 'commitCredential' || op === 'replaceCredential') {
            const res = await facade.commitCredentialLocal({
                token: payload.token,
                apiBaseUrl: payload.apiBaseUrl,
                backendVersion: payload.backendVersion,
                expectedConnectionRevision: payload.expectedConnectionRevision
            });
            return Object.assign({ handledByWorker: true }, res);
        }
        if (op === 'changeBackendOrigin') {
            const res = await facade.commitBackendOriginChangeLocal({
                apiBaseUrl: payload.apiBaseUrl,
                backendVersion: payload.backendVersion,
                allowDisconnectOnOriginChange: Boolean(payload.allowDisconnectOnOriginChange === true),
                expectedConnectionRevision: payload.expectedConnectionRevision
            });
            return Object.assign({ handledByWorker: true }, res);
        }
        return { handledByWorker: true, ok: false, code: 'unknown_op', error: 'unknown_op' };
    } catch (err) {
        return {
            handledByWorker: true,
            ok: false,
            code: (err && err.code) ? String(err.code) : 'storage_error',
            error: (err && err.message) ? String(err.message) : 'storage_error'
        };
    }
}

if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onConnect && typeof chrome.runtime.onConnect.addListener === 'function') {
    chrome.runtime.onConnect.addListener((port) => {
        if (!port) {
            return;
        }
        if (port.name === CAPTURE_PORT_NAME) {
            const expectedExtId = chrome.runtime?.id;
            const sender = port.sender;
            const tabId = sender?.tab?.id;
            const windowId = sender?.tab?.windowId;
            const frameId = Number.isInteger(sender?.frameId) ? sender.frameId : 0;
            if (
                typeof expectedExtId !== 'string' || !expectedExtId
                || !sender || sender.id !== expectedExtId
                || !sender.tab
                || !Number.isInteger(tabId)
                || !Number.isInteger(windowId)
            ) {
                try { port.disconnect(); } catch (_) {}
                return;
            }
            const entry = {
                port,
                senderId: sender.id,
                tabId,
                windowId,
                frameId,
                frameSyncId: '',
                platform: 'openedu',
                disconnected: false,
                pendingCalls: new Map()
            };
            if (!capturePortsByTab.has(tabId)) {
                capturePortsByTab.set(tabId, new Set());
            }
            capturePortsByTab.get(tabId).add(entry);

            if (port.onDisconnect && typeof port.onDisconnect.addListener === 'function') {
                port.onDisconnect.addListener(() => {
                    entry.disconnected = true;
                    const set = capturePortsByTab.get(tabId);
                    if (set) {
                        set.delete(entry);
                        if (set.size === 0) capturePortsByTab.delete(tabId);
                    }
                    entry.pendingCalls.forEach((pending) => {
                        try { pending.resolve({ ok: false, reason: 'port_disconnected' }); } catch (_) {}
                    });
                    entry.pendingCalls.clear();
                });
            }

            if (port.onMessage && typeof port.onMessage.addListener === 'function') {
                port.onMessage.addListener((msg) => {
                    if (!msg || typeof msg !== 'object') return;
                    if (msg.type === 'CAPTURE_REGISTER') {
                        entry.frameSyncId = String(msg.frameSyncId || '');
                        entry.platform = (msg.platform === 'moodle' || msg.platform === 'stepik') ? msg.platform : 'openedu';
                        return;
                    }
                    if (msg.type === 'CAPTURE_RPC_REPLY') {
                        const callId = String(msg.callId || '');
                        const pending = entry.pendingCalls.get(callId);
                        if (pending) {
                            pending.resolve(msg.result);
                        }
                        return;
                    }
                    if (msg.type === 'CAPTURE_QUESTION') {
                        const requestId = String(msg.requestId || '');
                        handleTrustedCaptureRequest(entry, msg).then((result) => {
                            if (entry.disconnected) return;
                            try {
                                port.postMessage({
                                    type: 'CAPTURE_QUESTION_RESULT',
                                    requestId,
                                    result
                                });
                            } catch (_) {}
                        }, (err) => {
                            if (entry.disconnected) return;
                            try {
                                port.postMessage({
                                    type: 'CAPTURE_QUESTION_RESULT',
                                    requestId,
                                    result: {
                                        ok: false,
                                        reason: (err && err.message) ? String(err.message) : 'capture_error',
                                        message: 'Не удалось снять экран вкладки'
                                    }
                                });
                            } catch (_) {}
                        });
                    }
                });
            }
            return;
        }
        if (port.name !== SETTINGS_PORT_NAME) {
            return;
        }
        const expectedExtId = chrome.runtime?.id;
        if (expectedExtId && (!port.sender || port.sender.id !== expectedExtId)) {
            try { port.disconnect(); } catch (_) {}
            return;
        }
        let disconnected = false;
        if (port.onDisconnect && typeof port.onDisconnect.addListener === 'function') {
            port.onDisconnect.addListener(() => {
                disconnected = true;
            });
        }
        if (port.onMessage && typeof port.onMessage.addListener === 'function') {
            port.onMessage.addListener((msg) => {
                if (!msg || typeof msg !== 'object' || !msg.requestId) {
                    return;
                }
                const requestId = String(msg.requestId);
                handleWorkerSettingsMutate(msg).then((res) => {
                    if (!disconnected) {
                        try {
                            port.postMessage(Object.assign({ requestId }, res));
                        } catch (_) {}
                    }
                }, (err) => {
                    if (!disconnected) {
                        try {
                            port.postMessage({
                                requestId,
                                handledByWorker: true,
                                ok: false,
                                code: 'storage_error',
                                error: (err && err.message) ? String(err.message) : 'storage_error'
                            });
                        } catch (_) {}
                    }
                });
            });
        }
    });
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

    MoodushSettingsFacade.installHeaders(request.url, request.headers).then(headers => fetch(request.url, {
        method: typeof request.method === 'string' ? request.method : 'GET',
        headers,
        body: typeof request.body === 'string' ? request.body : undefined,
        mode: 'cors',
        credentials: 'omit',
        cache: 'no-store',
        redirect: headers['X-Install-Id'] ? 'error' : 'follow',
        referrerPolicy: 'no-referrer',
        signal: controller.signal
    })).then(async (response) => {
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
