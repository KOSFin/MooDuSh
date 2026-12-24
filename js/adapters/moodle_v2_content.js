(function (root) {
    'use strict';
    const runtime = typeof module !== 'undefined' ? require('../core/lms_runtime.js') : root.MoodushLmsRuntime;

    const common = typeof module !== 'undefined';
    const parser = common ? require('./moodle_v2_parser.js') : root.MoodushMoodleV2Parser;
    const gate = common ? require('./moodle_legacy_gate.js') : root.MoodushMoodleLegacyGate;
    const transport = common ? require('../core/lms_v3_client.js') : root.MoodushLmsV3Client;
    const policy = common ? require('../core/moodle_auto_policy') : root.MoodushMoodleAutoPolicy;
    const submissions = common ? require('./moodle_v2_summary') : root.MoodushMoodleSubmissions;
    const count = n => Number.isSafeInteger(n) && n >= 0;
    async function readHit(q, hit) {
        const key = q.question.questionKey;
        const exact = hit.matchedQuestionKey === key;
        const valid = async row => row?.response != null &&
            row.answerKey === await parser.answerKey(q, row.response);
        const answers = hit.answers || [];
        if (!Array.isArray(answers) || hit.ref !== q.ref) return;
        const verified = answers[0];
        const clean = hit.status === 'hit' && answers.length === 1 &&
            (hit.matchSource === 'fingerprint' || (hit.matchSource === 'exact' && exact)) &&
            /^mq2_[a-f0-9]{64}$/.test(hit.matchedQuestionKey) && count(verified?.verified) &&
            verified.verified > 0 && !verified.incorrect && !verified.conflicts && await valid(verified);
        const stats = hit.selectionStats;
        const items = stats?.items || [];
        const negatives = hit.incorrectStats ?? [];
        const conflicts = hit.conflictStats ?? [];
        const base = clean ? { ...hit, selectionStats: null, incorrectStats: [], conflictStats: [] } : null;
        if ((!stats && !negatives.length && !conflicts.length) || !submissions.eligible(q) ||
            (!exact && hit.matchedQuestionKey) ||
            (hit.incorrectStats != null && hit.incorrectStatsQuestionKey !== key) ||
            (hit.conflictStats != null && hit.conflictStatsQuestionKey !== key) ||
            !Array.isArray(conflicts) || conflicts.length > 20 ||
            (stats && (stats.questionKey !== key || !count(stats.totalVotes) || !stats.totalVotes ||
                typeof stats.complete !== 'boolean')) ||
            !Array.isArray(items) || items.length > 20 || !Array.isArray(negatives) || negatives.length > 20)
            return base;
        if (!['exact', 'miss'].includes(hit.matchSource)) return base;
        const seen = new Set();
        for (const row of items) {
            if (!(await valid(row)) || !parser.validSelection(q, row.response) || seen.has(row.answerKey) ||
                ![row.votes, row.verified, row.incorrect, row.conflicts].every(count)) return base;
            seen.add(row.answerKey);
        }
        for (const row of negatives)
            if (!(await valid(row)) || !parser.validSelection(q, row.response) ||
                !count(row.incorrect) || !row.incorrect) return base;
        for (const row of conflicts)
            if (!(await valid(row)) || !parser.validSelection(q, row.response) ||
                !count(row.conflicts) || !row.conflicts) return base;
        const sum = items.reduce((n, r) => n + r.votes, 0);
        if (stats && (sum > stats.totalVotes || (stats.complete && sum !== stats.totalVotes))) return base;
        return { ...hit, answers: clean ? answers : [], incorrectStats: negatives,
            conflictStats: [...conflicts, ...items.filter(a => a.conflicts && !a.incorrect &&
                !conflicts.some(c => c.answerKey === a.answerKey))],
            blocked: hit.status === 'ambiguous' || (!clean && (answers.length || hit.status !== 'miss')),
            selectionStats: stats, matchedQuestionKey: key, matchSource: 'exact' };
    }
    function decide(hit, settings) {
        const stats = hit?.selectionStats;
        const candidates = [
            ...(hit?.answers || []).map(a => ({ ...a, data: a.response, status: 'correct' })),
            ...(stats?.items || []).map(a => ({ ...a, data: a.response, status: a.verified ? 'correct' : 'unknown' })),
            ...(hit?.conflictStats || []).map(a => ({ ...a, data: a.response, status: 'partial' })),
            ...(hit?.incorrectStats || []).map(a => ({ ...a, data: a.response, status: 'incorrect' })),
        ];
        return policy.decideMoodleAutoAnswer({
            source: 'moodush_v2', candidates, locked: hit?.blocked,
            autoAllowed: hit?.answers?.length === 1 && hit.autoAllowed === true &&
                hit.answers[0].verified >= 2 && hit.answers[0].incorrect === 0 && hit.answers[0].conflicts === 0,
            distributionComplete: stats?.complete, totalVotes: stats?.totalVotes,
        }, settings);
    }
    function manualVerifiedCandidate(hit, choice) {
        if (choice?.reason !== 'low_verified' || hit?.status !== 'hit' || hit.blocked ||
            !Array.isArray(hit.answers) || hit.answers.length !== 1 || hit.conflictStats?.length) return null;
        const [answer] = hit.answers;
        return answer?.verified >= 1 && !answer.incorrect && !answer.conflicts &&
            !hit.incorrectStats?.some(row => row.answerKey === answer.answerKey) ? answer : null;
    }
    const DRAFTS = 'moodush.v3.moodle.drafts';
    function isInsideStick(node) {
        const selector = node?.ownerDocument?.defaultView?.MoodushStickUI?.HOST_SELECTOR;
        return selector && node.closest?.(selector);
    }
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
    // Only known grade labels and punctuation may leave the page. A masked arbitrary
    // DOM string can still contain a student's name, email or the question itself.
    const SAFE_GRADE = /^(?:(?:балл(?:ов|ы)?|оценка|макс(?:имальный|\.?) балл|mark(?:ed|s)?)\s*:?\s*)?(?:(?:из|out of) )?[-+−]?\d+(?:[.,]\d+)?(?:\s*(?:из|out of|\/|of|з|ішінен|ден|дан|von|sur|de)\s*\d+(?:[.,]\d+)?)?$/iu;
    const loggedReviews = new WeakMap();
    async function logEmptyReview(doc, telemetry, reason, matchedQuestions = 0, drafts = []) {
        if (!telemetry?.push) return;
        const u = new URL(doc.URL);
        const path = u.pathname.match(/^(.*?)\/mod\/quiz\/review\.php$/);
        if (!path) return;
        const ctx = parser.context(u) || { origin: u.origin, prefix: path[1], stage: 'review' };
        const key = 'moodush.empty.' + await parser.digest([u.pathname, u.searchParams.get('attempt') || u.search, u.searchParams.get('page'), u.searchParams.get('showall')]);
        if (loggedReviews.get(doc) === key || doc.URL !== u.href) return;
        const win = doc.defaultView;
        try { if (win.sessionStorage.getItem(key)) return; } catch {}
        const own = parser.account(doc, ctx);
        const foreignReason = ['preview','userid','user','studentid','report','showallusers'].some(k =>
            u.searchParams.getAll(k).some(v => v !== '0')) ? 'url' : parser.foreignReason(doc, ctx, own);
        const { courseKeys, testKeys } = parser.scopeKeys(u, doc, ctx, drafts);
        const grade = doc.querySelector('.que .info .grade')?.textContent?.trim().replace(/\s+/gu, ' ') || '';
        const has = selector => !!doc.querySelector(selector);
        const sent = telemetry.push('review_collect_empty', {
            host: u.host, reason: foreignReason ? 'foreign_review' : reason,
            qCount: doc.querySelectorAll('.que').length, matchedQuestions, evidenceCount: 0,
            ownUidFound: !!own.uid, ownNameFound: !!own.name, foreignReason,
            hasCorrectClass: has('.que.correct'), hasIncorrectClass: has('.que.incorrect'),
            hasRightAnswer: has('.que .rightanswer'), hasGradeText: !!grade,
            gradePattern: SAFE_GRADE.test(grade) ? grade.slice(0, 48).replace(/\d/g, 'N') : '',
            courseKeysCount: courseKeys.size, testKeysCount: testKeys.size,
        }, 'moodle-content');
        if (sent === false) return;
        loggedReviews.set(doc, key);
        try { win.sessionStorage.setItem(key, '1'); } catch {}
    }
    async function start(deps = {}) {
        const doc = deps.document || root.document,
            win = doc.defaultView;
        const telemetry = deps.telemetry || root.ParamExtTelemetry;
        const chrome = deps.chrome || root.chrome,
            storage = chrome.storage.local;
        const facade = deps.facade || root.MoodushSettingsFacade;
        const key = facade?.STORAGE_KEY || 'paramExtPlatformSettingsV2';
        const claim = gate.createGate(deps.loadLegacy);
        let refreshPreferences, sessionKey, reloadId = 0, hidden = false;
        try { hidden = win.sessionStorage.getItem('moodush.moodle.hidden') === '1'; } catch {}
        function rememberHidden(value) {
            hidden = value;
            try { win.sessionStorage.setItem('moodush.moodle.hidden', value ? '1' : '0'); } catch {}
        }
        let session,
            disposed = false,
            deniedRevision,
            enabled = false,
            legacyActive = false,
            activeUI;
        let solvePagePaused = false, autoSolveMode = false, solveCommand = 0;
        const manualEdits = new WeakSet();
        const worker = async action => {
            const ctx = parser.context(doc.URL);
            if (ctx?.stage !== 'attempt') return null;
            try {
                return await chrome.runtime.sendMessage?.({ type: 'MOODUSH_MOODLE_AUTOSOLVE_STATE',
                    action, attemptId: ctx.origin + ctx.prefix + '/mod/quiz/attempt.php#' + ctx.id });
            } catch { return null; }
        };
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
                    ...(activeUI?.solving() ? { autoSolving: true } : {}),
                    hidden: canShow && activeUI.ui.isHidden(),
                });
            } else if (['START_AUTO_SOLVE', 'STOP_AUTO_SOLVE'].includes(message?.type)) {
                const start = message.type === 'START_AUTO_SOLVE';
                if (!start && !activeUI) {
                    solveCommand++;
                    void worker('stop');
                }
                const active = activeUI?.toggleSolve(start) || false;
                reply({ ok: !start || !!activeUI?.canSolve, autoSolving: active });
            } else if (message?.type === 'MOODUSH_SHOW_STICK') {
                if (canShow) {
                    rememberHidden(false);
                    activeUI.ui.setHidden(false);
                    if (activeUI.mode === 'sidebar') openSidebar(activeUI.ui);
                }
                reply({ ok: canShow });
            } else if (message?.type === 'SETTINGS_UPDATED') {
                reload()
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
            if (area !== 'local' || !(changes[key] || changes.moodushConsentV1)) return;
            const previousMode = changes[key]?.oldValue?.moodle?.mode;
            const nextMode = changes[key]?.newValue?.moodle?.mode;
            if (!legacyActive && previousMode === 'autoSolve' && nextMode && nextMode !== 'autoSolve') {
                autoSolveMode = false;
                solveCommand++;
                void worker('stop');
            }
            return reload().catch(() => {
                // A failed storage read must leave the settings subscription alive.
            });
        }
        async function reload() {
            const request = ++reloadId;
            const data = await storage.get([key, 'moodushConsentV1']);
            if (disposed || request !== reloadId) return;
            const raw = data[key] || {};
            const opts = gate.publicOptions(raw, facade, data.moodushConsentV1);
            const revision = raw?.meta?.connectionRevision || 0;
            if (deniedRevision === revision) opts.connected = false;
            const { hotkey, insertHotkey, displayMode, ...sessionOptions } = opts;
            const signature = JSON.stringify([doc.URL, revision, sessionOptions, raw.backend?.openedu]);
            if (sessionKey === signature && !session?.signal.aborted) {
                refreshPreferences?.(opts, raw.ui);
                return;
            }
            session?.abort();
            runtime?.documents.delete(doc);
            const controller = (session = new AbortController()), signal = controller.signal;
            sessionKey = signature;
            refreshPreferences = (next, themeSettings) => {
                const previousMode = opts.displayMode;
                Object.assign(opts, next);
                raw.ui = themeSettings;
                const ui = activeUI?.ui;
                if (!ui) return;
                ui.setTheme?.(raw.ui?.theme || 'auto');
                ui.setHotkeyHint?.(opts.hotkey);
                activeUI.mode = opts.displayMode;
                ui.setDisplayMode?.(opts.displayMode);
                if (!hidden && previousMode !== opts.displayMode && opts.displayMode === 'sidebar') openSidebar(ui);
            };
            enabled = opts.enabled;
            const wasAutoSolve = autoSolveMode;
            autoSolveMode = enabled && opts.mode === 'autoSolve';
            if (wasAutoSolve && !autoSolveMode && !legacyActive) {
                solveCommand++;
                void worker('stop');
            }
            if (!enabled) return;
            const url = doc.URL;
            const sync = opts.providerMode === 'syncshare';
            const collect = opts.collectEnabled;
            const shouldParse = opts.connected;
            if (shouldParse) await runtime?.configure(doc, 'moodle', signal);
            if (signal.aborted || doc.URL !== url) return;
            const ctx = parser.context(url);
            const stage = parser.matchPage(url, doc);
            const empty = (...args) => collect && shouldParse && !signal.aborted && doc.URL === url &&
                logEmptyReview(doc, telemetry, ...args).catch(() => {});
            if (stage) telemetry?.installGlobalHandlers?.('moodle-content');
            if (!stage && ctx?.stage === 'review' && shouldParse && collect && !parser.foreignReason(doc, ctx)) {
                const client = (deps.createClient || transport.createClient)({ storage });
                try { await submissions.processPage(doc, storage, revision, opts, 'review', client, signal); }
                finally { client.dispose(); }
            }
            if (!stage) return empty(ctx && !parser.nodes(doc).length ? 'no_questions' : 'match_page');
            const initial = shouldParse ? await parser.parseQuestions(doc) : [];
            if (signal.aborted || doc.URL !== url) return;
            const owner = await claim(stage, doc, opts, signal);
            if (owner === 'legacy') legacyActive = true;
            const uiOwner = owner === 'moodush' && stage === 'attempt';
            if (signal.aborted || !opts.connected || (!collect && !uiOwner)) return;
            const readDrafts = async () => {
                try { return recent((await storage.get(DRAFTS))[DRAFTS]); }
                catch { return []; }
            };
            let drafts = collect ? await readDrafts() : [];
            async function saveDrafts() {
                try { await storage.set({ [DRAFTS]: drafts }); }
                catch (error) {
                    if (/quota/i.test(String(error?.name) + error?.message)) {
                        drafts = drafts.slice(-10);
                        try { await storage.set({ [DRAFTS]: drafts }); } catch {}
                    }
                }
            }
            const scope = parser.extractScope(url, doc, drafts);
            if (signal.aborted) return;
            if (!scope) return empty('no_scope', initial.filter(q => q.question).length, drafts);
            const draft = drafts.find((d) => sameAttempt(d, ctx));
            // Even a direct review without a preceding attempt needs a stable pseudonym
            // across reloads. Bind local dedup to the current connection generation.
            const salt = draft?.salt || parser.uuid();
            if (collect && stage === 'review' && !draft) {
                drafts = [...drafts, { ...ctx, ...scope, salt, time: Date.now() }].slice(-50);
                await saveDrafts();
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
            let reviewCollected = false;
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
            const skipped = new Map(), attempted = new Set(), resolved = new Map();
            const writing = new WeakSet();
            // Native click() can generate trusted input/change events even from a script.
            function ownWrite(node, fn) {
                writing.add(node);
                try { return fn(); }
                finally { writing.delete(node); }
            }
            const uncovered = new Map();
            const timeoutReason = 'Истекло время ожидания ответа — выберите вручную';
            let solving = false, nextTimer, waitTimer, applying = false, record, showUncovered = false;
            let queryPending = uiOwner;
            const persist = () => {
                if (doc.URL === url && !signal.aborted) record?.(questions.values());
            };
            function pausePage() {
                solvePagePaused = true;
                win.clearTimeout(nextTimer);
            }
            function stop() {
                solveCommand++;
                solving = false;
                win.clearTimeout(nextTimer);
                win.clearTimeout(waitTimer);
                void worker('stop');
            }
            function waitForAnswers() {
                win.clearTimeout(waitTimer);
                waitTimer = win.setTimeout(() => {
                    if (!solving || !queryPending || signal.aborted) return;
                    pausePage();
                    showUncovered = true;
                    for (const q of questions.values())
                        if (parser.selectedOf(q) == null) skipped.set(q.ref, timeoutReason);
                    render();
                }, 12000);
            }
            async function advance() {
                check();
                const command = solveCommand;
                const parsed = await parser.parseQuestions(doc);
                check();
                if (!solving || solvePagePaused || command !== solveCommand) return;
                if (!parsed.length || parsed.length !== questions.size || parsed.some(q =>
                    !q.question || q.question.questionKey !== questions.get(q.ref)?.question.questionKey ||
                    q.selected == null || parser.canonical(q.selected) !== resolved.get(q.ref))) return pausePage();
                if (!parser.matchPage(doc.URL, doc) ||
                    parser.canonical(parser.extractScope(doc.URL, doc)) !== parser.canonical(scope)) return pausePage();
                const next = [...doc.querySelectorAll('input[name=next],button[name=next]')].filter(el =>
                    !el.disabled && !el.closest('[hidden]') && !el.form?.querySelector('[name=finishattempt][value="1"]') &&
                    [opts.nextButtonText, 'Next page', 'Следующая страница'].includes((el.value || el.textContent).trim()) &&
                    !/finish|submit all|заверш|законч|отправить/i.test(el.value || el.textContent));
                if (next.length !== 1) return pausePage();
                persist();
                next[0].click();
            }
            async function applyAll({ questions: targets, automatic = false, sessionSolve = false } = {}) {
                if (applying || queryPending || signal.aborted) return false;
                const command = solveCommand;
                const canWrite = () => !sessionSolve || solving && command === solveCommand;
                applying = true;
                showUncovered = true;
                const undo = [], results = [];
                const list = targets ? targets.map(t => questions.get(t.id)).filter(Boolean) : [...questions.values()];
                try {
                    for (const q of list) {
                        check();
                        if (!canWrite()) break;
                        const hit = hits.get(q.ref);
                        const choice = decide(hit, opts.autoPolicy);
                        const answer = choice.action === 'apply' ? choice.candidate :
                            !automatic && manualVerifiedCandidate(hit, choice);
                        const result = answer && !manualEdits.has(q.node) &&
                            await apply({ questionId: q.ref, answer, bulk: true, automatic, canWrite });
                        if (result?.ok) {
                            undo.push(undos.get(result.undoToken));
                            undos.delete(result.undoToken);
                            results.push({ questionId: q.ref, ok: true, appliedCount: 1, totalCount: 1,
                                appliedAnswerIds: [(choice.tier === 'popularity' ? 'selection-' : '') + answer.answerKey] });
                        } else if (!resolved.has(q.ref) && parser.selectedOf(q) == null) {
                            skipped.set(q.ref, choice.action === 'apply'
                                ? 'Не удалось однозначно подставить ответ — выберите вручную'
                                : policy.explain(choice, opts.autoPolicy));
                        }
                    }
                    check();
                    if (solving) {
                        win.clearTimeout(nextTimer);
                        if (!questions.size || parser.nodes(doc).filter(node => parser.typeOf(node) !== 'description').length !== questions.size ||
                            [...questions.keys()].some(id => !resolved.has(id))) pausePage();
                        else if (!solvePagePaused) nextTimer = win.setTimeout(() => advance().catch(() => {
                            if (!signal.aborted && solving && command === solveCommand) pausePage();
                        }), Math.max(150, opts.autoAdvanceDelayMs));
                    }
                    const undoToken = undo.length ? parser.uuid() : '';
                    if (undoToken) {
                        undos.set(undoToken, () => {
                            if (solving) pausePage();
                            return undo.reverse().map(fn => fn()).every(Boolean);
                        });
                        if (automatic) ui?.registerBatchUndo?.(undoToken, results.map(r => r.questionId));
                    }
                    render();
                    return { ok: !!undo.length, undoToken, results, appliedCount: undo.length,
                        totalCount: list.length, skippedCount: list.length - undo.length, failedCount: 0 };
                } finally {
                    applying = false;
                    if (dirty && !running) {
                        dirty = false;
                        schedule();
                    }
                }
            }
            function runAuto(sessionSolve = false) {
                void applyAll({ automatic: true, sessionSolve }).catch(() => {
                    if (!signal.aborted && solving) pausePage();
                });
            }
            function toggleSolve(start) {
                if (!start) stop();
                else if (opts.mode === 'autoSolve' && !solving && !applying) {
                    solveCommand++;
                    solvePagePaused = false;
                    solving = true;
                    void worker('start');
                    if (queryPending) waitForAnswers();
                    else runAuto(true);
                }
                return solving;
            }
            function onKey(e) {
                if (
                    e.repeat ||
                    e.isComposing ||
                    e.defaultPrevented ||
                    globalThis.MoodushStickUI?.isEditableEventTarget(e) ||
                    (e.composedPath?.() || [e.target]).some((node) =>
                        node.matches?.(
                            'input,textarea,select,[contenteditable]:not([contenteditable="false"])',
                        ),
                    )
                )
                    return;
                if (e.key === 'Escape' || e.code === 'Escape') {
                    rememberHidden(true);
                    ui.setHidden(true);
                    return;
                }
                const matches =
                    facade?.hotkeyMatches?.(e, opts.hotkey) ??
                    (e.altKey && e.code === 'KeyS' && !e.ctrlKey && !e.metaKey && !e.shiftKey);
                if (matches) {
                    e.preventDefault();
                    const nextHidden = !ui.isHidden();
                    rememberHidden(nextHidden);
                    ui.setHidden(nextHidden);
                    if (!nextHidden && opts.displayMode === 'sidebar') openSidebar(ui);
                } else if (facade?.hotkeyMatches?.(e, opts.insertHotkey) ??
                    (e.altKey && e.code === 'KeyA' && !e.ctrlKey && !e.shiftKey && !e.metaKey)) {
                    e.preventDefault();
                    runAuto();
                }
            }
            async function apply({ questionId, answer, bulk = false, automatic = false, canWrite = () => true }) {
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
                const candidate = hit.answers.find(a => a.answerKey === answer.answerKey) ||
                    hit.selectionStats?.items.find(a =>
                        a.answerKey === answer.answerKey && a.votes && !a.incorrect && !a.conflicts &&
                        !hit.conflictStats.some(n => n.answerKey === a.answerKey) && !hit.incorrectStats.some(n => n.answerKey === a.answerKey));
                if (!candidate) return false;
                if (!automatic && solving) pausePage();
                const fresh = await parser.parseQuestion(q.node);
                check();
                if (fresh?.question?.questionKey !== q.question.questionKey) return false;
                const start = Date.now();
                if (!canWrite() || (bulk && manualEdits.has(q.node))) return false;
                if (parser.canonical(fresh.initial) !== parser.canonical(q.initial)) return false;
                const result = await ownWrite(q.node, () => parser.applyMoodleAnswer(fresh, candidate.response, {
                    signal, beforeWrite: () => submissions.mark(q.node),
                }));
                if (result.undo) {
                    const verified = await parser.parseQuestion(q.node);
                    if (verified?.question?.questionKey !== q.question.questionKey ||
                        parser.canonical(verified.selected) !== parser.canonical(candidate.response)) {
                        ownWrite(q.node, result.undo);
                        return false;
                    }
                    resolved.set(q.ref, parser.canonical(verified.selected));
                    skipped.delete(q.ref);
                }
                check();
                const undoToken = result.undo ? parser.uuid() : '';
                if (result.undo) undos.set(undoToken, () => {
                    resolved.delete(q.ref);
                    return ownWrite(q.node, result.undo);
                });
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
                        initialHidden: hidden,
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
                                win.scrollTo({ top: nextY, behavior: win.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
                            } catch (_) {
                                try { win.scrollTo(0, nextY); } catch (__) {}
                            }
                            return true;
                        },
                        hotkeyHint: opts.hotkey,
                        onApplyAnswer: apply,
                        onApplyAll: applyAll,
                        onUndo: ({ undoToken }) => {
                            const undo = undos.get(undoToken);
                            undos.delete(undoToken);
                            return !!undo?.();
                        },
                    });
                    activeUI = { ui, mode: opts.displayMode, toggleSolve, canSolve: opts.mode === 'autoSolve',
                        solving: () => solving };
                    if (!hidden && opts.displayMode === 'sidebar') openSidebar(ui);
                    if (opts.screenshotButtonEnabled === true) ensureMoodleCaptureClient();
                    doc.addEventListener('keydown', onKey, true);
                }
                const covered = new Set([...questions.values()].map(q => q.node));
                const missing = showUncovered || (opts.mode === 'autoInsert' && opts.autoInsertOnLoad)
                    ? parser.nodes(doc).filter(node => !covered.has(node) && parser.typeOf(node) !== 'description') : [];
                for (const [node, id] of uncovered) {
                    if (missing.includes(node)) continue;
                    ui.unmountInlineTrigger(id);
                    uncovered.delete(node);
                }
                for (const node of missing)
                    if (!uncovered.has(node)) uncovered.set(node, parser.uuid());
                ui.setQuestions(
                    [...questions.values()].map((q) => {
                        const hit = hits.get(q.ref);
                        const choice = decide(hit, opts.autoPolicy);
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
                            canApplyEmpty: !manual && !manualEdits.has(q.node) && !resolved.has(q.ref) && q.selected == null &&
                                (choice.action === 'apply' || Boolean(manualVerifiedCandidate(hit, choice))),
                            popularityEligible: choice.tier === 'popularity',
                            autoStatus: skipped.get(q.ref) || '',
                            prompt: q.question.segments.join(' · '),
                            answers: [...(hit?.answers || []).map((a) => ({
                                ...a,
                                id: a.answerKey,
                                text: (manual ? 'Введите вручную · ' : '') + format(a.response),
                                source: 'verified',
                                count: a.verified,
                                note: manual ? 'Введите вручную' : '',
                            })),
                            ...(hit?.selectionStats?.items || []).filter(a => a.votes && !a.incorrect &&
                                !a.conflicts && !a.verified &&
                                !hit.conflictStats.some(c => c.answerKey === a.answerKey) &&
                                !hit.incorrectStats.some(c => c.answerKey === a.answerKey)).map(a => ({
                                ...a, id: 'selection-' + a.answerKey, source: 'selection', count: a.votes,
                                text: format(a.response), readOnly: manual,
                            })),
                            ...(hit?.conflictStats || []).map(a => ({
                                ...a, id: 'conflict-' + a.answerKey, source: 'incorrect', note: 'Ответы расходятся',
                                text: format(a.response), count: a.conflicts, readOnly: true,
                            })),
                            ...(hit?.incorrectStats || []).map(a => ({
                                ...a, id: 'incorrect-' + a.answerKey, source: 'incorrect', note: 'Отмечено неверным',
                                text: format(a.response), count: a.incorrect,
                            }))],
                        };
                    }).concat([...uncovered.values()].map(id => ({
                        id, manualOnly: true, prompt: 'Вопрос без подсказки',
                        autoStatus: 'Выберите ответ вручную', answers: [],
                    }))),
                );
                for (const [node, id] of uncovered)
                    ui.mountInlineTrigger(node.querySelector('.qtext') || node, id);
                ui.setState(queryPending && !showUncovered ? 'loading' : hits.size ? 'ready' : 'empty');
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
                record?.(parsed);
                const previousRefs = [...questions.keys()];
                questions.clear();
                const queries = [],
                    attempts = [],
                    quarantine = [], unknown = [];
                for (const q of parsed) {
                    if (q.unknown) {
                        const id = q.unknown.ref + q.unknown.structureHash;
                        if (collect && stage === 'review' && !quarantined.has(q.unknown.ref)) {
                            try {
                                const entry = parser.quarantineItem(q.unknown, ref);
                                if (entry) {
                                    quarantine.push(entry);
                                }
                            } catch { /* Incomplete or unsafe diagnostics must never interrupt the UI. */ }
                        }
                        if (collect && !reported.has(id)) {
                            unknown.push({ ...q.unknown, eventId: parser.uuid() });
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
                        resolved.delete(q.ref);
                        skipped.delete(q.ref);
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
                    await saveDrafts();
                }
                // Queue in exposure order, but let UI render without waiting for ingestion retries.
                if (uiOwner && queries.length && !queryPending) {
                    queryPending = true;
                    if (solving) {
                        win.clearTimeout(nextTimer);
                        waitForAnswers();
                    }
                }
                if (stage === 'review') {
                    if (!attempts.length && !reviewCollected) await empty(questions.size ? 'no_evidence' : 'no_questions', questions.size, drafts);
                }
                const queryPromise = send('query', queries);
                const deliver = (op, items) => submissions.deliver(part => send(op, part), items, signal);
                void deliver('attempts', attempts).then(results => {
                    if (stage === 'review' && results.length) reviewCollected = true;
                });
                void deliver('unknown_tasks', unknown).then(results => {
                    for (const item of unknown)
                        if (results.some(r => r.ref === item.ref)) reported.add(item.ref + item.structureHash);
                });
                if (quarantine.length && parser.matchPage(url, doc) === 'review')
                    send('quarantine', quarantine).then(() => {
                        for (const item of quarantine) quarantined.add(item.ref);
                    }).catch(() => {});
                if (uiOwner && opts.mode === 'autoSolve' && queryPending) render();
                const [query] = await Promise.allSettled([queryPromise]);
                check();
                if (query.status === 'fulfilled') {
                    for (const hit of query.value) {
                        const q = questions.get(hit.ref);
                        if (!q || !['hit', 'miss', 'ambiguous'].includes(hit.status)) continue;
                        queried.set(q.ref, q.ref + q.question.questionKey);
                        if (uiOwner) {
                            const accepted = await readHit(q, hit);
                            if (accepted) hits.set(hit.ref, accepted);
                        }
                    }
                }
                check();
                queryPending = false;
                win.clearTimeout(waitTimer);
                render();
                if (uiOwner && (solving || (opts.mode === 'autoInsert' && opts.autoInsertOnLoad))) {
                    const fresh = [...questions.values()].filter(q => !attempted.has(q.ref + q.question.questionKey));
                    for (const q of fresh) attempted.add(q.ref + q.question.questionKey);
                    if (fresh.length || (solving && !questions.size))
                        await applyAll({ automatic: true, sessionSolve: solving, questions: fresh.map(q => ({ id: q.ref })) });
                }
            }
            async function scan(initial) {
                if (running || applying) {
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
                persist();
                if (e.isTrusted && e.target.closest?.('.que') && !writing.has(e.target.closest('.que'))) {
                    const q = [...questions.values()].find(q => q.node.contains(e.target));
                    if (q) {
                        manualEdits.add(q.node);
                        const value = parser.selectedOf(q);
                        if (value != null) {
                            skipped.delete(q.ref);
                            resolved.set(q.ref, parser.canonical(value));
                        } else resolved.delete(q.ref);
                        if (solving) pausePage();
                    }
                }
                if (e.target.closest?.('.que .formulation') && !isInsideStick(e.target)) schedule();
            }
            observer = new win.MutationObserver((records) => {
                if (
                    records.some((r) => {
                        const target = r.target.nodeType === 1 ? r.target : r.target.parentElement;
                        if (isInsideStick(target)) return false;
                        const changed = [...r.addedNodes, ...r.removedNodes].filter(
                            (n) => !isInsideStick(n),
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
            for (const event of ['submit', 'moodush-assisted']) doc.addEventListener(event, persist, true);
            win.addEventListener('pagehide', persist, true);
            win.addEventListener('popstate', onPopState);
            signal.addEventListener(
                'abort',
                () => {
                    clearTimeout(timer);
                    clearTimeout(urlChangeAbortTimer);
                    urlChangeAbortTimer = null;
                    win.clearTimeout(nextTimer);
                    win.clearTimeout(waitTimer);
                    for (const event of ['submit', 'moodush-assisted']) doc.removeEventListener(event, persist, true);
                    win.removeEventListener('pagehide', persist, true);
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
            if (stage === 'attempt' && submissions.enabled(opts)) {
                for (const q of initial) if (q.question) questions.set(q.ref, q);
                record = await submissions.recorder(doc, storage, revision, opts, scope, ref, signal).catch(() => null);
                persist();
            }
            if (uiOwner && opts.mode === 'autoSolve') {
                const command = solveCommand;
                const state = await worker('get');
                if (signal.aborted) return;
                solving = command === solveCommand && state?.active === true;
                if (solving) waitForAnswers();
            }
            if (stage === 'review' && submissions.enabled(opts))
                void submissions.processPage(doc, storage, revision, opts, stage, client, signal, scope).catch(() => {});
            await scan(initial);
        }
        win.addEventListener('pagehide', dispose);
        win.addEventListener('pagehide', event => {
            if (event.persisted) win.addEventListener('pageshow', () => void start(deps), { once: true });
        }, { once: true });
        chrome.runtime?.onMessage?.addListener(onMessage);
        chrome.storage.onChanged?.addListener(changed);
        try {
            await reload();
        } catch {
            // Recover on the next settings update.
        }
        return { dispose };
    }
    const api = { start, readHit, decide, applyMoodleAnswer: parser.applyMoodleAnswer };
    if (common) module.exports = api;
    else if (!root.MoodushMoodleV2Content) {
        root.MoodushMoodleV2Content = api;
        api.ready = start();
    }
})(globalThis);
