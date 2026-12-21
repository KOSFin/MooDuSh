(function (root) {
    'use strict';
    const runtime = typeof module !== 'undefined' ? require('../core/lms_runtime.js') : root.MoodushLmsRuntime;

    const common = typeof module !== 'undefined';
    const parser = common ? require('./moodle_v2_parser.js') : root.MoodushMoodleV2Parser;
    const gate = common ? require('./moodle_legacy_gate.js') : root.MoodushMoodleLegacyGate;
    const transport = common ? require('../core/lms_v3_client.js') : root.MoodushLmsV3Client;
    const DRAFTS = 'moodush.v3.moodle.drafts';
    const host = '[data-moodush-host],[data-moodush-inline-host]';
    const sameAttempt = (a, b) => a.origin === b.origin && a.prefix === b.prefix && a.id === b.id;
    const recent = (items) =>
        Array.isArray(items) ? items.filter((d) => d?.time > Date.now() - 86400000).slice(-50) : [];
    function show(value) {
        if (value === null) return '';
        if (Array.isArray(value)) return value.map(show).join(' → ');
        if (typeof value === 'object')
            return Object.entries(value)
                .map(([k, v]) => k + ': ' + show(v))
                .join('\n');
        return value;
    }
    async function start(deps = {}) {
        const doc = deps.document || root.document,
            win = doc.defaultView;
        const telemetry = deps.telemetry || root.ParamExtTelemetry;
        if (telemetry && typeof telemetry.installGlobalHandlers === 'function') {
            telemetry.installGlobalHandlers('moodle-content');
        }
        const chrome = deps.chrome || root.chrome,
            storage = chrome.storage.local;
        const facade = deps.facade || root.MoodushSettingsFacade;
        const key = facade?.STORAGE_KEY || 'paramExtPlatformSettingsV2';
        const claim = gate.createGate(deps.loadLegacy);
        let session,
            disposed = false,
            deniedRevision,
            enabled = false,
            legacyActive = false,
            activeUI;
        function openSidebar(ui) {
            if (typeof ui.setOpen === 'function') ui.setOpen(true);
            else ui.openPanel();
        }
        function onMessage(message, _sender, reply) {
            // Item 130 content_logic answers these messages itself on legacy pages.
            if (legacyActive || typeof reply !== 'function') return;
            const canShow = enabled && !!activeUI;
            if (message?.type === 'MOODUSH_PING_TAB') {
                reply({
                    ok: true,
                    platform: 'moodle',
                    host: win.location.host,
                    enabled,
                    canShow,
                    hidden: canShow && activeUI.ui.isHidden(),
                });
            } else if (message?.type === 'MOODUSH_SHOW_STICK') {
                if (canShow) {
                    activeUI.ui.setHidden(false);
                    if (activeUI.mode === 'sidebar') openSidebar(activeUI.ui);
                }
                reply({ ok: canShow });
            } else if (message?.type === 'SETTINGS_UPDATED') {
                Promise.resolve(storage.get(key))
                    .then((res) => restart(res?.[key] || {}))
                    .then(
                        () => reply({ ok: true }),
                        () => reply({ ok: false }),
                    );
                return true;
            }
        }
        function dispose() {
            disposed = true;
            chrome.storage.onChanged?.removeListener(changed);
            chrome.runtime?.onMessage?.removeListener(onMessage);
            win.removeEventListener('pagehide', dispose);
            session?.abort();
            runtime?.documents.delete(doc);
        }
        function changed(changes, area) {
            if (area === 'local' && changes[key])
                return restart(changes[key].newValue || {}).catch(() => {
                    // A failed storage read must leave the settings subscription alive.
                });
        }
        async function restart(raw) {
            session?.abort();
            runtime?.documents.delete(doc);
            if (disposed) return;
            const controller = (session = new AbortController()),
                signal = controller.signal;
            const opts = gate.publicOptions(raw, facade);
            const revision = raw?.meta?.connectionRevision || 0;
            if (deniedRevision === revision) opts.connected = false;
            enabled = opts.enabled;
            if (!enabled) return;
            const url = doc.URL,
                stage = parser.matchPage(url, doc);
            if (!stage) return;
            const ctx = parser.context(url);
            const sync = opts.providerMode === 'syncshare';
            // SyncShare-only opt-in permits local drafts on attempts. The worker
            // accepts only review observations in that mode.
            const collect = sync ? opts.collectEnabled === true : opts.collectEnabled !== false;
            const shouldParse =
                opts.connected && (collect || (!sync && gate.owner(stage, doc, opts) === 'moodush'));
            if (shouldParse && !sync) await runtime?.configure(doc, 'moodle', signal);
            if (signal.aborted || doc.URL !== url) return;
            const initial = shouldParse ? await parser.parseQuestions(doc) : [];
            if (signal.aborted || doc.URL !== url) return;
            const owner = await claim(stage, doc, opts, signal);
            if (owner === 'legacy') legacyActive = true;
            const uiOwner = owner === 'moodush' && stage === 'attempt';
            if (signal.aborted || !opts.connected || (!collect && !uiOwner)) return;
            const readDrafts = async () => recent((await storage.get(DRAFTS))[DRAFTS]);
            let drafts = collect ? await readDrafts() : [];
            const scope = parser.extractScope(url, doc, drafts);
            if (!scope || signal.aborted) return;
            const draft = drafts.find((d) => sameAttempt(d, ctx));
            // Even a direct review without a preceding attempt needs a stable pseudonym
            // across reloads. Bind local dedup to the current connection generation.
            const salt = draft?.salt || parser.uuid();
            if (collect && stage === 'review' && !draft) {
                drafts = [...drafts, { ...ctx, ...scope, salt, time: Date.now() }].slice(-50);
                await storage.set({ [DRAFTS]: drafts });
            }
            const ref = await parser.attemptRef(ctx, [salt, revision, scope]);
            if (signal.aborted) return;
            const client = (deps.createClient || transport.createClient)({
                storage,
                onAuthError: () => {
                    if (signal.aborted) return;
                    deniedRevision = revision;
                    controller.abort();
                },
            });
            let ui,
                observer,
                timer,
                urlChangeAbortTimer,
                captureClient = null,
                running = false,
                dirty = false;
            const questions = new Map(),
                hits = new Map(),
                queried = new Map(),
                reported = new Set(),
                quarantined = new Set(),
                undos = new Map();
            const check = () => {
                if (doc.URL !== url) controller.abort();
                signal.throwIfAborted();
            };
            const send = async (op, items) => {
                check();
                return items.length
                    ? client.send(op, parser.batch(scope, items), { signal })
                    : Promise.resolve([]);
            };
            function onKey(e) {
                if (
                    e.repeat ||
                    e.isComposing ||
                    e.defaultPrevented ||
                    (e.composedPath?.() || [e.target]).some((node) =>
                        node.matches?.(
                            'input,textarea,select,[contenteditable]:not([contenteditable="false"])',
                        ),
                    )
                )
                    return;
                const matches =
                    facade?.hotkeyMatches?.(e, opts.hotkey) ??
                    (e.altKey && e.code === 'KeyS' && !e.ctrlKey && !e.metaKey && !e.shiftKey);
                if (matches) {
                    e.preventDefault();
                    const nextHidden = !ui.isHidden();
                    ui.setHidden(nextHidden);
                    if (!nextHidden && opts.displayMode === 'sidebar') openSidebar(ui);
                }
            }
            async function apply({ questionId, answer }) {
                check();
                const q = questions.get(questionId),
                    hit = hits.get(questionId);
                if (
                    !q ||
                    !hit ||
                    parser.matchPage(doc.URL, doc) !== 'attempt' ||
                    parser.canonical(parser.extractScope(doc.URL, doc)) !== parser.canonical(scope)
                )
                    return false;
                if (hit.answers[0].answerKey !== answer.answerKey) return false;
                const fresh = await parser.parseQuestion(q.node);
                check();
                if (fresh?.question?.questionKey !== q.question.questionKey) return false;
                const start = Date.now();
                const result = await parser.applyMoodleAnswer(q, hit.answers[0].response, { signal });
                check();
                const undoToken = result.undo ? parser.uuid() : '';
                if (result.undo) undos.set(undoToken, result.undo);
                if (collect && result.reason !== 'manual_only')
                    send('apply_events', [parser.applyEvent(q, hit, result, Date.now() - start)]).catch(
                        () => {},
                    );
                return {
                    ok: !!result.undo,
                    manualOnly: result.reason === 'manual_only',
                    appliedCount: result.applied,
                    totalCount: result.total,
                    undoToken,
                    message: result.undo
                        ? 'Вставлено'
                        : (result.reason === 'manual_only'
                            ? 'Введите ответ вручную'
                            : 'Проверьте поля и введите ответ вручную'),
                };
            }
            const isSupportedMoodleQuizPath = () => {
                try {
                    const pathname = String(win?.location?.pathname || new URL(doc.URL).pathname || '');
                    return /\/mod\/quiz\/(?:attempt|review)\.php$/i.test(pathname);
                } catch {
                    return false;
                }
            };
            function onPopState() {
                if (!isSupportedMoodleQuizPath() || doc.URL !== url) {
                    controller.abort();
                }
            }
            function scheduleDeferredUrlAbort() {
                clearTimeout(urlChangeAbortTimer);
                urlChangeAbortTimer = setTimeout(() => {
                    urlChangeAbortTimer = null;
                    if (!signal.aborted) controller.abort();
                }, 250);
            }
            function ensureMoodleCaptureClient() {
                if (captureClient) {
                    captureClient.connect();
                    return captureClient;
                }
                const api = root.MoodushScreenshot;
                if (
                    !api ||
                    typeof api.createCapturePortClient !== 'function' ||
                    !chrome?.runtime ||
                    typeof chrome.runtime.connect !== 'function'
                ) {
                    return null;
                }
                captureClient = api.createCapturePortClient({
                    document: doc,
                    window: win,
                    chrome,
                    platform: 'moodle',
                    frameSyncId: 'moodle-top',
                    rpcHandlers: {
                        async PREPARE_LOCAL_TARGET(payload) {
                            if (signal.aborted || !isSupportedMoodleQuizPath() || doc.URL !== url) {
                                scheduleDeferredUrlAbort();
                                return {
                                    ok: false,
                                    reason: doc.URL !== url ? 'url_changed' : 'unsupported_url',
                                    message: doc.URL !== url ? 'Адрес страницы изменился' : 'Скриншот доступен только на странице теста',
                                };
                            }
                            const ref = payload?.questionRef || {};
                            const target =
                                (ref.id ? questions.get(ref.id) : null) ||
                                [...questions.values()].find(
                                    (q) => ref.questionKey && q.question.questionKey === ref.questionKey,
                                );
                            if (!target?.node?.isConnected || typeof target.node.getBoundingClientRect !== 'function') {
                                return { ok: false, reason: 'missing_target', message: 'Вопрос не найден на экране' };
                            }
                            const stickyTop =
                                typeof api.measureStickyHeaderHeight === 'function'
                                    ? api.measureStickyHeaderHeight(doc, win)
                                    : 0;
                            const vh = Math.max(200, Number(win.innerHeight) || 768);
                            let r = target.node.getBoundingClientRect();
                            if (r.top < stickyTop + 8 || r.bottom > vh - 12) {
                                const topMargin = Math.max(stickyTop + 12, Math.min(96, Math.round(vh * 0.16)));
                                const curY = Number(win.scrollY ?? win.pageYOffset ?? doc.documentElement?.scrollTop ?? 0) || 0;
                                const nextY = Math.max(0, Math.round(curY + r.top - topMargin));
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
                                if (signal.aborted || !isSupportedMoodleQuizPath() || doc.URL !== url) {
                                    scheduleDeferredUrlAbort();
                                    return { ok: false, reason: 'url_changed', message: 'Адрес страницы изменился' };
                                }
                                r = target.node.getBoundingClientRect();
                            }
                            if (signal.aborted || !isSupportedMoodleQuizPath() || doc.URL !== url) {
                                scheduleDeferredUrlAbort();
                                return { ok: false, reason: 'url_changed', message: 'Адрес страницы изменился' };
                            }
                            return {
                                ok: true,
                                rect: {
                                    left: Number(r.left || 0),
                                    top: Number(r.top || 0),
                                    width: Math.max(0, Number(r.width || 0)),
                                    height: Math.max(0, Number(r.height || 0)),
                                },
                                stickyTop,
                                viewport: {
                                    width: Math.max(1, Number(win.innerWidth) || 1280),
                                    height: Math.max(1, Number(win.innerHeight) || 800),
                                },
                                dpr: Number(win.devicePixelRatio) > 0 ? Number(win.devicePixelRatio) : 1,
                            };
                        },
                    },
                });
                return captureClient;
            }
            async function onScreenshotQuestion(question) {
                if (!isSupportedMoodleQuizPath() || doc.URL !== url) {
                    controller.abort();
                    return { ok: false, reason: 'unsupported_url', message: 'Скриншот доступен только на странице теста' };
                }
                const id = question?.questionId ?? question?.id ?? question?.question?.id;
                const target = questions.get(id);
                const api = root.MoodushScreenshot;
                if (
                    opts.screenshotButtonEnabled === true &&
                    !signal.aborted &&
                    target?.node.isConnected &&
                    (!question.questionKey || question.questionKey === target.question.questionKey)
                ) {
                    if (typeof api?.captureQuestionElement === 'function')
                        return api.captureQuestionElement(target.node);
                    const portClient = ensureMoodleCaptureClient();
                    if (portClient) {
                        if (question?.isTrusted !== true) {
                            return {
                                ok: false,
                                reason: 'untrusted_event',
                                message: 'Скриншот доступен только по клику пользователя',
                            };
                        }
                        const res = await portClient.captureQuestionViaPort({
                            isTrusted: true,
                            target: {
                                mode: 'local',
                                questionRef: {
                                    id,
                                    questionKey: target.question.questionKey,
                                },
                            },
                        });
                        if (
                            res?.reason === 'url_changed' ||
                            res?.reason === 'unsupported_url' ||
                            !isSupportedMoodleQuizPath() ||
                            doc.URL !== url
                        ) {
                            controller.abort();
                        }
                        return res;
                    }
                    if (typeof api?.captureQuestionScreenshot === 'function')
                        return api.captureQuestionScreenshot({ targetElement: target.node });
                }
                return { ok: false, reason: 'unavailable' };
            }
            function render() {
                if (!uiOwner) return;
                if (!ui) {
                    const factory = deps.createUI || root.MoodushStickUI.createMoodushStickUI;
                    ui = factory({
                        document: doc,
                        theme: raw?.ui?.theme || 'auto',
                        displayMode: opts.displayMode,
                        inlineOnly: false,
                        screenshotButtonEnabled: opts.screenshotButtonEnabled === true,
                        onScreenshotQuestion,
                        onScrollToQuestion: (qRaw, meta) => {
                            const target = questions.get(meta?.questionId || qRaw?.id);
                            if (!target?.node?.isConnected) return false;
                            const r = target.node.getBoundingClientRect();
                            const curY = Number(win.scrollY ?? win.pageYOffset ?? doc.documentElement?.scrollTop ?? 0) || 0;
                            const nextY = Math.max(0, Math.round(curY + r.top - 96));
                            try {
                                win.scrollTo({ top: nextY, behavior: 'smooth' });
                            } catch (_) {
                                try { win.scrollTo(0, nextY); } catch (__) {}
                            }
                            return true;
                        },
                        hotkeyHint: opts.hotkey,
                        onApplyAnswer: apply,
                        onUndo: ({ undoToken }) => {
                            const undo = undos.get(undoToken);
                            undos.delete(undoToken);
                            return !!undo?.();
                        },
                    });
                    activeUI = { ui, mode: opts.displayMode };
                    if (opts.displayMode === 'sidebar') openSidebar(ui);
                    if (opts.screenshotButtonEnabled === true) ensureMoodleCaptureClient();
                    doc.addEventListener('keydown', onKey, true);
                }
                ui.setQuestions(
                    [...questions.values()].map((q) => {
                        const hit = hits.get(q.ref);
                        const manual =
                            typeof parser.isQuestionManualOnly === 'function'
                                ? parser.isQuestionManualOnly(q)
                                : parser.manualOnly.includes(q.question.qtype);
                        const format = (response) => {
                            if (q.question.qtype === 'ddmatch')
                                return q.fields.map((f) => f.context + ' → ' + response[f.slot]).join(' · ');
                            if (q.question.qtype === 'wordselect') return response.join(', ');
                            return show(response);
                        };
                        return {
                            id: q.ref,
                            questionKey: q.question.questionKey,
                            manualOnly: manual,
                            canApplyEmpty: !manual,
                            prompt: q.question.segments.join(' · '),
                            answers: (hit?.answers || []).map((a) => ({
                                ...a,
                                id: a.answerKey,
                                text: (manual ? 'Введите вручную · ' : '') + format(a.response),
                                source: 'verified',
                                count: a.verified,
                                note: manual ? 'Введите вручную' : '',
                            })),
                        };
                    }),
                );
                ui.setState(hits.size ? 'ready' : 'empty');
                for (const q of questions.values()) {
                    const anchor =
                        q.node.querySelector('.qtext') ||
                        q.node.querySelector('.formulation') ||
                        q.node;
                    ui.mountInlineTrigger(anchor, q.ref);
                }
            }
            async function refresh(parsed) {
                check();
                if (
                    !parser.matchPage(url, doc) ||
                    parser.canonical(parser.extractScope(url, doc, drafts)) !== parser.canonical(scope)
                ) {
                    controller.abort();
                    return;
                }
                const previousRefs = [...questions.keys()];
                questions.clear();
                const queries = [],
                    attempts = [],
                    quarantine = [], unknown = [];
                for (const q of parsed) {
                    if (q.unknown) {
                        const id = q.unknown.ref + q.unknown.structureHash;
                        if (collect && !sync && stage === 'review' && raw?.onboarding?.privacyAccepted === true &&
                            raw.onboarding.allowTechnicalDataCollection === true && !quarantined.has(q.unknown.ref)) {
                            try {
                                const entry = parser.quarantineItem(q.unknown, ref);
                                if (entry) {
                                    quarantine.push(entry);
                                    quarantined.add(entry.ref);
                                }
                            } catch { /* Incomplete or unsafe diagnostics must never interrupt the UI. */ }
                        }
                        if (collect && !sync && !reported.has(id)) {
                            unknown.push({ ...q.unknown, eventId: parser.uuid() });
                            reported.add(id);
                        }
                        continue;
                    }
                    if (questions.has(q.ref)) {
                        controller.abort();
                        return;
                    }
                    questions.set(q.ref, q);
                    const id = q.ref + q.question.questionKey;
                    if (!sync && stage === 'attempt' && queried.get(q.ref) !== id) {
                        hits.delete(q.ref);
                        queries.push(parser.queryItem(q, uiOwner ? 'stick' : 'shadow'));
                        queried.delete(q.ref);
                    }
                    if (collect && (!sync || stage === 'review')) {
                        const item = await parser.attemptItem(q, stage, ref);
                        if (item) attempts.push(item);
                    }
                }
                for (const old of previousRefs)
                    if (!questions.has(old)) {
                        ui?.unmountInlineTrigger(old);
                        hits.delete(old);
                        queried.delete(old);
                    }
                if (collect && stage === 'attempt') {
                    drafts = await readDrafts();
                    check();
                    const slots = { ...drafts.find((d) => sameAttempt(d, ctx))?.slots };
                    for (const q of questions.values())
                        slots[q.ref] = { questionKey: q.question.questionKey, selected: q.selected };
                    const next = { ...ctx, ...scope, salt, time: Date.now(), slots };
                    drafts = [...drafts.filter((d) => !sameAttempt(d, ctx)), next].slice(-50);
                    await storage.set({ [DRAFTS]: drafts });
                }
                // Queue in exposure order, but let UI render without waiting for ingestion retries.
                const queryPromise = send('query', queries);
                send('attempts', attempts).catch(() => {});
                send('unknown_tasks', unknown).catch(() => {});
                if (quarantine.length && parser.matchPage(url, doc) === 'review')
                    send('quarantine', quarantine).catch(() => {});
                const [query] = await Promise.allSettled([queryPromise]);
                check();
                if (query.status === 'fulfilled') {
                    for (const hit of query.value) {
                        const q = questions.get(hit.ref),
                            a = hit.answers?.[0];
                        if (q && ['hit', 'miss', 'ambiguous'].includes(hit.status))
                            queried.set(q.ref, q.ref + q.question.questionKey);
                        if (
                            uiOwner &&
                            q &&
                            hit.status === 'hit' &&
                            ['exact', 'fingerprint'].includes(hit.matchSource) &&
                            (hit.matchSource !== 'exact' ||
                                hit.matchedQuestionKey === q.question.questionKey) &&
                            /^mq2_[a-f0-9]{64}$/.test(hit.matchedQuestionKey) &&
                            hit.answers?.length === 1 &&
                            a.verified > 0 &&
                            !a.conflicts &&
                            !a.incorrect &&
                            a.answerKey === (await parser.answerKey(q, a.response))
                        )
                            hits.set(hit.ref, hit);
                    }
                }
                check();
                render();
            }
            async function scan(initial) {
                if (running) {
                    dirty = true;
                    return;
                }
                running = true;
                try {
                    await refresh(initial || (await parser.parseQuestions(doc)));
                } catch {
                    if (!signal.aborted) controller.abort();
                } finally {
                    running = false;
                    if (dirty) {
                        dirty = false;
                        schedule();
                    }
                }
            }
            function schedule() {
                if (signal.aborted) return;
                clearTimeout(timer);
                timer = setTimeout(() => scan(), 150);
            }
            function edited(e) {
                if (e.target.closest?.('.que .formulation') && !e.target.closest(host)) schedule();
            }
            observer = new win.MutationObserver((records) => {
                if (
                    records.some((r) => {
                        const target = r.target.nodeType === 1 ? r.target : r.target.parentElement;
                        if (target?.closest(host)) return false;
                        const changed = [...r.addedNodes, ...r.removedNodes].filter(
                            (n) => !n.matches?.(host),
                        );
                        if (r.type === 'childList' && !changed.length) return false;
                        return (
                            target?.closest('.que,.breadcrumb,#page-navbar') ||
                            target === doc.body ||
                            changed.some((n) => n.matches?.('.que') || n.querySelector?.('.que'))
                        );
                    })
                )
                    schedule();
            });
            observer.observe(doc.body, {
                childList: true,
                subtree: true,
                attributes: true,
                attributeFilter: ['class', 'checked', 'aria-checked', 'disabled', 'selected', 'value'],
                characterData: true,
            });
            if (stage === 'attempt')
                for (const event of ['change', 'input']) doc.addEventListener(event, edited, true);
            win.addEventListener('popstate', onPopState);
            signal.addEventListener(
                'abort',
                () => {
                    clearTimeout(timer);
                    clearTimeout(urlChangeAbortTimer);
                    urlChangeAbortTimer = null;
                    observer.disconnect();
                    client.dispose();
                    captureClient?.disconnect();
                    captureClient = null;
                    if (activeUI?.ui === ui) activeUI = undefined;
                    ui?.destroy();
                    undos.clear();
                    win.removeEventListener('popstate', onPopState);
                    doc.removeEventListener('keydown', onKey, true);
                    for (const event of ['change', 'input']) doc.removeEventListener(event, edited, true);
                },
                { once: true },
            );
            await scan(initial);
        }
        win.addEventListener('pagehide', dispose);
        chrome.runtime?.onMessage?.addListener(onMessage);
        chrome.storage.onChanged?.addListener(changed);
        try {
            const raw = (await storage.get(key))[key];
            if (!session) await restart(raw || {});
        } catch {
            // Recover on the next settings update.
        }
        return { dispose };
    }
    const api = { start, applyMoodleAnswer: parser.applyMoodleAnswer };
    if (common) module.exports = api;
    else if (!root.MoodushMoodleV2Content) {
        if (root.ParamExtTelemetry && typeof root.ParamExtTelemetry.installGlobalHandlers === 'function') {
            root.ParamExtTelemetry.installGlobalHandlers('moodle-content');
        }
        root.MoodushMoodleV2Content = api;
        api.ready = start();
    }
})(globalThis);
