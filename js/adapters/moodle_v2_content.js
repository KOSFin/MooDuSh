(function (root) {
    'use strict';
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
            }
        }
        function dispose() {
            disposed = true;
            chrome.storage.onChanged?.removeListener(changed);
            chrome.runtime?.onMessage?.removeListener(onMessage);
            win.removeEventListener('pagehide', dispose);
            session?.abort();
        }
        function changed(changes, area) {
            if (area === 'local' && changes[key])
                return restart(changes[key].newValue || {}).catch(() => {
                    // A failed storage read must leave the settings subscription alive.
                });
        }
        async function restart(raw) {
            session?.abort();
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
            const collect = sync
                ? stage === 'review' && opts.collectEnabled === true
                : opts.collectEnabled !== false;
            const shouldParse =
                opts.connected && (collect || (!sync && gate.owner(stage, doc, opts) === 'moodush'));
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
                running = false,
                dirty = false;
            const questions = new Map(),
                hits = new Map(),
                queried = new Map(),
                reported = new Set(),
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
                    ui.setHidden(!ui.isHidden());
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
                if (collect)
                    send('apply_events', [parser.applyEvent(q, hit, result, Date.now() - start)]).catch(
                        () => {},
                    );
                return {
                    ok: !!result.undo,
                    appliedCount: result.applied,
                    totalCount: result.total,
                    undoToken,
                    message: result.undo ? 'Вставлено' : 'Проверьте поля и введите ответ вручную',
                };
            }
            async function onScreenshotQuestion(question) {
                const id = question?.questionId ?? question?.id ?? question?.question?.id;
                const target = questions.get(id);
                const api = root.MoodushScreenshot;
                if (
                    opts.screenshotButtonEnabled &&
                    !signal.aborted &&
                    target?.node.isConnected &&
                    (!question.questionKey || question.questionKey === target.question.questionKey)
                ) {
                    if (typeof api?.captureQuestionElement === 'function')
                        return api.captureQuestionElement(target.node);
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
                        displayMode: opts.displayMode,
                        inlineOnly: opts.displayMode === 'popover',
                        screenshotButtonEnabled: opts.screenshotButtonEnabled,
                        onScreenshotQuestion,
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
                    doc.addEventListener('keydown', onKey, true);
                }
                ui.setQuestions(
                    [...questions.values()].map((q) => {
                        const hit = hits.get(q.ref);
                        const manual = ['ddwtos', 'ordering'].includes(q.question.qtype);
                        return {
                            id: q.ref,
                            questionKey: q.question.questionKey,
                            prompt: q.question.segments.join(' · '),
                            answers: (hit?.answers || []).map((a) => ({
                                ...a,
                                id: a.answerKey,
                                text: show(a.response),
                                source: 'verified',
                                count: a.verified,
                                note: manual ? 'Введите вручную' : '',
                            })),
                        };
                    }),
                );
                ui.setState(hits.size ? 'ready' : 'empty');
                if (opts.displayMode === 'popover')
                    for (const q of questions.values()) ui.mountInlineTrigger(q.node, q.ref);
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
                    unknown = [];
                for (const q of parsed) {
                    if (q.unknown) {
                        const id = q.unknown.ref + q.unknown.structureHash;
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
                    if (stage === 'attempt' && queried.get(q.ref) !== id) {
                        hits.delete(q.ref);
                        queries.push(parser.queryItem(q, uiOwner ? 'stick' : 'shadow'));
                        queried.delete(q.ref);
                    }
                    if (collect) {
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
                attributeFilter: ['class', 'checked', 'disabled', 'selected', 'value'],
                characterData: true,
            });
            if (stage === 'attempt')
                for (const event of ['change', 'input']) doc.addEventListener(event, edited, true);
            signal.addEventListener(
                'abort',
                () => {
                    clearTimeout(timer);
                    observer.disconnect();
                    client.dispose();
                    if (activeUI?.ui === ui) activeUI = undefined;
                    ui?.destroy();
                    undos.clear();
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
        root.MoodushMoodleV2Content = api;
        api.ready = start();
    }
})(globalThis);
