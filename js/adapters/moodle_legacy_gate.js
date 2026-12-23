(function (root) {
    'use strict';
    const parser =
        typeof module !== 'undefined' ? require('./moodle_v2_parser.js') : root.MoodushMoodleV2Parser;
    const legacy = new Set([
        'multichoice',
        'multichoiceset',
        'truefalse',
        'shortanswer',
        'numerical',
        'match',
        'multianswer',
        'gapselect',
        'gapfill',
        'coderunner',
    ]);
    function owner(stage, doc, settings) {
        if (!stage || settings.enabled === false) return 'none';
        if (['view', 'summary'].includes(stage)) return settings.providerMode === 'moodush' ? 'none' : 'legacy';
        if (settings.providerMode === 'syncshare') return 'legacy';
        if (settings.providerMode === 'moodush') return stage === 'attempt' ? 'moodush' : 'none';
        if (stage === 'review') return 'legacy';
        const types = parser
            .nodes(doc)
            .map(parser.typeOf)
            .filter((t) => !['essay', 'description'].includes(t));
        return types.length && types.every((t) => !legacy.has(t) && parser.supported.includes(t))
            ? 'moodush'
            : 'legacy';
    }
    function publicOptions(raw = {}, facade = root.MoodushSettingsFacade, consent) {
        const safe = facade?.toPublicSettings?.(raw);
        const m = raw.moodle || {};
        const hotkey = [m.hotkey, m.wandHotkey].find(
            (k) => typeof k === 'string' && k.trim() && !/(?:^|\+)\s*esc(?:ape)?\s*$/i.test(k),
        );
        const enabled = consent?.accepted === true && raw.platforms?.moodle?.enabled === true && m.enabled !== false;
        return {
            enabled,
            providerMode: ['syncshare', 'moodush'].includes(m.providerMode) ? m.providerMode : 'auto',
            displayMode: m.displayMode === 'sidebar' ? 'sidebar' : 'popover',
            hotkey: hotkey || 'Alt+KeyS',
            mode: m.mode || 'wand',
            autoInsertOnLoad: m.autoInsertOnLoad !== false,
            insertHotkey: m.insertHotkey || 'Alt+KeyA',
            autoPolicy: m.autoPolicy,
            autoAdvanceDelayMs: safe?.moodle?.autoAdvanceDelayMs ??
                (Number.isFinite(m.autoAdvanceDelayMs) ? Math.min(60000, Math.max(0, Math.round(m.autoAdvanceDelayMs))) : 1500),
            nextButtonText: m.nextButtonText || 'Следующая страница',
            collectEnabled: enabled,
            screenshotButtonEnabled: m.screenshotButtonEnabled === true,
            connected: !!(safe?.backend?.openedu?.hasToken ?? raw.backend?.openedu?.hasToken),
        };
    }
    // Legacy is an immediate webpack entry point. Remove all three static registrations on
    // attempt/review. Only import the packaged modules after the decision is final.
    function createGate(load = (path) => import(root.chrome.runtime.getURL(path))) {
        let claimed, commons;
        return async function claim(stage, doc, settings, signal) {
            const wanted = owner(stage, doc, settings);
            if (signal.aborted || wanted === 'none') return 'none';
            if (claimed === 'legacy') return wanted === 'legacy' ? 'legacy' : 'none';
            if (wanted === 'legacy') {
                // The shared chunk only registers factories. Claim the page immediately
                // before starting the entry point, including while its import is pending.
                try {
                    await (commons ||= load('js/commons.js'));
                    if (signal.aborted) return 'none';
                    claimed = 'legacy';
                    if (stage === 'view' || stage === 'summary') {
                        await load(stage === 'view' ? 'js/quiz_board.js' : 'js/quiz_overview.js');
                        return claimed;
                    }
                    await load('js/quiz_attempt.js');
                    // Once the entry point has run, its companion owns legacy hotkeys,
                    // disabled-state cleanup and popup replies for this document.
                    await load('js/content_logic.js');
                } catch {
                    // A failed import must neither create a second UI nor prevent collection.
                    return 'none';
                }
            } else claimed = wanted;
            return wanted;
        };
    }
    // Recheck after asynchronous imports or network waits on board and summary pages.
    async function legacyEnabled() {
        const key = root.MoodushSettingsFacade.STORAGE_KEY;
        const data = await root.chrome.storage.local.get([key, 'moodushConsentV1']);
        const settings = publicOptions(data[key], undefined, data.moodushConsentV1);
        return settings.enabled && settings.providerMode !== 'moodush';
    }
    const api = { owner, createGate, publicOptions, legacyEnabled };
    if (typeof module !== 'undefined') module.exports = api;
    else root.MoodushMoodleLegacyGate = api;
})(globalThis);
