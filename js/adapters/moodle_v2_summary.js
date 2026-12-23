(function (root) {
    'use strict';
    const common = typeof module !== 'undefined';
    const parser = common ? require('./moodle_v2_parser') : root.MoodushMoodleV2Parser;
    const gate = common ? require('./moodle_legacy_gate') : root.MoodushMoodleLegacyGate;
    const closed = new Set(['multichoice', 'multichoiceset', 'oumultiresponse', 'truefalse', 'match',
        'randomsamatch', 'gapselect', 'ddwtos', 'ordering', 'wordselect', 'ddmatch', 'ddimageortext', 'multianswer']);
    const eligible = q => closed.has(q.question.qtype) && q.fields.every(f => f.options.size);
    const prefix = 'moodush.pending.';
    const assisted = root.__moodushAssistedQuestions ||= new Set();
    function marker(node) {
        const ctx = parser.context(node.ownerDocument.URL);
        return JSON.stringify([ctx?.origin, ctx?.prefix, ctx?.id, node.id]);
    }
    function mark(node) {
        assisted.add(marker(node));
        node.dispatchEvent(new node.ownerDocument.defaultView.Event('moodush-assisted', { bubbles: true }));
    }
    function enabled(opts) {
        return opts.enabled && opts.connected && opts.collectEnabled === true && opts.providerMode !== 'syncshare';
    }
    async function pending(doc, storage, revision, opts) {
        const u = new URL(doc.URL);
        const path = u.pathname.match(/^(.*?)\/mod\/quiz\/(attempt|summary|review|view)\.php$/);
        if (!path) return;
        const ctx = { origin: u.origin, prefix: path[1] };
        const { uid, name, ambiguous } = parser.account(doc, ctx);
        let user = uid && await parser.digest([ctx.origin, ctx.prefix, uid, revision]);
        // A tab-local random nonce is never sent with the attempt. Do not create
        // a binding from a standalone summary, view or review.
        if (!user && !ambiguous && enabled(opts)) {
            try {
                const session = doc.defaultView.sessionStorage;
                const key = 'moodush.pending.session.' + ctx.prefix;
                let nonce = session.getItem(key);
                if (!nonce && path[2] === 'attempt') {
                    nonce = parser.uuid();
                    session.setItem(key, nonce);
                }
                if (nonce) user = 'tab:' + await parser.digest([ctx, revision, nonce, name]);
            } catch { /* No session storage means no safe fallback. */ }
        }
        const values = await storage.get(null);
        const keys = Object.keys(values).filter(k => k.startsWith(prefix));
        const matches = [];
        for (const key of keys) {
            const d = values[key];
            const local = d?.origin === ctx.origin && d?.prefix === ctx.prefix;
            if (!enabled(opts) || !(d?.time > Date.now() - 86400000) ||
                d.revision !== revision || (local && uid && !d.user?.startsWith('tab:') && d.user !== user)) {
                await storage.remove(key);
            } else if (local && user && d.user === user) matches.push({ key, d });
        }
        if (!enabled(opts) || !user) return;
        return { ctx, user, matches };
    }
    async function recorder(doc, storage, revision, opts, scope, attemptRef, signal) {
        const saved = await pending(doc, storage, revision, opts);
        if (!saved || signal.aborted) return;
        const { ctx, user, matches } = saved;
        const id = parser.context(doc.URL).id;
        const key = prefix + await parser.digest([ctx, user, scope, id]);
        const slots = matches.find(m => m.key === key)?.d.slots || {};
        return questions => {
            if (signal.aborted || parser.context(doc.URL)?.id !== id) return;
            for (const q of questions) {
                const ref = q.ref || q.unknown?.ref;
                if (!ref) continue;
                const wasAssisted = slots[ref]?.assisted;
                delete slots[ref];
                if (!q.question || !eligible(q)) continue;
                const helped = !!wasAssisted || assisted.has(marker(q.node));
                const live = q.node.isConnected && q.fields.every(f => f.elements.every(el => q.node.contains(el)));
                const value = live && !helped ? parser.selectedOf(q) : null;
                const selected = value != null && parser.validSelection(q, value) ? value : null;
                if (selected !== null || helped)
                    slots[ref] = { question: q.question, selected, assisted: helped };
            }
            // Initiate extension storage synchronously, including during form navigation.
            const time = Date.now();
            storage.set({ [key]: { ...ctx, id, revision, scope, user, attemptRef, time, slots: { ...slots } } }).catch(() => {});
        };
    }
    function finished(doc, stage, attempt) {
        const u = new URL(doc.URL);
        if (stage === 'review' && (parser.matchPage(doc.URL, doc) !== 'review' ||
            parser.context(doc.URL).id !== attempt.id)) return false;
        const rows = stage === 'review' ? '.quizreviewsummary tr,.quizattemptsummary tr' :
            '.quizattemptsummary tr,.generaltable tr,[data-attemptid]';
        return [...doc.querySelectorAll(rows)].some(row => {
            if (row.closest('.que,.otherattempts,[hidden]')) return false;
            if (stage === 'view' && row.dataset.attemptid !== attempt.id &&
                ![...row.querySelectorAll('a[href]')].some(a => {
                    const link = parser.context(a.href);
                    return link?.stage === 'review' && link.origin === u.origin &&
                        link.prefix === attempt.prefix && link.id === attempt.id;
                })) return false;
            return [...row.querySelectorAll('td,.state,.status')].some(el =>
                /^(?:finished|completed|завершен[ао]?|закончен[ао]?)(?:$|\s*\n)/iu.test(
                    (el.querySelector('br,.statedetails') ? el.firstChild?.textContent || '' : el.textContent).trim().replace(/ё/gi, 'е')));
        });
    }
    async function processPage(doc, storage, revision, opts, stage, client, signal, scope) {
        const saved = await pending(doc, storage, revision, opts);
        if (!saved || signal.aborted) return;
        const url = new URL(doc.URL);
        if (parser.foreignReason(doc, saved.ctx) ||
            ['userid','user','studentid','report','preview'].some(k => url.searchParams.has(k))) return;
        for (const { key, d } of saved.matches) {
            const course = [...doc.body.classList].filter(c => /^course-\d+$/.test(c)).map(c => c.slice(7));
            const test = [...doc.body.classList].filter(c => /^cmid-\d+$/.test(c)).map(c => c.slice(5));
            if (doc.body.dataset.courseid) course.push(doc.body.dataset.courseid);
            if (doc.body.dataset.cmid) test.push(doc.body.dataset.cmid);
            test.push(...url.searchParams.getAll(stage === 'view' ? 'id' : 'cmid'));
            if (scope ? parser.canonical(scope) !== parser.canonical(d.scope) :
                !course.length || !test.length || course.some(c => d.scope.courseKey !== d.prefix + '|course:' + c) ||
                test.some(t => d.scope.testKey !== 'cm:' + t)) continue;
            if (stage === 'summary') {
                if (url.searchParams.getAll('attempt').join() !== d.id) continue;
                const submit = event => {
                    const button = event.target.closest('button,input[type=submit]');
                    if (event.type === 'click' && (!button || (button.type !== 'submit' &&
                        !/отправить всё и завершить|submit all and finish/iu.test(button.textContent || button.value)))) return;
                    const form = event.target.closest('form');
                    if (!form || signal.aborted || doc.URL !== url.href) return;
                    const action = new URL(form.action);
                    if (action.origin !== d.origin || action.pathname !== d.prefix + '/mod/quiz/processattempt.php' ||
                        form.elements.namedItem('attempt')?.value !== d.id ||
                        form.elements.namedItem('finishattempt')?.value !== '1') return;
                    storage.set({ [key]: { ...d, submitted: true } }).catch(() => {});
                };
                for (const type of ['click', 'submit']) {
                    doc.addEventListener(type, submit, true);
                    signal.addEventListener('abort', () => doc.removeEventListener(type, submit, true));
                }
                continue;
            }
            if (!d.submitted || !finished(doc, stage, d)) continue;
            const items = [];
            for (const [ref, slot] of Object.entries(d.slots)) {
                if (slot.assisted || slot.selected == null || !closed.has(slot.question.qtype)) continue;
                const { question, selected } = slot;
                items.push({ ref, slot: ref, question, selected, stage: 'attempt', attemptRef: d.attemptRef,
                    revision: d.time, selectionOrigin: 'independent_submitted', attemptSubmitted: true,
                    evidence: [], attemptFingerprint: await parser.digest([d.attemptRef, ref, selected, 'independent']) });
            }
            if (items.length) {
                await client.send('rules', { scope: d.scope, capabilitiesOnly: true }, { signal });
                if (client.supportsSelectionStats !== true || signal.aborted || doc.URL !== url.href) continue;
                const results = await client.send('attempts', parser.batch(d.scope, items), { signal });
                if (!results.length || results.some(r => !['accepted', 'aggregated', 'duplicate'].includes(r.status))) continue;
            }
            await storage.remove(key);
        }
    }
    async function start() {
        const doc = root.document;
        const stage = location.pathname.match(/\/mod\/quiz\/(summary|view)\.php$/)?.[1];
        if (!stage) return;
        const controller = new AbortController();
        const { signal } = controller;
        const key = root.MoodushSettingsFacade.STORAGE_KEY;
        const storage = chrome.storage.local;
        chrome.storage.onChanged.addListener(changes => { if (changes[key] || changes.moodushConsentV1) controller.abort(); });
        root.addEventListener('pagehide', () => controller.abort(), { once: true });
        const data = await storage.get([key, 'moodushConsentV1']);
        const raw = data[key] || {};
        const opts = gate.publicOptions(raw, undefined, data.moodushConsentV1);
        if (signal.aborted) return;
        gate.createGate()(stage, doc, opts, signal);
        if (enabled(opts)) await root.MoodushLmsRuntime?.configure(doc, 'moodle', signal);
        const client = root.MoodushLmsV3Client.createClient({ storage });
        try {
            await processPage(doc, storage, raw.meta?.connectionRevision || 0, opts, stage, client, signal);
        } finally { client.dispose(); }
    }
    const api = { mark, recorder, processPage, eligible, enabled };
    if (common) module.exports = api;
    else {
        root.MoodushMoodleSubmissions = api;
        start().catch(() => {});
    }
})(globalThis);
