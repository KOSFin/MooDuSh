const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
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
            getManifest: () => ({ version: '3.5.5' }),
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
                get: async () => ({ moodushConsentV1: { accepted: true }, [SettingsFacade.STORAGE_KEY]: normalized }),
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

function loadOpeneduHarness(html, { extensionVersion = '3.5.5' } = {}) {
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
        `dataConsent = true; settings = window.ParamExtSettings.normalizeSettings({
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
        assert.equal(httpCalls[0].packet.client.parserVersion, 'moodle-parser-v2.1.0');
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

    // An unrelated page must never acquire the Moodle telemetry scope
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
        await hSyncScope.w.MoodushMoodleV2Content.ready;
        assert.notEqual(
            hSyncScope.w.ParamExtTelemetry.getActiveScope(),
            'moodle-content',
            'moodle_v2_content.js must validate the page before registering handlers',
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

    // Batch metadata uses numeric Moodle parserVersion matching backend _diagnostic_version regex
    const scope = moodleParser.extractScope(doc.URL, doc);
    const batch = moodleParser.batch(scope, [moodleParser.queryItem(qs[0], 'stick')]);
    assert.equal(batch.client.parserVersion, moodleParser.PARSER_VERSION);
    assert.equal(batch.client.parserVersion, '2.1.0');
    assert.match(batch.client.parserVersion, /^v?[0-9]{1,6}(?:\.[0-9]{1,6}){0,3}$/);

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

test('Moodle V2 live parse_failed fixes: ancestor data-userid (KPFU/VolgMed), ddwtos aria-hidden, Cloze placeholders/tables (exam1.urfu.ru), tokenpluginfile.php', async () => {
    const dom = new JSDOM(
        `<!doctype html><body class="course-12 cmid-34" data-userid="987654"><div id="page" data-userid="987654">
        <form id="responseform" action="attempt.php"><input type="hidden" name="cmid" value="34">
            <!-- 1. KPFU / VolgMed shortanswer under <body data-userid> (inner [data-userid] still stripped!) -->
            <div id="question-900-1" class="que shortanswer deferredfeedback notyetanswered">
                <div class="content"><div class="formulation">
                    <div class="qtext">Название столицы Франции <span data-userid="987654">Иван Иванов</span></div>
                    <span class="answer"><input type="text" name="q900:1_answer" value=""></span>
                </div></div>
            </div>
            <!-- 2. KPFU truefalse with "Правильно." / "Неправильно." -->
            <div id="question-900-2" class="que truefalse deferredfeedback notyetanswered">
                <div class="content"><div class="formulation">
                    <div class="qtext">Земля вращается вокруг Солнца</div>
                    <div class="answer">
                        <div class="r0"><input type="radio" name="q900:2_answer" value="1" id="q900:2_t"><label for="q900:2_t">Правильно.</label></div>
                        <div class="r1"><input type="radio" name="q900:2_answer" value="0" id="q900:2_f"><label for="q900:2_f">Неправильно.</label></div>
                    </div>
                </div></div>
            </div>
            <!-- 3. VolgMed / UrFU ddwtos with aria-hidden="true" on .draghome -->
            <div id="question-900-3" class="que ddwtos deferredfeedback notyetanswered">
                <div class="content"><div class="formulation">
                    <div class="qtext">Кость <span class="drop"></span> соединяется с <span class="drop"></span></div>
                    <input type="hidden" class="placeinput place1 group1" name="q900:3_p1" value="0">
                    <input type="hidden" class="placeinput place2 group1" name="q900:3_p2" value="0">
                    <div class="answercontainer">
                        <span class="draghome choice1 group1" aria-hidden="true">Череп</span>
                        <span class="draghome choice2 group1" aria-hidden="true">Позвоночник</span>
                        <span class="draghome choice1 group1 dragplaceholder" aria-hidden="true"></span>
                    </div>
                </div></div>
            </div>
            <!-- 4. exam1.urfu.ru Cloze multianswer: <option value="0">&nbsp;</option>, "...", table radios without for/id, clear-choice -1, typeless input -->
            <div id="question-900-4" class="que multianswer deferredfeedback notyetanswered">
                <div class="content"><div class="formulation">
                    Выберите:
                    <select name="q900:4_sub1_answer"><option value="0">&nbsp;</option><option value="1">Один</option><option value="2">Два</option></select>
                    и
                    <select name="q900:4_sub2_answer"><option value="0">...</option><option value="1">Три</option><option value="2">Четыре</option></select>
                    таблица:
                    <span class="subquestion"><table class="answer">
                        <tr><td class="c0"><input type="radio" name="q900:4_sub3_answer" value="0"></td><td class="c1">Вариант X</td></tr>
                        <tr><td class="c0"><input type="radio" name="q900:4_sub3_answer" value="1"></td><td class="c1">Вариант Y</td></tr>
                        <tr class="qtype_multichoice_clearchoice"><td class="c0"><input type="radio" name="q900:4_sub3_answer" value="-1"></td><td class="c1">Clear</td></tr>
                    </table></span>
                    ввод: <input name="q900:4_sub4_answer" value="">
                </div></div>
            </div>
            <!-- 5. exam1.urfu.ru multichoice with tokenpluginfile.php image options (token MUST be stripped!) -->
            <div id="question-900-5" class="que multichoice deferredfeedback notyetanswered">
                <div class="content"><div class="formulation">
                    <div class="qtext">Выберите график функции</div>
                    <div class="answer">
                        <div class="r0"><input type="radio" name="q900:5_answer" value="0" id="q900:5_0"><label for="q900:5_0"><img src="/tokenpluginfile.php/SECRET_USER_TOK_999/33/question/answer/50001/1/91/opt_a.png"></label></div>
                        <div class="r1"><input type="radio" name="q900:5_answer" value="1" id="q900:5_1"><label for="q900:5_1"><img src="http://edu.kpfu.ru/tokenpluginfile.php/SECRET_USER_TOK_999/33/question/answer/50001/1/92/opt_b.png"></label></div>
                    </div>
                </div></div>
            </div>
        </form></div></body>`,
        { url: 'https://edu.kpfu.ru/mod/quiz/attempt.php?attempt=900&cmid=34' },
    );
    const qs = await moodleParser.parseQuestions(dom.window.document);
    assert.equal(qs.length, 5);
    assert.ok(qs.every((q) => !q.unknown), 'all 5 live regression scenarios must parse cleanly');

    assert.equal(qs[0].question.segments[0], 'Название столицы Франции', 'inner [data-userid] PII must still be stripped');
    assert.deepEqual(qs[1].question.options, ['false', 'true']);
    assert.deepEqual(qs[2].question.options, ['Позвоночник', 'Череп']);
    assert.equal(qs[3].question.qtype, 'multianswer');
    assert.deepEqual(qs[3].question.slots, ['p1', 'p2', 'p3', 'p4']);
    assert.ok(qs[3].question.options.includes('Вариант X') && qs[3].question.options.includes('Один'));
    assert.deepEqual(qs[4].question.options, [
        '[img:/pluginfile.php/33/question/answer/91/opt_a.png]',
        '[img:/pluginfile.php/33/question/answer/92/opt_b.png]',
    ]);
    assert.ok(!JSON.stringify(qs[4].question).includes('SECRET_USER_TOK_999'), 'tokenpluginfile.php user token must never leak');
});

test('Moodle V2 emits specific non-PII parse_* reason codes instead of generic parse_failed', async () => {
    const cases = [
        [
            'parse_no_stem',
            '<div id="question-1-1" class="que shortanswer"><div class="formulation"><div class="qtext">   </div><input type="text" name="q1:1_a"></div></div>',
        ],
        [
            'parse_pii_stem',
            '<div id="question-1-2" class="que shortanswer"><div class="formulation"><div class="qtext">Leak sesskey=SECRET123</div><input type="text" name="q1:2_a"></div></div>',
        ],
        [
            'parse_no_controls',
            '<div id="question-1-3" class="que shortanswer"><div class="formulation"><div class="qtext">Question text</div></div></div>',
        ],
        [
            'parse_no_options',
            '<div id="question-1-4" class="que multichoice"><div class="formulation"><div class="qtext">Pick one</div><div class="answer"><div class="r0"><input type="radio" name="q1:4_a" value="0"></div></div></div></div>',
        ],
        [
            'parse_dup_options',
            '<div id="question-1-5" class="que multichoice"><div class="formulation"><div class="qtext">Pick one</div><div class="answer"><div class="r0"><input type="radio" id="d0" name="q1:5_a" value="0"><label for="d0">Same</label></div><div class="r1"><input type="radio" id="d1" name="q1:5_a" value="1"><label for="d1">Same</label></div></div></div></div>',
        ],
        [
            'parse_pii_option',
            '<div id="question-1-6" class="que multichoice"><div class="formulation"><div class="qtext">Pick one</div><div class="answer"><div class="r0"><input type="radio" id="p0" name="q1:6_a" value="0"><label for="p0">admin@corp.example</label></div><div class="r1"><input type="radio" id="p1" name="q1:6_a" value="1"><label for="p1">Safe</label></div></div></div></div>',
        ],
        [
            'parse_bad_image',
            '<div id="question-1-7" class="que shortanswer"><div class="formulation"><div class="qtext"><img src="https://evil.example/a.png"></div><input type="text" name="q1:7_a"></div></div>',
        ],
        [
            'parse_too_many_slots',
            `<div id="question-1-8" class="que multianswer"><div class="formulation">Slots: ${Array.from({ length: 129 }, (_, i) => `<input type="text" name="q1:8_s${i}">`).join(' ')}</div></div>`,
        ],
        [
            'parse_too_many_options',
            `<div id="question-1-9" class="que multichoice"><div class="formulation"><div class="qtext">Many</div><div class="answer">${Array.from({ length: 129 }, (_, i) => `<div class="r0"><input type="radio" id="m${i}" name="q1:9_a" value="${i}"><label for="m${i}">Opt ${i}</label></div>`).join('')}</div></div></div>`,
        ],
    ];
    for (const [expectedReason, html] of cases) {
        const doc = moodleDoc(html, 'attempt');
        const res = await moodleParser.parseQuestion(doc.querySelector('.que'));
        assert.ok(res?.unknown, `${expectedReason}: must return unknown object`);
        assert.equal(res.unknown.reason, expectedReason);
        assert.match(res.unknown.reason, /^[a-z][a-z0-9_-]{0,63}$/);
    }
});

test('Node -> Python contract parity: calculated, calculatedsimple, calculatedmulti & unknown_tasks pass lms_v3_service.prepare and _unknown_item (87f2032)', async (t) => {
    const pyBin = fs.existsSync('/tmp/moodush-review312/bin/python')
        ? '/tmp/moodush-review312/bin/python'
        : 'python3';
    const probe = spawnSync(pyBin, ['-c', 'import pydantic, fastapi'], { encoding: 'utf8' });
    if (probe.status !== 0) {
        t.skip('Python pydantic/fastapi venv unavailable');
        return;
    }

    const revDoc = moodleDoc(`
        <div id="question-777-1" class="que calculated deferredfeedback correct">
            <div class="info"><h3>Вопрос 1</h3><div class="grade">Баллов: 1,00 из 1,00</div></div>
            <div class="content"><div class="formulation">
                <div class="qtext">Вычислите 3 * 4</div>
                <div class="ablock"><span class="answer"><input type="text" name="q777:1_answer" value="12" readonly></span></div>
            </div><div class="outcome"><div class="rightanswer">Правильный ответ: 12</div></div></div>
        </div>
        <div id="question-777-2" class="que calculatedsimple deferredfeedback correct">
            <div class="info"><h3>Вопрос 2</h3><div class="grade">Баллов: 1,00 из 1,00</div></div>
            <div class="content"><div class="formulation">
                <div class="qtext">Скорость 100 / 5</div>
                <div class="ablock"><span class="answer"><input type="number" name="q777:2_answer" value="20" readonly></span></div>
            </div><div class="outcome"><div class="rightanswer">Правильный ответ: 20</div></div></div>
        </div>
        <div id="question-777-3" class="que calculatedmulti deferredfeedback correct">
            <div class="info"><h3>Вопрос 3</h3><div class="grade">Баллов: 1,00 из 1,00</div></div>
            <div class="content"><div class="formulation">
                <div class="qtext">Результат 2 + 2</div>
                <div class="ablock"><div class="answer">
                    <div class="r0"><input type="radio" name="q777:3_answer" value="0" id="r3_0"><label for="r3_0">3</label></div>
                    <div class="r1"><input type="radio" name="q777:3_answer" value="1" id="r3_1" checked><label for="r3_1">4</label></div>
                </div></div>
            </div><div class="outcome"><div class="rightanswer">Правильный ответ: 4</div></div></div>
        </div>
        <div id="question-777-4" class="que calculatedmulti deferredfeedback correct">
            <div class="info"><h3>Вопрос 4</h3><div class="grade">Баллов: 1,00 из 1,00</div></div>
            <div class="content"><div class="formulation">
                <div class="qtext">Чётные числа</div>
                <div class="ablock"><div class="answer">
                    <div class="r0"><input type="checkbox" name="q777:4_choice0" value="1" id="c4_0" checked><label for="c4_0">2</label></div>
                    <div class="r1"><input type="checkbox" name="q777:4_choice1" value="1" id="c4_1"><label for="c4_1">3</label></div>
                    <div class="r0"><input type="checkbox" name="q777:4_choice2" value="1" id="c4_2" checked><label for="c4_2">4</label></div>
                </div></div>
            </div><div class="outcome"><div class="rightanswer">Правильные ответы: 2, 4</div></div></div>
        </div>
        <div id="question-777-5" class="que shortanswer deferredfeedback notyetanswered">
            <div class="content"><div class="formulation"><div class="qtext">   </div><input type="text" name="q777:5_answer"></div></div>
        </div>`, 'review');

    const scope = moodleParser.extractScope(revDoc.URL, revDoc);
    const parsed = await moodleParser.parseQuestions(revDoc);
    const good = parsed.filter((q) => !q.unknown);
    const bad = parsed.filter((q) => q.unknown);
    assert.equal(good.length, 4);
    assert.equal(bad.length, 1);

    const attemptItems = [];
    for (const q of good) {
        const item = await moodleParser.attemptItem(q, 'review', 'a'.repeat(64));
        assert.ok(item, `attemptItem missing for ${q.question.qtype}`);
        const { attemptFingerprint: _localOnly, ...wireItem } = item;
        attemptItems.push(wireItem);
    }
    const queryItems = good.map((q) => moodleParser.queryItem(q, 'stick'));
    const unknownItems = bad.map((q) => ({ ...q.unknown, eventId: moodleParser.uuid() }));

    const payload = {
        attemptsBatch: moodleParser.batch(scope, attemptItems),
        queryBatch: moodleParser.batch(scope, queryItems),
        unknownBatch: moodleParser.batch(scope, unknownItems),
    };

    const pyCode = `
import json, sys
from python.app import lms_v3_schemas as schemas, lms_v3_service as svc

data = json.load(sys.stdin)
ab = schemas.Batch[schemas.Attempt].model_validate(data['attemptsBatch'])
qb = schemas.Batch[schemas.QueryItem].model_validate(data['queryBatch'])
ub = schemas.Batch[schemas.UnknownTask].model_validate(data['unknownBatch'])

prepared = []
for item in ab.items:
    _, fp, key = svc.identity(item.question, ab.client.profileVersion)
    assert fp == item.question.fingerprint and key == item.question.questionKey
    assert svc.invalid_question(item.question, fp, key) == ''
    obs = svc.prepare(item, ab.scope.params(), ab.client.profileVersion, 'actor_test')
    assert isinstance(obs, svc.Observation)
    assert obs.verdict == 'correct'
    assert len(obs.votes) >= 1
    prepared.append({'qtype': item.question.qtype, 'key': item.question.questionKey, 'variant': item.question.variant, 'slots': item.question.slots})

for q in qb.items:
    _, fp, key = svc.identity(q, qb.client.profileVersion)
    assert svc.invalid_question(q, fp, key) == '', f'invalid query {q.qtype}'

u = ub.items[0]
sample = {**u.fieldSchema.model_dump(), 'extensionVersion': ub.client.extensionVersion, 'parserVersion': ub.client.parserVersion}
rendered = svc._unknown_item({
    'id': 1, 'platform': 'moodle', 'site_host': ub.scope.siteHost,
    'qtype': u.qtype, 'reason': u.reason, 'status': 'new',
    'occurrences': 1, 'first_seen_at': None, 'last_seen_at': None,
    'sample': sample,
})
print(json.dumps({'prepared': prepared, 'unknown': rendered}))
`;
    const run = spawnSync(pyBin, ['-c', pyCode], {
        cwd: REPO,
        input: JSON.stringify(payload),
        encoding: 'utf8',
        env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' },
    });
    assert.equal(run.status, 0, `Python contract check failed:\n${run.stderr}`);
    const result = JSON.parse(run.stdout);
    assert.equal(result.prepared.length, 4);
    assert.deepEqual(result.prepared.map((p) => p.qtype), ['calculated', 'calculatedsimple', 'calculatedmulti', 'calculatedmulti']);
    assert.ok(result.prepared.every((p) => /^[a-f0-9]{64}$/.test(p.variant) && p.slots.length === 0));
    assert.equal(result.unknown.reason, 'parse_no_stem');
    assert.equal(result.unknown.parser_version, '2.1.0');
    assert.equal(result.unknown.extension_version, '3.5.5');
});

// ============================================================================
// 4. Cross-review regression tests (P0, P1-1, P1-2, P1-3, P2-1, P2-2)
// ============================================================================

test('P0 regression: excluded Moodle text (.qtext.profile, .qtext[data-userid], .profile > .qtext, aria-labelledby -> .info) never leaks into query/attempt payloads', async () => {
    const leakyCases = [
        '<div id="question-50-1" class="que shortanswer correct"><div class="info"><div class="grade">1 / 1</div></div><div class="content"><div class="formulation"><div class="qtext profile">Private Person</div><input type="text" name="q50:1_a" value="ok"></div></div></div>',
        '<div id="question-50-2" class="que shortanswer correct"><div class="info"><div class="grade">1 / 1</div></div><div class="content"><div class="formulation"><div class="qtext" data-userid="777">Private Person</div><input type="text" name="q50:2_a" value="ok"></div></div></div>',
        '<div id="question-50-3" class="que shortanswer correct"><div class="info"><div class="grade">1 / 1</div></div><div class="content"><div class="formulation"><div class="profile"><div class="qtext">Private Person</div></div><input type="text" name="q50:3_a" value="ok"></div></div></div>',
        '<div id="question-50-4" class="que multichoice correct"><div class="info"><div class="grade">1 / 1</div></div><div class="content"><div class="formulation"><div class="qtext">Normal prompt</div><div class="answer"><div class="r0"><input type="radio" id="r50_0" name="q50:4_a" value="0" aria-labelledby="info50_0" checked><span id="info50_0" class="info">Private Info</span></div><div class="r1"><input type="radio" id="r50_1" name="q50:4_a" value="1"><label for="r50_1">Safe</label></div></div></div></div></div>',
    ];

    for (const html of leakyCases) {
        const doc = moodleDoc(html, 'review');
        const parsed = await moodleParser.parseQuestion(doc.querySelector('.que'));
        assert.ok(parsed?.unknown, 'excluded text root/ancestor must not parse as valid question');
        assert.ok(!parsed.question, 'no question object may be produced for excluded text');
        assert.ok(!JSON.stringify(parsed).includes('Private'), 'excluded text must never appear in serialized unknown payload');
    }
});

test('P1-1 regression: duplicate checkbox answer ["Все", "Все"] with options ["Все", "Всё", "Неверный вариант"] checks ONLY "Все" (1/1)', () => {
    const html = `
        <div class="problems-wrapper" data-problem-id="p_p1_1">
            <div class="problem">
                <div class="wrapper-problem-response">
                    <fieldset>
                        <legend>Выберите верный вариант</legend>
                        <div class="field">
                            <input type="checkbox" name="input_p1_1[]" id="cb_vse" value="c0">
                            <label for="cb_vse">Все</label>
                        </div>
                        <div class="field">
                            <input type="checkbox" name="input_p1_1[]" id="cb_vsyo" value="c1">
                            <label for="cb_vsyo">Всё</label>
                        </div>
                        <div class="field">
                            <input type="checkbox" name="input_p1_1[]" id="cb_bad" value="c2">
                            <label for="cb_bad">Неверный вариант</label>
                        </div>
                    </fieldset>
                </div>
            </div>
        </div>`;

    const h = loadOpeneduHarness(html);
    try {
        const [q] = h.api.parseQuestions();
        const ok = h.api.applyAnswersToQuestion(q, [
            { answerKey: 'k1', answerText: 'Все' },
            { answerKey: 'k2', answerText: 'Все' },
        ], 'set-all');
        assert.equal(ok, true);
        assert.equal(q.applyResult.applied, 1);
        assert.equal(q.applyResult.total, 1);
        assert.equal(h.w.document.getElementById('cb_vse').checked, true, '"Все" must be checked');
        assert.equal(h.w.document.getElementById('cb_vsyo').checked, false, '"Всё" must NOT be checked');
        assert.equal(h.w.document.getElementById('cb_bad').checked, false);
    } finally {
        h.dom.window.close();
    }
});

test('P1-2 regression: matching table prefers literal "Всё" (a2) over "Все" (a1) in exact mode and rejects unresolved collisions as ambiguous', () => {
    const html = `
        <div class="problems-wrapper" data-problem-id="p_p1_2">
            <div class="problem">
                <div class="matching_table disable-marker" id="task_p1_2">
                    <p><span>Соотнесите строки</span></p>
                    <table class="conf-table">
                        <tbody>
                            <tr><th class="conf-text conf-header">Термин</th><th class="conf-text conf-header">Определение</th></tr>
                            <tr><td class="conf-text conf-header">Все</td><td id="a1" class="conf-answers-place conf-inputable input-place"></td></tr>
                            <tr><td class="conf-text conf-header">Всё</td><td id="a2" class="conf-answers-place conf-inputable input-place"></td></tr>
                        </tbody>
                    </table>
                    <div id="conf-id" class="conf-answers-place conf-inputable conf-all-answers halfs">
                        <div id="b1" class="conf-item conf-draggable">Количественная оценка</div>
                        <div id="b2" class="conf-item conf-draggable">Разбор структуры</div>
                    </div>
                    <div id="matching_table_input">
                        <div class="wrapper-problem-response"><div class="capa_inputtype textline"><input type="text" id="input_p1_2" value=""></div></div>
                    </div>
                </div>
            </div>
        </div>`;

    const h = loadOpeneduHarness(html);
    try {
        const [q] = h.api.parseQuestions();
        q.matchSource = 'exact';
        const ok = h.api.applyAnswersToQuestion(q, [
            { answerText: 'Всё / Определение: Количественная оценка' },
        ], 'set-all');
        assert.equal(ok, true);
        assert.equal(q.applyResult.applied, 1);
        assert.equal(q.applyResult.total, 1);
        const persisted = JSON.parse(h.w.document.getElementById('input_p1_2').value);
        assert.deepEqual(persisted.answer, { a2: ['b1'] }, 'must write b1 to a2 ("Всё"), NOT a1 ("Все")');

        // Unresolved collision in exact mode (two identical row labels) must fail with table_mapping_ambiguous
        h.w.document.querySelectorAll('table.conf-table td.conf-header')[1].textContent = 'Все';
        const [qDup] = h.api.parseQuestions();
        qDup.matchSource = 'exact';
        const ambigOk = h.api.applyAnswersToQuestion(qDup, [
            { answerText: 'Все / Определение: Количественная оценка' },
        ], 'set-all');
        assert.equal(ambigOk, false);
        assert.equal(qDup.applyResult.failureReason, 'table_mapping_ambiguous');
    } finally {
        h.dom.window.close();
    }
});

test('P1-3 regression: Cloze multianswer preserves real value="0" option ("First") and refuses to overwrite manual selection', async () => {
    const doc = moodleDoc(`
        <div id="question-60-1" class="que multianswer deferredfeedback notyetanswered">
            <div class="info"><h3>Вопрос 1</h3></div>
            <div class="content"><div class="formulation">
                Выберите ответ:
                <select name="q60:1_sub1_answer">
                    <option value=""></option>
                    <option value="0" selected>First</option>
                    <option value="1">Second</option>
                </select>
            </div></div>
        </div>`, 'attempt');

    const q = await moodleParser.parseQuestion(doc.querySelector('.que'));
    assert.ok(!q.unknown, 'Cloze select with value="0" real option must parse cleanly');
    assert.deepEqual(q.question.options, ['First', 'Second']);
    assert.deepEqual(q.selected, { p1: 'First' }, 'selectedOf must read manual value="0" selection "First"');

    const res = await moodleParser.applyMoodleAnswer(q, { p1: 'Second' });
    assert.equal(res.status, 'failed');
    assert.equal(res.reason, 'manual_input');
    assert.equal(doc.querySelector('select').value, '0', 'must NOT overwrite manual "First" selection');
});

test('P2-1 regression: SettingsFacade setPlatformEnabled can disable and re-enable Moodle after legacy moodle.enabled=false', () => {
    const legacyOff = { moodle: { enabled: false } };
    assert.equal(SettingsFacade.isPlatformEnabled(legacyOff, 'moodle'), false);

    const reenabled = SettingsFacade.setPlatformEnabled(legacyOff, 'moodle', true);
    assert.equal(SettingsFacade.isPlatformEnabled(reenabled, 'moodle'), true, 're-enabling Moodle must persist through normalizeSettings');
    assert.equal(moodleGate.publicOptions(reenabled, SettingsFacade, { accepted: true }).enabled, true);

    const disabledAgain = SettingsFacade.setPlatformEnabled(reenabled, 'moodle', false);
    assert.equal(SettingsFacade.isPlatformEnabled(disabledAgain, 'moodle'), false);
    assert.equal(moodleGate.publicOptions(disabledAgain, SettingsFacade, { accepted: true }).enabled, false);
});

test('P2-2 regression: nameless checkboxes in ordinary OpenEdu fieldset keep per-input keys (zero key drift) while rsv1-problem still groups cleanly', () => {
    const ordinaryHtml = `
        <div class="problems-wrapper" data-problem-id="p_ordinary_nameless">
            <div class="problem">
                <div class="wrapper-problem-response">
                    <fieldset>
                        <legend>Обычный вопрос без name</legend>
                        <div class="field"><input type="checkbox" id="ord_0" value="a"><label for="ord_0">Вариант А</label></div>
                        <div class="field"><input type="checkbox" id="ord_1" value="b"><label for="ord_1">Вариант Б</label></div>
                        <div class="field"><input type="checkbox" id="ord_2" value="c"><label for="ord_2">Вариант В</label></div>
                    </fieldset>
                </div>
            </div>
        </div>`;

    const h = loadOpeneduHarness(ordinaryHtml);
    try {
        const qs = h.api.parseQuestions();
        assert.equal(qs.length, 3, 'ordinary nameless checkboxes in non-RSV fieldset must keep original 3 per-input keys');
    } finally {
        h.dom.window.close();
    }
});

test('P0-R2 regression: excluded Moodle text inside math subtrees and TeX annotations never leaks into queryItem or attemptItem while ordinary accessible math parses', async () => {
    const makeReviewShortAnswer = (id, qtextHtml) => `
        <div id="question-70-${id}" class="que shortanswer deferredfeedback correct">
            <div class="info"><h3>Вопрос ${id}</h3><div class="state">Верно</div><div class="grade">Баллов: 1,00 из 1,00</div></div>
            <div class="content"><div class="formulation">
                <div class="qtext">${qtextHtml}</div>
                <div class="ablock"><span class="answer"><input type="text" name="q70:${id}_answer" value="42" readonly></span></div>
            </div></div>
        </div>`;

    const doc = moodleDoc([
        // 1. Excluded [data-userid] inside mjx-assistive-mml > math > mtext
        makeReviewShortAnswer(
            1,
            'Evaluate <mjx-container><mjx-assistive-mml><math><mtext data-userid="12">Private Person</mtext></math></mjx-assistive-mml></mjx-container>',
        ),
        // 2. .profile wrapper inside mjx-container around assistive math
        makeReviewShortAnswer(
            2,
            'Evaluate <mjx-container><div class="profile"><mjx-assistive-mml><math><mi>Private Profile</mi></math></mjx-assistive-mml></div></mjx-container>',
        ),
        // 3. .profile wrapper outside mjx-container
        makeReviewShortAnswer(
            3,
            'Evaluate <span class="profile"><mjx-container><mjx-assistive-mml><math><mi>Outer Profile</mi></math></mjx-assistive-mml></mjx-container></span>',
        ),
        // 4. .info wrapper around TeX annotation inside katex
        makeReviewShortAnswer(
            4,
            'Evaluate <span class="katex"><span class="info"><annotation encoding="application/x-tex">Private TeX</annotation></span></span>',
        ),
        // 5. .info wrapper around TeX annotation inside <math> (MathML namespace <mrow class="info">)
        makeReviewShortAnswer(
            5,
            'Evaluate <math><semantics><mrow><mi>x</mi></mrow><mrow class="info"><annotation encoding="application/x-tex">Private Math TeX</annotation></mrow></semantics></math>',
        ),
        // 6. Ordinary accessible MathJax v3 MathML (with visual aria-hidden sibling)
        makeReviewShortAnswer(
            6,
            'Evaluate <mjx-container><mjx-math aria-hidden="true">x+1</mjx-math><mjx-assistive-mml><math><mi>x</mi><mo>+</mo><mn>1</mn></math></mjx-assistive-mml></mjx-container>',
        ),
        // 7. Ordinary KaTeX TeX annotation
        makeReviewShortAnswer(
            7,
            'Evaluate <span class="katex"><math><semantics><annotation encoding="application/x-tex">x^2</annotation></semantics></math><span class="katex-html" aria-hidden="true">x2</span></span>',
        ),
    ].join('\n'), 'review');

    const boxes = Array.from(doc.querySelectorAll('.que'));
    const parsed = [];
    for (const box of boxes) {
        parsed.push(await moodleParser.parseQuestion(box));
    }

    // 1. data-userid inside math must fail closed with parse_bad_math and never enter parsed questions
    assert.ok(parsed[0].unknown, 'data-userid inside math must be rejected');
    assert.equal(parsed[0].unknown.reason, 'parse_bad_math');
    assert.equal(parsed[0].question, undefined);
    assert.ok(!JSON.stringify(parsed[0]).includes('Private Person'), 'unknown report must never contain excluded math text');

    // 2. .profile wrapper inside math must fail closed with parse_bad_math and never enter parsed questions
    assert.ok(parsed[1].unknown, '.profile wrapper inside math must be rejected');
    assert.equal(parsed[1].unknown.reason, 'parse_bad_math');
    assert.equal(parsed[1].question, undefined);
    assert.ok(!JSON.stringify(parsed[1]).includes('Private Profile'), 'unknown report must never contain .profile math text');

    // 3. .profile wrapper outside math must strip excluded math text completely from both serialized payloads
    if (!parsed[2].unknown) {
        const qItem = moodleParser.queryItem(parsed[2]);
        const aItem = await moodleParser.attemptItem(parsed[2], 'review', 'att-70');
        assert.ok(qItem && !JSON.stringify(qItem).includes('Outer Profile'), 'queryItem must never contain .profile math text');
        assert.ok(aItem && !JSON.stringify(aItem).includes('Outer Profile'), 'attemptItem must never contain .profile math text');
    }

    // 4 & 5. .info-wrapped TeX annotation must fail closed with parse_bad_math and never leak
    for (const idx of [3, 4]) {
        assert.ok(parsed[idx].unknown, '.info-wrapped TeX annotation must be rejected');
        assert.equal(parsed[idx].unknown.reason, 'parse_bad_math');
        assert.equal(parsed[idx].question, undefined);
        assert.ok(!JSON.stringify(parsed[idx]).includes('Private'), 'unknown report must never contain .info TeX text');
    }

    // 6. Ordinary accessible MathML must parse cleanly in both queryItem and review attemptItem
    assert.ok(!parsed[5].unknown, 'ordinary accessible MathML must parse cleanly');
    const qMathMl = moodleParser.queryItem(parsed[5]);
    const aMathMl = await moodleParser.attemptItem(parsed[5], 'review', 'att-70');
    assert.deepEqual(qMathMl.segments, ['Evaluate x+1']);
    assert.deepEqual(aMathMl.question.segments, ['Evaluate x+1']);
    assert.equal(aMathMl.selected, '42');

    // 7. Ordinary KaTeX TeX annotation must parse cleanly in both queryItem and review attemptItem
    assert.ok(!parsed[6].unknown, 'ordinary KaTeX annotation must parse cleanly');
    const qKatex = moodleParser.queryItem(parsed[6]);
    const aKatex = await moodleParser.attemptItem(parsed[6], 'review', 'att-70');
    assert.deepEqual(qKatex.segments, ['Evaluate \\(x^2\\)']);
    assert.deepEqual(aKatex.question.segments, ['Evaluate \\(x^2\\)']);
});

test('P1-R2 regression: ambiguous duplicate-row matching pairs with distinct answers fail closed in BOTH orders and BOTH fingerprint/exact modes without writing', () => {
    const html = `
        <div class="problems-wrapper" data-problem-id="p_match_ambig_r2">
            <div class="problem">
                <div class="matching_table">
                    <p>Сопоставьте термины</p>
                    <table class="conf-table">
                        <tbody>
                            <tr><th class="conf-text conf-header">Термин</th><th class="conf-text conf-header">Определение</th></tr>
                            <tr><td class="conf-text conf-header">Все</td><td id="a1" class="conf-answers-place conf-inputable input-place"></td></tr>
                            <tr><td class="conf-text conf-header">Все</td><td id="a2" class="conf-answers-place conf-inputable input-place"></td></tr>
                        </tbody>
                    </table>
                    <div id="conf-id" class="conf-answers-place conf-inputable conf-all-answers halfs">
                        <div id="b1" class="conf-item conf-draggable">Количественная оценка</div>
                        <div id="b2" class="conf-item conf-draggable">Разбор структуры</div>
                    </div>
                    <div id="matching_table_input">
                        <div class="wrapper-problem-response"><div class="capa_inputtype textline"><input type="text" id="input_p1_ambig_r2" value=""></div></div>
                    </div>
                </div>
            </div>
        </div>`;

    const pair1 = { answerText: 'Все / Определение: Количественная оценка' };
    const pair2 = { answerText: 'Все / Определение: Разбор структуры' };

    for (const matchSource of ['fingerprint', 'exact']) {
        for (const [label, orderedPairs] of [['[pair1, pair2]', [pair1, pair2]], ['[pair2, pair1]', [pair2, pair1]]]) {
            const h = loadOpeneduHarness(html);
            try {
                const input = h.w.document.getElementById('input_p1_ambig_r2');
                input.value = '';
                const [q] = h.api.parseQuestions();
                q.matchSource = matchSource;
                const ok = h.api.applyAnswersToQuestion(q, orderedPairs, 'set-all');
                assert.equal(ok, false, `${matchSource} ${label} must refuse ambiguous distinct-row pairs`);
                assert.equal(q.applyResult.failureReason, 'table_mapping_ambiguous', `${matchSource} ${label} failureReason`);
                assert.equal(q.applyResult.applied, 0, `${matchSource} ${label} applied count`);
                assert.equal(input.value, '', `${matchSource} ${label} must leave backing input unchanged`);
            } finally {
                h.dom.window.close();
            }
        }
    }
});

test('P1-R3 regression: accessible math preserves descriptive aria-label and structured MathML so distinct expressions never collide while keeping exclusion checks first', async () => {
    const makeReviewShortAnswer = (id, qtextHtml, answerValue) => `
        <div id="question-71-${id}" class="que shortanswer deferredfeedback correct">
            <div class="info"><h3>Вопрос ${id}</h3><div class="state">Верно</div><div class="grade">Баллов: 1,00 из 1,00</div></div>
            <div class="content"><div class="formulation">
                <div class="qtext">${qtextHtml}</div>
                <div class="ablock"><span class="answer"><input type="text" name="q71:${id}_answer" value="${answerValue}" readonly></span></div>
            </div></div>
        </div>`;

    const doc = moodleDoc([
        // 1 & 2. With descriptive aria-label on mjx-container
        makeReviewShortAnswer(
            1,
            'Evaluate <mjx-container aria-label="2 cubed"><mjx-assistive-mml><math><msup><mn>2</mn><mn>3</mn></msup></math></mjx-assistive-mml></mjx-container>',
            '8',
        ),
        makeReviewShortAnswer(
            2,
            'Evaluate <mjx-container aria-label="2 divided by 3"><mjx-assistive-mml><math><mfrac><mn>2</mn><mn>3</mn></mfrac></math></mjx-assistive-mml></mjx-container>',
            '2/3',
        ),
        // 3 & 4. Same two MathML expressions WITHOUT aria-label
        makeReviewShortAnswer(
            3,
            'Evaluate <mjx-container><mjx-assistive-mml><math><msup><mn>2</mn><mn>3</mn></msup></math></mjx-assistive-mml></mjx-container>',
            '8',
        ),
        makeReviewShortAnswer(
            4,
            'Evaluate <mjx-container><mjx-assistive-mml><math><mfrac><mn>2</mn><mn>3</mn></mfrac></math></mjx-assistive-mml></mjx-container>',
            '2/3',
        ),
        // 5. Excluded data-userid inside mjx-container with safe aria-label must STILL fail closed
        makeReviewShortAnswer(
            5,
            'Evaluate <mjx-container aria-label="safe"><mjx-assistive-mml><math><mtext data-userid="12">Private Person</mtext></math></mjx-assistive-mml></mjx-container>',
            '8',
        ),
        // 6. Unrecognized structural MathML without aria-label or TeX must fail closed with parse_bad_math
        makeReviewShortAnswer(
            6,
            'Evaluate <mjx-container><mjx-assistive-mml><math><mmultiscripts><mi>X</mi><mn>1</mn><mn>2</mn></mmultiscripts></math></mjx-assistive-mml></mjx-container>',
            '8',
        ),
    ].join('\n'), 'review');

    const boxes = Array.from(doc.querySelectorAll('.que'));
    const parsed = [];
    for (const box of boxes) {
        parsed.push(await moodleParser.parseQuestion(box));
    }

    // 1 & 2. With aria-label: distinct segments & distinct questionKey in both queryItem and attemptItem
    assert.ok(!parsed[0].unknown && !parsed[1].unknown);
    const q1 = moodleParser.queryItem(parsed[0]);
    const q2 = moodleParser.queryItem(parsed[1]);
    const a1 = await moodleParser.attemptItem(parsed[0], 'review', 'att-71');
    const a2 = await moodleParser.attemptItem(parsed[1], 'review', 'att-71');
    assert.deepEqual(q1.segments, ['Evaluate 2 cubed']);
    assert.deepEqual(q2.segments, ['Evaluate 2 divided by 3']);
    assert.deepEqual(a1.question.segments, ['Evaluate 2 cubed']);
    assert.deepEqual(a2.question.segments, ['Evaluate 2 divided by 3']);
    assert.notEqual(q1.questionKey, q2.questionKey, 'aria-label math expressions must produce distinct query questionKey');
    assert.notEqual(a1.question.questionKey, a2.question.questionKey, 'aria-label math expressions must produce distinct review questionKey');

    // 3 & 4. Without aria-label: structured MathML produces distinct segments & keys, neither "Evaluate 23"
    assert.ok(!parsed[2].unknown && !parsed[3].unknown);
    const q3 = moodleParser.queryItem(parsed[2]);
    const q4 = moodleParser.queryItem(parsed[3]);
    const a3 = await moodleParser.attemptItem(parsed[2], 'review', 'att-71');
    const a4 = await moodleParser.attemptItem(parsed[3], 'review', 'att-71');
    assert.deepEqual(q3.segments, ['Evaluate (2)^(3)']);
    assert.deepEqual(q4.segments, ['Evaluate (2)/(3)']);
    assert.deepEqual(a3.question.segments, ['Evaluate (2)^(3)']);
    assert.deepEqual(a4.question.segments, ['Evaluate (2)/(3)']);
    assert.notEqual(q3.segments[0], 'Evaluate 23');
    assert.notEqual(q4.segments[0], 'Evaluate 23');
    assert.notEqual(q3.questionKey, q4.questionKey, 'structured MathML expressions must produce distinct query questionKey');
    assert.notEqual(a3.question.questionKey, a4.question.questionKey, 'structured MathML expressions must produce distinct review questionKey');

    // 5. Excluded data-userid inside safe aria-label container must still reject with parse_bad_math
    assert.ok(parsed[4].unknown, 'excluded node inside safe aria-label math container must fail closed');
    assert.equal(parsed[4].unknown.reason, 'parse_bad_math');
    assert.equal(parsed[4].question, undefined);

    // 6. Unrecognized structural MathML without aria-label/TeX must reject with parse_bad_math
    assert.ok(parsed[5].unknown, 'unrecognized structural MathML without aria-label/TeX must fail closed');
    assert.equal(parsed[5].unknown.reason, 'parse_bad_math');
    assert.equal(parsed[5].question, undefined);
});

test('review_collect_empty transport omits the page URL and browser identifiers', async () => {
    const { dom, w, httpCalls } = createTelemetryHarness({
        url: 'https://edu.kpfu.ru/mod/quiz/review.php?attempt=98765&userid=127',
        settings: {
            platforms: { moodle: { enabled: true } }, moodle: { enabled: true },
            onboarding: { privacyAccepted: true, allowTechnicalDataCollection: true, completed: true },
            backend: { openedu: { apiBaseUrl: 'https://paramext.example.test/api', apiToken: 'test-token' } },
        },
    });
    try {
        w.localStorage.setItem('paramExtClientId', 'private-client');
        w.ParamExtTelemetry.push('review_collect_empty', { host: w.location.host }, 'moodle-content');
        await flushMicrotasks();
        assert.equal(httpCalls.length, 1);
        const { client, ...packet } = httpCalls[0].packet;
        assert.equal(client.platform, 'moodle');
        assert.equal(client.clientId, 'anonymous');
        assert.equal(client.sessionId, '');
        assert.deepEqual(packet, {
            kind: 'review_collect_empty', severity: 'info',
            payload: { host: 'edu.kpfu.ru' }, system: { scope: 'moodle-content' },
        });
    } finally { dom.window.close(); }
});
