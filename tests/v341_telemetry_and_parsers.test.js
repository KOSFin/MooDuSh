const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const REPO = path.resolve(__dirname, '..');
const SettingsFacade = require('../js/core/settings_facade.js');
const moodleParser = require('../js/adapters/moodle_v2_parser.js');
const moodleGate = require('../js/adapters/moodle_legacy_gate.js');
const moodleContent = require('../js/adapters/moodle_v2_content.js');
const openeduParser = require('../js/openedu_parser.js');

function createTelemetryHarness({
    url = 'https://edu.kpfu.ru/mod/quiz/attempt.php?attempt=42&cmid=10',
    settings = {},
    extensionOrigin = 'chrome-extension://moodush-ext-id/',
    includeGetURL = true,
    loadMoodleParser = false,
    loadMoodleContent = false,
} = {}) {
    const dom = new JSDOM('<!doctype html><html><body></body></html>', {
        runScripts: 'outside-only',
        url,
    });
    const w = dom.window;
    const httpCalls = [];
    const normalized = SettingsFacade.normalizeSettings(settings);

    w.TextEncoder = TextEncoder;
    w.AbortController = globalThis.AbortController;
    w.chrome = {
        runtime: {
            getManifest: () => ({ version: '3.4.0' }),
            ...(includeGetURL
                ? {
                      getURL: (p = '') => {
                          const base = extensionOrigin.endsWith('/') ? extensionOrigin : extensionOrigin + '/';
                          return base + String(p || '').replace(/^\/+/, '');
                      },
                  }
                : {}),
            sendMessage: (msg, cb) => {
                if (msg?.type === 'PARAMEXT_HTTP') {
                    httpCalls.push({
                        url: msg.request.url,
                        headers: msg.request.headers,
                        packet: JSON.parse(msg.request.body),
                    });
                }
                if (typeof cb === 'function') cb({ ok: true, status: 200, json: {} });
            },
            lastError: null,
        },
        storage: {
            local: {
                get: async () => ({ [SettingsFacade.STORAGE_KEY]: normalized }),
                set: async () => {},
            },
            onChanged: {
                addListener() {},
                removeListener() {},
            },
        },
    };

    const scripts = [
        'js/build_config.js',
        'js/core/settings_facade.js',
        'js/platform_settings.js',
        'js/telemetry.js',
    ];
    if (loadMoodleParser) scripts.push('js/adapters/moodle_v2_parser.js');
    if (loadMoodleContent) {
        scripts.push('js/core/lms_v3_client.js', 'js/adapters/moodle_legacy_gate.js', 'js/adapters/moodle_v2_content.js');
    }

    for (const rel of scripts) {
        w.eval(fs.readFileSync(path.join(REPO, rel), 'utf8'));
    }

    return { dom, w, httpCalls };
}

async function flushMicrotasks(ms = 35) {
    await new Promise((r) => setTimeout(r, ms));
}

function loadOpeneduHarness(html, { extensionVersion = '3.4.0' } = {}) {
    const dom = new JSDOM(
        `<!doctype html><html><body>${html}</body></html>`,
        {
            runScripts: 'outside-only',
            url: 'https://courses.openedu.ru/xblock/block-v1:urfu+SoftSkills+fall_2026+type@vertical+block@testv1',
        },
    );
    const w = dom.window;
    const capturedUnknowns = [];
    const capturedApplyEvents = [];

    w.TextEncoder = TextEncoder;
    w.AbortController = globalThis.AbortController;
    w.HTMLElement.prototype.getBoundingClientRect = () => ({ width: 800, height: 30, top: 10, left: 10 });
    w.chrome = {
        runtime: {
            getManifest: () => ({ version: extensionVersion }),
            sendMessage: (_msg, cb) => {
                if (typeof cb === 'function') cb({ ok: true, status: 200, json: {} });
            },
            onMessage: { addListener() {}, removeListener() {} },
            lastError: null,
        },
        storage: {
            local: { get: async () => ({}), set: async () => {} },
            onChanged: { addListener() {}, removeListener() {} },
        },
    };

    for (const rel of [
        'js/build_config.js',
        'js/openedu_rules_client.js',
        'js/openedu_shared.js',
        'js/openedu_parser.js',
        'js/openedu_unknown_capture.js',
        'js/platform_settings.js',
    ]) {
        w.eval(fs.readFileSync(path.join(REPO, rel), 'utf8'));
    }

    // Intercept unknown-tasks and apply-events after real openedu_unknown_capture guards run!
    const origEnqueue = w.ParamExtOpeneduUnknownCapture.enqueue;
    const origCapture = w.ParamExtOpeneduUnknownCapture.capture;
    w.ParamExtOpeneduUnknownCapture.enqueue = (endpoint, entry, config) => {
        if (endpoint === 'unknown-tasks') capturedUnknowns.push(entry);
        if (endpoint === 'apply-events') capturedApplyEvents.push(entry);
        return origEnqueue(endpoint, entry, config);
    };
    w.ParamExtOpeneduUnknownCapture.capture = (el, reason, config) => {
        return origCapture(el, reason, config);
    };

    let contentSrc = fs.readFileSync(path.join(REPO, 'js/openedu_content.js'), 'utf8');
    contentSrc = contentSrc.replace(
        '    boot();',
        `settings = window.ParamExtSettings.normalizeSettings({
            platforms: { openedu: { enabled: true }, moodle: { enabled: true } },
            onboarding: { privacyAccepted: true, allowTechnicalDataCollection: true, completed: true },
            backend: { openedu: { apiBaseUrl: 'https://paramext.example.test/api', apiToken: 'tok-test' } },
            openedu: { mode: 'assist' }
        });
        window.__openeduTestApi = {
            parseQuestions,
            applyAnswersToQuestion,
            isLoadingAdvApp,
            hasUnmountedKnownAdvAppSpinner,
            getMatchingTableData,
            resolveTargetOptions
        };`,
    );
    w.eval(contentSrc);

    return { dom, w, api: w.__openeduTestApi, capturedUnknowns, capturedApplyEvents };
}

// ============================================================================
// 1. Telemetry ownership filtering, scope seeding & paramext transport routing
// ============================================================================

test('Telemetry: filters strictly page-only Chromium & Firefox/Gecko KPFU stacks, preserves own, mixed, stackless, and explicit push', async () => {
    const { dom, w, httpCalls } = createTelemetryHarness({
        url: 'https://edu.kpfu.ru/mod/quiz/attempt.php?attempt=901&cmid=55',
        extensionOrigin: 'moz-extension://11111111-2222-3333-4444-555555555555/',
        loadMoodleParser: true,
        settings: {
            platforms: { openedu: { enabled: false }, moodle: { enabled: true } },
            moodle: { enabled: true },
            onboarding: { privacyAccepted: true, allowTechnicalDataCollection: true, completed: true },
            backend: {
                openedu: { apiBaseUrl: 'https://paramext.example.test/api', apiToken: 'tok-paramext' },
                moodle: { apiBaseUrl: 'https://syncshare.naloaty.me/api', apiToken: 'tok-syncshare' },
            },
        },
    });
    try {
        assert.equal(w.ParamExtTelemetry.getActiveScope(), 'moodle-content');

        // 1. Real KPFU Firefox/Gecko unhandledrejection stack -> SKIPPED
        const kpfuErr = new w.TypeError('Tooltip.getInstance(button) is null');
        kpfuErr.stack = [
            'enableButtonTooltip@https://edu.kpfu.ru/lib/requirejs.php/1796667590/core/first.js:7020:3824',
            'async*resize_ob@https://edu.kpfu.ru/mod/quiz/attempt.php?attempt=901:1449:12',
            '@https://edu.kpfu.ru/mod/quiz/attempt.php?attempt=901:1450:5',
        ].join('\n');
        const rej1 = new w.Event('unhandledrejection');
        rej1.reason = kpfuErr;
        w.dispatchEvent(rej1);

        // 2. Chromium page-only stack -> SKIPPED
        const chromePageErr = new w.TypeError("Cannot read properties of null (reading 'enable')");
        chromePageErr.stack = [
            "TypeError: Cannot read properties of null (reading 'enable')",
            '    at enableButtonTooltip (https://edu.kpfu.ru/lib/requirejs.php/1796667590/core/first.js:7020:3824)',
            '    at Array.forEach (<anonymous>)',
            '    at https://edu.kpfu.ru/mod/quiz/attempt.php?attempt=901:1449:12',
        ].join('\n');
        w.dispatchEvent(new w.ErrorEvent('error', {
            message: chromePageErr.message,
            filename: 'https://edu.kpfu.ru/lib/requirejs.php/1796667590/core/first.js',
            error: chromePageErr,
        }));

        // 3. ErrorEvent with page-only filename & empty stack -> SKIPPED
        w.dispatchEvent(new w.ErrorEvent('error', {
            message: 'ResizeObserver loop limit exceeded',
            filename: 'https://edu.kpfu.ru/theme/space/script.js',
        }));

        await flushMicrotasks();
        assert.equal(httpCalls.length, 0, 'strictly page-only errors/rejections must produce 0 telemetry packets');

        // 4. Own extension stack (Gecko) -> PRESERVED & routed to paramext (NOT SyncShare!)
        const ownErr = new w.Error('own extension failure');
        ownErr.stack = 'parseQuestion@moz-extension://11111111-2222-3333-4444-555555555555/js/adapters/moodle_v2_parser.js:540:12';
        const rejOwn = new w.Event('unhandledrejection');
        rejOwn.reason = ownErr;
        w.dispatchEvent(rejOwn);
        await flushMicrotasks();
        assert.equal(httpCalls.length, 1);
        assert.equal(httpCalls[0].url, 'https://paramext.example.test/api/v2/logs/client');
        assert.equal(httpCalls[0].headers['X-API-Token'], 'tok-paramext');
        assert.equal(httpCalls[0].packet.client.platform, 'moodle');
        assert.equal(httpCalls[0].packet.client.parserVersion, 'moodle-parser-v2.0.0');
        assert.equal(httpCalls[0].packet.system.scope, 'moodle-content');

        // 5. Mixed extension + page stack -> PRESERVED
        const mixedErr = new w.Error('mixed stack failure');
        mixedErr.stack = [
            'Error: mixed stack failure',
            '    at mountInlineTrigger (moz-extension://11111111-2222-3333-4444-555555555555/js/ui/moodush_stick_ui.js:2835:9)',
            '    at https://edu.kpfu.ru/lib/requirejs.php/1796667590/core/first.js:7020:100',
        ].join('\n');
        w.dispatchEvent(new w.ErrorEvent('error', {
            message: mixedErr.message,
            filename: 'https://edu.kpfu.ru/lib/requirejs.php/1796667590/core/first.js',
            error: mixedErr,
        }));
        await flushMicrotasks();
        assert.equal(httpCalls.length, 2, 'mixed extension+page stack must be preserved');

        // 6. Stackless rejection -> PRESERVED
        const rejStackless = new w.Event('unhandledrejection');
        rejStackless.reason = 'plain string rejection';
        w.dispatchEvent(rejStackless);
        await flushMicrotasks();
        assert.equal(httpCalls.length, 3, 'stackless rejection must be preserved');

        // 7. Explicit telemetry.push with page-only stack -> NEVER filtered
        w.ParamExtTelemetry.push('custom_error', {
            message: 'explicitly logged',
            stack: 'enableButtonTooltip@https://edu.kpfu.ru/lib/requirejs.php/1796667590/core/first.js:7020:3824',
        }, 'moodle-content');
        await flushMicrotasks();
        assert.equal(httpCalls.length, 4, 'explicit telemetry.push must never be filtered');
        assert.ok(httpCalls.every((c) => !c.url.includes('syncshare.naloaty.me')), 'must never send client logs to SyncShare');
    } finally {
        dom.window.close();
    }
});

test('Telemetry: handles missing chrome.runtime.getURL safely, seeds OpenEdu precedence, and respects Moodle disabled & opt-out', async () => {
    // OpenEdu host takes precedence even if path looks like Moodle
    const hOpenEdu = createTelemetryHarness({
        url: 'https://courses.openedu.ru/mod/quiz/attempt.php?attempt=1',
        includeGetURL: false,
        settings: {
            platforms: { openedu: { enabled: true }, moodle: { enabled: true } },
            onboarding: { privacyAccepted: true, allowTechnicalDataCollection: true, completed: true },
            backend: { openedu: { apiBaseUrl: 'https://paramext.example.test/api', apiToken: 'tok-p' } },
        },
    });
    try {
        assert.equal(hOpenEdu.w.ParamExtTelemetry.getActiveScope(), 'openedu-content');
        // OpenEdu URL with @ in path in Gecko stack is parsed cleanly and skipped as page-only
        const openeduPageStack = 'fn@https://courses.openedu.ru/xblock/block-v1:urfu+LifeSafety+fall_2026+type@vertical+block@abc123:12:5';
        assert.equal(hOpenEdu.w.ParamExtTelemetry.isStrictlyPageOnlyError(openeduPageStack, ''), true);
        assert.equal(
            hOpenEdu.w.ParamExtTelemetry.isStrictlyPageOnlyError('fn@chrome-extension://some-id/js/openedu_content.js:10:2', ''),
            false,
        );
    } finally {
        hOpenEdu.dom.window.close();
    }

    // moodle.enabled === false blocks Moodle telemetry even when OpenEdu is enabled
    const hMoodleOff = createTelemetryHarness({
        url: 'https://edu.kpfu.ru/mod/quiz/review.php?attempt=77',
        settings: {
            platforms: { openedu: { enabled: true }, moodle: { enabled: true } },
            moodle: { enabled: false },
            onboarding: { privacyAccepted: true, allowTechnicalDataCollection: true, completed: true },
            backend: { openedu: { apiBaseUrl: 'https://paramext.example.test/api', apiToken: 'tok-p' } },
        },
    });
    try {
        assert.equal(hMoodleOff.w.ParamExtTelemetry.getActiveScope(), 'moodle-content');
        hMoodleOff.w.ParamExtTelemetry.push('error', { message: 'should drop' });
        await flushMicrotasks();
        assert.equal(hMoodleOff.httpCalls.length, 0, 'moodle.enabled=false must block Moodle logs');
    } finally {
        hMoodleOff.dom.window.close();
    }

    // allowTechnicalDataCollection === false blocks all telemetry
    const hOptOut = createTelemetryHarness({
        url: 'https://edu.kpfu.ru/mod/quiz/attempt.php?attempt=78',
        settings: {
            platforms: { openedu: { enabled: true }, moodle: { enabled: true } },
            moodle: { enabled: true },
            onboarding: { privacyAccepted: true, allowTechnicalDataCollection: false, completed: true },
            backend: { openedu: { apiBaseUrl: 'https://paramext.example.test/api', apiToken: 'tok-p' } },
        },
    });
    try {
        hOptOut.w.ParamExtTelemetry.push('error', { message: 'opted out' });
        await flushMicrotasks();
        assert.equal(hOptOut.httpCalls.length, 0, 'opt-out must block telemetry');
    } finally {
        hOptOut.dom.window.close();
    }

    // Synchronous moodle-content scope set by moodle_v2_content.js before async startup resolves
    const hSyncScope = createTelemetryHarness({
        url: 'https://lms.custom.edu/custom/path.php',
        loadMoodleParser: true,
        loadMoodleContent: true,
        settings: {
            platforms: { openedu: { enabled: false }, moodle: { enabled: true } },
            moodle: { enabled: true },
            onboarding: { privacyAccepted: true, allowTechnicalDataCollection: true, completed: true },
            backend: { openedu: { apiBaseUrl: 'https://paramext.example.test/api', apiToken: 'tok-p' } },
        },
    });
    try {
        assert.equal(
            hSyncScope.w.ParamExtTelemetry.getActiveScope(),
            'moodle-content',
            'moodle_v2_content.js must set moodle-content synchronously at boot',
        );
    } finally {
        hSyncScope.dom.window.close();
    }
});

// ============================================================================
// 2. OpenEdu production DOM sample fixes (95f6320a, rsv1/rsw, apply_failed, complex_table)
// ============================================================================

test('OpenEdu 95f6320a: MatchingTableVueApp with data-initial-data AND visible loadingspinner skips low_confidence and parse_failed', () => {
    const initialData = JSON.stringify({
        table: [
            [{ isFixed: true, value: ['Категория'] }, { isFixed: true, value: ['Описание'] }],
            [{ isFixed: true, value: ['A'] }, { isFixed: false, id: 'id_cell1' }],
        ],
        answers: [{ id: 'id_ans1', title: 'Ответ 1' }],
    }).replace(/"/g, '&quot;');

    const html = `
        <div class="problems-wrapper" data-problem-id="block-v1:urfu+SoftSkills+fall_2026+type@problem+block@95f6320a">
            <div class="problem">
                <div>
                    <div class="adv-app" data-type="MatchingTableVueApp" data-initial-data="${initialData}">
                        <span class="loadingspinner"></span>
                    </div>
                    <div>
                        <div class="wrapper-problem-response" aria-label="Вопрос 1" role="group">
                            <div id="inputtype_95f6320a_2_1" class=" capa_inputtype  textline">
                                <div class="unanswered ">
                                    <input type="text" name="input_95f6320a_2_1" id="input_95f6320a_2_1" value="">
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>`;

    const h = loadOpeneduHarness(html);
    try {
        const wrapper = h.w.document.querySelector('.problems-wrapper');
        const problem = h.w.document.querySelector('.problem');

        assert.equal(h.api.hasUnmountedKnownAdvAppSpinner(wrapper), true);
        assert.equal(h.api.parseQuestions().length, 0, 'must wait for Vue mount instead of parsing pre-mount spinner');
        assert.equal(openeduParser.parseDocumentTree(h.w.document).length, 0, 'openedu_parser must skip pre-mount spinner');
        assert.equal(h.capturedUnknowns.length, 0, 'must not capture low_confidence/parse_failed while spinner is visible');

        // Direct capture call for low_confidence on spinner block must also be skipped
        h.w.ParamExtOpeneduUnknownCapture.capture(problem, 'low_confidence', { apiBaseUrl: 'https://paramext.example.test/api' });
        assert.equal(h.capturedUnknowns.length, 0);

        // Once Vue mounts the table and removes spinner, question parses cleanly!
        const app = h.w.document.querySelector('.adv-app');
        app.innerHTML = `
            <div>
                <p>Сопоставьте категории и описания</p>
                <table class="matching-table">
                    <tr><td class="conf-text conf-header">Категория</td><td class="conf-text conf-header">Описание</td></tr>
                    <tr><td class="conf-text conf-header">A</td><td id="id_cell1" class="conf-answers-place conf-inputable input-place"></td></tr>
                </table>
                <div class="answers"><div id="id_ans1" class="answer"><p>Ответ 1</p></div></div>
            </div>`;
        assert.equal(h.api.hasUnmountedKnownAdvAppSpinner(wrapper), false);
        const qs = h.api.parseQuestions();
        assert.equal(qs.length, 1);
        assert.ok(qs[0].parseConfidence >= 0.85);
    } finally {
        h.dom.window.close();
    }
});

test('OpenEdu 74080777 & c81cb988: rsv1-problem and rsw-problem parse stage fields cleanly with high confidence and 0 low_confidence captures', () => {
    for (const prefix of ['rsv1', 'rsw']) {
        const html = `
            <div class="problems-wrapper" data-problem-id="block-v1:urfu+RUSSIANLANG_M1+fall_2026+type@problem+block@74080777">
                <div class="problem ${prefix}-problem">
                    <div>
                        <div class="${prefix}-root">
                            <p><strong>Прочитайте текст и определите его стилевые характеристики</strong></p>
                            <div class="${prefix}-text-template" style="display:none"><div><p>Скрытый шаблон 1</p></div></div>
                            <div class="${prefix}-stage">
                                <h3>Текст 1 из 6</h3>
                                <div><div><p>Образец текста для анализа.</p></div></div>
                                <div class="${prefix}-field">
                                    <label class="${prefix}-label">Функциональный стиль:
                                        <select aria-label="Функциональный стиль:">
                                            <option value="">Выберите...</option>
                                            <option value="sci">Научный</option>
                                            <option value="pub">Публицистический</option>
                                        </select>
                                    </label>
                                    <p class="${prefix}-feedback"></p>
                                </div>
                                <div class="${prefix}-field">
                                    <label class="${prefix}-label">Сфера деятельности:
                                        <select aria-label="Сфера деятельности:">
                                            <option value="">Выберите...</option>
                                            <option value="science">Наука</option>
                                            <option value="law">Право</option>
                                        </select>
                                    </label>
                                    <p class="${prefix}-feedback"></p>
                                </div>
                                <div class="${prefix}-field">
                                    <fieldset>
                                        <legend>Функции речи</legend>
                                        <label class="${prefix}-choice"><input type="checkbox" value="f1">Сообщение</label>
                                        <label class="${prefix}-choice"><input type="checkbox" value="f2">Воздействие</label>
                                        <label class="${prefix}-choice"><input type="checkbox" value="f3">Общение</label>
                                    </fieldset>
                                    <p class="${prefix}-feedback"></p>
                                </div>
                                <div class="${prefix}-controls">
                                    <button class="${prefix}-back" type="button" disabled>Назад</button>
                                    <button class="${prefix}-check" type="button" disabled>Проверить</button>
                                    <button class="${prefix}-next" type="button" disabled>Далее</button>
                                </div>
                            </div>
                            <div class="${prefix}-storage">
                                <div class="wrapper-problem-response" aria-label="Вопрос 1" role="group">
                                    <div id="inputtype_rsv_2_1" class=" capa_inputtype  textline">
                                        <div class="unanswered ">
                                            <input type="text" name="input_rsv_2_1" id="input_rsv_2_1" value="">
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>`;

        const h = loadOpeneduHarness(html);
        try {
            const contentQs = h.api.parseQuestions();
            assert.equal(contentQs.length, 3, `${prefix}: must parse 2 selects + 1 checkbox fieldset (no phantom label or storage text_input)`);
            assert.ok(contentQs.every((q) => q.questionType !== 'unknown'), `${prefix}: zero unknown questionTypes`);
            assert.ok(contentQs.every((q) => q.parseConfidence >= 0.85), `${prefix}: all questions high confidence`);
            assert.equal(h.capturedUnknowns.length, 0, `${prefix}: 0 low_confidence unknown captures`);

            const parserQs = openeduParser.parseDocumentTree(h.w.document);
            assert.equal(parserQs.length, 3, `${prefix}: openedu_parser must extract all 3 stage fields`);
            assert.ok(parserQs.every((q) => q.parseConfidence >= 0.85), `${prefix}: openedu_parser high confidence`);
            assert.ok(parserQs.some((q) => q.prompt.includes('Функциональный стиль')));
            assert.ok(parserQs.some((q) => q.prompt.includes('Сфера деятельности')));
            assert.ok(parserQs.some((q) => q.prompt.includes('Функции речи')));
        } finally {
            h.dom.window.close();
        }
    }
});

test('OpenEdu apply_failed checkboxes (f6461072 / b64d970b / a3c5ed8f): duplicate backend keys, ё/е & punctuation normalize cleanly, and graded/disabled checkboxes do not emit unknown-tasks', () => {
    const html = `
        <div class="problems-wrapper" data-problem-id="block-v1:urfu+LifeSafety+fall_2026+type@problem+block@f6461072">
            <div class="problem">
                <div class="wrapper-problem-response">
                    <fieldset>
                        <legend id="p1_2_1-legend" class="response-fieldset-legend field-group-hd"><span>Выберите верные утверждения о безопасности</span></legend>
                        <div class="field">
                            <input type="checkbox" name="input_p1_2_1[]" id="input_p1_2_1_choice_0" class="field-input input-checkbox" value="c0">
                            <label id="p1_2_1-choice_0-label" for="input_p1_2_1_choice_0">Учёт опасных факторов — обязателен;</label>
                        </div>
                        <div class="field">
                            <input type="checkbox" name="input_p1_2_1[]" id="input_p1_2_1_choice_1" class="field-input input-checkbox submitted" value="c1">
                            <label id="p1_2_1-choice_1-label" for="input_p1_2_1_choice_1">Оценка риска проводится регулярно:</label>
                        </div>
                        <div class="field">
                            <input type="checkbox" name="input_p1_2_1[]" id="input_p1_2_1_choice_2" class="field-input input-checkbox submitted" value="c2">
                            <label id="p1_2_1-choice_2-label" for="input_p1_2_1_choice_2">Неверный вариант</label>
                        </div>
                    </fieldset>
                </div>
            </div>
        </div>`;

    const h = loadOpeneduHarness(html);
    try {
        const [q] = h.api.parseQuestions();
        // Duplicate backend entries (e.g. shuffled answerKeys) + ё/е + dash + trailing colon differences
        const ok = h.api.applyAnswersToQuestion(q, [
            { answerKey: 'old_key_1', answerText: 'Учет опасных факторов - обязателен' },
            { answerKey: 'old_key_2', answerText: 'Учёт опасных факторов — обязателен;' },
            { answerKey: 'old_key_3', answerText: 'Оценка риска проводится регулярно' },
        ], 'set-all');
        assert.equal(ok, true, 'must deduplicate colliding targets and normalize ё/е, dash, trailing punctuation');
        assert.equal(h.capturedUnknowns.length, 0, '0 apply_failed unknown captures on success');
        assert.equal(h.w.document.getElementById('input_p1_2_1_choice_0').checked, true);
        assert.equal(h.w.document.getElementById('input_p1_2_1_choice_1').checked, true);
        assert.equal(h.w.document.getElementById('input_p1_2_1_choice_2').checked, false);

        // When all checkboxes are disabled (exhausted/graded), apply-events records disabled_controls, but 0 apply_failed unknown captures
        h.w.document.querySelectorAll('input[type="checkbox"]').forEach((el) => {
            el.checked = false;
            el.disabled = true;
        });
        const disabledOk = h.api.applyAnswersToQuestion(q, [
            { answerText: 'Учет опасных факторов - обязателен' },
        ], 'set-all');
        assert.equal(disabledOk, false);
        assert.equal(h.capturedApplyEvents.at(-1).failureReason, 'disabled_controls');
        assert.equal(h.capturedUnknowns.length, 0, 'all-disabled checkbox fieldset must not pollute unknown-tasks');
    } finally {
        h.dom.window.close();
    }
});

test('OpenEdu complex_table (f7aefe36 / e165f776 / 9c4f808c): supported MatchingTableVueApp and conf-table deduplicate targets, normalize ё/е, and never emit complex_table', () => {
    const html = `
        <div class="problems-wrapper" data-problem-id="block-v1:urfu+MCS+fall_2026+type@problem+block@9c4f808c">
            <div class="problem">
                <div>
                    <div class="matching_table disable-marker" id="task_9c4f808c">
                        <p><span>Соотнесите понятия с определениями</span></p>
                        <table class="conf-table">
                            <tbody>
                                <tr>
                                    <th class="conf-text conf-header">Термин</th>
                                    <th class="conf-text conf-header">Определение</th>
                                </tr>
                                <tr>
                                    <td class="conf-text conf-header">Расчёт</td>
                                    <td id="a1" class="conf-answers-place conf-inputable input-place"></td>
                                </tr>
                                <tr>
                                    <td class="conf-text conf-header">Анализ</td>
                                    <td id="a2" class="conf-answers-place conf-inputable input-place"></td>
                                </tr>
                            </tbody>
                        </table>
                        <div id="conf-id" class="conf-answers-place conf-inputable conf-all-answers halfs">
                            <div id="b1" class="conf-item conf-draggable">Количественная оценка</div>
                            <div id="b2" class="conf-item conf-draggable">Разбор структуры</div>
                        </div>
                        <div id="matching_table_input">
                            <div class="wrapper-problem-response" aria-label="Вопрос 1" role="group">
                                <div class="capa_inputtype textline">
                                    <div class="unanswered">
                                        <input type="text" name="input_9c4f808c_2_1" id="input_9c4f808c_2_1" value="">
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>`;

    const h = loadOpeneduHarness(html);
    try {
        const [q] = h.api.parseQuestions();
        // Duplicate backend pair + ё/е mismatch -> must apply cleanly!
        const ok = h.api.applyAnswersToQuestion(q, [
            { answerKey: 'match:old1:old2', answerText: 'Расчет / Определение: Количественная оценка' },
            { answerKey: 'match:old3:old4', answerText: 'Расчёт / Определение: Количественная оценка' },
            { answerKey: 'match:old5:old6', answerText: 'Анализ / Определение: Разбор структуры' },
        ], 'set-all');
        assert.equal(ok, true, 'conf-table must apply with duplicate keys and ё/е normalization');
        assert.equal(h.capturedUnknowns.length, 0);

        // Even when an unmatched answer fails on an already-supported matching table, apply-events logs it and 0 complex_table unknown captures fire!
        const unmatchedOk = h.api.applyAnswersToQuestion(q, [
            { answerText: 'Несуществующий ряд: Несуществующий ответ' },
        ], 'set-all');
        assert.equal(unmatchedOk, false);
        assert.equal(h.capturedApplyEvents.at(-1).failureReason, 'no_targets_matched');
        assert.equal(
            h.capturedUnknowns.filter((u) => u.reason === 'complex_table').length,
            0,
            'already-supported matching table must never emit complex_table',
        );
    } finally {
        h.dom.window.close();
    }
});

// ============================================================================
// 3. Moodle V2: calculated / calculatedsimple / calculatedmulti + hardened extraction
// ============================================================================

function moodleDoc(bodyHtml, stage = 'attempt') {
    const dom = new JSDOM(
        `<!doctype html><body class="course-12 cmid-34"><form id="responseform" action="attempt.php"><input type="hidden" name="cmid" value="34">${bodyHtml}</form></body>`,
        { url: `https://edu.kpfu.ru/mod/quiz/${stage}.php?attempt=777&cmid=34` },
    );
    return dom.window.document;
}

test('Moodle V2: calculated, calculatedsimple, calculatedmulti parse, key, route to moodush, extract review evidence, and apply + undo', async () => {
    const html = `
        <div id="question-777-1" class="que calculated deferredfeedback notyetanswered">
            <div class="info"><h3>Вопрос 1</h3><div class="grade">Макс. балл: 1,00</div></div>
            <div class="content"><div class="formulation">
                <div class="qtext">Вычислите площадь прямоугольника 3 x 4</div>
                <div class="ablock"><span class="answer"><input type="text" name="q777:1_answer" id="q777:1_answer" value=""></span></div>
            </div></div>
        </div>
        <div id="question-777-2" class="que calculatedsimple deferredfeedback notyetanswered">
            <div class="info"><h3>Вопрос 2</h3><div class="grade">Макс. балл: 1,00</div></div>
            <div class="content"><div class="formulation">
                <div class="qtext">Найдите скорость при s=100, t=5</div>
                <div class="ablock"><span class="answer"><input type="number" name="q777:2_answer" id="q777:2_answer" value=""></span>
                    <select name="q777:2_unit"><option value="0">Выберите...</option><option value="м/с">м/с</option><option value="км/ч">км/ч</option></select>
                </div>
            </div></div>
        </div>
        <div id="question-777-3" class="que calculatedmulti deferredfeedback notyetanswered">
            <div class="info"><h3>Вопрос 3</h3><div class="grade">Макс. балл: 1,00</div></div>
            <div class="content"><div class="formulation">
                <div class="qtext">Выберите результат 2 + 2</div>
                <div class="ablock"><div class="answer">
                    <div class="r0"><input type="radio" name="q777:3_answer" value="0" id="q777:3_answer0"><label for="q777:3_answer0">3</label></div>
                    <div class="r1"><input type="radio" name="q777:3_answer" value="1" id="q777:3_answer1"><label for="q777:3_answer1">4</label></div>
                </div></div>
            </div></div>
        </div>
        <div id="question-777-4" class="que calculatedmulti deferredfeedback notyetanswered">
            <div class="info"><h3>Вопрос 4</h3><div class="grade">Макс. балл: 1,00</div></div>
            <div class="content"><div class="formulation">
                <div class="qtext">Выберите чётные числа</div>
                <div class="ablock"><div class="answer">
                    <div class="r0"><input type="checkbox" name="q777:4_choice0" value="1" id="q777:4_choice0"><label for="q777:4_choice0">2</label></div>
                    <div class="r1"><input type="checkbox" name="q777:4_choice1" value="1" id="q777:4_choice1"><label for="q777:4_choice1">3</label></div>
                    <div class="r0"><input type="checkbox" name="q777:4_choice2" value="1" id="q777:4_choice2"><label for="q777:4_choice2">4</label></div>
                </div></div>
            </div></div>
        </div>`;

    const doc = moodleDoc(html, 'attempt');
    // Gate routes all calculated* pages to MooDuSh V2 in auto mode (SyncShare does not handle them)
    assert.equal(moodleGate.owner('attempt', doc, { providerMode: 'auto' }), 'moodush');

    const qs = await moodleParser.parseQuestions(doc);
    assert.equal(qs.length, 4);
    assert.deepEqual(qs.map((q) => q.question.qtype), ['calculated', 'calculatedsimple', 'calculatedmulti', 'calculatedmulti']);
    assert.ok(qs.every((q) => /^mq2_[a-f0-9]{64}$/.test(q.question.questionKey)));
    assert.ok(qs.every((q) => /^[a-f0-9]{64}$/.test(q.question.variant)), 'parametric types require non-empty variant');
    assert.equal(qs[2].question.multi, false);
    assert.equal(qs[3].question.multi, true);

    // Apply & Undo for all 4
    const r1 = await moodleParser.applyMoodleAnswer(qs[0], '12');
    assert.equal(r1.status, 'full');
    assert.equal(doc.getElementById('q777:1_answer').value, '12');
    assert.equal(r1.undo(), true);
    assert.equal(doc.getElementById('q777:1_answer').value, '');

    const r2 = await moodleParser.applyMoodleAnswer(qs[1], '["20","м/с"]');
    assert.equal(r2.status, 'full');
    assert.equal(doc.getElementById('q777:2_answer').value, '20');
    assert.equal(r2.undo(), true);

    const r3 = await moodleParser.applyMoodleAnswer(qs[2], '4');
    assert.equal(r3.status, 'full');
    assert.equal(doc.getElementById('q777:3_answer1').checked, true);
    assert.equal(r3.undo(), true);

    const r4 = await moodleParser.applyMoodleAnswer(qs[3], ['2', '4']);
    assert.equal(r4.status, 'full');
    assert.equal(doc.getElementById('q777:4_choice0').checked, true);
    assert.equal(doc.getElementById('q777:4_choice2').checked, true);
    assert.equal(r4.undo(), true);

    // Batch metadata uses shared Moodle parser version constant
    const scope = moodleParser.extractScope(doc.URL, doc);
    const batch = moodleParser.batch(scope, [moodleParser.queryItem(qs[0], 'stick')]);
    assert.equal(batch.client.parserVersion, moodleParser.PARSER_VERSION);
    assert.equal(batch.client.parserVersion, 'moodle-parser-v2.0.0');

    // Review evidence extraction (.rightanswer + grade)
    const revDoc = moodleDoc(`
        <div id="question-777-1" class="que calculated deferredfeedback correct">
            <div class="info"><h3>Вопрос 1</h3><div class="grade">Баллов: 1,00 из 1,00</div></div>
            <div class="content"><div class="formulation">
                <div class="qtext">Вычислите площадь прямоугольника 3 x 4</div>
                <div class="ablock"><span class="answer"><input type="text" name="q777:1_answer" value="12" readonly></span></div>
            </div><div class="outcome"><div class="rightanswer">Правильный ответ: 12</div></div></div>
        </div>`, 'review');
    const [rq] = await moodleParser.parseQuestions(revDoc);
    const ev = moodleParser.extractReviewEvidence(rq);
    assert.equal(ev.length, 2);
    assert.deepEqual(ev[0], { scope: 'question', kind: 'rightanswer', verdict: 'correct', response: '12' });
});

test('Moodle V2: hardened Moodle 4.x/5.x & theme_space multichoice, match, gapselect, image options, empty qtext', async () => {
    const doc = moodleDoc(`
        <!-- 1. Space theme multichoice: aria-labelledby lists .answernumber first, then answer-label; colon in ID -->
        <div id="question-888-1" class="que multichoice deferredfeedback notyetanswered">
            <div class="info"><h3>Вопрос 1</h3></div>
            <div class="content"><div class="formulation">
                <div class="qtext"><p>Что изображено на схеме?</p></div>
                <div class="ablock"><div class="answer">
                    <div class="r0">
                        <input type="radio" name="q888:1_answer" value="0" id="q888:1_answer0" aria-labelledby="q888:1_num0 q888:1_lbl0">
                        <span id="q888:1_num0" class="answernumber">a. </span>
                        <div id="q888:1_lbl0" data-region="answer-label"><div class="flex-fill ml-1"><p>Граф состояний</p></div></div>
                    </div>
                    <div class="r1">
                        <div class="form-check">
                            <input type="radio" name="q888:1_answer" value="1" id="q888:1_answer1" aria-labelledby="">
                        </div>
                        <label for="q888:1_answer1"><span class="answernumber">b. </span><div class="flex-fill">Дерево решений</div></label>
                    </div>
                </div></div>
            </div></div>
        </div>

        <!-- 2. Empty .qtext with prompt in .formulation > p + image-only options (pluginfile + data URI + alt-only img) -->
        <div id="question-888-2" class="que multichoice deferredfeedback notyetanswered">
            <div class="info"><h3>Вопрос 2</h3></div>
            <div class="content"><div class="formulation">
                <div class="qtext"></div>
                <p>Выберите верную диаграмму</p>
                <div class="ablock"><div class="answer">
                    <div class="r0">
                        <input type="radio" name="q888:2_answer" value="0" id="q888:2_answer0">
                        <div data-region="answer-label"><span class="answernumber">a. </span><img src="/pluginfile.php/33/question/answer/50001/1/91/opt_a.png" alt="Graph A"></div>
                    </div>
                    <div class="r1">
                        <input type="radio" name="q888:2_answer" value="1" id="q888:2_answer1">
                        <div data-region="answer-label"><span class="answernumber">b. </span><img src="data:image/png;base64,iVBORw0KGgo=" alt="Inline"></div>
                    </div>
                    <div class="r0">
                        <input type="radio" name="q888:2_answer" value="2" id="q888:2_answer2">
                        <div data-region="answer-label"><span class="answernumber">c. </span><img src="" alt="Диаграмма В"></div>
                    </div>
                </div></div>
            </div></div>
        </div>

        <!-- 3. Match question inside div.answer > table without .text/.control classes -->
        <div id="question-888-3" class="que match deferredfeedback notyetanswered">
            <div class="info"><h3>Вопрос 3</h3></div>
            <div class="content"><div class="formulation">
                <div class="qtext">Сопоставьте протоколы и порты</div>
                <div class="answer"><table>
                    <tr><td>HTTP</td><td><select name="q888:3_sub0"><option value="0">Выбрать...</option><option value="1">80</option><option value="2">443</option></select></td></tr>
                    <tr><td>HTTPS</td><td><select name="q888:3_sub1"><option value="0">Выбрать...</option><option value="1">80</option><option value="2">443</option></select></td></tr>
                </table></div>
            </div></div>
        </div>

        <!-- 4. Gapselect with value="-1" placeholder & MathJax aria-label without script -->
        <div id="question-888-4" class="que gapselect deferredfeedback notyetanswered">
            <div class="info"><h3>Вопрос 4</h3></div>
            <div class="content"><div class="formulation">
                <div class="qtext">Формула <mjx-container aria-label="a + b"></mjx-container> равна <select name="q888:4_p1"><option value="-1">&nbsp;</option><option value="1">сумме</option><option value="2">разности</option></select></div>
            </div></div>
        </div>`, 'attempt');

    const qs = await moodleParser.parseQuestions(doc);
    assert.equal(qs.length, 4);
    assert.ok(qs.every((q) => !q.unknown), 'all 4 hardened questions must parse without parse_failed');

    assert.deepEqual(qs[0].question.options, ['Граф состояний', 'Дерево решений']);
    assert.equal(qs[1].question.segments[0], 'Выберите верную диаграмму');
    assert.equal(qs[1].question.options.length, 3);
    assert.ok(qs[1].question.options.includes('[img:/pluginfile.php/33/question/answer/91/opt_a.png]'));
    assert.ok(qs[1].question.options.includes('Диаграмма В'));
    assert.ok(qs[1].question.options.some((o) => /^\[img:data-[a-f0-9]{16}\]$/.test(o)));

    assert.equal(qs[2].question.qtype, 'match');
    assert.deepEqual(qs[2].question.segments, ['Сопоставьте протоколы и порты', 'HTTP', 'HTTPS']);
    assert.deepEqual(qs[2].question.options, ['443', '80']);

    assert.equal(qs[3].question.qtype, 'gapselect');
    assert.ok(qs[3].question.segments[0].includes('a + b'));
    assert.deepEqual(qs[3].question.options, ['разности', 'сумме']);

    // Verify apply works on hardened multichoice & match
    const resChoice = await moodleParser.applyMoodleAnswer(qs[0], 'Дерево решений');
    assert.equal(resChoice.status, 'full');
    assert.equal(doc.getElementById('q888:1_answer1').checked, true);

    const resMatch = await moodleParser.applyMoodleAnswer(qs[2], { p1: '80', p2: '443' });
    assert.equal(resMatch.status, 'full');
});
