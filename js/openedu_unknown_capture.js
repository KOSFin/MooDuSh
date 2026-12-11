(function (root) {
    const seen = new Set(), queues = new Map(), cooldown = new Map(), inFlight = new Set(), attempts = new WeakMap();
    const scrub = value => String(value || '').replace(/[\w.+-]+@[\w.-]+\.[a-z]+/gi, '[email]').replace(/\+?\d[\d ()-]{8,}\d/g, '[number]').replace(/[a-f0-9]{16,}|\d{6,}/gi, '[id]').replace(/(?:token|csrf|session|bearer)[^\s]*/gi, '[secret]').slice(0, 120);
    const SENSITIVE_PATH_PREFIXES = new Set([
        'u', 'user', 'users', 'student', 'students', 'profile', 'profiles',
        'private', 'session', 'sessions', 'token', 'tokens', 'auth', 'oauth',
        'attempt', 'attempts', 'submission', 'submissions', 'account', 'accounts',
        'member', 'members', 'secret', 'secrets', 'key', 'keys'
    ]);
    const SAFE_STATIC_FILE_RE = /^[a-z0-9][a-z0-9_.-]{0,40}\.(?:html?|js|mjs|css|svg|png|jpe?g|gif|webp|json|wasm)$/i;
    const JWT_RE = /^[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}$/;
    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const HEX_ID_RE = /^[a-f0-9]{12,}$/i;

    function decodeSegmentSafely(segment) {
        let current = String(segment || '');
        for (let i = 0; i < 2; i += 1) {
            try {
                const next = decodeURIComponent(current);
                if (next === current) break;
                current = next;
            } catch (_) {
                break;
            }
        }
        return current;
    }

    function isOpaqueTokenSegment(value) {
        if (!value || value.length < 16) return false;
        if (!/^[A-Za-z0-9_~.-]+=*$/.test(value)) return false;
        const hasUpper = /[A-Z]/.test(value);
        const hasLower = /[a-z]/.test(value);
        const hasDigit = /\d/.test(value);
        return (hasUpper && hasLower) || ((hasUpper || hasLower) && hasDigit) || value.length >= 24;
    }

    function sanitizeOpenEduLocatorSegment(decoded) {
        const parts = decoded.split('+block@');
        const head = parts[0].replace(/@/g, (m, offset, str) => {
            const before = str.slice(Math.max(0, offset - 5), offset);
            return /\btype$/i.test(before) ? '@' : '[redacted]';
        }).replace(/[a-f0-9]{12,}|\d{6,}/gi, '[id]');
        if (parts.length === 1) return head;
        const tail = parts.slice(1).join('+block@');
        let cleanTail = '[id]';
        if (!tail.includes('@') && SAFE_STATIC_FILE_RE.test(tail)) {
            const base = tail.replace(/\.[^.]+$/, '');
            if (!UUID_RE.test(base) && !HEX_ID_RE.test(base) && !isOpaqueTokenSegment(base)) {
                cleanTail = tail.replace(/[a-f0-9]{12,}|\d{6,}/gi, '[id]');
            }
        }
        return head + '+block@' + cleanTail;
    }

    function sanitizeIframeSource(rawSrc, baseHref) {
        if (!rawSrc) return '';
        let parsed;
        try {
            parsed = new URL(rawSrc, baseHref || 'https://openedu.ru/');
        } catch (_) {
            return '';
        }
        if (!/^https?:$/i.test(parsed.protocol)) return '';
        parsed.search = '';
        parsed.hash = '';
        const rawSegments = parsed.pathname.split('/');
        const cleanSegments = [];
        let prevLower = '';
        for (let i = 0; i < rawSegments.length; i += 1) {
            const raw = rawSegments[i];
            if (!raw) {
                cleanSegments.push('');
                continue;
            }
            const decoded = decodeSegmentSafely(raw);
            const lower = decoded.toLowerCase();
            let out;
            if (SENSITIVE_PATH_PREFIXES.has(prevLower)) {
                out = '[redacted]';
            } else if (/^(?:asset-v1|block-v1):/i.test(decoded) && !decoded.slice(decoded.indexOf(':') + 1).replace(/\+type@[a-z0-9_-]+/i, '').replace(/\+block@[^+]+/i, '').includes('@')) {
                out = sanitizeOpenEduLocatorSegment(decoded);
            } else if (decoded.includes('@')) {
                out = '[redacted]';
            } else if (JWT_RE.test(decoded) || UUID_RE.test(decoded) || HEX_ID_RE.test(decoded) || /^\d+$/.test(decoded)) {
                out = '[id]';
            } else if (SAFE_STATIC_FILE_RE.test(decoded)) {
                const dotIdx = decoded.lastIndexOf('.');
                const base = decoded.slice(0, dotIdx);
                const ext = decoded.slice(dotIdx);
                out = (UUID_RE.test(base) || HEX_ID_RE.test(base) || isOpaqueTokenSegment(base))
                    ? ('[id]' + ext)
                    : decoded.replace(/[a-f0-9]{12,}|\d{6,}/gi, '[id]');
            } else if (isOpaqueTokenSegment(decoded)) {
                out = '[id]';
            } else {
                out = decoded
                    .replace(/\+?\d[\d ()-]{8,}\d/g, '[id]')
                    .replace(/[a-f0-9]{12,}|\d{6,}/gi, '[id]')
                    .replace(/(?:token|csrf|session|bearer|secret|password|apikey)[^\s/]*/gi, '[secret]');
            }
            cleanSegments.push(out);
            prevLower = lower;
        }
        const safePath = cleanSegments.join('/');
        return (parsed.origin + safePath).slice(0, 160);
    }

    function buildSanitizedDomSnapshot(element, maxBytes = 24000) {
        const summary = { tagCounts: {}, inputTypes: {}, tableCount: 0, selectCount: 0, iframeCount: 0, canvasCount: 0, classesSample: [], dataAttrNames: [] };
        let count = 0;
        function visit(el, depth) {
            if (!el?.tagName || depth > 10 || ++count > 300 || /^(SCRIPT|STYLE|NOSCRIPT)$/.test(el.tagName)) return null;
            const tag = el.tagName.toLowerCase(), node = { tag };
            summary.tagCounts[tag] = (summary.tagCounts[tag] || 0) + 1;
            for (const attr of Array.from(el.attributes || [])) {
                if (!/^(id|class|type|name|aria-label|role|colspan|rowspan|multiple|disabled|data-block-type|data-type)$/.test(attr.name)) continue;
                node[attr.name] = scrub(attr.value);
                if (attr.name.startsWith('data-') && !summary.dataAttrNames.includes(attr.name)) summary.dataAttrNames.push(attr.name);
            }
            if (node.class && summary.classesSample.length < 20) summary.classesSample.push(node.class);
            if (tag === 'input') summary.inputTypes[node.type || 'text'] = (summary.inputTypes[node.type || 'text'] || 0) + 1;
            for (const name of ['table', 'select', 'iframe', 'canvas']) if (tag === name) summary[name + 'Count']++;
            if (tag === 'iframe') {
                const rawSrc = el.getAttribute('src') || '';
                const baseHref = el.ownerDocument?.location?.href || root.location?.href || 'https://openedu.ru/';
                const sanitizedSrc = sanitizeIframeSource(rawSrc, baseHref);
                if (sanitizedSrc) {
                    if (!summary.iframeSources) summary.iframeSources = [];
                    if (!summary.iframeSources.includes(sanitizedSrc) && summary.iframeSources.length < 3) {
                        summary.iframeSources.push(sanitizedSrc);
                    }
                }
            }
            if (tag === 'table') { node.rows = el.rows?.length || 0; node.columns = Math.max(0, ...Array.from(el.rows || []).map(r => r.cells.length)); }
            node.children = Array.from(el.children).map(c => visit(c, depth + 1)).filter(Boolean);
            return node;
        }
        const tree = visit(element, 0);
        const payload = { tree, structureSummary: summary };
        while (new TextEncoder().encode(JSON.stringify(payload)).length > Math.max(512, maxBytes - 80) && tree?.children?.length) tree.children.pop();
        if (new TextEncoder().encode(JSON.stringify(payload)).length > maxBytes - 80) payload.tree = { tag: tree?.tag || 'unknown', truncated: true };
        const serialized = JSON.stringify(payload);
        let hash = 2166136261;
        for (let i = 0; i < serialized.length; i++) hash = Math.imul(hash ^ serialized.charCodeAt(i), 16777619);
        return { ...payload, structureHash: (hash >>> 0).toString(16) };
    }
    async function flush(endpoint, config) {
        if (inFlight.has(endpoint)) return;
        const entries = queues.get(endpoint);
        const flag = endpoint === 'unknown-tasks' ? 'unknownCaptureEnabled' : 'applyTelemetryEnabled';
        if (root.ParamExtOpeneduRules?.get().flags[flag] === false || !entries?.length || Date.now() < (cooldown.get(endpoint) || 0)) return;
        const batch = entries.filter(entry => (attempts.get(entry) || 0) < 2);
        if (!batch.length) return;
        inFlight.add(endpoint);
        let acknowledged = false;
        try {
            const response = await root.ParamExtOpeneduRules.request({ url: config.apiBaseUrl.replace(/\/$/, '') + '/v2/openedu/' + endpoint, method: 'POST', headers: { 'Content-Type': 'application/json', ...(config.apiToken ? { Authorization: 'Bearer ' + config.apiToken } : {}) }, body: JSON.stringify({ [endpoint === 'unknown-tasks' ? 'items' : 'events']: batch }) });
            acknowledged = response.status >= 200 && response.status < 300 || response.status >= 400 && response.status < 500 && response.status !== 429;
            if ([401, 429].includes(response.status)) cooldown.set(endpoint, Date.now() + (response.status === 401 ? 300000 : 60000));
        } catch (_) {} finally { inFlight.delete(endpoint); }
        if (acknowledged) for (const entry of batch) if (entry.structureHash) {
            seen.add(entry.structureHash);
            try { root.sessionStorage?.setItem('moodush-unknown-' + entry.structureHash, '1'); } catch (_) {}
        }
        const remaining = (queues.get(endpoint) || []).filter(entry => {
            if (!batch.includes(entry)) return true;
            if (acknowledged) return false;
            const count = (attempts.get(entry) || 0) + 1; attempts.set(entry, count);
            // Retain exhausted entries for deduplication, without scheduling more sends.
            return true;
        });
        queues.set(endpoint, remaining);
        if (!acknowledged && batch.some(entry => attempts.get(entry) < 2)) setTimeout(() => void flush(endpoint, config), 300000);
    }

    function enqueue(endpoint, entry, config) {
        const flag = endpoint === 'unknown-tasks' ? 'unknownCaptureEnabled' : 'applyTelemetryEnabled';
        if (!config?.apiBaseUrl || root.ParamExtOpeneduRules?.get().flags[flag] === false || Date.now() < (cooldown.get(endpoint) || 0)) return;
        if (!queues.has(endpoint)) queues.set(endpoint, []);
        if (!queues.get(endpoint).length) setTimeout(() => void flush(endpoint, config), 1000);
        if (queues.get(endpoint).length < 20) queues.get(endpoint).push(entry);
    }
    function capture(el, reason, config) {
        if (!el || !config?.apiBaseUrl || root.ParamExtOpeneduRules?.get().flags.unknownCaptureEnabled === false) return;
        let context = {};
        try { context = root.ParamExtOpeneduTelemetryContext?.() || {}; } catch (_) {}
        config = { ...config, ...context };
        const snapshot = buildSanitizedDomSnapshot(el, (root.ParamExtOpeneduRules?.get().limits?.unknownCaptureMaxBytes || 24000));
        if (seen.has(snapshot.structureHash) || (queues.get('unknown-tasks') || []).some(entry => entry.structureHash === snapshot.structureHash)) return;
        try { if (root.sessionStorage?.getItem('moodush-unknown-' + snapshot.structureHash)) return; } catch (_) {}
        enqueue('unknown-tasks', {
            structureHash: snapshot.structureHash, platform: 'openedu', courseId: config.courseId || '',
            verticalId: config.verticalId || '', testKey: config.testKey || '', blockType: scrub(el.getAttribute('data-block-type') || ''),
            reason, parserVersion: root.ParamExtBuildConfig?.parserVersion || '',
            extensionVersion: root.chrome?.runtime?.getManifest?.().version || '3.2.0',
            sampleUrl: (() => { try { const url = new URL(root.location.href); url.search = ''; url.hash = ''; return url.origin + scrub(url.pathname); } catch (_) { return ''; } })(),
            promptPreview: '', sanitizedDom: JSON.stringify(snapshot.tree), structureSummary: snapshot.structureSummary
        }, config);
    }
    function inspectParsed(el, questions, config) {
        if (!el) return;
        if (!questions?.length || questions.every(q => !q.options?.length)) {
            if (el.querySelector('input,select,textarea,iframe,canvas')) capture(el, 'parse_failed', config);
        } else for (const q of questions) if (Number(q.parseConfidence) < 0.55) capture(q.root || el, 'low_confidence', config);
    }
    root.ParamExtOpeneduUnknownCapture = { buildSanitizedDomSnapshot, capture, inspectParsed, enqueue, flush };
})(globalThis);
