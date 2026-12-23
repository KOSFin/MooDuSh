// The bridge owns no solution cache. The existing per-page queue holds eligible callbacks only.
(function (root) {
    'use strict';
    const policy = root.MoodushMoodleAutoPolicy;
    const states = new WeakMap();
    const manualEdits = new WeakSet();
    const normalize = text => String(text).normalize('NFC').trim().replace(/\s+/gu, ' ');
    const canonical = value => Array.isArray(value) ? value.map(canonical) :
        value && typeof value === 'object'
            ? Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k])]))
            : typeof value === 'string' ? normalize(value) : value;
    const status = new Map([[-1, 'unknown'], [0, 'incorrect'], [1, 'partial'], [2, 'correct']]);
    const statuses = [...status.values()];
    const validVotes = votes => Number.isSafeInteger(votes) && votes >= 0;
    function decide(solution, settings) {
        const rows = (items, votes) => (Array.isArray(items) ? items : []).map(item => ({
            answerKey: JSON.stringify(canonical(item?.data)), data: item?.data,
            status: status.get(item?.correctness ?? -1),
            votes: votes ? (validVotes(item?.count) ? item.count : NaN) : 0,
            confidence: item?.confidence,
        }));
        const byAnswer = new Map();
        const invalid = [];
        for (const row of rows(solution.submissions, true)) {
            if (row.data == null || !row.status || !validVotes(row.votes)) {
                invalid.push(row);
                continue;
            }
            const group = byAnswer.get(row.answerKey) || { ...row, votes: 0, statuses: new Set() };
            group.votes += row.votes;
            group.statuses.add(row.status);
            byAnswer.set(row.answerKey, group);
        }
        const submissions = [...invalid, ...Array.from(byAnswer.values(), ({ statuses: seen, ...row }) => ({
            ...row,
            status: statuses.findLast(value => seen.has(value)),
            conflicts: Number(seen.has('correct') && seen.has('incorrect')),
        }))];
        const complete = !solution.suggestionsLock && solution.complete !== false &&
            solution.distributionComplete !== false && Array.isArray(solution.submissions) &&
            submissions.every(row => validVotes(row.votes));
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
    function unresolved(node, show, timedOut = false) {
        const state = states.get(node);
        if (state?.resolved) return false;
        if (show && (state?.reason || timedOut))
            note(node, state?.reason || 'Истекло время ожидания ответа — выберите вручную');
        return true;
    }
    const hasResult = node => Boolean(states.get(node)?.resolved || states.get(node)?.reason);
    function resolve(node) {
        states.set(node, { resolved: true });
        note(node, '');
    }
    function assisted(node) {
        root.MoodushMoodleSubmissions.mark(node);
    }
    function manual(node, callback) {
        manualEdits.add(node);
        assisted(node);
        callback();
        resolve(node);
        document.dispatchEvent(new Event('moodush-legacy-manual'));
    }
    function edited(node) {
        manualEdits.add(node);
        resolve(node);
    }
    function fuzzyText(value) {
        // Fuzzy matching is for text only. Symbols, numbers and image anchors
        // can distinguish options that differ by a single character.
        if (!/^[\p{L}\p{M}\s.,!?;:«»„“”"'’]+$/u.test(value)) return '';
        return value.replace(/[«»„“”"'’]/gu, '').replace(/[.,!?;:]/gu, ' ').replace(/\s+/gu, ' ').trim();
    }
    function similarity(a, b) {
        const length = Math.max(a.length, b.length);
        if (!a || !b || length > 500) return 0;
        if (a === b) return 1;
        // Only tolerate a spelling edit inside one long word, keeping short
        // words (including negations) and the number of words intact.
        const words = a.split(' '), other = b.split(' ');
        if (words.length !== other.length) return 0;
        const different = words.map((word, i) => word === other[i] ? -1 : i).filter(i => i !== -1);
        if (different.length !== 1) return 0;
        const [index] = different;
        const word = words[index], alternative = other[index];
        if (Math.min(word.length, alternative.length) < 6 ||
            Math.abs(word.length - alternative.length) > 1) return 0;
        const [short, long] = word.length > alternative.length ? [alternative, word] : [word, alternative];
        let at = 0;
        while (at < short.length && short[at] === long[at]) at++;
        if (at === 0) return 0;
        const offset = short.length === long.length ? 1 : 0;
        if (short.slice(at + offset) !== long.slice(at + 1)) return 0;
        return 1 - 1 / length;
    }
    function matchRadio(options, anchor, controls) {
        const labels = values => values.filter(value => typeof value === 'string').map(normalize).filter(Boolean);
        const needles = labels(anchor);
        const choices = options.map(opt => ({
            control: opt.getControl(), labels: labels(opt.getAnchor()), hasImages: Boolean(opt.images?.length),
        }))
            .filter(choice => controls.includes(choice.control));
        const matches = choices.filter(choice => choice.labels.some(label => needles.includes(label)));
        if (matches.length) return matches.length === 1 ? matches[0].control : null;
        if (anchor.length !== 1 || needles.length !== 1 || choices.length !== controls.length ||
            new Set(choices.map(choice => choice.control)).size !== controls.length ||
            choices.some(choice => choice.labels.length !== 1 || choice.hasImages)) return null;
        const needle = fuzzyText(needles[0]);
        const ranked = choices.map(choice => ({ ...choice, score: similarity(fuzzyText(choice.labels[0]), needle) }))
            .sort((a, b) => b.score - a.score);
        if (ranked[0]?.score >= .9 && ranked[0].score - (ranked[1]?.score || 0) >= .05)
            return ranked[0].control;
        return null;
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
            const match = matchRadio(question.wrapper?.answerOptions || [], data.anchor, controls);
            return match ? [match, true] : null;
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
        if (!node?.isConnected || manualEdits.has(node)) return;
        const state = {};
        states.set(node, state);
        const key = 'paramExtPlatformSettingsV2';
        const data = await chrome.storage.local.get([key, 'moodushConsentV1']);
        const opts = root.MoodushMoodleLegacyGate.publicOptions(data[key], undefined, data.moodushConsentV1);
        if (!opts.enabled || opts.providerMode === 'moodush' || states.get(node) !== state) return;
        if (!/\/mod\/quiz\/attempt\.php$/.test(location.pathname)) return;
        const decision = decide(solution, opts.autoPolicy);
        const immediate = opts.mode === 'autoInsert' && opts.autoInsertOnLoad;
        const notify = () => document.dispatchEvent(new Event('moodush-legacy-solution'));
        const manualReason = 'Не удалось однозначно подставить ответ — выберите вручную';
        if (solution.unattendedBlocked || !question.autofillSupported || decision.action !== 'apply' ||
            !target(question, decision.candidate.data)) {
            state.reason = decision.action === 'apply' ? manualReason : policy.explain(decision, opts.autoPolicy);
            if (immediate) unresolved(node, true);
            notify();
            return;
        }
        const run = () => {
            if (states.get(node) !== state || !node.isConnected) return false;
            const bound = target(question, decision.candidate.data);
            if (!bound) {
                state.reason = manualReason;
                unresolved(node, true);
                return false;
            }
            const [el, value] = bound;
            const prop = el.type === 'radio' ? 'checked' : 'value';
            assisted(node);
            el[prop] = value;
            for (const type of ['input', 'change']) el.dispatchEvent(new Event(type, { bubbles: true }));
            if (!el.isConnected || el[prop] !== value) {
                state.reason = manualReason;
                unresolved(node, true);
                return false;
            }
            resolve(node);
            return true;
        };
        queue.items.push(run);
        if (immediate) run();
        notify();
    }
    root.MoodushLegacyAuto = { setVisible, handleSolution, unresolved, hasResult, edited, manual, decide, note, clearNotes };
    if (/\/mod\/quiz\/attempt\.php$/.test(location.pathname)) {
        root.ParamExtMoodleAutoInsert = queue;
        document.addEventListener('change', event => {
            const node = event.target.closest?.('.que');
            if (node && event.isTrusted) edited(node);
        }, true);
        chrome.storage.onChanged?.addListener(changes => {
            const change = changes.paramExtPlatformSettingsV2;
            if (changes.moodushConsentV1 || change && JSON.stringify(change.oldValue?.moodle?.autoPolicy) !==
                JSON.stringify(change.newValue?.moodle?.autoPolicy)) queue.clear();
        });
    }
})(globalThis);
