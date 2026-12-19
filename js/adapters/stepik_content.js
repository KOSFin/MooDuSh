/**
 * MooDuSh Stepik ISOLATED-World Lifecycle Controller (v3.5.0)
 *
 * Responsibilities:
 * - Strict runtime origin & top-frame guard (https://stepik.org only).
 * - SettingsFacade subscription + consent gates (privacyAccepted, platforms.stepik.enabled,
 *   allowTechnicalDataCollection; separate stepik.collectEnabled; separate stepik.screenshotButtonEnabled).
 * - Handshake & control signals with dormant MAIN-world stepik_network_probe.js.
 * - SPA navigation handling (pushState/replaceState route signals, popstate, pageshow/pagehide,
 *   debounced MutationObserver for Ember remounts) with strict generation cancellation.
 * - LMS v3 client integration (`moodush.lms.v3` port) + MoodushStickUI + local clipboard screenshot (`moodush.capture.v1`).
 */
(function (root) {
    'use strict';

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
    const OWN_HOST_SELECTOR = '[data-moodush-host],[data-moodush-inline-host]';
    const MAX_MAIN_MSG_WINDOW_MS = 5000;
    const MAX_MAIN_MSG_PER_WINDOW = 160;
    const MAX_CAPTURE_HEIGHT_RATIO = 3.5;

    function readStepikOptions(rawSettings, facade) {
        const normalized = facade && typeof facade.normalizeSettings === 'function'
            ? facade.normalizeSettings(rawSettings || {})
            : (rawSettings || {});
        const privacyAccepted = normalized?.onboarding?.privacyAccepted === true;
        const allowTechnical = normalized?.onboarding?.allowTechnicalDataCollection !== false;
        const stepikEnabled = normalized?.platforms?.stepik?.enabled === true;
        const stepikCfg = normalized?.stepik || {};
        const hasToken = Boolean(normalized?.backend?.openedu?.apiToken?.trim() || normalized?.backend?.openedu?.hasToken);
        return {
            privacyAccepted,
            allowTechnical,
            stepikEnabled,
            // Master gate for passive network observation and v3 queries
            observeAllowed: Boolean(privacyAccepted && stepikEnabled && allowTechnical),
            // Separate write gate for submission observation, attempts, apply-events
            collectAllowed: Boolean(privacyAccepted && stepikEnabled && allowTechnical && stepikCfg.collectEnabled === true),
            // Separate opt-in gate for local screenshot button
            screenshotAllowed: Boolean(privacyAccepted && stepikEnabled && stepikCfg.screenshotButtonEnabled === true),
            connected: hasToken,
            connectionRevision: Number(normalized?.meta?.connectionRevision || 0),
            displayMode: stepikCfg.displayMode === 'sidebar' ? 'sidebar' : 'popover',
            hotkey: stepikCfg.wandHotkey || 'Alt+KeyS',
            theme: normalized?.ui?.theme || 'auto',
        };
    }

    function computeUnionRect(a, b) {
        if (!a && !b) return null;
        if (!a) return { left: b.left, top: b.top, width: b.width, height: b.height };
        if (!b) return { left: a.left, top: a.top, width: a.width, height: a.height };
        const left = Math.min(a.left, b.left);
        const top = Math.min(a.top, b.top);
        const right = Math.max(a.left + a.width, b.left + b.width);
        const bottom = Math.max(a.top + a.height, b.top + b.height);
        return {
            left,
            top,
            width: Math.max(0, right - left),
            height: Math.max(0, bottom - top),
        };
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

        const store = parser.createMetadataStore();
        const joiner = parser.createSubmissionJoiner({ now: deps.now });

        let disposed = false;
        let opts = readStepikOptions({}, facade);
        let deniedRevision = -1;
        let generation = 0;
        let activeRun = null; // { generation, url, route, scope, step, attemptId, built, roots, hit, controller, ui, undos, captureClient, client, queriedKey }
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
                    generation,
                }, STEPIK_ORIGIN);
            } catch (_) {}
        }

        function pingProbe() {
            try {
                win.postMessage({ type: PING_EVENT, v: PROTOCOL_VERSION }, STEPIK_ORIGIN);
            } catch (_) {}
        }

        function teardownActiveRun(markStaleForRouteChange = false) {
            generation += 1;
            const run = activeRun;
            activeRun = null;
            joiner.reset();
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
            sendProbeControl();
        }

        function ensureMutationObserver() {
            if (mutationObserver || disposed || (!opts.observeAllowed && !opts.screenshotAllowed)) return;
            if (!doc.body || typeof win.MutationObserver !== 'function') return;
            mutationObserver = new win.MutationObserver((records) => {
                if (disposed || (!opts.observeAllowed && !opts.screenshotAllowed)) return;
                const meaningful = records.some((r) => {
                    const target = r.target.nodeType === 1 ? r.target : r.target.parentElement;
                    if (target?.closest?.(OWN_HOST_SELECTOR)) return false;
                    const changed = [...r.addedNodes, ...r.removedNodes].filter(
                        (n) => !(n.nodeType === 1 && n.matches?.(OWN_HOST_SELECTOR)),
                    );
                    if (r.type === 'childList' && changed.length === 0) return false;
                    return true;
                });
                if (meaningful) scheduleEvaluate(100);
            });
            mutationObserver.observe(doc.body, {
                childList: true,
                subtree: true,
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

        function onWindowMessage(event) {
            if (disposed) return;
            if (event.source !== win || event.origin !== STEPIK_ORIGIN) return;
            const data = event.data;
            if (!data || typeof data !== 'object' || data.v !== PROTOCOL_VERSION) return;

            if (data.type === READY_EVENT) {
                sendProbeControl();
                return;
            }

            if (!opts.observeAllowed) return;
            if (isRateLimitedMainMessage()) return;

            if (data.type === ROUTE_EVENT) {
                // Always re-read location in isolation — never trust MAIN payload for URL!
                const nextRoute = parser.parseRoute(win.location.href);
                if (!nextRoute || (activeRun && activeRun.url !== win.location.href)) {
                    teardownActiveRun(true);
                }
                scheduleEvaluate(60);
                return;
            }

            if (data.type !== API_EVENT) return;
            const resource = data.resource;
            const method = data.method;
            const items = data.items;
            if (!Array.isArray(items) || items.length === 0) return;

            if (resource === 'submissions') {
                if (!opts.collectAllowed) return;
                void handleSubmissionsEvent(method, items);
                return;
            }

            if (['lessons', 'units', 'sections', 'steps', 'attempts'].includes(resource)) {
                const changed = store.ingest(resource, items);
                if (changed) scheduleEvaluate(40);
            }
        }

        async function handleSubmissionsEvent(method, submissions) {
            if (disposed || !opts.collectAllowed) return;
            const run = activeRun;
            if (!run || !run.built?.ok || !run.scope || !run.client) return;
            if (win.location.href !== run.url || run.controller.signal.aborted) {
                teardownActiveRun();
                return;
            }
            // Verify DOM still agrees with current eligible block before accepting submission!
            const domCheck = parser.verifyDomMatchesDataset(
                run.built.blockName,
                run.roots.controlsEl,
                run.dataset,
            );
            if (!domCheck.ok) return;

            const emitted = await joiner.processSubmissions({
                method,
                submissions,
                activeRun: run,
            });
            if (!emitted.length || run !== activeRun || run.controller.signal.aborted) return;
            if (win.location.href !== run.url) {
                teardownActiveRun();
                return;
            }
            run.client
                .send('attempts', parser.batch(run.scope, emitted), { signal: run.controller.signal })
                .catch(() => {});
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
                            run !== activeRun ||
                            run.controller.signal.aborted ||
                            win.location.href !== run.url ||
                            !parser.parseRoute(win.location.href)
                        ) {
                            teardownActiveRun();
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
                        let union = computeUnionRect(
                            freshRoots.promptEl.getBoundingClientRect(),
                            freshRoots.attemptEl.getBoundingClientRect(),
                        );
                        if (!union || union.width < 16 || union.height < 16) {
                            return { ok: false, reason: 'not_visible', message: 'Вопрос вне видимой области' };
                        }
                        if (union.height > vh * MAX_CAPTURE_HEIGHT_RATIO) {
                            return { ok: false, reason: 'target_too_tall', message: 'Блок вопроса слишком высокий для безопасного снимка' };
                        }
                        if (union.top < stickyTop + 8 || union.bottom > vh - 12) {
                            const topMargin = Math.max(stickyTop + 12, Math.min(96, Math.round(vh * 0.16)));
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
                                run !== activeRun ||
                                run.controller.signal.aborted ||
                                win.location.href !== run.url
                            ) {
                                teardownActiveRun();
                                return { ok: false, reason: 'url_changed', message: 'Адрес страницы изменился' };
                            }
                            union = computeUnionRect(
                                freshRoots.promptEl.getBoundingClientRect(),
                                freshRoots.attemptEl.getBoundingClientRect(),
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
                            teardownActiveRun();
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
                            teardownActiveRun();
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
                            win.scrollTo({ top: nextY, behavior: 'smooth' });
                        } catch (_) {
                            try { win.scrollTo(0, nextY); } catch (__) {}
                        }
                        return true;
                    },
                    onApplyAnswer: async ({ answer }) => {
                        if (
                            disposed ||
                            run !== activeRun ||
                            run.controller.signal.aborted ||
                            win.location.href !== run.url
                        ) {
                            return false;
                        }
                        const hit = run.hit;
                        const a = hit?.answers?.[0];
                        if (!hit || !a || a.answerKey !== answer?.answerKey) return false;
                        const freshRoots = parser.findStepRoots(doc);
                        if (!freshRoots || parser.hasExcludedDomMarkers(freshRoots.rootEl, freshRoots.controlsEl)) {
                            return false;
                        }
                        const domCheck = parser.verifyDomMatchesDataset(
                            run.built.blockName,
                            freshRoots.controlsEl,
                            run.dataset,
                        );
                        if (!domCheck.ok) return false;
                        const started = Date.now();
                        const result = await applier.applyStepikAnswer({
                            built: run.built,
                            controlsEl: freshRoots.controlsEl,
                            response: a.response,
                            signal: run.controller.signal,
                            isRunAlive: () =>
                                !disposed &&
                                run === activeRun &&
                                !run.controller.signal.aborted &&
                                win.location.href === run.url,
                        });
                        if (run !== activeRun || run.controller.signal.aborted) return false;
                        const undoToken = result.undo ? parser.uuid() : '';
                        if (result.undo) run.undos.set(undoToken, result.undo);
                        if (opts.collectAllowed && run.client) {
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
                                : (result.status === 'partial'
                                    ? `Вставлено ${result.applied} из ${result.total}`
                                    : 'Проверьте поля и введите ответ вручную'),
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
                if (opts.displayMode === 'sidebar') openSidebar(run.ui);
                if (opts.screenshotAllowed) ensureCaptureClient(run);

                run.keydownHandler = (e) => {
                    if (
                        e.repeat ||
                        e.isComposing ||
                        e.defaultPrevented ||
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
                        run.ui.setHidden(nextHidden);
                        if (!nextHidden && opts.displayMode === 'sidebar') openSidebar(run.ui);
                    }
                };
                doc.addEventListener('keydown', run.keydownHandler, true);
            }

            const hit = run.hit;
            const qId = run.built ? run.built.ref : 'stepik_local';
            const qKey = run.built ? run.built.question.questionKey : '';
            const promptText = run.built
                ? run.built.question.segments.join(' · ')
                : (run.localPrompt || 'Stepik');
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
                return;
            }
            const staleOwnerPath = staleRouteRoots.get(roots.rootEl);
            if (staleOwnerPath && staleOwnerPath !== route.canonicalPath) {
                return;
            }
            if (activeRun && activeRun.url === url && activeRun.screenshotOnly === true) {
                activeRun.roots = roots;
                return;
            }
            const promptRes = parser.extractPromptSegments(roots.promptEl);
            teardownActiveRun();
            const controller = new AbortController();
            const run = {
                generation,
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
                if (activeRun) teardownActiveRun();
                return;
            }
            if (!doc.documentElement || !doc.body) return;
            ensureMutationObserver();

            const url = win.location.href;
            const route = parser.parseRoute(url);
            if (!route) {
                if (activeRun) teardownActiveRun();
                return;
            }

            const roots = parser.findStepRoots(doc);
            if (!roots) {
                if (activeRun) teardownActiveRun();
                return;
            }
            if (parser.hasExcludedDomMarkers(roots.rootEl, roots.controlsEl)) {
                if (activeRun) teardownActiveRun();
                return;
            }

            if (!opts.observeAllowed) {
                maybeMountScreenshotOnlyFallback(url, route, roots);
                return;
            }

            const scopeRes = parser.resolveScope(route, store);
            if (!scopeRes.ready) {
                if (scopeRes.suspended || scopeRes.excluded) {
                    if (activeRun) teardownActiveRun();
                    return;
                }
                maybeMountScreenshotOnlyFallback(url, route, roots);
                return;
            }

            const stepRes = parser.resolveCurrentStep(route, store);
            if (!stepRes.ready) {
                if (stepRes.suspended) {
                    if (activeRun) teardownActiveRun();
                    return;
                }
                maybeMountScreenshotOnlyFallback(url, route, roots);
                return;
            }
            const step = stepRes.step;
            if (!parser.SUPPORTED_BLOCKS.has(step.blockName) || step.hasReview || step.isExam) {
                if (activeRun) teardownActiveRun();
                return;
            }

            const attempt = parser.resolveActiveAttempt(step.id, store);
            if (!attempt) {
                maybeMountScreenshotOnlyFallback(url, route, roots);
                return;
            }

            const domCheck = parser.verifyDomMatchesDataset(step.blockName, roots.controlsEl, attempt.dataset);
            if (!domCheck.ok) {
                if (activeRun) teardownActiveRun();
                return;
            }

            const promptRes = parser.extractPromptSegments(roots.promptEl);
            if (!promptRes.ok) {
                if (activeRun) teardownActiveRun();
                return;
            }

            const built = await parser.buildStepikQuestion({
                step,
                dataset: attempt.dataset,
                segments: promptRes.segments,
            });
            if (disposed || win.location.href !== url) return;
            if (!built.ok) {
                if (activeRun) teardownActiveRun();
                return;
            }

            // If the exact same run (URL, scope, step, attempt, questionKey) is already active, keep it!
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

            // Start fresh run
            teardownActiveRun();
            const controller = new AbortController();
            const signal = controller.signal;
            const run = {
                generation,
                url,
                route,
                scope: scopeRes.scope,
                step,
                attemptId: attempt.id,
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
                onAuthError: () => {
                    if (signal.aborted || run !== activeRun) return;
                    deniedRevision = opts.connectionRevision;
                    mountOrUpdateUi(run, 'auth-required');
                },
            });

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

        function applySettings(raw) {
            const prevObserve = opts.observeAllowed;
            const prevRev = opts.connectionRevision;
            const prevDisplay = opts.displayMode;
            const prevTheme = opts.theme;
            const prevScreenshot = opts.screenshotAllowed;
            opts = readStepikOptions(raw, facade);

            if (opts.connectionRevision !== prevRev) {
                deniedRevision = -1;
                if (storage && typeof storage.remove === 'function') {
                    try {
                        Promise.resolve(storage.remove('moodush.v3.sent_fingerprints')).catch(() => {});
                    } catch (_) {}
                }
            }

            if (!opts.observeAllowed && !opts.screenshotAllowed) {
                stopMutationObserver();
                teardownActiveRun();
                store.clear();
                return;
            }

            sendProbeControl();
            if (!opts.observeAllowed) {
                store.clear();
            }
            ensureMutationObserver();

            if (
                activeRun &&
                (prevDisplay !== opts.displayMode ||
                    prevTheme !== opts.theme ||
                    prevScreenshot !== opts.screenshotAllowed ||
                    prevRev !== opts.connectionRevision)
            ) {
                teardownActiveRun();
            }
            if (!prevObserve || !activeRun) {
                scheduleEvaluate(30);
            }
        }

        function onStorageChanged(changes, area) {
            if (area === 'local' && changes?.[key]) {
                applySettings(changes[key].newValue || {});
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
                    activeRun.ui.setHidden(false);
                    if (opts.displayMode === 'sidebar') openSidebar(activeRun.ui);
                }
                reply({ ok: canShow });
                return;
            }
            if (message?.type === 'SETTINGS_UPDATED') {
                readStorageKey(storage, key)
                    .then((res) => applySettings(res?.[key] || {}))
                    .then(
                        () => reply({ ok: true }),
                        () => reply({ ok: false }),
                    );
                return true;
            }
        }

        function onPopState() {
            if (activeRun && win.location.href !== activeRun.url) {
                teardownActiveRun(true);
            }
            scheduleEvaluate(50);
        }

        function onPageShow() {
            if (opts.observeAllowed) {
                sendProbeControl();
                scheduleEvaluate(50);
            }
        }

        function onPageHide() {
            teardownActiveRun();
        }

        function onDomReady() {
            if (opts.observeAllowed) {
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
            teardownActiveRun();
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
            const payload = await readStorageKey(storage, key);
            if (!disposed) applySettings(payload?.[key] || {});
        } catch (_) {
            // Remain safely dormant until a settings update succeeds.
        }

        return {
            dispose,
            getActiveRun: () => activeRun,
            getStore: () => store,
            evaluateNow: () => evaluateCurrentPage(),
        };
    }

    const api = {
        start,
        readStepikOptions,
        computeUnionRect,
    };

    if (common) {
        module.exports = api;
    } else if (!root.MoodushStepikContent) {
        root.MoodushStepikContent = api;
        api.ready = start();
    }
})(globalThis);
