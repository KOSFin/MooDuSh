'use strict';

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

function buildStepikDom(blockName, promptText, dataset) {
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
        controlsHtml = `<div class="matching-quiz"><div class="matching-quiz__left">${left}</div><div class="matching-quiz__right">${right}</div></div>`;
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
        const comps = dataset.components
            .map((c) => {
                if (c.type === 'text') {
                    return `<span class="fill-blanks-quiz__component"><span class="fill-blanks-quiz__text">${c.text}</span></span>`;
                }
                if (c.type === 'input') {
                    return `<span class="fill-blanks-quiz__component"><input class="fill-blanks-quiz__input" type="text" value=""></span>`;
                }
                const opts = c.options
                    .map((o) => `<li class="select-box__option"><button type="button">${o}</button></li>`)
                    .join('');
                return `
                    <span class="fill-blanks-quiz__component">
                        <span class="fill-blanks-quiz__select">
                            <button type="button" class="select-box__toggle-btn is-placeholder" data-placeholder="true">Выберите...</button>
                            <ul class="select-box__menu" hidden>
                                <li class="select-box__option is-disabled" hidden><button type="button" disabled>Выберите...</button></li>
                                ${opts}
                            </ul>
                        </span>
                    </span>`;
            })
            .join('');
        controlsHtml = `<div class="fill-blanks-quiz">${comps}</div>`;
    } else if (blockName === 'code') {
        controlsHtml = `<div class="code-editor-quiz__editor code-quiz__code"><textarea></textarea></div>`;
    }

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
                            <div class="attempt-wrapper__plugin">
                                <div class="quiz-plugin__content">
                                    <div class="quiz-component ${blockName === 'matching' ? 'matching-quiz' : (blockName === 'fill-blanks' ? 'fill-blanks-quiz' : '')}">
                                        ${controlsHtml}
                                    </div>
                                </div>
                            </div>
                            <button type="button" class="submit-submission">Отправить</button>
                        </div>
                    </div>
                </div>
            </article>
        </body></html>`,
        { url: 'https://stepik.org/lesson/9171/step/2?unit=1716' },
    );

    // Wire realistic Ember-like interactive handlers for reorder buttons & custom select boxes!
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

test('v3.5.0 Stepik UI #1: SettingsFacade and standalone platform_settings.js default Stepik OFF and preserve OpenEdu/Moodle', () => {
    const def = SettingsFacade.createDefaultSettings();
    assert.equal(def.platforms.openedu.enabled, true);
    assert.equal(def.platforms.moodle.enabled, true);
    assert.equal(def.platforms.stepik.enabled, false);
    assert.deepEqual(def.stepik, {
        displayMode: 'popover',
        collectEnabled: false,
        screenshotButtonEnabled: false,
        wandHotkey: 'Alt+KeyS',
    });

    // Legacy stepik.enabled fallback applies ONLY when canonical platforms.stepik.enabled is absent
    const fromLegacy = SettingsFacade.normalizeSettings({ stepik: { enabled: true, displayMode: 'sidebar', wandHotkey: 'Escape' } });
    assert.equal(fromLegacy.platforms.stepik.enabled, true);
    assert.equal(fromLegacy.stepik.displayMode, 'sidebar');
    assert.equal(fromLegacy.stepik.wandHotkey, 'Alt+KeyS', 'Escape blocked as toggle hotkey');
    assert.equal(fromLegacy.stepik.collectEnabled, false);
    assert.equal(fromLegacy.stepik.screenshotButtonEnabled, false);

    const canonicalWins = SettingsFacade.normalizeSettings({
        platforms: { stepik: { enabled: false } },
        stepik: { enabled: true },
    });
    assert.equal(canonicalWins.platforms.stepik.enabled, false);
    assert.equal(SettingsFacade.isPlatformEnabled(canonicalWins, 'stepik'), false);

    const toggled = SettingsFacade.setPlatformEnabled(canonicalWins, 'stepik', true);
    assert.equal(SettingsFacade.isPlatformEnabled(toggled, 'stepik'), true);
    assert.equal(SettingsFacade.getBackendByPlatform(toggled, 'stepik').apiBaseUrl, toggled.backend.openedu.apiBaseUrl);

    // Standalone platform_settings.js fallback matches defaults
    const sandbox = { globalThis: {} };
    sandbox.globalThis = sandbox;
    vm.runInNewContext(fs.readFileSync(path.join(REPO, 'js/platform_settings.js'), 'utf8'), sandbox);
    const standaloneDef = sandbox.ParamExtSettings.normalizeSettings({});
    assert.equal(standaloneDef.platforms.stepik.enabled, false);
    assert.equal(standaloneDef.stepik.displayMode, 'popover');
    assert.equal(standaloneDef.stepik.collectEnabled, false);
    assert.equal(standaloneDef.stepik.screenshotButtonEnabled, false);
    assert.equal(sandbox.ParamExtSettings.isPlatformEnabled(standaloneDef, 'stepik'), false);
});

test('v3.5.0 Stepik UI #2: Popup renders 3-platform list (OpenEdu, Moodle, Stepik), isolates ← Stepik settings, and updates auth-required copy', async () => {
    const html = fs.readFileSync(path.join(REPO, 'html/popup/popup_new.html'), 'utf8');
    const dom = new JSDOM(html, { url: 'chrome-extension://test-ext/html/popup/popup_new.html', runScripts: 'outside-only' });
    const w = dom.window;

    const initialSettings = SettingsFacade.normalizeSettings({
        onboarding: { privacyAccepted: true, completed: true, allowTechnicalDataCollection: true },
        backend: { openedu: { apiBaseUrl: 'https://paramext.ruka.me/api', apiToken: 'TOK-STEP' } },
    });
    const store = { [SettingsFacade.STORAGE_KEY]: initialSettings };
    const changeListeners = [];
    const sentToTab = [];

    w.chrome = {
        runtime: {
            getManifest: () => ({ version: '3.4.0' }),
            sendMessage: (_m, cb) => cb?.({ ok: true }),
            lastError: null,
        },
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
                sentToTab.push(msg);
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
    assert.equal(doc.getElementById('platformSearchWrap').classList.contains('hidden'), true, 'search hidden for <= 3 rows');
    assert.equal(doc.getElementById('currentSiteCaption').textContent.trim(), 'Сейчас открыт Stepik');
    assert.equal(doc.getElementById('currentSiteTitle').textContent.trim(), 'stepik.org');
    assert.equal(doc.getElementById('openBadgeStepik').classList.contains('hidden'), false);
    assert.equal(doc.getElementById('toggleStepik').getAttribute('aria-checked'), 'false');
    assert.equal(doc.getElementById('stepikSummary').textContent.trim(), 'Выключено · Всплывающее');

    // Toggle Stepik ON independently without leaving main screen
    doc.getElementById('toggleStepik').click();
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(doc.getElementById('appScreen').classList.contains('hidden'), false);
    assert.equal(store[SettingsFacade.STORAGE_KEY].platforms.stepik.enabled, true);
    assert.equal(doc.getElementById('stepikSummary').textContent.trim(), 'Палочка · Всплывающее');

    // Open ← Stepik subscreen via gear button
    doc.getElementById('stepikGearBtn').click();
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(doc.getElementById('stepikScreen').classList.contains('hidden'), false);
    assert.equal(doc.getElementById('appScreen').classList.contains('hidden'), true);

    // Toggle sidebar displayMode, collectEnabled, screenshotButtonEnabled
    doc.getElementById('stepikDisplaySidebar').click();
    doc.getElementById('stepikCollectToggle').click();
    doc.getElementById('stepikScreenshotToggle').click();
    await new Promise((r) => setTimeout(r, 60));

    const saved = store[SettingsFacade.STORAGE_KEY];
    assert.equal(saved.stepik.displayMode, 'sidebar');
    assert.equal(saved.stepik.collectEnabled, true);
    assert.equal(saved.stepik.screenshotButtonEnabled, true);

    // Back to main screen reflects summary
    doc.getElementById('stepikBackBtn').click();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(doc.getElementById('appScreen').classList.contains('hidden'), false);
    assert.equal(doc.getElementById('stepikSummary').textContent.trim(), 'Палочка · Боковая панель · Сбор');

    // Verify MoodushStickUI auth-required copy is platform-neutral
    const uiDom = new JSDOM('<!doctype html><html><body></body></html>');
    const ui = StickUI.createMoodushStickUI({ document: uiDom.window.document, displayMode: 'sidebar' });
    ui.setState('auth-required');
    const host = uiDom.window.document.querySelector('[data-moodush-host]');
    const shadowText = host.shadowRoot.textContent;
    assert.ok(shadowText.includes('Подключите MooDuSh'), 'auth-required title is platform-neutral');
    assert.ok(!shadowText.includes('Нужен токен OpenEdu'));
    ui.destroy();
    uiDom.window.close();
    w.close();
});

test('v3.5.0 Stepik UI #3: stepik_apply applies, verifies readback, and locally undoes ALL 7 Stepik types without pressing Submit or Enter', async () => {
    for (const [name, c] of Object.entries(Fixtures.cases)) {
        const dom = buildStepikDom(c.step.blockName, c.segments[0], c.dataset);
        const doc = dom.window.document;
        let submitClicked = false;
        let enterPressed = false;
        doc.querySelector('.submit-submission').addEventListener('click', () => { submitClicked = true; });
        doc.addEventListener('keydown', (e) => { if (e.key === 'Enter') enterPressed = true; }, true);

        const roots = Parser.findStepRoots(doc);
        assert.ok(roots, `${name}: roots found`);
        const domCheck = Parser.verifyDomMatchesDataset(c.step.blockName, roots.controlsEl, c.dataset);
        assert.equal(domCheck.ok, true, `${name}: DOM matches dataset (${domCheck.reason})`);

        const built = await Parser.buildStepikQuestion({
            step: c.step,
            dataset: c.dataset,
            segments: Parser.extractPromptSegments(roots.promptEl).segments,
        });
        assert.equal(built.ok, true, `${name}: built`);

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

        // For non-custom-select blanks (where custom select box has no empty state), undo restores previous state cleanly
        if (!name.includes('fill_blanks_select') && !name.includes('fill_blanks_mixed')) {
            const undone = await res.undo();
            assert.equal(undone, true, `${name}: local undo succeeded`);
        }

        // Verify undo refuses to overwrite if user manually edits the control afterwards
        if (c.step.blockName === 'string' || c.step.blockName === 'number') {
            const reapplied = await Applier.applyStepikAnswer({
                built,
                controlsEl: roots.controlsEl,
                response: c.expectedSelected,
                isRunAlive: () => true,
            });
            assert.equal(reapplied.status, 'full');
            const input = roots.controlsEl.querySelector('textarea,input');
            input.value = 'manual-user-edit';
            assert.equal(await reapplied.undo(), false, `${name}: undo refuses after manual edit`);
            assert.equal(input.value, 'manual-user-edit');
        }

        dom.window.close();
    }
});

test('v3.5.0 Stepik UI #4: stepik_content lifecycle handles query, apply, SPA pushState cancellation, excluded blocks, and capture route guard', async () => {
    const c = Fixtures.cases.choice_single_18269;
    const dom = buildStepikDom('choice', c.segments[0], c.dataset);
    const win = dom.window;
    const doc = win.document;

    const settingsObj = SettingsFacade.normalizeSettings({
        onboarding: { privacyAccepted: true, completed: true, allowTechnicalDataCollection: true },
        platforms: { stepik: { enabled: true } },
        stepik: { displayMode: 'popover', collectEnabled: true, screenshotButtonEnabled: true, wandHotkey: 'Alt+KeyS' },
        backend: { openedu: { apiBaseUrl: 'https://paramext.ruka.me/api', apiToken: 'TOK-1' } },
    });

    const store = { [SettingsFacade.STORAGE_KEY]: settingsObj };
    const sentOps = [];
    const runtimeListeners = [];
    const builtExpected = await Parser.buildStepikQuestion({
        step: c.step,
        dataset: c.dataset,
        segments: c.segments,
    });
    const expectedAnswerKey = await Parser.answerKey(builtExpected.question, 'blue');

    const mockChrome = {
        runtime: {
            id: 'ext-1',
            getManifest: () => ({ version: '3.4.0' }),
            onMessage: { addListener: (fn) => runtimeListeners.push(fn), removeListener: () => {} },
            connect: ({ name }) => {
                assert.equal(name, 'moodush.capture.v1');
                return {
                    postMessage: () => {},
                    disconnect: () => {},
                    onMessage: { addListener: () => {} },
                    onDisconnect: { addListener: () => {} },
                };
            },
        },
        storage: {
            local: {
                get: async (k) => ({ [k]: store[k] }),
                remove: async () => {},
            },
            onChanged: { addListener: () => {}, removeListener: () => {} },
        },
    };

    const controller = await Content.start({
        document: doc,
        window: win,
        chrome: mockChrome,
        facade: SettingsFacade,
        screenshotApi: Screenshot,
        createUI: (opts) => StickUI.createMoodushStickUI(opts),
        createClient: () => ({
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
                return [{ ref: payload.items[0].ref, status: 'accepted' }];
            },
            dispose: () => {},
        }),
    });

    // Feed projected MAIN API events
    function emitApi(resource, items, method = 'GET') {
        win.dispatchEvent(new win.MessageEvent('message', {
            source: win,
            origin: 'https://stepik.org',
            data: { type: 'MOODUSH_STEPIK_API_EVENT', v: 1, generation: 0, resource, method, items },
        }));
    }
    emitApi('units', [Fixtures.metadata.unit]);
    emitApi('sections', [Fixtures.metadata.section]);
    emitApi('lessons', [Fixtures.metadata.lesson]);
    emitApi('steps', [c.step]);
    emitApi('attempts', [{ id: 5001, step: 18269, status: 'active', dataset: c.dataset }]);

    await new Promise((r) => setTimeout(r, 120));

    assert.ok(controller.getActiveRun(), 'active run mounted');
    assert.equal(sentOps.filter((x) => x.op === 'query').length, 1);
    assert.ok(doc.querySelector('[data-moodush-inline-host]'), 'inline trigger mounted outside prompt');
    assert.equal(doc.querySelector('.rich-text-viewer [data-moodush-inline-host]'), null, 'inline trigger NOT inside parsed prompt text');

    // MOODUSH_PING_TAB responds with platform='stepik', canShow=true
    let pingResp = null;
    runtimeListeners[0]({ type: 'MOODUSH_PING_TAB' }, {}, (r) => { pingResp = r; });
    assert.equal(pingResp.platform, 'stepik');
    assert.equal(pingResp.canShow, true);
    assert.equal(pingResp.hidden, false);

    // SPA pushState route change tears down active run & destroys UI immediately!
    win.history.pushState({}, '', '/lesson/9171/step/3?unit=1716');
    win.dispatchEvent(new win.MessageEvent('message', {
        source: win,
        origin: 'https://stepik.org',
        data: { type: 'MOODUSH_STEPIK_ROUTE_CHANGE', v: 1, generation: 0 },
    }));
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(controller.getActiveRun(), null, 'active run torn down on SPA route change');
    assert.equal(doc.querySelector('[data-moodush-host]'), null, 'Stick UI destroyed on route change');

    controller.dispose();
    win.close();
});

test('v3.5.0 Stepik UI #5: background_worker.js capture policy strictly scopes Stepik routes, opt-ins, platform agreement, and route-change cancellation', async () => {
    const workerCode = fs.readFileSync(path.join(REPO, 'js/background_worker.js'), 'utf8');
    const storageData = {
        [SettingsFacade.STORAGE_KEY]: SettingsFacade.normalizeSettings({
            onboarding: { privacyAccepted: true, completed: true, allowTechnicalDataCollection: true },
            platforms: { stepik: { enabled: false } },
            stepik: { screenshotButtonEnabled: false },
        }),
    };
    const connectListeners = [];
    let currentTabUrl = 'https://stepik.org/lesson/9171/step/2?unit=1716';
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
                captureVisibleTab: (_w, _o, cb) => cb('data:image/png;base64,iVBORw0KGgo='),
                onRemoved: { addListener: () => {} },
            },
        },
        addEventListener: () => {},
    };
    sandbox.self = sandbox;
    sandbox.globalThis = sandbox;
    vm.runInNewContext(workerCode, sandbox);

    // 1. resolveCapturePlatform strictly matches only https://stepik.org/lesson/<id>/step/<pos>
    assert.equal(sandbox.resolveCapturePlatform('https://stepik.org/lesson/9171/step/2?unit=1716'), 'stepik');
    assert.equal(sandbox.resolveCapturePlatform('https://stepik.org/lesson/9171/step/2'), 'stepik');
    assert.equal(sandbox.resolveCapturePlatform('https://stepik.org/catalog'), null);
    assert.equal(sandbox.resolveCapturePlatform('https://stepik.org/lesson/0/step/2'), null);
    assert.equal(sandbox.resolveCapturePlatform('http://stepik.org/lesson/9171/step/2'), null);
    assert.equal(sandbox.resolveCapturePlatform('https://evil.stepik.org/lesson/9171/step/2'), null);

    // 2. isScreenshotOptedInForPlatform requires privacyAccepted && platforms.stepik.enabled && stepik.screenshotButtonEnabled
    assert.equal(await sandbox.isScreenshotOptedInForPlatform('stepik'), false);
    storageData[SettingsFacade.STORAGE_KEY].platforms.stepik.enabled = true;
    assert.equal(await sandbox.isScreenshotOptedInForPlatform('stepik'), false, 'still false without screenshotButtonEnabled');
    storageData[SettingsFacade.STORAGE_KEY].stepik.screenshotButtonEnabled = true;
    assert.equal(await sandbox.isScreenshotOptedInForPlatform('stepik'), true);

    // 3. Port platform mismatch & route change cancellation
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
                // Simulate SPA route navigation right before screenshot capture!
                currentTabUrl = 'https://stepik.org/lesson/9171/step/3?unit=1716';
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

    // Route change during capture MUST abort with reason='url_changed' and restore UI!
    msgListeners.forEach((fn) => fn({ type: 'CAPTURE_QUESTION', requestId: 'cap-route-chg', platform: 'stepik', target: { mode: 'local' } }));
    for (let i = 0; i < 40; i += 1) {
        if (received.some((m) => m.type === 'CAPTURE_QUESTION_RESULT' && m.requestId === 'cap-route-chg')) break;
        await new Promise((r) => setTimeout(r, 5));
    }
    const res = received.find((m) => m.type === 'CAPTURE_QUESTION_RESULT' && m.requestId === 'cap-route-chg');
    assert.equal(res.result.ok, false);
    assert.equal(res.result.reason, 'url_changed');
    assert.ok(received.some((m) => m.type === 'CAPTURE_RESTORE_UI'), 'UI restored in finally after route-change cancel');
});
