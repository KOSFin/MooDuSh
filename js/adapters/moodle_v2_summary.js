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
        return JSON.stringify([ctx?.origin, ctx?.prefix, ctx?.id, node.id || [new URL(node.ownerDocument.URL).searchParams.get("page"), parser.nodes(node.ownerDocument).indexOf(node)]]);
    }
    function mark(node) {
        assisted.add(marker(node));
        node.dispatchEvent(new node.ownerDocument.defaultView.Event('moodush-assisted', { bubbles: true }));
    }
    function enabled(opts) {
        return opts.enabled && opts.connected && opts.collectEnabled === true;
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
        const slots = Object.assign({}, ...matches.filter(m => m.key === key || m.key.startsWith(key + '.')).map(m => m.d.slots));
        const initialOrder = new Map();
        return questions => {
            if (signal.aborted || parser.context(doc.URL)?.id !== id) return;
            const writes = {};
            const time = Date.now();
            for (const q of questions) {
                if (!q.question || !eligible(q) || !q.node.isConnected) continue;
                const ref = q.ref;
                const helped = !!slots[ref]?.assisted || assisted.has(marker(q.node));
                if (!helped && !q.fields.every(f => f.elements.every(el => q.node.contains(el)))) continue;
                let value;
                try { value = helped ? null : parser.selectedOf(q); } catch { continue; }
                if (!helped && q.question.qtype === 'ordering') {
                    if (!initialOrder.has(ref)) initialOrder.set(ref, parser.canonical(q.selected));
                    if (initialOrder.get(ref) === parser.canonical(value) && !slots[ref]?.selected) continue;
                }
                const selected = value != null && parser.validSelection(q, value) ? value : null;
                if (selected === null && !helped && !slots[ref]) continue;
                const slot = slots[ref] = { question: q.question, selected, assisted: helped };
                // One storage key per slot. Concurrent tabs never write a stale copy of another page.
                writes[key + '.' + ref] = { ...ctx, id, revision, scope, user, attemptRef, time, slots: { [ref]: slot } };
            }
            if (Object.keys(writes).length) storage.set(writes).catch(() => {});
        };
    }
    function finished(doc, stage, attempt) {
        const u = new URL(doc.URL);
        if (stage === 'review' && parser.context(doc.URL)?.id !== attempt.id) return false;
        if (stage === 'view' && u.searchParams.has('attempt') && u.searchParams.getAll('attempt').join() !== attempt.id) return false;
        const rows = stage === 'review' ? '.quizreviewsummary tr,.quizattemptsummary tr' :
            '.quizattemptsummary tr,.generaltable tr,[data-attemptid]';
        return [...doc.querySelectorAll(rows)].some(row => {
            if (row.closest('.que,.otherattempts,[hidden]')) return false;
            const ids = [...row.querySelectorAll('a[href]')].map(a => parser.context(a.href))
                .filter(link => link?.stage === 'review' && link.origin === u.origin && link.prefix === attempt.prefix)
                .map(link => link.id);
            if (row.dataset.attemptid) ids.push(row.dataset.attemptid);
            if ((stage === 'view' && !ids.length) || ids.some(id => id !== attempt.id)) return false;
            return [...row.querySelectorAll('td,.state,.status')].some(el =>
                /^(?:finished|completed|завершен[ао]?|закончен[ао]?)(?:$|\s*\n|[,:]\s*\d)/iu.test(
                    (el.querySelector('br,.statedetails') ? el.firstChild?.textContent || '' : el.textContent).trim().replace(/ё/gi, 'е')));
        });
    }
    const accepted = result => ['accepted', 'aggregated', 'duplicate'].includes(result?.status);
    async function deliver(send, items, signal, retry = 0) {
        if (!items.length || signal.aborted) return [];
        let results;
        try { results = await send(items); }
        catch (error) {
            if (error.status !== 422 || items.length === 1) return [];
            const mid = Math.floor(items.length / 2);
            return [...await deliver(send, items.slice(0, mid), signal), ...await deliver(send, items.slice(mid), signal)];
        }
        const busy = items.filter(item => results?.some(r => r.ref === item.ref && r.status === 'busy'));
        const confirmed = (results || []).filter(accepted);
        if (busy.length && retry < 2) {
            await new Promise(resolve => setTimeout(resolve, 250 * 2 ** retry));
            confirmed.push(...await deliver(send, busy, signal, retry + 1));
        }
        return confirmed;
    }
    async function processPage(doc, storage, revision, opts, stage, client, signal, scope) {
        const saved = await pending(doc, storage, revision, opts);
        if (!saved || signal.aborted) return;
        const url = new URL(doc.URL);
        if (parser.foreignReason(doc, saved.ctx) ||
            ['userid','user','studentid','report','preview'].some(k => url.searchParams.has(k))) return;
        const groups = new Map();
        for (const { key, d } of saved.matches.sort((a, b) => a.d.time - b.d.time)) {
            const id = parser.canonical([d.scope, d.id]);
            if (!groups.has(id)) groups.set(id, { ...d, slots: {}, records: [] });
            const group = groups.get(id);
            for (const [ref, slot] of Object.entries(d.slots)) {
                group.slots[ref] = { ...slot, time: d.time, attemptRef: d.attemptRef };
            }
            group.records.push({ key, d });
        }
        for (const d of groups.values()) {
            const course = [...doc.body.classList].filter(c => /^course-\d+$/.test(c)).map(c => c.slice(7));
            const test = [...doc.body.classList].filter(c => /^cmid-\d+$/.test(c)).map(c => c.slice(5));
            if (doc.body.dataset.courseid) course.push(doc.body.dataset.courseid);
            if (doc.body.dataset.cmid) test.push(doc.body.dataset.cmid);
            test.push(...url.searchParams.getAll(stage === 'view' ? 'id' : 'cmid'));
            if (scope ? parser.canonical(scope) !== parser.canonical(d.scope) :
                !course.length || !test.length || course.some(c => d.scope.courseKey !== d.prefix + '|course:' + c) ||
                test.some(t => d.scope.testKey !== 'cm:' + t)) continue;
            // Only a server-confirmed finish authorizes delivery, including timer expiry.
            // A summary click or form submission alone never changes pending state.
            if (stage === 'summary' || !finished(doc, stage, d)) continue;
            const items = [];
            for (const [ref, slot] of Object.entries(d.slots)) {
                if (slot.assisted || slot.selected == null || !closed.has(slot.question.qtype)) continue;
                const { question, selected } = slot;
                items.push({ ref, slot: ref, question, selected, stage: 'attempt', attemptRef: slot.attemptRef,
                    revision: slot.time, selectionOrigin: 'independent_submitted', attemptSubmitted: true,
                    evidence: [], attemptFingerprint: await parser.digest([slot.attemptRef, ref, selected, 'independent']) });
            }
            if (items.length) {
                await client.send('rules', { scope: d.scope, capabilitiesOnly: true }, { signal });
                if (client.supportsSelectionStats !== true || signal.aborted || doc.URL !== url.href) continue;
                const results = await deliver(part => client.send('attempts', parser.batch(d.scope, part), { signal }), items, signal);
                for (const item of items) {
                    if (results.some(r => r.ref === item.ref || (!r.ref && items.length === 1))) delete d.slots[item.ref];
                }
            }
            const current = await storage.get(d.records.map(record => record.key));
            for (const record of d.records) {
                if (current[record.key]?.time !== record.d.time) continue;
                if (items.some(item => d.slots[item.ref] && record.d.slots[item.ref])) continue;
                await storage.remove(record.key);
            }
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
    const api = { deliver, mark, recorder, processPage, eligible, enabled };
    if (common) module.exports = api;
    else {
        root.MoodushMoodleSubmissions = api;
        start().catch(() => {});
    }
})(globalThis);
