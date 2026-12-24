const { hostSelector } = require('./stick_ui_dom_helpers.js');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const REPO = path.resolve(__dirname, '..');
const MoodushStickUI = require(path.join(REPO, 'js/ui/moodush_stick_ui.js'));
const SettingsFacade = require(path.join(REPO, 'js/core/settings_facade.js'));

function createMockStorage(initial = {}) {
    const store = { moodushConsentV1: { accepted: true }, ...JSON.parse(JSON.stringify(initial)) };
    const listeners = [];
    const local = {
        get(keys, cb) {
            const out = {};
            if (keys == null) {
                Object.assign(out, JSON.parse(JSON.stringify(store)));
            } else if (typeof keys === 'string') {
                if (Object.prototype.hasOwnProperty.call(store, keys)) out[keys] = JSON.parse(JSON.stringify(store[keys]));
            } else if (Array.isArray(keys)) {
                keys.forEach((k) => {
                    if (Object.prototype.hasOwnProperty.call(store, k)) out[k] = JSON.parse(JSON.stringify(store[k]));
                });
            } else if (typeof keys === 'object') {
                Object.keys(keys).forEach((k) => {
                    out[k] = Object.prototype.hasOwnProperty.call(store, k) ? JSON.parse(JSON.stringify(store[k])) : keys[k];
                });
            }
            if (typeof cb === 'function') cb(out);
            return Promise.resolve(out);
        },
        set(obj, cb) {
            const changes = {};
            Object.keys(obj || {}).forEach((k) => {
                changes[k] = { oldValue: store[k], newValue: JSON.parse(JSON.stringify(obj[k])) };
                store[k] = JSON.parse(JSON.stringify(obj[k]));
            });
            if (typeof cb === 'function') cb();
            listeners.forEach((fn) => fn(changes, 'local'));
            return Promise.resolve();
        },
        remove(keys, cb) {
            const list = Array.isArray(keys) ? keys : [keys];
            list.forEach((k) => { delete store[k]; });
            if (typeof cb === 'function') cb();
            return Promise.resolve();
        }
    };
    const onChanged = {
        addListener(fn) { listeners.push(fn); },
        removeListener(fn) {
            const idx = listeners.indexOf(fn);
            if (idx >= 0) listeners.splice(idx, 1);
        }
    };
    return { store, local, onChanged };
}

function mountOpenEduHarness(html, options = {}) {
    const mock = options.mockStorage || createMockStorage();
    const dom = new JSDOM(`<!doctype html><html><body style="background:#ffffff">${html}</body></html>`, {
        url: options.url || 'https://courses.openedu.ru/xblock/block-v1:urfu+T+2026+type@vertical+block@v331',
        referrer: 'https://courses.openedu.ru/',
        runScripts: 'outside-only'
    });
    const w = dom.window;
    w.TextEncoder = TextEncoder;
    w.matchMedia = (query) => ({
        matches: query.includes('prefers-reduced-motion') ? Boolean(options.reducedMotion) : false,
        addEventListener() {},
        removeEventListener() {}
    });
    w.HTMLElement.prototype.getBoundingClientRect = function () {
        const h = Number(this.dataset?.mockHeight || 40);
        return { width: 800, height: h, top: 0, left: 0, bottom: h, right: 800 };
    };
    w.chrome = {
        runtime: {
            getManifest: () => ({ version: '3.5.5' }),
            onMessage: { addListener() {} },
            sendMessage: async () => ({ ok: true, status: 200, json: {} })
        },
        storage: { local: mock.local, onChanged: mock.onChanged }
    };
    for (const rel of [
        'js/core/settings_facade.js',
        'js/platform_settings.js',
        'js/openedu_rules_client.js',
        'js/openedu_shared.js',
        'js/openedu_course_api.js',
        'js/openedu_parser.js',
        'js/openedu_unknown_capture.js',
        'js/ui/moodush_stick_ui.js'
    ]) {
        w.eval(fs.readFileSync(path.join(REPO, rel), 'utf8'));
    }
    const settingsInit = JSON.stringify(options.settings || {
        backend: { openedu: { apiBaseUrl: 'https://api.example.test', apiToken: 'tok-331' } },
        openedu: { mode: 'stick', stickHotkey: 'Alt+KeyS' }
    });
    let contentCode = fs.readFileSync(path.join(REPO, 'js/openedu_content.js'), 'utf8');
    if (options.isChildFrame) {
        contentCode = contentCode
            .replace('const isTopFrame = window === window.top;', 'const isTopFrame = false;')
            .replace(/window\.top\.postMessage/g, '(window.__PARAMEXT_TOP_PROXY || window.top).postMessage');
    }
    contentCode = contentCode.replace(
        '    boot();',
        `dataConsent = true; settings = window.ParamExtSettings.normalizeSettings(${settingsInit});
         monitorController = new AbortController();
         installKeyboardToggle();
         ${options.withPageMonitors ? 'installPageMonitors();' : "monitor(window, 'message', onFrameMessage);"}
         window.__v331 = {
             parseQuestions,
             renderShadowStick,
             ensureShadowStickUI,
             getShadowQuestionSafeBuckets,
             questionHasAnyUserAnswer,
             inspectQuestionVerifiedPlan,
             resolveInlineTriggerPlacement,
             scrollToQuestion,
             requestScrollToQuestion,
             setWandsHidden,
             showStickPanel,
             maybeAutoApplyVerifiedAnswers,
             applyAnswersToQuestion,
             normalizeAnswerStatsList,
             mergeAnswerStatsLists,
             buildLocalFallbackStats,
             mergeStatsByQuestion,
             syncIframeStateToTop,
             getFrameSyncId: () => frameSyncId,
             setCrossFrameApplyTimeoutMs: (ms) => { crossFrameApplyTimeoutMs = ms; },
             captureQuestionControlStateSignature,
             captureQuestionDomSnapshot,
             restoreQuestionDomSnapshot,
             executeUndoRecord,
             setIframeQuestionsCache: (qs) => { iframeQuestionsCache = qs; },
             setLastMergedStatsByQuestion: (st) => { lastMergedStatsByQuestion = st; },
             resetConnectionState,
             getTopFrameLocalQuestions: () => topFrameLocalQuestions,
             getTopFrameLocalStats: () => topFrameLocalStats
         };`
    );
    w.eval(contentCode);
    return {
        dom,
        w,
        mock,
        api: w.__v331,
        close() {
            w.MoodushStickUI?.getRegistry().getInstances().forEach((inst) => inst.destroy());
            dom.window.close();
        }
    };
}

async function mountPopupHarness(initialSettings, options = {}) {
    const normalized = SettingsFacade.normalizeSettings(Object.assign({
        onboarding: { privacyAccepted: true, completed: true, moodleOnly: false },
        backend: { openedu: { apiToken: 'TOK-LIVE' } },
        platforms: { openedu: { enabled: true }, moodle: { enabled: true } }
    }, initialSettings || {}));
    const mock = createMockStorage({ [SettingsFacade.STORAGE_KEY]: normalized });
    const html = fs.readFileSync(path.join(REPO, 'html/popup/popup_new.html'), 'utf8');
    const dom = new JSDOM(html, {
        url: 'chrome-extension://moodush/html/popup/popup_new.html',
        runScripts: 'outside-only'
    });
    const w = dom.window;
    const sentTabMessages = [];
    w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
    w.chrome = {
        runtime: {
            getManifest: () => ({ version: '3.5.5' }),
            sendMessage: (_msg, cb) => cb?.({ ok: true }),
            onMessage: { addListener() {} },
            lastError: null
        },
        tabs: {
            query: (_q, cb) => cb?.([options.tab || { id: 42, url: 'https://courses.openedu.ru/course/test' }]),
            sendMessage: (tabId, msg, cb) => {
                sentTabMessages.push({ tabId, msg });
                if (msg.type === 'MOODUSH_PING_TAB') {
                    cb?.(options.pingResponse !== undefined ? options.pingResponse : {
                        platform: 'openedu',
                        host: 'courses.openedu.ru',
                        enabled: true,
                        canShow: true,
                        hidden: Boolean(options.tabHidden)
                    });
                    return;
                }
                if (msg.type === 'MOODUSH_SHOW_STICK') {
                    cb?.({ ok: true });
                    return;
                }
                cb?.({ ok: true });
            }
        },
        storage: { local: mock.local, onChanged: mock.onChanged }
    };
    w.eval(fs.readFileSync(path.join(REPO, 'js/build_config.js'), 'utf8'));
    w.eval(fs.readFileSync(path.join(REPO, 'js/core/settings_facade.js'), 'utf8'));
    w.eval(fs.readFileSync(path.join(REPO, 'js/platform_settings.js'), 'utf8'));
    w.eval(fs.readFileSync(path.join(REPO, 'js/popup_new.js'), 'utf8'));
    w.document.dispatchEvent(new w.Event('DOMContentLoaded'));
    await new Promise((r) => setTimeout(r, 40));
    return {
        dom,
        w,
        mock,
        sentTabMessages,
        close() { dom.window.close(); }
    };
}

// =============================================================================
// 1. Unified Planner: number input, honest counters, Применить пустые + Заменить всё + manual edit guard
// =============================================================================
test('v3.3.1 #1: unified planner accounts for input[type=number], alreadyMatchesVerified, Replace All confirm, manual edit protection, and bulk Undo', async () => {
    const html = `
        <div class="problem" data-problem-id="p-num">
            <p>Сколько байт в килобайте?</p>
            <input type="number" id="num-1" name="n1" value="512" />
        </div>
        <div class="problem" data-problem-id="p-empty">
            <p>Столица Франции?</p>
            <fieldset class="choicegroup">
                <label><input type="radio" name="r-empty" value="a"> Париж</label>
                <label><input type="radio" name="r-empty" value="b"> Лион</label>
            </fieldset>
        </div>
        <div class="problem" data-problem-id="p-matched">
            <p>2 + 2 = ?</p>
            <fieldset class="choicegroup">
                <label><input type="radio" name="r-match" value="a" checked> 4</label>
                <label><input type="radio" name="r-match" value="b"> 5</label>
            </fieldset>
        </div>
        <div class="problem" data-problem-id="p-only-inc">
            <p>Вопрос только с неверным ответом</p>
            <fieldset class="choicegroup">
                <label><input type="radio" name="r-inc" value="a"> Плохой</label>
                <label><input type="radio" name="r-inc" value="b"> Другой</label>
            </fieldset>
        </div>`;

    const h = mountOpenEduHarness(html);
    try {
        const parsed = h.api.parseQuestions();
        const numBlock = h.w.document.querySelector('[data-problem-id="p-num"]');
        const qNum = {
            questionKey: 'q-num-1',
            domId: 'p-num',
            prompt: 'Сколько байт в килобайте?',
            root: numBlock,
            ownerDocument: h.w.document,
            options: [{ inputType: 'number', inputId: 'num-1', inputName: 'n1', answerKey: 'n1', answerText: '512' }],
            allowsMultipleAnswers: false
        };
        const qs = [qNum, ...parsed];
        assert.equal(qs.length, 4);
        assert.equal(h.api.questionHasAnyUserAnswer(qs[0]), true, 'input[type=number] with value=512 counts as existing user answer');

        const stats = {
            [qs[0].questionKey]: { matchSource: 'exact', verifiedAnswers: [{ answerKey: 'n1', answerText: '1024', count: 10 }] },
            [qs[1].questionKey]: { matchSource: 'exact', verifiedAnswers: [{ answerKey: qs[1].options[0].answerKey, answerText: 'Париж', count: 12 }] },
            [qs[2].questionKey]: { matchSource: 'exact', verifiedAnswers: [{ answerKey: qs[2].options[0].answerKey, answerText: '4', count: 8 }] },
            [qs[3].questionKey]: { matchSource: 'exact', incorrectAnswers: [{ answerKey: qs[3].options[0].answerKey, answerText: 'Плохой', count: 4 }] }
        };

        const ui = h.api.ensureShadowStickUI();
        ui.openPanel();
        h.api.renderShadowStick(stats, qs);
        const sr = ui.getShadowRoot();

        // Honest header counter: 3/4 (p-only-inc with ONLY incorrect is NOT counted as "answer found"!)
        assert.equal(sr.querySelector('[data-testid="header-count"]').textContent, '3/4');

        // 1 empty (p-empty), 1 replaceable filled (p-num), 1 already matching verified (p-matched)
        const applyBtn = sr.querySelector('[data-testid="apply-all-btn"]');
        const replaceBtn = sr.querySelector('[data-testid="replace-all-btn"]');
        assert.equal(applyBtn.textContent, 'Применить пустые (1)');
        assert.equal(replaceBtn.style.display, 'inline-flex');
        assert.equal(replaceBtn.textContent, 'Заменить (2)');

        // Apply empty ONLY fills p-empty, leaving p-num untouched (skipIfAnswered=true)
        applyBtn.click();
        await new Promise((r) => setTimeout(r, 80));
        assert.equal(h.w.document.querySelector('input[name="r-empty"][value="a"]').checked, true);
        assert.equal(h.w.document.getElementById('num-1').value, '512', 'Apply empty must never overwrite filled number input');

        // Now emptyVerifiedCount === 0, replaceableFilledCount === 1 (p-num) -> primary becomes calm "Заменить всё (1)"
        assert.equal(applyBtn.disabled, false);
        assert.equal(applyBtn.textContent, 'Заменить всё (1)');
        assert.equal(applyBtn.getAttribute('data-variant'), 'replace');

        // Open inline confirmation -> simulate fresh manual edit on num-1 AFTER opening confirmation -> must skip!
        applyBtn.click();
        assert.equal(sr.querySelector('[data-testid="replace-confirm-bar"]').getAttribute('data-open'), 'true');
        assert.equal(sr.querySelector('[data-testid="replace-confirm-title"]').textContent, 'Заменим 1 заполненный');
        h.w.document.getElementById('num-1').value = '999';
        sr.querySelector('[data-testid="confirm-replace-btn"]').click();
        await new Promise((r) => setTimeout(r, 80));
        assert.equal(h.w.document.getElementById('num-1').value, '999', 'fresh manual edit after confirmation open must NOT be overwritten');

        // Re-open confirmation without modifying -> confirm -> replaces 999 -> 1024 AND returns real bulk undoToken!
        h.api.renderShadowStick(stats, qs);
        applyBtn.click();
        sr.querySelector('[data-testid="confirm-replace-btn"]').click();
        await new Promise((r) => setTimeout(r, 20));
        assert.equal(h.w.document.getElementById('num-1').value, '1024');

        // All verified now match DOM -> calm disabled status "Всё вставлено"
        assert.equal(applyBtn.disabled, true);
        assert.equal(applyBtn.textContent, 'Всё вставлено');
        assert.equal(applyBtn.getAttribute('data-variant'), 'done');

        // Footer bulk Undo button restores 1024 -> 999!
        const footerUndo = sr.querySelector('[data-testid="footer-undo-btn"]');
        assert.equal(footerUndo.style.display, 'inline-block');
        footerUndo.click();
        await new Promise((r) => setTimeout(r, 20));
        assert.equal(h.w.document.getElementById('num-1').value, '999', 'bulk Undo restores original value');
    } finally {
        h.close();
    }
});

// =============================================================================
// 2. Agile Q2 Dedupe (verified vs fallback + slot isolation), compact rows & real Undo
// =============================================================================
test('v3.3.1 #2: deduplicates verified vs fallback without merging distinct slots, keeps applied rows compact, and enforces real Undo with manual-edit protection', async () => {
    const html = `
        <div class="problem" data-problem-id="p-agile">
            <p>Какие утверждения соответствуют ценностям Agile?</p>
            <fieldset class="choicegroup">
                <label><input type="checkbox" name="ag" value="1"> Сотрудничество с заказчиком важнее согласования условий контракта.</label>
                <label><input type="checkbox" name="ag" value="2"> Готовность к изменениям важнее следования первоначальному плану.</label>
                <label><input type="checkbox" name="ag" value="3"> Люди и взаимодействие важнее процессов и инструментов.</label>
                <label><input type="checkbox" name="ag" value="4"> Работающий продукт важнее исчерпывающей документации.</label>
                <label><input type="checkbox" name="ag" value="5"> Строгое следование контракту важнее общения.</label>
            </fieldset>
        </div>`;

    const h = mountOpenEduHarness(html);
    try {
        const qs = h.api.parseQuestions();
        const q = qs[0];

        // 4 verified + 1 exact duplicate in fallback + 1 genuinely new fallback
        const stats = {
            [q.questionKey]: {
                matchSource: 'exact',
                verifiedAnswers: [
                    { answerKey: 'v1', answerText: 'Сотрудничество с заказчиком важнее согласования условий контракта.', count: 1 },
                    { answerKey: 'v2', answerText: 'Готовность к изменениям важнее следования первоначальному плану.', count: 1 },
                    { answerKey: 'v3', answerText: 'Люди и взаимодействие важнее процессов и инструментов.', count: 1 },
                    { answerKey: 'v4', answerText: 'Работающий продукт важнее исчерпывающей документации.', count: 1 }
                ],
                fallbackAnswers: [
                    { answerKey: 'fb_dup', answerText: 'Сотрудничество с заказчиком важнее согласования условий контракта', count: 3 },
                    { answerKey: 'fb_new', answerText: 'Строгое следование контракту важнее общения.', count: 1 }
                ]
            }
        };

        // Slot-aware dedupe check: identical text in DIFFERENT fields/slots MUST NOT be collapsed
        const slotBuckets = h.api.getShadowQuestionSafeBuckets({
            verifiedAnswers: [{ answerKey: 's1', answerText: 'Да', slotKey: 'field_1', count: 2 }],
            fallbackAnswers: [{ answerKey: 's2', answerText: 'Да', slotKey: 'field_2', count: 1 }],
            incorrectAnswers: []
        });
        assert.equal(slotBuckets.verified.length, 1);
        assert.equal(slotBuckets.fallback.length, 1, 'same label on distinct slot/field must NOT be merged');

        const ui = h.api.ensureShadowStickUI();
        ui.openPanel();
        h.api.renderShadowStick(stats, qs);
        const sr = ui.getShadowRoot();

        // Rendered rows: 4 verified + 1 genuinely new fallback = 5 (ZERO duplicate of option 1!)
        const card = sr.querySelector(`[data-question-id="${q.questionKey}"]`);
        const rows = card.querySelectorAll('.ms-answer');
        assert.equal(rows.length, 5);
        assert.equal(card.querySelectorAll('.ms-answer[data-source="verified"]').length, 4);
        assert.equal(card.querySelectorAll('.ms-answer[data-source="fallback"]').length, 1);
        // Verified count preserved (1, NOT artificially summed with fallback count 3)
        assert.equal(rows[0].querySelector('[data-testid="answer-count"]').textContent, '1');

        // Apply all 4 verified via group button
        card.querySelector('[data-testid="card-apply-question-btn"]').click();
        await new Promise((r) => setTimeout(r, 80));

        // Zero per-answer "Вставлено" text lines and ZERO per-answer "Отменить" buttons!
        const verifiedRows = Array.from(card.querySelectorAll('.ms-answer[data-source="verified"]'));
        verifiedRows.forEach((row) => {
            assert.equal(row.querySelector('[data-testid="apply-answer-btn"]').getAttribute('data-applied'), 'true');
            assert.equal(row.querySelector('[data-testid="answer-meta"]').getAttribute('data-visible'), 'false');
            assert.equal(row.querySelector('[data-testid="undo-answer-btn"]'), null);
        });
        // Exactly ONE question-level Undo button!
        const qUndoBtns = card.querySelectorAll('[data-testid="undo-question-btn"]');
        assert.equal(qUndoBtns.length, 1);
        assert.equal(qUndoBtns[0].style.display, 'inline-block');

        // If user manually edits a checkbox AFTER apply, Undo MUST NOT overwrite manual edit and MUST NOT fake success!
        const cb5 = h.w.document.querySelector('input[value="5"]');
        cb5.checked = true;
        qUndoBtns[0].click();
        await new Promise((r) => setTimeout(r, 40));
        assert.equal(cb5.checked, true, 'manual edit after apply must be preserved');
        assert.equal(h.w.document.querySelector('input[value="1"]').checked, true, 'applied checkbox stays untouched when undo rejected');
        assert.equal(sr.querySelector('[data-testid="apply-all-status"]').textContent, 'Ответ уже изменён вручную');
    } finally {
        h.close();
    }
});

test('v3.3.1 #2b: MoodushStickUI never enables Undo without undoToken and never fakes success when onUndo returns false', async () => {
    const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://courses.openedu.ru/test' });
    dom.window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
    const ui = MoodushStickUI.createMoodushStickUI({
        document: dom.window.document,
        initialOpen: true,
        onApplyQuestion: () => ({ ok: true, appliedCount: 2, totalCount: 2 }), // NO undoToken!
        onApplyAnswer: () => ({ ok: true, appliedCount: 1, totalCount: 1, undoToken: 'bad-tok' }),
        onUndo: () => false
    });
    try {
        ui.setQuestions([{
            id: 'q1',
            number: 1,
            allowsMultipleAnswers: true,
            prompt: 'Тест Undo',
            answers: [
                { id: 'v1', text: 'A', source: 'verified', count: 2 },
                { id: 'v2', text: 'B', source: 'verified', count: 2 }
            ]
        }]);
        const sr = ui.getShadowRoot();
        const card = sr.querySelector('[data-question-id="q1"]');
        card.querySelector('[data-testid="card-apply-question-btn"]').click();
        assert.equal(card.querySelector('[data-testid="undo-question-btn"]').style.display, 'none', 'no undoToken -> no Undo button');

        // Now apply single answer with token, but onUndo returns false -> UI MUST NOT clear applied status or say Отменено!
        card.querySelector('[data-answer-id="v1"] [data-testid="apply-answer-btn"]').click();
        const undoBtn = card.querySelector('[data-testid="undo-question-btn"]');
        assert.equal(undoBtn.style.display, 'inline-block');
        undoBtn.click();
        assert.equal(sr.querySelector('[data-testid="apply-all-status"]').textContent, 'Не удалось отменить');
        assert.equal(card.querySelector('[data-answer-id="v1"] [data-testid="apply-answer-btn"]').getAttribute('data-applied'), 'true');
    } finally {
        ui.destroy();
        dom.window.close();
    }
});

// =============================================================================
// 3. Inline Wand Placement (skip generic instruction, never above Submit) & Contrast
// =============================================================================
test('v3.3.1 #3: inline wand mounts next to real question prompt (skipping generic instruction), falls back before choicegroup, has opacity 1 and host surface detection', () => {
    const html = `
        <div class="problem" data-problem-id="p-prompt">
            <p class="generic-inst">Выберите правильный вариант ответа</p>
            <p class="real-prompt">Что в первую очередь должно быть у человека, который желает применять Agile?</p>
            <fieldset class="choicegroup">
                <label><input type="radio" name="ag1" value="a"> соответствующий бэкграунд</label>
                <label><input type="radio" name="ag1" value="b"> умение выходить из зоны комфорта</label>
            </fieldset>
            <div class="action"><button class="submit">Отправить</button></div>
        </div>
        <div class="problem" data-problem-id="p-noprompt">
            <p class="only-generic">Выберите один или несколько вариантов ответа</p>
            <fieldset class="choicegroup" id="cg-fallback">
                <label><input type="checkbox" name="fb1" value="a"> Вариант 1</label>
                <label><input type="checkbox" name="fb1" value="b"> Вариант 2</label>
            </fieldset>
            <div class="action"><button class="submit">Отправить</button></div>
        </div>`;

    const h = mountOpenEduHarness(html);
    try {
        const qs = h.api.parseQuestions();
        assert.equal(qs.length, 2);
        const ui = h.api.ensureShadowStickUI();
        h.api.renderShadowStick({
            [qs[0].questionKey]: {
                matchSource: 'exact',
                verifiedAnswers: [{ answerKey: qs[0].options[1].answerKey, answerText: 'умение выходить из зоны комфорта', count: 5 }]
            }
        }, qs);

        const realPromptEl = h.w.document.querySelector('.real-prompt');
        const genericInstEl = h.w.document.querySelector('.generic-inst');
        const host0 = realPromptEl.querySelector(hostSelector(realPromptEl, 'inline'));
        assert.ok(host0, 'inline wand host mounts inside real prompt element');
        assert.equal(genericInstEl.querySelector(hostSelector(genericInstEl, 'inline')), null, 'generic instruction skipped');
        assert.equal(host0.getAttribute('data-page-surface'), 'light');

        // Fallback question without real prompt: host mounts BEFORE #cg-fallback (NOT at bottom above Отправить!)
        const cgFallback = h.w.document.getElementById('cg-fallback');
        const prevSibling = cgFallback.previousElementSibling;
        assert.ok(prevSibling && prevSibling.matches(hostSelector(prevSibling, 'inline')), 'fallback mounts directly before choicegroup');

        // CSS rule has opacity: 1 (not 0.42)
        const shadowCss = fs.readFileSync(path.join(REPO, 'css/widgets/moodush_stick_shadow.css'), 'utf8');
        assert.ok(!shadowCss.includes('opacity: 0.42'), 'ghosted opacity 0.42 removed');
        assert.match(shadowCss, /\.ms-inline-trigger\s*\{[^}]*opacity:\s*1;/s);

        // Re-parsing completely ignores our inline trigger host!
        const reparsed = h.api.parseQuestions();
        assert.equal(reparsed[0].questionKey, qs[0].questionKey, 're-parsing ignores inline host and preserves questionKey');
    } finally {
        h.close();
    }
});

// =============================================================================
// 4 & 5. Visibility 3-state (open/collapsed/hidden), Hotkey in all 3 modes, Popup Tabs
// =============================================================================
test('v3.3.1 #4 & #5: 3-state visibility (Alt+S stealth toggle, Esc collapse, footer hotkey) + Popup stable platform rows, segmented OpenEdu|Moodle tabs, hotkey in all 3 modes', async () => {
    // Part A: OpenEdu 3-state visibility
    const h = mountOpenEduHarness('<div class="problem" data-problem-id="p1"><p>Тест?</p><label><input type="radio" name="r1" value="a"> Да</label></div>');
    try {
        const ui = h.api.ensureShadowStickUI();
        ui.openPanel();
        const sr = ui.getShadowRoot();
        assert.equal(sr.querySelector('[data-testid="footer-hotkey-hint"] kbd').textContent, 'Alt+S');
        assert.ok(sr.querySelector('[data-testid="footer-hotkey-hint"]').textContent.includes('скрыть'));

        // Esc in open -> collapsed (edge strip visible, NOT hidden!)
        h.w.document.dispatchEvent(new h.w.KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
        assert.equal(ui.getState().isOpen, false);
        assert.equal(ui.isHidden(), false);
        assert.equal(sr.querySelector('[data-testid="stick-toggle"]').getAttribute('data-hidden'), 'false');

        // Alt+S in collapsed -> hidden (full exam stealth, never pops open!)
        h.w.document.dispatchEvent(new h.w.KeyboardEvent('keydown', { key: 's', code: 'KeyS', altKey: true, bubbles: true }));
        assert.equal(ui.isHidden(), true);
        assert.equal(ui.getState().isOpen, false);
        assert.equal(sr.querySelector('[data-testid="stick-toggle"]').getAttribute('data-hidden'), 'true');

        // Alt+S in hidden -> open (returns everything & immediately opens panel!)
        h.w.document.dispatchEvent(new h.w.KeyboardEvent('keydown', { key: 's', code: 'KeyS', altKey: true, bubbles: true }));
        assert.equal(ui.isHidden(), false);
        assert.equal(ui.getState().isOpen, true);

        // Alt+S in open -> hidden
        h.w.document.dispatchEvent(new h.w.KeyboardEvent('keydown', { key: 's', code: 'KeyS', altKey: true, bubbles: true }));
        assert.equal(ui.isHidden(), true);
    } finally {
        h.close();
    }

    // Part B: Popup stable order (Moodle active tab), segmented tabs, hotkey always visible in all 3 modes, contextual Show only when hidden=true
    const p = await mountPopupHarness(
        { openedu: { mode: 'stick', collapsedMode: 'hidden', stickHotkey: 'Alt+KeyS' }, platforms: { openedu: { enabled: false }, moodle: { enabled: true } } },
        {
            tab: { id: 77, url: 'https://moodle.example.edu/mod/quiz/attempt.php?attempt=1' },
            pingResponse: { platform: 'moodle', host: 'moodle.example.edu', enabled: true, canShow: true, hidden: false }
        }
    );
    try {
        const doc = p.w.document;
        // 1. Fixed stable row order: OpenEdu FIRST, Moodle SECOND, Stepik THIRD (never reordered even on Moodle tab!)
        const rowIds = Array.from(doc.querySelectorAll('#platformList .platform-row')).map((r) => r.getAttribute('data-platform'));
        assert.deepEqual(rowIds, ['openedu', 'moodle', 'stepik']);
        assert.equal(doc.getElementById('openBadgeMoodle').classList.contains('hidden'), false, 'Moodle gets открыто badge');
        assert.equal(doc.getElementById('openBadgeOpenedu').classList.contains('hidden'), true);

        // 2. Permanent Show button is hidden when tab reports hidden: false
        assert.equal(doc.getElementById('showStickBtn').classList.contains('hidden'), true);
        assert.equal(doc.getElementById('hiddenStickStrip').classList.contains('hidden'), true);

        // 3. No duplicate platform tabs on main screen; toggling OpenEdu switch does NOT navigate away!
        assert.equal(doc.getElementById('platformTabs'), null, 'duplicate inline platform tabs removed in v3.4.0');
        doc.getElementById('toggleOpenedu').click();
        await new Promise((r) => setTimeout(r, 30));
        assert.equal(doc.getElementById('appScreen').classList.contains('hidden'), false, 'toggling platform switch on stays on main screen');
        doc.getElementById('toggleOpenedu').click();
        await new Promise((r) => setTimeout(r, 30));
        assert.equal(doc.getElementById('appScreen').classList.contains('hidden'), false, 'toggling platform switch off stays on main screen');

        // 4. Clicking OpenEdu gear opens dedicated OpenEdu subscreen; disabled notice appears while disabled; collapsedMode dropdown stays removed
        doc.getElementById('openeduGearBtn').click();
        await new Promise((r) => setTimeout(r, 30));
        assert.equal(doc.getElementById('openeduScreen').classList.contains('hidden'), false, 'OpenEdu subscreen opens');
        assert.equal(doc.getElementById('openeduDisabledHint').classList.contains('hidden'), false, 'disabled hint visible on OpenEdu subscreen');
        assert.equal(doc.getElementById('openeduCollapsedMode'), null, 'confusing collapsedMode dropdown removed');

        // 5. Hotkey field (#openeduHotkey) stays visible across ALL 3 modes: stick, assist, autoSolve
        const modeSelect = doc.getElementById('openeduMode');
        const hotkeyRow = doc.getElementById('openeduHotkeyRow');
        for (const mode of ['stick', 'assist', 'autoSolve']) {
            modeSelect.value = mode;
            modeSelect.dispatchEvent(new p.w.Event('change', { bubbles: true }));
            await new Promise((r) => setTimeout(r, 20));
            assert.equal(hotkeyRow.classList.contains('hidden'), false, `hotkey visible in mode=${mode}`);
            assert.equal(doc.getElementById('openeduHotkey').value, 'Alt+S');
        }
    } finally {
        p.close();
    }

    // Part C: Contextual "Палочка скрыта · Показать" appears ONLY when tab confirms hidden: true
    const pHidden = await mountPopupHarness({}, { tabHidden: true });
    try {
        const doc = pHidden.w.document;
        assert.equal(doc.getElementById('hiddenStickStrip').classList.contains('hidden'), false);
        assert.equal(doc.getElementById('showStickBtn').classList.contains('hidden'), false);
        doc.getElementById('showStickBtn').click();
        await new Promise((r) => setTimeout(r, 25));
        assert.equal(doc.getElementById('hiddenStickStrip').classList.contains('hidden'), true, 'strip hides immediately after restoring');
    } finally {
        pHidden.close();
    }
});

// =============================================================================
// 6. Free Panel Resize (pointer capture, clamping, keyboard, 639/640px, persist on commit) & Jump-to-Question
// =============================================================================
test('v3.3.1 #6: free panel resize with pointer capture, clamping, 639/640px boundary, commit-only persistence, and obvious jump-to-question button', () => {
    const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://courses.openedu.ru/test' });
    const w = dom.window;
    Object.defineProperty(w, 'innerWidth', { value: 1280, configurable: true, writable: true });
    Object.defineProperty(w, 'innerHeight', { value: 800, configurable: true, writable: true });
    w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

    const persistedSizes = [];
    const scrollCalls = [];
    const ui = MoodushStickUI.createMoodushStickUI({
        document: w.document,
        initialOpen: true,
        onPanelResize: (size) => persistedSizes.push(size),
        onScrollToQuestion: (q, meta) => {
            scrollCalls.push({ q, meta });
            return q.id !== 'q-missing';
        }
    });

    try {
        ui.setQuestions([
            { id: 'q-1', domId: 'd-1', frameId: 'f-1', number: 1, prompt: 'Первый вопрос', answers: [{ id: 'a1', text: 'Ответ 1', source: 'verified', count: 3 }] },
            { id: 'q-missing', number: 2, prompt: 'Удалённый вопрос', answers: [] }
        ]);
        const sr = ui.getShadowRoot();
        const panel = sr.querySelector('[data-testid="stick-panel"]');
        panel.getBoundingClientRect = () => ({ width: 336, height: 400, top: 14, right: 1266, bottom: 414, left: 930 });

        // Drag SW corner: dx = -124 (width +124 -> 460), dy = +160 (height +160 -> 560)
        const sw = sr.querySelector('[data-testid="resize-handle-sw"]');
        sw.dispatchEvent(new w.MouseEvent('pointerdown', { clientX: 930, clientY: 414, button: 0, bubbles: true }));
        sw.dispatchEvent(new w.MouseEvent('pointermove', { clientX: 806, clientY: 574, bubbles: true }));
        // Must NOT persist during pointermove!
        assert.equal(persistedSizes.length, 0, 'must not write storage on pointermove');
        assert.equal(panel.style.getPropertyValue('--ms-panel-width'), '460px');
        assert.equal(panel.style.getPropertyValue('--ms-panel-height'), '560px');
        assert.equal(panel.getAttribute('data-resized'), 'true');

        // Commit on pointerup -> persists ONCE!
        sw.dispatchEvent(new w.MouseEvent('pointerup', { clientX: 806, clientY: 574, bubbles: true }));
        assert.equal(persistedSizes.length, 1);
        assert.deepEqual(persistedSizes[0], { width: 460, height: 560 });
        assert.equal(sr.querySelector('[data-testid="reset-size-btn"]').style.display, 'inline-block');

        // Narrow viewport < 640px disables desktop variables without overwriting preferredPanelSize
        w.innerWidth = 639;
        w.dispatchEvent(new w.Event('resize'));
        assert.equal(panel.style.getPropertyValue('--ms-panel-width'), '');
        assert.deepEqual(ui.getPanelSize(), { width: 460, height: 560 }, 'mobile viewport preserves saved desktop size');

        // Back to desktop 640px -> clamps display to viewport - 28 (612px) while preserving preferred size
        w.innerWidth = 640;
        w.dispatchEvent(new w.Event('resize'));
        assert.equal(panel.style.getPropertyValue('--ms-panel-width'), '460px');

        // Keyboard resize & Home reset
        sw.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
        assert.equal(ui.getPanelSize(), null);
        assert.equal(persistedSizes[persistedSizes.length - 1], null);

        // Unified Jump-to-Question button with aria-label, frameId/domId, and missing-target message
        const jump1 = sr.querySelector('[data-question-id="q-1"] [data-testid="jump-question-btn"]');
        assert.equal(jump1.tagName, 'BUTTON');
        assert.equal(jump1.getAttribute('aria-label'), 'Перейти к вопросу 1');
        jump1.click();
        assert.equal(scrollCalls.length, 1);
        assert.equal(scrollCalls[0].meta.frameId, 'f-1');
        assert.equal(scrollCalls[0].meta.domId, 'd-1');

        const jumpMissing = sr.querySelector('[data-question-id="q-missing"] [data-testid="jump-question-btn"]');
        jumpMissing.click();
        assert.equal(sr.querySelector('[data-testid="apply-all-status"]').textContent, 'Вопрос не найден на странице');
    } finally {
        ui.destroy();
        dom.window.close();
    }
});

// =============================================================================
// Round 2 Review Regression Tests (ALL 3 P0 + ALL 9 P1 + ALL 5 P2)
// =============================================================================

test('P0-1: MatchingTableVueApp filled hidden input is detected, protected from Применить пустые, replaced via Заменить всё, and restored cleanly via Undo; drag widget excluded from bulk', async () => {
    const initialData = JSON.stringify({
        table: [
            [{ isFixed: true, value: ['Строка 1'] }, { id: 'cell1', isFixed: false }]
        ],
        answers: [
            { id: 'a1', title: 'Ответ 1' },
            { id: 'a2', title: 'Ответ 2' }
        ]
    }).replace(/"/g, '&quot;');
    const html = `
        <div class="problems-wrapper" data-problem-id="p-match-p01">
            <div class="problem">
                <p>Сопоставьте строку с верным ответом</p>
                <div class="adv-app" data-type="MatchingTableVueApp" data-initial-data="${initialData}">
                    <table class="matching-table">
                        <tr><th>Категория</th><th>Ответ</th></tr>
                        <tr><td>Строка 1</td><td id="cell1" class="conf-answers-place conf-inputable input-place"><div class="answer" id="a2">Ответ 2</div></td></tr>
                    </table>
                    <div class="answers"><div class="answer" id="a1">Ответ 1</div></div>
                </div>
                <div id="matching_table_input"><input type="hidden" name="input_m1" value='{"answer":{"cell1":"a2"}}'></div>
            </div>
        </div>
        <div class="problems-wrapper" data-problem-id="p-drag-excluded">
            <div class="problem">
                <p>Перетащите элемент</p>
                <div class="drag-matching-container">
                    <table class="drag-table"><tr><td>Позиция 1</td><td id="dc1" class="cell"></td></tr></table>
                    <div id="allAnswers"><div class="dragAnswer" id="da1">Карточка 1</div></div>
                    <textarea name="drag_in"></textarea>
                </div>
            </div>
        </div>`;

    const h = mountOpenEduHarness(html);
    try {
        const qs = h.api.parseQuestions();
        assert.equal(qs.length, 2);
        const qMatch = qs.find((q) => String(q.prompt || '').includes('Сопоставьте'));
        const qDrag = qs.find((q) => String(q.prompt || '').includes('Перетащите'));
        assert.ok(qMatch && qDrag);
        const hiddenInput = h.w.document.querySelector('#matching_table_input input[type="hidden"]');

        assert.equal(h.api.questionHasAnyUserAnswer(qMatch), true, 'filled hidden matching input counts as answered');
        const stats = {
            [qMatch.questionKey]: {
                matchSource: 'exact',
                verifiedAnswers: [{ answerKey: 'match:cell1:a1', answerText: 'Строка 1: Ответ 1', count: 6 }]
            },
            [qDrag.questionKey]: {
                matchSource: 'exact',
                verifiedAnswers: [{ answerKey: 'drag:dc1:da1', answerText: 'Позиция 1: Карточка 1', count: 4 }]
            }
        };

        const planMatch = h.api.inspectQuestionVerifiedPlan(qMatch, { verifiedAnswers: stats[qMatch.questionKey].verifiedAnswers, fallbackAnswers: [], incorrectAnswers: [] }, stats[qMatch.questionKey]);
        assert.equal(planMatch.hasExistingValue, true);
        assert.equal(planMatch.alreadyMatchesVerified, false);
        assert.equal(planMatch.canApplyEmpty, false, 'filled matching must NOT be in Применить пустые');
        assert.equal(planMatch.canReplaceFilled, true);
        assert.ok(planMatch.stateSignature.includes('cell1=a2'), 'canonical signature captures hidden matching state');

        const planDrag = h.api.inspectQuestionVerifiedPlan(qDrag, { verifiedAnswers: stats[qDrag.questionKey].verifiedAnswers, fallbackAnswers: [], incorrectAnswers: [] }, stats[qDrag.questionKey]);
        assert.equal(planDrag.canApplyEmpty, false, 'drag widget excluded from bulk write');
        assert.equal(planDrag.canReplaceFilled, false, 'drag widget excluded from bulk replace');

        h.api.renderShadowStick(stats, qs);
        const ui = h.api.ensureShadowStickUI();
        ui.openPanel();
        const sr = ui.getShadowRoot();
        const applyBtn = sr.querySelector('[data-testid="apply-all-btn"]');
        assert.equal(applyBtn.textContent, 'Заменить всё (1)', 'only matching is replaceable, NOT empty');

        // Confirm Replace All -> overwrites a2 with a1 and provides working Undo
        applyBtn.click();
        sr.querySelector('[data-testid="confirm-replace-btn"]').click();
        await new Promise((r) => setTimeout(r, 30));
        assert.equal(JSON.parse(hiddenInput.value).answer.cell1, 'a1');
        // Q1 matching now matches verified, while Q2 drag widget is verified but excluded from bulk -> honest "Нет доступных" (P1-4)!
        assert.equal(applyBtn.textContent, 'Нет доступных', 'after replace, excluded drag widget prevents false "Всё вставлено"');

        const footerUndo = sr.querySelector('[data-testid="footer-undo-btn"]');
        assert.equal(footerUndo.style.display, 'inline-block', 'Undo available for MatchingTableVueApp');
        footerUndo.click();
        await new Promise((r) => setTimeout(r, 30));
        assert.equal(JSON.parse(hiddenInput.value).answer.cell1, 'a2', 'Undo restores backing hidden input');
        assert.ok(h.w.document.getElementById('cell1').contains(h.w.document.getElementById('a2')), 'Undo restores visual matching item');
    } finally {
        h.close();
    }
});

test('P0-3: select[multiple] compares full selectedOptions set, restores ALL selected options on Undo, and always verifies post-restore signature', async () => {
    const html = `
        <div class="problems-wrapper" data-problem-id="p-multi-sel">
            <div class="problem">
                <p>Выберите методы обработки данных</p>
                <div class="wrapper-problem-response">
                    <select id="msel" name="msel" multiple>
                        <option value="">-- выберите --</option>
                        <option value="comb" selected>скомбинировать</option>
                        <option value="pick" selected>отобрать</option>
                        <option value="design">спроектировать</option>
                    </select>
                </div>
            </div>
        </div>`;

    const h = mountOpenEduHarness(html);
    try {
        const [q] = h.api.parseQuestions();
        const sel = h.w.document.getElementById('msel');
        assert.equal(q.allowsMultipleAnswers, true);

        // 1. Verified is ONLY 1st option -> must NOT report alreadyMatchesVerified=true!
        const planOne = h.api.inspectQuestionVerifiedPlan(q, {
            verifiedAnswers: [{ answerKey: q.options[0].answerKey, answerText: 'скомбинировать', count: 5 }],
            fallbackAnswers: [],
            incorrectAnswers: []
        }, null);
        assert.equal(planOne.alreadyMatchesVerified, false, '2 selected != 1 verified');
        assert.equal(planOne.canReplaceFilled, true);

        // 2. Verified is BOTH selected options -> alreadyMatchesVerified=true!
        const planBoth = h.api.inspectQuestionVerifiedPlan(q, {
            verifiedAnswers: [
                { answerKey: q.options[0].answerKey, answerText: 'скомбинировать', count: 5 },
                { answerKey: q.options[1].answerKey, answerText: 'отобрать', count: 5 }
            ],
            fallbackAnswers: [],
            incorrectAnswers: []
        }, null);
        assert.equal(planBoth.alreadyMatchesVerified, true, 'exact 2-option set matches');
        assert.equal(planBoth.canReplaceFilled, false);

        // 3. Replace with "спроектировать", then Undo -> restores BOTH "скомбинировать" and "отобрать"!
        const replaceStats = {
            [q.questionKey]: {
                matchSource: 'exact',
                verifiedAnswers: [{ answerKey: q.options[2].answerKey, answerText: 'спроектировать', count: 9 }]
            }
        };
        h.api.renderShadowStick(replaceStats, [q]);
        const ui = h.api.ensureShadowStickUI();
        ui.openPanel();
        const sr = ui.getShadowRoot();
        sr.querySelector('[data-testid="apply-all-btn"]').click();
        sr.querySelector('[data-testid="confirm-replace-btn"]').click();
        await new Promise((r) => setTimeout(r, 30));
        assert.deepEqual(Array.from(sel.selectedOptions).map((o) => o.value), ['design']);

        sr.querySelector('[data-testid="footer-undo-btn"]').click();
        await new Promise((r) => setTimeout(r, 30));
        assert.deepEqual(Array.from(sel.selectedOptions).map((o) => o.value), ['comb', 'pick'], 'Undo restores ALL selected options');

        // 4. If select becomes disabled before Undo, post-restore signature check catches it (no fake "Отменено")
        sr.querySelector('[data-testid="apply-all-btn"]').click();
        sr.querySelector('[data-testid="confirm-replace-btn"]').click();
        await new Promise((r) => setTimeout(r, 30));
        sel.disabled = true;
        sr.querySelector('[data-testid="footer-undo-btn"]').click();
        await new Promise((r) => setTimeout(r, 30));
        assert.equal(sr.querySelector('[data-testid="apply-all-status"]').getAttribute('data-status'), 'error');
        assert.deepEqual(Array.from(sel.selectedOptions).map((o) => o.value), ['design']);
    } finally {
        h.close();
    }
});

test('P0-2 + P1-1 + P1-7 + P2-4: real cross-frame postMessage Replace All, PARAMEXT_UNDO_APPLY (single/batch/modified), mixed 19+1 merge without wiping Undo, and honest scroll ACK', async () => {
    const localProblems = Array.from({ length: 19 }, (_, idx) => `
        <div class="problems-wrapper" data-problem-id="p-local-${idx + 1}">
            <div class="problem">
                <fieldset>
                    <legend>Локальный вопрос ${idx + 1}</legend>
                    <label><input type="radio" name="loc_${idx + 1}" id="loc_${idx + 1}_0" value="a"> Верно ${idx + 1}</label>
                    <label><input type="radio" name="loc_${idx + 1}" id="loc_${idx + 1}_1" value="b"> Неверно ${idx + 1}</label>
                </fieldset>
            </div>
        </div>`).join('\n');

    const childHtml = `
        <div class="problems-wrapper" data-problem-id="p-iframe-20">
            <div class="problem">
                <fieldset>
                    <legend>Вопрос 20 из iframe</legend>
                    <label><input type="radio" name="ifr_20" id="r20_0" value="a"> Верный из iframe</label>
                    <label><input type="radio" name="ifr_20" id="r20_1" value="b" checked> Ручной из iframe</label>
                </fieldset>
            </div>
        </div>`;

    const parent = mountOpenEduHarness(`${localProblems}<iframe id="child-frame"></iframe><iframe id="other-frame"></iframe>`, { withPageMonitors: true });
    const child = mountOpenEduHarness(childHtml, { isChildFrame: true, withPageMonitors: true });

    try {
        parent.api.setCrossFrameApplyTimeoutMs(80);
        const childIframe = parent.w.document.getElementById('child-frame');
        const otherIframe = parent.w.document.getElementById('other-frame');
        let otherScrolled = 0;
        otherIframe.scrollIntoView = () => { otherScrolled += 1; };
        let childScrolled = 0;
        childIframe.scrollIntoView = () => { childScrolled += 1; };

        const parentProxy = {
            postMessage(data) {
                parent.w.dispatchEvent(new parent.w.MessageEvent('message', { data, origin: child.w.location.origin, source: childProxy }));
            }
        };
        const childProxy = {
            postMessage(data) {
                child.w.dispatchEvent(new child.w.MessageEvent('message', { data, origin: parent.w.location.origin, source: parentProxy }));
            }
        };
        Object.defineProperty(childIframe, 'contentWindow', { value: childProxy, configurable: true });
        child.w.__PARAMEXT_TOP_PROXY = parentProxy;

        // 1. Top frame renders its 19 local questions first
        const localQs = parent.api.parseQuestions();
        assert.equal(localQs.length, 19);
        const localStats = {};
        localQs.forEach((q, idx) => {
            localStats[q.questionKey] = {
                matchSource: 'exact',
                verifiedAnswers: [{ answerKey: q.options[0].answerKey, answerText: `Верно ${idx + 1}`, count: 5 }]
            };
        });
        parent.api.renderShadowStick(localStats, localQs);
        const ui = parent.api.ensureShadowStickUI();
        ui.openPanel();
        const sr = ui.getShadowRoot();

        // Apply Q1 locally so local Undo context is active
        const q1Row = sr.querySelector(`[data-question-id="${localQs[0].questionKey}"] [data-testid="apply-answer-btn"]`);
        q1Row.click();
        await new Promise((r) => setTimeout(r, 20));
        assert.equal(sr.querySelector('[data-testid="footer-undo-btn"]').style.display, 'inline-block');

        // 2. Child iframe parses Q20 and pushes PARAMEXT_OPENEDU_QUESTIONS_SYNC with canonical stateSignature
        const childQs = child.api.parseQuestions();
        assert.equal(childQs.length, 1);
        child.api.setIframeQuestionsCache(childQs);
        const childStats = {
            [childQs[0].questionKey]: {
                matchSource: 'exact',
                verifiedAnswers: [{ answerKey: childQs[0].options[0].answerKey, answerText: 'Верный из iframe', count: 7 }]
            }
        };
        child.api.setLastMergedStatsByQuestion(childStats);
        child.api.syncIframeStateToTop(childStats, childQs, { online: true, text: 'OK' });

        // P1-7: Mixed page MUST keep all 19 local questions + 1 iframe question (= 20) AND preserve local Undo!
        assert.equal(ui.getQuestions().length, 20, 'mixed sync preserves 19 local + 1 iframe = 20 questions');
        assert.equal(sr.querySelector('[data-testid="footer-undo-btn"]').style.display, 'inline-block', 'local Undo survives iframe sync');
        const q20Model = ui.getQuestions().find((m) => m.id === childQs[0].questionKey);
        assert.ok(q20Model && q20Model.stateSignature && !q20Model.stateSignature.startsWith('iframe:'), 'child sends canonical DOM stateSignature');
        assert.equal(q20Model.canReplaceFilled, true);

        // 3. P1-1 + P0-2: Replace All works across iframe WITHOUT false user_modified, and PARAMEXT_UNDO_APPLY restores r20_1!
        const waitForUndoReady = async (timeoutMs = 2000) => {
            const deadline = Date.now() + timeoutMs;
            while (Date.now() < deadline) {
                if (sr.querySelector('[data-testid="footer-undo-btn"]').style.display === 'inline-block') return;
                await new Promise((r) => setTimeout(r, 20));
            }
        };
        const waitForStatusNot = async (prevText, timeoutMs = 2000) => {
            const deadline = Date.now() + timeoutMs;
            while (Date.now() < deadline) {
                if (sr.querySelector('[data-testid="apply-all-status"]').textContent !== prevText) return;
                await new Promise((r) => setTimeout(r, 20));
            }
        };

        sr.querySelector('[data-testid="replace-all-btn"]').click();
        sr.querySelector('[data-testid="confirm-replace-btn"]').click();
        await waitForUndoReady();
        assert.equal(child.w.document.getElementById('r20_0').checked, true, 'iframe Q20 replaced to verified r20_0');
        assert.equal(child.w.document.getElementById('r20_1').checked, false);

        // Batch Undo restores BOTH local AND iframe Q20!
        const beforeBatchUndo = sr.querySelector('[data-testid="apply-all-status"]').textContent;
        sr.querySelector('[data-testid="footer-undo-btn"]').click();
        await waitForStatusNot(beforeBatchUndo);
        assert.equal(child.w.document.getElementById('r20_1').checked, true, 'PARAMEXT_UNDO_APPLY restored r20_1 in iframe');
        assert.equal(child.w.document.getElementById('r20_0').checked, false);

        // 4. Re-apply Q20 individually, then manually change it in child iframe -> Undo must reject with modified (NOT overwrite manual edit!)
        const q20Row = sr.querySelector(`[data-question-id="${childQs[0].questionKey}"] [data-testid="apply-answer-btn"]`);
        q20Row.click();
        await waitForUndoReady();
        assert.equal(child.w.document.getElementById('r20_0').checked, true);
        // Simulate manual edit in iframe
        child.w.document.getElementById('r20_1').checked = true;
        child.w.document.getElementById('r20_1').dispatchEvent(new child.w.Event('change', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 120));
        // Undo must fail with modified and preserve r20_1
        const beforeModUndo = sr.querySelector('[data-testid="apply-all-status"]').textContent;
        sr.querySelector('[data-testid="footer-undo-btn"]').click();
        await waitForStatusNot(beforeModUndo);
        assert.equal(child.w.document.getElementById('r20_1').checked, true, 'manual edit in iframe preserved on Undo rejection');
        assert.equal(sr.querySelector('[data-testid="apply-all-status"]').getAttribute('data-status'), 'error');

        // 5. P1-7: Mixed batch Undo where iframe detaches -> returns partial (NOT ok:true) and clears only restored local questions
        sr.querySelector('[data-testid="replace-all-btn"]').click();
        sr.querySelector('[data-testid="confirm-replace-btn"]').click();
        await waitForUndoReady();
        // Detach child iframe question block before batch Undo
        child.w.document.querySelector('[data-problem-id="p-iframe-20"]').remove();
        const beforePartialUndo = sr.querySelector('[data-testid="apply-all-status"]').textContent;
        sr.querySelector('[data-testid="footer-undo-btn"]').click();
        await waitForStatusNot(beforePartialUndo);
        assert.equal(sr.querySelector('[data-testid="apply-all-status"]').getAttribute('data-status'), 'partial', 'mixed batch Undo reports partial when iframe fails');
        assert.match(sr.querySelector('[data-testid="apply-all-status"]').textContent, /не удалось: 1/);

        // 6. P2-4: Cross-frame scroll ACK — unknown frameId must NOT scroll unrelated iframe and must report false
        const badScroll = await parent.api.requestScrollToQuestion({
            questionKey: 'missing-q',
            frameId: 'non-existent-frame',
            fromIframe: true
        });
        assert.equal(badScroll, false, 'unknown frameId returns false');
        assert.equal(otherScrolled, 0, 'must NOT scroll random unrelated iframe');
    } finally {
        child.close();
        parent.close();
    }
});

test('P1-2: maybeAutoApplyVerifiedAnswers protects manually answered question in assist AND autoSolve modes', async () => {
    const html = `
        <div class="problems-wrapper" data-problem-id="p-auto-skip">
            <div class="problem">
                <fieldset>
                    <legend>Вопрос с ручным ответом</legend>
                    <label><input type="radio" name="q7" id="r7_0" value="a"> Проверенный вариант</label>
                    <label><input type="radio" name="q7" id="r7_1" value="b" checked> Ручной выбор студента</label>
                </fieldset>
            </div>
        </div>`;

    for (const mode of ['assist', 'autoSolve']) {
        const h = mountOpenEduHarness(html, {
            settings: {
                backend: { openedu: { apiBaseUrl: 'https://api.example.test', apiToken: 'tok-331' } },
                openedu: { mode, stickHotkey: 'Alt+KeyS' }
            }
        });
        try {
            const [q] = h.api.parseQuestions();
            const stats = {
                [q.questionKey]: {
                    matchSource: 'exact',
                    verifiedAnswers: [{ answerKey: q.options[0].answerKey, answerText: 'Проверенный вариант', count: 10 }]
                }
            };
            const summary = await h.api.maybeAutoApplyVerifiedAnswers([q], stats);
            assert.equal(summary.appliedCount, 0, `${mode}: must NOT overwrite manual answer`);
            assert.equal(summary.readyCount, 0, `${mode}: skipped manual answer must NOT count as ready for auto-submit`);
            assert.equal(summary.skippedCount, 1, `${mode}: reports skippedCount=1`);
            assert.equal(h.w.document.getElementById('r7_1').checked, true, `${mode}: manual choice preserved`);
            assert.equal(h.w.document.getElementById('r7_0').checked, false);
        } finally {
            h.close();
        }
    }
});

test('P1-3: normalizeAnswerStatsList -> renderShadowStick preserves identical "Да" across distinct slots/fields', () => {
    const html = `
        <div class="problems-wrapper" data-problem-id="p-slots">
            <div class="problem">
                <p>Выберите ответы в двух полях</p>
                <div class="wrapper-problem-response">
                    <div class="multi-inputs-group">
                        <select id="f1" name="f1"><option value="">--</option><option value="y1">Да</option><option value="n1">Нет</option></select>
                        <select id="f2" name="f2"><option value="">--</option><option value="y2">Да</option><option value="n2">Нет</option></select>
                    </div>
                </div>
            </div>
        </div>`;

    const h = mountOpenEduHarness(html);
    try {
        const [q] = h.api.parseQuestions();
        const rawVerified = h.api.normalizeAnswerStatsList([
            { answerKey: 'A', answerText: 'Да', slotKey: 'f1', orderIndex: 0, count: 5 },
            { answerKey: 'B', answerText: 'Да', slotKey: 'f2', orderIndex: 1, count: 5 }
        ]);
        assert.equal(rawVerified.length, 2);
        assert.equal(rawVerified[0].slotKey, 'f1', 'normalizeAnswerStatsList preserves slotKey');
        assert.equal(rawVerified[1].slotKey, 'f2');

        h.api.renderShadowStick({
            [q.questionKey]: {
                matchSource: 'exact',
                verifiedAnswers: rawVerified,
                fallbackAnswers: [{ answerKey: 'A', answerText: 'Да', slotKey: 'f1', orderIndex: 0, count: 2 }]
            }
        }, [q]);
        const ui = h.api.ensureShadowStickUI();
        const model = ui.getQuestions()[0];
        assert.equal(model.answers.length, 2, 'both distinct slot "Да" answers survive full pipeline; duplicate in f1 removed');
        assert.notEqual(model.answers[0].id, model.answers[1].id, 'distinct slots get distinct answer IDs');
    } finally {
        h.close();
    }
});

test('P1-4 + P1-5: partially disabled checkbox group blocks false full ok, and partial 3/4 marks ONLY 3 rows with working Undo', async () => {
    const html = `
        <div class="problems-wrapper" data-problem-id="p-extra-locked">
            <div class="problem">
                <fieldset class="choicegroup">
                    <legend>Группа с лишним disabled checkbox</legend>
                    <label><input type="checkbox" name="el_grp" id="el1" value="a"> Цель 1</label>
                    <label><input type="checkbox" name="el_grp" id="el2" value="b"> Цель 2</label>
                    <label><input type="checkbox" name="el_grp" id="el3" value="c" checked disabled> Заблокированный лишний</label>
                </fieldset>
            </div>
        </div>
        <div class="problems-wrapper" data-problem-id="p-partial-34">
            <div class="problem">
                <fieldset class="choicegroup">
                    <legend>Группа partial 3 из 4</legend>
                    <label><input type="checkbox" name="p_grp" id="p1" value="1"> Пункт 1</label>
                    <label><input type="checkbox" name="p_grp" id="p2" value="2"> Пункт 2</label>
                    <label><input type="checkbox" name="p_grp" id="p3" value="3"> Пункт 3</label>
                    <label><input type="checkbox" name="p_grp" id="p4" value="4" disabled> Пункт 4 (locked)</label>
                </fieldset>
            </div>
        </div>`;

    const h = mountOpenEduHarness(html);
    try {
        const [qLocked, qPartial] = h.api.parseQuestions();
        const stats = {
            [qLocked.questionKey]: {
                matchSource: 'exact',
                verifiedAnswers: [
                    { answerKey: qLocked.options[0].answerKey, answerText: 'Цель 1', count: 5 },
                    { answerKey: qLocked.options[1].answerKey, answerText: 'Цель 2', count: 5 }
                ]
            },
            [qPartial.questionKey]: {
                matchSource: 'exact',
                verifiedAnswers: qPartial.options.map((o) => ({ answerKey: o.answerKey, answerText: o.answerText, count: 5 }))
            }
        };

        // P1-4: Extra checked+disabled checkbox makes plan locked (no endless Заменить всё (1) loop!)
        const lockedPlan = h.api.inspectQuestionVerifiedPlan(qLocked, {
            verifiedAnswers: stats[qLocked.questionKey].verifiedAnswers,
            fallbackAnswers: [],
            incorrectAnswers: []
        }, stats[qLocked.questionKey]);
        assert.equal(lockedPlan.isLocked, true);
        assert.equal(lockedPlan.canReplaceFilled, false);
        const directRes = h.api.applyAnswersToQuestion(qLocked, stats[qLocked.questionKey].verifiedAnswers, 'set-all');
        assert.equal(directRes, false, 'cannot report ok=true when extra disabled checkbox remains checked');

        // P1-5: Partial 3/4 via group button marks ONLY the 3 applied rows and provides working Undo!
        h.api.renderShadowStick(stats, [qLocked, qPartial]);
        const ui = h.api.ensureShadowStickUI();
        ui.openPanel();
        const sr = ui.getShadowRoot();
        const partialCard = sr.querySelector(`[data-question-id="${qPartial.questionKey}"]`);
        partialCard.querySelector('[data-testid="card-apply-question-btn"]').click();
        await new Promise((r) => setTimeout(r, 30));

        assert.equal(partialCard.querySelector('[data-testid="question-apply-status"]').textContent, 'Вставлено 3 из 4');
        const appliedRows = partialCard.querySelectorAll('[data-testid="apply-answer-btn"][data-applied="true"]');
        assert.equal(appliedRows.length, 3, 'ONLY the 3 actually applied rows get ✓');
        const qUndoBtn = partialCard.querySelector('[data-testid="undo-question-btn"]');
        assert.equal(qUndoBtn.style.display, 'inline-block', 'Undo button is enabled on partial 3/4');

        qUndoBtn.click();
        await new Promise((r) => setTimeout(r, 30));
        assert.equal(h.w.document.getElementById('p1').checked, false, 'partial Undo unchecks p1');
        assert.equal(h.w.document.getElementById('p2').checked, false, 'partial Undo unchecks p2');
        assert.equal(h.w.document.getElementById('p3').checked, false, 'partial Undo unchecks p3');
    } finally {
        h.close();
    }
});

test('P1-6: frozen confirm plan rejects verified answer change A -> C between open and confirm', async () => {
    const html = `
        <div class="problems-wrapper" data-problem-id="p-frozen">
            <div class="problem">
                <fieldset>
                    <legend>Вопрос для проверки заморозки плана</legend>
                    <label><input type="radio" name="fz" id="fz_a" value="a"> Вариант A</label>
                    <label><input type="radio" name="fz" id="fz_b" value="b" checked> Вариант B</label>
                    <label><input type="radio" name="fz" id="fz_c" value="c"> Вариант C</label>
                </fieldset>
            </div>
        </div>`;

    const h = mountOpenEduHarness(html);
    try {
        const [q] = h.api.parseQuestions();
        const statsA = {
            [q.questionKey]: {
                matchSource: 'exact',
                verifiedAnswers: [{ answerKey: q.options[0].answerKey, answerText: 'Вариант A', count: 5 }]
            }
        };
        const statsC = {
            [q.questionKey]: {
                matchSource: 'exact',
                verifiedAnswers: [{ answerKey: q.options[2].answerKey, answerText: 'Вариант C', count: 9 }]
            }
        };
        h.api.renderShadowStick(statsA, [q]);
        const ui = h.api.ensureShadowStickUI();
        ui.openPanel();
        const sr = ui.getShadowRoot();

        // Open confirm when verified is A
        sr.querySelector('[data-testid="apply-all-btn"]').click();
        assert.equal(sr.querySelector('[data-testid="replace-confirm-bar"]').getAttribute('data-open'), 'true');

        // Backend changes verified from A -> C before user clicks confirm!
        h.api.renderShadowStick(statsC, [q]);
        // Click confirm button even if invoked programmatically -> must NOT write C!
        sr.querySelector('[data-testid="confirm-replace-btn"]').click();
        await new Promise((r) => setTimeout(r, 30));
        assert.equal(h.w.document.getElementById('fz_c').checked, false, 'stale confirm must NEVER silently write changed verified C');
        assert.equal(h.w.document.getElementById('fz_b').checked, true, 'original manual choice B untouched');
    } finally {
        h.close();
    }
});

test('P1-8: real parseQuestions discovers input[type=number] and invalid "1,5" never clears existing "512"', () => {
    const html = `
        <div class="problems-wrapper" data-problem-id="p-num-real">
            <div class="problem">
                <p>Сколько байт в половине килобайта?</p>
                <div class="wrapper-problem-response">
                    <input type="number" id="num512" name="num512" value="512">
                </div>
            </div>
        </div>`;

    const h = mountOpenEduHarness(html);
    try {
        const qs = h.api.parseQuestions();
        assert.equal(qs.length, 1, 'real parseQuestions detects input[type="number"]');
        const q = qs[0];
        const numInput = h.w.document.getElementById('num512');

        const badPlan = h.api.inspectQuestionVerifiedPlan(q, {
            verifiedAnswers: [{ answerKey: 'bad_comma', answerText: '1,5', count: 5 }],
            fallbackAnswers: [],
            incorrectAnswers: []
        }, null);
        assert.equal(badPlan.isLocked, true, 'non-HTML number "1,5" rejected by planner');
        assert.equal(badPlan.canReplaceFilled, false);

        const ok = h.api.applyAnswersToQuestion(q, [{ answerKey: 'bad_comma', answerText: '1,5' }], 'set-all');
        assert.equal(ok, false);
        assert.equal(numInput.value, '512', 'invalid "1,5" must NEVER wipe existing 512 to empty string');
    } finally {
        h.close();
    }
});

test('P1-9: inline wand never anchors into post-answer attempts text ("Вы использовали 1 из 2 попыток") or score=0 node', () => {
    const html = `
        <div class="problem" data-problem-id="p-attempts-below">
            <p>Выберите правильный вариант ответа</p>
            <fieldset class="choicegroup" id="cg-p19">
                <label><input type="radio" name="p19" value="a"> Да</label>
                <label><input type="radio" name="p19" value="b"> Нет</label>
            </fieldset>
            <p class="attempts-note">Вы использовали 1 из 2 попыток</p>
            <div class="action"><button class="submit">Отправить</button></div>
        </div>`;

    const h = mountOpenEduHarness(html);
    try {
        const [q] = h.api.parseQuestions();
        const block = h.w.document.getElementById('cg-p19');
        const placement = h.api.resolveInlineTriggerPlacement(q, block);
        assert.ok(placement && placement.anchorEl);
        const attemptsEl = h.w.document.querySelector('.attempts-note');
        assert.notEqual(placement.anchorEl, attemptsEl, 'must NEVER anchor into post-answer attempts paragraph');
        assert.equal(placement.placement, 'before', 'falls back strictly before choicegroup');
        assert.equal(placement.referenceNode, block);
    } finally {
        h.close();
    }
});

test('P2-1 + P2-2 + P2-3 + P2-5: Esc auto-search & <dialog open>, inline-from-collapsed opens panel, cold-start 639->1250 resize, left-only max-height, stickCollapsedMode migration, 1-row header + dual bulk row', async () => {
    // P2-3: legacy stickCollapsedMode migration
    const mig1 = SettingsFacade.normalizeSettings({ openedu: { stickCollapsedMode: 'hidden' } });
    assert.equal(mig1.openedu.collapsedMode, 'hidden');
    const mig2 = SettingsFacade.normalizeSettings({ stickCollapsedMode: 'hidden' });
    assert.equal(mig2.openedu.collapsedMode, 'hidden');

    // P2-5: popup single "Платформы" block & Escape message on OpenEdu subscreen
    const p = await mountPopupHarness({ openedu: { mode: 'stick', stickHotkey: 'Alt+KeyS' } });
    try {
        assert.equal(p.w.document.querySelector('#platformsBlock .group-title').textContent.trim(), 'Платформы');
        p.w.document.getElementById('openeduGearBtn').click();
        const hkInput = p.w.document.getElementById('openeduHotkey');
        hkInput.dispatchEvent(new p.w.KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
        assert.equal(p.w.document.getElementById(hkInput.getAttribute('aria-describedby')).textContent, 'Esc зарезервирован');
        assert.equal(p.w.document.getElementById('openeduSaveStatus').textContent, '');
    } finally {
        p.close();
    }

    // P2-1 + P2-2 + P2-5 (Stick UI)
    const dom = new JSDOM('<!doctype html><html><body><div id="a1">Q1</div><dialog id="lms-dlg"></dialog></body></html>', {
        url: 'https://courses.openedu.ru/test'
    });
    const w = dom.window;
    Object.defineProperty(w, 'innerWidth', { value: 639, configurable: true, writable: true });
    Object.defineProperty(w, 'innerHeight', { value: 800, configurable: true, writable: true });
    w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

    const persisted = [];
    const ui = MoodushStickUI.createMoodushStickUI({
        document: w.document,
        initialOpen: false,
        onApplyAll: () => ({ ok: true, appliedCount: 1, totalCount: 1 }),
        onPanelResize: (s) => persisted.push(s)
    });

    try {
        // Cold-start size load at 639px -> expanding to 1250px restores FULL 770x700!
        ui.setPanelSize({ width: 770, height: 700 }, { silent: true });
        const sr = ui.getShadowRoot();
        const panel = sr.querySelector('[data-testid="stick-panel"]');
        assert.equal(panel.style.getPropertyValue('--ms-panel-width'), '', 'mobile < 640 ignores custom width');
        w.innerWidth = 1250;
        w.dispatchEvent(new w.Event('resize'));
        assert.equal(panel.style.getPropertyValue('--ms-panel-width'), '770px', 'expanding 639->1250 restores full 770px');
        assert.equal(panel.style.getPropertyValue('--ms-panel-height'), '700px', 'expanding 639->1250 restores full 700px');
        assert.equal(panel.getAttribute('data-resized-height'), 'true');

        // Reset, then left-edge-only drag -> data-resized-height stays "false" (preserves max-height: 640px!)
        ui.resetPanelSize({ silent: true });
        panel.getBoundingClientRect = () => ({ width: 336, height: 400, top: 14, right: 1236, bottom: 414, left: 900 });
        const handleW = sr.querySelector('[data-testid="resize-handle-w"]');
        const mkPtr = (type, init) => {
            const ev = new w.MouseEvent(type, Object.assign({ bubbles: true }, init));
            Object.defineProperty(ev, 'pointerId', { value: init.pointerId ?? 1 });
            return ev;
        };
        handleW.dispatchEvent(mkPtr('pointerdown', { clientX: 900, clientY: 200, button: 0, pointerId: 1 }));
        // Foreign pointerId=2 must be ignored!
        handleW.dispatchEvent(mkPtr('pointermove', { clientX: 700, clientY: 200, pointerId: 2 }));
        assert.equal(panel.style.getPropertyValue('--ms-panel-width'), '');
        handleW.dispatchEvent(mkPtr('pointermove', { clientX: 800, clientY: 200, pointerId: 1 }));
        // Unexpected lostpointercapture without pointerup cancels without committing!
        handleW.dispatchEvent(mkPtr('lostpointercapture', { pointerId: 1 }));
        assert.equal(persisted.length, 0, 'lostpointercapture without pointerup does NOT commit');
        assert.equal(panel.style.getPropertyValue('--ms-panel-width'), '');

        // Real left-edge drag + pointerup commits width only -> data-resized-height="false"!
        handleW.dispatchEvent(mkPtr('pointerdown', { clientX: 900, clientY: 200, button: 0, pointerId: 3 }));
        handleW.dispatchEvent(mkPtr('pointermove', { clientX: 800, clientY: 200, pointerId: 3 }));
        handleW.dispatchEvent(mkPtr('pointerup', { clientX: 800, clientY: 200, pointerId: 3 }));
        assert.equal(persisted.length, 1);
        assert.deepEqual(persisted[0], { width: 436, height: null });
        assert.equal(panel.getAttribute('data-resized-height'), 'false', 'left-only drag preserves max-height: 640px');

        // 8 questions (> 6 -> auto-shown search toolbar!) with both empty + replaceable -> dual bulk row active!
        const qs8 = Array.from({ length: 8 }, (_, idx) => ({
            id: `q-${idx + 1}`,
            number: idx + 1,
            prompt: `Вопрос ${idx + 1}`,
            hasExistingValue: idx >= 2,
            canApplyEmpty: idx < 2,
            canReplaceFilled: idx >= 2,
            answers: [{ id: `a-${idx + 1}`, text: `Ответ ${idx + 1}`, source: 'verified', count: 3 }]
        }));
        ui.setQuestions(qs8);
        const bulkRow = sr.querySelector('[data-testid="header-bulk-row"]');
        assert.equal(bulkRow.getAttribute('data-visible'), 'true', 'dual buttons move into dedicated bulk row below 1-row header');
        assert.equal(sr.querySelector('[data-testid="apply-all-btn"]').parentNode, bulkRow);
        assert.equal(sr.querySelector('[data-testid="replace-all-btn"]').parentNode, bulkRow);

        // P2-1: Clicking inline trigger while collapsed opens panel (isOpen === true)!
        const trigger = ui.mountInlineTrigger(w.document.getElementById('a1'), 'q-1');
        assert.equal(ui.getState().isOpen, false);
        trigger.button.click();
        assert.equal(ui.getState().isOpen, true, 'inline trigger click from collapsed opens panel');
        // Close popover so we test auto-search Esc cleanly
        ui.closePopover({ restoreFocus: false });

        // P2-1: Esc clears non-empty auto-shown search FIRST, then 2nd Esc collapses panel
        const searchEl = sr.querySelector('[data-testid="search-input"]');
        searchEl.value = 'Вопрос 3';
        searchEl.dispatchEvent(new w.Event('input', { bubbles: true }));
        w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        assert.equal(searchEl.value, '', '1st Esc clears auto-shown search text');
        assert.equal(ui.getState().isOpen, true, 'panel stays open after clearing search');

        // P2-1: Open external <dialog open> blocks Esc even when focus is inside the panel!
        const dlg = w.document.getElementById('lms-dlg');
        dlg.setAttribute('open', '');
        searchEl.focus();
        w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        assert.equal(ui.getState().isOpen, true, 'Esc does NOT collapse panel when external LMS dialog is open');
        dlg.removeAttribute('open');

        // Without dialog, Esc collapses panel
        w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        assert.equal(ui.getState().isOpen, false, 'Esc collapses panel when no dialog is open');
    } finally {
        ui.destroy();
        dom.window.close();
    }
});

// =============================================================================
// Round 3 Review Targeted Regression Suite (1 P0 + 4 P1 + 2 P2)
// =============================================================================

test('Round 3 P0-1: VideoErrorsApp is excluded from ALL bulk ops (local & iframe), detects visible .video-error rows and unrecognized JSON, and is protected in auto-modes', async () => {
    const buildVideoHtml = (backingValue, rangeVal = '0', selectedCat = '') => `
        <div class="problems-wrapper" data-problem-id="p-vid-1">
            <div class="problem">
                <div data-type="VideoErrorsApp" class="adv-app">
                    <div class="video-errors-source-video">
                        <video></video>
                        <p>Найдите коммуникативные ошибки в видеофрагменте.</p>
                    </div>
                    <div class="video-errors-find-block">
                        <div class="video-error">
                            <div class="video-error-inputs">
                                <div class="time-error">
                                    <input type="range" min="0" max="120" value="${rangeVal}" class="error-time-input">
                                </div>
                                <div class="type-error">
                                    <select class="err-cat">
                                        <option value="" ${selectedCat === '' ? 'selected' : ''}>Выберите тип ошибки</option>
                                        <option value="err_eye" ${selectedCat === 'err_eye' ? 'selected' : ''}>Отсутствие зрительного контакта</option>
                                        <option value="err_tone" ${selectedCat === 'err_tone' ? 'selected' : ''}>Монотонный тон</option>
                                    </select>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
                <div class="capa_inputtype textline">
                    <input type="text" id="input_vid_2_1" name="input_vid_2_1" value="${String(backingValue).replace(/"/g, '&quot;')}">
                </div>
            </div>
        </div>`;

    const validAnswerJson = JSON.stringify([{ time: 45, error: 'err_tone' }]);

    // Case A: Visible .video-error has range=17 + category err_eye while backing JSON is empty!
    const hA = mountOpenEduHarness(buildVideoHtml('', '17', 'err_eye'), {
        settings: {
            backend: { openedu: { apiBaseUrl: 'https://api.example.test', apiToken: 'tok-331' } },
            openedu: { mode: 'assist', stickHotkey: 'Alt+KeyS' }
        }
    });
    try {
        const qs = hA.api.parseQuestions();
        assert.equal(qs.length, 1);
        const qVid = qs[0];
        assert.equal(qVid.rawType, 'video_errors_app');
        assert.equal(hA.api.questionHasAnyUserAnswer(qVid), true, 'visible range=17 + category counts as answered even with empty backing JSON');

        const stats = {
            [qVid.questionKey]: {
                matchSource: 'exact',
                verifiedAnswers: [{ answerKey: 'v_ok', answerText: validAnswerJson, count: 5 }]
            }
        };
        const plan = hA.api.inspectQuestionVerifiedPlan(qVid, { verifiedAnswers: stats[qVid.questionKey].verifiedAnswers, fallbackAnswers: [], incorrectAnswers: [] }, stats[qVid.questionKey]);
        assert.equal(plan.canApplyEmpty, false, 'VideoErrorsApp excluded from Применить пустые');
        assert.equal(plan.canReplaceFilled, false, 'VideoErrorsApp excluded from Заменить всё');
        assert.equal(plan.isLocked, true);
        assert.equal(plan.unsupportedForBulk, true);

        // Render Stick UI -> header must NOT offer bulk apply or fake "Всё вставлено"
        hA.api.renderShadowStick(stats, qs);
        const ui = hA.api.ensureShadowStickUI();
        ui.openPanel();
        const sr = ui.getShadowRoot();
        const applyBtn = sr.querySelector('[data-testid="apply-all-btn"]');
        assert.equal(applyBtn.textContent, 'Нет доступных');
        assert.equal(applyBtn.disabled, true);

        // Auto-apply (assist / skipIfAnswered) MUST skip VideoErrorsApp without overwriting time=17 or category=err_eye!
        const autoRes = await hA.api.maybeAutoApplyVerifiedAnswers(qs, stats);
        assert.equal(autoRes.appliedCount, 0);
        assert.ok(autoRes.skippedCount >= 1);
        assert.equal(hA.w.document.querySelector('.error-time-input').value, '17');
        assert.equal(hA.w.document.querySelector('.err-cat').value, 'err_eye');
    } finally {
        hA.close();
    }

    // Case B: Unrecognized non-empty backing JSON ("incomplete") -> conservatively treated as answered!
    const hB = mountOpenEduHarness(buildVideoHtml('incomplete', '0', ''));
    try {
        const qs = hB.api.parseQuestions();
        assert.equal(qs.length, 1);
        assert.equal(hB.api.questionHasAnyUserAnswer(qs[0]), true, 'unrecognized non-empty backing JSON conservatively counts as answered');
        const stats = {
            [qs[0].questionKey]: {
                matchSource: 'exact',
                verifiedAnswers: [{ answerKey: 'v_ok', answerText: validAnswerJson, count: 4 }]
            }
        };
        const autoRes = await hB.api.maybeAutoApplyVerifiedAnswers(qs, stats);
        assert.equal(autoRes.appliedCount, 0);
        assert.equal(hB.w.document.getElementById('input_vid_2_1').value, 'incomplete');
    } finally {
        hB.close();
    }

    // Case C: Iframe VideoErrorsApp is ALSO excluded from bulk on parent AND in child PARAMEXT_APPLY_ANSWERS!
    const parent = mountOpenEduHarness('<iframe id="vid-frame"></iframe>');
    const child = mountOpenEduHarness(buildVideoHtml('', '0', ''), { isChildFrame: true });
    try {
        const vidIframe = parent.w.document.getElementById('vid-frame');
        const parentProxy = {
            postMessage(data) {
                parent.w.dispatchEvent(new parent.w.MessageEvent('message', { data, origin: child.w.location.origin, source: childProxy }));
            }
        };
        const childProxy = {
            postMessage(data) {
                child.w.dispatchEvent(new child.w.MessageEvent('message', { data, origin: parent.w.location.origin, source: parentProxy }));
            }
        };
        Object.defineProperty(vidIframe, 'contentWindow', { value: childProxy, configurable: true });
        child.w.__PARAMEXT_TOP_PROXY = parentProxy;

        const childQs = child.api.parseQuestions();
        child.api.setIframeQuestionsCache(childQs);
        const childStats = {
            [childQs[0].questionKey]: {
                matchSource: 'exact',
                verifiedAnswers: [{ answerKey: 'v_ok', answerText: validAnswerJson, count: 6 }]
            }
        };
        child.api.setLastMergedStatsByQuestion(childStats);
        child.api.syncIframeStateToTop(childStats, childQs, { online: true, text: 'OK' });

        const ui = parent.api.ensureShadowStickUI();
        ui.openPanel();
        const sr = ui.getShadowRoot();
        const model = ui.getQuestions()[0];
        assert.equal(model.canApplyEmpty, false, 'iframe VideoErrorsApp canApplyEmpty=false');
        assert.equal(model.canReplaceFilled, false, 'iframe VideoErrorsApp canReplaceFilled=false');
        assert.equal(sr.querySelector('[data-testid="apply-all-btn"]').textContent, 'Нет доступных');
    } finally {
        parent.close();
        child.close();
    }
});

test('Round 3 P1-6: topFrameLocalStats stays isolated from iframe stats, iframe sync replaces A->C without merging, and child rejects stale expectedTargetFingerprint', async () => {
    const sharedProblemHtml = (prefix, checkedIdx) => `
        <div class="problems-wrapper" data-problem-id="${prefix}-prob">
            <div class="problem">
                <fieldset>
                    <legend>Общий вопрос для проверки изоляции</legend>
                    <label><input type="radio" name="${prefix}_r" id="${prefix}_a" value="a" ${checkedIdx === 0 ? 'checked' : ''}> Вариант A</label>
                    <label><input type="radio" name="${prefix}_r" id="${prefix}_b" value="b" ${checkedIdx === 1 ? 'checked' : ''}> Вариант B</label>
                    <label><input type="radio" name="${prefix}_r" id="${prefix}_c" value="c" ${checkedIdx === 2 ? 'checked' : ''}> Вариант C</label>
                </fieldset>
            </div>
        </div>`;

    const parent = mountOpenEduHarness(sharedProblemHtml('top', 1) + '<iframe id="ifr-p16"></iframe>');
    const child = mountOpenEduHarness(sharedProblemHtml('child', 1), { isChildFrame: true });
    try {
        const ifr = parent.w.document.getElementById('ifr-p16');
        const replies = [];
        const parentProxy = {
            postMessage(data) {
                if (data?.type === 'paramext-openedu-apply-result') replies.push(data);
                parent.w.dispatchEvent(new parent.w.MessageEvent('message', { data, origin: child.w.location.origin, source: childProxy }));
            }
        };
        const childProxy = {
            postMessage(data) {
                child.w.dispatchEvent(new child.w.MessageEvent('message', { data, origin: parent.w.location.origin, source: parentProxy }));
            }
        };
        Object.defineProperty(ifr, 'contentWindow', { value: childProxy, configurable: true });
        child.w.__PARAMEXT_TOP_PROXY = parentProxy;

        const topQs = parent.api.parseQuestions();
        const childQs = child.api.parseQuestions();
        assert.equal(topQs[0].questionKey, childQs[0].questionKey, 'same questionKey in top and iframe');

        // Top has NO verified answer yet (only fallback B), while child sends verified A!
        const topStats = {
            [topQs[0].questionKey]: {
                matchSource: 'exact',
                verifiedAnswers: [],
                fallbackAnswers: [{ answerKey: topQs[0].options[1].answerKey, answerText: 'Вариант B', count: 2 }]
            }
        };
        parent.api.renderShadowStick(topStats, topQs);

        child.api.setIframeQuestionsCache(childQs);
        const childStatsA = {
            [childQs[0].questionKey]: {
                matchSource: 'exact',
                verifiedAnswers: [{ answerKey: childQs[0].options[0].answerKey, answerText: 'Вариант A', count: 5 }]
            }
        };
        child.api.setLastMergedStatsByQuestion(childStatsA);
        child.api.syncIframeStateToTop(childStatsA, childQs, { online: true, text: 'OK' });

        const ui = parent.api.ensureShadowStickUI();
        ui.openPanel();
        const sr = ui.getShadowRoot();
        assert.equal(ui.getQuestions().length, 2, 'top and iframe questions stay distinct even with identical questionKey');
        assert.equal(parent.api.getTopFrameLocalStats()[topQs[0].questionKey].verifiedAnswers.length, 0, 'topFrameLocalStats NOT polluted by iframe verified A');

        // Open Replace All confirm while child verified is A
        const qIframeBefore = ui.getQuestions().find((m) => m.frameId);
        const oldFpA = qIframeBefore.verifiedTargetsFingerprint;
        const oldSigB = qIframeBefore.stateSignature;
        sr.querySelector('[data-testid="apply-all-btn"]').click();
        assert.equal(sr.querySelector('[data-testid="replace-confirm-bar"]').getAttribute('data-open'), 'true');

        // Now child updates verified from A -> C (same DOM state B!)
        const childStatsC = {
            [childQs[0].questionKey]: {
                matchSource: 'exact',
                verifiedAnswers: [{ answerKey: childQs[0].options[2].answerKey, answerText: 'Вариант C', count: 9 }]
            }
        };
        child.api.setLastMergedStatsByQuestion(childStatsC);
        child.api.syncIframeStateToTop(childStatsC, childQs, { online: true, text: 'OK' });

        const qIframeAfter = ui.getQuestions().find((m) => m.frameId);
        const verifiedTexts = Array.from(qIframeAfter.answers.filter((a) => a.source === 'verified'), (a) => a.text);
        assert.deepEqual(verifiedTexts, ['Вариант C'], 'iframe snapshot replaced cleanly: ONLY C, never A+C');
        assert.equal(sr.querySelector('[data-testid="replace-confirm-bar"]').getAttribute('data-open'), 'false', 'stale confirm closed on A->C change');

        // Direct stale RPC with old A fingerprint MUST be rejected by child with plan_changed!
        childProxy.postMessage({
            type: 'PARAMEXT_APPLY_ANSWERS',
            requestId: 'stale-fp-req-1',
            frameId: child.api.getFrameSyncId(),
            question: { questionKey: childQs[0].questionKey, domId: childQs[0].domId },
            answers: [{ answerKey: childQs[0].options[0].answerKey, answerText: 'Вариант A' }],
            mode: 'set-all',
            expectedStateSignature: oldSigB,
            expectedTargetFingerprint: oldFpA,
            isBulkApply: true
        });
        await new Promise((r) => setTimeout(r, 30));
        const rejectReply = replies.find((r) => r.requestId === 'stale-fp-req-1');
        assert.ok(rejectReply, 'child replied to stale fingerprint RPC');
        assert.equal(rejectReply.ok, false);
        assert.equal(rejectReply.skipped, true);
        assert.equal(rejectReply.reason, 'plan_changed');
        assert.equal(child.w.document.getElementById('child_b').checked, true, 'manual choice B preserved on stale A RPC');
        assert.equal(child.w.document.getElementById('child_a').checked, false);
    } finally {
        parent.close();
        child.close();
    }
});

test('Round 3 P1-3: server verified without DOM metadata deduplicates cleanly with local verified (preserving server count=7 and alreadyMatchesVerified=true) while keeping distinct slots separate', () => {
    const html = `
        <div class="problems-wrapper" data-problem-id="p-p13">
            <div class="problem">
                <fieldset class="choicegroup">
                    <legend>Выберите цвет</legend>
                    <label class="correct"><input id="a" type="checkbox" name="r" value="a" checked> Красный</label>
                    <label><input id="b" type="checkbox" name="r" value="b"> Синий</label>
                </fieldset>
            </div>
        </div>`;

    const h = mountOpenEduHarness(html);
    try {
        const qs = h.api.parseQuestions();
        assert.equal(qs.length, 1);
        const q = qs[0];
        const redKey = q.options[0].answerKey;

        const localStats = h.api.buildLocalFallbackStats(qs);
        const remoteStats = {
            [q.questionKey]: {
                matchSource: 'exact',
                verifiedAnswers: [{ answerKey: redKey, answerText: 'Красный', count: 7 }]
            }
        };
        const merged = h.api.mergeStatsByQuestion(remoteStats, localStats, qs);
        assert.equal(merged[q.questionKey].verifiedAnswers.length, 1, 'server bare key + local slotted key merge into 1 verified row');
        assert.equal(merged[q.questionKey].verifiedAnswers[0].count, 7, 'server count=7 preserved');

        h.api.renderShadowStick(merged, qs);
        const ui = h.api.ensureShadowStickUI();
        ui.openPanel();
        const sr = ui.getShadowRoot();
        const model = ui.getQuestions()[0];
        assert.equal(model.answers.filter((a) => a.source === 'verified').length, 1);
        assert.equal(model.alreadyMatchesVerified, true, 'DOM checkbox matches deduplicated verified answer');
        assert.equal(sr.querySelector('[data-testid="apply-all-btn"]').textContent, 'Всё вставлено');

        // Distinct explicit slots with same label ("Да") MUST remain 2 separate entries!
        const buckets = h.api.getShadowQuestionSafeBuckets({
            verifiedAnswers: [
                { answerKey: 'k1', answerText: 'Да', slotKey: 'f1', orderIndex: 0, count: 5 },
                { answerKey: 'k2', answerText: 'Да', slotKey: 'f2', orderIndex: 1, count: 4 }
            ],
            fallbackAnswers: [],
            incorrectAnswers: []
        });
        assert.equal(buckets.verified.length, 2, 'distinct slotKey f1/f2 with "Да" never collapse');
    } finally {
        h.close();
    }
});

test('Round 3 P1-4: header shows honest "Нет доступных" instead of fake "Всё вставлено" when any verified question is locked, and switches to "Всё вставлено" only when all verified match', () => {
    const html = `
        <div class="problems-wrapper" data-problem-id="p-p14-1">
            <div class="problem">
                <fieldset>
                    <legend>Вопрос 1 (уже совпал)</legend>
                    <label><input type="radio" name="p14_1" id="p14_1a" value="a" checked> Ответ 1А</label>
                    <label><input type="radio" name="p14_1" id="p14_1b" value="b"> Ответ 1Б</label>
                </fieldset>
            </div>
        </div>
        <div class="problems-wrapper" data-problem-id="p-p14-2">
            <div class="problem">
                <fieldset>
                    <legend>Вопрос 2 (заблокирован)</legend>
                    <label><input type="checkbox" name="p14_2" id="p14_2a" value="a" disabled> Верный 2А</label>
                    <label><input type="checkbox" name="p14_2" id="p14_2b" value="b" checked disabled> Лишний 2Б</label>
                </fieldset>
            </div>
        </div>`;

    const h = mountOpenEduHarness(html);
    try {
        const qs = h.api.parseQuestions();
        const stats = {
            [qs[0].questionKey]: {
                matchSource: 'exact',
                verifiedAnswers: [{ answerKey: qs[0].options[0].answerKey, answerText: 'Ответ 1А', count: 5 }]
            },
            [qs[1].questionKey]: {
                matchSource: 'exact',
                verifiedAnswers: [{ answerKey: qs[1].options[0].answerKey, answerText: 'Верный 2А', count: 5 }]
            }
        };
        h.api.renderShadowStick(stats, qs);
        const ui = h.api.ensureShadowStickUI();
        ui.openPanel();
        const sr = ui.getShadowRoot();
        const btn = sr.querySelector('[data-testid="apply-all-btn"]');
        assert.equal(btn.textContent, 'Нет доступных', 'must NOT falsely claim "Всё вставлено" while Q2 is locked');
        assert.equal(btn.disabled, true);
        assert.ok(btn.title.includes('заблокированные'), 'title explains locked/complex questions');

        // Once Q2 is unlocked and matches verified -> header shows "Всё вставлено"!
        h.w.document.getElementById('p14_2a').disabled = false;
        h.w.document.getElementById('p14_2a').checked = true;
        h.w.document.getElementById('p14_2b').disabled = false;
        h.w.document.getElementById('p14_2b').checked = false;
        h.api.renderShadowStick(stats, qs);
        assert.equal(btn.textContent, 'Всё вставлено');
    } finally {
        h.close();
    }
});

test('Round 3 P1-5: partial 3/4 checkbox apply with text-matched non-DOM keys (v0..v3) marks ONLY 3 rows data-applied="true" and provides working Undo', async () => {
    const html = `
        <div class="problems-wrapper" data-problem-id="p-p15">
            <div class="problem">
                <fieldset class="choicegroup">
                    <legend>Отметьте все 4 пункта</legend>
                    <label><input type="checkbox" name="p15" id="p15_0" value="0"> Пункт номер 1</label>
                    <label><input type="checkbox" name="p15" id="p15_1" value="1"> Пункт номер 2</label>
                    <label><input type="checkbox" name="p15" id="p15_2" value="2"> Пункт номер 3</label>
                    <label><input type="checkbox" name="p15" id="p15_3" value="3" disabled> Пункт номер 4</label>
                </fieldset>
            </div>
        </div>`;

    const h = mountOpenEduHarness(html);
    try {
        const qs = h.api.parseQuestions();
        const q = qs[0];
        const stats = {
            [q.questionKey]: {
                matchSource: 'exact',
                verifiedAnswers: [
                    { answerKey: 'v0', answerText: 'Пункт номер 1', count: 4 },
                    { answerKey: 'v1', answerText: 'Пункт номер 2', count: 4 },
                    { answerKey: 'v2', answerText: 'Пункт номер 3', count: 4 },
                    { answerKey: 'v3', answerText: 'Пункт номер 4', count: 4 }
                ]
            }
        };
        h.api.renderShadowStick(stats, qs);
        const ui = h.api.ensureShadowStickUI();
        ui.openPanel();
        const sr = ui.getShadowRoot();
        const card = sr.querySelector(`[data-question-id="${q.questionKey}"]`);
        card.querySelector('[data-testid="card-apply-question-btn"]').click();
        await new Promise((r) => setTimeout(r, 40));

        assert.equal(h.w.document.getElementById('p15_0').checked, true);
        assert.equal(h.w.document.getElementById('p15_1').checked, true);
        assert.equal(h.w.document.getElementById('p15_2').checked, true);
        assert.equal(h.w.document.getElementById('p15_3').checked, false);

        const statusBadge = card.querySelector('[data-testid="question-apply-status"]');
        assert.ok(statusBadge.textContent.includes('Вставлено 3 из 4'), `got: ${statusBadge.textContent}`);
        const appliedRows = card.querySelectorAll('[data-testid="apply-answer-btn"][data-applied="true"]');
        assert.equal(appliedRows.length, 3, 'exact 3 rows marked data-applied="true" despite non-DOM keys v0..v3');

        const undoBtn = card.querySelector('[data-testid="undo-question-btn"]');
        assert.equal(undoBtn.style.display, 'inline-block', 'Undo button available on partial 3/4');
        undoBtn.click();
        await new Promise((r) => setTimeout(r, 40));
        assert.equal(h.w.document.getElementById('p15_0').checked, false);
        assert.equal(h.w.document.getElementById('p15_1').checked, false);
        assert.equal(h.w.document.getElementById('p15_2').checked, false);
    } finally {
        h.close();
    }
});

test('Round 3 P2-3: standalone chrome.storage.local.stickCollapsedMode migrates into openedu.collapsedMode when V2 is absent, while explicit V2 keeps priority', async () => {
    // 1. Standalone stickCollapsedMode='hidden' with NO V2 key -> SettingsFacade.getSettings & ensureMigratedLocal migrate it!
    const mock1 = createMockStorage({ stickCollapsedMode: 'hidden' });
    const s1 = await SettingsFacade.getSettings(mock1.local);
    assert.equal(s1.openedu.collapsedMode, 'hidden', 'SettingsFacade.getSettings migrates standalone stickCollapsedMode');
    assert.equal(mock1.store[SettingsFacade.STORAGE_KEY].openedu.collapsedMode, 'hidden', 'migrated V2 persisted with hidden');

    const mock2 = createMockStorage({ stickCollapsedMode: 'hidden' });
    const mig = await SettingsFacade.ensureMigratedLocal(mock2.local);
    assert.equal(mig.settings.openedu.collapsedMode, 'hidden', 'ensureMigratedLocal migrates standalone stickCollapsedMode');
    assert.equal(mock2.store[SettingsFacade.STORAGE_KEY].openedu.collapsedMode, 'hidden');

    // 2. Explicit V2 openedu.collapsedMode='strip' MUST win over leftover standalone stickCollapsedMode='hidden'!
    const mock3 = createMockStorage({
        stickCollapsedMode: 'hidden',
        [SettingsFacade.STORAGE_KEY]: SettingsFacade.normalizeSettings({ openedu: { collapsedMode: 'strip' } })
    });
    const s3 = await SettingsFacade.getSettings(mock3.local);
    assert.equal(s3.openedu.collapsedMode, 'strip', 'explicit V2 collapsedMode wins over standalone stickCollapsedMode');

    // 3. ParamExtSettings.getSettings() in browser context also migrates standalone stickCollapsedMode='hidden'
    const mock4 = createMockStorage({ stickCollapsedMode: 'hidden' });
    const h = mountOpenEduHarness('<div></div>', { mockStorage: mock4 });
    try {
        const ps = await h.w.ParamExtSettings.getSettings();
        assert.equal(ps.openedu.collapsedMode, 'hidden', 'ParamExtSettings.getSettings migrates standalone stickCollapsedMode');
    } finally {
        h.close();
    }
});

test('Round 3 P2-5: Shadow CSS sets :host([data-ui-host="inline"]) margin-inline-start: 6px !important inside @inline-trigger section after :host reset, with strict Buffer.equals parity', () => {
    const cssBuf = fs.readFileSync(path.join(REPO, 'css/widgets/moodush_stick_shadow.css'));
    const css = cssBuf.toString('utf8');
    const resetIdx = css.indexOf(':host {');
    const inlineStart = css.indexOf('/* @inline-trigger-start */');
    const inlineEnd = css.indexOf('/* @inline-trigger-end */');
    assert.ok(resetIdx >= 0 && inlineStart > resetIdx && inlineEnd > inlineStart);
    const inlineSection = css.slice(inlineStart, inlineEnd);
    assert.ok(inlineSection.includes(':host([data-ui-host="inline"])'), 'inline host rule inside @inline-trigger section');
    assert.ok(inlineSection.includes('margin-inline-start: 6px !important;'), '6px inline-start margin set inside Shadow CSS');

    // Strict Buffer.equals parity check (no trim!)
    const jsBuf = fs.readFileSync(path.join(REPO, 'js/ui/moodush_stick_ui.js'));
    const jsText = jsBuf.toString('utf8');
    const cssStartMarker = '    const DEFAULT_SHADOW_CSS = `';
    const cssEndMarker = '`;\n\n    const STATES = Object.freeze({';
    const cStart = jsText.indexOf(cssStartMarker) + cssStartMarker.length;
    const cEnd = jsText.indexOf(cssEndMarker, cStart);
    const evaluatedCss = new Function('return `' + jsText.slice(cStart, cEnd) + '`')();
    assert.equal(cssBuf.equals(Buffer.from(evaluatedCss, 'utf8')), true, 'css/widgets/moodush_stick_shadow.css === DEFAULT_SHADOW_CSS byte-for-byte');

    const previewText = fs.readFileSync(path.join(REPO, 'docs/stick-ui-preview.html'), 'utf8');
    const jsStartMarker = '<script data-moodush-bundle="inline">';
    const jsEndMarker = '</script>\n    <script>';
    const pStart = previewText.indexOf(jsStartMarker) + jsStartMarker.length;
    const pEnd = previewText.indexOf(jsEndMarker, pStart);
    assert.equal(jsBuf.equals(Buffer.from(previewText.slice(pStart, pEnd), 'utf8')), true, 'js/ui/moodush_stick_ui.js === docs/stick-ui-preview.html byte-for-byte');
});

// =============================================================================
// Round 4 Micro-Fix Regression Tests (2 P1 in js/openedu_content.js)
// =============================================================================

test('Round 4 P1-1: VideoErrorsApp and DragMatchingTable never mint an unreliable undoToken on single, group, or iframe apply (no false Undo button in UI)', async () => {
    const videoHtml = `
        <div class="problems-wrapper" data-problem-id="block-v1:urfu+SoftSkills+fall_2026+type@problem+block@f1464295">
            <div class="problem">
                <div data-type="VideoErrorsApp" class="adv-app">
                    <div class="video-errors-source-video">
                        <video></video>
                        <p>Посмотрите видеофрагмент выступления и найдите допущенные коммуникативные ошибки.</p>
                    </div>
                    <div class="video-errors-find-block">
                        <div class="video-error">
                            <div class="video-error-inputs">
                                <div class="time-error">
                                    <input type="range" min="0" max="120" value="17" class="error-time-input">
                                </div>
                                <div class="type-error">
                                    <select class="err-cat">
                                        <option value="">Выберите тип ошибки</option>
                                        <option value="err_eye" selected>Отсутствие зрительного контакта</option>
                                        <option value="err_tone">Монотонный тон</option>
                                    </select>
                                </div>
                            </div>
                        </div>
                        <div class="video-error">
                            <div class="video-error-inputs">
                                <div class="time-error">
                                    <input type="range" min="0" max="120" value="0" class="error-time-input">
                                </div>
                                <div class="type-error">
                                    <select class="err-cat">
                                        <option value="" selected>Выберите тип ошибки</option>
                                        <option value="err_eye">Отсутствие зрительного контакта</option>
                                        <option value="err_tone">Монотонный тон</option>
                                    </select>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
                <div class="capa_inputtype textline">
                    <input type="text" id="input_f1464295_2_1" name="input_f1464295_2_1" value="">
                </div>
            </div>
        </div>
        <div class="problems-wrapper" data-problem-id="p-drag-r4">
            <div class="problem">
                <p>Перетащите карточки в правильный порядок</p>
                <div class="drag-matching-table">
                    <table class="drag-table"><tr><td class="cell" id="dc1">Позиция 1</td></tr></table>
                    <div class="dragAnswer" id="da1">Карточка 1</div>
                    <textarea name="drag_in"></textarea>
                </div>
            </div>
        </div>`;

    const verifiedJson = JSON.stringify([{ time: 5, type: 'err_tone' }, { time: 8, type: 'err_eye' }]);

    // 1. Local single-click on VideoErrorsApp applies answer but mints NO undoToken and hides Undo button!
    const h = mountOpenEduHarness(videoHtml);
    try {
        const qs = h.api.parseQuestions();
        const qVid = qs.find((q) => q.rawType === 'video_errors_app');
        const qDrag = qs.find((q) => String(q.prompt || '').includes('Перетащите'));
        assert.ok(qVid && qDrag);

        assert.equal(h.api.captureQuestionDomSnapshot(qVid), null, 'VideoErrorsApp must NOT capture incomplete DOM snapshot');
        assert.equal(h.api.captureQuestionDomSnapshot(qDrag), null, 'DragMatchingTable must NOT capture incomplete DOM snapshot');

        const stats = {
            [qVid.questionKey]: {
                matchSource: 'exact',
                verifiedAnswers: [{ answerKey: 'v_vid_1', answerText: verifiedJson, count: 6 }]
            }
        };
        h.api.renderShadowStick(stats, [qVid]);
        const ui = h.api.ensureShadowStickUI();
        ui.openPanel();
        const sr = ui.getShadowRoot();
        const card = sr.querySelector(`[data-question-id="${qVid.questionKey}"]`);
        card.querySelector('[data-testid="apply-answer-btn"]').click();
        await new Promise((r) => setTimeout(r, 80));

        assert.equal(h.w.document.getElementById('input_f1464295_2_1').value, verifiedJson, 'manual click applied VideoErrorsApp answer');
        const cardUndo = card.querySelector('[data-testid="undo-question-btn"]');
        assert.ok(!cardUndo || cardUndo.style.display === 'none', 'NO false card Undo button shown for VideoErrorsApp');
        const footerUndo = sr.querySelector('[data-testid="footer-undo-btn"]');
        assert.ok(!footerUndo || footerUndo.style.display === 'none', 'NO false footer Undo button shown for VideoErrorsApp');
    } finally {
        h.close();
    }

    // 2. Iframe single-click on VideoErrorsApp also returns empty frameUndoToken!
    const child = mountOpenEduHarness(videoHtml, { isChildFrame: true });
    try {
        const childQs = child.api.parseQuestions();
        const qVid = childQs.find((q) => q.rawType === 'video_errors_app');
        child.api.setIframeQuestionsCache(childQs);
        const replies = [];
        const fakeParent = { postMessage(data) { replies.push(data); } };
        child.w.dispatchEvent(new child.w.MessageEvent('message', {
            origin: 'https://courses.openedu.ru',
            data: {
                type: 'PARAMEXT_APPLY_ANSWERS',
                requestId: 'vid-iframe-single-1',
                frameId: child.api.getFrameSyncId(),
                question: { questionKey: qVid.questionKey, domId: qVid.domId },
                answers: [{ answerKey: 'v_vid_1', answerText: verifiedJson }],
                mode: 'set-all',
                isBulkApply: false
            },
            source: fakeParent
        }));
        await new Promise((r) => setTimeout(r, 80));
        const reply = replies.find((r) => r.requestId === 'vid-iframe-single-1');
        assert.ok(reply, 'child replied to iframe single VideoErrorsApp apply');
        assert.equal(reply.ok, true);
        assert.equal(reply.frameUndoToken, '', 'iframe VideoErrorsApp returns empty frameUndoToken');
    } finally {
        child.close();
    }
});

test('Round 4 P1-2: child iframe rejects PARAMEXT_APPLY_ANSWERS fail-closed with plan_changed when expectedTargetFingerprint is sent after child stats clear or resetConnectionState (using full parent payload with inputId/inputName)', async () => {
    const childHtml = `
        <div class="problems-wrapper" data-problem-id="p-iframe-r4">
            <div class="problem">
                <fieldset>
                    <legend>Вопрос 20 из iframe для fail-closed проверки</legend>
                    <label><input type="radio" name="ifr_20" id="r20_0" value="a"> Первый вариант 20</label>
                    <label><input type="radio" name="ifr_20" id="r20_1" value="b" checked> Второй вариант 20</label>
                </fieldset>
            </div>
        </div>`;

    const parent = mountOpenEduHarness('<iframe id="ifr-r4"></iframe>');
    const child = mountOpenEduHarness(childHtml, { isChildFrame: true });
    try {
        const ifr = parent.w.document.getElementById('ifr-r4');
        const childReplies = [];
        const parentProxy = {
            postMessage(data) {
                if (data?.type === 'paramext-openedu-apply-result') childReplies.push(data);
                parent.w.dispatchEvent(new parent.w.MessageEvent('message', { data, origin: child.w.location.origin, source: childProxy }));
            }
        };
        const childProxy = {
            postMessage(data) {
                child.w.dispatchEvent(new child.w.MessageEvent('message', { data, origin: parent.w.location.origin, source: parentProxy }));
            }
        };
        Object.defineProperty(ifr, 'contentWindow', { value: childProxy, configurable: true });
        child.w.__PARAMEXT_TOP_PROXY = parentProxy;

        const childQs = child.api.parseQuestions();
        assert.equal(childQs.length, 1);
        const q20 = childQs[0];
        child.api.setIframeQuestionsCache(childQs);
        const childStatsA = {
            [q20.questionKey]: {
                matchSource: 'exact',
                verifiedAnswers: [{ answerKey: q20.options[0].answerKey, answerText: 'Первый вариант 20', count: 5 }]
            }
        };
        child.api.setLastMergedStatsByQuestion(childStatsA);
        child.api.syncIframeStateToTop(childStatsA, childQs, { online: true, text: 'OK' });

        const ui = parent.api.ensureShadowStickUI();
        ui.openPanel();
        const sr = ui.getShadowRoot();
        const qModel = ui.getQuestions()[0];
        const expectedFp = qModel.verifiedTargetsFingerprint;
        const expectedSig = qModel.stateSignature;
        assert.ok(expectedFp.startsWith('r20_0::'), `canonical fingerprint includes inputId: ${expectedFp}`);

        // Open Replace All confirm on parent while parent still holds snapshot A
        sr.querySelector('[data-testid="apply-all-btn"]').click();
        assert.equal(sr.querySelector('[data-testid="replace-confirm-bar"]').getAttribute('data-open'), 'true');

        // Subcase A: Clear child stats ONLY (empty {}) and send FULL parent payload (including inputId & inputName!)
        child.api.setLastMergedStatsByQuestion({});
        childProxy.postMessage({
            type: 'PARAMEXT_APPLY_ANSWERS',
            requestId: 'r4-empty-stats-1',
            frameId: child.api.getFrameSyncId(),
            question: { questionKey: q20.questionKey, domId: q20.domId },
            answers: [{
                answerKey: q20.options[0].answerKey,
                answerText: 'Первый вариант 20',
                inputId: 'r20_0',
                inputName: 'ifr_20'
            }],
            mode: 'set-all',
            isBulkApply: true,
            requireStateSignature: true,
            expectedStateSignature: expectedSig,
            expectedTargetFingerprint: expectedFp
        });
        await new Promise((r) => setTimeout(r, 40));
        const replyA = childReplies.find((r) => r.requestId === 'r4-empty-stats-1');
        assert.ok(replyA, 'child replied to empty-stats RPC');
        assert.equal(replyA.ok, false);
        assert.equal(replyA.skipped, true);
        assert.equal(replyA.reason, 'plan_changed');
        assert.equal(child.w.document.getElementById('r20_1').checked, true, 'manual B preserved when child stats cleared');
        assert.equal(child.w.document.getElementById('r20_0').checked, false, 'stale A NOT written');

        // Subcase B: Call real resetConnectionState in child (clears iframeQuestionsCache + lastMergedStatsByQuestion)
        // and click parent's real confirm-replace-btn!
        child.api.resetConnectionState('backend-settings-changed');
        sr.querySelector('[data-testid="confirm-replace-btn"]').click();
        await new Promise((r) => setTimeout(r, 60));

        const confirmReply = childReplies[childReplies.length - 1];
        assert.ok(confirmReply, 'child replied to real parent confirm after resetConnectionState');
        assert.equal(confirmReply.ok, false);
        assert.equal(confirmReply.skipped, true);
        assert.equal(confirmReply.reason, 'plan_changed');
        assert.equal(child.w.document.getElementById('r20_1').checked, true, 'manual B preserved after resetConnectionState');
        assert.equal(child.w.document.getElementById('r20_0').checked, false, 'stale A NOT written after resetConnectionState');
    } finally {
        parent.close();
        child.close();
    }
});
