/* Declarative rules only. No downloaded executable code. */
(function (root) {
    const defaults = { schemaVersion: 1, selectors: { roots: [], unsupported: [] }, uiNoisePhrases: [], genericInstructionPatterns: [], placeholderOptionPatterns: [], limits: { maxAnswersPerQuestion: 80, maxQuestionsPerBatch: 100 }, flags: { unknownCaptureEnabled: true, applyTelemetryEnabled: true, courseFallbackEnabled: true }, notice: null };
    const key = 'openeduRulesCache', ttl = 6 * 3600000;
    let rules = defaults, cache = null, pending = null;
    function patterns(list) {
        return (Array.isArray(list) ? list : []).slice(0, 60).filter(s => typeof s === 'string' && s.length <= 160 && !/[(){}]|\\[1-9]/.test(s)).filter(s => { try { new RegExp(s, 'i'); return true; } catch (_) { return false; } });
    }
    function validate(value) {
        if (!value || value.schemaVersion !== 1) return defaults;
        const next = JSON.parse(JSON.stringify(defaults));
        for (const name of ['roots', 'unsupported']) next.selectors[name] = (Array.isArray(value.selectors?.[name]) ? value.selectors[name] : []).slice(0, 40).filter(s => typeof s === 'string' && s.length < 240 && (() => { try { root.document?.querySelector(s); return true; } catch (_) { return false; } })());
        next.uiNoisePhrases = (Array.isArray(value.uiNoisePhrases) ? value.uiNoisePhrases : []).filter(s => typeof s === 'string' && s.length <= 120).slice(0, 100);
        for (const name of ['genericInstructionPatterns', 'placeholderOptionPatterns']) next[name] = patterns(value[name]);
        for (const name of Object.keys(next.limits)) next.limits[name] = Math.max(1, Math.min(defaults.limits[name], Number(value.limits?.[name]) || defaults.limits[name]));
        for (const name of Object.keys(next.flags)) if (typeof value.flags?.[name] === 'boolean') next.flags[name] = value.flags[name];
        if (value.notice?.enabled && typeof value.notice.text === 'string') next.notice = { enabled: true, text: value.notice.text.slice(0, 400) };
        return next;
    }
    async function request(request) {
        if (root.chrome?.runtime?.sendMessage) return root.chrome.runtime.sendMessage({ type: 'PARAMEXT_HTTP', request });
        const response = await fetch(request.url, request);
        return { status: response.status, json: response.status === 304 ? null : await response.json(), etag: response.headers.get('etag') };
    }
    async function refresh(baseUrl) {
        if (pending) return pending;
        pending = (async () => {
            try {
                const result = await request({ url: baseUrl.replace(/\/$/, '') + '/v2/openedu/rules', headers: cache?.etag ? { 'If-None-Match': cache.etag } : {} });
                if (result.status === 304 && cache) cache.fetchedAt = Date.now();
                else if (result.status === 200 && result.json?.schemaVersion === 1) cache = { etag: result.etag || '', rulesVersion: result.json.rulesVersion || '', fetchedAt: Date.now(), rules: validate(result.json) };
                else return;
                rules = validate(cache.rules);
                await root.chrome?.storage?.local?.set({ [key]: cache });
                renderNotice();
            } catch (_) { /* Keep last known rules offline. */ }
        })().finally(() => { pending = null; });
        return pending;
    }
    function renderNotice() {
        if (!root.document) return;
        let banner = root.document.getElementById('moodush-rules-notice');
        if (!rules.notice?.enabled) { banner?.remove(); return; }
        if (!banner) { banner = root.document.createElement('aside'); banner.id = 'moodush-rules-notice'; banner.setAttribute('role', 'status'); root.document.body?.prepend(banner); }
        banner.textContent = rules.notice.text;
    }
    async function start(baseUrl) {
        try { cache = (await root.chrome?.storage?.local?.get(key))?.[key]; if (cache) rules = validate(cache.rules); } catch (_) {}
        renderNotice();
        if (!cache || Date.now() - cache.fetchedAt >= ttl) void refresh(baseUrl);
    }
    root.ParamExtOpeneduRules = { get: () => rules, validate, refresh, start, request, status: () => cache, reset: async () => { cache = null; rules = defaults; renderNotice(); await root.chrome?.storage?.local?.remove(key); } };
})(globalThis);
