const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');

function page(problems) {
    const body = problems.map((html, index) => `<div class="xblock-student_view-problem"><div class="problems-wrapper" data-url="/handler/${index}" data-problem-id="p${index}"><div class="problem">${html}</div><button class="submit">Отправить</button></div></div>`).join('');
    return pageHtml(body);
}

function pageHtml(body, asFrame = false) {
    const dom = new JSDOM('<!doctype html><body>' + body, { url: 'https://courses.openedu.ru/xblock/test', runScripts: 'outside-only' });
    const w = dom.window;
    w.chrome = { runtime: { onMessage: { addListener() {} } } };
    w.HTMLElement.prototype.getBoundingClientRect = () => ({ width: 800, height: 30, top: 0, left: 0 });
    for (const file of ['platform_settings', 'openedu_shared', 'openedu_course_api', 'openedu_parser', 'openedu_content']) {
        let code = fs.readFileSync(require.resolve('../js/' + file + '.js'), 'utf8');
        if (file === 'openedu_content' && asFrame) code = code.replace('const isTopFrame = window === window.top;', 'const isTopFrame = false;');
        if (file === 'openedu_content') code = code.replace('    boot();', 'dataConsent = true; settings = window.ParamExtSettings.normalizeSettings({}); window.__test = { parseQuestions, buildQuestionAiExport, requestApplyAnswers, syncIframeStateToTop };');
        w.eval(code);
    }
    const questions = w.__test.parseQuestions();
    const items = questions.map((question, index) => ({ question, index }));
    return { dom, w, questions, export: () => w.__test.buildQuestionAiExport(items) };
}

const inlineSentenceFixture = fs.readFileSync(require.resolve('./fixtures/openedu-inline-sentence-blanks.html'), 'utf8');
const input = (id, value = '') => `<span class="textline"><input type="text" id="input_${id}" name="input_${id}" value="${value}"><span class="status incorrect">Неверно</span><p class="answer" id="answer_${id}">secret feedback</p></span>`;


test('unrelated inline sentences have independent keys when another question is removed', () => {
    const p = pageHtml(inlineSentenceFixture);
    try {
        const [first, second] = p.questions;
        assert.notEqual(first.questionKey, second.questionKey);
        assert.notEqual(first.questionFingerprint, second.questionFingerprint);
        first.root.closest('.problems-wrapper').remove();
        const remaining = p.w.__test.parseQuestions();
        assert.equal(remaining.length, 1);
        assert.equal(remaining[0].questionKey, second.questionKey);
        assert.equal(remaining[0].questionFingerprint, second.questionFingerprint);
    } finally { p.dom.window.close(); }
});

test('inline prompt and identity ignore user values, hidden solutions, grading and extension UI', () => {
    const p = pageHtml(inlineSentenceFixture);
    try {
        const inlineSentenceFixture = fs.readFileSync(require.resolve('./fixtures/openedu-inline-sentence-blanks.html'), 'utf8');
const input = p.w.document.querySelector('input[type="text"]');
        input.value = 'OLD USER GUESS';
        input.setAttribute('value', 'OLD USER GUESS');
        const scope = input.closest('.inline-input-task');
        scope.querySelector('.solution-span').textContent = 'HIDDEN SOLUTION';
        scope.querySelector('.trailing_text').textContent = 'HIDDEN TRAILING TEXT';
        scope.querySelector('.status').textContent = 'NEW GRADING FEEDBACK';
        const widget = p.w.document.createElement('span');
        widget.className = 'moodush-openedu-inline-menu'; widget.textContent = 'MooDuSh EXISTING ANSWER';
        scope.prepend(widget);
        const reparsed = p.w.__test.parseQuestions();
        assert.equal(reparsed[0].prompt, p.questions[0].prompt);
        assert.equal(reparsed[0].questionKey, p.questions[0].questionKey);
        const exported = p.w.__test.buildQuestionAiExport(reparsed.map((question, index) => ({ question, index })));
        for (const noise of ['OLD USER GUESS', 'HIDDEN SOLUTION', 'HIDDEN TRAILING TEXT', 'NEW GRADING FEEDBACK', 'EXISTING ANSWER']) {
            assert.ok(!exported[0].prompt.includes(noise), noise);
        }
    } finally { p.dom.window.close(); }
});

test('inline multi-blank sentences identify each target in the parsed question itself', () => {
    const p = page([`<p>Вставьте пропущенные слова</p><div class="inline-input-task"><span>Генерация идей направлена на создание гибкого (за счет <div class="wrapper-problem-response">${input('first')}</div>) и плавного (за счет <div class="wrapper-problem-response">${input('second')}</div>) инновационного процесса.</span></div>`]);
    try {
        assert.equal(p.questions.length, 2);
        assert.match(p.questions[0].prompt, /гибкого \(за счет \[ANSWER 1\]\) и плавного \(за счет \[BLANK 2\]\)/);
        assert.match(p.questions[1].prompt, /гибкого \(за счет \[BLANK 1\]\) и плавного \(за счет \[ANSWER 2\]\)/);
        assert.notEqual(p.questions[0].questionKey, p.questions[1].questionKey);
    } finally { p.dom.window.close(); }
});

test('data-content fallback preserves inline sentences before live controls render', () => {
    const fixture = new JSDOM(inlineSentenceFixture);
    const hosts = [...fixture.window.document.querySelectorAll('.problems-wrapper')];
    for (const host of hosts) { host.setAttribute('data-content', host.innerHTML); host.replaceChildren(); }
    const p = pageHtml(fixture.window.document.body.innerHTML);
    try {
        assert.equal(p.questions.length, 2);
        assert.ok(p.questions.every(question => question.fromVirtualContent));
        assert.match(p.questions[0].prompt, /создание \[ANSWER 1\] количества идей/);
        assert.match(p.questions[1].prompt, /Используйте \[ANSWER 1\] идеи, если работа команды/);
        assert.ok(p.export().every(question => question.prompt.includes('[ANSWER 1]')));
    } finally { p.dom.window.close(); fixture.window.close(); }
});

const inlineSelectFixture = fs.readFileSync(require.resolve('./fixtures/openedu-inline-selects.html'), 'utf8');

test('dropdown instructions do not create the reported empty Q9/Q14 phantom questions', () => {
    const p = pageHtml(inlineSelectFixture);
    try {
        assert.equal(p.questions.length, 2, 'two dropdown tasks must produce exactly two questions');
        assert.ok(p.questions.every(question => question.questionType === 'select'));
        assert.ok(p.questions.every(question => question.options.length === 4));
        assert.ok(p.questions.every(question => question.options.every(option => option.inputType === 'select')));
        assert.equal(p.questions[0].prompt, 'Суть морфологического анализа – придумать максимальное количество решений для отдельных частей проекта, [ANSWER 1] их случайным образом.');
        assert.equal(p.questions[1].prompt, 'Бодисторминг основывается на изменении [ANSWER 1] вокруг пользователя.');
        const exported = p.export();
        assert.equal(exported.length, 2);
        assert.ok(exported.every(question => question.prompt && question.type === 'select'));
        assert.ok(exported.every(question => question.options.every(option => option.answerText !== 'Выберите правильный вариант ответа')));
        assert.ok(!exported[0].prompt.includes('Бодисторминг'));
        assert.ok(!exported[1].prompt.includes('морфологического'));
    } finally { p.dom.window.close(); }
});

test('dropdown answers still apply to native controls after removing phantom instruction questions', () => {
    const p = pageHtml(inlineSelectFixture);
    try {
        for (const question of p.questions) {
            const option = question.options[1];
            assert.equal(p.w.__test.requestApplyAnswers(question, [{ answerKey: option.answerKey, answerText: option.answerText }], 'set-all'), true);
            assert.equal(p.w.document.getElementById(option.inputId).value, option.inputValue);
        }
        const reparsed = p.w.__test.parseQuestions();
        assert.equal(reparsed.length, 2);
        assert.deepEqual(Array.from(reparsed, question => question.prompt), Array.from(p.questions, question => question.prompt));
        assert.deepEqual(Array.from(reparsed, question => question.questionKey), Array.from(p.questions, question => question.questionKey));
    } finally { p.dom.window.close(); }
});

test('generic wording remains a real answer when its label is paired with a radio input', () => {
    const p = page(['<fieldset><legend>Which sentence is an instruction?</legend><input type="radio" id="instruction" name="choice" value="a"><label for="instruction">Выберите правильный вариант ответа</label><input type="radio" id="answer" name="choice" value="b"><label for="answer">Другое предложение</label></fieldset>']);
    try {
        assert.equal(p.questions.length, 1);
        assert.equal(p.questions[0].options.length, 2);
        assert.equal(p.questions[0].options[0].answerText, 'Выберите правильный вариант ответа');
    } finally { p.dom.window.close(); }
});

test('inline dropdown sentences also parse from data-content before the live DOM is rendered', () => {
    const fixture = new JSDOM(inlineSelectFixture);
    for (const host of fixture.window.document.querySelectorAll('.problems-wrapper')) {
        host.setAttribute('data-content', host.innerHTML); host.replaceChildren();
    }
    const p = pageHtml(fixture.window.document.body.innerHTML);
    try {
        assert.equal(p.questions.length, 2);
        assert.ok(p.questions.every(question => question.fromVirtualContent && question.questionType === 'select'));
        assert.match(p.questions[0].prompt, /\[ANSWER 1\] их случайным образом/);
        assert.match(p.questions[1].prompt, /\[ANSWER 1\] вокруг пользователя/);
    } finally { p.dom.window.close(); fixture.window.close(); }
});

const mixedUnsupportedFixture = fs.readFileSync(require.resolve('./fixtures/openedu-mixed-unsupported.html'), 'utf8');

test('mixed-page export keeps matching/radio tasks and omits the unsupported simulator', () => {
    const p = pageHtml(mixedUnsupportedFixture);
    try {
        assert.equal(p.w.ParamExtOpeneduShared.findUnsupportedTasks(p.w.document).length, 1);
        assert.equal(p.questions.length, 2);
        assert.deepEqual(Array.from(p.questions, q => q.questionType), ['drag_table', 'single_choice']);
        assert.match(p.questions[1].prompt, /Ваша рабочая группа вынесла на итоговое обсуждение/);
        assert.ok(p.export().every(q => q.type !== 'unknown'));
        // Even if the simulator later mounts native choices, it must stay out
        // of the parser, prompt, and answer application workflow.
        p.w.document.querySelector('.jsinput').insertAdjacentHTML('beforeend', '<fieldset><legend>UNSUPPORTED SIMULATOR</legend><input type="radio" id="sim_choice" name="sim_choice"><label for="sim_choice">SIMULATOR ONLY ANSWER</label></fieldset>');
        const parsed = p.w.__test.parseQuestions();
        assert.equal(parsed.length, 2);
        assert.ok(!JSON.stringify(parsed.map(q => ({prompt:q.prompt, options:q.options}))).includes('UNSUPPORTED SIMULATOR'));
        assert.ok(!JSON.stringify(parsed.map(q => ({prompt:q.prompt, options:q.options}))).includes('SIMULATOR ONLY ANSWER'));
    } finally { p.dom.window.close(); }
});

