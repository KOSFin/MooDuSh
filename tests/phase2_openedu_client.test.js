const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');

const openeduShared = require('../js/openedu_shared.js');
const openeduParser = require('../js/openedu_parser.js');

function loadOpeneduPage(bodyHtml, options = {}) {
    const url = options.url || 'https://courses.openedu.ru/xblock/block-v1:urfu+TEST+fall_2026+type@vertical+block@1234567890abcdef1234567890abcdef';
    const dom = new JSDOM('<!doctype html><html><body>' + bodyHtml + '</body></html>', {
        url,
        runScripts: 'outside-only'
    });
    const w = dom.window;
    w.TextEncoder = TextEncoder;
    w.chrome = {
        runtime: {
            getManifest: () => ({ version: '3.2.0' }),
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
        let code = fs.readFileSync(require.resolve('../js/' + file + '.js'), 'utf8');
        if (file === 'openedu_content') {
            code = code.replace(
                '    boot();',
                `dataConsent = true; settings = window.ParamExtSettings.normalizeSettings({
                    backend: { openedu: { apiBaseUrl: 'https://paramext.ruka.me', apiToken: 'test-token' } },
                    openedu: { mode: 'assist' }
                });
                window.__test = {
                    textOf,
                    promptTextOf,
                    parseQuestions,
                    resolveTargetOptions,
                    applyAnswersToQuestion,
                    requestApplyAnswers,
                    maybeAutoApplyVerifiedAnswers,
                    areAnswersAppliedToQuestion,
                    findMatchingTableProblemRoot,
                    pushAttemptSnapshot,
                    failedApplyQuestionKeys,
                    failedApplyContextByQuestionKey,
                    setPostWithRetry: (fn) => { postWithRetry = fn; }
                };`
            );
        }
        w.eval(code);
    }
    return { dom, w, api: w.__test };
}

// ============================================================================
// 1. [P0] MathJax v2 SVG (PHISMECHEXP), MathJax v3, KaTeX, and mixed options
// ============================================================================

test('MathJax v2 SVG PHISMECHEXP extracts TeX matching raw LaTeX and applies cleanly without svg:h hashes', () => {
    const mathJaxHtml = `
        <div class="problems-wrapper" data-problem-id="p_phys_1">
            <div class="problem">
                <fieldset>
                    <legend id="id_2_1-legend" class="response-fieldset-legend field-group-hd">
                        При
                        <span class="MathJax_Preview"></span>
                        <span class="MathJax_SVG" id="MathJax-Element-9-Frame" role="application" aria-label="t equals 0">
                            <svg class="mjx-svg-math" role="img"><g><g class="mjx-svg-mrow"><use></use></g></g></svg>
                        </span>
                        <script type="math/tex" id="MathJax-Element-9">t=0</script>
                        выберите амплитуду
                        <span class="MathJax_Preview"></span>
                        <span class="MathJax_SVG" id="MathJax-Element-10-Frame" role="application" aria-label="normal upper Delta x">
                            <svg class="mjx-svg-math" role="img"><g><use></use></g></svg>
                        </span>
                        <script type="math/tex" id="MathJax-Element-10">\\Delta x</script>
                    </legend>
                    <div class="field">
                        <input type="radio" name="input_phys_2_1" id="input_phys_choice_0" value="choice_0">
                        <label for="input_phys_choice_0">
                            <span class="MathJax_Preview"></span>
                            <span class="MathJax_SVG" id="MathJax-Element-30-Frame" role="application" aria-label="upper A">
                                <svg class="mjx-svg-math" role="img"><g><use></use></g></svg>
                            </span>
                            <script type="math/tex" id="MathJax-Element-30">A</script>
                        </label>
                    </div>
                    <div class="field">
                        <input type="radio" name="input_phys_2_1" id="input_phys_choice_1" value="choice_1">
                        <label for="input_phys_choice_1">
                            <span class="MathJax_Preview"></span>
                            <span class="MathJax_SVG" id="MathJax-Element-31-Frame" role="application" aria-label="lamda slash 2">
                                <svg class="mjx-svg-math" role="img"><g><use></use></g></svg>
                            </span>
                            <script type="math/tex" id="MathJax-Element-31">\\lambda / 2</script>
                        </label>
                    </div>
                </fieldset>
            </div>
        </div>`;

    const rawTexHtml = `
        <div class="problems-wrapper" data-problem-id="p_phys_1">
            <div class="problem">
                <fieldset>
                    <legend id="id_2_1-legend" class="response-fieldset-legend field-group-hd">
                        При \\(t=0\\) выберите амплитуду \\(\\Delta x\\)
                    </legend>
                    <div class="field">
                        <input type="radio" name="input_phys_2_1" id="input_phys_choice_0" value="choice_0">
                        <label for="input_phys_choice_0">\\(A\\)</label>
                    </div>
                    <div class="field">
                        <input type="radio" name="input_phys_2_1" id="input_phys_choice_1" value="choice_1">
                        <label for="input_phys_choice_1">\\(\\lambda / 2\\)</label>
                    </div>
                </fieldset>
            </div>
        </div>`;

    const pLive = loadOpeneduPage(mathJaxHtml);
    const pRaw = loadOpeneduPage(rawTexHtml);
    try {
        const liveQuestions = pLive.api.parseQuestions();
        const rawQuestions = pRaw.api.parseQuestions();

        assert.equal(liveQuestions.length, 1);
        assert.equal(rawQuestions.length, 1);

        const qLive = liveQuestions[0];
        const qRaw = rawQuestions[0];

        assert.ok(!qLive.prompt.includes('svg:'), 'MathJax SVG must not produce svg:h token in prompt');
        assert.equal(qLive.prompt, qRaw.prompt);
        assert.deepEqual(
            Array.from(qLive.options, (o) => o.answerText),
            Array.from(qRaw.options, (o) => o.answerText)
        );
        assert.deepEqual(Array.from(qLive.options, (o) => o.answerText), ['A', 'λ / 2']);
        assert.equal(qLive.questionKey, qRaw.questionKey);
        assert.equal(qLive.questionFingerprint, qRaw.questionFingerprint);

        // Apply using raw TeX answer from virtual DOM / DB: "\(A\)"
        const resolved = pLive.api.resolveTargetOptions(qLive.options, [{ answerText: '\\(A\\)' }]);
        assert.equal(resolved.length, 1);
        assert.equal(resolved[0].answerText, 'A');

        const applied = pLive.api.applyAnswersToQuestion(qLive, [{ answerText: '\\(A\\)' }], 'add');
        assert.equal(applied, true);
        assert.equal(qLive.applyResult.applied, 1);
        assert.equal(qLive.applyResult.total, 1);
        assert.equal(pLive.w.document.getElementById('input_phys_choice_0').checked, true);

        // Verify openedu_parser.js extracts identical MathJax v2 text too
        const parsedByStandalone = openeduParser.parseDocumentTree(pLive.w.document);
        assert.equal(parsedByStandalone.length, 1);
        assert.equal(parsedByStandalone[0].answers[0].answerText, 'A');
        assert.equal(parsedByStandalone[0].answers[1].answerText, 'λ / 2');
    } finally {
        pLive.dom.window.close();
        pRaw.dom.window.close();
    }
});

test('MathJax v2 aria-label fallback, MathJax v3 mjx-container, and KaTeX annotation extraction work without script tag', () => {
    const html = `
        <div class="problems-wrapper" data-problem-id="p_math_fallbacks">
            <div class="problem">
                <fieldset>
                    <legend>Выберите правильную формулу энергии</legend>
                    <div class="field">
                        <input type="radio" name="m_choice" id="m0" value="0">
                        <label for="m0">
                            <span class="MathJax_SVG" aria-label="lamda slash 2"><svg class="mjx-svg-math"><g><use></use></g></svg></span>
                        </label>
                    </div>
                    <div class="field">
                        <input type="radio" name="m_choice" id="m1" value="1">
                        <label for="m1">
                            <mjx-container><svg><g></g></svg><mjx-assistive-mml><math><mi>E</mi><mo>=</mo><mi>m</mi><msup><mi>c</mi><mn>2</mn></msup></math></mjx-assistive-mml></mjx-container>
                        </label>
                    </div>
                    <div class="field">
                        <input type="radio" name="m_choice" id="m2" value="2">
                        <label for="m2">
                            <span class="katex"><span class="katex-mathml"><math><semantics><annotation encoding="application/x-tex">\\Delta x</annotation></semantics></math></span><span class="katex-html" aria-hidden="true">Δx</span></span>
                        </label>
                    </div>
                </fieldset>
            </div>
        </div>`;

    const p = loadOpeneduPage(html);
    try {
        const qs = p.api.parseQuestions();
        assert.equal(qs.length, 1);
        assert.deepEqual(Array.from(qs[0].options, (o) => o.answerText), ['lamda slash 2', 'E=mc2', 'Δ x']);
        assert.ok(qs[0].options.every((o) => !o.answerText.includes('svg:')));
    } finally {
        p.dom.window.close();
    }
});

test('Mixed text + img options disambiguate identical captions while preserving unique text keys', () => {
    const html = `
        <div class="problems-wrapper" data-problem-id="p_mixed_same">
            <div class="problem">
                <fieldset>
                    <legend>Выберите правильный график ускорения</legend>
                    <div class="field">
                        <input type="radio" name="img_same" id="s0" value="0">
                        <label for="s0">Рис. <img src="/assets/graph_1.png"></label>
                    </div>
                    <div class="field">
                        <input type="radio" name="img_same" id="s1" value="1">
                        <label for="s1">Рис. <img src="/assets/graph_2.png"></label>
                    </div>
                </fieldset>
            </div>
        </div>
        <div class="problems-wrapper" data-problem-id="p_mixed_unique">
            <div class="problem">
                <fieldset>
                    <legend>Выберите схему с уникальной подписью</legend>
                    <div class="field">
                        <input type="radio" name="img_uniq" id="u0" value="0">
                        <label for="u0">Схема А <img src="/assets/a.png"></label>
                    </div>
                    <div class="field">
                        <input type="radio" name="img_uniq" id="u1" value="1">
                        <label for="u1">Схема Б <img src="/assets/b.png"></label>
                    </div>
                </fieldset>
            </div>
        </div>`;

    const p = loadOpeneduPage(html);
    try {
        const qs = p.api.parseQuestions();
        assert.equal(qs.length, 2);
        assert.deepEqual(Array.from(qs[0].options, (o) => o.answerText), ['Рис. img:graph_1.png', 'Рис. img:graph_2.png']);
        assert.deepEqual(Array.from(qs[1].options, (o) => o.answerText), ['Схема А', 'Схема Б']);

        const applied = p.api.applyAnswersToQuestion(qs[0], [{ answerText: 'Рис. img:graph_2.png' }], 'add');
        assert.equal(applied, true);
        assert.equal(p.w.document.getElementById('s1').checked, true);
        assert.equal(p.w.document.getElementById('s0').checked, false);
    } finally {
        p.dom.window.close();
    }
});

// ============================================================================
// 2. [P1] Multi-select (e68eca9e sel=6 inline, 4c4c211f sel=3) & text root (66600a71)
// ============================================================================

test('Multi-select inline (e68eca9e: 6 inline selects) parses 6 independent questions and applies 1/1 full_success each', () => {
    const blocks = Array.from({ length: 6 }, (_, i) => `
        <p>Утверждение номер ${i + 1} о жизненном цикле проекта и рисках:</p>
        <div class="inline" aria-label="Вопрос ${i + 1}" role="group">
            <div class="inputtype option-input inline">
                <select name="input_opd_${i + 2}_1" id="input_opd_${i + 2}_1">
                    <option value="option_${i + 2}_dummy_default">Выберите ответ</option>
                    <option value="Верно">Верно</option>
                    <option value="Неверно">Неверно</option>
                </select>
                <div class="indicator-container"><span class="status unanswered" id="status_opd_${i + 2}_1"><span class="sr">нет ответа</span><span class="status-icon"></span></span></div>
                <p class="answer" id="answer_opd_${i + 2}_1"></p>
            </div>
        </div>
    `).join('');

    const html = `
        <div id="problem_opd_6" class="problems-wrapper" role="group">
            <h3 class="hd hd-3 problem-header">Оценка утверждений</h3>
            <div class="problem"><div>${blocks}</div></div>
        </div>`;

    const p = loadOpeneduPage(html);
    try {
        const qs = p.api.parseQuestions();
        assert.equal(qs.length, 6);
        const keys = new Set(qs.map((q) => q.questionKey));
        assert.equal(keys.size, 6, 'all 6 inline select questions must have distinct questionKeys');

        qs.forEach((q, idx) => {
            assert.equal(q.questionType, 'select');
            assert.match(q.prompt, new RegExp(`Утверждение номер ${idx + 1}`));
            assert.equal(q.root.querySelectorAll('select').length, 1);
            const targetText = idx % 2 === 0 ? 'Верно' : 'Неверно';
            const ok = p.api.applyAnswersToQuestion(q, [{ answerText: targetText }], 'set-all');
            assert.equal(ok, true);
            assert.equal(q.applyResult.applied, 1);
            assert.equal(q.applyResult.total, 1);
            assert.equal(p.w.document.getElementById(`input_opd_${idx + 2}_1`).value, targetText);
        });
    } finally {
        p.dom.window.close();
    }
});

test('Multi-select wrapper-problem-response (4c4c211f: 3 selects with 3 options each) parses and applies 1/1 full_success', () => {
    const blocks = Array.from({ length: 3 }, (_, i) => `
        <p>Этап проекта ${i + 1}: выберите подходящий инструмент планирования</p>
        <div class="wrapper-problem-response" aria-label="Вопрос ${i + 1}" role="group">
            <div class="inputtype option-input ">
                <select name="input_4c_${i + 2}_1" id="input_4c_${i + 2}_1">
                    <option value="">Выберите...</option>
                    <option value="opt_a">Диаграмма Ганта</option>
                    <option value="opt_b">Матрица RACI</option>
                    <option value="opt_c">Реестр рисков</option>
                </select>
                <div class="indicator-container"><span id="status_4c_${i + 2}_1" class="unanswered"><span class="sr"></span><span class="status-icon"></span></span></div>
                <p class="answer" id="answer_4c_${i + 2}_1"></p>
            </div>
        </div>
    `).join('');

    const html = `<div class="problems-wrapper" data-problem-id="p_4c4c211f"><div class="problem"><div>${blocks}</div></div></div>`;

    const p = loadOpeneduPage(html);
    try {
        const qs = p.api.parseQuestions();
        assert.equal(qs.length, 3);
        const expectedAnswers = ['Диаграмма Ганта', 'Матрица RACI', 'Реестр рисков'];
        qs.forEach((q, idx) => {
            assert.equal(q.questionType, 'select');
            assert.match(q.prompt, new RegExp(`Этап проекта ${idx + 1}`));
            assert.equal(q.root.querySelectorAll('select').length, 1);
            const ok = p.api.applyAnswersToQuestion(q, [{ answerText: expectedAnswers[idx] }], 'set-all');
            assert.equal(ok, true);
            assert.equal(q.applyResult.applied, 1);
            assert.equal(q.applyResult.total, 1);
        });
    } finally {
        p.dom.window.close();
    }
});

test('Single text_input inside status wrapper .partially-correct (66600a71) resolves enclosing wrapper-problem-response with prompt and high confidence', () => {
    const html = `
        <div class="problems-wrapper" data-problem-id="p_soft_66600a71">
            <div class="problem">
                <div class="wrapper-problem-response" role="group">
                    <p>Введите термин, обозначающий гибкий подход к управлению проектами</p>
                    <div id="inputtype_1_2_1" class="capa_inputtype textline">
                        <div class="partially-correct ">
                            <input type="text" name="input_1_2_1" id="input_1_2_1" value="">
                            <span class="trailing_text" id="trailing_text_1_2_1"></span>
                            <span class="status partially-correct" id="status_1_2_1"><span class="sr">частично верно</span><span class="status-icon"></span></span>
                            <p id="answer_1_2_1" class="answer"></p>
                        </div>
                    </div>
                </div>
                <div class="wrapper-problem-response" role="group">
                    <p>Введите название методологии спринтов</p>
                    <div id="inputtype_1_3_1" class="capa_inputtype textline">
                        <div class="correct ">
                            <input type="text" name="input_1_3_1" id="input_1_3_1" value="Scrum">
                            <span class="trailing_text" id="trailing_text_1_3_1"></span>
                            <span class="status correct" id="status_1_3_1"><span class="sr">верно</span><span class="status-icon"></span></span>
                            <p id="answer_1_3_1" class="answer"></p>
                        </div>
                    </div>
                </div>
            </div>
        </div>`;

    const p = loadOpeneduPage(html);
    try {
        const qs = p.api.parseQuestions();
        assert.equal(qs.length, 2);
        assert.equal(qs[0].questionType, 'text_input');
        assert.match(qs[0].prompt, /гибкий подход к управлению проектами/);
        assert.ok(qs[0].parseConfidence >= 0.7, `expected parseConfidence >= 0.7, got ${qs[0].parseConfidence}`);
        assert.ok(!qs[0].root.classList.contains('partially-correct'), 'root must not stop at bare .partially-correct status wrapper');
        assert.equal(qs[1].questionType, 'text_input');
        assert.match(qs[1].prompt, /методологии спринтов/);
        assert.ok(qs[1].parseConfidence >= 0.7);
    } finally {
        p.dom.window.close();
    }
});

// ============================================================================
// 3. [P1] UrFU Matching Tables (JSON guard, bounded root, .matching_table, MatchingTableVueApp)
// ============================================================================

test('normalizeTexMathText uses strict JSON.parse guard so real TeX starting with { or [ still normalizes', () => {
    const jsonArr = '{"answer":{"a1":["b1"],"a2":["b2"]}}';
    const jsonStr = '{"answer":{"id_a":"id_b"}}';
    const jsonStrLong = '{"answer":{"id_iZTpCzKR":"id_o52b6E0u","id_nCrbWFJk":"id_90htPO8x"}}';
    const jsonList = '["alpha","beta"]';
    const plainBraces = 'Множество {1, 2, 3}';

    assert.equal(openeduShared.isJsonStructuredText(jsonArr), true);
    assert.equal(openeduShared.isJsonStructuredText(jsonStr), true);
    assert.equal(openeduShared.isJsonStructuredText('[\\alpha, \\beta]'), false);
    assert.equal(openeduShared.isJsonStructuredText('{\\frac{1}{2}}'), false);

    assert.equal(openeduShared.normalizeTexMathText(jsonArr), jsonArr);
    assert.equal(openeduShared.sanitizeAnswerText(jsonArr), jsonArr);
    assert.equal(openeduShared.normalizeTexMathText(jsonStr), jsonStr);
    assert.equal(openeduShared.normalizeTexMathText(jsonStrLong), jsonStrLong);
    assert.equal(openeduShared.normalizeTexMathText(jsonList), jsonList);
    assert.equal(openeduShared.normalizeTexMathText(plainBraces), plainBraces);

    // Real LaTeX starting with [ or { MUST still be normalized (parity with Python)
    assert.equal(openeduShared.normalizeTexMathText('[\\alpha, \\beta]'), '[α, β]');
    assert.equal(openeduShared.normalizeTexMathText('{\\frac{1}{2}}'), '\\frac12');
    assert.equal(openeduShared.normalizeTexMathText('{\\Delta x}'), 'Δ x');
    assert.equal(openeduShared.normalizeTexMathText('\\(x = 1\\text{ м}\\)'), 'x = 1 м');
    assert.equal(openeduShared.normalizeTexMathText('\\(\\Delta x\\)'), 'Δ x');
});

test('promptTextOf and parseQuestions preserve prompts inside ordinary .answers tabular containers', () => {
    const html = `
        <div class="problem">
            <div class="answers">
                <table>
                    <tr>
                        <th>Настоящий текст вопроса строки</th>
                        <td>
                            <input type="radio" name="q" id="r">
                            <label for="r">Да</label>
                        </td>
                    </tr>
                </table>
            </div>
        </div>`;

    const p = loadOpeneduPage(html);
    try {
        const th = p.w.document.querySelector('th');
        assert.equal(p.api.promptTextOf(th), 'Настоящий текст вопроса строки');
        const qs = p.api.parseQuestions();
        assert.ok(qs.length >= 1);
        assert.ok(
            qs.every((q) => q.prompt === 'Настоящий текст вопроса строки'),
            `expected every parsed question prompt to preserve row text, got ${JSON.stringify(qs.map((q) => q.prompt))}`
        );
    } finally {
        p.dom.window.close();
    }
});

test('buildMatchingTablePairs supports 1-to-1 string values in MatchingTableVueApp', () => {
    const initialData = {
        table: [
            [{ isFixed: true, value: ['Категория'] }, { isFixed: true, value: ['Значение'] }],
            [{ isFixed: true, value: ['Пункт 1'] }, { isFixed: false, id: 'id_iZTpCzKR' }],
            [{ isFixed: true, value: ['Пункт 2'] }, { isFixed: false, id: 'id_nCrbWFJk' }]
        ],
        answers: [
            { id: 'id_fbYzSayN', title: 'Ответ А' },
            { id: 'id_o52b6E0u', title: 'Ответ Б' }
        ]
    };
    const pairs = openeduShared.buildMatchingTablePairs(
        initialData,
        '{"answer":{"id_iZTpCzKR":"id_fbYzSayN","id_nCrbWFJk":"id_o52b6E0u"}}',
        false
    );
    assert.equal(pairs.length, 2);
    assert.deepEqual(pairs.map((p) => p.answerText), [
        'Пункт 1 / Значение: Ответ А',
        'Пункт 2 / Значение: Ответ Б'
    ]);
    assert.ok(pairs.every((p) => p.selected));
});

test('Legacy UrFU .matching_table (1cf94727) parses cleanly, keeps stable key after dragging, applies all cells, and suppresses empty attempts', async () => {
    const html = `
        <div class="vert-mod">
            <div class="problems-wrapper" data-problem-id="p_other">
                <div class="problem">
                    <div class="adv-app" data-initial-data="{'table':[[{'isFixed':true,'value':['A']},{'isFixed':false,'id':'c1'}]],'answers':[{'id':'x1','title':'X'}]}"></div>
                </div>
            </div>
            <div id="problem_1cf94727" class="problems-wrapper" role="group" data-problem-id="p_1cf94727">
                <h3 class="hd hd-3 problem-header">Распределение функций проекта</h3>
                <div class="problem">
                    <div>
                        <div class="matching_table disable-marker" id="task_Etr2sdsdf2343f">
                            <p>Распределите элементы проектного управления по двум категориям</p>
                            <table class="conf-table" rows="2" columns="4">
                                <tbody>
                                    <tr>
                                        <th class="conf-text conf-header">Планирование</th>
                                        <td id="a1" class="conf-answers-place conf-inputable input-place"></td>
                                        <td id="a2" class="conf-answers-place conf-inputable input-place"></td>
                                    </tr>
                                    <tr>
                                        <th class="conf-text conf-header">Контроль</th>
                                        <td id="a3" class="conf-answers-place conf-inputable input-place"></td>
                                        <td id="a4" class="conf-answers-place conf-inputable input-place"></td>
                                    </tr>
                                </tbody>
                            </table>
                            <div class="conf-answers-place conf-inputable conf-all-answers thirds">
                                <div id="b1" class="conf-item conf-draggable">План-график</div>
                                <div id="b2" class="conf-item conf-draggable">Бюджет</div>
                                <div id="b3" class="conf-item conf-draggable">Аудит качества</div>
                                <div id="b4" class="conf-item conf-draggable">Отчет об отклонениях</div>
                            </div>
                            <div id="matching_table_input">
                                <div class="wrapper-problem-response" aria-label="Вопрос 1" role="group">
                                    <div id="inputtype_1cf_2_1" class="capa_inputtype textline">
                                        <div class="unanswered">
                                            <input type="text" name="input_1cf_2_1" id="input_1cf_2_1" value="">
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>`;

    const p = loadOpeneduPage(html);
    try {
        const input = p.w.document.getElementById('input_1cf_2_1');
        // Ensure findMatchingTableProblemRoot never climbs to .vert-mod / sibling problem
        input.value = '{"answer":{"a1":["b1"]}}';
        const boundedRoot = p.api.findMatchingTableProblemRoot(input);
        assert.ok(boundedRoot);
        assert.ok(!boundedRoot.classList.contains('vert-mod'), 'must not climb into .vert-mod');
        assert.ok(p.w.document.getElementById('problem_1cf94727').contains(boundedRoot));

        // Reset to untouched state and parse
        input.value = '';
        const beforeQs = p.api.parseQuestions().filter((q) => p.w.document.getElementById('problem_1cf94727').contains(q.root));
        assert.equal(beforeQs.length, 1);
        const qBefore = beforeQs[0];
        assert.equal(qBefore.questionType, 'drag_table');
        assert.match(qBefore.prompt, /Распределите элементы проектного управления/);

        // Untouched table should not emit 0-answer attempt rows
        let postedCount = 0;
        p.api.setPostWithRetry(async () => { postedCount += 1; return { ok: true, status: 200, data: {} }; });
        const emptyPush = await p.api.pushAttemptSnapshot([qBefore]);
        assert.equal(emptyPush.skippedEmpty, true);
        assert.equal(postedCount, 0);

        // Apply answers by text pairs (like fingerprint / DB verified answers)
        const answers = [
            { answerText: 'Планирование: План-график' },
            { answerText: 'Планирование: Бюджет' },
            { answerText: 'Контроль: Аудит качества' },
            { answerText: 'Контроль: Отчет об отклонениях' }
        ];
        const ok = p.api.applyAnswersToQuestion(qBefore, answers, 'set-all');
        assert.equal(ok, true);
        assert.equal(qBefore.applyResult.applied, 4);
        assert.equal(qBefore.applyResult.total, 4);

        const persisted = JSON.parse(input.value);
        assert.deepEqual(persisted, {
            answer: {
                a1: ['b1'],
                a2: ['b2'],
                a3: ['b3'],
                a4: ['b4']
            }
        });
        assert.ok(p.w.document.getElementById('a1').contains(p.w.document.getElementById('b1')));
        assert.ok(p.w.document.getElementById('a2').contains(p.w.document.getElementById('b2')));
        assert.ok(p.w.document.getElementById('a3').contains(p.w.document.getElementById('b3')));
        assert.ok(p.w.document.getElementById('a4').contains(p.w.document.getElementById('b4')));

        // Reparse after dragging — prompt and questionKey must remain identical!
        const afterQs = p.api.parseQuestions().filter((q) => p.w.document.getElementById('problem_1cf94727').contains(q.root));
        assert.equal(afterQs.length, 1);
        assert.equal(afterQs[0].prompt, qBefore.prompt);
        assert.equal(afterQs[0].questionKey, qBefore.questionKey);
        assert.equal(afterQs[0].options.filter((o) => o.selected).length, 4);
    } finally {
        p.dom.window.close();
    }
});

test('MatchingTableVueApp without data-initial-data (fdbe1db3) parses from DOM, preserves 1-to-1 string JSON format, and keeps stable key', () => {
    const html = `
        <div class="problems-wrapper" data-problem-id="p_fdbe1db3">
            <div class="problem">
                <div>
                    <div class="adv-app" data-type="MatchingTableVueApp">
                        <div>
                            <div><p><strong>Сопоставьте этапы жизненного цикла с артефактами</strong></p></div>
                            <table class="matching-table bg-whate shadow-1 border-round" rows="3" columns="2">
                                <tr>
                                    <td class="conf-text conf-header bg-grey-1 w20"><div class="answer"><p><strong>Этап</strong></p></div></td>
                                    <td class="conf-text conf-header bg-grey-1"><div class="answer"><p><strong>Артефакт</strong></p></div></td>
                                </tr>
                                <tr>
                                    <td class="conf-text conf-header bg-grey-1 w20"><div class="answer"><p>Инициация</p></div></td>
                                    <td id="id_iZTpCzKR" class="conf-answers-place conf-inputable input-place"></td>
                                </tr>
                                <tr>
                                    <td class="conf-text conf-header bg-grey-1 w20"><div class="answer"><p>Завершение</p></div></td>
                                    <td id="id_nCrbWFJk" class="conf-answers-place conf-inputable input-place"></td>
                                </tr>
                            </table>
                            <div class="bg-white shadow-1">
                                <header><div><p><strong>Варианты</strong></p></div></header>
                                <div class="answers bg-white h50">
                                    <div id="id_fbYzSayN" class="answer bg-grey-1 shadow-1"><p>Устав проекта</p></div>
                                    <div id="id_o52b6E0u" class="answer bg-grey-1 shadow-1"><p>Акт приемки</p></div>
                                </div>
                            </div>
                        </div>
                        <div class="rightAnswerContainer"></div>
                        <div class="problemVersion"><p>MatchingTable v.1.0.4</p></div>
                    </div>
                    <div>
                        <div class="wrapper-problem-response" aria-label="Вопрос 1" role="group">
                            <div id="inputtype_fdb_2_1" class="capa_inputtype textline">
                                <div class="unanswered">
                                    <input type="text" name="input_fdb_2_1" id="input_fdb_2_1" value='{"answer":{"id_iZTpCzKR":""}}'>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>`;

    const p = loadOpeneduPage(html);
    try {
        const qs = p.api.parseQuestions();
        assert.equal(qs.length, 1);
        const q = qs[0];
        assert.equal(q.questionType, 'drag_table');
        assert.match(q.prompt, /Сопоставьте этапы жизненного цикла/);
        assert.ok(!q.prompt.includes('MatchingTable v.1.0.4'));

        const answers = [
            { answerText: 'Инициация / Артефакт: Устав проекта' },
            { answerText: 'Завершение / Артефакт: Акт приемки' }
        ];
        const ok = p.api.applyAnswersToQuestion(q, answers, 'set-all');
        assert.equal(ok, true);
        assert.equal(q.applyResult.applied, 2);
        assert.equal(q.applyResult.total, 2);

        const persisted = JSON.parse(p.w.document.getElementById('input_fdb_2_1').value);
        assert.deepEqual(persisted, {
            answer: {
                id_iZTpCzKR: 'id_fbYzSayN',
                id_nCrbWFJk: 'id_o52b6E0u'
            }
        });
        assert.equal(p.api.areAnswersAppliedToQuestion(q, answers), true);

        // In 1-to-1 mode, moving a unique card from another cell (id_nCrbWFJk -> id_iZTpCzKR) in 'add' mode
        // must evict the old card to bank AND remove the moved card from its previous cell in JSON (100% JSON/DOM parity)
        const swapOk = p.api.applyAnswersToQuestion(q, [{ answerText: 'Инициация / Артефакт: Акт приемки' }], 'add');
        assert.equal(swapOk, true);
        const cell1 = p.w.document.getElementById('id_iZTpCzKR');
        const cell2 = p.w.document.getElementById('id_nCrbWFJk');
        const bank = p.w.document.querySelector('.answers');
        assert.equal(cell1.querySelectorAll('.answer[id]').length, 1);
        assert.equal(cell2.querySelectorAll('.answer[id]').length, 0, 'source cell must be empty in DOM after card moves');
        assert.ok(cell1.contains(p.w.document.getElementById('id_o52b6E0u')));
        assert.ok(bank.contains(p.w.document.getElementById('id_fbYzSayN')), 'old conflicting card must return to bank in 1-to-1 add mode');
        const swappedAnswer = JSON.parse(p.w.document.getElementById('input_fdb_2_1').value).answer;
        assert.deepEqual(swappedAnswer, { id_iZTpCzKR: 'id_o52b6E0u' });
        assert.equal(Object.prototype.hasOwnProperty.call(swappedAnswer, 'id_nCrbWFJk'), false, 'moved card must not remain in old cell in JSON');
        assert.equal(new Set(Object.values(swappedAnswer)).size, Object.values(swappedAnswer).length, 'no duplicate answerId across cells');

        // Re-apply original answers cleanly and verify key/prompt stability
        assert.equal(p.api.applyAnswersToQuestion(q, answers, 'set-all'), true);
        const reparsed = p.api.parseQuestions();
        assert.equal(reparsed.length, 1);
        assert.equal(reparsed[0].prompt, q.prompt);
        assert.equal(reparsed[0].questionKey, q.questionKey);
        assert.equal(reparsed[0].options.filter((o) => o.selected).length, 2);
    } finally {
        p.dom.window.close();
    }
});

// ============================================================================
// 4. [P1] drag-table compaction (150 pairs), anti-spam apply, .jsinput iframeSources
// ============================================================================

test('queryAnswers compacts 150-pair (15x10) drag-table and drag-order without isolating in preflightQuestions', () => {
    const dragTableOptions = [];
    for (let c = 0; c < 15; c += 1) {
        for (let a = 0; a < 10; a += 1) {
            dragTableOptions.push({
                answerKey: `drag:c${c}:a${a}`,
                answerText: `Строка ${c + 1}: Карточка ${a + 1}`,
                answerAliases: [`Карточка ${a + 1}`, `Строка ${c + 1}`],
                inputType: 'drag-table',
                selected: false
            });
        }
    }
    const compacted = openeduShared.queryAnswers(dragTableOptions);
    assert.ok(compacted.length <= 80, `expected <= 80 compacted answers, got ${compacted.length}`);
    assert.equal(compacted.length, 25);

    const { chunks, isolated } = openeduShared.preflightQuestions([
        { questionKey: 'q2_drag_150', answers: compacted }
    ]);
    assert.equal(isolated.length, 0);
    assert.equal(chunks.length, 1);
    assert.equal(chunks[0].length, 1);

    const dragOrderOptions = Array.from({ length: 90 }, (_, i) => ({
        answerKey: `drag:c0:a${i}`,
        answerText: `Элемент ${i + 1}`,
        answerAliases: [`Группа ${(i % 15) + 1}`],
        inputType: 'drag-order',
        selected: false
    }));
    const compactedOrder = openeduShared.queryAnswers(dragOrderOptions);
    assert.ok(compactedOrder.length <= 80);
});

test('maybeAutoApplyVerifiedAnswers stops retrying failed question with same stats, retries on new stats, and skips disabled controls', () => {
    const html = `
        <div class="problems-wrapper" data-problem-id="p_antispam">
            <div class="problem">
                <fieldset>
                    <legend>Выберите корректный вариант ответа</legend>
                    <div class="field">
                        <input type="radio" name="spam_q" id="sp0" value="0">
                        <label for="sp0">Правильный текст на странице</label>
                    </div>
                    <div class="field">
                        <input type="radio" name="spam_q" id="sp1" value="1">
                        <label for="sp1">Второй вариант</label>
                    </div>
                </fieldset>
            </div>
        </div>
        <div class="problems-wrapper" data-problem-id="p_disabled">
            <div class="problem">
                <fieldset>
                    <legend>Заблокированный завершенный вопрос</legend>
                    <div class="field">
                        <input type="radio" name="dis_q" id="dis0" value="0" disabled>
                        <label for="dis0">Вариант 1</label>
                    </div>
                    <div class="field">
                        <input type="radio" name="dis_q" id="dis1" value="1" disabled>
                        <label for="dis1">Вариант 2</label>
                    </div>
                </fieldset>
            </div>
        </div>`;

    const p = loadOpeneduPage(html);
    try {
        const applyEvents = [];
        const origEnqueue = p.w.ParamExtOpeneduUnknownCapture.enqueue;
        p.w.ParamExtOpeneduUnknownCapture.enqueue = (endpoint, entry, cfg) => {
            if (endpoint === 'apply-events') applyEvents.push(entry);
            return origEnqueue(endpoint, entry, cfg);
        };

        const qs = p.api.parseQuestions();
        assert.equal(qs.length, 2);
        const [activeQ, disabledQ] = qs;

        const badStats = {
            [activeQ.questionKey]: {
                matchSource: 'fingerprint',
                verifiedAnswers: [{ answerKey: 'wrong_key', answerText: 'Несуществующий ответ из другого вопроса', count: 5 }]
            },
            [disabledQ.questionKey]: {
                matchSource: 'exact',
                verifiedAnswers: [{ answerKey: disabledQ.options[0].answerKey, answerText: 'Вариант 1', count: 5 }]
            }
        };

        // First call: activeQ fails once (1 apply-event), disabledQ is skipped completely (0 apply-events)
        p.api.maybeAutoApplyVerifiedAnswers(qs, badStats);
        assert.equal(applyEvents.length, 1);
        assert.equal(applyEvents[0].status, 'failed');
        assert.ok(p.api.failedApplyQuestionKeys.has(activeQ.questionKey));
        assert.ok(!p.api.failedApplyQuestionKeys.has(disabledQ.questionKey));

        // Repeated call with identical stats must NOT spam apply or apply-events
        p.api.maybeAutoApplyVerifiedAnswers(qs, badStats);
        p.api.maybeAutoApplyVerifiedAnswers(qs, badStats);
        assert.equal(applyEvents.length, 1, 'repeated calls with same stats must not emit duplicate failed apply-events');

        // When stats change to a valid answer, retry succeeds!
        const goodStats = {
            [activeQ.questionKey]: {
                matchSource: 'exact',
                verifiedAnswers: [{ answerKey: activeQ.options[0].answerKey, answerText: 'Правильный текст на странице', count: 10 }]
            }
        };
        const res = p.api.maybeAutoApplyVerifiedAnswers([activeQ], goodStats);
        assert.equal(res.appliedCount, 1);
        assert.equal(applyEvents.length, 2);
        assert.equal(applyEvents[1].status, 'full');
        assert.ok(!p.api.failedApplyQuestionKeys.has(activeQ.questionKey));
    } finally {
        p.dom.window.close();
    }
});

test('openedu_unknown_capture uses strict host + path allowlist for iframeSources: non-allowlisted hosts always reduce to origin only', () => {
    const reproducers = [
        'https://cdn.example/embed/alice/widget',
        'https://cdn.example/embed/YWxpY2U/widget',
        'https://cdn.example/embed/c2VjcmV0/widget',
        'https://cdn.example/embed/alice%252540example.org/widget',
        'https://cdn.example/u/alice/private/AbCdEfGhIjKlMnOpQrStUvWxYz/widget',
        'https://cdn.example/u/alice%40example.org/widget',
        'https://cdn.example/asset-v1:alice+c2VjcmV0+run+type@asset+block@widget.html',
        'https://cdn.example/xblock/block-v1:alice+c2VjcmV0+run+type@problem+block@abc1234567890'
    ];
    for (const src of reproducers) {
        const dom = new JSDOM(`<div class="problems-wrapper"><div class="jsinput"><iframe src="${src}"></iframe></div></div>`, {
            url: 'https://courses.openedu.ru/course/unit',
            runScripts: 'outside-only'
        });
        dom.window.TextEncoder = TextEncoder;
        dom.window.eval(fs.readFileSync(require.resolve('../js/openedu_rules_client.js'), 'utf8'));
        dom.window.eval(fs.readFileSync(require.resolve('../js/openedu_unknown_capture.js'), 'utf8'));
        try {
            const snap = dom.window.ParamExtOpeneduUnknownCapture.buildSanitizedDomSnapshot(dom.window.document.querySelector('.problems-wrapper'));
            assert.deepEqual(Array.from(snap.structureSummary.iframeSources || []), ['https://cdn.example'], `failed strict origin-only allowlist for ${src}`);
            const serialized = JSON.stringify(snap);
            for (const leaked of ['alice', 'YWxpY2U', 'c2VjcmV0', 'example.org', 'AbCdEfGhIjKlMnOpQrStUvWxYz', 'embed', '/u/', 'asset-v1', 'block-v1', 'widget.html', 'abc1234567890']) {
                assert.ok(!serialized.includes(leaked), `snapshot must not leak "${leaked}" for ${src}`);
            }
        } finally {
            dom.window.close();
        }
    }

    // Spoofed OpenEdu-like hosts and encoded/@ segments on allowed hosts must also reduce strictly to origin
    const edgeCases = [
        ['https://evil-openedu.ru/asset-v1:urfu+ITS+fall_2026+type@asset+block@widget.html', 'https://evil-openedu.ru'],
        ['https://openedu.ru.cdn.example/xblock/block-v1:urfu+ITS+fall_2026+type@problem+block@1234567890abcdef', 'https://openedu.ru.cdn.example'],
        ['https://courses.openedu.ru/asset-v1:alice@org+ITS+fall_2026+type@asset+block@widget.html', 'https://courses.openedu.ru'],
        ['https://courses.openedu.ru/asset-v1:urfu+alice%40mail+fall_2026+type@asset+block@widget.html', 'https://courses.openedu.ru'],
        ['https://courses.openedu.ru/asset-v1:urfu+ITS+fall_2026+type@asset+block@alice%40widget.html', 'https://courses.openedu.ru'],
        ['https://courses.openedu.ru/xblock/block-v1:urfu+..+fall_2026+type@problem+block@1234567890abcdef', 'https://courses.openedu.ru']
    ];
    for (const [src, expectedOrigin] of edgeCases) {
        const dom = new JSDOM(`<div class="problems-wrapper"><div class="jsinput"><iframe src="${src}"></iframe></div></div>`, {
            url: 'https://courses.openedu.ru/course/unit',
            runScripts: 'outside-only'
        });
        dom.window.TextEncoder = TextEncoder;
        dom.window.eval(fs.readFileSync(require.resolve('../js/openedu_rules_client.js'), 'utf8'));
        dom.window.eval(fs.readFileSync(require.resolve('../js/openedu_unknown_capture.js'), 'utf8'));
        try {
            const snap = dom.window.ParamExtOpeneduUnknownCapture.buildSanitizedDomSnapshot(dom.window.document.querySelector('.problems-wrapper'));
            assert.deepEqual(Array.from(snap.structureSummary.iframeSources || []), [expectedOrigin], `failed strict edge case for ${src}`);
        } finally {
            dom.window.close();
        }
    }
});

test('openedu_unknown_capture preserves allowlisted OpenEdu asset-v1, xblock/block-v1, and OpenEdu static/assets widget paths', () => {
    const dom = new JSDOM(`
        <div class="problems-wrapper">
            <div class="jsinput">
                <iframe src="https://courses.openedu.ru/asset-v1:urfu+ITS+fall_2026+type@asset+block@sql_widget.html?token=secret#frag"></iframe>
                <iframe src="https://courses.openedu.ru/xblock/block-v1:urfu+SoftSkills+fall_2026+type@problem+block@2137147f9af3491c8f1b0693ad416a84"></iframe>
                <iframe src="https://cdn.openedu.ru/assets/courseware/v1/69ef4e29da38c45dd48f9b0a90a2d277/widget_sql.html?token=secret123&email=user@test.ru#state=1"></iframe>
                <iframe src="https://urfu.example.org/tools/sim_4.html"></iframe>
                <iframe src="about:blank"></iframe>
            </div>
        </div>`, { url: 'https://courses.openedu.ru/course/unit', runScripts: 'outside-only' });
    dom.window.TextEncoder = TextEncoder;
    dom.window.eval(fs.readFileSync(require.resolve('../js/openedu_rules_client.js'), 'utf8'));
    dom.window.eval(fs.readFileSync(require.resolve('../js/openedu_unknown_capture.js'), 'utf8'));

    try {
        const snap = dom.window.ParamExtOpeneduUnknownCapture.buildSanitizedDomSnapshot(dom.window.document.querySelector('.problems-wrapper'));
        const sources = Array.from(snap.structureSummary.iframeSources || []);
        assert.equal(sources.length, 3, 'must cap iframeSources at 3 unique entries');
        assert.deepEqual(sources, [
            'https://courses.openedu.ru/asset-v1:urfu+ITS+fall_2026+type@asset+block@sql_widget.html',
            'https://courses.openedu.ru/xblock/block-v1:urfu+SoftSkills+fall_2026+type@problem+block@[id]',
            'https://cdn.openedu.ru/assets/courseware/v1/[seg]/widget_sql.html'
        ]);
        const serialized = JSON.stringify(snap);
        for (const leaked of ['secret', '2137147f9af3491c8f1b0693ad416a84', '69ef4e29da38c45dd48f9b0a90a2d277', 'user@test.ru', '#frag', '#state']) {
            assert.ok(!serialized.includes(leaked), `snapshot must not leak "${leaked}"`);
        }
    } finally {
        dom.window.close();
    }

    // Verify /handler suffix truncation on allowed OpenEdu xblock host too
    const domHandler = new JSDOM(`
        <div class="problems-wrapper">
            <div class="jsinput">
                <iframe src="https://courses.openedu.ru/xblock/block-v1:urfu+ITS+fall_2026+type@problem+block@69ef4e29da38c45dd48f9b0a90a2d277/handler/xmodule_handler/alice?token=1"></iframe>
            </div>
        </div>`, { url: 'https://courses.openedu.ru/course/unit', runScripts: 'outside-only' });
    domHandler.window.TextEncoder = TextEncoder;
    domHandler.window.eval(fs.readFileSync(require.resolve('../js/openedu_rules_client.js'), 'utf8'));
    domHandler.window.eval(fs.readFileSync(require.resolve('../js/openedu_unknown_capture.js'), 'utf8'));
    try {
        const snap = domHandler.window.ParamExtOpeneduUnknownCapture.buildSanitizedDomSnapshot(domHandler.window.document.querySelector('.problems-wrapper'));
        assert.deepEqual(Array.from(snap.structureSummary.iframeSources || []), [
            'https://courses.openedu.ru/xblock/block-v1:urfu+ITS+fall_2026+type@problem+block@[id]/handler'
        ]);
        assert.ok(!JSON.stringify(snap).includes('alice'));
    } finally {
        domHandler.window.close();
    }
});

// ============================================================================
// 5. [P1 Security/Privacy] Neutralization of third-party Sentry (bugs.naloaty.me)
// ============================================================================

test('js/commons.js has no bugs.naloaty.me Sentry DSN and Module 5045 Tracker works as safe no-op', () => {
    const jsDir = path.resolve(__dirname, '../js');
    function walk(dir) {
        const out = [];
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) out.push(...walk(full));
            else if (entry.name.endsWith('.js')) out.push(full);
        }
        return out;
    }
    for (const file of walk(jsDir)) {
        const src = fs.readFileSync(file, 'utf8');
        assert.ok(!src.includes('bugs.naloaty.me'), `Unexpected bugs.naloaty.me reference in ${file}`);
    }

    const commonsSrc = fs.readFileSync(path.join(jsDir, 'commons.js'), 'utf8');
    // Syntax & webpack chunk registration check + Module 5045 runtime contract check
    const sandbox = { self: {} };
    vm.runInNewContext(commonsSrc, sandbox);
    const chunks = sandbox.self.webpackChunkmoodush_extension;
    assert.ok(Array.isArray(chunks) && chunks.length > 0);
    const modules = chunks[0][1];
    assert.equal(typeof modules[5045], 'function');

    const modExports = {};
    const fakeRequire = () => { throw new Error('Module 5045 must not load Sentry SDK (1797)'); };
    modules[5045]({ exports: modExports }, modExports, fakeRequire);

    assert.equal(typeof modExports.Tracker, 'function');
    assert.ok(modExports.default instanceof modExports.Tracker);

    const logs = [];
    modExports.default.setLogger({ info: (m) => logs.push(m) });
    assert.doesNotThrow(() => {
        modExports.default.init();
        modExports.default.moodleHost = 'elearn.urfu.ru';
        modExports.default.captureMessage('test');
        modExports.default.captureError(new Error('x'), 'msg', { a: 1 });
        modExports.default.addBreadcrumb({ message: 'crumb' });
    });
    assert.ok(logs.some((m) => m.includes('elearn.urfu.ru')));
});
