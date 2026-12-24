(function (root) {
    const seen = new Set(), queues = new Map(), cooldown = new Map(), inFlight = new Set(), attempts = new WeakMap();
    const entryEpochs = new WeakMap(), scheduledTimers = new Map();
    let connectionEpoch = 0;

    function clearScheduledTimer(endpoint) {
        const timerId = scheduledTimers.get(endpoint);
        if (timerId !== undefined) {
            try { root.clearTimeout?.(timerId); } catch (_) { clearTimeout(timerId); }
            scheduledTimers.delete(endpoint);
        }
    }

    function scheduleFlush(endpoint, config, delayMs, epoch) {
        clearScheduledTimer(endpoint);
        const timerId = (root.setTimeout || setTimeout)(() => {
            scheduledTimers.delete(endpoint);
            if (epoch !== connectionEpoch) return;
            void flush(endpoint, config);
        }, delayMs);
        scheduledTimers.set(endpoint, timerId);
    }

    const exhaustedHashes = new Set();
    function resetConnection() {
        connectionEpoch += 1;
        for (const endpoint of Array.from(scheduledTimers.keys())) {
            clearScheduledTimer(endpoint);
        }
        queues.clear();
        cooldown.clear();
        inFlight.clear();
        seen.clear();
        exhaustedHashes.clear();
    }

    function isCaptureAllowed() {
        if (typeof root.ParamExtOpeneduTelemetryAllowed === 'function') {
            try {
                return Boolean(root.ParamExtOpeneduTelemetryAllowed());
            } catch (_) {
                return false;
            }
        }
        return true;
    }
    const scrub = value => String(value || '').replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+|[a-zA-Z0-9_-]{40,}/g, '[secret]').replace(/[\w.+-]+@[\w.-]+\.[a-z]+/gi, '[email]').replace(/\+?\d[\d ()-]{8,}\d/g, '[number]').replace(/[a-f0-9]{16,}|\d{6,}/gi, '[id]').replace(/(?:token|csrf|session|bearer)[^\s]*/gi, '[secret]').slice(0, 120);
    const OPENEDU_ALLOWED_HOST_RE = /^(?:(?:[a-z0-9-]+\.)*openedu\.ru|(?:[a-z0-9-]+\.)+edx\.org)$/i;
    const SAFE_LOCATOR_PART_RE = /^[a-z0-9][a-z0-9._-]{0,39}$/i;
    const SAFE_WIDGET_FILE_RE = /^[a-z0-9][a-z0-9._-]{0,63}\.(?:html?|js|svg)$/i;
    const SAFE_STATIC_MIDDLE_SEGMENTS = new Set([
        'courseware', 'v1', 'v2', 'widgets', 'jsinput', 'js', 'html',
        'xblock', 'common', 'studio', 'lms', 'tools', 'sim', 'static', 'assets'
    ]);
    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const HEX_ID_RE = /^[a-f0-9]{12,}$/i;
    const OPENEDU_ASSET_PATH_RE = /^\/(?:assets\/courseware\/v1\/[a-f0-9]+\/)?asset-v1:([a-z0-9._-]{1,40})\+([a-z0-9._-]{1,40})\+([a-z0-9._-]{1,40})\+type@asset\+block[@/]([^/]+)$/i;
    const OPENEDU_XBLOCK_PATH_RE = /^\/(?:courses\/course-v1:[a-z0-9._+-]+\/)?xblock\/block-v1:([a-z0-9._-]{1,40})\+([a-z0-9._-]{1,40})\+([a-z0-9._-]{1,40})\+type@([a-z0-9_-]{1,32})\+block@[^/]+(\/.*)?$/i;

    function isAllowedOpenEduHost(hostname) {
        const host = String(hostname || '').toLowerCase().replace(/\.$/, '');
        return OPENEDU_ALLOWED_HOST_RE.test(host);
    }

    function isSafeLocatorPart(part) {
        if (!part || part.includes('%') || part.includes('@') || part.includes('..')) return false;
        return SAFE_LOCATOR_PART_RE.test(part);
    }

    function isSafeWidgetFilename(name) {
        if (!name || name.includes('%') || name.includes('@') || name.includes('..')) return false;
        if (!SAFE_WIDGET_FILE_RE.test(name)) return false;
        const base = name.slice(0, name.lastIndexOf('.'));
        if (UUID_RE.test(base) || HEX_ID_RE.test(base)) return false;
        if (base.length >= 16 && /[A-Z]/.test(base) && /[a-z]/.test(base)) return false;
        return true;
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

        const origin = parsed.origin;

        // 0. Hostname allowlist FIRST: any host outside openedu.ru / *.openedu.ru / *.edx.org strictly returns origin only
        if (!isAllowedOpenEduHost(parsed.hostname)) {
            return origin;
        }

        const rawPath = parsed.pathname || '';

        // 1. Explicitly allowlisted OpenEdu asset-v1 widget paths
        const assetMatch = rawPath.match(OPENEDU_ASSET_PATH_RE);
        if (assetMatch) {
            const [, org, course, run, filename] = assetMatch;
            if (isSafeLocatorPart(org) && isSafeLocatorPart(course) && isSafeLocatorPart(run) && isSafeWidgetFilename(filename)) {
                return (origin + '/asset-v1:' + org + '+' + course + '+' + run + '+type@asset+block@' + filename).slice(0, 160);
            }
            return origin;
        }

        // 2. Explicitly allowlisted OpenEdu xblock/block-v1 paths (block ID always replaced with [id])
        const xblockMatch = rawPath.match(OPENEDU_XBLOCK_PATH_RE);
        if (xblockMatch) {
            const [, org, course, run, blockType, tail] = xblockMatch;
            if (isSafeLocatorPart(org) && isSafeLocatorPart(course) && isSafeLocatorPart(run)) {
                const hasHandler = /^\/handler(?:\/|$)/i.test(tail || '');
                return (origin + '/xblock/block-v1:' + org + '+' + course + '+' + run + '+type@' + blockType + '+block@[id]' + (hasHandler ? '/handler' : '')).slice(0, 160);
            }
            return origin;
        }

        // 3. Explicitly allowlisted /static/... and /assets/... widget files on OpenEdu / edX hosts
        const segments = rawPath.split('/').filter(Boolean);
        if (segments.length >= 2 && /^(?:static|assets)$/i.test(segments[0])) {
            const filename = segments[segments.length - 1];
            if (isSafeWidgetFilename(filename)) {
                const safeMiddle = segments.slice(1, -1).map((seg) => (
                    SAFE_STATIC_MIDDLE_SEGMENTS.has(seg.toLowerCase()) ? seg.toLowerCase() : '[seg]'
                ));
                return (origin + '/' + segments[0].toLowerCase() + (safeMiddle.length ? '/' + safeMiddle.join('/') : '') + '/' + filename).slice(0, 160);
            }
        }

        // 4. All other routes: strictly origin only (zero pathname/query/hash PII risk)
        return origin;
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
        if (inFlight.has(endpoint) || !isCaptureAllowed()) return;
        const epoch = connectionEpoch;
        const entries = queues.get(endpoint);
        const flag = endpoint === 'unknown-tasks' ? 'unknownCaptureEnabled' : 'applyTelemetryEnabled';
        if (root.ParamExtOpeneduRules?.get().flags[flag] === false || !entries?.length || Date.now() < (cooldown.get(endpoint) || 0)) return;
        const batch = entries.filter(entry => (entryEpochs.get(entry) ?? epoch) === epoch && (attempts.get(entry) || 0) < 2);
        if (!batch.length) return;
        inFlight.add(endpoint);
        let acknowledged = false;
        let responseStatus = 0;
        try {
            const response = await root.ParamExtOpeneduRules.request({ url: config.apiBaseUrl.replace(/\/$/, '') + '/v2/openedu/' + endpoint, method: 'POST', headers: { 'Content-Type': 'application/json', ...(config.apiToken ? { Authorization: 'Bearer ' + config.apiToken } : {}) }, body: JSON.stringify({ [endpoint === 'unknown-tasks' ? 'items' : 'events']: batch }) });
            if (epoch !== connectionEpoch) return;
            responseStatus = Number(response?.status || 0);
            acknowledged = responseStatus >= 200 && responseStatus < 300;
            if ([401, 429].includes(responseStatus)) cooldown.set(endpoint, Date.now() + (responseStatus === 401 ? 300000 : 60000));
        } catch (_) {} finally { if (epoch === connectionEpoch) inFlight.delete(endpoint); }
        if (epoch !== connectionEpoch) return;
        if (acknowledged) for (const entry of batch) if (entry.structureHash) {
            seen.add(entry.structureHash);
            if (seen.size > 500) seen.delete(seen.values().next().value);
        }
        const remaining = (queues.get(endpoint) || []).filter(entry => {
            if (!batch.includes(entry)) return true;
            if (acknowledged) return false;
            const count = (attempts.get(entry) || 0) + 1; attempts.set(entry, count);
            if (count < 2) return true;
            if (entry.structureHash) exhaustedHashes.add(entry.structureHash);
            if (exhaustedHashes.size > 200) exhaustedHashes.delete(exhaustedHashes.values().next().value);
            return false;
        });
        queues.set(endpoint, remaining);
        if (remaining.length && !scheduledTimers.has(endpoint) && !inFlight.has(endpoint)) {
            const delay = remaining.some(entry => !attempts.has(entry)) ? 1000 : 300000;
            scheduleFlush(endpoint, config, Math.max(delay, (cooldown.get(endpoint) || 0) - Date.now()), epoch);
        }
    }

    function enqueue(endpoint, entry, config) {
        if (!isCaptureAllowed()) return;
        const flag = endpoint === 'unknown-tasks' ? 'unknownCaptureEnabled' : 'applyTelemetryEnabled';
        if (!config?.apiBaseUrl || root.ParamExtOpeneduRules?.get().flags[flag] === false || Date.now() < (cooldown.get(endpoint) || 0)) return;
        const epoch = connectionEpoch;
        if (entry && typeof entry === 'object') entryEpochs.set(entry, epoch);
        if (!queues.has(endpoint)) queues.set(endpoint, []);
        if (!scheduledTimers.has(endpoint) && !inFlight.has(endpoint)) scheduleFlush(endpoint, config, 1000, epoch);
        if (queues.get(endpoint).length < 20) queues.get(endpoint).push(entry);
    }
    const KNOWN_MANUAL_XBLOCKS = new Set(['openassessment', 'peerinstruction']);
    function capture(el, reason, config) {
        if (!el || !config?.apiBaseUrl || root.ParamExtOpeneduRules?.get().flags.unknownCaptureEnabled === false) return;
        const blockTypeAttr = String(el.getAttribute?.('data-block-type') || '').trim().toLowerCase();
        if (reason === 'unsupported_xblock' && KNOWN_MANUAL_XBLOCKS.has(blockTypeAttr)) return;
        if ((reason === 'low_confidence' || reason === 'parse_failed') && hasUnmountedKnownAdvAppSpinner(el)) return;
        let context = {};
        try { context = root.ParamExtOpeneduTelemetryContext?.() || {}; } catch (_) {}
        config = { ...config, ...context };
        const snapshot = buildSanitizedDomSnapshot(el, (root.ParamExtOpeneduRules?.get().limits?.unknownCaptureMaxBytes || 24000));
        if (seen.has(snapshot.structureHash) || (queues.get('unknown-tasks') || []).some(entry => entry.structureHash === snapshot.structureHash)) return;
        if (exhaustedHashes.has(snapshot.structureHash)) return;
        enqueue('unknown-tasks', {
            structureHash: snapshot.structureHash, platform: 'openedu', courseId: config.courseId || '',
            verticalId: config.verticalId || '', testKey: config.testKey || '', blockType: scrub(el.getAttribute('data-block-type') || ''),
            reason, parserVersion: root.ParamExtBuildConfig?.parserVersion || '',
            extensionVersion: root.chrome?.runtime?.getManifest?.().version || '3.5.5',
            sampleUrl: (() => { try { const url = new URL(root.location.href); url.search = ''; url.hash = ''; return url.origin + scrub(url.pathname); } catch (_) { return ''; } })(),
            promptPreview: '', sanitizedDom: JSON.stringify(snapshot.tree), structureSummary: snapshot.structureSummary
        }, config);
    }
    const MAX_ADV_APP_LOAD_WAIT_MS = 20000;
    const loadingSeenAt = root.__PARAMEXT_ADV_APP_LOADING_SEEN || (root.__PARAMEXT_ADV_APP_LOADING_SEEN = new WeakMap());

    function isNodeVisiblyDisplayed(node, stopAt) {
        let current = node;
        while (current && current.nodeType === 1) {
            if (current.hidden || current.hasAttribute?.('hidden') || current.getAttribute?.('aria-hidden') === 'true') {
                return false;
            }
            const cl = current.classList;
            if (cl && (cl.contains('is-hidden') || cl.contains('hidden') || cl.contains('d-none') || cl.contains('u-hidden'))) {
                return false;
            }
            const inlineStyle = current.style;
            if (inlineStyle && (inlineStyle.display === 'none' || inlineStyle.visibility === 'hidden' || inlineStyle.visibility === 'collapse' || inlineStyle.opacity === '0')) {
                return false;
            }
            const styleAttr = String(current.getAttribute?.('style') || '');
            if (styleAttr && /\b(?:display\s*:\s*none|visibility\s*:\s*(?:hidden|collapse)|opacity\s*:\s*0(?:\.0+)?(?:\s*;|\s*$))/i.test(styleAttr)) {
                return false;
            }
            try {
                const cs = current.ownerDocument?.defaultView?.getComputedStyle?.(current);
                if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse' || cs.opacity === '0')) {
                    return false;
                }
            } catch (_) {}
            if (current === stopAt) break;
            current = current.parentElement;
        }
        return true;
    }

    function isDocumentHidden(node) {
        const doc = node?.ownerDocument || (typeof document !== 'undefined' ? document : null);
        return String(doc?.visibilityState || 'visible').toLowerCase() === 'hidden';
    }

    function advanceAdvAppLoadingTimer(app, now) {
        const hidden = isDocumentHidden(app);
        let state = loadingSeenAt.get(app);
        if (!state || typeof state !== 'object') {
            if (typeof state === 'number') {
                state = { visibleElapsedMs: Math.max(0, now - state), lastTickAt: now, wasVisible: !hidden };
            } else {
                state = { visibleElapsedMs: 0, lastTickAt: now, wasVisible: !hidden };
            }
            loadingSeenAt.set(app, state);
            return state;
        }
        const delta = Math.max(0, now - state.lastTickAt);
        if (state.wasVisible && !hidden) {
            state.visibleElapsedMs += delta;
        }
        state.lastTickAt = now;
        state.wasVisible = !hidden;
        return state;
    }

    function hasMatchingTableStaticNonCardText(cell) {
        const clone = cell.cloneNode(true);
        if (!clone || typeof clone.querySelectorAll !== 'function') return false;
        clone.querySelectorAll('.answer[id], [data-problem-type="answer"][id]').forEach((n) => n.remove());
        return String(clone.textContent || '').replace(/\s+/g, ' ').trim() !== '';
    }

    function isMatchingTableVueHeaderCell(cell) {
        if (!cell || cell.nodeType !== 1) return false;
        if (String(cell.tagName || '').toUpperCase() === 'TH') return true;
        const cl = cell.classList;
        if (cl && (cl.contains('conf-header') || cl.contains('conf-text') || cl.contains('bg-grey-1'))) return true;
        return Boolean(cell.querySelector?.('.answer:not([id])'));
    }

    function isMatchingTableVueDropCell(cell) {
        if (!cell || cell.nodeType !== 1 || String(cell.tagName || '').toUpperCase() !== 'TD') return false;
        const cl = cell.classList;
        if (cl && (cl.contains('conf-header') || cl.contains('conf-text'))) return false;
        if (
            (cl && (cl.contains('conf-answers-place') || cl.contains('conf-inputable') || cl.contains('input-place')))
            || cell.getAttribute?.('data-problem-type') === 'answers'
        ) {
            return true;
        }
        if (isMatchingTableVueHeaderCell(cell)) return false;
        if (hasMatchingTableStaticNonCardText(cell)) return false;
        const row = cell.parentElement;
        const rowCells = row && String(row.tagName || '').toUpperCase() === 'TR'
            ? Array.from(row.cells || [])
            : [];
        const rowIsHeaderOnly = rowCells.length > 0
            && rowCells.every((c) => isMatchingTableVueHeaderCell(c) || hasMatchingTableStaticNonCardText(c));
        if (rowIsHeaderOnly) return false;
        const cellId = String(cell.id || '').trim();
        if (/^id_/.test(cellId)) return true;
        const rowClasses = String(row?.className || '');
        const cellClasses = String(cell.className || '');
        const hasMatrixDropHint = /\bh\d+\b/.test(rowClasses) || /\bw\d+\b/.test(cellClasses);
        if (!hasMatrixDropHint) return false;
        return rowCells.length > 0 && rowCells.every((c) => (
            String(c.tagName || '').toUpperCase() === 'TD'
            && !isMatchingTableVueHeaderCell(c)
            && !hasMatchingTableStaticNonCardText(c)
        ));
    }

    function hasVisibleAdvAppSpinner(app) {
        if (!app || typeof app.querySelectorAll !== 'function') return false;
        const spinners = Array.from(app.querySelectorAll('.loadingspinner, .initial-load-spinner'));
        return spinners.some((spinner) => isNodeVisiblyDisplayed(spinner, app));
    }

    function isAdvAppMounted(app) {
        const dataType = String(app.getAttribute?.('data-type') || '').trim();
        if (dataType === 'MatchingTableVueApp') {
            const hasDropCell = Array.from(app.querySelectorAll?.('table.matching-table td') || []).some(isMatchingTableVueDropCell);
            if (
                hasDropCell
                && app.querySelector('.answers .answer[id], td .answer[id], [data-problem-type="answer"][id]')
            ) {
                return true;
            }
            if (hasVisibleAdvAppSpinner(app)) {
                return false;
            }
            return Boolean(app.getAttribute?.('data-initial-data'));
        }
        if (dataType === 'VideoErrorsApp') {
            return Boolean(app.querySelector('.video-error, .video-errors-find-block, .add-error-button, .error-time-input'));
        }
        return Boolean(app.querySelector('table.matching-table, table.drag-table, table.conf-table, .dragAnswer, input:not([type="hidden"]), select, textarea, canvas, [draggable="true"]'));
    }

    function isUnmountedKnownAdvAppWithSpinner(app) {
        if (!app || typeof app.matches !== 'function' || !app.matches('.adv-app')) return false;
        if (isAdvAppMounted(app)) return false;
        return hasVisibleAdvAppSpinner(app);
    }

    function hasUnmountedKnownAdvAppSpinner(el) {
        if (!el || typeof el.querySelectorAll !== 'function') return false;
        if (typeof el.matches === 'function' && el.matches('.adv-app') && isUnmountedKnownAdvAppWithSpinner(el)) return true;
        if (Array.from(el.querySelectorAll('.adv-app')).some(isUnmountedKnownAdvAppWithSpinner)) return true;
        const boundary = typeof el.closest === 'function' ? el.closest('.problem, .problems-wrapper, [data-problem-id]') : null;
        if (boundary && boundary !== el && Array.from(boundary.querySelectorAll('.adv-app')).some(isUnmountedKnownAdvAppWithSpinner)) return true;
        return false;
    }

    function hasLoadingAdvApp(el, now = Date.now()) {
        if (!el || typeof el.querySelectorAll !== 'function') return false;
        const checkApp = (app) => {
            if (!app || typeof app.matches !== 'function' || !app.matches('.adv-app')) return false;
            if (isAdvAppMounted(app)) {
                loadingSeenAt.delete(app);
                return false;
            }
            const dataType = String(app.getAttribute('data-type') || '').trim();
            const spinners = Array.from(app.querySelectorAll('.loadingspinner, .initial-load-spinner'));
            const hasVisibleSpinner = spinners.some((spinner) => isNodeVisiblyDisplayed(spinner, app));
            const isKnownUnmounted = dataType === 'MatchingTableVueApp' || dataType === 'VideoErrorsApp';
            if (!hasVisibleSpinner && !isKnownUnmounted) {
                loadingSeenAt.delete(app);
                return false;
            }
            const state = advanceAdvAppLoadingTimer(app, now);
            if (state.visibleElapsedMs >= MAX_ADV_APP_LOAD_WAIT_MS) {
                return false;
            }
            return true;
        };
        if (typeof el.matches === 'function' && el.matches('.adv-app') && checkApp(el)) return true;
        if (Array.from(el.querySelectorAll('.adv-app')).some(checkApp)) return true;
        const boundary = typeof el.closest === 'function' ? el.closest('.problem, .problems-wrapper, [data-problem-id]') : null;
        if (boundary && boundary !== el && Array.from(boundary.querySelectorAll('.adv-app')).some(checkApp)) return true;
        return false;
    }
    function inspectParsed(el, questions, config) {
        if (!el || hasLoadingAdvApp(el) || hasUnmountedKnownAdvAppSpinner(el)) return;
        if (!questions?.length || questions.every(q => !q.options?.length)) {
            if (el.querySelector('input,select,textarea,iframe,canvas')) capture(el, 'parse_failed', config);
        } else for (const q of questions) {
            if (Number(q.parseConfidence) < 0.55) {
                if (hasLoadingAdvApp(q.root || el) || hasUnmountedKnownAdvAppSpinner(q.root || el)) continue;
                capture(q.root || el, 'low_confidence', config);
            }
        }
    }
    root.ParamExtOpeneduUnknownCapture = { buildSanitizedDomSnapshot, capture, inspectParsed, enqueue, flush, resetConnection, getConnectionEpoch: () => connectionEpoch };
})(globalThis);
