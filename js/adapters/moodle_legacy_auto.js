// The bridge owns no solution cache. The existing per-page queue holds eligible callbacks only.
(function (root) {
    'use strict';
    const policy = root.MoodushMoodleAutoPolicy;
    const states = new WeakMap();
    const normalize = text => String(text).normalize('NFC').trim().replace(/\s+/gu, ' ');
    const canonical = value => Array.isArray(value) ? value.map(canonical) :
        value && typeof value === 'object'
            ? Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k])]))
            : typeof value === 'string' ? normalize(value) : value;
    const status = new Map([[-1, 'unknown'], [0, 'incorrect'], [1, 'partial'], [2, 'correct']]);
    function decide(solution, settings) {
        const rows = (items, votes) => (Array.isArray(items) ? items : []).map(item => ({
            answerKey: JSON.stringify(canonical(item?.data)), data: item?.data,
            status: status.get(item?.correctness), votes: votes ? item?.count : 0,
            confidence: item?.confidence,
        }));
        const submissions = rows(solution.submissions, true);
        const complete = !solution.suggestionsLock && solution.complete !== false &&
            solution.distributionComplete !== false && Array.isArray(solution.submissions) &&
            submissions.every(row => Number.isSafeInteger(row.votes) && row.votes >= 0) &&
            new Set(submissions.map(row => row.answerKey)).size === submissions.length;
        return policy.decideMoodleAutoAnswer({
            source: 'legacy', locked: !!solution.suggestionsLock,
            candidates: [...rows(solution.suggestions, false), ...submissions],
            distributionComplete: complete,
            totalVotes: solution.totalVotes ?? submissions.reduce((sum, row) => sum + row.votes, 0),
        }, settings);
    }
    const notes = new Map();
    function clearNotes() {
        notes.forEach(line => line.remove());
        notes.clear();
    }
    let visible = true;
    function setVisible(show) {
        visible = show;
        notes.forEach((el, node) => {
            if (!el.isConnected) notes.delete(node);
            el.style.display = visible ? 'block' : 'none';
        });
    }
    function note(node, text) {
        let line = notes.get(node);
        if (!text) {
            line?.remove();
            notes.delete(node);
            return;
        }
        if (!line?.isConnected) {
            line = document.createElement('small');
            notes.set(node, line);
            line.style.cssText = 'display:block;opacity:.76;margin-block:4px';
            (node.querySelector('.info') || node).append(line);
        }
        line.style.display = visible ? 'block' : 'none';
        if (line.textContent !== text) line.textContent = text;
    }
    function unresolved(node, show) {
        const state = states.get(node);
        if (state?.resolved) return false;
        if (show) note(node, state?.reason || 'Выберите ответ вручную');
        return true;
    }
    function resolve(node) {
        states.set(node, { resolved: true });
        note(node, '');
    }
    function assisted(node) {
        root.MoodushMoodleSubmissions.mark(node);
    }
    function manual(node, callback) {
        assisted(node);
        callback();
        resolve(node);
    }
    // A separate per-checkbox or per-blank result is never proof of a whole answer.
    // Bind one complete answer to one live field or one radio group.
    function target(question, data) {
        const controls = [...question.container.querySelectorAll(
            'input[type=radio],input[type=checkbox],input[type=text],input[type=number],select,textarea')]
            .filter(el => !el.closest('.qtype_multichoice_clearchoice,[hidden]'));
        if (!controls.length || controls.some(el => el.disabled || el.type === 'checkbox')) return;
        if (controls.every(el => el.type === 'radio')) {
            if (controls.some(el => el.checked || el.name !== controls[0].name) ||
                !Array.isArray(data?.anchor)) return;
            const options = question.wrapper?.answerOptions || [];
            const matches = options.filter(opt => opt.getAnchor().some(a =>
                normalize(a) && data.anchor.some(b => normalize(a) === normalize(b))));
            if (matches.length === 1 && controls.includes(matches[0].getControl()))
                return [matches[0].getControl(), true];
            return;
        }
        const [el] = controls;
        if (controls.length !== 1 || typeof data !== 'string' || !normalize(data)) return;
        if (el.tagName !== 'SELECT') return !el.value && [el, data];
        if (el.selectedIndex > 0 || (!['', '0', '-1'].includes(el.value) && !el.options[0]?.disabled)) return;
        const matches = [...el.options].filter(o => o.index !== 0 && normalize(o.textContent) === normalize(data));
        if (matches.length === 1 && !matches[0].disabled && matches[0].value &&
            [...el.options].filter(o => o.value === matches[0].value).length === 1) return [el, matches[0].value];
    }
    const queue = {
        items: [],
        apply() { return this.items.reduce((n, fn) => n + Number(!!fn()), 0); },
        clear() { this.items.length = 0; },
    };
    async function handleSolution(question, solution) {
        const node = question.container;
        const state = {};
        states.set(node, state);
        const key = 'paramExtPlatformSettingsV2';
        const data = await chrome.storage.local.get([key, 'moodushConsentV1']);
        const opts = root.MoodushMoodleLegacyGate.publicOptions(data[key], undefined, data.moodushConsentV1);
        if (!opts.enabled || opts.providerMode === 'moodush' || states.get(node) !== state) return;
        if (!/\/mod\/quiz\/attempt\.php$/.test(location.pathname)) return;
        const decision = decide(solution, opts.autoPolicy);
        const immediate = opts.mode === 'autoInsert' && opts.autoInsertOnLoad;
        state.reason = policy.explain(decision, opts.autoPolicy);
        if (solution.unattendedBlocked || !question.autofillSupported || decision.action !== 'apply' ||
            !target(question, decision.candidate.data)) {
            if (immediate) unresolved(node, true);
            return;
        }
        const run = () => {
            if (states.get(node) !== state || !node.isConnected) return false;
            const bound = target(question, decision.candidate.data);
            if (!bound) { unresolved(node, true); return false; }
            const [el, value] = bound;
            const prop = el.type === 'radio' ? 'checked' : 'value';
            assisted(node);
            el[prop] = value;
            for (const type of ['input', 'change']) el.dispatchEvent(new Event(type, { bubbles: true }));
            if (!el.isConnected || el[prop] !== value) return false;
            resolve(node);
            return true;
        };
        queue.items.push(run);
        if (immediate) run();
    }
    root.MoodushLegacyAuto = { setVisible, handleSolution, unresolved, resolve, manual, decide, note, clearNotes };
    if (/\/mod\/quiz\/attempt\.php$/.test(location.pathname)) {
        root.ParamExtMoodleAutoInsert = queue;
        document.addEventListener('change', event => {
            const node = event.target.closest?.('.que');
            if (node && event.isTrusted) resolve(node);
        }, true);
        chrome.storage.onChanged?.addListener(changes => {
            const change = changes.paramExtPlatformSettingsV2;
            if (changes.moodushConsentV1 || change && JSON.stringify(change.oldValue?.moodle?.autoPolicy) !==
                JSON.stringify(change.newValue?.moodle?.autoPolicy)) queue.clear();
        });
    }
})(globalThis);
