const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const { EventEmitter } = require('node:events');
const { JSDOM } = require('jsdom');
const manifest = require('../manifest.json');

function source(name) {
    return fs.readFileSync(require.resolve('../js/' + name + '.js'), 'utf8');
}

function legacyWidgets(window) {
    // Capture the shipped module factories before their quiz entrypoint starts.
    function factories(name) {
        window.webpackChunkmoodush_extension = [];
        const code = source(name);
        const entry = /;var [os]=([ni])\.O\(void 0,\[223\]/;
        assert.match(code, entry);
        window.eval(code.replace(entry, ';self.quizModules=$1.m$&'));
        return window.quizModules;
    }
    const attempt = factories('quiz_attempt');
    const board = factories('quiz_board');
    window.webpackChunkmoodush_extension = [];
    window.eval(source('commons'));
    const [, commons] = window.webpackChunkmoodush_extension[0];
    const modules = { ...commons, 9766: attempt[9766], 1530: board[1530], 3204: board[3204] };
    const loaded = new Map([
        [3118, { defaultLogger: { child: () => ({}) } }],
        [2946, {}],
        [6815, { i18n: { getMessage: () => 'Quiz notice' } }],
        [7007, EventEmitter],
        [1451, class {}]
    ]);
    function load(id) {
        if (loaded.has(id)) return loaded.get(id);
        const module = { id, exports: {} };
        modules[id](module, module.exports, load);
        loaded.set(id, module.exports);
        return module.exports;
    }
    load.j = 726;
    load.r = exports => Object.defineProperty(exports, '__esModule', { value: true });
    load.d = (exports, definitions) => {
        for (const [name, get] of Object.entries(definitions)) Object.defineProperty(exports, name, { get });
    };
    load.n = mod => () => mod.__esModule ? mod.default : mod;
    return {
        ...load(1420),
        ...load(9766),
        ...load(1530),
        LegacyModal: load(3897).default
    };
}

function assertLightDomClean(document) {
    assert.equal(document.querySelector('style, link[rel=stylesheet], .moodush-cm, .eggy'), null);
    for (const element of document.querySelectorAll('*')) {
        for (const attr of element.attributes) assert.doesNotMatch(attr.name, /^data-(moodush|syncshare)/i);
        assert.doesNotMatch(element.id + ' ' + element.className, /moodush|syncshare/i);
    }
}

test('legacy menu and toast mount in a closed fallback beside a body with its own closed shadow', async t => {
    const { window } = new JSDOM('<!doctype html><body><main>Quiz</main></body>', { runScripts: 'outside-only' });
    t.after(() => window.close());
    const { document } = window;
    const pageShadow = document.body.attachShadow({ mode: 'closed' });
    pageShadow.append(document.createElement('slot'));
    const { getGlobalShadowRoot, ContextMenu, Toast, LegacyModal } = legacyWidgets(window);
    const shadow = getGlobalShadowRoot();
    assert.ok(shadow instanceof window.ShadowRoot);
    assert.equal(shadow, getGlobalShadowRoot());
    assert.equal(shadow.mode, 'closed');
    assert.equal(shadow.host.shadowRoot, null);
    assert.equal(shadow.host.parentNode, document.documentElement);
    assert.deepEqual([...document.body.children].map(node => node.tagName), ['MAIN']);
    assert.equal(pageShadow.firstElementChild.tagName, 'SLOT');

    let invoked = false;
    const menu = new ContextMenu([{ label: 'Option', action: () => { invoked = true; } }]);
    menu.show(20, 30);
    assert.equal(shadow.querySelector('.moodush-cm .item-label').textContent, 'Option');
    shadow.querySelector('.moodush-cm .menu-item').click();
    assert.ok(invoked);

    await Toast.show({ message: 'Quiz message', progressBar: false });
    assert.equal(shadow.querySelector('.eggy .message').textContent, 'Quiz message');
    assert.match(shadow.querySelectorAll('style')[1].textContent, /\.moodush-cm/);

    const modal = new LegacyModal({ title: 'Quiz notice', content: 'Quiz status', transition: 0, backdropTransition: 0 });
    modal.show();
    assert.equal(shadow.querySelector('.modal-title').textContent, 'Quiz notice');
    assert.ok(shadow.querySelector('.modal-backdrop'));
    assert.equal(document.querySelector('.modal, .modal-backdrop'), null);
    assert.equal(document.body.classList.contains('modal-open'), false);
    await new Promise(resolve => window.setTimeout(resolve, 0));
    modal.hide();
    await new Promise(resolve => window.setTimeout(resolve, 0));
    assertLightDomClean(document);
});

test('LMS content scripts do not install global styles and stick hosts use per-page identifiers', t => {
    assert.ok(manifest.content_scripts.every(entry => !entry.css?.length));
    const hostAttributes = [];
    for (let i = 0; i < 2; i++) {
        const { window } = new JSDOM('<!doctype html><body><p>Question</p></body>', { runScripts: 'outside-only', url: 'http://lms.example' });
        t.after(() => window.close());
        window.eval(source('ui/moodush_stick_ui'));
        const ui = window.MoodushStickUI.createMoodushStickUI({ document: window.document });
        t.after(() => ui.destroy());
        const inline = ui.mountInlineTrigger(window.document.querySelector('p'), 'question');
        assert.equal(ui.getRootHost().shadowRoot, null);
        assert.equal(inline.host.shadowRoot, null);
        assert.equal(inline.host.hasAttribute('data-question-id'), false);
        assert.equal(ui.getShadowRoot().querySelector('style').getRootNode(), ui.getShadowRoot());
        hostAttributes.push(window.MoodushStickUI.HOST_ATTRIBUTE);
        assertLightDomClean(window.document);
    }
    assert.notEqual(...hostAttributes);
});

test('queued legacy modals hold the scroll lock until the last modal closes', async t => {
    const { window } = new JSDOM('<!doctype html><body style="overflow: auto !important; padding-right: 12px"></body>', {
        runScripts: 'outside-only'
    });
    t.after(() => window.close());
    const { getGlobalShadowRoot, LegacyModal } = legacyWidgets(window);
    const { style } = window.document.body;
    const options = { title: 'Notice', transition: 0, backdropTransition: 0 };
    const first = new LegacyModal(options);
    const second = new LegacyModal(options);
    first._scrollbarWidth = second._scrollbarWidth = 15;
    const shown = modal => new Promise(resolve => modal.once('shown', resolve));
    const hidden = modal => new Promise(resolve => modal.once('hidden', resolve));

    first.once('dismiss', () => second.show());
    const firstShown = shown(first);
    first.show();
    await firstShown;
    assert.equal(style.overflow, 'hidden');
    assert.equal(style.paddingRight, '27px');

    const secondShown = shown(second);
    getGlobalShadowRoot().querySelector('.modal .close').click();
    await secondShown;
    assert.equal(style.overflow, 'hidden');
    assert.equal(style.paddingRight, '27px');

    const secondHidden = hidden(second);
    getGlobalShadowRoot().querySelector('.modal .close').click();
    await secondHidden;
    assert.equal(style.overflow, 'auto');
    assert.equal(style.getPropertyPriority('overflow'), 'important');
    assert.equal(style.paddingRight, '12px');
});

test('dragging from modal content to the backdrop leaves the modal open without throwing', async t => {
    const { window } = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only' });
    t.after(() => window.close());
    const errors = [];
    window.addEventListener('error', event => {
        errors.push(event.error);
        event.preventDefault();
    });
    const { getGlobalShadowRoot, LegacyModal } = legacyWidgets(window);
    const modal = new LegacyModal({ title: 'Notice', transition: 0, backdropTransition: 0 });
    const shown = new Promise(resolve => modal.once('shown', resolve));
    modal.show();
    await shown;
    const overlay = getGlobalShadowRoot().querySelector('.modal');
    overlay.querySelector('.modal-content').dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
    overlay.click();
    assert.deepEqual(errors, []);
    assert.ok(overlay.isConnected);
    assert.ok(overlay.classList.contains('show'));

    const hidden = new Promise(resolve => modal.once('hidden', resolve));
    overlay.click();
    await hidden;
    assert.equal(overlay.isConnected, false);
});

test('legacy context menus remount and restore their styles after the fallback host is removed', t => {
    const { window } = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only' });
    t.after(() => window.close());
    window.document.body.attachShadow({ mode: 'closed' });
    const { getGlobalShadowRoot, ContextMenu } = legacyWidgets(window);
    const menu = new ContextMenu([{ label: 'Option' }]);
    const oldShadow = getGlobalShadowRoot();
    oldShadow.host.remove();

    menu.show(20, 30);
    const newShadow = getGlobalShadowRoot();
    assert.notEqual(newShadow, oldShadow);
    assert.equal(newShadow.querySelector('.moodush-cm'), menu.menu);
    assert.equal(menu.menu.hidden, false);
    new ContextMenu([{ label: 'Second option' }]);
    assert.equal([...newShadow.querySelectorAll('style')].filter(style => style.textContent.includes('.moodush-cm')).length, 1);
});

test('OpenEdu debug overlay marks media and controls and restores their existing styles', t => {
    const { window } = new JSDOM(`<!doctype html><body>
        <div class="problem" title="Original title">
            <img style="outline: 1px solid red"><svg></svg>
            <label for="answer">Answer</label><input id="answer" type="radio">
        </div></body>`, { runScripts: 'outside-only' });
    t.after(() => window.close());
    window.eval(source('openedu_debug_overlay'));
    const overlay = window.ParamExtOpeneduDebugOverlay;
    const root = window.document.querySelector('.problem');
    const [image, svg, label, input] = root.children;
    overlay.render([{ root, prompt: 'Question', options: [{ inputId: 'answer', correct: true }] }], true);
    assert.match(image.style.outline, /^2px solid/);
    assert.match(svg.style.outline, /^2px solid/);
    assert.match(label.style.outline, /^2px solid/);
    assert.match(input.style.outline, /^3px solid/);
    overlay.render([], false);
    assert.equal(image.style.outline, '1px solid red');
    assert.equal(svg.style.outline, '');
    assert.equal(input.style.outline, '');
    assert.equal(root.title, 'Original title');
    assertLightDomClean(window.document);
});

test('hiding OpenEdu wands immediately restores all highlighted question outlines', t => {
    const { window } = new JSDOM(`<!doctype html><body>
        <div style="outline: 1px solid red !important; outline-offset: 3px"></div><div></div>
        </body>`, { runScripts: 'outside-only', url: 'https://courses.openedu.ru/' });
    t.after(() => window.close());
    window.eval(source('platform_settings'));
    window.eval(source('openedu_content').replace('    boot();', '    window.uiTest = { highlightQuestionBlock, setWandsHidden };'));
    const [first, second] = window.document.body.children;
    window.uiTest.highlightQuestionBlock(first);
    window.uiTest.highlightQuestionBlock(first);
    window.uiTest.highlightQuestionBlock(second);
    assert.match(first.style.outline, /^2px solid/);
    assert.match(second.style.outline, /^2px solid/);

    window.uiTest.setWandsHidden(true, false);
    assert.equal(first.style.outline, '1px solid red');
    assert.equal(first.style.getPropertyPriority('outline'), 'important');
    assert.equal(first.style.outlineOffset, '3px');
    assert.equal(second.style.outline, '');
    window.uiTest.highlightQuestionBlock(second);
    assert.equal(second.style.outline, '');
});

test('OpenEdu excludes same-origin iframe stick hosts from prompt anchors and screenshot bounds', t => {
    const { window } = new JSDOM('<!doctype html><body><iframe></iframe></body>', {
        runScripts: 'outside-only', url: 'https://courses.openedu.ru/'
    });
    t.after(() => window.close());
    const frame = window.document.querySelector('iframe').contentWindow;
    frame.document.body.innerHTML = '<div class="problem"><p>Question</p></div>';
    window.eval(source('ui/moodush_stick_ui'));
    frame.eval(source('ui/moodush_stick_ui'));
    assert.notEqual(frame.MoodushStickUI.HOST_SELECTOR, window.MoodushStickUI.HOST_SELECTOR);

    window.eval(source('platform_settings'));
    window.eval(source('openedu_content').replace('    boot();',
        '    window.uiTest = { isVisiblePromptAnchorElement, measureSemanticQuestionRect };'));
    const problem = frame.document.querySelector('.problem');
    const prompt = problem.querySelector('p');
    const stick = frame.MoodushStickUI.createMoodushStickUI({ document: frame.document });
    t.after(() => stick.destroy());
    const { host } = stick.mountInlineTrigger(problem, 'question');
    const questionRect = { left: 10, top: 20, right: 110, bottom: 60, width: 100, height: 40 };
    problem.getBoundingClientRect = prompt.getBoundingClientRect = () => questionRect;
    host.getBoundingClientRect = () => ({ left: 350, top: 450, right: 400, bottom: 500, width: 50, height: 50 });
    assert.equal(window.uiTest.isVisiblePromptAnchorElement(prompt), true);
    assert.equal(window.uiTest.isVisiblePromptAnchorElement(host), false);
    const { rect } = window.uiTest.measureSemanticQuestionRect({ root: problem }, true);
    assert.deepEqual({ ...rect }, { left: 10, top: 20, width: 100, height: 40 });
});
