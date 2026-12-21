(function (root) {
    'use strict';
    const documents = new WeakMap();
    const cacheKey = 'moodushLmsRulesV1';
    const caps = { maxStemLength: 24576, maxOptions: 128, maxSubquestions: 128 };
    const sets = new Map([
        ['\\s', ' '], ['\\d', '0123456789'], ['[0-9]', '0123456789'], ['[\\d,.]', '0123456789,.'],
        ['[a-zA-Z0-9_-]', 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-'],
    ]);

    // Mirror lms_runtime.safe_pattern. Only disjoint character sets can repeat without a delimiter.
    function compile(pattern) {
        if (typeof pattern !== 'string' || pattern.length > 160 || !/\p{L}/u.test(pattern) ||
            /[\p{C}\p{Zl}\p{Zp}]/u.test(pattern)) return null;
        const tokens = pattern.match(/\\.|\[[^\]]+\]|./g);
        if (!tokens || sets.has(tokens[0])) return null;
        const first = tokens[0].at(-1);
        const pending = new Set();
        for (const [i, token] of tokens.entries()) {
            if (token === '+' || token === '*') {
                const chars = sets.get(tokens[i - 1]);
                if (!chars || chars.includes(first) || (/\s/.test(first) && chars.includes(' ')) ||
                    [...chars].some(c => pending.has(c))) return null;
                if (token === '+') pending.clear();
                for (const c of chars) pending.add(c);
            } else if (!sets.has(token) && token !== '^' && token !== '$') {
                if (!/^(?:[^\\.?(){}\[\]|]|\\[.?+()/$*])$/.test(token)) return null;
                if (!pending.has(token.at(-1)) && !/[\s\d]/.test(token)) pending.clear();
            }
        }
        try {
            const re = new RegExp(pattern, 'g');
            return re.test('') ? null : re;
        } catch { return null; }
    }

    function selector(s) {
        if (typeof s !== 'string' || s.length > 128 ||
            !s.split(/ *> *| +/).every(part => /^[.#]?[a-z_]\w*(?:-[\w-]*)?(?:[.#][a-z_][\w-]*)*$/i.test(part))) return false;
        try { root.document?.createElement('div').matches(s); return true; } catch { return false; }
    }

    function resolve(doc, platform, host) {
        const url = new URL(host.includes('://') ? host : 'https://' + host);
        const key = url.hostname.replace(/\.$/, '') + (url.port && url.port !== '443' ? ':' + url.port : '');
        const limits = { ...caps }, selectors = {}, strip = [], patterns = [], urls = [], allow = [], block = [];
        let enabled = true;
        for (const layer of [doc?.defaults, doc?.platforms?.[platform], doc?.siteOverrides?.[key]]) {
            if (!layer) continue;
            for (const [name, cap] of Object.entries(caps)) {
                const n = layer.limits?.[name];
                if (Number.isInteger(n) && n > 0) limits[name] = Math.min(cap, n);
            }
            strip.push(...(layer.stripSelectors || []).slice(0, 48).filter(selector));
            for (const name of ['OptionLabel', 'Correct', 'RightAnswer', 'UserId', 'CourseId']) {
                const list = layer.selectors?.['extra' + name + 'Selectors'] || [];
                (selectors[name] ||= []).push(...list.slice(0, 48).filter(selector));
            }
            const pii = layer.piiRules || {};
            if (typeof pii.enabled === 'boolean') enabled = pii.enabled;
            for (const [list, dest] of [[layer.stripTextPatterns, patterns], [pii.allowPatterns, allow],
                [pii.extraBlockPatterns, block]]) dest.push(...(list || []).slice(0, 32).map(compile).filter(Boolean));
            for (const norm of (layer.urlNormalizers || []).slice(0, 16)) {
                const re = compile(norm?.pattern);
                if (re && typeof norm.replace === 'string' && norm.replace.length <= 64) urls.push([re, norm.replace]);
            }
        }
        const stripSelector = strip.join(',');
        const media = 'audio,video,source,.video-js,.mejs-container,.mejs__container,.mediaplugin,img';
        const matches = (list, s) => list.some(re => { re.lastIndex = 0; return re.test(s); });
        return {
            limits,
            extra: name => selectors[name]?.join(',') || '',
            strip: el => !!stripSelector && el.matches(stripSelector) && !el.matches(media) && !el.querySelector(media),
            blocked: (s, stem) => enabled && matches(block, s) && !(stem && matches(allow, s)),
            clean(s) {
                const maxLength = Math.max(caps.maxStemLength, s.length);
                for (const re of patterns) s = s.replace(re, '');
                for (const [re, replacement] of urls) {
                    s = s.replace(re, () => replacement);
                    if (s.length > maxLength) return '';
                }
                return s;
            },
            failure(q, controls = q.slots.length) {
                if (q.segments.reduce((n, s) => n + [...s].length, 0) > limits.maxStemLength) return 'parse_stem_too_long';
                if (q.options.length > limits.maxOptions) return 'parse_too_many_options';
                if (Math.max(controls, q.slots.length) > limits.maxSubquestions) return 'parse_too_many_slots';
                return null;
            },
        };
    }

    function valid(doc) {
        const object = x => x && typeof x === 'object' && !Array.isArray(x);
        return doc?.schemaVersion === 1 && Number.isInteger(doc.version) && doc.version > 0 &&
            [doc.defaults, doc.platforms?.moodle, doc.platforms?.stepik, doc.siteOverrides].every(object) &&
            new TextEncoder().encode(JSON.stringify(doc)).length <= 65536;
    }

    let pending;
    async function load(storage, fetcher, origin) {
        if (pending) return pending;
        pending = (async () => {
            const saved = (await storage.get(cacheKey))[cacheKey];
            const cached = saved?.origin === origin && valid(saved.doc) ? saved : null;
            if (cached?.expires > Date.now()) return cached.doc;
            const headers = cached?.etag ? { 'If-None-Match': cached.etag } : {};
            const res = await fetcher(origin + '/api/v3/lms/rules', {
                headers, credentials: 'omit', cache: 'no-store', redirect: 'error',
                referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(3000),
            });
            const entry = res.status === 304 ? cached : res.status === 200 ?
                { origin, doc: await res.json(), etag: res.headers.get('ETag') } : null;
            if (!valid(entry?.doc)) return null;
            await storage.set({ [cacheKey]: { ...entry, expires: Date.now() + 7200000 } });
            return entry.doc;
        })().catch(() => null).finally(() => { pending = null; });
        return pending;
    }

    async function configure(doc, platform, signal) {
        try {
            const rules = await root.MoodushSettingsFacade.getLmsRuntimeRules(platform);
            if (!signal?.aborted) documents.set(doc, resolve(valid(rules) ? rules : null, platform, doc.URL));
        } catch { if (!signal?.aborted) documents.delete(doc); }
    }

    const privateText = /@|https?:|www\.|(?:\d[ ().+-]*){10}|(?:password|bearer|sesskey|token|cookie|secret|signature|authorization|moodlesession|csrf|api[_-]?key)|(?<![a-z0-9_-])(?=[a-z0-9_-]*\d)[a-z0-9_-]{40,}|[?&]\w+=/i;
    const tags = new Set(('form section article fieldset legend div span label p b i em strong br input button select option ' +
        'optgroup textarea img video audio source canvas ul ol li table tr th td tbody thead h1 h2 h3 h4 a ' +
        'math svg pre code sub sup details summary').split(' '));
    function buildDomSkeleton(rootNode) {
        let remaining = 256, budget = 9 * 1024 - 1;
        const safe = s => /^[a-z_][a-z0-9_-]{0,30}$/i.test(s) && !privateText.test(s) &&
            !/\d{5}|user[-_]?(?:id|\d)|csrf|authorization|hidden|session|^[a-z0-9_-]{24,}$/i.test(s);
        function visit(el, depth) {
            if (!remaining-- || depth > 12 || el?.nodeType !== 1) return;
            const tag = el.localName;
            const node = { tag: tags.has(tag) ? tag : 'div' };
            const classes = [];
            for (const name of el.classList) {
                if (safe(name)) classes.push(name);
                if (classes.length === 12) break;
            }
            if (classes.length) node.classes = classes;
            for (const key of ['role', 'type', 'data-qtype', 'aria-checked', 'aria-selected', 'aria-expanded',
                'aria-disabled', 'aria-required', 'aria-hidden', 'aria-invalid', 'aria-label', 'label']) {
                const value = el.getAttribute(key);
                if (!value || value.length > 48 || privateText.test(value)) continue;
                if (key.endsWith('label') ? /^(?:[a-zа-яё]|(?:answer|option|ответ|вариант|question|вопрос) ?\d{0,3})$/iu.test(value)
                    : key.startsWith('aria-') ? /^(?:true|false|mixed|grammar|spelling)$/.test(value) : safe(value))
                    node[key] = value;
            }
            // Only ASCII tokens and short labels, reserve children delimiters and a comma per node.
            budget -= new TextEncoder().encode(JSON.stringify(node)).length + 16;
            if (budget < 0) return;
            if (depth < 12) for (const child of el.children) {
                if (!remaining || budget < 0) break;
                const sub = visit(child, depth + 1);
                if (sub) (node.children ||= []).push(sub);
            }
            return node;
        }
        return visit(rootNode, 1);
    }

    function someString(value, predicate) {
        if (typeof value === 'string') return predicate(value);
        return value != null && typeof value === 'object' &&
            Object.values(value).some(child => someString(child, predicate));
    }

    function quarantine(item, right, profile, reason, node, fieldSchema) {
        const { question: q, selected, ref, attemptRef, slot, revision } = item;
        const rules = documents.get(node?.ownerDocument);
        const unsafe = value => privateText.test(value) || rules?.blocked(value, false);
        if (!right || someString([q.segments, q.options, selected, right, fieldSchema, q.qtype], unsafe)) return null;
        const dto = { ref, attemptRef, slot, revision, qtype: q.qtype, reason, profile, rawStem: q.segments,
            rawOptions: q.options, selectedRaw: selected, rightAnswerRaw: right, slots: q.slots, multi: q.multi,
            domSkeleton: buildDomSkeleton(node) };
        if (fieldSchema) dto.fieldSchema = fieldSchema;
        else if (/^step_[1-9]\d*$/.test(q.bankId) && /^[a-f0-9]{64}$/.test(q.variant))
            Object.assign(dto, { bankId: q.bankId, variant: q.variant });
        else return null;
        return new TextEncoder().encode(JSON.stringify(dto)).length < 49000 ? dto : null;
    }
    const api = { load, configure, resolve, documents, compile, buildDomSkeleton, someString, quarantine };
    if (typeof module !== 'undefined') module.exports = api;
    else root.MoodushLmsRuntime = api;
})(globalThis);
