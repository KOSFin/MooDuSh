/**
 * MooDuSh Reusable Question Screenshot Module (v3.5.0)
 *
 * Opt-in utility for OpenEdu, Moodle V2, and future LMS adapters:
 * - Connects strictly over the trusted `moodush.capture.v1` extension port
 *   (bypasses chrome.runtime.onMessage & legacy Bus, zero window.postMessage PNG transfer).
 * - Temporarily hides all MooDuSh Shadow hosts via a temporary capture attribute
 *   (matched inside each shadow root after `:host { all: initial !important }`) + 2x rAF,
 *   with a 3000ms local failsafe timer so UI can never stay stuck hidden.
 * - Background Service Worker verifies active tab + opt-in setting, coordinates all frames,
 *   calls chrome.tabs.captureVisibleTab, crops strictly inside SW via OffscreenCanvas,
 *   and returns ONLY the cropped question PNG.
 * - Copies cropped PNG Blob to clipboard via navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
 *   and reports honest failure if clipboard access is denied or target is not visible (< 16px).
 */
(function (root, factory) {
    const api = factory(root);
    if (typeof module === 'object' && module.exports) {
        module.exports = api;
    }
    root.MoodushScreenshot = api;
})(typeof globalThis !== 'undefined' ? globalThis : (typeof self !== 'undefined' ? self : this), function (global) {
    'use strict';

    function stickUI(doc) {
        return doc?.defaultView?.MoodushStickUI || global.MoodushStickUI
            || (typeof module === 'object' && module.exports ? require('./moodush_stick_ui.js') : undefined);
    }

    const CAPTURE_PORT_NAME = 'moodush.capture.v1';
    const DEFAULT_PADDING_PX = 8;
    const MIN_VISIBLE_CSS_PX = 16;
    const DEFAULT_FAILSAFE_MS = 3000;

    function waitTwoFrames(win) {
        const raf = win && typeof win.requestAnimationFrame === 'function'
            ? win.requestAnimationFrame.bind(win)
            : null;
        if (!raf) {
            return new Promise((resolve) => setTimeout(resolve, 32));
        }
        return new Promise((resolve) => {
            let done = false;
            const finish = () => {
                if (done) return;
                done = true;
                resolve();
            };
            const safety = setTimeout(finish, 180);
            raf(() => {
                raf(() => {
                    clearTimeout(safety);
                    finish();
                });
            });
        });
    }

    function waitCompositorCommit(win) {
        return waitTwoFrames(win).then(() => new Promise((resolve) => setTimeout(resolve, 32)));
    }

    function restoreMoodushHostsInDocument(doc, trackedHosts) {
        const { CAPTURE_ATTRIBUTE } = stickUI(doc) || {};
        if (!CAPTURE_ATTRIBUTE) return;
        const seen = new Set();
        const clearEl = (el) => {
            if (!el || seen.has(el)) return;
            seen.add(el);
            try {
                if (typeof el.removeAttribute === 'function') {
                    el.removeAttribute(CAPTURE_ATTRIBUTE);
                }
            } catch (_) {}
        };
        if (Array.isArray(trackedHosts)) {
            trackedHosts.forEach(clearEl);
        }
        if (doc && typeof doc.querySelectorAll === 'function') {
            try {
                doc.querySelectorAll('[' + CAPTURE_ATTRIBUTE + ']').forEach(clearEl);
            } catch (_) {}
        }
    }

    // Strictly single-document ownership: each frame hides and restores ONLY its own document
    // (never traverses iframe.contentDocument, eliminating same-origin double-hide/restore races).
    // Strictly idempotent: NEVER saves 'true' as prior state; restore always removes the capture attribute.
    function hideMoodushHosts(doc, options) {
        const { HOST_SELECTOR, CAPTURE_ATTRIBUTE } = stickUI(doc) || {};
        const trackedHosts = [];
        if (doc && typeof doc.querySelectorAll === 'function') {
            let hosts = [];
            try {
                hosts = Array.from(HOST_SELECTOR ? doc.querySelectorAll(HOST_SELECTOR) : []);
            } catch (_) {
                hosts = [];
            }
            hosts.forEach((host) => {
                if (!host || typeof host.setAttribute !== 'function') return;
                trackedHosts.push(host);
                host.setAttribute(CAPTURE_ATTRIBUTE, 'true');
            });
        }

        let restored = false;
        let failsafeTimer = null;

        function restoreMoodushHosts() {
            if (restored) return;
            restored = true;
            if (failsafeTimer) {
                clearTimeout(failsafeTimer);
                failsafeTimer = null;
            }
            restoreMoodushHostsInDocument(doc, trackedHosts);
        }

        const failsafeMs = Number(options?.failsafeMs);
        if (Number.isFinite(failsafeMs) && failsafeMs > 0) {
            failsafeTimer = setTimeout(restoreMoodushHosts, failsafeMs);
        }

        return restoreMoodushHosts;
    }

    function measureStickyHeaderHeight(doc, win) {
        if (!doc || !win || typeof win.getComputedStyle !== 'function') return 0;
        const vw = Math.max(1, Number(win.innerWidth) || 1280);
        let maxBottom = 0;
        try {
            const candidates = doc.querySelectorAll('header, nav, [role="banner"], .sticky-header, .site-header, .learning-header, .course-header, [style*="sticky"], [style*="fixed"]');
            candidates.forEach((el) => {
                if (!el || typeof el.getBoundingClientRect !== 'function') return;
                const selector = stickUI(doc)?.HOST_SELECTOR;
                if (selector && el.closest?.(selector)) return;
                const cs = win.getComputedStyle(el);
                if (!cs) return;
                const pos = cs.position;
                if (pos !== 'fixed' && pos !== 'sticky') return;
                if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return;
                const rect = el.getBoundingClientRect();
                if (rect.top <= 4 && rect.bottom > 0 && rect.bottom <= 160 && rect.width >= vw * 0.45) {
                    if (rect.bottom > maxBottom) maxBottom = rect.bottom;
                }
            });
        } catch (_) {}
        return Math.min(160, Math.max(0, Math.ceil(maxBottom)));
    }

    function computeCropRect(targetRect, viewport, dpr, imageSize, paddingPx, clipBounds) {
        const pad = Number.isFinite(Number(paddingPx)) ? Math.max(0, Number(paddingPx)) : DEFAULT_PADDING_PX;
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

        const rawLeft = Number(targetRect?.left ?? 0);
        const rawTop = Number(targetRect?.top ?? 0);
        const rawWidth = Math.max(0, Number(targetRect?.width ?? 0));
        const rawHeight = Math.max(0, Number(targetRect?.height ?? 0));
        const rawRight = rawLeft + rawWidth;
        const rawBottom = rawTop + rawHeight;

        const visLeft = Math.max(clipLeft, rawLeft);
        const visTop = Math.max(clipTop, rawTop);
        const visRight = Math.min(clipRight, rawRight);
        const visBottom = Math.min(clipBottom, rawBottom);
        const visW = visRight - visLeft;
        const visH = visBottom - visTop;

        if (visW < MIN_VISIBLE_CSS_PX || visH < MIN_VISIBLE_CSS_PX) {
            return {
                ok: false,
                reason: 'not_visible',
                sx: 0,
                sy: 0,
                sw: 0,
                sh: 0,
                scaleX,
                scaleY,
                visW,
                visH
            };
        }

        const cssLeft = Math.max(clipLeft, visLeft - pad);
        const cssTop = Math.max(clipTop, visTop - pad);
        const cssRight = Math.min(clipRight, visRight + pad);
        const cssBottom = Math.min(clipBottom, visBottom + pad);

        const sx = Math.max(0, Math.min(imgW - 1, Math.floor(cssLeft * scaleX)));
        const sy = Math.max(0, Math.min(imgH - 1, Math.floor(cssTop * scaleY)));
        const ex = Math.max(sx + 1, Math.min(imgW, Math.ceil(cssRight * scaleX)));
        const ey = Math.max(sy + 1, Math.min(imgH, Math.ceil(cssBottom * scaleY)));

        return {
            ok: true,
            sx,
            sy,
            sw: Math.max(1, ex - sx),
            sh: Math.max(1, ey - sy),
            scaleX,
            scaleY,
            visW,
            visH
        };
    }

    function pngDataUrlToBlob(dataUrl, win) {
        const str = String(dataUrl || '');
        const commaIdx = str.indexOf(',');
        if (!str.startsWith('data:image/png;base64,') || commaIdx < 0) {
            throw new Error('invalid_png_data_url');
        }
        const b64 = str.slice(commaIdx + 1);
        const atobFn = (win && typeof win.atob === 'function')
            ? win.atob.bind(win)
            : (typeof atob === 'function' ? atob : null);
        if (!atobFn) {
            throw new Error('atob_unavailable');
        }
        const binary = atobFn(b64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) {
            bytes[i] = binary.charCodeAt(i);
        }
        const BlobCtor = (win && typeof win.Blob === 'function') ? win.Blob : (typeof Blob === 'function' ? Blob : null);
        if (!BlobCtor) {
            throw new Error('blob_unavailable');
        }
        return new BlobCtor([bytes], { type: 'image/png' });
    }

    function loadDataUrlImage(win, dataUrl) {
        return new Promise((resolve, reject) => {
            const ImgCtor = (win && typeof win.Image === 'function') ? win.Image : (typeof Image === 'function' ? Image : null);
            if (!ImgCtor) {
                reject(new Error('image_loader_unavailable'));
                return;
            }
            const img = new ImgCtor();
            img.onload = () => resolve(img);
            img.onerror = () => reject(new Error('image_decode_failed'));
            img.src = dataUrl;
        });
    }

    function cropDataUrlToPngBlob(doc, win, dataUrl, targetRect, viewport, dpr, paddingPx, loadImageFn, clipBounds) {
        const loader = typeof loadImageFn === 'function'
            ? loadImageFn
            : (src) => loadDataUrlImage(win, src);

        return Promise.resolve().then(() => loader(dataUrl)).then((img) => {
            const imgW = Number(img?.naturalWidth || img?.width || 0);
            const imgH = Number(img?.naturalHeight || img?.height || 0);
            if (!imgW || !imgH) {
                throw new Error('empty_screenshot_image');
            }
            const crop = computeCropRect(targetRect, viewport, dpr, { width: imgW, height: imgH }, paddingPx, clipBounds);
            if (!crop.ok) {
                const err = new Error('not_visible');
                err.code = 'not_visible';
                throw err;
            }
            const canvas = doc.createElement('canvas');
            canvas.width = crop.sw;
            canvas.height = crop.sh;
            const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
            if (!ctx || typeof ctx.drawImage !== 'function') {
                throw new Error('canvas_context_unavailable');
            }
            ctx.drawImage(img, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, crop.sw, crop.sh);
            return new Promise((resolve, reject) => {
                if (typeof canvas.toBlob === 'function') {
                    canvas.toBlob((blob) => {
                        if (blob) resolve({ blob, crop });
                        else reject(new Error('canvas_blob_failed'));
                    }, 'image/png');
                    return;
                }
                reject(new Error('canvas_to_blob_unavailable'));
            });
        });
    }

    async function writePngBlobToClipboard(win, blob, clipboardWriteFn) {
        if (typeof clipboardWriteFn === 'function') {
            await clipboardWriteFn(blob);
            return { ok: true };
        }
        const nav = (win && win.navigator) || (typeof navigator !== 'undefined' ? navigator : null);
        const ClipboardItemCtor = (win && typeof win.ClipboardItem === 'function')
            ? win.ClipboardItem
            : (typeof ClipboardItem === 'function' ? ClipboardItem : null);
        if (!nav || !nav.clipboard || typeof nav.clipboard.write !== 'function' || !ClipboardItemCtor) {
            return {
                ok: false,
                reason: 'clipboard_unsupported',
                message: 'Не удалось скопировать в буфер'
            };
        }
        try {
            const item = new ClipboardItemCtor({ 'image/png': blob });
            await nav.clipboard.write([item]);
            return { ok: true };
        } catch (_) {
            return {
                ok: false,
                reason: 'clipboard_denied',
                message: 'Не удалось скопировать в буфер'
            };
        }
    }

    function ensureElementInViewportInstant(targetElement, win) {
        if (!targetElement || typeof targetElement.getBoundingClientRect !== 'function') return false;
        const rect = targetElement.getBoundingClientRect();
        const vh = Math.max(200, Number(win?.innerHeight) || 768);
        const stickyTop = measureStickyHeaderHeight(targetElement.ownerDocument, win);
        const clipped = rect.top < stickyTop + 8 || rect.bottom > vh - 12;
        if (!clipped) return false;
        try {
            if (typeof targetElement.scrollIntoView === 'function') {
                targetElement.scrollIntoView({ behavior: 'instant', block: 'center' });
                return true;
            }
        } catch (_) {
            try {
                targetElement.scrollIntoView({ behavior: 'auto', block: 'center' });
                return true;
            } catch (__) {
                try { targetElement.scrollIntoView(); return true; } catch (___) {}
            }
        }
        return false;
    }

    function createCapturePortClient(options) {
        const opts = options && typeof options === 'object' ? options : {};
        const doc = opts.document || (typeof document !== 'undefined' ? document : null);
        const win = opts.window || doc?.defaultView || (typeof window !== 'undefined' ? window : null);
        const platform = (opts.platform === 'moodle' || opts.platform === 'stepik') ? opts.platform : 'openedu';
        const frameSyncId = String(opts.frameSyncId || '');
        const rpcHandlers = opts.rpcHandlers && typeof opts.rpcHandlers === 'object' ? opts.rpcHandlers : {};
        const runtimeChrome = opts.chrome || (typeof chrome !== 'undefined' ? chrome : null);

        let port = null;
        let activeRestoreFn = null;
        let reconnectTimer = null;
        let reqSeq = 0;
        const pendingRequests = new Map();

        function restoreLocalUi() {
            if (typeof activeRestoreFn === 'function') {
                const fn = activeRestoreFn;
                activeRestoreFn = null;
                fn();
            } else {
                restoreMoodushHostsInDocument(doc);
            }
        }

        function handleIncomingPortMessage(msg) {
            if (!msg || typeof msg !== 'object') return;
            if (msg.type === 'CAPTURE_RESTORE_UI') {
                restoreLocalUi();
                return;
            }
            if (msg.type === 'CAPTURE_QUESTION_RESULT') {
                const reqId = String(msg.requestId || '');
                const pending = pendingRequests.get(reqId);
                if (pending) {
                    pending.resolve(msg.result || { ok: false, reason: 'empty_result', message: 'Не удалось снять экран вкладки' });
                }
                return;
            }
            if (msg.type === 'CAPTURE_RPC') {
                const callId = String(msg.callId || '');
                const action = String(msg.action || '');
                const payload = msg.payload && typeof msg.payload === 'object' ? msg.payload : {};
                const sendReply = (result) => {
                    if (!port) return;
                    try {
                        port.postMessage({
                            type: 'CAPTURE_RPC_REPLY',
                            callId,
                            result: result || { ok: false }
                        });
                    } catch (_) {}
                };

                if (action === 'HIDE_UI') {
                    // Idempotently replace failsafe timer and keep capturing attr set cleanly (no flash!)
                    if (typeof activeRestoreFn === 'function') {
                        const prevFn = activeRestoreFn;
                        activeRestoreFn = null;
                        // Only clear old timer; immediately re-apply in hideMoodushHosts
                        prevFn();
                    }
                    const failsafeMs = Number(payload.failsafeMs) > 0 ? Number(payload.failsafeMs) : DEFAULT_FAILSAFE_MS;
                    activeRestoreFn = hideMoodushHosts(doc, { failsafeMs });
                    waitCompositorCommit(win).then(() => sendReply({ ok: true }), () => sendReply({ ok: false, reason: 'hide_wait_failed' }));
                    return;
                }

                if (action === 'WRITE_CROPPED_TO_CLIPBOARD') {
                    try {
                        const blob = pngDataUrlToBlob(payload.croppedDataUrl, win);
                        writePngBlobToClipboard(win, blob).then(sendReply, () => sendReply({ ok: false, reason: 'clipboard_denied' }));
                    } catch (_) {
                        sendReply({ ok: false, reason: 'invalid_png' });
                    }
                    return;
                }

                const handler = rpcHandlers[action];
                if (typeof handler !== 'function') {
                    sendReply({ ok: false, reason: 'unsupported_rpc' });
                    return;
                }
                Promise.resolve()
                    .then(() => handler(payload))
                    .then(sendReply, (err) => sendReply({ ok: false, reason: err?.message || 'rpc_error' }));
            }
        }

        function connect() {
            if (port) return port;
            if (!runtimeChrome || !runtimeChrome.runtime || typeof runtimeChrome.runtime.connect !== 'function') {
                return null;
            }
            try {
                const nextPort = runtimeChrome.runtime.connect({ name: CAPTURE_PORT_NAME });
                port = nextPort;
                if (nextPort.onMessage && typeof nextPort.onMessage.addListener === 'function') {
                    nextPort.onMessage.addListener(handleIncomingPortMessage);
                }
                if (nextPort.onDisconnect && typeof nextPort.onDisconnect.addListener === 'function') {
                    nextPort.onDisconnect.addListener(() => {
                        if (port === nextPort) {
                            port = null;
                        }
                        restoreLocalUi();
                        pendingRequests.forEach((pending) => {
                            try {
                                pending.resolve({
                                    ok: false,
                                    reason: 'port_disconnected',
                                    message: 'Не удалось снять экран вкладки'
                                });
                            } catch (_) {}
                        });
                        pendingRequests.clear();
                        if (!reconnectTimer && (!doc || doc.visibilityState !== 'hidden')) {
                            reconnectTimer = setTimeout(() => {
                                reconnectTimer = null;
                                connect();
                            }, 1200);
                        }
                    });
                }
                nextPort.postMessage({
                    type: 'CAPTURE_REGISTER',
                    frameSyncId,
                    platform
                });
                return nextPort;
            } catch (_) {
                port = null;
                return null;
            }
        }

        async function captureQuestionViaPort(captureOpts) {
            const cOpts = captureOpts && typeof captureOpts === 'object' ? captureOpts : {};
            if (cOpts.isTrusted !== true) {
                return {
                    ok: false,
                    reason: 'untrusted_event',
                    message: 'Скриншот доступен только по клику пользователя'
                };
            }
            const activePort = connect();
            if (!activePort) {
                return {
                    ok: false,
                    reason: 'runtime_unavailable',
                    message: 'Не удалось снять экран вкладки'
                };
            }
            const requestId = 'cap_req_' + (++reqSeq) + '_' + Date.now();
            const workerRes = await new Promise((resolve) => {
                const timer = setTimeout(() => {
                    pendingRequests.delete(requestId);
                    restoreLocalUi();
                    resolve({
                        ok: false,
                        reason: 'capture_timeout',
                        message: 'Не удалось снять экран вкладки'
                    });
                }, 6000);
                pendingRequests.set(requestId, {
                    resolve(res) {
                        clearTimeout(timer);
                        pendingRequests.delete(requestId);
                        resolve(res);
                    }
                });
                try {
                    activePort.postMessage({
                        type: 'CAPTURE_QUESTION',
                        requestId,
                        platform,
                        target: cOpts.target || { mode: 'local' }
                    });
                } catch (_) {
                    clearTimeout(timer);
                    pendingRequests.delete(requestId);
                    resolve({
                        ok: false,
                        reason: 'post_failed',
                        message: 'Не удалось снять экран вкладки'
                    });
                }
            });

            if (!workerRes || workerRes.ok !== true) {
                return {
                    ok: false,
                    reason: String(workerRes?.reason || 'capture_failed'),
                    message: String(workerRes?.message || 'Не удалось снять экран вкладки')
                };
            }

            if (workerRes.copiedByWorkerRelay === true) {
                return {
                    ok: true,
                    width: Number(workerRes.width || workerRes.crop?.sw || 0),
                    height: Number(workerRes.height || workerRes.crop?.sh || 0),
                    crop: workerRes.crop || null,
                    message: 'Скриншот скопирован'
                };
            }

            if (typeof workerRes.croppedDataUrl !== 'string' || !workerRes.croppedDataUrl) {
                return {
                    ok: false,
                    reason: String(workerRes?.reason || 'capture_failed'),
                    message: String(workerRes?.message || 'Не удалось снять экран вкладки')
                };
            }

            let blob;
            try {
                blob = pngDataUrlToBlob(workerRes.croppedDataUrl, win);
            } catch (_) {
                return {
                    ok: false,
                    reason: 'invalid_png',
                    message: 'Не удалось обработать скриншот'
                };
            }

            const clipRes = await writePngBlobToClipboard(win, blob, cOpts.clipboardWriteFn);
            if (!clipRes || clipRes.ok !== true) {
                return {
                    ok: false,
                    reason: clipRes?.reason || 'clipboard_denied',
                    message: clipRes?.message || 'Не удалось скопировать в буфер'
                };
            }

            return {
                ok: true,
                width: Number(workerRes.width || workerRes.crop?.sw || 0),
                height: Number(workerRes.height || workerRes.crop?.sh || 0),
                crop: workerRes.crop || null,
                message: 'Скриншот скопирован'
            };
        }

        function disconnect() {
            if (reconnectTimer) {
                clearTimeout(reconnectTimer);
                reconnectTimer = null;
            }
            restoreLocalUi();
            if (port) {
                try { port.disconnect(); } catch (_) {}
                port = null;
            }
            if (pendingRequests.size > 0) {
                const pendingList = Array.from(pendingRequests.values());
                pendingRequests.clear();
                pendingList.forEach((pending) => {
                    try {
                        pending.resolve({
                            ok: false,
                            reason: 'port_disconnected',
                            message: 'Не удалось снять экран вкладки'
                        });
                    } catch (_) {}
                });
            }
        }

        // Eagerly register this frame with the worker so multi-frame HIDE_UI / child RPC works immediately.
        connect();

        return {
            connect,
            disconnect,
            captureQuestionViaPort,
            isConnected: () => Boolean(port)
        };
    }

    async function captureQuestionScreenshot(options) {
        const opts = options && typeof options === 'object' ? options : {};
        const doc = opts.document || opts.targetElement?.ownerDocument || (typeof document !== 'undefined' ? document : null);
        const win = opts.window || doc?.defaultView || (typeof window !== 'undefined' ? window : null);
        if (!doc || !win) {
            return { ok: false, reason: 'missing_document', message: 'Не удалось сделать скриншот' };
        }
        if (typeof opts.captureVisibleTabFn !== 'function') {
            return { ok: false, reason: 'capture_port_required', message: 'Не удалось снять экран вкладки' };
        }

        const padding = Number.isFinite(Number(opts.padding)) ? Math.max(0, Number(opts.padding)) : DEFAULT_PADDING_PX;

        if (opts.targetElement && opts.skipScroll !== true) {
            const didScroll = ensureElementInViewportInstant(opts.targetElement, win);
            if (didScroll) {
                await waitTwoFrames(win);
            }
        }

        let cssRect = null;
        if (opts.rect && typeof opts.rect === 'object') {
            let left = Number(opts.rect.left || 0);
            let top = Number(opts.rect.top || 0);
            if (opts.iframeElement && typeof opts.iframeElement.getBoundingClientRect === 'function') {
                const iframeRect = opts.iframeElement.getBoundingClientRect();
                left += Number(iframeRect.left || 0);
                top += Number(iframeRect.top || 0);
            }
            cssRect = {
                left,
                top,
                width: Math.max(0, Number(opts.rect.width || 0)),
                height: Math.max(0, Number(opts.rect.height || 0))
            };
        } else if (opts.targetElement && typeof opts.targetElement.getBoundingClientRect === 'function') {
            const r = opts.targetElement.getBoundingClientRect();
            cssRect = {
                left: Number(r.left || 0),
                top: Number(r.top || 0),
                width: Math.max(0, Number(r.width || 0)),
                height: Math.max(0, Number(r.height || 0))
            };
        }

        const viewport = opts.viewport && typeof opts.viewport === 'object'
            ? { width: Math.max(1, Number(opts.viewport.width) || 1), height: Math.max(1, Number(opts.viewport.height) || 1) }
            : { width: Math.max(1, Number(win.innerWidth) || 1280), height: Math.max(1, Number(win.innerHeight) || 800) };
        const dpr = Number.isFinite(Number(opts.devicePixelRatio)) && Number(opts.devicePixelRatio) > 0
            ? Number(opts.devicePixelRatio)
            : (Number.isFinite(Number(win.devicePixelRatio)) && Number(win.devicePixelRatio) > 0 ? Number(win.devicePixelRatio) : 1);

        if (!cssRect) {
            return { ok: false, reason: 'missing_target_rect', message: 'Вопрос не найден на экране' };
        }
        const preCheck = computeCropRect(cssRect, viewport, dpr, null, padding, opts.clipBounds);
        if (!preCheck.ok) {
            return { ok: false, reason: 'not_visible', message: 'Вопрос вне видимой области' };
        }

        let restoreHosts = null;
        let captureRes = null;
        try {
            restoreHosts = hideMoodushHosts(doc, { failsafeMs: DEFAULT_FAILSAFE_MS });
            if (typeof opts.onBeforeHide === 'function') {
                await Promise.resolve(opts.onBeforeHide());
            }
            await waitTwoFrames(win);
            captureRes = await Promise.resolve().then(() => opts.captureVisibleTabFn());
        } catch (err) {
            captureRes = { ok: false, error: err?.message || 'capture_failed' };
        } finally {
            if (typeof restoreHosts === 'function') {
                restoreHosts();
            }
            if (typeof opts.onAfterRestore === 'function') {
                try {
                    await Promise.resolve(opts.onAfterRestore());
                } catch (_) {}
            }
        }

        if (!captureRes || captureRes.ok !== true || typeof captureRes.dataUrl !== 'string' || !captureRes.dataUrl) {
            return {
                ok: false,
                reason: String(captureRes?.error || 'capture_failed'),
                message: 'Не удалось снять экран вкладки'
            };
        }

        let cropped;
        try {
            cropped = await cropDataUrlToPngBlob(
                doc,
                win,
                captureRes.dataUrl,
                cssRect,
                viewport,
                dpr,
                padding,
                opts.loadImageFn,
                opts.clipBounds
            );
        } catch (err) {
            const isNotVis = err?.code === 'not_visible' || err?.message === 'not_visible';
            return {
                ok: false,
                reason: String(err?.message || 'crop_failed'),
                message: isNotVis ? 'Вопрос вне видимой области' : 'Не удалось обработать скриншот'
            };
        }

        const clipRes = await writePngBlobToClipboard(win, cropped.blob, opts.clipboardWriteFn);
        if (!clipRes || clipRes.ok !== true) {
            return {
                ok: false,
                reason: clipRes?.reason || 'clipboard_denied',
                message: clipRes?.message || 'Не удалось скопировать в буфер'
            };
        }

        return {
            ok: true,
            width: cropped.crop.sw,
            height: cropped.crop.sh,
            crop: cropped.crop,
            message: 'Скриншот скопирован'
        };
    }

    return {
        CAPTURE_PORT_NAME,
        DEFAULT_PADDING_PX,
        MIN_VISIBLE_CSS_PX,
        computeCropRect,
        hideMoodushHosts,
        measureStickyHeaderHeight,
        waitTwoFrames,
        waitCompositorCommit,
        restoreMoodushHostsInDocument,
        pngDataUrlToBlob,
        writePngBlobToClipboard,
        createCapturePortClient,
        captureQuestionScreenshot
    };
});
