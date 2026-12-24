(function () {
    let probeEnabled = false;

    // P1-6: Control signal from isolated openedu_content.js — MAIN probe starts DISABLED
    // so disabled OpenEdu never clones, parses, or posts course payloads.
    window.addEventListener('message', (event) => {
        if (event.source !== window) return;
        const data = event.data;
        if (!data || typeof data !== 'object') return;

        if (event.origin !== location.origin) return;
        if (data.type === 'PARAMEXT_OPENEDU_PROBE_CONTROL') {
            probeEnabled = Boolean(data.enabled);
            return;
        }

    });

    // Refresh serialization only; submission remains under LMS control.
    document.addEventListener('PARAMEXT_CAPA_REFRESH', (event) => {
        const wrapper = event.target;
        if (!wrapper.matches?.('.problems-wrapper[data-url]')) return;
        const $ = window.jQuery || window.$;
        if (!wrapper || !$ || typeof window.Problem !== 'function') return;
        try {
            const runtime = Object.create(window.Problem.prototype);
            runtime.el = $(wrapper);
            runtime.inputs = runtime.el.find('input[id^="input_"], select[id^="input_"], textarea[id^="input_"]');
            runtime.refreshAnswers();
        } catch (_) { /* Unsupported CAPA versions retain native input/change. */ }
    });

    const EVENT_TYPE = 'PARAMEXT_OPENEDU_COURSE_PAYLOAD';
    const TARGET_RE = /\/api\/(?:courses\/v2\/blocks\/|courseware\/course\/|courseware\/sequence\/)/;

    function reportCheck(url, status) {
        try {
            const target = new URL(url, location.href);
            if (!probeEnabled || target.origin !== location.origin) return;
            const path = decodeURIComponent(target.pathname);
            const match = path.match(/\/(?:block-v1:[\w.+:@-]+?\+block@)?([\w.-]{1,128})\/handler\/xmodule_handler\/problem_check\/?$/);
            if (match) window.postMessage({
                type: 'PARAMEXT_OPENEDU_PROBLEM_CHECK', blockId: match[1], status: Number(status)
            }, location.origin);
        } catch (_) {}
    }

    function shouldCapture(url) {
        return probeEnabled && TARGET_RE.test(String(url || ''));
    }

    function postPayload(url, payload) {
        if (!probeEnabled || !payload || typeof payload !== 'object') {
            return;
        }
        window.postMessage({
            type: EVENT_TYPE,
            url: String(url || ''),
            payload
        }, location.origin);
    }

    function responseUrl(response, fallback) {
        return String(response?.url || fallback || '');
    }

    if (typeof window.fetch === 'function' && !window.__PARAMEXT_OPENEDU_FETCH_PROBED) {
        window.__PARAMEXT_OPENEDU_FETCH_PROBED = true;
        const nativeFetch = window.fetch.bind(window);
        window.fetch = function paramExtOpeneduFetch(input, init) {
            const requestUrl = typeof input === 'string' ? input : String(input?.url || input || '');
            return nativeFetch(input, init).then((response) => {
                if (!probeEnabled) {
                    return response;
                }
                const finalUrl = responseUrl(response, requestUrl);
                reportCheck(finalUrl, response.status);
                if (shouldCapture(finalUrl)) {
                    try {
                        response.clone().json().then((payload) => {
                            if (!probeEnabled) return;
                            postPayload(finalUrl, payload);
                        }).catch(() => {});
                    } catch (_) {}
                }
                return response;
            });
        };
    }

    if (typeof window.XMLHttpRequest === 'function' && !window.__PARAMEXT_OPENEDU_XHR_PROBED) {
        window.__PARAMEXT_OPENEDU_XHR_PROBED = true;
        const NativeXHR = window.XMLHttpRequest;
        const nativeOpen = NativeXHR.prototype.open;
        const nativeSend = NativeXHR.prototype.send;

        NativeXHR.prototype.open = function paramExtOpeneduXhrOpen(method, url) {
            this.__PARAMEXT_OPENEDU_URL = String(url || '');
            return nativeOpen.apply(this, arguments);
        };

        NativeXHR.prototype.send = function paramExtOpeneduXhrSend() {
            this.addEventListener('load', function () {
                if (!probeEnabled) {
                    return;
                }
                const finalUrl = String(this.responseURL || this.__PARAMEXT_OPENEDU_URL || '');
                reportCheck(finalUrl, this.status);
                if (!shouldCapture(finalUrl)) {
                    return;
                }
                try {
                    const payload = JSON.parse(String(this.responseText || ''));
                    if (!probeEnabled) return;
                    postPayload(finalUrl, payload);
                } catch (_) {}
            }, { once: true });
            return nativeSend.apply(this, arguments);
        };
    }
})();
