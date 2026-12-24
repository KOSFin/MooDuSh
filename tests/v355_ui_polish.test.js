'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const { createMoodushStickUI } = require('../js/ui/moodush_stick_ui.js');

const popup = require('./fixtures/v355_popup');

test('Popup keeps navigation local, restores focus and makes leaving controls inert immediately', async t => {
    const { $, w, change, writes, rules } = await popup(t, { mode: 'autoSolve' });
    assert.deepEqual(rules, ['start']);
    $('openMoodleBtn').focus();
    $('openMoodleBtn').click();
    assert.equal(w.document.activeElement, $('moodleBackBtn'));
    $('moodleBackBtn').click();
    assert.equal(w.document.activeElement, $('openMoodleBtn'));
    assert.equal(writes.length, 0);
    $('moodleGearBtn').click();
    assert.equal($('btnMoodleAutoToggle').disabled, true);
    assert.ok(!$('attemptHint').classList.contains('hidden'));
    $('moodleAutoAdvanceDelaySec').focus();
    change('moodleMode', 'autoInsert');
    assert.equal(w.document.activeElement, $('moodleMode'));
    assert.ok($('moodleAutoAdvanceDelaySec').closest('[inert]'));
    assert.equal($('moodleInsertKey').closest('[inert]'), null);
    change('moodleProviderMode', 'syncshare');
    for (const id of ['moodleDisplayPopover', 'moodleScreenshotToggle', 'allowPopularity']) assert.ok($(id).disabled);
    change('moodleMode', 'wand');
    assert.ok($('moodleInsertKey').closest('[inert]'));
    change('openeduMode', 'autoSolve');
    assert.equal($('openeduAutoAdvanceDelaySec').closest('[inert]'), null);
    change('openeduMode', 'stick');
    assert.ok($('openeduAutoAdvanceDelaySec').closest('[inert]'));
});

test('Hotkeys reject Escape, bare modifiers, IME, repeats and both directions of a collision', async t => {
    const { $, key, writes } = await popup(t, { wandHotkey: 'Alt+Escape', insertHotkey: 'Escape' });
    for (const id of ['wandKey', 'moodleInsertKey']) {
        assert.equal(key(id, 'Tab'), true);
        for (const modifier of ['Shift', 'Control', 'Alt', 'Meta']) key(id, modifier);
        key(id, 'KeyD', { isComposing: true });
        key(id, 'KeyD', { repeat: true });
        key(id, 'Escape');
        assert.match($($(id).getAttribute('aria-describedby')).textContent, /Esc/);
        key(id, id === 'wandKey' ? 'KeyA' : 'KeyS', { altKey: true });
        assert.match($($(id).getAttribute('aria-describedby')).textContent, /занята/);
    }
    assert.equal(writes.length, 0);
    assert.equal($('wandKey').value, 'Alt+S');
    assert.equal($('moodleInsertKey').value, 'Alt+A');
    key('wandKey', 'KeyD', { altKey: true });
    key('wandKey', 'KeyD', { altKey: true, repeat: true });
    assert.equal(writes.length, 1);
    assert.equal(writes[0].moodle.wandHotkey, 'Alt+KeyD');
});

test('Stored conflicts keep the hide shortcut and invalid edits restore the saved values', async t => {
    const { $, w, key, writes } = await popup(t, { wandHotkey: 'Alt+KeyA', insertHotkey: 'Alt+KeyA' });
    assert.equal($('wandKey').value, 'Alt+A');
    assert.notEqual($('moodleInsertKey').value, 'Alt+A');
    for (const [id, invalid] of Object.entries({
        minVotes: '1', minDiff: '51', minPercent: '50', moodleAutoAdvanceDelaySec: '0.05',
        openeduAutoAdvanceDelaySec: '61', nextBtnSelector: '   '
    })) {
        const input = $(id), old = input.value;
        input.value = invalid;
        key(id, 'Enter');
        assert.equal(input.value, old);
        input.value = '';
        input.dispatchEvent(new w.Event('blur'));
        assert.equal(input.value, old);
        assert.ok($(input.getAttribute('aria-describedby')).textContent);
    }
    assert.equal(writes.length, 0);
    $('minVotes').value = '50';
    key('minVotes', 'Enter');
    $('minVotes').dispatchEvent(new w.Event('blur'));
    assert.equal(writes.length, 1);
    assert.equal(writes[0].moodle.autoPolicy.minVotes, 50);
});

test('Popover regains its width and live theme and shortcut updates preserve hidden state', t => {
    const { window: w } = new JSDOM('<div id="anchor">Question</div>');
    const ui = createMoodushStickUI({ document: w.document, displayMode: 'popover' });
    t.after(() => { ui.destroy(); w.close(); });
    ui.setQuestions([{ id: 'q', prompt: 'Question', answers: [] }]);
    ui.openPopover('q', w.document.getElementById('anchor'));
    const popover = ui.getShadowRoot().querySelector('[data-testid="portal-popover"]');
    popover.getBoundingClientRect = () => ({ width: parseFloat(popover.style.width), height: 200 });
    for (const width of [380, 320, 1024, 380]) {
        w.innerWidth = width;
        assert.equal(ui.repositionPopover().width, Math.min(324, width - 24));
    }
    ui.setHidden(true);
    ui.setTheme('dark');
    ui.setHotkeyHint('Alt+KeyD');
    assert.equal(ui.getTheme().resolved, 'dark');
    assert.equal(ui.getHotkeyHint(), 'Alt+KeyD');
    assert.equal(ui.isHidden(), true);
    assert.equal(popover.dataset.open, 'false');
});
