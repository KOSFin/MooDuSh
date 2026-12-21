'use strict';
const types = ['multichoice', 'truefalse', 'shortanswer', 'numerical', 'match', 'gapselect', 'multianswer',
    'ddwtos', 'ordering', 'calculated', 'calculatedsimple', 'calculatedmulti',
    'ddmatch', 'wordselect', 'ddimageortext', 'stack', 'stack'];
const expected = ['Blue', 'true', 'sky', '42', { p1: 'Blue' }, { p1: 'Blue' }, { p1: 'sky' },
    { p1: 'Blue' }, ['Blue', 'Red'], '42', '42', 'Blue', { s1: 'Red', s2: 'Blue' },
    ['1: the', '3: the'], { p1: 'Blue', p2: '[img:/pluginfile.php/33/question/dragimage/56/red.svg]' },
    'x^2', { ans1: 'x^2', ans2: 'Blue', ans3: 'x+1' }];
const manual = new Set(['ddimageortext', 'ddmatch']);
function markup(i, filled = false, graded = filled) {
    const type = types[i];
    const value = (s) => filled ? s : '';
    const checked = value('checked');
    const select = `<select name="q2:${i}_ans2"><option value="">Choose</option>
        <option value="1" ${value('selected')}>Blue</option><option value="2">Red</option></select>`;
    const image = (area, filename) =>
        `/tokenpluginfile.php/PRIVATE/33/question/${area}/${graded ? 123 : 456}/5/56/${filename}?sesskey=PRIVATE`;
    const answer = () => {
        switch (type) {
            case 'truefalse':
            case 'multichoice':
            case 'calculatedmulti':
                return `<div class="answer"><label><input type="radio" name="r${i}" ${checked}>${type === 'truefalse' ? 'True' : 'Blue'}</label>
                    <label><input type="radio" name="r${i}">${type === 'truefalse' ? 'False' : 'Red'}</label></div>`;
            case 'match':
                return `<table class="answer"><tr><td class="text">Sky</td><td class="control">${select}</td></tr></table>`;
            case 'gapselect': return select;
            case 'shortanswer':
            case 'multianswer': return `<input type="text" value="${value('sky')}">`;
            case 'ddwtos': return `<span class="drop place1 group1"></span><span class="draghome choice1 group1">Blue</span><input type="hidden" class="placeinput place1 group1" value="${value(1)}">`;
            case 'ordering': return filled
                ? '<ul class="sortablelist"><li id="ord1">Blue</li><li id="ord2">Red</li></ul><input type="hidden" name="q2:8_response_1" value="ord1,ord2">'
                : '<ul class="sortablelist"><li id="ord2">Red</li><li id="ord1">Blue</li></ul><input type="hidden" name="q2:8_response_1" value="ord2,ord1">';
            case 'ddmatch': {
                const sky = `<tr><td class="c0">Sky</td><td class="c1"><input type="hidden" name="q2:13_sub1" value="${value(1)}"></td></tr>`;
                const rose = `<tr><td class="text">Rose</td><td class="control">${value('<div class="matchdrag">Red</div>')}</td></tr>`;
                return `<table class="ddmatch-table">${graded ? rose + sky : sky + rose}</table>
                    <ul class="matchorigin"><li data-id="1">Blue</li><li data-id="2">Red</li></ul>`;
            }
            case 'wordselect': return `<span class="selectable" data-name="word1">the<input type="checkbox" ${checked}></span>
                <span class="selectable">sky<input type="checkbox"></span>
                <span class="selectable ${value('selected')}" role="checkbox" aria-checked="${filled}">the</span>`;
            case 'ddimageortext': return `<div class="ddarea"><img class="dropbackground" src="${image('bgimage', 'map.svg')}">
                <div class="dropzones"><input type="hidden" class="placeinput place1" name="q2:15_p1" value="${value(1)}">
                <input type="hidden" class="placeinput place2" name="q2:15_p2" value="${value(2)}"></div>
                <div class="draghomes"><div class="draghome choice1" aria-hidden="true">Blue</div>
                <div class="draghome choice2" aria-hidden="true"><img src="${image('dragimage', 'red.svg')}"></div></div></div>`;
            case 'stack': return `<math><msup><mi>x</mi><mn>2</mn></msup></math><span> and </span><script type="math/tex">x+1</script>
                <input name="q2:16_ans1" value="${value('x^2')}"><input type="hidden" name="q2:16_ans1_val" value="PRIVATE">
                <input name="q2:16_ans1_score" value="PRIVATE"><span class="stackinputfeedback">${value('PRIVATE')}</span>
                ${i === 15 ? '' : select + '<textarea name="q2:16_ans3">' + value('x+1') + '</textarea>'}`;
            default: return `<input type="text" value="${value(42)}">`;
        }
    };
    return `<div class="que ${type} ${graded ? 'correct' : 'notyetanswered'}" id="question-123-${i + 1}">
        <div class="info"><div class="grade">${graded ? '1 / 1' : ''}</div></div>
        <div class="formulation"><div class="qtext">Question ${i + 1}
        <span class="profile"><math><mi>PRIVATE</mi></math></span><span data-userid="12">PRIVATE</span></div>
        ${answer()}</div></div>`;
}
const html = (filled, graded = filled) => '<!doctype html><body class="course-42 cmid-731" data-userid="12"><form id="responseform">' +
    types.map((_, i) => markup(i, filled, graded)).join('') + '</form></body>';
module.exports = { types, expected, manual, markup, html };
