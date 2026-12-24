'use strict';
const { hostSelector, stickShadow } = require('./stick_ui_dom_helpers.js');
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
    assert.equal(ddDoc.querySelector('.drop.place1 .placed').textContent, 'went');
    assert.deepEqual((await parser.parseQuestion(ddq.node)).selected, { p1: 'went', p2: 'work' });
    assert.equal(ddRes.undo(), true);
    assert.equal(ddDoc.querySelector('.place1.placeinput').value, '0');
    assert.equal(ddDoc.querySelector('.drop.place1 .placed'), null);

    // 3B. ordering with Moodle response_ hidden input inside <form>
    const ordDoc = moodleDoc(`
        <form id="responseform">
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
        </form>
    `, 'attempt');
    const ordForm = ordDoc.querySelector('form#responseform');
    const [ordq] = await parser.parseQuestions(ordDoc);
    const ordRes = await parser.applyMoodleAnswer(ordq, ['First', 'Second', 'Third']);
    assert.equal(ordRes.status, 'full');
    assert.deepEqual(
        Array.from(ordDoc.querySelectorAll('.sortablelist > li'), (li) => li.textContent),
        ['First', 'Second', 'Third'],
    );
    assert.equal(ordDoc.querySelector('input[name="q10:2_response_55"]').value, 'item_a,item_b,item_c');
    assert.equal(new ordDoc.defaultView.FormData(ordForm).get('q10:2_response_55'), 'item_a,item_b,item_c');
    assert.equal(ordRes.undo(), true);
    assert.equal(ordDoc.querySelector('input[name="q10:2_response_55"]').value, 'item_b,item_c,item_a');
    assert.equal(new ordDoc.defaultView.FormData(ordForm).get('q10:2_response_55'), 'item_b,item_c,item_a');
    assert.deepEqual(
        Array.from(ordDoc.querySelectorAll('.sortablelist > li'), (li) => li.textContent),
        ['Second', 'Third', 'First'],
    );

    // 3C. ordering fails closed as manual_only when hidden input has unrecognized format
    ordDoc.querySelector('input[name="q10:2_response_55"]').value = 'opaque_token_1,opaque_token_2';
    const [badOrd] = await parser.parseQuestions(ordDoc);
    assert.equal(parser.isQuestionManualOnly(badOrd), true);
    assert.equal((await parser.applyMoodleAnswer(badOrd, ['First', 'Second', 'Third'])).reason, 'manual_only');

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
        moodushConsentV1: { accepted: true }, paramExtPlatformSettingsV2: { platforms: { moodle: { enabled: true } },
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
    const hostEl = manualDoc.querySelector(hostSelector(manualDoc, 'root'));
    const rowBtn = stickShadow(hostEl).querySelector('.ms-ans-row');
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

    // 4C. parse_no_options in Cloze with zero-article &nbsp; option (exam1.urfu.ru cm:24591) -> distinct [blank] token
    const clozeZeroDoc = moodleDoc(`
        <div id="question-20-3" class="que multianswer deferredfeedback notyetanswered">
            <div class="formulation"><div class="qtext">
                I go to <span class="subquestion"><select name="q20:3_sub1"><option value=""></option><option value="0">a</option><option value="1">the</option><option value="2">&nbsp;</option></select></span> school.
            </div></div>
        </div>
    `, 'attempt');
    const [zeroQ] = await parser.parseQuestions(clozeZeroDoc);
    assert.ok(!zeroQ.unknown, 'Cloze zero-article &nbsp; option must not fail with parse_no_options');
    assert.deepEqual(zeroQ.question.options, ['[blank]', 'a', 'the']);
    const zeroApply = await parser.applyMoodleAnswer(zeroQ, { p1: '[blank]' });
    assert.equal(zeroApply.status, 'full');
    assert.equal(clozeZeroDoc.querySelector('select').value, '2');

    // 4D. parse_pii_stem false positive on UrFU English exercise emails & blank placeholder Password: □
    const engEmailDoc = moodleDoc(`
        <div class="usermenu"><span class="usertext">ivan.student@urfu.me</span></div>
        <div id="question-20-4" class="que multianswer deferredfeedback notyetanswered">
            <div class="formulation"><div class="qtext">
                Read the hotel email from info@hotel.co.uk to john.smith@example.com. Password: <input type="text" name="q20:4_sub1">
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

    // 4E. parse_bad_image false positive on English filename containing 'signature' or 'token' + 1x1 decorative spacer
    const imgDoc = moodleDoc(`
        <div id="question-20-6" class="que multianswer deferredfeedback notyetanswered">
            <div class="formulation"><div class="qtext">
                Look at the letter: <img src="https://exam1.urfu.ru/pluginfile.php/100177/question/questiontext/6130001/1/999/email_signature.png">
                <img role="presentation" alt="" width="1" height="1" src="https://external-cdn.example/spacer.gif">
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
    const eligibleAttempts = new Map([[5001, { stepId: 18269, blockName: 'choice', lesson: 9171, position: 2 }]]);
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

test('v3.5.1 Round-2 P0 regressions: review owner isolation, unified secrets across all channels, URL token/draftfile fail-closed', async () => {
    const revUrl = 'https://campus.test/mod/quiz/review.php?attempt=99';
    const baseQ = '<div id="question-1-1" class="que shortanswer correct"><div class="formulation"><div class="qtext">Q</div><input type="text" value="ok"></div></div>';

    // P0-1a: #page-header span[data-userid="123"] without body[data-userid] MUST NOT authorize quizreviewsummary link id=123
    const headerSpoof = new JSDOM(
        `<!doctype html><html><body><div id="page-header"><span data-userid="123">Reviewed Student</span></div>
         <table class="quizreviewsummary"><tr><th>Started by</th><td><a href="/user/view.php?id=123">Reviewed Student</a></td></tr></table>${baseQ}</body></html>`,
        { url: revUrl },
    ).window.document;
    assert.equal(parser.matchPage(revUrl, headerSpoof), null);

    // P0-1b: summary with data-userid="123" and plain name (no link/pic) without ownUid MUST be blocked
    const plainSummary = new JSDOM(
        `<!doctype html><html><body><table class="quizreviewsummary"><tr><th>Student</th><td data-userid="123">Other Student</td></tr></table>${baseQ}</body></html>`,
        { url: revUrl },
    ).window.document;
    assert.equal(parser.matchPage(revUrl, plainSummary), null);

    // P0-1c: foreign origin, wrong route, or duplicate non-numeric id param MUST be blocked even when body[data-userid] matches
    for (const badHref of [
        'https://evil.test/user/view.php?id=123',
        '/user/index.php?id=123',
        '/user/view.php?id=123&id=abc',
    ]) {
        const d = new JSDOM(
            `<!doctype html><html><body data-userid="123"><table class="quizreviewsummary"><tr><td><a href="${badHref}">U</a></td></tr></table>${baseQ}</body></html>`,
            { url: revUrl },
        ).window.document;
        assert.equal(parser.matchPage(revUrl, d), null, `must block ${badHref}`);
    }

    // P0-1d: trusted .usermenu profile link matching same-origin /user/view.php?id=123 in summary IS allowed
    const ownMenuDoc = new JSDOM(
        `<!doctype html><html><body><div class="usermenu"><a href="/user/profile.php?id=123">Me</a></div>
         <table class="quizreviewsummary"><tr><th>Пользователь</th><td><img class="userpicture" src="/u.png"><a href="/user/view.php?id=123">Me</a></td></tr></table>${baseQ}</body></html>`,
        { url: revUrl },
    ).window.document;
    assert.equal(parser.matchPage(revUrl, ownMenuDoc), 'review');

    // P0-2: unified secret check across stem, validInput, options, and feedback
    for (const secretText of [
        'password: sample',
        'token: sample',
        'Authorization Bearer eyJhbGciOiJIUzI1NiJ9',
        'api_key=sample',
        'MoodleSession=abcdef123456',
        'SNILS 123-456-789-01',
        '123 456 789 01',
        'СНИЛС 12345678901',
    ]) {
        const d = moodleDoc(`<div id="question-51-1" class="que shortanswer"><div class="formulation"><div class="qtext">${secretText}</div><input type="text" name="q51:1_a"></div></div>`);
        const [q] = await parser.parseQuestions(d);
        assert.equal(q.unknown?.reason, 'parse_pii_stem', `stem secret must block: ${secretText}`);
    }
    for (const secretInput of ['api_key=sample', 'MoodleSession=xyz123', 'password: secret', 'Bearer token1234', 'student@edu.ru']) {
        const d = moodleDoc(`<div id="question-51-2" class="que shortanswer correct"><div class="info"><div class="grade">1 / 1</div></div><div class="formulation"><div class="qtext">Safe prompt</div><input type="text" value="${secretInput}"></div></div>`, 'review');
        const [q] = await parser.parseQuestions(d);
        assert.equal(q.selected, null, `validInput must reject: ${secretInput}`);
    }

    // P0-3: external tokenpluginfile audio, <a> wrapping foreign <img>, /draftfile.php?file=..., raw unnormalized tokenpluginfile URL
    const p03Cases = [
        ['parse_pii_stem', '<div id="question-52-1" class="que shortanswer"><div class="formulation"><div class="qtext">Listen <audio src="https://cdn.example.org/tokenpluginfile.php/EXAMPLE/123/question/file/a.mp3"></audio></div><input type="text"></div></div>'],
        ['parse_bad_image', '<div id="question-52-2" class="que shortanswer"><div class="formulation"><div class="qtext"><a href="https://cdn.example.org/tokenpluginfile.php/EXAMPLE/123/a"><img src="https://evil.example/a.png"></a></div><input type="text"></div></div>'],
        ['parse_bad_image', '<div id="question-52-3" class="que shortanswer"><div class="formulation"><div class="qtext"><img src="https://exam1.urfu.ru/draftfile.php?file=/123/a.png"></div><input type="text"></div></div>'],
        ['parse_pii_stem', '<div id="question-52-4" class="que shortanswer"><div class="formulation"><div class="qtext">Link https://cdn.example.org/tokenpluginfile.php/SECRET/123/file.mp3</div><input type="text"></div></div>'],
    ];
    for (const [reason, html] of p03Cases) {
        const [q] = await parser.parseQuestions(moodleDoc(html));
        assert.equal(q.unknown?.reason, reason, `expected ${reason}`);
    }
});

test('v3.5.1 Round-2 P1 regressions: zero golden key drift, Cloze exclusive feedback, marks-off contradictions, ordering/ddwtos guards, blank vs ∅', async () => {
    // P1-1a: shortanswer with pluginfile img role="presentation" alt="" MUST keep exact v3.5.0 key mq2_d2dc7237...
    const d1 = new JSDOM(
        `<!doctype html><html><body class="course-1 cmid-1"><div id="question-1-1" class="que shortanswer"><div class="formulation"><div class="qtext">Q <img role="presentation" alt="" src="/pluginfile.php/1/question/questiontext/2/3/4/a.png"></div><input type="text"></div></div></body></html>`,
        { url: 'https://campus.test/mod/quiz/attempt.php?attempt=1' },
    ).window.document;
    const [q1] = await parser.parseQuestions(d1);
    assert.equal(q1.question.segments[0], 'Q [img:/pluginfile.php/1/question/questiontext/4/a.png]');
    assert.ok(q1.question.questionKey.startsWith('mq2_d2dc7237'), `got ${q1.question.questionKey}`);

    // P1-1b: multichoice with aria-labelledby="stem a0" and "stem a1" MUST keep exact v3.5.0 key mq2_8379baa2...
    const d2 = new JSDOM(
        `<!doctype html><html><body class="course-1 cmid-1"><div id="question-1-1" class="que multichoice"><div class="formulation"><div class="qtext" id="stem">Capital?</div><div class="answer"><div class="r0"><input type="radio" name="a" aria-labelledby="stem a0"><span id="a0">London</span></div><div class="r1"><input type="radio" name="a" aria-labelledby="stem a1"><span id="a1">Paris</span></div></div></div></div></body></html>`,
        { url: 'https://campus.test/mod/quiz/attempt.php?attempt=1' },
    ).window.document;
    const [q2] = await parser.parseQuestions(d2);
    assert.deepEqual(q2.question.options, ['Capital? London', 'Capital? Paris']);
    assert.ok(q2.question.questionKey.startsWith('mq2_8379baa2'), `got ${q2.question.questionKey}`);

    // P1-1c: <a href="/pluginfile.php/..."><img src="/pluginfile.php/..."></a> MUST stay [img:...] (not [media:...])
    const d3 = moodleDoc(
        `<div id="question-1-3" class="que shortanswer"><div class="formulation"><div class="qtext">Diagram <a href="/pluginfile.php/1/question/questiontext/2/3/4/a.png"><img src="/pluginfile.php/1/question/questiontext/2/3/4/a.png"></a></div><input type="text"></div></div>`,
    );
    const [q3] = await parser.parseQuestions(d3);
    assert.equal(q3.question.segments[0], 'Diagram [img:/pluginfile.php/1/question/questiontext/4/a.png]');

    // P1-2: Shared .qtext feedback, "Incorrect answer:", trailing explanations, and <script> in data-content MUST NOT fabricate group/correct
    const sharedFbDoc = moodleDoc(`
        <div id="question-60-1" class="que multianswer deferredfeedback partiallycorrect">
            <div class="info"><div class="grade">0.5 / 1</div></div>
            <div class="formulation"><div class="qtext">
                <input type="text" name="q60:1_sub1" value="a"> <input type="text" name="q60:1_sub2" value="b">
                <span class="feedbackspan">Correct answer: apple</span>
            </div></div>
        </div>
        <div id="question-60-2" class="que multianswer deferredfeedback partiallycorrect">
            <div class="info"><div class="grade">0.5 / 1</div></div>
            <div class="formulation"><div class="qtext">
                <span class="subquestion"><input class="correct" type="text" name="q60:2_sub1" value="ok"></span>
                <span class="subquestion"><input class="incorrect" type="text" name="q60:2_sub2" value="bad"><span class="feedbackspan">Incorrect answer: wrongval</span></span>
            </div></div>
        </div>
        <div id="question-60-3" class="que multianswer deferredfeedback partiallycorrect">
            <div class="info"><div class="grade">0.5 / 1</div></div>
            <div class="formulation"><div class="qtext">
                <span class="subquestion"><input class="correct" type="text" name="q60:3_sub1" value="ok"></span>
                <span class="subquestion"><input class="incorrect" type="text" name="q60:3_sub2" value="bad"><a class="feedbacktrigger" data-content="<script>secret</script>Correct answer: went. Explanation: Past tense required."></a></span>
            </div></div>
        </div>
    `, 'review');
    const [sf1, sf2, sf3] = await parser.parseQuestions(sharedFbDoc);
    assert.equal(parser.extractReviewEvidence(sf1).some((e) => e.kind === 'rightanswer'), false);
    assert.equal(parser.extractReviewEvidence(sf2).some((e) => e.kind === 'rightanswer'), false);
    assert.equal(parser.extractReviewEvidence(sf3).some((e) => e.kind === 'rightanswer'), false);

    // P1-3: Marks-off .que.correct with local .partiallycorrect or ambiguous single-number .grade MUST return []
    const partialLocalDoc = moodleDoc(`
        <div id="question-61-1" class="que shortanswer correct">
            <div class="formulation"><div class="qtext">Q1</div><input type="text" class="partiallycorrect" value="partial"></div>
        </div>
        <div id="question-61-2" class="que shortanswer correct">
            <div class="info"><div class="grade">Оценка: 0,5</div></div>
            <div class="formulation"><div class="qtext">Q2</div><input type="text" value="ans"></div>
        </div>
        <div id="question-61-3" class="que shortanswer correct">
            <div class="info"><div class="grade">Отмечено из 1,00</div><div class="state">Верно</div></div>
            <div class="formulation"><div class="qtext">Q3</div><input type="text" value="ans"></div>
        </div>
    `, 'review');
    const [pl1, pl2, pl3] = await parser.parseQuestions(partialLocalDoc);
    assert.deepEqual(parser.extractReviewEvidence(pl1), []);
    assert.deepEqual(parser.extractReviewEvidence(pl2), []);
    assert.deepEqual(parser.extractReviewEvidence(pl3), [{ scope: 'question', kind: 'state', verdict: 'correct' }]);

    // P1-4: ordering without hidden input OR with empty hidden input MUST be manual_only; external hidden mutation blocks apply/undo
    const ordNoHidden = moodleDoc(`<div id="question-62-1" class="que ordering"><div class="formulation"><div class="qtext">Ord</div><ul class="sortablelist"><li id="a">A</li><li id="b">B</li></ul></div></div>`);
    const [onh] = await parser.parseQuestions(ordNoHidden);
    assert.equal(parser.isQuestionManualOnly(onh), true);
    assert.equal((await parser.applyMoodleAnswer(onh, ['B', 'A'])).reason, 'manual_only');

    const ordEmptyHidden = moodleDoc(`<div id="question-62-2" class="que ordering"><div class="formulation"><div class="qtext">Ord</div><ul class="sortablelist"><li id="a">A</li><li id="b">B</li></ul><input type="hidden" name="q62:2_response_1" value=""></div></div>`);
    const [oeh] = await parser.parseQuestions(ordEmptyHidden);
    assert.equal(parser.isQuestionManualOnly(oeh), true);
    assert.equal((await parser.applyMoodleAnswer(oeh, ['B', 'A'])).reason, 'manual_only');

    const ordExternalEdit = moodleDoc(`<form id="responseform"><div id="question-62-3" class="que ordering"><div class="formulation"><div class="qtext">Ord</div><ul class="sortablelist"><li id="a">A</li><li id="b">B</li></ul><input type="hidden" name="q62:3_response_1" value="a,b"></div></div></form>`);
    const [oee] = await parser.parseQuestions(ordExternalEdit);
    ordExternalEdit.querySelector('input[type=hidden]').value = 'b,a';
    assert.equal((await parser.applyMoodleAnswer(oee, ['B', 'A'])).reason, 'manual_input');

    // P1-5: ddwtos with unknown non-empty value="9" -> manual_input; ddwtos without .drop -> manual_only
    const ddUnknownVal = moodleDoc(`
        <div id="question-63-1" class="que ddwtos"><div class="formulation">
            <div class="qtext">Word <span class="drop place1 group1"></span></div>
            <span class="draghome choice1 group1">Alpha</span>
            <input type="hidden" class="placeinput place1 group1" value="9">
        </div></div>
    `);
    const [duv] = await parser.parseQuestions(ddUnknownVal);
    assert.equal((await parser.applyMoodleAnswer(duv, { p1: 'Alpha' })).reason, 'manual_input');
    assert.equal(ddUnknownVal.querySelector('input.placeinput').value, '9');

    const ddNoDrop = moodleDoc(`
        <div id="question-63-2" class="que ddwtos"><div class="formulation">
            <div class="qtext">Word</div>
            <span class="draghome choice1 group1">Alpha</span>
            <input type="hidden" class="placeinput place1 group1" value="0">
        </div></div>
    `);
    const [dnd] = await parser.parseQuestions(ddNoDrop);
    assert.equal(parser.isQuestionManualOnly(dnd), true);
    assert.equal((await parser.applyMoodleAnswer(dnd, { p1: 'Alpha' })).reason, 'manual_only');

    // P1-6: blank NBSP option ([blank]) vs literal mathematical ∅ produce DISTINCT keys and coexist in the same select
    const blankDoc = moodleDoc(`<div id="question-64-1" class="que multianswer"><div class="formulation"><div class="qtext">Q <select><option value="0">Choose</option><option value="1">A</option><option value="2">&nbsp;</option></select></div></div></div>`);
    const mathEmptyDoc = moodleDoc(`<div id="question-64-2" class="que multianswer"><div class="formulation"><div class="qtext">Q <select><option value="0">Choose</option><option value="1">A</option><option value="2">∅</option></select></div></div></div>`);
    const bothDoc = moodleDoc(`<div id="question-64-3" class="que multianswer"><div class="formulation"><div class="qtext">Q <select><option value="0">Choose</option><option value="1">A</option><option value="2">&nbsp;</option><option value="3">∅</option></select></div></div></div>`);
    const [[qb], [qm], [qboth]] = await Promise.all([blankDoc, mathEmptyDoc, bothDoc].map(parser.parseQuestions));
    assert.notEqual(qb.question.questionKey, qm.question.questionKey);
    assert.deepEqual(qb.question.options, ['A', '[blank]']);
    assert.deepEqual(qm.question.options, ['A', '∅']);
    assert.deepEqual(qboth.question.options, ['A', '[blank]', '∅']);
});

test('v3.5.1 Round-2 P2 regressions: Stepik aria-hidden/disabled select options & Video.js blob src handling', async () => {
    // P2-1: native select with disabled aria-hidden="true" option MUST be rejected when select is NOT locked
    const stepikDom = new JSDOM(`
        <div class="attempt-wrapper">
            <div class="fill-blanks-quiz">
                <div class="fill-blanks-quiz__component">
                    <div class="fill-blanks-quiz__select">
                        <select>
                            <option disabled>Choose...</option>
                            <option value="1">GET</option>
                            <option disabled aria-hidden="true" value="2">POST</option>
                        </select>
                    </div>
                </div>
            </div>
        </div>
    `, { url: 'https://stepik.org/lesson/23974/step/3' });
    const badCheck = stepikParser.verifyDomMatchesDataset(
        'fill-blanks',
        stepikDom.window.document.querySelector('.fill-blanks-quiz'),
        { kind: 'fill-blanks', components: [{ type: 'select', text: '', options: ['GET', 'POST'] }] },
        stepikDom.window.document.querySelector('.attempt-wrapper'),
    );
    assert.equal(badCheck.ok, false, 'aria-hidden/disabled option in unlocked select MUST NOT match');

    // Locked native select during evaluation (excluding aria-hidden and placeholder) DOES match
    const lockedDom = new JSDOM(`
        <div class="attempt-wrapper">
            <div class="fill-blanks-quiz">
                <div class="fill-blanks-quiz__component">
                    <div class="fill-blanks-quiz__select">
                        <select disabled>
                            <option disabled>Choose...</option>
                            <option disabled value="1">GET</option>
                            <option disabled value="2">POST</option>
                            <optgroup aria-hidden="true"><option value="3">HIDDEN</option></optgroup>
                        </select>
                    </div>
                </div>
            </div>
        </div>
    `, { url: 'https://stepik.org/lesson/23974/step/3' });
    const lockedCheck = stepikParser.verifyDomMatchesDataset(
        'fill-blanks',
        lockedDom.window.document.querySelector('.fill-blanks-quiz'),
        { kind: 'fill-blanks', components: [{ type: 'select', text: '', options: ['GET', 'POST'] }] },
        lockedDom.window.document.querySelector('.attempt-wrapper'),
    );
    assert.equal(lockedCheck.ok, true);

    // P2-2: Video.js blob: src recovers stable URL from data-setup; without any stable URL fails closed with parse_unresolved_media
    const blobWithSetup = moodleDoc(`
        <div id="question-70-1" class="que shortanswer"><div class="formulation"><div class="qtext">
            Listen <div class="video-js vjs-audio" data-setup='{"sources":[{"src":"https://exam1.urfu.ru/pluginfile.php/100177/question/questiontext/6132203/2/249667/a.mp3"}]}'><audio src="blob:https://exam1.urfu.ru/uuid-1"></audio></div>
        </div><input type="text"></div></div>
    `);
    const [qSetup] = await parser.parseQuestions(blobWithSetup);
    assert.ok(!qSetup.unknown);
    assert.equal(qSetup.question.segments[0], 'Listen [audio:/pluginfile.php/100177/question/questiontext/249667/a.mp3]');

    const blobOnly = moodleDoc(`
        <div id="question-70-2" class="que shortanswer"><div class="formulation"><div class="qtext">
            Listen <div class="video-js vjs-audio"><audio src="blob:https://exam1.urfu.ru/uuid-2"></audio></div>
        </div><input type="text"></div></div>
    `);
    const [qBlobOnly] = await parser.parseQuestions(blobOnly);
    assert.equal(qBlobOnly.unknown?.reason, 'parse_unresolved_media');
});

test('v3.5.1 Round-3 regressions: all 8 Codex Round-2 edge cases (3 P0 + 5 P1)', async () => {
    const revUrl = 'https://campus.test/mod/quiz/review.php?attempt=101';
    const baseQ = '<div id="question-1-1" class="que shortanswer correct"><div class="formulation"><div class="qtext">Q</div><input type="text" value="ok"></div></div>';

    // 1. P0-1a: data-userid on the .quizreviewsummary element itself (foreign vs body[data-userid=777]) MUST be blocked
    const selfAttrForeign = new JSDOM(
        `<!doctype html><html><body class="course-42 cmid-731" data-userid="777">
         <div class="quizreviewsummary" data-userid="123">Student</div>${baseQ}</body></html>`,
        { url: revUrl },
    ).window.document;
    assert.equal(parser.matchPage(revUrl, selfAttrForeign), null);
    assert.equal(parser.extractScope(revUrl, selfAttrForeign), null);

    // 1. P0-1b: Cyrillic owner row headers ("Студент", "Пользователь", "Участник") without verified ownUid MUST fail closed
    for (const label of ['Студент', 'Пользователь', 'Пользователь:', 'Участник', 'Слушатель']) {
        const cyrSummary = new JSDOM(
            `<!doctype html><html><body class="course-42 cmid-731">
             <table class="quizreviewsummary"><tr><th>${label}</th><td>Иванов Иван</td></tr></table>${baseQ}</body></html>`,
            { url: revUrl },
        ).window.document;
        assert.equal(parser.matchPage(revUrl, cyrSummary), null, `must block Cyrillic owner header: ${label}`);
    }

    // 2. P0-2: SNILS 123-456-78901 (dashed triples without space before last 2 digits) blocked across ALL 4 channels
    const snils = '123-456-78901';
    const snilsStemDoc = moodleDoc(`<div id="question-80-1" class="que shortanswer"><div class="formulation"><div class="qtext">ID ${snils}</div><input type="text"></div></div>`);
    const [qSnilsStem] = await parser.parseQuestions(snilsStemDoc);
    assert.equal(qSnilsStem.unknown?.reason, 'parse_pii_stem', 'SNILS in stem must block');

    const snilsOptDoc = moodleDoc(`<div id="question-80-2" class="que multichoice"><div class="formulation"><div class="qtext">Choose</div><div class="answer"><div class="r0"><input type="radio" name="a" id="a1"><label for="a1">${snils}</label></div><div class="r1"><input type="radio" name="a" id="a2"><label for="a2">Safe</label></div></div></div></div>`);
    const [qSnilsOpt] = await parser.parseQuestions(snilsOptDoc);
    assert.equal(qSnilsOpt.unknown?.reason, 'parse_pii_option', 'SNILS in option must block');

    const snilsSelectedDoc = moodleDoc(`<div id="question-80-3" class="que shortanswer correct"><div class="info"><div class="grade">1 / 1</div></div><div class="formulation"><div class="qtext">Safe Q</div><input type="text" value="${snils}"></div></div>`, 'review');
    const [qSnilsSel] = await parser.parseQuestions(snilsSelectedDoc);
    assert.equal(qSnilsSel.selected, null, 'SNILS in selected input must reject');

    const snilsFbDoc = moodleDoc(`
        <div id="question-80-4" class="que multianswer deferredfeedback partiallycorrect">
            <div class="info"><div class="grade">0.5 / 1</div></div>
            <div class="formulation"><div class="qtext">
                <span class="subquestion"><input class="correct" type="text" name="q80:4_sub1" value="ok"></span>
                <span class="subquestion"><input class="incorrect" type="text" name="q80:4_sub2" value="bad"><span class="feedbackspan">Correct answer: ${snils}</span></span>
            </div></div>
        </div>
    `, 'review');
    const [qSnilsFb] = await parser.parseQuestions(snilsFbDoc);
    assert.equal(parser.extractReviewEvidence(qSnilsFb).some((e) => e.kind === 'rightanswer'), false, 'SNILS in Cloze feedback must reject');

    // 3. P0-3: Root-relative, scheme-less (//host/...), bare relative, and residual tokenpluginfile/draftfile URLs
    const relSameHostDoc = moodleDoc(`<div id="question-81-1" class="que shortanswer"><div class="formulation"><div class="qtext">Q /tokenpluginfile.php/EXAMPLE/123/question/file/a.mp3</div><input type="text"></div></div>`);
    const [qRelSame] = await parser.parseQuestions(relSameHostDoc);
    assert.ok(!qRelSame.unknown);
    assert.equal(qRelSame.question.segments[0], 'Q [audio:/pluginfile.php/123/question/file/a.mp3]');
    assert.ok(!qRelSame.question.segments[0].includes('EXAMPLE'), 'token must never survive in segments');

    for (const [label, rawText] of [
        ['protocol-relative foreign token', 'Q //cdn.example.org/tokenpluginfile.php/EXAMPLE/123/question/file/a.mp3'],
        ['root-relative non-question token', 'Q /tokenpluginfile.php/EXAMPLE/123/user/icon/f1.png'],
        ['root-relative draftfile', 'Q /draftfile.php?file=/123/a.png'],
        ['bare relative non-question token', 'Q tokenpluginfile.php/EXAMPLE/123/user/a.mp3'],
        ['residual attached token', 'Q prefix:/tokenpluginfile.php/EXAMPLE/123/question/file/a.mp3'],
    ]) {
        const d = moodleDoc(`<div id="question-81-x" class="que shortanswer"><div class="formulation"><div class="qtext">${rawText}</div><input type="text"></div></div>`);
        const [qBadUrl] = await parser.parseQuestions(d);
        assert.equal(qBadUrl.unknown?.reason, 'parse_pii_stem', `must reject ${label}`);
    }

    // 4. P1-2: Cloze .feedbackspan with lowercase trailing prose MUST NOT fabricate group/rightanswer/correct
    const lowerProseDoc = moodleDoc(`
        <div id="question-82-1" class="que multianswer deferredfeedback partiallycorrect">
            <div class="info"><div class="grade">0.5 / 1</div></div>
            <div class="formulation"><div class="qtext">
                <span class="subquestion"><input class="correct" type="text" name="q82:1_sub1" value="ok"></span>
                <span class="subquestion"><input class="incorrect" type="text" name="q82:1_sub2" value="bad"><span class="feedbackspan">Correct answer: apple. this is a fruit</span></span>
            </div></div>
        </div>
    `, 'review');
    const [qLowerProse] = await parser.parseQuestions(lowerProseDoc);
    assert.equal(parser.extractReviewEvidence(qLowerProse).some((e) => e.kind === 'rightanswer'), false);

    // 5. P1-3: Contradictory grade_partiallycorrect / grade_incorrect icon inside .outcome MUST block state/correct
    const outcomeIconDoc = moodleDoc(`
        <div id="question-83-1" class="que shortanswer correct">
            <div class="formulation"><div class="qtext">Q</div><input type="text" value="ans"></div>
            <div class="outcome"><div class="feedback"><img src="/theme/image.php/core/grade_partiallycorrect" alt="Partially correct"></div></div>
        </div>
        <div id="question-83-2" class="que shortanswer correct">
            <div class="formulation"><div class="qtext">Q2</div><input type="text" value="ans"></div>
            <div class="outcome"><div class="feedback"><i class="icon fa fa-times" title="Incorrect"></i></div></div>
        </div>
    `, 'review');
    const [qOut1, qOut2] = await parser.parseQuestions(outcomeIconDoc);
    assert.deepEqual(parser.extractReviewEvidence(qOut1), []);
    assert.deepEqual(parser.extractReviewEvidence(qOut2), []);

    // 6. P1-4: ordering hidden input without `name` OR outside <form> MUST stay manual_only
    const ordNoNameDoc = moodleDoc(`
        <form id="responseform">
            <div id="question-84-1" class="que ordering"><div class="formulation">
                <div class="qtext">Ord</div>
                <ul class="sortablelist"><li id="i1">A</li><li id="i2">B</li></ul>
                <input type="hidden" id="q_response_1" value="i1,i2">
            </div></div>
        </form>
    `);
    const [qOrdNoName] = await parser.parseQuestions(ordNoNameDoc);
    assert.equal(parser.isQuestionManualOnly(qOrdNoName), true);
    assert.equal((await parser.applyMoodleAnswer(qOrdNoName, ['B', 'A'])).reason, 'manual_only');

    const ordWrongFormDoc = moodleDoc(`
        <form id="otherform"></form>
        <form id="responseform">
            <div id="question-84-2" class="que ordering"><div class="formulation">
                <div class="qtext">Ord2</div>
                <ul class="sortablelist"><li id="i1">A</li><li id="i2">B</li></ul>
                <input type="hidden" name="q84:2_response_1" form="otherform" value="i1,i2">
            </div></div>
        </form>
    `);
    const [qOrdWrongForm] = await parser.parseQuestions(ordWrongFormDoc);
    assert.equal(parser.isQuestionManualOnly(qOrdWrongForm), true);
    assert.equal((await parser.applyMoodleAnswer(qOrdWrongForm, ['B', 'A'])).reason, 'manual_only');

    // ordering with named hidden input but NO enclosing <form> MUST stay manual_only (never full with null===null)
    const ordWithoutFormDoc = moodleDoc(`
        <div id="question-84-3" class="que ordering"><div class="formulation">
            <div class="qtext">Ord3</div>
            <ul class="sortablelist"><li id="i1">A</li><li id="i2">B</li></ul>
            <input type="hidden" name="q84:3_response_1" value="i1,i2">
        </div></div>
    `);
    const [qOrdWithoutForm] = await parser.parseQuestions(ordWithoutFormDoc);
    assert.equal(parser.isQuestionManualOnly(qOrdWithoutForm), true);
    assert.equal((await parser.applyMoodleAnswer(qOrdWithoutForm, ['B', 'A'])).reason, 'manual_only');

    // 7. P1-5: ddwtos input without group* + .drop.place1.group2 + .draghome.choice1.group1 MUST refuse conflict (parse + post-parse apply)
    const ddConflictDoc = moodleDoc(`
        <form id="responseform">
            <div id="question-85-1" class="que ddwtos"><div class="formulation">
                <div class="qtext">Word <span class="drop place1 group2"></span></div>
                <span class="draghome choice1 group1">Alpha</span>
                <input type="hidden" class="placeinput place1" name="q1:1_p1" value="0">
            </div></div>
        </form>
    `);
    const [qDdConflict] = await parser.parseQuestions(ddConflictDoc);
    assert.equal(qDdConflict.unknown?.reason, 'parse_no_options', 'conflicting drop group2 vs home group1 must not parse');

    // Post-parse DOM mutation introducing group conflict before apply MUST also refuse without mutating input
    const ddMutatedDoc = moodleDoc(`
        <form id="responseform">
            <div id="question-85-2" class="que ddwtos"><div class="formulation">
                <div class="qtext">Word <span class="drop place1"></span></div>
                <span class="draghome choice1 group1">Alpha</span>
                <input type="hidden" class="placeinput place1" name="q1:1_p1" value="0">
            </div></div>
        </form>
    `);
    const [qDdMut] = await parser.parseQuestions(ddMutatedDoc);
    assert.ok(!qDdMut.unknown);
    ddMutatedDoc.querySelector('.drop.place1').classList.add('group2');
    const mutApply = await parser.applyMoodleAnswer(qDdMut, { p1: 'Alpha' });
    assert.equal(mutApply.status, 'failed');
    assert.equal(mutApply.reason, 'incompatible');
    assert.equal(ddMutatedDoc.querySelector('input.placeinput').value, '0');

    // 8. P1-6: Complete collision-free separation of NBSP blank option vs literal ∅ and literal [blank]
    const mkClozeSelect = (optsHtml) =>
        new JSDOM(
            `<!doctype html><html><body class="course-1 cmid-1"><div id="question-1-1" class="que multianswer"><div class="formulation"><div class="qtext">Q <select name="q1:1_sub1">${optsHtml}</select></div></div></div></body></html>`,
            { url: 'https://campus.test/mod/quiz/attempt.php?attempt=1' },
        ).window.document;
    const [qMathOnly] = await parser.parseQuestions(mkClozeSelect('<option value="0">Choose</option><option value="1">A</option><option value="2">∅</option>'));
    const [qLitBlank] = await parser.parseQuestions(mkClozeSelect('<option value="0">Choose</option><option value="1">A</option><option value="2">[blank]</option>'));
    const [qNbspOnly] = await parser.parseQuestions(mkClozeSelect('<option value="0">Choose</option><option value="1">A</option><option value="2">&nbsp;</option>'));
    const coexistDoc = mkClozeSelect('<option value="0">Choose</option><option value="1">A</option><option value="2">&nbsp;</option><option value="3">[blank]</option>');
    const [qCoexist] = await parser.parseQuestions(coexistDoc);

    // 8a/8b/8d: Distinct keys across all three; math ∅ preserves legacy mq2_74899880... key; literal [blank] preserves legacy mq2_746fff6e... key
    assert.ok(qMathOnly.question.questionKey.startsWith('mq2_74899880'), `math key drift: ${qMathOnly.question.questionKey}`);
    assert.ok(qLitBlank.question.questionKey.startsWith('mq2_746fff6e'), `literal [blank] key drift: ${qLitBlank.question.questionKey}`);
    assert.notEqual(qNbspOnly.question.questionKey, qMathOnly.question.questionKey, 'NBSP vs ∅ must differ');
    assert.notEqual(qNbspOnly.question.questionKey, qLitBlank.question.questionKey, 'NBSP vs literal [blank] must differ');

    // 8c: NBSP + literal [blank] in the SAME <select> parse cleanly (no parse_dup_options), apply to exact option.value, and Undo cleanly
    assert.ok(!qCoexist.unknown, `expected coexist parse, got ${qCoexist.unknown?.reason}`);
    assert.deepEqual(qCoexist.question.options, ['A', '[blank#1]', '[blank]']);
    const [qLitBoth] = await parser.parseQuestions(mkClozeSelect('<option value="0">Choose</option><option value="1">A</option><option value="2">[blank#1]</option><option value="3">[blank]</option>'));
    assert.notEqual(qCoexist.question.questionKey, qLitBoth.question.questionKey, 'blank marker in schema must prevent collision with literal [blank#1]');
    const selectEl = coexistDoc.querySelector('select');
    const resLit = await parser.applyMoodleAnswer(qCoexist, { p1: '[blank]' });
    assert.equal(resLit.status, 'full');
    assert.equal(selectEl.value, '3', 'literal [blank] must select value=3');
    assert.equal(resLit.undo(), true);
    assert.equal(selectEl.value, '0');
    const resNbsp = await parser.applyMoodleAnswer(qCoexist, { p1: '[blank#1]' });
    assert.equal(resNbsp.status, 'full');
    assert.equal(selectEl.value, '2', 'NBSP option must select value=2');
    assert.equal(resNbsp.undo(), true);
    assert.equal(selectEl.value, '0');
});
