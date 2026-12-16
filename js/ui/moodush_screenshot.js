/**
 * MooDuSh Reusable Question Screenshot Module (v3.4.0)
 *
 * Opt-in utility for OpenEdu, Moodle V2, and future LMS adapters:
 * - Scrolls target question into view if partially clipped.
 * - Temporarily hides all MooDuSh UI hosts ([data-moodush-host], [data-moodush-inline-host])
 *   via visibility: hidden !important + 2x requestAnimationFrame.
 * - Captures visible tab via background worker MOODUSH_CAPTURE_VISIBLE_TAB (zero extra permissions).
 * - Immediately restores MooDuSh UI visibility in finally.
 * - Crops PNG on an offscreen <canvas> around target rect (+8px padding, DPR-aware, clamped).
 * - Copies PNG Blob to clipboard via navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
 *   and reports honest failure if clipboard access is denied or unsupported.
 */
(function (root, factory) {
    const api = factory(root);
    if (typeof module === 'object' && module.exports) {
        module.exports = api;
    }
    root.MoodushScreenshot = api;
})(typeof globalThis !== 'undefined' ? globalThis : (typeof self !== 'undefined' ? self : this), function (global) {
    'use strict';

    const MOODUSH_HOST_SELECTOR = '[data-moodush-host], [data-moodush-inline-host]';
    const DEFAULT_PADDING_PX = 8;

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
            // Safety timer in case tab is backgrounded and rAF is throttled.
            const safety = setTimeout(finish, 180);
            raf(() => {
                raf(() => {
                    clearTimeout(safety);
                    finish();
                });
            });
        });
    }

    function collectTargetDocuments(rootDoc) {
        const docs = [];
        const seen = new Set();
        const visit = (doc) => {
            if (!doc || seen.has(doc) || typeof doc.querySelectorAll !== 'function') return;
            seen.add(doc);
            docs.push(doc);
            try {
                doc.querySelectorAll('iframe, frame').forEach((frame) => {
                    try {
                        if (frame.contentDocument) visit(frame.contentDocument);
                    } catch (_) {
                        // Cross-origin frame handled separately via postMessage.
                    }
                });
            } catch (_) {}
        };
        visit(rootDoc);
        return docs;
    }

    function hideMoodushHosts(rootDoc) {
        const saved = [];
        const docs = collectTargetDocuments(rootDoc);
        docs.forEach((doc) => {
            let hosts = [];
            try {
                hosts = Array.from(doc.querySelectorAll(MOODUSH_HOST_SELECTOR));
            } catch (_) {
                hosts = [];
            }
            hosts.forEach((host) => {
                if (!host || !host.style) return;
                saved.push({
                    el: host,
                    prevValue: host.style.getPropertyValue('visibility'),
                    prevPriority: host.style.getPropertyPriority('visibility')
                });
                host.style.setProperty('visibility', 'hidden', 'important');
            });
        });
        let restored = false;
        return function restoreMoodushHosts() {
            if (restored) return;
            restored = true;
            saved.forEach(({ el, prevValue, prevPriority }) => {
                try {
                    if (!el || !el.style) return;
                    if (prevValue) {
                        el.style.setProperty('visibility', prevValue, prevPriority || '');
                    } else {
                        el.style.removeProperty('visibility');
                    }
                } catch (_) {}
            });
        };
    }

    function computeCropRect(targetRect, viewport, dpr, imageSize, paddingPx) {
        const pad = Number.isFinite(Number(paddingPx)) ? Math.max(0, Number(paddingPx)) : DEFAULT_PADDING_PX;
        const vw = Math.max(1, Number(viewport?.width) || 1);
        const vh = Math.max(1, Number(viewport?.height) || 1);
        const fallbackDpr = Number.isFinite(Number(dpr)) && Number(dpr) > 0 ? Number(dpr) : 1;
        const imgW = Math.max(1, Math.round(Number(imageSize?.width) || Math.round(vw * fallbackDpr)));
        const imgH = Math.max(1, Math.round(Number(imageSize?.height) || Math.round(vh * fallbackDpr)));

        const scaleX = Number(imageSize?.width) > 0 ? (imgW / vw) : fallbackDpr;
        const scaleY = Number(imageSize?.height) > 0 ? (imgH / vh) : fallbackDpr;

        const rawLeft = Number(targetRect?.left ?? 0);
        const rawTop = Number(targetRect?.top ?? 0);
        const rawWidth = Math.max(0, Number(targetRect?.width ?? 0));
        const rawHeight = Math.max(0, Number(targetRect?.height ?? 0));
        const rawRight = rawLeft + rawWidth;
        const rawBottom = rawTop + rawHeight;

        const cssLeft = Math.max(0, Math.min(vw, rawLeft - pad));
        const cssTop = Math.max(0, Math.min(vh, rawTop - pad));
        const cssRight = Math.max(cssLeft, Math.min(vw, rawRight + pad));
        const cssBottom = Math.max(cssTop, Math.min(vh, rawBottom + pad));

        const sx = Math.max(0, Math.min(imgW - 1, Math.floor(cssLeft * scaleX)));
        const sy = Math.max(0, Math.min(imgH - 1, Math.floor(cssTop * scaleY)));
        const ex = Math.max(sx + 1, Math.min(imgW, Math.ceil(cssRight * scaleX)));
        const ey = Math.max(sy + 1, Math.min(imgH, Math.ceil(cssBottom * scaleY)));

        return {
            sx,
            sy,
            sw: Math.max(1, ex - sx),
            sh: Math.max(1, ey - sy),
            scaleX,
            scaleY
        };
    }

    function requestVisibleTabCapture(captureVisibleTabFn) {
        if (typeof captureVisibleTabFn === 'function') {
            return Promise.resolve().then(() => captureVisibleTabFn());
        }
        return new Promise((resolve) => {
            try {
                if (typeof chrome === 'undefined' || !chrome.runtime || typeof chrome.runtime.sendMessage !== 'function') {
                    resolve({ ok: false, error: 'runtime_unavailable' });
                    return;
                }
                chrome.runtime.sendMessage({ type: 'MOODUSH_CAPTURE_VISIBLE_TAB' }, (response) => {
                    const lastError = chrome.runtime?.lastError;
                    if (lastError) {
                        resolve({ ok: false, error: lastError.message || 'capture_failed' });
                        return;
                    }
                    resolve(response || { ok: false, error: 'empty_response' });
                });
            } catch (err) {
                resolve({ ok: false, error: err?.message || 'capture_exception' });
            }
        });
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

    function cropDataUrlToPngBlob(doc, win, dataUrl, targetRect, viewport, dpr, paddingPx, loadImageFn) {
        const loader = typeof loadImageFn === 'function'
            ? loadImageFn
            : (src) => loadDataUrlImage(win, src);

        return Promise.resolve().then(() => loader(dataUrl)).then((img) => {
            const imgW = Number(img?.naturalWidth || img?.width || 0);
            const imgH = Number(img?.naturalHeight || img?.height || 0);
            if (!imgW || !imgH) {
                throw new Error('empty_screenshot_image');
            }
            const crop = computeCropRect(targetRect, viewport, dpr, { width: imgW, height: imgH }, paddingPx);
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

    function ensureElementInViewport(targetElement, win) {
        if (!targetElement || typeof targetElement.getBoundingClientRect !== 'function') return false;
        const rect = targetElement.getBoundingClientRect();
        const vh = Math.max(200, Number(win?.innerHeight) || 768);
        const clipped = rect.top < 12 || rect.bottom > vh - 12;
        if (!clipped) return false;
        try {
            if (typeof targetElement.scrollIntoView === 'function') {
                targetElement.scrollIntoView({ behavior: 'auto', block: 'center' });
                return true;
            }
        } catch (_) {
            try {
                targetElement.scrollIntoView();
                return true;
            } catch (__) {}
        }
        return false;
    }

    async function captureQuestionScreenshot(options) {
        const opts = options && typeof options === 'object' ? options : {};
        const doc = opts.document || opts.targetElement?.ownerDocument || (typeof document !== 'undefined' ? document : null);
        const win = opts.window || doc?.defaultView || (typeof window !== 'undefined' ? window : null);
        if (!doc || !win) {
            return { ok: false, reason: 'missing_document', message: 'Не удалось сделать скриншот' };
        }

        const padding = Number.isFinite(Number(opts.padding)) ? Math.max(0, Number(opts.padding)) : DEFAULT_PADDING_PX;

        if (opts.targetElement && opts.skipScroll !== true) {
            const didScroll = ensureElementInViewport(opts.targetElement, win);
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

        if (!cssRect || cssRect.width < 2 || cssRect.height < 2) {
            return { ok: false, reason: 'missing_target_rect', message: 'Вопрос не найден на экране' };
        }

        const viewport = opts.viewport && typeof opts.viewport === 'object'
            ? { width: Math.max(1, Number(opts.viewport.width) || 1), height: Math.max(1, Number(opts.viewport.height) || 1) }
            : { width: Math.max(1, Number(win.innerWidth) || 1280), height: Math.max(1, Number(win.innerHeight) || 800) };
        const dpr = Number.isFinite(Number(opts.devicePixelRatio)) && Number(opts.devicePixelRatio) > 0
            ? Number(opts.devicePixelRatio)
            : (Number.isFinite(Number(win.devicePixelRatio)) && Number(win.devicePixelRatio) > 0 ? Number(win.devicePixelRatio) : 1);

        let restoreHosts = null;
        let captureRes = null;
        try {
            restoreHosts = hideMoodushHosts(doc);
            if (typeof opts.onBeforeHide === 'function') {
                await Promise.resolve(opts.onBeforeHide());
            }
            await waitTwoFrames(win);
            captureRes = await requestVisibleTabCapture(opts.captureVisibleTabFn);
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
                opts.loadImageFn
            );
        } catch (err) {
            return {
                ok: false,
                reason: String(err?.message || 'crop_failed'),
                message: 'Не удалось обработать скриншот'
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
        MOODUSH_HOST_SELECTOR,
        DEFAULT_PADDING_PX,
        computeCropRect,
        hideMoodushHosts,
        captureQuestionScreenshot
    };
});
