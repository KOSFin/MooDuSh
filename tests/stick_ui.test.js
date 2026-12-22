const { uiFor } = require('./stick_ui_dom_helpers.js');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const MoodushStickUI = require('../js/ui/moodush_stick_ui.js');
const {
    createMoodushStickUI,
    computePopoverPosition,
    getRegistry,
    STATES,
    ANSWER_SOURCES,
    DEFAULT_SHADOW_CSS
} = MoodushStickUI;

function createDomEnv(options = {}) {
    const html = options.html || `<!doctype html>
        <html lang="ru">
        <head>
            <style>
                button { display: none !important; color: red !important; }
                aside { width: 10px !important; }
                .hidden { display: block !important; }
                .active { background: yellow !important; }
            </style>
        </head>
        <body>
            <main id="lms-page">
                <div class="q-block" id="q1-anchor" style="overflow: hidden;">Вопрос 1</div>
                <div class="q-block" id="q2-anchor" style="overflow: hidden;">Вопрос 2</div>
            </main>
        </body>
        </html>`;
    const dom = new JSDOM(html, {
        url: 'https://courses.openedu.ru/course/test',
        pretendToBeVisual: true
    });
    const { window } = dom;
    Object.defineProperty(window, 'innerWidth', { value: options.width || 1280, configurable: true, writable: true });
    Object.defineProperty(window, 'innerHeight', { value: options.height || 720, configurable: true, writable: true });

    const prefersDark = Boolean(options.prefersDark);
    window.matchMedia = (query) => ({
        matches: query.includes('prefers-color-scheme: dark') ? prefersDark : false,
        media: query,
        addEventListener() {},
        removeEventListener() {}
    });

    return { dom, window, document: window.document };
}

function sampleQuestions() {
    return [
        {
            id: 'q-1',
            number: 1,
            prompt: 'Какой принцип лежит в основе критического рационализма К. Поппера?',
            hasExistingValue: true,
            answers: [
                { id: 'a-1', text: 'Принцип фальсифицируемости научных теорий', source: 'verified', count: 14, applyMode: 'replace', willReplaceExisting: true },
                { id: 'a-2', text: 'Принцип верификации эмпирических суждений', source: 'incorrect', count: 5 },
                { id: 'a-3', text: 'Принцип индуктивного обобщения фактов', source: 'fallback', count: 3 }
            ]
        },
        {
            id: 'q-2',
            number: 2,
            prompt: 'Выберите все характеристики диалектического метода (множественный выбор).',
            allowsMultipleAnswers: true,
            answers: Array.from({ length: 9 }, (_, i) => ({
                id: 'b-' + (i + 1),
                text: i === 0
                    ? 'Очень длинный развёрнутый вариант ответа для проверки того, что длинные формулировки не обрезаются навсегда многоточием и их можно раскрыть кнопкой показа полного текста без потери смысла и контекста.'
                    : ('Вариант ответа №' + (i + 1)),
                source: i === 0 ? 'similar' : 'fallback',
                similarity: i === 0 ? 0.92 : undefined,
                count: 10 - i,
                applyMode: 'add'
            }))
        },
        {
            id: 'q-3',
            number: 3,
            prompt: 'Таблица соответствия из курса Физическая культура',
            validationError: {
                reason: 'Слишком много вариантов ответа (93 при лимите 80)',
                code: 'too_long'
            },
            answers: []
        }
    ];
}

test('CSS single source of truth: DEFAULT_SHADOW_CSS matches css/widgets/moodush_stick_shadow.css', () => {
    const cssPath = path.join(__dirname, '..', 'css', 'widgets', 'moodush_stick_shadow.css');
    const diskCss = fs.readFileSync(cssPath, 'utf8');
    assert.equal(DEFAULT_SHADOW_CSS.trim(), diskCss.trim());
});

test('Shadow DOM isolation, :host reset, SVG wand icon (no |*), and defensive host styles', () => {
    const { document } = createDomEnv();
    const ui = createMoodushStickUI({ document, initialOpen: true });

    try {
        const host = ui.getRootHost();
        const sr = ui.getShadowRoot();
        assert.ok(host.isConnected, 'root host is mounted');
        assert.equal(host.getAttribute(uiFor(host).HOST_ATTRIBUTE), 'root');
        assert.ok(sr, 'shadow root exists');
        assert.equal(host.shadowRoot, null);
        assert.equal(host.style.getPropertyPriority('position'), 'important');
        assert.equal(host.style.getPropertyPriority('z-index'), 'important');

        const styleEl = sr.querySelector('style');
        assert.ok(styleEl);
        assert.ok(styleEl.textContent.includes('all: initial !important'));

        const toggle = sr.querySelector('[data-testid="stick-toggle"]');
        assert.ok(toggle.querySelector('svg'), 'floating toggle renders crisp SVG wand icon');
        assert.ok(!toggle.textContent.includes('|*'), 'legacy |* glyph is gone');
        assert.ok(!sr.querySelector('.hidden'), 'no generic .hidden class used');
        assert.ok(!sr.querySelector('.active'), 'no generic .active class used');
    } finally {
        ui.destroy();
    }
});

test('Self-healing: root host and inline triggers recover after external DOM removal', async () => {
    const { document } = createDomEnv();
    const ui = createMoodushStickUI({ document, initialOpen: true, theme: 'dark' });

    try {
        ui.setQuestions(sampleQuestions());
        ui.setFilter('similar');
        const anchor = document.getElementById('q1-anchor');
        const trigger = ui.mountInlineTrigger(anchor, 'q-1');
        assert.ok(trigger.host.isConnected);

        // Simulate aggressive LMS/SPA DOM wipe removing the root host and inline trigger
        const host = ui.getRootHost();
        host.remove();
        trigger.host.remove();
        assert.equal(host.isConnected, false);
        assert.equal(trigger.host.isConnected, false);

        // Explicit synchronous healing restores both without losing state
        ui.ensureMounted();
        assert.equal(host.isConnected, true);
        assert.equal(trigger.host.isConnected, true);
        assert.equal(ui.getTheme().preference, 'dark');
        assert.equal(ui.getState().isOpen, true);

        // Also verify MutationObserver auto-heal on host removal
        host.remove();
        await new Promise((r) => setTimeout(r, 20));
        assert.equal(host.isConnected, true, 'MutationObserver auto-heals detached host');
    } finally {
        ui.destroy();
    }
});

test('Explicit state machine covers all 11 states including 422 details, 429 countdown, and offline cache timestamp', async () => {
    const { document } = createDomEnv();
    let settingsOpened = 0;
    let retried = 0;
    let refreshed = 0;

    const ui = createMoodushStickUI({
        document,
        initialOpen: true,
        onOpenSettings: () => { settingsOpened += 1; },
        onRetry: () => { retried += 1; },
        onRefresh: () => { refreshed += 1; }
    });

    try {
        const sr = ui.getShadowRoot();
        const banner = sr.querySelector('[data-testid="state-banner"]');
        const title = sr.querySelector('[data-testid="state-title"]');
        const meta = sr.querySelector('[data-testid="state-meta"]');
        const errorsList = sr.querySelector('[data-testid="state-errors"]');

        for (const stateName of [
            STATES.INITIALIZING,
            STATES.PARSING,
            STATES.LOADING,
            STATES.READY,
            STATES.PARTIAL,
            STATES.EMPTY,
            STATES.UNSUPPORTED
        ]) {
            ui.setState(stateName);
            assert.equal(banner.getAttribute('data-state'), stateName);
            assert.ok(title.textContent.trim().length > 0);
        }

        // Auth required + settings action
        ui.setState(STATES.AUTH_REQUIRED);
        assert.equal(banner.getAttribute('data-state'), 'auth-required');
        const settingsAction = sr.querySelector('[data-testid="state-action-open-settings"]');
        assert.ok(settingsAction);
        settingsAction.click();
        assert.equal(settingsOpened, 1);

        // Validation error (422) explains specific question instead of dry HTTP code
        ui.setState({
            status: STATES.VALIDATION_ERROR,
            errors: [
                {
                    questionId: 'q-3',
                    title: 'Физическая культура (таблица)',
                    reason: 'Слишком много вариантов ответа',
                    optionsCount: 93,
                    limit: 80
                }
            ]
        });
        assert.equal(banner.getAttribute('data-state'), 'validation-error');
        assert.ok(errorsList.textContent.includes('Физическая культура (таблица)'));
        assert.ok(errorsList.textContent.includes('93 из допустимых 80'));
        sr.querySelector('[data-testid="state-action-retry-validation"]').click();
        assert.equal(retried, 1);

        // Rate limited (429) live countdown timer ticks to 0 and enables Retry
        ui.setState({ status: STATES.RATE_LIMITED, retryAfterSeconds: 2 });
        assert.ok(meta.textContent.includes('2 с'));
        const retryBtnWait = sr.querySelector('[data-testid="state-retry-btn"]');
        assert.equal(retryBtnWait.disabled, true);
        await new Promise((r) => setTimeout(r, 1100));
        assert.ok(meta.textContent.includes('1 с'), 'countdown ticks down');
        await new Promise((r) => setTimeout(r, 1100));
        const retryBtnReady = sr.querySelector('[data-testid="state-retry-btn"]');
        assert.equal(retryBtnReady.disabled, false, 'retry button becomes enabled at 0s');
        retryBtnReady.click();
        assert.equal(retried, 2);

        // Offline with cache shows stale label + formatted timestamp
        ui.setState({
            status: STATES.OFFLINE_WITH_CACHE,
            cachedAt: new Date('2026-12-10T18:30:00Z')
        });
        assert.equal(banner.getAttribute('data-state'), 'offline-with-cache');
        assert.ok(meta.textContent.toLowerCase().includes('локальный кэш'));
        assert.ok(meta.textContent.includes('2026'));
        sr.querySelector('[data-testid="state-action-refresh-offline-with-cache"]').click();
        assert.equal(refreshed, 1);
    } finally {
        ui.destroy();
    }
});

test('Keyed rendering preserves open popover, focused control, filter, search, and expanded list on setQuestions()', () => {
    const { document } = createDomEnv();
    const ui = createMoodushStickUI({
        document,
        initialOpen: true,
        onApplyAnswer: () => ({ ok: true, appliedCount: 1, totalCount: 1 })
    });

    try {
        const sr = ui.getShadowRoot();
        const initial = sampleQuestions();
        ui.setQuestions(initial);
        ui.setState(STATES.READY);

        // Mount inline trigger & open portal popover for q-1
        const anchor1 = document.getElementById('q1-anchor');
        ui.mountInlineTrigger(anchor1, 'q-1');
        ui.openPopover('q-1', anchor1);

        const popover = sr.querySelector('[data-testid="portal-popover"]');
        assert.equal(popover.getAttribute('data-open'), 'true');

        // Focus first apply button inside open popover
        const popoverApplyBtn = popover.querySelector('[data-answer-id="a-1"] [data-testid="apply-answer-btn"]');
        assert.ok(popoverApplyBtn);
        popoverApplyBtn.focus();
        assert.equal(sr.activeElement, popoverApplyBtn);

        // Set filter and search, expand 9-answer card
        ui.setFilter('answered');
        ui.setSearch('метода');
        const q2Card = sr.querySelector('[data-question-id="q-2"]');
        const showMoreBtn = q2Card.querySelector('[data-testid="card-show-more"]');
        assert.equal(q2Card.querySelectorAll('.ms-answer').length, 6);
        assert.ok(showMoreBtn.textContent.includes('Показать все 9 вариантов'));
        showMoreBtn.click();
        assert.equal(q2Card.querySelectorAll('.ms-answer').length, 9);

        // Background sync pushes updated text for same questions
        const updated = sampleQuestions();
        updated[0].answers[0].text = 'Принцип фальсифицируемости научных теорий (обновлено)';
        ui.setQuestions(updated);

        // Verify popover stayed open, same DOM button node kept focus, text updated in place!
        assert.equal(popover.getAttribute('data-open'), 'true');
        const popoverApplyBtnAfter = popover.querySelector('[data-answer-id="a-1"] [data-testid="apply-answer-btn"]');
        assert.equal(popoverApplyBtnAfter, popoverApplyBtn, 'DOM node identity preserved by keyed update');
        assert.equal(sr.activeElement, popoverApplyBtn, 'keyboard focus not lost on rerender');
        assert.ok(popover.querySelector('[data-answer-id="a-1"] .ms-answer__text').textContent.includes('(обновлено)'));

        // Filter, search, scrollTop, and expanded 9-answer list preserved
        assert.equal(sr.querySelector('[data-filter="answered"]').getAttribute('aria-pressed'), 'true');
        assert.equal(sr.querySelector('[data-testid="search-input"]').value, 'метода');
        assert.equal(q2Card.querySelectorAll('.ms-answer').length, 9);

        // Scroll position and focus inside a card also survive background setQuestions
        const body = sr.querySelector('[data-testid="stick-body"]');
        body.scrollTop = 180;
        ui.closePopover({ restoreFocus: false });
        const cardApplyBtn = q2Card.querySelector('[data-answer-id="b-1"] [data-testid="apply-answer-btn"]');
        cardApplyBtn.focus();
        assert.equal(sr.activeElement, cardApplyBtn);

        const updatedAgain = sampleQuestions();
        updatedAgain[1].answers[0].count = 77;
        ui.setQuestions(updatedAgain);
        assert.equal(body.scrollTop, 180, 'panel scrollTop preserved');
        assert.equal(sr.activeElement, cardApplyBtn, 'card button focus preserved across rerender');
    } finally {
        ui.destroy();
    }
});

test('Apply All Verified button and Popover "Показать все N вариантов" work end-to-end', () => {
    const { document } = createDomEnv();
    const applyAllCalls = [];
    const ui = createMoodushStickUI({
        document,
        initialOpen: true,
        onApplyAll: (payload) => applyAllCalls.push(payload)
    });

    try {
        // When q-1 already has an existing user answer (not matching verified), button offers safe "Заменить всё (1)" with inline confirmation
        ui.setQuestions(sampleQuestions());
        const sr = ui.getShadowRoot();
        const applyAllBtn = sr.querySelector('[data-testid="apply-all-btn"]');
        assert.equal(applyAllBtn.disabled, false);
        assert.equal(applyAllBtn.textContent, 'Заменить всё (1)');
        assert.equal(applyAllBtn.getAttribute('data-variant'), 'replace');
        // Clicking Заменить всё opens inline confirmation instead of immediately overwriting manual input
        applyAllBtn.click();
        assert.equal(applyAllCalls.length, 0);
        assert.equal(sr.querySelector('[data-testid="replace-confirm-bar"]').getAttribute('data-open'), 'true');
        sr.querySelector('[data-testid="cancel-replace-btn"]').click();
        assert.equal(sr.querySelector('[data-testid="replace-confirm-bar"]').getAttribute('data-open'), 'false');

        // When q-1 is unanswered, button becomes "Применить пустые (1)" and applies q-1 directly
        const freshQuestions = sampleQuestions();
        freshQuestions[0].hasExistingValue = false;
        ui.setQuestions(freshQuestions);

        assert.equal(applyAllBtn.disabled, false);
        assert.equal(applyAllBtn.textContent, 'Применить пустые (1)');
        applyAllBtn.click();
        assert.equal(applyAllCalls.length, 1);
        assert.equal(applyAllCalls[0].replaceFilled, false);
        assert.equal(applyAllCalls[0].questions.length, 1);
        assert.equal(applyAllCalls[0].questions[0].id, 'q-1');

        // Popover shows 6 answers initially and expands to all 9 via button
        const anchor2 = document.getElementById('q2-anchor');
        ui.mountInlineTrigger(anchor2, 'q-2');
        ui.openPopover('q-2', anchor2);
        const popover = sr.querySelector('[data-testid="portal-popover"]');
        assert.equal(popover.querySelectorAll('.ms-answer').length, 6);
        const popShowMore = popover.querySelector('[data-testid="popover-show-more"]');
        assert.ok(popShowMore.textContent.includes('Показать все 9 вариантов'));
        popShowMore.click();
        assert.equal(popover.querySelectorAll('.ms-answer').length, 9);
        assert.ok(popShowMore.textContent.includes('Свернуть до 6'));
    } finally {
        ui.destroy();
    }
});

test('Expandable long answers avoid permanent ellipsis truncation & quiet source labels are distinct', () => {
    const { document } = createDomEnv();
    const ui = createMoodushStickUI({ document, initialOpen: true });

    try {
        ui.setQuestions(sampleQuestions());
        const sr = ui.getShadowRoot();

        // Check quiet source labels in v3.3.0
        const q1Meta = Array.from(sr.querySelectorAll('[data-question-id="q-1"] .ms-answer [data-testid="answer-meta"]'))
            .map((el) => el.textContent.trim());
        assert.ok(q1Meta.includes('неверный'));
        assert.ok(q1Meta.includes('не проверено'));

        const q2SimilarMeta = sr.querySelector('[data-question-id="q-2"] [data-answer-id="b-1"] [data-testid="answer-meta"]');
        assert.equal(q2SimilarMeta.textContent.trim(), 'похожий · 92%');

        // Expand long answer text
        const longTextEl = sr.querySelector('[data-question-id="q-2"] [data-answer-id="b-1"] .ms-answer__text');
        const expandBtn = sr.querySelector('[data-question-id="q-2"] [data-answer-id="b-1"] [data-testid="expand-answer-text"]');
        assert.equal(longTextEl.getAttribute('data-clamped'), 'true');
        assert.equal(expandBtn.textContent, 'Показать полностью');

        expandBtn.click();
        assert.equal(longTextEl.getAttribute('data-clamped'), 'false');
        assert.equal(expandBtn.textContent, 'Свернуть текст');
    } finally {
        ui.destroy();
    }
});

test('Portal overlay popover flip/shift positioning handles bottom/right viewport edges and narrow screens', () => {
    // Bottom-right corner -> flips vertically to top and shifts horizontally left
    const bottomRight = computePopoverPosition(
        { top: 670, bottom: 700, left: 1180, right: 1240, width: 60, height: 30 },
        { width: 360, height: 280 },
        { width: 1280, height: 720 }
    );
    assert.equal(bottomRight.placement, 'top');
    assert.equal(bottomRight.flippedVertical, true);
    assert.equal(bottomRight.shiftedHorizontal, true);
    assert.ok(bottomRight.left + bottomRight.width <= 1280 - 12);
    assert.ok(bottomRight.top >= 12);

    // Narrow 320px viewport -> clamps width inside viewport margins
    const narrow = computePopoverPosition(
        { top: 100, bottom: 132, left: 260, right: 310, width: 50, height: 32 },
        { width: 360, height: 240 },
        { width: 320, height: 500 }
    );
    assert.ok(narrow.width <= 320 - 24);
    assert.ok(narrow.left >= 12);
    assert.ok(narrow.left + narrow.width <= 320 - 12);

    // DOM integration: trigger inside overflow:hidden container renders popover inside root Shadow DOM
    const { document } = createDomEnv({ width: 800, height: 500 });
    const ui = createMoodushStickUI({ document, displayMode: 'popover' });

    try {
        ui.setQuestions(sampleQuestions());
        const anchor = document.getElementById('q1-anchor');
        const trigger = ui.mountInlineTrigger(anchor, 'q-1');
        trigger.button.getBoundingClientRect = () => ({
            top: 440,
            bottom: 472,
            left: 720,
            right: 780,
            width: 60,
            height: 32
        });

        trigger.button.click();
        const popover = ui.getShadowRoot().querySelector('[data-testid="portal-popover"]');
        assert.equal(popover.getAttribute('data-open'), 'true');
        assert.equal(popover.getAttribute('data-placement'), 'top');
        assert.equal(popover.getAttribute('data-flipped'), 'true');
        assert.equal(popover.getAttribute('data-shifted'), 'true');
        assert.equal(trigger.button.getAttribute('aria-expanded'), 'true');
        assert.ok(!anchor.contains(popover), 'popover is portaled out of overflow:hidden ancestor');
    } finally {
        ui.destroy();
    }
});

test('Accessibility: single Escape hides panel, popover, edge strip and inline triggers (second Escape does not reopen), outside pointerdown closes popover', () => {
    const { document, window } = createDomEnv();
    const visibilityEvents = [];
    const ui = createMoodushStickUI({
        document,
        initialOpen: true,
        onToggleWandsVisibility: (hidden) => visibilityEvents.push(hidden)
    });

    try {
        ui.setQuestions(sampleQuestions());
        const sr = ui.getShadowRoot();
        const anchor = document.getElementById('q1-anchor');
        const trigger = ui.mountInlineTrigger(anchor, 'q-1');

        // Open popover programmatically and close via outside pointerdown
        ui.openPopover('q-1', trigger.button);
        assert.equal(ui.getState().openPopoverQuestionId, 'q-1');
        const outsideEl = document.getElementById('q2-anchor');
        outsideEl.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, composed: true }));
        assert.equal(ui.getState().openPopoverQuestionId, null);

        // Re-open popover and press Escape once -> closes popover first, panel stays open
        ui.openPopover('q-1', trigger.button);
        assert.equal(ui.getState().openPopoverQuestionId, 'q-1');
        document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        assert.equal(ui.getState().openPopoverQuestionId, null);
        assert.equal(ui.getState().isOpen, true);
        assert.equal(ui.isHidden(), false);

        // Next Escape collapses open panel to clickable edge strip (open -> collapsed, never permanently hidden!)
        document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        assert.equal(ui.getState().isOpen, false);
        assert.equal(ui.isHidden(), false);
        assert.equal(sr.querySelector('[data-testid="stick-toggle"]').getAttribute('data-hidden'), 'false');
        assert.equal(trigger.button.getAttribute('data-hidden'), 'false');
        assert.deepEqual(visibilityEvents, []);

        // Escape in collapsed state does nothing
        document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        assert.equal(ui.isHidden(), false);
        assert.equal(ui.getState().isOpen, false);
        assert.deepEqual(visibilityEvents, []);
    } finally {
        ui.destroy();
    }
});

test('Collapse panel to stealth edge strip vs hidden mode, optional restore pill, and public registry', () => {
    const { document } = createDomEnv();
    const visibilityEvents = [];
    const ui = createMoodushStickUI({
        document,
        initialOpen: true,
        showRestorePill: true,
        onToggleWandsVisibility: (hidden) => visibilityEvents.push(hidden)
    });

    try {
        const sr = ui.getShadowRoot();
        const anchor = document.getElementById('q1-anchor');
        const trigger = ui.mountInlineTrigger(anchor, 'q-1');

        // 1. Collapse panel in default 'strip' mode: panel closes, 3-4px edge strip & inline trigger stay visible
        sr.querySelector('[data-testid="collapse-panel-btn"]').click();
        assert.equal(ui.getState().isOpen, false);
        assert.equal(ui.isHidden(), false);
        assert.equal(sr.querySelector('[data-testid="stick-toggle"]').getAttribute('data-hidden'), 'false');
        assert.equal(trigger.button.getAttribute('data-hidden'), 'false');

        // 2. Even if legacy collapsedMode='hidden' is set, minus button always collapses to edge strip;
        // full stealth hidden is controlled via setHidden(true) / hotkey.
        ui.openPanel();
        ui.setCollapsedMode('hidden');
        sr.querySelector('[data-testid="collapse-panel-btn"]').click();
        assert.equal(ui.getState().isOpen, false);
        assert.equal(ui.isHidden(), false);
        assert.equal(sr.querySelector('[data-testid="stick-toggle"]').getAttribute('data-hidden'), 'false');

        // Explicit full stealth hide via setHidden(true) hides everything and shows optional restore pill
        ui.setHidden(true);
        assert.equal(ui.isHidden(), true);
        assert.equal(sr.querySelector('[data-testid="stick-toggle"]').getAttribute('data-hidden'), 'true');
        assert.equal(trigger.button.getAttribute('data-hidden'), 'true');
        assert.equal(sr.querySelector('[data-testid="restore-wands-pill"]').getAttribute('data-visible'), 'true');

        // 3. Click restore pill to bring everything back
        sr.querySelector('[data-testid="restore-wands-pill"]').click();
        assert.equal(ui.isHidden(), false);
        assert.deepEqual(visibilityEvents, [false]);
        assert.equal(sr.querySelector('[data-testid="restore-wands-pill"]').getAttribute('data-visible'), 'false');
        assert.equal(trigger.button.getAttribute('data-hidden'), 'false');

        // 4. Registry sees triggers & supports global toggle/restore
        const reg = getRegistry();
        assert.equal(reg.getInlineTriggers().length, 1);
        reg.setAllHidden(true);
        assert.equal(ui.isHidden(), true);
        reg.restoreAll();
        assert.equal(ui.isHidden(), false);
    } finally {
        ui.destroy();
    }
});

test('Theme switching (auto | light | dark) syncs root host, color-scheme, and inline triggers', () => {
    const { document } = createDomEnv({ prefersDark: true });
    const themeChanges = [];
    const ui = createMoodushStickUI({
        document,
        theme: 'auto',
        initialOpen: true,
        onThemeChange: (t) => themeChanges.push(t)
    });

    try {
        const anchor = document.getElementById('q1-anchor');
        const trigger = ui.mountInlineTrigger(anchor, 'q-1');

        assert.deepEqual(ui.getTheme(), { preference: 'auto', resolved: 'dark' });
        assert.equal(ui.getRootHost().getAttribute('data-resolved-theme'), 'dark');
        assert.equal(trigger.host.getAttribute('data-resolved-theme'), 'dark');

        ui.setTheme('light');
        assert.deepEqual(ui.getTheme(), { preference: 'light', resolved: 'light' });
        assert.equal(ui.getRootHost().getAttribute('data-resolved-theme'), 'light');
        assert.equal(trigger.host.getAttribute('data-resolved-theme'), 'light');

        ui.setTheme('dark');
        assert.equal(ui.getTheme().preference, 'dark');
        assert.equal(ui.getRootHost().getAttribute('data-resolved-theme'), 'dark');
        ui.setTheme('auto');
        assert.equal(ui.getTheme().preference, 'auto');
        assert.equal(themeChanges.length, 3);
    } finally {
        ui.destroy();
    }
});

test('Direct-click answer row applies immediately, displays "Заполнено X из Y", and supports Undo callback', async () => {
    const { document } = createDomEnv();
    const applied = [];
    const undone = [];

    const ui = createMoodushStickUI({
        document,
        initialOpen: true,
        onApplyAnswer: async (payload) => {
            applied.push(payload);
            return { ok: true, appliedCount: 2, totalCount: 3, undoToken: 'tok-1' };
        },
        onUndo: (payload) => {
            undone.push(payload);
            return true;
        }
    });

    try {
        ui.setQuestions(sampleQuestions());
        const sr = ui.getShadowRoot();
        const card = sr.querySelector('[data-question-id="q-1"]');
        const row = card.querySelector('[data-answer-id="a-1"]');
        const rowBtn = row.querySelector('[data-testid="apply-answer-btn"]');

        // Direct click on answer row applies immediately
        rowBtn.click();
        await new Promise((r) => setTimeout(r, 15));

        assert.equal(applied.length, 1);
        const metaEl = row.querySelector('[data-testid="answer-meta"]');
        assert.equal(metaEl.textContent, 'Вставлено 2 из 3');

        const undoBtn = card.querySelector('[data-testid="undo-question-btn"]');
        assert.notEqual(undoBtn.style.display, 'none');

        undoBtn.click();
        assert.equal(undone.length, 1);
        assert.equal(undone[0].result.undoToken, 'tok-1');
        assert.equal(sr.querySelector('[data-testid="apply-all-status"]').textContent, 'Отменено');
    } finally {
        ui.destroy();
    }
});

test('Header Apply All strictly applies verified answers only, shows live busy state, honest partial/full totals, and marks applied rows', async () => {
    const { document } = createDomEnv();
    let resolveBatch = null;
    const calls = [];

    const ui = createMoodushStickUI({
        document,
        initialOpen: true,
        onApplyAnswer: () => ({ ok: true, appliedCount: 1, totalCount: 1 }),
        onApplyAll: (payload) => {
            calls.push(payload);
            return new Promise((resolve) => {
                resolveBatch = resolve;
            });
        }
    });

    try {
        const sr = ui.getShadowRoot();
        ui.setQuestions([
            {
                id: 'q-single',
                number: 1,
                questionType: 'single_choice',
                prompt: 'Одиночный вопрос',
                answers: [{ id: 'a1', text: 'Верный ответ', source: 'verified', count: 5 }]
            },
            {
                id: 'q-multi',
                number: 2,
                questionType: 'multiple_choice',
                allowsMultipleAnswers: true,
                prompt: 'Множественный выбор',
                answers: [
                    { id: 'm1', text: 'Опция 1', source: 'verified', count: 8 },
                    { id: 'm2', text: 'Опция 2', source: 'verified', count: 7 }
                ]
            },
            {
                id: 'q-table',
                number: 3,
                questionType: 'drag_table',
                allowsMultipleAnswers: true,
                prompt: 'Таблица соответствия',
                answers: [
                    { id: 't1', text: 'Строка 1: Значение A', source: 'verified', count: 4 },
                    { id: 't2', text: 'Строка 2: Значение B', source: 'verified', count: 4 }
                ]
            }
        ]);
        ui.setState(STATES.READY);

        const panel = sr.querySelector('[data-testid="stick-panel"]');
        const applyAllBtn = sr.querySelector('[data-testid="apply-all-btn"]');
        assert.equal(applyAllBtn.textContent, 'Применить пустые (3)');
        assert.equal(applyAllBtn.disabled, false);

        // Zero bare "Добавить" labels anywhere in rendered UI
        assert.ok(!panel.textContent.includes('Добавить'), 'must not render unclear "Добавить" label');

        // Click Apply All -> live busy state
        applyAllBtn.click();
        assert.equal(calls.length, 1);
        assert.equal(calls[0].mode, 'verified');
        assert.equal(calls[0].questions.length, 3);
        assert.equal(applyAllBtn.disabled, true);
        assert.equal(applyAllBtn.textContent, 'Применяю…');

        // Resolve with partial failure (2 applied, 1 failed) -> honest status in role="status" footer
        resolveBatch({
            ok: false,
            appliedCount: 2,
            totalCount: 3,
            failedCount: 1,
            results: [
                { questionId: 'q-single', ok: true, appliedCount: 1, totalCount: 1, answerIds: ['a1'] },
                { questionId: 'q-multi', ok: true, appliedCount: 2, totalCount: 2, answerIds: ['m1', 'm2'] },
                { questionId: 'q-table', ok: false, appliedCount: 0, totalCount: 2, answerIds: ['t1', 't2'] }
            ]
        });
        await new Promise((r) => setTimeout(r, 10));

        assert.equal(applyAllBtn.disabled, false);
        assert.equal(applyAllBtn.textContent, 'Применить пустые (3)');
        const statusEl = sr.querySelector('[data-testid="apply-all-status"]');
        assert.equal(statusEl.textContent, 'Вставлено 2 из 3 (ошибки: 1)');
        assert.equal(statusEl.getAttribute('data-status'), 'partial');

        // Applied rows stay compact single-line with data-applied="true" (no bloated "Вставлено" text underneath)
        const singleRow = sr.querySelector('[data-question-id="q-single"] [data-answer-id="a1"] [data-testid="apply-answer-btn"]');
        const multiRow = sr.querySelector('[data-question-id="q-multi"] [data-answer-id="m1"] [data-testid="apply-answer-btn"]');
        assert.equal(singleRow.getAttribute('data-applied'), 'true');
        assert.equal(singleRow.textContent.includes('Вставлено'), false);
        assert.equal(singleRow.disabled, false);
        assert.equal(multiRow.getAttribute('data-applied'), 'true');

        // When 0 verified answers exist (only fallback/similar), Apply All MUST stay disabled!
        ui.setQuestions([
            {
                id: 'q-fb',
                number: 1,
                prompt: 'Только статистика выбора',
                answers: [{ id: 'f1', text: 'Популярный вариант', source: 'fallback', count: 4 }]
            }
        ]);
        assert.equal(applyAllBtn.disabled, true);
        assert.equal(applyAllBtn.textContent, 'Применить пустые (0)');
    } finally {
        ui.destroy();
    }
});

test('Per-question group button renders Все верные (N) on multi-answer card and popover', async () => {
    const { document } = createDomEnv();
    const questionCalls = [];

    const ui = createMoodushStickUI({
        document,
        initialOpen: true,
        onApplyAnswer: () => ({ ok: true, appliedCount: 1, totalCount: 1 }),
        onApplyQuestion: async (payload) => {
            questionCalls.push(payload);
            return { ok: true, appliedCount: payload.normalizedAnswers.length, totalCount: payload.normalizedAnswers.length };
        }
    });

    try {
        ui.setQuestions([
            {
                id: 'q-1',
                number: 1,
                questionType: 'single_choice',
                prompt: 'Один ответ',
                answers: [{ id: 'a1', text: 'Единственный верный', source: 'verified', count: 10 }]
            },
            {
                id: 'q-2',
                number: 2,
                questionType: 'multiple_choice',
                allowsMultipleAnswers: true,
                prompt: 'Три верных варианта',
                answers: [
                    { id: 'b1', text: 'Верный 1', source: 'verified', count: 10 },
                    { id: 'b2', text: 'Верный 2', source: 'verified', count: 9 },
                    { id: 'b3', text: 'Верный 3', source: 'verified', count: 8 },
                    { id: 'b4', text: 'Неверный', source: 'incorrect', count: 2 }
                ]
            }
        ]);

        const sr = ui.getShadowRoot();

        // Multi-answer card has compact inline group button Все верные (3)
        const cardBtn = sr.querySelector('[data-question-id="q-2"] [data-testid="card-apply-question-btn"]');
        assert.ok(cardBtn);
        assert.equal(cardBtn.textContent, 'Все верные (3)');

        // Open popover for q-2 -> top button is Все верные (3)
        const anchor2 = document.getElementById('q2-anchor');
        ui.mountInlineTrigger(anchor2, 'q-2');
        ui.openPopover('q-2', anchor2);

        const popBtn = sr.querySelector('[data-testid="popover-apply-question-btn"]');
        assert.equal(popBtn.textContent, 'Все верные (3)');
        popBtn.click();
        await new Promise((r) => setTimeout(r, 15));

        assert.equal(questionCalls.length, 1);
        assert.equal(questionCalls[0].questionId, 'q-2');
        assert.equal(questionCalls[0].mode, 'set-all');
        assert.equal(questionCalls[0].normalizedAnswers.length, 3);
        assert.equal(popBtn.textContent, '✓ Вставлено (3)');
        assert.equal(cardBtn.textContent, '✓ Вставлено (3)');
    } finally {
        ui.destroy();
    }
});

test('MoodushStickUI excludes fallback and incorrect answers from Apply All and renders incorrect row as non-interactive note', () => {
    const { document } = createDomEnv();
    const applyAllCalls = [];
    const applyAnswerCalls = [];

    const ui = createMoodushStickUI({
        document,
        initialOpen: true,
        onApplyAll: (payload) => applyAllCalls.push(payload),
        onApplyAnswer: (payload) => {
            applyAnswerCalls.push(payload);
            return { ok: true, appliedCount: 1, totalCount: 1 };
        }
    });

    try {
        ui.setQuestions([
            {
                id: 'q-inc-overlap',
                number: 1,
                prompt: 'Вопрос с пересечением incorrect и fallback',
                answers: [
                    { id: 'fallback:bad', answerKey: 'bad', text: '  Wrong  ', source: 'fallback', count: 6 },
                    { id: 'incorrect:bad', answerKey: 'bad', text: 'wrong', source: 'incorrect', count: 2 }
                ]
            }
        ]);
        const sr = ui.getShadowRoot();
        const applyAllBtn = sr.querySelector('[data-testid="apply-all-btn"]');
        assert.equal(applyAllBtn.disabled, true);
        assert.equal(applyAllBtn.textContent, 'Применить пустые (0)');

        const anchor1 = document.getElementById('q1-anchor');
        ui.mountInlineTrigger(anchor1, 'q-inc-overlap');
        ui.openPopover('q-inc-overlap', anchor1);
        assert.equal(sr.querySelector('[data-testid="popover-quick-action"]').style.display, 'none');

        applyAllBtn.click();
        assert.equal(applyAllCalls.length, 0);

        const dangerRow = sr.querySelector('[data-question-id="q-inc-overlap"] [data-source="incorrect"] [data-testid="incorrect-answer-row"]');
        assert.ok(dangerRow, 'incorrect row renders as non-interactive informational note');
        assert.equal(dangerRow.tagName, 'DIV');
        assert.equal(dangerRow.getAttribute('role'), 'note');
        assert.ok(dangerRow.textContent.includes('неверный'));
        assert.equal(sr.querySelector('[data-question-id="q-inc-overlap"] [data-source="incorrect"] [data-testid="apply-answer-btn"]'), null, 'incorrect row must not render apply-answer-btn');
        const visibleIncorrectButtons = Array.from(sr.querySelectorAll('[data-question-id="q-inc-overlap"] [data-source="incorrect"] button')).filter((b) => b.style.display !== 'none');
        assert.equal(visibleIncorrectButtons.length, 0, 'incorrect row must have zero visible focusable buttons');
        dangerRow.click();
        assert.equal(applyAnswerCalls.length, 0, 'incorrect row click must never apply wrong answer');
    } finally {
        ui.destroy();
    }
});

test('Hardening: background setQuestions during async onApplyQuestion preserves fresh question data and synchronous re-entry is blocked', async () => {
    const { document } = createDomEnv();
    let resolveQuestionApply = null;
    let questionCalls = 0;
    let applyAllCalls = 0;

    let ui;
    ui = createMoodushStickUI({
        document,
        initialOpen: true,
        onApplyAnswer: () => ({ ok: true, appliedCount: 1, totalCount: 1 }),
        onApplyQuestion: () => {
            questionCalls += 1;
            ui.getShadowRoot().querySelector('[data-question-id="q-live"] [data-testid="card-apply-question-btn"]').click();
            return new Promise((resolve) => {
                resolveQuestionApply = resolve;
            });
        },
        onApplyAll: () => {
            applyAllCalls += 1;
            ui.getShadowRoot().querySelector('[data-testid="apply-all-btn"]').click();
            return { ok: true, appliedCount: 1, totalCount: 1, failedCount: 0 };
        }
    });

    try {
        ui.setQuestions([
            {
                id: 'q-live',
                number: 1,
                questionType: 'multiple_choice',
                allowsMultipleAnswers: true,
                prompt: 'Старый текст вопроса',
                answers: [
                    { id: 'v1', text: 'Ответ 1', source: 'verified', count: 5 },
                    { id: 'v2', text: 'Ответ 2', source: 'verified', count: 4 }
                ]
            }
        ]);

        const sr = ui.getShadowRoot();
        const cardBtn = sr.querySelector('[data-question-id="q-live"] [data-testid="card-apply-question-btn"]');
        cardBtn.click();
        assert.equal(questionCalls, 1, 'synchronous re-entry inside onApplyQuestion must be blocked');
        assert.equal(cardBtn.textContent, 'Применяю…');

        // Background sync updates prompt and text while Promise is still pending
        ui.setQuestions([
            {
                id: 'q-live',
                number: 1,
                questionType: 'multiple_choice',
                allowsMultipleAnswers: true,
                prompt: 'Обновлённый текст вопроса из фонового sync',
                answers: [
                    { id: 'v1', text: 'Ответ 1 (свежий)', source: 'verified', count: 99 },
                    { id: 'v2', text: 'Ответ 2', source: 'verified', count: 88 }
                ]
            }
        ]);

        resolveQuestionApply({ ok: true, appliedCount: 2, totalCount: 2 });
        await new Promise((r) => setTimeout(r, 15));

        const card = sr.querySelector('[data-question-id="q-live"]');
        assert.equal(card.querySelector('.ms-card__prompt').textContent, 'Обновлённый текст вопроса из фонового sync');
        assert.equal(card.querySelector('[data-answer-id="v1"] .ms-answer__text').textContent, 'Ответ 1 (свежий)');
        assert.equal(cardBtn.textContent, '✓ Вставлено (2)');

        sr.querySelector('[data-testid="apply-all-btn"]').click();
        assert.equal(applyAllCalls, 1, 'synchronous re-entry inside onApplyAll must be blocked');
    } finally {
        ui.destroy();
    }
});

test('Stealth update notice bar renders strictly inside open .ms-panel, stays hidden when closed/hidden, and dismisses cleanly', () => {
    const { document } = createDomEnv();
    const dismissedVersions = [];

    const ui = createMoodushStickUI({
        document,
        initialOpen: false,
        onDismissUpdate: (version) => dismissedVersions.push(version)
    });

    try {
        const sr = ui.getShadowRoot();
        const panel = sr.querySelector('[data-testid="stick-panel"]');
        const footer = sr.querySelector('.ms-footer');
        const toggle = sr.querySelector('[data-testid="stick-toggle"]');
        const restorePill = sr.querySelector('[data-testid="restore-wands-pill"]');
        const updateBar = sr.querySelector('[data-testid="update-notice-bar"]');
        const updateText = sr.querySelector('[data-testid="update-notice-text"]');
        const updateLink = sr.querySelector('[data-testid="update-notice-link"]');
        const updateDismiss = sr.querySelector('[data-testid="update-notice-dismiss"]');

        assert.ok(updateBar, 'update notice bar exists inside shadow root');
        assert.ok(panel.contains(updateBar), 'update bar must live strictly inside .ms-panel');
        assert.ok(
            Boolean(updateBar.compareDocumentPosition(footer) & document.DOCUMENT_POSITION_FOLLOWING),
            'update bar must be rendered directly above .ms-footer'
        );
        assert.ok(!toggle.textContent.includes('Доступна'), 'FAB toggle must have zero update text');
        assert.ok(!restorePill.textContent.includes('Доступна'), 'restore pill must have zero update text');

        // Set valid update while panel is closed -> MUST remain invisible!
        ui.setUpdateInfo({
            available: true,
            latestVersion: '3.2.4',
            currentVersion: '3.2.3',
            releaseUrl: 'https://github.com/KOSFin/MooDuSh/releases/tag/v3.2.4'
        });
        assert.equal(ui.getState().isOpen, false);
        assert.equal(panel.getAttribute('data-open'), 'false');
        assert.equal(updateBar.getAttribute('data-visible'), 'false');

        // Open panel -> update bar becomes visible inside open panel
        ui.openPanel();
        assert.equal(ui.getState().isOpen, true);
        assert.equal(updateBar.getAttribute('data-visible'), 'true');
        assert.equal(updateText.textContent, 'Доступна v3.2.4');
        assert.equal(updateLink.textContent, 'Скачать');
        assert.equal(updateLink.getAttribute('href'), 'https://github.com/KOSFin/MooDuSh/releases/tag/v3.2.4');
        assert.equal(updateLink.getAttribute('target'), '_blank');
        assert.equal(updateLink.getAttribute('rel'), 'noopener noreferrer');

        // Hide wands (stealth / exam mode) -> update bar MUST be hidden
        ui.setHidden(true);
        assert.equal(ui.isHidden(), true);
        assert.equal(panel.getAttribute('data-hidden'), 'true');
        assert.equal(updateBar.getAttribute('data-visible'), 'false');

        // Restore wands while panel is open -> update bar visible again
        ui.setHidden(false);
        assert.equal(updateBar.getAttribute('data-visible'), 'true');

        // Unsafe, third-party, or control-char URLs are strictly rejected
        for (const badUrl of [
            'javascript:alert(1)',
            'https://evil.com/payload',
            '\nhttps://github.com/KOSFin/MooDuSh/releases/latest\n',
            'https://github.com/KOSFin/MooDuSh-evil/releases/tag/v3.2.5'
        ]) {
            ui.setUpdateInfo({
                available: true,
                latestVersion: '3.2.5',
                releaseUrl: badUrl
            });
            assert.equal(updateBar.getAttribute('data-visible'), 'false', 'must reject URL: ' + JSON.stringify(badUrl));
        }

        // Re-set valid update and click dismiss ×
        ui.setUpdateInfo({
            available: true,
            latestVersion: '3.2.4',
            releaseUrl: 'https://github.com/KOSFin/MooDuSh/releases/tag/v3.2.4'
        });
        assert.equal(updateBar.getAttribute('data-visible'), 'true');
        updateDismiss.click();
        assert.deepEqual(dismissedVersions, ['3.2.4']);
        assert.equal(updateBar.getAttribute('data-visible'), 'false');

        // Reopening panel does not resurrect dismissed bar
        ui.closePanel();
        ui.openPanel();
        assert.equal(updateBar.getAttribute('data-visible'), 'false');
    } finally {
        ui.destroy();
    }
});
