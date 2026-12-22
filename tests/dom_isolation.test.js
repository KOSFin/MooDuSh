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
