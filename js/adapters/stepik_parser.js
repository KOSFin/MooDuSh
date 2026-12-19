/**
 * MooDuSh Stepik Pure Parser, Identity Codec, Scope Resolver & Submission Joiner (v3.5.0)
 *
 * Implements the RFC Stepik v3.5.0 contract over LMS v3:
 * - Exact canonicalization & SHA-256 identity (matching python/app/lms_v3_service.py)
 * - All 7 Phase 1 Stepik quiz types: choice (single/multi), string, number, matching,
 *   sorting, table (radio/checkbox), fill-blanks (select/input/mixed)
 * - Strict exclusion of free-answer, code, dataset, random-tasks, math, unknown, exam, peer-review
 * - Frozen dataset shuffle order + strict full-credit (status === 'correct' && score === 1) verdict
 */
(function (root) {
    'use strict';

    const STEPIK_ORIGIN = 'https://stepik.org';
    const STEPIK_HOST = 'stepik.org';
    const PROFILE = 'stepik.1';
    const PARSER_VERSION = '1.0.0';
    const ROUTE_PATH_RE = /^\/lesson\/([1-9][0-9]*)\/step\/([1-9][0-9]*)\/?$/;
    const OWN_HOST_SELECTOR = '[data-moodush-host],[data-moodush-inline-host]';
    const PENDING_SUBMISSION_TTL_MS = 120000;
    const MAX_SHORT_TEXT_LEN = 200;
    const MAX_TEXT_LEN = 4096;
    const MAX_ITEMS = 128;

    const SUPPORTED_BLOCKS = new Set([
        'choice',
        'string',
        'number',
        'matching',
        'sorting',
        'table',
        'fill-blanks',
    ]);
    const EXCLUDED_BLOCKS = new Set([
        'free-answer',
        'code',
        'dataset',
        'random-tasks',
        'math',
    ]);
    const WHOLE_GROUPS = new Set([
        'match',
        'ordering',
        'matrix',
        'gapselect',
        'multianswer',
    ]);

    const PII_SECRET_RE =
        /[\0]|(?:sesskey|csrftoken|sessionid|user_?id|password|cookie|token|signature|bearer)\s*[:=]|[\w.+-]+@[\w.-]+\.[a-z]{2,}|\+?\d[\d\s()-]{8,}\d/iu;
    const NUMBER_RE = /^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)(?:[eE][+-]?\d+)?$/;

    const normalize = (s) => String(s).replace(/\u00a0/g, ' ').normalize('NFC');
    const clean = (s) => normalize(s).replace(/\s+/gu, ' ').trim();

    function compareCodePoints(a, b) {
        const x = Array.from(String(a));
        const y = Array.from(String(b));
        const len = Math.min(x.length, y.length);
        for (let i = 0; i < len; i += 1) {
            const d = x[i].codePointAt(0) - y[i].codePointAt(0);
            if (d !== 0) return d;
        }
        return x.length - y.length;
    }

    function canonical(value) {
        if (Array.isArray(value)) {
            return '[' + value.map(canonical).join(',') + ']';
        }
        if (value && typeof value === 'object') {
            return (
                '{' +
                Object.keys(value)
                    .sort(compareCodePoints)
                    .map((k) => canonical(k) + ':' + canonical(value[k]))
                    .join(',') +
                '}'
            );
        }
        return JSON.stringify(typeof value === 'string' ? normalize(value) : value);
    }

    const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

    // FIPS 180-4 SHA-256 fallback (matches moodle_v2_parser.js & Python hashlib.sha256)
    function sha256(bytes) {
        const h = new Uint32Array([
            0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
            0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
        ]);
        const k = [
            0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
            0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
            0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
            0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
            0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
            0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
            0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
            0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
        ];
        const data = new DataView(new ArrayBuffer(Math.ceil((bytes.length + 9) / 64) * 64));
        new Uint8Array(data.buffer).set(bytes);
        data.setUint8(bytes.length, 128);
        data.setBigUint64(data.byteLength - 8, BigInt(bytes.length) * 8n);
        const rot = (x, n) => (x >>> n) | (x << (32 - n));
        const w = new Uint32Array(64);
        for (let offset = 0; offset < data.byteLength; offset += 64) {
            for (let i = 0; i < 16; i += 1) w[i] = data.getUint32(offset + 4 * i);
            for (let i = 16; i < 64; i += 1) {
                const x = w[i - 15];
                const y = w[i - 2];
                w[i] =
                    w[i - 16] +
                    (rot(x, 7) ^ rot(x, 18) ^ (x >>> 3)) +
                    w[i - 7] +
                    (rot(y, 17) ^ rot(y, 19) ^ (y >>> 10));
            }
            let [a, b, c, d, e, f, g, j] = h;
            for (let i = 0; i < 64; i += 1) {
                const t = j + (rot(e, 6) ^ rot(e, 11) ^ rot(e, 25)) + ((e & f) ^ (~e & g)) + k[i] + w[i];
                const u = (rot(a, 2) ^ rot(a, 13) ^ rot(a, 22)) + ((a & b) ^ (a & c) ^ (b & c));
                j = g;
                g = f;
                f = e;
                e = d + t;
                d = c;
                c = b;
                b = a;
                a = t + u;
            }
            [a, b, c, d, e, f, g, j].forEach((v, i) => {
                h[i] += v;
            });
        }
        return Array.from(h, (n) => n.toString(16).padStart(8, '0')).join('');
    }

    async function digest(value) {
        const bytes = new TextEncoder().encode(canonical(value));
        if (root.crypto?.subtle?.digest) {
            try {
                return hex(new Uint8Array(await root.crypto.subtle.digest('SHA-256', bytes)));
            } catch (_) {
                // Fall back to pure JS SHA-256
            }
        }
        return sha256(bytes);
    }

    function uuid() {
        if (root.crypto?.randomUUID) return root.crypto.randomUUID();
        const bytes = new Uint8Array(16);
        if (root.crypto?.getRandomValues) {
            root.crypto.getRandomValues(bytes);
        } else {
            for (let i = 0; i < 16; i += 1) bytes[i] = Math.floor(Math.random() * 256);
        }
        bytes[6] = (bytes[6] & 0x0f) | 0x40;
        bytes[8] = (bytes[8] & 0x3f) | 0x80;
        const h = hex(bytes);
        return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
    }

    function isValidText(s, maxLen = MAX_TEXT_LEN) {
        return (
            typeof s === 'string' &&
            s.length > 0 &&
            s.length <= maxLen &&
            !!s.trim() &&
            !s.includes('\0') &&
            !PII_SECRET_RE.test(s)
        );
    }

    function isValidShortText(s) {
        return (
            typeof s === 'string' &&
            !/[\r\n\0<>]/.test(s) &&
            isValidText(clean(s), MAX_SHORT_TEXT_LEN)
        );
    }

    function parseSafePosInt(raw) {
        if (typeof raw === 'number') {
            return Number.isSafeInteger(raw) && raw > 0 ? raw : null;
        }
        if (typeof raw === 'string' && /^[1-9][0-9]{0,14}$/.test(raw)) {
            const n = Number(raw);
            return Number.isSafeInteger(n) && n > 0 ? n : null;
        }
        return null;
    }

    function parseRoute(rawUrl) {
        let u;
        try {
            u = new URL(String(rawUrl || ''));
        } catch (_) {
            return null;
        }
        if (u.origin !== STEPIK_ORIGIN || u.username || u.password) return null;
        const m = u.pathname.match(ROUTE_PATH_RE);
        if (!m) return null;
        const lessonId = parseSafePosInt(m[1]);
        const position = parseSafePosInt(m[2]);
        if (!lessonId || !position) return null;

        const units = u.searchParams.getAll('unit');
        let unitId = null;
        if (units.length > 1) return null;
        if (units.length === 1) {
            unitId = parseSafePosInt(units[0]);
            if (!unitId) return null;
        }
        return {
            origin: STEPIK_ORIGIN,
            siteHost: STEPIK_HOST,
            lessonId,
            position,
            unitId,
            canonicalPath: `/lesson/${lessonId}/step/${position}`,
        };
    }

    function createMetadataStore() {
        const lessons = new Map();
        const units = new Map();
        const sections = new Map();
        const steps = new Map();
        const attempts = new Map();

        function trimMap(map, limit) {
            while (map.size > limit) {
                map.delete(map.keys().next().value);
            }
        }

        function ingest(resource, items) {
            if (!Array.isArray(items)) return false;
            let changed = false;
            if (resource === 'lessons') {
                for (const item of items) {
                    const id = parseSafePosInt(item?.id);
                    if (!id) continue;
                    const stepIds = Array.isArray(item.steps)
                        ? item.steps.map(parseSafePosInt).filter(Boolean)
                        : [];
                    lessons.set(id, { id, steps: stepIds });
                    changed = true;
                }
                trimMap(lessons, 64);
            } else if (resource === 'units') {
                for (const item of items) {
                    const id = parseSafePosInt(item?.id);
                    const lesson = parseSafePosInt(item?.lesson);
                    const section = parseSafePosInt(item?.section);
                    if (!id || !lesson || !section) continue;
                    units.set(id, { id, lesson, section, position: parseSafePosInt(item.position) || 0 });
                    changed = true;
                }
                trimMap(units, 128);
            } else if (resource === 'sections') {
                for (const item of items) {
                    const id = parseSafePosInt(item?.id);
                    const course = parseSafePosInt(item?.course);
                    if (!id || !course) continue;
                    sections.set(id, {
                        id,
                        course,
                        units: Array.isArray(item.units) ? item.units.map(parseSafePosInt).filter(Boolean) : [],
                        is_exam: Boolean(item.is_exam),
                    });
                    changed = true;
                }
                trimMap(sections, 128);
            } else if (resource === 'steps') {
                for (const item of items) {
                    const id = parseSafePosInt(item?.id);
                    const lesson = parseSafePosInt(item?.lesson);
                    const position = parseSafePosInt(item?.position);
                    if (!id || !lesson || !position) continue;
                    steps.set(id, {
                        id,
                        lesson,
                        position,
                        blockName: String(item.blockName || 'unknown'),
                        updateDate: typeof item.updateDate === 'string' ? item.updateDate.trim() : '',
                        variation: parseSafePosInt(item.variation) || 1,
                        variationsCount: parseSafePosInt(item.variationsCount) || 1,
                        hasReview: Boolean(item.hasReview),
                        isExam: Boolean(item.isExam),
                        isMultipleChoice: typeof item.isMultipleChoice === 'boolean' ? item.isMultipleChoice : null,
                    });
                    changed = true;
                }
                trimMap(steps, 128);
            } else if (resource === 'attempts') {
                for (const item of items) {
                    const id = parseSafePosInt(item?.id);
                    const step = parseSafePosInt(item?.step);
                    if (!id || !step) continue;
                    const existing = attempts.get(id);
                    // Freeze original dataset shuffle order once seen for an attempt ID!
                    const frozenDataset = existing ? existing.dataset : cloneDataset(item.dataset);
                    if (frozenDataset === null) continue;
                    attempts.set(id, {
                        id,
                        step,
                        status: typeof item.status === 'string' ? item.status : (existing?.status || ''),
                        dataset: frozenDataset,
                        seenAt: Date.now(),
                    });
                    changed = true;
                }
                trimMap(attempts, 128);
            }
            return changed;
        }

        function clear() {
            lessons.clear();
            units.clear();
            sections.clear();
            steps.clear();
            attempts.clear();
        }

        return { lessons, units, sections, steps, attempts, ingest, clear };
    }

    function cloneDataset(dataset) {
        if (dataset === '') return '';
        if (!dataset || typeof dataset !== 'object') return null;
        try {
            return JSON.parse(JSON.stringify(dataset));
        } catch (_) {
            return null;
        }
    }

    function resolveScope(route, store) {
        if (!route) return { ready: false, reason: 'invalid_route' };
        const testKey = 'lesson_' + route.lessonId;
        if (route.unitId) {
            const unit = store.units.get(route.unitId);
            if (!unit) return { ready: false, reason: 'missing_unit' };
            if (unit.lesson !== route.lessonId) {
                return { ready: false, suspended: true, reason: 'unit_lesson_conflict' };
            }
            const section = store.sections.get(unit.section);
            if (!section) return { ready: false, reason: 'missing_section' };
            if (section.is_exam) {
                return { ready: false, excluded: true, reason: 'exam_section' };
            }
            return {
                ready: true,
                scope: {
                    platform: 'stepik',
                    siteHost: STEPIK_HOST,
                    courseKey: 'course_' + section.course,
                    testKey,
                },
            };
        }

        // No explicit ?unit=: use single unambiguous linked course if available, else standalone lesson fallback
        const matchingUnits = [...store.units.values()].filter((u) => u.lesson === route.lessonId);
        const courses = new Set();
        let pendingSection = false;
        for (const u of matchingUnits) {
            const sec = store.sections.get(u.section);
            if (!sec) {
                pendingSection = true;
                continue;
            }
            if (sec.is_exam) {
                return { ready: false, excluded: true, reason: 'exam_section' };
            }
            courses.add(sec.course);
        }
        if (pendingSection && courses.size === 0) {
            return { ready: false, reason: 'missing_section' };
        }
        const courseKey = courses.size === 1
            ? 'course_' + [...courses][0]
            : testKey;
        return {
            ready: true,
            scope: {
                platform: 'stepik',
                siteHost: STEPIK_HOST,
                courseKey,
                testKey,
            },
        };
    }

    function resolveCurrentStep(route, store) {
        if (!route) return { ready: false, reason: 'invalid_route' };
        const lesson = store.lessons.get(route.lessonId);
        const lessonStepId = lesson && Array.isArray(lesson.steps)
            ? lesson.steps[route.position - 1] || null
            : null;
        if (lessonStepId && store.steps.has(lessonStepId)) {
            const step = store.steps.get(lessonStepId);
            if (step.lesson === route.lessonId && step.position === route.position) {
                return { ready: true, step };
            }
        }
        const candidates = [...store.steps.values()].filter(
            (s) => s.lesson === route.lessonId && s.position === route.position,
        );
        if (candidates.length === 1) {
            return { ready: true, step: candidates[0] };
        }
        if (candidates.length > 1) {
            // Reject ambiguous positions unless a single active attempt uniquely resolves one step
            const activeForCandidates = [...store.attempts.values()].filter(
                (a) => a.status === 'active' && candidates.some((c) => c.id === a.step),
            );
            const uniqueStepIds = new Set(activeForCandidates.map((a) => a.step));
            if (uniqueStepIds.size === 1) {
                const resolved = candidates.find((c) => c.id === [...uniqueStepIds][0]);
                if (resolved) return { ready: true, step: resolved };
            }
            return { ready: false, suspended: true, reason: 'ambiguous_step_position' };
        }
        return { ready: false, reason: 'missing_step' };
    }

    function resolveActiveAttempt(stepId, store) {
        const forStep = [...store.attempts.values()].filter((a) => a.step === stepId);
        if (!forStep.length) return null;
        const active = forStep.filter((a) => a.status === 'active');
        const pool = active.length ? active : forStep;
        pool.sort((a, b) => (b.id - a.id));
        return pool[0] || null;
    }

    function isNodeVisible(el, win) {
        if (!el || el.nodeType !== 1 || !el.isConnected) return false;
        if (el.closest(OWN_HOST_SELECTOR)) return false;
        if (el.hidden || el.getAttribute('aria-hidden') === 'true') return false;
        if (win && typeof win.getComputedStyle === 'function') {
            try {
                const cs = win.getComputedStyle(el);
                if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) return false;
            } catch (_) {}
        }
        return true;
    }

    function findStepRoots(doc) {
        if (!doc || typeof doc.querySelectorAll !== 'function') return null;
        const win = doc.defaultView;
        const candidates = Array.from(doc.querySelectorAll('article.step-show .quiz-show.step-view'))
            .filter((el) => isNodeVisible(el, win));
        if (candidates.length !== 1) return null;
        const rootEl = candidates[0];
        const promptEl = rootEl.querySelector('.quiz-layout-head .step-inner > .html-content.rich-text-viewer');
        const attemptEl = rootEl.querySelector('.attempt-main .attempt-wrapper');
        const controlsEl = attemptEl
            ? attemptEl.querySelector('.attempt-wrapper__plugin .quiz-plugin__content .quiz-component')
            : null;
        if (!promptEl || !attemptEl || !controlsEl) return null;
        return { rootEl, promptEl, attemptEl, controlsEl };
    }

    function hasExcludedDomMarkers(rootEl, controlsEl) {
        if (!rootEl) return true;
        if (rootEl.querySelector('.rich-text-editor, .code-editor-quiz__editor, .code-quiz__code')) {
            return true;
        }
        if (controlsEl && controlsEl.querySelector('input[type="file"], .string-quiz__file-upload')) {
            return true;
        }
        return false;
    }

    const EXCLUDED_PROMPT_SELECTOR =
        OWN_HOST_SELECTOR +
        ',script,style,noscript,button,textarea,input,select,[hidden],.sr-only,.visually-hidden,.MathJax_Preview,.MJX_Assistive_MathML';

    function extractInlineText(node) {
        if (!node) return '';
        if (node.nodeType === 3) return node.data || '';
        if (node.nodeType !== 1) return '';
        if (node.matches?.(EXCLUDED_PROMPT_SELECTOR)) {
            if (node.tagName?.toLowerCase() === 'script' && /math\/tex/i.test(node.getAttribute('type') || '')) {
                return ' ' + clean(node.textContent || '') + ' ';
            }
            return '';
        }
        // KaTeX: read canonical TeX annotation once and ignore rendered HTML duplicate
        if (node.matches?.('.katex')) {
            const ann = node.querySelector('annotation[encoding="application/x-tex"]');
            if (ann) return ' ' + clean(ann.textContent || '') + ' ';
        }
        if (node.getAttribute('aria-hidden') === 'true') {
            return '';
        }
        const tag = String(node.tagName || '').toLowerCase();
        if (tag === 'img') {
            const alt = clean(node.getAttribute('alt') || '');
            return alt ? ' ' + alt + ' ' : '';
        }
        if (tag === 'br') return '\n';
        let out = '';
        for (const child of node.childNodes) {
            out += extractInlineText(child);
        }
        return out;
    }

    function extractPromptSegments(promptEl) {
        if (!promptEl || promptEl.nodeType !== 1) return { ok: false, reason: 'missing_prompt', segments: [] };
        const BLOCK_TAGS = new Set(['p', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'tr']);
        const rawSegments = [];

        function collect(node) {
            if (!node || node.nodeType !== 1) return;
            if (node.matches?.(EXCLUDED_PROMPT_SELECTOR) || node.getAttribute('aria-hidden') === 'true') return;
            const blockChildren = Array.from(node.children).filter(
                (c) => !c.matches?.(EXCLUDED_PROMPT_SELECTOR) && (BLOCK_TAGS.has(c.tagName.toLowerCase()) || c.tagName.toLowerCase() === 'div' || c.tagName.toLowerCase() === 'ul' || c.tagName.toLowerCase() === 'ol' || c.tagName.toLowerCase() === 'table' || c.tagName.toLowerCase() === 'tbody'),
            );
            if (blockChildren.length > 0) {
                for (const child of node.childNodes) {
                    if (child.nodeType === 3) {
                        const t = clean(child.data || '');
                        if (t) rawSegments.push(t);
                    } else if (child.nodeType === 1) {
                        const tag = child.tagName.toLowerCase();
                        if (tag === 'ul' || tag === 'ol' || tag === 'table' || tag === 'tbody' || tag === 'div') {
                            collect(child);
                        } else if (BLOCK_TAGS.has(tag)) {
                            const text = extractInlineText(child);
                            for (const line of text.split(/\n+/)) {
                                const c = clean(line);
                                if (c) rawSegments.push(c);
                            }
                        } else {
                            const t = clean(extractInlineText(child));
                            if (t) rawSegments.push(t);
                        }
                    }
                }
            } else {
                const text = extractInlineText(node);
                for (const line of text.split(/\n+/)) {
                    const c = clean(line);
                    if (c) rawSegments.push(c);
                }
            }
        }

        collect(promptEl);

        if (rawSegments.length === 0) {
            const hasUnresolvedMedia = Boolean(promptEl.querySelector('img,svg,audio,video,canvas'));
            return {
                ok: false,
                reason: hasUnresolvedMedia ? 'unresolved_media_prompt' : 'empty_prompt',
                segments: [],
            };
        }
        if (rawSegments.length > MAX_ITEMS) {
            return { ok: false, reason: 'too_many_segments', segments: [] };
        }
        for (const seg of rawSegments) {
            if (!isValidText(seg)) {
                return { ok: false, reason: 'invalid_prompt_text', segments: [] };
            }
        }
        return { ok: true, segments: rawSegments };
    }

    const EXCLUDED_CONTROL_LABEL_SELECTOR =
        OWN_HOST_SELECTOR +
        ',script,style,noscript,[hidden],.sr-only,.visually-hidden,.MathJax_Preview,.MJX_Assistive_MathML';

    function extractLabelText(node) {
        if (!node) return '';
        if (node.nodeType === 3) return node.data || '';
        if (node.nodeType !== 1) return '';
        if (node.matches?.(EXCLUDED_CONTROL_LABEL_SELECTOR)) {
            if (node.tagName?.toLowerCase() === 'script' && /math\/tex/i.test(node.getAttribute('type') || '')) {
                return ' ' + clean(node.textContent || '') + ' ';
            }
            return '';
        }
        if (node.matches?.('.katex')) {
            const ann = node.querySelector('annotation[encoding="application/x-tex"]');
            if (ann) return ' ' + clean(ann.textContent || '') + ' ';
        }
        if (node.getAttribute('aria-hidden') === 'true') return '';
        let out = '';
        for (const child of node.childNodes) {
            out += extractLabelText(child);
        }
        return out;
    }

    function readElementText(el) {
        if (!el) return '';
        return clean(extractLabelText(el));
    }

    function sameSortedSet(a, b) {
        if (a.length !== b.length) return false;
        const sa = a.slice().sort(compareCodePoints);
        const sb = b.slice().sort(compareCodePoints);
        for (let i = 0; i < sa.length; i += 1) {
            if (sa[i] !== sb[i]) return false;
        }
        return true;
    }

    function hasUniqueValidItems(list) {
        if (!Array.isArray(list) || list.length === 0 || list.length > MAX_ITEMS) return false;
        const seen = new Set();
        for (const item of list) {
            if (!isValidText(item)) return false;
            if (seen.has(item)) return false;
            seen.add(item);
        }
        return true;
    }

    function verifyDomMatchesDataset(blockName, controlsEl, dataset) {
        if (!controlsEl) return { ok: false, reason: 'missing_controls' };

        if (blockName === 'choice') {
            const multi = Boolean(dataset.is_multiple_choice);
            const selector = multi
                ? 'label.s-checkbox input.s-checkbox__input[type="checkbox"]'
                : 'label.s-radio input.s-radio__input[type="radio"]';
            const inputs = Array.from(controlsEl.querySelectorAll(selector));
            if (inputs.length !== dataset.options.length) {
                return { ok: false, reason: 'choice_count_mismatch' };
            }
            const domLabels = [];
            for (const input of inputs) {
                const label = input.closest('label');
                const optEl = label?.querySelector('.choice-quiz-show__option');
                const text = readElementText(optEl || label);
                if (!isValidText(text)) return { ok: false, reason: 'choice_label_invalid' };
                domLabels.push(text);
            }
            if (!sameSortedSet(domLabels, dataset.options.map(clean))) {
                return { ok: false, reason: 'choice_labels_mismatch' };
            }
            return { ok: true };
        }

        if (blockName === 'string') {
            if (dataset.is_text_disabled === true) return { ok: false, reason: 'text_disabled' };
            if (controlsEl.querySelector('input[type="file"], .string-quiz__file-upload')) {
                return { ok: false, reason: 'file_upload_excluded' };
            }
            const ta = controlsEl.querySelector('textarea.string-quiz__textarea');
            if (!ta) return { ok: false, reason: 'missing_string_textarea' };
            return { ok: true };
        }

        if (blockName === 'number') {
            const input = controlsEl.querySelector('input.number-quiz__input.number-input');
            if (!input) return { ok: false, reason: 'missing_number_input' };
            return { ok: true };
        }

        if (blockName === 'matching') {
            const quiz = controlsEl.matches('.matching-quiz')
                ? controlsEl
                : controlsEl.querySelector('.matching-quiz');
            if (!quiz) return { ok: false, reason: 'missing_matching_quiz' };
            const leftEls = Array.from(quiz.querySelectorAll('.matching-quiz__left .matching-quiz__item .matching-quiz__item-content'));
            const rightEls = Array.from(quiz.querySelectorAll('.matching-quiz__right .matching-quiz__item .matching-quiz__item-content'));
            const leftDom = leftEls.map(readElementText);
            const rightDom = rightEls.map(readElementText);
            const expectedLeft = dataset.pairs.map((p) => clean(p.first));
            const expectedRight = dataset.pairs.map((p) => clean(p.second));
            if (!sameSortedSet(leftDom, expectedLeft) || !sameSortedSet(rightDom, expectedRight)) {
                return { ok: false, reason: 'matching_items_mismatch' };
            }
            return { ok: true };
        }

        if (blockName === 'sorting') {
            const itemEls = Array.from(controlsEl.querySelectorAll('.sorting-quiz__drag-and-drop .sorting-quiz__item .dnd-quiz__item-content'));
            const domItems = itemEls.map(readElementText);
            if (!sameSortedSet(domItems, dataset.options.map(clean))) {
                return { ok: false, reason: 'sorting_items_mismatch' };
            }
            return { ok: true };
        }

        if (blockName === 'table') {
            const table = controlsEl.querySelector('table.table-quiz__table');
            if (!table) return { ok: false, reason: 'missing_table_quiz' };
            const ths = Array.from(table.querySelectorAll('thead th'));
            if (ths.length !== dataset.columns.length + 1) {
                return { ok: false, reason: 'table_columns_mismatch' };
            }
            const domCols = ths.slice(1).map(readElementText);
            if (!sameSortedSet(domCols, dataset.columns.map(clean))) {
                return { ok: false, reason: 'table_column_labels_mismatch' };
            }
            const trs = Array.from(table.querySelectorAll('tbody tr'));
            if (trs.length !== dataset.rows.length) {
                return { ok: false, reason: 'table_rows_mismatch' };
            }
            const inputSel = dataset.is_checkbox
                ? 'input.s-checkbox__input[type="checkbox"]'
                : 'input.s-radio__input[type="radio"]';
            const domRows = [];
            for (const tr of trs) {
                const tds = Array.from(tr.querySelectorAll('td'));
                if (tds.length !== dataset.columns.length + 1) {
                    return { ok: false, reason: 'table_cells_mismatch' };
                }
                domRows.push(readElementText(tds[0]));
                for (let c = 1; c < tds.length; c += 1) {
                    if (!tds[c].querySelector(inputSel)) {
                        return { ok: false, reason: 'table_input_type_mismatch' };
                    }
                }
            }
            if (!sameSortedSet(domRows, dataset.rows.map(clean))) {
                return { ok: false, reason: 'table_row_labels_mismatch' };
            }
            return { ok: true };
        }

        if (blockName === 'fill-blanks') {
            const quiz = controlsEl.matches('.fill-blanks-quiz')
                ? controlsEl
                : controlsEl.querySelector('.fill-blanks-quiz');
            if (!quiz) return { ok: false, reason: 'missing_fill_blanks_quiz' };
            const compEls = Array.from(quiz.querySelectorAll('.fill-blanks-quiz__component'));
            const expectedBlanks = dataset.components.filter((c) => c.type === 'input' || c.type === 'select');
            const domBlanks = [];
            for (const el of compEls) {
                if (el.querySelector('input.fill-blanks-quiz__input')) {
                    domBlanks.push('input');
                } else if (el.querySelector('.fill-blanks-quiz__select')) {
                    domBlanks.push('select');
                }
            }
            if (domBlanks.length !== expectedBlanks.length) {
                return { ok: false, reason: 'fill_blanks_count_mismatch' };
            }
            for (let i = 0; i < expectedBlanks.length; i += 1) {
                if (domBlanks[i] !== expectedBlanks[i].type) {
                    return { ok: false, reason: 'fill_blanks_type_mismatch' };
                }
            }
            return { ok: true };
        }

        return { ok: false, reason: 'unsupported_block' };
    }

    /**
     * Build canonical v3 Question identity and schema metadata for a Stepik step + dataset + prompt segments.
     * Pure function usable both in browser and Node tests (including the Step 18269 golden vector!).
     */
    async function buildStepikQuestion({ step, dataset, segments, profileVersion = PROFILE }) {
        if (!step || !parseSafePosInt(step.id)) {
            return { ok: false, reason: 'invalid_step' };
        }
        const blockName = String(step.blockName || '');
        if (!SUPPORTED_BLOCKS.has(blockName)) {
            return {
                ok: false,
                excluded: true,
                reason: EXCLUDED_BLOCKS.has(blockName) ? 'excluded_' + blockName : 'unsupported_block',
            };
        }
        if (step.hasReview || step.isExam) {
            return { ok: false, excluded: true, reason: step.isExam ? 'exam_step' : 'peer_review_step' };
        }
        const updateDate = typeof step.updateDate === 'string' ? step.updateDate.trim() : '';
        if (!updateDate) return { ok: false, reason: 'missing_update_date' };
        const variationsCount = parseSafePosInt(step.variationsCount) || 1;
        const variation = parseSafePosInt(step.variation);
        if (!variation || (variationsCount > 1 && !step.variation)) {
            return { ok: false, reason: 'missing_variation' };
        }
        if (!Array.isArray(segments) || segments.length === 0 || segments.length > MAX_ITEMS) {
            return { ok: false, reason: 'invalid_segments' };
        }
        const cleanSegments = segments.map(clean);
        if (cleanSegments.some((s) => !isValidText(s))) {
            return { ok: false, reason: 'invalid_segments' };
        }

        const bankId = 'step_' + step.id;
        let qtype = '';
        let multi = false;
        let slots = [];
        let options = [];
        let semanticFields = [];
        let meta = null;

        if (blockName === 'choice') {
            if (!dataset || typeof dataset !== 'object' || typeof dataset.is_multiple_choice !== 'boolean' || !Array.isArray(dataset.options)) {
                return { ok: false, reason: 'invalid_choice_dataset' };
            }
            const originalOptions = dataset.options.map(clean);
            if (!hasUniqueValidItems(originalOptions)) {
                return { ok: false, reason: 'duplicate_or_invalid_options' };
            }
            qtype = 'multichoice';
            multi = dataset.is_multiple_choice;
            options = originalOptions.slice().sort(compareCodePoints);
            slots = [];
            semanticFields = [multi, options];
            meta = { originalOptions };
        } else if (blockName === 'string') {
            if (dataset && typeof dataset === 'object' && dataset.is_text_disabled === true) {
                return { ok: false, excluded: true, reason: 'text_disabled' };
            }
            qtype = 'shortanswer';
            multi = false;
            options = [];
            slots = [];
            semanticFields = [[]];
            meta = { isFileDisabled: dataset?.is_file_disabled !== false };
        } else if (blockName === 'number') {
            if (dataset !== '' && dataset !== null && dataset !== undefined) {
                if (typeof dataset !== 'object' || Array.isArray(dataset) || Object.keys(dataset).length > 0) {
                    return { ok: false, reason: 'opaque_number_dataset' };
                }
            }
            qtype = 'numerical';
            multi = false;
            options = [];
            slots = [];
            semanticFields = [[]];
            meta = {};
        } else if (blockName === 'matching') {
            if (!dataset || typeof dataset !== 'object' || !Array.isArray(dataset.pairs)) {
                return { ok: false, reason: 'invalid_matching_dataset' };
            }
            const originalPairs = dataset.pairs.map((p) => ({
                first: clean(p?.first ?? ''),
                second: clean(p?.second ?? ''),
            }));
            const originalLeft = originalPairs.map((p) => p.first);
            const originalRight = originalPairs.map((p) => p.second);
            if (!hasUniqueValidItems(originalLeft) || !hasUniqueValidItems(originalRight)) {
                return { ok: false, reason: 'duplicate_or_invalid_matching_labels' };
            }
            const sortedLeft = originalLeft.slice().sort(compareCodePoints);
            const sortedRight = originalRight.slice().sort(compareCodePoints);
            qtype = 'match';
            multi = false;
            slots = sortedLeft.map((_, i) => 'l' + (i + 1));
            options = sortedRight;
            semanticFields = [sortedLeft, sortedRight];
            meta = { originalPairs, sortedLeft, sortedRight };
        } else if (blockName === 'sorting') {
            if (!dataset || typeof dataset !== 'object' || !Array.isArray(dataset.options)) {
                return { ok: false, reason: 'invalid_sorting_dataset' };
            }
            const originalOptions = dataset.options.map(clean);
            if (!hasUniqueValidItems(originalOptions)) {
                return { ok: false, reason: 'duplicate_or_invalid_sorting_options' };
            }
            qtype = 'ordering';
            multi = false;
            slots = [];
            options = originalOptions.slice().sort(compareCodePoints);
            semanticFields = [options];
            meta = { originalOptions };
        } else if (blockName === 'table') {
            if (
                !dataset ||
                typeof dataset !== 'object' ||
                typeof dataset.is_checkbox !== 'boolean' ||
                !Array.isArray(dataset.rows) ||
                !Array.isArray(dataset.columns)
            ) {
                return { ok: false, reason: 'invalid_table_dataset' };
            }
            const description = typeof dataset.description === 'string' ? clean(dataset.description) : '';
            if (description && !isValidText(description)) {
                return { ok: false, reason: 'invalid_table_description' };
            }
            const originalRows = dataset.rows.map(clean);
            const originalColumns = dataset.columns.map(clean);
            if (!hasUniqueValidItems(originalRows) || !hasUniqueValidItems(originalColumns)) {
                return { ok: false, reason: 'duplicate_or_invalid_table_labels' };
            }
            const sortedRows = originalRows.slice().sort(compareCodePoints);
            const sortedColumns = originalColumns.slice().sort(compareCodePoints);
            qtype = 'matrix';
            // v3 requires multi=false for matrix even when table uses checkboxes
            multi = false;
            slots = sortedRows.map((_, i) => 'r' + (i + 1));
            options = sortedColumns;
            semanticFields = [description, dataset.is_checkbox, sortedRows, sortedColumns];
            meta = {
                description,
                isCheckbox: dataset.is_checkbox,
                sortedRows,
                sortedColumns,
            };
        } else if (blockName === 'fill-blanks') {
            if (!dataset || typeof dataset !== 'object' || !Array.isArray(dataset.components)) {
                return { ok: false, reason: 'invalid_fill_blanks_dataset' };
            }
            const orderedComponents = [];
            const blankSpecs = [];
            const selectUnion = new Set();
            for (const comp of dataset.components) {
                if (!comp || typeof comp !== 'object') {
                    return { ok: false, reason: 'invalid_fill_blanks_component' };
                }
                if (comp.type === 'text') {
                    const text = clean(comp.text || '');
                    orderedComponents.push({ type: 'text', text });
                } else if (comp.type === 'input') {
                    orderedComponents.push({ type: 'input' });
                    blankSpecs.push({ slot: 'b' + (blankSpecs.length + 1), type: 'input', options: [] });
                } else if (comp.type === 'select') {
                    const opts = Array.isArray(comp.options) ? comp.options.map(clean) : [];
                    if (!hasUniqueValidItems(opts)) {
                        return { ok: false, reason: 'duplicate_or_invalid_select_options' };
                    }
                    const sortedOpts = opts.slice().sort(compareCodePoints);
                    orderedComponents.push({ type: 'select', options: sortedOpts });
                    blankSpecs.push({
                        slot: 'b' + (blankSpecs.length + 1),
                        type: 'select',
                        options: sortedOpts,
                    });
                    for (const o of sortedOpts) selectUnion.add(o);
                } else {
                    return { ok: false, reason: 'unknown_fill_blanks_component' };
                }
            }
            if (blankSpecs.length === 0 || blankSpecs.length > MAX_ITEMS) {
                return { ok: false, reason: 'no_blanks' };
            }
            const allSelects = blankSpecs.every((b) => b.type === 'select');
            qtype = allSelects ? 'gapselect' : 'multianswer';
            multi = false;
            slots = blankSpecs.map((b) => b.slot);
            options = Array.from(selectUnion).sort(compareCodePoints);
            if (options.length > MAX_ITEMS) {
                return { ok: false, reason: 'too_many_options' };
            }
            semanticFields = [orderedComponents];
            meta = { blankSpecs, orderedComponents };
        }

        const variant = await digest([bankId, blockName, updateDate, variation, ...semanticFields]);
        const schema = multi ? { multi: true, slots } : slots;
        const fingerprint = await digest([profileVersion, qtype, cleanSegments, schema, options, variant]);
        const questionKey = 'mq2_' + (await digest([fingerprint, bankId]));

        const question = {
            qtype,
            questionKey,
            fingerprint,
            variant,
            segments: cleanSegments,
            options,
            slots,
            multi,
            bankId,
        };

        return {
            ok: true,
            ref: bankId,
            blockName,
            question,
            meta,
        };
    }

    function isCompletePermutation(arr, length) {
        if (!Array.isArray(arr) || arr.length !== length || length === 0) return false;
        const seen = new Set();
        for (const n of arr) {
            if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0 || n >= length) return false;
            if (seen.has(n)) return false;
            seen.add(n);
        }
        return seen.size === length;
    }

    /**
     * Decode a Stepik submission reply against a built question (and its frozen original dataset order).
     */
    function decodeReply(built, reply) {
        if (!built?.ok || !reply || typeof reply !== 'object' || Array.isArray(reply)) {
            return { ok: false, reason: 'invalid_reply' };
        }
        const { blockName, meta, question } = built;

        if (blockName === 'choice') {
            const choices = reply.choices;
            const orig = meta.originalOptions;
            if (!Array.isArray(choices) || choices.length !== orig.length || !choices.every((c) => typeof c === 'boolean')) {
                return { ok: false, reason: 'invalid_choice_reply' };
            }
            const picked = [];
            for (let i = 0; i < choices.length; i += 1) {
                if (choices[i]) picked.push(orig[i]);
            }
            if (!question.multi) {
                if (picked.length !== 1) return { ok: false, reason: 'single_choice_cardinality' };
                return { ok: true, selected: picked[0] };
            }
            if (picked.length === 0) return { ok: false, reason: 'empty_multi_choice' };
            return { ok: true, selected: picked.slice().sort(compareCodePoints) };
        }

        if (blockName === 'string') {
            if ((Array.isArray(reply.files) && reply.files.length > 0) || (Array.isArray(reply.attachments) && reply.attachments.length > 0)) {
                return { ok: false, reason: 'attachments_not_allowed' };
            }
            if (typeof reply.text !== 'string' || !isValidShortText(reply.text)) {
                return { ok: false, reason: 'invalid_string_reply' };
            }
            return { ok: true, selected: clean(reply.text) };
        }

        if (blockName === 'number') {
            const raw = typeof reply.number === 'number' ? String(reply.number) : reply.number;
            if (typeof raw !== 'string') return { ok: false, reason: 'invalid_number_reply' };
            const trimmed = clean(raw);
            if (!trimmed || trimmed.length > 64 || !NUMBER_RE.test(trimmed)) {
                return { ok: false, reason: 'unsupported_number_format' };
            }
            const numeric = Number(trimmed.replace(',', '.'));
            if (!Number.isFinite(numeric)) {
                return { ok: false, reason: 'nonfinite_number' };
            }
            return { ok: true, selected: trimmed };
        }

        if (blockName === 'matching') {
            const ordering = reply.ordering;
            const pairs = meta.originalPairs;
            if (!isCompletePermutation(ordering, pairs.length)) {
                return { ok: false, reason: 'invalid_matching_permutation' };
            }
            const map = {};
            for (let i = 0; i < pairs.length; i += 1) {
                const leftLabel = pairs[i].first;
                const slotIdx = meta.sortedLeft.indexOf(leftLabel);
                if (slotIdx < 0) return { ok: false, reason: 'matching_slot_missing' };
                const rightLabel = pairs[ordering[i]].second;
                map['l' + (slotIdx + 1)] = rightLabel;
            }
            return { ok: true, selected: map };
        }

        if (blockName === 'sorting') {
            const ordering = reply.ordering;
            const orig = meta.originalOptions;
            if (!isCompletePermutation(ordering, orig.length)) {
                return { ok: false, reason: 'invalid_sorting_permutation' };
            }
            const ordered = ordering.map((idx) => orig[idx]);
            return { ok: true, selected: ordered };
        }

        if (blockName === 'table') {
            const rows = reply.choices;
            if (!Array.isArray(rows) || rows.length !== meta.sortedRows.length) {
                return { ok: false, reason: 'invalid_table_reply_rows' };
            }
            const seenRows = new Set();
            const map = {};
            for (const row of rows) {
                if (!row || typeof row !== 'object' || typeof row.name_row !== 'string' || !Array.isArray(row.columns)) {
                    return { ok: false, reason: 'malformed_table_row' };
                }
                const rowLabel = clean(row.name_row);
                const rowIdx = meta.sortedRows.indexOf(rowLabel);
                if (rowIdx < 0 || seenRows.has(rowLabel)) {
                    return { ok: false, reason: 'unknown_or_duplicate_table_row' };
                }
                seenRows.add(rowLabel);
                if (row.columns.length !== meta.sortedColumns.length) {
                    return { ok: false, reason: 'invalid_table_reply_cols' };
                }
                const seenCols = new Set();
                const picked = [];
                for (const col of row.columns) {
                    if (!col || typeof col !== 'object' || typeof col.name !== 'string' || typeof col.answer !== 'boolean') {
                        return { ok: false, reason: 'malformed_table_col' };
                    }
                    const colLabel = clean(col.name);
                    if (!meta.sortedColumns.includes(colLabel) || seenCols.has(colLabel)) {
                        return { ok: false, reason: 'unknown_or_duplicate_table_col' };
                    }
                    seenCols.add(colLabel);
                    if (col.answer) picked.push(colLabel);
                }
                const slotKey = 'r' + (rowIdx + 1);
                if (!meta.isCheckbox) {
                    if (picked.length !== 1) return { ok: false, reason: 'table_radio_cardinality' };
                    map[slotKey] = picked[0];
                } else {
                    // v3 rejects empty slot lists -> skip empty checkbox rows in v1
                    if (picked.length === 0) return { ok: false, reason: 'empty_table_checkbox_row' };
                    map[slotKey] = picked.slice().sort(compareCodePoints);
                }
            }
            if (seenRows.size !== meta.sortedRows.length) {
                return { ok: false, reason: 'incomplete_table_rows' };
            }
            return { ok: true, selected: map };
        }

        if (blockName === 'fill-blanks') {
            const blanks = reply.blanks;
            const specs = meta.blankSpecs;
            if (!Array.isArray(blanks) || blanks.length !== specs.length) {
                return { ok: false, reason: 'invalid_blanks_length' };
            }
            const map = {};
            for (let i = 0; i < specs.length; i += 1) {
                const spec = specs[i];
                const rawVal = blanks[i];
                if (typeof rawVal !== 'string') return { ok: false, reason: 'invalid_blank_value' };
                const val = clean(rawVal);
                if (spec.type === 'select') {
                    if (!spec.options.includes(val)) {
                        return { ok: false, reason: 'blank_select_not_in_slot_options' };
                    }
                } else if (!isValidShortText(rawVal)) {
                    return { ok: false, reason: 'blank_input_invalid' };
                }
                map[spec.slot] = val;
            }
            return { ok: true, selected: map };
        }

        return { ok: false, reason: 'unsupported_block' };
    }

    /**
     * Validate a server response value against a built Stepik question before displaying or applying.
     */
    function validateResponseForQuestion(built, response) {
        if (!built?.ok || response === null || response === undefined) return false;
        const { blockName, question, meta } = built;

        if (blockName === 'choice') {
            if (question.multi) {
                return (
                    Array.isArray(response) &&
                    response.length > 0 &&
                    new Set(response).size === response.length &&
                    response.every((v) => typeof v === 'string' && question.options.includes(v))
                );
            }
            return typeof response === 'string' && question.options.includes(response);
        }
        if (blockName === 'string') {
            return typeof response === 'string' && isValidShortText(response);
        }
        if (blockName === 'number') {
            return typeof response === 'string' && NUMBER_RE.test(response.trim()) && Number.isFinite(Number(response.trim().replace(',', '.')));
        }
        if (blockName === 'matching') {
            if (!response || typeof response !== 'object' || Array.isArray(response)) return false;
            const keys = Object.keys(response);
            if (keys.length !== question.slots.length) return false;
            const usedRight = new Set();
            for (const slot of question.slots) {
                const v = response[slot];
                if (typeof v !== 'string' || !question.options.includes(v) || usedRight.has(v)) return false;
                usedRight.add(v);
            }
            return usedRight.size === question.options.length;
        }
        if (blockName === 'sorting') {
            return (
                Array.isArray(response) &&
                response.length === question.options.length &&
                sameSortedSet(response, question.options)
            );
        }
        if (blockName === 'table') {
            if (!response || typeof response !== 'object' || Array.isArray(response)) return false;
            const keys = Object.keys(response);
            if (keys.length !== question.slots.length) return false;
            for (const slot of question.slots) {
                const v = response[slot];
                if (!meta.isCheckbox) {
                    if (typeof v !== 'string' || !question.options.includes(v)) return false;
                } else {
                    if (
                        !Array.isArray(v) ||
                        v.length === 0 ||
                        new Set(v).size !== v.length ||
                        !v.every((c) => typeof c === 'string' && question.options.includes(c))
                    ) {
                        return false;
                    }
                }
            }
            return true;
        }
        if (blockName === 'fill-blanks') {
            if (!response || typeof response !== 'object' || Array.isArray(response)) return false;
            const keys = Object.keys(response);
            if (keys.length !== meta.blankSpecs.length) return false;
            for (const spec of meta.blankSpecs) {
                const v = response[spec.slot];
                if (typeof v !== 'string') return false;
                if (spec.type === 'select') {
                    if (!spec.options.includes(v)) return false;
                } else if (!isValidShortText(v)) {
                    return false;
                }
            }
            return true;
        }
        return false;
    }

    function parseFullCreditScore(rawScore) {
        if (typeof rawScore === 'number') {
            return Number.isFinite(rawScore) && rawScore === 1;
        }
        if (typeof rawScore === 'string') {
            const trimmed = rawScore.trim();
            return /^1(?:\.0+)?$/.test(trimmed);
        }
        return false;
    }

    function parseSubmissionRevisionMs(rawTime) {
        if (typeof rawTime !== 'string' || !rawTime.trim()) return null;
        const ms = Date.parse(rawTime.trim());
        if (!Number.isSafeInteger(ms) || ms <= 0) return null;
        return ms;
    }

    function isWholeGroupQuestion(q) {
        return WHOLE_GROUPS.has(q.qtype) || (q.qtype === 'multichoice' && q.multi === true);
    }

    async function answerKey(question, response) {
        return digest([question.qtype, question.variant || '', response]);
    }

    async function computeAttemptRef(scope, bankId, attemptId) {
        return digest([scope, bankId, attemptId]);
    }

    function queryItem(built, mode = 'stick') {
        return {
            ...built.question,
            ref: built.ref,
            eventId: uuid(),
            mode,
        };
    }

    async function attemptItem(built, scope, attemptId, selected, revisionMs) {
        const ref = built.ref;
        const attRef = await computeAttemptRef(scope, built.question.bankId, attemptId);
        const evidenceScope = isWholeGroupQuestion(built.question) ? 'group' : 'question';
        const item = {
            ref,
            attemptRef: attRef,
            slot: built.question.bankId,
            stage: 'attempt',
            question: built.question,
            selected,
            evidence: [
                {
                    scope: evidenceScope,
                    kind: 'state',
                    verdict: 'correct',
                    grade: 1,
                },
            ],
            revision: revisionMs,
        };
        item.attemptFingerprint = await digest([
            scope,
            built.question.questionKey,
            attRef,
            revisionMs,
            selected,
        ]);
        return item;
    }

    function applyEvent(built, hit, result, durationMs) {
        return {
            ref: built.ref,
            eventId: uuid(),
            questionKey: hit.matchedQuestionKey,
            mode: 'stick',
            matchSource: hit.matchSource,
            applied: result.applied,
            total: result.total,
            result: result.status,
            reason: result.reason || '',
            durationMs: Math.min(86400000, Math.max(0, Math.round(Number(durationMs) || 0))),
        };
    }

    function getExtensionVersion(override) {
        if (typeof override === 'string' && /^[a-zA-Z0-9_.+-]{1,64}$/.test(override)) {
            return override;
        }
        try {
            const v = root.chrome?.runtime?.getManifest?.()?.version;
            if (typeof v === 'string' && /^[a-zA-Z0-9_.+-]{1,64}$/.test(v)) return v;
        } catch (_) {}
        return '3.4.0';
    }

    function batch(scope, items, opts = {}) {
        return {
            scope,
            client: {
                extensionVersion: getExtensionVersion(opts.extensionVersion),
                parserVersion: PARSER_VERSION,
                profileVersion: PROFILE,
            },
            items,
        };
    }

    /**
     * Stateful per-run submission joiner:
     * - Only binds submissions initiated by a fresh site POST /api/submissions for the active attempt.
     * - Never credits arbitrary GET history entries.
     * - Emits an Attempt DTO ONLY when status === 'correct' && score === 1 with monotonic revision.
     */
    function createSubmissionJoiner(deps = {}) {
        const now = deps.now || (() => Date.now());
        const ttlMs = deps.ttlMs || PENDING_SUBMISSION_TTL_MS;
        const pending = new Map(); // submissionId -> { submissionId, attemptId, built, scope, reply, createdAt, generation }
        const settledIds = new Set();
        const lastRevisionByQuestion = new Map();

        function pruneExpired() {
            const cutoff = now() - ttlMs;
            for (const [id, entry] of pending.entries()) {
                if (entry.createdAt < cutoff) pending.delete(id);
            }
        }

        function reset() {
            pending.clear();
        }

        async function processSubmissions({ method, submissions, activeRun }) {
            pruneExpired();
            const emitted = [];
            if (!activeRun || !activeRun.built?.ok || !activeRun.scope || !activeRun.attemptId) {
                return emitted;
            }
            if (!Array.isArray(submissions) || submissions.length === 0) {
                return emitted;
            }

            // On POST, Stepik creates a single submission; drop ambiguous multi-item POST payloads
            if (method === 'POST' && submissions.length !== 1) {
                return emitted;
            }

            for (const sub of submissions) {
                const subId = parseSafePosInt(sub?.id);
                const subAttemptId = parseSafePosInt(sub?.attempt);
                if (!subId || !subAttemptId) continue;
                if (subAttemptId !== activeRun.attemptId) continue;
                if (settledIds.has(subId)) continue;

                if (method === 'POST') {
                    // Track fresh POST submission bound to activeRun
                    pending.set(subId, {
                        submissionId: subId,
                        attemptId: subAttemptId,
                        built: activeRun.built,
                        scope: activeRun.scope,
                        generation: activeRun.generation,
                        reply: sub.reply || null,
                        createdAt: now(),
                    });
                }

                // GET history entries NEVER enter pending — only already-bound fresh POST submissions match!
                const bound = pending.get(subId);
                if (!bound) continue;
                if (bound.attemptId !== subAttemptId || bound.generation !== activeRun.generation) {
                    pending.delete(subId);
                    continue;
                }

                // If both bound POST and poll GET supply reply, verify they agree
                if (bound.reply && sub.reply && canonical(bound.reply) !== canonical(sub.reply)) {
                    pending.delete(subId);
                    settledIds.add(subId);
                    continue;
                }
                const effectiveReply = sub.reply || bound.reply;
                if (!bound.reply && sub.reply) {
                    bound.reply = sub.reply;
                }

                const status = String(sub.status || '');
                if (status === 'evaluation' || status === 'pending' || status === '') {
                    // Still grading; wait for site poll
                    continue;
                }

                // Any terminal status settles this submission ID
                pending.delete(subId);
                settledIds.add(subId);

                // Strictly collect ONLY full-credit correct answers!
                if (status !== 'correct') continue;
                if (!parseFullCreditScore(sub.score)) continue;
                if (!effectiveReply) continue;

                const revisionMs = parseSubmissionRevisionMs(sub.time);
                if (!revisionMs) continue;

                const qKey = bound.built.question.questionKey;
                const prevRev = lastRevisionByQuestion.get(qKey) || 0;
                if (revisionMs <= prevRev) continue;

                const decoded = decodeReply(bound.built, effectiveReply);
                if (!decoded.ok) continue;

                lastRevisionByQuestion.set(qKey, revisionMs);
                const item = await attemptItem(
                    bound.built,
                    bound.scope,
                    bound.attemptId,
                    decoded.selected,
                    revisionMs,
                );
                emitted.push(item);
            }

            return emitted;
        }

        return {
            processSubmissions,
            reset,
            getPendingCount: () => {
                pruneExpired();
                return pending.size;
            },
        };
    }

    function formatResponseForDisplay(built, response) {
        if (response === null || response === undefined) return '';
        if (typeof response === 'string') return response;
        if (Array.isArray(response)) {
            if (built?.blockName === 'sorting') {
                return response.map((v, i) => `${i + 1}. ${v}`).join('\n');
            }
            return response.join(' · ');
        }
        if (typeof response === 'object') {
            if (built?.blockName === 'matching' && Array.isArray(built?.meta?.sortedLeft)) {
                return built.meta.sortedLeft
                    .map((left, i) => `${left} → ${response['l' + (i + 1)] ?? ''}`)
                    .join('\n');
            }
            if (built?.blockName === 'table' && Array.isArray(built?.meta?.sortedRows)) {
                return built.meta.sortedRows
                    .map((row, i) => {
                        const val = response['r' + (i + 1)];
                        const text = Array.isArray(val) ? val.join(', ') : String(val ?? '');
                        return `${row}: ${text}`;
                    })
                    .join('\n');
            }
            if (built?.blockName === 'fill-blanks' && Array.isArray(built?.meta?.blankSpecs)) {
                return built.meta.blankSpecs
                    .map((spec, i) => `[${i + 1}] ${response[spec.slot] ?? ''}`)
                    .join('\n');
            }
            return Object.entries(response)
                .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : String(v)}`)
                .join('\n');
        }
        return String(response);
    }

    const api = {
        STEPIK_ORIGIN,
        STEPIK_HOST,
        PROFILE,
        PARSER_VERSION,
        SUPPORTED_BLOCKS,
        EXCLUDED_BLOCKS,
        PENDING_SUBMISSION_TTL_MS,
        normalize,
        clean,
        compareCodePoints,
        canonical,
        sha256,
        digest,
        uuid,
        isValidText,
        isValidShortText,
        parseRoute,
        createMetadataStore,
        resolveScope,
        resolveCurrentStep,
        resolveActiveAttempt,
        findStepRoots,
        hasExcludedDomMarkers,
        extractPromptSegments,
        readElementText,
        verifyDomMatchesDataset,
        buildStepikQuestion,
        decodeReply,
        validateResponseForQuestion,
        parseFullCreditScore,
        parseSubmissionRevisionMs,
        isWholeGroupQuestion,
        answerKey,
        computeAttemptRef,
        queryItem,
        attemptItem,
        applyEvent,
        batch,
        createSubmissionJoiner,
        formatResponseForDisplay,
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    } else {
        root.MoodushStepikParser = api;
    }
})(globalThis);
