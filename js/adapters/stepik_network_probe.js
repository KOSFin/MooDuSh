/**
 * MooDuSh Stepik MAIN-World Passive Network Probe (v3.5.0)
 *
 * Security & Privacy Contract:
 * - Installed dormant at document_start strictly on top-frame https://stepik.org.
 * - Makes ZERO extra requests to Stepik; never replays, retries, submits, or creates attempts.
 * - Never reads Authorization headers, cookies, storage, query user values, or request bodies.
 * - Only inspects allowlisted same-origin JSON responses while enabled.
 * - Never clones/parses /api/submissions responses unless write collection is explicitly enabled.
 * - Projects minimal normalized fields at source: no raw objects, HTML, URLs, hint, feedback,
 *   user/session data, files, attachments, code, or free-answer replies cross worlds.
 */
(function (root) {
    'use strict';

    const PROTOCOL_VERSION = 1;
    const STEPIK_ORIGIN = 'https://stepik.org';
    const CONTROL_EVENT = 'MOODUSH_STEPIK_PROBE_CONTROL';
    const PING_EVENT = 'MOODUSH_STEPIK_PROBE_PING';
    const READY_EVENT = 'MOODUSH_STEPIK_PROBE_READY';
    const ROUTE_EVENT = 'MOODUSH_STEPIK_ROUTE_CHANGE';
    const API_EVENT = 'MOODUSH_STEPIK_API_EVENT';

    const API_PATH_RE = /^\/api\/(lessons|units|sections|steps|attempts|submissions)(?:\/([1-9][0-9]*))?\/?$/;
    const MAX_BODY_BYTES = 1024 * 1024;
    const MAX_ITEMS = 64;
    const MAX_OPTIONS = 128;
    const MAX_TEXT_LEN = 4096;
    const MAX_SHORT_TEXT_LEN = 256;
    const MAX_NUMBER_LEN = 64;

    const ALLOWED_BLOCK_NAMES = new Set([
        'choice',
        'string',
        'number',
        'matching',
        'sorting',
        'table',
        'fill-blanks',
    ]);
    const KNOWN_EXCLUDED_BLOCKS = new Set([
        'free-answer',
        'code',
        'dataset',
        'random-tasks',
        'math',
    ]);

    function isSafePosInt(value) {
        return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
    }

    function toSafePosInt(value) {
        if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return value;
        if (typeof value === 'string' && /^[1-9][0-9]{0,14}$/.test(value)) {
            const n = Number(value);
            if (Number.isSafeInteger(n) && n > 0) return n;
        }
        return null;
    }

    function sanitizeText(value, maxLen = MAX_TEXT_LEN) {
        if (typeof value !== 'string') return '';
        let text = value;
        if (text.includes('<') && text.includes('>') && typeof root.document?.createElement === 'function') {
            try {
                const tpl = root.document.createElement('template');
                tpl.innerHTML = text;
                const forbidden = tpl.content.querySelectorAll('script,style,noscript,iframe,object,embed');
                forbidden.forEach((el) => el.remove());
                text = String(tpl.content.textContent || '');
            } catch (_) {
                text = text.replace(/<[^>]*>/g, ' ');
            }
        }
        text = text.replace(/\u00a0/g, ' ').replace(/\0/g, '').normalize('NFC').replace(/\s+/gu, ' ').trim();
        if (text.length > maxLen) return '';
        return text;
    }

    function sanitizeStringArray(arr, maxItems = MAX_OPTIONS, maxLen = MAX_TEXT_LEN) {
        if (!Array.isArray(arr) || arr.length > maxItems) return null;
        const out = [];
        for (const item of arr) {
            if (typeof item !== 'string') return null;
            const clean = sanitizeText(item, maxLen);
            out.push(clean);
        }
        return out;
    }

    function projectDataset(dataset) {
        if (dataset === '' || dataset === null || dataset === undefined) {
            return '';
        }
        if (typeof dataset !== 'object' || Array.isArray(dataset)) {
            return null;
        }
        // choice: { is_multiple_choice, options: string[] }
        if (typeof dataset.is_multiple_choice === 'boolean' && Array.isArray(dataset.options)) {
            const options = sanitizeStringArray(dataset.options);
            if (!options || options.length === 0) return null;
            return {
                kind: 'choice',
                is_multiple_choice: dataset.is_multiple_choice,
                options,
            };
        }
        // table: { description, rows, columns, is_checkbox }
        if (
            Array.isArray(dataset.rows) &&
            Array.isArray(dataset.columns) &&
            typeof dataset.is_checkbox === 'boolean'
        ) {
            const rows = sanitizeStringArray(dataset.rows);
            const columns = sanitizeStringArray(dataset.columns);
            if (!rows || !columns || rows.length === 0 || columns.length === 0) return null;
            const description = typeof dataset.description === 'string'
                ? sanitizeText(dataset.description)
                : '';
            return {
                kind: 'table',
                description,
                rows,
                columns,
                is_checkbox: dataset.is_checkbox,
            };
        }
        // matching: { pairs: [{ first, second }] }
        if (Array.isArray(dataset.pairs)) {
            if (dataset.pairs.length === 0 || dataset.pairs.length > MAX_OPTIONS) return null;
            const pairs = [];
            for (const pair of dataset.pairs) {
                if (!pair || typeof pair !== 'object') return null;
                if (typeof pair.first !== 'string' || typeof pair.second !== 'string') return null;
                pairs.push({
                    first: sanitizeText(pair.first),
                    second: sanitizeText(pair.second),
                });
            }
            return { kind: 'matching', pairs };
        }
        // fill-blanks: { components: [{ type, text, options }] }
        if (Array.isArray(dataset.components)) {
            if (dataset.components.length === 0 || dataset.components.length > MAX_OPTIONS) return null;
            const components = [];
            for (const comp of dataset.components) {
                if (!comp || typeof comp !== 'object') return null;
                const type = comp.type;
                if (type !== 'text' && type !== 'input' && type !== 'select') return null;
                if (type === 'text') {
                    components.push({
                        type: 'text',
                        text: typeof comp.text === 'string' ? sanitizeText(comp.text) : '',
                        options: [],
                    });
                } else if (type === 'input') {
                    components.push({ type: 'input', text: '', options: [] });
                } else {
                    const opts = sanitizeStringArray(comp.options || []);
                    if (!opts || opts.length === 0) return null;
                    components.push({ type: 'select', text: '', options: opts });
                }
            }
            return { kind: 'fill-blanks', components };
        }
        // string: { is_text_disabled, is_file_disabled }
        if (
            typeof dataset.is_text_disabled === 'boolean' ||
            typeof dataset.is_file_disabled === 'boolean'
        ) {
            return {
                kind: 'string',
                is_text_disabled: Boolean(dataset.is_text_disabled),
                is_file_disabled: dataset.is_file_disabled !== false,
            };
        }
        // sorting: { options: string[] } (without is_multiple_choice)
        if (Array.isArray(dataset.options) && !Object.prototype.hasOwnProperty.call(dataset, 'is_multiple_choice')) {
            const options = sanitizeStringArray(dataset.options);
            if (!options || options.length === 0) return null;
            return { kind: 'sorting', options };
        }
        // Empty object (e.g., number)
        if (Object.keys(dataset).length === 0) {
            return '';
        }
        return null;
    }

    function projectReply(reply) {
        if (!reply || typeof reply !== 'object' || Array.isArray(reply)) {
            return null;
        }
        // Immediately drop excluded / unsafe reply types (code, files, attachments, formula, free-answer HTML)
        if (
            Object.prototype.hasOwnProperty.call(reply, 'code') ||
            Object.prototype.hasOwnProperty.call(reply, 'language') ||
            Object.prototype.hasOwnProperty.call(reply, 'formula') ||
            Object.prototype.hasOwnProperty.call(reply, 'file') ||
            (Array.isArray(reply.files) && reply.files.length > 0) ||
            (Array.isArray(reply.attachments) && reply.attachments.length > 0)
        ) {
            return null;
        }
        // choice: { choices: boolean[] } or table: { choices: [{ name_row, columns: [{ name, answer }] }] }
        if (Array.isArray(reply.choices)) {
            if (reply.choices.length === 0 || reply.choices.length > MAX_OPTIONS) return null;
            if (reply.choices.every((c) => typeof c === 'boolean')) {
                return { choices: reply.choices.slice() };
            }
            if (reply.choices.every((c) => c && typeof c === 'object' && typeof c.name_row === 'string' && Array.isArray(c.columns))) {
                const tableChoices = [];
                for (const row of reply.choices) {
                    if (row.columns.length === 0 || row.columns.length > MAX_OPTIONS) return null;
                    const cols = [];
                    for (const col of row.columns) {
                        if (!col || typeof col !== 'object' || typeof col.name !== 'string' || typeof col.answer !== 'boolean') {
                            return null;
                        }
                        cols.push({
                            name: sanitizeText(col.name),
                            answer: col.answer,
                        });
                    }
                    tableChoices.push({
                        name_row: sanitizeText(row.name_row),
                        columns: cols,
                    });
                }
                return { choices: tableChoices };
            }
            return null;
        }
        // matching / sorting: { ordering: int[] }
        if (Array.isArray(reply.ordering)) {
            if (reply.ordering.length === 0 || reply.ordering.length > MAX_OPTIONS) return null;
            if (!reply.ordering.every((n) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n < MAX_OPTIONS)) {
                return null;
            }
            return { ordering: reply.ordering.slice() };
        }
        // fill-blanks: { blanks: string[] }
        if (Array.isArray(reply.blanks)) {
            if (reply.blanks.length === 0 || reply.blanks.length > MAX_OPTIONS) return null;
            const blanks = [];
            for (const b of reply.blanks) {
                if (typeof b !== 'string' || /[\r\n\0]/.test(b)) return null;
                const clean = sanitizeText(b, MAX_SHORT_TEXT_LEN);
                blanks.push(clean);
            }
            return { blanks };
        }
        // number: { number: string | number }
        if (Object.prototype.hasOwnProperty.call(reply, 'number')) {
            const raw = typeof reply.number === 'number' ? String(reply.number) : reply.number;
            if (typeof raw !== 'string') return null;
            const trimmed = raw.trim();
            if (!trimmed || trimmed.length > MAX_NUMBER_LEN || /[\r\n\0]/.test(trimmed)) return null;
            return { number: trimmed };
        }
        // string: { text: string, files?: [] } — short single-line plain text only, never HTML/free-answer
        if (typeof reply.text === 'string') {
            if (/[\r\n\0<>]/.test(reply.text)) return null;
            const clean = reply.text.replace(/\u00a0/g, ' ').normalize('NFC').replace(/\s+/gu, ' ').trim();
            if (!clean || clean.length > MAX_SHORT_TEXT_LEN) return null;
            return { text: clean };
        }
        return null;
    }

    function projectResource(resource, body) {
        if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
        const list = body[resource];
        if (!Array.isArray(list) || list.length === 0 || list.length > MAX_ITEMS) return null;

        const out = [];
        if (resource === 'lessons') {
            for (const item of list) {
                if (!item || typeof item !== 'object') continue;
                const id = toSafePosInt(item.id);
                if (!id) continue;
                const steps = Array.isArray(item.steps)
                    ? item.steps.map(toSafePosInt).filter(Boolean).slice(0, 256)
                    : [];
                out.push({ id, steps });
            }
            return out.length ? out : null;
        }
        if (resource === 'units') {
            for (const item of list) {
                if (!item || typeof item !== 'object') continue;
                const id = toSafePosInt(item.id);
                const lesson = toSafePosInt(item.lesson);
                const section = toSafePosInt(item.section);
                if (!id || !lesson || !section) continue;
                const position = toSafePosInt(item.position) || 0;
                out.push({ id, lesson, section, position });
            }
            return out.length ? out : null;
        }
        if (resource === 'sections') {
            for (const item of list) {
                if (!item || typeof item !== 'object') continue;
                const id = toSafePosInt(item.id);
                const course = toSafePosInt(item.course);
                if (!id || !course) continue;
                const units = Array.isArray(item.units)
                    ? item.units.map(toSafePosInt).filter(Boolean).slice(0, 256)
                    : [];
                out.push({
                    id,
                    course,
                    units,
                    is_exam: Boolean(item.is_exam),
                });
            }
            return out.length ? out : null;
        }
        if (resource === 'steps') {
            for (const item of list) {
                if (!item || typeof item !== 'object') continue;
                const id = toSafePosInt(item.id);
                const lesson = toSafePosInt(item.lesson);
                const position = toSafePosInt(item.position);
                if (!id || !lesson || !position) continue;
                const rawName = typeof item.block?.name === 'string' ? item.block.name.trim() : '';
                const blockName = ALLOWED_BLOCK_NAMES.has(rawName)
                    ? rawName
                    : (KNOWN_EXCLUDED_BLOCKS.has(rawName) ? rawName : 'unknown');
                const updateDate = typeof item.update_date === 'string' && item.update_date.length <= 64
                    ? item.update_date.trim()
                    : '';
                const variation = toSafePosInt(item.variation) || 1;
                const variationsCount = toSafePosInt(item.variations_count) || 1;
                const isMultiple = typeof item.block?.options?.is_multiple_choice === 'boolean'
                    ? item.block.options.is_multiple_choice
                    : null;
                out.push({
                    id,
                    lesson,
                    position,
                    blockName,
                    updateDate,
                    variation,
                    variationsCount,
                    hasReview: Boolean(item.has_review || item.instruction_type === 'peer' || item.review_session),
                    isExam: Boolean(item.is_exam),
                    isMultipleChoice: isMultiple,
                });
            }
            return out.length ? out : null;
        }
        if (resource === 'attempts') {
            for (const item of list) {
                if (!item || typeof item !== 'object') continue;
                const id = toSafePosInt(item.id);
                const step = toSafePosInt(item.step);
                if (!id || !step) continue;
                const status = typeof item.status === 'string' && item.status.length <= 32
                    ? item.status.trim()
                    : '';
                const dataset = projectDataset(item.dataset);
                if (dataset === null) continue;
                out.push({ id, step, status, dataset });
            }
            return out.length ? out : null;
        }
        if (resource === 'submissions') {
            for (const item of list) {
                if (!item || typeof item !== 'object') continue;
                const id = toSafePosInt(item.id);
                const attempt = toSafePosInt(item.attempt);
                if (!id || !attempt) continue;
                const status = typeof item.status === 'string' && item.status.length <= 32
                    ? item.status.trim()
                    : '';
                const rawScore = item.score;
                let score = null;
                if (typeof rawScore === 'number' && Number.isFinite(rawScore)) {
                    score = rawScore;
                } else if (typeof rawScore === 'string' && rawScore.trim().length <= 24) {
                    score = rawScore.trim();
                }
                const time = typeof item.time === 'string' && item.time.length <= 64
                    ? item.time.trim()
                    : '';
                const reply = item.reply ? projectReply(item.reply) : null;
                // Drop replies from excluded types if reply was present and rejected
                if (item.reply && reply === null) continue;
                out.push({ id, attempt, status, score, time, reply });
            }
            return out.length ? out : null;
        }
        return null;
    }

    function parseAllowlistedApi(rawUrl, rawMethod) {
        const method = String(rawMethod || 'GET').toUpperCase();
        if (method !== 'GET' && method !== 'POST') return null;
        let parsed;
        try {
            parsed = new URL(String(rawUrl || ''), STEPIK_ORIGIN);
        } catch (_) {
            return null;
        }
        if (parsed.origin !== STEPIK_ORIGIN) return null;
        const m = parsed.pathname.match(API_PATH_RE);
        if (!m) return null;
        const resource = m[1];
        const hasId = Boolean(m[2]);
        if (method === 'POST') {
            if (hasId || (resource !== 'attempts' && resource !== 'submissions')) {
                return null;
            }
        }
        return { resource, method };
    }

    function installStepikNetworkProbe(win) {
        const targetWin = win || root;
        if (!targetWin || !targetWin.location) return null;
        if (targetWin.location.origin !== STEPIK_ORIGIN) return null;
        try {
            if (targetWin.top && targetWin.top !== targetWin) return null;
        } catch (_) {
            return null;
        }
        if (targetWin.__MOODUSH_STEPIK_PROBE_INSTALLED__) {
            return targetWin.__MOODUSH_STEPIK_PROBE_INSTALLED__;
        }

        let probeEnabled = false;
        let collectEnabled = false;
        let generation = 0;

        function post(msg) {
            try {
                targetWin.postMessage(msg, STEPIK_ORIGIN);
            } catch (_) {}
        }

        function onControlMessage(event) {
            if (event.source !== targetWin || event.origin !== STEPIK_ORIGIN) return;
            const data = event.data;
            if (!data || typeof data !== 'object' || data.v !== PROTOCOL_VERSION) return;
            if (data.type === PING_EVENT) {
                post({ type: READY_EVENT, v: PROTOCOL_VERSION });
                return;
            }
            if (data.type !== CONTROL_EVENT) return;
            probeEnabled = data.enabled === true;
            collectEnabled = probeEnabled && data.collectEnabled === true;
            if (typeof data.generation === 'number' && Number.isSafeInteger(data.generation) && data.generation >= 0) {
                generation = data.generation;
            }
        }

        targetWin.addEventListener('message', onControlMessage);

        function handleTextPayload(meta, text, capturedGen) {
            if (!probeEnabled) return;
            if (meta.resource === 'submissions' && !collectEnabled) return;
            if (typeof text !== 'string' || text.length === 0 || text.length > MAX_BODY_BYTES) return;
            let parsed;
            try {
                parsed = JSON.parse(text);
            } catch (_) {
                return;
            }
            const items = projectResource(meta.resource, parsed);
            if (!items || !probeEnabled) return;
            if (meta.resource === 'submissions' && !collectEnabled) return;
            post({
                type: API_EVENT,
                v: PROTOCOL_VERSION,
                generation: capturedGen,
                resource: meta.resource,
                method: meta.method,
                items,
            });
        }

        function handleObjectPayload(meta, body, capturedGen) {
            if (!probeEnabled) return;
            if (meta.resource === 'submissions' && !collectEnabled) return;
            const items = projectResource(meta.resource, body);
            if (!items || !probeEnabled) return;
            if (meta.resource === 'submissions' && !collectEnabled) return;
            post({
                type: API_EVENT,
                v: PROTOCOL_VERSION,
                generation: capturedGen,
                resource: meta.resource,
                method: meta.method,
                items,
            });
        }

        // Wrap history.pushState / replaceState passively
        if (targetWin.history && typeof targetWin.history.pushState === 'function') {
            const origPush = targetWin.history.pushState;
            targetWin.history.pushState = function moodushStepikPushState() {
                const ret = origPush.apply(this, arguments);
                if (probeEnabled) {
                    const g = generation;
                    Promise.resolve().then(() => {
                        if (probeEnabled) {
                            post({ type: ROUTE_EVENT, v: PROTOCOL_VERSION, generation: g });
                        }
                    });
                }
                return ret;
            };
        }
        if (targetWin.history && typeof targetWin.history.replaceState === 'function') {
            const origReplace = targetWin.history.replaceState;
            targetWin.history.replaceState = function moodushStepikReplaceState() {
                const ret = origReplace.apply(this, arguments);
                if (probeEnabled) {
                    const g = generation;
                    Promise.resolve().then(() => {
                        if (probeEnabled) {
                            post({ type: ROUTE_EVENT, v: PROTOCOL_VERSION, generation: g });
                        }
                    });
                }
                return ret;
            };
        }

        // Wrap fetch without altering returned promise or rejection
        if (typeof targetWin.fetch === 'function') {
            const nativeFetch = targetWin.fetch.bind(targetWin);
            targetWin.fetch = function moodushStepikFetch(input, init) {
                const reqUrl = typeof input === 'string'
                    ? input
                    : (input && typeof input.url === 'string' ? input.url : '');
                const reqMethod = (init && typeof init.method === 'string')
                    ? init.method
                    : (input && typeof input.method === 'string' ? input.method : 'GET');
                const promise = nativeFetch(input, init);
                if (!probeEnabled) {
                    return promise;
                }
                const capturedGen = generation;
                promise.then((response) => {
                    if (!probeEnabled || !response || !response.ok || response.redirected) return;
                    const finalUrl = response.url || reqUrl;
                    const meta = parseAllowlistedApi(finalUrl, reqMethod);
                    if (!meta) return;
                    if (meta.resource === 'submissions' && !collectEnabled) return;
                    try {
                        const ct = response.headers && typeof response.headers.get === 'function'
                            ? String(response.headers.get('content-type') || '').toLowerCase()
                            : '';
                        if (ct && !ct.includes('json')) return;
                        const cl = response.headers && typeof response.headers.get === 'function'
                            ? Number(response.headers.get('content-length') || 0)
                            : 0;
                        if (cl > MAX_BODY_BYTES) return;
                        response.clone().text().then((text) => {
                            handleTextPayload(meta, text, capturedGen);
                        }).catch(() => {});
                    } catch (_) {}
                }).catch(() => {});
                return promise;
            };
        }

        // Wrap XMLHttpRequest passively via loadend
        if (typeof targetWin.XMLHttpRequest === 'function') {
            const NativeXHR = targetWin.XMLHttpRequest;
            const origOpen = NativeXHR.prototype.open;
            const origSend = NativeXHR.prototype.send;
            NativeXHR.prototype.open = function moodushStepikXhrOpen(method, url) {
                this.__moodushStepikMethod = String(method || 'GET').toUpperCase();
                this.__moodushStepikUrl = String(url || '');
                return origOpen.apply(this, arguments);
            };
            NativeXHR.prototype.send = function moodushStepikXhrSend() {
                if (probeEnabled) {
                    const capturedGen = generation;
                    this.addEventListener('loadend', function onLoadEnd() {
                        if (!probeEnabled) return;
                        const status = Number(this.status || 0);
                        if (status < 200 || status >= 300) return;
                        const finalUrl = String(this.responseURL || this.__moodushStepikUrl || '');
                        const meta = parseAllowlistedApi(finalUrl, this.__moodushStepikMethod);
                        if (!meta) return;
                        if (meta.resource === 'submissions' && !collectEnabled) return;
                        try {
                            const ct = typeof this.getResponseHeader === 'function'
                                ? String(this.getResponseHeader('content-type') || '').toLowerCase()
                                : '';
                            if (ct && !ct.includes('json')) return;
                            if (this.responseType === 'json') {
                                if (this.response && typeof this.response === 'object') {
                                    handleObjectPayload(meta, this.response, capturedGen);
                                }
                            } else if (this.responseType === '' || this.responseType === 'text') {
                                handleTextPayload(meta, String(this.responseText || ''), capturedGen);
                            }
                        } catch (_) {}
                    }, { once: true });
                }
                return origSend.apply(this, arguments);
            };
        }

        post({ type: READY_EVENT, v: PROTOCOL_VERSION });
        const handle = {
            isEnabled: () => probeEnabled,
            isCollectEnabled: () => collectEnabled,
            getGeneration: () => generation,
            dispose() {
                probeEnabled = false;
                collectEnabled = false;
                targetWin.removeEventListener('message', onControlMessage);
            },
        };
        targetWin.__MOODUSH_STEPIK_PROBE_INSTALLED__ = handle;
        return handle;
    }

    const api = {
        PROTOCOL_VERSION,
        STEPIK_ORIGIN,
        CONTROL_EVENT,
        PING_EVENT,
        READY_EVENT,
        ROUTE_EVENT,
        API_EVENT,
        parseAllowlistedApi,
        projectDataset,
        projectReply,
        projectResource,
        installStepikNetworkProbe,
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    } else {
        installStepikNetworkProbe(root);
    }
})(globalThis);
