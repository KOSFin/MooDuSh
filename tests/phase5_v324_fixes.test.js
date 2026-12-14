const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');

const openeduShared = require('../js/openedu_shared.js');
const openeduParser = require('../js/openedu_parser.js');

function loadOpeneduHarness(bodyHtml, options = {}) {
    const url = options.url || 'https://courses.openedu.ru/xblock/block-v1:urfu+SoftSkills+fall_2026+type@vertical+block@34ffff8460e14adc882b0dd8665f9733';
    const extVersion = options.extensionVersion || '3.2.3';
    const dom = new JSDOM('<!doctype html><html><body>' + bodyHtml + '</body></html>', {
        url,
        runScripts: 'outside-only'
    });
    const w = dom.window;
    w.TextEncoder = TextEncoder;
    w.chrome = {
        runtime: {
            getManifest: () => ({ version: extVersion }),
            onMessage: { addListener() {} },
            sendMessage: async () => ({ ok: true, status: 200, json: {} })
        },
        storage: {
            local: {
                get: (_k, cb) => { cb?.({}); return Promise.resolve({}); },
                set: (_o, cb) => { cb?.(); return Promise.resolve(); }
            },
            onChanged: { addListener(listener) { w.__storageChanged = listener; } }
        }
    };
    if (typeof options.getBoundingClientRect === 'function') {
        w.HTMLElement.prototype.getBoundingClientRect = options.getBoundingClientRect;
    } else {
        w.HTMLElement.prototype.getBoundingClientRect = () => ({ width: 800, height: 30, top: 0, left: 0 });
    }
    w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

    const capturedUnknowns = [];
    const capturedApplyEvents = [];
    const scheduledCycles = [];
    const resyncCalls = [];

    const files = [
        'platform_settings',
        'openedu_rules_client',
        'openedu_shared',
        'openedu_course_api',
        'openedu_parser',
        'openedu_unknown_capture',
        'openedu_content'
    ];

    for (const file of files) {
        let code = file === 'openedu_content' && options.baseline
            ? require('node:child_process').execFileSync('git', ['show', 'b0291f7a:js/openedu_content.js'], {encoding:'utf8'})
            : fs.readFileSync(require.resolve('../js/' + file + '.js'), 'utf8');
        if (file === 'openedu_content') {
            code = code.replace(
                '    boot();',
                `settings = window.ParamExtSettings.normalizeSettings({
                    backend: { openedu: { apiBaseUrl: 'https://paramext.ruka.me', apiToken: 'test-token' } },
                    openedu: { mode: 'assist' }
                });
                const origCapture = globalThis.ParamExtOpeneduUnknownCapture.capture;
                const origEnqueue = globalThis.ParamExtOpeneduUnknownCapture.enqueue;
                globalThis.ParamExtOpeneduUnknownCapture.capture = (el, reason, cfg) => {
                    window.__capturedUnknowns.push({ el, reason });
                    return origCapture(el, reason, cfg);
                };
                globalThis.ParamExtOpeneduUnknownCapture.enqueue = (endpoint, entry, cfg) => {
                    if (endpoint === 'apply-events') window.__capturedApplyEvents.push(entry);
                    return origEnqueue(endpoint, entry, cfg);
                };
                const origScheduleCycle = scheduleCycle;
                scheduleCycle = (force, source, opts) => {
                    window.__scheduledCycles.push({ force: Boolean(force), source, allowNetwork: opts?.allowNetwork !== false });
                    if (!window.__suppressCycleRun) {
                        return origScheduleCycle(force, source, opts);
                    }
                };
                const origScheduleAdvAppResync = scheduleAdvAppResync;
                scheduleAdvAppResync = (source) => {
                    window.__resyncCalls.push({ source });
                    if (!window.__suppressResyncTimer) {
                        return origScheduleAdvAppResync(source);
                    }
                };
                window.__test = {
                    parseQuestions,
                    getAnswerOptions,
                    isQuestionCorrect,
                    installStorageSync,
                    findInputForOption,
                    syncShadowUpdateNotice,
                    ensureShadowStickUI,
                    getMatchingTableData,
                    getMatchingTableInput,
                    isMatchingTableVueDropCell,
                    resolveMatchingTargets,
                    applyMatchingTableAnswers,
                    applyAnswersToQuestion,
                    isLoadingAdvApp,
                    hasAnyLoadingAdvApp,
                    hasUnmountedKnownAdvAppSpinner,
                    installPageMonitors,
                    dispatchInputState,
                    scheduleAdvAppResync
                };`
            );
        }
        if (options.baseline && file === 'openedu_content') code = code.replace('                    syncShadowUpdateNotice,', '');
        w.__capturedUnknowns = capturedUnknowns;
        w.__capturedApplyEvents = capturedApplyEvents;
        w.__scheduledCycles = scheduledCycles;
        w.__resyncCalls = resyncCalls;
        w.__suppressCycleRun = Boolean(options.suppressCycleRun);
        w.__suppressResyncTimer = Boolean(options.suppressResyncTimer);
        w.eval(code);
    }

    return { dom, w, api: w.__test, capturedUnknowns, capturedApplyEvents, scheduledCycles, resyncCalls };
}


test('choice fallback is unique and punctuation tolerant', () => {
    const h = loadOpeneduHarness('<fieldset><label><input type="checkbox">Ёлка «дом» — лес.</label></fieldset>');
    try {
        const block = h.w.document.querySelector('fieldset');
        assert.ok(h.api.findInputForOption(block, { answerText: 'Елка "дом" - лес;' }));
        block.insertAdjacentHTML('beforeend', '<label><input type="checkbox">Елка „дом“ – лес,</label>');
        assert.equal(h.api.findInputForOption(block, { answerText: 'Елка "дом" - лес;' }), null);
    } finally { h.dom.window.close(); }
});

test('production structure 6dcce7e4 parses', () => {
 const h = loadOpeneduHarness("<div class=\"xblock xblock-student_view xblock-student_view-problem xmodule_display xmodule_CapaModule xblock-initialized\"><h2 class=\"problem-header\"></h2><div class=\"problem-progress\"><me-span class=\"weight\"><me-span class=\"points\"></me-span></me-span></div><div class=\"problem\"><p id=\"question\">Текст 1</p><textarea name=\"answer\" class=\"answer\" type=\"text\"></textarea><table class=\"answerPlaceStudent drag-table ui-sortable\"><tbody><tr><td class=\"first\"><div class=\"fixAnswer\">Текст 2</div></td><td class=\"first\"><div class=\"fixAnswer\">Текст 3</div></td><td class=\"first\"><div class=\"fixAnswer\">Текст 4</div></td><td class=\"first\"><div class=\"fixAnswer\">Текст 5</div></td></tr><tr><td class=\"first\"><div class=\"fixAnswer\">Текст 6</div></td><td class=\"cell ui-sortable\" id=\"id[id]B\"></td><td class=\"cell ui-sortable\" id=\"id2A2CDD58\"></td><td class=\"cell ui-sortable\" id=\"id8004EED5\"></td></tr></tbody></table><div id=\"allAnswers\" class=\"answerPlaceStudent ui-sortable\"><div class=\"dragAnswer\" id=\"id5C565F0A\">Текст 7</div><div class=\"dragAnswer\" id=\"id12B294B0\">Текст 8</div><div class=\"dragAnswer\" id=\"idDD[id]\">Текст 9</div></div><div class=\"student_view_json\"></div><div class=\"action\"><button class=\"check Check\"><span class=\"check-label\"></span><span class=\"sr\"></span></button><button class=\"save Save\"><span class=\"sr\"></span></button><div class=\"submission_feedback\"><me-span class=\"attempts\"></me-span></div></div></div><span></span></div>");
 try { const qs = h.api.parseQuestions(); const q = qs.find(q => q.questionType === 'drag_table'); assert.ok(q);
 const baseline = loadOpeneduHarness(h.w.document.body.innerHTML, {baseline: true});
 try {
     const old = baseline.api.parseQuestions().find(q => q.questionType === 'drag_table');
     assert.equal(q.questionKey, old.questionKey);
     assert.equal(q.questionFingerprint, old.questionFingerprint);
 } finally { baseline.dom.window.close(); }

 const cells = new Set(); const cards = new Set();
 const targets = q.options.filter(o => { const parts = o.answerKey.split(':'); if (parts.length !== 3 || cells.has(parts[1]) || cards.has(parts[2])) return false; cells.add(parts[1]); cards.add(parts[2]); return true; });
 assert.ok(targets.length > 0);
 assert.equal(h.api.applyAnswersToQuestion(q, targets, 'set-all'), true);
 assert.equal(q.applyResult.failureReason, ''); } finally { h.dom.window.close(); }
});

test('production structure 8afc84a8 parses', () => {
 const h = loadOpeneduHarness("<div class=\"problem\"><div><div class=\"adv-app\" data-type=\"MatchingTableVueApp\"><div><div><p>Текст 10</p></div><table class=\"matching-table bg-white shadow-1 border-round\"><tr class=\"\"><td class=\"conf-text conf-header bg-grey-1 w30p\"><div class=\"answer\"><p class=\"text-cyan-7 center\"><strong>Текст 11</strong></p></div></td><td class=\"conf-text conf-header bg-grey-1 w70p\"><div class=\"answer\"><p class=\"text-cyan-7 center\"><strong>Текст 12</strong></p></div></td></tr><tr class=\"\"><td class=\"conf-text conf-header bg-grey-1 w30p\"><div class=\"answer\"><p>Текст 13</p></div></td><td id=\"id_iZTpCzKR\" class=\"conf-answers-place conf-inputable input-place w70p\"></td></tr><tr class=\"\"><td class=\"conf-text conf-header bg-grey-1 w30p\"><div class=\"answer\"><p>Текст 14</p></div></td><td id=\"id_o52b6E0u\" class=\"conf-answers-place conf-inputable input-place w70p\"></td></tr><tr class=\"\"><td class=\"conf-text conf-header bg-grey-1 w30p\"><div class=\"answer\"><p>Текст 15</p></div></td><td id=\"id_nCrbWFJk\" class=\"conf-answers-place conf-inputable input-place w70p\"></td></tr><tr class=\"\"><td class=\"conf-text conf-header bg-grey-1 w30p\"><div class=\"answer\"><p>Текст 16</p></div></td><td id=\"id_ZOsI9WCG\" class=\"conf-answers-place conf-inputable input-place w70p\"></td></tr></table><div class=\"bg-white shadow-1 border-round\"><header><div><p><strong>Текст 17</strong></p></div></header><div class=\"answers bg-white h50\"><div id=\"id_fbYzSayN\" class=\"answer bg-grey-1 shadow-1 mathjax-container\"><p>Текст 18</p></div><div id=\"id_90htPO8x\" class=\"answer bg-grey-1 shadow-1 mathjax-container\"><p><span class=\"MathJax_Preview\"></span><span class=\"MathJax_SVG\" id=\"MathJax-Element-1-Frame\" role=\"application\" aria-label=\"collapsed product with 3 factors\"><svg class=\"mjx-svg-math\" role=\"img\"><g></g></svg></span><span class=\"MathJax_Preview\"></span><span class=\"MathJax_SVG\" id=\"MathJax-Element-2-Frame\" role=\"application\" aria-label=\"normal upper A normal l\"><svg class=\"mjx-svg-math\" role=\"img\"><g></g></svg></span></p></div><div id=\"id_coVykFNL\" class=\"answer bg-grey-1 shadow-1 mathjax-container\"><p>Текст 19</p></div><div id=\"id_nzb98C6m\" class=\"answer bg-grey-1 shadow-1 mathjax-container\"><p>Текст 20</p></div></div></div></div><div class=\"rightAnswerContainer\"></div><div class=\"problemVersion\"><p>Текст 21</p></div></div><div><div class=\"wrapper-problem-response\" aria-label=\"Вопрос 1\" role=\"group\"><div id=\"inputtype_[id]_2_1\" class=\" capa_inputtype  textline\"><div class=\"unanswered \"><input type=\"text\" name=\"input_[id]_2_1\" id=\"input_[id]_2_1\"></input><span class=\"trailing_text\" id=\"trailing_text_[id]_2_1\"></span><span class=\"status unanswered\" id=\"status_[id]_2_1\"><span class=\"sr\"></span><span class=\"status-icon\"></span></span><p id=\"answer_[id]_2_1\" class=\"answer\">Текст 22</p></div></div></div><div class=\"solution-span\"><span id=\"solution_[id]_solution_1\"></span></div></div></div><div class=\"action\"><input type=\"hidden\" name=\"problem_id\"></input><div class=\"problem-action-buttons-wrapper\"></div><div class=\"submit-attempt-container\"><button type=\"button\" class=\"submit btn-brand\"><span class=\"submit-label\"></span></button><div class=\"submission-feedback \" id=\"submission_feedback_[id]\"><span class=\"sr\"></span></div></div></div><div class=\"notification warning notification-gentle-alert\n      is-hidden\"><span class=\"icon fa fa-exclamation-circle\"></span><span class=\"notification-message\"></span><div class=\"notification-btn-wrapper\"><button type=\"button\" class=\"btn btn-default btn-small notification-btn review-btn sr\"></button></div></div><div class=\"notification warning notification-save\n      is-hidden\"><span class=\"icon fa fa-save\"></span><span class=\"notification-message\"></span><div class=\"notification-btn-wrapper\"><button type=\"button\" class=\"btn btn-default btn-small notification-btn review-btn sr\"></button></div></div><div class=\"notification general notification-show-answer\n      is-hidden\"><span class=\"icon fa fa-info-circle\"></span><span class=\"notification-message\"></span><div class=\"notification-btn-wrapper\"><button type=\"button\" class=\"btn btn-default btn-small notification-btn review-btn sr\"></button></div></div><span></span></div>");
 try { const qs = h.api.parseQuestions(); const q = qs.find(q => q.questionType === 'drag_table'); assert.ok(q);
 const cells = new Set(); const cards = new Set();
 const targets = q.options.filter(o => { const parts = o.answerKey.split(':'); if (parts.length !== 3 || cells.has(parts[1]) || cards.has(parts[2])) return false; cells.add(parts[1]); cards.add(parts[2]); return true; });
 assert.ok(targets.length > 0);
 assert.equal(h.api.applyAnswersToQuestion(q, targets, 'set-all'), true);
 assert.equal(q.applyResult.failureReason, ''); } finally { h.dom.window.close(); }
});

function matchingFixture(id, legacy = false) {
    return `<section><div class="${legacy ? 'matching_table' : 'adv-app'}" ${legacy ? '' : 'data-type="MatchingTableVueApp"'}><p>Задание ${id}</p><table class="${legacy ? 'conf-table' : 'matching-table'}"><tr><td class="conf-text conf-header">Строка ${id}</td><td id="cell_${id}" class="conf-answers-place conf-inputable input-place"></td></tr></table><div class="answers"><div class="${legacy ? 'conf-item' : 'answer'}" id="answer_${id}">Ответ ${id}</div></div></div><div id="matching_table_input"><input type="text" id="back_${id}"></div></section>`;
}
for (const legacy of [false, true]) {
    test(`independent matching roots and backing inputs: legacy=${legacy}`, () => {
        const h = loadOpeneduHarness('<div class="problem">' + matchingFixture('one', legacy) + matchingFixture('two', legacy) + '</div>');
        try {
            const qs = h.api.parseQuestions().filter(q => q.questionType === 'drag_table');
            assert.equal(qs.length, 2);
            for (const id of ['one', 'two']) {
                const app = h.w.document.getElementById('cell_' + id).closest('.adv-app, .matching_table');
                assert.equal(h.api.getMatchingTableInput(app).id, 'back_' + id);
                const q = qs.find(q => q.root === app);
                assert.ok(q);
                assert.equal(h.api.applyAnswersToQuestion(q, [{answerKey: 'match:cell_' + id + ':answer_' + id}], 'set-all'), true);
                assert.deepEqual(JSON.parse(h.w.document.getElementById('back_' + id).value), {answer: {['cell_' + id]: ['answer_' + id]}});
            }
        } finally { h.dom.window.close(); }
    });
}

test('update hook is optional, visible-only and cached without page mutations', async () => {
    const h = loadOpeneduHarness('<p>Page</p>');
    try {
        await h.api.syncShadowUpdateNotice();
        let checks = 0;
        let info;
        let opts;
        let isOpen = false;
        const ui = {ensureMounted() {}, getState: () => ({isOpen, isHidden: false}), setUpdateInfo: value => { info = value; }};
        h.w.MoodushStickUI = {createMoodushStickUI: options => {opts = options; return ui;}};
        h.w.MoodushUpdateNotice = {checkForUpdate: async () => { checks++; return {version:'3.2.4'}; }, dismiss() {}};
        h.api.ensureShadowStickUI();
        const before = h.w.document.body.innerHTML;
        await h.api.syncShadowUpdateNotice();
        assert.equal(checks, 0);
        isOpen = true;
        await h.api.syncShadowUpdateNotice();
        await h.api.syncShadowUpdateNotice();
        assert.equal(checks, 1);
        assert.equal(info.version, '3.2.4');
        assert.equal(typeof opts.onDismissUpdate, 'function');
        assert.equal(h.w.document.body.innerHTML, before);
    } finally { h.dom.window.close(); }
});

test('one matching table retains problem root and stable question key', () => {
    const html = '<div class="problem">' + matchingFixture('single') + '</div>';
    const first = loadOpeneduHarness(html);
    const second = loadOpeneduHarness(html);
    try {
        const a = first.api.parseQuestions();
        const b = second.api.parseQuestions();
        assert.equal(a.length, 1);
        assert.equal(a[0].root, first.w.document.querySelector('.problem'));
        assert.equal(a[0].questionKey, b[0].questionKey);
    } finally { first.dom.window.close(); second.dom.window.close(); }
});

for (const type of ['radio', 'checkbox']) {
    test(`text fallback applies through option resolution: ${type}`, () => {
        const h = loadOpeneduHarness(`<fieldset><legend>Вопрос</legend><label><input type="${type}" name="choice">Ёлка «дом» — лес.</label><label><input type="${type}" name="choice">Другой ответ</label></fieldset>`);
        try {
            const [q] = h.api.parseQuestions();
            assert.ok(q);
            assert.equal(h.api.applyAnswersToQuestion(q, [{answerText: 'Елка "дом" - лес;'}], 'set-all'), true);
            assert.equal(h.w.document.querySelector('input').checked, true);
        } finally { h.dom.window.close(); }
    });
}

test('already checked visible verified subset succeeds with absent randomized answers', () => {
    const h = loadOpeneduHarness('<fieldset><legend>Пул</legend><label><input type="checkbox" name="pool" checked>Первый</label><label><input type="checkbox" name="pool">Второй</label></fieldset>');
    try {
        const [q] = h.api.parseQuestions();
        const answers = [{answerText:'Первый'}, {answerText:'Второй'}, {answerText:'Отсутствует в пуле'}];
        assert.equal(h.api.applyAnswersToQuestion(q, answers, 'add'), false);
        assert.equal(q.applyResult.applied, 2);
        assert.equal(q.applyResult.total, 3);
        assert.equal(q.applyResult.failureReason, 'partial_apply');
        q.root.insertAdjacentHTML('beforeend', '<label><input type="checkbox" name="pool">Отсутствует в пуле</label>');
        assert.equal(h.api.applyAnswersToQuestion(q, answers, 'add'), true);
        assert.equal(q.applyResult.applied, 3);
        assert.equal(q.applyResult.total, 3);
        assert.equal(q.applyResult.failureReason, '');
    } finally { h.dom.window.close(); }
});

test('multi-table missing input cannot borrow foreign prompted text input', () => {
    const html = '<div class="problem">' + matchingFixture('one') + matchingFixture('two').replace('<div id="matching_table_input"><input type="text" id="back_two"></div>', '')
        + '<div class="wrapper-problem-response"><p>Обычный вопрос</p><input type="text" id="foreign_text"></div></div>';
    const h = loadOpeneduHarness(html);
    try { assert.equal(h.api.getMatchingTableInput(h.w.document.getElementById('cell_two').closest('.adv-app')), null); }
    finally { h.dom.window.close(); }
});

test('flat sibling labels never borrow the first input in a shared parent', () => {
    const h = loadOpeneduHarness('<fieldset><input type="checkbox"><label>Другой</label><input type="checkbox"><label>Ёлка.</label></fieldset>');
    try { assert.equal(h.api.findInputForOption(h.w.document.querySelector('fieldset'), {answerText:'Елка;'}), null); }
    finally { h.dom.window.close(); }
});

test('decorative matching_table does not split a single valid widget', () => {
    const h = loadOpeneduHarness('<div class="problem">' + matchingFixture('only') + '<div class="matching_table">Decoration</div></div>');
    try {
        const qs = h.api.parseQuestions().filter(q => q.questionType === 'drag_table');
        assert.equal(qs.length, 1);
        assert.equal(qs[0].root, h.w.document.querySelector('.problem'));
    } finally { h.dom.window.close(); }
});

test('multi-table correctness uses its own sibling feedback', () => {
    const h = loadOpeneduHarness('<div class="problem">' + matchingFixture('one').replace('</section>', '<span class="status incorrect">Неверно</span></section>')
        + matchingFixture('two').replace('</section>', '<span class="status correct">Верно</span></section>') + '</div>');
    try {
        const apps = h.w.document.querySelectorAll('.adv-app');
        assert.equal(h.api.isQuestionCorrect(apps[0]), false);
        assert.equal(h.api.isQuestionCorrect(apps[1]), true);
    } finally { h.dom.window.close(); }
});

test('real Shadow toggle uses Item 111 contract and synchronizes dismissal from storage', async () => {
    const h = loadOpeneduHarness('<p>Page</p>');
    try {
        h.w.eval(fs.readFileSync(require.resolve('../js/ui/moodush_stick_ui.js'), 'utf8'));
        let ui, opts, info, request, dismissed;
        const create = h.w.MoodushStickUI.createMoodushStickUI;
        h.w.MoodushStickUI.createMoodushStickUI = options => {
            opts = options; ui = create(options); ui.setUpdateInfo = value => { info = value; }; return ui;
        };
        h.w.MoodushUpdateNotice = {
            checkForExtensionUpdate: async options => { request = options; return {latestVersion:'3.2.4'}; },
            dismissExtensionUpdate: async (...args) => { dismissed = args; }
        };
        h.api.installStorageSync();
        h.api.ensureShadowStickUI();
        assert.equal(request, undefined);
        const host = [...h.w.document.querySelectorAll('*')].find(el => el.shadowRoot?.querySelector('.ms-toggle'));
        assert.ok(host);
        host.shadowRoot.querySelector('.ms-toggle').click();
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(request.baseUrl, 'https://paramext.ruka.me');
        assert.equal(request.currentVersion, '3.2.3');
        assert.equal(request.storage, h.w.chrome.storage.local);
        assert.equal(info.latestVersion, '3.2.4');
        opts.onDismissUpdate('3.2.4');
        assert.equal(dismissed[0], '3.2.4');
        assert.equal(dismissed[1], h.w.chrome.storage.local);
        assert.equal(info, null);
        ui.destroy();
    } finally { h.dom.window.close(); }
});

test('storage dismissal immediately clears cached notice in open stick', async () => {
    const h = loadOpeneduHarness('');
    try {
        let info;
        h.w.MoodushStickUI = {createMoodushStickUI: () => ({ensureMounted(){},getState:()=>({isOpen:true,isHidden:false}),setUpdateInfo:value=>{info=value;}})};
        h.w.MoodushUpdateNotice = {checkForExtensionUpdate:async()=>({latestVersion:'3.2.4'})};
        h.api.ensureShadowStickUI(); h.api.installStorageSync();
        await h.api.syncShadowUpdateNotice();
        assert.equal(info.latestVersion, '3.2.4');
        await h.w.__storageChanged({moodush_dismissed_update_version:{newValue:'3.2.4'}}, 'local');
        assert.equal(info, null);
        await h.api.syncShadowUpdateNotice();
        assert.equal(info, null);
    } finally { h.dom.window.close(); }
});

test('update hook suppresses inline panels and backs off after network failure', async () => {
    const h = loadOpeneduHarness('');
    try {
        let inlineOnly = true;
        let calls = 0;
        h.w.MoodushStickUI = {createMoodushStickUI:()=>({ensureMounted(){},getState:()=>({isOpen:true,isHidden:false,inlineOnly}),setUpdateInfo(){}})};
        h.w.MoodushUpdateNotice = {checkForExtensionUpdate:async()=>{ calls++; throw new Error('offline'); }};
        h.api.ensureShadowStickUI();
        await h.api.syncShadowUpdateNotice();
        assert.equal(calls, 0);
        inlineOnly = false;
        await h.api.syncShadowUpdateNotice();
        await h.api.syncShadowUpdateNotice();
        assert.equal(calls, 1);
    } finally { h.dom.window.close(); }
});
