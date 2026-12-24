const test = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const parser = require('../js/adapters/moodle_v2_parser');
const content = require('../js/adapters/moodle_v2_content');
const submissions = require('../js/adapters/moodle_v2_summary');
const runtime = require('../js/core/lms_runtime');
const url = 'http://example.edu/mod/quiz/review.php?attempt=98765&cmid=21';
const question = (grade = '1 / 1', state = '', text = '', value = 'Blue') => `
    <div id="question-31-1" class="que shortanswer ${state}">
        <div class="info"><div class="grade">${grade}</div><div class="state">${text}</div></div>
        <div class="formulation"><div class="qtext"><span class="text-warning text-danger">PrivatePrompt</span></div>
        <input type="text" value="${value}"></div><div class="outcome"></div>
    </div>`;
const menu = '<div data-region="usermenu"><span class="usertext">Alex Test</span></div>';
const owner = name => `<table class="quizreviewsummary"><tr><th>Студент</th><td>${name}</td></tr></table>`;
const page = (html, address = url, classes = 'course-12 cmid-21') =>
    new JSDOM(`<body class="${classes}">${html}</body>`, { url: address }).window.document;

test('Boost owner matching accepts self and rejects foreign or unverified identities', () => {
    const match = html => parser.matchPage(url, page(html + question()));
    for (const html of [menu, menu + owner(' ALEX   Test '), menu + owner('<a href="/user/profile.php">Alex Test</a>'), menu + owner(''),
        menu + owner('<a href="/user/view.php?id=97">Alex Test</a>'),
        '<div class="usermenu"><img class="userpicture" alt="Alex Test"></div>' + owner('Alex Test'),
        '<div class="usermenu">Alex Test</div>' + owner('Alex Test'),
        '<div class="usermenu"><img src="/pluginfile.php/234/user/icon/boost/f1"></div>' +
            owner('<img class="userpicture" src="/pluginfile.php/234/user/icon/boost/f2">'),
    ]) assert.equal(match(html), 'review', html);
    for (const html of [menu + owner('Other Student'),
        '<div class="usermenu"><img src="/pluginfile.php/234/user/icon/boost/f1"></div>' +
            owner('<img class="userpicture" src="/pluginfile.php/345/user/icon/boost/f1">'), menu + owner('<span data-userid="55"></span>'),
        menu + '<div class="otherattempts"></div>', '<a href="/mod/quiz/report.php">Report</a>', '<div class="quizpreview"></div>',
        '<div class="usermenu" data-userid="31">Alex Test</div>' + owner('<a href="/user/view.php?id=97">Alex Test</a>'),
        '<div class="usermenu" data-userid="31">Alex Test</div>' + owner('<a href="/user/view.php?id=31">Other</a>'),
    ]) assert.equal(match(html), null, html);
    for (const html of ['<a href="/user/profile.php?id=31">User</a>', '<a href="/user/view.php?id=31">User</a>',
        '<img src="/theme/image.php/boost/core/473/user/f1?userid=31">', '<span data-userid="31"></span>']) {
        const d = page('<div data-region="usermenu">' + html + '</div>');
        assert.equal(parser.extractOwnUserId(d, parser.context(url)), '31');
    }
    const d = page('<div class="custom"><a href="/user/profile.php?id=71">Me</a></div>' + question());
    runtime.documents.set(d, runtime.resolve({ defaults: { selectors: { extraUserIdSelectors: ['.custom'] } } }, 'moodle', url));
    assert.equal(parser.extractOwnUserId(d, parser.context(url)), '71');
});

async function evidence(...args) {
    const [q] = await parser.parseQuestions(page(question(...args)));
    return parser.extractReviewEvidence(q);
}
test('grade-only evidence uses bounded normalized ratios and the live selection', async () => {
    for (const [label, grade, verdict] of [
        ['Баллов: 1,00 из 1,00', 1, 'correct'], ['2,00 / 2,00', 1, 'correct'],
        ['Mark 1.00 out of 1.00', 1, 'correct'], ['999 / 1000', 1, 'correct'],
        ['0,00 из 1,00', 0, 'incorrect'], ['1 / 1000', 0, 'incorrect'], ['1 / 2', 0.5, 'partial'],
    ]) assert.deepEqual(await evidence(label), [{ scope: 'question', kind: 'grade', grade, verdict }]);
    for (const args of [['1 / 0'], ['-1 / 2'], ['2 / 1'], ['1 1'], ['1 / 1 / 2'], ['1 / 1', 'incorrect'],
        ['0 / 1', 'correct'], ['1 / 1', 'partiallycorrect'], ['0 / 1', 'partiallycorrect'], ['1 / 1', 'ungraded'],
        ['0 / 1', 'notanswered'], ['1 / 1', '', 'Нет ответа'], ['0 / 1', '', 'Not answered'],
        ['1 / 1', '', 'Без оценки'], ['0 / 1', '', '', ''], ['0 / 1', '', 'Correct']])
        assert.deepEqual(await evidence(...args), [], args.join(' '));
    const [q] = await parser.parseQuestions(page(question()));
    q.node.querySelector('input').value = 'Red';
    assert.deepEqual(parser.extractReviewEvidence(q), []);
    const [attempt] = await parser.parseQuestions(page(question(), url.replace('review', 'attempt')));
    assert.deepEqual(parser.extractReviewEvidence(attempt), []);
});
test('hidden marks tolerate prompt styles but honor feedback and rightanswer conflicts', async () => {
    for (const grade of ['Максимальный балл 1,00', 'Макс. балл 1,00', 'Балл: 1,00', 'Балл 1,00',
        'Оценка из 1,00', 'Marked out of 1.00', 'Out of 1.00'])
        assert.deepEqual(await evidence(grade, 'correct'), [{ scope: 'question', kind: 'state', verdict: 'correct' }]);
    const [q] = await parser.parseQuestions(page(question()));
    const outcome = q.node.querySelector('.outcome');
    outcome.innerHTML = '<span class="text-warning">Incorrect</span>';
    assert.deepEqual(parser.extractReviewEvidence(q), []);
    outcome.innerHTML = '<div class="rightanswer">The correct answer is: Red</div>';
    assert.deepEqual(parser.extractReviewEvidence(q), []);
    q.node.querySelector('.grade').textContent = '0 / 1';
    assert.deepEqual(parser.extractReviewEvidence(q).map(e => e.verdict), ['correct', 'incorrect']);
    outcome.firstChild.textContent = 'The correct answer is: Blue';
    assert.deepEqual(parser.extractReviewEvidence(q), []);
});
const draft = { ...parser.context(url), stage: 'attempt', time: Date.now(), siteHost: 'example.edu',
    courseKey: '|course:12', testKey: 'cm:21' };
test('review scope only reuses fresh, unambiguous draft courses within one installation', () => {
    const d = page(question(), url, '');
    const scope = hints => parser.extractScope(url, d, hints);
    assert.equal(scope([draft]).courseKey, draft.courseKey);
    assert.equal(scope([{ ...draft, id: '32' }]).courseKey, draft.courseKey);
    for (const change of [{ origin: 'https://example.edu' }, { prefix: '/different' }, { time: 0 },
        { testKey: 'cm:41' }, { siteHost: 'other.edu' }, { id: '32', stage: 'review' }])
        assert.equal(scope([{ ...draft, ...change }]), null);
    assert.equal(scope([draft, { ...draft, id: '32', courseKey: '|course:41' }]), null);
    d.body.classList.add('course-41');
    assert.equal(scope([draft]), null);
});

function localStore(data = {}) {
    return { data, get: async () => ({ ...data }), set: async entries => Object.assign(data, entries),
        remove: async key => { delete data[key]; } };
}
async function collect(d, drafts = [], consent = true) {
    const logs = [], sent = [];
    const local = localStore({
        moodushConsentV1: { accepted: consent },
        paramExtPlatformSettingsV2: { platforms: { moodle: { enabled: true } }, moodle: { providerMode: 'moodush' },
            backend: { openedu: { hasToken: true } } },
        'moodush.v3.moodle.drafts': drafts,
    });
    const instance = await content.start({ document: d, chrome: { storage: { local } },
        telemetry: { push: (...args) => logs.push(args) },
        createClient: () => ({ dispose() {}, send: async (op, payload) => { sent.push({ op, payload }); return []; } }),
    });
    instance.dispose();
    return { logs, sent };
}
test('content sends evidence from a Boost review using a draft and logs only empty reviews', async () => {
    const d = page(menu + owner('Alex Test') + question('Баллов: 1,00 из 1,00'), url, '');
    const { logs, sent } = await collect(d, [{ ...draft, id: '32' }]);
    assert.deepEqual(logs, []);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].op, 'attempts');
    assert.equal(sent[0].payload.scope.courseKey, draft.courseKey);
    assert.equal(sent[0].payload.items[0].evidence[0].verdict, 'correct');
    assert.doesNotMatch(JSON.stringify(sent), /Alex Test|"98765"/);
});
test('review diagnostics are deduplicated and omit names, arbitrary grade strings, IDs and question content', async () => {
    const d = page(menu + question('Балл: 1,00'));
    const { logs, sent } = await collect(d);
    assert.deepEqual(sent, []);
    assert.deepEqual(logs, [['review_collect_empty', {
        host: 'example.edu', reason: 'no_evidence', qCount: 1, matchedQuestions: 1, evidenceCount: 0,
        ownUidFound: false, ownNameFound: true, foreignReason: '', hasCorrectClass: false,
        hasIncorrectClass: false, hasRightAnswer: false, hasGradeText: true, gradePattern: 'Балл: N,NN',
        courseKeysCount: 1, testKeysCount: 1,
    }, 'moodle-content']]);
    assert.deepEqual((await collect(d)).logs, []);
    for (const [doc, reason] of [
        [page(menu + owner('Other Student') + question('Alex Test 98765')), 'foreign_review'],
        [page(question(), url + '&preview=1'), 'foreign_review'],
        [page(question('Баллов: 1,00 из 1,00'), url, ''), 'no_scope'],
        [page(menu), 'no_questions'], [page(question(), url + '&attempt=77'), 'match_page'],
    ]) {
        const result = await collect(doc);
        assert.equal(result.logs.length, 1, reason);
        assert.equal(result.sent.length, 0);
        const payload = result.logs[0][1];
        assert.equal(payload.reason, reason);
        if (reason === 'no_scope') assert.equal(payload.gradePattern, 'Баллов: N,NN из N,NN');
        assert.doesNotMatch(JSON.stringify(payload), /Alex|Other|Student|98765|PrivatePrompt|attempt=|userid=/);
    }
    assert.deepEqual((await collect(page(menu), [], false)).logs, []);
    assert.deepEqual((await collect(page(menu, url.replace('review', 'attempt')))).logs, []);
});

test('independent submission without a UID is bound to the same tab, account, cmid and finished attempt', async () => {
    const local = localStore(), signal = new AbortController().signal;
    const opts = { enabled: true, connected: true, collectEnabled: true };
    const choice = `<div id="question-31-1" class="que multichoice"><div class="formulation">
        <div class="qtext">Pick one</div><div class="answer">
        <div class="r0"><input type="radio" name="q31:1_a" id="a" checked><label for="a">Blue</label></div>
        <div class="r1"><input type="radio" name="q31:1_a" id="b"><label for="b">Red</label></div>
        </div></div></div>`;
    const attempt = page(menu + choice, url.replace('review', 'attempt'));
    const scope = parser.extractScope(attempt.URL, attempt);
    const record = await submissions.recorder(attempt, local, 0, opts, scope, 'opaque', signal);
    record(await parser.parseQuestions(attempt));
    assert.equal(Object.keys(local.data).length, 1);
    assert.doesNotMatch(JSON.stringify(local.data), /Alex Test/i);
    const sent = [];
    const client = { supportsSelectionStats: true, send: async (op, payload) => {
        if (op === 'attempts') sent.push(payload);
        return [{ status: 'accepted' }];
    } };
    const check = (d, stage, sameTab = true) => {
        if (sameTab) Object.defineProperty(d.defaultView, 'sessionStorage', { value: attempt.defaultView.sessionStorage });
        return submissions.processPage(d, local, 0, opts, stage, client, signal,
            stage === 'review' ? parser.extractScope(d.URL, d) : null);
    };
    const summary = page(menu + '<form action="processattempt.php"><input name="attempt" value="98765">' +
        '<input name="finishattempt" value="1"></form>', url.replace('review', 'summary'));
    await check(summary, 'summary');
    summary.querySelector('form').dispatchEvent(new summary.defaultView.Event('submit', { bubbles: true }));
    const done = menu + choice + '<table class="quizreviewsummary"><tr><td>Finished</td></tr></table>';
    await check(page(done), 'review', false);
    await check(page(done.replace('Alex Test', 'Other Person')), 'review');
    await check(page(done, url.replace('98765', '32')), 'review');
    await check(page(done, url.replace('cmid=21', 'cmid=22'), 'course-12 cmid-22'), 'review');
    assert.equal(sent.length, 0);
    await check(page(done), 'review');
    assert.equal(sent.length, 1);
    assert.equal(sent[0].items[0].selectionOrigin, 'independent_submitted');
    assert.doesNotMatch(JSON.stringify(sent), /Alex Test|tab:|"98765"/);
    assert.deepEqual(local.data, {});
});

test('Fixture 3: Boost initials cannot borrow the reviewed student identity from #page-header', async () => {
    const avatar = '<img class="userpicture" alt="Ivan Petrov">';
    for (const header of [avatar, '<nav>' + avatar + '</nav>', '<span class="usertext" data-userid="97">Ivan Petrov</span>']) {
        const d = page(`<div class="usermenu"><span class="userinitials">AB</span></div>
            <div id="page-header">${header}</div>
            <table class="quizreviewsummary"><tr><th>Student</th><td><a href="/user/view.php?id=97">Ivan Petrov</a></td></tr></table>
            ${question('1 / 1', 'correct', '', 'StudentReply')}`);
        assert.equal(parser.matchPage(url, d), null);
        assert.equal(parser.account(d, parser.context(url)).name, null);
        const { logs, sent } = await collect(d);
        assert.deepEqual(sent, []);
        assert.equal(logs[0][1].reason, 'foreign_review');
        assert.doesNotMatch(JSON.stringify(logs), /Ivan|Petrov|StudentReply/);
    }
});

test('only quiz reports outside questions and report links in summaries block collection', () => {
    for (const stage of ['attempt', 'review']) {
        const address = url.replace('review', stage);
        const d = page('<footer><a href="/local/support/report.php">Help</a></footer>' + question(), address);
        d.querySelector('.qtext').innerHTML = '<a href="/mod/quiz/report.php">Example</a>';
        assert.equal(parser.matchPage(address, d), stage);
        for (const cls of ['quizreviewsummary', 'quizattemptsummary']) {
            const summary = page(question() + `<div class="${cls}"><a href="report.php">Report</a></div>`, address);
            assert.equal(parser.matchPage(address, summary), null);
        }
    }
});

test('manifest loads runtime rules before Moodle parser and submission tracker on all four pages', () => {
    const { content_scripts } = require('../manifest.json');
    for (const stage of ['attempt', 'review', 'summary', 'view']) {
        const entries = content_scripts.filter(entry => entry.matches.includes('*://*/*mod/quiz/' + stage + '.php*'));
        assert.equal(entries.length, 1, stage);
        const [{ js, include_globs }] = entries;
        assert.equal(include_globs, undefined);
        const runtimeIndex = js.indexOf('js/core/lms_runtime.js');
        assert.ok(runtimeIndex >= 0);
        assert.ok(runtimeIndex < js.indexOf('js/adapters/moodle_v2_parser.js'));
        assert.ok(runtimeIndex < js.indexOf('js/adapters/moodle_v2_summary.js'));
    }
});

test('trusted account labels, trimmed user IDs and localized avatar prefixes match the owner', () => {
    for (const cls of ['userfirstname', 'userfullname']) {
        const d = page(`<div class="usermenu"><button><span class="${cls}">Alex Test</span></button></div>` +
            owner('Alex Test') + question());
        assert.equal(parser.matchPage(url, d), 'review');
    }
    for (const prefix of ['Picture of ', 'Изображение ', 'Фото ']) {
        const img = `<img class="userpicture" alt="${prefix}Alex Test">`;
        const d = page(`<nav class="navbar">${img}</nav>` +
            owner(`<a href="/user/view.php?id=97">${img}</a> <a href="/user/view.php?id=97">Alex Test</a>`) + question());
        d.body.dataset.userid = ' 97 ';
        const own = parser.account(d, parser.context(url));
        assert.equal(own.uid, '97');
        assert.equal(own.name, 'alex test');
        assert.equal(parser.matchPage(url, d), 'review');
    }
});

test('saved answers and inline negative feedback cannot certify a selection', async () => {
    for (const text of ['Ответ сохранен', 'Ответ сохранён']) {
        assert.deepEqual(await evidence('1 / 1', '', text), []);
        assert.deepEqual(await evidence('Балл 1,00', 'correct', text), []);
    }
    const [q] = await parser.parseQuestions(page(question('1 / 1', 'correct')));
    const form = q.node.querySelector('.formulation');
    assert.equal(parser.extractReviewEvidence(q)[0].verdict, 'correct');
    for (const cls of ['feedbackspan', 'subquestion', 'ablock']) {
        for (const color of ['text-danger', 'text-warning']) {
            form.insertAdjacentHTML('beforeend', `<span class="${cls}"><i class="icon ${color}"></i></span>`);
            assert.deepEqual(parser.extractReviewEvidence(q), [], cls);
            form.lastElementChild.remove();
        }
    }
});
