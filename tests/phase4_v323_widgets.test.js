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
            onChanged: { addListener() {} }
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
        let code = fs.readFileSync(require.resolve('../js/' + file + '.js'), 'utf8');
        if (file === 'openedu_content') {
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
                const origScheduleAdvAppResync = scheduleAdvAppResync;
                scheduleAdvAppResync = (source) => {
                    window.__resyncCalls.push({ source });
                    if (!window.__suppressResyncTimer) {
                        return origScheduleAdvAppResync(source);
                    }
                };
                window.__test = {
                    parseQuestions,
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

// ============================================================================
// 1. SoftSkills MatchingTableVueApp without .conf-answers-place / .conf-inputable (8dd0b346)
// ============================================================================

test('Fix 1 (8dd0b346): MatchingTableVueApp 4x2 quadrant matrix without .conf-answers-place extracts distinct labels from headers above and applies foreign-ID fingerprint answers', () => {
    const html = `
        <div class="problems-wrapper" data-problem-id="block-v1:urfu+SoftSkills+fall_2026+type@problem+block@8dd0b346">
            <div class="problem">
                <div>
                    <div>
                        <p>Распределите задачи по квадрантам матрицы Эйзенхауэра.</p>
                    </div>
                    <div class="adv-app" data-type="MatchingTableVueApp">
                        <div>
                            <table class="matching-table bg-whate shadow-1" rows="4" columns="2">
                                <tr class="">
                                    <td class="bg-grey-1 w50"><div class="answer"><p><strong>Срочно и важно</strong></p></div></td>
                                    <td class="bg-grey-1 w50"><div class="answer"><p><strong>Не срочно и важно</strong></p></div></td>
                                </tr>
                                <tr class="h250">
                                    <td id="id_iZTpCzKR" class="w50"></td>
                                    <td id="id_90htPO8x" class="w50"></td>
                                </tr>
                                <tr class="">
                                    <td class="bg-grey-1 w50"><div class="answer"><p><strong>Срочно и не важно</strong></p></div></td>
                                    <td class="bg-grey-1 w50"><div class="answer"><p><strong>Не срочно и не важно</strong></p></div></td>
                                </tr>
                                <tr class="h250">
                                    <td id="id_VGZnD28z" class="w50"></td>
                                    <td id="id_pZOea5Qn" class="w50"></td>
                                </tr>
                            </table>
                            <div class="bg-white shadow-1">
                                <div><p><strong>Варианты ответов</strong></p></div>
                                <div class="answers bg-white h50">
                                    <div id="id_YFHzdX8k" class="answer bg-grey-1 shadow-1"><p>Авария на продакшене</p></div>
                                    <div id="id_g2EmJUba" class="answer bg-grey-1 shadow-1"><p>Планирование карьеры</p></div>
                                    <div id="id_FDvu9JIz" class="answer bg-grey-1 shadow-1"><p>Чужой звонок по мелочи</p></div>
                                    <div id="id_o52b6E0u" class="answer bg-grey-1 shadow-1"><p>Бесцельный скроллинг ленты</p></div>
                                </div>
                            </div>
                        </div>
                        <div class="rightAnswerContainer"></div>
                        <div class="problemVersion"><p></p></div>
                    </div>
                    <div>
                        <div class="wrapper-problem-response" aria-label="Вопрос 1" role="group">
                            <div id="inputtype_8dd0b346_2_1" class="capa_inputtype textline">
                                <div class="incorrect">
                                    <input type="text" name="input_8dd0b346_2_1" id="input_8dd0b346_2_1" value="">
                                    <span class="trailing_text"></span>
                                    <span class="status incorrect"><span class="sr"></span><span class="status-icon"></span></span>
                                    <p class="answer"></p>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>`;

    // Simulate realistic Chrome layout where .problem and inner divs have different top coordinates.
    let rectCounter = 0;
    const h = loadOpeneduHarness(html, {
        suppressCycleRun: true,
        getBoundingClientRect() {
            const cls = String(this.className || '');
            if (cls.includes('problem')) return { width: 800, height: 400, top: 100, left: 0 };
            if (cls.includes('adv-app')) return { width: 780, height: 320, top: 180, left: 0 };
            return { width: 760, height: 30, top: 140 + (rectCounter++ % 5) * 20, left: 0 };
        }
    });
    try {
        const questions = h.api.parseQuestions();
        assert.equal(questions.length, 1, 'must parse exactly 1 question without duplicate problem/inner roots');
        const q = questions[0];
        assert.equal(q.questionType, 'drag_table');
        assert.equal(q.options.length, 16, '4 drop cells x 4 cards = 16 candidate pairs');
        assert.ok(q.parseConfidence >= 0.85);

        const labels = new Set(q.options.map((o) => o.answerText.split(':')[0].trim()));
        assert.deepEqual(
            labels,
            new Set(['Срочно и важно', 'Не срочно и важно', 'Срочно и не важно', 'Не срочно и не важно']),
            'row 3 drop cells must inherit row 2 headers instead of colliding with row 0 headers'
        );

        q.matchSource = 'fingerprint';
        q.applyMode = 'manual';
        const foreignFingerprintAnswers = [
            { answerKey: 'match:id_FOREIGN_1:id_CARD_1', answerText: 'Срочно и важно: Авария на продакшене' },
            { answerKey: 'match:id_FOREIGN_2:id_CARD_2', answerText: 'Не срочно и важно: Планирование карьеры' },
            { answerKey: 'match:id_FOREIGN_3:id_CARD_3', answerText: 'Срочно и не важно: Чужой звонок по мелочи' },
            { answerKey: 'match:id_FOREIGN_4:id_CARD_4', answerText: 'Не срочно и не важно: Бесцельный скроллинг ленты' }
        ];

        const ok = h.api.applyAnswersToQuestion(q, foreignFingerprintAnswers, 'set-all');
        assert.equal(ok, true);
        assert.equal(q.applyResult.applied, 4);
        assert.equal(q.applyResult.total, 4);
        assert.equal(q.applyResult.failureReason, '');

        const backing = h.w.document.getElementById('input_8dd0b346_2_1');
        assert.deepEqual(JSON.parse(backing.value), {
            answer: {
                id_iZTpCzKR: ['id_YFHzdX8k'],
                id_90htPO8x: ['id_g2EmJUba'],
                id_VGZnD28z: ['id_FDvu9JIz'],
                id_pZOea5Qn: ['id_o52b6E0u']
            }
        });
        assert.ok(h.w.document.getElementById('id_iZTpCzKR').contains(h.w.document.getElementById('id_YFHzdX8k')));
        assert.ok(h.w.document.getElementById('id_90htPO8x').contains(h.w.document.getElementById('id_g2EmJUba')));
        assert.ok(h.w.document.getElementById('id_VGZnD28z').contains(h.w.document.getElementById('id_FDvu9JIz')));
        assert.ok(h.w.document.getElementById('id_pZOea5Qn').contains(h.w.document.getElementById('id_o52b6E0u')));
        assert.equal(h.capturedUnknowns.filter((u) => u.reason === 'complex_table').length, 0);

        // Strict fingerprint resolver must still refuse title-only ambiguous answer on 4-cell table
        const ambiguousOk = h.api.applyAnswersToQuestion(q, [{ answerText: 'Авария на продакшене' }], 'set-all');
        assert.equal(ambiguousOk, false);
        assert.equal(q.applyResult.failureReason, 'table_mapping_ambiguous');
    } finally {
        h.dom.window.close();
    }
});

test('Fix 1 (8dd0b346 id-less cells): MatchingTableVueApp with <tr class="h250"><td class="w50"></td>...</tr> (no id/conf-answers-place) + data-initial-data parses and syncs visually by position', () => {
    const initialData = JSON.stringify({
        content: { body: 'Соотнесите критерии оценки по двум группам' },
        table: [
            [{ isFixed: true, value: ['Группа A'] }, { isFixed: true, value: ['Группа B'] }],
            [{ isFixed: false, id: 'cell_a' }, { isFixed: false, id: 'cell_b' }]
        ],
        answers: [
            { id: 'card_1', title: 'Критерий 1' },
            { id: 'card_2', title: 'Критерий 2' }
        ]
    }).replace(/"/g, '&quot;');

    const html = `
        <div class="problems-wrapper" data-problem-id="p_8dd_idless">
            <div class="problem">
                <div class="adv-app" data-type="MatchingTableVueApp" data-initial-data="${initialData}">
                    <div>
                        <table class="matching-table bg-whate shadow-1">
                            <tr>
                                <td class="bg-grey-1 w50"><div class="answer"><p><strong>Группа A</strong></p></div></td>
                                <td class="bg-grey-1 w50"><div class="answer"><p><strong>Группа B</strong></p></div></td>
                            </tr>
                            <tr class="h250">
                                <td class="w50"></td>
                                <td class="w50"></td>
                            </tr>
                        </table>
                        <div class="answers bg-white h50">
                            <div id="card_1" class="answer bg-grey-1 shadow-1"><p>Критерий 1</p></div>
                            <div id="card_2" class="answer bg-grey-1 shadow-1"><p>Критерий 2</p></div>
                        </div>
                    </div>
                </div>
                <div class="wrapper-problem-response">
                    <div class="capa_inputtype textline"><input type="text" name="input_idless_2_1" id="input_idless_2_1" value=""></div>
                </div>
            </div>
        </div>`;

    const h = loadOpeneduHarness(html, { suppressCycleRun: true });
    try {
        const questions = h.api.parseQuestions();
        assert.equal(questions.length, 1);
        const [q] = questions;
        assert.equal(q.questionType, 'drag_table');
        const ok = h.api.applyAnswersToQuestion(q, [
            { answerText: 'Группа A: Критерий 1' },
            { answerText: 'Группа B: Критерий 2' }
        ], 'set-all');
        assert.equal(ok, true);
        const dropCells = h.w.document.querySelectorAll('tr.h250 td.w50');
        assert.ok(dropCells[0].contains(h.w.document.getElementById('card_1')));
        assert.ok(dropCells[1].contains(h.w.document.getElementById('card_2')));
        assert.deepEqual(JSON.parse(h.w.document.getElementById('input_idless_2_1').value), {
            answer: { cell_a: ['card_1'], cell_b: ['card_2'] }
        });
    } finally {
        h.dom.window.close();
    }
});

// ============================================================================
// 2. MILITRLIFESAFETY legacy .matching_table.disable-marker (184510f3 / 278b3b22)
// ============================================================================

test('Fix 2 (184510f3): legacy .matching_table.disable-marker with .conf-all-answers.ones parses once (no twin root), resolves sanitized "Ответы" column header, and applies cleanly', () => {
    const html = `
        <div class="problems-wrapper" data-problem-id="block-v1:urfu+MILITRLIFESAFETY+fall_2026+type@problem+block@184510f3">
            <div class="problem">
                <div>
                    <div class="matching_table disable-marker" id="task_5eefa09145">
                        <p>Установите соответствие между видами ЧС и средствами защиты</p>
                        <table class="conf-table" rows="5" columns="2">
                            <tbody>
                                <tr>
                                    <th class="conf-text conf-header text-fixed-width">Фактор опасности</th>
                                    <th class="conf-text conf-header">Ответы</th>
                                </tr>
                                <tr>
                                    <td class="conf-text conf-header text-fixed-height">Пожар 1</td>
                                    <td id="a1" class="conf-answers-place conf-inputable input-place"></td>
                                </tr>
                                <tr>
                                    <td class="conf-text conf-header text-fixed-height">Химическая тревога</td>
                                    <td id="a2" class="conf-answers-place conf-inputable input-place"></td>
                                </tr>
                                <tr>
                                    <td class="conf-text conf-header text-fixed-height">Радиационная угроза</td>
                                    <td id="a3" class="conf-answers-place conf-inputable input-place"></td>
                                </tr>
                                <tr>
                                    <td class="conf-text conf-header text-fixed-height">Обвал здания</td>
                                    <td id="a4" class="conf-answers-place conf-inputable input-place"></td>
                                </tr>
                            </tbody>
                        </table>
                        <p></p>
                        <div class="conf-answers-place conf-inputable conf-all-answers ones">
                            <div id="b2" class="conf-item conf-draggable">Противогаз ГП-7</div>
                            <div id="b4" class="conf-item conf-draggable">Защитная каска</div>
                            <div id="b7" class="conf-item conf-draggable">Лишний вариант 1</div>
                            <div id="b3" class="conf-item conf-draggable">Дозиметр</div>
                            <div id="b6" class="conf-item conf-draggable">Лишний вариант 2</div>
                            <div id="b5" class="conf-item conf-draggable">Лишний вариант 3</div>
                            <div id="b1" class="conf-item conf-draggable">Огнетушитель ОП-4</div>
                        </div>
                        <div id="matching_table_input">
                            <div class="wrapper-problem-response" aria-label="Вопрос 1" role="group">
                                <div id="inputtype_184510f3_2_1" class=" capa_inputtype  textline">
                                    <div class="unanswered ">
                                        <input type="text" name="input_184510f3_2_1" id="input_184510f3_2_1" value="">
                                        <span class="trailing_text"></span>
                                        <span class="status unanswered"><span class="sr"></span><span class="status-icon"></span></span>
                                        <p class="answer"></p>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
                <div class="action">
                    <input type="hidden" name="problem_id" value="block-v1:urfu+MILITRLIFESAFETY">
                </div>
            </div>
        </div>`;

    const h = loadOpeneduHarness(html, {
        url: 'https://courses.openedu.ru/xblock/block-v1:urfu+MILITRLIFESAFETY+fall_2026+type@vertical+block@184510f3',
        suppressCycleRun: true,
        getBoundingClientRect() {
            if (this.classList?.contains('problem')) return { width: 800, height: 500, top: 80, left: 0 };
            if (this.id === 'task_5eefa09145') return { width: 780, height: 420, top: 140, left: 0 };
            return { width: 700, height: 30, top: 200, left: 0 };
        }
    });
    try {
        const questions = h.api.parseQuestions();
        assert.equal(questions.length, 1, 'must NOT create duplicate roots for .problem (184510f3) and .matching_table (278b3b22)');
        const [q] = questions;
        assert.equal(q.questionType, 'drag_table');
        assert.equal(q.options.length, 28, '4 drop cells x 7 draggable cards');

        // Simulate DB returning answers whose "Ответы" column header was previously stripped by sanitizeQuestionPrompt/sanitizeAnswerText!
        q.matchSource = 'exact';
        const dbAnswers = [
            { answerKey: 'match:a1:b1', answerText: 'Пожар /: Огнетушитель ОП-4' },
            { answerKey: 'match:a2:b2', answerText: 'Химическая тревога /: Противогаз ГП-7' },
            { answerKey: 'match:a3:b3', answerText: 'Радиационная угроза /: Дозиметр' },
            { answerKey: 'match:a4:b4', answerText: 'Обвал здания /: Защитная каска' }
        ];
        const ok = h.api.applyAnswersToQuestion(q, dbAnswers, 'set-all');
        assert.equal(ok, true);
        assert.equal(q.applyResult.applied, 4);
        assert.equal(q.applyResult.total, 4);
        assert.equal(q.applyResult.failureReason, '');

        const backing = h.w.document.getElementById('input_184510f3_2_1');
        assert.deepEqual(JSON.parse(backing.value), {
            answer: { a1: ['b1'], a2: ['b2'], a3: ['b3'], a4: ['b4'] }
        });
        assert.equal(h.w.document.querySelector('input[name="problem_id"]').value, 'block-v1:urfu+MILITRLIFESAFETY');
        assert.ok(h.w.document.getElementById('a1').contains(h.w.document.getElementById('b1')));
        assert.ok(h.w.document.getElementById('a2').contains(h.w.document.getElementById('b2')));
        assert.ok(h.w.document.getElementById('a3').contains(h.w.document.getElementById('b3')));
        assert.ok(h.w.document.getElementById('a4').contains(h.w.document.getElementById('b4')));
        assert.equal(h.capturedUnknowns.filter((u) => u.reason === 'complex_table').length, 0);

        // Also test fingerprint matching with stripped "/:" text and foreign IDs!
        q.matchSource = 'fingerprint';
        const fpOk = h.api.applyAnswersToQuestion(q, [
            { answerKey: 'match:foreign1:fb1', answerText: 'Пожар 1 /: Огнетушитель ОП-4' },
            { answerKey: 'match:foreign2:fb2', answerText: 'Химическая тревога /: Противогаз ГП-7' },
            { answerKey: 'match:foreign3:fb3', answerText: 'Радиационная угроза /: Дозиметр' },
            { answerKey: 'match:foreign4:fb4', answerText: 'Обвал здания /: Защитная каска' }
        ], 'set-all');
        assert.equal(fpOk, true);
    } finally {
        h.dom.window.close();
    }
});

// ============================================================================
// 3. SoftSkills .card-item checkboxes (83c169ba) & PhysCult tabular checkboxes (e8e83ecd)
// ============================================================================

test('Fix 3A (83c169ba): SoftSkills .card-item nameless checkboxes group into 1 multiple_choice with real span captions and reliable click/apply', () => {
    const html = `
        <div class="problems-wrapper" data-problem-id="p_83c169ba">
            <div class="problem">
                <p>Отметьте все качества эффективного переговорщика:</p>
                <div class="cards-list">
                    <div class="card-item"><div><input type="checkbox" id="a1"><label for="a1"></label></div><span>Активное слушание</span></div>
                    <div class="card-item"><div><input type="checkbox" id="a2"><label for="a2"></label></div><span>Эмпатия</span></div>
                    <div class="card-item"><div><input type="checkbox" id="a3"><label for="a3"></label></div><span>Перебивание собеседника</span></div>
                    <div class="card-item"><div><input type="checkbox" id="a13"><label for="a13"></label></div><span>Аргументация фактами</span></div>
                    <div class="card-item"><div><input type="checkbox" id="f"><label></label></div><span>Готовность к компромиссу</span></div>
                </div>
            </div>
        </div>`;

    const h = loadOpeneduHarness(html, { suppressCycleRun: true });
    try {
        const questions = h.api.parseQuestions();
        assert.equal(questions.length, 1, 'must group all .card-item checkboxes into 1 multiple_choice question, not 5 fragments');
        const [q] = questions;
        assert.equal(q.questionType, 'multiple_choice');
        assert.equal(q.allowsMultipleAnswers, true);
        assert.match(q.prompt, /качества эффективного переговорщика/);
        assert.ok(q.parseConfidence >= 0.85);
        assert.deepEqual(
            [...q.options.map((o) => o.answerText)],
            ['Активное слушание', 'Эмпатия', 'Перебивание собеседника', 'Аргументация фактами', 'Готовность к компромиссу']
        );
        assert.ok(q.options.every((o) => o.answerText !== 'on'), 'must never fall back to browser-default "on"');

        // Verify change/input events fire and checked state updates accurately
        const changedIds = [];
        h.w.document.querySelectorAll('.card-item input[type="checkbox"]').forEach((cb) => {
            cb.addEventListener('change', () => changedIds.push(cb.id));
        });

        const ok = h.api.applyAnswersToQuestion(q, [
            { answerText: 'Активное слушание' },
            { answerText: 'Аргументация фактами' },
            { answerText: 'Готовность к компромиссу' }
        ], 'set-all');
        assert.equal(ok, true);
        assert.equal(q.applyResult.applied, 3);
        assert.equal(q.applyResult.total, 3);
        assert.equal(h.w.document.getElementById('a1').checked, true);
        assert.equal(h.w.document.getElementById('a2').checked, false);
        assert.equal(h.w.document.getElementById('a3').checked, false);
        assert.equal(h.w.document.getElementById('a13').checked, true);
        assert.equal(h.w.document.getElementById('f').checked, true);
        assert.ok(changedIds.includes('a1') && changedIds.includes('a13') && changedIds.includes('f'));
        assert.equal(h.capturedUnknowns.filter((u) => u.reason === 'apply_failed').length, 0);

        // Standalone openedu_parser.js must also derive real .card-item captions
        const standalone = openeduParser.parseDocumentTree(h.w.document);
        assert.equal(standalone.length, 1);
        assert.deepEqual(
            standalone[0].answers.map((a) => a.answerText),
            ['Активное слушание', 'Эмпатия', 'Перебивание собеседника', 'Аргументация фактами', 'Готовность к компромиссу']
        );
    } finally {
        h.dom.window.close();
    }
});

test('Fix 3B (e8e83ecd / cddc499f / c767b9a7): PhysCult tabular td > label.checkbox-label groups into 1 multiple_choice with zero per-td fragments', () => {
    const html = `
        <div class="problems-wrapper" data-problem-id="p_e8e83ecd">
            <div class="problem">
                <p>Выберите упражнения на развитие выносливости:</p>
                <table>
                    <tbody>
                        <tr>
                            <th>Упражнение</th>
                            <th>Выбор</th>
                        </tr>
                        <tr>
                            <td>Кросс 3000 м</td>
                            <td>
                                <label class="checkbox-label"><span><input type="checkbox"></span></label>
                                <span>Аэробная нагрузка</span>
                                <span>(длительная)</span>
                            </td>
                        </tr>
                        <tr>
                            <td>Плавание 1000 м</td>
                            <td>
                                <label class="checkbox-label"><span><input type="checkbox"></span></label>
                                <span>Циклическая нагрузка</span>
                            </td>
                        </tr>
                        <tr>
                            <td>Спринт 60 м</td>
                            <td>
                                <label class="checkbox-label"><span><input type="checkbox"></span></label>
                            </td>
                        </tr>
                    </tbody>
                </table>
            </div>
        </div>`;

    const h = loadOpeneduHarness(html, {
        url: 'https://courses.openedu.ru/xblock/block-v1:urfu+PhysCult+fall_2026+type@vertical+block@e8e83ecd',
        suppressCycleRun: true
    });
    try {
        const questions = h.api.parseQuestions();
        assert.equal(questions.length, 1, 'must produce 1 cohesive multiple_choice question, ZERO per-<td> ghost questions');
        const [q] = questions;
        assert.equal(q.questionType, 'multiple_choice');
        assert.match(q.prompt, /упражнения на развитие выносливости/, 'tabular checkbox group prompt must come from <p> before <table>, not <tr><th> header cells');
        assert.equal(q.options.length, 3);
        assert.deepEqual(
            [...q.options.map((o) => o.answerText)],
            ['Аэробная нагрузка (длительная)', 'Циклическая нагрузка', 'Спринт 60 м / Выбор']
        );

        const ok = h.api.applyAnswersToQuestion(q, [
            { answerText: 'Аэробная нагрузка (длительная)' },
            { answerText: 'Циклическая нагрузка' }
        ], 'set-all');
        assert.equal(ok, true);
        assert.equal(q.applyResult.applied, 2);
        assert.equal(q.applyResult.total, 2);
        const cbs = Array.from(h.w.document.querySelectorAll('table input[type="checkbox"]'));
        assert.deepEqual(cbs.map((cb) => cb.checked), [true, true, false]);
        assert.equal(h.capturedUnknowns.length, 0);

        // Standalone openedu_parser.js must also extract sibling spans / row+col headers
        const standalone = openeduParser.parseDocumentTree(h.w.document);
        assert.equal(standalone.length, 1);
        assert.deepEqual(
            standalone[0].answers.map((a) => a.answerText),
            ['Аэробная нагрузка (длительная)', 'Циклическая нагрузка', 'Спринт 60 м / Выбор']
        );
    } finally {
        h.dom.window.close();
    }
});

// ============================================================================
// 4. MatchingTableVueApp loadingspinner + hidden tab visibilityState (95f6320a)
// ============================================================================

test('Fix 4 (95f6320a): hidden tab does not spend 20s wait budget, visibilitychange triggers scheduleAdvAppResync, and visible timeout never parses backing input as low_confidence', async () => {
    const html = `
        <div class="problems-wrapper" data-problem-id="block-v1:urfu+SoftSkills+fall_2026+type@problem+block@95f6320a">
            <div class="problem">
                <div>
                    <div class="adv-app" data-type="MatchingTableVueApp"><span class="loadingspinner"></span></div>
                    <div class="wrapper-problem-response" aria-label="Вопрос 1" role="group">
                        <div id="inputtype_95f6320a_2_1" class=" capa_inputtype  textline">
                            <div class="unanswered ">
                                <input type="text" name="input_95f6320a_2_1" id="input_95f6320a_2_1" value="">
                                <span class="trailing_text"></span>
                                <span class="status unanswered"><span class="sr"></span><span class="status-icon"></span></span>
                                <p class="answer"></p>
                            </div>
                        </div>
                    </div>
                    <div class="solution-span"></div>
                </div>
            </div>
        </div>`;

    const h = loadOpeneduHarness(html, { suppressCycleRun: true, suppressResyncTimer: true });
    const realDateNow = h.w.Date.now;
    let fakeNow = 2000000;
    h.w.Date.now = () => fakeNow;

    let visState = 'hidden';
    Object.defineProperty(h.w.document, 'visibilityState', {
        configurable: true,
        get: () => visState
    });

    try {
        h.api.installPageMonitors();
        const wrapper = h.w.document.querySelector('.problems-wrapper');

        // Start in hidden tab: spend 60s hidden -> budget MUST NOT be consumed!
        assert.equal(h.api.isLoadingAdvApp(wrapper), true);
        assert.equal(h.api.parseQuestions().length, 0);
        fakeNow += 60000;
        assert.equal(h.api.isLoadingAdvApp(wrapper), true, '60s in hidden tab must NOT consume wait budget');
        assert.equal(openeduParser.isLoadingAdvApp(wrapper, fakeNow), true);
        assert.equal(h.api.parseQuestions().length, 0);
        assert.equal(h.capturedUnknowns.length, 0);

        // Return to visible tab -> visibilitychange must trigger scheduleAdvAppResync('visibility-visible')
        visState = 'visible';
        h.w.document.dispatchEvent(new h.w.Event('visibilitychange'));
        assert.ok(
            h.resyncCalls.some((c) => c.source === 'visibility-visible'),
            'returning to visible tab must call scheduleAdvAppResync'
        );

        // 15s visible -> still within 20s visible budget
        fakeNow += 15000;
        assert.equal(h.api.isLoadingAdvApp(wrapper), true);
        assert.equal(h.api.parseQuestions().length, 0);

        // +6s visible (total 21s visible >= 20s) -> releases loading gate (unblocks empty-section refresh)
        fakeNow += 6000;
        assert.equal(h.api.isLoadingAdvApp(wrapper), false);
        assert.equal(h.api.hasAnyLoadingAdvApp(), false);
        assert.equal(h.api.hasUnmountedKnownAdvAppSpinner(wrapper), true);

        // CRITICAL: even after 20s timeout, visible loadingspinner prevents garbage text_input & low_confidence!
        assert.equal(h.api.parseQuestions().length, 0, 'must NOT fall back to backing text_input while loadingspinner is still visible');
        assert.equal(openeduParser.parseDocumentTree(h.w.document).length, 0, 'openedu_parser must NOT emit garbage text_input while spinner visible');
        assert.equal(h.capturedUnknowns.length, 0, 'must NOT emit low_confidence or parse_failed for visible loadingspinner');

        // Once Vue mounts late (at 25s), spinner disappears and table parses cleanly as drag_table!
        const advApp = h.w.document.querySelector('.adv-app');
        advApp.innerHTML = `
            <div>
                <p>Сопоставьте понятия</p>
                <table class="matching-table">
                    <tr><td class="bg-grey-1 w50"><div class="answer"><p><strong>Категория A</strong></p></div></td></tr>
                    <tr class="h250"><td id="id_lateCell" class="w50"></td></tr>
                </table>
                <div class="answers bg-white h50"><div id="id_lateCard" class="answer bg-grey-1 shadow-1"><p>Карточка 1</p></div></div>
            </div>`;
        await new Promise((r) => setTimeout(r, 20));
        assert.ok(h.scheduledCycles.some((c) => c.source === 'adv-app-mounted'));
        assert.equal(h.api.hasUnmountedKnownAdvAppSpinner(wrapper), false);
        const mountedQs = h.api.parseQuestions();
        assert.equal(mountedQs.length, 1);
        assert.equal(mountedQs[0].questionType, 'drag_table');
        assert.ok(mountedQs[0].parseConfidence >= 0.85);
    } finally {
        h.w.Date.now = realDateNow;
        h.dom.window.close();
    }
});

// ============================================================================
// 5. TheorVer formulaequationinput in table (b33874d7) & SoftSkills select (bce956e7)
// ============================================================================

test('Fix 5A (b33874d7): TheorVer formulaequationinput inside <table> rescues prompt from adjacent <td><label> without low_confidence', () => {
    const html = `
        <div class="problems-wrapper" data-problem-id="block-v1:urfu+TheorVer+fall_2026+type@problem+block@b33874d7">
            <div class="problem">
                <div>
                    <div class="no-equation">
                        <p></p>
                        <table rows="1" columns="2">
                            <tbody>
                                <tr>
                                    <td><label>Найдите вероятность P(A|B) =</label></td>
                                    <td>
                                        <div class="wrapper-problem-response" aria-label="Вопрос 1" role="group">
                                            <div id="formulaequationinput_b33874d7_2_1" class="inputtype formulaequationinput">
                                                <div class="correct">
                                                    <input type="text" name="input_b33874d7_2_1" id="input_b33874d7_2_1" value="">
                                                    <span class="trailing_text" id="trailing_text_b33874d7_2_1"></span>
                                                    <span class="status correct" id="status_b33874d7_2_1"></span>
                                                    <p id="answer_b33874d7_2_1" class="answer"></p>
                                                    <div id="input_b33874d7_2_1_preview" class="equation"></div>
                                                </div>
                                            </div>
                                        </div>
                                    </td>
                                </tr>
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>
        </div>`;

    const h = loadOpeneduHarness(html, {
        url: 'https://courses.openedu.ru/xblock/block-v1:urfu+TheorVer+fall_2026+type@vertical+block@b33874d7',
        suppressCycleRun: true
    });
    try {
        const questions = h.api.parseQuestions();
        assert.equal(questions.length, 1);
        const [q] = questions;
        assert.equal(q.questionType, 'text_input');
        assert.match(q.prompt, /Найдите вероятность P\(A\|B\)/);
        assert.ok(q.parseConfidence >= 0.85, `expected high confidence, got ${q.parseConfidence}`);
        assert.equal(h.capturedUnknowns.filter((u) => u.reason === 'low_confidence').length, 0);

        const ok = h.api.applyAnswersToQuestion(q, [{ answerText: '0.25' }], 'set-all');
        assert.equal(ok, true);
        assert.equal(h.w.document.getElementById('input_b33874d7_2_1').value, '0.25');

        const standalone = openeduParser.parseDocumentTree(h.w.document);
        assert.equal(standalone.length, 1);
        assert.match(standalone[0].prompt, /Найдите вероятность P\(A\|B\)/);
        assert.ok(standalone[0].parseConfidence >= 0.85);
    } finally {
        h.dom.window.close();
    }
});

test('Fix 5B (bce956e7): SoftSkills .inputtype.option-input select rescues prompt from adjacent <td><label> or text node without low_confidence', () => {
    const html = `
        <div class="problems-wrapper" data-problem-id="block-v1:urfu+SoftSkills+fall_2026+type@problem+block@bce956e7">
            <div class="problem">
                <div>
                    <table>
                        <tbody>
                            <tr>
                                <td><label>Стиль разрешения конфликта при компромиссе</label></td>
                                <td>
                                    <div class="inputtype option-input ">
                                        <select name="input_bce956e7_4_1" id="input_bce956e7_4_1">
                                            <option value="">Выберите вариант</option>
                                            <option value="opt1">Сотрудничество</option>
                                            <option value="opt2">Компромисс</option>
                                            <option value="opt3">Избегание</option>
                                        </select>
                                        <div class="indicator-container">
                                            <span class="status unanswered" id="status_bce956e7_4_1"><span class="sr"></span><span class="status-icon"></span></span>
                                        </div>
                                        <p class="answer" id="answer_bce956e7_4_1"></p>
                                    </div>
                                </td>
                            </tr>
                        </tbody>
                    </table>
                </div>
            </div>
        </div>`;

    const h = loadOpeneduHarness(html, { suppressCycleRun: true });
    try {
        const questions = h.api.parseQuestions();
        assert.equal(questions.length, 1);
        const [q] = questions;
        assert.equal(q.questionType, 'select');
        assert.match(q.prompt, /Стиль разрешения конфликта при компромиссе/);
        assert.ok(q.parseConfidence >= 0.85, `expected high confidence, got ${q.parseConfidence}`);
        assert.equal(h.capturedUnknowns.filter((u) => u.reason === 'low_confidence').length, 0);

        const ok = h.api.applyAnswersToQuestion(q, [{ answerText: 'Компромисс' }], 'set-all');
        assert.equal(ok, true);
        assert.equal(h.w.document.getElementById('input_bce956e7_4_1').value, 'opt2');

        const standalone = openeduParser.parseDocumentTree(h.w.document);
        assert.equal(standalone.length, 1);
        assert.match(standalone[0].prompt, /Стиль разрешения конфликта при компромиссе/);
        assert.ok(standalone[0].parseConfidence >= 0.85);
    } finally {
        h.dom.window.close();
    }
});

// ============================================================================
// 6. Stability Regressions: single text_input & standard OpenEdu fieldset
// ============================================================================

test('Regression: single text_input ("Calculate the result") preserves exact qv2_406923e8eaafdd7f67499fe664152a15 and standard fieldset keeps identical prompt & questionKey', () => {
    const singleTextHtml = `
        <div class="problem">
            <div class="wrapper-problem-response">
                <p>Calculate the result</p>
                <div class="capa_inputtype">
                    <input type="text" name="input_x_2_1">
                    <span class="trailing_text">meters</span>
                </div>
            </div>
        </div>`;
    const textDom = new JSDOM('<!doctype html><html><body>' + singleTextHtml + '</body></html>', { url: 'https://courses.openedu.ru/test' });
    try {
        const parsed = openeduParser.parseDocument(textDom.window.document);
        assert.equal(parsed.length, 1);
        assert.equal(parsed[0].prompt, 'Calculate the result');
        assert.equal(parsed[0].questionKey, 'qv2_406923e8eaafdd7f67499fe664152a15');
    } finally {
        textDom.window.close();
    }

    const fieldsetHtml = `
        <div class="problems-wrapper" data-problem-id="p_std_fieldset">
            <div class="problem">
                <div class="wrapper-problem-response" role="group">
                    <fieldset>
                        <legend class="response-fieldset-legend field-group-hd">Выберите верные утверждения о TCP:</legend>
                        <div class="field">
                            <input type="checkbox" name="input_std_2_1[]" id="input_std_2_1_choice_0" class="field-input input-checkbox" value="choice_0">
                            <label for="input_std_2_1_choice_0">Гарантирует доставку</label>
                        </div>
                        <div class="field">
                            <input type="checkbox" name="input_std_2_1[]" id="input_std_2_1_choice_1" class="field-input input-checkbox" value="choice_1">
                            <label for="input_std_2_1_choice_1">Устанавливает соединение</label>
                        </div>
                        <div class="field">
                            <input type="checkbox" name="input_std_2_1[]" id="input_std_2_1_choice_2" class="field-input input-checkbox" value="choice_2">
                            <label for="input_std_2_1_choice_2">Работает без подтверждений</label>
                        </div>
                    </fieldset>
                </div>
            </div>
        </div>`;

    const expectedKey = openeduShared.buildStableQuestionKeyBase({
        sourcePath: '/xblock/block-v1:urfu+SoftSkills+fall_2026+type@vertical+block@34ffff8460e14adc882b0dd8665f9733',
        prompt: 'Выберите верные утверждения о TCP:',
        answerTexts: ['Гарантирует доставку', 'Устанавливает соединение', 'Работает без подтверждений'],
        choiceCount: 3,
        textInputCount: 0,
        allowsMultipleAnswers: true
    });

    const h = loadOpeneduHarness(fieldsetHtml, { suppressCycleRun: true });
    try {
        const questions = h.api.parseQuestions();
        assert.equal(questions.length, 1);
        assert.equal(questions[0].questionType, 'multiple_choice');
        assert.equal(questions[0].prompt, 'Выберите верные утверждения о TCP:');
        assert.equal(questions[0].questionKey, expectedKey);
        const ok = h.api.applyAnswersToQuestion(questions[0], [
            { answerText: 'Гарантирует доставку' },
            { answerText: 'Устанавливает соединение' }
        ], 'set-all');
        assert.equal(ok, true);
        assert.equal(h.w.document.getElementById('input_std_2_1_choice_0').checked, true);
        assert.equal(h.w.document.getElementById('input_std_2_1_choice_1').checked, true);
        assert.equal(h.w.document.getElementById('input_std_2_1_choice_2').checked, false);
    } finally {
        h.dom.window.close();
    }
});

test('Fix 3C: custom checkbox wrapper falls back to label.click() when needed and respects disabled state', () => {
    const html = `
        <div class="problems-wrapper" data-problem-id="p_custom_cb">
            <div class="problem">
                <p>Выберите поддерживаемые режимы:</p>
                <div class="cards-list">
                    <div class="card-item"><div><input type="checkbox" id="c1"><label for="c1"></label></div><span>Режим Альфа</span></div>
                    <div class="card-item"><div><input type="checkbox" id="c2" disabled><label for="c2"></label></div><span>Режим Бета (закрыт)</span></div>
                </div>
            </div>
        </div>`;

    const h = loadOpeneduHarness(html, { suppressCycleRun: true });
    try {
        const c1 = h.w.document.getElementById('c1');
        const l1 = h.w.document.querySelector('label[for="c1"]');
        const c2 = h.w.document.getElementById('c2');
        let labelClicks = 0;
        // Simulate a custom widget that prevents direct input click and handles toggle on label click
        c1.addEventListener('click', (e) => {
            if (!c1.__fromLabel) e.preventDefault();
        });
        l1.addEventListener('click', () => {
            labelClicks += 1;
            c1.__fromLabel = true;
            c1.checked = true;
            c1.__fromLabel = false;
        });

        h.api.dispatchInputState(c1, true);
        assert.equal(c1.checked, true);
        assert.equal(labelClicks, 1);

        // Disabled input must NEVER be toggled
        h.api.dispatchInputState(c2, true);
        assert.equal(c2.checked, false);
    } finally {
        h.dom.window.close();
    }
});

test('Fix 5C: ordinary select with existing prompt keeps identical prompt & questionKey while bare inline option-input rescues preceding text', () => {
    const ordinaryHtml = `
        <div class="problems-wrapper" data-problem-id="p_ord_select">
            <div class="problem">
                <div class="wrapper-problem-response" role="group">
                    <p>Какой протокол работает на транспортном уровне?</p>
                    <div class="inputtype option-input">
                        <select name="input_ord_2_1" id="input_ord_2_1">
                            <option value="">Выберите...</option>
                            <option value="tcp">TCP</option>
                            <option value="ip">IP</option>
                        </select>
                    </div>
                </div>
            </div>
        </div>`;
    const expectedKey = openeduShared.buildStableQuestionKeyBase({
        sourcePath: '/xblock/block-v1:urfu+SoftSkills+fall_2026+type@vertical+block@34ffff8460e14adc882b0dd8665f9733',
        prompt: 'Какой протокол работает на транспортном уровне?',
        answerTexts: ['TCP', 'IP'],
        choiceCount: 2,
        textInputCount: 0,
        allowsMultipleAnswers: false
    });
    const h1 = loadOpeneduHarness(ordinaryHtml, { suppressCycleRun: true });
    try {
        const qs = h1.api.parseQuestions();
        assert.equal(qs.length, 1);
        assert.equal(qs[0].prompt, 'Какой протокол работает на транспортном уровне?');
        assert.equal(qs[0].questionKey, expectedKey);
    } finally {
        h1.dom.window.close();
    }

    const bareInlineSelectHtml = `
        <div class="problems-wrapper" data-problem-id="p_bare_select">
            <div class="problem">
                <div>
                    <label for="input_bare_sel_4_1">Уровень коммуникации в конфликтной ситуации</label>
                    <div class="inputtype option-input ">
                        <select name="input_bare_sel_4_1" id="input_bare_sel_4_1">
                            <option value="">Выберите...</option>
                            <option value="a">Деловой</option>
                            <option value="b">Игровой</option>
                        </select>
                        <p class="answer"></p>
                    </div>
                </div>
            </div>
        </div>`;
    const h2 = loadOpeneduHarness(bareInlineSelectHtml, { suppressCycleRun: true });
    try {
        const qs = h2.api.parseQuestions();
        assert.equal(qs.length, 1);
        assert.equal(qs[0].questionType, 'select');
        assert.match(qs[0].prompt, /Уровень коммуникации в конфликтной ситуации/);
        assert.ok(qs[0].parseConfidence >= 0.85);
        assert.equal(h2.capturedUnknowns.filter((u) => u.reason === 'low_confidence').length, 0);
    } finally {
        h2.dom.window.close();
    }
});

test('Fix 1B (9ff9fa5b): 3-column MatchingTableVueApp with multi-card drop cells parses once (no twin root) and applies multiple cards per cell', () => {
    const html = `
        <div class="problems-wrapper" data-problem-id="p_9ff9fa5b">
            <div class="problem">
                <div>
                    <p>Распределите инструменты по этапам управления проектом</p>
                    <div id="wrap_step_14" class="adv-app" data-type="MatchingTableVueApp">
                        <div>
                            <table class="matching-table bg-whate shadow-1 border-round">
                                <tr>
                                    <td class="conf-text conf-header bg-grey-1"><div class="answer"><p><strong>№</strong></p></div></td>
                                    <td class="conf-text conf-header bg-grey-1 w40"><div class="answer"><p><strong>Этап</strong></p></div></td>
                                    <td class="conf-text conf-header bg-grey-1 w40"><div class="answer"><p><strong>Ответы</strong></p></div></td>
                                </tr>
                                <tr>
                                    <td class="conf-text conf-header bg-grey-1"><div class="answer"><p>1</p></div></td>
                                    <td class="conf-text conf-header bg-grey-1 w40"><div class="answer"><p>Планирование</p></div></td>
                                    <td id="id_ZOsI9WCG" class="conf-answers-place conf-inputable input-place w40"></td>
                                </tr>
                                <tr>
                                    <td class="conf-text conf-header bg-grey-1"><div class="answer"><p>2</p></div></td>
                                    <td class="conf-text conf-header bg-grey-1 w40"><div class="answer"><p>Завершение</p></div></td>
                                    <td id="id_WYuKTvFm" class="conf-answers-place conf-inputable input-place w40"></td>
                                </tr>
                            </table>
                            <div class="bg-white shadow-1">
                                <div class="answers bg-white h50">
                                    <div id="id_8BNL2wr3" class="answer bg-grey-1 shadow-1"><p>Диаграмма Ганта</p></div>
                                    <div id="id_coVykFNL" class="answer bg-grey-1 shadow-1"><p>Реестр рисков</p></div>
                                    <div id="id_VKYvtqWH" class="answer bg-grey-1 shadow-1"><p>Акт приёмки</p></div>
                                </div>
                            </div>
                        </div>
                    </div>
                    <div class="wrapper-problem-response">
                        <div class="capa_inputtype textline"><input type="text" name="input_9ff_2_1" id="input_9ff_2_1" value=""></div>
                    </div>
                </div>
            </div>
        </div>`;

    const h = loadOpeneduHarness(html, {
        suppressCycleRun: true,
        getBoundingClientRect() {
            if (this.classList?.contains('problem')) return { width: 800, height: 500, top: 50, left: 0 };
            if (this.id === 'wrap_step_14') return { width: 780, height: 400, top: 120, left: 0 };
            return { width: 760, height: 30, top: 90, left: 0 };
        }
    });
    try {
        const qs = h.api.parseQuestions();
        assert.equal(qs.length, 1, 'must NOT duplicate .problem (9ff9fa5b) and inner wrapper (f0407e40)');
        const [q] = qs;
        assert.equal(q.questionType, 'drag_table');
        const ok = h.api.applyAnswersToQuestion(q, [
            { answerKey: 'match:id_ZOsI9WCG:id_8BNL2wr3', answerText: '1 | Планирование /: Диаграмма Ганта' },
            { answerKey: 'match:id_ZOsI9WCG:id_coVykFNL', answerText: '1 | Планирование /: Реестр рисков' },
            { answerKey: 'match:id_WYuKTvFm:id_VKYvtqWH', answerText: '2 | Завершение /: Акт приёмки' }
        ], 'set-all');
        assert.equal(ok, true);
        assert.deepEqual(JSON.parse(h.w.document.getElementById('input_9ff_2_1').value), {
            answer: {
                id_ZOsI9WCG: ['id_8BNL2wr3', 'id_coVykFNL'],
                id_WYuKTvFm: ['id_VKYvtqWH']
            }
        });
        assert.ok(h.w.document.getElementById('id_ZOsI9WCG').contains(h.w.document.getElementById('id_8BNL2wr3')));
        assert.ok(h.w.document.getElementById('id_ZOsI9WCG').contains(h.w.document.getElementById('id_coVykFNL')));
        assert.ok(h.w.document.getElementById('id_WYuKTvFm').contains(h.w.document.getElementById('id_VKYvtqWH')));
        assert.equal(h.capturedUnknowns.length, 0);
    } finally {
        h.dom.window.close();
    }
});

// ============================================================================
// 7. Codex Cross-Review Regressions (P1 #1, P1 #2, P2)
// ============================================================================

test('Review P1 #1: getMatchingTableInput selects empty hidden backing input instead of unrelated text input with user value "42"', () => {
    const html = `
        <div class="problems-wrapper" data-problem-id="p_review_p1_1">
            <div class="problem">
                <div class="adv-app" data-type="MatchingTableVueApp">
                    <div>
                        <p>Соотнесите категорию и карточку</p>
                        <table class="matching-table">
                            <tr>
                                <td class="bg-grey-1 w50"><div class="answer"><p><strong>Категория 1</strong></p></div></td>
                            </tr>
                            <tr class="h250">
                                <td id="id_cell1" class="w50"></td>
                            </tr>
                        </table>
                        <div class="answers bg-white h50">
                            <div id="id_card1" class="answer bg-grey-1 shadow-1"><p>Карточка 1</p></div>
                        </div>
                    </div>
                </div>
                <input type="hidden" id="backing" value="">
                <div class="other-question">
                    <p>Сколько будет 6 * 7?</p>
                    <input type="text" id="unrelated" value="42">
                </div>
            </div>
        </div>`;

    const h = loadOpeneduHarness(html, { suppressCycleRun: true });
    try {
        const problem = h.w.document.querySelector('.problem');
        const backing = h.w.document.getElementById('backing');
        const unrelated = h.w.document.getElementById('unrelated');

        const selectedInput = h.api.getMatchingTableInput(problem);
        assert.equal(selectedInput, backing, 'must select adjacent empty hidden #backing, never #unrelated text input');

        const questions = h.api.parseQuestions();
        const matchingQ = questions.find((q) => q.questionType === 'drag_table');
        assert.ok(matchingQ, 'matching table question must be parsed');

        const ok = h.api.applyAnswersToQuestion(matchingQ, [{ answerText: 'Категория 1: Карточка 1' }], 'set-all');
        assert.equal(ok, true);
        assert.deepEqual(JSON.parse(backing.value), { answer: { id_cell1: ['id_card1'] } });
        assert.equal(unrelated.value, '42', 'unrelated text question value must remain untouched');
    } finally {
        h.dom.window.close();
    }
});

test('Review P1 #2: two independent nameless checkbox groups in one .problem parse as 2 separate questions and set-all on first does not touch second', () => {
    const html = `
        <div class="problems-wrapper" data-problem-id="p_review_p1_2">
            <div class="problem">
                <p>First question?</p>
                <div class="group-one">
                    <input type="checkbox" id="a"><label for="a">One</label>
                    <input type="checkbox" id="b"><label for="b">Two</label>
                </div>
                <p>Second question?</p>
                <div class="group-two">
                    <input type="checkbox" id="c"><label for="c">Three</label>
                    <input type="checkbox" id="d"><label for="d">Four</label>
                </div>
            </div>
        </div>`;

    const h = loadOpeneduHarness(html, { suppressCycleRun: true });
    try {
        const questions = h.api.parseQuestions();
        assert.equal(questions.length, 2, `expected 2 independent questions, got ${questions.length}: ${JSON.stringify(questions.map((q) => q.prompt))}`);
        const [q1, q2] = questions;
        assert.equal(q1.questionType, 'multiple_choice');
        assert.equal(q2.questionType, 'multiple_choice');
        assert.equal(q1.prompt, 'First question?');
        assert.equal(q2.prompt, 'Second question?');
        assert.notEqual(q1.questionKey, q2.questionKey);
        assert.deepEqual([...q1.options.map((o) => o.answerText)], ['One', 'Two']);
        assert.deepEqual([...q2.options.map((o) => o.answerText)], ['Three', 'Four']);

        // Pre-check an option in the second question and verify set-all on first does NOT touch it
        const cbC = h.w.document.getElementById('c');
        cbC.checked = true;
        const ok1 = h.api.applyAnswersToQuestion(q1, [{ answerText: 'One' }], 'set-all');
        assert.equal(ok1, true);
        assert.equal(h.w.document.getElementById('a').checked, true);
        assert.equal(h.w.document.getElementById('b').checked, false);
        assert.equal(cbC.checked, true, 'set-all on First question must NOT uncheck Second question');
        assert.equal(h.w.document.getElementById('d').checked, false);

        const ok2 = h.api.applyAnswersToQuestion(q2, [{ answerText: 'Four' }], 'set-all');
        assert.equal(ok2, true);
        assert.equal(cbC.checked, false);
        assert.equal(h.w.document.getElementById('d').checked, true);
        assert.equal(h.w.document.getElementById('a').checked, true, 'set-all on Second question must NOT uncheck First question');
    } finally {
        h.dom.window.close();
    }
});

test('Review P2: isMatchingTableVueDropCell rejects TH, decorative/text cells, and bare empty cells while accepting 8dd0b346 and .conf-answers-place drop cells', () => {
    const html = `
        <table class="matching-table">
            <tr>
                <th id="id_header">Header</th>
                <td id="decoration">Decorative text</td>
                <td id="id_static">Static text</td>
                <td></td>
            </tr>
            <tr>
                <td class="bg-grey-1 w50"><div class="answer"><p><strong>Квадрант 1</strong></p></div></td>
                <td class="bg-grey-1 w50"><div class="answer"><p><strong>Квадрант 2</strong></p></div></td>
            </tr>
            <tr class="h250">
                <td id="id_drop1" class="w50"></td>
                <td class="w50"></td>
            </tr>
            <tr>
                <td class="conf-text conf-header">Строка</td>
                <td id="id_std" class="conf-answers-place conf-inputable input-place"></td>
            </tr>
        </table>`;

    const h = loadOpeneduHarness(html, { suppressCycleRun: true });
    try {
        const doc = h.w.document;
        const thHeader = doc.getElementById('id_header');
        const tdDecoration = doc.getElementById('decoration');
        const tdStaticId = doc.getElementById('id_static');
        const bareEmptyTd = doc.querySelector('tr:first-child td:last-child');
        const greyHeaderTd = doc.querySelector('td.bg-grey-1.w50');
        const dropWithId = doc.getElementById('id_drop1');
        const dropMatrixIdless = doc.querySelector('tr.h250 td.w50:last-child');
        const dropStandard = doc.getElementById('id_std');

        assert.equal(h.api.isMatchingTableVueDropCell(thHeader), false, 'TH must never be a drop cell');
        assert.equal(h.api.isMatchingTableVueDropCell(tdDecoration), false, 'decorative text TD must not be a drop cell');
        assert.equal(h.api.isMatchingTableVueDropCell(tdStaticId), false, 'TD with id_ and static text must not be a drop cell');
        assert.equal(h.api.isMatchingTableVueDropCell(bareEmptyTd), false, 'random empty TD in non-matrix row must not be a drop cell');
        assert.equal(h.api.isMatchingTableVueDropCell(greyHeaderTd), false, 'bg-grey-1 header cell must not be a drop cell');
        assert.equal(h.api.isMatchingTableVueDropCell(dropWithId), true, '8dd0b346 drop cell with id_ and w50 must be accepted');
        assert.equal(h.api.isMatchingTableVueDropCell(dropMatrixIdless), true, '8dd0b346 id-less drop cell in tr.h250 must be accepted');
        assert.equal(h.api.isMatchingTableVueDropCell(dropStandard), true, 'standard .conf-answers-place drop cell must be accepted');
    } finally {
        h.dom.window.close();
    }
});
