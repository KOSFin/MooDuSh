const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const REPO = path.resolve(__dirname, '..');
const MoodushStickUI = require(path.join(REPO, 'js/ui/moodush_stick_ui.js'));
const SettingsFacade = require(path.join(REPO, 'js/core/settings_facade.js'));

function createMockStorage(initial = {}) {
    const store = JSON.parse(JSON.stringify(initial));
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
            getManifest: () => ({ version: '3.3.0' }),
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
    const contentCode = fs.readFileSync(path.join(REPO, 'js/openedu_content.js'), 'utf8').replace(
        '    boot();',
        `settings = window.ParamExtSettings.normalizeSettings(${settingsInit});
         installKeyboardToggle();
         ${options.withPageMonitors ? 'installPageMonitors();' : ''}
         window.__v331 = {
             parseQuestions,
             renderShadowStick,
             ensureShadowStickUI,
             getShadowQuestionSafeBuckets,
             questionHasAnyUserAnswer,
             inspectQuestionVerifiedPlan,
             resolveInlineTriggerPlacement,
             scrollToQuestion,
             setWandsHidden,
             showStickPanel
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
            getManifest: () => ({ version: '3.3.0' }),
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
        assert.equal(sr.querySelector('[data-testid="replace-confirm-title"]').textContent, 'Заменим 1 заполненных');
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
        const host0 = realPromptEl.querySelector('[data-moodush-inline-host="true"]');
        assert.ok(host0, 'inline wand host mounts inside real prompt element');
        assert.equal(genericInstEl.querySelector('[data-moodush-inline-host]'), null, 'generic instruction skipped');
        assert.equal(host0.getAttribute('data-page-surface'), 'light');

        // Fallback question without real prompt: host mounts BEFORE #cg-fallback (NOT at bottom above Отправить!)
        const cgFallback = h.w.document.getElementById('cg-fallback');
        const prevSibling = cgFallback.previousElementSibling;
        assert.ok(prevSibling && prevSibling.getAttribute('data-moodush-inline-host') === 'true', 'fallback mounts directly before choicegroup');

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
        // 1. Fixed stable row order: OpenEdu FIRST, Moodle SECOND (never reordered even on Moodle tab!)
        const rowIds = Array.from(doc.querySelectorAll('#platformList .platform-row')).map((r) => r.getAttribute('data-platform'));
        assert.deepEqual(rowIds, ['openedu', 'moodle']);
        assert.equal(doc.getElementById('openBadgeMoodle').classList.contains('hidden'), false, 'Moodle gets открыто badge');
        assert.equal(doc.getElementById('openBadgeOpenedu').classList.contains('hidden'), true);

        // 2. Permanent Show button is hidden when tab reports hidden: false
        assert.equal(doc.getElementById('showStickBtn').classList.contains('hidden'), true);
        assert.equal(doc.getElementById('hiddenStickStrip').classList.contains('hidden'), true);

        // 3. Explicit tablist auto-selected Moodle on boot; toggling OpenEdu switch does NOT change selected tab!
        const tabOpenedu = doc.getElementById('tabOpenedu');
        const tabMoodle = doc.getElementById('tabMoodle');
        assert.equal(tabMoodle.getAttribute('aria-selected'), 'true');
        assert.equal(tabOpenedu.getAttribute('aria-selected'), 'false');
        doc.getElementById('toggleOpenedu').click();
        await new Promise((r) => setTimeout(r, 30));
        assert.equal(tabMoodle.getAttribute('aria-selected'), 'true', 'toggling platform switch must NOT change active settings tab');

        // 4. ArrowLeft switches tab to OpenEdu; disabled notice appears when disabled; collapsedMode dropdown is removed
        tabMoodle.dispatchEvent(new p.w.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
        await new Promise((r) => setTimeout(r, 30));
        assert.equal(tabOpenedu.getAttribute('aria-selected'), 'true');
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
