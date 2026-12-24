/* Declarative rules only. No downloaded executable code. */
(function (root) {
    const defaults = { schemaVersion: 1, selectors: { extraQuestionRoots: [], extraPromptSelectors: [], extraUnsupportedSelectors: [], extraTableRootSelectors: [] }, uiNoisePhrases: [], genericInstructionPatterns: [], placeholderOptionPatterns: [], limits: { maxAnswersPerQuestion: 80, maxQuestionsPerBatch: 100, unknownCaptureMaxBytes: 24000 }, flags: { unknownCaptureEnabled: true, applyTelemetryEnabled: true, courseFallbackEnabled: true, autoSolveVerifiedOnlyDefault: true }, notice: null };
    const key = 'openeduRulesCache', ttl = 6 * 3600000;
    let rules = defaults, cache = null, pending = null;
    let baseUrl = "", timer = null, failures = 0, retryAt = 0;
    let active = false, stopped = false;
    const listeners = new Set();
    function changed() { renderNotice(); for (const fn of listeners) { try { fn(rules); } catch (_) {} } }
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
        if (value.notice?.enabled && typeof value.notice.text === 'string') next.notice = { enabled: true, level: ['info', 'warning', 'error', 'danger'].includes(value.notice.level) ? value.notice.level : 'info', text: value.notice.text.slice(0, 500) };
        return next;
    }
    async function request(request) {
        if (root.chrome?.runtime?.sendMessage) return root.chrome.runtime.sendMessage({ type: 'PARAMEXT_HTTP', request });
        const response = await fetch(request.url, { ...request, signal: AbortSignal.timeout(7000),
            credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' });
        return { status: response.status, json: response.status === 304 ? null : await response.json(), etag: response.headers.get('etag') };
    }
    async function refresh(url = baseUrl) {
        if (stopped || !url) return;
        if (pending) return pending;
        pending = (async () => {
            try {
                if (!cache) {
                    try { cache = (await root.chrome?.storage?.local?.get(key))?.[key] || null; } catch (_) {}
                }
                if (stopped) return;
                const result = await request({ url: url.replace(/\/$/, '') + '/v2/openedu/rules', headers: cache?.etag ? { 'If-None-Match': cache.etag } : {} });
                if (stopped) return;
                if (!result || typeof result.status !== 'number') throw new Error('Invalid rules response');
                if (result.status === 304 && cache) {
                    failures = 0; retryAt = 0;
                    if (Date.now() - cache.fetchedAt < 300000) {
                        rules = validate(cache.rules);
                        return;
                    }
                    cache = { ...cache, fetchedAt: Date.now() };
                }
                else if (result.status === 200 && (result.json?.rules?.schemaVersion === 1 || result.json?.schemaVersion === 1)) cache = { etag: result.etag || '', rulesVersion: result.json.rulesVersion || '', fetchedAt: Date.now(), updatedAt: result.json.updatedAt || null, rules: validate(result.json.rules || result.json) };
                else throw new Error('rules HTTP ' + result.status);
                rules = validate(cache.rules);
                await root.chrome?.storage?.local?.set({ [key]: cache });
                failures = 0; retryAt = 0; changed();
            } catch (_) { retryAt = Date.now() + Math.min(3600000, 300000 * 2 ** Math.min(failures++, 4)); }
        })().finally(() => { pending = null; });
        return pending;
    }
    let noticeHost, banner;
    function renderNotice() {
        if (!root.document) return;
        if (!active || stopped || !rules.notice?.enabled) {
            noticeHost?.remove();
            return;
        }
        if (!noticeHost) {
            noticeHost = root.document.createElement('div');
            noticeHost.style.display = 'contents';
            const shadow = noticeHost.attachShadow({ mode: 'closed' });
            banner = root.document.createElement('aside');
            banner.setAttribute('role', 'status');
            shadow.append(banner);
        }
        if (!noticeHost.isConnected) root.document.body?.prepend(noticeHost);
        banner.textContent = rules.notice.text;
        banner.dataset.level = rules.notice.level;
        banner.style.cssText = 'padding:12px;position:relative;z-index:2147483647;color:#fff;background:' + ({info:'#245580',warning:'#805500',error:'#a02020',danger:'#a02020'}[rules.notice.level] || '#245580');
    }
    async function start(url) {
        active = true;
        stopped = false;
        baseUrl = url || baseUrl;
        if (!timer) { timer = root.setInterval(() => {
            if (active && !stopped && baseUrl && Date.now() >= retryAt && (!cache || Date.now() - cache.fetchedAt >= ttl)) void refresh();
        }, 300000); timer?.unref?.(); }

        try { cache = (await root.chrome?.storage?.local?.get(key))?.[key]; if (cache) rules = validate(cache.rules); } catch (_) {}
        if (!active || stopped) return;
        renderNotice();
        if (Date.now() >= retryAt && (!cache || Date.now() - cache.fetchedAt >= ttl)) void refresh(baseUrl);
    }
    function stop() {
        active = false;
        stopped = true;
        if (timer) {
            try { root.clearInterval?.(timer); } catch (_) { clearInterval(timer); }
            timer = null;
        }
        renderNotice();
    }
    root.chrome?.storage?.onChanged?.addListener((changes, area) => {
        if (area !== 'local' || !Object.prototype.hasOwnProperty.call(changes, key)) return;
        cache = changes[key].newValue || null;
        rules = cache ? validate(cache.rules) : defaults;
        changed();
    });
    async function forceRefresh(url = baseUrl) {
        if (!stopped) active = true;
        if (pending) await pending;
        if (cache) cache = { ...cache, etag: '' };
        return refresh(url);
    }
    root.ParamExtOpeneduRules = { get: () => rules, getRules: () => rules, onChange: fn => { listeners.add(fn); return () => listeners.delete(fn); }, forceRefresh, validate, refresh, refreshRules: refresh, start, stop, isActive: () => active && !stopped, request, status: () => cache, reset: async () => { if (pending) await pending; cache = null; rules = defaults; changed(); await root.chrome?.storage?.local?.remove(key); } };

})(globalThis);
