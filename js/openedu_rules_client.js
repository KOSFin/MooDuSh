/* Declarative rules only. No downloaded executable code. */
(function (root) {
    const defaults = { schemaVersion: 1, selectors: { extraQuestionRoots: [], extraPromptSelectors: [], extraUnsupportedSelectors: [], extraTableRootSelectors: [] }, uiNoisePhrases: [], genericInstructionPatterns: [], placeholderOptionPatterns: [], limits: { maxAnswersPerQuestion: 80, maxQuestionsPerBatch: 100, unknownCaptureMaxBytes: 24000 }, flags: { unknownCaptureEnabled: true, applyTelemetryEnabled: true, courseFallbackEnabled: true, autoSolveVerifiedOnlyDefault: true }, notice: null };
    const key = 'openeduRulesCache', ttl = 6 * 3600000;
    let rules = defaults, cache = null, pending = null;
    function patterns(list) {
        return (Array.isArray(list) ? list : []).slice(0, 60).filter(s => typeof s === 'string' && s.length <= 200 && !/\([^()]*[+*][^()]*\)[+*{]|\\[1-9]|\(\?<[=!]/.test(s)).filter(s => { try { new RegExp(s, 'i'); return true; } catch (_) { return false; } });
    }
    function validate(value) {
        if (!value || value.schemaVersion !== 1) return defaults;
        const next = JSON.parse(JSON.stringify(defaults));
        for (const name of Object.keys(next.selectors)) next.selectors[name] = (Array.isArray(value.selectors?.[name]) ? value.selectors[name] : []).slice(0, 50).filter(s => typeof s === 'string' && s.length <= 240 && (() => { try { root.document?.querySelector(s); return true; } catch (_) { return false; } })());
        next.uiNoisePhrases = (Array.isArray(value.uiNoisePhrases) ? value.uiNoisePhrases : []).filter(s => typeof s === 'string' && s.length <= 200).slice(0, 200);
        for (const name of ['genericInstructionPatterns', 'placeholderOptionPatterns']) next[name] = patterns(value[name]);
        for (const name of Object.keys(next.limits)) next.limits[name] = Math.max(1, Math.min(({maxAnswersPerQuestion:500,maxQuestionsPerBatch:200,unknownCaptureMaxBytes:65536})[name], Number(value.limits?.[name]) || defaults.limits[name]));
        for (const name of Object.keys(next.flags)) if (typeof value.flags?.[name] === 'boolean') next.flags[name] = value.flags[name];
        if (value.notice?.enabled && typeof value.notice.text === 'string') next.notice = { enabled: true, level: ['info', 'warning', 'danger'].includes(value.notice.level) ? value.notice.level : 'info', text: value.notice.text.slice(0, 500) };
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
                if (!cache) {
                    try { cache = (await root.chrome?.storage?.local?.get(key))?.[key] || null; } catch (_) {}
                }
                const result = await request({ url: baseUrl.replace(/\/$/, '') + '/v2/openedu/rules', headers: cache?.etag ? { 'If-None-Match': cache.etag } : {} });
                if (!result || typeof result.status !== 'number') return;
                if (result.status === 304 && cache) cache.fetchedAt = Date.now();
                else if (result.status === 200 && (result.json?.rules?.schemaVersion === 1 || result.json?.schemaVersion === 1)) cache = { etag: result.etag || '', rulesVersion: result.json.rulesVersion || '', fetchedAt: Date.now(), updatedAt: result.json.updatedAt || null, rules: validate(result.json.rules || result.json) };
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
    root.ParamExtOpeneduRules = { get: () => rules, validate, refresh, refreshRules: refresh, start, request, status: () => cache, reset: async () => { cache = null; rules = defaults; renderNotice(); await root.chrome?.storage?.local?.remove(key); } };
})(globalThis);
