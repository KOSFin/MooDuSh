const { observeShadowRoots } = require('./stick_ui_dom_helpers.js');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');

const openeduShared = require('../js/openedu_shared.js');
const openeduParser = require('../js/openedu_parser.js');

function loadOpeneduHarness(bodyHtml, options = {}) {
    const url = options.url || 'https://courses.openedu.ru/xblock/block-v1:urfu+SoftSkills+fall_2026+type@vertical+block@34ffff8460e14adc882b0dd8665f9733';
    const extVersion = options.extensionVersion || '3.5.5';
    const dom = new JSDOM('<!doctype html><html><body>' + bodyHtml + '</body></html>', {
        url,
        runScripts: 'outside-only'
    });
    const w = dom.window;
    w.TextEncoder = TextEncoder;
    w.chrome = {
        runtime: {
            getManifest: () => ({ version: extVersion }),
            getURL: path => new URL(path, "chrome-extension://test/").href,
            onMessage: { addListener() {} },
            sendMessage: async () => ({ ok: true, status: 200, json: {} })
        },
        storage: {
            local: {
                get: (_k, cb) => { cb?.({}); return Promise.resolve({}); },
                set: (_o, cb) => { cb?.(); return Promise.resolve(); }
            },
            onChanged: { addListener() {} }
        }
    };
    w.HTMLElement.prototype.getBoundingClientRect = () => ({ width: 800, height: 30, top: 0, left: 0 });

    const capturedUnknowns = [];
    const capturedApplyEvents = [];
    const scheduledCycles = [];
    const capturedBackendIssues = [];

    w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

    const files = [
        'platform_settings',
        'openedu_rules_client',
        'openedu_shared',
        'openedu_course_api',
        'openedu_parser',
        'openedu_unknown_capture',
        ...(options.withStickUI ? ['ui/moodush_stick_ui'] : []),
        'openedu_content'
    ];

    for (const file of files) {
        let code = fs.readFileSync(require.resolve('../js/' + file + '.js'), 'utf8');
        if (file === 'openedu_content') {
            if (options.isChildFrame) {
                code = code.replace('const isTopFrame = window === window.top;', 'const isTopFrame = false;');
            }
            code = code.replace(
                '    boot();',
                `dataConsent = true; settings = window.ParamExtSettings.normalizeSettings({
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
                const origLogIssue = maybeLogBackendIssue;
                maybeLogBackendIssue = (kind, payload) => {
                    window.__capturedBackendIssues.push({ kind, payload });
                    return origLogIssue(kind, payload);
                };
                window.__test = {
                    parseQuestions,
                    isLoadingAdvApp,
                    hasAnyLoadingAdvApp,
                    resolveMatchingTargets,
                    applyMatchingTableAnswers,
                    applyVideoErrorsAppAnswers,
                    applyAnswersToQuestion,
                    requestApplyAnswers,
                    applyImportedAnswers,
                    maybeAutoApplyVerifiedAnswers,
                    runOpeneduAutoActions,
                    renderInlineWands,
                    renderShadowStick,
                    ensureShadowStickUI,
                    buildQuestionCard,
                    areAnswersAppliedToQuestion,
                    installPageMonitors,
                    getVideoErrorsAppData,
                    cleanBoundedContextNodeText,
                    extractBoundedTextInputContext,
                    getFrameSyncId: () => frameSyncId,
                    setCrossFrameApplyTimeoutMs: (ms) => { crossFrameApplyTimeoutMs = ms; },
                    getPendingCrossFrameApplyCount: () => pendingCrossFrameApplies.size,
                    setLastMergedStatsByQuestion: (st) => { lastMergedStatsByQuestion = st; },
                    setApplyAnswersOverride: (fn) => { applyAnswersToQuestion = fn; },
                    setRequestApplyOverride: (fn) => { requestApplyAnswers = fn; }
                };`
            );
        }
        w.__capturedUnknowns = capturedUnknowns;
        w.__capturedApplyEvents = capturedApplyEvents;
        w.__scheduledCycles = scheduledCycles;
        w.__capturedBackendIssues = capturedBackendIssues;
        w.__suppressCycleRun = Boolean(options.suppressCycleRun);
        w.eval(code);
    }

    return { dom, w, api: w.__test, capturedUnknowns, capturedApplyEvents, scheduledCycles, capturedBackendIssues };
}

function buildBdb2dd5cTableMarkup() {
    return `
        <div>
            <p>Соотнесите навыки с их примерами.</p>
            <table class="matching-table">
                <tbody>
                    <tr>
                        <td class="conf-text conf-header bg-grey-1"><div class="answer"><p class="text-cyan-7 center"><strong>Категория</strong></p></div></td>
                        <td class="conf-text conf-header bg-grey-1"><div class="answer"><p class="text-cyan-7 center"><strong>Примеры</strong></p></div></td>
                    </tr>
                    <tr>
                        <td class="conf-text conf-header bg-grey-1 w20"><div class="answer"><p class="center">Гибкие навыки</p></div></td>
                        <td id="id_iZTpCzKR" class="conf-answers-place conf-inputable input-place"></td>
                    </tr>
                    <tr>
                        <td class="conf-text conf-header bg-grey-1 w20"><div class="answer"><p class="center">Жёсткие навыки</p></div></td>
                        <td id="id_nCrbWFJk" class="conf-answers-place conf-inputable input-place"></td>
                    </tr>
                </tbody>
            </table>
            <div class="bg-white shadow-1">
                <header><div><p><strong>Варианты ответов</strong></p></div></header>
                <div class="answers bg-white h50">
                    <div id="id_fbYzSayN" class="answer bg-grey-1 shadow-1 mathjax-container"><p><strong>Коммуникация</strong></p></div>
                    <div id="id_o52b6E0u" class="answer bg-grey-1 shadow-1 mathjax-container"><p><strong>Программирование на Python</strong></p></div>
                    <div id="id_90htPO8x" class="answer bg-grey-1 shadow-1 mathjax-container"><p><strong>Работа в команде</strong></p></div>
                    <div id="id_ZOsI9WCG" class="answer bg-grey-1 shadow-1 mathjax-container"><p><strong>Знание SQL</strong></p></div>
                    <div id="id_coVykFNL" class="answer bg-grey-1 shadow-1 mathjax-container"><p><strong>Тайм-менеджмент</strong></p></div>
                    <div id="id_nzb98C6m" class="answer bg-grey-1 shadow-1 mathjax-container"><p><strong>Анализ данных в Excel</strong></p></div>
                </div>
            </div>
        </div>
        <div class="rightAnswerContainer"></div>
        <div class="problemVersion"><p></p></div>
    `;
}

// ============================================================================
// 1. [P1] MatchingTableVueApp / VideoErrorsApp loadingspinner mount race
// ============================================================================

test('MatchingTableVueApp with loadingspinner skips backing text_input, emits zero low_confidence/parse_failed, and mounts into drag_table on mutation', async () => {
    const html = `
        <div class="problems-wrapper" data-problem-id="block-v1:urfu+SoftSkills+fall_2026+type@problem+block@95f6320a">
            <div class="problem">
                <div>
                    <div class="adv-app" data-type="MatchingTableVueApp"><span class="loadingspinner"></span></div>
                    <div>
                        <div class="wrapper-problem-response" aria-label="Вопрос 1" role="group">
                            <div id="inputtype_95f6320a_2_1" class=" capa_inputtype  textline">
                                <div class="unanswered ">
                                    <input type="text" name="input_95f6320a_2_1" id="input_95f6320a_2_1" value="">
                                    <span class="trailing_text" id="trailing_text_95f6320a_2_1"></span>
                                    <span class="status unanswered" id="status_95f6320a_2_1"><span class="sr">нет ответа</span><span class="status-icon"></span></span>
                                    <p id="answer_95f6320a_2_1" class="answer"></p>
                                </div>
                            </div>
                        </div>
                    </div>
                    <div class="solution-span"><span id="solution_95f6320a_solution_1"></span></div>
                </div>
            </div>
        </div>`;

    const h = loadOpeneduHarness(html, { suppressCycleRun: true });
    try {
        const wrapper = h.w.document.querySelector('.problems-wrapper');
        const advApp = h.w.document.querySelector('.adv-app');
        assert.equal(h.api.isLoadingAdvApp(wrapper), true);
        assert.equal(h.api.hasAnyLoadingAdvApp(), true);
        assert.equal(openeduParser.isLoadingAdvApp(wrapper), true);

        const whileLoading = h.api.parseQuestions();
        assert.equal(whileLoading.length, 0, 'loading MatchingTableVueApp must not emit garbage text_input');
        assert.equal(h.capturedUnknowns.length, 0, 'loading MatchingTableVueApp must not trigger low_confidence or parse_failed');

        const standaloneWhileLoading = openeduParser.parseDocumentTree(h.w.document);
        assert.equal(standaloneWhileLoading.length, 0, 'openedu_parser.js must also skip loading MatchingTableVueApp');

        // Install MutationObserver and simulate Vue finishing mount (replacing spinner with table.matching-table)
        h.api.installPageMonitors();
        advApp.innerHTML = buildBdb2dd5cTableMarkup();

        await new Promise((resolve) => setTimeout(resolve, 20));
        assert.ok(
            h.scheduledCycles.some((c) => c.source === 'adv-app-mounted' && c.force === true && c.allowNetwork === true),
            'MutationObserver must schedule forced network resync when loadingspinner is replaced by table.matching-table'
        );

        assert.equal(h.api.isLoadingAdvApp(wrapper), false);
        assert.equal(h.api.hasAnyLoadingAdvApp(), false);

        const afterMount = h.api.parseQuestions();
        assert.equal(afterMount.length, 1);
        assert.equal(afterMount[0].questionType, 'drag_table');
        assert.equal(afterMount[0].options.length, 12, '2 drop cells x 6 cards = 12 candidate pairs');
        assert.ok(afterMount[0].parseConfidence >= 0.85);
        assert.equal(h.capturedUnknowns.length, 0);
    } finally {
        h.dom.window.close();
    }
});

test('Empty unmounted MatchingTableVueApp and loading VideoErrorsApp with initial-load-spinner do not emit low_confidence', () => {
    const html = `
        <div class="problems-wrapper" data-problem-id="p_empty_vue">
            <div class="problem">
                <div class="adv-app" data-type="MatchingTableVueApp"></div>
                <div class="wrapper-problem-response"><div class="capa_inputtype textline"><input type="text" name="input_e_2_1"></div></div>
            </div>
        </div>
        <div class="problems-wrapper" data-problem-id="p_loading_video">
            <div class="problem">
                <div class="adv-app" data-type="VideoErrorsApp"><span class="initial-load-spinner"></span></div>
                <div class="wrapper-problem-response"><div class="capa_inputtype textline"><input type="text" name="input_v_2_1"></div></div>
            </div>
        </div>`;

    const h = loadOpeneduHarness(html, { suppressCycleRun: true });
    try {
        assert.equal(h.api.parseQuestions().length, 0);
        assert.equal(h.capturedUnknowns.length, 0);
        assert.equal(openeduParser.parseDocumentTree(h.w.document).length, 0);
    } finally {
        h.dom.window.close();
    }
});

// ============================================================================
// 2. [P1] Multi-blank text_input without local prompt & single-blank stability
// ============================================================================

test('Multi-blank SoftSkills text_input with 4 wrapper-problem-response blocks produces 4 unique prompts, 4 distinct questionKeys (no _2/_3/_4), and parseConfidence >= 0.7', () => {
    const html = `
        <div class="problems-wrapper" data-problem-id="block-v1:urfu+SoftSkills+fall_2026+type@problem+block@82b1202be9e01b37003c">
            <h3 class="hd hd-3 problem-header">.</h3>
            <div class="problem">
                <p>Стадии развития команды по модели Б. Такмана (впишите пропущенные названия):</p>
                <p>1) Этап конфликта:
                    <div class="wrapper-problem-response" aria-label="Вопрос 2" role="group">
                        <div id="inputtype_82b1202be9e01b37003c_3_1" class=" capa_inputtype  textline">
                            <div class="unanswered ">
                                <input type="text" name="input_82b1202be9e01b37003c_3_1" id="input_82b1202be9e01b37003c_3_1" value="столкновение">
                                <span class="trailing_text" id="trailing_text_82b1202be9e01b37003c_3_1"> — проявление разногласий</span>
                                <span class="status unanswered" id="status_82b1202be9e01b37003c_3_1"><span class="sr">нет ответа</span><span class="status-icon"></span></span>
                                <p id="answer_82b1202be9e01b37003c_3_1" class="answer"></p>
                            </div>
                        </div>
                    </div>
                </p>
                <p>2) Этап выработки правил:
                    <div class="wrapper-problem-response" aria-label="Вопрос 3" role="group">
                        <div id="inputtype_82b1202be9e01b37003c_4_1" class=" capa_inputtype  textline">
                            <div class="unanswered ">
                                <input type="text" name="input_82b1202be9e01b37003c_4_1" id="input_82b1202be9e01b37003c_4_1" value="нормализация">
                                <span class="trailing_text" id="trailing_text_82b1202be9e01b37003c_4_1"> — установление норм</span>
                                <span class="status unanswered" id="status_82b1202be9e01b37003c_4_1"><span class="sr">нет ответа</span><span class="status-icon"></span></span>
                                <p id="answer_82b1202be9e01b37003c_4_1" class="answer"></p>
                            </div>
                        </div>
                    </div>
                </p>
                <p>3) Этап продуктивной работы:
                    <div class="wrapper-problem-response" aria-label="Вопрос 4" role="group">
                        <div id="inputtype_82b1202be9e01b37003c_5_1" class=" capa_inputtype  textline">
                            <div class="unanswered ">
                                <input type="text" name="input_82b1202be9e01b37003c_5_1" id="input_82b1202be9e01b37003c_5_1" value="исполнение">
                                <span class="trailing_text" id="trailing_text_82b1202be9e01b37003c_5_1"> — достижение целей</span>
                                <span class="status unanswered" id="status_82b1202be9e01b37003c_5_1"><span class="sr">нет ответа</span><span class="status-icon"></span></span>
                                <p id="answer_82b1202be9e01b37003c_5_1" class="answer"></p>
                            </div>
                        </div>
                    </div>
                </p>
                <p>4) Этап завершения проекта:
                    <div class="wrapper-problem-response" aria-label="Вопрос 5" role="group">
                        <div id="inputtype_82b1202be9e01b37003c_6_1" class=" capa_inputtype  textline">
                            <div class="unanswered ">
                                <input type="text" name="input_82b1202be9e01b37003c_6_1" id="input_82b1202be9e01b37003c_6_1" value="закрытие">
                                <span class="trailing_text" id="trailing_text_82b1202be9e01b37003c_6_1"> — расформирование команды</span>
                                <span class="status unanswered" id="status_82b1202be9e01b37003c_6_1"><span class="sr">нет ответа</span><span class="status-icon"></span></span>
                                <p id="answer_82b1202be9e01b37003c_6_1" class="answer"></p>
                            </div>
                        </div>
                    </div>
                </p>
            </div>
        </div>`;

    const h = loadOpeneduHarness(html, { suppressCycleRun: true });
    try {
        const questions = h.api.parseQuestions();
        assert.equal(questions.length, 4);

        const keys = new Set(questions.map((q) => q.questionKey));
        const prompts = new Set(questions.map((q) => q.prompt));
        assert.equal(keys.size, 4, 'all 4 blanks must have unique questionKeys');
        assert.equal(prompts.size, 4, 'all 4 blanks must have unique prompts');

        questions.forEach((q, idx) => {
            assert.equal(q.questionType, 'text_input');
            assert.ok(!/_\d+$/.test(q.questionKey), `questionKey must not have collision suffix: ${q.questionKey}`);
            assert.ok(q.parseConfidence >= 0.7, `expected confidence >= 0.7, got ${q.parseConfidence} for prompt=${q.prompt}`);
            assert.ok(q.prompt.includes('Стадии развития команды'), `prompt ${idx} should retain problem stem: ${q.prompt}`);
        });
        assert.match(questions[0].prompt, /проявление разногласий/);
        assert.match(questions[1].prompt, /установление норм/);
        assert.match(questions[2].prompt, /достижение целей/);
        assert.match(questions[3].prompt, /расформирование команды/);
        assert.equal(h.capturedUnknowns.filter((u) => u.reason === 'low_confidence').length, 0);

        // Standalone openedu_parser.js must also produce 4 distinct high-confidence questions
        const standalone = openeduParser.parseDocumentTree(h.w.document);
        assert.equal(standalone.length, 4);
        assert.equal(new Set(standalone.map((q) => q.questionKey)).size, 4);
        standalone.forEach((q) => {
            assert.ok(q.parseConfidence >= 0.7, `standalone parser conf=${q.parseConfidence}, prompt=${q.prompt}`);
        });
    } finally {
        h.dom.window.close();
    }
});

test('Multi-blank text_input without per-blank text uses shared stem + aria-label/slot marker for 4 unique keys', () => {
    const html = `
        <div class="problems-wrapper" data-problem-id="p_bare_blanks">
            <div class="problem">
                <p>Назовите четыре ключевые стадии развития проектной команды:</p>
                <div class="wrapper-problem-response" aria-label="Вопрос 2" role="group">
                    <div id="inputtype_bare_3_1" class="capa_inputtype textline"><div class="unanswered"><input type="text" name="input_bare_3_1" id="input_bare_3_1"><span class="trailing_text"></span><p class="answer"></p></div></div>
                </div>
                <div class="wrapper-problem-response" aria-label="Вопрос 3" role="group">
                    <div id="inputtype_bare_4_1" class="capa_inputtype textline"><div class="unanswered"><input type="text" name="input_bare_4_1" id="input_bare_4_1"><span class="trailing_text"></span><p class="answer"></p></div></div>
                </div>
                <div class="wrapper-problem-response" aria-label="Вопрос 4" role="group">
                    <div id="inputtype_bare_5_1" class="capa_inputtype textline"><div class="unanswered"><input type="text" name="input_bare_5_1" id="input_bare_5_1"><span class="trailing_text"></span><p class="answer"></p></div></div>
                </div>
                <div class="wrapper-problem-response" aria-label="Вопрос 5" role="group">
                    <div id="inputtype_bare_6_1" class="capa_inputtype textline"><div class="unanswered"><input type="text" name="input_bare_6_1" id="input_bare_6_1"><span class="trailing_text"></span><p class="answer"></p></div></div>
                </div>
            </div>
        </div>`;

    const h = loadOpeneduHarness(html, { suppressCycleRun: true });
    try {
        const questions = h.api.parseQuestions();
        assert.equal(questions.length, 4);
        assert.equal(new Set(questions.map((q) => q.questionKey)).size, 4);
        assert.equal(new Set(questions.map((q) => q.prompt)).size, 4);
        questions.forEach((q, idx) => {
            assert.ok(!/_\d+$/.test(q.questionKey), `no collision suffix: ${q.questionKey}`);
            assert.ok(q.parseConfidence >= 0.7);
            assert.ok(q.prompt.includes(`Вопрос ${idx + 2}`), q.prompt);
        });
        assert.equal(h.capturedUnknowns.length, 0);
    } finally {
        h.dom.window.close();
    }
});

test('Ordinary single text_input keeps exact v3.2.1 questionKey with zero regressions', () => {
    const promptText = 'Введите год основания Уральского федерального университета';
    const html = `
        <div class="problems-wrapper" data-problem-id="p_single_text">
            <div class="problem">
                <div class="wrapper-problem-response" aria-label="Вопрос 1" role="group">
                    <p>${promptText}</p>
                    <div id="inputtype_single_2_1" class="capa_inputtype textline">
                        <div class="unanswered">
                            <input type="text" name="input_single_2_1" id="input_single_2_1" value="">
                            <span class="trailing_text" id="trailing_text_single_2_1"> г.</span>
                            <p id="answer_single_2_1" class="answer"></p>
                        </div>
                    </div>
                </div>
            </div>
        </div>`;

    const expectedKey = openeduShared.buildStableQuestionKeyBase({
        sourcePath: '/xblock/block-v1:urfu+SoftSkills+fall_2026+type@vertical+block@34ffff8460e14adc882b0dd8665f9733',
        prompt: promptText,
        answerTexts: [],
        choiceCount: 1,
        textInputCount: 1,
        allowsMultipleAnswers: false
    });

    const h = loadOpeneduHarness(html, { suppressCycleRun: true });
    try {
        const questions = h.api.parseQuestions();
        assert.equal(questions.length, 1);
        assert.equal(questions[0].prompt, promptText);
        assert.equal(questions[0].questionKey, expectedKey);
    } finally {
        h.dom.window.close();
    }
});

// ============================================================================
// 3. [P1] MatchingTableVueApp (bdb2dd5c) foreign-ID fingerprint & read-back
// ============================================================================

test('MatchingTableVueApp (bdb2dd5c) applies foreign-ID fingerprint answers strictly by cellLabel + answerTitle with read-back OK and zero complex_table', () => {
    const html = `
        <div class="problems-wrapper" data-problem-id="p_bdb2dd5c">
            <div class="problem">
                <div>
                    <div class="adv-app" data-type="MatchingTableVueApp">${buildBdb2dd5cTableMarkup()}</div>
                    <div>
                        <div class="wrapper-problem-response" aria-label="Вопрос 1" role="group">
                            <div id="inputtype_bdb2dd5c_2_1" class="capa_inputtype textline">
                                <div class="unanswered">
                                    <input type="text" name="input_bdb2dd5c_2_1" id="input_bdb2dd5c_2_1" value="">
                                    <p id="answer_bdb2dd5c_2_1" class="answer"></p>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>`;

    const h = loadOpeneduHarness(html, { suppressCycleRun: true });
    try {
        const [q] = h.api.parseQuestions();
        assert.equal(q.questionType, 'drag_table');
        q.matchSource = 'fingerprint';
        q.applyMode = 'manual';

        const foreignFingerprintAnswers = [
            { answerKey: 'match:id_FOREIGN_CELL_1:id_FOREIGN_CARD_A', answerText: 'Гибкие навыки / Примеры: «Коммуникация».' },
            { answerKey: 'match:id_FOREIGN_CELL_2:id_FOREIGN_CARD_B', answerText: 'Жёсткие навыки / Примеры: Программирование на Python' }
        ];

        const ok = h.api.applyAnswersToQuestion(q, foreignFingerprintAnswers, 'set-all');
        assert.equal(ok, true);
        assert.equal(q.applyResult.applied, 2);
        assert.equal(q.applyResult.total, 2);
        assert.equal(q.applyResult.failureReason, '');

        const backing = h.w.document.getElementById('input_bdb2dd5c_2_1');
        assert.deepEqual(JSON.parse(backing.value), {
            answer: {
                id_iZTpCzKR: ['id_fbYzSayN'],
                id_nCrbWFJk: ['id_o52b6E0u']
            }
        });
        assert.ok(h.w.document.getElementById('id_iZTpCzKR').contains(h.w.document.getElementById('id_fbYzSayN')));
        assert.ok(h.w.document.getElementById('id_nCrbWFJk').contains(h.w.document.getElementById('id_o52b6E0u')));
        assert.equal(h.capturedUnknowns.filter((u) => u.reason === 'complex_table').length, 0);
        assert.equal(h.capturedApplyEvents.length, 1);
        assert.equal(h.capturedApplyEvents[0].status, 'full');
        assert.equal(h.capturedApplyEvents[0].extensionVersion, '3.5.5');
        assert.equal(h.capturedApplyEvents[0].failureReason, '');
    } finally {
        h.dom.window.close();
    }
});

test('MatchingTableVueApp safely refuses foreign/unmatched and ambiguous fingerprint answers without mutating DOM', () => {
    const html = `
        <div class="problems-wrapper" data-problem-id="p_bdb2dd5c_fail">
            <div class="problem">
                <div>
                    <div class="adv-app" data-type="MatchingTableVueApp">${buildBdb2dd5cTableMarkup()}</div>
                    <div>
                        <div class="wrapper-problem-response" aria-label="Вопрос 1" role="group">
                            <div id="inputtype_bdb2_2_1" class="capa_inputtype textline">
                                <div class="unanswered">
                                    <input type="text" name="input_bdb2_2_1" id="input_bdb2_2_1" value="">
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>`;

    const h = loadOpeneduHarness(html, { suppressCycleRun: true });
    try {
        const [q] = h.api.parseQuestions();
        const backing = h.w.document.getElementById('input_bdb2_2_1');
        q.matchSource = 'fingerprint';

        // 1. Even if raw answerKey happens to match a real local ID pair, mismatched text must NOT be blindly applied on fingerprint!
        const okForeignText = h.api.applyAnswersToQuestion(q, [
            { answerKey: 'match:id_iZTpCzKR:id_fbYzSayN', answerText: 'Чужая категория / Примеры: Несуществующий вариант' }
        ], 'set-all');
        assert.equal(okForeignText, false);
        assert.equal(backing.value, '');
        assert.equal(q.applyResult.failureReason, 'no_targets_matched');
        assert.equal(h.capturedApplyEvents.at(-1).failureReason, 'no_targets_matched');

        // 2. Ambiguous fingerprint answer (only card title, no cellLabel, on 2-cell table) -> table_mapping_ambiguous!
        const okAmbiguous = h.api.applyAnswersToQuestion(q, [
            { answerKey: 'match:id_FOREIGN_1:id_FOREIGN_A', answerText: 'Коммуникация' }
        ], 'set-all');
        assert.equal(okAmbiguous, false);
        assert.equal(backing.value, '');
        assert.equal(q.applyResult.failureReason, 'table_mapping_ambiguous');
        assert.equal(h.capturedApplyEvents.at(-1).failureReason, 'table_mapping_ambiguous');

        // 3. Simulated read-back mismatch (reactive listener wipes input.value on change) -> table_readback_mismatch!
        backing.addEventListener('change', () => { backing.value = '{"answer":{}}'; });
        const okReadback = h.api.applyAnswersToQuestion(q, [
            { answerKey: 'match:id_FOREIGN_1:id_FOREIGN_A', answerText: 'Гибкие навыки / Примеры: Коммуникация' }
        ], 'set-all');
        assert.equal(okReadback, false);
        assert.equal(q.applyResult.failureReason, 'table_readback_mismatch');
        assert.equal(h.capturedApplyEvents.at(-1).failureReason, 'table_readback_mismatch');
    } finally {
        h.dom.window.close();
    }
});

// ============================================================================
// 4. [P1] VideoErrorsApp (f1464295) parser and apply adapter
// ============================================================================

function buildF1464295Html(backingValue = '') {
    const escaped = String(backingValue).replace(/"/g, '&quot;');
    return `
        <div class="problems-wrapper" data-problem-id="block-v1:urfu+SoftSkills+fall_2026+type@problem+block@f1464295">
            <div class="problem">
                <div>
                    <div>
                        <div data-type="VideoErrorsApp" class="adv-app">
                            <div>
                                <div class="video-errors-source-video">
                                    <video></video>
                                    <p>Посмотрите видеофрагмент выступления и найдите допущенные коммуникативные ошибки.</p>
                                    <p>Укажите время и тип каждой ошибки.</p>
                                </div>
                                <div class="video-errors-find-block">
                                    <div class="video-error incorrect">
                                        <div class="remove-button"><i class="fa fa-trash"></i></div>
                                        <div class="error-number-title"><strong>Ошибка 1</strong></div>
                                        <div class="video-error-inputs">
                                            <div class="time-error">
                                                <div class="label">Время ошибки</div>
                                                <div class="error-time-block">
                                                    <div class="error-time-label">00:00</div>
                                                    <input type="range" min="0" max="120" value="0" class="error-time-input">
                                                </div>
                                            </div>
                                            <div class="type-error">
                                                <div class="label">Тип ошибки</div>
                                                <select>
                                                    <option disabled="disabled" selected value="">Выберите тип ошибки</option>
                                                    <option value="err_interrupt">Перебивание собеседника</option>
                                                    <option value="err_eye">Отсутствие зрительного контакта</option>
                                                    <option value="err_posture">Закрытая поза</option>
                                                    <option value="err_tone">Монотонный тон</option>
                                                    <option value="err_jargon">Избыточный жаргон</option>
                                                    <option value="err_pace">Слишком быстрый темп</option>
                                                    <option value="err_offtopic">Уход от темы</option>
                                                </select>
                                            </div>
                                        </div>
                                    </div>
                                    <div class="video-error incorrect">
                                        <div class="remove-button"><i class="fa fa-trash"></i></div>
                                        <div class="error-number-title"><strong>Ошибка 2</strong></div>
                                        <div class="video-error-inputs">
                                            <div class="time-error">
                                                <div class="label">Время ошибки</div>
                                                <div class="error-time-block">
                                                    <div class="error-time-label">00:00</div>
                                                    <input type="range" min="0" max="120" value="0" class="error-time-input">
                                                </div>
                                            </div>
                                            <div class="type-error">
                                                <div class="label">Тип ошибки</div>
                                                <select>
                                                    <option disabled="disabled" selected value="">Выберите тип ошибки</option>
                                                    <option value="err_interrupt">Перебивание собеседника</option>
                                                    <option value="err_eye">Отсутствие зрительного контакта</option>
                                                    <option value="err_posture">Закрытая поза</option>
                                                    <option value="err_tone">Монотонный тон</option>
                                                    <option value="err_jargon">Избыточный жаргон</option>
                                                    <option value="err_pace">Слишком быстрый темп</option>
                                                    <option value="err_offtopic">Уход от темы</option>
                                                </select>
                                            </div>
                                        </div>
                                    </div>
                                    <div class="add-error-block"><a class="add-error-button">Добавить ошибку</a></div>
                                </div>
                                <div></div>
                            </div>
                            <div class="rightAnswerContainer"></div>
                            <div class="problemVersion"></div>
                        </div>
                        <div>
                            <div class="wrapper-problem-response" aria-label="Вопрос 1" role="group">
                                <div id="inputtype_f1464295_2_1" class=" capa_inputtype  textline">
                                    <div class="incorrect ">
                                        <input type="text" name="input_f1464295_2_1" id="input_f1464295_2_1" value="${escaped}">
                                        <span class="trailing_text" id="trailing_text_f1464295_2_1"></span>
                                        <span class="status incorrect" id="status_f1464295_2_1"><span class="sr"></span><span class="status-icon"></span></span>
                                        <p id="answer_f1464295_2_1" class="answer"></p>
                                        <span></span>
                                    </div>
                                    <span class="message"></span>
                                </div>
                                <br>
                            </div>
                        </div>
                        <div class="solution-span"><span id="solution_f1464295_solution_1"></span></div>
                    </div>
                </div>
            </div>
        </div>`;
}

test('VideoErrorsApp (f1464295) is parsed as 1 clean question without generic select capture and restores JSON + range + select cleanly', async () => {
    const savedJson = JSON.stringify([
        { time: 18, type: 'Перебивание собеседника' },
        { time: 64, type: 'Отсутствие зрительного контакта' }
    ]);

    const h = loadOpeneduHarness(buildF1464295Html(), { suppressCycleRun: true });
    try {
        const questions = h.api.parseQuestions();
        assert.equal(questions.length, 1, 'VideoErrorsApp must produce exactly 1 question, not separate select questions');
        const q = questions[0];
        assert.equal(q.questionType, 'text_input');
        assert.equal(q.rawType, 'video_errors_app');
        assert.equal(q.options.length, 1);
        assert.equal(q.options[0].inputType, 'video-errors');
        assert.match(q.prompt, /Посмотрите видеофрагмент выступления/);
        assert.ok(!q.prompt.includes('Перебивание собеседника'), 'select options must not leak into prompt');
        assert.ok(q.parseConfidence >= 0.85);
        assert.equal(h.capturedUnknowns.length, 0);

        // Apply saved JSON answer (async Vue-compatible contract)
        const ok = await h.api.applyAnswersToQuestion(q, [{ answerText: savedJson }], 'set-all');
        assert.equal(ok, true);
        assert.equal(q.applyResult.applied, 2);
        assert.equal(q.applyResult.total, 2);
        assert.equal(q.applyResult.failureReason, '');

        const backing = h.w.document.getElementById('input_f1464295_2_1');
        assert.equal(backing.value, savedJson);

        const rows = Array.from(h.w.document.querySelectorAll('.video-error'));
        assert.equal(rows[0].querySelector('input[type="range"]').value, '18');
        assert.equal(rows[0].querySelector('select').value, 'err_interrupt');
        assert.equal(rows[1].querySelector('input[type="range"]').value, '64');
        assert.equal(rows[1].querySelector('select').value, 'err_eye');

        assert.equal(h.api.areAnswersAppliedToQuestion(q, [{ answerText: savedJson }]), true);
        assert.equal(h.capturedUnknowns.filter((u) => u.reason === 'apply_failed').length, 0);
        assert.equal(h.capturedApplyEvents.at(-1).status, 'full');
        assert.equal(h.capturedApplyEvents.at(-1).failureReason, '');

        // Re-parsing after apply preserves exact same questionKey and reads JSON answer
        const reparsed = h.api.parseQuestions();
        assert.equal(reparsed.length, 1);
        assert.equal(reparsed[0].questionKey, q.questionKey);
        assert.equal(reparsed[0].options[0].answerText, savedJson);
        assert.equal(reparsed[0].options[0].selected, true);
    } finally {
        h.dom.window.close();
    }
});

// ============================================================================
// 5. [P1] Telemetry: extensionVersion + failureReason + complex_table accuracy
// ============================================================================

test('apply-events emits extensionVersion and normalized failureReason across full, disabled_controls, missing_input, and non-table apply_failed', () => {
    const html = `
        <div class="problems-wrapper" data-problem-id="p_telemetry">
            <div class="problem">
                <table><tr><td>Декоративная таблица условия</td></tr></table>
                <fieldset>
                    <legend>Выберите один правильный вариант ответа на вопрос о команде</legend>
                    <input type="radio" name="r_tel" id="r_tel_0" value="a" disabled>
                    <label for="r_tel_0">Вариант Альфа</label>
                    <input type="radio" name="r_tel" id="r_tel_1" value="b">
                    <label for="r_tel_1">Вариант Бета</label>
                </fieldset>
            </div>
        </div>`;

    const h = loadOpeneduHarness(html, { suppressCycleRun: true, extensionVersion: '3.5.5' });
    try {
        const [q] = h.api.parseQuestions();
        q.matchSource = 'exact';
        q.applyMode = 'manual';

        // Disabled radio -> failureReason = disabled_controls, unknown capture = apply_failed (NOT complex_table!)
        const disabledOk = h.api.applyAnswersToQuestion(q, [{ answerText: 'Вариант Альфа' }], 'set-all');
        assert.equal(disabledOk, false);
        assert.equal(h.capturedApplyEvents.at(-1).extensionVersion, '3.5.5');
        assert.equal(h.capturedApplyEvents.at(-1).status, 'failed');
        assert.equal(h.capturedApplyEvents.at(-1).failureReason, 'disabled_controls');
        assert.equal(h.capturedUnknowns.at(-1).reason, 'apply_failed');

        // Enabled radio -> status = full, failureReason = ''
        const fullOk = h.api.applyAnswersToQuestion(q, [{ answerText: 'Вариант Бета' }], 'set-all');
        assert.equal(fullOk, true);
        assert.equal(h.capturedApplyEvents.at(-1).extensionVersion, '3.5.5');
        assert.equal(h.capturedApplyEvents.at(-1).status, 'full');
        assert.equal(h.capturedApplyEvents.at(-1).failureReason, '');

        // Detached question -> missing_input
        q.root.remove();
        const missingOk = h.api.applyAnswersToQuestion(q, [{ answerText: 'Вариант Бета' }], 'set-all');
        assert.equal(missingOk, false);
        assert.equal(h.capturedApplyEvents.at(-1).failureReason, 'missing_input');
    } finally {
        h.dom.window.close();
    }
});

// ============================================================================
// 6. Codex Review P1/P2 Regressions (spinner visibility/timeout, single-input key,
//    bounded-context privacy, VideoErrorsApp async add/remove/validation/readback)
// ============================================================================

test('P1-1: Mounted MatchingTableVueApp and VideoErrorsApp with hidden loadingspinner (display:none / hidden ancestor) parse normally', async () => {
    const html = `
        <div class="problems-wrapper" data-problem-id="p_mounted_hidden_spinner_match">
            <div class="problem">
                <div>
                    <div class="adv-app" data-type="MatchingTableVueApp">
                        <span class="loadingspinner" style="display:none"></span>
                        ${buildBdb2dd5cTableMarkup()}
                    </div>
                    <div class="wrapper-problem-response"><div class="capa_inputtype textline"><input type="text" name="input_mh_2_1" id="input_mh_2_1"></div></div>
                </div>
            </div>
        </div>
        ${buildF1464295Html().replace('<div data-type="VideoErrorsApp" class="adv-app">', '<div data-type="VideoErrorsApp" class="adv-app"><div style="display:none"><span class="loadingspinner"></span></div>')}
    `;

    const h = loadOpeneduHarness(html, { suppressCycleRun: true });
    try {
        const apps = Array.from(h.w.document.querySelectorAll('.adv-app'));
        assert.equal(apps.length, 2);
        apps.forEach((app) => {
            assert.equal(h.api.isLoadingAdvApp(app), false, `mounted ${app.getAttribute('data-type')} must not be treated as loading`);
            assert.equal(openeduParser.isLoadingAdvApp(app), false);
        });
        const questions = h.api.parseQuestions();
        assert.equal(questions.length, 2);
        const dragQ = questions.find((q) => q.questionType === 'drag_table');
        const videoQ = questions.find((q) => q.rawType === 'video_errors_app');
        assert.ok(dragQ, 'mounted MatchingTableVueApp with hidden spinner must parse as drag_table');
        assert.ok(videoQ, 'mounted VideoErrorsApp with hidden spinner must parse as video_errors_app');
        assert.equal(videoQ.questionType, 'text_input');

        // Also verify MutationObserver fires when style="display:none" hides an active spinner on an adv-app
        const spinnerDiv = h.w.document.createElement('div');
        spinnerDiv.className = 'problems-wrapper';
        spinnerDiv.innerHTML = '<div class="problem"><div class="adv-app" data-type="CustomVueApp"><span class="loadingspinner"></span></div></div>';
        h.w.document.body.appendChild(spinnerDiv);
        h.api.installPageMonitors();
        h.scheduledCycles.length = 0;
        spinnerDiv.querySelector('.loadingspinner').setAttribute('style', 'display:none');
        await new Promise((r) => setTimeout(r, 20));
        assert.ok(
            h.scheduledCycles.some((c) => c.source === 'adv-app-mounted'),
            'hiding spinner via style attribute must trigger MutationObserver resync'
        );
    } finally {
        h.dom.window.close();
    }
});

test('P1-1: Stuck loadingspinner releases loading gate after 20s visible timeout without emitting garbage text_input or low_confidence for known MatchingTableVueApp', async () => {
    const html = `
        <div class="problems-wrapper" data-problem-id="p_stuck_spinner">
            <div class="problem">
                <div>
                    <div class="adv-app" data-type="MatchingTableVueApp"><span class="loadingspinner"></span></div>
                    <div class="wrapper-problem-response" aria-label="Вопрос 1" role="group">
                        <div class="capa_inputtype textline"><div class="unanswered"><input type="text" name="input_stuck_2_1" id="input_stuck_2_1"><p class="answer"></p></div></div>
                    </div>
                </div>
            </div>
        </div>`;

    const h = loadOpeneduHarness(html, { suppressCycleRun: true });
    const realDateNow = h.w.Date.now;
    let fakeNow = 1000000;
    h.w.Date.now = () => fakeNow;
    const sentUnknownPayloads = [];
    h.w.ParamExtOpeneduRules.request = async (req) => {
        if (String(req.url).includes('/unknown-tasks')) {
            sentUnknownPayloads.push(JSON.parse(req.body));
        }
        return { status: 200 };
    };
    const cfg = { apiBaseUrl: 'https://paramext.ruka.me', apiToken: 'test-token' };
    try {
        const wrapper = h.w.document.querySelector('.problems-wrapper');
        assert.equal(h.api.isLoadingAdvApp(wrapper), true);
        assert.equal(h.api.parseQuestions().length, 0);
        await h.w.ParamExtOpeneduUnknownCapture.flush('unknown-tasks', cfg);
        assert.equal(sentUnknownPayloads.length, 0, 'stuck spinner must suppress capture before deadline');

        // Still waiting at 13s (< 20s visible budget)
        fakeNow += 13000;
        assert.equal(h.api.isLoadingAdvApp(wrapper), true, 'widget still within 20s visible wait budget');

        // Advance past MAX_ADV_APP_LOAD_WAIT_MS (20000ms)
        fakeNow += 8000;
        assert.equal(h.api.isLoadingAdvApp(wrapper), false, 'stuck widget must release loading gate after 20s visible time');
        assert.equal(h.api.hasAnyLoadingAdvApp(), false);

        // Even after timeout, visible loadingspinner on MatchingTableVueApp must NOT fall back into garbage text_input or low_confidence
        const parsedAfterTimeout = h.api.parseQuestions();
        assert.equal(parsedAfterTimeout.length, 0, 'backing text input must not be parsed as text_input while loadingspinner is still visible');
        await h.w.ParamExtOpeneduUnknownCapture.flush('unknown-tasks', cfg);
        const reasons = sentUnknownPayloads.flatMap((p) => (p.items || []).map((i) => i.reason));
        assert.equal(reasons.includes('low_confidence'), false, `stuck MatchingTableVueApp spinner must not emit low_confidence, got reasons=${JSON.stringify(reasons)}`);
    } finally {
        h.w.Date.now = realDateNow;
        h.dom.window.close();
    }
});

test('P1-2: Single text_input with trailing_text ("meters") preserves exact v3.2.1 prompt and questionKey in openedu_parser.js', () => {
    const html = `
        <div class="problem">
            <div class="wrapper-problem-response">
                <p>Calculate the result</p>
                <div class="capa_inputtype">
                    <input type="text" name="input_x_2_1">
                    <span class="trailing_text">meters</span>
                </div>
            </div>
        </div>`;

    const dom = new JSDOM('<!doctype html><html><body>' + html + '</body></html>', { url: 'https://courses.openedu.ru/test' });
    try {
        const parsed = openeduParser.parseDocument(dom.window.document);
        assert.equal(parsed.length, 1);
        assert.equal(parsed[0].prompt, 'Calculate the result');
        assert.equal(parsed[0].questionKey, 'qv2_406923e8eaafdd7f67499fe664152a15');
    } finally {
        dom.window.close();
    }
});

test('P1-2 privacy: Nested textarea, solution-span, and p.answer in preceding sibling/table cell never leak into multi-blank text_input prompt', () => {
    const html = `
        <div class="problems-wrapper" data-problem-id="p_privacy">
            <div class="problem">
                <p>Заполните показатели таблицы:</p>
                <table>
                    <tr>
                        <td>
                            Параметр A
                            <textarea>SECRET_STUDENT_DRAFT</textarea>
                            <div class="solution-span"><span>SECRET_SOLUTION_TEXT</span></div>
                            <p class="answer">SECRET_GRADED_ANSWER</p>
                            <span class="status incorrect">SECRET_STATUS</span>
                        </td>
                        <td>
                            <div class="wrapper-problem-response" aria-label="Вопрос 1" role="group">
                                <div class="capa_inputtype textline"><div class="unanswered"><input type="text" name="input_priv_2_1" id="input_priv_2_1"><span class="trailing_text"> ед.</span><p class="answer"></p></div></div>
                            </div>
                        </td>
                    </tr>
                    <tr>
                        <td>
                            Параметр B
                            <div class="solution-span"><span>SECRET_SOLUTION_B</span></div>
                            <p class="answer">SECRET_ANSWER_B</p>
                        </td>
                        <td>
                            <div class="wrapper-problem-response" aria-label="Вопрос 2" role="group">
                                <div class="capa_inputtype textline"><div class="unanswered"><input type="text" name="input_priv_3_1" id="input_priv_3_1"><span class="trailing_text"> шт.</span><p class="answer"></p></div></div>
                            </div>
                        </td>
                    </tr>
                </table>
            </div>
        </div>`;

    const h = loadOpeneduHarness(html, { suppressCycleRun: true });
    try {
        const contentQs = h.api.parseQuestions();
        const parserQs = openeduParser.parseDocumentTree(h.w.document);
        const allPrompts = [...contentQs.map((q) => q.prompt), ...parserQs.map((q) => q.prompt)];
        assert.ok(contentQs.length >= 2);
        assert.ok(parserQs.length >= 2);
        for (const prompt of allPrompts) {
            for (const secret of ['SECRET_STUDENT_DRAFT', 'SECRET_SOLUTION_TEXT', 'SECRET_GRADED_ANSWER', 'SECRET_STATUS', 'SECRET_SOLUTION_B', 'SECRET_ANSWER_B']) {
                assert.ok(!prompt.includes(secret), `leaked ${secret} into prompt: ${prompt}`);
            }
        }
        assert.ok(contentQs.some((q) => q.prompt.includes('Параметр A')));
        assert.ok(contentQs.some((q) => q.prompt.includes('Параметр B')));
    } finally {
        h.dom.window.close();
    }
});

test('P1-3 + P2-1 + P2-2: VideoErrorsApp handles async add (1->3), async remove for empty [] (2->0), rejects invalid JSON before mutation, and catches post-render backing overwrite', async () => {
    const h = loadOpeneduHarness(buildF1464295Html(), { suppressCycleRun: true });
    try {
        const app = h.w.document.querySelector('.adv-app[data-type="VideoErrorsApp"]');
        const findBlock = app.querySelector('.video-errors-find-block');
        const addBlock = app.querySelector('.add-error-block');
        const addBtn = app.querySelector('.add-error-button');
        const backing = h.w.document.getElementById('input_f1464295_2_1');

        const attachAsyncRemove = (row) => {
            row.querySelector('.remove-button').addEventListener('click', () => {
                Promise.resolve().then(() => row.remove());
            });
        };
        const templateRow = app.querySelector('.video-error').cloneNode(true);

        // Start with 1 row and async Vue-like add (Promise.resolve().then)
        const initialRows = Array.from(app.querySelectorAll('.video-error'));
        initialRows[1].remove();
        attachAsyncRemove(initialRows[0]);
        addBtn.addEventListener('click', () => {
            Promise.resolve().then(() => {
                const clone = templateRow.cloneNode(true);
                attachAsyncRemove(clone);
                findBlock.insertBefore(clone, addBlock);
            });
        });

        const [q] = h.api.parseQuestions();

        // 1. P2-1: Invalid JSON rejected BEFORE any mutation
        backing.value = '{"preserved":true}';
        const invalidOk = await h.api.applyAnswersToQuestion(q, [{ answerText: 'not json' }], 'set-all');
        assert.equal(invalidOk, false);
        assert.equal(backing.value, '{"preserved":true}', 'backing input must not be overwritten on invalid JSON');
        assert.equal(q.applyResult.applied, 0);
        assert.equal(q.applyResult.failureReason, 'no_targets_matched');
        assert.equal(h.capturedApplyEvents.at(-1).status, 'failed');
        assert.equal(h.capturedApplyEvents.at(-1).failureReason, 'no_targets_matched');

        const emptyObjOk = await h.api.applyAnswersToQuestion(q, [{ answerText: '{}' }], 'set-all');
        assert.equal(emptyObjOk, false);
        assert.equal(backing.value, '{"preserved":true}', 'empty object {} must be rejected');

        // 2. P1-3: Async add 1 -> 3 rows via Promise.resolve().then
        const threeErrors = [
            { time: 10, type: 'Перебивание собеседника' },
            { time: 35, type: 'Закрытая поза' },
            { time: 80, type: 'Уход от темы' }
        ];
        const addOk = await h.api.applyAnswersToQuestion(q, [{ answerText: JSON.stringify(threeErrors) }], 'set-all');
        assert.equal(addOk, true);
        assert.equal(q.applyResult.applied, 3);
        assert.equal(q.applyResult.total, 3);
        assert.equal(q.applyResult.failureReason, '');
        const rowsAfterAdd = Array.from(app.querySelectorAll('.video-error'));
        assert.equal(rowsAfterAdd.length, 3);
        assert.deepEqual(rowsAfterAdd.map((r) => r.querySelector('.error-time-input').value), ['10', '35', '80']);
        assert.deepEqual(rowsAfterAdd.map((r) => r.querySelector('select').value), ['err_interrupt', 'err_posture', 'err_offtopic']);
        assert.deepEqual(JSON.parse(backing.value), threeErrors);

        // 3. P2-2: Async remove 3 -> 0 rows on empty array "[]" in set-all mode
        const clearOk = await h.api.applyAnswersToQuestion(q, [{ answerText: '[]' }], 'set-all');
        assert.equal(clearOk, true);
        assert.equal(app.querySelectorAll('.video-error').length, 0);
        assert.equal(backing.value, '[]');
        assert.equal(q.applyResult.failureReason, '');
        assert.equal(h.capturedApplyEvents.at(-1).status, 'full');

        // 4. P1-3: Semantic post-render read-back catches late Vue watcher overwriting backing JSON!
        backing.addEventListener('change', () => {
            Promise.resolve().then(() => {
                backing.value = JSON.stringify([{ time: 99, type: 'Монотонный тон' }]);
            });
        });
        const overwriteOk = await h.api.applyAnswersToQuestion(q, [{ answerText: JSON.stringify([{ time: 15, type: 'Перебивание собеседника' }]) }], 'set-all');
        assert.equal(overwriteOk, false);
        assert.equal(q.applyResult.failureReason, 'table_readback_mismatch');
        assert.equal(h.capturedApplyEvents.at(-1).status, 'failed');
        assert.equal(h.capturedApplyEvents.at(-1).failureReason, 'table_readback_mismatch');
    } finally {
        h.dom.window.close();
    }
});

// ============================================================================
// 7. Codex Round-2 P1-A / P1-B Regressions
// ============================================================================

test('P1-A: applyImportedAnswers awaits async VideoErrorsApp apply and returns appliedCount=0 for invalid payloads and 1 for valid async payload', async () => {
    const h = loadOpeneduHarness(buildF1464295Html(), { suppressCycleRun: true });
    try {
        const app = h.w.document.querySelector('.adv-app[data-type="VideoErrorsApp"]');
        const findBlock = app.querySelector('.video-errors-find-block');
        const addBlock = app.querySelector('.add-error-block');
        const addBtn = app.querySelector('.add-error-button');
        const templateRow = app.querySelector('.video-error').cloneNode(true);
        app.querySelectorAll('.video-error')[1].remove();
        addBtn.addEventListener('click', () => {
            Promise.resolve().then(() => {
                findBlock.insertBefore(templateRow.cloneNode(true), addBlock);
            });
        });

        const [q] = h.api.parseQuestions();

        for (const badPayload of ['not json', '{}', '[1,2]']) {
            const raw = JSON.stringify({
                answers: [{ questionKey: q.questionKey, answers: [{ answerText: badPayload }] }]
            });
            const res = await h.api.applyImportedAnswers([{ question: q }], raw);
            assert.equal(res.entries, 1);
            assert.equal(res.matchedCount, 1);
            assert.equal(res.appliedCount, 0, `invalid payload ${badPayload} must NOT report appliedCount=1`);
        }

        const validPayload = JSON.stringify([
            { time: 12, type: 'Перебивание собеседника' },
            { time: 45, type: 'Закрытая поза' }
        ]);
        const validRaw = JSON.stringify({
            answers: [{ questionKey: q.questionKey, answers: [{ answerText: validPayload }] }]
        });
        const validRes = await h.api.applyImportedAnswers([{ question: q }], validRaw);
        assert.equal(validRes.entries, 1);
        assert.equal(validRes.matchedCount, 1);
        assert.equal(validRes.appliedCount, 1);
        assert.equal(app.querySelectorAll('.video-error').length, 2);
        assert.equal(h.w.document.getElementById('input_f1464295_2_1').value, validPayload);
    } finally {
        h.dom.window.close();
    }
});

test('P1-A: auto-apply summary and manual click handlers resolve VideoErrorsApp Promises accurately on false, rejection, and true without unhandled rejections', async () => {
    const unhandled = [];
    const onUnhandled = (reason) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);

    const h = loadOpeneduHarness(buildF1464295Html(), { suppressCycleRun: true });
    try {
        const [q] = h.api.parseQuestions();
        const validJson = JSON.stringify([
            { time: 15, type: 'Перебивание собеседника' },
            { time: 50, type: 'Закрытая поза' }
        ]);

        // 1. Auto-apply with invalid JSON -> Promise<false> -> appliedCount=0, readyCount=0, issue logged
        h.capturedBackendIssues.length = 0;
        const badAutoStats = {
            [q.questionKey]: {
                matchSource: 'exact',
                verifiedAnswers: [{ answerKey: 'bad', answerText: 'not json', count: 5 }]
            }
        };
        const badSummary = await h.api.maybeAutoApplyVerifiedAnswers([q], badAutoStats);
        assert.equal(badSummary.appliedCount, 0);
        assert.equal(badSummary.readyCount, 0);
        assert.ok(h.capturedBackendIssues.some((e) => e.kind === 'openedu_auto_apply_failed'));

        // 2. Auto-apply with valid JSON -> Promise<true> -> appliedCount=1, readyCount=1
        h.capturedBackendIssues.length = 0;
        const goodAutoStats = {
            [q.questionKey]: {
                matchSource: 'exact',
                verifiedAnswers: [{ answerKey: 'ok', answerText: validJson, count: 10 }]
            }
        };
        const goodSummary = await h.api.maybeAutoApplyVerifiedAnswers([q], goodAutoStats);
        assert.equal(goodSummary.appliedCount, 1);
        assert.equal(goodSummary.readyCount, 1);
        assert.equal(h.capturedBackendIssues.length, 0);

        // 3. Manual legacy inline & card click handlers on Promise<false> and Promise.reject
        h.capturedBackendIssues.length = 0;
        const roots = observeShadowRoots(h.w);
        h.api.renderInlineWands(badAutoStats, [q]);
        const inlineVerifiedBtn = roots[0].querySelector('.moodush-openedu-inline-action');
        assert.ok(inlineVerifiedBtn, 'inline apply button must be rendered');
        inlineVerifiedBtn.click();
        await new Promise((r) => setTimeout(r, 40));
        assert.ok(h.capturedBackendIssues.some((e) => e.kind === 'openedu_apply_failed' && e.payload?.source === 'verified'));

        // Legacy card handler with rejected Promise -> must catch cleanly and log openedu_apply_failed
        h.capturedBackendIssues.length = 0;
        h.api.setRequestApplyOverride(() => Promise.reject(new Error('simulated_async_failure')));
        const card = h.api.buildQuestionCard(q, 0, badAutoStats[q.questionKey]);
        card.querySelector('.moodush-apply-btn').click();
        await new Promise((r) => setTimeout(r, 40));
        assert.ok(h.capturedBackendIssues.some((e) => e.kind === 'openedu_apply_failed'));
        assert.equal(unhandled.length, 0, 'no unhandled Promise rejections allowed');
    } finally {
        process.off('unhandledRejection', onUnhandled);
        h.dom.window.close();
    }
});

test('P1-B: Direct p.answer and textarea siblings before multi-blank wrapper-problem-response never leak into prompt or questionKey', () => {
    const buildHtml = (secretText) => `
        <div class="problems-wrapper" data-problem-id="p_direct_sibling_leak">
            <div class="problem">
                <p>Fill the fields correctly</p>
                <p class="answer">${secretText}</p>
                <textarea>STUDENT_DRAFT_${secretText}</textarea>
                <div class="wrapper-problem-response" aria-label="Вопрос 1" role="group">
                    <div class="capa_inputtype textline"><input type="text" name="input_x_2_1" id="input_x_2_1"></div>
                </div>
                <p>Second field</p>
                <div class="wrapper-problem-response" aria-label="Вопрос 2" role="group">
                    <div class="capa_inputtype textline"><input type="text" name="input_x_3_1" id="input_x_3_1"></div>
                </div>
            </div>
        </div>`;

    const hA = loadOpeneduHarness(buildHtml('SECRET_DIRECT_ANSWER_A'), { suppressCycleRun: true });
    const hB = loadOpeneduHarness(buildHtml('SECRET_DIRECT_ANSWER_B'), { suppressCycleRun: true });
    try {
        assert.equal(hA.api.cleanBoundedContextNodeText(hA.w.document.querySelector('p.answer')), '');
        assert.equal(hA.api.cleanBoundedContextNodeText(hA.w.document.querySelector('textarea')), '');

        const contentA = hA.api.parseQuestions();
        const contentB = hB.api.parseQuestions();
        const parserA = openeduParser.parseDocument(hA.w.document);
        const parserB = openeduParser.parseDocument(hB.w.document);

        assert.equal(contentA.length, 2);
        assert.equal(parserA.length, 2);

        for (const q of [...contentA, ...parserA]) {
            assert.ok(!q.prompt.includes('SECRET_DIRECT_ANSWER_A'), `leaked p.answer into prompt: ${q.prompt}`);
            assert.ok(!q.prompt.includes('STUDENT_DRAFT_'), `leaked textarea into prompt: ${q.prompt}`);
        }
        // Keys must be completely invariant to changing direct p.answer / textarea text
        assert.deepEqual(Array.from(contentA, (q) => q.questionKey), Array.from(contentB, (q) => q.questionKey));
        assert.deepEqual(Array.from(parserA, (q) => q.questionKey), Array.from(parserB, (q) => q.questionKey));
    } finally {
        hA.dom.window.close();
        hB.dom.window.close();
    }
});

// ============================================================================
// 8. Stick UI v2 + OpenEdu adapter: Применить всё (async VideoErrorsApp) & clear labels
// ============================================================================

test('Stick UI Apply All awaits async VideoErrorsApp, reports honest applied/failed counts, and multi-answer question applies all verified via set-all with zero Добавить labels', async () => {
    const html = `
        <div class="problems-wrapper" data-problem-id="p_radio_ux">
            <div class="problem">
                <fieldset>
                    <legend>Какой метод используется для проверки фальсифицируемости?</legend>
                    <input type="radio" name="ux_radio" id="ux_r0" value="a"><label for="ux_r0">Критический эксперимент</label>
                    <input type="radio" name="ux_radio" id="ux_r1" value="b"><label for="ux_r1">Интуитивное согласие</label>
                </fieldset>
            </div>
        </div>
        <div class="problems-wrapper" data-problem-id="p_multi_ux">
            <div class="problem">
                <fieldset>
                    <legend>Выберите все верные признаки гибких навыков:</legend>
                    <input type="checkbox" name="ux_cb" id="ux_c0" value="c0"><label for="ux_c0">Коммуникация</label>
                    <input type="checkbox" name="ux_cb" id="ux_c1" value="c1"><label for="ux_c1">Работа в команде</label>
                    <input type="checkbox" name="ux_cb" id="ux_c2" value="c2"><label for="ux_c2">Неверный пункт</label>
                </fieldset>
            </div>
        </div>
        ${buildF1464295Html()}`;

    const h = loadOpeneduHarness(html, { suppressCycleRun: true, withStickUI: true });
    try {
        const questions = h.api.parseQuestions();
        assert.equal(questions.length, 3, 'should parse radio + checkbox + VideoErrorsApp');
        const qRadio = questions.find((q) => q.questionType === 'single_choice');
        const qMulti = questions.find((q) => q.questionType === 'multiple_choice');
        const qVideo = questions.find((q) => q.rawType === 'video_errors_app');
        assert.ok(qRadio && qMulti && qVideo, 'must find all three distinct question types');

        const validVideoJson = JSON.stringify([
            { time: 18, type: 'Перебивание собеседника' },
            { time: 64, type: 'Отсутствие зрительного контакта' }
        ]);

        // 1. Render with INVALID VideoErrorsApp payload -> Promise<false> must report 2 of 3 (ошибки: 1)
        const statsWithBadVideo = {
            [qRadio.questionKey]: {
                matchSource: 'exact',
                verifiedAnswers: [{ answerKey: 'r0', answerText: 'Критический эксперимент', count: 12 }]
            },
            [qMulti.questionKey]: {
                matchSource: 'exact',
                verifiedAnswers: [
                    { answerKey: 'c0', answerText: 'Коммуникация', count: 9 },
                    { answerKey: 'c1', answerText: 'Работа в команде', count: 8 }
                ],
                incorrectAnswers: [
                    { answerKey: 'c2', answerText: 'Неверный пункт', count: 4 }
                ]
            },
            [qVideo.questionKey]: {
                matchSource: 'exact',
                verifiedAnswers: [{ answerKey: 'v_bad', answerText: 'not valid json', count: 3 }]
            }
        };

        h.api.renderShadowStick(statsWithBadVideo, questions);
        const ui = h.api.ensureShadowStickUI();
        ui.openPanel();
        const sr = ui.getShadowRoot();

        // Zero "Добавить" on any button inside the Stick UI Shadow DOM
        assert.ok(!sr.textContent.includes('Добавить'), 'Stick UI must not display "Добавить" anywhere');

        const applyAllBtn = sr.querySelector('[data-testid="apply-all-btn"]');
        // P0-1: VideoErrorsApp is excluded from bulk Apply All (only radio + multi-choice are bulk-applied).
        assert.equal(applyAllBtn.textContent, 'Применить пустые (2)');

        // Multi-choice card has compact group button Все верные (2) and direct-click answer rows
        const multiCard = sr.querySelector(`[data-question-id="${qMulti.questionKey}"]`);
        assert.equal(multiCard.querySelector('[data-testid="card-apply-question-btn"]').textContent, 'Все верные (2)');
        assert.ok(multiCard.querySelector('[data-testid="apply-answer-btn"]').textContent.trim().length > 0);

        // Click Apply All -> inserts the 2 eligible questions and leaves VideoErrorsApp untouched; header shows honest "Нет доступных" (NOT fake "Всё вставлено")!
        applyAllBtn.click();
        await new Promise((r) => setTimeout(r, 80));

        const statusEl = sr.querySelector('[data-testid="apply-all-status"]');
        assert.equal(statusEl.textContent, '✓ Вставлено 2');
        assert.equal(statusEl.getAttribute('data-status'), 'ok');
        assert.equal(applyAllBtn.textContent, 'Нет доступных');
        assert.equal(h.w.document.getElementById('ux_r0').checked, true);
        assert.equal(h.w.document.getElementById('ux_c0').checked, true);
        assert.equal(h.w.document.getElementById('ux_c1').checked, true);
        assert.equal(h.w.document.getElementById('ux_c2').checked, false);

        // Manual click on VideoErrorsApp card with invalid JSON reports error honestly
        const videoCard = sr.querySelector(`[data-question-id="${qVideo.questionKey}"]`);
        videoCard.querySelector('[data-testid="apply-answer-btn"]').click();
        await new Promise((r) => setTimeout(r, 60));
        assert.equal(statusEl.getAttribute('data-status'), 'error');

        // 2. Uncheck checkboxes and test per-question group button Применить все верные (2)
        h.w.document.getElementById('ux_c0').checked = false;
        h.w.document.getElementById('ux_c1').checked = false;
        h.w.document.getElementById('ux_c2').checked = true;
        multiCard.querySelector('[data-testid="card-apply-question-btn"]').click();
        await new Promise((r) => setTimeout(r, 40));
        assert.equal(h.w.document.getElementById('ux_c0').checked, true);
        assert.equal(h.w.document.getElementById('ux_c1').checked, true);
        assert.equal(h.w.document.getElementById('ux_c2').checked, false, 'set-all clears wrong checkbox');

        // 3. Now render with VALID VideoErrorsApp JSON -> manual click on VideoErrorsApp row awaits async apply cleanly
        const statsAllValid = Object.assign({}, statsWithBadVideo, {
            [qVideo.questionKey]: {
                matchSource: 'exact',
                verifiedAnswers: [{ answerKey: 'v_ok', answerText: validVideoJson, count: 10 }]
            }
        });
        h.api.renderShadowStick(statsAllValid, questions);
        sr.querySelector(`[data-question-id="${qVideo.questionKey}"] [data-testid="apply-answer-btn"]`).click();
        await new Promise((r) => setTimeout(r, 80));

        assert.equal(statusEl.getAttribute('data-status'), 'ok');
        assert.equal(h.w.document.getElementById('input_f1464295_2_1').value, validVideoJson);
    } finally {
        h.w.MoodushStickUI?.getRegistry().getInstances().forEach((inst) => inst.destroy());
        h.dom.window.close();
    }
});

test('P1 #1: Cross-frame requestApplyAnswers / onApplyAll uses request/response protocol and handles missing-frame timeout, child false/reject, and child true honestly', async () => {
    const childHtml = `
        <div class="problems-wrapper" data-problem-id="p_iframe_child">
            <div class="problem">
                <fieldset>
                    <legend>Вопрос внутри iframe</legend>
                    <input type="radio" name="ifr_r" id="ifr_r0" value="a"><label for="ifr_r0">Верный из iframe</label>
                    <input type="radio" name="ifr_r" id="ifr_r1" value="b" disabled><label for="ifr_r1">Отключённый вариант</label>
                </fieldset>
            </div>
        </div>`;

    const parent = loadOpeneduHarness('<iframe id="child-frame"></iframe>', { suppressCycleRun: true, withStickUI: true });
    const child = loadOpeneduHarness(childHtml, { suppressCycleRun: true, isChildFrame: true });

    try {
        parent.api.setCrossFrameApplyTimeoutMs(60);

        parent.api.installPageMonitors();
        child.api.installPageMonitors();
        // Wire parent <-> child postMessage bridge
        const iframeEl = parent.w.document.getElementById('child-frame');
        const childWin = child.w;
        const parentWin = parent.w;

        // Forward messages posted to childWin into child's message event listener with source = parentProxy
        const parentProxy = {
            postMessage: (data) => {
                parentWin.dispatchEvent(new parentWin.MessageEvent('message', { data, origin: childWin.location.origin, source: childProxy }));
            }
        };
        const childProxy = {
            postMessage: (data) => {
                childWin.dispatchEvent(new childWin.MessageEvent('message', { data, origin: parentWin.location.origin, source: parentProxy }));
            }
        };
        Object.defineProperty(iframeEl, 'contentWindow', { value: childProxy, configurable: true });

        const [childQuestion] = child.api.parseQuestions();
        assert.ok(childQuestion, 'child frame parses radio question');
        const realFrameId = child.api.getFrameSyncId();

        // 1. Missing frameId -> times out cleanly and resolves false, onApplyAll reports failedCount=1
        const missingFrameQ = {
            questionKey: childQuestion.questionKey,
            domId: childQuestion.domId,
            prompt: childQuestion.prompt,
            options: childQuestion.options,
            fromIframe: true,
            frameId: 'missing-frame'
        };
        const missingStats = {
            [missingFrameQ.questionKey]: {
                matchSource: 'exact',
                verifiedAnswers: [{ answerKey: 'r0', answerText: 'Верный из iframe', count: 5 }]
            }
        };
        const missingOk = await parent.api.requestApplyAnswers(missingFrameQ, missingStats[missingFrameQ.questionKey].verifiedAnswers, 'set-all');
        assert.equal(missingOk, false, 'missing-frame must resolve false on timeout');
        assert.equal(parent.api.getPendingCrossFrameApplyCount(), 0, 'pending map cleaned up after timeout');

        parent.api.renderShadowStick(missingStats, [missingFrameQ]);
        const ui = parent.api.ensureShadowStickUI();
        ui.openPanel();
        const sr = ui.getShadowRoot();
        sr.querySelector('[data-testid="apply-all-btn"]').click();
        await new Promise((r) => setTimeout(r, 120));
        assert.equal(sr.querySelector('[data-testid="apply-all-status"]').getAttribute('data-status'), 'error');
        assert.match(sr.querySelector('[data-testid="apply-all-status"]').textContent, /ошибки: 1/);

        // 2. Real child frame returns ok:false (disabled control) -> immediate false, failedCount=1
        const realIframeQ = Object.assign({}, missingFrameQ, { frameId: realFrameId });
        const disabledStats = {
            [realIframeQ.questionKey]: {
                matchSource: 'exact',
                verifiedAnswers: [{ answerKey: 'r1', answerText: 'Отключённый вариант', count: 5 }]
            }
        };
        const disabledOk = await parent.api.requestApplyAnswers(realIframeQ, disabledStats[realIframeQ.questionKey].verifiedAnswers, 'set-all');
        assert.equal(disabledOk, false, 'disabled radio in child frame must resolve false');
        assert.equal(parent.api.getPendingCrossFrameApplyCount(), 0);

        // 3. Real child frame rejects apply Promise -> catches cleanly and replies ok:false
        const origChildApply = child.api.applyAnswersToQuestion;
        child.api.setApplyAnswersOverride(() => Promise.reject(new Error('child_apply_boom')));
        const rejectedOk = await parent.api.requestApplyAnswers(realIframeQ, missingStats[missingFrameQ.questionKey].verifiedAnswers, 'set-all');
        assert.equal(rejectedOk, false, 'rejected apply in child frame must resolve false');
        assert.equal(parent.api.getPendingCrossFrameApplyCount(), 0);

        // 4. Real child frame applies cleanly -> replies ok:true, DOM radio checked, onApplyAll shows ✓ Вставлено 1
        child.api.setApplyAnswersOverride(origChildApply);
        child.api.setLastMergedStatsByQuestion(missingStats);
        parent.api.renderShadowStick(missingStats, [realIframeQ]);
        sr.querySelector('[data-testid="apply-all-btn"]').click();
        await new Promise((r) => setTimeout(r, 80));

        assert.equal(child.w.document.getElementById('ifr_r0').checked, true, 'child iframe radio must be checked');
        assert.equal(sr.querySelector('[data-testid="apply-all-status"]').textContent, '✓ Вставлено 1');
        assert.equal(sr.querySelector('[data-testid="apply-all-status"]').getAttribute('data-status'), 'ok');
        assert.equal(parent.api.getPendingCrossFrameApplyCount(), 0);
    } finally {
        parent.w.MoodushStickUI?.getRegistry().getInstances().forEach((inst) => inst.destroy());
        parent.dom.window.close();
        child.dom.window.close();
    }
});

test('P1 #2: Overlapping incorrectAnswers and fallbackAnswers never trigger Применить подбор (1) or auto-apply Wrong, and render incorrect row as non-interactive note', async () => {
    const html = `
        <div class="problems-wrapper" data-problem-id="p_overlap_incorrect">
            <div class="problem">
                <fieldset>
                    <legend>Вопрос только с известным неверным ответом</legend>
                    <input type="radio" name="ov_r" id="ov_r0" value="bad"><label for="ov_r0">Wrong</label>
                    <input type="radio" name="ov_r" id="ov_r1" value="other"><label for="ov_r1">Other</label>
                </fieldset>
            </div>
        </div>`;

    const h = loadOpeneduHarness(html, { suppressCycleRun: true, withStickUI: true });
    try {
        const [q] = h.api.parseQuestions();
        const stats = {
            [q.questionKey]: {
                matchSource: 'exact',
                verifiedAnswers: [],
                incorrectAnswers: [{ answerKey: 'bad', answerText: 'Wrong', count: 3 }],
                fallbackAnswers: [{ answerKey: 'bad', answerText: 'Wrong', count: 7 }]
            }
        };

        h.api.renderShadowStick(stats, [q]);
        const ui = h.api.ensureShadowStickUI();
        ui.openPanel();
        const sr = ui.getShadowRoot();

        // Top Apply All button must be disabled "Применить пустые (0)", NOT "Применить подбор (1)"
        const applyAllBtn = sr.querySelector('[data-testid="apply-all-btn"]');
        assert.equal(applyAllBtn.disabled, true);
        assert.equal(applyAllBtn.textContent, 'Применить пустые (0)');

        // Popover must NOT offer a group apply button for the known-incorrect answer
        const anchor = h.w.document.querySelector('.problems-wrapper');
        ui.openPopover(q.questionKey, anchor);
        assert.equal(sr.querySelector('[data-testid="popover-quick-action"]').style.display, 'none');

        // Clicking disabled Apply All does NOT check Wrong
        applyAllBtn.click();
        await new Promise((r) => setTimeout(r, 20));
        assert.equal(h.w.document.getElementById('ov_r0').checked, false);

        // P1-9: known-incorrect row is a non-interactive informational <div role="note"> (no apply button)
        assert.equal(sr.querySelector(`[data-question-id="${q.questionKey}"] [data-source="incorrect"] [data-testid="apply-answer-btn"]`), null);
        const incorrectNote = sr.querySelector(`[data-question-id="${q.questionKey}"] [data-source="incorrect"] [data-testid="incorrect-answer-row"]`);
        assert.ok(incorrectNote, 'incorrect row must render as non-interactive note');
        assert.equal(incorrectNote.tagName, 'DIV');
        assert.equal(incorrectNote.getAttribute('role'), 'note');
        assert.ok(incorrectNote.textContent.includes('неверный'));
        incorrectNote.click();
        await new Promise((r) => setTimeout(r, 20));
        assert.equal(h.w.document.getElementById('ov_r0').checked, false, 'clicking incorrect note must never check Wrong');
    } finally {
        h.w.MoodushStickUI?.getRegistry().getInstances().forEach((inst) => inst.destroy());
        h.dom.window.close();
    }
});

test('P1 #2 (similar & course_fallback): verifiedAnswers overlapping incorrectAnswers are excluded from Применить подбор (N) and onApplyAll', async () => {
    for (const matchSource of ['similar', 'course_fallback']) {
        const html = `
            <div class="problems-wrapper" data-problem-id="p_sim_bad">
                <div class="problem">
                    <fieldset>
                        <legend>Похожий вопрос с неверным совпадением (${matchSource})</legend>
                        <input type="radio" name="sim_r" id="sim_r0" value="bad"><label for="sim_r0">Wrong</label>
                        <input type="radio" name="sim_r" id="sim_r1" value="alt"><label for="sim_r1">Other</label>
                    </fieldset>
                </div>
            </div>
            <div class="problems-wrapper" data-problem-id="p_safe_fb">
                <div class="problem">
                    <fieldset>
                        <legend>Безопасный вопрос со статистикой выбора (${matchSource})</legend>
                        <input type="radio" name="safe_r" id="safe_r0" value="good"><label for="safe_r0">Good</label>
                        <input type="radio" name="safe_r" id="safe_r1" value="other"><label for="safe_r1">Other</label>
                    </fieldset>
                </div>
            </div>`;

        const h = loadOpeneduHarness(html, { suppressCycleRun: true, withStickUI: true });
        try {
            const questions = h.api.parseQuestions();
            assert.equal(questions.length, 2);
            const qBad = questions.find((q) => q.options.some((o) => o.answerText === 'Wrong'));
            const qSafe = questions.find((q) => q.options.some((o) => o.answerText === 'Good'));
            assert.ok(qBad && qSafe);

            const applyCalls = [];
            const origRequestApply = h.api.requestApplyAnswers;
            h.api.setRequestApplyOverride((question, answers, mode) => {
                applyCalls.push({
                    questionKey: question.questionKey,
                    texts: Array.from(answers, (a) => a.answerText),
                    mode
                });
                return origRequestApply(question, answers, mode);
            });

            const stats = {
                [qBad.questionKey]: {
                    matchSource,
                    verifiedAnswers: [{ answerKey: 'bad', answerText: 'Wrong', count: 6 }],
                    incorrectAnswers: [{ answerKey: 'bad', answerText: 'Wrong', count: 2 }]
                },
                [qSafe.questionKey]: {
                    matchSource: 'exact',
                    verifiedAnswers: [],
                    fallbackAnswers: [{ answerKey: 'good', answerText: 'Good', count: 5 }]
                }
            };

            h.api.renderShadowStick(stats, questions);
            const ui = h.api.ensureShadowStickUI();
            ui.openPanel();
            const sr = ui.getShadowRoot();

            // In v3.3.0, Apply All is strictly verified-only (neither similar nor fallback is auto-applied in bulk),
            // AND overlapping incorrectAnswers are filtered out of safe buckets so Wrong is never shown as a safe similar option!
            const applyAllBtn = sr.querySelector('[data-testid="apply-all-btn"]');
            assert.equal(applyAllBtn.disabled, true);
            assert.equal(applyAllBtn.textContent, 'Применить пустые (0)', `${matchSource}: bulk Apply All must stay strictly verified-only`);

            const badCard = sr.querySelector(`[data-question-id="${qBad.questionKey}"]`);
            assert.equal(badCard.querySelector('[data-source="similar"]'), null, `${matchSource}: overlapping Wrong must be filtered from similar bucket`);
            assert.ok(badCard.querySelector('[data-source="incorrect"]'), `${matchSource}: Wrong remains only in incorrect bucket`);

            // Manual click on safe fallback answer applies Good cleanly
            const safeRow = sr.querySelector(`[data-question-id="${qSafe.questionKey}"] [data-source="fallback"] [data-testid="apply-answer-btn"]`);
            assert.ok(safeRow);
            safeRow.click();
            await new Promise((r) => setTimeout(r, 40));

            assert.equal(applyCalls.length, 1);
            assert.equal(applyCalls[0].questionKey, qSafe.questionKey);
            assert.deepEqual(applyCalls[0].texts, ['Good']);
            assert.equal(h.w.document.getElementById('sim_r0').checked, false, `${matchSource}: Wrong must NOT be checked`);
            assert.equal(h.w.document.getElementById('safe_r0').checked, true, `${matchSource}: Good must be checked`);
        } finally {
            h.w.MoodushStickUI?.getRegistry().getInstances().forEach((inst) => inst.destroy());
            h.dom.window.close();
        }
    }
});

test('P1 #2 (mixed multi-answer similar/course_fallback): drops bad candidate overlapping incorrectAnswers and applies only good candidate', async () => {
    for (const matchSource of ['similar', 'course_fallback']) {
        const html = `
            <div class="problems-wrapper" data-problem-id="p_multi_mixed">
                <div class="problem">
                    <fieldset>
                        <legend>Множественный выбор со смешанными кандидатами (${matchSource})</legend>
                        <input type="checkbox" name="mix_cb" id="mix_c0" value="bad"><label for="mix_c0">BadOption</label>
                        <input type="checkbox" name="mix_cb" id="mix_c1" value="good"><label for="mix_c1">GoodOption</label>
                        <input type="checkbox" name="mix_cb" id="mix_c2" value="other"><label for="mix_c2">OtherOption</label>
                    </fieldset>
                </div>
            </div>`;

        const h = loadOpeneduHarness(html, { suppressCycleRun: true, withStickUI: true });
        try {
            const [q] = h.api.parseQuestions();
            assert.equal(q.allowsMultipleAnswers, true);

            const applyCalls = [];
            const origRequestApply = h.api.requestApplyAnswers;
            h.api.setRequestApplyOverride((question, answers, mode) => {
                applyCalls.push({ texts: Array.from(answers, (a) => a.answerText), mode });
                return origRequestApply(question, answers, mode);
            });

            const stats = {
                [q.questionKey]: {
                    matchSource,
                    verifiedAnswers: [
                        { answerKey: 'bad', answerText: 'BadOption', count: 5 },
                        { answerKey: 'good', answerText: 'GoodOption', count: 4 }
                    ],
                    incorrectAnswers: [
                        { answerKey: 'bad', answerText: 'BadOption', count: 3 }
                    ]
                }
            };

            h.api.renderShadowStick(stats, [q]);
            const ui = h.api.ensureShadowStickUI();
            ui.openPanel();
            const sr = ui.getShadowRoot();

            // v3.3.0: similar/course_fallback is never included in bulk Apply All,
            // and BadOption overlapping incorrectAnswers is dropped from safe similar candidates (only GoodOption stays in similar bucket)
            const applyAllBtn = sr.querySelector('[data-testid="apply-all-btn"]');
            assert.equal(applyAllBtn.disabled, true);
            assert.equal(applyAllBtn.textContent, 'Применить пустые (0)');

            const similarRows = sr.querySelectorAll(`[data-question-id="${q.questionKey}"] [data-source="similar"] [data-testid="apply-answer-btn"]`);
            assert.equal(similarRows.length, 1, `${matchSource}: only GoodOption should remain in similar bucket`);
            assert.ok(similarRows[0].textContent.includes('GoodOption'));
            similarRows[0].click();
            await new Promise((r) => setTimeout(r, 40));

            assert.equal(applyCalls.length, 1);
            assert.deepEqual(applyCalls[0].texts, ['GoodOption']);
            assert.equal(h.w.document.getElementById('mix_c0').checked, false, `${matchSource}: BadOption must not be applied`);
            assert.equal(h.w.document.getElementById('mix_c1').checked, true, `${matchSource}: GoodOption must be applied`);
        } finally {
            h.w.MoodushStickUI?.getRegistry().getInstances().forEach((inst) => inst.destroy());
            h.dom.window.close();
        }
    }
});
