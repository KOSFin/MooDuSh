'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const parser = require('../js/adapters/moodle_v2_parser');
const content = require('../js/adapters/moodle_v2_content');
const { createMoodushStickUI } = require('../js/ui/moodush_stick_ui');
const stepikParser = require('../js/adapters/stepik_parser');
const stepikProbe = require('../js/adapters/stepik_network_probe');

function moodleDoc(bodyHtml, stage = 'attempt', url = null) {
    const href = url || `https://exam1.urfu.ru/mod/quiz/${stage}.php?attempt=777&cmid=24510`;
    return new JSDOM(
        `<!doctype html><html><body class="course-1016 cmid-24510" data-userid="777">${bodyHtml}</body></html>`,
        { url: href },
    ).window.document;
}

test('v3.5.1 Moodle #1: Video.js / MediaElement / HTML5 audio-video stripped and pluginfile usageid/slot normalized across attempts', async () => {
    const makeVideoJsQuestion = (usageId, slot, loadingPct, localeText, stage) => `
        <div id="question-${usageId}-${slot}" class="que multianswer deferredfeedback ${stage === 'review' ? 'correct' : 'notyetanswered'}">
            <div class="info"><h3>Вопрос ${slot}</h3><div class="grade">${stage === 'review' ? 'Баллов: 1,00 из 1,00' : 'Макс. балл: 1,00'}</div></div>
            <div class="content"><div class="formulation clearfix">
                <div class="qtext">
                    <p>Listen and complete the fact file.</p>
                    <span class="mediaplugin mediaplugin_videojs d-block">
                        <span style="max-width: 400px;">
                            <div class="video-js vjs-default-skin vjs-audio" id="id_videojs_${usageId}">
                                <audio class="vjs-tech" preload="metadata">
                                    <source src="https://exam1.urfu.ru/pluginfile.php/100177/question/questiontext/${usageId}/${slot}/249667/A1_Countries%20and%20nationalities_2.mp3" type="audio/mp3">
                                    <a class="mediafallbacklink" href="https://exam1.urfu.ru/pluginfile.php/100177/question/questiontext/${usageId}/${slot}/249667/A1_Countries%20and%20nationalities_2.mp3">https://exam1.urfu.ru/pluginfile.php/100177/question/questiontext/${usageId}/${slot}/249667/A1_Countries%20and%20nationalities_2.mp3</a>
                                </audio>
                                <div class="vjs-loading-spinner"><span class="vjs-control-text">${localeText}</span></div>
                                <div class="vjs-control-bar">Текущее время 0:00 Продолжительность 1:14 Загрузка: ${loadingPct} Тип потока ПРЯМОЙ ЭФИР 1x 2x 1.75x Главы Отключить описания</div>
                                <div class="vjs-modal-dialog">настройки субтитров, откроется диалог</div>
                            </div>
                        </span>
                    </span>
                    <p>Country: <span class="subquestion"><input type="text" name="q${usageId}:${slot}_sub1" value="${stage === 'review' ? 'Spain' : ''}"></span></p>
                </div>
            </div></div>
        </div>
    `;
    const d1 = moodleDoc(makeVideoJsQuestion(6132203, 2, '0%', 'Видеоплеер загружается.', 'attempt'), 'attempt');
    const d2 = moodleDoc(makeVideoJsQuestion(9876543, 9, '42.50%', 'Video Player is loading.', 'review'), 'review');
    const [q1] = await parser.parseQuestions(d1);
    const [q2] = await parser.parseQuestions(d2);

    assert.ok(!q1.unknown && !q2.unknown);
    assert.equal(
        q1.question.segments[0],
        'Listen and complete the fact file. [audio:/pluginfile.php/100177/question/questiontext/249667/A1_Countries%20and%20nationalities_2.mp3] Country: □',
    );
    assert.deepEqual(q1.question, q2.question);
    assert.doesNotMatch(q1.question.segments[0], /Видеоплеер|Video Player|Загрузка|6132203|exam1\.urfu\.ru/);

    // Also verify qtype_ddimageortext/bgimage & dragimage strip usageid/slot (and tokenpluginfile.php token)
    const makeDdImg = (usageId, slot, tok) => `
        <div id="question-${usageId}-${slot}" class="que ddimageortext deferredfeedback notyetanswered">
            <div class="formulation">
                <div class="qtext">Match the weather</div>
                <div class="ddarea">
                    <img class="dropbackground" src="https://exam1.urfu.ru/tokenpluginfile.php/${tok}/100177/qtype_ddimageortext/bgimage/${usageId}/${slot}/193653/weather_600x386.png">
                    <div class="dropzones"><input type="hidden" class="placeinput place1 group1" name="q1:1_p1" value=""></div>
                    <div class="draghomes" aria-hidden="true">
                        <div class="draghome group1 choice1" aria-hidden="true"><img aria-hidden="true" src="https://exam1.urfu.ru/pluginfile.php/100177/qtype_ddimageortext/dragimage/${usageId}/${slot}/193654/rain.png"></div>
                    </div>
                </div>
            </div>
        </div>
    `;
    const [img1] = await parser.parseQuestions(moodleDoc(makeDdImg(6125182, 1, 'TOK_A'), 'attempt'));
    const [img2] = await parser.parseQuestions(moodleDoc(makeDdImg(7777777, 5, 'TOK_B'), 'review'));
    assert.ok(!img1.unknown && !img2.unknown);
    assert.deepEqual(img1.question, img2.question);
    assert.ok(img1.question.segments[0].includes('[img:/pluginfile.php/100177/qtype_ddimageortext/bgimage/193653/weather_600x386.png]'));
    assert.deepEqual(img1.question.options, ['[img:/pluginfile.php/100177/qtype_ddimageortext/dragimage/193654/rain.png]']);
});

test('v3.5.1 Moodle #2: attempt.php vs review.php 100% parity (Cloze Баллов: 1,00 из 1,00, feedbackspan, popovers, correctness icons, rightanswer)', async () => {
    const attemptHtml = `
        <div id="question-500-1" class="que multianswer deferredfeedback notyetanswered">
            <div class="info"><h3>Вопрос 1</h3><div class="grade">Макс. балл: 2,00</div></div>
            <div class="content"><div class="formulation">
                <div class="qtext">
                    1) Christina fell over when she was running.
                    <span class="subquestion"><select name="q500:1_sub1"><option value=""></option><option value="0">True</option><option value="1">False</option></select></span>
                    2) He wasn't scared on board.
                    <div class="answer">
                        <div class="r0"><input type="radio" id="a0" name="q500:1_sub2" value="0"><label for="a0">True</label></div>
                        <div class="r1"><input type="radio" id="a1" name="q500:1_sub2" value="1"><label for="a1">False</label></div>
                    </div>
                </div>
            </div></div>
        </div>
    `;
    const reviewHtml = `
        <div id="question-500-1" class="que multianswer deferredfeedback correct">
            <div class="info"><h3>Вопрос 1</h3><div class="grade">Баллов: 2,00 из 2,00</div></div>
            <div class="content"><div class="formulation">
                <div class="qtext">
                    1) Christina fell over when she was running.
                    <span class="subquestion">
                        <select name="q500:1_sub1" disabled><option value=""></option><option value="0" selected>True</option><option value="1">False</option></select>
                        <img class="questioncorrectnessicon" src="https://exam1.urfu.ru/theme/image.php/boost/core/123/i/grade_correct" alt="Верно">
                        <a class="feedbacktrigger" data-content="Верно<br>Правильный ответ: True<br>Баллов: 1,00 из 1,00"></a>
                        <span class="feedbackspan">Верно. Баллов: 1,00 из 1,00</span>
                    </span>
                    <span>Баллов: 1,00 из 1,00</span>
                    2) He wasn't scared on board.
                    <div class="answer">
                        <div class="r0"><input type="radio" id="a0" name="q500:1_sub2" value="0" disabled><label for="a0">True</label></div>
                        <div class="r1"><input type="radio" id="a1" name="q500:1_sub2" value="1" checked disabled><label for="a1">False</label></div>
                    </div>
                    <div class="grade">Баллов: 1,00 из 1,00</div>
                    <div class="rightanswer">Правильный ответ: False</div>
                </div>
            </div></div>
        </div>
    `;
    const [qa] = await parser.parseQuestions(moodleDoc(attemptHtml, 'attempt'));
    const [qr] = await parser.parseQuestions(moodleDoc(reviewHtml, 'review'));
    assert.ok(!qa.unknown && !qr.unknown);
    assert.deepEqual(qa.question, qr.question);
    assert.doesNotMatch(qr.question.segments[0], /Баллов|Верно|Правильный ответ|grade_correct/);
    assert.deepEqual(qr.selected, { p1: 'True', p2: 'False' });
});

test('v3.5.1 Moodle #3: ddwtos & ordering real auto-apply + visual/hidden sync + Undo + zero false manual_only failed telemetry', async () => {
    // 3A. ddwtos multi-slot with groups
    const ddDoc = moodleDoc(`
        <div id="question-10-1" class="que ddwtos deferredfeedback notyetanswered">
            <div class="formulation">
                <div class="qtext">I <span class="drop active group1 place1"></span> to <span class="drop active group2 place2"></span>.</div>
                <div class="answercontainer">
                    <span class="draghome choice1 group1">go</span>
                    <span class="draghome choice2 group1">went</span>
                    <span class="draghome choice1 group2">school</span>
                    <span class="draghome choice2 group2">work</span>
                </div>
                <input type="hidden" class="placeinput place1 group1" name="q10:1_p1" value="0">
                <input type="hidden" class="placeinput place2 group2" name="q10:1_p2" value="0">
            </div>
        </div>
    `, 'attempt');
    const [ddq] = await parser.parseQuestions(ddDoc);
    const ddRes = await parser.applyMoodleAnswer(ddq, { p1: 'went', p2: 'work' });
    assert.equal(ddRes.status, 'full');
    assert.equal(ddRes.applied, 2);
    assert.equal(ddDoc.querySelector('.place1.placeinput').value, '2');
    assert.equal(ddDoc.querySelector('.place2.placeinput').value, '2');
    assert.equal(ddDoc.querySelector('.drop.place1 [data-moodush-ddwtos-placed]').textContent, 'went');
    assert.deepEqual((await parser.parseQuestion(ddq.node)).selected, { p1: 'went', p2: 'work' });
    assert.equal(ddRes.undo(), true);
    assert.equal(ddDoc.querySelector('.place1.placeinput').value, '0');
    assert.equal(ddDoc.querySelector('.drop.place1 [data-moodush-ddwtos-placed]'), null);

    // 3B. ordering with Moodle response_ hidden input
    const ordDoc = moodleDoc(`
        <div id="question-10-2" class="que ordering deferredfeedback notyetanswered">
            <div class="formulation">
                <div class="qtext">Order chronologically</div>
                <ul class="sortablelist">
                    <li id="item_b" class="sortableitem">Second</li>
                    <li id="item_c" class="sortableitem">Third</li>
                    <li id="item_a" class="sortableitem">First</li>
                </ul>
                <input type="hidden" name="q10:2_response_55" value="item_b,item_c,item_a">
            </div>
        </div>
    `, 'attempt');
    const [ordq] = await parser.parseQuestions(ordDoc);
    const ordRes = await parser.applyMoodleAnswer(ordq, ['First', 'Second', 'Third']);
    assert.equal(ordRes.status, 'full');
    assert.deepEqual(
        Array.from(ordDoc.querySelectorAll('.sortablelist > li'), (li) => li.textContent),
        ['First', 'Second', 'Third'],
    );
    assert.equal(ordDoc.querySelector('input[name="q10:2_response_55"]').value, 'item_a,item_b,item_c');
    assert.equal(ordRes.undo(), true);
    assert.equal(ordDoc.querySelector('input[name="q10:2_response_55"]').value, 'item_b,item_c,item_a');
    assert.deepEqual(
        Array.from(ordDoc.querySelectorAll('.sortablelist > li'), (li) => li.textContent),
        ['Second', 'Third', 'First'],
    );

    // 3C. ordering fails closed when hidden input has unrecognized format
    ordDoc.querySelector('input[name="q10:2_response_55"]').value = 'opaque_token_1,opaque_token_2';
    const [badOrd] = await parser.parseQuestions(ordDoc);
    assert.equal((await parser.applyMoodleAnswer(badOrd, ['First', 'Second', 'Third'])).reason, 'incompatible');

    // 3D. StickUI + moodle_v2_content never sends failed apply_events for manualOnly (ddmatch/ddimageortext)
    const manualDoc = moodleDoc(`
        <div id="question-10-3" class="que ddmatch deferredfeedback notyetanswered">
            <div class="formulation">
                <div class="qtext">Match</div>
                <table class="ddmatch-table">
                    <tr><td class="c0">Sky</td><td class="c1"><input type="hidden" name="q10:3_sub1" value=""></td></tr>
                </table>
                <ul class="matchorigin"><li data-id="1">Blue</li><li data-id="2">Red</li></ul>
            </div>
        </div>
    `, 'attempt');
    const [mq] = await parser.parseQuestions(manualDoc);
    const ansKey = await parser.answerKey(mq, { s1: 'Blue' });
    const sentOps = [];
    const data = {
        paramExtPlatformSettingsV2: {
            moodle: { enabled: true, providerMode: 'moodush', collectEnabled: true, displayMode: 'sidebar' },
            backend: { openedu: { hasToken: true } },
        },
    };
    const local = { get: async () => data, set: async (v) => Object.assign(data, v) };
    let capturedUiOpts = null;
    const inst = await content.start({
        document: manualDoc,
        chrome: { storage: { local } },
        createUI: (opts) => {
            capturedUiOpts = opts;
            return createMoodushStickUI(opts);
        },
        createClient: () => ({
            dispose() {},
            send: async (op, batch) => {
                sentOps.push({ op, batch });
                if (op === 'query') {
                    return [{
                        ref: mq.ref,
                        status: 'hit',
                        matchSource: 'exact',
                        matchedQuestionKey: mq.question.questionKey,
                        answers: [{ answerKey: ansKey, response: { s1: 'Blue' }, verified: 3, incorrect: 0, conflicts: 0 }],
                    }];
                }
                return [];
            },
        }),
    });
    // Direct click on manualOnly row in StickUI must not send failed apply_events
    const hostEl = manualDoc.querySelector('[data-moodush-host="root"]');
    const rowBtn = hostEl.shadowRoot.querySelector('.ms-ans-row');
    assert.ok(rowBtn);
    rowBtn.click();
    // Even if onApplyAnswer is invoked directly, manual_only must NOT be reported as apply_events
    const directRes = await capturedUiOpts.onApplyAnswer({
        questionId: mq.ref,
        answer: { answerKey: ansKey },
    });
    assert.equal(directRes.manualOnly, true);
    assert.equal(sentOps.filter((x) => x.op === 'apply_events').length, 0);
    inst.dispose();
});

test('v3.5.1 Moodle #4: fixes all 5 v3.5.0 unknown-tasks causes (dup_options, stem_too_long, no_options Cloze/ddimageortext, pii_stem, bad_image)', async () => {
    // 4A. parse_dup_options: shared aria-labelledby pointing to prompt + shared parent .flex-fill + inline hidden radio
    const dupDoc = moodleDoc(`
        <div id="question-20-1" class="que multichoice deferredfeedback notyetanswered">
            <div class="formulation">
                <div class="qtext" id="q20_prompt">Choose the correct pronoun</div>
                <div class="answer">
                    <input type="radio" id="r0" name="q20:1_a" value="0" aria-labelledby="q20_prompt"><span class="flex-fill">him</span>
                    <input type="radio" id="r1" name="q20:1_a" value="1" aria-labelledby="q20_prompt"><span class="flex-fill">her</span>
                    <input type="radio" id="r2" name="q20:1_a" value="2" aria-labelledby="q20_prompt"><span class="flex-fill">them</span>
                    <input type="radio" id="r3" name="q20:1_a" value="3" style="display:none"><span style="display:none">them</span>
                </div>
            </div>
        </div>
    `, 'attempt');
    const [dupQ] = await parser.parseQuestions(dupDoc);
    assert.ok(!dupQ.unknown, 'shared aria-labelledby/parent and inline-hidden duplicate must parse cleanly');
    assert.deepEqual(dupQ.question.options, ['her', 'him', 'them']);

    // 4B. parse_stem_too_long: 7,500-char reading comprehension Cloze splits into <=4096-char segments
    const longPassage = 'Reading comprehension sentence about modern architecture and history. '.repeat(110);
    assert.ok(longPassage.length > 7000);
    const longDoc = moodleDoc(`
        <div id="question-20-2" class="que multianswer deferredfeedback notyetanswered">
            <div class="formulation"><div class="qtext">${longPassage} Answer: <select name="q20:2_sub1"><option value=""></option><option value="0">Yes</option><option value="1">No</option></select></div></div>
        </div>
    `, 'attempt');
    const [longQ] = await parser.parseQuestions(longDoc);
    assert.ok(!longQ.unknown);
    assert.ok(longQ.question.segments.length >= 2);
    assert.ok(longQ.question.segments.every((seg) => seg.length > 0 && seg.length <= 4096));

    // Extreme >25,000-char stem still fails closed with parse_stem_too_long
    const hugeDoc = moodleDoc(`
        <div id="question-20-2b" class="que shortanswer"><div class="formulation"><div class="qtext">${'word '.repeat(6000)}</div><input type="text" name="q20:2b_a"></div></div>
    `, 'attempt');
    const [hugeQ] = await parser.parseQuestions(hugeDoc);
    assert.equal(hugeQ.unknown.reason, 'parse_stem_too_long');

    // 4C. parse_no_options in Cloze with zero-article &nbsp; option (exam1.urfu.ru cm:24591)
    const clozeZeroDoc = moodleDoc(`
        <div id="question-20-3" class="que multianswer deferredfeedback notyetanswered">
            <div class="formulation"><div class="qtext">
                I go to <span class="subquestion"><select name="q20:3_sub1"><option value=""></option><option value="0">a</option><option value="1">the</option><option value="2">&nbsp;</option></select></span> school.
            </div></div>
        </div>
    `, 'attempt');
    const [zeroQ] = await parser.parseQuestions(clozeZeroDoc);
    assert.ok(!zeroQ.unknown, 'Cloze zero-article &nbsp; option must not fail with parse_no_options');
    assert.deepEqual(zeroQ.question.options, ['a', 'the', '∅']);
    const zeroApply = await parser.applyMoodleAnswer(zeroQ, { p1: '∅' });
    assert.equal(zeroApply.status, 'full');
    assert.equal(clozeZeroDoc.querySelector('select').value, '2');

    // 4D. parse_pii_stem false positive on UrFU English exercise emails & colon labels
    const engEmailDoc = moodleDoc(`
        <div class="usermenu"><span class="usertext">ivan.student@urfu.me</span></div>
        <div id="question-20-4" class="que multianswer deferredfeedback notyetanswered">
            <div class="formulation"><div class="qtext">
                Read the hotel email from info@hotel.co.uk to john.smith@example.com. Password: <input type="text" name="q20:4_sub1"> Signature: John Brown.
            </div></div>
        </div>
        <div id="question-20-5" class="que shortanswer deferredfeedback notyetanswered">
            <div class="formulation"><div class="qtext">Student email leaked: ivan.student@urfu.me</div><input type="text" name="q20:5_a"></div>
        </div>
    `, 'attempt');
    const [engQ, ownEmailQ] = await parser.parseQuestions(engEmailDoc);
    assert.ok(!engQ.unknown, 'Educational English email exercise must parse cleanly');
    assert.ok(engQ.question.segments[0].includes('[email]'));
    assert.doesNotMatch(engQ.question.segments[0], /info@hotel\.co\.uk|john\.smith@example\.com/);
    assert.equal(ownEmailQ.unknown.reason, 'parse_pii_stem', 'Logged-in student own email must still be blocked');

    // 4E. parse_bad_image false positive on English filename containing 'signature' or 'token' + decorative role=presentation
    const imgDoc = moodleDoc(`
        <div id="question-20-6" class="que multianswer deferredfeedback notyetanswered">
            <div class="formulation"><div class="qtext">
                Look at the letter: <img src="https://exam1.urfu.ru/pluginfile.php/100177/question/questiontext/6130001/1/999/email_signature.png">
                <img role="presentation" alt="" src="https://external-cdn.example/spacer.gif">
                Name: <input type="text" name="q20:6_sub1">
            </div></div>
        </div>
    `, 'attempt');
    const [imgQ] = await parser.parseQuestions(imgDoc);
    assert.ok(!imgQ.unknown, 'Same-host filename email_signature.png and decorative spacer must not fail with parse_bad_image');
    assert.ok(imgQ.question.segments[0].includes('[img:/pluginfile.php/100177/question/questiontext/999/email_signature.png]'));
});

test('v3.5.1 Moodle #5: 0-collection university fixes (own quizreviewsummary, scope fallbacks, marks-off .correct, Kazakh grade, match/Cloze rightanswer)', async () => {
    // 5A. Own user link + avatar in .quizreviewsummary is ALLOWED, foreign user ID is BLOCKED
    const reviewHtml = (summaryUid) => `
        <div id="page" data-courseid="1016">
            <table class="quizreviewsummary">
                <tr><th>Пользователь</th><td><img class="userpicture" src="/u.png"><a href="https://e.muiv.ru/user/view.php?id=${summaryUid}">Student</a></td></tr>
            </table>
            <div id="question-90-1" class="que multichoice deferredfeedback correct">
                <div class="info"><div class="state">Верно</div></div>
                <div class="content"><div class="formulation">
                    <div class="qtext">Marks disabled quiz</div>
                    <div class="answer">
                        <div class="r0"><input type="radio" id="c0" name="q90:1_a" value="0" checked disabled><label for="c0">Alpha</label></div>
                        <div class="r1"><input type="radio" id="c1" name="q90:1_a" value="1" disabled><label for="c1">Beta</label></div>
                    </div>
                </div></div>
            </div>
            <div class="submitbtns"><a class="mod_quiz-next-nav" href="https://e.muiv.ru/mod/quiz/view.php?id=555">Закончить обзор</a></div>
        </div>
    `;
    const ownReviewDoc = new JSDOM(
        `<!doctype html><html><body data-userid="777">${reviewHtml(777)}</body></html>`,
        { url: 'https://e.muiv.ru/mod/quiz/review.php?attempt=888' },
    ).window.document;
    assert.equal(parser.matchPage(ownReviewDoc.URL, ownReviewDoc), 'review');
    assert.deepEqual(parser.extractScope(ownReviewDoc.URL, ownReviewDoc), {
        platform: 'moodle',
        siteHost: 'e.muiv.ru',
        courseKey: '|course:1016',
        testKey: 'cm:555',
    });
    const [marksOffQ] = await parser.parseQuestions(ownReviewDoc);
    assert.deepEqual(parser.extractReviewEvidence(marksOffQ), [
        { scope: 'question', kind: 'state', verdict: 'correct' },
    ]);

    const teacherReviewDoc = new JSDOM(
        `<!doctype html><html><body data-userid="777">${reviewHtml(999)}</body></html>`,
        { url: 'https://e.muiv.ru/mod/quiz/review.php?attempt=888' },
    ).window.document;
    assert.equal(parser.matchPage(teacherReviewDoc.URL, teacherReviewDoc), null, 'Teacher viewing another student MUST stay blocked');

    // 5B. Kazakh grade + match .rightanswer on incorrect + .notanswered with .rightanswer + Cloze partial-to-full assembly
    const mixedRev = moodleDoc(`
        <div id="question-91-1" class="que shortanswer deferredfeedback correct">
            <div class="info"><div class="grade">1,00 ішінен 1,00</div></div>
            <div class="content"><div class="formulation"><div class="qtext">Capital of Kazakhstan</div><input type="text" value="Astana" disabled></div></div>
        </div>
        <div id="question-91-2" class="que match deferredfeedback incorrect">
            <div class="info"><div class="grade">Баллов: 0,00 из 1,00</div></div>
            <div class="content">
                <div class="formulation">
                    <div class="qtext">Match colors</div>
                    <table class="answer">
                        <tr><td class="text">Sky, clear</td><td class="control"><select disabled><option value="0">Choose</option><option value="1">Blue</option><option value="2" selected>Red</option></select></td></tr>
                        <tr><td class="text">Rose</td><td class="control"><select disabled><option value="0">Choose</option><option value="1" selected>Blue</option><option value="2">Red</option></select></td></tr>
                    </table>
                </div>
                <div class="outcome"><div class="rightanswer">Верный ответ: Sky, clear → Blue, Rose → Red.</div></div>
            </div>
        </div>
        <div id="question-91-3" class="que multichoice deferredfeedback notanswered">
            <div class="info"><div class="grade">Баллов: 0,00 из 1,00</div></div>
            <div class="content">
                <div class="formulation">
                    <div class="qtext">Skipped question</div>
                    <div class="answer">
                        <div class="r0"><input type="radio" id="s0" name="q91:3_a" value="0" disabled><label for="s0">Yes</label></div>
                        <div class="r1"><input type="radio" id="s1" name="q91:3_a" value="1" disabled><label for="s1">No</label></div>
                    </div>
                </div>
                <div class="outcome"><div class="rightanswer">Верный ответ: Yes.</div></div>
            </div>
        </div>
        <div id="question-91-4" class="que multianswer deferredfeedback partiallycorrect">
            <div class="info"><div class="grade">Баллов: 1,00 из 2,00</div></div>
            <div class="content"><div class="formulation"><div class="qtext">
                She <span class="subquestion"><select class="correct" name="q91:4_sub1" disabled><option value=""></option><option value="0" selected>is</option><option value="1">are</option></select></span>
                and he <span class="subquestion"><input class="incorrect" type="text" name="q91:4_sub2" value="goed" disabled><a class="feedbacktrigger" data-content="Неверно<br>Правильный ответ: went<br>Баллов: 0,00 из 1,00"></a></span>.
            </div></div></div>
        </div>
    `, 'review');
    const [kzQ, matchQ, skippedQ, clozePartialQ] = await parser.parseQuestions(mixedRev);
    assert.equal(parser.extractReviewEvidence(kzQ)[0].grade, 1);
    assert.deepEqual(parser.extractReviewEvidence(matchQ)[0], {
        scope: 'group',
        kind: 'rightanswer',
        verdict: 'correct',
        response: { p1: 'Red', p2: 'Blue' },
    });
    assert.deepEqual(parser.extractReviewEvidence(skippedQ), [
        { scope: 'question', kind: 'rightanswer', verdict: 'correct', response: 'Yes' },
    ]);
    const clozeEv = parser.extractReviewEvidence(clozePartialQ);
    assert.deepEqual(clozeEv[0], {
        scope: 'group',
        kind: 'rightanswer',
        verdict: 'correct',
        response: { p1: 'is', p2: 'went' },
    });
});

test('v3.5.1 OpenEdu & Stepik #6: openassessment noise suppressed; Stepik string score "1"/"1.0" and disabled fill-blanks during evaluation work', async () => {
    // 6A. OpenEdu unknown capture ignores inherently manual openassessment/peerinstruction
    const oeDom = new JSDOM(
        '<div data-block-type="openassessment" class="xblock"><p>Peer essay</p></div><div data-block-type="drag-and-drop-v2" class="xblock"><input type="hidden"></div>',
        { url: 'https://courses.openedu.ru/xblock/test', runScripts: 'outside-only' },
    );
    const w = oeDom.window;
    const sentBodies = [];
    w.ParamExtOpeneduRules = {
        get: () => ({ flags: { unknownCaptureEnabled: true }, limits: { unknownCaptureMaxBytes: 24000 } }),
        request: async (req) => {
            sentBodies.push(JSON.parse(req.body));
            return { status: 200 };
        },
    };
    w.eval(fs.readFileSync(path.resolve(__dirname, '../js/openedu_unknown_capture.js'), 'utf8'));
    const cfg = { apiBaseUrl: 'https://paramext.ruka.me/api', apiToken: 'tok' };
    w.ParamExtOpeneduUnknownCapture.capture(w.document.querySelector('[data-block-type="openassessment"]'), 'unsupported_xblock', cfg);
    w.ParamExtOpeneduUnknownCapture.capture(w.document.querySelector('[data-block-type="drag-and-drop-v2"]'), 'unsupported_xblock', cfg);
    await w.ParamExtOpeneduUnknownCapture.flush('unknown-tasks', cfg);
    assert.equal(sentBodies.length, 1);
    assert.equal(sentBodies[0].items.length, 1);
    assert.equal(sentBodies[0].items[0].blockType, 'drag-and-drop-v2');
    w.close();

    // 6B. Stepik MAIN probe accepts live decimal string score "1" / "1.00" and normalizes to numeric 1
    const routeCtx = { lessonId: 9171, position: 2, key: '9171:2' };
    const eligibleAttempts = new Map([[5001, { stepId: 18269, blockName: 'choice' }]]);
    const boundSubmissions = new Map();
    const postProj = stepikProbe.projectResource(
        'submissions',
        { submissions: [{ id: 9001, attempt: 5001, status: 'evaluation', score: '0', time: '2026-12-21T07:00:00Z', reply: { choices: [false, true] } }] },
        { route: routeCtx, method: 'POST', generation: 1, eligibleAttempts, boundSubmissions },
    );
    assert.equal(postProj.length, 1);
    const getProj = stepikProbe.projectResource(
        'submissions',
        { submissions: [{ id: 9001, attempt: 5001, status: 'correct', score: '1.00', time: '2026-12-21T07:00:03Z', reply: null }] },
        { route: routeCtx, method: 'GET', generation: 1, eligibleAttempts, boundSubmissions },
    );
    assert.equal(getProj.length, 1);
    assert.equal(getProj[0].score, 1);
    assert.equal(stepikParser.parseFullCreditScore('1'), true);
    assert.equal(stepikParser.parseFullCreditScore('1.0'), true);
    assert.equal(stepikParser.parseFullCreditScore('0.5'), false);
    assert.equal(stepikParser.parseFullCreditScore(' 1 '), false);
    assert.equal(stepikParser.parseFullCreditScore(true), false);

    // 6C. Stepik fill-blanks verifyDomMatchesDataset survives temporarily disabled controls during evaluation
    const fbDom = new JSDOM(`
        <div class="attempt-wrapper">
            <div class="fill-blanks-quiz">
                <div class="fill-blanks-quiz__component"><span class="fill-blanks-quiz__text">Method:</span></div>
                <div class="fill-blanks-quiz__component">
                    <div class="fill-blanks-quiz__select">
                        <ul class="select-box__options">
                            <li class="select-box__option"><button disabled>GET</button></li>
                            <li class="select-box__option"><button disabled>POST</button></li>
                        </ul>
                    </div>
                </div>
            </div>
        </div>
    `, { url: 'https://stepik.org/lesson/23974/step/3' });
    const check = stepikParser.verifyDomMatchesDataset(
        'fill-blanks',
        fbDom.window.document.querySelector('.fill-blanks-quiz'),
        {
            kind: 'fill-blanks',
            components: [
                { type: 'text', text: 'Method:', options: [] },
                { type: 'select', text: '', options: ['GET', 'POST'] },
            ],
        },
        fbDom.window.document.querySelector('.attempt-wrapper'),
    );
    assert.equal(check.ok, true, 'Disabled fill-blanks select buttons during evaluation must still verify');
});
