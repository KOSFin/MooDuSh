/**
 * MooDuSh Stepik ISOLATED-World Lifecycle Controller (v3.5.0)
 *
 * Hardened Responsibilities:
 * - Strict runtime origin & top-frame guard (https://stepik.org only).
 * - Unified data consent is required before observation.
 * - Monotonic generation synced with MAIN probe; rejects stale-generation events and immediately
 *   resets joiner + aborts in-flight requests on ANY consent, collection, account, or route change.
 * - Account isolation: clears cached metadata/state on apiToken or connectionRevision change and
 *   partitions LMS v3 client dedup keys without wiping shared caches of other platforms/accounts.
 * - Tracks SPA pushState/replaceState/popstate independently of observation (including screenshot-only mode).
 * - Re-resolves live DOM roots and re-verifies identity before every write and apply.
 * - Bounded HTTP 200 'busy' retry with unchanged payload and immediate cancellation on generation change.
 * - Safe Prompt (P) ∪ Controls (C) screenshot crop with strict full-viewport fit and overlay checks.
 */
(function (root) {
    'use strict';
    const runtime = typeof module !== 'undefined' ? require('../core/lms_runtime.js') : root.MoodushLmsRuntime;


    const common = typeof module !== 'undefined' && module.exports;
    const parser = common ? require('./stepik_parser.js') : root.MoodushStepikParser;
    const applier = common ? require('./stepik_apply.js') : root.MoodushStepikApply;
    const transport = common ? require('../core/lms_v3_client.js') : root.MoodushLmsV3Client;

    const STEPIK_ORIGIN = 'https://stepik.org';
    const PROTOCOL_VERSION = 1;
    const CONTROL_EVENT = 'MOODUSH_STEPIK_PROBE_CONTROL';
    const PING_EVENT = 'MOODUSH_STEPIK_PROBE_PING';
    const READY_EVENT = 'MOODUSH_STEPIK_PROBE_READY';
    const ROUTE_EVENT = 'MOODUSH_STEPIK_ROUTE_CHANGE';
    const API_EVENT = 'MOODUSH_STEPIK_API_EVENT';
    function isInsideStick(node) {
        const selector = node?.ownerDocument?.defaultView?.MoodushStickUI?.HOST_SELECTOR;
        return selector && node.closest?.(selector);
    }
    const MAX_MAIN_MSG_WINDOW_MS = 5000;
    const MAX_MAIN_MSG_PER_WINDOW = 160;
    const MAX_BUSY_RETRIES = 2;

    function readStepikOptions(rawSettings, facade, consent) {
        const raw = rawSettings && typeof rawSettings === 'object' ? rawSettings : {};
        const normalized = facade && typeof facade.normalizeSettings === 'function'
            ? facade.normalizeSettings(raw)
            : raw;
        // Affirmative consent checks directly against raw storage for Stepik (missing flag = DENIAL!)
        const privacyAccepted = consent?.accepted === true;
        const allowTechnical = privacyAccepted;
        const stepikEnabled = raw.platforms?.stepik?.enabled === true && raw.stepik?.enabled !== false;
        const stepikCfg = normalized?.stepik || {};
        const apiToken = typeof normalized?.backend?.openedu?.apiToken === 'string'
            ? normalized.backend.openedu.apiToken.trim()
            : '';
        const hasToken = Boolean(apiToken || normalized?.backend?.openedu?.hasToken);
        // Disabling contribution also stops observation and lookup of Stepik questions.
        const networkAllowed = privacyAccepted && hasToken && stepikEnabled;
        return {
            privacyAccepted,
            allowTechnical,
            stepikEnabled,
            observeAllowed: networkAllowed,
            collectAllowed: networkAllowed,
            // Separate opt-in gate for local clipboard screenshot (matches background_worker.js!)
            screenshotAllowed: Boolean(privacyAccepted && stepikEnabled && stepikCfg.screenshotButtonEnabled === true),
            connected: hasToken,
            apiToken,
            connectionRevision: Number(normalized?.meta?.connectionRevision || 0),
            displayMode: stepikCfg.displayMode === 'sidebar' ? 'sidebar' : 'popover',
            hotkey: stepikCfg.wandHotkey || 'Alt+KeyS',
            theme: normalized?.ui?.theme || 'auto',
        };
    }

    function computeUnionRect(a, b) {
        if (!a && !b) return null;
        if (!a) {
            return {
                left: a ? a.left : b.left,
                top: b.top,
                right: b.left + b.width,
                bottom: b.top + b.height,
                width: Math.max(0, b.width),
                height: Math.max(0, b.height),
            };
        }
        if (!b) {
            return {
                left: a.left,
                top: a.top,
                right: a.left + a.width,
                bottom: a.top + a.height,
                width: Math.max(0, a.width),
                height: Math.max(0, a.height),
            };
        }
        const left = Math.min(a.left, b.left);
        const top = Math.min(a.top, b.top);
        const right = Math.max(a.left + a.width, b.left + b.width);
        const bottom = Math.max(a.top + a.height, b.top + b.height);
        return {
            left,
            top,
            right,
            bottom,
            width: Math.max(0, right - left),
            height: Math.max(0, bottom - top),
        };
    }

    function rectsIntersect(a, b) {
        if (!a || !b) return false;
        const aRight = a.right !== undefined ? a.right : (a.left + a.width);
        const aBottom = a.bottom !== undefined ? a.bottom : (a.top + a.height);
        const bRight = b.right !== undefined ? b.right : (b.left + b.width);
        const bBottom = b.bottom !== undefined ? b.bottom : (b.top + b.height);
        return (
            a.left + 0.5 < bRight &&
            aRight - 0.5 > b.left &&
            a.top + 0.5 < bBottom &&
            aBottom - 0.5 > b.top
        );
    }

    function isDialogOrModalNode(el) {
        if (!el || el.nodeType !== 1) return false;
        const tag = String(el.tagName || '').toLowerCase();
        if (tag === 'dialog' && el.open) return true;
        const role = String(el.getAttribute?.('role') || '').toLowerCase();
        if (role === 'dialog' || role === 'alertdialog') return true;
        if (el.getAttribute?.('aria-modal') === 'true') return true;
        if (el.classList?.contains('modal') || el.classList?.contains('dialog')) return true;
        return false;
    }

    function isVisibleElement(el, win) {
        if (!el || el.nodeType !== 1 || !el.isConnected) return false;
        if (el.hidden || el.getAttribute?.('aria-hidden') === 'true') return false;
        if (isInsideStick(el)) return false;
        if (win && typeof win.getComputedStyle === 'function') {
            try {
                const cs = win.getComputedStyle(el);
                if (!cs || cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) {
                    return false;
                }
            } catch (_) {}
        }
        return true;
    }

    function isOverlayElement(el, promptEl, controlsEl, win) {
        if (!isVisibleElement(el, win)) return false;
        const tag = String(el.tagName || '').toLowerCase();
        if (tag === 'html' || tag === 'body') return false;
        // Ancestors that wrap promptEl or controlsEl are containers, not overlays — UNLESS they themselves are dialogs!
        const wrapsTarget = Boolean(
            (promptEl && (el === promptEl || el.contains(promptEl))) ||
            (controlsEl && (el === controlsEl || el.contains(controlsEl))),
        );
        if (isDialogOrModalNode(el)) {
            return !wrapsTarget;
        }
        if (wrapsTarget) return false;

        if (win && typeof win.getComputedStyle === 'function') {
            try {
                const cs = win.getComputedStyle(el);
                if (!cs) return false;
                const pos = cs.position;
                // Any visible fixed/sticky element intersecting P ∪ C (even inside rootEl!) is an overlay!
                if (pos === 'fixed' || pos === 'sticky') return true;
                // Positioned absolute overlay with explicit positive z-index intersecting P ∪ C
                if (pos === 'absolute') {
                    const insideSafeControls = Boolean(
                        (promptEl && promptEl.contains(el)) ||
                        (controlsEl && controlsEl.contains(el)),
                    );
                    const z = Number(cs.zIndex);
                    if (!insideSafeControls && Number.isFinite(z) && z > 0) {
                        return true;
                    }
                }
            } catch (_) {}
        }
        return false;
    }

    function isHitNodeObscuring(hit, promptEl, controlsEl, win) {
        if (!hit || hit.nodeType !== 1) return false;
        if (isInsideStick(hit)) return false;
        let cur = hit;
        while (cur && cur.nodeType === 1) {
            if (isOverlayElement(cur, promptEl, controlsEl, win)) {
                return true;
            }
            cur = cur.parentElement;
        }
        return false;
    }

    /**
     * Full geometric + dense-grid overlay check across the entire target rect (P ∪ C) (P1-E).
     * Never blindly excludes descendants of rootEl: catches off-center fixed dialogs AND dialogs inside rootEl!
     */
    function isRectObscuredByOverlay(doc, win, rect, promptOrRootEl, controlsEl = null) {
        if (!doc || !rect || rect.width <= 0 || rect.height <= 0) return false;
        const promptEl = controlsEl ? promptOrRootEl : null;

        // Layer 1: Geometric bounding-box intersection scan across ALL visible overlay/dialog elements
        if (typeof doc.querySelectorAll === 'function') {
            const allEls = doc.querySelectorAll('*');
            for (const el of allEls) {
                if (!isOverlayElement(el, promptEl, controlsEl, win)) continue;
                if (typeof el.getBoundingClientRect !== 'function') continue;
                const r = el.getBoundingClientRect();
                if (!r || r.width < 1 || r.height < 1) continue;
                if (rectsIntersect(rect, r)) {
                    return true;
                }
            }
        }

        // Layer 2: Dense 5x5 elementFromPoint grid across the entire target rect
        if (typeof doc.elementFromPoint === 'function') {
            const cols = 5;
            const rows = 5;
            const padX = Math.min(6, rect.width / 10);
            const padY = Math.min(6, rect.height / 10);
            const innerW = Math.max(0, rect.width - padX * 2);
            const innerH = Math.max(0, rect.height - padY * 2);
            for (let r = 0; r < rows; r += 1) {
                const y = rect.top + padY + (rows > 1 ? (innerH * r) / (rows - 1) : innerH / 2);
                for (let c = 0; c < cols; c += 1) {
                    const x = rect.left + padX + (cols > 1 ? (innerW * c) / (cols - 1) : innerW / 2);
                    let hit = null;
                    try {
                        hit = doc.elementFromPoint(x, y);
                    } catch (_) {
                        continue;
                    }
                    if (hit && isHitNodeObscuring(hit, promptEl, controlsEl, win)) {
                        return true;
                    }
                }
            }
        }
        return false;
    }

    function readStorageKey(storage, key) {
        if (!storage || typeof storage.get !== 'function') return Promise.resolve({});
        return new Promise((resolve) => {
            let settled = false;
            const done = (res) => {
                if (settled) return;
                settled = true;
                resolve(res || {});
            };
            try {
                const maybePromise = storage.get(key, done);
                if (maybePromise && typeof maybePromise.then === 'function') {
                    maybePromise.then(done, () => done({}));
                }
            } catch (_) {
                done({});
            }
        });
    }

    function hasClearlyEligibleDomWidget(controlsEl) {
        if (!controlsEl) return false;
        return Boolean(
            controlsEl.querySelector(
                'label.s-radio input.s-radio__input[type="radio"],' +
                'label.s-checkbox input.s-checkbox__input[type="checkbox"],' +
                'textarea.string-quiz__textarea,' +
                'input.number-quiz__input.number-input,' +
                '.matching-quiz,' +
                '.sorting-quiz__drag-and-drop .sorting-quiz__item,' +
                'table.table-quiz__table,' +
                '.fill-blanks-quiz',
            ) ||
            controlsEl.matches?.('.matching-quiz, .fill-blanks-quiz'),
        );
    }

    function sleepAbortable(ms, signal) {
        return new Promise((resolve, reject) => {
            if (signal?.aborted) {
                reject(signal.reason || new Error('aborted'));
                return;
            }
            const onAbort = () => {
                clearTimeout(timer);
                reject(signal.reason || new Error('aborted'));
            };
            const timer = setTimeout(() => {
                signal?.removeEventListener('abort', onAbort);
                resolve();
            }, ms);
            signal?.addEventListener('abort', onAbort, { once: true });
        });
    }

    function openSidebar(ui) {
        if (typeof ui.setOpen === 'function') ui.setOpen(true);
        else if (typeof ui.openPanel === 'function') ui.openPanel();
    }

    async function start(deps = {}) {
        const doc = deps.document || root.document;
        const win = deps.window || doc?.defaultView || root;
        if (!win || !win.location || win.location.origin !== STEPIK_ORIGIN) {
            return { dispose() {} };
        }
        try {
            if (win.top && win.top !== win) return { dispose() {} };
        } catch (_) {
            return { dispose() {} };
        }

        const chrome = deps.chrome || root.chrome;
        const storage = chrome?.storage?.local;
        const facade = deps.facade || root.MoodushSettingsFacade;
        const key = facade?.STORAGE_KEY || 'paramExtPlatformSettingsV2';
        const sleepFn = deps.sleep || sleepAbortable;
        const busyBaseDelayMs = Number.isFinite(deps.busyBaseDelayMs) ? deps.busyBaseDelayMs : 250;

        const store = parser.createMetadataStore();
        const joiner = parser.createSubmissionJoiner({ now: deps.now });

        let disposed = false;
        let initialized = false;
        let opts = readStepikOptions({}, facade);
        let deniedRevision = -1;
        let consentGeneration = 0;
        let activeRun = null;
        let configuration;
        const diagnostics = new Set();
        function rememberDiagnostic(key) {
            diagnostics.add(key);
            if (diagnostics.size > 200) diagnostics.delete(diagnostics.values().next().value);
        }
        let hidden = false;
        try { hidden = win.sessionStorage.getItem('moodush.stepik.hidden') === '1'; } catch {}
        function rememberHidden(value) {
            hidden = value;
            try { win.sessionStorage.setItem('moodush.stepik.hidden', value ? '1' : '0'); } catch {}
        }
        let routeGeneration = 0, routeUrl = win.location.href;
        let collection = new AbortController();
        const earlyEvents = [];
        const pendingPosts = new Map();
        const staleRouteRoots = new WeakMap(); // rootEl -> routePath that owned it before navigation
        let evalTimer = null;
        let mutationObserver = null;
        let mainMsgTimestamps = [];

        function sendProbeControl() {
            try {
                win.postMessage({
                    type: CONTROL_EVENT,
                    v: PROTOCOL_VERSION,
                    enabled: !disposed && opts.observeAllowed,
                    collectEnabled: !disposed && opts.collectAllowed,
                    routeWatchEnabled: !disposed && (opts.observeAllowed || opts.screenshotAllowed),
                    generation: consentGeneration,
                }, STEPIK_ORIGIN);
            } catch (_) {}
        }

        function pingProbe() {
            try {
                win.postMessage({ type: PING_EVENT, v: PROTOCOL_VERSION }, STEPIK_ORIGIN);
            } catch (_) {}
        }

        /**
         * Tear down the currently mounted run.
         * Only bump `consentGeneration` (and notify MAIN to clear its caches) on real consent,
         * account, or pagehide changes — NEVER when mounting the first UI run on the
         * same route & consent (P1-A)!
         */
        function teardownActiveRun(options = {}) {
            const {
                bumpConsentGeneration = false,
                markStaleForRouteChange = false,
                resetAllJoinerState = false,
            } = options;
            if (bumpConsentGeneration) {
                consentGeneration += 1;
            }
            const run = activeRun;
            activeRun = null;
            if (markStaleForRouteChange || bumpConsentGeneration || resetAllJoinerState) {
                if (markStaleForRouteChange) {
                    routeGeneration++;
                    routeUrl = win.location.href;
                }
                earlyEvents.length = 0;
                pendingPosts.clear();
                collection.abort();
                collection = new AbortController();
                if (resetAllJoinerState) joiner.resetAll();
                else joiner.reset();
            }
            if (run) {
                if (markStaleForRouteChange && run.roots?.rootEl && run.route?.canonicalPath) {
                    staleRouteRoots.set(run.roots.rootEl, run.route.canonicalPath);
                }
                try { run.controller.abort(); } catch (_) {}
                try { run.client?.dispose(); } catch (_) {}
                try { run.captureClient?.disconnect(); } catch (_) {}
                try { run.ui?.destroy(); } catch (_) {}
                run.undos?.clear();
                if (run.keydownHandler) {
                    doc.removeEventListener('keydown', run.keydownHandler, true);
                }
            }
            if (bumpConsentGeneration) {
                sendProbeControl();
            }
        }

        function ensureMutationObserver() {
            if (mutationObserver || disposed || (!opts.observeAllowed && !opts.screenshotAllowed)) return;
            if (!doc.body || typeof win.MutationObserver !== 'function') return;
            mutationObserver = new win.MutationObserver((records) => {
                if (disposed || (!opts.observeAllowed && !opts.screenshotAllowed)) return;
                const meaningful = records.some((r) => {
                    const target = r.target.nodeType === 1 ? r.target : r.target.parentElement;
                    if (isInsideStick(target)) return false;
                    const changed = [...r.addedNodes, ...r.removedNodes].filter(
                        (n) => !isInsideStick(n),
                    );
                    if (r.type === 'childList' && changed.length === 0) return false;
                    return true;
                });
                if (meaningful) scheduleEvaluate(100);
            });
            mutationObserver.observe(doc.body, {
                childList: true,
                subtree: true,
                attributes: true,
                attributeFilter: ['class', 'style', 'hidden', 'aria-hidden'],
            });
        }

        function stopMutationObserver() {
            if (mutationObserver) {
                mutationObserver.disconnect();
                mutationObserver = null;
            }
        }

        function scheduleEvaluate(delayMs = 50) {
            if (disposed) return;
            clearTimeout(evalTimer);
            evalTimer = setTimeout(() => {
                evalTimer = null;
                void evaluateCurrentPage();
            }, delayMs);
        }

        function isRateLimitedMainMessage() {
            const nowMs = Date.now();
            mainMsgTimestamps = mainMsgTimestamps.filter((ts) => nowMs - ts <= MAX_MAIN_MSG_WINDOW_MS);
            if (mainMsgTimestamps.length >= MAX_MAIN_MSG_PER_WINDOW) return true;
            mainMsgTimestamps.push(nowMs);
            return false;
        }

        function isAllowedApiEnvelope(resource, method, items) {
            if (!Array.isArray(items) || items.length === 0) return false;
            if (method !== 'GET' && method !== 'POST') return false;
            if (method === 'POST' && resource !== 'attempts' && resource !== 'submissions') return false;
            if (resource === 'submissions') {
                return items.length === 1;
            }
            const limit = parser.MAX_INGEST_ITEMS?.[resource];
            if (!limit || items.length > limit) return false;
            if (resource === 'attempts') {
                return items.every((it) =>
                    it &&
                    typeof it === 'object' &&
                    (
                        (it.statusOnly === true && typeof it.status === 'string' && it.status.length > 0 && it.dataset === null) ||
                        parser.validateProjectedDataset(it.dataset)
                    ),
                );
            }
            return true;
        }

        function onWindowMessage(event) {
            if (disposed) return;
            if (event.source !== win || event.origin !== STEPIK_ORIGIN) return;
            const data = event.data;
            if (!data || typeof data !== 'object' || data.v !== PROTOCOL_VERSION) return;

            if (data.type === READY_EVENT) {
                sendProbeControl();
                return;
            }

            // Track SPA route changes even in screenshot-only mode (P1-1)!
            if (data.type === ROUTE_EVENT) {
                if (!opts.observeAllowed && !opts.screenshotAllowed) return;
                if (isRateLimitedMainMessage()) return;
                const nextRoute = parser.parseRoute(win.location.href);
                if (!nextRoute || routeUrl !== win.location.href) {
                    teardownActiveRun({ bumpConsentGeneration: false, markStaleForRouteChange: true, resetAllJoinerState: false });
                }
                scheduleEvaluate(60);
                return;
            }

            if (!opts.observeAllowed) return;
            if (isRateLimitedMainMessage()) return;
            if (data.type !== API_EVENT) return;

            // Strict generation match closes consent-transition race (P0-1)!
            if (data.generation !== consentGeneration) return;

            const resource = data.resource;
            const method = data.method;
            const items = data.items;
            if (!isAllowedApiEnvelope(resource, method, items)) return;

            if (resource === 'submissions') {
                if (!opts.collectAllowed) return;
                const route = parser.parseRoute(win.location.href);
                if (!route || (data.routeKey && data.routeKey !== route.lessonId + ':' + route.position)) return;
                if (routeUrl !== win.location.href)
                    teardownActiveRun({ markStaleForRouteChange: true });
                if (!activeRun?.client && !joiner.binding(items[0]?.id) && !pendingPosts.has(items[0]?.id)) {
                    if (method === 'POST' || earlyEvents.some(e => e.items[0].id === items[0]?.id)) {
                        earlyEvents.push({ method, items, generation: data.generation, time: Date.now() });
                        if (earlyEvents.length > 16) earlyEvents.shift();
                        const queued = earlyEvents.at(-1);
                        win.setTimeout(() => {
                            const index = earlyEvents.indexOf(queued);
                            if (index >= 0) earlyEvents.splice(index, 1);
                        }, 5000);
                        scheduleEvaluate(20);
                    }
                    return;
                }
                dispatchSubmission(method, items, data.generation);
                return;
            }

            if (['lessons', 'units', 'sections', 'steps', 'attempts'].includes(resource)) {
                const changed = store.ingest(resource, items);
                if (changed && resource === 'attempts') for (const { step } of items) {
                    const active = [...store.attempts.values()].filter(a => a.step === step && a.status === 'active');
                    if (active.length > 1) joiner.invalidateStep(step);
                }
                if (changed) scheduleEvaluate(40);
            }
        }

        async function reverifyLiveRunDom(run) {
            if (!run || !run.built?.ok) return null;
            // Re-verify unique active attempt still matches this run before ANY write or apply (P1-C)!
            const liveAttempt = parser.resolveActiveAttempt(run.step.id, store);
            if (!liveAttempt || liveAttempt.id !== run.attemptId) {
                return null;
            }
            const freshRoots = parser.findStepRoots(doc);
            if (!freshRoots) return null;
            if (parser.hasExcludedDomMarkers(freshRoots.rootEl, freshRoots.controlsEl)) return null;
            if (parser.hasExcludedGradingDomStatus(freshRoots.attemptEl)) return null;
            const domCheck = parser.verifyDomMatchesDataset(
                run.built.blockName,
                freshRoots.controlsEl,
                run.dataset,
                freshRoots.attemptEl,
            );
            if (!domCheck.ok) return null;
            const promptRes = parser.extractPromptSegments(freshRoots.promptEl);
            if (!promptRes.ok) return null;
            const rebuilt = await parser.buildStepikQuestion({
                step: run.step,
                dataset: run.dataset,
                segments: promptRes.segments,
            });
            if (!rebuilt.ok || rebuilt.question.questionKey !== run.built.question.questionKey) {
                return null;
            }
            return freshRoots;
        }

        function dispatchSubmission(method, items, generation) {
            const id = items[0]?.id;
            const prior = pendingPosts.get(id);
            const epoch = routeGeneration;
            const process = () => epoch === routeGeneration && generation === consentGeneration &&
                handleSubmissionsEvent(method, items, generation);
            const task = Promise.resolve(prior ? prior.then(process) : process()).catch(() => {});
            pendingPosts.set(id, task);
            task.finally(() => { if (pendingPosts.get(id) === task) pendingPosts.delete(id); });
        }

        async function sendAttemptWithBusyRetry(run, capturedGen, entry) {
            const payload = parser.batch(run.scope, [entry.item]);
            for (let attempt = 0; attempt <= MAX_BUSY_RETRIES; attempt += 1) {
                if (
                    disposed ||
                    !opts.collectAllowed ||
                    run.controller.signal.aborted ||
                    consentGeneration !== capturedGen ||
                    win.location.href !== run.url
                ) {
                    return;
                }
                let results;
                try {
                    results = await run.client.send('attempts', payload, { signal: run.controller.signal });
                } catch (_) {
                    return;
                }
                if (
                    disposed ||
                    run.controller.signal.aborted ||
                    consentGeneration !== capturedGen
                ) {
                    return;
                }
                const first = Array.isArray(results) ? results[0] : null;
                if (!first) return;
                if (first.status === 'accepted' || first.status === 'duplicate') {
                    joiner.markSettled(entry.submissionId, entry.questionKey, entry.revisionMs);
                    return;
                }
                if (first.status === 'busy' && attempt < MAX_BUSY_RETRIES) {
                    const jitter = Math.floor(Math.random() * Math.max(10, Math.round(busyBaseDelayMs * 0.4)));
                    const waitMs = busyBaseDelayMs * (2 ** attempt) + jitter;
                    try {
                        await sleepFn(waitMs, run.controller.signal);
                    } catch (_) {
                        return;
                    }
                    continue;
                }
                return;
            }
        }

        async function handleSubmissionsEvent(method, submissions, eventGen) {
            if (disposed || !opts.collectAllowed) return;
            const bound = method === 'GET' && joiner.binding(submissions[0]?.id);
            const run = bound || activeRun;
            if (!run?.built?.ok || !run.scope || run.url !== win.location.href ||
                eventGen !== consentGeneration || run.generation !== consentGeneration) return;
            const controller = collection;
            let freshRoots;
            if (!bound) {
                if (method !== 'POST' || !run.client || submissions[0].attempt !== run.attemptId) return;
                freshRoots = await reverifyLiveRunDom(run);
                if (!freshRoots || run !== activeRun || controller.signal.aborted) return;
            } else {
                const attempt = store.attempts.get(bound.attemptId);
                const scope = parser.resolveScope(parser.parseRoute(run.url), store);
                if (!scope.ready || parser.canonical(scope.scope) !== parser.canonical(run.scope) ||
                    !attempt || attempt.step !== run.step.id || !['active', 'completed'].includes(attempt.status) ||
                    [...store.attempts.values()].some(a => a.step === run.step.id && a.status === 'active' && a.id !== run.attemptId)) return;
            }

            const emitted = await joiner.processSubmissions({
                method,
                submissions,
                activeRun: run,
                deferSettle: true,
                diagnostics: true,
            });
            if (!emitted.length || controller.signal.aborted || consentGeneration !== eventGen) {
                return;
            }
            if (win.location.href !== run.url) {
                teardownActiveRun({ bumpConsentGeneration: false, markStaleForRouteChange: true, resetAllJoinerState: false });
                return;
            }
            for (const entry of emitted) {
                const { item } = entry;
                const rules = runtime?.documents.get(doc);
                if (rules && runtime.someString(item.selected, text => rules.blocked(text, false))) continue;
                const reason = entry.diagnosticReason || run.diagnosticReason;
                if (reason) {
                    if (!freshRoots || !run.client) continue;
                    const key = item.attemptFingerprint;
                    if (diagnostics.has(key)) continue;
                    rememberDiagnostic(key);
                    joiner.markSettled(entry.submissionId, entry.questionKey, entry.revisionMs);
                    const dto = runtime.quarantine(item, item.selected, parser.PROFILE, reason, freshRoots.rootEl);
                    if (dto) run.client.send('quarantine', parser.batch(run.scope, [dto]),
                        { signal: run.controller.signal }).catch(() => {});
                    continue;
                }
                // The form may disappear at completion. Transport follows consent and route, not UI lifetime.
                const client = (deps.createClient || transport.createClient)({
                    storage, cachePartition: 'stepik:rev_' + opts.connectionRevision,
                });
                void sendAttemptWithBusyRetry({ ...run, controller, client }, eventGen, entry)
                    .finally(() => client.dispose());
            }
        }

        function ensureCaptureClient(run) {
            if (run.captureClient) {
                run.captureClient.connect();
                return run.captureClient;
            }
            const api = deps.screenshotApi || root.MoodushScreenshot;
            if (
                !api ||
                typeof api.createCapturePortClient !== 'function' ||
                !chrome?.runtime ||
                typeof chrome.runtime.connect !== 'function'
            ) {
                return null;
            }
            run.captureClient = api.createCapturePortClient({
                document: doc,
                window: win,
                chrome,
                platform: 'stepik',
                frameSyncId: 'stepik-top',
                rpcHandlers: {
                    async PREPARE_LOCAL_TARGET(payload) {
                        if (
                            disposed ||
                            !opts.screenshotAllowed ||
                            run !== activeRun ||
                            run.controller.signal.aborted ||
                            win.location.href !== run.url ||
                            !parser.parseRoute(win.location.href)
                        ) {
                            teardownActiveRun({ bumpConsentGeneration: false, markStaleForRouteChange: true, resetAllJoinerState: false });
                            return {
                                ok: false,
                                reason: 'url_changed',
                                message: 'Адрес страницы изменился',
                            };
                        }
                        const ref = payload?.questionRef || {};
                        const expectedRefId = run.built ? run.built.ref : 'stepik_local';
                        const expectedQKey = run.built ? run.built.question.questionKey : '';
                        if (
                            (ref.id && ref.id !== expectedRefId) ||
                            (ref.questionKey && ref.questionKey !== expectedQKey)
                        ) {
                            return {
                                ok: false,
                                reason: 'target_mismatch',
                                message: 'Вопрос изменился',
                            };
                        }
                        const freshRoots = parser.findStepRoots(doc);
                        if (!freshRoots || parser.hasExcludedDomMarkers(freshRoots.rootEl, freshRoots.controlsEl)) {
                            return {
                                ok: false,
                                reason: 'missing_target',
                                message: 'Вопрос не найден на экране',
                            };
                        }
                        const stickyTop = typeof api.measureStickyHeaderHeight === 'function'
                            ? api.measureStickyHeaderHeight(doc, win)
                            : 0;
                        const vh = Math.max(200, Number(win.innerHeight) || 768);
                        const vw = Math.max(200, Number(win.innerWidth) || 1280);

                        // Safe crop strictly Prompt (P) ∪ Controls (C) — NEVER .attempt-wrapper (P1-5)!
                        let union = computeUnionRect(
                            freshRoots.promptEl.getBoundingClientRect(),
                            freshRoots.controlsEl.getBoundingClientRect(),
                        );
                        if (!union || union.width < 16 || union.height < 16) {
                            return { ok: false, reason: 'not_visible', message: 'Вопрос вне видимой области' };
                        }
                        if (union.height > Math.max(0, vh - stickyTop)) {
                            return { ok: false, reason: 'target_too_tall', message: 'Блок вопроса не помещается целиком на экране' };
                        }
                        if (union.top < stickyTop + 8 || union.bottom > vh - 12) {
                            const topMargin = Math.max(stickyTop + 8, Math.min(48, Math.round((vh - stickyTop - union.height) / 2)));
                            const curY = Number(win.scrollY ?? win.pageYOffset ?? doc.documentElement?.scrollTop ?? 0) || 0;
                            const nextY = Math.max(0, Math.round(curY + union.top - topMargin));
                            try {
                                win.scrollTo({ top: nextY, behavior: 'instant' });
                            } catch (_) {
                                try { win.scrollTo(0, nextY); } catch (__) {}
                            }
                            if (doc.scrollingElement) doc.scrollingElement.scrollTop = nextY;
                            if (typeof api.waitCompositorCommit === 'function') {
                                await api.waitCompositorCommit(win);
                            } else if (typeof api.waitTwoFrames === 'function') {
                                await api.waitTwoFrames(win);
                            }
                            if (
                                disposed ||
                                !opts.screenshotAllowed ||
                                run !== activeRun ||
                                run.controller.signal.aborted ||
                                win.location.href !== run.url
                            ) {
                                teardownActiveRun({ bumpConsentGeneration: false, markStaleForRouteChange: true, resetAllJoinerState: false });
                                return { ok: false, reason: 'url_changed', message: 'Адрес страницы изменился' };
                            }
                            union = computeUnionRect(
                                freshRoots.promptEl.getBoundingClientRect(),
                                freshRoots.controlsEl.getBoundingClientRect(),
                            );
                        }
                        if (
                            !union ||
                            run !== activeRun ||
                            run.controller.signal.aborted ||
                            win.location.href !== run.url
                        ) {
                            return { ok: false, reason: 'url_changed', message: 'Адрес страницы изменился' };
                        }
                        // Strict full-viewport fit check (zero clipping!)
                        if (
                            union.left < 0 ||
                            union.top < stickyTop ||
                            union.right > vw ||
                            union.bottom > vh ||
                            union.width < 16 ||
                            union.height < 16
                        ) {
                            return {
                                ok: false,
                                reason: 'clipped_or_out_of_viewport',
                                message: 'Вопрос обрезан краем экрана и не может быть снят целиком',
                            };
                        }
                        // Full geometric + dense-grid overlay / modal obstruction check (P1-E)
                        if (isRectObscuredByOverlay(doc, win, union, freshRoots.promptEl, freshRoots.controlsEl)) {
                            return {
                                ok: false,
                                reason: 'overlay_obscured',
                                message: 'Поверх вопроса открыто перекрывающее окно',
                            };
                        }
                        return {
                            ok: true,
                            rect: {
                                left: Number(union.left || 0),
                                top: Number(union.top || 0),
                                width: Math.max(0, Number(union.width || 0)),
                                height: Math.max(0, Number(union.height || 0)),
                            },
                            stickyTop,
                            viewport: { width: vw, height: vh },
                            dpr: Number(win.devicePixelRatio) > 0 ? Number(win.devicePixelRatio) : 1,
                        };
                    },
                },
            });
            return run.captureClient;
        }

        function mountOrUpdateUi(run, state) {
            if (disposed || run !== activeRun || run.controller.signal.aborted) return;
            const factory = deps.createUI || root.MoodushStickUI?.createMoodushStickUI;
            if (typeof factory !== 'function') return;

            if (!run.ui) {
                run.ui = factory({
                    document: doc,
                    initialHidden: hidden,
                    theme: opts.theme,
                    displayMode: opts.displayMode,
                    inlineOnly: false,
                    screenshotButtonEnabled: opts.screenshotAllowed,
                    hotkeyHint: opts.hotkey,
                    onScreenshotQuestion: async (qEvent) => {
                        if (
                            disposed ||
                            run !== activeRun ||
                            run.controller.signal.aborted ||
                            !opts.screenshotAllowed ||
                            win.location.href !== run.url ||
                            !parser.parseRoute(win.location.href)
                        ) {
                            teardownActiveRun({ bumpConsentGeneration: false, markStaleForRouteChange: true, resetAllJoinerState: false });
                            return { ok: false, reason: 'unsupported_url', message: 'Скриншот доступен только на странице теста' };
                        }
                        if (qEvent?.isTrusted !== true) {
                            return {
                                ok: false,
                                reason: 'untrusted_event',
                                message: 'Скриншот доступен только по клику пользователя',
                            };
                        }
                        const portClient = ensureCaptureClient(run);
                        if (!portClient) {
                            return { ok: false, reason: 'unavailable', message: 'Не удалось снять экран вкладки' };
                        }
                        const res = await portClient.captureQuestionViaPort({
                            isTrusted: true,
                            target: {
                                mode: 'local',
                                questionRef: {
                                    id: run.built ? run.built.ref : 'stepik_local',
                                    questionKey: run.built ? run.built.question.questionKey : '',
                                },
                            },
                        });
                        if (
                            res?.reason === 'url_changed' ||
                            res?.reason === 'unsupported_url' ||
                            win.location.href !== run.url
                        ) {
                            teardownActiveRun({ bumpConsentGeneration: false, markStaleForRouteChange: true, resetAllJoinerState: false });
                        }
                        return res;
                    },
                    onScrollToQuestion: () => {
                        const target = run.roots?.promptEl || run.roots?.rootEl;
                        if (!target?.isConnected) return false;
                        const r = target.getBoundingClientRect();
                        const curY = Number(win.scrollY ?? win.pageYOffset ?? doc.documentElement?.scrollTop ?? 0) || 0;
                        const nextY = Math.max(0, Math.round(curY + r.top - 96));
                        try {
                            win.scrollTo({ top: nextY, behavior: win.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
                        } catch (_) {
                            try { win.scrollTo(0, nextY); } catch (__) {}
                        }
                        return true;
                    },
                    onApplyAnswer: async ({ answer }) => {
                        if (
                            disposed ||
                            !opts.observeAllowed ||
                            run.screenshotOnly === true ||
                            run !== activeRun ||
                            run.controller.signal.aborted ||
                            win.location.href !== run.url
                        ) {
                            return false;
                        }
                        const hit = run.hit;
                        const a = hit?.answers?.[0];
                        if (!hit || !a || a.answerKey !== answer?.answerKey) return false;
                        const freshRoots = await reverifyLiveRunDom(run);
                        if (!freshRoots || run !== activeRun || run.controller.signal.aborted) {
                            return false;
                        }
                        run.roots = freshRoots;
                        const started = Date.now();
                        const result = await applier.applyStepikAnswer({
                            built: run.built,
                            controlsEl: freshRoots.controlsEl,
                            response: a.response,
                            signal: run.controller.signal,
                            isRunAlive: () =>
                                !disposed &&
                                opts.observeAllowed &&
                                run === activeRun &&
                                !run.controller.signal.aborted &&
                                win.location.href === run.url,
                        });
                        if (run !== activeRun || run.controller.signal.aborted) return false;
                        const undoToken = result.undo ? parser.uuid() : '';
                        if (result.undo) run.undos.set(undoToken, result.undo);
                        if (opts.collectAllowed && run.client && result.reason !== 'manual_only') {
                            run.client
                                .send(
                                    'apply_events',
                                    parser.batch(run.scope, [parser.applyEvent(run.built, hit, result, Date.now() - started)]),
                                    { signal: run.controller.signal },
                                )
                                .catch(() => {});
                        }
                        return {
                            ok: result.status === 'full',
                            appliedCount: result.applied,
                            totalCount: result.total,
                            undoToken,
                            message: result.status === 'full'
                                ? 'Вставлено'
                                : (result.reason === 'manual_only'
                                    ? 'Введите ответ вручную'
                                    : (result.status === 'partial'
                                        ? `Вставлено ${result.applied} из ${result.total}`
                                        : 'Проверьте поля и введите ответ вручную')),
                        };
                    },
                    onUndo: async ({ undoToken }) => {
                        const fn = run.undos.get(undoToken);
                        run.undos.delete(undoToken);
                        if (typeof fn !== 'function') return false;
                        try {
                            return Boolean(await fn());
                        } catch (_) {
                            return false;
                        }
                    },
                });
                if (!hidden && opts.displayMode === 'sidebar') openSidebar(run.ui);
                if (opts.screenshotAllowed) ensureCaptureClient(run);

                run.keydownHandler = (e) => {
                    if (
                        e.repeat ||
                        e.isComposing ||
                        e.defaultPrevented ||
                        globalThis.MoodushStickUI?.isEditableEventTarget(e, '.code-editor-quiz__editor,.CodeMirror,.ace_editor') ||
                        (e.composedPath?.() || [e.target]).some((node) =>
                            node.matches?.(
                                'input,textarea,select,[contenteditable]:not([contenteditable="false"]),.code-editor-quiz__editor,.CodeMirror,.ace_editor',
                            ),
                        )
                    ) {
                        return;
                    }
                    const matches =
                        facade?.hotkeyMatches?.(e, opts.hotkey) ??
                        (e.altKey && e.code === 'KeyS' && !e.ctrlKey && !e.metaKey && !e.shiftKey);
                    if (matches && run.ui) {
                        e.preventDefault();
                        const nextHidden = !run.ui.isHidden();
                        rememberHidden(nextHidden);
                        run.ui.setHidden(nextHidden);
                        if (!nextHidden && opts.displayMode === 'sidebar') openSidebar(run.ui);
                    }
                };
                doc.addEventListener('keydown', run.keydownHandler, true);
            }

            const hit = run.screenshotOnly ? null : run.hit;
            const qId = run.built ? run.built.ref : 'stepik_local';
            const qKey = run.built ? run.built.question.questionKey : '';
            const promptText = run.built
                ? run.built.question.segments.join(' · ')
                : (run.localPrompt || 'Stepik');
            const isManualOnly = Boolean(
                run.built &&
                run.roots?.controlsEl &&
                typeof applier.isStepikAnswerAutoApplySupported === 'function' &&
                !applier.isStepikAnswerAutoApplySupported(run.built, run.roots.controlsEl),
            );
            run.ui.setQuestions([
                {
                    id: qId,
                    questionKey: qKey,
                    prompt: promptText,
                    answers: (hit?.answers || []).map((a) => ({
                        ...a,
                        id: a.answerKey,
                        text: parser.formatResponseForDisplay(run.built, a.response),
                        source: 'verified',
                        count: a.verified,
                        note: isManualOnly ? 'Введите вручную' : '',
                    })),
                },
            ]);
            run.ui.setState(state);

            // Mount inline trigger outside parsed prompt text (.html-content.rich-text-viewer)
            const anchor =
                run.roots.rootEl.querySelector('.quiz-layout-head .step-inner') ||
                run.roots.rootEl.querySelector('.quiz-layout-head') ||
                run.roots.rootEl;
            run.ui.mountInlineTrigger(anchor, qId);
        }

        function maybeMountScreenshotOnlyFallback(url, route, roots) {
            if (!opts.screenshotAllowed || !hasClearlyEligibleDomWidget(roots.controlsEl)) {
                // When screenshot is disabled and the run lost eligibility/unique active attempt, tear down completely (P1-C)!
                if (activeRun) {
                    teardownActiveRun({ bumpConsentGeneration: false, markStaleForRouteChange: false, resetAllJoinerState: false });
                }
                return;
            }
            const staleOwnerPath = staleRouteRoots.get(roots.rootEl);
            if (staleOwnerPath && staleOwnerPath !== route.canonicalPath) {
                if (activeRun) {
                    teardownActiveRun({ bumpConsentGeneration: false, markStaleForRouteChange: false, resetAllJoinerState: false });
                }
                return;
            }
            if (activeRun && activeRun.url === url && activeRun.screenshotOnly === true) {
                activeRun.roots = roots;
                return;
            }
            const promptRes = parser.extractPromptSegments(roots.promptEl);
            teardownActiveRun({ bumpConsentGeneration: false, markStaleForRouteChange: false, resetAllJoinerState: false });
            const controller = new AbortController();
            const run = {
                generation: consentGeneration,
                url,
                route,
                scope: null,
                step: null,
                attemptId: null,
                dataset: null,
                built: null,
                screenshotOnly: true,
                localPrompt: promptRes.ok ? promptRes.segments.join(' · ') : 'Stepik',
                roots,
                hit: null,
                controller,
                ui: null,
                undos: new Map(),
                captureClient: null,
                client: null,
                keydownHandler: null,
            };
            activeRun = run;
            mountOrUpdateUi(run, 'empty');
        }

        async function evaluateCurrentPage() {
            if (disposed || (!opts.observeAllowed && !opts.screenshotAllowed)) {
                if (activeRun) teardownActiveRun({ bumpConsentGeneration: false, markStaleForRouteChange: false, resetAllJoinerState: false });
                return;
            }
            if (!doc.documentElement || !doc.body) return;
            if (routeUrl !== win.location.href) teardownActiveRun({ markStaleForRouteChange: true });
            ensureMutationObserver();

            const url = win.location.href;
            const route = parser.parseRoute(url);
            if (!route) {
                if (activeRun) teardownActiveRun({ bumpConsentGeneration: false, markStaleForRouteChange: true, resetAllJoinerState: false });
                return;
            }

            const roots = parser.findStepRoots(doc);
            if (!roots) {
                if (activeRun) teardownActiveRun({ bumpConsentGeneration: false, markStaleForRouteChange: false, resetAllJoinerState: false });
                return;
            }
            if (parser.hasExcludedDomMarkers(roots.rootEl, roots.controlsEl)) {
                if (activeRun) teardownActiveRun({ bumpConsentGeneration: false, markStaleForRouteChange: false, resetAllJoinerState: true });
                return;
            }

            if (!opts.observeAllowed) {
                // Networking disabled while screenshot is enabled: strip Apply/answers and show local screenshot only!
                maybeMountScreenshotOnlyFallback(url, route, roots);
                return;
            }

            const generation = consentGeneration;
            configuration ||= runtime?.configure(doc, 'stepik');
            if (configuration) await configuration;
            if (!roots.rootEl.isConnected) return;
            if (disposed || generation !== consentGeneration || !opts.observeAllowed || win.location.href !== url) return;
            const scopeRes = parser.resolveScope(route, store);
            if (!scopeRes.ready) {
                if (scopeRes.suspended || scopeRes.excluded) {
                    if (activeRun) teardownActiveRun({ bumpConsentGeneration: false, markStaleForRouteChange: false, resetAllJoinerState: true });
                    return;
                }
                maybeMountScreenshotOnlyFallback(url, route, roots);
                return;
            }

            const stepRes = parser.resolveCurrentStep(route, store);
            if (!stepRes.ready) {
                if (stepRes.suspended) {
                    if (activeRun) teardownActiveRun({ bumpConsentGeneration: false, markStaleForRouteChange: false, resetAllJoinerState: true });
                    return;
                }
                maybeMountScreenshotOnlyFallback(url, route, roots);
                return;
            }
            const step = stepRes.step;
            if (!parser.SUPPORTED_BLOCKS.has(step.blockName) || !parser.isStepPositivelyGraded(step)) {
                if (activeRun) teardownActiveRun({ bumpConsentGeneration: false, markStaleForRouteChange: false, resetAllJoinerState: true });
                return;
            }

            const attempt = parser.resolveActiveAttempt(step.id, store);
            if (!attempt) {
                maybeMountScreenshotOnlyFallback(url, route, roots);
                return;
            }

            const domCheck = parser.verifyDomMatchesDataset(
                step.blockName,
                roots.controlsEl,
                attempt.dataset,
                roots.attemptEl,
            );
            if (!domCheck.ok) {
                if (activeRun) teardownActiveRun({ bumpConsentGeneration: false, markStaleForRouteChange: false, resetAllJoinerState: true });
                return;
            }

            const promptRes = parser.extractPromptSegments(roots.promptEl);
            if (!promptRes.ok) {
                if (activeRun) teardownActiveRun({ bumpConsentGeneration: false, markStaleForRouteChange: false, resetAllJoinerState: true });
                return;
            }

            const built = await parser.buildStepikQuestion({
                step,
                dataset: attempt.dataset,
                segments: promptRes.segments,
            });
            if (disposed || generation !== consentGeneration || win.location.href !== url) return;
            const rules = runtime?.documents.get(doc);
            if (built.ok && rules && [built.question.options, built.question.segments.slice(promptRes.segments.length)]
                .flat().some(text => rules.blocked(text, false))) {
                teardownActiveRun({ bumpConsentGeneration: false, markStaleForRouteChange: false, resetAllJoinerState: true });
                return;
            }
            if (!built.ok) {
                if (activeRun) teardownActiveRun({ bumpConsentGeneration: false, markStaleForRouteChange: false, resetAllJoinerState: true });
                return;
            }

            if (
                activeRun &&
                !activeRun.screenshotOnly &&
                activeRun.url === url &&
                activeRun.attemptId === attempt.id &&
                activeRun.built?.question?.questionKey === built.question.questionKey &&
                parser.canonical(activeRun.scope) === parser.canonical(scopeRes.scope)
            ) {
                activeRun.roots = roots;
                return;
            }

            // Start fresh run on the SAME route & consent: DO NOT bump consentGeneration (P1-A)!
            teardownActiveRun({ bumpConsentGeneration: false, markStaleForRouteChange: false, resetAllJoinerState: false });
            const controller = new AbortController();
            const signal = controller.signal;
            const run = {
                generation: consentGeneration,
                url,
                route,
                scope: scopeRes.scope,
                step,
                attemptId: attempt.id,
                diagnosticReason: rules?.failure(built.question),
                dataset: attempt.dataset,
                built,
                roots,
                hit: null,
                controller,
                ui: null,
                undos: new Map(),
                captureClient: null,
                client: null,
                keydownHandler: null,
            };
            activeRun = run;

            const connected = opts.connected && deniedRevision !== opts.connectionRevision;
            if (!connected) {
                mountOrUpdateUi(run, 'auth-required');
                return;
            }

            run.client = (deps.createClient || transport.createClient)({
                storage,
                cachePartition: `stepik:rev_${opts.connectionRevision}`,
                onAuthError: () => {
                    if (signal.aborted || run !== activeRun) return;
                    deniedRevision = opts.connectionRevision;
                    mountOrUpdateUi(run, 'auth-required');
                },
            });

            for (const e of earlyEvents.splice(0)) {
                if (Date.now() - e.time <= 5000 && e.items[0].attempt === run.attemptId)
                    dispatchSubmission(e.method, e.items, e.generation);
            }
            if (run.diagnosticReason) {
                const { qtype, questionKey } = built.question;
                if (!diagnostics.has(questionKey)) {
                    rememberDiagnostic(questionKey);
                    const item = { ref: built.ref, qtype, reason: run.diagnosticReason, eventId: parser.uuid(),
                        structureHash: await parser.digest([qtype, built.question.slots.length, built.question.options.length]),
                        fieldSchema: { options: built.question.options.length },
                        domSkeleton: runtime.buildDomSkeleton(roots.rootEl) };
                    if (!signal.aborted) run.client.send('unknown_tasks', parser.batch(run.scope, [item]), { signal }).catch(() => {});
                }
                return;
            }
            mountOrUpdateUi(run, 'loading');

            try {
                const results = await run.client.send(
                    'query',
                    parser.batch(run.scope, [parser.queryItem(built, 'stick')]),
                    { signal },
                );
                if (disposed || signal.aborted || run !== activeRun || win.location.href !== url) return;
                const hit = Array.isArray(results) ? results[0] : null;
                const a = hit?.answers?.[0];
                if (
                    hit &&
                    hit.status === 'hit' &&
                    ['exact', 'fingerprint'].includes(hit.matchSource) &&
                    (hit.matchSource !== 'exact' || hit.matchedQuestionKey === built.question.questionKey) &&
                    /^mq2_[a-f0-9]{64}$/.test(String(hit.matchedQuestionKey || '')) &&
                    hit.answers?.length === 1 &&
                    a.verified > 0 &&
                    !a.conflicts &&
                    !a.incorrect &&
                    parser.validateResponseForQuestion(built, a.response) &&
                    a.answerKey === (await parser.answerKey(built.question, a.response))
                ) {
                    if (disposed || signal.aborted || run !== activeRun || win.location.href !== url) return;
                    run.hit = hit;
                    mountOrUpdateUi(run, 'ready');
                } else {
                    mountOrUpdateUi(run, 'empty');
                }
            } catch (err) {
                if (disposed || signal.aborted || run !== activeRun) return;
                if (err?.status === 401 || err?.status === 403) {
                    mountOrUpdateUi(run, 'auth-required');
                } else {
                    mountOrUpdateUi(run, 'empty');
                }
            }
        }

        function applySettings(raw, consent) {
            const prev = opts;
            const next = readStepikOptions(raw, facade, consent);
            const isFirstLoad = !initialized;
            initialized = true;
            opts = next;

            const accountChanged = !isFirstLoad && (
                next.connectionRevision !== prev.connectionRevision ||
                next.apiToken !== prev.apiToken
            );
            const consentChanged = !isFirstLoad && (
                next.observeAllowed !== prev.observeAllowed ||
                next.collectAllowed !== prev.collectAllowed ||
                next.screenshotAllowed !== prev.screenshotAllowed ||
                next.privacyAccepted !== prev.privacyAccepted ||
                next.allowTechnical !== prev.allowTechnical ||
                next.stepikEnabled !== prev.stepikEnabled
            );
            const uiChanged = !isFirstLoad && (
                next.displayMode !== prev.displayMode ||
                next.theme !== prev.theme ||
                next.hotkey !== prev.hotkey
            );

            if (accountChanged || consentChanged) {
                configuration = null;
                diagnostics.clear();
            }
            if (accountChanged) {
                deniedRevision = -1;
            }

            // On disabled profile: stay strictly dormant and NEVER touch shared v3 cache (P1-1)!
            if (!next.observeAllowed && !next.screenshotAllowed) {
                stopMutationObserver();
                teardownActiveRun({ bumpConsentGeneration: true, markStaleForRouteChange: false, resetAllJoinerState: true });
                store.clear();
                return;
            }

            if (accountChanged) {
                // Clear account-specific cached metadata, pending/settled joins, and UI; do NOT re-query stale data!
                teardownActiveRun({ bumpConsentGeneration: true, markStaleForRouteChange: false, resetAllJoinerState: true });
                store.clear();
                ensureMutationObserver();
                scheduleEvaluate(30);
                return;
            }

            if (consentChanged) {
                // Any consent or collectEnabled transition bumps generation, aborts pending work, and wipes joiner state (P0-1)!
                teardownActiveRun({ bumpConsentGeneration: true, markStaleForRouteChange: false, resetAllJoinerState: true });
                if (!next.observeAllowed) {
                    store.clear();
                }
                ensureMutationObserver();
                scheduleEvaluate(30);
                return;
            }

            sendProbeControl();
            ensureMutationObserver();

            if (uiChanged && activeRun) {
                const ui = activeRun.ui;
                ui?.setTheme?.(opts.theme);
                ui?.setHotkeyHint?.(opts.hotkey);
                ui?.setDisplayMode?.(opts.displayMode);
                if (ui && !hidden && opts.displayMode !== prev.displayMode && opts.displayMode === 'sidebar') openSidebar(ui);
                return;
            }

            if (isFirstLoad || !activeRun) {
                scheduleEvaluate(30);
            }
        }

        let loadId = 0;
        async function reload() {
            const id = ++loadId;
            const data = await readStorageKey(storage, [key, 'moodushConsentV1']);
            if (id === loadId && !disposed) applySettings(data?.[key] || {}, data?.moodushConsentV1);
        }

        function onStorageChanged(changes, area) {
            if (area === 'local' && (changes?.[key] || changes.moodushConsentV1)) {
                if (changes.moodushConsentV1 && changes.moodushConsentV1.newValue?.accepted !== true)
                    applySettings({}, null);
                void reload();
            }
        }

        function onRuntimeMessage(message, _sender, reply) {
            if (typeof reply !== 'function') return;
            const canShow = Boolean((opts.observeAllowed || opts.screenshotAllowed) && activeRun?.ui);
            if (message?.type === 'MOODUSH_PING_TAB') {
                reply({
                    ok: true,
                    platform: 'stepik',
                    host: parser.STEPIK_HOST,
                    enabled: opts.stepikEnabled,
                    canShow,
                    hidden: canShow && activeRun.ui.isHidden(),
                });
                return;
            }
            if (message?.type === 'MOODUSH_SHOW_STICK') {
                if (canShow) {
                    rememberHidden(false);
                    activeRun.ui.setHidden(false);
                    if (opts.displayMode === 'sidebar') openSidebar(activeRun.ui);
                }
                reply({ ok: canShow });
                return;
            }
            if (message?.type === 'SETTINGS_UPDATED') {
                reload()
                    .then(
                        () => reply({ ok: true }),
                        () => reply({ ok: false }),
                    );
                return true;
            }
        }

        function onPopState() {
            if (!opts.observeAllowed && !opts.screenshotAllowed) return;
            if (routeUrl !== win.location.href) {
                teardownActiveRun({ bumpConsentGeneration: false, markStaleForRouteChange: true, resetAllJoinerState: false });
            }
            scheduleEvaluate(50);
        }

        function onPageShow() {
            if (opts.observeAllowed || opts.screenshotAllowed) {
                sendProbeControl();
                scheduleEvaluate(50);
            }
        }

        function onPageHide() {
            teardownActiveRun({ bumpConsentGeneration: true, markStaleForRouteChange: true, resetAllJoinerState: true });
        }

        function onDomReady() {
            if (opts.observeAllowed || opts.screenshotAllowed) {
                ensureMutationObserver();
                scheduleEvaluate(40);
            }
        }

        function dispose() {
            if (disposed) return;
            disposed = true;
            clearTimeout(evalTimer);
            evalTimer = null;
            stopMutationObserver();
            teardownActiveRun({ bumpConsentGeneration: true, markStaleForRouteChange: false, resetAllJoinerState: true });
            store.clear();
            win.removeEventListener('message', onWindowMessage);
            win.removeEventListener('popstate', onPopState);
            win.removeEventListener('pageshow', onPageShow);
            win.removeEventListener('pagehide', onPageHide);
            doc.removeEventListener('DOMContentLoaded', onDomReady);
            chrome?.storage?.onChanged?.removeListener?.(onStorageChanged);
            chrome?.runtime?.onMessage?.removeListener?.(onRuntimeMessage);
        }

        win.addEventListener('message', onWindowMessage);
        win.addEventListener('popstate', onPopState);
        win.addEventListener('pageshow', onPageShow);
        win.addEventListener('pagehide', onPageHide);
        if (doc.readyState === 'loading') {
            doc.addEventListener('DOMContentLoaded', onDomReady, { once: true });
        }
        chrome?.storage?.onChanged?.addListener?.(onStorageChanged);
        chrome?.runtime?.onMessage?.addListener?.(onRuntimeMessage);

        pingProbe();
        try {
            await reload();
        } catch (_) {
            // Remain safely dormant until a settings update succeeds.
        }

        return {
            dispose,
            getActiveRun: () => activeRun,
            getStore: () => store,
            getGeneration: () => consentGeneration,
            evaluateNow: () => evaluateCurrentPage(),
        };
    }

    const api = {
        start,
        readStepikOptions,
        computeUnionRect,
        isRectObscuredByOverlay,
    };

    if (common) {
        module.exports = api;
    } else if (!root.MoodushStepikContent) {
        root.MoodushStepikContent = api;
        api.ready = start();
    }
})(globalThis);
