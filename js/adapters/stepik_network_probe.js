/**
 * MooDuSh Stepik MAIN-World Passive Network Probe (v3.5.0)
 *
 * Security & Privacy Contract:
 * - Installed dormant at document_start strictly on top-frame https://stepik.org.
 * - Makes ZERO extra requests to Stepik; never replays, retries, submits, or creates attempts.
 * - Never reads Authorization headers, cookies, storage, query user values, or request bodies.
 * - Binds every fetch/XHR observation to a single uninterrupted consent period (enabledAtStart,
 *   collectAtStart, generationAtStart, routeAtStart) verified BEFORE start and AFTER completion.
 * - Never observes or projects /api/submissions outside an active /lesson/<id>/step/<n> route,
 *   nor for excluded/unknown/ungraded blocks, nor multi-item history arrays, nor wrong/partial/unbound results.
 * - Projects reply strictly by known blockName of the bound active attempt (no heuristic reply.text).
 * - Enforces streaming byte limits on fetch clones, rejects missing application/json Content-Type
 *   and XHR redirects, and tracks SPA pushState/replaceState whenever observation OR screenshot mode is active.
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
    const LESSON_ROUTE_RE = /^\/lesson\/([1-9][0-9]*)\/step\/([1-9][0-9]*)\/?$/;
    const MAX_BODY_BYTES = 512 * 1024;
    const MAX_ITEMS_BY_RESOURCE = {
        lessons: 50,
        units: 50,
        sections: 50,
        steps: 50,
        attempts: 20,
        submissions: 1,
    };
    const MAX_OPTIONS = 128;
    const MAX_TEXT_LEN = 4096;
    const MAX_SHORT_TEXT_LEN = 200;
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

    function isStrictPosInt(value) {
        return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
    }

    function toSafePosInt(value) {
        if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return value;
        if (typeof value === 'string' && /^[1-9][0-9]{0,14}$/.test(value)) {
            const n = Number(value);
            if (Number.isSafeInteger(n) && n > 0) return n;
        }
        return null;
    }

    function parseLessonRoute(pathname) {
        const m = String(pathname || '').match(LESSON_ROUTE_RE);
        if (!m) return null;
        const lessonId = toSafePosInt(m[1]);
        const position = toSafePosInt(m[2]);
        if (!lessonId || !position) return null;
        return { lessonId, position, key: `${lessonId}:${position}` };
    }

    function isJsonContentType(contentType) {
        // Strict base MIME 'application/json' only (no +json suffixes) on both fetch & XHR (P2)
        if (typeof contentType !== 'string') return false;
        const mime = contentType.split(';')[0].trim().toLowerCase();
        return mime === 'application/json';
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
            out.push(sanitizeText(item, maxLen));
        }
        return out;
    }

    function isStepPositivelyGradedRaw(item) {
        if (!item || typeof item !== 'object') return false;
        if (item.is_exam === true || item.has_review === true || item.instruction_type === 'peer' || item.review_session != null) {
            return false;
        }
        if (item.is_graded === false || item.block?.options?.is_graded === false) {
            return false;
        }
        const worth = typeof item.worth === 'number' && Number.isFinite(item.worth) ? item.worth : null;
        const cost = typeof item.cost === 'number' && Number.isFinite(item.cost) ? item.cost : null;
        if (worth === 0 || cost === 0) return false;
        if (item.is_graded === true || item.block?.options?.is_graded === true) return true;
        if (item.is_graded == null && ((worth !== null && worth > 0) || (cost !== null && cost > 0))) {
            return true;
        }
        return false;
    }

    function projectDataset(dataset, expectedBlockName = null) {
        if (dataset === '') {
            if (expectedBlockName && expectedBlockName !== 'number' && expectedBlockName !== 'string') return null;
            return '';
        }
        if (dataset === null || dataset === undefined) {
            return null;
        }
        if (typeof dataset !== 'object' || Array.isArray(dataset)) {
            return null;
        }
        // choice: { is_multiple_choice, options: string[] }
        if (typeof dataset.is_multiple_choice === 'boolean' && Array.isArray(dataset.options)) {
            if (expectedBlockName && expectedBlockName !== 'choice') return null;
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
            if (expectedBlockName && expectedBlockName !== 'table') return null;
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
            if (expectedBlockName && expectedBlockName !== 'matching') return null;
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
            if (expectedBlockName && expectedBlockName !== 'fill-blanks') return null;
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
            if (expectedBlockName && expectedBlockName !== 'string') return null;
            return {
                kind: 'string',
                is_text_disabled: Boolean(dataset.is_text_disabled),
                is_file_disabled: dataset.is_file_disabled !== false,
            };
        }
        // sorting: { options: string[] } (without is_multiple_choice)
        if (Array.isArray(dataset.options) && !Object.prototype.hasOwnProperty.call(dataset, 'is_multiple_choice')) {
            if (expectedBlockName && expectedBlockName !== 'sorting') return null;
            const options = sanitizeStringArray(dataset.options);
            if (!options || options.length === 0) return null;
            return { kind: 'sorting', options };
        }
        // Empty object (e.g., number)
        if (Object.keys(dataset).length === 0) {
            if (expectedBlockName && expectedBlockName !== 'number' && expectedBlockName !== 'string') return null;
            return '';
        }
        return null;
    }

    /**
     * Strictly project a submission reply ONLY for a known, allowlisted Stepik blockName.
     * Never heuristically projects reply.text without knowing the block is 'string'.
     */
    function projectReplyForBlock(blockName, reply) {
        if (!ALLOWED_BLOCK_NAMES.has(blockName)) return null;
        if (!reply || typeof reply !== 'object' || Array.isArray(reply)) {
            return null;
        }
        // Unconditionally reject excluded/unsafe fields regardless of block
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

        if (blockName === 'choice') {
            if (!Array.isArray(reply.choices) || reply.choices.length === 0 || reply.choices.length > MAX_OPTIONS) {
                return null;
            }
            if (!reply.choices.every((c) => typeof c === 'boolean')) return null;
            return { choices: reply.choices.slice() };
        }

        if (blockName === 'table') {
            if (!Array.isArray(reply.choices) || reply.choices.length === 0 || reply.choices.length > MAX_OPTIONS) {
                return null;
            }
            const tableChoices = [];
            for (const row of reply.choices) {
                if (!row || typeof row !== 'object' || typeof row.name_row !== 'string' || !Array.isArray(row.columns)) {
                    return null;
                }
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

        if (blockName === 'matching' || blockName === 'sorting') {
            if (!Array.isArray(reply.ordering) || reply.ordering.length === 0 || reply.ordering.length > MAX_OPTIONS) {
                return null;
            }
            if (!reply.ordering.every((n) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n < MAX_OPTIONS)) {
                return null;
            }
            return { ordering: reply.ordering.slice() };
        }

        if (blockName === 'fill-blanks') {
            if (!Array.isArray(reply.blanks) || reply.blanks.length === 0 || reply.blanks.length > MAX_OPTIONS) {
                return null;
            }
            const blanks = [];
            for (const b of reply.blanks) {
                if (typeof b !== 'string' || /[\r\n\0]/.test(b)) return null;
                const clean = sanitizeText(b, MAX_SHORT_TEXT_LEN);
                blanks.push(clean);
            }
            return { blanks };
        }

        if (blockName === 'number') {
            if (!Object.prototype.hasOwnProperty.call(reply, 'number')) return null;
            const raw = typeof reply.number === 'number' ? String(reply.number) : reply.number;
            if (typeof raw !== 'string') return null;
            const trimmed = raw.trim();
            if (!trimmed || trimmed.length > MAX_NUMBER_LEN || /[\r\n\0]/.test(trimmed)) return null;
            return { number: trimmed };
        }

        if (blockName === 'string') {
            if (typeof reply.text !== 'string') return null;
            if (/[\r\n\0<>]/.test(reply.text)) return null;
            const clean = reply.text.replace(/\u00a0/g, ' ').normalize('NFC').replace(/\s+/gu, ' ').trim();
            if (!clean || clean.length > MAX_SHORT_TEXT_LEN) return null;
            return { text: clean };
        }

        return null;
    }

    function isDatasetKindCompatibleWithBlock(datasetKind, blockName) {
        if (!datasetKind || !ALLOWED_BLOCK_NAMES.has(blockName)) return false;
        if (datasetKind === 'empty') return blockName === 'number' || blockName === 'string';
        return datasetKind === blockName;
    }

    function reconcileStepEligibility(stepId, context) {
        if (!context?.stepAttempts || !context?.eligibleAttempts || !context?.boundSubmissions) return;
        const perStep = context.stepAttempts.get(stepId);
        const stepInfo = context.eligibleSteps?.get(stepId) || null;
        const activeEntries = [];
        if (perStep) {
            for (const [attId, entry] of perStep.entries()) {
                if (entry && entry.status === 'active') {
                    activeEntries.push([attId, entry]);
                }
            }
        }
        const uniqueActiveId = (
            activeEntries.length === 1 &&
            stepInfo &&
            isDatasetKindCompatibleWithBlock(activeEntries[0][1].datasetKind, stepInfo.blockName)
        )
            ? activeEntries[0][0]
            : null;

        for (const [attId, info] of context.eligibleAttempts.entries()) {
            if (info.stepId === stepId && attId !== uniqueActiveId) {
                context.eligibleAttempts.delete(attId);
            }
        }
        for (const [subId, bInfo] of context.boundSubmissions.entries()) {
            const completed = !activeEntries.length && stepInfo?.blockName === bInfo.blockName &&
                perStep?.get(bInfo.attemptId)?.status === 'completed';
            if (bInfo.stepId === stepId && bInfo.attemptId !== uniqueActiveId && !completed) {
                context.boundSubmissions.delete(subId);
            }
        }
        if (uniqueActiveId !== null) {
            context.eligibleAttempts.set(uniqueActiveId, { stepId, ...stepInfo });
            while (context.eligibleAttempts.size > 32) {
                context.eligibleAttempts.delete(context.eligibleAttempts.keys().next().value);
            }
        }
    }
    function projectResource(resource, body, context = {}) {
        if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
        const list = body[resource];
        const maxItems = MAX_ITEMS_BY_RESOURCE[resource] || 50;
        if (!Array.isArray(list) || list.length === 0 || list.length > maxItems) return null;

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
                // Strict integer variation: never coerce strings like "1" or substitute 1 (P1-D)
                const variation = isStrictPosInt(item.variation) ? item.variation : null;
                const variationsCount = isStrictPosInt(item.variations_count) ? item.variations_count : null;
                const isMultiple = typeof item.block?.options?.is_multiple_choice === 'boolean'
                    ? item.block.options.is_multiple_choice
                    : null;
                const worth = typeof item.worth === 'number' && Number.isFinite(item.worth) ? item.worth : null;
                const cost = typeof item.cost === 'number' && Number.isFinite(item.cost) ? item.cost : null;
                const isGraded = typeof item.is_graded === 'boolean' ? item.is_graded : null;
                const blockIsGraded = typeof item.block?.options?.is_graded === 'boolean'
                    ? item.block.options.is_graded
                    : null;
                const projected = {
                    id,
                    lesson,
                    position,
                    blockName,
                    updateDate,
                    variation,
                    variationsCount,
                    worth,
                    cost,
                    isGraded,
                    blockIsGraded,
                    hasReview: Boolean(item.has_review || item.instruction_type === 'peer' || item.review_session != null),
                    isExam: Boolean(item.is_exam),
                    isMultipleChoice: isMultiple,
                };
                out.push(projected);

                if (
                    context.eligibleSteps &&
                    context.route &&
                    lesson === context.route.lessonId &&
                    ALLOWED_BLOCK_NAMES.has(blockName) &&
                    variation !== null &&
                    isStepPositivelyGradedRaw(item)
                ) {
                    context.eligibleSteps.set(id, { blockName, lesson, position });
                    while (context.eligibleSteps.size > 32) {
                        context.eligibleSteps.delete(context.eligibleSteps.keys().next().value);
                    }
                    // Reconcile any attempts that arrived BEFORE steps (P1-A)!
                    reconcileStepEligibility(id, context);
                } else if (context.eligibleSteps) {
                    context.eligibleSteps.delete(id);
                    reconcileStepEligibility(id, context);
                }
            }
            return out.length ? out : null;
        }
        if (resource === 'attempts') {
            const touchedSteps = new Set();
            for (const item of list) {
                if (!item || typeof item !== 'object') continue;
                const id = toSafePosInt(item.id);
                const step = toSafePosInt(item.step);
                if (!id || !step) continue;
                const status = typeof item.status === 'string' && item.status.length <= 32
                    ? item.status.trim()
                    : '';
                const stepInfo = context.eligibleSteps?.get(step) || null;
                // Only project dataset if a non-null dataset property was actually provided on the attempt payload
                const hasDatasetProp = Object.prototype.hasOwnProperty.call(item, 'dataset') && item.dataset !== undefined && item.dataset !== null;
                const dataset = hasDatasetProp ? projectDataset(item.dataset, stepInfo?.blockName || null) : null;
                const datasetKind = dataset === ''
                    ? 'empty'
                    : (dataset && typeof dataset === 'object' ? dataset.kind : null);

                // Track ALL observed attempt statuses & datasetKind for this step (supports attempts -> steps order AND status-only active ambiguity!)
                if (context.stepAttempts) {
                    let perStep = context.stepAttempts.get(step);
                    if (!perStep) {
                        perStep = new Map();
                        context.stepAttempts.set(step, perStep);
                        if (context.stepAttempts.size > 64) context.stepAttempts.delete(context.stepAttempts.keys().next().value);
                    }
                    const prevEntry = perStep.get(id);
                    perStep.set(id, {
                        status,
                        datasetKind: datasetKind !== null ? datasetKind : (prevEntry?.datasetKind ?? null),
                    });
                    while (perStep.size > 32) {
                        perStep.delete(perStep.keys().next().value);
                    }
                    touchedSteps.add(step);
                }

                if (dataset !== null) {
                    out.push({ id, step, status, dataset });
                } else if (status) {
                    // Forward status-only update for ANY status (including 2nd active without dataset!) so ISOLATED drops ambiguity immediately (P1-C)
                    out.push({ id, step, status, dataset: null, statusOnly: true });
                }
            }
            for (const stepId of touchedSteps) {
                reconcileStepEligibility(stepId, context);
            }
            return out.length ? out : null;
        }
        if (resource === 'submissions') {
            // Strictly single-item only; never project history or mixed GET arrays
            if (list.length !== 1) return null;
            if (!context.route || !context.eligibleAttempts || !context.boundSubmissions) return null;
            const item = list[0];
            if (!item || typeof item !== 'object') return null;
            const id = toSafePosInt(item.id);
            const attempt = toSafePosInt(item.attempt);
            if (!id || !attempt) return null;

            const attemptInfo = context.method === 'GET' ? context.boundSubmissions.get(id) : context.eligibleAttempts.get(attempt);
            if (attemptInfo?.lesson !== context.route.lessonId || attemptInfo?.position !== context.route.position) return null;
            if (!attemptInfo || !ALLOWED_BLOCK_NAMES.has(attemptInfo.blockName)) return null;

            const status = typeof item.status === 'string' && item.status.length <= 32
                ? item.status.trim()
                : '';

            // Drop wrong/error/partial/non-eligible statuses directly in MAIN before postMessage!
            // Live Stepik API serializes Submission.score as either numeric 1 / 1.0 or decimal string "1" / "1.0" / "1.00".
            const parsedFullScore =
                (typeof item.score === 'number' && Number.isFinite(item.score) && item.score === 1) ||
                (typeof item.score === 'string' && /^1(?:\.0{1,6})?$/.test(item.score));
            const isPendingStatus = status === 'evaluation' || status === 'pending' || status === '';
            const isFullCorrectStatus = status === 'correct' && parsedFullScore;
            if (!isPendingStatus && !isFullCorrectStatus) {
                context.boundSubmissions.delete(id);
                return null;
            }

            if (context.method === 'POST') {
                context.boundSubmissions.set(id, Object.freeze({
                    lesson: attemptInfo.lesson, position: attemptInfo.position, createdAt: Date.now(),
                    attemptId: attempt,
                    stepId: attemptInfo.stepId,
                    blockName: attemptInfo.blockName,
                    generation: context.generation,
                }));
                while (context.boundSubmissions.size > 16) {
                    context.boundSubmissions.delete(context.boundSubmissions.keys().next().value);
                }
            } else if (context.method === 'GET') {
                const bound = context.boundSubmissions.get(id);
                if (!bound || Date.now() - bound.createdAt > 120000 || bound.attemptId !== attempt || bound.stepId !== attemptInfo.stepId || bound.generation !== context.generation) {
                    return null;
                }
            } else {
                return null;
            }

            const score = parsedFullScore
                ? 1
                : (typeof item.score === 'number' && Number.isFinite(item.score) ? item.score : null);
            const time = typeof item.time === 'string' && item.time.length <= 64
                ? item.time.trim()
                : '';

            let reply = null;
            if (item.reply !== undefined && item.reply !== null) {
                reply = projectReplyForBlock(attemptInfo.blockName, item.reply);
                if (reply === null) {
                    context.boundSubmissions.delete(id);
                    return null;
                }
            }

            if (isFullCorrectStatus) {
                context.boundSubmissions.delete(id);
            }
            return [{ id, attempt, status, score, time, reply }];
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
        return { resource, method, pathname: parsed.pathname };
    }

    async function readBoundedResponseText(response, maxBytes = MAX_BODY_BYTES) {
        // Streaming reader enforces byte limit DURING read without buffering arbitrary bodies
        if (response?.body && typeof response.body.getReader === 'function') {
            const reader = response.body.getReader();
            const chunks = [];
            let total = 0;
            try {
                while (true) {
                    const { done, value } = await reader.read();
                    if (done) break;
                    if (!value) continue;
                    total += value.byteLength;
                    if (total > maxBytes) {
                        try { await reader.cancel(); } catch (_) {}
                        return null;
                    }
                    chunks.push(value);
                }
            } catch (_) {
                try { await reader.cancel(); } catch (__) {}
                return null;
            }
            const merged = new Uint8Array(total);
            let offset = 0;
            for (const c of chunks) {
                merged.set(c, offset);
                offset += c.byteLength;
            }
            return new TextDecoder('utf-8').decode(merged);
        }
        if (typeof response?.text === 'function') {
            const text = await response.text();
            if (typeof text !== 'string') return null;
            const byteLen = new TextEncoder().encode(text).byteLength;
            if (byteLen === 0 || byteLen > maxBytes) return null;
            return text;
        }
        return null;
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
        let routeWatchEnabled = false;
        let generation = 0;
        let routeGeneration = 0;
        let currentRouteKey = parseLessonRoute(targetWin.location.pathname)?.key || null;

        // Route-scoped MAIN caches for strict submission gating (P0-2 & P1-C)
        const eligibleSteps = new Map();
        const stepAttempts = new Map();
        const eligibleAttempts = new Map();
        const boundSubmissions = new Map();

        function clearSubmissionBindings() {
            boundSubmissions.clear();
        }

        function clearRouteState() {
            eligibleSteps.clear();
            stepAttempts.clear();
            eligibleAttempts.clear();
            boundSubmissions.clear();
        }

        function syncRouteIfChanged() {
            const nextKey = parseLessonRoute(targetWin.location.pathname)?.key || null;
            if (nextKey !== currentRouteKey) {
                currentRouteKey = nextKey;
                routeGeneration++;
                // Keep bounded step metadata for preloaded positions. Only a POST on
                // the live route can bind a submission, never a prefetch or history GET.
                clearSubmissionBindings();
                return true;
            }
            return false;
        }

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

            const nextEnabled = data.enabled === true;
            const nextCollect = nextEnabled && data.collectEnabled === true;
            const nextRouteWatch = nextEnabled || data.routeWatchEnabled === true;
            const nextGen = (typeof data.generation === 'number' && Number.isSafeInteger(data.generation) && data.generation >= 0)
                ? data.generation
                : generation;

            const genChanged = nextGen !== generation;
            const collectChanged = nextCollect !== collectEnabled;
            const enabledChanged = nextEnabled !== probeEnabled;

            probeEnabled = nextEnabled;
            collectEnabled = nextCollect;
            routeWatchEnabled = nextRouteWatch;
            generation = nextGen;

            if (!probeEnabled || genChanged || enabledChanged) {
                clearRouteState();
            } else if (collectChanged) {
                clearSubmissionBindings();
            }
            syncRouteIfChanged();
        }

        function onPopState() {
            syncRouteIfChanged();
        }

        targetWin.addEventListener('message', onControlMessage);
        targetWin.addEventListener('popstate', onPopState);

        function emitIfValid(meta, body, captured) {
            syncRouteIfChanged();
            const liveRoute = parseLessonRoute(targetWin.location.pathname);
            if (!probeEnabled || generation !== captured.generation) return;
            if (meta.resource === 'submissions' && (captured.routeGeneration !== routeGeneration ||
                (liveRoute?.key || null) !== (captured.route?.key || null))) return;
            if (meta.resource === 'submissions') {
                if (!collectEnabled || !liveRoute) return;
            }
            const items = projectResource(meta.resource, body, {
                route: liveRoute,
                method: meta.method,
                generation: captured.generation,
                eligibleSteps,
                stepAttempts,
                eligibleAttempts,
                boundSubmissions,
            });
            if (!items || !probeEnabled || generation !== captured.generation) return;
            if (meta.resource === 'submissions' && !collectEnabled) return;
            post({
                type: API_EVENT,
                v: PROTOCOL_VERSION,
                generation: captured.generation,
                routeKey: liveRoute?.key,
                resource: meta.resource,
                method: meta.method,
                items,
            });
        }

        function handleTextPayload(meta, text, captured) {
            if (!probeEnabled || generation !== captured.generation) return;
            if (meta.resource === 'submissions' && (!collectEnabled || !captured.route)) return;
            if (typeof text !== 'string' || text.length === 0) return;
            if (new TextEncoder().encode(text).byteLength > MAX_BODY_BYTES) return;
            let parsed;
            try {
                parsed = JSON.parse(text);
            } catch (_) {
                return;
            }
            emitIfValid(meta, parsed, captured);
        }

        // Wrap history.pushState / replaceState passively — emit whenever observation OR screenshot mode is active!
        function notifyRouteChange() {
            syncRouteIfChanged();
            if (routeWatchEnabled || probeEnabled) {
                const g = generation;
                Promise.resolve().then(() => {
                    if (routeWatchEnabled || probeEnabled) {
                        post({ type: ROUTE_EVENT, v: PROTOCOL_VERSION, generation: g });
                    }
                });
            }
        }

        if (targetWin.history && typeof targetWin.history.pushState === 'function') {
            const origPush = targetWin.history.pushState;
            targetWin.history.pushState = function moodushStepikPushState() {
                const ret = origPush.apply(this, arguments);
                notifyRouteChange();
                return ret;
            };
        }
        if (targetWin.history && typeof targetWin.history.replaceState === 'function') {
            const origReplace = targetWin.history.replaceState;
            targetWin.history.replaceState = function moodushStepikReplaceState() {
                const ret = origReplace.apply(this, arguments);
                notifyRouteChange();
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

                // Bind consent, generation & route BEFORE calling nativeFetch (P0-1 & P0-2)!
                syncRouteIfChanged();
                const enabledAtStart = probeEnabled;
                const collectAtStart = collectEnabled;
                const genAtStart = generation, routeGenAtStart = routeGeneration;
                const routeAtStart = parseLessonRoute(targetWin.location.pathname);
                const reqMeta = enabledAtStart ? parseAllowlistedApi(reqUrl, reqMethod) : null;
                const shouldObserve = Boolean(
                    enabledAtStart &&
                    reqMeta &&
                    (reqMeta.resource !== 'submissions' || (collectAtStart && routeAtStart !== null)),
                );

                const promise = nativeFetch(input, init);
                if (!shouldObserve) {
                    return promise;
                }

                const captured = { generation: genAtStart, routeGeneration: routeGenAtStart, route: routeAtStart };
                promise.then((response) => {
                    if (!probeEnabled || generation !== captured.generation) return;
                    if (!response || !response.ok || response.redirected) return;
                    const finalUrl = response.url || reqUrl;
                    const finalMeta = parseAllowlistedApi(finalUrl, reqMethod);
                    if (!finalMeta || finalMeta.resource !== reqMeta.resource || finalMeta.pathname !== reqMeta.pathname) return;
                    if (finalMeta.resource === 'submissions' && (!collectEnabled || !captured.route)) return;
                    try {
                        const ct = response.headers && typeof response.headers.get === 'function'
                            ? response.headers.get('content-type')
                            : null;
                        // Require explicit application/json Content-Type (P2)
                        if (!isJsonContentType(ct)) return;
                        const cl = response.headers && typeof response.headers.get === 'function'
                            ? Number(response.headers.get('content-length') || 0)
                            : 0;
                        if (Number.isFinite(cl) && cl > MAX_BODY_BYTES) return;
                        const cloned = response.clone();
                        readBoundedResponseText(cloned, MAX_BODY_BYTES).then((text) => {
                            if (text !== null) handleTextPayload(finalMeta, text, captured);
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
            const xhrMeta = new WeakMap();
            NativeXHR.prototype.open = function moodushStepikXhrOpen(method, url) {
                const rawMethod = String(method || 'GET').toUpperCase();
                const rawUrl = String(url || '');
                let expectedHref = null;
                try {
                    expectedHref = new URL(rawUrl, targetWin.location.href).href;
                } catch (_) {
                    expectedHref = null;
                }
                xhrMeta.set(this, { method: rawMethod, url: rawUrl, expectedHref });
                return origOpen.apply(this, arguments);
            };
            NativeXHR.prototype.send = function moodushStepikXhrSend() {
                const info = xhrMeta.get(this) || { method: 'GET', url: '', expectedHref: null };
                // Bind consent, generation & route BEFORE calling origSend (P0-1 & P0-2)!
                syncRouteIfChanged();
                const enabledAtStart = probeEnabled;
                const collectAtStart = collectEnabled;
                const genAtStart = generation, routeGenAtStart = routeGeneration;
                const routeAtStart = parseLessonRoute(targetWin.location.pathname);
                const reqMeta = enabledAtStart && info.expectedHref
                    ? parseAllowlistedApi(info.expectedHref, info.method)
                    : null;
                const shouldObserve = Boolean(
                    enabledAtStart &&
                    reqMeta &&
                    info.expectedHref &&
                    (reqMeta.resource !== 'submissions' || (collectAtStart && routeAtStart !== null)),
                );

                if (shouldObserve) {
                    const captured = { generation: genAtStart, routeGeneration: routeGenAtStart, route: routeAtStart, expectedHref: info.expectedHref };
                    this.addEventListener('loadend', function onLoadEnd() {
                        if (!probeEnabled || generation !== captured.generation) return;
                        const status = Number(this.status || 0);
                        if (status < 200 || status >= 300) return;

                        // Reject ANY XHR redirect (including same-path query redirects!) without logging/parsing query params (P2)
                        let finalHref = null;
                        try {
                            finalHref = this.responseURL ? new URL(String(this.responseURL), targetWin.location.href).href : null;
                        } catch (_) {
                            finalHref = null;
                        }
                        if (!finalHref || finalHref !== captured.expectedHref) {
                            return;
                        }
                        const finalMeta = parseAllowlistedApi(finalHref, info.method);
                        if (!finalMeta || finalMeta.resource !== reqMeta.resource || finalMeta.pathname !== reqMeta.pathname) {
                            return;
                        }
                        if (finalMeta.resource === 'submissions' && (!collectEnabled || !captured.route)) return;

                        try {
                            const ct = typeof this.getResponseHeader === 'function'
                                ? this.getResponseHeader('content-type')
                                : null;
                            if (!isJsonContentType(ct)) return;
                            const cl = typeof this.getResponseHeader === 'function'
                                ? Number(this.getResponseHeader('content-length') || 0)
                                : 0;
                            if (Number.isFinite(cl) && cl > MAX_BODY_BYTES) return;

                            if (this.responseType === 'json') {
                                if (this.response && typeof this.response === 'object') {
                                    const serialized = JSON.stringify(this.response);
                                    if (new TextEncoder().encode(serialized).byteLength > MAX_BODY_BYTES) return;
                                    emitIfValid(finalMeta, this.response, captured);
                                }
                            } else if (this.responseType === '' || this.responseType === 'text') {
                                handleTextPayload(finalMeta, String(this.responseText || ''), captured);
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
            isRouteWatchEnabled: () => routeWatchEnabled,
            getGeneration: () => generation,
            dispose() {
                probeEnabled = false;
                collectEnabled = false;
                routeWatchEnabled = false;
                clearRouteState();
                targetWin.removeEventListener('message', onControlMessage);
                targetWin.removeEventListener('popstate', onPopState);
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
        MAX_BODY_BYTES,
        parseLessonRoute,
        parseAllowlistedApi,
        isJsonContentType,
        isStepPositivelyGradedRaw,
        projectDataset,
        projectReplyForBlock,
        projectResource,
        readBoundedResponseText,
        installStepikNetworkProbe,
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    } else {
        installStepikNetworkProbe(root);
    }
})(globalThis);
