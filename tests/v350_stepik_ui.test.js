'use strict';
const { hostSelector, stickShadow } = require('./stick_ui_dom_helpers.js');

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');

const REPO = path.resolve(__dirname, '..');
const SettingsFacade = require(path.join(REPO, 'js/core/settings_facade.js'));
const Parser = require(path.join(REPO, 'js/adapters/stepik_parser.js'));
const Applier = require(path.join(REPO, 'js/adapters/stepik_apply.js'));
const Content = require(path.join(REPO, 'js/adapters/stepik_content.js'));
const Screenshot = require(path.join(REPO, 'js/ui/moodush_screenshot.js'));
const StickUI = require(path.join(REPO, 'js/ui/moodush_stick_ui.js'));
const Fixtures = JSON.parse(
    fs.readFileSync(path.join(REPO, 'tests/fixtures/stepik/stepik_fixtures.json'), 'utf8'),
);

const PLUGIN_CLASS_MAP = {
    choice: 'choice-quiz',
    string: 'string-quiz',
    number: 'number-quiz',
    matching: 'matching-quiz',
    sorting: 'sorting-quiz',
    table: 'table-quiz',
    'fill-blanks': 'fill-blanks-quiz',
    code: 'code-quiz',
};

function buildStepikDom(blockName, promptText, dataset, opts = {}) {
    let controlsHtml = '';
    if (blockName === 'choice') {
        const multi = Boolean(dataset.is_multiple_choice);
        const type = multi ? 'checkbox' : 'radio';
        const cls = multi ? 's-checkbox' : 's-radio';
        controlsHtml = dataset.options
            .map(
                (opt, i) => `
                <label class="${cls}">
                    <input class="${cls}__input" type="${type}" name="choice_group" value="${i}">
                    <span class="choice-quiz-show__option">${opt}</span>
                </label>`,
            )
            .join('');
    } else if (blockName === 'string') {
        controlsHtml = `<textarea class="string-quiz__textarea"></textarea>`;
    } else if (blockName === 'number') {
        controlsHtml = `<input class="number-quiz__input number-input" type="text" value="">`;
    } else if (blockName === 'matching') {
        const left = dataset.pairs
            .map(
                (p) => `<div class="matching-quiz__item"><div class="matching-quiz__item-content">${p.first}</div></div>`,
            )
            .join('');
        const right = dataset.pairs
            .map(
                (p) => `
                <div class="matching-quiz__item">
                    <div class="matching-quiz__item-content">${p.second}</div>
                    <button type="button" class="dnd-quiz__item-btn"><span class="up-arrow_icon"></span></button>
                    <button type="button" class="dnd-quiz__item-btn"><span class="down-arrow_icon"></span></button>
                </div>`,
            )
            .join('');
        controlsHtml = `<div class="matching-quiz__left">${left}</div><div class="matching-quiz__right">${right}</div>`;
    } else if (blockName === 'sorting') {
        const items = dataset.options
            .map(
                (opt) => `
                <div class="sorting-quiz__item">
                    <div class="dnd-quiz__item-content">${opt}</div>
                    <button type="button" class="sorting-quiz__arrow-up">up</button>
                    <button type="button" class="sorting-quiz__arrow-down">down</button>
                </div>`,
            )
            .join('');
        controlsHtml = `<div class="sorting-quiz__drag-and-drop">${items}</div>`;
    } else if (blockName === 'table') {
        const type = dataset.is_checkbox ? 'checkbox' : 'radio';
        const cls = dataset.is_checkbox ? 's-checkbox__input' : 's-radio__input';
        const headers = `<th>${dataset.description}</th>` + dataset.columns.map((c) => `<th>${c}</th>`).join('');
        const rows = dataset.rows
            .map(
                (r, ri) =>
                    `<tr><td>${r}</td>` +
                    dataset.columns
                        .map((_, ci) => `<td><input class="${cls}" type="${type}" name="row_${ri}" value="${ci}"></td>`)
                        .join('') +
                    '</tr>',
            )
            .join('');
        controlsHtml = `<table class="table-quiz__table"><thead><tr>${headers}</tr></thead><tbody>${rows}</tbody></table>`;
    } else if (blockName === 'fill-blanks') {
        let selectIdx = 0;
        const comps = dataset.components
            .map((c) => {
                if (c.type === 'text') {
                    return `<span class="fill-blanks-quiz__component"><span class="fill-blanks-quiz__text">${c.text}</span></span>`;
                }
                if (c.type === 'input') {
                    return `<span class="fill-blanks-quiz__component"><input class="fill-blanks-quiz__input" type="text" value=""></span>`;
                }
                const preselected = Array.isArray(opts.preselectedSelects) ? opts.preselectedSelects[selectIdx] : null;
                selectIdx += 1;
                const optsHtml = c.options
                    .map((o) => `<li class="select-box__option"><button type="button">${o}</button></li>`)
                    .join('');
                const toggleAttrs = preselected
                    ? `class="select-box__toggle-btn"`
                    : `class="select-box__toggle-btn is-placeholder" data-placeholder="true"`;
                const toggleText = preselected || 'Выберите...';
                return `
                    <span class="fill-blanks-quiz__component">
                        <span class="fill-blanks-quiz__select">
                            <button type="button" ${toggleAttrs}>${toggleText}</button>
                            <ul class="select-box__menu" hidden>
                                <li class="select-box__option is-disabled" hidden><button type="button" disabled>Выберите...</button></li>
                                ${optsHtml}
                            </ul>
                        </span>
                    </span>`;
            })
            .join('');
        controlsHtml = comps;
    } else if (blockName === 'code') {
        controlsHtml = `<div class="code-editor-quiz__editor code-quiz__code"><textarea></textarea></div>`;
    }

    const pluginCls = opts.pluginClassOverride !== undefined
        ? opts.pluginClassOverride
        : (PLUGIN_CLASS_MAP[blockName] || '');

    const dom = new JSDOM(
        `<!doctype html><html><body>
            <article class="step-show">
                <div class="quiz-show step-view">
                    <div class="quiz-layout-head">
                        <div class="step-inner">
                            <div class="html-content rich-text-viewer"><p>${promptText}</p></div>
                        </div>
                    </div>
                    <div class="attempt-main">
                        <div class="attempt-wrapper">
                            <div class="attempt-wrapper__plugin ${pluginCls}">
                                <div class="quiz-plugin__content">
                                    <div class="quiz-component ${pluginCls}">
                                        ${controlsHtml}
                                    </div>
                                </div>
                            </div>
                            <div class="attempt-wrapper-message"></div>
                            <button type="button" class="submit-submission">Отправить</button>
                        </div>
                    </div>
                </div>
            </article>
        </body></html>`,
        { url: opts.url || 'https://stepik.org/lesson/9171/step/2?unit=1716' },
    );

    const doc = dom.window.document;
    if (blockName === 'matching') {
        const rightList = doc.querySelector('.matching-quiz__right');
        rightList.addEventListener('click', (e) => {
            const btn = e.target.closest('button.dnd-quiz__item-btn');
            if (!btn) return;
            const item = btn.closest('.matching-quiz__item');
            const items = Array.from(rightList.querySelectorAll('.matching-quiz__item'));
            const idx = items.indexOf(item);
            if (btn.querySelector('.up-arrow_icon') && idx > 0) {
                rightList.insertBefore(item, items[idx - 1]);
            } else if (btn.querySelector('.down-arrow_icon') && idx < items.length - 1) {
                rightList.insertBefore(items[idx + 1], item);
            }
        });
    }
    if (blockName === 'sorting') {
        const list = doc.querySelector('.sorting-quiz__drag-and-drop');
        list.addEventListener('click', (e) => {
            const btn = e.target.closest('button');
            if (!btn) return;
            const item = btn.closest('.sorting-quiz__item');
            const items = Array.from(list.querySelectorAll('.sorting-quiz__item'));
            const idx = items.indexOf(item);
            if (btn.classList.contains('sorting-quiz__arrow-up') && idx > 0) {
                list.insertBefore(item, items[idx - 1]);
            } else if (btn.classList.contains('sorting-quiz__arrow-down') && idx < items.length - 1) {
                list.insertBefore(items[idx + 1], item);
            }
        });
    }
    if (blockName === 'fill-blanks') {
        doc.querySelectorAll('.fill-blanks-quiz__select').forEach((box) => {
            const toggle = box.querySelector('button.select-box__toggle-btn');
            const menu = box.querySelector('.select-box__menu');
            toggle.addEventListener('click', () => {
                menu.hidden = !menu.hidden;
            });
            box.querySelectorAll('li.select-box__option button').forEach((optBtn) => {
                optBtn.addEventListener('click', () => {
                    toggle.textContent = optBtn.textContent;
                    toggle.classList.remove('is-placeholder');
                    toggle.removeAttribute('data-placeholder');
                    menu.hidden = true;
                });
            });
        });
    }

    return dom;
}

test('v3.5.0 Stepik UI #1: SettingsFacade and standalone platform_settings.js default Stepik ON and preserve OpenEdu/Moodle', () => {
    const def = SettingsFacade.createDefaultSettings();
    assert.equal(def.platforms.openedu.enabled, true);
    assert.equal(def.platforms.moodle.enabled, true);
    assert.equal(def.platforms.stepik.enabled, true);
    assert.deepEqual(def.stepik, {
        displayMode: 'popover',
        collectEnabled: true,
        screenshotButtonEnabled: false,
        wandHotkey: 'Alt+KeyS',
    });

    const fromLegacy = SettingsFacade.normalizeSettings({ stepik: { enabled: true, displayMode: 'sidebar', wandHotkey: 'Escape' } });
    assert.equal(fromLegacy.platforms.stepik.enabled, true);
    assert.equal(fromLegacy.stepik.displayMode, 'sidebar');
    assert.equal(fromLegacy.stepik.wandHotkey, 'Alt+KeyS');

    const canonicalWins = SettingsFacade.normalizeSettings({
        platforms: { stepik: { enabled: false } },
        stepik: { enabled: true },
    });
    assert.equal(canonicalWins.platforms.stepik.enabled, false);
    assert.equal(SettingsFacade.isPlatformEnabled(canonicalWins, 'stepik'), false);

    // P0-1: Affirmative technical consent in readStepikOptions treats missing allowTechnicalDataCollection as FALSE!
    const missingTechOpts = Content.readStepikOptions({
        onboarding: { privacyAccepted: true },
        platforms: { stepik: { enabled: true } },
        stepik: { collectEnabled: true, screenshotButtonEnabled: false },
    }, SettingsFacade);
    assert.equal(missingTechOpts.allowTechnical, false);
    assert.equal(missingTechOpts.observeAllowed, false);
    assert.equal(missingTechOpts.collectAllowed, false);

    const sandbox = { globalThis: {} };
    sandbox.globalThis = sandbox;
    vm.runInNewContext(fs.readFileSync(path.join(REPO, 'js/platform_settings.js'), 'utf8'), sandbox);
    const standaloneDef = sandbox.ParamExtSettings.normalizeSettings({});
    assert.equal(standaloneDef.platforms.stepik.enabled, true);
    assert.equal(sandbox.ParamExtSettings.isPlatformEnabled(standaloneDef, 'stepik'), true);

    const oldProfile = {
        onboarding: { privacyAccepted: true, allowTechnicalDataCollection: true },
        backend: { openedu: { apiToken: 'fixture' } },
        platforms: { moodle: { enabled: false } },
    };
    for (const facade of [SettingsFacade, sandbox.ParamExtSettings]) {
        const migrated = facade.normalizeSettings(oldProfile);
        assert.equal(migrated.platforms.stepik.enabled, true);
        assert.equal(migrated.platforms.moodle.enabled, false);
        assert.equal(migrated.stepik.collectEnabled, true);
        assert.equal(migrated.stepik.screenshotButtonEnabled, false);
        const off = facade.normalizeSettings({ ...oldProfile,
            platforms: { stepik: { enabled: false } }, stepik: { collectEnabled: false } });
        assert.equal(off.platforms.stepik.enabled, false);
        assert.equal(off.stepik.collectEnabled, true);
    }
    for (const facade of [SettingsFacade, sandbox.ParamExtSettings, null]) {
        const opts = Content.readStepikOptions({ ...oldProfile, platforms: { stepik: { enabled: true } }, stepik: { collectEnabled: false } }, facade, { accepted: true });
        assert.equal(opts.observeAllowed, true);
        assert.equal(opts.collectAllowed, true);
        const active = { ...oldProfile, platforms: { stepik: { enabled: true } } };
        for (const consent of [undefined, {}, { accepted: false }, { accepted: 'true' }]) {
            const denied = Content.readStepikOptions(active, facade, consent);
            assert.equal(denied.observeAllowed, false);
            assert.equal(denied.collectAllowed, false);
        }
        for (const change of [{ platforms: { stepik: { enabled: false } } }, { backend: {} }])
            assert.equal(Content.readStepikOptions({ ...active, ...change }, facade, { accepted: true }).collectAllowed, false);
    }
});

test('v3.5.0 Stepik UI #2: Popup renders 3-platform list (OpenEdu, Moodle, Stepik), isolates ← Stepik settings, and updates auth-required copy', async () => {
    const html = fs.readFileSync(path.join(REPO, 'html/popup/popup_new.html'), 'utf8');
    const dom = new JSDOM(html, { url: 'chrome-extension://test-ext/html/popup/popup_new.html', runScripts: 'outside-only' });
    const w = dom.window;

    const initialSettings = SettingsFacade.normalizeSettings({
        onboarding: { privacyAccepted: true, completed: true, allowTechnicalDataCollection: true },
        backend: { openedu: { apiBaseUrl: 'https://paramext.ruka.me/api', apiToken: 'TOK-STEP' } },
    });
    const store = { moodushConsentV1: { accepted: true }, [SettingsFacade.STORAGE_KEY]: initialSettings };
    const changeListeners = [];

    w.chrome = {
        runtime: { getManifest: () => ({ version: '3.5.5' }), sendMessage: (_m, cb) => cb?.({ ok: true }), lastError: null },
        storage: {
            local: {
                get: (keys, cb) => {
                    const out = {};
                    const list = Array.isArray(keys) ? keys : (typeof keys === 'string' ? [keys] : Object.keys(store));
                    for (const k of list) if (k in store) out[k] = JSON.parse(JSON.stringify(store[k]));
                    cb?.(out);
                    return Promise.resolve(out);
                },
                set: (obj, cb) => {
                    const changes = {};
                    for (const [k, v] of Object.entries(obj)) {
                        changes[k] = { oldValue: store[k], newValue: JSON.parse(JSON.stringify(v)) };
                        store[k] = JSON.parse(JSON.stringify(v));
                    }
                    cb?.();
                    changeListeners.forEach((fn) => fn(changes, 'local'));
                    return Promise.resolve();
                },
                remove: (keys, cb) => {
                    for (const k of [].concat(keys)) delete store[k];
                    cb?.();
                    return Promise.resolve();
                },
            },
            onChanged: { addListener: (fn) => changeListeners.push(fn), removeListener: () => {} },
        },
        tabs: {
            query: (_q, cb) => cb([{ id: 42, url: 'https://stepik.org/lesson/9171/step/2?unit=1716' }]),
            sendMessage: (_id, msg, cb) => {
                if (msg.type === 'MOODUSH_PING_TAB') {
                    cb({ ok: true, platform: 'stepik', host: 'stepik.org', enabled: false, canShow: false, hidden: false });
                    return;
                }
                cb({ ok: true });
            },
        },
    };
    w.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, stats: {} }) });

    for (const rel of ['js/build_config.js', 'js/core/settings_facade.js', 'js/platform_settings.js', 'js/popup_new.js']) {
        w.eval(fs.readFileSync(path.join(REPO, rel), 'utf8'));
    }
    w.document.dispatchEvent(new w.Event('DOMContentLoaded'));
    await new Promise((r) => setTimeout(r, 80));

    const doc = w.document;
    const rows = Array.from(doc.querySelectorAll('#platformList .platform-row'));
    assert.deepEqual(rows.map((r) => r.getAttribute('data-platform')), ['openedu', 'moodle', 'stepik']);
    assert.equal(doc.getElementById('platformSearchWrap').classList.contains('hidden'), true);
    assert.equal(doc.getElementById('currentSiteCaption').textContent.trim(), 'Сейчас открыт Stepik');
    assert.equal(doc.getElementById('toggleStepik').getAttribute('aria-checked'), 'true');

    doc.getElementById('toggleStepik').click();
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(store[SettingsFacade.STORAGE_KEY].platforms.stepik.enabled, false);
    doc.getElementById('toggleStepik').click();
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(store[SettingsFacade.STORAGE_KEY].platforms.stepik.enabled, true);

    doc.getElementById('stepikGearBtn').click();
    await new Promise((r) => setTimeout(r, 30));
    doc.getElementById('stepikDisplaySidebar').click();
    assert.equal(doc.getElementById('stepikCollectToggle'), null);
    doc.getElementById('stepikScreenshotToggle').click();
    await new Promise((r) => setTimeout(r, 60));

    const saved = store[SettingsFacade.STORAGE_KEY];
    assert.equal(saved.stepik.displayMode, 'sidebar');
    assert.equal(saved.stepik.collectEnabled, true);
    assert.equal(saved.stepik.screenshotButtonEnabled, true);

    const uiDom = new JSDOM('<!doctype html><html><body></body></html>');
    const ui = StickUI.createMoodushStickUI({ document: uiDom.window.document, displayMode: 'sidebar' });
    ui.setState('auth-required');
    assert.ok(stickShadow(uiDom.window.document.querySelector(hostSelector(uiDom.window.document))).textContent.includes('Подключите MooDuSh'));
    ui.destroy();
    uiDom.window.close();
    w.close();
});

test('v3.5.0 Stepik UI #3: stepik_apply enforces reversibility preflight, ZERO skipped undo checks, plugin class & fill-blanks DOM verification (P1-3, P1-4)', async () => {
    // 1. All reversible types MUST pass 100% Apply + Readback + Undo (ZERO skipped restores!)
    for (const [name, c] of Object.entries(Fixtures.cases)) {
        const isCustomSelectCase = name === 'fill_blanks_select_82213' || name === 'fill_blanks_mixed_82415';
        const preselected = name === 'fill_blanks_select_82213'
            ? ['POST', 'GET']
            : (name === 'fill_blanks_mixed_82415' ? ['UDP'] : null);

        const dom = buildStepikDom(c.step.blockName, c.segments[0], c.dataset, {
            preselectedSelects: preselected,
        });
        const doc = dom.window.document;
        let submitClicked = false;
        let enterPressed = false;
        doc.querySelector('.submit-submission').addEventListener('click', () => { submitClicked = true; });
        doc.addEventListener('keydown', (e) => { if (e.key === 'Enter') enterPressed = true; }, true);

        const roots = Parser.findStepRoots(doc);
        assert.ok(roots, `${name}: roots found`);
        const domCheck = Parser.verifyDomMatchesDataset(c.step.blockName, roots.controlsEl, c.dataset, roots.attemptEl);
        assert.equal(domCheck.ok, true, `${name}: DOM matches dataset (${domCheck.reason})`);

        const built = await Parser.buildStepikQuestion({
            step: c.step,
            dataset: c.dataset,
            segments: Parser.extractPromptSegments(roots.promptEl).segments,
        });
        assert.equal(built.ok, true, `${name}: built`);
        assert.equal(Applier.isStepikAnswerAutoApplySupported(built, roots.controlsEl), true, `${name}: reversible preflight true`);

        const res = await Applier.applyStepikAnswer({
            built,
            controlsEl: roots.controlsEl,
            response: c.expectedSelected,
            isRunAlive: () => true,
        });
        assert.equal(res.status, 'full', `${name}: apply status=full (got ${res.status}:${res.reason})`);
        assert.equal(res.applied, res.total, `${name}: applied===total`);
        assert.equal(submitClicked, false, `${name}: never clicked Submit`);
        assert.equal(enterPressed, false, `${name}: never pressed Enter`);
        assert.equal(typeof res.undo, 'function', `${name}: undo function provided`);

        // Unconditionally assert Undo succeeds for EVERY applyable type including reversible custom selects!
        const undone = await res.undo();
        assert.equal(undone, true, `${name}: local undo MUST succeed`);
        if (isCustomSelectCase) {
            const blanksAfter = Applier.readFillBlankControls(roots.controlsEl);
            const expectedRestored = name === 'fill_blanks_select_82213' ? ['POST', 'GET'] : ['', 'UDP'];
            assert.deepEqual(blanksAfter.map((b) => b.readValue()), expectedRestored, `${name}: custom select restored to exact prior option`);
        }

        dom.window.close();
    }

    // 2. P1-4: Irreversible unselected custom-select 82213 & 82415 MUST refuse as manual_only with ZERO DOM mutations!
    for (const name of ['fill_blanks_select_82213', 'fill_blanks_mixed_82415']) {
        const c = Fixtures.cases[name];
        const dom = buildStepikDom(c.step.blockName, c.segments[0], c.dataset);
        const doc = dom.window.document;
        const roots = Parser.findStepRoots(doc);
        const built = await Parser.buildStepikQuestion({
            step: c.step,
            dataset: c.dataset,
            segments: Parser.extractPromptSegments(roots.promptEl).segments,
        });
        assert.equal(Applier.isStepikAnswerAutoApplySupported(built, roots.controlsEl), false, `${name}: unselected custom select is display-only`);
        const beforeSnap = Applier.readFillBlankControls(roots.controlsEl).map((b) => b.readValue());
        const res = await Applier.applyStepikAnswer({
            built,
            controlsEl: roots.controlsEl,
            response: c.expectedSelected,
            isRunAlive: () => true,
        });
        assert.equal(res.status, 'failed');
        assert.equal(res.reason, 'manual_only');
        assert.equal(res.applied, 0);
        assert.equal(res.undo, null);
        assert.deepEqual(Applier.readFillBlankControls(roots.controlsEl).map((b) => b.readValue()), beforeSnap, `${name}: ZERO DOM mutations on manual_only refusal`);
        dom.window.close();
    }

    // 3. P1-3: Plugin class mismatch, missing arrays, and fill-blanks static text/options mismatch fail closed without TypeError!
    const badPluginDom = buildStepikDom('choice', 'Prompt', Fixtures.cases.choice_single_18269.dataset, { pluginClassOverride: 'wrong-plugin' });
    const badPluginRoots = Parser.findStepRoots(badPluginDom.window.document);
    assert.equal(
        Parser.verifyDomMatchesDataset('choice', badPluginRoots.controlsEl, Fixtures.cases.choice_single_18269.dataset, badPluginRoots.attemptEl).reason,
        'plugin_class_mismatch',
    );
    badPluginDom.window.close();

    const fbDom = buildStepikDom('fill-blanks', 'Prompt', Fixtures.cases.fill_blanks_select_82213.dataset);
    const fbRoots = Parser.findStepRoots(fbDom.window.document);
    // Tamper static text -> must fail verification!
    fbDom.window.document.querySelector('.fill-blanks-quiz__text').textContent = 'Tampered text';
    assert.equal(
        Parser.verifyDomMatchesDataset('fill-blanks', fbRoots.controlsEl, Fixtures.cases.fill_blanks_select_82213.dataset, fbRoots.attemptEl).reason,
        'fill_blanks_text_mismatch',
    );
    // Restore text, tamper select option -> must fail verification!
    fbDom.window.document.querySelector('.fill-blanks-quiz__text').textContent = 'Метод';
    fbDom.window.document.querySelector('li.select-box__option:not(.is-disabled) button').textContent = 'PUT';
    assert.equal(
        Parser.verifyDomMatchesDataset('fill-blanks', fbRoots.controlsEl, Fixtures.cases.fill_blanks_select_82213.dataset, fbRoots.attemptEl).reason,
        'fill_blanks_select_options_mismatch',
    );
    // Missing dataset arrays must NOT throw TypeError
    assert.equal(Parser.verifyDomMatchesDataset('choice', fbRoots.controlsEl, {}, fbRoots.attemptEl).ok, false);
    fbDom.window.close();
});

test('v3.5.0 Stepik UI #4: stepik_content enforces account/consent isolation, screenshot-only SPA cleanup, busy retry, and safe P∪C crop (P0-1, P1-1, P1-3, P1-5, P2)', async () => {
    const c = Fixtures.cases.choice_single_18269;
    const dom = buildStepikDom('choice', c.segments[0], c.dataset);
    const win = dom.window;
    const doc = win.document;

    const settingsObj = SettingsFacade.normalizeSettings({
        meta: { connectionRevision: 2 },
        onboarding: { privacyAccepted: true, completed: true, allowTechnicalDataCollection: true },
        platforms: { stepik: { enabled: true } },
        stepik: { displayMode: 'popover', collectEnabled: true, screenshotButtonEnabled: true, wandHotkey: 'Alt+KeyS' },
        backend: { openedu: { apiBaseUrl: 'https://paramext.ruka.me/api', apiToken: 'TOK-1' } },
    });

    const store = { moodushConsentV1: { accepted: true }, [SettingsFacade.STORAGE_KEY]: settingsObj };
    const sentOps = [];
    const storageRemovedKeys = [];
    const changeListeners = [];
    let attemptSendCount = 0;
    let captureRpcHandlers = null;

    const builtExpected = await Parser.buildStepikQuestion({
        step: c.step,
        dataset: c.dataset,
        segments: c.segments,
    });
    const expectedAnswerKey = await Parser.answerKey(builtExpected.question, 'blue');

    const mockChrome = {
        runtime: {
            id: 'ext-1',
            getManifest: () => ({ version: '3.5.5' }),
            onMessage: { addListener: () => {}, removeListener: () => {} },
            connect: () => ({
                postMessage: () => {},
                disconnect: () => {},
                onMessage: { addListener: () => {} },
                onDisconnect: { addListener: () => {} },
            }),
        },
        storage: {
            local: {
                get: async () => store,
                remove: async (k) => { storageRemovedKeys.push(k); },
            },
            onChanged: { addListener: (fn) => changeListeners.push(fn), removeListener: () => {} },
        },
    };

    const controller = await Content.start({
        document: doc,
        window: win,
        chrome: mockChrome,
        facade: SettingsFacade,
        busyBaseDelayMs: 5,
        screenshotApi: {
            ...Screenshot,
            createCapturePortClient: (opts) => {
                captureRpcHandlers = opts.rpcHandlers;
                return { connect: () => {}, disconnect: () => {}, captureQuestionViaPort: async () => ({ ok: true }) };
            },
        },
        createUI: (opts) => StickUI.createMoodushStickUI(opts),
        createClient: (clientDeps) => {
            assert.match(clientDeps.cachePartition, /^stepik:rev_\d+$/);
            return {
                send: async (op, payload) => {
                    sentOps.push({ op, payload });
                    if (op === 'query') {
                        return [{
                            ref: payload.items[0].ref,
                            status: 'hit',
                            matchSource: 'exact',
                            matchedQuestionKey: builtExpected.question.questionKey,
                            answers: [{ answerKey: expectedAnswerKey, response: 'blue', verified: 3, incorrect: 0, conflicts: 0 }],
                        }];
                    }
                    if (op === 'attempts') {
                        attemptSendCount += 1;
                        // P2: Return HTTP 200 'busy' on first call, then 'accepted' on retry!
                        return [{
                            ref: payload.items[0].ref,
                            status: attemptSendCount === 1 ? 'busy' : 'accepted',
                        }];
                    }
                    return [{ ref: payload.items[0].ref, status: 'accepted' }];
                },
                dispose: () => {},
            };
        },
    });

    function emitApi(resource, items, method = 'GET', gen = controller.getGeneration()) {
        win.dispatchEvent(new win.MessageEvent('message', {
            source: win,
            origin: 'https://stepik.org',
            data: { type: 'MOODUSH_STEPIK_API_EVENT', v: 1, generation: gen, resource, method, items },
        }));
    }

    // Stale generation event MUST be ignored (P0-1)
    emitApi('units', [Fixtures.metadata.unit], 'GET', 999);
    assert.equal(controller.getStore().units.size, 0, 'stale generation MAIN event rejected');

    const waitUntil = async (pred, timeoutMs = 2500) => {
        const deadline = Date.now() + timeoutMs;
        while (!pred() && Date.now() < deadline) {
            await new Promise((r) => setTimeout(r, 20));
        }
    };

    // Feed valid events on gen 0 -> first mount MUST NOT bump consentGeneration (P1-A)!
    const genBeforeFirstMount = controller.getGeneration();
    emitApi('units', [Fixtures.metadata.unit]);
    emitApi('sections', [Fixtures.metadata.section]);
    emitApi('lessons', [Fixtures.metadata.lesson]);
    emitApi('steps', [c.step]);
    emitApi('attempts', [{ id: 5001, step: 18269, status: 'active', dataset: c.dataset }]);
    await waitUntil(() => Boolean(controller.getActiveRun()) && sentOps.some((x) => x.op === 'query'));

    assert.ok(controller.getActiveRun());
    assert.equal(controller.getGeneration(), genBeforeFirstMount, 'first UI mount on same route/consent MUST NOT bump consentGeneration (P1-A)');
    assert.equal(sentOps.filter((x) => x.op === 'query').length, 1);

    const originalRun = controller.getActiveRun();
    doc.body.dispatchEvent(new win.KeyboardEvent('keydown', { bubbles: true, altKey: true, code: 'KeyS' }));
    assert.ok(originalRun.ui.isHidden());
    const themed = structuredClone(store[SettingsFacade.STORAGE_KEY]);
    themed.ui = { ...themed.ui, theme: 'dark', lastTab: 'moodle' };
    store[SettingsFacade.STORAGE_KEY] = themed;
    changeListeners.forEach(fn => fn({ [SettingsFacade.STORAGE_KEY]: { newValue: themed } }, 'local'));
    await new Promise(resolve => setTimeout(resolve, 80));
    assert.equal(controller.getActiveRun(), originalRun);
    assert.ok(originalRun.ui.isHidden());
    assert.equal(sentOps.filter(x => x.op === 'query').length, 1);
    doc.body.dispatchEvent(new win.KeyboardEvent('keydown', { bubbles: true, altKey: true, code: 'KeyS' }));

    // P2 + P1-A: Trigger submission immediately on SAME generation (without re-sending steps/attempts!) -> HTTP 200 'busy' retries and settles!
    emitApi('submissions', [{ id: 801, attempt: 5001, status: 'correct', score: 1, time: '2026-12-19T12:00:00Z', reply: c.reply }], 'POST', genBeforeFirstMount);
    await waitUntil(() => sentOps.filter((x) => x.op === 'attempts').length >= 2);
    const attemptOps = sentOps.filter((x) => x.op === 'attempts');
    assert.equal(attemptOps.length, 2, 'HTTP 200 busy retried once');
    assert.deepEqual(attemptOps[0].payload, attemptOps[1].payload, 'busy retry kept unchanged payload');

    // P1-5: Safe crop strictly uses Prompt P ∪ Controls C (NOT .attempt-wrapper), checks full-fit & overlays!
    const roots = Parser.findStepRoots(doc);
    roots.promptEl.getBoundingClientRect = () => ({ left: 40, top: 80, width: 600, height: 60, right: 640, bottom: 140 });
    roots.controlsEl.getBoundingClientRect = () => ({ left: 40, top: 150, width: 600, height: 180, right: 640, bottom: 330 });
    roots.attemptEl.getBoundingClientRect = () => ({ left: 40, top: 150, width: 600, height: 900, right: 640, bottom: 1050 }); // huge attempt wrapper with comments
    Object.defineProperty(win, 'innerWidth', { value: 1280, configurable: true });
    Object.defineProperty(win, 'innerHeight', { value: 800, configurable: true });
    const prepOk = await captureRpcHandlers.PREPARE_LOCAL_TARGET({ questionRef: { id: 'step_18269', questionKey: builtExpected.question.questionKey } });
    assert.equal(prepOk.ok, true);
    assert.equal(prepOk.rect.height, 250, 'crop height is P ∪ C (250px), NOT attempt-wrapper (900px)');

    // Target taller than viewport MUST fail closed (no 3.5x allowance!)
    roots.controlsEl.getBoundingClientRect = () => ({ left: 40, top: 150, width: 600, height: 900, right: 640, bottom: 1050 });
    const prepTooTall = await captureRpcHandlers.PREPARE_LOCAL_TARGET({ questionRef: { id: 'step_18269', questionKey: builtExpected.question.questionKey } });
    assert.equal(prepTooTall.ok, false);
    assert.equal(prepTooTall.reason, 'target_too_tall');

    // P1-E: Off-center opaque fixed dialog (200x80 inside 600x250 away from 5 sample points) AND central dialog INSIDE rootEl MUST BOTH fail closed!
    roots.controlsEl.getBoundingClientRect = () => ({ left: 40, top: 150, width: 600, height: 180, right: 640, bottom: 330 });
    const offCenterModal = doc.createElement('div');
    offCenterModal.setAttribute('role', 'dialog');
    offCenterModal.style.position = 'fixed';
    offCenterModal.getBoundingClientRect = () => ({ left: 100, top: 170, width: 200, height: 80, right: 300, bottom: 250 });
    doc.body.appendChild(offCenterModal);
    doc.elementFromPoint = () => roots.promptEl; // even if elementFromPoint misses it, geometric scan catches it!
    const prepOffCenter = await captureRpcHandlers.PREPARE_LOCAL_TARGET({ questionRef: { id: 'step_18269', questionKey: builtExpected.question.questionKey } });
    assert.equal(prepOffCenter.ok, false, 'off-center 200x80 fixed dialog MUST fail closed');
    assert.equal(prepOffCenter.reason, 'overlay_obscured');
    offCenterModal.remove();

    const innerDialog = doc.createElement('div');
    innerDialog.setAttribute('role', 'dialog');
    innerDialog.style.position = 'fixed';
    innerDialog.getBoundingClientRect = () => ({ left: 240, top: 160, width: 200, height: 90, right: 440, bottom: 250 });
    roots.rootEl.appendChild(innerDialog); // nested INSIDE quiz rootEl!
    const prepInnerDialog = await captureRpcHandlers.PREPARE_LOCAL_TARGET({ questionRef: { id: 'step_18269', questionKey: builtExpected.question.questionKey } });
    assert.equal(prepInnerDialog.ok, false, 'dialog nested INSIDE rootEl MUST fail closed');
    assert.equal(prepInnerDialog.reason, 'overlay_obscured');
    innerDialog.remove();

    // P1-C: With screenshotButtonEnabled=false, losing unique active attempt (completed OR 2nd active WITHOUT dataset) tears down Apply & ALL UI hosts!
    const noCamSettings = JSON.parse(JSON.stringify(store[SettingsFacade.STORAGE_KEY]));
    noCamSettings.stepik.screenshotButtonEnabled = false;
    store[SettingsFacade.STORAGE_KEY] = noCamSettings;
    changeListeners.forEach((fn) => fn({ [SettingsFacade.STORAGE_KEY]: { newValue: noCamSettings } }, 'local'));
    await new Promise((r) => setTimeout(r, 150));
    assert.ok(controller.getActiveRun(), 'run still active after disabling only screenshot button');
    // First test 2nd active attempt WITHOUT dataset (statusOnly: true) -> immediate teardown!
    emitApi('attempts', [{ id: 5002, step: 18269, status: 'active', dataset: null, statusOnly: true }], 'GET');
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(controller.getActiveRun(), null, '2nd dataset-less active attempt tore down active run when camera is off (P1-C)');
    assert.equal(doc.querySelectorAll(hostSelector(doc)).length, 0, '0 UI hosts left after 2nd dataset-less active attempt');
    // Complete 5002 so 5001 becomes unique active again, then complete 5001 -> teardown again!
    emitApi('attempts', [{ id: 5002, step: 18269, status: 'completed', dataset: null, statusOnly: true }], 'GET');
    await new Promise((r) => setTimeout(r, 150));
    assert.ok(controller.getActiveRun(), 'run restored once 5002 completed and 5001 is uniquely active again');
    const pending = { id: 802, attempt: 5001, status: 'evaluation', reply: c.reply };
    emitApi('submissions', [pending], 'POST');
    emitApi('attempts', [{ id: 5001, step: 18269, status: 'completed', dataset: c.dataset }], 'GET');
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(controller.getActiveRun(), null, 'completed attempt tore down active run when camera is off (P1-C)');
    assert.equal(doc.querySelectorAll(hostSelector(doc)).length, 0, '0 UI hosts left after attempt completed');
    const final = { ...pending, status: 'correct', score: 1, time: '2026-12-19T12:01:00Z', reply: null };
    emitApi('submissions', [final]);
    await waitUntil(() => attemptSendCount === 3);
    assert.equal(attemptSendCount, 3, 'bound GET survives completed and UI teardown');
    emitApi('submissions', [{ ...final, id: 803 }]);
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(attemptSendCount, 3, 'unbound history is ignored');
    // Re-enable screenshot for subsequent tests
    const reCamSettings = JSON.parse(JSON.stringify(noCamSettings));
    reCamSettings.stepik.screenshotButtonEnabled = true;
    store[SettingsFacade.STORAGE_KEY] = reCamSettings;
    changeListeners.forEach((fn) => fn({ [SettingsFacade.STORAGE_KEY]: { newValue: reCamSettings } }, 'local'));
    await new Promise((r) => setTimeout(r, 150));

    // P1-1: Token + connectionRevision change clears cached store & does NOT re-query stale question!
    const prevQueryCount = sentOps.filter((x) => x.op === 'query').length;
    const updatedAcc = JSON.parse(JSON.stringify(store[SettingsFacade.STORAGE_KEY]));
    updatedAcc.meta.connectionRevision = 3;
    updatedAcc.backend.openedu.apiToken = 'TOK-NEW';
    store[SettingsFacade.STORAGE_KEY] = updatedAcc;
    changeListeners.forEach((fn) => fn({ [SettingsFacade.STORAGE_KEY]: { newValue: updatedAcc } }, 'local'));
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(sentOps.filter((x) => x.op === 'query').length, prevQueryCount, 'account change MUST NOT re-query stale question');
    assert.equal(controller.getStore().steps.size, 0, 'account change cleared cached store');
    assert.equal(storageRemovedKeys.length, 0, 'NEVER wipes shared moodush.v3.sent_fingerprints');

    // Losing the unified consent tears down both observation and the local screenshot UI.
    delete store.moodushConsentV1;
    changeListeners.forEach(fn => fn({ moodushConsentV1: { oldValue: { accepted: true } } }, 'local'));
    await new Promise(r => setTimeout(r, 100));
    assert.equal(controller.getActiveRun(), null);

    win.history.pushState({}, '', '/catalog');
    win.dispatchEvent(new win.MessageEvent('message', {
        source: win,
        origin: 'https://stepik.org',
        data: { type: 'MOODUSH_STEPIK_ROUTE_CHANGE', v: 1, generation: controller.getGeneration() },
    }));
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(controller.getActiveRun(), null, 'screenshot-only run unmounted on /catalog');
    assert.equal(doc.querySelectorAll(hostSelector(doc)).length, 0, 'BOTH UI hosts unmounted on /catalog');

    controller.dispose();
    win.close();
});

test('v3.5.0 Stepik UI #5: background_worker.js capture policy verifies post-capture tab, URL, and consent revocation before returning PNG (P1-5)', async () => {
    const workerCode = fs.readFileSync(path.join(REPO, 'js/background_worker.js'), 'utf8');
    const storageData = {
        [SettingsFacade.STORAGE_KEY]: SettingsFacade.normalizeSettings({
            onboarding: { privacyAccepted: true, completed: true, allowTechnicalDataCollection: true },
            platforms: { stepik: { enabled: true } },
            stepik: { screenshotButtonEnabled: true },
        }),
    };
    const connectListeners = [];
    let currentTabUrl = 'https://stepik.org/lesson/9171/step/2?unit=1716';
    let onCaptureVisibleTab = null;

    const sandbox = {
        self: {},
        globalThis: {},
        console,
        setTimeout,
        clearTimeout,
        URL,
        atob: (s) => Buffer.from(s, 'base64').toString('binary'),
        btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
        Blob,
        Uint8Array,
        createImageBitmap: async () => ({ width: 2400, height: 1600, close() {} }),
        OffscreenCanvas: class {
            getContext() { return { drawImage() {} }; }
            async convertToBlob() { return { arrayBuffer: async () => new Uint8Array([137, 80, 78, 71]).buffer }; }
        },
        importScripts: () => {},
        chrome: {
            runtime: {
                id: 'ext-cap',
                onConnect: { addListener: (fn) => connectListeners.push(fn) },
                onInstalled: { addListener: () => {} },
                onStartup: { addListener: () => {} },
                onMessage: { addListener: () => {} },
                getURL: (p) => 'chrome-extension://ext-cap' + p,
            },
            storage: {
                local: {
                    get: (keys, cb) => {
                        const out = {};
                        for (const k of [].concat(keys)) out[k] = storageData[k];
                        cb(out);
                    },
                    set: (_o, cb) => cb?.(),
                },
            },
            tabs: {
                get: (id, cb) => cb({ id, active: true, windowId: 9, url: currentTabUrl }),
                captureVisibleTab: (_w, _o, cb) => {
                    if (typeof onCaptureVisibleTab === 'function') onCaptureVisibleTab();
                    cb('data:image/png;base64,iVBORw0KGgo=');
                },
                onRemoved: { addListener: () => {} },
            },
        },
        addEventListener: () => {},
    };
    sandbox.self = sandbox;
    sandbox.globalThis = sandbox;
    vm.runInNewContext(workerCode, sandbox);

    const msgListeners = [];
    const received = [];
    const port = {
        name: 'moodush.capture.v1',
        sender: { id: 'ext-cap', tab: { id: 33, windowId: 9 }, frameId: 0 },
        onMessage: { addListener: (fn) => msgListeners.push(fn) },
        onDisconnect: { addListener: () => {} },
        postMessage: (m) => {
            received.push(m);
            if (m.type === 'CAPTURE_RPC' && m.action === 'HIDE_UI') {
                msgListeners.forEach((fn) => fn({ type: 'CAPTURE_RPC_REPLY', callId: m.callId, result: { ok: true } }));
            } else if (m.type === 'CAPTURE_RPC' && m.action === 'PREPARE_LOCAL_TARGET') {
                msgListeners.forEach((fn) => fn({
                    type: 'CAPTURE_RPC_REPLY',
                    callId: m.callId,
                    result: { ok: true, rect: { left: 10, top: 80, width: 500, height: 220 }, viewport: { width: 1200, height: 800 }, dpr: 2, stickyTop: 50 },
                }));
            }
        },
        disconnect: () => {},
    };
    connectListeners.forEach((fn) => fn(port));
    msgListeners.forEach((fn) => fn({ type: 'CAPTURE_REGISTER', frameSyncId: 'stepik-top', platform: 'stepik' }));

    async function requestCap(reqId) {
        msgListeners.forEach((fn) => fn({ type: 'CAPTURE_QUESTION', requestId: reqId, platform: 'stepik', target: { mode: 'local' } }));
        for (let i = 0; i < 40; i += 1) {
            const m = received.find((x) => x.type === 'CAPTURE_QUESTION_RESULT' && x.requestId === reqId);
            if (m) return m.result;
            await new Promise((r) => setTimeout(r, 5));
        }
        throw new Error('timeout');
    }

    const profile = storageData[SettingsFacade.STORAGE_KEY];
    delete profile.platforms.stepik;
    assert.equal(await sandbox.isScreenshotOptedInForPlatform('stepik'), true);
    profile.platforms.stepik = { enabled: false };
    assert.equal(await sandbox.isScreenshotOptedInForPlatform('stepik'), false);
    profile.platforms.stepik.enabled = true;

    // 1. P1-5: URL changes DURING captureVisibleTab -> frame discarded before clipboard!
    onCaptureVisibleTab = () => { currentTabUrl = 'https://stepik.org/lesson/9171/step/3?unit=1716'; };
    const rUrl = await requestCap('post-url-chg');
    assert.equal(rUrl.ok, false);
    assert.equal(rUrl.reason, 'url_changed');
    assert.equal(rUrl.croppedDataUrl, undefined);

    // 2. P1-5: Consent revoked DURING captureVisibleTab -> frame discarded before clipboard!
    currentTabUrl = 'https://stepik.org/lesson/9171/step/2?unit=1716';
    onCaptureVisibleTab = () => { storageData[SettingsFacade.STORAGE_KEY].stepik.screenshotButtonEnabled = false; };
    const rRevoke = await requestCap('post-consent-revoke');
    assert.equal(rRevoke.ok, false);
    assert.equal(rRevoke.reason, 'opt_in_revoked');
    assert.equal(rRevoke.croppedDataUrl, undefined);
    assert.ok(received.some((m) => m.type === 'CAPTURE_RESTORE_UI'));
});

test('P2-2 Stepik suppresses an anchored blocked answer before sending normal attempts', async t => {
    const runtime = require('../js/core/lms_runtime');
    const c = Fixtures.cases.string_18256;
    const { window } = buildStepikDom('string', c.segments[0], c.dataset);
    const doc = window.document;
    const raw = {
        onboarding: { privacyAccepted: true, allowTechnicalDataCollection: true },
        backend: { openedu: { apiToken: 'fixture' } },
    };
    const sent = [];
    const ctrl = await Content.start({
        document: doc, window, chrome: { storage: { local: { get: async () => ({ moodushConsentV1: { accepted: true }, paramExtPlatformSettingsV2: { ...raw, platforms: { stepik: { enabled: true } } } }) } } },
        createClient: () => ({ send: async (op, payload) => {
            sent.push([op, payload.items[0].selected]);
            return [{ status: 'accepted' }];
        }, dispose() {} }),
    });
    t.after(() => { ctrl.dispose(); window.close(); });
    const store = ctrl.getStore();
    for (const name of ['unit', 'section', 'lesson']) store.ingest(name + 's', [Fixtures.metadata[name]]);
    store.ingest('steps', [{ ...Fixtures.cases.choice_single_18269.step, blockName: 'string' }]);
    store.ingest('attempts', [{ id: 501, step: 18269, status: 'active', dataset: c.dataset }]);
    await ctrl.evaluateNow();
    assert.deepEqual(sent, [['query', undefined]]);
    const rules = runtime.resolve({ defaults: { piiRules: { extraBlockPatterns: ['^foo$'] } } }, 'stepik', doc.URL);
    let checked = false;
    runtime.documents.set(doc, { ...rules, blocked(text, stem) {
        if (text === 'foo') checked = true;
        return rules.blocked(text, stem);
    } });
    function submit(id, text) {
        window.dispatchEvent(new window.MessageEvent('message', { source: window, origin: 'https://stepik.org',
            data: { type: 'MOODUSH_STEPIK_API_EVENT', v: 1, generation: ctrl.getGeneration(),
                resource: 'submissions', method: 'POST', items: [{ id, attempt: 501, status: 'correct',
                    score: 1, time: '2026-12-19T12:00:0' + id + 'Z', reply: { text, files: [] } }] } }));
    }
    submit(1, 'foo');
    for (let i = 0; i < 100 && !checked && sent.length === 1; i++) await new Promise(r => setTimeout(r, 10));
    assert.ok(checked);
    assert.equal(sent.length, 1);
    submit(2, 'foobar');
    for (let i = 0; i < 100 && sent.length === 1; i++) await new Promise(r => setTimeout(r, 10));
    assert.deepEqual(sent.slice(1), [['attempts', 'foobar']]);
});
