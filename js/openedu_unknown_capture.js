(function (root) {
    const seen = new Set(), queues = new Map(), cooldown = new Map();
    const scrub = value => String(value || '').replace(/[\w.+-]+@[\w.-]+\.[a-z]+/gi, '[email]').replace(/\+?\d[\d ()-]{8,}\d/g, '[number]').replace(/[a-f0-9]{16,}|\d{6,}/gi, '[id]').replace(/(?:token|csrf|session|bearer)[^\s]*/gi, '[secret]').slice(0, 120);
    function buildSanitizedDomSnapshot(element, maxBytes = 24000) {
        const summary = { tagCounts: {}, inputTypes: {}, tableCount: 0, selectCount: 0, iframeCount: 0, canvasCount: 0, classesSample: [], dataAttrNames: [] };
        let count = 0;
        function visit(el, depth) {
            if (!el?.tagName || depth > 10 || ++count > 300 || /^(SCRIPT|STYLE|NOSCRIPT)$/.test(el.tagName)) return null;
            const tag = el.tagName.toLowerCase(), node = { tag };
            summary.tagCounts[tag] = (summary.tagCounts[tag] || 0) + 1;
            for (const attr of Array.from(el.attributes || [])) {
                if (!/^(id|class|type|role|colspan|rowspan|multiple|disabled|data-block-type|data-type)$/.test(attr.name)) continue;
                node[attr.name] = scrub(attr.value);
                if (attr.name.startsWith('data-') && !summary.dataAttrNames.includes(attr.name)) summary.dataAttrNames.push(attr.name);
            }
            if (node.class && summary.classesSample.length < 20) summary.classesSample.push(node.class);
            if (tag === 'input') summary.inputTypes[node.type || 'text'] = (summary.inputTypes[node.type || 'text'] || 0) + 1;
            for (const name of ['table', 'select', 'iframe', 'canvas']) if (tag === name) summary[name + 'Count']++;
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
        const entries = queues.get(endpoint); queues.delete(endpoint);
        if (!entries?.length || Date.now() < (cooldown.get(endpoint) || 0)) return;
        try {
            const response = await root.ParamExtOpeneduRules.request({ url: config.apiBaseUrl.replace(/\/$/, '') + '/v2/openedu/' + endpoint, method: 'POST', headers: { 'Content-Type': 'application/json', ...(config.apiToken ? { Authorization: 'Bearer ' + config.apiToken } : {}) }, body: JSON.stringify({ events: entries }) });
            if ([401, 429].includes(response.status)) cooldown.set(endpoint, Date.now() + (response.status === 401 ? 300000 : 60000));
        } catch (_) {}
    }
    function enqueue(endpoint, entry, config) {
        const flag = endpoint === 'unknown-tasks' ? 'unknownCaptureEnabled' : 'applyTelemetryEnabled';
        if (!config?.apiBaseUrl || root.ParamExtOpeneduRules?.get().flags[flag] === false || Date.now() < (cooldown.get(endpoint) || 0)) return;
        if (!queues.has(endpoint)) { queues.set(endpoint, []); setTimeout(() => void flush(endpoint, config), 1000); }
        if (queues.get(endpoint).length < 20) queues.get(endpoint).push(entry);
    }
    function capture(el, reason, config) {
        if (!el) return;
        const snapshot = buildSanitizedDomSnapshot(el);
        if (seen.has(snapshot.structureHash)) return;
        seen.add(snapshot.structureHash);
        enqueue('unknown-tasks', { reason, ...snapshot }, config);
    }
    root.ParamExtOpeneduUnknownCapture = { buildSanitizedDomSnapshot, capture, enqueue, flush };
})(globalThis);
