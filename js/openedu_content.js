(function () {
    const HOST_RE = /(^|\.)openedu\.ru$/i;
    const pageId = Array.from(crypto.getRandomValues(new Uint8Array(16)),
        byte => byte.toString(16).padStart(2, '0')).join('');
    const QUESTION_KEY_ATTR = 'data-' + pageId + '-question';
    const LEGACY_HOST_ATTR = 'data-' + pageId;
    const legacyMenus = new WeakMap();
    const INLINE_MENU_CLASS = 'moodush-openedu-inline-menu';
    const WAND_VISIBILITY_KEY = 'paramExtOpeneduWandsHidden';
    const QUESTION_INPUT_SELECTOR = 'input[type="radio"], input[type="checkbox"], input[type="text"], input[type="number"], input[type="hidden"], select, textarea.answer, textarea[name="answer"]';
    const QUESTION_ROOT_SELECTOR = '[data-problem-id], .problem, .xblock-student_view-problem, .problems-wrapper, .wrapper-problem-response, fieldset, [role="group"], .choicegroup, [id^="problem_"]';
    const QUESTION_GROUP_SELECTOR = 'fieldset, .question, .subquestion, .problem-question, .wrapper-problem-response, .choicegroup, .answers, .options, .response, .answer, .inputtype.option-input, .inline[role="group"], .rsv1-field, .rsw-field';
    const PROBLEM_BOUNDARY_SELECTOR = '.problem, .problems-wrapper, .xblock-student_view-problem, [data-problem-id]';
    const STATUS_ONLY_WRAPPER_SELECTOR = '.correct, .incorrect, .partially-correct, .unanswered, .capa_inputtype, .textline, .inputtype';
    const PROMPT_EXCLUDED_TABLE_CONTENT_SELECTOR = [
        '.problemVersion',
        '.adv-app[data-type="MatchingTableVueApp"] .answers',
        '.adv-app[data-initial-data] .answers',
        '.adv-app[data-type="MatchingTableVueApp"] table.matching-table td',
        '.adv-app[data-type="MatchingTableVueApp"] table.matching-table th',
        '.adv-app[data-initial-data] table.matching-table td',
        '.adv-app[data-initial-data] table.matching-table th',
        '.matching_table .conf-all-answers',
        '.matching_table .conf-item',
        '.matching_table table.conf-table td',
        '.matching_table table.conf-table th',
        '.allAnswers',
        '#allAnswers',
        '.dragAnswer',
        'table.drag-table td',
        'table.drag-table th',
        'table.answerPlaceStudent td',
        'table.answerPlaceStudent th'
    ].join(', ');
    const MULTI_INPUT_GROUP_SELECTOR = '.multi-inputs-group';
    const OPTION_LABEL_SELECTOR = 'label.response-label, label.field-label, .choicegroup label[for], label[for], label';
    const PARAMEXT_WIDGET_SELECTOR = [
        '[' + LEGACY_HOST_ATTR + ']',
        window.MoodushStickUI?.HOST_SELECTOR
    ].filter(Boolean).join(', ');
    function widgetSelectorFor(element) {
        const ownerWindow = element.ownerDocument?.defaultView;
        const frameSelector = ownerWindow !== window && ownerWindow?.MoodushStickUI?.HOST_SELECTOR;
        return frameSelector ? PARAMEXT_WIDGET_SELECTOR + ', ' + frameSelector : PARAMEXT_WIDGET_SELECTOR;
    }

    function isHtmlElement(element) {
        return element instanceof (element?.ownerDocument?.defaultView?.HTMLElement || HTMLElement);
    }

    const MAX_ANSWERS_PER_QUESTION = 50;
    const RETRY_DELAYS_MS = [0, 350, 900];
    const MIN_CYCLE_GAP_MS = 10000;
    const MAX_CONSECUTIVE_FAILURES = 7;
    const AUTH_FAILURE_COOLDOWN_MS = 120000;
    const QUERY_COOLDOWN_MS = 25000;
    const PUSH_COOLDOWN_MS = 15000;
    const API_SYNC_MIN_GAP_MS = 8000;
    const ACTIVE_TAB_REFRESH_MIN_GAP_MS = 45000;
    const ACTIVE_TAB_EMPTY_REFRESH_MIN_GAP_MS = 5000;
    const ACTIVE_TAB_REFRESH_AFTER_SUBMIT_WINDOW_MS = 15000;
    const BACKEND_LOG_THROTTLE_MS = 30000;
    const CONTENT_FALLBACK_BLOCK_MS = 90000;
    const TRANSIENT_EMPTY_QUESTIONS_GRACE_MS = 9000;
    const AUTO_SUBMIT_COOLDOWN_MS = 8000;
    const MISSING_ANSWER_ACTION_COOLDOWN_MS = 12000;
    const BOOTSTRAP_SYNC_DELAYS_MS = [1800, 5200];
    const POST_SUBMIT_SYNC_DELAYS_MS = [2500, 6500];
    const AUTO_ADVANCE_PARSE_WAIT_MS = 9000;
    const AUTO_ADVANCE_MIN_POST_NAV_SYNC_MS = 1200;
    const AUTO_ADVANCE_FORCE_SYNC_MIN_GAP_MS = 1200;
    const AUTO_ADVANCE_FORCE_SYNC_DELAYS_MS = [250, 1200, 2800, 5200];
    const AUTO_ADVANCE_WAIT_LOG_COOLDOWN_MS = 1600;
    const ACTIVE_TAB_POST_SUBMIT_REFRESH_DELAYS_MS = [3000, 8000, 18000];
    const MESSAGE_TRIGGER_THROTTLE_MS = 3000;
    const MUTATION_TRIGGER_THROTTLE_MS = 3000;
    const DEBUG_SYNC_STORAGE_KEY = 'paramExtOpeneduDebug';
    const PARTICIPANT_KEY_STORAGE = 'paramExtOpeneduParticipantKey';
    const OPENEDU_TOKEN_REQUIRED_TITLE = 'Нужен токен из @paramext_bot';
    const OPENEDU_TOKEN_REQUIRED_TEXT = 'Откройте @paramext_bot, нажмите /start и вставьте личный токен в настройках расширения.';
    const OPENEDU_PARSER_VERSION = window.ParamExtOpeneduParser?.VERSION || 'openedu-parser-v2.0.0';

    const NEGATIVE_MARK_RE = /(choicegroup_incorrect|[✗✘✕❌×]|(^|[^a-zа-яё])(incorrect|wrong|false|неверн|неправильн|ошиб)([^a-zа-яё]|$))/i;
    const POSITIVE_MARK_RE = /(choicegroup_correct|[✓✔✅☑]|(^|[^a-zа-яё])(correct|right|true|верн|правильн)([^a-zа-яё]|$))/i;
    const NEGATIVE_ICON_MARK_RE = /(^|[\s_-])(fa-times|fa-remove|fa-close|fa-xmark|times|xmark|x-mark|cross|remove|close|cancel|wrong|incorrect|error)(?=$|[\s_-])/i;
    const POSITIVE_ICON_MARK_RE = /(^|[\s_-])(fa-check|fa-check-circle|check|check-circle|done|success|right|correct)(?=$|[\s_-])/i;
    const STATUS_MARKER_SELECTOR = [
        '.status',
        '.status-icon',
        '.icon',
        '.fa',
        '.fa-check',
        '.fa-check-circle',
        '.fa-times',
        '.fa-remove',
        '.fa-close',
        '.fa-xmark',
        '[data-icon]',
        '[data-correct]',
        '[data-state]'
    ].join(', ');

    if (location.protocol !== 'https:' || !HOST_RE.test(location.hostname)) {
        return;
    }

    if (!window.ParamExtSettings) {
        return;
    }

    if (window.ParamExtTelemetry) {
        window.ParamExtTelemetry.installGlobalHandlers('openedu-content');
    }

    const isTopFrame = window === window.top;
    const localOpeneduShared = buildLocalOpeneduSharedApi();
    const openeduShared = window.ParamExtOpeneduShared || localOpeneduShared;
    const DEBUG_SYNC_ENABLED = (() => {
        try {
            const raw = localStorage.getItem(DEBUG_SYNC_STORAGE_KEY);
            if (raw === null || raw === '') {
                return false;
            }
            return /^(1|true|on|yes)$/i.test(String(raw).trim());
        } catch (_) {
            return false;
        }
    })();

    let settings = null;
    let runtimeGeneration = 0;
    let connectionEpoch = 0;
    const trackedTimers = new Set();
    const activeFetchControllers = new Set();
    let stickRoot = null;
    let stickBody = null;
    let wandToggle = null;

    function isRuntimeCurrent(gen, conn) {
        return isOpeneduPlatformEnabled() && gen === runtimeGeneration && conn === connectionEpoch;
    }

    function scheduleTrackedTimeout(fn, delayMs) {
        const gen = runtimeGeneration;
        const conn = connectionEpoch;
        const timerId = setTimeout(() => {
            trackedTimers.delete(timerId);
            if (!isRuntimeCurrent(gen, conn)) {
                return;
            }
            fn();
        }, delayMs);
        trackedTimers.add(timerId);
        return timerId;
    }

    function clearAllTrackedTimers() {
        trackedTimers.forEach((timerId) => {
            try { clearTimeout(timerId); } catch (_) {}
        });
        trackedTimers.clear();
    }

    function abortAllInFlightRequests() {
        activeFetchControllers.forEach((controller) => {
            try { controller.abort(); } catch (_) {}
        });
        activeFetchControllers.clear();
    }

    function registerTelemetryGate() {
        window.ParamExtOpeneduTelemetryAllowed = () => (
            isOpeneduPlatformEnabled()
            && settings?.onboarding?.allowTechnicalDataCollection !== false
            && hasOpeneduApiToken()
        );
    }
    let statusDot = null;
    let statusText = null;
    let lastAutoAdvanceAt = 0;
    let lastActiveTabRefreshAt = 0;
    let lastSubmitActionAt = 0;
    let cycleInFlight = false, queuedNetworkCycle = false;
    const MAX_HIERARCHY_RETRIES = 5;
    let hierarchyRetries = 0, hierarchyTimer = null, hierarchyPath = '', lastDiscoveryFetch = 0;
    let lastCycleAt = 0;
    let consecutiveCycleFailures = 0;
    let cyclesStopped = false;
    let panelVisible = false;
    let wandsHidden = false;
    let syncBlockedUntil = 0;
    let syncBlockedReason = '';
    let lastBackendIssueAt = 0;
    let lastBackendIssueSignature = '';
    let lastAttemptPayloadHash = '';
    const failedApplyQuestionKeys = new Set();
    const failedApplyContextByQuestionKey = new Map();
    let lastAttemptPushAt = 0;
    let lastNetworkSyncAt = 0;
    let lastStatsQuerySignature = '';
    let lastStatsQueryAt = 0;
    let lastStatsResponse = null;
    let scheduledCycleTimer = 0;
    let scheduledCycleForce = false;
    let scheduledCycleAllowNetwork = false;
    let lastAutoSubmitByProblem = new Map();
    let lastAutoCheckByProblem = new Map();
    let lastMissingAnswerActionAt = 0;
    let lastMissingAnswerSignature = '';
    let pendingManualAnswerQuestion = null;
    let pendingManualAnswerTimer = 0;
    let manualAnswerContinuationInFlight = false;
    let manualAnswerSoundPlayed = false;
    let contentFallbackBlockedUntil = 0;
    let contentFallbackBlockedReason = '';
    let participantKeyCache = '';
    let lastMergedStatsByQuestion = null;
    let lastRenderedQuestions = [];
    let lastParsedQuestionCount = 0;
    let lastMessageTriggerAt = 0;
    let lastMutationTriggerAt = 0;
    let lastMeaningfulQuestionsAt = 0;
    let lastSequenceNavigationAt = Date.now();
    let lastSequenceNavigationGeneration = 0;
    let lastSequenceTabKey = '';
    let lastSequenceForceSyncAt = 0;
    let lastAutoAdvanceWaitLogAt = 0;
    let activeTabPostSubmitRefreshGeneration = 0;
    let activeTabPostSubmitSoundGeneration = 0;
    let lastEmptySectionRefreshKey = '';
    let lastCourseDiscoveryAt = 0;
    let openeduCourseVerticals = [];
    let openeduCapturedCourseVerticals = [];
    let openeduCapturedCourseTitlesById = {};

    let iframeQuestionsCache = [];
    let topFrameLocalQuestions = [];
    let topFrameLocalStats = {};
    let topFrameIframeQuestions = null;
    let topFrameIframeStats = null;
    let topFrameIframeSyncAt = 0;
    let topFrameIframeSnapshotSeq = 0;
    const topFrameIframeSourceIds = new WeakMap();
    const topFrameIframeSnapshots = new Map();
    let topFrameOnlineState = { online: false, text: 'Wait...' };
    window.__PARAMEXT_TOPFRAME_ONLINE_STATE = topFrameOnlineState;
    let _topContextPromise = null;
    const virtualContentDocsByHost = new WeakMap();
    const frameSyncId = isTopFrame
        ? 'top'
        : ('frame-' + Math.random().toString(36).slice(2) + '-' + Date.now().toString(36));

    function buildLocalOpeneduSharedApi() {
        let fingerprintPunctRe = null;
        try {
            fingerprintPunctRe = new RegExp('[^\\p{L}\\p{N}_\\s]', 'gu');
        } catch (_) {
            fingerprintPunctRe = /[^\w\s]/g;
        }

        const FNV64_OFFSET_A = 0xcbf29ce484222325n;
        const FNV64_OFFSET_B = 0x84222325cbf29ce4n;
        const FNV64_PRIME = 0x100000001b3n;

        function collapseWhitespaceLocal(value) {
            return String(value || '').replace(/\s+/g, ' ').trim();
        }

        function normalizeTexMathTextLocal(value) {
            return collapseWhitespaceLocal(String(value || '')
                .replace(/\\\(([\s\S]*?)\\\)/g, '$1')
                .replace(/\\\[([\s\S]*?)\\\]/g, '$1')
                .replace(/\$\$([\s\S]*?)\$\$/g, '$1')
                .replace(/(^|[^\w$])\$([^$\n]+)\$/g, '$1$2')
                .replace(/\\Omega\b/g, 'Ω')
                .replace(/\\omega\b/g, 'ω')
                .replace(/\\([A-Za-z]+)\b/g, '$1')
                .replace(/\\([{}()[\],.;:+\-*/=])/g, '$1'));
        }

        function normalizeTextLocal(value) {
            return collapseWhitespaceLocal(value).toLowerCase();
        }

        function normalizeFingerprintTextLocal(value) {
            return collapseWhitespaceLocal(normalizeTexMathTextLocal(value).replace(fingerprintPunctRe, '')).toLowerCase();
        }

        function hashHex64Local(input, offset) {
            let hashValue = offset;
            const source = String(input || '');
            for (let i = 0; i < source.length; i += 1) {
                hashValue ^= BigInt(source.charCodeAt(i));
                hashValue = BigInt.asUintN(64, hashValue * FNV64_PRIME);
            }
            return hashValue.toString(16).padStart(16, '0');
        }

        function hashHex128Local(input) {
            const source = String(input || '');
            return hashHex64Local('a|' + source, FNV64_OFFSET_A) + hashHex64Local('b|' + source, FNV64_OFFSET_B);
        }

        function normalizeMediaSourceLocal(raw) {
            const value = collapseWhitespaceLocal(raw);
            if (!value) {
                return '';
            }

            try {
                const parsed = new URL(value, 'https://openedu.ru');
                return collapseWhitespaceLocal(parsed.pathname + (parsed.search || ''));
            } catch (_) {
                return value.replace(/^https?:\/\/[^/]+/i, '');
            }
        }

        function getMediaFileNameLocal(path) {
            const normalized = collapseWhitespaceLocal(path);
            if (!normalized) {
                return '';
            }

            const parts = normalized.split('/');
            return collapseWhitespaceLocal(parts[parts.length - 1] || '');
        }

        function buildMediaTokenLocal(item, index) {
            const kind = normalizeTextLocal(item?.kind || item?.tag || 'media') || 'media';
            const source = normalizeMediaSourceLocal(item?.src || item?.href || '');
            const title = collapseWhitespaceLocal(item?.title || item?.ariaLabel || item?.alt || '');
            const signature = collapseWhitespaceLocal(item?.signature || item?.fingerprint || '');
            const fileName = getMediaFileNameLocal(source);
            const primary = fileName || source || signature || title || ('item-' + String(index + 1));
            return title && title !== primary
                ? (kind + ':' + primary + ' | ' + title)
                : (kind + ':' + primary);
        }

        function deriveOptionAnswerTextLocal(payload) {
            const text = normalizeTexMathTextLocal(payload?.text || '');
            if (text) {
                return text;
            }

            const labelled = normalizeTexMathTextLocal(payload?.ariaLabel || payload?.title || '');
            if (labelled) {
                return labelled;
            }

            const mediaDescriptors = Array.isArray(payload?.mediaDescriptors) ? payload.mediaDescriptors : [];
            if (mediaDescriptors.length > 0) {
                return mediaDescriptors.map((item, index) => buildMediaTokenLocal(item, index)).join(' + ');
            }

            const inputValue = collapseWhitespaceLocal(payload?.inputValue || '');
            if (inputValue) {
                return inputValue;
            }

            return '';
        }

        function normalizeOptionListLocal(options) {
            if (!Array.isArray(options)) {
                return [];
            }

            return options
                .map((option) => normalizeTextLocal(option?.answerText || ''))
                .filter(Boolean)
                .sort();
        }

        function buildQuestionFingerprintLocal(prompt, answerTexts) {
            const promptNorm = normalizeFingerprintTextLocal(prompt);
            const normalizedAnswers = [];
            const seen = new Set();

            (Array.isArray(answerTexts) ? answerTexts : []).forEach((answerText) => {
                const answerNorm = normalizeFingerprintTextLocal(answerText);
                if (!answerNorm || seen.has(answerNorm)) {
                    return;
                }
                seen.add(answerNorm);
                normalizedAnswers.push(answerNorm);
            });

            normalizedAnswers.sort();
            if (!promptNorm && normalizedAnswers.length === 0) {
                return '';
            }

            return hashHex128Local(JSON.stringify({
                prompt: promptNorm,
                answers: normalizedAnswers
            }));
        }

        function buildStableQuestionKeyBaseLocal(payload) {
            const prompt = String(payload?.prompt || '');
            const answerTexts = Array.isArray(payload?.answerTexts) ? payload.answerTexts : [];
            const choiceCount = Math.max(0, Number(payload?.choiceCount || 0));
            const textInputCount = Math.max(0, Number(payload?.textInputCount || 0));
            const allowsMultipleAnswers = Boolean(payload?.allowsMultipleAnswers);

            return 'q2_' + hashHex128Local(JSON.stringify({
                promptNorm: normalizeFingerprintTextLocal(prompt),
                questionFingerprint: buildQuestionFingerprintLocal(prompt, answerTexts),
                choiceCount,
                textInputCount,
                allowsMultipleAnswers
            }));
        }

        function matchesQuestionReferenceLocal(candidate, reference) {
            if (!candidate || !reference) {
                return false;
            }

            const candidateKey = collapseWhitespaceLocal(candidate.questionKey);
            const referenceKey = collapseWhitespaceLocal(reference.questionKey);
            if (candidateKey && referenceKey && candidateKey === referenceKey) {
                return true;
            }

            const candidateDomId = collapseWhitespaceLocal(candidate.domId);
            const referenceDomId = collapseWhitespaceLocal(reference.domId);
            if (candidateDomId && referenceDomId && candidateDomId === referenceDomId) {
                return true;
            }

            const candidatePrompt = normalizeTextLocal(candidate.prompt);
            const referencePrompt = normalizeTextLocal(reference.prompt);
            if (!candidatePrompt || !referencePrompt || candidatePrompt !== referencePrompt) {
                return false;
            }

            const candidateOptions = normalizeOptionListLocal(candidate.options);
            const referenceOptions = normalizeOptionListLocal(reference.options);
            if (candidateOptions.length === 0 || referenceOptions.length === 0) {
                return true;
            }

            return candidateOptions.join('|') === referenceOptions.join('|');
        }

        return {
            collapseWhitespace: collapseWhitespaceLocal,
            normalizeText: normalizeTextLocal,
            sanitizeQuestionPrompt: (value) => collapseWhitespaceLocal(value),
            sanitizeAnswerText: (value) => collapseWhitespaceLocal(value),
            deriveOptionAnswerText: deriveOptionAnswerTextLocal,
            buildStableQuestionKeyBase: buildStableQuestionKeyBaseLocal,
            matchesQuestionReference: matchesQuestionReferenceLocal
        };
    }

    function debugSync(event, payload) {
        if (!DEBUG_SYNC_ENABLED) {
            return;
        }

        try {
            console.log('[MooDuSh OpenEdu][' + (isTopFrame ? 'top' : 'iframe') + '] ' + event, payload || {});
        } catch (_) {
            // Ignore console errors.
        }
    }

    function summarizeQuestionsForDebug(questions) {
        return (Array.isArray(questions) ? questions : []).map((question) => ({
            questionKey: question.questionKey,
            prompt: String(question.prompt || '').slice(0, 160),
            isCorrect: Boolean(question.correct),
            hasVerifiedAnswer: Boolean(question.hasVerifiedAnswer),
            selectedAnswers: (Array.isArray(question.options) ? question.options : [])
                .filter((option) => option.selected)
                .map((option) => ({
                    answerKey: option.answerKey,
                    answerText: option.answerText,
                    selected: Boolean(option.selected),
                    markedCorrect: Boolean(option.correct),
                    markedIncorrect: Boolean(option.incorrect)
                })),
            markedCorrectAnswers: (Array.isArray(question.options) ? question.options : [])
                .filter((option) => option.correct)
                .map((option) => ({
                    answerKey: option.answerKey,
                    answerText: option.answerText
                })),
            markedIncorrectAnswers: (Array.isArray(question.options) ? question.options : [])
                .filter((option) => option.incorrect)
                .map((option) => ({
                    answerKey: option.answerKey,
                    answerText: option.answerText
                }))
        }));
    }

    function trustedOrigin(value) {
        try {
            const url = new URL(value);
            if (url.protocol === 'https:' && HOST_RE.test(url.hostname)) return url.origin;
        } catch (_) {}
        return null;
    }
    function frameOrigin(frame) {
        const value = frame ? frame.src || location.href : location.ancestorOrigins?.[location.ancestorOrigins.length - 1] || document.referrer;
        const origin = trustedOrigin(value);
        if (!origin) throw new Error('Untrusted OpenEdu frame');
        return origin;
    }
    function safeCourseUrl(value) {
        const url = new URL(value, location.href);
        const block = url.searchParams.get('activate_block_id');
        return url.origin + url.pathname + (/^block-v1:[\w.+-]+\+type@[\w-]+\+block@[\w.-]{1,128}$/.test(block)
            ? '?activate_block_id=' + encodeURIComponent(block) : '');
    }

    function requestTopContext(force) {
        if (isTopFrame) return Promise.resolve(null);
        if (!force && window.__PARAMEXT_TOP_CONTEXT) return Promise.resolve(window.__PARAMEXT_TOP_CONTEXT);
        if (_topContextPromise) return _topContextPromise;
        _topContextPromise = new Promise(resolve => {
            let handled = false;
            const listener = (event) => {
                if (event.source === window.top && trustedOrigin(event.origin) && event.data?.type === 'PARAMEXT_OPENEDU_CONTEXT_REPLY') {
                    window.removeEventListener('message', listener);
                    window.__PARAMEXT_TOP_CONTEXT = event.data.context;
                    handled = true;
                    _topContextPromise = null;
                    resolve(event.data.context);
                }
            };
            window.addEventListener('message', listener);
            try { window.top.postMessage({ type: 'PARAMEXT_OPENEDU_CONTEXT_REQUEST' }, frameOrigin()); } catch (e) {}
            setTimeout(() => {
                if (!handled) {
                    window.removeEventListener('message', listener);
                    _topContextPromise = null;
                    resolve(null);
                }
            }, 1500);
        });
        return _topContextPromise;
    }

    function onFrameMessage(event) {
        if (!trustedOrigin(event.origin) || !isOpeneduPlatformEnabled()) return;
        if (!event.data || typeof event.data.type !== 'string') return;

        if (event.data.type === 'paramext-openedu-apply-result') {
            handleCrossFrameApplyResult(event);
            return;
        }

        if (event.data.type === 'paramext-openedu-undo-result') {
            handleCrossFrameUndoResult(event);
            return;
        }

        if (event.data.type === 'paramext-openedu-scroll-result') {
            handleCrossFrameScrollResult(event);
            return;
        }

        if (event.data.type === 'PARAMEXT_OPENEDU_CLOSE_POPOVERS') {
            if (!isTopFrame && shadowStickUI && typeof shadowStickUI.closePopover === 'function') {
                if (shadowStickUI.isPopoverOpen && shadowStickUI.isPopoverOpen()) {
                    const active = document.activeElement;
                    const inEditable = Boolean(active && typeof active.matches === 'function' && active.matches('input, textarea, select, [contenteditable]:not([contenteditable="false"])'));
                    const hasOpenDialog = Boolean(document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]'));
                    if (!inEditable && !hasOpenDialog) {
                        shadowStickUI.closePopover({ restoreFocus: false });
                    }
                }
            }
            return;
        }

        if (event.data.type === 'PARAMEXT_OPENEDU_WANDS_VISIBILITY') {
            if (!isOpeneduPlatformEnabled()) return;
            const nextHidden = Boolean(event.data.hidden);
            if (isTopFrame) {
                if (nextHidden) {
                    setWandsHidden(true, true, event.source);
                } else {
                    showStickPanel({
                        forceOpen: true,
                        propagate: true,
                        excludeSource: event.source
                    });
                }
            } else {
                setWandsHidden(nextHidden, false);
            }
            return;
        }

        if (isTopFrame && event.data.type === 'PARAMEXT_OPENEDU_CHECK_PENDING') {
            if (event.data.pending) {
                frameChecks.set(event.source, Date.now());
                if (frameChecks.size > 64) frameChecks.delete(frameChecks.keys().next().value);
            }
            else frameChecks.delete(event.source);
            return;
        }
        if (event.data.type === 'PARAMEXT_OPENEDU_PROBLEM_CHECK') {
            if (event.source === window && event.origin === location.origin && event.data.status >= 200 && event.data.status < 300)
                flushCheckedProblem(event.data.blockId);
            return;
        }
        if (event.data.type === 'PARAMEXT_OPENEDU_COURSE_PAYLOAD') {
            if (event.source !== window || event.origin !== location.origin) return;
            ingestCapturedOpeneduCoursePayload(event.data.url, event.data.payload);
            return;
        }

        if (!isTopFrame && event.data.type === 'PARAMEXT_OPENEDU_CONTEXT_UPDATE') {
            window.__PARAMEXT_TOP_CONTEXT = event.data.context;
            scheduleCycle(true, 'top-context-update', { allowNetwork: true });
            return;
        }

        if (isTopFrame) {
            if (event.data.type === 'PARAMEXT_OPENEDU_CONTEXT_REQUEST') {
                try {
                    event.source.postMessage({
                        type: 'PARAMEXT_OPENEDU_CONTEXT_REPLY',
                        context: getTopContextPayload()
                    }, event.origin);
                } catch (e) {}
            } else if (event.data.type === 'PARAMEXT_OPENEDU_QUESTIONS_SYNC') {
                updateTopFrameIframeSnapshot(event);
                debugSync('top_received_iframe_sync', {
                    questionCount: Array.isArray(topFrameIframeQuestions) ? topFrameIframeQuestions.length : 0,
                    statKeys: topFrameIframeStats && typeof topFrameIframeStats === 'object' ? Object.keys(topFrameIframeStats).length : 0,
                    msSinceSequenceNavigation: lastSequenceNavigationAt > 0 ? topFrameIframeSyncAt - lastSequenceNavigationAt : 0,
                    frameCount: topFrameIframeSnapshots.size
                });
                const combined = getTopFrameCombinedState(topFrameLocalStats, topFrameLocalQuestions);
                renderStick(combined.stats, combined.questions, { isCombined: true });
            } else if (event.data.type === 'PARAMEXT_OPENEDU_OPEN_PANEL') {
                if (settings?.openedu?.displayMode !== 'popover') {
                    showStickPanel({ forceOpen: true, propagate: true });
                    const candidates = [
                        event.data.questionId,
                        event.data.questionKey,
                        event.data.domId
                    ].map((v) => String(v || '').trim()).filter(Boolean);
                    for (const targetKey of candidates) {
                        if (shadowStickUI?.focusQuestion?.(targetKey)) {
                            break;
                        }
                    }
                }
            } else if (event.data.type === 'PARAMEXT_OPENEDU_STICK_ONLINE') {
                topFrameOnlineState = { online: Boolean(event.data.online), text: String(event.data.text || '') };
                window.__PARAMEXT_TOPFRAME_ONLINE_STATE = topFrameOnlineState;
                debugSync('top_received_iframe_online', topFrameOnlineState);
                setStickOnline(topFrameOnlineState.online, topFrameOnlineState.text);
            } else if (event.data.type === 'PARAMEXT_OPENEDU_NEXT_REQUEST') {
                if (isAutoAdvanceEnabled()) {
                    requestNextSequencePage();
                }
            } else if (event.data.type === 'PARAMEXT_OPENEDU_REFRESH_ACTIVE_TAB_REQUEST') {
                scheduleActiveTabPostSubmitRefresh(String(event.data.source || 'iframe-request'));
            }
        } else if (event.data.type === 'PARAMEXT_OPENEDU_FORCE_SYNC') {
            cyclesStopped = false;
            consecutiveCycleFailures = 0;
            if (!settings) {
                scheduleTrackedTimeout(() => {
                    if (settings && isOpeneduPlatformEnabled()) {
                        scheduleCycle(true, String(event.data.source || 'top-force-sync'), { allowNetwork: true });
                    }
                }, 500);
                return;
            }
            scheduleCycle(true, String(event.data.source || 'top-force-sync'), { allowNetwork: true });
        } else if (event.data.type === 'PARAMEXT_OPENEDU_SCROLL_QUESTION') {
            if (!isTopFrame && event.data.frameId && event.data.frameId !== frameSyncId) {
                return;
            }
            const requestId = String(event.data.requestId || '').trim();
            const replyScroll = (outcome) => {
                if (!requestId || !event.source || typeof event.source.postMessage !== 'function') return;
                const found = Boolean(outcome && outcome.ok === true);
                try {
                    event.source.postMessage({
                        type: 'paramext-openedu-scroll-result',
                        requestId,
                        frameId: frameSyncId,
                        ok: found,
                        found,
                        offsetTopInFrame: found ? Number(outcome.offsetTopInFrame || 0) : 0,
                        targetHeight: found ? Number(outcome.targetHeight || 0) : 0
                    }, event.origin);
                } catch (_) {}
            };
            const reference = event.data.question || {
                questionKey: event.data.questionKey,
                domId: event.data.domId || '',
                prompt: event.data.prompt || ''
            };
            let question = findQuestionByExactOrReference(iframeQuestionsCache, reference);
            if (!question || !(locateQuestionBlock(question)?.isConnected)) {
                iframeQuestionsCache = parseQuestions();
                question = findQuestionByExactOrReference(iframeQuestionsCache, reference);
            }
            const scrollOutcome = question ? scrollToQuestionDetailed(question) : { ok: false, found: false, offsetTopInFrame: 0, targetHeight: 0 };
            replyScroll(scrollOutcome);
        } else if (event.data.type === 'PARAMEXT_UNDO_APPLY') {
            const targetFrameId = String(event.data.frameId || '').trim();
            if (!isTopFrame && targetFrameId && targetFrameId !== frameSyncId) {
                return;
            }
            const requestId = String(event.data.requestId || '').trim();
            const replySource = event.source;
            const replyUndo = (outcome) => {
                if (!requestId || !replySource || typeof replySource.postMessage !== 'function') return;
                try {
                    replySource.postMessage({
                        type: 'paramext-openedu-undo-result',
                        requestId,
                        frameId: frameSyncId,
                        ok: outcome === true || Boolean(outcome && outcome.ok === true),
                        partial: Boolean(outcome && outcome.partial === true),
                        reason: (outcome && outcome.reason) || '',
                        message: (outcome && outcome.message) || '',
                        restoredQuestionIds: Array.isArray(outcome?.restoredQuestionIds) ? outcome.restoredQuestionIds : [],
                        failedCount: Number.isFinite(Number(outcome?.failedCount)) ? Number(outcome.failedCount) : 0
                    }, event.origin);
                } catch (_) {}
            };
            const frameUndoToken = String(event.data.frameUndoToken || '').trim();
            if (!frameUndoToken || !undoSnapshots.has(frameUndoToken)) {
                replyUndo({ ok: false, reason: 'missing_snapshot', message: 'Не удалось отменить' });
                return;
            }
            (async () => {
                let outcome;
                try {
                    outcome = await executeUndoRecord(frameUndoToken);
                } catch (_) {
                    outcome = { ok: false, reason: 'restore_failed', message: 'Не удалось отменить' };
                }
                if (outcome && (outcome.ok === true || outcome.partial === true)) {
                    quickRerender();
                    if (!isTopFrame) {
                        const freshQuestions = parseQuestions();
                        if (freshQuestions.length > 0) iframeQuestionsCache = freshQuestions;
                        syncIframeStateToTop(lastMergedStatsByQuestion || {}, iframeQuestionsCache, topFrameOnlineState);
                    }
                }
                replyUndo(outcome);
            })();
            return;
        } else if (event.data.type === 'PARAMEXT_APPLY_ANSWERS' || event.data.type === 'PARAMEXT_APPLY_ANSWER') {
            const targetFrameId = String(event.data.frameId || '').trim();
            if (!isTopFrame && targetFrameId && targetFrameId !== frameSyncId) {
                return;
            }
            const requestId = String(event.data.requestId || '').trim();
            const replySource = event.source;
            const replyToApplySource = (ok, details) => {
                if (!requestId || !replySource || typeof replySource.postMessage !== 'function') {
                    return;
                }
                const extra = details && typeof details === 'object' ? details : {};
                try {
                    replySource.postMessage({
                        type: 'paramext-openedu-apply-result',
                        requestId,
                        frameId: frameSyncId,
                        ok: ok === true,
                        applied: Number.isFinite(Number(extra.applied)) ? Number(extra.applied) : (ok === true ? 1 : 0),
                        total: Number.isFinite(Number(extra.total)) ? Number(extra.total) : 1,
                        skipped: Boolean(extra.skipped),
                        reason: String(extra.reason || ''),
                        frameUndoToken: String(extra.frameUndoToken || ''),
                        replacedExisting: Boolean(extra.replacedExisting),
                        appliedTargets: Array.isArray(extra.appliedTargets) ? extra.appliedTargets : [],
                        appliedAnswerIds: Array.isArray(extra.appliedAnswerIds) ? extra.appliedAnswerIds : []
                    }, event.origin);
                } catch (_) {}
            };

            const reference = event.data.question || {
                questionKey: event.data.questionKey,
                domId: event.data.domId || '',
                prompt: event.data.prompt || ''
            };
            const answers = event.data.type === 'PARAMEXT_APPLY_ANSWER'
                ? [event.data.answer]
                : (Array.isArray(event.data.answers) ? event.data.answers : []);
            const mode = typeof event.data.mode === 'string' ? event.data.mode : 'add';

            debugSync('iframe_apply_answers_command', {
                questionKey: reference?.questionKey || '',
                answerCount: answers.length,
                mode
            });

            let question = findQuestionByExactOrReference(iframeQuestionsCache, reference);
            if (!question || !(locateQuestionBlock(question)?.isConnected)) {
                iframeQuestionsCache = parseQuestions();
                question = findQuestionByExactOrReference(iframeQuestionsCache, reference);
            }

            if (question) {
                const block = locateQuestionBlock(question);
                if (event.data.isBulkApply === true && block && (getDragMatchingTableData(block) || (typeof getVideoErrorsAppData === 'function' && getVideoErrorsAppData(block)))) {
                    replyToApplySource(false, { skipped: true, reason: 'unsupported_bulk_widget', applied: 0, total: Math.max(1, answers.length) });
                    return;
                }
                if (event.data.skipIfAnswered === true && questionHasAnyUserAnswer(question)) {
                    replyToApplySource(false, { skipped: true, reason: 'already_answered', applied: 0, total: Math.max(1, answers.length) });
                    return;
                }
                const expectedSig = typeof event.data.expectedStateSignature === 'string' ? event.data.expectedStateSignature : '';
                if (event.data.requireStateSignature === true && !expectedSig) {
                    replyToApplySource(false, { skipped: true, reason: 'missing_state_signature', applied: 0, total: Math.max(1, answers.length) });
                    return;
                }
                if (expectedSig && block) {
                    const liveSig = captureQuestionControlStateSignature(block);
                    if (liveSig !== expectedSig) {
                        replyToApplySource(false, { skipped: true, reason: 'user_modified', applied: 0, total: Math.max(1, answers.length) });
                        return;
                    }
                }
                const expectedTargetFp = typeof event.data.expectedTargetFingerprint === 'string' ? event.data.expectedTargetFingerprint : '';
                if (expectedTargetFp) {
                    const childStatsEntry = lastMergedStatsByQuestion && lastMergedStatsByQuestion[question.questionKey]
                        ? lastMergedStatsByQuestion[question.questionKey]
                        : null;
                    if (!childStatsEntry) {
                        replyToApplySource(false, { skipped: true, reason: 'plan_changed', applied: 0, total: Math.max(1, answers.length) });
                        return;
                    }
                    const childPresentation = getQuestionPresentationState(childStatsEntry);
                    const childLivePlan = inspectQuestionVerifiedPlan(question, childPresentation, childStatsEntry);
                    if (!childLivePlan.hasVerified || childLivePlan.isLocked || childLivePlan.alreadyMatchesVerified || !childLivePlan.verifiedTargetsFingerprint || childLivePlan.verifiedTargetsFingerprint !== expectedTargetFp) {
                        replyToApplySource(false, { skipped: true, reason: 'plan_changed', applied: 0, total: Math.max(1, answers.length) });
                        return;
                    }
                    const payloadFp = buildVerifiedTargetsFingerprint(answers);
                    if (payloadFp && payloadFp !== expectedTargetFp) {
                        replyToApplySource(false, { skipped: true, reason: 'plan_changed', applied: 0, total: Math.max(1, answers.length) });
                        return;
                    }
                }
                const preSnapshot = captureQuestionDomSnapshot(question);
                question.applyMode = event.data.applyMode === 'auto' ? 'auto' : 'manual';
                question.matchSource = event.data.matchSource || 'local';
                const applyGen = runtimeGeneration;
                const applyConn = connectionEpoch;
                (async () => {
                    let ok = false;
                    let frameUndoToken = '';
                    try {
                        if (!isRuntimeCurrent(applyGen, applyConn)) {
                            replyToApplySource(false, { applied: 0, total: Math.max(1, answers.length) });
                            return;
                        }
                        const res = await Promise.resolve(applyAnswersToQuestion(question, answers, mode));
                        ok = res === true && isRuntimeCurrent(applyGen, applyConn);
                        if (preSnapshot && (ok || (question.applyResult?.applied || 0) > 0)) {
                            const postSig = captureQuestionControlStateSignature(preSnapshot.block);
                            if (postSig !== preSnapshot.preApplySignature) {
                                preSnapshot.postApplySignature = postSig;
                                frameUndoToken = saveUndoSnapshotRecord({
                                    kind: 'single',
                                    snapshot: preSnapshot
                                });
                            }
                        }
                        if (!isTopFrame && (ok || (question.applyResult?.applied || 0) > 0)) {
                            const freshQuestions = parseQuestions();
                            if (freshQuestions.length > 0) iframeQuestionsCache = freshQuestions;
                            syncIframeStateToTop(lastMergedStatsByQuestion || {}, iframeQuestionsCache, topFrameOnlineState);
                        }
                    } catch (_) {
                        ok = false;
                    }
                    replyToApplySource(ok, {
                        applied: question.applyResult?.applied ?? (ok ? answers.length : 0),
                        total: question.applyResult?.total ?? Math.max(1, answers.length),
                        frameUndoToken,
                        replacedExisting: Boolean(preSnapshot?.hadExisting),
                        appliedTargets: Array.isArray(question.applyResult?.appliedTargets) ? question.applyResult.appliedTargets : [],
                        appliedAnswerIds: Array.isArray(question.applyResult?.appliedAnswerIds) ? question.applyResult.appliedAnswerIds : []
                    });
                })();
                return;
            }

            if (targetFrameId && targetFrameId === frameSyncId) {
                replyToApplySource(false, { applied: 0, total: Math.max(1, answers.length) });
                return;
            }

            const forwarded = broadcastApplyMessageToChildFrames(Object.assign({}, event.data, { requestId: '' }));
            if (forwarded && typeof forwarded.then === 'function') {
                forwarded.then(
                    (res) => {
                        const ok = res === true || Boolean(res && res.ok === true);
                        replyToApplySource(ok, typeof res === 'object' ? res : {});
                    },
                    () => replyToApplySource(false, { applied: 0, total: Math.max(1, answers.length) })
                );
            } else {
                replyToApplySource(forwarded === true);
            }
        }
    }

    function textOf(node) {
        if (!node) {
            return '';
        }

        if (node instanceof Element) {
            const clone = node.cloneNode(true);
            if (typeof openeduShared.replaceMathNodesWithText === 'function') {
                openeduShared.replaceMathNodesWithText(clone);
            }
            clone.querySelectorAll([
                PARAMEXT_WIDGET_SELECTOR,
                'script',
                'style',
                'noscript',
                'template',
                'link',
                'meta',
                'button',
                '[hidden]',
                '[aria-hidden="true"]',
                '.moodush-openedu-inline-menu',
                '.MathJax_Preview',
                '.MJX_Assistive_MathML',
                'mjx-assistive-mml'
            ].join(',')).forEach((item) => item.remove());
            return (clone.textContent || '').replace(/\s+/g, ' ').trim();
        }

        return (node.textContent || '').replace(/\s+/g, ' ').trim();
    }

    function collapseWhitespace(value) {
        if (typeof openeduShared.collapseWhitespace === 'function') {
            return openeduShared.collapseWhitespace(value);
        }
        return String(value || '').replace(/\s+/g, ' ').trim();
    }

    function normalizeText(value) {
        if (typeof openeduShared.normalizeText === 'function') {
            return openeduShared.normalizeText(value);
        }
        return collapseWhitespace(value).toLowerCase();
    }

    function collectPromptMediaTokens(node) {
        if (!(node instanceof Element)) {
            return [];
        }

        const tokens = [];
        const seen = new Set();
        node.querySelectorAll('img, svg, canvas, object, embed').forEach((mediaNode) => {
            if (!(mediaNode instanceof Element)) {
                return;
            }

            const tag = mediaNode.tagName.toLowerCase();
            if (tag === 'svg' && typeof openeduShared.hasExtractableMathText === 'function' && openeduShared.hasExtractableMathText(mediaNode)) {
                return;
            }
            const label = collapseWhitespace(
                mediaNode.getAttribute('alt')
                || mediaNode.getAttribute('title')
                || mediaNode.getAttribute('aria-label')
                || ''
            );
            const rawSrc = collapseWhitespace(
                mediaNode.getAttribute('src')
                || mediaNode.getAttribute('data-src')
                || mediaNode.getAttribute('href')
                || mediaNode.getAttribute('xlink:href')
                || mediaNode.getAttribute('data')
                || ''
            );

            let token = label;
            if (!token && rawSrc) {
                const cleanSrc = rawSrc.split('#')[0].split('?')[0];
                const parts = cleanSrc.split('/').filter(Boolean);
                token = parts[parts.length - 1] || cleanSrc;
            }
            if (!token && (tag === 'svg' || tag === 'canvas')) {
                token = buildMediaNodeSignature(mediaNode) || tag;
            }

            if (token) {
                const full = tag + ':' + token;
                if (!seen.has(full)) {
                    seen.add(full);
                    tokens.push(full);
                }
            }
        });

        return tokens;
    }

    function promptTextOf(node) {
        if (node instanceof Element) {
            if (
                node.matches(PROMPT_EXCLUDED_TABLE_CONTENT_SELECTOR)
                || Boolean(node.closest(PROMPT_EXCLUDED_TABLE_CONTENT_SELECTOR))
            ) {
                return '';
            }
            const clone = node.cloneNode(true);
            clone.querySelectorAll(PROMPT_EXCLUDED_TABLE_CONTENT_SELECTOR).forEach((item) => item.remove());
            const text = textOf(clone);
            const tokens = collectPromptMediaTokens(clone);
            if (!text && tokens.length === 0) {
                return '';
            }
            return collapseWhitespace([text, ...tokens].filter(Boolean).join(' '));
        }
        const text = textOf(node);
        const tokens = collectPromptMediaTokens(node);
        if (!text && tokens.length === 0) {
            return '';
        }
        return collapseWhitespace([text, ...tokens].filter(Boolean).join(' '));
    }

    function sanitizeQuestionPromptText(value, answerTexts) {
        if (typeof openeduShared.sanitizeQuestionPrompt === 'function') {
            return openeduShared.sanitizeQuestionPrompt(value, answerTexts);
        }
        return collapseWhitespace(value);
    }

    function sanitizeAnswerText(value) {
        if (typeof openeduShared.sanitizeAnswerText === 'function') {
            return openeduShared.sanitizeAnswerText(value);
        }
        return collapseWhitespace(value);
    }

    function hash(input) {
        let value = 0;
        const source = String(input || '');
        for (let i = 0; i < source.length; i += 1) {
            value = ((value << 5) - value) + source.charCodeAt(i);
            value |= 0;
        }
        return String(Math.abs(value));
    }

    function hashStableToken(input) {
        try {
            let value = 0xcbf29ce484222325n;
            const prime = 0x100000001b3n;
            const source = String(input || '');
            for (let i = 0; i < source.length; i += 1) {
                value ^= BigInt(source.charCodeAt(i));
                value = BigInt.asUintN(64, value * prime);
            }
            return value.toString(16).padStart(16, '0');
        } catch (_) {
            return hash(input);
        }
    }

    function buildStableQuestionKeyBase(payload) {
        if (typeof openeduShared.buildStableQuestionKeyBase === 'function') {
            return openeduShared.buildStableQuestionKeyBase(payload);
        }
        return localOpeneduShared.buildStableQuestionKeyBase(payload);
    }

    function delay(ms) {
        return new Promise((resolve) => {
            setTimeout(resolve, ms);
        });
    }

    let clientIdCache = '';
    async function initClientIds() {
        try {
            const ids = await chrome.storage.local.get([PARTICIPANT_KEY_STORAGE, 'paramExtClientId']);
            participantKeyCache = ids[PARTICIPANT_KEY_STORAGE] || getParticipantKey();
            clientIdCache = ids.paramExtClientId || getClientId();
            if (!ids[PARTICIPANT_KEY_STORAGE] || !ids.paramExtClientId)
                await chrome.storage.local.set({ [PARTICIPANT_KEY_STORAGE]: participantKeyCache, paramExtClientId: clientIdCache });
        } catch (_) { /* Keep isolated frame-local IDs when storage is unavailable. */ }
    }
    function getParticipantKey() {
        return participantKeyCache ||= 'p_' + hash(pageId);
    }

    function canUseContentFallback() {
        return Date.now() >= contentFallbackBlockedUntil;
    }

    function blockContentFallback(reason) {
        contentFallbackBlockedUntil = Date.now() + CONTENT_FALLBACK_BLOCK_MS;
        contentFallbackBlockedReason = String(reason || 'content_fallback_blocked');
        debugSync('content_fallback_blocked', {
            reason: contentFallbackBlockedReason,
            blockedUntil: contentFallbackBlockedUntil
        });
    }

    function escapeSelector(value) {
        const raw = String(value || '');
        if (globalThis.CSS && typeof globalThis.CSS.escape === 'function') {
            return globalThis.CSS.escape(raw);
        }
        return raw.replace(/([!"#$%&'()*+,./:;<=>?@[\\\]^`{|}~\s])/g, '\\$1');
    }

    function getOpeneduBaseUrl() { return normalizeApiBaseUrl(); }

    function normalizeApiBaseUrl() {
        const raw = settings?.backend?.openedu?.apiBaseUrl || settings?.backend?.apiBaseUrl;
        if (typeof raw !== 'string') {
            return '';
        }
        return raw.trim().replace(/\/$/, '');
    }

    function openeduApiPrefix() {
        return settings?.openedu?.backendVersion === 'v1' ? '/v1' : '/v2';
    }

    function getAuthHeaders(withJsonContentType) {
        const token = settings?.backend?.openedu?.apiToken || settings?.backend?.apiToken || '';
        const headers = {};
        if (withJsonContentType) {
            headers['Content-Type'] = 'application/json';
        }
        if (token.length > 0) {
            headers.Authorization = 'Bearer ' + token;
            headers['X-API-Token'] = token;
        }
        return headers;
    }

    function getOpeneduApiToken() {
        return collapseWhitespace(settings?.backend?.openedu?.apiToken || settings?.backend?.apiToken || '');
    }

    function hasOpeneduApiToken() {
        return getOpeneduApiToken().length > 0;
    }

    function getClientId() {
        return clientIdCache ||= 'client_' + pageId;
    }

    function getExtensionVersion() {
        try {
            return String(chrome.runtime?.getManifest?.()?.version || '').trim();
        } catch (_) {
            return '';
        }
    }

    function getClientMeta() {
        const buildConfig = window.ParamExtBuildConfig || {};
        return {
            platform: 'openedu',
            extensionVersion: getExtensionVersion() || 'unknown',
            buildId: String(buildConfig.buildId || 'local-dev'),
            parserVersion: OPENEDU_PARSER_VERSION,
            clientId: getClientId(),
            sessionId: frameSyncId,
            channel: String(buildConfig.buildChannel || 'local')
        };
    }

    function isDebugOverlayEnabled() {
        return Boolean(settings?.diagnostics?.openeduDebugOverlay);
    }

    function getTopContextPayload() {
        return Object.assign({}, getCourseContext(true), {
            courseVerticals: openeduCourseVerticals
        });
    }

    function broadcastTopContextUpdate(source) {
        if (!isTopFrame) {
            return;
        }
        broadcastOpeneduMessageToChildFrames({
            type: 'PARAMEXT_OPENEDU_CONTEXT_UPDATE',
            source: String(source || 'course-context'),
            context: getTopContextPayload()
        });
    }

    function setDiscoveredCourseVerticals(verticals, source) {
        const courseApi = window.ParamExtOpeneduCourseApi || {};
        const incoming = Array.isArray(verticals) ? verticals : [];
        openeduCourseVerticals = typeof courseApi.mergeCourseMaps === 'function'
            ? courseApi.mergeCourseMaps(openeduCourseVerticals, incoming)
            : incoming;
        openeduCourseVerticals = openeduCourseVerticals.map((item) => {
            const courseTitle = item?.courseTitle || openeduCapturedCourseTitlesById[item?.courseId] || '';
            return courseTitle && courseTitle !== item?.courseTitle
                ? Object.assign({}, item, { courseTitle })
                : item;
        });
        lastCourseDiscoveryAt = Date.now();
        debugSync('course_discovery_update', {
            source: String(source || 'unknown'),
            verticalCount: openeduCourseVerticals.length
        });
        if (isTopFrame) {
            broadcastTopContextUpdate('course-discovery-' + String(source || 'unknown'));
        }
    }

    function ingestCapturedOpeneduCoursePayload(url, payload) {
        if (!isTopFrame || !payload || typeof payload !== 'object') {
            return;
        }
        const courseApi = window.ParamExtOpeneduCourseApi || {};
        if (typeof courseApi.buildCourseMapFromCapturedPayload !== 'function') {
            return;
        }
        if (typeof courseApi.extractCourseMetadataFromCapturedPayload === 'function') {
            const courseMeta = courseApi.extractCourseMetadataFromCapturedPayload(url, payload);
            if (courseMeta?.courseId && courseMeta.courseTitle) {
                openeduCapturedCourseTitlesById[courseMeta.courseId] = courseMeta.courseTitle;
            }
        }
        const verticals = courseApi.buildCourseMapFromCapturedPayload(url, payload);
        if (!verticals.length) {
            if (isTopFrame) {
                broadcastTopContextUpdate('captured-openedu-course-metadata');
            }
            return;
        }
        openeduCapturedCourseVerticals = typeof courseApi.mergeCourseMaps === 'function'
            ? courseApi.mergeCourseMaps(openeduCapturedCourseVerticals, verticals)
            : verticals;
        setDiscoveredCourseVerticals(openeduCapturedCourseVerticals, 'captured-openedu-payload');
        scheduleCycle(true, 'captured-openedu-payload', { allowNetwork: true });
    }

    async function refreshCourseDiscovery(force) {
        if (!isTopFrame || !window.ParamExtOpeneduCourseApi || typeof window.ParamExtOpeneduCourseApi.discoverCurrentCourse !== 'function') {
            return;
        }
        const now = Date.now();
        if (!force && openeduCourseVerticals.length > 0 && now - lastCourseDiscoveryAt < 120000) {
            return;
        }
        if (openeduCapturedCourseVerticals.length > 0) {
            setDiscoveredCourseVerticals(openeduCapturedCourseVerticals, 'captured-cache');
            return;
        }
        try {
            if (lastDiscoveryFetch && now - lastDiscoveryFetch < 15000) return;
            lastDiscoveryFetch = now;
            const result = await window.ParamExtOpeneduCourseApi.discoverCurrentCourse();
            setDiscoveredCourseVerticals(result?.verticals, 'fallback-fetch');
            debugSync('course_discovery_complete', {
                courseId: result?.courseId || '',
                verticalCount: openeduCourseVerticals.length
            });
        } catch (error) {
            debugSync('course_discovery_failed', {
                error: error && error.message ? String(error.message) : 'unknown'
            });
        }
    }

    function decodeUrlTextSafe(value) {
        const raw = String(value || '');
        try {
            return decodeURIComponent(raw);
        } catch (_) {
            return raw;
        }
    }

    function extractOpeneduBlockId(value) {
        const courseApi = window.ParamExtOpeneduCourseApi || {};
        if (typeof courseApi.extractBlockId !== 'function') {
            return '';
        }
        const raw = String(value || '');
        return courseApi.extractBlockId(raw) || courseApi.extractBlockId(decodeUrlTextSafe(raw));
    }

    function findOpeneduCourseId(value) {
        const courseApi = window.ParamExtOpeneduCourseApi || {};
        if (typeof courseApi.findCourseId !== 'function') {
            return '';
        }
        const raw = String(value || '');
        return courseApi.findCourseId(raw) || courseApi.findCourseId(decodeUrlTextSafe(raw));
    }

    function courseIdFromBlockId(blockId) {
        const match = String(blockId || '').match(/^block-v1:([^+]+)\+([^+]+)\+([^+]+)\+/);
        return match ? ('course-v1:' + match[1] + '+' + match[2] + '+' + match[3]) : '';
    }

    function getElementUsageId(element, kind) {
        if (!(element instanceof Element)) {
            return '';
        }
        const selector = kind
            ? '[data-usage-id*="type@' + kind + '"], [data-id*="type@' + kind + '"], [data-problem-id*="type@' + kind + '"]'
            : '[data-usage-id], [data-id], [data-problem-id]';
        const node = element.matches(selector) ? element : element.closest(selector);
        return String(
            node?.getAttribute('data-usage-id')
            || node?.getAttribute('data-id')
            || node?.getAttribute('data-problem-id')
            || ''
        );
    }

    function getQuestionVerticalBlockId(question) {
        return getElementUsageId(question?.root, 'vertical')
            || getElementUsageId(question?.visualRoot, 'vertical')
            || extractOpeneduBlockId(question?.sourcePath || '');
    }

    window.ParamExtOpeneduTelemetryContext = () => {
        const ref = getCourseRefForQuestion(null);
        return { courseId: ref.courseId, verticalId: ref.verticalId, testKey: getCourseContext().testKey };
    };

    function getCourseRefForQuestion(question) {
        const source = String(question?.sourcePath || location.href || '');
        const verticalId = getQuestionVerticalBlockId(question)
            || extractOpeneduBlockId(location.href)
            || extractOpeneduBlockId(document.referrer || '');
        const courseId = findOpeneduCourseId(location.href)
            || findOpeneduCourseId(source)
            || findOpeneduCourseId(document.referrer || '')
            || courseIdFromBlockId(verticalId);
        const topContextVerticals = Array.isArray(window.__PARAMEXT_TOP_CONTEXT?.courseVerticals)
            ? window.__PARAMEXT_TOP_CONTEXT.courseVerticals
            : [];
        const knownVerticals = openeduCourseVerticals.length > 0 ? openeduCourseVerticals : topContextVerticals;
        const matched = knownVerticals.find((item) => item.verticalId === verticalId)
            || {};
        const courseMatch = matched.courseId
            ? matched
            : (knownVerticals.find((item) => item.courseId === courseId) || {});
        const capturedCourseTitle = openeduCapturedCourseTitlesById[matched.courseId || courseId] || '';
        return {
            courseId: matched.courseId || courseId,
            courseTitle: matched.courseTitle || courseMatch.courseTitle || capturedCourseTitle || document.title || '',
            chapterId: matched.chapterId || '',
            chapterTitle: matched.chapterTitle || '',
            sequentialId: matched.sequentialId || '',
            sequentialTitle: matched.sequentialTitle || '',
            verticalId: matched.verticalId || verticalId,
            verticalTitle: matched.verticalTitle || '',
            problemId: question?.domId || '',
            frameUrl: safeCourseUrl(source)
        };
    }

    function hasCompleteCourseHierarchy(course) {
        return Boolean(
            course
            && course.courseId
            && course.chapterId
            && course.sequentialId
            && course.verticalId
        );
    }

    function mergeCourseRef(previous, incoming) {
        const result = Object.assign({}, previous || {});
        Object.keys(incoming || {}).forEach((key) => {
            if (incoming[key] !== '' && incoming[key] !== null && typeof incoming[key] !== 'undefined') {
                result[key] = incoming[key];
            }
        });
        return result;
    }

    function resolveCourseRefForQuestion(question) {
        const previous = question?.course || {};
        const incoming = getCourseRefForQuestion(question);
        const merged = mergeCourseRef(previous, incoming);
        const capturedCourseTitle = openeduCapturedCourseTitlesById[merged.courseId] || '';
        if (!merged.courseTitle && capturedCourseTitle) {
            merged.courseTitle = capturedCourseTitle;
        }
        return merged;
    }

    function getCourseHierarchyReadiness(questions) {
        const list = Array.isArray(questions) ? questions : [];
        const incomplete = [];
        list.forEach((question) => {
            const course = resolveCourseRefForQuestion(question);
            question.course = course;
            if (!hasCompleteCourseHierarchy(course)) {
                incomplete.push({
                    questionKey: question.questionKey,
                    courseId: course.courseId || '',
                    chapterId: course.chapterId || '',
                    sequentialId: course.sequentialId || '',
                    verticalId: course.verticalId || ''
                });
            }
        });
        return {
            ready: incomplete.length === 0,
            incomplete
        };
    }

    function enrichQuestionForV2(question) {
        const answers = Array.isArray(question?.options) ? question.options : [];
        const isFreeTextOption = (option) => option.inputType === 'text' || option.inputType === 'video-errors';
        const stableAnswers = answers
            .filter((option) => !isFreeTextOption(option))
            .map((option) => sanitizeAnswerText(option.answerText))
            .filter(Boolean);
        const prompt = sanitizeQuestionPromptText(question?.prompt || '', stableAnswers);
        const hasText = answers.some((option) => isFreeTextOption(option));
        const hasCheckbox = answers.some((option) => option.inputType === 'checkbox');
        const hasRadio = answers.some((option) => option.inputType === 'radio');
        const hasDragTable = answers.some((option) => option.inputType === 'drag-table' || option.inputType === 'matching-table');
        const hasDragOrder = answers.some((option) => option.inputType === 'drag-order');
        const hasSelect = answers.some((option) => option.inputType === 'select');
        const questionType = hasDragOrder
            ? 'drag_order'
            : (hasDragTable
                ? 'drag_table'
                : (hasCheckbox
                    ? 'multiple_choice'
                    : (hasRadio ? 'single_choice' : (hasText ? 'text_input' : (hasSelect ? 'select' : 'unknown')))));
        const questionFingerprint = typeof openeduShared.buildQuestionFingerprint === 'function'
            ? openeduShared.buildQuestionFingerprint(prompt, stableAnswers)
            : '';
        const parseConfidence = prompt && questionType !== 'unknown'
            ? Math.min(1, 0.55 + (stableAnswers.length > 0 || hasText ? 0.35 : 0))
            : 0.25;
        return {
            questionType,
            questionFingerprint,
            parserSource: question?.fromVirtualContent ? 'virtual_dom' : 'live_dom',
            parseConfidence,
            rawType: question?.rawType || '',
            course: resolveCourseRefForQuestion(question)
        };
    }

    const backendIssueTimes = new Map();
    const invalidPayloads = new Map();
    let rejectedAuthToken = null;
    let rateLimitUntil = 0;
    let rateLimitCount = 0;

    function maybeLogBackendIssue(kind, payload) {
        if (!window.ParamExtTelemetry || typeof window.ParamExtTelemetry.push !== 'function') {
            return;
        }

        const signature = kind + '|' + String(payload?.path || '') + '|' + String(payload?.status || 0) + '|' + hash(String(payload?.error || ''));
        const now = Date.now();
        for (const [key, at] of backendIssueTimes) if (now - at >= BACKEND_LOG_THROTTLE_MS) backendIssueTimes.delete(key);
        if (backendIssueTimes.has(signature)) {
            return;
        }

        backendIssueTimes.set(signature, now);
        payload = { ...payload, error: String(payload?.error || '').slice(0, 1500) };
        lastBackendIssueSignature = signature;
        lastBackendIssueAt = now;
        window.ParamExtTelemetry.push(kind, payload, 'openedu-content');
    }

    function errorMessageFromPayload(raw) {
        if (!raw) {
            return '';
        }

        if (typeof raw === 'string') {
            return raw;
        }

        if (Array.isArray(raw.detail)) return raw.detail.map(e => (e.loc || []).join('.') + ': ' + (e.msg || e.type || 'validation error')).join('; ').slice(0, 1500);

        if (typeof raw.detail === 'string') {
            return raw.detail;
        }

        if (typeof raw.message === 'string') {
            return raw.message;
        }

        return '';
    }

    async function requestViaBackground(request) {
        return await new Promise((resolve) => {
            try {
                if (!chrome.runtime || typeof chrome.runtime.sendMessage !== 'function') {
                    resolve(null);
                    return;
                }
            } catch (_) {
                resolve(null);
                return;
            }

            chrome.runtime.sendMessage({
                type: 'PARAMEXT_HTTP',
                request
            }, (response) => {
                const lastError = chrome.runtime.lastError;
                if (lastError) {
                    resolve(null);
                    return;
                }
                resolve(response || null);
            });
        });
    }

    async function requestJson(method, path, body, logErrors) {
        if (!isOpeneduPlatformEnabled()) {
            return {
                ok: false,
                status: 0,
                error: 'openedu_disabled',
                data: null
            };
        }
        const reqGen = runtimeGeneration;
        const reqConn = connectionEpoch;
        const baseUrl = normalizeApiBaseUrl();
        if (!baseUrl) {
            debugSync('http_skip_no_api_base_url', { method, path });
            return {
                ok: false,
                status: 0,
                error: 'api_base_url_missing',
                data: null
            };
        }

        const timeoutMs = Number(settings?.backend?.openedu?.requestTimeoutMs || settings?.backend?.requestTimeoutMs || 4000);
        const request = {
            url: baseUrl + path,
            method,
            headers: getAuthHeaders(body !== null),
            timeoutMs
        };

        if (body !== null) {
            request.body = JSON.stringify(body);
        }

        debugSync('http_request', {
            method,
            path,
            url: request.url,
            timeoutMs,
            hasBody: body !== null,
            bodyBytes: request.body ? request.body.length : 0
        });

        let bgStatus0Hint = '';
        const bgResponse = await requestViaBackground(request);
        if (!isRuntimeCurrent(reqGen, reqConn)) {
            return {
                ok: false,
                status: 0,
                error: 'aborted_stale_connection',
                data: null
            };
        }
        if (bgResponse) {
            if (!bgResponse.ok) {
                const bgError = String(errorMessageFromPayload(bgResponse.json) || bgResponse.error || bgResponse.text || ('http_' + String(bgResponse.status || 0))).trim();
                const result = {
                    ok: false,
                    status: Number(bgResponse.status || 0),
                    retryAfter: bgResponse.retryAfter || '',
                    error: bgError || 'request_failed',
                    data: null
                };

                if (bgResponse.isTimeout || bgResponse.error === 'Platform disabled') return result;
                if (result.status === 0) {
                    bgStatus0Hint = result.error || String(bgResponse.responseType || 'status_0');
                    debugSync('http_background_status_0_fallback', {
                        method,
                        path,
                        status: result.status,
                        error: result.error,
                        responseType: bgResponse.responseType || '',
                        errorName: bgResponse.errorName || '',
                        isTimeout: Boolean(bgResponse.isTimeout)
                    });

                    if (!canUseContentFallback()) {
                        return {
                            ok: false,
                            status: 0,
                            error: 'background_status_0: ' + bgStatus0Hint + ' | content_blocked=' + contentFallbackBlockedReason,
                            data: null
                        };
                    }
                } else {
                    if (logErrors) {
                        maybeLogBackendIssue('openedu_backend_error', {
                            method,
                            path,
                            status: result.status,
                            error: result.error,
                            via: 'background'
                        });
                    }
                    debugSync('http_response', {
                        method,
                        path,
                        via: 'background',
                        ok: false,
                        status: result.status,
                        error: result.error
                    });
                    return result;
                }
            }

            if (bgResponse.ok) {
                debugSync('http_response', {
                    method,
                    path,
                    via: 'background',
                    ok: true,
                    status: Number(bgResponse.status || 200)
                });
                return {
                    ok: true,
                    status: Number(bgResponse.status || 200),
                    error: '',
                    data: bgResponse.json && typeof bgResponse.json === 'object' ? bgResponse.json : null
                };
            }
        }

        const controller = new AbortController();
        activeFetchControllers.add(controller);
        const timer = setTimeout(() => controller.abort(), timeoutMs);

        try {
            const response = await fetch(baseUrl + path, {
                method,
                headers: globalThis.MoodushSettingsFacade?.installHeaders
                    ? await globalThis.MoodushSettingsFacade.installHeaders(baseUrl, getAuthHeaders(body !== null)) : getAuthHeaders(body !== null),
                credentials: 'omit',
                referrerPolicy: 'no-referrer',
                redirect: 'error',
                body: body !== null ? JSON.stringify(body) : undefined,
                signal: controller.signal
            });
            if (!isRuntimeCurrent(reqGen, reqConn)) {
                return {
                    ok: false,
                    status: 0,
                    error: 'aborted_stale_connection',
                    data: null
                };
            }

            let text = '';
            try {
                text = await response.text();
            } catch (_) {
                text = '';
            }

            let data = null;
            if (text) {
                try {
                    data = JSON.parse(text);
                } catch (_) {
                    data = null;
                }
            }

            if (!response.ok) {
                let contentError = errorMessageFromPayload(data) || text || ('http_' + String(response.status || 0));
                if (Number(response.status || 0) === 0 && bgStatus0Hint) {
                    contentError = 'status_0_content | bg=' + bgStatus0Hint;
                }

                const result = {
                    ok: false,
                    status: Number(response.status || 0),
                    retryAfter: response.headers.get('Retry-After') || '',
                    error: contentError,
                    data: null
                };

                if (logErrors) {
                    maybeLogBackendIssue('openedu_backend_error', {
                        method,
                        path,
                        status: result.status,
                        error: result.error,
                        via: 'content'
                    });
                }
                debugSync('http_response', {
                    method,
                    path,
                    via: 'content',
                    ok: false,
                    status: result.status,
                    error: result.error,
                    backgroundHint: bgStatus0Hint
                });

                if (result.status === 0 && bgStatus0Hint) {
                    blockContentFallback(result.error || bgStatus0Hint);
                }
                return result;
            }

            debugSync('http_response', {
                method,
                path,
                via: 'content',
                ok: true,
                status: Number(response.status || 200)
            });
            contentFallbackBlockedUntil = 0;
            contentFallbackBlockedReason = '';
            return {
                ok: true,
                status: Number(response.status || 200),
                error: '',
                data
            };
        } catch (error) {
            const rawMessage = error && error.message ? String(error.message) : '';
            const fallbackMessage = controller.signal.aborted ? 'request_timeout' : 'network_error';
            const message = rawMessage || fallbackMessage;
            const combinedMessage = bgStatus0Hint ? (message + ' | bg=' + bgStatus0Hint) : message;
            const result = {
                ok: false,
                status: 0,
                error: combinedMessage,
                data: null
            };

            if (logErrors) {
                maybeLogBackendIssue('openedu_backend_error', {
                    method,
                    path,
                    status: 0,
                    error: combinedMessage,
                    via: 'content'
                });
            }

            debugSync('http_response', {
                method,
                path,
                via: 'content',
                ok: false,
                status: 0,
                error: combinedMessage,
                backgroundHint: bgStatus0Hint
            });

            if (bgStatus0Hint) {
                blockContentFallback(combinedMessage || bgStatus0Hint);
            }

            return result;
        } finally {
            activeFetchControllers.delete(controller);
            clearTimeout(timer);
        }
    }

    async function postWithRetry(path, body, retries) {
        const hasRuntimeGuards = typeof isRuntimeCurrent === 'function'
            && typeof runtimeGeneration === 'number'
            && typeof connectionEpoch === 'number';
        const startGen = hasRuntimeGuards ? runtimeGeneration : 0;
        const startConn = hasRuntimeGuards ? connectionEpoch : 0;
        const stillValid = () => (!hasRuntimeGuards || isRuntimeCurrent(startGen, startConn));

        if (!stillValid()) {
            return { ok: false, status: 0, error: 'aborted_stale_connection', data: null };
        }

        const token = getAuthHeaders(false).Authorization || '';
        if (!token || token === rejectedAuthToken) return { ok: false, status: 401, error: 'Требуется обновить API токен' };
        if (rejectedAuthToken && token !== rejectedAuthToken) { rejectedAuthToken = null; clearSyncBlock(); }
        const signature = path + '|' + hash(JSON.stringify(body));
        if (invalidPayloads.has(signature)) return invalidPayloads.get(signature);
        if (Date.now() < rateLimitUntil) return { ok: false, status: 429, retryAfterSec: Math.max(1, Math.ceil((rateLimitUntil - Date.now()) / 1000)), error: 'Слишком много запросов; ожидаем повтор' };

        let last = {
            ok: false,
            status: 0,
            error: 'request_failed',
            data: null
        };

        if (isSyncBlocked()) {
            return {
                ok: false,
                status: 0,
                error: syncBlockedReason || 'sync_blocked',
                data: null
            };
        }

        for (let attempt = 0; attempt <= retries; attempt += 1) {
            if (attempt > 0) {
                const delayMs = RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)] || 300;
                await delay(delayMs);
            }

            if (!stillValid()) {
                return { ok: false, status: 0, error: 'aborted_stale_connection', data: null };
            }

            last = await requestJson('POST', path, body, true);
            if (!stillValid() || last.error === 'aborted_stale_connection' || last.error === 'openedu_disabled') {
                return { ok: false, status: 0, error: 'aborted_stale_connection', data: null };
            }
            if (last.ok) {
                rateLimitCount = 0;
                return last;
            }

            if (last.status === 422) {
                invalidPayloads.set(signature, last);
                if (invalidPayloads.size > 200) invalidPayloads.delete(invalidPayloads.keys().next().value);
            }
            if (last.status === 429) {
                const seconds = Number(last.retryAfter);
                const retryMs = Number.isFinite(seconds) ? (seconds > 0 ? seconds * 1000 : 0) : Math.max(0, Date.parse(last.retryAfter) - Date.now()) || 0;
                rateLimitUntil = Date.now() + Math.max(retryMs, Math.min(300000, 5000 * 2 ** rateLimitCount++));
                last.retryAfterSec = Math.max(1, Math.ceil((rateLimitUntil - Date.now()) / 1000));
                break;
            }
            if (last.status === 401) rejectedAuthToken = token;
            if (last.status === 401 || last.status === 403) {
                blockSync('auth_' + String(last.status), AUTH_FAILURE_COOLDOWN_MS);
                break;
            }

            if (last.status === 0 && String(last.error || '').includes('background_status_0')) {
                // Persistent background transport failures are not fixed by immediate retries.
                break;
            }

            if (last.status >= 400 && last.status < 500 && last.status !== 429) {
                break;
            }
        }

        return last;
    }

    function blockSync(reason, durationMs) {
        syncBlockedReason = String(reason || 'sync_blocked');
        syncBlockedUntil = Date.now() + Math.max(5000, Number(durationMs || AUTH_FAILURE_COOLDOWN_MS));
    }

    function clearSyncBlock() {
        syncBlockedUntil = 0;
        syncBlockedReason = '';
    }

    function isSyncBlocked() {
        return syncBlockedUntil > Date.now();
    }

    function applyWandsVisibilityToDocument(doc, visible) {
        if (!doc || !doc.documentElement) {
            return;
        }
        doc.querySelectorAll('[' + LEGACY_HOST_ATTR + ']').forEach(host => {
            host.hidden = !visible;
        });
    }

    function broadcastWandsVisibilityToTabFrames(hidden, excludeSource) {
        const msg = { type: 'PARAMEXT_OPENEDU_WANDS_VISIBILITY', hidden: Boolean(hidden) };
        if (isTopFrame) {
            try {
                document.querySelectorAll('iframe').forEach((frame) => {
                    if (excludeSource && frame.contentWindow === excludeSource) return;
                    try { frame.contentWindow?.postMessage(msg, frameOrigin(frame)); } catch (_) {}
                });
            } catch (_) {}
        } else {
            if (excludeSource && window.top === excludeSource) return;
            try { window.top?.postMessage(msg, frameOrigin()); } catch (_) {}
        }
    }

    function setWandsHidden(hidden, propagateToFrames, excludeSource) {
        wandsHidden = Boolean(hidden);
        if (wandsHidden) highlightTimersByBlock.forEach((_, block) => clearQuestionHighlight(block));
        if (window.MoodushStickUI) {
            const ui = ensureShadowStickUI();
            if (wandsHidden) ui.closePanel?.({ restoreFocus: false });
            ui.setHidden(wandsHidden);
        }
        const visible = !wandsHidden;

        const docs = getSearchDocuments();
        docs.forEach((doc) => {
            applyWandsVisibilityToDocument(doc, visible);
        });
        applyWandsVisibilityToDocument(document, visible);

        if (!visible) {
            panelVisible = false;
            if (stickRoot) {
                stickRoot.classList.add('hidden');
            }
            if (wandToggle) {
                wandToggle.classList.remove('active');
            }
        }

        if (propagateToFrames) {
            broadcastWandsVisibilityToTabFrames(wandsHidden, excludeSource);
        }
    }

    function showStickPanel(options) {
        if (!isOpeneduPlatformEnabled()) return;
        const opts = options && typeof options === 'object' ? options : {};
        setWandsHidden(false, opts.propagate !== false, opts.excludeSource);
        if (isTopFrame) {
            if (settings?.openedu?.displayMode === 'popover') {
                ensureShadowStickUI()?.closePanel?.({ restoreFocus: false });
            } else if (opts.forceOpen !== false) {
                ensureShadowStickUI()?.openPanel?.();
                void syncShadowUpdateNotice();
            } else {
                ensureShadowStickUI()?.closePanel?.({ restoreFocus: false });
            }
        }
    }

    async function loadWandsHiddenState() {
        // P1-10: Visibility is strictly per-tab so hiding in one tab never bleeds into other tabs.
        return false;
    }

    let dataConsent = false;
    function isOpeneduPlatformEnabled() {
        return dataConsent && settings?.platforms?.openedu?.enabled === true;
    }

    function scheduleCycle(force, source, options) {
        if (!isOpeneduPlatformEnabled()) {
            return;
        }
        const allowNetwork = options?.allowNetwork !== false;
        if (cyclesStopped || scheduledCycleTimer) {
            scheduledCycleForce = scheduledCycleForce || Boolean(force);
            scheduledCycleAllowNetwork = scheduledCycleAllowNetwork || allowNetwork;
            return;
        }

        const now = Date.now();
        const reason = String(source || 'generic');
        if (!force) {
            if (reason === 'message') {
                if (now - lastMessageTriggerAt < MESSAGE_TRIGGER_THROTTLE_MS) {
                    return;
                }
                lastMessageTriggerAt = now;
            }

            if (reason === 'mutation') {
                if (now - lastMutationTriggerAt < MUTATION_TRIGGER_THROTTLE_MS) {
                    return;
                }
                lastMutationTriggerAt = now;
            }
        }

        scheduledCycleForce = scheduledCycleForce || Boolean(force);
        scheduledCycleAllowNetwork = scheduledCycleAllowNetwork || allowNetwork;

        scheduledCycleTimer = setTimeout(() => {
            scheduledCycleTimer = 0;
            const runForce = scheduledCycleForce;
            const runAllowNetwork = scheduledCycleAllowNetwork;
            scheduledCycleForce = false;
            scheduledCycleAllowNetwork = false;
            runStickCycle(Boolean(runForce), { source: reason, allowNetwork: runAllowNetwork });
        }, 350);
    }

    function quickRerender() {
        if (!isOpeneduPlatformEnabled()) return;
        if (!lastMergedStatsByQuestion) {
            return;
        }
        const questions = parseQuestions();
        if (questions.length === 0) {
            return;
        }
        iframeQuestionsCache = questions;
        const mergedStatsByQuestion = mergeStatsByQuestion(
            null,
            null,
            questions,
            lastMergedStatsByQuestion,
            lastRenderedQuestions,
        );
        renderInlineWands(mergedStatsByQuestion, questions);
        lastMergedStatsByQuestion = mergedStatsByQuestion;
        lastRenderedQuestions = snapshotQuestionReferences(questions);
    }

    function shouldHandleDomRefreshTrigger() {
        const now = Date.now();
        return lastMeaningfulQuestionsAt === 0
            || (now - lastMeaningfulQuestionsAt) <= TRANSIENT_EMPTY_QUESTIONS_GRACE_MS
            || (now - lastSubmitActionAt) <= ACTIVE_TAB_REFRESH_AFTER_SUBMIT_WINDOW_MS;
    }

    function scheduleBootstrapSyncs() {
        BOOTSTRAP_SYNC_DELAYS_MS.forEach((delayMs) => {
            scheduleTrackedTimeout(() => {
                if (cyclesStopped || !isOpeneduPlatformEnabled()) {
                    return;
                }

                if (lastMeaningfulQuestionsAt === 0 || !lastStatsResponse) {
                    scheduleCycle(true, 'bootstrap', { allowNetwork: true });
                }
            }, delayMs);
        });
    }

    function schedulePostSubmitSyncs() {
        POST_SUBMIT_SYNC_DELAYS_MS.forEach((delayMs) => {
            scheduleTrackedTimeout(() => {
                if (cyclesStopped || !isOpeneduPlatformEnabled()) {
                    return;
                }
                scheduleCycle(true, 'submit-delay', { allowNetwork: true });
            }, delayMs);
        });
    }

    function describeRequestError(result) {
        if (!result || result.ok) {
            return '';
        }

        if (result.error === 'auth_401' || result.error === 'auth_403') {
            return result.error === 'auth_401' ? 'Нужен токен из @paramext_bot' : 'Нет доступа к серверу';
        }

        if (result.error === 'sync_blocked') {
            return 'sync блокирован';
        }

        if (result.error === 'api_base_url_missing') {
            return 'не указан API URL';
        }

        if (result.status === 401) {
            return 'Нужен токен из @paramext_bot';
        }

        if (result.status === 403) {
            return 'Нет доступа к серверу';
        }

        if (result.status === 404) {
            return 'Сервис временно недоступен';
        }

        if (result.isolated?.length) return result.isolated.map(item => item.error).join('; ');
        if (result.status === 422) return 'Не удалось проверить часть заданий';
        if (result.status > 0) {
            return 'Сервер временно недоступен';
        }

        return String(result.error || 'network');
    }

    async function probeBackendOnline() {
        const baseUrl = normalizeApiBaseUrl();
        if (!baseUrl) {
            return false;
        }

        const probePaths = ['/healthz', '/health', openeduApiPrefix() + '/status'];
        let hasHttpResponse = false;

        for (const path of probePaths) {
            const result = await requestJson('GET', path, null, false);
            if (result.ok) {
                return true;
            }

            if (result.status > 0) {
                hasHttpResponse = true;
                if (result.status !== 404) {
                    return true;
                }
            }
        }

        return hasHttpResponse;
    }

    function getCourseContext(forceTop = false) {
        if (!forceTop && !isTopFrame && window.__PARAMEXT_TOP_CONTEXT) {
            const context = window.__PARAMEXT_TOP_CONTEXT;
            return { ...context, fullUrl: safeCourseUrl(context.fullUrl || location.href) };
        }

        let path = location.pathname;
        let fullUrl = safeCourseUrl(location.href);

        if (document.referrer && !extractOpeneduBlockId(location.href)) {
            try {
                const ref = new URL(document.referrer);
                if (HOST_RE.test(ref.hostname)) {
                    path = ref.pathname;
                    fullUrl = safeCourseUrl(ref.href);
                }
            } catch (_) {
                // Keep current frame URL.
            }
        }

        const titleNode = document.querySelector('h1, h2, h3');
        const title = textOf(titleNode) || document.title;

        return {
            host: location.host,
            path,
            fullUrl,
            title,
            testKey: hash(location.host + '|' + path),
            participantKey: getParticipantKey()
        };
    }

    function collectSameOriginDocuments(rootDoc, out, seen) {
        if (!rootDoc || seen.has(rootDoc)) {
            return;
        }
        seen.add(rootDoc);
        out.push(rootDoc);

        const frames = rootDoc.querySelectorAll('iframe, frame');
        frames.forEach((frame) => {
            let childDoc = null;
            try {
                childDoc = frame.contentDocument;
            } catch (_) {
                childDoc = null;
            }

            if (childDoc) {
                collectSameOriginDocuments(childDoc, out, seen);
            }
        });
    }

    function getProblemContentHosts(rootDoc) {
        if (!rootDoc || typeof rootDoc.querySelectorAll !== 'function') {
            return [];
        }
        return Array.from(rootDoc.querySelectorAll('[data-content]'))
            .filter((node) => node instanceof HTMLElement);
    }

    function hasLiveProblemContent(host) {
        if (!(host instanceof HTMLElement)) {
            return false;
        }
        return Boolean(host.querySelector(
            QUESTION_INPUT_SELECTOR
            + ', .adv-app[data-initial-data]'
            + ', .wrapper-problem-response'
        ));
    }

    function getVirtualContentDocument(host) {
        if (!(host instanceof HTMLElement) || hasLiveProblemContent(host)) {
            return null;
        }

        const rawContent = host.getAttribute('data-content') || '';
        const decodedContent = decodeHtmlEntities(rawContent);
        if (!decodedContent || decodedContent.indexOf('<') === -1) {
            return null;
        }

        const cached = virtualContentDocsByHost.get(host);
        if (cached && cached.rawContent === rawContent) {
            return cached.doc;
        }

        let parsedDoc = null;
        try {
            parsedDoc = new DOMParser().parseFromString(decodedContent, 'text/html');
        } catch (_) {
            parsedDoc = null;
        }
        if (!parsedDoc || !parsedDoc.body) {
            return null;
        }

        const verticalUsageId = getElementUsageId(host, 'vertical');
        const hostUsageId = host.getAttribute('data-usage-id')
            || host.getAttribute('data-problem-id')
            || host.getAttribute('data-id')
            || host.id
            || '';
        parsedDoc.__PARAMEXT_VIRTUAL_CONTENT = true;
        parsedDoc.__PARAMEXT_RAW_CONTENT = rawContent;
        parsedDoc.__PARAMEXT_SOURCE_PATH = verticalUsageId || hostUsageId || host.ownerDocument?.location?.pathname || location.pathname;
        parsedDoc.__PARAMEXT_HOST_PROBLEM_ID = hostUsageId;
        parsedDoc.__PARAMEXT_VIRTUAL_HOST = host;
        virtualContentDocsByHost.set(host, { rawContent, doc: parsedDoc });
        return parsedDoc;
    }

    function collectVirtualContentDocuments(rootDoc, out, seen) {
        getProblemContentHosts(rootDoc).forEach((host) => {
            const virtualDoc = getVirtualContentDocument(host);
            if (virtualDoc && !seen.has(virtualDoc)) {
                seen.add(virtualDoc);
                out.push(virtualDoc);
            }
        });
    }

    function getSearchDocuments() {
        const seen = new Set();
        const docs = [];
        collectSameOriginDocuments(document, docs, seen);
        for (const doc of [...docs]) collectVirtualContentDocuments(doc, docs, seen);

        if (!isTopFrame) {
            return docs;
        }

        return docs;
    }

    function runtimeMatches(node, name) {
        return (window.ParamExtOpeneduRules?.get().selectors[name] || []).some(selector => { try { return node.matches(selector); } catch (_) { return false; } });
    }

    function isQuestionRootCandidate(root) {
        if (!(root instanceof HTMLElement)) {
            return false;
        }

        if (runtimeMatches(root, 'extraQuestionRoots')) return true;
        if (root.matches('table.drag-table, table.answerPlaceStudent') || root.querySelector('table.drag-table, table.answerPlaceStudent .dragAnswer, .dragAnswer')) {
            return true;
        }
        if (
            root.matches('.matching_table, .adv-app[data-type="MatchingTableVueApp"], .adv-app[data-type="VideoErrorsApp"]')
            || root.querySelector('.matching_table table.conf-table, .adv-app[data-type="MatchingTableVueApp"] table.matching-table, .adv-app[data-type="VideoErrorsApp"] .video-errors-find-block, .adv-app[data-type="VideoErrorsApp"] .video-error')
        ) {
            return true;
        }

        const controlCount = root.querySelectorAll(QUESTION_INPUT_SELECTOR).length;
        if (controlCount === 0) {
            return false;
        }

        if (root.matches('.wrapper-problem-response, [role="group"], .inputtype.option-input') && root.querySelector('select')) {
            return true;
        }
        if (root.matches('.wrapper-problem-response') && root.querySelector('input[type="text"], input[type="number"], textarea') && root.querySelector('p, label, legend')) {
            return true;
        }

        if (root.matches('table') || root.querySelector('table')) {
            return true;
        }

        if (root.querySelector('legend, .problem-header, .problem-group-label, .problem-title, .question-title, .choicegroup, .wrapper-problem-response')) {
            return true;
        }

        return root.querySelectorAll(OPTION_LABEL_SELECTOR).length > 0;
    }

    function looksLikeMatchingTableAnswerValue(value) {
        const decoded = decodeHtmlEntities(String(value || ''));
        return /[{\[]/.test(decoded)
            && /["']?answer["']?\s*:/.test(decoded)
            && /\{/.test(decoded);
    }

    function findMatchingTableProblemRoot(control) {
        if (!(control instanceof HTMLInputElement)) {
            return null;
        }
        const hasMatchingValue = looksLikeMatchingTableAnswerValue(control.value || '');
        const boundary = control.closest(PROBLEM_BOUNDARY_SELECTOR);
        const boundaryHasApp = boundary instanceof HTMLElement && Boolean(findMatchingTableAppInSubtree(boundary));
        if (!hasMatchingValue && !boundaryHasApp) {
            return null;
        }

        if (boundary instanceof HTMLElement && (boundaryHasApp || hasMatchingValue)) {
            if (matchingApps(boundary).length > 1) {
                return matchingApps(boundary).find(app => getMatchingTableInput(app) === control) || null;
            }
            return boundary;
        }

        let current = control.parentElement;
        while (current && current !== current.ownerDocument.documentElement && current !== current.ownerDocument.body) {
            if (current instanceof HTMLElement && findMatchingTableAppInSubtree(current)) {
                return current;
            }
            if (current instanceof HTMLElement && current.matches(PROBLEM_BOUNDARY_SELECTOR)) {
                break;
            }
            current = current.parentElement;
        }

        return null;
    }

    function findTableQuestionRoot(control) {
        if (!(control instanceof Element)) {
            return null;
        }

        let ancestor = control;
        while (ancestor) { if (runtimeMatches(ancestor, 'extraTableRootSelectors')) return ancestor; ancestor = ancestor.parentElement; }
        const table = control.closest('table');
        if (!(table instanceof HTMLElement)) {
            return null;
        }

        const container = table.closest('.wrapper-problem-response, fieldset, [role="group"], [data-problem-id], .problem, .xblock-student_view-problem, .problems-wrapper');
        if (container instanceof HTMLElement && container.querySelectorAll(QUESTION_INPUT_SELECTOR).length <= (window.ParamExtOpeneduRules?.get().limits.maxAnswersPerQuestion || 80)) {
            return container;
        }

        return table;
    }

    function findDragMatchingTableProblemRoot(element) {
        if (!(element instanceof Element)) {
            return null;
        }

        const table = element.matches('table.drag-table, table.answerPlaceStudent')
            ? element
            : element.closest('table.drag-table, table.answerPlaceStudent');
        const anchor = table instanceof HTMLElement ? table : element;
        const container = anchor.closest('.xblock-student_view-problem, [data-problem-id], .problems-wrapper')
            || anchor.closest('.problem, .vert');
        if (container instanceof HTMLElement && container.querySelector('table.drag-table, table.answerPlaceStudent .dragAnswer, .dragAnswer')) {
            return container;
        }

        return table instanceof HTMLElement ? table : null;
    }

    function findQuestionRoot(control) {
        if (!(control instanceof Element)) {
            return null;
        }

        const dragTableRoot = findDragMatchingTableProblemRoot(control);
        if (dragTableRoot) {
            return dragTableRoot;
        }

        const matchingTableRoot = findMatchingTableProblemRoot(control);
        if (matchingTableRoot) {
            return matchingTableRoot;
        }

        const videoErrorsRoot = findVideoErrorsProblemRoot(control);
        if (videoErrorsRoot) {
            return videoErrorsRoot;
        }

        const tableRoot = findTableQuestionRoot(control);
        if (tableRoot) {
            return tableRoot;
        }

        let current = control;
        while (current && current !== current.ownerDocument.documentElement) {
            if (current instanceof HTMLElement && (current.matches(QUESTION_ROOT_SELECTOR) || runtimeMatches(current, 'extraQuestionRoots')) && isQuestionRootCandidate(current)) {
                return current;
            }
            current = current.parentElement;
        }

        return null;
    }

    function buildMediaNodeSignature(node) {
        if (!(node instanceof Element)) {
            return '';
        }

        const markup = String(node.outerHTML || '').trim();
        if (!markup) {
            return '';
        }

        const normalized = collapseWhitespace(markup
            .replace(/\s(?:id|class|style|tabindex|role|focusable|aria-[\w-]+|data-[\w-]+)=(?:"[^"]*"|'[^']*')/gi, ''));

        return normalized ? ('h' + hashStableToken(normalized)) : '';
    }

    function collectOptionMediaDescriptors(node) {
        if (!(node instanceof Element)) {
            return [];
        }

        const descriptors = [];
        const mediaNodes = node.querySelectorAll('img, source, video, audio, svg, canvas, object, embed');
        mediaNodes.forEach((mediaNode) => {
            if (!(mediaNode instanceof Element)) {
                return;
            }

            const tag = mediaNode.tagName.toLowerCase();
            if (tag === 'svg' && typeof openeduShared.hasExtractableMathText === 'function' && openeduShared.hasExtractableMathText(mediaNode)) {
                return;
            }
            if (tag === 'img') {
                if (mediaNode.closest('.status, .status-icon, .indicator-container')) {
                    return;
                }
                if (mediaNode.getAttribute('role') === 'presentation' && !collapseWhitespace(mediaNode.getAttribute('alt') || '')) {
                    return;
                }
            }
            const source = collapseWhitespace(
                mediaNode.getAttribute('src')
                || mediaNode.getAttribute('srcset')
                || mediaNode.getAttribute('data-src')
                || mediaNode.getAttribute('poster')
                || mediaNode.getAttribute('data')
                || mediaNode.getAttribute('href')
                || mediaNode.getAttribute('xlink:href')
                || ''
            );
            const needsStructuralSignature = !source || tag === 'svg' || tag === 'canvas';

            descriptors.push({
                kind: tag,
                src: source,
                alt: collapseWhitespace(mediaNode.getAttribute('alt') || ''),
                title: collapseWhitespace(mediaNode.getAttribute('title') || ''),
                ariaLabel: collapseWhitespace(mediaNode.getAttribute('aria-label') || ''),
                signature: needsStructuralSignature ? buildMediaNodeSignature(mediaNode) : ''
            });
        });

        return descriptors;
    }

    function addOptionAlias(aliases, seen, value) {
        const raw = collapseWhitespace(value);
        if (!raw) {
            return;
        }

        const normalized = normalizeText(raw);
        if (!normalized || seen.has(normalized)) {
            return;
        }

        seen.add(normalized);
        aliases.push(raw);
    }

    function getOptionAnswerAliases(label, input, mediaDescriptors, answerText) {
        const aliases = [];
        const seen = new Set();
        const normalizedAnswerText = normalizeText(answerText || '');
        if (normalizedAnswerText) {
            seen.add(normalizedAnswerText);
        }

        addOptionAlias(aliases, seen, label?.getAttribute?.('aria-label') || '');
        addOptionAlias(aliases, seen, label?.getAttribute?.('title') || '');
        if (input instanceof HTMLInputElement) {
            addOptionAlias(aliases, seen, input.value || '');
        }

        const descriptors = Array.isArray(mediaDescriptors) ? mediaDescriptors : [];
        descriptors.forEach((descriptor) => {
            addOptionAlias(aliases, seen, descriptor?.alt || '');
            addOptionAlias(aliases, seen, descriptor?.title || '');
            addOptionAlias(aliases, seen, descriptor?.ariaLabel || '');
        });

        return aliases;
    }

    function getOptionAnswerText(label, input, mediaDescriptors) {
        const rawText = label instanceof HTMLElement ? textOf(label) : '';
        const cleanRawText = normalizeQuestionOptionText(rawText);
        const descriptors = Array.isArray(mediaDescriptors)
            ? mediaDescriptors
            : collectOptionMediaDescriptors(label);
        if (typeof openeduShared.deriveOptionAnswerText === 'function') {
            return openeduShared.deriveOptionAnswerText({
                text: cleanRawText,
                ariaLabel: collapseWhitespace(label?.getAttribute?.('aria-label') || ''),
                title: collapseWhitespace(label?.getAttribute?.('title') || ''),
                inputValue: input instanceof HTMLInputElement ? collapseWhitespace(input.value || '') : '',
                mediaDescriptors: descriptors
            });
        }

        return cleanRawText;
    }

    function decodeHtmlEntities(source) {
        let value = String(source || '');
        for (let i = 0; i < 2; i += 1) {
            const next = value
                .replace(/&quot;/g, '"')
                .replace(/&#34;/g, '"')
                .replace(/&apos;/g, "'")
                .replace(/&#39;/g, "'")
                .replace(/&amp;/g, '&');
            if (next === value) {
                break;
            }
            value = next;
        }
        return value;
    }

    function parseOpenEduDataLiteral(raw) {
        const decoded = decodeHtmlEntities(String(raw || ''));
        if (typeof openeduShared.parsePythonishDataLiteral === 'function') {
            return openeduShared.parsePythonishDataLiteral(decoded);
        }

        try {
            return JSON.parse(decoded);
        } catch (_) {
            return null;
        }
    }

    function findBalancedObjectLiteral(source, startIndex) {
        const text = String(source || '');
        const start = text.indexOf('{', Math.max(0, Number(startIndex || 0)));
        if (start < 0) {
            return '';
        }

        let depth = 0;
        let quote = '';
        let escaped = false;
        for (let index = start; index < text.length; index += 1) {
            const ch = text[index];
            if (quote) {
                if (escaped) {
                    escaped = false;
                } else if (ch === '\\') {
                    escaped = true;
                } else if (ch === quote) {
                    quote = '';
                }
                continue;
            }

            if (ch === '"' || ch === "'") {
                quote = ch;
                continue;
            }
            if (ch === '{') {
                depth += 1;
            } else if (ch === '}') {
                depth -= 1;
                if (depth === 0) {
                    return text.slice(start, index + 1);
                }
            }
        }
        return '';
    }

    function getPhilosophyTestConfig(root) {
        if (!(root instanceof Element) && !root?.querySelectorAll) {
            return null;
        }

        const scripts = Array.from(root.querySelectorAll('script'))
            .map((script) => String(script.textContent || ''))
            .filter((text) => /new\s+PhilosophyTest\s*\(/.test(text) && /\bquestions\s*:/.test(text));
        const scriptText = scripts[0] || '';
        if (!scriptText) {
            return null;
        }

        const questionsIndex = scriptText.search(/\bquestions\s*:/);
        const questionsLiteral = findBalancedObjectLiteral(scriptText, questionsIndex);
        const questions = parseOpenEduDataLiteral(questionsLiteral);
        if (!questions || typeof questions !== 'object') {
            return null;
        }

        const typeMatch = scriptText.match(/\btype\s*:\s*["']([^"']+)["']/);
        const inputSelectorMatch = scriptText.match(/\binput\s*:\s*document\.querySelector\(\s*["']([^"']+)["']\s*\)/);
        return {
            questions,
            inputType: normalizeText(typeMatch?.[1] || 'checkbox') === 'radio' ? 'radio' : 'checkbox',
            inputSelector: inputSelectorMatch?.[1] || ''
        };
    }

    function getPhilosophyTestSelectedAnswers(root, config) {
        const selected = {};
        const scope = root instanceof Element ? root : root?.body;
        const doc = root?.ownerDocument || root;
        let inputHost = null;
        if (config?.inputSelector && doc?.querySelector) {
            try {
                inputHost = doc.querySelector(config.inputSelector);
            } catch (_) {
                inputHost = null;
            }
        }
        if (!(inputHost instanceof Element) && scope?.querySelector) {
            inputHost = scope.querySelector('[id^="philosophy_test_input_"]');
        }

        const input = inputHost?.querySelector?.('input[type="text"], input[type="hidden"], textarea')
            || scope?.querySelector?.('[id^="philosophy_test_input_"] input[type="text"], [id^="philosophy_test_input_"] input[type="hidden"], [id^="philosophy_test_input_"] textarea');
        const rawValue = (input?.value && input.value !== '{' ? input.value : '')
            || input?.textContent
            || extractPhilosophyTestInputValueFromRawContent(doc, config);
        const parsed = parseOpenEduDataLiteral(rawValue);
        const answers = parsed?.answer?.answers;
        if (!answers || typeof answers !== 'object') {
            return selected;
        }

        Object.keys(answers).forEach((questionId) => {
            const letters = Array.isArray(answers[questionId]) ? answers[questionId] : [answers[questionId]];
            selected[questionId] = new Set(letters.map((item) => String(item || '').trim()).filter(Boolean));
        });
        return selected;
    }

    function extractPhilosophyTestInputValueFromRawContent(doc, config) {
        const raw = String(doc?.__PARAMEXT_RAW_CONTENT || '');
        if (!raw) {
            return '';
        }

        const hostId = String(config?.inputSelector || '').match(/^#([\w-]+)$/)?.[1] || '';
        const escapedHostId = hostId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const hostMatch = escapedHostId
            ? raw.match(new RegExp('id=(?:"|&#34;|&quot;)' + escapedHostId + '(?:"|&#34;|&quot;)', 'i'))
            : null;
        const search = hostMatch ? raw.slice(hostMatch.index || 0) : raw;
        const valueMatch = search.match(/(?:<|&lt;)input\b[\s\S]*?\bvalue=(?:"([^"]*)"|&#34;([\s\S]*?)&#34;|&quot;([\s\S]*?)&quot;)/i);
        return decodeHtmlEntities(valueMatch?.[1] || valueMatch?.[2] || valueMatch?.[3] || '');
    }

    function naturalQuestionIdCompare(a, b) {
        const left = String(a || '');
        const right = String(b || '');
        const leftMatch = left.match(/(\d+)$/);
        const rightMatch = right.match(/(\d+)$/);
        if (leftMatch && rightMatch) {
            const numeric = Number(leftMatch[1]) - Number(rightMatch[1]);
            if (numeric !== 0) {
                return numeric;
            }
        }
        return left.localeCompare(right);
    }

    function isLegacyMatchingTableNode(node) {
        if (!(node instanceof HTMLElement)) {
            return false;
        }
        return node.matches('.matching_table')
            && Boolean(node.querySelector('table.conf-table td.conf-answers-place[id]'))
            && Boolean(node.querySelector('.conf-item.conf-draggable[id], .conf-item[id]'));
    }

    const ADV_APP_LOADING_SPINNER_SELECTOR = '.loadingspinner, .initial-load-spinner';
    const ADV_APP_RESYNC_DELAYS_MS = [450, 1000, 2000, 3500, 5000, 5000, 5000];
    const MAX_ADV_APP_LOAD_WAIT_MS = 20000;
    const advAppLoadingFirstSeenAt = globalThis.__PARAMEXT_ADV_APP_LOADING_SEEN || (globalThis.__PARAMEXT_ADV_APP_LOADING_SEEN = new WeakMap());
    let advAppResyncTimer = 0;
    let advAppResyncAttempts = 0;
    let advAppTimeoutFallbackScheduled = false;

    function isDocumentHidden(node) {
        const doc = node?.ownerDocument || (typeof document !== 'undefined' ? document : null);
        return String(doc?.visibilityState || 'visible').toLowerCase() === 'hidden';
    }

    function advanceAdvAppLoadingTimer(app, now) {
        const hidden = isDocumentHidden(app);
        let state = advAppLoadingFirstSeenAt.get(app);
        if (!state || typeof state !== 'object') {
            if (typeof state === 'number') {
                state = { visibleElapsedMs: Math.max(0, now - state), lastTickAt: now, wasVisible: !hidden };
            } else {
                state = { visibleElapsedMs: 0, lastTickAt: now, wasVisible: !hidden };
            }
            advAppLoadingFirstSeenAt.set(app, state);
            return state;
        }
        const delta = Math.max(0, now - state.lastTickAt);
        if (state.wasVisible && !hidden) {
            state.visibleElapsedMs += delta;
        }
        state.lastTickAt = now;
        state.wasVisible = !hidden;
        return state;
    }

    function tickAllAdvAppLoadingTimers(now = Date.now()) {
        const docs = getSearchDocuments();
        for (const doc of docs) {
            const apps = doc.querySelectorAll?.('.adv-app') || [];
            for (const app of apps) {
                if (app instanceof Element && !isAdvAppMountedElement(app)) {
                    const dataType = String(app.getAttribute('data-type') || '').trim();
                    if (hasVisibleLoadingSpinner(app) || dataType === 'MatchingTableVueApp' || dataType === 'VideoErrorsApp') {
                        advanceAdvAppLoadingTimer(app, now);
                    }
                }
            }
        }
    }

    function isNodeVisiblyDisplayed(node, stopAt) {
        let current = node;
        while (current instanceof Element) {
            if (current.hidden || current.hasAttribute('hidden') || current.getAttribute('aria-hidden') === 'true') {
                return false;
            }
            if (
                current.classList.contains('is-hidden')
                || current.classList.contains('hidden')
                || current.classList.contains('d-none')
                || current.classList.contains('u-hidden')
            ) {
                return false;
            }
            const inlineStyle = current.style;
            if (
                inlineStyle
                && (
                    inlineStyle.display === 'none'
                    || inlineStyle.visibility === 'hidden'
                    || inlineStyle.visibility === 'collapse'
                    || inlineStyle.opacity === '0'
                )
            ) {
                return false;
            }
            const styleAttr = String(current.getAttribute('style') || '');
            if (styleAttr && /\b(?:display\s*:\s*none|visibility\s*:\s*(?:hidden|collapse)|opacity\s*:\s*0(?:\.0+)?(?:\s*;|\s*$))/i.test(styleAttr)) {
                return false;
            }
            try {
                const cs = current.ownerDocument?.defaultView?.getComputedStyle?.(current);
                if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse' || cs.opacity === '0')) {
                    return false;
                }
            } catch (_) {
                // Ignore computedStyle errors on detached/cross-origin nodes.
            }
            if (current === stopAt) {
                break;
            }
            current = current.parentElement;
        }
        return true;
    }

    function hasVisibleLoadingSpinner(scope) {
        if (!(scope instanceof Element)) {
            return false;
        }
        return Array.from(scope.querySelectorAll(ADV_APP_LOADING_SPINNER_SELECTOR)).some((spinner) => (
            spinner instanceof Element && isNodeVisiblyDisplayed(spinner, scope)
        ));
    }

    function isDomVideoErrorsApp(node) {
        if (!(node instanceof HTMLElement)) {
            return false;
        }
        if (!node.matches('.adv-app[data-type="VideoErrorsApp"]')) {
            return false;
        }
        return Boolean(node.querySelector('.video-error, .video-errors-find-block, .add-error-button, .error-time-input'));
    }

    function isAdvAppMountedElement(app) {
        if (!(app instanceof Element) || !app.matches('.adv-app')) {
            return false;
        }
        const dataType = String(app.getAttribute('data-type') || '').trim();
        if (dataType === 'MatchingTableVueApp') {
            if (isDomMatchingTableVueApp(app)) {
                return true;
            }
            if (hasVisibleLoadingSpinner(app)) {
                return false;
            }
            const initialData = parseOpenEduDataLiteral(app.getAttribute('data-initial-data') || '');
            return Boolean(initialData && typeof initialData === 'object' && Array.isArray(initialData.table) && Array.isArray(initialData.answers));
        }
        if (dataType === 'VideoErrorsApp') {
            return isDomVideoErrorsApp(app);
        }
        return Boolean(app.querySelector('table.matching-table, table.drag-table, table.conf-table, .dragAnswer, input:not([type="hidden"]), select, textarea, canvas, [draggable="true"]'));
    }

    function isUnmountedKnownAdvAppWithSpinner(app) {
        if (!(app instanceof Element) || !app.matches('.adv-app')) {
            return false;
        }
        if (isAdvAppMountedElement(app)) {
            return false;
        }
        return hasVisibleLoadingSpinner(app);
    }

    function hasUnmountedKnownAdvAppSpinner(node) {
        if (!(node instanceof Element)) {
            return false;
        }
        if (node.matches('.adv-app')) {
            return isUnmountedKnownAdvAppWithSpinner(node);
        }
        if (Array.from(node.querySelectorAll('.adv-app')).some((app) => isUnmountedKnownAdvAppWithSpinner(app))) {
            return true;
        }
        const ownApp = node.closest('.adv-app');
        if (ownApp instanceof Element && isUnmountedKnownAdvAppWithSpinner(ownApp)) {
            return true;
        }
        const isBackingTextOnly = (
            node.matches('input[type="text"], textarea, .capa_inputtype, .wrapper-problem-response')
            && !node.querySelector('input[type="radio"], input[type="checkbox"], select')
        );
        if (isBackingTextOnly) {
            const boundary = node.closest('.problem') || node.closest(PROBLEM_BOUNDARY_SELECTOR);
            if (boundary instanceof Element && boundary !== node && Array.from(boundary.querySelectorAll('.adv-app')).some((app) => isUnmountedKnownAdvAppWithSpinner(app))) {
                return true;
            }
        }
        return false;
    }

    function isLoadingAdvAppElement(app, now = Date.now()) {
        if (!(app instanceof Element) || !app.matches('.adv-app')) {
            return false;
        }
        // Mounted DOM always takes priority over any residual or hidden spinner.
        if (isAdvAppMountedElement(app)) {
            advAppLoadingFirstSeenAt.delete(app);
            return false;
        }
        const dataType = String(app.getAttribute('data-type') || '').trim();
        const hasSpinner = hasVisibleLoadingSpinner(app);
        const isKnownUnmounted = dataType === 'MatchingTableVueApp' || dataType === 'VideoErrorsApp';
        if (!hasSpinner && !isKnownUnmounted) {
            advAppLoadingFirstSeenAt.delete(app);
            return false;
        }
        const state = advanceAdvAppLoadingTimer(app, now);
        if (state.visibleElapsedMs >= MAX_ADV_APP_LOAD_WAIT_MS) {
            return false;
        }
        return true;
    }

    function isLoadingAdvApp(node, now = Date.now()) {
        if (!(node instanceof Element)) {
            return false;
        }
        if (node.matches('.adv-app')) {
            return isLoadingAdvAppElement(node, now);
        }
        if (Array.from(node.querySelectorAll('.adv-app')).some((app) => isLoadingAdvAppElement(app, now))) {
            return true;
        }
        const ownApp = node.closest('.adv-app');
        if (ownApp instanceof Element && isLoadingAdvAppElement(ownApp, now)) {
            return true;
        }
        const isBackingTextOnly = (
            node.matches('input[type="text"], textarea, .capa_inputtype, .wrapper-problem-response')
            && !node.querySelector('input[type="radio"], input[type="checkbox"], select')
        );
        if (isBackingTextOnly) {
            const boundary = node.closest('.problem') || node.closest(PROBLEM_BOUNDARY_SELECTOR);
            if (boundary instanceof Element && boundary !== node && Array.from(boundary.querySelectorAll('.adv-app')).some((app) => isLoadingAdvAppElement(app, now))) {
                return true;
            }
        }
        return false;
    }

    function hasAnyLoadingAdvApp(now = Date.now()) {
        const docs = getSearchDocuments();
        for (const doc of docs) {
            const apps = doc.querySelectorAll?.('.adv-app') || [];
            for (const app of apps) {
                if (isLoadingAdvAppElement(app, now)) {
                    return true;
                }
            }
        }
        return false;
    }

    function scheduleAdvAppResync(source) {
        if (cyclesStopped || advAppResyncTimer) {
            return;
        }
        if (isDocumentHidden(document)) {
            return;
        }
        if (!hasAnyLoadingAdvApp()) {
            advAppResyncAttempts = 0;
            advAppTimeoutFallbackScheduled = false;
            return;
        }
        if (advAppResyncAttempts >= ADV_APP_RESYNC_DELAYS_MS.length) {
            if (!advAppTimeoutFallbackScheduled) {
                advAppTimeoutFallbackScheduled = true;
                advAppResyncTimer = setTimeout(() => {
                    advAppResyncTimer = 0;
                    if (!cyclesStopped) {
                        debugSync('adv_app_load_timeout', {
                            source: String(source || 'adv-app-load-timeout'),
                            maxWaitMs: MAX_ADV_APP_LOAD_WAIT_MS
                        });
                        scheduleCycle(true, 'adv-app-load-timeout', { allowNetwork: true });
                    }
                }, 500);
            }
            return;
        }
        const delayMs = ADV_APP_RESYNC_DELAYS_MS[advAppResyncAttempts];
        advAppResyncAttempts += 1;
        advAppResyncTimer = setTimeout(() => {
            advAppResyncTimer = 0;
            if (cyclesStopped) {
                return;
            }
            if (isDocumentHidden(document)) {
                return;
            }
            if (!hasAnyLoadingAdvApp()) {
                advAppResyncAttempts = 0;
                advAppTimeoutFallbackScheduled = false;
                scheduleCycle(true, source || 'adv-app-mounted', { allowNetwork: true });
                return;
            }
            scheduleCycle(true, 'adv-app-poll', { allowNetwork: true });
            scheduleAdvAppResync(source);
        }, delayMs);
    }

    function findVideoErrorsAppInSubtree(scope) {
        if (!(scope instanceof HTMLElement)) {
            return null;
        }
        if (isDomVideoErrorsApp(scope)) {
            return scope;
        }
        const found = Array.from(scope.querySelectorAll('.adv-app[data-type="VideoErrorsApp"]'))
            .find((el) => isDomVideoErrorsApp(el));
        return found instanceof HTMLElement ? found : null;
    }

    function getVideoErrorsAppInput(root, app) {
        const container = app?.closest?.(PROBLEM_BOUNDARY_SELECTOR) || root?.closest?.(PROBLEM_BOUNDARY_SELECTOR) || root;
        if (!(container instanceof HTMLElement)) {
            return null;
        }
        const candidates = Array.from(container.querySelectorAll('.wrapper-problem-response .capa_inputtype input[type="text"], .capa_inputtype.textline input[type="text"], input[type="text"], textarea'));
        for (const input of candidates) {
            if (!(input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement)) {
                continue;
            }
            if (app && app.contains(input)) {
                continue;
            }
            const name = normalizeText(input.name || '');
            const id = normalizeText(input.id || '');
            if (name === 'problem_id' || id === 'problem_id') {
                continue;
            }
            return input;
        }
        return null;
    }

    function getVideoErrorsAppData(root) {
        if (!(root instanceof HTMLElement)) {
            return null;
        }
        let app = findVideoErrorsAppInSubtree(root);
        if (!app) {
            const container = root.closest(PROBLEM_BOUNDARY_SELECTOR);
            if (container instanceof HTMLElement && container !== root) {
                app = findVideoErrorsAppInSubtree(container);
            }
        }
        if (!app) {
            return null;
        }
        const container = app.closest(PROBLEM_BOUNDARY_SELECTOR) || root;
        const input = getVideoErrorsAppInput(container, app);
        return { app, input, container };
    }

    function findVideoErrorsProblemRoot(control) {
        if (!(control instanceof Element)) {
            return null;
        }
        const ownApp = control.closest('.adv-app[data-type="VideoErrorsApp"]');
        if (ownApp instanceof HTMLElement) {
            const container = ownApp.closest(PROBLEM_BOUNDARY_SELECTOR) || ownApp;
            return isDomVideoErrorsApp(ownApp) ? container : null;
        }
        if (control instanceof HTMLInputElement && control.type === 'text') {
            const boundary = control.closest(PROBLEM_BOUNDARY_SELECTOR);
            if (boundary instanceof HTMLElement && findVideoErrorsAppInSubtree(boundary)) {
                return boundary;
            }
        }
        return null;
    }

    function validateVideoErrorsPayload(raw) {
        if (typeof raw !== 'string') {
            return null;
        }
        const trimmed = raw.trim();
        if (!trimmed) {
            return null;
        }
        let parsed;
        try {
            parsed = JSON.parse(trimmed);
        } catch (_) {
            return null;
        }
        let list = null;
        if (Array.isArray(parsed)) {
            list = parsed;
        } else if (parsed && typeof parsed === 'object') {
            if (Array.isArray(parsed.answer)) {
                list = parsed.answer;
            } else if (Array.isArray(parsed.errors)) {
                list = parsed.errors;
            } else if (Array.isArray(parsed.items)) {
                list = parsed.items;
            } else if (parsed.answer && typeof parsed.answer === 'object' && Array.isArray(parsed.answer.errors)) {
                list = parsed.answer.errors;
            } else {
                return null;
            }
        } else {
            return null;
        }

        const normalized = [];
        for (const item of list) {
            if (!item || typeof item !== 'object' || Array.isArray(item)) {
                return null;
            }
            const rawTime = item.time ?? item.timestamp ?? item.seconds ?? item.sec;
            const rawType = item.type ?? item.category ?? item.errorType ?? item.error_type ?? item.error ?? item.value ?? item.label;
            const hasTime = rawTime !== undefined && rawTime !== null && String(rawTime).trim() !== '';
            const typeStr = rawType !== undefined && rawType !== null ? collapseWhitespace(String(rawType)) : '';
            if (!hasTime && !typeStr) {
                return null;
            }
            let normTime = null;
            if (hasTime) {
                const num = Number(rawTime);
                if (Number.isFinite(num) && num >= 0) {
                    normTime = num;
                } else if (/^\d{1,2}:\d{2}(?::\d{2})?$/.test(String(rawTime).trim())) {
                    normTime = String(rawTime).trim();
                } else {
                    return null;
                }
            }
            const entry = {};
            if (normTime !== null) entry.time = normTime;
            if (typeStr) entry.type = typeStr;
            normalized.push(entry);
        }
        return normalized;
    }

    function parseVideoErrorsPayloadEntries(raw) {
        if (typeof raw === 'string') {
            return validateVideoErrorsPayload(raw) || [];
        }
        try {
            return validateVideoErrorsPayload(JSON.stringify(raw)) || [];
        } catch (_) {
            return [];
        }
    }

    function extractVideoErrorsDomEntries(app) {
        if (!(app instanceof HTMLElement)) {
            return [];
        }
        const rows = Array.from(app.querySelectorAll('.video-error'));
        const entries = [];
        rows.forEach((row) => {
            const range = row.querySelector('input[type="range"].error-time-input, input[type="range"]');
            const select = row.querySelector('.type-error select, select');
            const selectedOption = select instanceof HTMLSelectElement
                ? Array.from(select.options || []).find((opt) => opt.selected && !isSelectPlaceholderOption(opt))
                : null;
            const categoryText = selectedOption ? (getSelectOptionAnswerText(selectedOption) || collapseWhitespace(selectedOption.value || '')) : '';
            if (!categoryText) {
                return;
            }
            const rawTime = range instanceof HTMLInputElement ? String(range.value || '').trim() : '';
            const numericTime = rawTime !== '' && Number.isFinite(Number(rawTime)) ? Number(rawTime) : rawTime;
            entries.push({
                time: numericTime,
                type: categoryText
            });
        });
        return entries;
    }

    function buildVideoErrorsAppOptions(root) {
        const videoData = getVideoErrorsAppData(root);
        if (!videoData) {
            return [];
        }
        const rawInputVal = String(videoData.input?.value || '').trim();
        let answerText = rawInputVal;
        if (!answerText) {
            const domEntries = extractVideoErrorsDomEntries(videoData.app);
            if (domEntries.length > 0) {
                answerText = JSON.stringify(domEntries);
            }
        }
        const input = videoData.input;
        const inputId = input?.id || '';
        const inputName = String(input?.name || '').trim();
        const markedState = input ? getOptionMarkedState(null, input) : null;
        const hasIncorrectDomRow = Boolean(videoData.app.querySelector('.video-error.incorrect'));
        const isCorrect = markedState === true || isQuestionCorrect(root);
        const isIncorrect = markedState === false || (!isCorrect && hasIncorrectDomRow && answerText.length > 0);
        return [{
            answerKey: buildAnswerKey(answerText, input, 0),
            answerText,
            selected: answerText.length > 0,
            correct: isCorrect,
            incorrect: isIncorrect,
            answerAliases: [],
            inputId,
            inputName,
            groupKey: inputName ? ('video-errors:' + inputName) : 'video-errors',
            groupPath: '',
            inputPath: input ? buildElementPath(root, input) : '',
            inputType: 'video-errors'
        }];
    }

    function getVideoErrorsAppPrompt(root) {
        const videoData = getVideoErrorsAppData(root);
        if (!videoData) {
            return '';
        }
        const scope = videoData.container || root;
        const clone = scope.cloneNode(true);
        if (!(clone instanceof HTMLElement)) {
            return '';
        }
        clone.querySelectorAll([
            '.video-errors-find-block',
            '.video-error',
            '.add-error-block',
            '.rightAnswerContainer',
            '.problemVersion',
            '.wrapper-problem-response',
            '.action',
            '.notification',
            '.solution-span',
            '.problem-progress',
            'video',
            'select',
            'input',
            'button',
            'script',
            'style'
        ].join(',')).forEach((node) => node.remove());

        const sourceVideo = clone.querySelector('.video-errors-source-video');
        if (sourceVideo instanceof HTMLElement) {
            const paragraphs = Array.from(sourceVideo.querySelectorAll('p'))
                .map((p) => normalizePromptCandidateText(promptTextOf(p)))
                .filter(Boolean);
            if (paragraphs.length > 0) {
                return mergePromptWithAdjacentContext(root, collapseWhitespace(paragraphs.join(' ')));
            }
        }

        const direct = getFirstPromptCandidate(clone, [
            '.problem-group-label',
            'legend',
            '.problem-header',
            '.problem-title',
            '.question-title',
            'h2, h3, h4',
            'p'
        ]);
        if (direct) {
            return mergePromptWithAdjacentContext(root, direct);
        }

        const adj = getAdjacentOpeneduContextPrompt(root);
        return adj || '';
    }

    function hasMatchingTableStaticNonCardText(cell) {
        const clone = cell.cloneNode(true);
        if (!(clone instanceof Element)) {
            return false;
        }
        clone.querySelectorAll('.answer[id], [data-problem-type="answer"][id]').forEach((n) => n.remove());
        return collapseWhitespace(clone.textContent || '') !== '';
    }

    function isMatchingTableVueHeaderCell(cell) {
        if (!(cell instanceof Element)) {
            return false;
        }
        if (String(cell.tagName || '').toUpperCase() === 'TH') {
            return true;
        }
        if (
            cell.classList.contains('conf-header')
            || cell.classList.contains('conf-text')
            || cell.classList.contains('bg-grey-1')
        ) {
            return true;
        }
        return Boolean(cell.querySelector('.answer:not([id])'));
    }

    function isMatchingTableVueDropCell(cell) {
        if (!(cell instanceof HTMLTableCellElement) || String(cell.tagName || '').toUpperCase() !== 'TD') {
            return false;
        }
        if (cell.classList.contains('conf-header') || cell.classList.contains('conf-text')) {
            return false;
        }
        if (
            cell.classList.contains('conf-answers-place')
            || cell.classList.contains('conf-inputable')
            || cell.classList.contains('input-place')
            || cell.getAttribute('data-problem-type') === 'answers'
        ) {
            return true;
        }
        if (isMatchingTableVueHeaderCell(cell)) {
            return false;
        }
        if (hasMatchingTableStaticNonCardText(cell)) {
            return false;
        }
        const row = cell.parentElement;
        const rowCells = row instanceof HTMLTableRowElement ? Array.from(row.cells || []) : [];
        const rowIsHeaderOnly = rowCells.length > 0
            && rowCells.every((c) => isMatchingTableVueHeaderCell(c) || hasMatchingTableStaticNonCardText(c));
        if (rowIsHeaderOnly) {
            return false;
        }
        const cellId = String(cell.id || '').trim();
        if (/^id_/.test(cellId)) {
            return true;
        }
        const rowClasses = String(row?.className || '');
        const cellClasses = String(cell.className || '');
        const hasMatrixDropHint = /\bh\d+\b/.test(rowClasses) || /\bw\d+\b/.test(cellClasses);
        if (!hasMatrixDropHint) {
            return false;
        }
        return rowCells.length > 0 && rowCells.every((c) => (
            String(c.tagName || '').toUpperCase() === 'TD'
            && !isMatchingTableVueHeaderCell(c)
            && !hasMatchingTableStaticNonCardText(c)
        ));
    }

    function isDomMatchingTableVueApp(node) {
        if (!(node instanceof HTMLElement)) {
            return false;
        }
        const isMatchingApp = node.matches('.adv-app[data-type="MatchingTableVueApp"]')
            || (node.matches('.adv-app') && Boolean(node.querySelector('table.matching-table')));
        if (!isMatchingApp) {
            return false;
        }
        const hasDropCell = Array.from(node.querySelectorAll('table.matching-table td')).some((cell) => isMatchingTableVueDropCell(cell));
        return hasDropCell
            && Boolean(node.querySelector('.answers .answer[id], td .answer[id], [data-problem-type="answer"][id]'));
    }

    function findMatchingTableAppInSubtree(scope) {
        if (!(scope instanceof HTMLElement)) {
            return null;
        }

        const candidates = [];
        if (scope.matches('.adv-app[data-initial-data]')) {
            candidates.push(scope);
        }
        scope.querySelectorAll('.adv-app[data-initial-data]').forEach((el) => candidates.push(el));
        for (const app of candidates) {
            if (!(app instanceof HTMLElement)) {
                continue;
            }
            const initialData = parseOpenEduDataLiteral(app.getAttribute('data-initial-data') || '');
            if (
                initialData
                && typeof initialData === 'object'
                && Array.isArray(initialData.table)
                && Array.isArray(initialData.answers)
            ) {
                return app;
            }
        }

        const vueCandidates = [];
        if (isDomMatchingTableVueApp(scope)) {
            vueCandidates.push(scope);
        }
        scope.querySelectorAll('.adv-app[data-type="MatchingTableVueApp"], .adv-app').forEach((el) => {
            if (isDomMatchingTableVueApp(el)) {
                vueCandidates.push(el);
            }
        });
        if (vueCandidates.length > 0) {
            return vueCandidates[0];
        }

        if (isLegacyMatchingTableNode(scope)) {
            return scope;
        }
        const legacy = Array.from(scope.querySelectorAll('.matching_table')).find((el) => isLegacyMatchingTableNode(el));
        return legacy instanceof HTMLElement ? legacy : null;
    }

    function matchingApps(root) {
        return Array.from(root.querySelectorAll('.adv-app[data-type="MatchingTableVueApp"], .matching_table'))
            .filter(node => !node.matches('.matching_table') || isLegacyMatchingTableNode(node));
    }

    function matchingQuestionRoot(app) {
        const boundary = app.closest(PROBLEM_BOUNDARY_SELECTOR);
        return boundary && matchingApps(boundary).length === 1 ? boundary : app;
    }

    function getMatchingTableApp(root) {
        if (!(root instanceof HTMLElement)) {
            return null;
        }

        const direct = findMatchingTableAppInSubtree(root);
        if (direct) {
            return direct;
        }

        const container = root.closest(PROBLEM_BOUNDARY_SELECTOR);
        if (container instanceof HTMLElement && container !== root) {
            return findMatchingTableAppInSubtree(container);
        }

        return null;
    }

    function extractMatchingTableInitialDataFromDom(app) {
        if (!(app instanceof HTMLElement)) {
            return null;
        }

        const isLegacy = isLegacyMatchingTableNode(app);
        const tableEl = isLegacy
            ? app.querySelector('table.conf-table')
            : app.querySelector('table.matching-table');
        if (!(tableEl instanceof HTMLTableElement)) {
            return null;
        }

        const table = [];
        Array.from(tableEl.rows || []).forEach((tr, rowIndex) => {
            const row = [];
            Array.from(tr.cells || []).forEach((cell, colIndex) => {
                const cellId = String(cell.id || '').trim();
                const isDropCell = isLegacy
                    ? (Boolean(cellId) && cell.matches('td.conf-answers-place[id]'))
                    : isMatchingTableVueDropCell(cell);
                if (isDropCell) {
                    const effectiveCellId = cellId || ('cell_r' + String(rowIndex) + '_c' + String(colIndex));
                    row.push({ isFixed: false, id: effectiveCellId });
                } else {
                    const clone = cell.cloneNode(true);
                    clone.querySelectorAll('.conf-item, .answer[id], [data-problem-type="answer"]').forEach((n) => n.remove());
                    const labelText = textOf(clone);
                    row.push({ isFixed: true, value: labelText ? [labelText] : [] });
                }
            });
            if (row.length > 0) {
                table.push(row);
            }
        });

        const answerSelector = isLegacy
            ? '.conf-item.conf-draggable[id], .conf-item[id]'
            : '.answers .answer[id], td .answer[id], [data-problem-type="answer"][id]';
        const answers = [];
        const seenAnswerIds = new Set();
        app.querySelectorAll(answerSelector).forEach((el) => {
            if (!(el instanceof HTMLElement)) {
                return;
            }
            const id = String(el.id || '').trim();
            if (!id || seenAnswerIds.has(id)) {
                return;
            }
            seenAnswerIds.add(id);
            const title = typeof openeduShared.normalizeMatchingText === 'function'
                ? openeduShared.normalizeMatchingText(textOf(el))
                : textOf(el);
            if (title) {
                answers.push({ id, title });
            }
        });

        if (table.length === 0 || answers.length === 0) {
            return null;
        }

        let bodyPrompt = '';
        const promptNodes = Array.from(app.querySelectorAll('p')).filter((p) =>
            !p.closest('table, .answers, .conf-all-answers, #matching_table_input, .problemVersion, .rightAnswerContainer, .solution-span, header')
        );
        for (const p of promptNodes) {
            const candidate = normalizePromptCandidateText(textOf(p));
            if (candidate) {
                bodyPrompt = candidate;
                break;
            }
        }

        return {
            table,
            answers,
            content: bodyPrompt ? { body: bodyPrompt } : {},
            _domExtracted: true,
            _isLegacy: isLegacy
        };
    }

    function getMatchingTableDomAnswerMap(app) {
        if (!(app instanceof HTMLElement)) {
            return {};
        }
        const isLegacy = isLegacyMatchingTableNode(app);
        const itemSelector = isLegacy
            ? '.conf-item.conf-draggable[id], .conf-item[id]'
            : '.answer[id], [data-problem-type="answer"][id]';
        const answerMap = {};
        if (isLegacy) {
            app.querySelectorAll('table.conf-table td.conf-answers-place[id]').forEach((cell) => {
                const cellId = String(cell.id || '').trim();
                if (!cellId) {
                    return;
                }
                const ids = Array.from(cell.querySelectorAll(itemSelector))
                    .map((item) => String(item.id || '').trim())
                    .filter(Boolean);
                if (ids.length > 0) {
                    answerMap[cellId] = ids;
                }
            });
            return answerMap;
        }
        const tableEl = app.querySelector('table.matching-table');
        if (tableEl instanceof HTMLTableElement) {
            Array.from(tableEl.rows || []).forEach((tr, rowIndex) => {
                Array.from(tr.cells || []).forEach((cell, colIndex) => {
                    if (!isMatchingTableVueDropCell(cell)) {
                        return;
                    }
                    const cellId = String(cell.id || '').trim() || ('cell_r' + String(rowIndex) + '_c' + String(colIndex));
                    const ids = Array.from(cell.querySelectorAll(itemSelector))
                        .map((item) => String(item.id || '').trim())
                        .filter(Boolean);
                    if (ids.length > 0) {
                        answerMap[cellId] = ids;
                    }
                });
            });
        }
        return answerMap;
    }

    function isIgnoredMatchingBackingInput(input) {
        if (!(input instanceof HTMLInputElement)) {
            return true;
        }
        const type = String(input.type || '').toLowerCase();
        if (type !== 'text' && type !== 'hidden') {
            return true;
        }
        const name = normalizeText(input.name || '');
        const id = normalizeText(input.id || '');
        if (name === 'problem_id' || id === 'problem_id' || /csrf/.test(name) || /csrf/.test(id)) {
            return true;
        }
        if (input.closest('.action')) {
            return true;
        }
        return false;
    }

    function hasValidOrEmptyMatchingBackingValue(input) {
        const raw = String(input?.value || '').trim();
        if (!raw) {
            return true;
        }
        const parsed = parseOpenEduDataLiteral(raw);
        return Boolean(parsed && typeof parsed === 'object');
    }

    function hasParsedMatchingAnswerObject(input) {
        const raw = String(input?.value || '').trim();
        if (!raw) {
            return false;
        }
        const parsed = parseOpenEduDataLiteral(raw);
        return Boolean(parsed && typeof parsed === 'object' && parsed.answer && typeof parsed.answer === 'object');
    }

    function isLikelyMatchingBackingCandidate(input, app) {
        if (isIgnoredMatchingBackingInput(input) || !hasValidOrEmptyMatchingBackingValue(input)) {
            return false;
        }
        const otherApp = input.closest('.adv-app, .matching_table');
        if (otherApp instanceof HTMLElement && otherApp !== app) {
            return false;
        }
        const name = String(input.name || '').trim();
        const id = String(input.id || '').trim();
        if (!name && !id && !input.closest('.textline, .capa_inputtype, .wrapper-problem-response, #matching_table_input')) {
            return false;
        }
        return true;
    }

    function findMatchingInputInSubtree(node, app, requireExplicitAnswer) {
        if (!(node instanceof Element)) {
            return null;
        }
        const candidates = node.matches('input[type="text"], input[type="hidden"]')
            ? [node]
            : Array.from(node.querySelectorAll('input[type="text"], input[type="hidden"]'));
        for (const input of candidates) {
            if (!(input instanceof HTMLInputElement) || isIgnoredMatchingBackingInput(input)) {
                continue;
            }
            const otherApp = input.closest('.adv-app, .matching_table');
            if (otherApp instanceof HTMLElement && otherApp !== app) {
                continue;
            }
            if (requireExplicitAnswer) {
                if (hasParsedMatchingAnswerObject(input)) {
                    return input;
                }
            } else if (isLikelyMatchingBackingCandidate(input, app)) {
                return input;
            }
        }
        return null;
    }

    function getMatchingTableInput(root) {
        if (!(root instanceof HTMLElement)) {
            return null;
        }
        const app = getMatchingTableApp(root);
        if (!app) {
            return null;
        }

        const doc = root.ownerDocument || document;
        const container = root.closest(PROBLEM_BOUNDARY_SELECTOR);
        const scope = container instanceof HTMLElement ? container : doc;
        if (container && matchingApps(container).length > 1) {
            const insideHost = app.querySelector('#matching_table_input');
            const inside = (insideHost && findMatchingInputInSubtree(insideHost, app, false))
                || findMatchingInputInSubtree(app, app, true)
                || findMatchingInputInSubtree(app, app, false);
            if (inside) return inside;
            let cursor = app;
            while (cursor && cursor !== container) {
                let next = cursor.nextElementSibling;
                while (next && !next.matches('.adv-app, .matching_table') && !next.querySelector('.adv-app, .matching_table')) {
                    const host = next.matches('#matching_table_input') ? next : next.querySelector('#matching_table_input');
                    const candidate = (host && findMatchingInputInSubtree(host, app, false))
                        || findMatchingInputInSubtree(next, app, true)
                        || findMatchingInputInSubtree(next, app, false);
                    const isForeignQuestionWrapper = candidate?.type === 'text'
                        && !candidate.closest('#matching_table_input')
                        && Boolean(candidate.closest('.wrapper-problem-response, fieldset, .question, .subquestion')
                            ?.querySelector('p:not(.answer), legend, .problem-group-label, label[for]'));
                    if (candidate && !isForeignQuestionWrapper) return candidate;
                    next = next.nextElementSibling;
                }
                cursor = cursor.parentElement;
            }
            return null;
        }

        if (isLegacyMatchingTableNode(app)) {
            const legacyHosts = [
                app.querySelector('#matching_table_input'),
                scope.querySelector('#matching_table_input')
            ].filter((host) => host instanceof HTMLElement);
            for (const host of legacyHosts) {
                const legacyInput = findMatchingInputInSubtree(host, app, false);
                if (legacyInput instanceof HTMLInputElement) {
                    return legacyInput;
                }
            }
        }

        // 1. Prefer any input already holding a serialized { answer: {...} } payload, nearest to app first.
        const explicitInApp = findMatchingInputInSubtree(app, app, true);
        if (explicitInApp) {
            return explicitInApp;
        }
        const explicitInRoot = findMatchingInputInSubtree(root, app, true);
        if (explicitInRoot) {
            return explicitInRoot;
        }
        if (scope !== root) {
            const explicitInScope = findMatchingInputInSubtree(scope, app, true);
            if (explicitInScope) {
                return explicitInScope;
            }
        }

        // 2. Check inside app itself in DOM order (respecting hidden/text equally without skipping hidden).
        const insideApp = findMatchingInputInSubtree(app, app, false);
        if (insideApp) {
            return insideApp;
        }

        // 3. Check immediate/nearest following siblings of app (climbing at most while strictly within scope),
        // strictly preserving DOM order so an adjacent empty hidden backing input is chosen before a later unrelated text input.
        let cursor = app;
        while (cursor instanceof HTMLElement && cursor !== scope && cursor.parentElement instanceof HTMLElement) {
            let sibling = cursor.nextElementSibling;
            while (sibling instanceof Element) {
                if (sibling.matches('.adv-app, .matching_table') || Boolean(sibling.querySelector('.adv-app, .matching_table'))) {
                    break;
                }
                const candidate = findMatchingInputInSubtree(sibling, app, false);
                if (candidate instanceof HTMLInputElement) {
                    const isForeignQuestionWrapper = candidate.type === 'text'
                        && !candidate.closest('#matching_table_input')
                        && Boolean(
                            candidate.closest('.wrapper-problem-response, fieldset, .question, .subquestion')
                                ?.querySelector('p:not(.answer), legend, .problem-group-label, label[for]')
                        );
                    if (!isForeignQuestionWrapper) {
                        return candidate;
                    }
                }
                sibling = sibling.nextElementSibling;
            }
            if (cursor.parentElement === scope) {
                break;
            }
            cursor = cursor.parentElement;
        }

        // 4. Scoped fallback in DOM order (handles backing input placed before app in scope),
        // skipping inputs with non-JSON values or belonging to separate prompted text questions.
        const docInputs = scope.querySelectorAll('input[type="text"], input[type="hidden"]');
        for (const input of docInputs) {
            if (!isLikelyMatchingBackingCandidate(input, app)) {
                continue;
            }
            if (input.type === 'text') {
                const isForeignQuestionWrapper = !input.closest('#matching_table_input')
                    && Boolean(
                        input.closest('.wrapper-problem-response, fieldset, .question, .subquestion')
                            ?.querySelector('p:not(.answer), legend, .problem-group-label, label[for]')
                    );
                if (isForeignQuestionWrapper) {
                    continue;
                }
            }
            return input;
        }

        return null;
    }

    function getMatchingTableData(root) {
        const app = getMatchingTableApp(root);
        if (!app) {
            return null;
        }

        let initialData = parseOpenEduDataLiteral(app.getAttribute('data-initial-data') || '');
        if (!initialData || typeof initialData !== 'object' || !Array.isArray(initialData.table) || !Array.isArray(initialData.answers)) {
            initialData = extractMatchingTableInitialDataFromDom(app);
        }
        if (!initialData || typeof initialData !== 'object') {
            return null;
        }

        const input = getMatchingTableInput(root);
        if (!(input instanceof HTMLInputElement)) {
            return null;
        }

        return { app, input, initialData, isLegacy: isLegacyMatchingTableNode(app) };
    }

    function buildMatchingTableOptions(root) {
        const matchingData = getMatchingTableData(root);
        if (!matchingData || typeof openeduShared.buildMatchingTablePairs !== 'function') {
            return [];
        }

        const candidatePairs = openeduShared.buildMatchingTablePairs(
            matchingData.initialData,
            {},
            true,
        );
        const rawInputVal = matchingData.input.value || '';
        const parsedInputVal = parseOpenEduDataLiteral(rawInputVal);
        const effectiveAnswerSource = (parsedInputVal && typeof parsedInputVal === 'object' && parsedInputVal.answer && typeof parsedInputVal.answer === 'object' && Object.keys(parsedInputVal.answer).length > 0)
            ? parsedInputVal
            : { answer: getMatchingTableDomAnswerMap(matchingData.app) };
        const selectedPairs = openeduShared.buildMatchingTablePairs(
            matchingData.initialData,
            effectiveAnswerSource,
            true,
        );
        const selectedKeys = new Set(selectedPairs
            .filter((pair) => pair.selected)
            .map((pair) => String(pair.cellId || '').trim() + '|' + String(pair.answerId || '').trim()));
        const options = [];
        const seen = new Set();
        const inputName = String(matchingData.input.name || '').trim();
        const inputPath = buildElementPath(root, matchingData.input);

        candidatePairs.forEach((pair, idx) => {
            const answerText = normalizeQuestionOptionText(pair.answerText) || String(pair.answerText || '').trim();
            const cellId = String(pair.cellId || '').trim();
            const answerId = String(pair.answerId || '').trim();
            if (!answerText || !cellId || !answerId) {
                return;
            }

            const dedupeKey = cellId + '|' + answerId;
            if (seen.has(dedupeKey)) {
                return;
            }
            seen.add(dedupeKey);

            options.push({
                answerKey: 'match:' + cellId + ':' + answerId,
                answerText,
                selected: selectedKeys.has(dedupeKey),
                correct: selectedKeys.has(dedupeKey) && isQuestionCorrect(root),
                answerAliases: [pair.answerTitle, pair.cellLabel].filter(Boolean),
                inputId: matchingData.input.id || '',
                inputName,
                groupKey: inputName ? ('matching:' + inputName) : 'matching',
                groupPath: '',
                inputPath,
                inputType: matchingData.isLegacy ? 'drag-table' : 'matching-table',
                matchingCellId: cellId,
                matchingAnswerId: answerId
            });
        });

        return options;
    }

    function getMatchingTablePrompt(root) {
        const matchingData = getMatchingTableData(root);
        if (!matchingData) {
            return '';
        }

        const content = matchingData.initialData?.content;
        if (!content || typeof content !== 'object') {
            return '';
        }

        return normalizePromptCandidateText(content.body)
            || normalizePromptCandidateText(content.title)
            || normalizePromptLikeText(collapseWhitespace(content.body || content.title || ''));
    }

    function getDragMatchingTableData(root) {
        if (!(root instanceof HTMLElement)) {
            return null;
        }

        const table = root.matches('table.drag-table, table.answerPlaceStudent')
            ? root
            : root.querySelector('table.drag-table, table.answerPlaceStudent');
        if (!(table instanceof HTMLTableElement) || !table.querySelector('td.cell, th.cell')) {
            return null;
        }

        const container = table.closest('.xblock-student_view-problem, [data-problem-id], .problems-wrapper')
            || table.closest('.problem, .vert')
            || root;
        if (!(container instanceof HTMLElement)) {
            return null;
        }

        const cells = Array.from(table.querySelectorAll('td.cell[id], th.cell[id]'))
            .filter((cell) => cell instanceof HTMLTableCellElement);
        const answers = Array.from(container.querySelectorAll('.dragAnswer[id]'))
            .filter((answer) => answer instanceof HTMLElement);
        if (cells.length === 0 || answers.length === 0) {
            return null;
        }

        const answerBank = Array.from(container.querySelectorAll('.answerPlaceStudent'))
            .find((node) => node instanceof HTMLElement && !node.matches('table') && node.querySelector('.dragAnswer'));
        const textarea = container.querySelector('textarea.answer[name="answer"], textarea[name="answer"], textarea.answer');

        return {
            table,
            container,
            cells,
            answers,
            answerBank: answerBank instanceof HTMLElement ? answerBank : null,
            textarea: textarea instanceof HTMLTextAreaElement ? textarea : null
        };
    }

    function getDragMatchingCellLabel(cell) {
        if (!(cell instanceof HTMLTableCellElement)) {
            return '';
        }

        const row = cell.parentElement;
        const cellIndex = getTableCellIndex(cell);
        const rowText = getTableRowHeaderText(row, cellIndex);
        if (rowText) {
            return rowText;
        }

        const table = cell.closest('table');
        return getTableColumnHeaderText(table, row, cellIndex);
    }

    function getDragMatchingAnswerTitle(answerElement) {
        if (!(answerElement instanceof HTMLElement)) {
            return '';
        }
        return normalizeQuestionOptionText(textOf(answerElement));
    }

    function buildDragMatchingAnswerKey(cellId, answerId) {
        return 'drag:' + String(cellId || '') + ':' + String(answerId || '');
    }

    function buildDragMatchingTableOptions(root) {
        const dragData = getDragMatchingTableData(root);
        if (!dragData) {
            return [];
        }

        const options = [];
        const seen = new Set();
        const tablePath = buildElementPath(root, dragData.table);
        const groupKey = 'drag-table:' + (dragData.table.id || tablePath || 'table');
        const wholeTableCorrect = isQuestionCorrect(dragData.container);

        dragData.cells.forEach((cell) => {
            const cellId = String(cell.id || '').trim();
            const cellLabel = getDragMatchingCellLabel(cell);
            if (!cellId) {
                return;
            }

            dragData.answers.forEach((answerElement) => {
                const answerId = String(answerElement.id || '').trim();
                const answerTitle = getDragMatchingAnswerTitle(answerElement);
                if (!answerId || !answerTitle) {
                    return;
                }

                const answerText = normalizeQuestionOptionText(cellLabel ? (cellLabel + ': ' + answerTitle) : answerTitle);
                if (!answerText) {
                    return;
                }

                const dedupeKey = cellId + '|' + answerId;
                if (seen.has(dedupeKey)) {
                    return;
                }
                seen.add(dedupeKey);

                const selected = cell.contains(answerElement);
                options.push({
                    answerKey: buildDragMatchingAnswerKey(cellId, answerId),
                    answerText,
                    selected,
                    correct: selected && wholeTableCorrect,
                    incorrect: false,
                    answerAliases: [answerTitle, cellLabel].filter(Boolean),
                    inputId: answerId,
                    inputName: '',
                    groupKey: cellLabel ? groupKey : (groupKey + ':order'),
                    groupPath: '',
                    inputPath: buildElementPath(root, answerElement),
                    inputType: cellLabel ? 'drag-table' : 'drag-order',
                    dragCellId: cellId,
                    dragAnswerId: answerId,
                    dragCellPath: buildElementPath(root, cell),
                    dragAnswerPath: buildElementPath(root, answerElement)
                });
            });
        });

        return options;
    }

    function isQuestionControl(node) {
        if (node instanceof HTMLSelectElement) {
            return true;
        }

        if (node instanceof HTMLTextAreaElement) {
            return node.matches('textarea.answer, textarea[name="answer"]');
        }

        if (!(node instanceof HTMLInputElement)) {
            return false;
        }

        const type = String(node.type || '').toLowerCase();
        if (type === 'radio' || type === 'checkbox' || type === 'text' || type === 'number') {
            return true;
        }

        return type === 'hidden' && looksLikeMatchingTableAnswerValue(node.value || '');
    }

    function getQuestionBlocks() {
        const seen = new WeakSet();
        const matchingRoots = [];
        const result = [];
        const docs = getSearchDocuments();

        docs.forEach((doc) => {
            doc.querySelectorAll('table.drag-table, table.answerPlaceStudent').forEach((table) => {
                const root = findDragMatchingTableProblemRoot(table);
                if (!(root instanceof HTMLElement) || seen.has(root)) {
                    return;
                }
                seen.add(root);
                result.push(root);
            });

            doc.querySelectorAll('.matching_table table.conf-table, .adv-app[data-type="MatchingTableVueApp"]').forEach((node) => {
                const container = matchingQuestionRoot(node.closest('.matching_table, .adv-app'));
                if (!(container instanceof HTMLElement) || seen.has(container)) {
                    return;
                }
                if (isLoadingAdvApp(container) || hasUnmountedKnownAdvAppSpinner(container)) {
                    return;
                }
                if (!getMatchingTableData(container)) {
                    return;
                }
                seen.add(container);
                matchingRoots.push(container);
                result.push(container);
            });

            doc.querySelectorAll('.adv-app[data-type="VideoErrorsApp"]').forEach((node) => {
                const container = node.closest(PROBLEM_BOUNDARY_SELECTOR) || node;
                if (!(container instanceof HTMLElement) || seen.has(container)) {
                    return;
                }
                if (isLoadingAdvApp(container) || hasUnmountedKnownAdvAppSpinner(container)) {
                    return;
                }
                if (!getVideoErrorsAppData(container)) {
                    return;
                }
                seen.add(container);
                result.push(container);
            });

            const controls = doc.querySelectorAll(QUESTION_INPUT_SELECTOR);
            controls.forEach((control) => {
                if (!isQuestionControl(control)) {
                    return;
                }
                if (isLoadingAdvApp(control) || hasUnmountedKnownAdvAppSpinner(control)) {
                    return;
                }
                if (isRsvStorageBlock(control)) {
                    return;
                }

                const rsvFieldRoot = control.closest('.rsv1-field, .rsw-field');
                const root = (rsvFieldRoot instanceof HTMLElement && rsvFieldRoot.closest('.rsv1-stage, .rsw-stage'))
                    ? rsvFieldRoot
                    : findQuestionRoot(control);
                if (!(root instanceof HTMLElement) || seen.has(root)) {
                    return;
                }
                if (isLoadingAdvApp(root) || hasUnmountedKnownAdvAppSpinner(root)) {
                    return;
                }
                if (
                    matchingRoots.some((existing) => existing.contains(root) || root.contains(existing))
                    && getMatchingTableData(root)
                ) {
                    return;
                }

                if (isPhilosophyTestInputBlock(root) || isRsvStorageBlock(root)) {
                    return;
                }

                if (!root.querySelector(OPTION_LABEL_SELECTOR + ', ' + QUESTION_INPUT_SELECTOR)) {
                    return;
                }

                seen.add(root);
                result.push(root);
            });
        });

        return result;
    }

    function isPhilosophyTestInputBlock(root) {
        if (!(root instanceof HTMLElement)) {
            return false;
        }

        return Boolean(root.closest('[id^="philosophy_test_input_"]'))
            || Boolean(root.querySelector('[id^="philosophy_test_input_"]'))
            || (
                Boolean(root.closest('[id^="philosophy_test_container_"]'))
                && Boolean(root.closest('[data-problem-id], .problem, .problems-wrapper, .xblock-student_view-problem')
                    ?.querySelector('script'))
            );
    }

    function isRsvStorageBlock(node) {
        if (!(node instanceof Element)) {
            return false;
        }
        const storage = node.closest('.rsv1-storage, .rsw-storage');
        if (!(storage instanceof Element)) {
            return false;
        }
        const container = storage.closest('.rsv1-problem, .rsw-problem, .rsv1-root, .rsw-root');
        return Boolean(container && container.querySelector('.rsv1-stage .rsv1-field, .rsw-stage .rsw-field'));
    }

    function getRsvFieldPrompt(groupRoot) {
        if (!(groupRoot instanceof Element)) {
            return '';
        }
        const field = groupRoot.matches('.rsv1-field, .rsw-field')
            ? groupRoot
            : groupRoot.closest('.rsv1-field, .rsw-field');
        if (!(field instanceof Element)) {
            return '';
        }
        const stage = field.closest('.rsv1-stage, .rsw-stage');
        const stageHeading = stage instanceof Element
            ? normalizePromptLikeText(textOf(stage.querySelector('h3, h2, h4')))
            : '';

        let fieldLabel = '';
        const select = field.querySelector('select');
        if (select instanceof HTMLSelectElement) {
            fieldLabel = normalizePromptLikeText(String(select.getAttribute('aria-label') || '').replace(/[:：]+$/, ''));
        }
        if (!fieldLabel) {
            const label = field.querySelector('.rsv1-label, .rsw-label');
            if (label instanceof Element) {
                const clone = label.cloneNode(true);
                clone.querySelectorAll('select, option, input, textarea').forEach((el) => el.remove());
                fieldLabel = normalizePromptLikeText(textOf(clone).replace(/[:：]+$/, ''));
            }
        }
        if (!fieldLabel) {
            const legend = field.querySelector('legend');
            if (legend instanceof Element) {
                fieldLabel = normalizePromptLikeText(textOf(legend).replace(/[:：]+$/, ''));
            }
        }

        const parts = [];
        if (stageHeading && !isPromptNoiseText(stageHeading)) {
            parts.push(stageHeading);
        }
        if (fieldLabel && !isPromptNoiseText(fieldLabel) && !parts.some((p) => normalizeText(p).includes(normalizeText(fieldLabel)))) {
            parts.push(fieldLabel);
        }
        return collapseWhitespace(parts.join(' — '));
    }

    const PROMPT_NOISE_RE = /^(?:набран\w*\s+баллов|использован\w*\s+попыток|вы\s+использовали\s+\d+\s*из\s*\d+\s*попыток|разместите\s+ответ\s+здесь|перетащите\s+(?:ответ(?:ы)?|элемент(?:ы)?))\b/i;
    const CSS_DECLARATION_RE = /\b(?:align-items|animation|background(?:-color)?|border(?:-(?:color|radius|top-color))?|box-sizing|color|display|font(?:-size|-weight)?|height|justify-content|line-height|margin(?:-(?:bottom|left|right|top))?|max-width|min-height|opacity|overflow|padding(?:-(?:bottom|left|right|top))?|pointer-events|position|text-align|transform|transition|width|z-index)\s*:/ig;
    const CSS_SELECTOR_RE = /(^|\s)[.#][a-z_-][\w-]*(?:[.#][a-z_-][\w-]*)?(?=\s|[,{:.#])/i;
    const OPENEDU_CSS_MARKER_RE = /\b(?:answerPlaceStudent|allAnswers|loadingspinner|ui-sortable|btn-brand|submit-attempt-container|problem-action-buttons-wrapper)\b/i;

    function looksLikeCssNoiseText(value) {
        const text = collapseWhitespace(value);
        if (!text) {
            return false;
        }

        const declarations = text.match(CSS_DECLARATION_RE) || [];
        CSS_DECLARATION_RE.lastIndex = 0;
        if (declarations.length === 0) {
            return false;
        }

        const hasCssSyntax = /[{};]/.test(text) || /!important\b/i.test(text);
        if (OPENEDU_CSS_MARKER_RE.test(text) && (hasCssSyntax || declarations.length >= 1)) {
            return true;
        }
        if (CSS_SELECTOR_RE.test(text) && (hasCssSyntax || declarations.length >= 2)) {
            return true;
        }
        return declarations.length >= 3 && hasCssSyntax;
    }

    function isGenericQuestionInstructionText(value) {
        const text = normalizeText(String(value || '').replace(/[.!?:;…]+$/g, ''));
        if (!text) {
            return true;
        }

        return (window.ParamExtOpeneduRules?.get().genericInstructionPatterns || []).some(pattern => new RegExp(pattern, 'i').test(text)) || /^(?:выберите|отметьте)\s+(?:один\s+|все\s+|несколько\s+)?(?:правильн[а-яё]+|верн[а-яё]+)\s+вариант(?:ы)?(?:\s+ответ(?:а|ов)?)?$/i.test(text)
            || /^выберите\s+(?:правильный|верный)\s+ответ$/i.test(text)
            || /^выберите\s+ответ$/i.test(text)
            || /^дополните(?:\s+(?:предложение|фразу|текст|утверждение))?$/i.test(text)
            || /^(?:впишите|введите)\s+(?:ответ|слово|значение)$/i.test(text)
            || /^заполните\s+(?:пропуск|пустое\s+поле)$/i.test(text);
    }

    function isPromptNoiseText(value) {
        const text = normalizeText(String(value || '').replace(/[.!?:;…]+$/g, ''));
        if (!text) {
            return true;
        }
        return (window.ParamExtOpeneduRules?.get().uiNoisePhrases || []).some(phrase => normalizeText(phrase) === text) || PROMPT_NOISE_RE.test(text) || looksLikeCssNoiseText(text);
    }

    function getFirstPromptCandidate(root, selectorGroups) {
        if (!(root instanceof HTMLElement)) {
            return '';
        }

        for (const selector of selectorGroups) {
            let matches = false;
            try { matches = root.matches(selector); } catch (_) { continue; }
            if (matches) {
                const prompt = normalizePromptCandidateText(promptTextOf(root));
                if (prompt) {
                    return prompt;
                }
            }

            let nodes;
            try { nodes = root.querySelectorAll(selector); } catch (_) { continue; }
            for (const node of nodes) {
                if (selector === 'p' && node instanceof Element && node.closest('.card-item')) {
                    continue;
                }
                const prompt = normalizePromptCandidateText(promptTextOf(node));
                if (prompt) {
                    return prompt;
                }
            }
        }

        return '';
    }

    function getAdjacentOpeneduContextPrompt(root) {
        const context = getAdjacentOpeneduContextNode(root);
        return context ? normalizePromptCandidateText(promptTextOf(context)) : '';
    }

    function getAdjacentOpeneduContextNode(root) {
        if (!(root instanceof HTMLElement)) {
            return null;
        }

        const currentVert = root.closest('.vert');
        if (!(currentVert instanceof HTMLElement)) {
            return null;
        }

        let previous = currentVert.previousElementSibling;
        for (let i = 0; previous && i < 6; i += 1, previous = previous.previousElementSibling) {
            if (!(previous instanceof HTMLElement) || !previous.matches('.vert')) {
                continue;
            }
            if (previous.querySelector(QUESTION_INPUT_SELECTOR + ', table.drag-table, table.answerPlaceStudent, .dragAnswer[id]')) {
                break;
            }
            if (!previous.querySelector('.xblock-student_view-html, [data-block-type="html"], img, svg, canvas')) {
                continue;
            }

            const prompt = normalizePromptCandidateText(promptTextOf(previous));
            if (prompt) {
                return previous;
            }
        }

        return null;
    }

    function shouldMergeAdjacentOpeneduContext(root, localPrompt) {
        if (!(root instanceof HTMLElement)) {
            return false;
        }
        if (root.querySelector('table.drag-table, table.answerPlaceStudent, .dragAnswer[id]')) {
            return true;
        }
        const text = normalizeText(localPrompt || '');
        return /^укажите\s+порядок\b/.test(text)
            || /^на\s+чертеже\b/.test(text);
    }

    function mergePromptWithAdjacentContext(root, localPrompt) {
        const base = normalizePromptCandidateText(localPrompt);
        if (!base) {
            return '';
        }

        const context = shouldMergeAdjacentOpeneduContext(root, base)
            ? getAdjacentOpeneduContextPrompt(root)
            : '';
        if (!context) {
            return base;
        }

        const baseNorm = normalizeText(base);
        const contextNorm = normalizeText(context);
        if (contextNorm.includes(baseNorm)) {
            return context;
        }
        if (baseNorm.includes(contextNorm)) {
            return base;
        }
        return collapseWhitespace([context, base].join(' '));
    }

    function isGenericInlineAnchorInstructionText(value) {
        if (isGenericQuestionInstructionText(value)) {
            return true;
        }
        const text = normalizeText(String(value || '').replace(/[.!?:;…]+$/g, ''));
        if (!text) return true;
        return /^(?:выберите|отметьте)\s+(?:один\s+или\s+несколько|все\s+(?:правильн[а-яё]+|верн[а-яё]+))\s+(?:вариант(?:а|ов)?(?:\s+ответ(?:а|ов)?)?|ответ(?:а|ов)?)$/i.test(text)
            || /^(?:выберите|отметьте)\s+(?:правильн[а-яё]+|верн[а-яё]+)\s+вариант(?:ы)?(?:\s+ответ(?:а|ов)?)?$/i.test(text);
    }

    function isInlinePromptNoiseText(value) {
        if (isPromptNoiseText(value)) return true;
        const text = normalizeText(String(value || ''));
        if (!text) return true;
        return /(?:вы\s+использовали|использовано)\s+\d+\s+из\s+\d+\s+попыт/i.test(text)
            || /you\s+have\s+used\s+\d+\s+of\s+\d+\s+attempt/i.test(text)
            || /^\d+\s*(?:из|\/)\s*\d+\s*балл/i.test(text);
    }

    function isVisiblePromptAnchorElement(el) {
        if (!isHtmlElement(el) || !el.isConnected) return false;
        const excluded = 'label, button, input, select, textarea, script, style, noscript, template, [hidden], [aria-hidden="true"], .sr, .sr-only, ' + widgetSelectorFor(el) + ', .submission-feedback, .action, .actions, .problem-action-buttons-wrapper, .problem-progress, .problem-results, .attempts, .status, .notification, .feedback';
        if (el.matches(excluded) || el.closest(excluded)) {
            return false;
        }
        if (el.querySelector('input, select, textarea, .choicegroup, fieldset, table.drag-table, table.answerPlaceStudent')) {
            return false;
        }
        try {
            const win = el.ownerDocument?.defaultView;
            if (win && typeof win.getComputedStyle === 'function') {
                const cs = win.getComputedStyle(el);
                if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) {
                    return false;
                }
            }
        } catch (_) {}
        return true;
    }

    function findFirstAnswerBoundaryInBlock(root) {
        if (!(root instanceof HTMLElement)) return null;
        if (root.matches('.choicegroup, fieldset, table.matching-table, table.conf-table, table.drag-table, table.answerPlaceStudent, .multi-inputs-group')) {
            const firstCtrl = root.querySelector('.choicegroup, input:not([type="hidden"]), select, textarea, table');
            return firstCtrl instanceof HTMLElement ? firstCtrl : root;
        }
        const boundary = root.querySelector('.choicegroup, fieldset, table.matching-table, table.conf-table, table.drag-table, table.answerPlaceStudent, .multi-inputs-group, .capa_inputtype, input:not([type="hidden"]), select, textarea');
        return boundary instanceof HTMLElement ? boundary : null;
    }

    function isNodeStrictlyBefore(candidate, boundary) {
        if (!(candidate instanceof Element) || !(boundary instanceof Element)) return true;
        if (candidate === boundary || candidate.contains(boundary) || boundary.contains(candidate)) {
            return false;
        }
        const pos = candidate.compareDocumentPosition(boundary);
        return Boolean(pos & Node.DOCUMENT_POSITION_FOLLOWING);
    }

    function resolveQuestionPromptElement(root, promptText, fallbackRoot) {
        if (!(root instanceof HTMLElement)) return null;
        const targetNorm = normalizeText(String(promptText || ''));
        const firstAnswerBoundary = findFirstAnswerBoundaryInBlock(root);
        const scopes = [];
        const pushScope = (s) => {
            if (s instanceof HTMLElement && !scopes.includes(s)) scopes.push(s);
        };
        pushScope(root);
        const responseWrap = root.closest?.('.wrapper-problem-response');
        pushScope(responseWrap);
        if (fallbackRoot instanceof HTMLElement) pushScope(fallbackRoot);
        const problemWrap = root.closest?.('.problem, .xblock-student_view-problem, [data-problem-id]');
        pushScope(problemWrap);

        const selectors = [
            ...(window.ParamExtOpeneduRules?.get().selectors.extraPromptSelectors || []),
            '.problem-group-label',
            'legend',
            '.problem-header',
            '.problem-title',
            '.question-title',
            'h2, h3, h4',
            '.wrapper-problem-response > p',
            'p',
            'div > span'
        ];

        let firstValid = null;
        let lastPrecedingInOuter = null;
        let bestMatch = null;
        let bestScore = 0;

        for (let scopeIdx = 0; scopeIdx < scopes.length; scopeIdx += 1) {
            const scope = scopes[scopeIdx];
            const isLocalScope = scope === root || (responseWrap && scope === responseWrap);
            for (const selector of selectors) {
                let nodes;
                try { nodes = scope.querySelectorAll(selector); } catch (_) { continue; }
                for (const node of nodes) {
                    if (!(node instanceof HTMLElement)) continue;
                    if (selector === 'p' && node.closest('.card-item')) continue;
                    if (!isVisiblePromptAnchorElement(node)) continue;
                    if (firstAnswerBoundary && !isNodeStrictlyBefore(node, firstAnswerBoundary)) {
                        continue;
                    }
                    const rawText = promptTextOf(node);
                    const cleaned = normalizePromptLikeText(rawText);
                    if (!cleaned || isGenericInlineAnchorInstructionText(cleaned) || isInlinePromptNoiseText(cleaned)) {
                        continue;
                    }
                    if (!firstValid && isLocalScope) {
                        firstValid = node;
                    }
                    if (!targetNorm) {
                        if (isLocalScope) {
                            return node;
                        }
                        // In outer problem wrapper, remember the last valid prompt node strictly before this question's answers
                        // provided no other answer control sits between node and firstAnswerBoundary.
                        const hasInterveningControl = firstAnswerBoundary && Array.from(
                            scope.querySelectorAll('.choicegroup, fieldset, table.matching-table, table.conf-table, table.drag-table, input:not([type="hidden"]), select, textarea')
                        ).some((ctrl) => ctrl !== firstAnswerBoundary && !firstAnswerBoundary.contains(ctrl) && !ctrl.contains(firstAnswerBoundary)
                            && isNodeStrictlyBefore(node, ctrl) && isNodeStrictlyBefore(ctrl, firstAnswerBoundary));
                        if (!hasInterveningControl) {
                            lastPrecedingInOuter = node;
                        }
                        continue;
                    }
                    const nodeNorm = normalizeText(cleaned);
                    let score = 0;
                    if (nodeNorm === targetNorm) {
                        score = 100 - scopeIdx * 5;
                    } else if (targetNorm.length >= 10 && nodeNorm.includes(targetNorm)) {
                        score = 80 - scopeIdx * 5;
                    } else if (nodeNorm.length >= 10 && targetNorm.includes(nodeNorm)) {
                        score = 70 - scopeIdx * 5;
                    } else if (targetNorm.length >= 16 && nodeNorm.length >= 16 && targetNorm.slice(0, 24) === nodeNorm.slice(0, 24)) {
                        score = 60 - scopeIdx * 5;
                    }
                    if (score > bestScore) {
                        bestScore = score;
                        bestMatch = node;
                    }
                }
            }
            if (bestScore >= 95) break;
        }
        return bestMatch || firstValid || (!targetNorm ? lastPrecedingInOuter : null) || null;
    }

    function liftOutOfInteractiveInlineAncestor(targetEl) {
        let el = targetEl;
        while (el instanceof HTMLElement && el.matches('label, button')) {
            el = el.parentElement;
        }
        return el instanceof HTMLElement ? el : null;
    }

    function resolveInlineTriggerPlacement(question, block) {
        if (!(block instanceof HTMLElement) || !block.isConnected) return null;
        let promptEl = question?.promptElement;
        if (!(promptEl instanceof HTMLElement) || !promptEl.isConnected || !isVisiblePromptAnchorElement(promptEl)) {
            promptEl = resolveQuestionPromptElement(block, question?.prompt || '', question?.visualRoot || block);
            if (question && promptEl) {
                question.promptElement = promptEl;
            }
        }
        if (promptEl instanceof HTMLElement && promptEl.isConnected) {
            return { anchorEl: promptEl, placement: 'append', referenceNode: null };
        }
        if (block.matches('.choicegroup, fieldset, table, .multi-inputs-group') && block.parentElement) {
            const safeParent = liftOutOfInteractiveInlineAncestor(block.parentElement);
            if (safeParent && safeParent.contains(block)) {
                const ref = safeParent === block.parentElement ? block : null;
                return ref
                    ? { anchorEl: safeParent, placement: 'before', referenceNode: ref }
                    : { anchorEl: safeParent, placement: 'prepend', referenceNode: null };
            }
        }
        const firstGroup = block.querySelector('.choicegroup, fieldset, table, .wrapper-problem-response, .multi-inputs-group');
        if (firstGroup instanceof HTMLElement && firstGroup.parentElement && firstGroup !== block) {
            const safeParent = liftOutOfInteractiveInlineAncestor(firstGroup.parentElement);
            if (safeParent && safeParent.contains(firstGroup)) {
                const ref = safeParent === firstGroup.parentElement ? firstGroup : null;
                return ref
                    ? { anchorEl: safeParent, placement: 'before', referenceNode: ref }
                    : { anchorEl: safeParent, placement: 'prepend', referenceNode: null };
            }
        }
        const safeBlock = liftOutOfInteractiveInlineAncestor(block) || block;
        return { anchorEl: safeBlock, placement: 'prepend', referenceNode: null };
    }

    function getQuestionPrompt(root) {
        const localPrompt = getFirstPromptCandidate(root, [
            ...(window.ParamExtOpeneduRules?.get().selectors.extraPromptSelectors || []),
            '.problem-group-label',
            'legend',
            '.problem-header',
            '.problem-title',
            '.question-title',
            'h2, h3, h4',
            '.wrapper-problem-response > p',
            'p'
        ]);
        if (localPrompt) {
            return mergePromptWithAdjacentContext(root, localPrompt);
        }

        // CAPA can place the actual instruction immediately before a fieldset,
        // outside the root selected for its radio buttons. Prefer that response
        // paragraph over the outer LMS title (for example, "Шаг 5").
        const response = root.closest('.wrapper-problem-response');
        if (response && response !== root) {
            const responsePrompt = getFirstPromptCandidate(response, [':scope > .problem-group-label', ':scope > legend', ':scope > p']);
            if (responsePrompt) return mergePromptWithAdjacentContext(root, responsePrompt);
        }

        const problemContainer = root.closest('.xblock-student_view-problem, [data-problem-id], .problems-wrapper, .vert');
        if (problemContainer instanceof HTMLElement && problemContainer !== root) {
            const containerPrompt = getFirstPromptCandidate(problemContainer, [
                '.problem-group-label',
                'legend',
                '.problem-header',
                '.problem-title',
                '.question-title',
                'h2, h3, h4'
            ]);
            return mergePromptWithAdjacentContext(root, containerPrompt);
        }

        return '';
    }

    function normalizePromptLikeText(value) {
        let text = sanitizeQuestionPromptText(value);
        if (!text) {
            return '';
        }

        text = text
            .replace(/\b(верно|неверно|правильно|неправильно|correct|incorrect|true|false)\s*:\s*/ig, '')
            .replace(/\s*\b(верно|неверно|правильно|неправильно|correct|incorrect|true|false)\b\s*$/ig, '')
            .replace(/\s+/g, ' ')
            .trim();

        return text;
    }

    function normalizePromptCandidateText(value) {
        const text = normalizePromptLikeText(value);
        if (!text || isGenericQuestionInstructionText(text) || isPromptNoiseText(text)) {
            return '';
        }
        return text;
    }

    function normalizeQuestionOptionText(value) {
        return normalizePromptLikeText(value);
    }

    function isSelectPlaceholderOption(option) {
        if (!(option instanceof HTMLOptionElement)) {
            return false;
        }

        const value = normalizeText(option.value || '');
        const text = normalizeText(textOf(option) || option.label || '');
        if ((window.ParamExtOpeneduRules?.get().placeholderOptionPatterns || []).some(pattern => new RegExp(pattern, 'i').test(text))) return true;
        if (option.disabled) {
            return true;
        }
        if (!text && !value) {
            return true;
        }
        if ((value === '' || /dummy|placeholder|default/.test(value)) && /(выберите|choose|select)/.test(text)) {
            return true;
        }

        return false;
    }

    function getSelectOptionAnswerText(option) {
        if (!(option instanceof HTMLOptionElement)) {
            return '';
        }

        const rawText = collapseWhitespace(textOf(option) || option.label || '');
        const fallback = collapseWhitespace(option.value || '');
        const baseText = rawText || fallback;
        return normalizeQuestionOptionText(baseText);
    }

    function textOfTableCell(cell) {
        if (!(cell instanceof Element)) {
            return '';
        }

        const clone = cell.cloneNode(true);
        if (typeof openeduShared.replaceMathNodesWithText === 'function') {
            openeduShared.replaceMathNodesWithText(clone);
        }
        clone.querySelectorAll(
            PARAMEXT_WIDGET_SELECTOR
            + ', script, style, noscript, template, link, meta'
            + ', input, select, option, button'
            + ', .status, .status-icon, .indicator-container, .sr'
        ).forEach((node) => node.remove());
        return normalizeQuestionOptionText(clone.textContent || '');
    }

    function getTableCellIndex(cell) {
        if (!(cell instanceof HTMLTableCellElement)) {
            return -1;
        }
        const row = cell.parentElement;
        if (!(row instanceof HTMLTableRowElement)) {
            return -1;
        }
        return Array.from(row.cells || []).indexOf(cell);
    }

    function getTableColumnHeaderText(table, row, cellIndex) {
        if (!(table instanceof HTMLTableElement) || !(row instanceof HTMLTableRowElement) || cellIndex < 0) {
            return '';
        }

        const rows = Array.from(table.rows || []);
        const rowIndex = rows.indexOf(row);
        for (let ridx = Math.max(0, rowIndex - 1); ridx >= 0; ridx -= 1) {
            const candidate = rows[ridx]?.cells?.[cellIndex];
            if (!(candidate instanceof HTMLTableCellElement)) {
                continue;
            }
            if (candidate.tagName.toLowerCase() !== 'th' && !candidate.getAttribute('scope')) {
                continue;
            }
            const text = textOfTableCell(candidate);
            if (text) {
                return text;
            }
        }

        const firstRow = rows[0];
        const firstCell = firstRow?.cells?.[cellIndex];
        return firstCell instanceof HTMLTableCellElement && firstCell !== row.cells[cellIndex]
            ? textOfTableCell(firstCell)
            : '';
    }

    function getTableRowHeaderText(row, cellIndex) {
        if (!(row instanceof HTMLTableRowElement)) {
            return '';
        }

        for (let idx = Math.min(cellIndex - 1, row.cells.length - 1); idx >= 0; idx -= 1) {
            const cell = row.cells[idx];
            if (!(cell instanceof HTMLTableCellElement)) {
                continue;
            }
            const text = textOfTableCell(cell);
            if (text) {
                return text;
            }
        }

        return '';
    }

    function isDefaultUnsetInputValue(input, value) {
        if (!(input instanceof HTMLInputElement)) {
            return false;
        }
        const type = String(input.type || '').toLowerCase();
        if (type !== 'checkbox' && type !== 'radio') {
            return false;
        }
        return !input.hasAttribute('value') && normalizeText(value) === 'on';
    }

    function getCardItemOptionText(cardItem, label, input, mediaDescriptors) {
        if (!(cardItem instanceof HTMLElement)) {
            return '';
        }
        if (cardItem.querySelectorAll('input[type="checkbox"], input[type="radio"]').length !== 1) {
            return '';
        }
        const clone = cardItem.cloneNode(true);
        if (clone instanceof HTMLElement) {
            clone.querySelectorAll(
                PARAMEXT_WIDGET_SELECTOR
                + ', script, style, noscript, template, link, meta'
                + ', input, select, option, button'
                + ', .status, .status-icon, .indicator-container, .sr'
            ).forEach((node) => node.remove());
            const cardText = normalizeQuestionOptionText(textOf(clone));
            if (cardText) {
                return cardText;
            }
        }
        const descriptors = Array.isArray(mediaDescriptors) && mediaDescriptors.length > 0
            ? mediaDescriptors
            : collectOptionMediaDescriptors(cardItem);
        const derived = typeof openeduShared.deriveOptionAnswerText === 'function'
            ? openeduShared.deriveOptionAnswerText({
                text: '',
                ariaLabel: collapseWhitespace(label?.getAttribute?.('aria-label') || cardItem.getAttribute('aria-label') || ''),
                title: collapseWhitespace(label?.getAttribute?.('title') || cardItem.getAttribute('title') || ''),
                inputValue: input instanceof HTMLInputElement && input.hasAttribute('value') ? collapseWhitespace(input.value || '') : '',
                mediaDescriptors: descriptors
            })
            : '';
        return derived;
    }

    function getTableControlAnswerText(root, control, fallbackIndex) {
        const doc = root?.ownerDocument || document;
        const inputId = control instanceof Element ? String(control.id || '').trim() : '';
        const label = inputId ? doc.querySelector('label[for="' + escapeSelector(inputId) + '"]') : control.closest('label');
        if (label instanceof HTMLElement) {
            const labelText = getOptionAnswerText(label, control, collectOptionMediaDescriptors(label));
            if (labelText && !isDefaultUnsetInputValue(control, labelText)) {
                return labelText;
            }
        }

        const cell = control.closest('td, th');
        const row = control.closest('tr');
        const table = control.closest('table');
        const cellText = textOfTableCell(cell);
        if (cellText) {
            return cellText;
        }

        const cellIndex = getTableCellIndex(cell);
        const rowText = getTableRowHeaderText(row, cellIndex);
        const colText = getTableColumnHeaderText(table, row, cellIndex);
        const joined = [rowText, colText].filter(Boolean).join(' / ');
        if (joined) {
            return joined;
        }

        if (control instanceof HTMLInputElement) {
            const explicitVal = control.hasAttribute('value') ? control.value : '';
            return collapseWhitespace(explicitVal || control.name || control.id || ('option-' + String(fallbackIndex + 1)));
        }

        if (control instanceof HTMLSelectElement) {
            return collapseWhitespace(control.name || control.id || ('select-' + String(fallbackIndex + 1)));
        }

        return '';
    }

    function buildTabularInputOptions(root, usedKeys, capturedInputs) {
        if (!(root instanceof HTMLElement)) {
            return [];
        }
        if (getMatchingTableData(root)) {
            return [];
        }
        if (!root.matches('table') && !root.querySelector('table')) {
            return [];
        }

        const options = [];
        const localUsedKeys = usedKeys instanceof Set ? usedKeys : new Set();
        const controls = root.querySelectorAll('table input[type="radio"], table input[type="checkbox"]');
        controls.forEach((input, idx) => {
            if (!(input instanceof HTMLInputElement)) {
                return;
            }

            const answerText = getTableControlAnswerText(root, input, idx);
            if (!answerText) {
                return;
            }

            const inputId = input.id || '';
            const inputName = String(input.name || '').trim();
            const inputPath = buildElementPath(root, input);
            const groupKey = inputName
                ? ('table:' + inputName)
                : ('table:' + buildElementPath(root, input.closest('table') || root));
            const dedupeKey = groupKey + '|' + (inputId || inputPath || answerText);
            if (localUsedKeys.has(dedupeKey)) {
                return;
            }
            localUsedKeys.add(dedupeKey);
            if (capturedInputs instanceof WeakSet) {
                capturedInputs.add(input);
            }

            const label = inputId
                ? (input.ownerDocument || document).querySelector('label[for="' + escapeSelector(inputId) + '"]')
                : input.closest('label');
            const markedState = getOptionMarkedState(label, input);

            options.push({
                answerKey: buildAnswerKey(answerText, input, idx),
                answerText,
                selected: Boolean(input.checked),
                correct: markedState === true,
                incorrect: markedState === false,
                answerAliases: [input.hasAttribute('value') ? (input.value || '') : ''].filter(Boolean),
                inputId,
                inputName,
                groupKey,
                groupPath: '',
                inputPath,
                inputType: input.type === 'checkbox' ? 'checkbox' : 'radio'
            });
        });

        return options;
    }

    function getMarkerText(label, input) {
        const pieces = [
            String(label?.className || ''),
            String(input?.className || ''),
            String(label?.getAttribute?.('aria-label') || ''),
            String(input?.getAttribute?.('aria-label') || ''),
            String(label?.getAttribute?.('data-correct') || ''),
            String(input?.getAttribute?.('data-correct') || ''),
            String(label?.getAttribute?.('data-state') || ''),
            String(input?.getAttribute?.('data-state') || '')
        ];

        const host = label?.closest?.('li, .answer, .option, .response, .correct, .incorrect')
            || input?.closest?.('li, .answer, .option, .response, .correct, .incorrect');
        if (host) {
            pieces.push(String(host.className || ''));
            pieces.push(String(host.getAttribute('aria-label') || ''));
            pieces.push(String(host.getAttribute('title') || ''));
            pieces.push(String(host.getAttribute('data-tooltip') || ''));
            pieces.push(String(host.getAttribute('data-state') || ''));
            pieces.push(String(host.getAttribute('data-correct') || ''));
        }

        return pieces.join(' ').toLowerCase();
    }

    function getOwnMarkerText(node, includeText) {
        if (!(node instanceof Element)) {
            return '';
        }

        const pieces = [
            node.getAttribute('class') || '',
            node.getAttribute('aria-label') || '',
            node.getAttribute('title') || '',
            node.getAttribute('data-tooltip') || '',
            node.getAttribute('data-icon') || '',
            node.getAttribute('data-state') || '',
            node.getAttribute('data-correct') || ''
        ];

        if (includeText) {
            pieces.push(textOf(node));
        }

        return pieces.join(' ').toLowerCase();
    }

    function markerStateFromText(value, includeIconMarkers) {
        const text = String(value || '').toLowerCase();
        if (!text) {
            return null;
        }

        if (NEGATIVE_MARK_RE.test(text) || (includeIconMarkers && NEGATIVE_ICON_MARK_RE.test(text))) {
            return false;
        }
        if (POSITIVE_MARK_RE.test(text) || (includeIconMarkers && POSITIVE_ICON_MARK_RE.test(text))) {
            return true;
        }

        return null;
    }

    function markerStateFromNode(node, includeDescendants) {
        if (!(node instanceof Element)) {
            return null;
        }

        const ownState = markerStateFromText(getOwnMarkerText(node, true), true);
        if (ownState !== null) {
            return ownState;
        }

        if (!includeDescendants) {
            return null;
        }

        const markers = node.querySelectorAll(STATUS_MARKER_SELECTOR);
        for (const marker of markers) {
            const markerState = markerStateFromText(getOwnMarkerText(marker, true), true);
            if (markerState !== null) {
                return markerState;
            }
        }

        return null;
    }

    function getExplicitStatusNode(label, input) {
        const statusRef = String(label?.getAttribute?.('aria-describedby') || input?.getAttribute?.('aria-describedby') || '').trim();
        if (!statusRef) {
            return null;
        }

        const ownerDocument = input?.ownerDocument || label?.ownerDocument || document;
        return ownerDocument.getElementById(statusRef);
    }

    function findNearbyStatusMarker(label, input) {
        const explicitStatus = getExplicitStatusNode(label, input);
        if (explicitStatus) {
            return explicitStatus;
        }

        const start = input instanceof Element ? input : (label instanceof Element ? label : null);
        const ownerDocument = start?.ownerDocument || label?.ownerDocument || document;
        let current = start?.parentElement || null;

        while (current && current !== ownerDocument.documentElement) {
            const state = markerStateFromText(getOwnMarkerText(current, false), false);
            if (state !== null) {
                return current;
            }

            const marker = current.querySelector(STATUS_MARKER_SELECTOR);
            if (marker instanceof Element) {
                return marker;
            }

            if ((current.matches(QUESTION_ROOT_SELECTOR) || runtimeMatches(current, 'extraQuestionRoots'))) {
                break;
            }

            current = current.parentElement;
        }

        return null;
    }

    function isOptionMarkedCorrect(label, input) {
        return getOptionMarkedState(label, input) === true;
    }

    function isOptionMarkedIncorrect(label, input) {
        return getOptionMarkedState(label, input) === false;
    }

    function getOptionMarkedState(label, input) {
        const markerText = getMarkerText(label, input);

        // Check negative markers first — choicegroup_incorrect on labels, or
        // standalone "incorrect"/"wrong" etc. in class names / attributes.
        const directMarkerState = markerStateFromText(markerText, false);
        if (directMarkerState === false) {
            return false;
        }

        // Check explicit aria-describedby first, then nearby status/icon nodes.
        // In edX/OpenEdu choice labels can share a single status span, while
        // text inputs may only have a sibling icon/check container.
        const statusNode = findNearbyStatusMarker(label, input);
        if (statusNode) {
            const statusState = markerStateFromNode(statusNode, true);
            if (statusState === false) {
                if (input instanceof HTMLInputElement && input.type !== 'text' && !input.checked) {
                    return null;
                }
                return false;
            }
            if (statusState === true) {
                // For shared status: only the selected option counts as correct.
                if (input instanceof HTMLInputElement && input.type !== 'text' && !input.checked) {
                    return null;
                }
                return true;
            }
        }

        // Check explicit data-correct attributes.
        const explicit = normalizeText(
            String(label?.getAttribute?.('data-correct') || '') + ' ' +
            String(input?.getAttribute?.('data-correct') || '')
        );
        if (explicit.includes('false') || explicit.includes('0') || explicit.includes('no')) {
            return false;
        }
        if (explicit.includes('true') || explicit.includes('1') || explicit.includes('yes')) {
            return true;
        }

        // Final fallback: check positive markers in class names / attributes
        // (e.g. choicegroup_correct on the label itself).
        if (directMarkerState === true) {
            return true;
        }

        return null;
    }

    function buildAnswerKey(answerText, input, fallbackIndex) {
        const controlName = input instanceof HTMLInputElement ? input.name || '' : '';
        const controlValue = input instanceof HTMLInputElement ? input.value || '' : '';
        const controlId = input instanceof HTMLInputElement ? input.id || '' : '';
        return hash(controlName + '|' + controlValue + '|' + controlId + '|' + answerText + '|' + String(fallbackIndex));
    }

    function buildSelectAnswerKey(answerText, select, optionValue, fallbackIndex) {
        const controlName = select instanceof HTMLSelectElement ? select.name || '' : '';
        const controlValue = collapseWhitespace(optionValue || '');
        const controlId = select instanceof HTMLSelectElement ? select.id || '' : '';
        return hash(controlName + '|' + controlValue + '|' + controlId + '|' + answerText + '|' + String(fallbackIndex));
    }

    function buildElementPath(root, element) {
        if (!(root instanceof Element) || !(element instanceof Element)) {
            return '';
        }

        const parts = [];
        let current = element;
        while (current && current !== root) {
            const parent = current.parentElement;
            if (!parent) {
                break;
            }
            const index = Array.prototype.indexOf.call(parent.children, current);
            parts.push(String(index));
            current = parent;
        }

        return current === root ? parts.reverse().join('.') : '';
    }

    function getElementByPath(root, path) {
        if (!(root instanceof Element) || !path) {
            return root instanceof HTMLElement ? root : null;
        }

        let current = root;
        const parts = String(path).split('.');
        for (let i = 0; i < parts.length; i += 1) {
            const idx = Number(parts[i]);
            if (!Number.isInteger(idx) || idx < 0 || idx >= current.children.length) {
                return null;
            }
            current = current.children[idx];
        }

        return current instanceof HTMLElement ? current : null;
    }

    function isTopQuestionWrapper(node) {
        if (!(node instanceof Element)) {
            return false;
        }
        return node.matches(QUESTION_ROOT_SELECTOR) || runtimeMatches(node, 'extraQuestionRoots');
    }

    function getInputGroupContainer(root, input) {
        if (!(root instanceof HTMLElement) || !(input instanceof Element)) {
            return root;
        }

        let current = input.parentElement;
        while (current && current !== root) {
            if (
                !isTopQuestionWrapper(current)
                && current.matches(QUESTION_GROUP_SELECTOR)
            ) {
                return current;
            }
            current = current.parentElement;
        }

        return root;
    }

    function getMultiInputGroupContainer(root, input) {
        if (!(root instanceof HTMLElement) || !(input instanceof Element)) {
            return null;
        }

        const group = input.closest(MULTI_INPUT_GROUP_SELECTOR);
        if (!(group instanceof HTMLElement) || !root.contains(group)) {
            return null;
        }

        return group.querySelectorAll('select, input[type="text"], input[type="number"], textarea').length > 1 ? group : null;
    }

    function getMultiInputPrompt(root) {
        if (!(root instanceof HTMLElement) || !root.matches(MULTI_INPUT_GROUP_SELECTOR)) {
            return '';
        }

        const clone = root.cloneNode(true);
        if (!(clone instanceof HTMLElement)) {
            return '';
        }

        clone.querySelectorAll('select, input[type="text"], input[type="number"], textarea').forEach((node) => {
            node.replaceWith((clone.ownerDocument || document).createTextNode(' ____ '));
        });
        clone.querySelectorAll('.indicator-container, .status, .status-icon, .answer, .message').forEach((node) => {
            node.remove();
        });

        return normalizePromptCandidateText(promptTextOf(clone))
            || normalizePromptLikeText(promptTextOf(clone));
    }

    function findPromptBeforeNode(root, node) {
        if (!(root instanceof HTMLElement) || !(node instanceof Element)) {
            return '';
        }

        const pendingMediaTokens = [];
        const seenMediaTokens = new Set();

        function rememberMediaTokens(candidate) {
            if (!(candidate instanceof Element)) {
                return;
            }
            const candidateText = collapseWhitespace(textOf(candidate));
            if (candidateText) {
                return;
            }
            collectPromptMediaTokens(candidate).forEach((token) => {
                if (!seenMediaTokens.has(token)) {
                    seenMediaTokens.add(token);
                    pendingMediaTokens.push(token);
                }
            });
        }

        function withPendingMedia(prompt) {
            const base = normalizePromptCandidateText(prompt);
            if (!base) {
                return '';
            }
            if (pendingMediaTokens.length === 0) {
                return base;
            }
            return collapseWhitespace([base, ...pendingMediaTokens].join(' '));
        }

        let cursor = node;
        while (cursor && cursor !== root) {
            let previous = cursor.previousElementSibling;
            while (previous) {
                if (previous.matches(QUESTION_INPUT_SELECTOR) || Boolean(previous.querySelector(QUESTION_INPUT_SELECTOR))) {
                    break;
                }
                const direct = withPendingMedia(cleanBoundedContextNodeText(previous));
                if (direct && direct.length >= 8) {
                    return direct;
                }

                const nestedPromptNode = previous.querySelector('h1, h2, h3, h4, legend, .problem-title, .question-title, .problem-header, p');
                const nested = nestedPromptNode && !nestedPromptNode.closest('.solution, .solution-span, p.answer, .answer, .status, .error_message, .capa_inputtype, .wrapper-problem-response')
                    ? withPendingMedia(cleanBoundedContextNodeText(nestedPromptNode))
                    : '';
                if (nested && nested.length >= 8) {
                    return nested;
                }

                rememberMediaTokens(previous);
                previous = previous.previousElementSibling;
            }
            cursor = cursor.parentElement;
        }

        return '';
    }

    function resolveGroupRootByInput(root, inputPath, inputName, expectedCount) {
        if (!(root instanceof HTMLElement)) {
            return root;
        }

        const input = getElementByPath(root, inputPath);
        if (!(input instanceof HTMLInputElement) && !(input instanceof HTMLSelectElement)) {
            return root;
        }

        let bestMatch = null;
        let current = input.parentElement;
        while (current && current !== root) {
            const allInputs = current.querySelectorAll(QUESTION_INPUT_SELECTOR).length;
            if (allInputs < expectedCount) {
                current = current.parentElement;
                continue;
            }
            if (allInputs > expectedCount) {
                break;
            }

            const isStatusOnly = current.matches(STATUS_ONLY_WRAPPER_SELECTOR);
            if (inputName) {
                const scopedSameName = current.querySelectorAll(
                    'input[name="' + escapeSelector(inputName) + '"]'
                    + ', select[name="' + escapeSelector(inputName) + '"]'
                ).length;
                if (scopedSameName === expectedCount) {
                    if (!isStatusOnly || !bestMatch) {
                        bestMatch = current;
                    }
                    current = current.parentElement;
                    continue;
                }
            }

            if (allInputs === expectedCount) {
                if (!isStatusOnly || !bestMatch) {
                    bestMatch = current;
                }
            }

            current = current.parentElement;
        }

        return bestMatch || root;
    }

    function hasInterveningPromptInCheckboxHost(host) {
        if (!(host instanceof HTMLElement)) {
            return false;
        }
        const children = Array.from(host.children || []);
        let seenCheckbox = false;
        let seenPromptAfterCheckbox = false;
        for (const child of children) {
            if (!(child instanceof Element)) {
                continue;
            }
            const hasCheckbox = child.matches('input[type="checkbox"]') || Boolean(child.querySelector('input[type="checkbox"]'));
            if (hasCheckbox) {
                if (seenPromptAfterCheckbox) {
                    return true;
                }
                seenCheckbox = true;
                continue;
            }
            if (seenCheckbox && child.matches('p, h1, h2, h3, h4, legend, .problem-group-label, .problem-header')) {
                const txt = normalizePromptCandidateText(promptTextOf(child));
                if (txt) {
                    seenPromptAfterCheckbox = true;
                }
            }
        }
        return false;
    }

    function resolveNamelessCheckboxGroup(root, input, groupPath) {
        if (!(input instanceof HTMLInputElement) || input.type !== 'checkbox') {
            return { groupPath, groupKey: '' };
        }
        const inputName = String(input.name || '').trim();
        if (inputName || groupPath) {
            return { groupPath, groupKey: '' };
        }
        const cardItem = input.closest('.card-item');
        if (cardItem instanceof HTMLElement && cardItem.parentElement instanceof HTMLElement && root.contains(cardItem.parentElement)) {
            const cardHost = cardItem.parentElement;
            const siblingCardCheckboxes = Array.from(cardHost.querySelectorAll('.card-item input[type="checkbox"]'))
                .filter((cb) => !String(cb.name || '').trim());
            if (siblingCardCheckboxes.length >= 2) {
                const hostPath = cardHost !== root ? buildElementPath(root, cardHost) : '';
                return { groupPath: hostPath, groupKey: 'cb:' + (hostPath || 'root') };
            }
        }
        const fieldsetHost = input.closest('fieldset');
        if (
            fieldsetHost instanceof HTMLElement
            && root.contains(fieldsetHost)
            && Boolean(fieldsetHost.closest('.rsv1-field, .rsw-field, .rsv1-stage, .rsw-stage, .rsv1-problem, .rsw-problem'))
        ) {
            const siblingFieldsetCheckboxes = Array.from(fieldsetHost.querySelectorAll('input[type="checkbox"]'))
                .filter((cb) => !String(cb.name || '').trim());
            if (siblingFieldsetCheckboxes.length >= 2) {
                const hostPath = fieldsetHost !== root ? buildElementPath(root, fieldsetHost) : '';
                return { groupPath: hostPath, groupKey: 'cb:' + (hostPath || 'fieldset') };
            }
        }
        if (!input.closest('fieldset, .choicegroup, table')) {
            let current = input.parentElement;
            while (current instanceof HTMLElement && current !== root) {
                if (current.matches(PROBLEM_BOUNDARY_SELECTOR)) {
                    break;
                }
                if (current.matches('div, ul, ol, .wrapper-problem-response')) {
                    const hasOtherControlTypes = Boolean(current.querySelector('input[type="radio"], input[type="text"], input[type="number"], textarea, select'));
                    if (hasOtherControlTypes) {
                        break;
                    }
                    const hostNamelessCheckboxes = Array.from(current.querySelectorAll('input[type="checkbox"]'))
                        .filter((cb) => !String(cb.name || '').trim() && !cb.closest('fieldset, .choicegroup, table'));
                    if (hostNamelessCheckboxes.length >= 2) {
                        if (hasInterveningPromptInCheckboxHost(current)) {
                            break;
                        }
                        const hostPath = buildElementPath(root, current);
                        if (hostPath) {
                            return { groupPath: hostPath, groupKey: 'cb:' + hostPath };
                        }
                        break;
                    }
                }
                current = current.parentElement;
            }
        }
        return { groupPath, groupKey: '' };
    }

    function getAnswerOptions(root) {
        if (isLoadingAdvApp(root) || hasUnmountedKnownAdvAppSpinner(root)) {
            return [];
        }
        const options = [];
        const matchingOptions = buildMatchingTableOptions(root);
        if (matchingOptions.length > 0) {
            return matchingOptions;
        }

        const dragMatchingOptions = buildDragMatchingTableOptions(root);
        if (dragMatchingOptions.length > 0) {
            return dragMatchingOptions;
        }

        const videoErrorsOptions = buildVideoErrorsAppOptions(root);
        if (videoErrorsOptions.length > 0) {
            return videoErrorsOptions;
        }

        const usedKeys = new Set();
        const capturedInputs = new WeakSet();

        const selects = root.querySelectorAll('select');
        selects.forEach((select, sidx) => {
            if (!(select instanceof HTMLSelectElement)) {
                return;
            }

            const inputId = select.id || '';
            const inputName = String(select.name || '').trim();
            const multiInputGroup = getMultiInputGroupContainer(root, select);
            const groupContainer = multiInputGroup || getInputGroupContainer(root, select);
            const groupPath = groupContainer && groupContainer !== root ? buildElementPath(root, groupContainer) : '';
            const groupKey = groupPath
                ? ((multiInputGroup ? 'multi-select:' : 'c:') + groupPath)
                : (inputName ? ('s:' + inputName) : ('s:' + String(sidx)));
            const inputPath = buildElementPath(root, select);

            const statusRef = String(select.getAttribute('aria-describedby') || '').trim();
            const statusNode = statusRef
                ? (select.ownerDocument || document).getElementById(statusRef)
                : null;
            const selectStatus = statusNode instanceof Element
                ? markerStateFromNode(statusNode, true)
                : null;

            Array.from(select.options || []).forEach((optionNode, oidx) => {
                if (!(optionNode instanceof HTMLOptionElement)) {
                    return;
                }
                if (isSelectPlaceholderOption(optionNode)) {
                    return;
                }

                const answerText = getSelectOptionAnswerText(optionNode);
                if (!answerText) {
                    return;
                }

                const optionValue = collapseWhitespace(optionNode.value || '');
                const dedupeKey = groupKey + '|'
                    + (multiInputGroup ? (inputPath + '|') : '')
                    + (optionValue || answerText);
                if (usedKeys.has(dedupeKey)) {
                    return;
                }
                usedKeys.add(dedupeKey);

                const answerAliases = [];
                const aliasSeen = new Set();
                const normalizedAnswerText = normalizeText(answerText);
                if (normalizedAnswerText) {
                    aliasSeen.add(normalizedAnswerText);
                }
                addOptionAlias(answerAliases, aliasSeen, optionNode.label || '');
                addOptionAlias(answerAliases, aliasSeen, optionNode.value || '');
                addOptionAlias(answerAliases, aliasSeen, optionNode.getAttribute('aria-label') || '');
                addOptionAlias(answerAliases, aliasSeen, optionNode.getAttribute('title') || '');

                const markedState = optionNode.selected ? selectStatus : null;

                options.push({
                    answerKey: buildSelectAnswerKey(answerText, select, optionValue, oidx),
                    answerText,
                    selected: Boolean(optionNode.selected),
                    correct: markedState === true,
                    incorrect: markedState === false,
                    answerAliases,
                    inputId,
                    inputName,
                    inputValue: optionValue,
                    groupKey,
                    groupPath,
                    inputPath,
                    inputType: 'select'
                });
            });
        });

        buildTabularInputOptions(root, usedKeys, capturedInputs).forEach((option) => {
            options.push(option);
        });

        const labels = root.querySelectorAll(OPTION_LABEL_SELECTOR);

        const labelOptionsStartIndex = options.length;
        labels.forEach((label, idx) => {
            const labelForId = label.getAttribute('for') || '';
            let input = labelForId
                ? root.querySelector('#' + escapeSelector(labelForId))
                : label.querySelector('input[type="radio"], input[type="checkbox"]');

            const cardItem = label.closest('.card-item');
            if (!input && cardItem instanceof HTMLElement) {
                const cardInputs = cardItem.querySelectorAll('input[type="radio"], input[type="checkbox"]');
                if (cardInputs.length === 1) {
                    input = cardInputs[0];
                }
            }

            if (input instanceof HTMLSelectElement) {
                return;
            }

            // Skip labels wrapping a <select> or text/number/textarea control (e.g. .rsv1-label).
            if (!input && label.querySelector('select, input[type="text"], input[type="number"], textarea')) {
                return;
            }

            // Skip labels paired with text/number inputs — handled separately below.
            if (input instanceof HTMLInputElement && (input.type === 'text' || input.type === 'number')) {
                return;
            }

            // Skip inputs already captured (e.g. by buildTabularInputOptions).
            if (input instanceof HTMLInputElement && capturedInputs.has(input)) {
                return;
            }

            const inputId = input instanceof HTMLInputElement ? (input.id || labelForId) : labelForId;
            const groupContainer = getInputGroupContainer(root, input);
            let groupPath = groupContainer && groupContainer !== root ? buildElementPath(root, groupContainer) : '';
            const inputName = input instanceof HTMLInputElement ? String(input.name || '').trim() : '';
            const inputPath = input instanceof HTMLInputElement ? buildElementPath(root, input) : '';
            const namelessGroup = resolveNamelessCheckboxGroup(root, input, groupPath);
            groupPath = namelessGroup.groupPath;
            const groupKey = namelessGroup.groupKey
                || (groupPath
                    ? ('c:' + groupPath)
                    : (inputName ? ('n:' + inputName) : ('i:' + String(idx))));

            const effectiveCardItem = (input instanceof Element ? input.closest('.card-item') : null)
                || (cardItem instanceof HTMLElement ? cardItem : null);
            const mediaDescriptors = collectOptionMediaDescriptors(effectiveCardItem || label);
            let answerText = effectiveCardItem instanceof HTMLElement
                ? getCardItemOptionText(effectiveCardItem, label, input, mediaDescriptors)
                : '';
            if (!answerText) {
                answerText = getOptionAnswerText(label, input, mediaDescriptors);
            }
            if (!answerText) {
                return;
            }
            // Standalone instruction/prompt labels without a paired choice input
            // (e.g. <td><label>...</label></td> beside formulaequationinput or
            // option-input select) are never answer choices.
            if (!input) {
                if (isGenericQuestionInstructionText(answerText)) {
                    return;
                }
                const hasChoiceInputsInRoot = Boolean(root.querySelector('input[type="radio"], input[type="checkbox"]'));
                if (!hasChoiceInputsInRoot && root.querySelector('input[type="text"], input[type="number"], textarea, select')) {
                    return;
                }
                const labelRow = label.closest('tr');
                if (
                    labelRow instanceof HTMLElement
                    && labelRow.querySelector('input[type="text"], input[type="number"], textarea, select')
                    && !labelRow.querySelector('input[type="radio"], input[type="checkbox"]')
                ) {
                    return;
                }
            }
            const answerAliases = getOptionAnswerAliases(label, input, mediaDescriptors, answerText);

            const dedupeKey = groupKey + '|' + (inputId || inputPath || answerText);
            if (usedKeys.has(dedupeKey)) {
                return;
            }
            usedKeys.add(dedupeKey);
            if (input instanceof HTMLInputElement) {
                capturedInputs.add(input);
            }
            const markedState = getOptionMarkedState(label, input);

            options.push({
                answerKey: buildAnswerKey(answerText, input, idx),
                answerText,
                selected: Boolean(input && input.checked),
                correct: markedState === true,
                incorrect: markedState === false,
                answerAliases,
                inputId,
                inputName,
                groupKey,
                groupPath,
                inputPath,
                inputType: input instanceof HTMLInputElement ? (input.type || 'radio') : 'label',
                _mediaDescriptors: mediaDescriptors,
                _optionIndex: idx,
                _inputNode: input instanceof HTMLInputElement ? input : null
            });
        });

        // Capture any unlabelled .card-item checkboxes not paired with a <label>.
        root.querySelectorAll('.card-item input[type="checkbox"], .card-item input[type="radio"]').forEach((input, cidx) => {
            if (!(input instanceof HTMLInputElement) || capturedInputs.has(input)) {
                return;
            }
            const cardItem = input.closest('.card-item');
            if (!(cardItem instanceof HTMLElement)) {
                return;
            }
            const inputId = input.id || '';
            const inputName = String(input.name || '').trim();
            const inputPath = buildElementPath(root, input);
            const groupContainer = getInputGroupContainer(root, input);
            let groupPath = groupContainer && groupContainer !== root ? buildElementPath(root, groupContainer) : '';
            const namelessGroup = resolveNamelessCheckboxGroup(root, input, groupPath);
            groupPath = namelessGroup.groupPath;
            const groupKey = namelessGroup.groupKey
                || (groupPath
                    ? ('c:' + groupPath)
                    : (inputName ? ('n:' + inputName) : ('cb:card:' + String(cidx))));
            const mediaDescriptors = collectOptionMediaDescriptors(cardItem);
            const answerText = getCardItemOptionText(cardItem, null, input, mediaDescriptors);
            if (!answerText) {
                return;
            }
            const dedupeKey = groupKey + '|' + (inputId || inputPath || answerText);
            if (usedKeys.has(dedupeKey)) {
                return;
            }
            usedKeys.add(dedupeKey);
            capturedInputs.add(input);
            const markedState = getOptionMarkedState(null, input);
            options.push({
                answerKey: buildAnswerKey(answerText, input, cidx),
                answerText,
                selected: Boolean(input.checked),
                correct: markedState === true,
                incorrect: markedState === false,
                answerAliases: getOptionAnswerAliases(null, input, mediaDescriptors, answerText),
                inputId,
                inputName,
                groupKey,
                groupPath,
                inputPath,
                inputType: input.type || 'checkbox'
            });
        });

        // Disambiguate mixed text + <img> options only when multiple options in
        // the same group share identical visible text (preserving unique text keys).
        const labelOptionsByGroup = new Map();
        for (let i = labelOptionsStartIndex; i < options.length; i += 1) {
            const option = options[i];
            if (!labelOptionsByGroup.has(option.groupKey)) {
                labelOptionsByGroup.set(option.groupKey, []);
            }
            labelOptionsByGroup.get(option.groupKey).push(option);
        }
        labelOptionsByGroup.forEach((groupOpts) => {
            const byNormText = new Map();
            groupOpts.forEach((opt) => {
                const norm = normalizeText(opt.answerText);
                if (!byNormText.has(norm)) byNormText.set(norm, []);
                byNormText.get(norm).push(opt);
            });
            byNormText.forEach((colliding) => {
                if (colliding.length < 2) {
                    return;
                }
                const withMedia = colliding.filter((opt) => Array.isArray(opt._mediaDescriptors) && opt._mediaDescriptors.some((d) => normalizeText(d?.kind || '') === 'img'));
                if (withMedia.length === 0) {
                    return;
                }
                const derivedTexts = colliding.map((opt) => {
                    if (!Array.isArray(opt._mediaDescriptors) || opt._mediaDescriptors.length === 0) {
                        return opt.answerText;
                    }
                    return typeof openeduShared.deriveOptionAnswerText === 'function'
                        ? openeduShared.deriveOptionAnswerText({
                            text: opt.answerText,
                            mediaDescriptors: opt._mediaDescriptors,
                            includeMediaWithText: true
                        })
                        : opt.answerText;
                });
                const uniqueDerived = new Set(derivedTexts.map((t) => normalizeText(t)));
                if (uniqueDerived.size <= 1) {
                    return;
                }
                colliding.forEach((opt, ci) => {
                    const nextText = derivedTexts[ci];
                    if (nextText && nextText !== opt.answerText) {
                        opt.answerText = nextText;
                        opt.answerKey = buildAnswerKey(nextText, opt._inputNode, opt._optionIndex);
                    }
                });
            });
        });
        for (let i = labelOptionsStartIndex; i < options.length; i += 1) {
            delete options[i]._mediaDescriptors;
            delete options[i]._optionIndex;
            delete options[i]._inputNode;
        }

        // Text & numeric inputs: each input produces one option with the typed value.
        const textInputs = root.querySelectorAll('input[type="text"], input[type="number"]');
        textInputs.forEach((input, tidx) => {
            if (!(input instanceof HTMLInputElement)) {
                return;
            }

            const inputId = input.id || '';
            const inputName = String(input.name || '').trim();

            // Skip if already captured by the label loop.
            const alreadyCaptured = options.some((o) => o.inputId === inputId && inputId);
            if (alreadyCaptured) {
                return;
            }

            const label = inputId
                ? root.querySelector('label[for="' + escapeSelector(inputId) + '"]')
                : null;

            const answerText = input.value.trim();
            const answerAliases = getOptionAnswerAliases(label, input, [], answerText);
            const groupContainer = getInputGroupContainer(root, input);
            const groupPath = groupContainer && groupContainer !== root ? buildElementPath(root, groupContainer) : '';
            const groupKey = groupPath
                ? ('c:' + groupPath)
                : (inputName ? ('n:' + inputName) : ('t:' + String(tidx)));

            const dedupeKey = groupKey + '|' + inputId;
            if (usedKeys.has(dedupeKey)) {
                return;
            }
            usedKeys.add(dedupeKey);
            const markedState = getOptionMarkedState(label, input);

            options.push({
                answerKey: buildAnswerKey(answerText, input, tidx),
                answerText,
                selected: answerText.length > 0,
                correct: markedState === true,
                incorrect: markedState === false,
                answerAliases,
                inputId,
                inputName,
                groupKey,
                groupPath,
                inputPath: buildElementPath(root, input),
                inputType: 'text'
            });
        });

        if (options.length === 0) {
            const inputs = root.querySelectorAll('input[type="radio"], input[type="checkbox"]');
            inputs.forEach((input, idx) => {
                if (!(input instanceof HTMLInputElement)) {
                    return;
                }

                const inputId = input.id || '';
                const label = inputId
                    ? root.querySelector('label[for="' + escapeSelector(inputId) + '"]')
                    : input.closest('label');
                const groupContainer = getInputGroupContainer(root, input);
                let groupPath = groupContainer && groupContainer !== root ? buildElementPath(root, groupContainer) : '';
                const inputName = String(input.name || '').trim();
                const namelessGroup = resolveNamelessCheckboxGroup(root, input, groupPath);
                groupPath = namelessGroup.groupPath;
                const groupKey = namelessGroup.groupKey
                    || (groupPath
                        ? ('c:' + groupPath)
                        : (inputName ? ('n:' + inputName) : ('i:' + String(idx))));
                const mediaDescriptors = collectOptionMediaDescriptors(label);
                const answerText = getOptionAnswerText(label, input, mediaDescriptors);
                if (!answerText) {
                    return;
                }
                const answerAliases = getOptionAnswerAliases(label, input, mediaDescriptors, answerText);
                const markedState = getOptionMarkedState(label, input);

                options.push({
                    answerKey: buildAnswerKey(answerText, input, idx),
                    answerText,
                    selected: Boolean(input.checked),
                    correct: markedState === true,
                    incorrect: markedState === false,
                    answerAliases,
                    inputId,
                    inputName,
                    groupKey,
                    groupPath,
                    inputPath: buildElementPath(root, input),
                    inputType: input.type || 'radio'
                });
            });
        }

        return options;
    }

    function isFullScoreText(value) {
        const text = normalizeText(value);
        const match = text.match(/([0-9]+(?:[.,][0-9]+)?)\s*(?:из|\/)\s*([0-9]+(?:[.,][0-9]+)?)/i);
        if (!match) {
            return false;
        }

        const earned = Number(match[1].replace(',', '.'));
        const total = Number(match[2].replace(',', '.'));
        return Number.isFinite(earned) && Number.isFinite(total) && total > 0 && earned >= total;
    }

    function isQuestionCorrect(root) {
        const boundary = root.closest(PROBLEM_BOUNDARY_SELECTOR);
        if (boundary && matchingApps(boundary).length > 1 && (root.matches('.adv-app') || isLegacyMatchingTableNode(root))) {
            let scope = root;
            while (scope.parentElement && scope.parentElement !== boundary
                && matchingApps(scope.parentElement).length === 1) scope = scope.parentElement;
            const status = scope.querySelector('.status, .message, .feedback, .problem-results');
            if (!status) return false;
            if (status.matches('.status.correct, .feedback-hint-correct, [data-correct="true"]')) return true;
            const text = normalizeText(textOf(status));
            return isFullScoreText(text) || (!NEGATIVE_MARK_RE.test(text) && POSITIVE_MARK_RE.test(text));
        }
        const exact = root.querySelector(
            '.status.correct, .feedback-hint-correct, .message .feedback-hint-correct, .problem-status-correct, [data-correct="true"]'
        );
        if (exact) {
            return true;
        }

        const statusNode = root.querySelector('.status, .message, .problem-progress, .notification, .feedback, .problem-results')
            || root.closest('.xblock-student_view-problem, [data-problem-id], .problems-wrapper, .vert')
                ?.querySelector('.status, .message, .problem-progress, .notification, .feedback, .problem-results');
        const statusTextRaw = normalizeText(textOf(statusNode));
        if (!statusTextRaw) {
            return false;
        }

        if (isFullScoreText(statusTextRaw)) {
            return true;
        }

        if (NEGATIVE_MARK_RE.test(statusTextRaw)) {
            return false;
        }

        return POSITIVE_MARK_RE.test(statusTextRaw);
    }

    function createEmptyStatsEntry() {
        return {
            completedCount: 0,
            verifiedAnswers: [],
            incorrectAnswers: [],
            fallbackAnswers: []
        };
    }

    const ANSWER_SLOT_META_FIELDS = [
        'slotKey',
        'fieldKey',
        'matchingCellId',
        'inputId',
        'inputName',
        'rowKey',
        'rowId',
        'rowIndex',
        'position'
    ];

    function copyAnswerSlotMetadata(source, target) {
        if (!source || typeof source !== 'object' || !target || typeof target !== 'object') return target;
        ANSWER_SLOT_META_FIELDS.forEach((field) => {
            const val = source[field];
            if (val !== undefined && val !== null && String(val).trim() !== '') {
                target[field] = val;
            }
        });
        if (source.orderIndex !== undefined && source.orderIndex !== null && Number.isFinite(Number(source.orderIndex))) {
            target.orderIndex = Number(source.orderIndex);
        }
        return target;
    }

    function normalizeAnswerStatsList(items) {
        if (!Array.isArray(items)) {
            return [];
        }

        const normalized = [];
        items.forEach((item) => {
            const answerText = sanitizeAnswerText(item?.answerText || '');
            if (!answerText) {
                return;
            }

            const entry = {
                answerKey: typeof item?.answerKey === 'string' ? item.answerKey : '',
                answerText,
                count: Math.max(0, Number(item?.count || 0)),
                orderIndex: (item?.orderIndex !== undefined && item?.orderIndex !== null && Number.isFinite(Number(item.orderIndex)))
                    ? Number(item.orderIndex)
                    : null,
                _sourceIndex: normalized.length
            };
            copyAnswerSlotMetadata(item, entry);
            normalized.push(entry);
        });

        normalized.sort((a, b) => {
            const aOrder = (a.orderIndex !== null && Number.isFinite(Number(a.orderIndex))) ? Number(a.orderIndex) : null;
            const bOrder = (b.orderIndex !== null && Number.isFinite(Number(b.orderIndex))) ? Number(b.orderIndex) : null;
            if (aOrder !== null || bOrder !== null) {
                if (aOrder === null) {
                    return 1;
                }
                if (bOrder === null) {
                    return -1;
                }
                if (aOrder !== bOrder) {
                    return aOrder - bOrder;
                }
            }
            if (b.count !== a.count) {
                return b.count - a.count;
            }
            return a._sourceIndex - b._sourceIndex;
        });

        return normalized.slice(0, MAX_ANSWERS_PER_QUESTION).map((item) => {
            const clean = {
                answerKey: item.answerKey,
                answerText: item.answerText,
                count: item.count
            };
            copyAnswerSlotMetadata(item, clean);
            return clean;
        });
    }

    function mergeAnswerStatsLists(primary, extra) {
        const map = new Map();

        [primary, extra].forEach((items) => {
            (Array.isArray(items) ? items : []).forEach((item) => {
                const answerText = String(item?.answerText || '').trim();
                if (!answerText) {
                    return;
                }

                const answerKey = typeof item?.answerKey === 'string' ? item.answerKey : '';
                const slot = getAnswerSlotQualifier(item);
                const sig = slot + '|' + answerKey + '|' + normalizeText(answerText);
                const count = Math.max(0, Number(item?.count || 0));
                const orderIndex = (item?.orderIndex !== undefined && item?.orderIndex !== null && Number.isFinite(Number(item.orderIndex)))
                    ? Number(item.orderIndex)
                    : null;
                const previous = map.get(sig);
                if (previous) {
                    previous.count = Math.max(previous.count, count);
                    if (previous.orderIndex === null || (orderIndex !== null && orderIndex < previous.orderIndex)) {
                        previous.orderIndex = orderIndex;
                    }
                    copyAnswerSlotMetadata(item, previous);
                    return;
                }

                const created = {
                    answerKey,
                    answerText,
                    count,
                    orderIndex
                };
                copyAnswerSlotMetadata(item, created);
                map.set(sig, created);
            });
        });

        return normalizeAnswerStatsList(Array.from(map.values()));
    }

    function buildLocalFallbackStats(questions) {
        const local = {};

        questions.forEach((question) => {
            const selectedOptions = question.options
                .filter((option) => option.selected)
                .slice(0, MAX_ANSWERS_PER_QUESTION);
            const toStatEntry = (option, idx) => copyAnswerSlotMetadata(option, {
                answerKey: option.answerKey,
                answerText: option.answerText,
                count: 1,
                orderIndex: (option.orderIndex !== undefined && option.orderIndex !== null && Number.isFinite(Number(option.orderIndex)))
                    ? Number(option.orderIndex)
                    : (option.inputType === 'select' || option.inputType === 'text' ? idx : undefined)
            });
            const selected = selectedOptions.map((option, idx) => toStatEntry(option, idx));
            const verified = selectedOptions
                .filter((option) => option.correct)
                .map((option, idx) => toStatEntry(option, idx));
            const incorrect = selectedOptions
                .filter((option) => option.incorrect)
                .map((option, idx) => toStatEntry(option, idx));

            if (selected.length === 0) {
                return;
            }

            local[question.questionKey] = {
                completedCount: 0,
                verifiedAnswers: verified,
                incorrectAnswers: incorrect,
                fallbackAnswers: selected,
                localOnly: true
            };
        });

        return local;
    }

    function snapshotQuestionReferences(questions) {
        if (!Array.isArray(questions)) {
            return [];
        }

        return questions.map((question) => ({
            questionKey: String(question?.questionKey || ''),
            domId: String(question?.domId || ''),
            prompt: sanitizeQuestionPromptText(
                question?.prompt || '',
                Array.isArray(question?.options) ? question.options.map((option) => option?.answerText || '') : [],
            ),
            options: Array.isArray(question?.options)
                ? question.options.map((option) => ({
                    answerText: sanitizeAnswerText(option?.answerText || '')
                }))
                : []
        }));
    }

    function buildMergedStatsEntry(source, localOnly) {
        return {
            completedCount: Math.max(0, Number(source?.completedCount || 0)),
            verifiedAnswers: normalizeAnswerStatsList(source?.verifiedAnswers),
            incorrectAnswers: normalizeAnswerStatsList(source?.incorrectAnswers),
            fallbackAnswers: normalizeAnswerStatsList(source?.fallbackAnswers),
            localOnly: Boolean(localOnly),
            matchSource: source?.matchSource,
            error: source?.error,
            status: source?.status,
            similarMatch: Boolean(source?.similarMatch),
            matchedBy: typeof source?.matchedBy === 'string'
                ? source.matchedBy
                : (Boolean(source?.similarMatch) ? 'similar' : 'exact'),
            matchedQuestionKey: typeof source?.matchedQuestionKey === 'string' ? source.matchedQuestionKey : '',
            matchedScore: Math.max(0, Number(source?.matchedScore || 0))
        };
    }

    function getQuestionPresentationState(stats) {
        const verifiedAnswers = normalizeAnswerStatsList(stats?.verifiedAnswers);
        const incorrectAnswers = normalizeAnswerStatsList(stats?.incorrectAnswers);
        const fallbackAnswers = normalizeAnswerStatsList(stats?.fallbackAnswers);
        const hasAnswers = verifiedAnswers.length > 0 || incorrectAnswers.length > 0 || fallbackAnswers.length > 0;
        const matchKind = String(stats?.matchSource || stats?.matchedBy || (stats?.similarMatch ? 'similar' : 'exact'));
        const matchedScore = Math.max(0, Number(stats?.matchedScore || 0));

        return {
            verifiedAnswers,
            incorrectAnswers,
            fallbackAnswers,
            hasAnswers,
            matchKind,
            matchedScore,
            isSimilar: matchKind === 'similar' || matchKind === 'course_fallback',
            isContentMatch: matchKind === 'content'
        };
    }

    function findPreservedStatsEntry(question, previousStatsByQuestion, previousQuestions) {
        if (!question || !previousStatsByQuestion) {
            return null;
        }

        let previousEntry = question.questionKey ? previousStatsByQuestion[question.questionKey] : null;
        if (!previousEntry && Array.isArray(previousQuestions) && previousQuestions.length > 0) {
            const previousQuestion = findQuestionByReference(previousQuestions, question);
            if (previousQuestion) {
                previousEntry = previousStatsByQuestion[previousQuestion.questionKey];
            }
        }
        if (!previousEntry) {
            return null;
        }

        const preserved = buildMergedStatsEntry(previousEntry, Boolean(previousEntry.localOnly));
        if (preserved.verifiedAnswers.length === 0 && preserved.incorrectAnswers.length === 0 && preserved.fallbackAnswers.length === 0) {
            return null;
        }

        return preserved;
    }

    function canonicalizeAnswerStatsWithQuestion(items, question) {
        const list = Array.isArray(items) ? items : [];
        if (!list.length || !Array.isArray(question?.options) || !question.options.length) {
            return list;
        }
        const optionsByKey = new Map();
        question.options.forEach((opt) => {
            const k = String(opt?.answerKey || '').trim().toLowerCase();
            if (!k) return;
            if (!optionsByKey.has(k)) optionsByKey.set(k, []);
            optionsByKey.get(k).push(opt);
        });
        return list.map((item) => {
            if (!item || typeof item !== 'object') return item;
            if (getAnswerSlotQualifier(item)) return item;
            const k = String(item.answerKey || '').trim().toLowerCase();
            if (!k) return item;
            const matches = optionsByKey.get(k);
            if (!matches || matches.length !== 1) return item;
            const matchedOpt = matches[0];
            const optSlot = getAnswerSlotQualifier(matchedOpt);
            if (!optSlot) return item;
            return copyAnswerSlotMetadata(matchedOpt, Object.assign({}, item));
        });
    }

    function mergeStatsByQuestion(remoteStatsByQuestion, localStatsByQuestion, questions, previousStatsByQuestion, previousQuestions) {
        const merged = {};

        questions.forEach((question) => {
            const key = question.questionKey;
            const remote = remoteStatsByQuestion && remoteStatsByQuestion[key]
                ? remoteStatsByQuestion[key]
                : createEmptyStatsEntry();
            const local = localStatsByQuestion && localStatsByQuestion[key]
                ? localStatsByQuestion[key]
                : null;

            const remoteVerified = canonicalizeAnswerStatsWithQuestion(normalizeAnswerStatsList(remote.verifiedAnswers), question);
            const remoteIncorrect = canonicalizeAnswerStatsWithQuestion(normalizeAnswerStatsList(remote.incorrectAnswers), question);
            const remoteFallback = canonicalizeAnswerStatsWithQuestion(normalizeAnswerStatsList(remote.fallbackAnswers), question);
            const localVerified = canonicalizeAnswerStatsWithQuestion(normalizeAnswerStatsList(local?.verifiedAnswers), question);
            const localIncorrect = canonicalizeAnswerStatsWithQuestion(normalizeAnswerStatsList(local?.incorrectAnswers), question);
            const hasRemoteAnswers = remoteVerified.length > 0 || remoteIncorrect.length > 0 || remoteFallback.length > 0;

            if (remote.status === "isolated") { merged[key] = buildMergedStatsEntry(remote, false); return; }
            if (hasRemoteAnswers || !local) {
                if (hasRemoteAnswers) {
                    const verifiedAnswers = mergeAnswerStatsLists(remoteVerified, localVerified);
                    const incorrectAnswers = mergeAnswerStatsLists(remoteIncorrect, localIncorrect);
                    const hasLocalVerified = localVerified.length > 0;
                    merged[key] = {
                        completedCount: Number(remote.completedCount || 0),
                        verifiedAnswers,
                        incorrectAnswers,
                        fallbackAnswers: remoteFallback,
                        localOnly: false,
                        matchSource: remote.matchSource,
                        error: remote.error,
                        status: remote.status,
                        similarMatch: hasLocalVerified ? false : Boolean(remote.similarMatch),
                        matchedBy: hasLocalVerified
                            ? 'local'
                            : (typeof remote.matchedBy === 'string'
                            ? remote.matchedBy
                            : (Boolean(remote.similarMatch) ? 'similar' : 'exact')),
                        matchedQuestionKey: hasLocalVerified
                            ? ''
                            : (typeof remote.matchedQuestionKey === 'string' ? remote.matchedQuestionKey : ''),
                        matchedScore: hasLocalVerified ? 0 : Math.max(0, Number(remote.matchedScore || 0))
                    };
                    return;
                }

                const preserved = findPreservedStatsEntry(question, previousStatsByQuestion, previousQuestions);
                if (preserved) {
                    merged[key] = preserved;
                    return;
                }

                merged[key] = buildMergedStatsEntry(remote, false);
                return;
            }

            merged[key] = {
                completedCount: 0,
                verifiedAnswers: normalizeAnswerStatsList(local.verifiedAnswers),
                incorrectAnswers: normalizeAnswerStatsList(local.incorrectAnswers),
                fallbackAnswers: normalizeAnswerStatsList(local.fallbackAnswers),
                localOnly: true,
                similarMatch: false,
                matchedBy: 'local',
                matchedQuestionKey: '',
                matchedScore: 0
            };
        });

        return merged;
    }

    function resetRemoteStatsState(reason) {
        debugSync('remote_state_reset', {
            reason: String(reason || 'manual')
        });
        lastAttemptPayloadHash = '';
        lastAttemptPushAt = 0;
        lastNetworkSyncAt = 0;
        lastStatsQuerySignature = '';
        lastStatsQueryAt = 0;
        lastStatsResponse = null;
        lastMergedStatsByQuestion = null;
        lastRenderedQuestions = [];
        contentFallbackBlockedUntil = 0;
        contentFallbackBlockedReason = '';
        failedApplyQuestionKeys.clear();
        failedApplyContextByQuestionKey.clear();
    }

    function getNodeDepth(node) {
        let depth = 0;
        let current = node;
        while (current && current.parentElement) {
            depth += 1;
            current = current.parentElement;
        }
        return depth;
    }

    function buildQuestionSignature(sourcePath, prompt, options, locationBucket, groupIdentity) {
        const normalizedPrompt = normalizeQuestionOptionText(prompt) || normalizeText(prompt);
        const optionSignature = options
            .map((option) => normalizeQuestionOptionText(option.answerText) || normalizeText(option.answerText))
            .filter(Boolean)
            .sort()
            .join('|');

        return sourcePath + '|' + String(locationBucket) + '|' + String(groupIdentity || '') + '|' + normalizedPrompt + '|' + optionSignature;
    }

    function getQuestionSourcePath(doc) {
        return doc?.__PARAMEXT_SOURCE_PATH
            || doc?.location?.pathname
            || location.pathname;
    }

    function buildPhilosophyTestRawQuestions() {
        const rawQuestions = [];
        const seenRoots = new WeakSet();
        const docs = getSearchDocuments();

        docs.forEach((doc) => {
            const roots = Array.from(doc.querySelectorAll('[data-problem-id], .problems-wrapper, .xblock-student_view-problem, body'))
                .filter((root) => root instanceof HTMLElement && !seenRoots.has(root));

            roots.forEach((root) => {
                const config = getPhilosophyTestConfig(root);
                if (!config) {
                    return;
                }

                seenRoots.add(root);
                const ownerDoc = root.ownerDocument || doc;
                const selectedByQuestion = getPhilosophyTestSelectedAnswers(root, config);
                const sourcePath = getQuestionSourcePath(ownerDoc);
                const virtualProblemId = ownerDoc.__PARAMEXT_HOST_PROBLEM_ID || '';
                const baseDomId = root.getAttribute('data-problem-id') || root.getAttribute('id') || virtualProblemId || 'philosophy-test';
                const questionIds = Object.keys(config.questions).sort(naturalQuestionIdCompare);

                questionIds.forEach((questionId, questionIndex) => {
                    const sourceQuestion = config.questions[questionId];
                    const prompt = sanitizeQuestionPromptText(sourceQuestion?.text || questionId, []);
                    const answers = Array.isArray(sourceQuestion?.answers) ? sourceQuestion.answers : [];
                    const selectedLetters = selectedByQuestion[questionId] || new Set();
                    const groupKey = 'philosophy:' + questionId;
                    const options = answers.map((answer, answerIndex) => {
                        const letter = String(answer?.let || answer?.letter || answer?.value || '').trim();
                        const answerText = sanitizeAnswerText(answer?.text || letter || ('answer_' + String(answerIndex + 1)));
                        return {
                            answerKey: groupKey + ':' + (letter || String(answerIndex + 1)),
                            answerText,
                            selected: selectedLetters.has(letter),
                            correct: false,
                            incorrect: false,
                            answerAliases: [letter, answerText].filter(Boolean),
                            inputId: '',
                            inputName: questionId,
                            groupKey,
                            groupPath: '',
                            inputPath: '',
                            inputType: config.inputType
                        };
                    }).filter((option) => option.answerText);

                    if (!prompt || options.length === 0) {
                        return;
                    }

                    const stableAnswerTexts = options.map((option) => sanitizeAnswerText(option.answerText)).filter(Boolean);
                    const questionKeyBase = buildStableQuestionKeyBase({
                        sourcePath,
                        prompt,
                        answerTexts: stableAnswerTexts,
                        choiceCount: options.length,
                        textInputCount: 0,
                        allowsMultipleAnswers: config.inputType !== 'radio'
                    });
                    const locationBucket = questionIndex;

                    rawQuestions.push({
                        questionKey: '',
                        questionKeyBase,
                        domId: baseDomId + '::' + groupKey,
                        domSelector: '',
                        ownerDocument: ownerDoc,
                        root,
                        liveRoot: ownerDoc.__PARAMEXT_VIRTUAL_HOST || null,
                        contextRoot: getAdjacentOpeneduContextNode(root),
                        visualRoot: ownerDoc.__PARAMEXT_VIRTUAL_HOST || root,
                        prompt,
                        correct: false,
                        options,
                        allowsMultipleAnswers: config.inputType !== 'radio',
                        hasVerifiedAnswer: false,
                        fromVirtualContent: Boolean(ownerDoc.__PARAMEXT_VIRTUAL_CONTENT),
                        signature: buildQuestionSignature(sourcePath, prompt, options, locationBucket, groupKey),
                        nodeSize: root.querySelectorAll('*').length,
                        nodeDepth: getNodeDepth(root),
                        sourcePath,
                        orderIndex: questionIndex,
                        rawType: 'philosophy_test'
                    });
                });
            });
        });

        return rawQuestions;
    }

    const BOUNDED_CONTEXT_STRIP_SELECTOR = [
        PARAMEXT_WIDGET_SELECTOR,
        'script', 'style', 'noscript', 'template', 'link', 'meta', 'button',
        'input', 'textarea', 'select', 'option',
        '.capa_inputtype', '.wrapper-problem-response',
        '.solution', '.solution-span', 'p.answer', '.answer', '[id^="answer_"]',
        '.status', '.status-icon', '.indicator-container', '.sr', '.sr-only',
        '.error_message', '.message', '.feedback', '.notification', '.action', '.problem-progress',
        '[hidden]', '[aria-hidden="true"]'
    ].join(', ');

    function cleanBoundedContextNodeText(node) {
        if (!(node instanceof Element) || node.matches(BOUNDED_CONTEXT_STRIP_SELECTOR)) {
            return '';
        }
        const clone = node.cloneNode(true);
        if (!(clone instanceof Element)) {
            return '';
        }
        if (typeof openeduShared.replaceMathNodesWithText === 'function') {
            openeduShared.replaceMathNodesWithText(clone);
        }
        clone.querySelectorAll(BOUNDED_CONTEXT_STRIP_SELECTOR).forEach((el) => el.remove());
        return promptTextOf(clone);
    }

    function extractTextInputTrailingText(block) {
        if (!(block instanceof HTMLElement) || block.closest('.inline-input-task')) {
            return '';
        }
        const parts = [];
        block.querySelectorAll('.trailing_text').forEach((node) => {
            if (!(node instanceof Element)) {
                return;
            }
            if (node.hidden || node.classList.contains('is-hidden') || node.getAttribute('aria-hidden') === 'true') {
                return;
            }
            const candidate = normalizePromptCandidateText(textOf(node)) || normalizePromptLikeText(textOf(node));
            if (candidate && !isPromptNoiseText(candidate) && !isGenericQuestionInstructionText(candidate)) {
                parts.push(candidate);
            }
        });
        return collapseWhitespace(parts.join(' '));
    }

    function extractBoundedTextInputContext(block, groupOptions) {
        if (!(block instanceof HTMLElement) || block.closest('.inline-input-task')) {
            return { localText: '', trailingText: '', stemText: '', marker: '', slotMarker: '' };
        }
        const trailingText = extractTextInputTrailingText(block);
        const problemScope = block.closest('.problem') || block.closest(PROBLEM_BOUNDARY_SELECTOR);
        const localBefore = [];
        const localAfter = [];

        let cursor = block;
        while (cursor && cursor !== problemScope && cursor.parentElement) {
            const parent = cursor.parentElement;
            let sibling = cursor.previousSibling;
            let steps = 0;
            while (sibling && steps < 8) {
                steps += 1;
                if (sibling.nodeType === Node.TEXT_NODE) {
                    const txt = normalizePromptLikeText(sibling.textContent || '');
                    if (txt && !isPromptNoiseText(txt) && !isGenericQuestionInstructionText(txt)) {
                        localBefore.unshift(txt);
                    }
                } else if (sibling instanceof Element) {
                    if (
                        sibling.matches('.wrapper-problem-response, ' + QUESTION_INPUT_SELECTOR)
                        || Boolean(sibling.querySelector('.wrapper-problem-response, ' + QUESTION_INPUT_SELECTOR))
                    ) {
                        break;
                    }
                    if (!sibling.matches(BOUNDED_CONTEXT_STRIP_SELECTOR)) {
                        const rawTxt = cleanBoundedContextNodeText(sibling);
                        const txt = normalizePromptCandidateText(rawTxt) || normalizePromptLikeText(rawTxt);
                        if (txt && !isPromptNoiseText(txt) && !isGenericQuestionInstructionText(txt)) {
                            localBefore.unshift(txt);
                            if (sibling.matches('p, li, div, h1, h2, h3, h4, blockquote')) {
                                break;
                            }
                        }
                    }
                }
                sibling = sibling.previousSibling;
            }
            if (localBefore.length > 0) {
                break;
            }
            if (!parent.matches('p, li, td, th, span, div') || parent === problemScope) {
                break;
            }
            cursor = parent;
        }

        const firstOptForAnchor = Array.isArray(groupOptions) ? groupOptions[0] : null;
        const innerControl = (firstOptForAnchor?.inputPath ? getElementByPath(block, firstOptForAnchor.inputPath) : null)
            || block.querySelector('.wrapper-problem-response, input[type="text"], input[type="number"], textarea, select');

        if (localBefore.length === 0) {
            const cell = block.closest('td, th') || (innerControl instanceof Element ? innerControl.closest('td, th') : null);
            if (cell instanceof HTMLTableCellElement) {
                let prevCell = cell.previousElementSibling;
                while (prevCell instanceof HTMLTableCellElement) {
                    const cellText = normalizePromptCandidateText(cleanBoundedContextNodeText(prevCell))
                        || normalizePromptLikeText(cleanBoundedContextNodeText(prevCell));
                    if (cellText && !isPromptNoiseText(cellText) && !isGenericQuestionInstructionText(cellText)) {
                        localBefore.unshift(cellText);
                        break;
                    }
                    prevCell = prevCell.previousElementSibling;
                }
            }
        }

        if (localBefore.length === 0 && problemScope instanceof HTMLElement) {
            const controlId = String(firstOptForAnchor?.inputId || innerControl?.id || '').trim();
            if (controlId) {
                const explicitLabel = problemScope.querySelector('label[for="' + escapeSelector(controlId) + '"]');
                if (explicitLabel instanceof HTMLElement && !block.contains(explicitLabel)) {
                    const lblText = normalizePromptCandidateText(cleanBoundedContextNodeText(explicitLabel))
                        || normalizePromptLikeText(cleanBoundedContextNodeText(explicitLabel));
                    if (lblText && !isPromptNoiseText(lblText) && !isGenericQuestionInstructionText(lblText)) {
                        localBefore.push(lblText);
                    }
                }
            }
        }

        let nextSib = block.nextSibling;
        let nextSteps = 0;
        while (nextSib && nextSteps < 4) {
            nextSteps += 1;
            if (nextSib.nodeType === Node.TEXT_NODE) {
                const txt = normalizePromptLikeText(nextSib.textContent || '');
                if (txt && !isPromptNoiseText(txt) && !isGenericQuestionInstructionText(txt)) {
                    localAfter.push(txt);
                }
            } else if (nextSib instanceof Element) {
                if (
                    nextSib.matches('.wrapper-problem-response, .action, .notification, .solution-span, ' + QUESTION_INPUT_SELECTOR)
                    || Boolean(nextSib.querySelector('.wrapper-problem-response, ' + QUESTION_INPUT_SELECTOR))
                ) {
                    break;
                }
                if (nextSib.matches('span, small, em, strong, b, i')) {
                    const txt = normalizePromptCandidateText(promptTextOf(nextSib));
                    if (txt) {
                        localAfter.push(txt);
                    }
                } else {
                    break;
                }
            }
            nextSib = nextSib.nextSibling;
        }

        const localParts = [...localBefore];
        if (trailingText && !localParts.some((p) => normalizeText(p).includes(normalizeText(trailingText)))) {
            localParts.push(trailingText);
        }
        const afterJoined = collapseWhitespace(localAfter.join(' '));
        if (afterJoined && !localParts.some((p) => normalizeText(p).includes(normalizeText(afterJoined)))) {
            localParts.push(afterJoined);
        }
        const localText = collapseWhitespace(localParts.join(' '));

        let stemText = '';
        if (problemScope instanceof HTMLElement) {
            const firstControl = problemScope.querySelector('.wrapper-problem-response, ' + QUESTION_INPUT_SELECTOR);
            const candidates = Array.from(problemScope.querySelectorAll('p, blockquote, .problem-group-label, legend, .problem-header, h2, h3, h4'));
            for (const candidate of candidates) {
                if (!(candidate instanceof Element)) {
                    continue;
                }
                if (candidate.closest('.wrapper-problem-response, .capa_inputtype, .action, .notification, .solution-span, p.answer, .answer')) {
                    continue;
                }
                if (firstControl && (candidate.compareDocumentPosition(firstControl) & Node.DOCUMENT_POSITION_FOLLOWING) === 0) {
                    continue;
                }
                const txt = normalizePromptCandidateText(promptTextOf(candidate));
                if (txt && txt.length >= 4) {
                    stemText = txt;
                    break;
                }
            }
            if (!stemText) {
                const wrapper = problemScope.closest('[data-problem-id], .problems-wrapper, .xblock-student_view-problem');
                if (wrapper instanceof HTMLElement) {
                    stemText = getFirstPromptCandidate(wrapper, ['.problem-header', '.problem-title', '.question-title', 'h2, h3, h4']);
                }
            }
        }

        const responseEl = block.matches('.wrapper-problem-response') ? block : block.closest('.wrapper-problem-response');
        const ariaLabel = collapseWhitespace(responseEl?.getAttribute?.('aria-label') || block.getAttribute('aria-label') || '');
        const firstOpt = Array.isArray(groupOptions) ? groupOptions[0] : null;
        const inputToken = String(firstOpt?.inputName || firstOpt?.inputId || '').trim();
        const slotMatch = inputToken.match(/_(\d+_\d+)$/);
        const slotMarker = slotMatch ? ('Поле ' + slotMatch[1]) : '';
        const marker = ariaLabel || slotMarker;

        return { localText, trailingText, stemText, marker, slotMarker };
    }

    function disambiguateMultiBlankTextQuestions(rawQuestions) {
        const byProblem = new Map();
        rawQuestions.forEach((item) => {
            if (!item._isPureTextGroup || item._hasInlinePrompt || item._hasMultiPrompt) {
                return;
            }
            const scope = item._textProblemScope || item.root;
            if (!byProblem.has(scope)) {
                byProblem.set(scope, []);
            }
            byProblem.get(scope).push(item);
        });

        byProblem.forEach((items) => {
            const rebuildItemPrompt = (item, nextPrompt) => {
                const cleanNext = sanitizeQuestionPromptText(nextPrompt, item._promptAnswerTexts || []);
                if (!cleanNext || cleanNext === item.prompt) {
                    return;
                }
                item.prompt = cleanNext;
                item.signature = buildQuestionSignature(
                    item.sourcePath,
                    cleanNext,
                    item.options,
                    item._locationBucket || 0,
                    item._groupId || ''
                );
                item.questionKeyBase = buildStableQuestionKeyBase({
                    sourcePath: item.sourcePath,
                    prompt: normalizeQuestionOptionText(cleanNext) || cleanNext,
                    answerTexts: [],
                    choiceCount: item.options.length,
                    textInputCount: item.options.length,
                    allowsMultipleAnswers: item.allowsMultipleAnswers
                });
            };

            if (items.length === 1) {
                const single = items[0];
                if (!single.prompt || single.prompt.length < 4) {
                    const ctx = single._textBlankCtx || {};
                    const parts = [];
                    if (ctx.stemText) parts.push(ctx.stemText);
                    if (ctx.localText && !parts.some((p) => normalizeText(p).includes(normalizeText(ctx.localText)))) {
                        parts.push(ctx.localText);
                    }
                    const rescued = collapseWhitespace(parts.join(' — '));
                    if (rescued) {
                        rebuildItemPrompt(single, rescued);
                    }
                }
                return;
            }

            const initialCounts = new Map();
            items.forEach((item) => {
                const norm = normalizeText(item.prompt || '');
                initialCounts.set(norm, (initialCounts.get(norm) || 0) + 1);
            });

            const candidatePrompts = items.map((item) => {
                const ctx = item._textBlankCtx || {};
                const current = String(item.prompt || '').trim();
                const currentNorm = normalizeText(current);
                const stemNorm = normalizeText(ctx.stemText || '');
                const trailingNorm = normalizeText(ctx.trailingText || '');
                const localNorm = normalizeText(ctx.localText || '');
                const needsEnrich = !current
                    || current.length < 4
                    || (initialCounts.get(currentNorm) || 0) > 1
                    || (Boolean(stemNorm) && currentNorm === stemNorm)
                    || (Boolean(trailingNorm) && !currentNorm.includes(trailingNorm))
                    || (Boolean(localNorm) && !currentNorm.includes(localNorm));
                if (!needsEnrich) {
                    return current;
                }
                const parts = [];
                const cleanPart = (val) => collapseWhitespace(String(val || '').replace(/^[\s—–\-:]+/, ''));
                const pushPart = (val) => {
                    const cleaned = cleanPart(val);
                    if (!cleaned) return;
                    const normVal = normalizeText(cleaned);
                    if (!normVal) return;
                    if (parts.some((p) => normalizeText(p).includes(normVal))) return;
                    if (parts.length === 1 && normVal.includes(normalizeText(parts[0]))) {
                        parts[0] = cleaned;
                        return;
                    }
                    parts.push(cleaned);
                };
                const base = ctx.stemText || (current.length >= 4 ? current : '');
                pushPart(base);
                if (current.length >= 4) {
                    pushPart(current);
                }
                pushPart(ctx.localText);
                return collapseWhitespace(parts.join(' — ')) || current;
            });

            const afterCounts = new Map();
            candidatePrompts.forEach((prompt) => {
                const norm = normalizeText(prompt || '');
                afterCounts.set(norm, (afterCounts.get(norm) || 0) + 1);
            });

            const usedFinalNorms = new Set();
            items.forEach((item, idx) => {
                let nextPrompt = candidatePrompts[idx] || '';
                const norm = normalizeText(nextPrompt);
                const ctx = item._textBlankCtx || {};
                if (nextPrompt && ((afterCounts.get(norm) || 0) > 1 || usedFinalNorms.has(norm))) {
                    let suffix = ctx.marker || ctx.slotMarker || ('Поле ' + String(idx + 1));
                    let disambiguated = collapseWhitespace(nextPrompt + ' [' + suffix + ']');
                    if (usedFinalNorms.has(normalizeText(disambiguated)) && ctx.slotMarker && ctx.slotMarker !== suffix) {
                        disambiguated = collapseWhitespace(nextPrompt + ' [' + ctx.slotMarker + ']');
                    }
                    if (usedFinalNorms.has(normalizeText(disambiguated))) {
                        disambiguated = collapseWhitespace(nextPrompt + ' [Поле ' + String(idx + 1) + ']');
                    }
                    nextPrompt = disambiguated;
                }
                if (nextPrompt) {
                    usedFinalNorms.add(normalizeText(nextPrompt));
                    rebuildItemPrompt(item, nextPrompt);
                }
            });
        });
    }

    function parseQuestions() {
        const blocks = getQuestionBlocks();

        const rawQuestions = buildPhilosophyTestRawQuestions();

        blocks.forEach((root, idx) => {
            const options = getAnswerOptions(root);
            if (options.length === 0) {
                return;
            }

            const ownerDoc = root.ownerDocument || document;
            const sourcePath = getQuestionSourcePath(ownerDoc);
            const virtualProblemId = ownerDoc.__PARAMEXT_HOST_PROBLEM_ID || '';
            const baseDomId = root.getAttribute('data-problem-id') || root.getAttribute('id') || virtualProblemId || ('question-' + idx);
            const matchingPrompt = getMatchingTablePrompt(root);
            const fallbackPrompt = matchingPrompt || getQuestionPrompt(root);

            const grouped = new Map();
            options.forEach((option, optionIndex) => {
                const key = option.groupKey || ('g:' + String(optionIndex));
                if (!grouped.has(key)) {
                    grouped.set(key, []);
                }
                grouped.get(key).push(option);
            });

            const groups = Array.from(grouped.entries());
            groups.forEach(([groupId, groupOptions], groupIndex) => {
                const first = groupOptions[0] || null;
                let groupRoot = first?.groupPath
                    ? (getElementByPath(root, first.groupPath) || root)
                    : root;
                if (groupRoot === root && groups.length > 1) {
                    const expectedInputCount = first?.inputType === 'select'
                        ? Math.max(1, new Set(groupOptions.map((o) => o.inputPath || o.inputName || o.inputId).filter(Boolean)).size)
                        : groupOptions.length;
                    groupRoot = resolveGroupRootByInput(
                        root,
                        first?.inputPath || '',
                        first?.inputName || '',
                        expectedInputCount,
                    );
                }
                const rawPromptAnchor = getElementByPath(root, first?.inputPath || first?.dragAnswerPath || first?.dragCellPath || '')
                    || groupRoot;
                const isMultiRowTableGroup = String(first?.groupKey || '').startsWith('table:')
                    && new Set(groupOptions.map((o) => (o?.inputPath ? getElementByPath(root, o.inputPath)?.closest?.('tr') : null)).filter(Boolean)).size >= 2;
                const promptAnchor = (isMultiRowTableGroup && rawPromptAnchor instanceof Element && rawPromptAnchor.closest('table'))
                    ? rawPromptAnchor.closest('table')
                    : rawPromptAnchor;
                const promptAnswerTexts = groupOptions
                    .map((option) => sanitizeAnswerText(option.answerText))
                    .filter(Boolean);
                let nearPrompt = findPromptBeforeNode(root, promptAnchor);
                if (!nearPrompt && groupRoot.matches('.wrapper-problem-response, .inline[role="group"], .inputtype.option-input')) {
                    const outerScope = groupRoot.closest(PROBLEM_BOUNDARY_SELECTOR) || groupRoot.parentElement;
                    if (outerScope instanceof HTMLElement && outerScope !== groupRoot) {
                        nearPrompt = findPromptBeforeNode(outerScope, groupRoot);
                    }
                }
                const contextualNearPrompt = nearPrompt ? mergePromptWithAdjacentContext(root, nearPrompt) : '';
                const inlineInputPrompt = getInlineInputPrompt(groupRoot, groupOptions);
                const multiInputPrompt = getMultiInputPrompt(groupRoot);
                const videoErrorsPrompt = getVideoErrorsAppData(groupRoot) ? getVideoErrorsAppPrompt(groupRoot) : '';
                const rsvFieldPrompt = getRsvFieldPrompt(groupRoot);
                const isVideoErrorsGroup = groupOptions.length > 0 && groupOptions.every((option) => option.inputType === 'video-errors');
                const isPureTextGroup = groupOptions.length > 0 && groupOptions.every((option) => option.inputType === 'text');
                const isSelectGroup = groupOptions.length > 0 && groupOptions.every((option) => option.inputType === 'select');
                let prompt = sanitizeQuestionPromptText(
                    (getMatchingTableData(groupRoot) ? getMatchingTablePrompt(groupRoot) : '')
                        || videoErrorsPrompt
                        || rsvFieldPrompt
                        || inlineInputPrompt
                        || multiInputPrompt
                        || contextualNearPrompt
                        || getQuestionPrompt(groupRoot)
                        || fallbackPrompt,
                    promptAnswerTexts,
                );
                if ((!prompt || prompt.length < 4) && (isPureTextGroup || isSelectGroup) && !inlineInputPrompt) {
                    const rescueAnchorBlock = (
                        promptAnchor instanceof HTMLElement
                            ? promptAnchor.closest('.wrapper-problem-response, .inputtype.option-input, td, th')
                            : null
                    ) || groupRoot;
                    const rescueCtx = extractBoundedTextInputContext(rescueAnchorBlock, groupOptions);
                    const rescueParts = [];
                    const cleanRescuePart = (val) => collapseWhitespace(String(val || '').replace(/^[\s—–\-:]+/, ''));
                    const pushRescuePart = (val) => {
                        const cleaned = cleanRescuePart(val);
                        if (!cleaned) return;
                        const normVal = normalizeText(cleaned);
                        if (!normVal) return;
                        if (rescueParts.some((p) => normalizeText(p).includes(normVal))) return;
                        if (rescueParts.length === 1 && normVal.includes(normalizeText(rescueParts[0]))) {
                            rescueParts[0] = cleaned;
                            return;
                        }
                        rescueParts.push(cleaned);
                    };
                    if (rescueCtx.stemText) {
                        pushRescuePart(rescueCtx.stemText);
                    }
                    if (rescueCtx.localText) {
                        pushRescuePart(rescueCtx.localText);
                    }
                    let rescued = collapseWhitespace(rescueParts.join(' — '));
                    if (!rescued) {
                        rescued = getAdjacentOpeneduContextPrompt(root);
                    }
                    if (rescued) {
                        prompt = sanitizeQuestionPromptText(rescued, promptAnswerTexts);
                    }
                }

                const scopedDomId = baseDomId + '::' + String(groupId || groupIndex);
                const locationBucket = Math.round(((groupRoot.getBoundingClientRect().top || root.getBoundingClientRect().top || 0)) / 12);
                const signature = buildQuestionSignature(sourcePath, prompt, groupOptions, locationBucket, groupId);
                const nodeSize = groupRoot.querySelectorAll('*').length;
                const nodeDepth = getNodeDepth(groupRoot);
                const allowsMultipleAnswers = questionAllowsMultipleAnswers(groupRoot);
                const isFreeTextOption = (option) => option.inputType === 'text' || option.inputType === 'video-errors';
                const stableAnswerTexts = groupOptions
                    .filter((option) => !isFreeTextOption(option))
                    .map((option) => sanitizeAnswerText(normalizeQuestionOptionText(option.answerText) || String(option.answerText || '').trim()))
                    .filter(Boolean);
                const textInputCount = groupOptions.filter((option) => isFreeTextOption(option)).length;
                const questionKeyBase = buildStableQuestionKeyBase({
                    sourcePath,
                    prompt: normalizeQuestionOptionText(prompt) || prompt,
                    answerTexts: stableAnswerTexts,
                    choiceCount: groupOptions.length,
                    textInputCount,
                    allowsMultipleAnswers
                });

                const byStatus = isQuestionCorrect(groupRoot);
                const byOptions = groupOptions.some((item) => item.correct);
                const normalizedGroupOptions = groupOptions.map((option) => {
                    let nextInputPath = option.inputPath;
                    if (groupRoot !== root && option.inputPath) {
                        const resolvedEl = getElementByPath(root, option.inputPath);
                        if (resolvedEl instanceof Element && groupRoot.contains(resolvedEl)) {
                            nextInputPath = buildElementPath(groupRoot, resolvedEl);
                        }
                    }
                    return Object.assign({}, option, {
                        inputPath: nextInputPath,
                        correct: Boolean(option.correct || (byStatus && option.selected)),
                        incorrect: Boolean(option.incorrect)
                    });
                });

                rawQuestions.push({
                    questionKey: '',
                    questionKeyBase,
                    domId: scopedDomId,
                    domSelector: '',
                    ownerDocument: groupRoot.ownerDocument || document,
                    root: groupRoot,
                    liveRoot: ownerDoc.__PARAMEXT_VIRTUAL_HOST || null,
                    contextRoot: getAdjacentOpeneduContextNode(root),
                    visualRoot: ownerDoc.__PARAMEXT_VIRTUAL_HOST
                        || groupRoot.closest('.xblock-student_view-multiengine, .xblock-student_view-problem, [data-problem-id], .vert')
                        || groupRoot,
                    prompt,
                    promptElement: resolveQuestionPromptElement(groupRoot, prompt, root),
                    correct: byStatus || byOptions,
                    options: normalizedGroupOptions,
                    allowsMultipleAnswers,
                    hasVerifiedAnswer: byStatus || byOptions,
                    fromVirtualContent: Boolean(ownerDoc.__PARAMEXT_VIRTUAL_CONTENT),
                    signature,
                    nodeSize,
                    nodeDepth,
                    sourcePath,
                    orderIndex: (idx * 100) + groupIndex,
                    rawType: isVideoErrorsGroup ? 'video_errors_app' : '',
                    _isPureTextGroup: isPureTextGroup,
                    _hasInlinePrompt: Boolean(inlineInputPrompt),
                    _hasMultiPrompt: Boolean(multiInputPrompt),
                    _textProblemScope: isPureTextGroup ? (groupRoot.closest('.problem') || groupRoot.closest(PROBLEM_BOUNDARY_SELECTOR) || root) : null,
                    _textBlankCtx: isPureTextGroup && !inlineInputPrompt ? extractBoundedTextInputContext(groupRoot, groupOptions) : null,
                    _promptAnswerTexts: promptAnswerTexts,
                    _locationBucket: locationBucket,
                    _groupId: groupId
                });
            });
        });

        disambiguateMultiBlankTextQuestions(rawQuestions);

        const dedupedBySignature = new Map();
        const unsupportedByDocument = new Map();
        for (const doc of getSearchDocuments()) {
            unsupportedByDocument.set(doc, openeduShared.findUnsupportedTasks(doc));
            for (const root of unsupportedByDocument.get(doc)) globalThis.ParamExtOpeneduUnknownCapture?.capture(root, 'unsupported_xblock', settings?.backend?.openedu);
        }
        rawQuestions.forEach((question) => {
            const doc = question.ownerDocument || document;
            if (!unsupportedByDocument.has(doc)) unsupportedByDocument.set(doc, openeduShared.findUnsupportedTasks(doc));
            for (const root of unsupportedByDocument.get(doc)) globalThis.ParamExtOpeneduUnknownCapture?.capture(root, 'unsupported_xblock', settings?.backend?.openedu);
            if (unsupportedByDocument.get(doc).some(root => root === question.root || root.contains(question.root))) return;
            const previous = dedupedBySignature.get(question.signature);
            if (!previous) {
                dedupedBySignature.set(question.signature, question);
                return;
            }

            // Prefer the most specific (deeper and smaller) node to avoid nested duplicate wrappers.
            const currentScore = (question.nodeDepth * 100000) - question.nodeSize;
            const previousScore = (previous.nodeDepth * 100000) - previous.nodeSize;
            if (currentScore > previousScore) {
                dedupedBySignature.set(question.signature, question);
            }
        });

        const deduped = Array.from(dedupedBySignature.values());
        deduped.sort((a, b) => a.orderIndex - b.orderIndex);
        const duplicateIndexByBase = new Map();

        deduped.forEach((item) => {
            const occurrenceIndex = duplicateIndexByBase.get(item.questionKeyBase) || 0;
            duplicateIndexByBase.set(item.questionKeyBase, occurrenceIndex + 1);

            item.questionKey = occurrenceIndex === 0
                ? item.questionKeyBase
                : (item.questionKeyBase + '_' + String(occurrenceIndex + 1));
            item.domSelector = '[' + QUESTION_KEY_ATTR + '="' + item.questionKey + '"]';

            if (item.root instanceof Element) {
                item.root.setAttribute(QUESTION_KEY_ATTR, item.questionKey);
            }
        });

        const parsedQuestions = deduped.map((item) => {
            const question = {
                questionKey: item.questionKey,
                domId: item.domId,
                domSelector: item.domSelector,
                ownerDocument: item.ownerDocument,
                root: item.root,
                liveRoot: item.liveRoot || null,
                prompt: item.prompt,
                promptElement: item.promptElement || null,
                correct: item.correct,
                options: item.options,
                allowsMultipleAnswers: item.allowsMultipleAnswers,
                hasVerifiedAnswer: item.hasVerifiedAnswer,
                fromVirtualContent: Boolean(item.fromVirtualContent),
                sourcePath: item.sourcePath,
                orderIndex: item.orderIndex,
                rawType: item.rawType || ''
            };
            question.courseId = getCourseRefForQuestion(question).courseId;
            return Object.assign(question, enrichQuestionForV2(question));
        });
        for (const container of document.querySelectorAll('.problems-wrapper, [data-problem-id]')) {
            if (isLoadingAdvApp(container) || hasUnmountedKnownAdvAppSpinner(container)) {
                continue;
            }
            globalThis.ParamExtOpeneduUnknownCapture?.inspectParsed(container, parsedQuestions.filter(q => container === q.root || container.contains(q.root)), settings?.backend?.openedu);
        }
        return parsedQuestions;
    }

    function isWholePageCompleted(questions) {
        if (questions.length === 0) {
            return false;
        }
        return questions.every((question) => question.correct);
    }

    async function postQuestionBatches(path, payload, retries) {
        const hasRuntimeGuards = typeof isRuntimeCurrent === 'function'
            && typeof runtimeGeneration === 'number'
            && typeof connectionEpoch === 'number';
        const startGen = hasRuntimeGuards ? runtimeGeneration : 0;
        const startConn = hasRuntimeGuards ? connectionEpoch : 0;
        const { chunks, isolated } = openeduShared.preflightQuestions(payload.questions);
        if (isolated.length) globalThis.ParamExtOpeneduUnknownCapture?.capture(document.querySelector('.problems-wrapper'), 'isolated_oversized', settings?.backend?.openedu);
        const data = { statsByQuestion: {} };
        let failure = null;
        for (const questions of chunks) {
            if (hasRuntimeGuards && !isRuntimeCurrent(startGen, startConn)) {
                failure = { ok: false, status: 0, error: 'aborted_stale_connection', data: null };
                break;
            }
            const batch = { ...payload, questions };
            if (payload.questionKeys) batch.questionKeys = questions.map(q => q.questionKey);
            const result = await postWithRetry(path, batch, retries);
            if (result.status === 422 && questions.length > 1) {
                const mid = Math.floor(questions.length / 2);
                for (const part of [questions.slice(0, mid), questions.slice(mid)]) {
                    if (hasRuntimeGuards && !isRuntimeCurrent(startGen, startConn)) break;
                    const subset = await postQuestionBatches(path, { ...batch, questions: part }, retries);
                    Object.assign(data.statsByQuestion, subset.data.statsByQuestion);
                    if (!subset.ok) failure = subset;
                }
                continue;
            }
            if (!result.ok) {
                failure = result;
                if (result.error === 'aborted_stale_connection' || result.error === 'openedu_disabled') {
                    break;
                }
            } else {
                Object.assign(data.statsByQuestion, result.data?.statsByQuestion || {});
            }
        }
        for (const item of isolated) data.statsByQuestion[item.questionKey] = { error: item.error, status: 'isolated' };
        return { ...(failure || { ok: chunks.length > 0, status: 200 }), data, isolated };
    }

    async function pushAttemptSnapshot(questions, context = getCourseContext()) {
        const mappedQuestions = questions.map((question) => {
            const answerTexts = question.options.map((option) => sanitizeAnswerText(option.answerText));
            const prompt = sanitizeQuestionPromptText(question.prompt, answerTexts);
            const answers = openeduShared.compactAnswers(question.options, true).map((option) => ({
                answerKey: option.answerKey,
                answerText: sanitizeAnswerText(option.answerText),
                selected: option.selected,
                correct: option.correct,
                incorrect: option.incorrect,
                inputType: option.inputType || '',
                answerFingerprint: hash(sanitizeAnswerText(option.answerText) || option.answerKey)
            }));
            return {
                questionKey: question.questionKey,
                prompt,
                questionType: question.questionType || 'unknown',
                questionFingerprint: question.questionFingerprint || '',
                parserSource: question.parserSource || 'live_dom',
                parseConfidence: Number(question.parseConfidence || 0),
                rawType: question.rawType || '',
                course: resolveCourseRefForQuestion(question),
                verified: question.hasVerifiedAnswer,
                isCorrect: question.correct,
                answers
            };
        }).filter((item) => {
            const isTableType = ['drag_table', 'drag_order', 'matching_table'].includes(item.questionType);
            if (isTableType && item.answers.length === 0 && !item.verified && !item.isCorrect) {
                return false;
            }
            return true;
        });

        if (mappedQuestions.length === 0) {
            return { ok: true, status: 204, skippedEmpty: true, data: { statsByQuestion: {} }, isolated: [] };
        }

        const payload = {
            source: 'extension',
            context,
            client: getClientMeta(),
            completed: isWholePageCompleted(questions),
            questions: mappedQuestions
        };

        debugSync('push_attempt_snapshot_payload', {
            context,
            completed: payload.completed,
            questionCount: payload.questions.length,
            questions: summarizeQuestionsForDebug(questions)
        });

        const result = await postQuestionBatches(openeduApiPrefix() + '/openedu/attempts', payload, 2);
        debugSync('push_attempt_snapshot_result', {
            ok: result.ok,
            status: result.status,
            error: result.error || ''
        });
        return result;
    }

    function hasSelectedPhilosophyTestAnswers(questions) {
        return (Array.isArray(questions) ? questions : []).some((question) => {
            if (question?.rawType !== 'philosophy_test') {
                return false;
            }
            return Array.isArray(question.options) && question.options.some((option) => option.selected);
        });
    }

    function flushPreNavigationAttempt(source) {
        if (!hasOpeneduApiToken()) {
            return;
        }

        const questions = parseQuestions();
        if (!hasSelectedPhilosophyTestAnswers(questions)) {
            return;
        }

        debugSync('pre_navigation_attempt_flush', {
            source: String(source || 'submit'),
            questionCount: questions.length
        });
        pushAttemptSnapshot(questions)
            .then((result) => {
                if (result?.ok) {
                    lastAttemptPushAt = Date.now();
                    lastNetworkSyncAt = lastAttemptPushAt;
                    clearSyncBlock();
                }
                debugSync('pre_navigation_attempt_flush_result', {
                    ok: Boolean(result?.ok),
                    status: result?.status || 0,
                    error: result?.error || ''
                });
            })
            .catch((error) => {
                debugSync('pre_navigation_attempt_flush_failed', {
                    error: error && error.message ? String(error.message) : String(error || '')
                });
            });
    }

    async function pullStatistics(questions) {
        const context = getCourseContext();
        const queryPayload = {
            context,
            client: getClientMeta(),
            questionKeys: questions.map((question) => question.questionKey),
            questions: questions.map((question) => {
                const answers = openeduShared.queryAnswers(question.options).map(sanitizeAnswerText).filter(Boolean);
                return {
                    questionKey: question.questionKey,
                    prompt: sanitizeQuestionPromptText(question.prompt, answers),
                    answers,
                    questionType: question.questionType || 'unknown',
                    questionFingerprint: question.questionFingerprint || '',
                    parserSource: question.parserSource || 'live_dom',
                    parseConfidence: Number(question.parseConfidence || 0),
                    course: resolveCourseRefForQuestion(question)
                };
            })
        };

        debugSync('pull_statistics_payload', {
            context,
            questionCount: queryPayload.questionKeys.length,
            questionKeys: queryPayload.questionKeys
        });

        const result = await postQuestionBatches(openeduApiPrefix() + '/openedu/solutions/query', queryPayload, 1);
        const statsByQuestion = result?.data?.statsByQuestion;
        const statsKeys = statsByQuestion && typeof statsByQuestion === 'object' ? Object.keys(statsByQuestion) : [];
        const nonEmptyStatsKeys = statsKeys.filter((key) => {
            const entry = statsByQuestion?.[key];
            const verifiedCount = Array.isArray(entry?.verifiedAnswers) ? entry.verifiedAnswers.length : 0;
            const incorrectCount = Array.isArray(entry?.incorrectAnswers) ? entry.incorrectAnswers.length : 0;
            const fallbackCount = Array.isArray(entry?.fallbackAnswers) ? entry.fallbackAnswers.length : 0;
            return verifiedCount > 0 || incorrectCount > 0 || fallbackCount > 0;
        });
        debugSync('pull_statistics_result', {
            ok: result.ok,
            status: result.status,
            error: result.error || '',
            statsKeys: statsKeys.length,
            nonEmptyStatsKeys: nonEmptyStatsKeys.length
        });
        return result;
    }

    function locateQuestionBlock(question) {
        if (question?.fromVirtualContent) {
            if (isHtmlElement(question.liveRoot) && question.liveRoot.isConnected) {
                return question.liveRoot;
            }

            const virtualHost = question.ownerDocument?.__PARAMEXT_VIRTUAL_HOST;
            if (isHtmlElement(virtualHost) && virtualHost.isConnected) {
                return virtualHost;
            }
        }

        if (isHtmlElement(question.root) && question.root.isConnected) {
            return question.root;
        }

        if (isHtmlElement(question.liveRoot) && question.liveRoot.isConnected) {
            return question.liveRoot;
        }

        const virtualHost = question.ownerDocument?.__PARAMEXT_VIRTUAL_HOST;
        if (isHtmlElement(virtualHost) && virtualHost.isConnected) {
            return virtualHost;
        }

        const doc = question.ownerDocument || document;

        const byKey = question.domSelector ? doc.querySelector(question.domSelector) : null;
        if (isHtmlElement(byKey)) {
            return byKey;
        }

        if (question.domId) {
            const byDataId = doc.querySelector('[data-problem-id="' + question.domId.replace(/"/g, '\\"') + '"]');
            if (isHtmlElement(byDataId)) {
                return byDataId;
            }

            const byId = doc.getElementById(question.domId);
            if (isHtmlElement(byId)) {
                return byId;
            }
        }

        return null;
    }

    function matchesQuestionReference(candidate, reference) {
        if (typeof openeduShared.matchesQuestionReference === 'function') {
            return openeduShared.matchesQuestionReference(candidate, reference);
        }

        return String(candidate?.questionKey || '') === String(reference?.questionKey || '');
    }

    function findQuestionByReference(questions, reference) {
        const list = Array.isArray(questions) ? questions : [];
        return list.find((question) => matchesQuestionReference(question, reference)) || null;
    }

    function findQuestionByExactOrReference(questions, reference) {
        const list = Array.isArray(questions) ? questions : [];
        if (!reference || !list.length) return null;
        const refKey = String(reference.questionKey || reference.id || '').trim();
        const refFrameId = String(reference.frameId || '').trim();
        const refDomId = String(reference.domId || '').trim();

        if (refKey && refFrameId && refDomId) {
            const exact = list.find((q) => String(q?.questionKey || '') === refKey && String(q?.frameId || '') === refFrameId && String(q?.domId || '') === refDomId);
            if (exact) return exact;
        }
        if (refKey && refDomId) {
            const byDom = list.find((q) => String(q?.questionKey || '') === refKey && String(q?.domId || '') === refDomId);
            if (byDom) return byDom;
        }
        if (refKey && refFrameId) {
            const byFrame = list.find((q) => String(q?.questionKey || '') === refKey && String(q?.frameId || '') === refFrameId);
            if (byFrame) return byFrame;
        }
        if (refDomId) {
            const byDomOnly = list.find((q) => String(q?.domId || '') === refDomId);
            if (byDomOnly) return byDomOnly;
        }
        return findQuestionByReference(list, reference);
    }

    function getTopFrameIframeSourceKey(event) {
        const explicitFrameId = collapseWhitespace(event?.data?.frameId || '');
        if (explicitFrameId) {
            return explicitFrameId;
        }

        const source = event?.source;
        if (source && (typeof source === 'object' || typeof source === 'function')) {
            if (!topFrameIframeSourceIds.has(source)) {
                topFrameIframeSnapshotSeq += 1;
                topFrameIframeSourceIds.set(source, 'frame-source-' + String(topFrameIframeSnapshotSeq));
            }
            return topFrameIframeSourceIds.get(source);
        }

        topFrameIframeSnapshotSeq += 1;
        return 'frame-unknown-' + String(topFrameIframeSnapshotSeq);
    }

    function mergeStatsEntryForIframeAggregate(previous, next) {
        if (!previous) {
            return buildMergedStatsEntry(next, Boolean(next?.localOnly));
        }

        return {
            completedCount: Math.max(
                Number(previous.completedCount || 0),
                Number(next?.completedCount || 0)
            ),
            verifiedAnswers: mergeAnswerStatsLists(previous.verifiedAnswers, next?.verifiedAnswers),
            incorrectAnswers: mergeAnswerStatsLists(previous.incorrectAnswers, next?.incorrectAnswers),
            fallbackAnswers: mergeAnswerStatsLists(previous.fallbackAnswers, next?.fallbackAnswers),
            localOnly: Boolean(previous.localOnly) && Boolean(next?.localOnly),
            matchSource: [previous.matchSource, next?.matchSource].includes("course_fallback") ? "course_fallback" : previous.matchSource || next?.matchSource,
            error: next?.error || previous.error,
            status: next?.status || previous.status,
            similarMatch: Boolean(previous.similarMatch) || Boolean(next?.similarMatch),
            matchedBy: previous.matchedBy || next?.matchedBy || '',
            matchedQuestionKey: previous.matchedQuestionKey || next?.matchedQuestionKey || '',
            matchedScore: Math.max(Number(previous.matchedScore || 0), Number(next?.matchedScore || 0))
        };
    }

    function rebuildTopFrameIframeAggregate(now) {
        const currentTime = Number(now || Date.now());
        const maxAgeMs = 180000;
        const questions = [];
        const stats = {};
        let latestSyncAt = 0;

        for (const [key, snapshot] of topFrameIframeSnapshots.entries()) {
            const updatedAt = Number(snapshot?.updatedAt || 0);
            if (updatedAt > 0 && currentTime - updatedAt > maxAgeMs) {
                topFrameIframeSnapshots.delete(key);
                continue;
            }

            latestSyncAt = Math.max(latestSyncAt, updatedAt);
            (Array.isArray(snapshot?.questions) ? snapshot.questions : []).forEach((question) => {
                questions.push(question);
            });

            const snapshotStats = snapshot?.stats && typeof snapshot.stats === 'object'
                ? snapshot.stats
                : {};
            Object.keys(snapshotStats).forEach((questionKey) => {
                stats[questionKey] = mergeStatsEntryForIframeAggregate(stats[questionKey], snapshotStats[questionKey]);
            });
        }

        topFrameIframeQuestions = questions;
        topFrameIframeStats = stats;
        topFrameIframeSyncAt = latestSyncAt;
        const snapshots = [...topFrameIframeSnapshots.values()];
        const failures = snapshots.filter(s => s.result && (!s.result.ok || s.result.isolated?.length));
        shadowResult = failures[0]?.result || snapshots.find(s => s.result)?.result || null;
        const dates = snapshots.map(s => new Date(s.cachedAt || 0).getTime()).filter(Boolean);
        shadowCachedAt = dates.length ? new Date(Math.min(...dates)) : null;
        shadowUnsupported = snapshots.some(s => s.unsupported);
        rateLimitUntil = Math.max(0, ...snapshots.map(s => s.retryAt || 0));
    }

    function updateTopFrameIframeSnapshot(event) {
        const now = Date.now();
        const sourceKey = getTopFrameIframeSourceKey(event);
        topFrameIframeSnapshots.set(sourceKey, {
            updatedAt: now,
            sourceWindow: event?.source || null,
            retryAt: Number(event.data.rateLimitUntil || 0), result: event.data.result || null, cachedAt: event.data.cachedAt || null, unsupported: Boolean(event.data.unsupported),
            stats: event?.data?.stats && typeof event.data.stats === 'object' ? event.data.stats : {},
            questions: Array.isArray(event?.data?.questions) ? event.data.questions : []
        });
        rebuildTopFrameIframeAggregate(now);
    }

    function clearTopFrameIframeSnapshots(source) {
        if (!isTopFrame) {
            return;
        }

        topFrameIframeSnapshots.clear();
        topFrameIframeQuestions = null;
        topFrameIframeStats = null;
        topFrameIframeSyncAt = 0;
        debugSync('top_iframe_snapshots_cleared', {
            source: String(source || 'unknown')
        });
    }

    function getQuestionInstanceKey(question) {
        if (!question) return '';
        return String(question.frameId || 'top') + '::' + String(question.domId || '') + '::' + String(question.questionKey || '');
    }

    function getTopFrameCombinedState(localStats, localQuestions) {
        const localList = Array.isArray(localQuestions) ? localQuestions : [];
        if (!isTopFrame) {
            return {
                stats: localStats && typeof localStats === 'object' ? localStats : {},
                questions: localList
            };
        }
        const iframeList = Array.isArray(topFrameIframeQuestions) ? topFrameIframeQuestions : [];
        if (!localList.length && iframeList.length) {
            return {
                stats: topFrameIframeStats && typeof topFrameIframeStats === 'object' ? topFrameIframeStats : {},
                questions: iframeList
            };
        }
        if (!iframeList.length) {
            return {
                stats: localStats && typeof localStats === 'object' ? localStats : {},
                questions: localList
            };
        }
        const mergedQuestions = [];
        const seen = new Set();
        localList.forEach((q) => {
            const k = getQuestionInstanceKey(q);
            if (!seen.has(k)) {
                seen.add(k);
                mergedQuestions.push(q);
            }
        });
        iframeList.forEach((q) => {
            const k = getQuestionInstanceKey(q);
            if (!seen.has(k)) {
                seen.add(k);
                mergedQuestions.push(q);
            }
        });
        const mergedStats = {};
        const srcLocal = localStats && typeof localStats === 'object' ? localStats : {};
        const srcIframe = topFrameIframeStats && typeof topFrameIframeStats === 'object' ? topFrameIframeStats : {};
        Object.keys(srcLocal).forEach((qk) => {
            mergedStats[qk] = srcLocal[qk];
        });
        Object.keys(srcIframe).forEach((qk) => {
            mergedStats[qk] = mergedStats[qk]
                ? mergeStatsEntryForIframeAggregate(mergedStats[qk], srcIframe[qk])
                : srcIframe[qk];
        });
        return { stats: mergedStats, questions: mergedQuestions };
    }

    const CROSS_FRAME_APPLY_TIMEOUT_MS = 4000;
    let crossFrameApplyTimeoutMs = CROSS_FRAME_APPLY_TIMEOUT_MS;
    let crossFrameApplySeq = 0;
    const pendingCrossFrameApplies = new Map();
    const pendingCrossFrameUndos = new Map();
    const pendingCrossFrameScrolls = new Map();
    let capturePortClient = null;

    function broadcastClosePopoversToChildFrames() {
        if (!isTopFrame) return;
        const frames = Array.from(document.querySelectorAll('iframe, frame'));
        frames.forEach((frame) => {
            try {
                if (frame.contentWindow && typeof frame.contentWindow.postMessage === 'function') {
                    frame.contentWindow.postMessage({ type: 'PARAMEXT_OPENEDU_CLOSE_POPOVERS' }, frameOrigin(frame));
                }
            } catch (_) {}
        });
    }

    function installCrossDocumentPopoverCloseBridge() {
        if (!isTopFrame) return;
        monitor(document, 'pointerdown', (event) => {
            if (!isOpeneduPlatformEnabled()) return;
            const path = typeof event.composedPath === 'function' ? event.composedPath() : [event.target];
            const insideMooDuSh = path.some(node => node?.matches?.(PARAMEXT_WIDGET_SELECTOR));
            if (insideMooDuSh) return;
            broadcastClosePopoversToChildFrames();
        }, true);
        monitor(document, 'keydown', (event) => {
            if (!isOpeneduPlatformEnabled()) return;
            if (event.key !== 'Escape' || event.repeat || event.isComposing) return;
            const path = typeof event.composedPath === 'function' ? event.composedPath() : [event.target];
            const inEditable = path.some((node) => node?.matches?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])'));
            if (inEditable || window.MoodushStickUI?.isEditableEventTarget(event)) return;
            const openDlg = document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]');
            if (openDlg && !openDlg.closest(PARAMEXT_WIDGET_SELECTOR)) return;
            broadcastClosePopoversToChildFrames();
        }, true);
    }

    function handleCrossFrameScrollResult(event) {
        const data = event?.data;
        if (!data || data.type !== 'paramext-openedu-scroll-result') {
            return;
        }
        const requestId = String(data.requestId || '').trim();
        if (!requestId) return;
        const record = pendingCrossFrameScrolls.get(requestId);
        if (!record || record.settled) return;
        if (!event.source || !record.sentWindows.has(event.source)) return;
        const respFrameId = String(data.frameId || '').trim();
        if (record.targetFrameId && respFrameId && respFrameId !== record.targetFrameId) {
            return;
        }
        if (data.ok === true || data.found === true) {
            record.settle({
                ok: true,
                found: true,
                frameId: respFrameId,
                offsetTopInFrame: Number.isFinite(Number(data.offsetTopInFrame)) ? Number(data.offsetTopInFrame) : 0,
                targetHeight: Number.isFinite(Number(data.targetHeight)) ? Number(data.targetHeight) : 0
            });
            return;
        }
        if (record.targetFrameId) {
            record.settle({ ok: false, found: false, frameId: respFrameId });
            return;
        }
        record.respondedWindows.add(event.source);
        if (record.respondedWindows.size >= record.sentWindows.size) {
            record.settle({ ok: false, found: false, frameId: respFrameId });
        }
    }

    function handleCrossFrameUndoResult(event) {
        const data = event?.data;
        if (!data || data.type !== 'paramext-openedu-undo-result') {
            return;
        }
        const requestId = String(data.requestId || '').trim();
        if (!requestId) return;
        const record = pendingCrossFrameUndos.get(requestId);
        if (!record || record.settled) return;
        if (!event.source || !record.sentWindows.has(event.source)) return;
        const respFrameId = String(data.frameId || '').trim();
        if (record.targetFrameId && respFrameId && respFrameId !== record.targetFrameId) {
            return;
        }
        if (data.ok === true || data.partial === true || record.targetFrameId) {
            record.settle({
                ok: data.ok === true,
                partial: data.partial === true,
                reason: String(data.reason || ''),
                message: String(data.message || ''),
                restoredQuestionIds: Array.isArray(data.restoredQuestionIds) ? data.restoredQuestionIds : [],
                failedCount: Number.isFinite(Number(data.failedCount)) ? Number(data.failedCount) : 0
            });
            return;
        }
        record.respondedWindows.add(event.source);
        if (record.respondedWindows.size >= record.sentWindows.size) {
            record.settle({ ok: false, reason: String(data.reason || 'failed'), message: String(data.message || '') });
        }
    }

    function requestCrossFrameUndo(frameId, frameUndoToken) {
        const frames = document.querySelectorAll('iframe, frame');
        if (!frames.length || !frameUndoToken) {
            return Promise.resolve({ ok: false, reason: 'missing_frame' });
        }
        const requestId = 'undo_' + frameSyncId + '_' + (++crossFrameApplySeq) + '_' + Date.now();
        const targetFrameId = String(frameId || '').trim();
        const sentWindows = new Set();
        frames.forEach((frame) => {
            try {
                if (frame.contentWindow && typeof frame.contentWindow.postMessage === 'function') {
                    frame.contentWindow.postMessage({
                        type: 'PARAMEXT_UNDO_APPLY',
                        requestId,
                        frameId: targetFrameId,
                        frameUndoToken
                    }, frameOrigin(frame));
                    sentWindows.add(frame.contentWindow);
                }
            } catch (_) {}
        });
        if (!sentWindows.size) {
            return Promise.resolve({ ok: false, reason: 'missing_frame' });
        }
        const timeoutMs = Math.max(10, Number(crossFrameApplyTimeoutMs) || CROSS_FRAME_APPLY_TIMEOUT_MS);
        return new Promise((resolve) => {
            const record = {
                requestId,
                targetFrameId,
                sentWindows,
                respondedWindows: new Set(),
                settled: false,
                timerId: null,
                settle(res) {
                    if (this.settled) return;
                    this.settled = true;
                    if (this.timerId) {
                        clearTimeout(this.timerId);
                        this.timerId = null;
                    }
                    pendingCrossFrameUndos.delete(requestId);
                    resolve(res || { ok: false });
                }
            };
            record.timerId = setTimeout(() => record.settle({ ok: false, reason: 'timeout' }), timeoutMs);
            pendingCrossFrameUndos.set(requestId, record);
        });
    }

    function handleCrossFrameApplyResult(event) {
        const data = event?.data;
        if (!data || data.type !== 'paramext-openedu-apply-result') {
            return;
        }
        const requestId = String(data.requestId || '').trim();
        if (!requestId) {
            return;
        }
        const record = pendingCrossFrameApplies.get(requestId);
        if (!record || record.settled) {
            return;
        }
        if (!event.source || !record.sentWindows.has(event.source)) {
            return;
        }
        const respFrameId = String(data.frameId || '').trim();
        const detailed = {
            ok: data.ok === true,
            frameId: respFrameId,
            applied: Number.isFinite(Number(data.applied)) ? Number(data.applied) : (data.ok === true ? 1 : 0),
            total: Number.isFinite(Number(data.total)) ? Number(data.total) : 1,
            skipped: Boolean(data.skipped),
            reason: String(data.reason || ''),
            frameUndoToken: String(data.frameUndoToken || ''),
            replacedExisting: Boolean(data.replacedExisting),
            appliedTargets: Array.isArray(data.appliedTargets) ? data.appliedTargets : [],
            appliedAnswerIds: Array.isArray(data.appliedAnswerIds) ? data.appliedAnswerIds : []
        };
        if (record.targetFrameId) {
            if (respFrameId !== record.targetFrameId) {
                return;
            }
            record.settle(detailed);
            return;
        }
        if (data.ok === true || data.skipped === true) {
            record.settle(detailed);
            return;
        }
        record.respondedWindows.add(event.source);
        if (record.respondedWindows.size >= record.sentWindows.size) {
            record.settle(detailed);
        }
    }

    function broadcastOpeneduMessageToChildFrames(payload) {
        let posted = false;
        const frames = document.querySelectorAll('iframe, frame');
        frames.forEach((frame) => {
            try {
                if (frame.contentWindow) {
                    frame.contentWindow.postMessage(payload, frameOrigin(frame));
                    posted = true;
                }
            } catch (_) {
                // Ignore inaccessible child frames.
            }
        });
        return posted;
    }

    function broadcastApplyMessageToChildFrames(payload, options) {
        const returnDetails = Boolean(options && options.detailed);
        const frames = document.querySelectorAll('iframe, frame');
        if (!frames.length) {
            return returnDetails ? Promise.resolve({ ok: false, applied: 0, total: 1 }) : false;
        }
        const requestId = String(payload?.requestId || '').trim()
            || ('apply_' + frameSyncId + '_' + (++crossFrameApplySeq) + '_' + Date.now());
        const targetFrameId = String(payload?.frameId || '').trim();
        const outboundPayload = Object.assign({}, payload, { requestId });
        const sentWindows = new Set();

        frames.forEach((frame) => {
            try {
                if (frame.contentWindow && typeof frame.contentWindow.postMessage === 'function') {
                    frame.contentWindow.postMessage(outboundPayload, frameOrigin(frame));
                    sentWindows.add(frame.contentWindow);
                }
            } catch (_) {
                // Ignore inaccessible child frames.
            }
        });

        if (sentWindows.size === 0) {
            return returnDetails ? Promise.resolve({ ok: false, applied: 0, total: 1 }) : false;
        }

        const timeoutMs = Math.max(10, Number(crossFrameApplyTimeoutMs) || CROSS_FRAME_APPLY_TIMEOUT_MS);
        return new Promise((resolve) => {
            const record = {
                requestId,
                targetFrameId,
                sentWindows,
                respondedWindows: new Set(),
                settled: false,
                timerId: null,
                settle(res) {
                    if (this.settled) {
                        return;
                    }
                    this.settled = true;
                    if (this.timerId) {
                        clearTimeout(this.timerId);
                        this.timerId = null;
                    }
                    pendingCrossFrameApplies.delete(requestId);
                    const normalized = (res && typeof res === 'object')
                        ? res
                        : { ok: res === true, applied: res === true ? 1 : 0, total: 1 };
                    resolve(returnDetails ? normalized : normalized.ok === true);
                }
            };
            record.timerId = setTimeout(() => {
                record.settle({ ok: false, applied: 0, total: 1, reason: 'timeout' });
            }, timeoutMs);
            pendingCrossFrameApplies.set(requestId, record);
        });
    }

    function requestApplyAnswers(question, answers, mode, applyMode = 'manual', matchSource, extraOptions) {
        if (!question) return false;
        if (!isOpeneduPlatformEnabled()) return false;
        question.applyMode = applyMode;
        question.matchSource = matchSource || (typeof shadowStats !== 'undefined' ? shadowStats[question.questionKey]?.matchSource : null) || question.matchSource || 'local';
        const skipIfAnswered = Boolean(extraOptions?.skipIfAnswered);
        const detailed = Boolean(extraOptions?.detailed);
        const expectedStateSignature = typeof extraOptions?.expectedStateSignature === 'string' ? extraOptions.expectedStateSignature : '';
        const expectedTargetFingerprint = typeof extraOptions?.expectedTargetFingerprint === 'string' ? extraOptions.expectedTargetFingerprint : '';
        const requireStateSignature = Boolean(extraOptions?.requireStateSignature);
        const isBulkApply = Boolean(extraOptions?.isBulkApply);

        if (question.fromVirtualContent || (isTopFrame && question.fromIframe)) {
            return isTopFrame
                ? broadcastApplyMessageToChildFrames({
                    type: 'PARAMEXT_APPLY_ANSWERS',
                    question: {
                        questionKey: question.questionKey,
                        domId: question.domId,
                        prompt: question.prompt,
                        options: Array.isArray(question.options) ? question.options : []
                    },
                    answers: Array.isArray(answers) ? answers : [],
                    applyMode: question.applyMode, matchSource: question.matchSource,
                    mode: typeof mode === 'string' ? mode : 'add',
                    skipIfAnswered,
                    expectedStateSignature,
                    expectedTargetFingerprint,
                    requireStateSignature,
                    isBulkApply,
                    frameId: question.frameId || ''
                }, { detailed })
                : false;
        }

        if (skipIfAnswered && questionHasAnyUserAnswer(question)) {
            return detailed ? { ok: false, skipped: true, reason: 'already_answered', applied: 0, total: Math.max(1, Array.isArray(answers) ? answers.length : 1) } : false;
        }

        return applyAnswersToQuestion(question, answers, mode);
    }

    function canonicalChoiceText(value) {
        const sanitized = typeof sanitizeAnswerText === 'function' ? sanitizeAnswerText(value) : String(value || '');
        return normalizeText(sanitized).toLowerCase().replace(/ё/g, 'е')
            .replace(/[«»„“”"'‘’]/g, '').replace(/[—–]/g, '-')
            .replace(/\s*-\s*/g, '-').replace(/\s+([,.;:!?])/g, '$1')
            .replace(/[\s\u00a0\u202f]+/g, ' ').replace(/[.;,:!?]+$/g, '').trim();
    }


    function findInputForOption(block, option) {
        if (option.inputPath) {
            const byPath = getElementByPath(block, option.inputPath);
            if (byPath instanceof HTMLInputElement) {
                return byPath;
            }
        }

        if (option.inputId) {
            const direct = block.querySelector('#' + escapeSelector(option.inputId));
            if (direct instanceof HTMLInputElement) {
                return direct;
            }
        }

        // For text inputs, label-text matching doesn't apply
        // (the label is the prompt, not the answer text).
        if (option.inputType === 'text') {
            if (option.inputName) {
                const byName = block.querySelector('input[type="text"][name="' + escapeSelector(option.inputName) + '"], input[type="number"][name="' + escapeSelector(option.inputName) + '"]');
                if (byName instanceof HTMLInputElement) {
                    return byName;
                }
            }
            return null;
        }

        const expectedText = normalizeText(option.answerText);
        if (!expectedText) {
            return null;
        }

        const labels = block.querySelectorAll(OPTION_LABEL_SELECTOR);
        for (const label of labels) {
            const normalized = normalizeText(getOptionAnswerText(label, null));
            if (normalized !== expectedText) {
                continue;
            }

            const inputId = label.getAttribute('for') || '';
            if (inputId) {
                const byId = block.querySelector('#' + escapeSelector(inputId));
                if (byId instanceof HTMLInputElement) {
                    return byId;
                }
            }

            const nested = label.querySelector('input[type="radio"], input[type="checkbox"]');
            if (nested instanceof HTMLInputElement) {
                return nested;
            }
        }

        const cardItems = block.querySelectorAll('.card-item');
        for (const cardItem of cardItems) {
            if (!(cardItem instanceof HTMLElement)) {
                continue;
            }
            const cardInput = cardItem.querySelector('input[type="checkbox"], input[type="radio"]');
            if (!(cardInput instanceof HTMLInputElement)) {
                continue;
            }
            const cardText = normalizeText(getCardItemOptionText(cardItem, null, cardInput));
            if (cardText && cardText === expectedText) {
                return cardInput;
            }
        }

        const tableInputs = block.querySelectorAll('table input[type="checkbox"], table input[type="radio"]');
        for (let tidx = 0; tidx < tableInputs.length; tidx += 1) {
            const tableInput = tableInputs[tidx];
            if (!(tableInput instanceof HTMLInputElement)) {
                continue;
            }
            const tableText = normalizeText(getTableControlAnswerText(block, tableInput, tidx));
            if (tableText && tableText === expectedText) {
                return tableInput;
            }
        }

        const candidates = new Set();
        const expected = canonicalChoiceText(option.answerText);
        for (const label of labels) {
            if (!expected || canonicalChoiceText(getOptionAnswerText(label, null)) !== expected) continue;
            const id = label.getAttribute('for');
            const input = (id && block.querySelector('#' + escapeSelector(id)))
                || label.querySelector('input[type="radio"], input[type="checkbox"]')
                || (label.parentElement?.querySelectorAll('input[type="radio"], input[type="checkbox"]').length === 1
                    ? label.parentElement.querySelector('input[type="radio"], input[type="checkbox"]') : null);
            if (input instanceof HTMLInputElement) candidates.add(input);
        }
        return candidates.size === 1 ? [...candidates][0] : null;
    }

    function findSelectForOption(block, option) {
        if (option.inputPath) {
            const byPath = getElementByPath(block, option.inputPath);
            if (byPath instanceof HTMLSelectElement) {
                return byPath;
            }
        }

        if (option.inputId) {
            const direct = block.querySelector('#' + escapeSelector(option.inputId));
            if (direct instanceof HTMLSelectElement) {
                return direct;
            }
        }

        if (option.inputName) {
            const byName = block.querySelector('select[name="' + escapeSelector(option.inputName) + '"]');
            if (byName instanceof HTMLSelectElement) {
                return byName;
            }
        }

        return null;
    }

    function questionAllowsMultipleAnswers(block) {
        if (getMatchingTableData(block)) {
            return true;
        }
        if (getDragMatchingTableData(block)) {
            return true;
        }
        const multiSelects = block.querySelectorAll('select[multiple]');
        if (multiSelects.length > 0) {
            return true;
        }
        const multiInputSelects = block.matches?.(MULTI_INPUT_GROUP_SELECTOR)
            ? block.querySelectorAll('select')
            : block.querySelectorAll(MULTI_INPUT_GROUP_SELECTOR + ' select');
        if (multiInputSelects.length > 1) {
            return true;
        }
        const checkboxes = block.querySelectorAll('input[type="checkbox"]');
        const radios = block.querySelectorAll('input[type="radio"]');
        return checkboxes.length > 0 && radios.length === 0;
    }

    function dispatchInputState(input, checked) {
        if (!(input instanceof HTMLInputElement)) {
            return;
        }
        if (input.disabled) {
            return;
        }

        if (input.checked === checked) {
            return;
        }

        // CAPA binds checkbox readiness to click, not input/change. Native
        // activation changes the property and emits the expected events once.
        // It also respects disabled controls instead of editing a closed problem.
        input.click();
        if (input.checked === checked) {
            return;
        }

        // Fallback for custom styled checkbox wrappers (e.g. label.checkbox-label
        // or .card-item) where click handling is bound to the wrapping/associated label.
        const doc = input.ownerDocument || document;
        const associatedLabel = (input.id ? doc.querySelector('label[for="' + escapeSelector(input.id) + '"]') : null)
            || input.closest('label');
        if (associatedLabel instanceof HTMLElement) {
            associatedLabel.click();
        }
    }

    function dispatchAnswerMutationEvents(element) {
        if (!(element instanceof EventTarget)) {
            return;
        }

        ['input', 'change', 'keyup', 'blur'].forEach((eventName) => {
            try {
                element.dispatchEvent(new Event(eventName, { bubbles: true }));
            } catch (_) {
                // Some synthetic targets do not support every event type.
            }
        });
    }

    function refreshCapaAnswerState(block) {
        const wrapper = block?.closest('.problems-wrapper[data-url]');
        if (!wrapper) return;
        wrapper.dispatchEvent(new Event('PARAMEXT_CAPA_REFRESH', { bubbles: true }));
    }

    function notifyQuestionAnswerChanged(block, primaryControl) {
        if (!(block instanceof HTMLElement)) {
            return;
        }

        dispatchAnswerMutationEvents(primaryControl);
        refreshCapaAnswerState(block);
        const form = block.closest('form');
        dispatchAnswerMutationEvents(form);
        dispatchAnswerMutationEvents(block);

        setTimeout(() => {
            dispatchAnswerMutationEvents(primaryControl);
            dispatchAnswerMutationEvents(form);
        }, 60);
    }

    const highlightTimersByBlock = new Map();

    function clearQuestionHighlight(block) {
        const { timer, previous } = highlightTimersByBlock.get(block);
        clearTimeout(timer);
        previous.forEach(args => block.style.setProperty(...args));
        highlightTimersByBlock.delete(block);
    }

    function highlightQuestionBlock(block) {
        if (wandsHidden || !isHtmlElement(block)) {
            return;
        }
        const prevTimer = highlightTimersByBlock.get(block);
        if (prevTimer) {
            clearTimeout(prevTimer.timer);
        }
        const previous = prevTimer?.previous || ['outline', 'outline-offset'].map(property => [
            property, block.style.getPropertyValue(property), block.style.getPropertyPriority(property)
        ]);
        block.style.setProperty('outline', '2px solid #3a93ff');
        block.style.setProperty('outline-offset', '2px');
        const nextTimer = setTimeout(() => clearQuestionHighlight(block), 1600);
        highlightTimersByBlock.set(block, { timer: nextTimer, previous });
    }

    function resolveTargetOptions(options, targetAnswers) {
        const clean = value => normalizeText(sanitizeAnswerText(value).replace(/[«»“”"']/g, ''));
        const targets = Array.isArray(targetAnswers) ? targetAnswers : [];
        const resolved = [];
        const seen = new Set();
        let duplicateCount = 0;

        function optionMatchesText(option, expectedText) {
            if (!expectedText) {
                return false;
            }

            if (clean(option?.answerText || '') === expectedText) {
                return true;
            }

            return (Array.isArray(option?.answerAliases) ? option.answerAliases : [])
                .some((alias) => clean(alias) === expectedText);
        }

        targets.forEach((target) => {
            const expectedKey = String(target?.answerKey || '').trim();
            const expectedText = clean(target?.answerText || target || '');

            let matched = null;
            if (expectedKey) {
                matched = options.find((option) => option.answerKey === expectedKey) || null;
            }
            if (!matched && expectedText) {
                const pairText = target?.cellLabel && target?.answerTitle ? clean(target.cellLabel + ': ' + target.answerTitle) : expectedText;
                const exactMatches = options.filter((option) => optionMatchesText(option, pairText));
                matched = exactMatches.find((option) => !seen.has(option.answerKey + '|' + clean(option.answerText)))
                    || exactMatches[0]
                    || null;
            }
            if (!matched) {
                const expected = canonicalChoiceText(target?.answerText || target || '');
                const matchesCanonical = (option) => {
                    if (!['radio', 'checkbox'].includes(option.inputType) || !expected) {
                        return false;
                    }
                    if (canonicalChoiceText(option.answerText) === expected) {
                        return true;
                    }
                    return (Array.isArray(option.answerAliases) ? option.answerAliases : [])
                        .some((alias) => canonicalChoiceText(alias) === expected);
                };
                const candidates = options.filter(matchesCanonical);
                if (candidates.length === 1) {
                    matched = candidates[0];
                }
            }
            if (!matched) {
                return;
            }

            const key = matched.answerKey + '|' + clean(matched.answerText);
            if (seen.has(key)) {
                duplicateCount += 1;
                return;
            }
            seen.add(key);
            const uiAnswerId = typeof target?._uiAnswerId === 'string' ? target._uiAnswerId : '';
            resolved.push(uiAnswerId ? Object.assign({}, matched, { _uiAnswerId: uiAnswerId }) : matched);
        });

        resolved.duplicateCount = duplicateCount;
        return resolved;
    }

    function countRequestedAnswers(targetAnswers) {
        return (Array.isArray(targetAnswers) ? targetAnswers : [])
            .filter((target) => {
                if (target && typeof target === 'object') {
                    return String(target.answerKey || target.answerText || target.text || target.value || '').trim();
                }
                return String(target || '').trim();
            })
            .length;
    }

    function optionMatchesImportedAnswer(option, target) {
        const expectedKey = String(target?.answerKey || '').trim();
        if (expectedKey && option?.answerKey === expectedKey) {
            return true;
        }

        const expectedText = normalizeText(target?.answerText || target?.text || target?.value || target || '');
        if (!expectedText) {
            return false;
        }

        if (normalizeText(option?.answerText || '') === expectedText) {
            return true;
        }

        return (Array.isArray(option?.answerAliases) ? option.answerAliases : [])
            .some((alias) => normalizeText(alias) === expectedText);
    }

    function resolveOrderedSelectTargets(block, options, targetAnswers) {
        const targets = Array.isArray(targetAnswers) ? targetAnswers : [];
        if (!(block instanceof HTMLElement) || targets.length === 0) {
            return [];
        }

        const selects = Array.from(block.querySelectorAll('select'))
            .filter((select) => select instanceof HTMLSelectElement);
        if (selects.length <= 1) {
            return [];
        }

        const resolved = [];
        const usedKeys = new Set();
        targets.forEach((target, index) => {
            const select = selects[index] || null;
            if (!(select instanceof HTMLSelectElement)) {
                return;
            }

            const match = options.find((option) => {
                if (usedKeys.has(option.answerKey)) {
                    return false;
                }
                return findSelectForOption(block, option) === select && optionMatchesImportedAnswer(option, target);
            });
            if (!match) {
                return;
            }
            usedKeys.add(match.answerKey);
            const uiAnswerId = typeof target?._uiAnswerId === 'string' ? target._uiAnswerId : '';
            resolved.push(uiAnswerId ? Object.assign({}, match, { _uiAnswerId: uiAnswerId }) : match);
        });

        return resolved;
    }

    function setNativeInputValue(input, value) {
        const proto = input instanceof HTMLTextAreaElement
            ? HTMLTextAreaElement.prototype
            : HTMLInputElement.prototype;
        const nativeSetter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        if (nativeSetter) {
            nativeSetter.call(input, value);
        } else {
            input.value = value;
        }
    }

    function normalizeMatchingTargetKey(value) {
        const decoded = decodeHtmlEntities(String(value || ''));
        const normalized = typeof openeduShared.normalizeMatchingText === 'function'
            ? openeduShared.normalizeMatchingText(decoded)
            : normalizeText(decoded);
        return normalizeText(
            String(normalized || '')
                .replace(/[«»“”„"']/g, '')
                .replace(/\s*[:/|]\s*/g, ': ')
                .replace(/(?::\s*){2,}/g, ': ')
        );
    }

    function matchingTargetMatchesImportedText(target, rawText) {
        const expected = normalizeMatchingTargetKey(rawText);
        if (!expected) {
            return true;
        }
        const loose = (val) => String(normalizeMatchingTargetKey(val) || '')
            .replace(/[.,;!?…—–-]+/g, ' ')
            .replace(/(?::\s*){2,}/g, ': ')
            .replace(/\s+/g, ' ')
            .trim();
        const expectedLoose = loose(rawText);

        const rowOnly = target?.cellLabel && String(target.cellLabel).includes(' / ')
            ? String(target.cellLabel).split(' / ')[0].trim()
            : '';
        const rawVariants = [
            target?.answerText,
            target?.answerText && typeof normalizeQuestionOptionText === 'function' ? normalizeQuestionOptionText(target.answerText) : '',
            target?.answerText && typeof sanitizeAnswerText === 'function' ? sanitizeAnswerText(target.answerText) : '',
            target?.answerTitle,
            target?.cellLabel,
            [target?.cellLabel, target?.answerTitle].filter(Boolean).join(': '),
            rowOnly && target?.answerTitle ? (rowOnly + ': ' + target.answerTitle) : ''
        ].filter(Boolean);

        return rawVariants.some((value) => (
            normalizeMatchingTargetKey(value) === expected
            || (expectedLoose && loose(value) === expectedLoose)
        ));
    }

    function getMatchingCellInfo(initialData, cellId) {
        const table = Array.isArray(initialData?.table) ? initialData.table : [];
        const targetId = String(cellId || '').trim();
        if (!targetId) {
            return null;
        }

        for (let rowIndex = 0; rowIndex < table.length; rowIndex += 1) {
            const row = table[rowIndex];
            if (!Array.isArray(row)) {
                continue;
            }

            for (let colIndex = 0; colIndex < row.length; colIndex += 1) {
                const cell = row[colIndex];
                if (!cell || typeof cell !== 'object' || String(cell.id || '') !== targetId) {
                    continue;
                }

                const rowFixedTexts = row
                    .filter((candidate) => candidate && candidate.isFixed)
                    .map((candidate) => {
                        const values = Array.isArray(candidate.value) ? candidate.value : [];
                        const raw = values.join(' ');
                        return typeof openeduShared.normalizeMatchingText === 'function'
                            ? openeduShared.normalizeMatchingText(raw)
                            : normalizeQuestionOptionText(raw);
                    })
                    .filter(Boolean);

                return {
                    cellId: targetId,
                    rowIndex,
                    colIndex,
                    rowFixedText: rowFixedTexts[0] || '',
                    rowFixedTexts
                };
            }
        }

        return null;
    }

    function getMatchingTableModelSize(initialData) {
        const table = Array.isArray(initialData?.table) ? initialData.table : [];
        return {
            rowCount: table.length,
            colCount: table.reduce((max, row) => Array.isArray(row) ? Math.max(max, row.length) : max, 0)
        };
    }

    function isElementVisibleEnough(element) {
        if (!(element instanceof Element)) {
            return false;
        }

        const style = element.ownerDocument?.defaultView?.getComputedStyle
            ? element.ownerDocument.defaultView.getComputedStyle(element)
            : null;
        if (style && (style.display === 'none' || style.visibility === 'hidden')) {
            return false;
        }

        const rect = typeof element.getBoundingClientRect === 'function'
            ? element.getBoundingClientRect()
            : null;
        return !rect || rect.width > 0 || rect.height > 0 || Boolean(element.offsetParent);
    }

    function findMatchingElementById(root, id, attrNames) {
        if (!(root instanceof Element)) {
            return null;
        }

        const normalizedId = String(id || '').trim();
        if (!normalizedId) {
            return null;
        }

        const escaped = escapeSelector(normalizedId);
        const selectors = ['#' + escaped]
            .concat((Array.isArray(attrNames) ? attrNames : []).map((attr) => '[' + attr + '="' + escaped + '"]'));

        for (const selector of selectors) {
            const found = root.querySelector(selector);
            if (found instanceof HTMLElement && isElementVisibleEnough(found)) {
                return found;
            }
        }

        return null;
    }

    function findMatchingRenderedTable(matchingData) {
        const app = matchingData?.app;
        if (!(app instanceof HTMLElement)) {
            return null;
        }

        const size = getMatchingTableModelSize(matchingData.initialData);
        if (size.rowCount === 0 || size.colCount === 0) {
            return null;
        }

        const tables = Array.from(app.querySelectorAll('table'))
            .filter((table) => table instanceof HTMLTableElement && isElementVisibleEnough(table));
        const scored = tables
            .map((table) => {
                const rows = Array.from(table.rows || []);
                const maxCols = rows.reduce((max, row) => Math.max(max, Array.from(row.cells || [])
                    .reduce((sum, cell) => sum + Math.max(1, Number(cell.colSpan || 1)), 0)), 0);
                const rowScore = rows.length >= size.rowCount ? 2 : 0;
                const colScore = maxCols >= size.colCount ? 2 : 0;
                const exactScore = rows.length === size.rowCount && maxCols === size.colCount ? 2 : 0;
                return { table, score: rowScore + colScore + exactScore };
            })
            .filter((item) => item.score >= 4)
            .sort((a, b) => b.score - a.score);

        return scored[0]?.table || null;
    }

    function buildRenderedTableGrid(table) {
        if (!(table instanceof HTMLTableElement)) {
            return [];
        }

        const grid = [];
        Array.from(table.rows || []).forEach((row, rowIndex) => {
            if (!grid[rowIndex]) {
                grid[rowIndex] = [];
            }
            let colIndex = 0;
            Array.from(row.cells || []).forEach((cell) => {
                while (grid[rowIndex][colIndex]) {
                    colIndex += 1;
                }
                const rowSpan = Math.max(1, Number(cell.rowSpan || 1));
                const colSpan = Math.max(1, Number(cell.colSpan || 1));
                for (let ridx = 0; ridx < rowSpan; ridx += 1) {
                    const targetRow = rowIndex + ridx;
                    if (!grid[targetRow]) {
                        grid[targetRow] = [];
                    }
                    for (let cidx = 0; cidx < colSpan; cidx += 1) {
                        grid[targetRow][colIndex + cidx] = cell;
                    }
                }
                colIndex += colSpan;
            });
        });
        return grid;
    }

    function findMatchingRenderedCellByModelPosition(matchingData, cellInfo) {
        if (!cellInfo) {
            return null;
        }

        const renderedTable = findMatchingRenderedTable(matchingData);
        const grid = buildRenderedTableGrid(renderedTable);
        const cell = grid[cellInfo.rowIndex]?.[cellInfo.colIndex] || null;
        return cell instanceof HTMLElement && isElementVisibleEnough(cell) ? cell : null;
    }

    function getSmallestExactTextElement(root, text) {
        if (!(root instanceof Element)) {
            return null;
        }

        const expected = normalizeMatchingTargetKey(text);
        if (!expected) {
            return null;
        }

        const candidates = Array.from(root.querySelectorAll('*'))
            .filter((node) => node instanceof HTMLElement)
            .filter((node) => !node.matches(PARAMEXT_WIDGET_SELECTOR))
            .filter((node) => isElementVisibleEnough(node))
            .filter((node) => normalizeMatchingTargetKey(textOf(node)) === expected);

        candidates.sort((a, b) => {
            const aChildren = a.children.length;
            const bChildren = b.children.length;
            if (aChildren !== bChildren) {
                return aChildren - bChildren;
            }
            return textOf(a).length - textOf(b).length;
        });

        return candidates[0] || null;
    }

    function getMatchingAnswerMoveElement(answerElement) {
        if (!(answerElement instanceof HTMLElement)) {
            return null;
        }
        if (answerElement.matches('.conf-item, .answer[id], [data-problem-type="answer"]')) {
            return answerElement;
        }

        let current = answerElement;
        while (current.parentElement && current.parentElement instanceof HTMLElement) {
            const parent = current.parentElement;
            const parentText = normalizeMatchingTargetKey(textOf(parent));
            const currentText = normalizeMatchingTargetKey(textOf(current));
            if (parentText !== currentText || parent.matches('td, th, tr, table, tbody, .adv-app, .matching_table, .conf-all-answers, .answers')) {
                break;
            }
            current = parent;
        }

        return current;
    }

    function findMatchingTableRowContainer(labelElement, rowText) {
        if (!(labelElement instanceof HTMLElement)) {
            return null;
        }

        const tableRow = labelElement.closest('tr');
        if (tableRow instanceof HTMLElement) {
            return tableRow;
        }

        let current = labelElement;
        const expected = normalizeMatchingTargetKey(rowText);
        while (current && current.parentElement) {
            const parent = current.parentElement;
            if (!(parent instanceof HTMLElement) || parent.matches('.adv-app')) {
                break;
            }

            const children = Array.from(parent.children).filter((child) => child instanceof HTMLElement);
            const hasLabelChild = children.some((child) => normalizeMatchingTargetKey(textOf(child)).includes(expected));
            if (children.length >= 2 && hasLabelChild) {
                return parent;
            }

            current = parent;
        }

        return null;
    }

    function findMatchingTableTargetCell(matchingData, target) {
        const app = matchingData?.app;
        if (!(app instanceof HTMLElement)) {
            return null;
        }

        const direct = findMatchingElementById(app, target?.cellId, [
            'data-id',
            'data-cell-id',
            'data-target-id',
            'data-value'
        ]);
        if (direct instanceof HTMLElement) {
            return direct;
        }

        const cellInfo = getMatchingCellInfo(matchingData.initialData, target?.cellId);
        const renderedCell = findMatchingRenderedCellByModelPosition(matchingData, cellInfo);
        if (renderedCell instanceof HTMLElement) {
            return renderedCell;
        }

        const rowText = cellInfo?.rowFixedText || String(target?.cellLabel || '').split('/')[0] || '';
        const labelElement = getSmallestExactTextElement(app, rowText);
        const rowContainer = findMatchingTableRowContainer(labelElement, rowText);
        if (!(rowContainer instanceof HTMLElement)) {
            return null;
        }

        const rowCells = Array.from(rowContainer.children).filter((child) => child instanceof HTMLElement);
        if (cellInfo && rowCells[cellInfo.colIndex] instanceof HTMLElement) {
            return rowCells[cellInfo.colIndex];
        }

        const labelIndex = rowCells.findIndex((child) => child.contains(labelElement));
        const fallback = labelIndex >= 0 ? rowCells[labelIndex + 1] : null;
        return fallback instanceof HTMLElement ? fallback : null;
    }

    function findMatchingTableAnswerElement(matchingData, target) {
        const app = matchingData?.app;
        if (!(app instanceof HTMLElement)) {
            return null;
        }

        const direct = findMatchingElementById(app, target?.answerId, [
            'data-id',
            'data-answer-id',
            'data-source-id',
            'data-value'
        ]);
        if (direct instanceof HTMLElement) {
            return getMatchingAnswerMoveElement(direct);
        }

        const byText = getSmallestExactTextElement(app, target?.answerTitle || '');
        return getMatchingAnswerMoveElement(byText);
    }

    function syncMatchingTableVisualAnswers(matchingData, targets, mode, isSinglePerCell) {
        if (!matchingData?.app || !Array.isArray(targets) || targets.length === 0) {
            return false;
        }

        const bank = matchingData.app.querySelector('.conf-all-answers, .answers');
        const itemSelector = '.conf-item[id], .answer[id], [data-problem-type="answer"][id]';
        if (mode === 'set-all' && bank instanceof HTMLElement) {
            const targetByAnswerId = new Map(targets.map((t) => [String(t.answerId || ''), String(t.cellId || '')]));
            const tableEl = matchingData.app.querySelector('table.conf-table, table.matching-table, table');
            if (tableEl instanceof HTMLTableElement) {
                Array.from(tableEl.rows || []).forEach((tr, rowIndex) => {
                    Array.from(tr.cells || []).forEach((cell, colIndex) => {
                        const cellId = String(cell.id || '').trim() || ('cell_r' + String(rowIndex) + '_c' + String(colIndex));
                        cell.querySelectorAll(itemSelector).forEach((item) => {
                            if (!(item instanceof HTMLElement)) {
                                return;
                            }
                            const expectedCellId = targetByAnswerId.get(String(item.id || ''));
                            if (!expectedCellId || cellId !== expectedCellId) {
                                bank.appendChild(item);
                            }
                        });
                    });
                });
            }
        }

        let movedCount = 0;
        targets.forEach((target) => {
            const cell = findMatchingTableTargetCell(matchingData, target);
            const answerElement = findMatchingTableAnswerElement(matchingData, target);
            if (!(cell instanceof HTMLElement) || !(answerElement instanceof HTMLElement)) {
                return;
            }
            if (isSinglePerCell && bank instanceof HTMLElement) {
                Array.from(cell.querySelectorAll(itemSelector)).forEach((existing) => {
                    if (existing instanceof HTMLElement && existing !== answerElement) {
                        bank.appendChild(existing);
                    }
                });
            }
            if (cell.contains(answerElement)) {
                movedCount += 1;
                return;
            }

            cell.appendChild(answerElement);
            movedCount += 1;
        });

        return movedCount > 0;
    }

    function resolveMatchingTargets(block, answers, options) {
        const matchingData = getMatchingTableData(block);
        if (!matchingData || typeof openeduShared.buildMatchingTablePairs !== 'function') {
            const empty = [];
            empty.failureReason = 'missing_input';
            return empty;
        }

        const matchSource = String(options?.matchSource || '').trim().toLowerCase();
        const strictTextOnly = Boolean(options?.strictTextOnly)
            || matchSource === 'fingerprint'
            || matchSource === 'course_fallback';
        const foldYo = (val) => String(val || '').replace(/ё/gi, 'е');
        const normLoose = (val) => String(normalizeMatchingTargetKey(val) || '')
            .replace(/[.,;!?…—–-]+/g, ' ')
            .replace(/(?::\s*){2,}/g, ': ')
            .replace(/\s+/g, ' ')
            .trim();

        const candidates = openeduShared.buildMatchingTablePairs(matchingData.initialData, {}, true);
        const cellRowIndexById = new Map();
        if (Array.isArray(matchingData.initialData?.table)) {
            matchingData.initialData.table.forEach((row, rowIndex) => {
                if (!Array.isArray(row)) {
                    return;
                }
                row.forEach((cell) => {
                    const cellId = String(cell?.id || '').trim();
                    if (cell && cell.isFixed === false && cellId) {
                        cellRowIndexById.set(cellId, rowIndex);
                    }
                });
            });
        }
        const isInterchangeableSameRowBucket = (poolItems) => {
            if (!Array.isArray(poolItems) || poolItems.length < 2) {
                return false;
            }
            let sharedRowIndex = null;
            for (const item of poolItems) {
                if (!item || !item.cellId || (item.cellLabel && item.cellLabel.includes(' / '))) {
                    return false;
                }
                const rowIdx = cellRowIndexById.get(item.cellId);
                if (typeof rowIdx !== 'number') {
                    return false;
                }
                if (sharedRowIndex === null) {
                    sharedRowIndex = rowIdx;
                } else if (sharedRowIndex !== rowIdx) {
                    return false;
                }
            }
            return true;
        };
        const byKey = new Map();
        const byText = new Map();
        const byTextLoose = new Map();
        const byRowLoose = new Map();
        const byTextFolded = new Map();
        const byTextLooseFolded = new Map();
        const byRowLooseFolded = new Map();
        const byAnswerTitle = new Map();
        const duplicateAnswerTitles = new Set();
        const uniqueCellIds = new Set();

        const addToIndex = (map, key, item) => {
            if (!key) return;
            let list = map.get(key);
            if (!list) {
                list = [];
                map.set(key, list);
            }
            if (!list.includes(item)) {
                list.push(item);
            }
        };

        candidates.forEach((candidate) => {
            const cellId = String(candidate.cellId || '').trim();
            const answerId = String(candidate.answerId || '').trim();
            const answerText = String(candidate.answerText || '').trim();
            if (!cellId || !answerId || !answerText) {
                return;
            }

            uniqueCellIds.add(cellId);
            const item = { cellId, answerId, answerText };
            item.answerTitle = String(candidate.answerTitle || '').trim();
            item.cellLabel = String(candidate.cellLabel || '').trim();
            byKey.set('match:' + cellId + ':' + answerId, item);

            const normalizedOptionVariant = typeof normalizeQuestionOptionText === 'function'
                ? normalizeQuestionOptionText(answerText)
                : '';
            const sanitizedVariant = typeof sanitizeAnswerText === 'function'
                ? sanitizeAnswerText(answerText)
                : '';
            const textVariants = [
                answerText,
                item.cellLabel && item.answerTitle ? (item.cellLabel + ': ' + item.answerTitle) : '',
                normalizedOptionVariant,
                sanitizedVariant
            ].filter(Boolean);

            textVariants.forEach((variant) => {
                const exactKey = normalizeMatchingTargetKey(variant);
                const looseKey = normLoose(variant);
                addToIndex(byText, exactKey, item);
                addToIndex(byTextLoose, looseKey, item);
                addToIndex(byTextFolded, foldYo(exactKey), item);
                addToIndex(byTextLooseFolded, foldYo(looseKey), item);
            });

            if (item.cellLabel && item.cellLabel.includes(' / ') && item.answerTitle) {
                const rowOnly = item.cellLabel.split(' / ')[0].trim();
                const rowKey = normLoose(rowOnly + ': ' + item.answerTitle);
                addToIndex(byRowLoose, rowKey, item);
                addToIndex(byRowLooseFolded, foldYo(rowKey), item);
            }

            const answerTitleKey = normalizeMatchingTargetKey(item.answerTitle);
            if (answerTitleKey) {
                if (byAnswerTitle.has(answerTitleKey)) {
                    duplicateAnswerTitles.add(answerTitleKey);
                } else {
                    byAnswerTitle.set(answerTitleKey, item);
                }
            }
        });
        duplicateAnswerTitles.forEach((key) => byAnswerTitle.delete(key));

        const answerList = Array.isArray(answers) ? answers : [];
        const extractRequestCellLabelKey = (answer) => {
            if (answer && typeof answer === 'object' && answer.cellLabel) {
                return normLoose(String(answer.cellLabel).trim());
            }
            const rawText = String(answer?.answerText || (typeof answer === 'string' ? answer : '') || '').trim();
            const colonIdx = rawText.indexOf(':');
            if (colonIdx > 0) {
                return normLoose(rawText.slice(0, colonIdx));
            }
            return '';
        };
        const requestedLiteralCounts = new Map();
        const requestedCellLabelCounts = new Map();
        answerList.forEach((answer) => {
            const rawText = String(answer?.answerText || (typeof answer === 'string' ? answer : '') || '').trim();
            const explicitPair = answer?.cellLabel && answer?.answerTitle
                ? (String(answer.cellLabel).trim() + ': ' + String(answer.answerTitle).trim())
                : rawText;
            const looseKey = normLoose(explicitPair);
            if (looseKey) {
                requestedLiteralCounts.set(looseKey, (requestedLiteralCounts.get(looseKey) || 0) + 1);
            }
            const cellLabelKey = extractRequestCellLabelKey(answer);
            if (cellLabelKey) {
                requestedCellLabelCounts.set(cellLabelKey, (requestedCellLabelCounts.get(cellLabelKey) || 0) + 1);
            }
        });
        const remainingLiteralCounts = new Map(requestedLiteralCounts);
        const remainingCellLabelCounts = new Map(requestedCellLabelCounts);

        const resolved = [];
        const seenTargets = new Set();
        const usedCells = new Set();
        let ambiguousCount = 0;
        let duplicateCount = 0;

        const lookupPairCandidates = (pairKey, loosePairKey) => {
            const literalTiers = [
                byText.get(pairKey),
                byTextLoose.get(loosePairKey),
                byRowLoose.get(loosePairKey)
            ];
            for (const tier of literalTiers) {
                if (tier && tier.length > 0) {
                    return { candidates: tier, folded: false };
                }
            }
            const foldedPairKey = foldYo(pairKey);
            const foldedLooseKey = foldYo(loosePairKey);
            const foldedTiers = [
                byTextFolded.get(foldedPairKey),
                byTextLooseFolded.get(foldedLooseKey),
                byRowLooseFolded.get(foldedLooseKey)
            ];
            for (const tier of foldedTiers) {
                if (tier && tier.length > 0) {
                    return { candidates: tier, folded: true };
                }
            }
            return { candidates: [], folded: false };
        };

        answerList.forEach((answer) => {
            const rawKey = String(answer?.answerKey || '').trim();
            const rawText = String(answer?.answerText || (typeof answer === 'string' ? answer : '') || '').trim();
            const hasExplicitPair = Boolean(answer?.cellLabel && answer?.answerTitle);
            const pairSource = hasExplicitPair
                ? (String(answer.cellLabel).trim() + ': ' + String(answer.answerTitle).trim())
                : rawText;
            const textKey = normalizeMatchingTargetKey(rawText);
            const pairKey = normalizeMatchingTargetKey(pairSource);
            const loosePairKey = normLoose(pairSource);
            const cellLabelKey = extractRequestCellLabelKey(answer);
            const remainingLiteral = loosePairKey ? (remainingLiteralCounts.get(loosePairKey) || 1) : 1;
            const remainingForCellLabel = cellLabelKey ? (remainingCellLabelCounts.get(cellLabelKey) || 1) : remainingLiteral;
            if (loosePairKey && remainingLiteralCounts.has(loosePairKey)) {
                remainingLiteralCounts.set(loosePairKey, Math.max(0, remainingLiteral - 1));
            }
            if (cellLabelKey && remainingCellLabelCounts.has(cellLabelKey)) {
                remainingCellLabelCounts.set(cellLabelKey, Math.max(0, remainingForCellLabel - 1));
            }

            if (!strictTextOnly) {
                const keyedMatch = byKey.get(rawKey);
                if (keyedMatch && (!rawText || matchingTargetMatchesImportedText(keyedMatch, rawText))) {
                    const targetKey = keyedMatch.cellId + '|' + keyedMatch.answerId;
                    if (seenTargets.has(targetKey)) {
                        duplicateCount += 1;
                        return;
                    }
                    seenTargets.add(targetKey);
                    usedCells.add(keyedMatch.cellId);
                    resolved.push(keyedMatch);
                    return;
                }
            }

            if (!pairKey && !loosePairKey) {
                return;
            }
            const { candidates: rawCandidates, folded } = lookupPairCandidates(pairKey, loosePairKey);
            if (rawCandidates.length === 1 && seenTargets.has(rawCandidates[0].cellId + '|' + rawCandidates[0].answerId)) {
                duplicateCount += 1;
                return;
            }
            const available = rawCandidates.filter((item) => !seenTargets.has(item.cellId + '|' + item.answerId));

            if (available.length === 0) {
                if (strictTextOnly) {
                    // If only answerTitle matches without cellLabel on a multi-cell table, treat as ambiguous instead of guessing.
                    const titleOnlyKey = normalizeMatchingTargetKey(answer?.answerTitle || rawText);
                    if (titleOnlyKey && uniqueCellIds.size > 1 && (byAnswerTitle.has(titleOnlyKey) || duplicateAnswerTitles.has(titleOnlyKey))) {
                        ambiguousCount += 1;
                    }
                    return;
                }
                const titleFallback = byAnswerTitle.get(textKey);
                if (!titleFallback) {
                    return;
                }
                const targetKey = titleFallback.cellId + '|' + titleFallback.answerId;
                if (seenTargets.has(targetKey)) {
                    duplicateCount += 1;
                    return;
                }
                seenTargets.add(targetKey);
                usedCells.add(titleFallback.cellId);
                resolved.push(titleFallback);
                return;
            }

            const unusedCellAvailable = available.filter((item) => !usedCells.has(item.cellId));
            const pool = unusedCellAvailable.length > 0 ? unusedCellAvailable : available;
            if (pool.length > 1) {
                const canUseSameRowBucket = !strictTextOnly
                    && !folded
                    && isInterchangeableSameRowBucket(pool)
                    && pool.length <= remainingForCellLabel;
                if (!canUseSameRowBucket) {
                    ambiguousCount += 1;
                    return;
                }
            }

            const match = pool[0];
            const targetKey = match.cellId + '|' + match.answerId;
            seenTargets.add(targetKey);
            usedCells.add(match.cellId);
            resolved.push(match);
        });

        resolved.ambiguousCount = ambiguousCount;
        resolved.duplicateCount = duplicateCount;
        resolved.failureReason = ambiguousCount > 0
            ? 'table_mapping_ambiguous'
            : (resolved.length === 0 ? 'no_targets_matched' : '');
        return resolved;
    }

    function countImportedAnswerTargets(answers) {
        return (Array.isArray(answers) ? answers : [])
            .filter((answer) => {
                if (answer && typeof answer === 'object') {
                    return String(answer.answerKey || answer.answerText || answer.answerTitle || answer.cellLabel || answer.text || answer.value || '').trim();
                }
                return String(answer || '').trim();
            }).length;
    }

    function applyMatchingTableAnswers(block, question, answers, mode) {
        const matchingData = getMatchingTableData(block);
        if (!matchingData || !matchingData.input) {
            question.applyResult = { applied: 0, total: Math.max(1, countImportedAnswerTargets(answers)), failureReason: 'missing_input' };
            return false;
        }
        if (matchingData.input.disabled) {
            question.applyResult = { applied: 0, total: Math.max(1, countImportedAnswerTargets(answers)), failureReason: 'disabled_controls' };
            return false;
        }

        const targets = resolveMatchingTargets(block, answers, { matchSource: question?.matchSource || '' });
        const rawRequestedCount = countImportedAnswerTargets(answers);
        const requestedTargetCount = Math.max(targets.length, rawRequestedCount - (targets.duplicateCount || 0));
        if (targets.failureReason === 'table_mapping_ambiguous') {
            question.applyResult = {
                applied: 0,
                total: Math.max(1, requestedTargetCount),
                failureReason: 'table_mapping_ambiguous'
            };
            debugSync('apply_answers_failed', {
                reason: 'table_mapping_ambiguous',
                questionKey: question?.questionKey || '',
                matchSource: question?.matchSource || '',
                requestedTargetCount,
                resolvedTargetCount: targets.length,
                ambiguousCount: targets.ambiguousCount || 0
            });
            return false;
        }
        if (targets.length === 0) {
            question.applyResult = {
                applied: 0,
                total: Math.max(1, requestedTargetCount),
                failureReason: 'no_targets_matched'
            };
            debugSync('apply_answers_failed', {
                reason: 'matching_targets_not_resolved',
                questionKey: question?.questionKey || ''
            });
            return false;
        }
        if (mode === 'set-all' && requestedTargetCount > targets.length) {
            question.applyResult = {
                applied: 0,
                total: requestedTargetCount,
                failureReason: 'no_targets_matched'
            };
            debugSync('apply_answers_failed', {
                reason: 'matching_targets_partially_resolved',
                questionKey: question?.questionKey || '',
                requestedTargetCount,
                resolvedTargetCount: targets.length
            });
            return false;
        }

        const current = parseOpenEduDataLiteral(matchingData.input.value || '') || {};
        const currentAnswer = current?.answer && typeof current.answer === 'object' ? current.answer : {};
        const currentValues = Object.values(currentAnswer);
        const hasStringValue = currentValues.some((v) => typeof v === 'string');
        const hasArrayValue = currentValues.some((v) => Array.isArray(v));
        const isSingleStringFormat = hasStringValue
            ? !hasArrayValue
            : (matchingData.initialData?.isMulti === false || matchingData.initialData?.settings?.is_multi === false);

        const nextAnswer = mode === 'set-all'
            ? {}
            : Object.fromEntries(Object.entries(currentAnswer).map(([cellId, answerIds]) => [
                cellId,
                Array.isArray(answerIds)
                    ? [...answerIds]
                    : (typeof answerIds === 'string' && answerIds.trim() ? [answerIds.trim()] : [])
            ]));
        const targetAnswerCounts = new Map();
        targets.forEach((t) => targetAnswerCounts.set(t.answerId, (targetAnswerCounts.get(t.answerId) || 0) + 1));
        targets.forEach((target) => {
            if (isSingleStringFormat || (targetAnswerCounts.get(target.answerId) || 0) === 1) {
                Object.keys(nextAnswer).forEach((otherCellId) => {
                    if (otherCellId === target.cellId || !Array.isArray(nextAnswer[otherCellId])) {
                        return;
                    }
                    const filtered = nextAnswer[otherCellId].filter((id) => id !== target.answerId);
                    if (filtered.length === 0) {
                        delete nextAnswer[otherCellId];
                    } else {
                        nextAnswer[otherCellId] = filtered;
                    }
                });
            }
            if (isSingleStringFormat) {
                nextAnswer[target.cellId] = [target.answerId];
                return;
            }
            if (!Array.isArray(nextAnswer[target.cellId])) {
                nextAnswer[target.cellId] = [];
            }
            if (!nextAnswer[target.cellId].includes(target.answerId)) {
                nextAnswer[target.cellId].push(target.answerId);
            }
        });

        const canSerializeAsString = isSingleStringFormat
            && Object.values(nextAnswer).every((ids) => Array.isArray(ids) && ids.length <= 1);
        const serializedAnswer = canSerializeAsString
            ? Object.fromEntries(Object.entries(nextAnswer).map(([cellId, ids]) => [cellId, ids[0] || '']))
            : nextAnswer;

        const isSinglePerCellVisual = isSingleStringFormat
            || Boolean(matchingData.isLegacy && matchingData.app?.querySelector?.('.conf-all-answers.ones'));
        setNativeInputValue(matchingData.input, JSON.stringify({ answer: serializedAnswer }));
        matchingData.input.dispatchEvent(new Event('input', { bubbles: true }));
        matchingData.input.dispatchEvent(new Event('change', { bubbles: true }));
        matchingData.input.dispatchEvent(new Event('blur', { bubbles: true }));
        const visualSynced = syncMatchingTableVisualAnswers(matchingData, targets, mode, isSinglePerCellVisual);
        const persistedParsed = parseOpenEduDataLiteral(matchingData.input.value || '');
        const persisted = persistedParsed && typeof persistedParsed === 'object' && persistedParsed.answer && typeof persistedParsed.answer === 'object'
            ? persistedParsed.answer
            : {};
        const persistedHas = (cellId, answerId) => {
            const val = persisted[cellId];
            return Array.isArray(val) ? val.includes(answerId) : String(val || '').trim() === answerId;
        };
        const persistedApplied = targets.filter(t => persistedHas(t.cellId, t.answerId)).length;
        const expectedTotal = Math.max(targets.length, requestedTargetCount);
        const expectedPairsByCell = new Map();
        targets.forEach((t) => {
            if (!expectedPairsByCell.has(t.cellId)) expectedPairsByCell.set(t.cellId, new Set());
            expectedPairsByCell.get(t.cellId).add(t.answerId);
        });
        const hasUnexpectedPersisted = mode === 'set-all' && Object.entries(persisted).some(([cellId, rawVal]) => {
            const vals = Array.isArray(rawVal) ? rawVal.filter(Boolean) : (String(rawVal || '').trim() ? [String(rawVal).trim()] : []);
            if (vals.length === 0) return false;
            const expectedSet = expectedPairsByCell.get(cellId);
            if (!expectedSet) return true;
            return vals.some((id) => !expectedSet.has(id));
        });
        const readbackMismatch = persistedApplied < targets.length || hasUnexpectedPersisted;
        const failureReason = readbackMismatch
            ? 'table_readback_mismatch'
            : (persistedApplied < expectedTotal ? 'partial_apply' : '');
        const appliedTargets = targets
            .filter((t) => persistedHas(t.cellId, t.answerId))
            .map((t) => ({
                answerKey: 'match:' + t.cellId + ':' + t.answerId,
                answerText: t.answerText,
                matchingCellId: t.cellId
            }));
        question.applyResult = {
            applied: readbackMismatch && hasUnexpectedPersisted ? Math.min(persistedApplied, Math.max(0, expectedTotal - 1)) : persistedApplied,
            total: expectedTotal,
            failureReason,
            appliedTargets
        };
        notifyQuestionAnswerChanged(block, matchingData.input);
        highlightQuestionBlock(block);
        debugSync(readbackMismatch ? 'apply_answers_failed' : 'apply_answers_success', {
            reason: failureReason || undefined,
            questionKey: question?.questionKey || '',
            mode: matchingData.isLegacy ? 'legacy-matching-table' : 'matching-table',
            visualSynced,
            selected: targets.map((item) => ({
                answerText: item.answerText,
                answerKey: 'match:' + item.cellId + ':' + item.answerId
            }))
        });
        return !readbackMismatch && question.applyResult.applied === question.applyResult.total;
    }

    function updateDragMatchingTextarea(dragData) {
        if (!dragData?.textarea) {
            return;
        }

        const answer = {};
        dragData.cells.forEach((cell) => {
            if (!(cell instanceof HTMLElement) || !cell.id) {
                return;
            }
            const ids = Array.from(cell.querySelectorAll('.dragAnswer[id]'))
                .map((node) => String(node.id || '').trim())
                .filter(Boolean);
            if (ids.length > 0) {
                answer[cell.id] = ids;
            }
        });

        setNativeInputValue(dragData.textarea, JSON.stringify({ answer }));
        dragData.textarea.dispatchEvent(new Event('input', { bubbles: true }));
        dragData.textarea.dispatchEvent(new Event('change', { bubbles: true }));
        dragData.textarea.dispatchEvent(new Event('blur', { bubbles: true }));
        notifyQuestionAnswerChanged(dragData.container, dragData.textarea);
    }

    function dispatchDragMatchingChange(target) {
        if (!(target instanceof HTMLElement)) {
            return;
        }
        target.dispatchEvent(new Event('input', { bubbles: true }));
        target.dispatchEvent(new Event('change', { bubbles: true }));
        target.dispatchEvent(new Event('blur', { bubbles: true }));
        target.dispatchEvent(new Event('sortupdate', { bubbles: true }));
        target.dispatchEvent(new Event('sortreceive', { bubbles: true }));
    }

    function applyDragMatchingTableAnswers(block, question, answers, mode) {
        const dragData = getDragMatchingTableData(block);
        if (!dragData) {
            return false;
        }

        const targets = resolveDragMatchingTargets(block, answers);
        if (targets.length === 0) {
            question.applyResult = { applied: 0, total: Math.max(1, countImportedAnswerTargets(answers)), failureReason: 'no_targets_matched' };
            debugSync('apply_answers_failed', {
                reason: 'drag_matching_targets_not_resolved',
                questionKey: question?.questionKey || ''
            });
            return false;
        }

        const targetCellIds = new Set(targets.map((target) => target.cellId));
        const targetAnswerIds = new Set(targets.map((target) => target.answerId));
        const modeName = typeof mode === 'string' ? mode : 'add';
        const isDragOrder = dragData.cells.length === 1 || targetCellIds.size === 1;
        if (modeName === 'set-all' && dragData.answerBank instanceof HTMLElement) {
            dragData.cells.forEach((cell) => {
                Array.from(cell.querySelectorAll('.dragAnswer[id]')).forEach((answerElement) => {
                    if (!(answerElement instanceof HTMLElement)) {
                        return;
                    }
                    if (isDragOrder || !targetAnswerIds.has(answerElement.id)) {
                        dragData.answerBank.appendChild(answerElement);
                    }
                });
            });
        }

        let movedCount = 0;
        targets.forEach((target) => {
            const cell = dragData.container.querySelector('#' + escapeSelector(target.cellId));
            const answerElement = dragData.container.querySelector('#' + escapeSelector(target.answerId));
            if (!(cell instanceof HTMLElement) || !(answerElement instanceof HTMLElement)) {
                return;
            }

            if (modeName === 'set-all' && !isDragOrder) {
                Array.from(cell.querySelectorAll('.dragAnswer[id]')).forEach((existing) => {
                    if (!(existing instanceof HTMLElement) || existing.id === target.answerId || !(dragData.answerBank instanceof HTMLElement)) {
                        return;
                    }
                    dragData.answerBank.appendChild(existing);
                });
            }

            if (!cell.contains(answerElement)) {
                cell.appendChild(answerElement);
                movedCount += 1;
            }
            dispatchDragMatchingChange(cell);
            dispatchDragMatchingChange(answerElement);
        });

        updateDragMatchingTextarea(dragData);
        const persisted = parseOpenEduDataLiteral(dragData.textarea?.value || '')?.answer || {};
        const dragApplied = targets.filter(t => persisted[t.cellId]?.includes(t.answerId) && dragData.container.querySelector('#' + escapeSelector(t.cellId))?.contains(dragData.container.querySelector('#' + escapeSelector(t.answerId)))).length;
        const dragTotal = Math.max(targets.length, countImportedAnswerTargets(answers));
        const dragFailureReason = dragApplied < targets.length
            ? 'table_readback_mismatch'
            : (dragApplied < dragTotal ? 'partial_apply' : '');
        question.applyResult = { applied: dragApplied, total: dragTotal, failureReason: dragFailureReason };
        highlightQuestionBlock(block);
        debugSync('apply_answers_success', {
            questionKey: question?.questionKey || '',
            mode: 'drag-table',
            movedCount,
            clearedCells: Array.from(targetCellIds),
            selected: targets.map((item) => ({
                answerText: item.answerText,
                answerKey: item.answerKey
            }))
        });
        return question.applyResult.applied === question.applyResult.total;
    }

    function applySelectAnswers(block, question, answers, mode) {
        const options = getAnswerOptions(block);
        const directTargets = resolveTargetOptions(options, answers);
        const orderedTargets = resolveOrderedSelectTargets(block, options, answers);
        const requestedCount = countRequestedAnswers(answers);
        const targets = requestedCount > 1
            && orderedTargets.length >= directTargets.length
            && orderedTargets.length >= Math.min(requestedCount, block.querySelectorAll('select').length)
            ? orderedTargets
            : directTargets;
        if (targets.length === 0) {
            question.applyResult = { applied: 0, total: Math.max(1, requestedCount), failureReason: 'no_targets_matched' };
            debugSync('apply_answers_failed', {
                reason: 'select_targets_not_resolved',
                questionKey: question?.questionKey || ''
            });
            return false;
        }

        const modeName = typeof mode === 'string' ? mode : 'add';
        const targetsBySelect = new Map();
        targets.forEach((target) => {
            const select = findSelectForOption(block, target);
            if (!(select instanceof HTMLSelectElement)) {
                return;
            }
            if (!targetsBySelect.has(select)) {
                targetsBySelect.set(select, []);
            }
            targetsBySelect.get(select).push(target);
        });

        if (targetsBySelect.size === 0) {
            question.applyResult = { applied: 0, total: Math.max(1, requestedCount), failureReason: 'missing_input' };
            debugSync('apply_answers_failed', {
                reason: 'select_not_found',
                questionKey: question?.questionKey || ''
            });
            return false;
        }

        let appliedCount = 0;
        let disabledSelects = 0;
        const appliedTargets = [];
        targetsBySelect.forEach((selectTargets, select) => {
            if (select.disabled) {
                disabledSelects += 1;
                return;
            }
            const targetValues = new Set();
            const targetTexts = new Set();
            selectTargets.forEach((target) => {
                const value = normalizeText(target?.inputValue || '');
                const text = normalizeText(target?.answerText || '');
                if (value) {
                    targetValues.add(value);
                }
                if (text) {
                    targetTexts.add(text);
                }
            });

            const optionNodes = Array.from(select.options || []).filter((item) => item instanceof HTMLOptionElement);
            const shouldSelectOption = (optionNode) => {
                if (isSelectPlaceholderOption(optionNode)) {
                    return false;
                }
                const optionValue = normalizeText(optionNode.value || '');
                const optionText = normalizeText(getSelectOptionAnswerText(optionNode));
                return targetValues.has(optionValue) || targetTexts.has(optionText);
            };

            let changed = false;
            if (select.multiple && modeName !== 'set-all') {
                optionNodes.forEach((optionNode) => {
                    if (shouldSelectOption(optionNode)) {
                        optionNode.selected = true;
                        changed = true;
                    }
                });
            } else if (select.multiple) {
                optionNodes.forEach((optionNode) => {
                    optionNode.selected = shouldSelectOption(optionNode);
                });
                changed = true;
            } else {
                const selectedOption = optionNodes.find((optionNode) => shouldSelectOption(optionNode)) || null;
                if (!selectedOption) {
                    return;
                }
                select.value = selectedOption.value;
                selectedOption.selected = true;
                changed = true;
            }

            if (!changed) {
                return;
            }
            select.dispatchEvent(new Event('input', { bubbles: true }));
            select.dispatchEvent(new Event('change', { bubbles: true }));
            select.dispatchEvent(new Event('blur', { bubbles: true }));
            if (optionNodes.filter(shouldSelectOption).length && optionNodes.every(o => o.selected === (shouldSelectOption(o) || (select.multiple && modeName !== 'set-all' && o.selected)))) {
                appliedCount++;
                selectTargets.forEach((t) => {
                    appliedTargets.push({
                        answerKey: t.answerKey || '',
                        answerText: t.answerText || '',
                        inputId: t.inputId || '',
                        inputName: t.inputName || '',
                        uiAnswerId: t._uiAnswerId || ''
                    });
                });
            }
            notifyQuestionAnswerChanged(block, select);
        });

        const questionSelectKeys = new Set(
            (Array.isArray(question?.options) ? question.options : [])
                .filter((o) => o && o.inputType === 'select')
                .map((o) => o.inputPath || o.inputName || o.inputId)
                .filter(Boolean)
        );
        const totalSelects = questionSelectKeys.size || targetsBySelect.size;
        const expectedSelects = Math.max(targetsBySelect.size, totalSelects);
        const selectFailureReason = appliedCount === expectedSelects
            ? ''
            : (appliedCount > 0
                ? 'partial_apply'
                : (disabledSelects > 0 && disabledSelects === targetsBySelect.size ? 'disabled_controls' : 'no_targets_matched'));
        question.applyResult = {
            applied: appliedCount,
            total: expectedSelects,
            failureReason: selectFailureReason,
            appliedTargets,
            appliedAnswerIds: appliedTargets.map((t) => t.uiAnswerId).filter(Boolean)
        };
        if (appliedCount !== question.applyResult.total) {
            debugSync('apply_answers_failed', {
                reason: 'select_option_not_found',
                questionKey: question?.questionKey || ''
            });
            return false;
        }

        highlightQuestionBlock(block);
        debugSync('apply_answers_success', {
            questionKey: question?.questionKey || '',
            mode: 'select',
            selectCount: appliedCount,
            selected: targets.map((item) => ({
                answerKey: item.answerKey,
                answerText: item.answerText
            }))
        });
        return true;
    }

    function waitForDomTick(timeoutMs = 20) {
        return new Promise((resolve) => {
            Promise.resolve().then(() => {
                setTimeout(resolve, Math.max(0, Math.min(50, Number(timeoutMs) || 0)));
            });
        });
    }

    function waitForVideoErrorRowChange(app, previousCount, timeoutMs = 250) {
        const current = app.querySelectorAll('.video-error').length;
        if (current !== previousCount) {
            return Promise.resolve(current);
        }
        return new Promise((resolve) => {
            let settled = false;
            let observer = null;
            let timer = 0;
            const finish = () => {
                if (settled) return;
                settled = true;
                if (observer) {
                    try { observer.disconnect(); } catch (_) {}
                }
                if (timer) clearTimeout(timer);
                resolve(app.querySelectorAll('.video-error').length);
            };
            if (typeof MutationObserver === 'function') {
                observer = new MutationObserver(() => {
                    if (app.querySelectorAll('.video-error').length !== previousCount) {
                        finish();
                    }
                });
                observer.observe(app, { childList: true, subtree: true });
            }
            Promise.resolve().then(() => {
                if (app.querySelectorAll('.video-error').length !== previousCount) {
                    finish();
                }
            });
            timer = setTimeout(finish, Math.max(10, Number(timeoutMs) || 250));
        });
    }

    function videoErrorEntryMatches(actual, expected, allowedTypeAliases) {
        if (!actual || !expected) {
            return false;
        }
        const expectedHasTime = expected.time !== undefined && expected.time !== null && String(expected.time).trim() !== '';
        if (expectedHasTime) {
            const actualHasTime = actual.time !== undefined && actual.time !== null && String(actual.time).trim() !== '';
            if (!actualHasTime) {
                return false;
            }
            const expNum = Number(expected.time);
            const actNum = Number(actual.time);
            const timeMatches = (Number.isFinite(expNum) && Number.isFinite(actNum))
                ? (actNum === expNum)
                : (String(actual.time).trim() === String(expected.time).trim());
            if (!timeMatches) {
                return false;
            }
        }
        const expectedType = normalizeText(expected.type || '');
        if (expectedType) {
            const actualType = normalizeText(actual.type || '');
            if (!actualType) {
                return false;
            }
            if (actualType !== expectedType && !(allowedTypeAliases && allowedTypeAliases.has(actualType))) {
                return false;
            }
        }
        return true;
    }

    async function applyVideoErrorsAppAnswers(block, question, answers, mode) {
        const videoData = getVideoErrorsAppData(block);
        if (!videoData) {
            question.applyResult = { applied: 0, total: 1, failureReason: 'unsupported_widget' };
            return false;
        }
        if (!(videoData.input instanceof HTMLInputElement || videoData.input instanceof HTMLTextAreaElement)) {
            question.applyResult = { applied: 0, total: 1, failureReason: 'missing_input' };
            return false;
        }
        if (videoData.input.disabled) {
            question.applyResult = { applied: 0, total: 1, failureReason: 'disabled_controls' };
            return false;
        }

        const requested = Array.isArray(answers) ? answers : [answers];
        let rawPayload = '';
        for (const item of requested) {
            if (item && typeof item === 'object' && 'answerText' in item) {
                const candidate = String(item.answerText ?? '').trim();
                if (candidate) {
                    rawPayload = candidate;
                    break;
                }
            } else if (item && typeof item === 'object' && ('time' in item || 'type' in item || 'category' in item)) {
                rawPayload = JSON.stringify(requested);
                break;
            } else {
                const candidate = String(item ?? '').trim();
                if (candidate) {
                    rawPayload = candidate;
                    break;
                }
            }
        }
        if (!rawPayload) {
            question.applyResult = { applied: 0, total: 1, failureReason: 'no_targets_matched' };
            return false;
        }

        // Strict JSON + schema validation BEFORE any DOM or input mutation.
        const canonicalEntries = validateVideoErrorsPayload(rawPayload);
        if (canonicalEntries === null) {
            question.applyResult = { applied: 0, total: 1, failureReason: 'no_targets_matched' };
            debugSync('apply_answers_failed', {
                reason: 'video_errors_invalid_payload',
                questionKey: question?.questionKey || ''
            });
            return false;
        }

        const canonicalJson = JSON.stringify(canonicalEntries);
        const modeName = typeof mode === 'string' ? mode : 'add';
        const deadline = Date.now() + 1500;
        let domRows = Array.from(videoData.app.querySelectorAll('.video-error'));

        // Adjust row count (supports both synchronous and async Vue nextTick DOM updates, including 0 rows for []).
        if (domRows.length < canonicalEntries.length) {
            const maxAdds = Math.min(20, canonicalEntries.length - domRows.length);
            for (let i = 0; i < maxAdds && Date.now() < deadline; i += 1) {
                const addBtn = videoData.app.querySelector('.add-error-button');
                if (!(addBtn instanceof HTMLElement)) {
                    break;
                }
                const beforeCount = domRows.length;
                addBtn.click();
                const remainingBudget = Math.max(20, Math.min(250, deadline - Date.now()));
                const nextCount = await waitForVideoErrorRowChange(videoData.app, beforeCount, remainingBudget);
                domRows = Array.from(videoData.app.querySelectorAll('.video-error'));
                if (nextCount <= beforeCount || domRows.length >= canonicalEntries.length) {
                    if (nextCount <= beforeCount) {
                        break;
                    }
                }
            }
        }

        if (modeName === 'set-all' && domRows.length > canonicalEntries.length) {
            const maxRemovals = Math.min(20, domRows.length - canonicalEntries.length);
            for (let i = 0; i < maxRemovals && Date.now() < deadline; i += 1) {
                const extraRow = domRows[domRows.length - 1];
                const removeBtn = extraRow?.querySelector?.('.remove-button');
                if (!(removeBtn instanceof HTMLElement)) {
                    break;
                }
                const beforeCount = domRows.length;
                removeBtn.click();
                const remainingBudget = Math.max(20, Math.min(250, deadline - Date.now()));
                const nextCount = await waitForVideoErrorRowChange(videoData.app, beforeCount, remainingBudget);
                domRows = Array.from(videoData.app.querySelectorAll('.video-error'));
                if (nextCount >= beforeCount || domRows.length <= canonicalEntries.length) {
                    if (nextCount >= beforeCount) {
                        break;
                    }
                }
            }
        }

        const matchedAliasesPerEntry = canonicalEntries.map((entry) => {
            const aliases = new Set();
            const normType = normalizeText(entry.type || '');
            if (normType) aliases.add(normType);
            return aliases;
        });

        const pairCount = Math.min(canonicalEntries.length, domRows.length);
        for (let i = 0; i < pairCount; i += 1) {
            const entry = canonicalEntries[i];
            const row = domRows[i];
            const range = row.querySelector('input[type="range"].error-time-input, input[type="range"]');
            const select = row.querySelector('.type-error select, select');

            if (entry.time !== undefined && entry.time !== null && String(entry.time).trim() !== '' && range instanceof HTMLInputElement && !range.disabled) {
                setNativeInputValue(range, String(entry.time));
                range.dispatchEvent(new Event('input', { bubbles: true }));
                range.dispatchEvent(new Event('change', { bubbles: true }));
                range.dispatchEvent(new Event('blur', { bubbles: true }));
            }

            const expectedType = normalizeText(entry.type || '');
            if (expectedType && select instanceof HTMLSelectElement && !select.disabled) {
                const optionNodes = Array.from(select.options || []).filter((o) => o instanceof HTMLOptionElement && !isSelectPlaceholderOption(o));
                const matchedOption = optionNodes.find((o) => (
                    normalizeText(o.value || '') === expectedType
                    || normalizeText(getSelectOptionAnswerText(o)) === expectedType
                )) || null;
                if (matchedOption) {
                    const optVal = normalizeText(matchedOption.value || '');
                    const optTxt = normalizeText(getSelectOptionAnswerText(matchedOption));
                    if (optVal) matchedAliasesPerEntry[i].add(optVal);
                    if (optTxt) matchedAliasesPerEntry[i].add(optTxt);
                    select.value = matchedOption.value;
                    matchedOption.selected = true;
                    select.dispatchEvent(new Event('input', { bubbles: true }));
                    select.dispatchEvent(new Event('change', { bubbles: true }));
                    select.dispatchEvent(new Event('blur', { bubbles: true }));
                }
            }
        }

        // Write canonical JSON to backing input and dispatch native events.
        setNativeInputValue(videoData.input, canonicalJson);
        videoData.input.dispatchEvent(new Event('input', { bubbles: true }));
        videoData.input.dispatchEvent(new Event('change', { bubbles: true }));
        videoData.input.dispatchEvent(new Event('blur', { bubbles: true }));
        notifyQuestionAnswerChanged(block, videoData.input);

        // Wait a short settle tick so any async Vue watchers or DOM updates complete before semantic read-back.
        await waitForDomTick(15);

        // Semantic read-back of backing JSON
        const persistedEntries = validateVideoErrorsPayload(String(videoData.input.value || ''));
        const backingMatches = Array.isArray(persistedEntries)
            && persistedEntries.length === canonicalEntries.length
            && canonicalEntries.every((entry, idx) => videoErrorEntryMatches(persistedEntries[idx], entry, matchedAliasesPerEntry[idx]));

        // Semantic read-back of visible DOM .video-error rows
        const finalRows = Array.from(videoData.app.querySelectorAll('.video-error'));
        if (canonicalEntries.length === 0) {
            const rowsCleared = modeName !== 'set-all' || finalRows.length === 0;
            if (rowsCleared && backingMatches) {
                question.applyResult = { applied: 1, total: 1, failureReason: '' };
                highlightQuestionBlock(block);
                return true;
            }
            const failureReason = !backingMatches ? 'table_readback_mismatch' : 'partial_apply';
            question.applyResult = { applied: 0, total: Math.max(1, finalRows.length), failureReason };
            return false;
        }

        let verifiedRows = 0;
        const checkCount = Math.min(canonicalEntries.length, finalRows.length);
        for (let i = 0; i < checkCount; i += 1) {
            const entry = canonicalEntries[i];
            const row = finalRows[i];
            const range = row.querySelector('input[type="range"].error-time-input, input[type="range"]');
            const select = row.querySelector('.type-error select, select');

            let rangeOk = true;
            if (entry.time !== undefined && entry.time !== null && String(entry.time).trim() !== '' && range instanceof HTMLInputElement) {
                const expNum = Number(entry.time);
                const actNum = Number(range.value);
                rangeOk = (Number.isFinite(expNum) && Number.isFinite(actNum))
                    ? (actNum === expNum)
                    : (String(range.value).trim() === String(entry.time).trim());
            }

            let selectOk = true;
            const expectedType = normalizeText(entry.type || '');
            if (expectedType && select instanceof HTMLSelectElement) {
                const selectedOpt = Array.from(select.options || []).find((o) => o.selected && !isSelectPlaceholderOption(o)) || null;
                const selVal = normalizeText(selectedOpt?.value || select.value || '');
                const selTxt = normalizeText(selectedOpt ? getSelectOptionAnswerText(selectedOpt) : '');
                selectOk = Boolean(selectedOpt) && (
                    matchedAliasesPerEntry[i].has(selVal) || matchedAliasesPerEntry[i].has(selTxt)
                );
            }

            if (rangeOk && selectOk) {
                verifiedRows += 1;
            }
        }

        const hasDomRows = finalRows.length > 0;
        const rowCountExact = modeName !== 'set-all' || finalRows.length === canonicalEntries.length;
        const domVerifiedAll = hasDomRows && verifiedRows === canonicalEntries.length && rowCountExact;

        if (domVerifiedAll && backingMatches) {
            question.applyResult = { applied: canonicalEntries.length, total: canonicalEntries.length, failureReason: '' };
            highlightQuestionBlock(block);
            return true;
        }

        if (!backingMatches) {
            const applied = Math.min(verifiedRows, Math.max(0, canonicalEntries.length - 1));
            question.applyResult = {
                applied: persistedEntries === null ? 0 : applied,
                total: canonicalEntries.length,
                failureReason: 'table_readback_mismatch'
            };
            return false;
        }

        if (!hasDomRows) {
            // No visual rows exist in DOM at all (e.g. headless widget), but backing JSON verified semantically.
            question.applyResult = { applied: canonicalEntries.length, total: canonicalEntries.length, failureReason: '' };
            highlightQuestionBlock(block);
            return true;
        }

        const applied = verifiedRows;
        question.applyResult = {
            applied,
            total: canonicalEntries.length,
            failureReason: applied > 0 ? 'partial_apply' : 'no_targets_matched'
        };
        return false;
    }

    function applyAnswersToQuestion(question, answers, mode) {
        let ok = false;
        question.applyResult = { applied: 0, total: Math.max(1, (Array.isArray(answers) ? answers : [answers]).length), failureReason: '' };
        const finalize = (appliedOk) => {
            const result = question.applyResult;
            const status = result.applied >= result.total && appliedOk ? 'full' : result.applied ? 'partial' : 'failed';
            const allowedReasons = new Set([
                'no_targets_matched',
                'partial_apply',
                'disabled_controls',
                'table_mapping_ambiguous',
                'table_readback_mismatch',
                'missing_input',
                'unsupported_widget'
            ]);
            const rawReason = String(result.failureReason || '').trim().toLowerCase();
            const failureReason = status === 'full'
                ? ''
                : (allowedReasons.has(rawReason)
                    ? rawReason
                    : (status === 'partial' ? 'partial_apply' : 'no_targets_matched'));
            const extensionVersion = (typeof getExtensionVersion === 'function'
                ? getExtensionVersion()
                : String(globalThis.chrome?.runtime?.getManifest?.()?.version || '')).trim();
            const questionType = question.questionType || question.type || 'unknown';
            globalThis.ParamExtOpeneduUnknownCapture?.enqueue('apply-events', {
                courseId: question.courseId || '', questionType,
                matchSource: ['exact', 'fingerprint', 'course_fallback', 'local'].includes(question.matchSource) ? question.matchSource : 'local', applyMode: question.applyMode === 'auto' ? 'auto' : 'manual', status,
                appliedCount: result.applied, totalCount: result.total,
                extensionVersion, failureReason
            }, settings?.backend?.openedu);
            if (typeof failedApplyQuestionKeys !== 'undefined') {
                if (status === 'full') {
                    failedApplyQuestionKeys.delete(question.questionKey);
                    if (typeof failedApplyContextByQuestionKey !== 'undefined') failedApplyContextByQuestionKey.delete(question.questionKey);
                } else {
                    failedApplyQuestionKeys.add(question.questionKey);
                }
            }
            if (status !== 'full') {
                const block = locateQuestionBlock(question);
                const isSupportedMatchingTable = Boolean(
                    block
                    && (
                        (typeof getMatchingTableData === 'function' && getMatchingTableData(block))
                        || (typeof getDragMatchingTableData === 'function' && getDragMatchingTableData(block))
                    )
                );
                const isAlreadyGradedCorrect = Boolean(
                    question?.correct
                    || (block && typeof isQuestionCorrect === 'function' && isQuestionCorrect(block))
                );
                const isAllDisabledCheckboxes = failureReason === 'disabled_controls'
                    && Boolean(block)
                    && questionType === 'multiple_choice'
                    && typeof areAllQuestionControlsDisabled === 'function'
                    && areAllQuestionControlsDisabled(block, question);
                if (!isSupportedMatchingTable && !isAlreadyGradedCorrect && !isAllDisabledCheckboxes) {
                    const isRealTable = ['drag_table', 'drag_order', 'matching_table'].includes(questionType)
                        || Boolean(block?.querySelector?.('table.matching-table, table.conf-table, table.drag-table, table.answerPlaceStudent, table input, table select'));
                    globalThis.ParamExtOpeneduUnknownCapture?.capture(block, isRealTable ? 'complex_table' : 'apply_failed', settings?.backend?.openedu);
                }
            }
            return Boolean(appliedOk);
        };
        try {
            ok = applyAnswersToQuestionInternal(question, answers, mode);
        } catch (err) {
            finalize(false);
            throw err;
        }
        if (ok && typeof ok.then === 'function') {
            return ok.then(
                (resolvedOk) => finalize(Boolean(resolvedOk)),
                (err) => { finalize(false); throw err; }
            );
        }
        return finalize(Boolean(ok));
    }

    function applyAnswersToQuestionInternal(question, answers, mode) {
        const block = locateQuestionBlock(question);
        if (!block) {
            question.applyResult = { applied: 0, total: Math.max(1, (Array.isArray(answers) ? answers : [answers]).length), failureReason: 'missing_input' };
            debugSync('apply_answers_failed', {
                reason: 'question_block_not_found',
                questionKey: question?.questionKey || ''
            });
            return false;
        }

        if (getMatchingTableData(block)) {
            return applyMatchingTableAnswers(block, question, answers, mode);
        }

        if (getDragMatchingTableData(block)) {
            return applyDragMatchingTableAnswers(block, question, answers, mode);
        }

        if (typeof getVideoErrorsAppData === 'function' && getVideoErrorsAppData(block)) {
            return applyVideoErrorsAppAnswers(block, question, answers, mode);
        }

        const hasSelectOption = Array.isArray(question?.options)
            && question.options.some(option => option.inputType === 'select');
        if (hasSelectOption) return applySelectAnswers(block, question, answers, mode);

        const textInputs = Array.from(block.querySelectorAll('input[type="text"], input[type="number"], textarea'));
        if (textInputs.length) {
            const requested = Array.isArray(answers) ? answers : [answers];
            let applied = 0;
            let disabledCount = 0;
            let invalidNumberCount = 0;
            let nonEmptyRequested = 0;
            const appliedTargets = [];
            textInputs.forEach((input, index) => {
                const target = requested[index];
                const value = String(target?.answerText ?? target ?? '').trim();
                if (!value) return;
                nonEmptyRequested += 1;
                if (input.disabled || input.readOnly) {
                    disabledCount += 1;
                    return;
                }
                const isNumberInput = String(input?.type || '').toLowerCase() === 'number';
                const validNum = !isNumberInput || (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value) && Number.isFinite(Number(value)));
                if (!validNum) {
                    invalidNumberCount += 1;
                    return;
                }
                const prevValue = String(input.value ?? '');
                setNativeInputValue(input, value);
                const writeAccepted = isNumberInput
                    ? (String(input.value || '').trim() !== '' && Number(input.value) === Number(value))
                    : (input.value === value);
                if (!writeAccepted) {
                    setNativeInputValue(input, prevValue);
                    if (isNumberInput) invalidNumberCount += 1;
                    return;
                }
                input.dispatchEvent(new Event('input', { bubbles: true }));
                input.dispatchEvent(new Event('change', { bubbles: true }));
                input.dispatchEvent(new Event('blur', { bubbles: true }));
                notifyQuestionAnswerChanged(block, input);
                applied++;
                appliedTargets.push({
                    answerKey: target?.answerKey || '',
                    answerText: value,
                    inputId: input.id || '',
                    inputName: input.name || '',
                    orderIndex: index,
                    uiAnswerId: target?._uiAnswerId || ''
                });
            });
            const textFailureReason = applied === textInputs.length
                ? ''
                : (applied > 0
                    ? 'partial_apply'
                    : (invalidNumberCount > 0 && invalidNumberCount === nonEmptyRequested
                        ? 'invalid_number'
                        : (disabledCount > 0 && disabledCount === nonEmptyRequested ? 'disabled_controls' : 'no_targets_matched')));
            question.applyResult = {
                applied,
                total: textInputs.length,
                failureReason: textFailureReason,
                appliedTargets,
                appliedAnswerIds: appliedTargets.map((t) => t.uiAnswerId).filter(Boolean)
            };
            debugSync('apply_text_result', question.applyResult);
            return applied === textInputs.length;
        }

        const options = getAnswerOptions(block);
        const targets = resolveTargetOptions(options, answers);
        if (targets.length === 0) {
            question.applyResult = { applied: 0, total: Math.max(1, countImportedAnswerTargets(answers)), failureReason: 'no_targets_matched', appliedTargets: [] };
            debugSync('apply_answers_failed', {
                reason: 'target_answers_not_resolved',
                questionKey: question?.questionKey || '',
                requestedAnswers: Array.isArray(answers) ? answers.map((item) => ({
                    answerKey: item?.answerKey || '',
                    answerText: item?.answerText || item || ''
                })) : []
            });
            return false;
        }

        const multi = questionAllowsMultipleAnswers(block);
        const radioGroups = new Set(Array.from(block.querySelectorAll('input[type="radio"]')).map(i => i.name));
        if (!multi && radioGroups.size > 1) {
            const targetInputPairs = targets
                .map((t) => ({ target: t, input: findInputForOption(block, t) }))
                .filter((pair) => pair.input instanceof HTMLInputElement);
            const inputs = targetInputPairs.map((pair) => pair.input);
            for (const input of inputs) {
                if (!input.disabled && !input.checked) input.click();
                for (const event of ['input', 'change', 'blur']) input.dispatchEvent(new Event(event, { bubbles: true }));
            }
            const appliedPairs = targetInputPairs.filter((pair) => pair.input.checked);
            const applied = appliedPairs.length;
            const total = Math.max(radioGroups.size, countImportedAnswerTargets(answers));
            const anyDisabledUnchecked = inputs.some(i => i.disabled && !i.checked);
            const failureReason = applied === total
                ? ''
                : (inputs.length === 0
                    ? 'missing_input'
                    : (applied === 0 && anyDisabledUnchecked ? 'disabled_controls' : (applied > 0 ? 'partial_apply' : 'no_targets_matched')));
            const radioAppliedTargets = appliedPairs.map(({ target }) => ({
                answerKey: target.answerKey || '',
                answerText: target.answerText || '',
                inputId: target.inputId || '',
                inputName: target.inputName || '',
                uiAnswerId: target._uiAnswerId || ''
            }));
            question.applyResult = {
                applied,
                total,
                failureReason,
                appliedTargets: radioAppliedTargets,
                appliedAnswerIds: radioAppliedTargets.map((t) => t.uiAnswerId).filter(Boolean)
            };
            notifyQuestionAnswerChanged(block, inputs[0] || null);
            return question.applyResult.applied === question.applyResult.total;
        }
        if (!multi) {
            const input = findInputForOption(block, targets[0]);
            if (!(input instanceof HTMLInputElement)) {
                question.applyResult = { applied: 0, total: 1, failureReason: 'missing_input', appliedTargets: [] };
                debugSync('apply_answers_failed', {
                    reason: 'input_not_found_single',
                    questionKey: question?.questionKey || '',
                    target: {
                        answerKey: targets[0]?.answerKey || '',
                        answerText: targets[0]?.answerText || ''
                    }
                });
                return false;
            }

            if (!input.disabled && !input.checked) input.click();
            input.dispatchEvent(new Event('input', { bubbles: true }));
            const applied = Number(input.checked);
            const singleAppliedTargets = applied === 1
                ? [{ answerKey: targets[0]?.answerKey || '', answerText: targets[0]?.answerText || '', inputId: targets[0]?.inputId || '', uiAnswerId: targets[0]?._uiAnswerId || '' }]
                : [];
            question.applyResult = {
                applied,
                total: 1,
                failureReason: applied === 1 ? '' : (input.disabled ? 'disabled_controls' : 'no_targets_matched'),
                appliedTargets: singleAppliedTargets,
                appliedAnswerIds: singleAppliedTargets.map((t) => t.uiAnswerId).filter(Boolean)
            };
            input.dispatchEvent(new Event('change', { bubbles: true }));
            input.dispatchEvent(new Event('blur', { bubbles: true }));
            notifyQuestionAnswerChanged(block, input);
            highlightQuestionBlock(block);
            debugSync('apply_answers_success', {
                questionKey: question?.questionKey || '',
                mode: 'single',
                selected: [{
                    answerKey: targets[0]?.answerKey || '',
                    answerText: targets[0]?.answerText || ''
                }]
            });
            return question.applyResult.applied === 1;
        }

        const selectedInputs = new Set();
        const targetByInput = new Map();
        targets.forEach((target) => {
            const input = findInputForOption(block, target);
            if (input instanceof HTMLInputElement && input.type === 'checkbox') {
                selectedInputs.add(input);
                if (!targetByInput.has(input)) {
                    targetByInput.set(input, target);
                }
            }
        });

        if (selectedInputs.size === 0) {
            question.applyResult = { applied: 0, total: Math.max(1, targets.length), failureReason: 'missing_input', appliedTargets: [] };
            debugSync('apply_answers_failed', {
                reason: 'no_checkbox_inputs_resolved',
                questionKey: question?.questionKey || ''
            });
            return false;
        }

        const modeName = typeof mode === 'string' ? mode : 'add';
        const allCheckboxes = Array.from(block.querySelectorAll('input[type="checkbox"]')).filter((i) => i instanceof HTMLInputElement);
        if (modeName === 'set-all') {
            allCheckboxes.forEach((input) => {
                dispatchInputState(input, selectedInputs.has(input));
            });
        } else {
            selectedInputs.forEach((input) => {
                dispatchInputState(input, true);
            });
        }

        const checkedTargetInputs = [...selectedInputs].filter((i) => i.checked);
        const checkboxApplied = checkedTargetInputs.length;
        const effectiveRequestedCheckboxes = Math.max(
            targets.length,
            countImportedAnswerTargets(answers) - (targets.duplicateCount || 0)
        );
        const checkboxTotal = Math.max(targets.length, effectiveRequestedCheckboxes);
        const extraStillChecked = modeName === 'set-all'
            ? allCheckboxes.filter((i) => !selectedInputs.has(i) && i.checked)
            : [];
        const anyDisabledTarget = [...selectedInputs].some((i) => i.disabled && !i.checked);
        const anyDisabledExtra = extraStillChecked.some((i) => i.disabled);
        const exactMatch = checkboxApplied === checkboxTotal && extraStillChecked.length === 0;
        const failureReason = exactMatch
            ? ''
            : (anyDisabledExtra
                ? 'disabled_controls'
                : (checkboxApplied === 0 && anyDisabledTarget
                    ? 'disabled_controls'
                    : (checkboxApplied > 0 ? 'partial_apply' : 'no_targets_matched')));
        const checkboxAppliedTargets = checkedTargetInputs.map((input) => {
            const t = targetByInput.get(input);
            return {
                answerKey: t?.answerKey || '',
                answerText: t?.answerText || '',
                inputId: t?.inputId || input.id || '',
                inputName: t?.inputName || input.name || '',
                uiAnswerId: t?._uiAnswerId || ''
            };
        });
        question.applyResult = {
            applied: checkboxApplied,
            total: checkboxTotal,
            extraRemaining: extraStillChecked.length,
            failureReason,
            appliedTargets: checkboxAppliedTargets,
            appliedAnswerIds: checkboxAppliedTargets.map((t) => t.uiAnswerId).filter(Boolean)
        };
        for (const input of selectedInputs) { input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true })); input.dispatchEvent(new Event('blur', { bubbles: true })); }
        notifyQuestionAnswerChanged(block, selectedInputs.values().next().value || null);
        highlightQuestionBlock(block);
        debugSync(exactMatch ? 'apply_answers_success' : 'apply_answers_failed', {
            reason: failureReason || undefined,
            questionKey: question?.questionKey || '',
            mode: modeName,
            selected: targets.map((item) => ({
                answerKey: item.answerKey,
                answerText: item.answerText
            }))
        });
        return exactMatch;
    }

    function applyAnswerToQuestion(question, answer) {
        return applyAnswersToQuestion(question, [answer], 'set-all');
    }

    function isOpeneduAutoInsertMode() {
        const mode = settings?.openedu?.mode;
        return mode === 'assist' || mode === 'autoSolve' || mode === 'autoInsert';
    }

    function isOpeneduAutoSolveMode() {
        return settings?.openedu?.mode === 'autoSolve';
    }

    function isOpeneduAutoCheckMode() {
        return settings?.openedu?.mode === 'assist' && Boolean(settings?.openedu?.autoCheckAnswers);
    }

    function getAutoAnswerCandidates(stats) {
        const presentation = getQuestionPresentationState(stats);
        // A server safety default restricts implicit fallback; explicit user opt-in wins.
        const verifiedOnly = window.ParamExtOpeneduRules?.get().flags.autoSolveVerifiedOnlyDefault === true
            && settings?.openedu?.autoUseFallbackAnswers !== true && settings?.openedu?.autoUseSimilarAnswers !== true;
        const canUseSimilar = !verifiedOnly && Boolean(settings?.openedu?.autoUseSimilarAnswers);
        const canUseFallback = canUseSimilar && Boolean(settings?.openedu?.autoUseFallbackAnswers) && window.ParamExtOpeneduRules?.get().flags.courseFallbackEnabled !== false;
        if (presentation.isSimilar && !canUseSimilar) {
            return [];
        }

        if (presentation.verifiedAnswers.length > 0) {
            return presentation.verifiedAnswers;
        }

        if (canUseFallback) {
            return presentation.fallbackAnswers;
        }

        return [];
    }

    function getMissingAnswerAction() {
        const action = settings?.openedu?.missingAnswerAction;
        return action === 'alert' || action === 'advance' ? action : 'stop';
    }

    function getQuestionProblemContainer(question) {
        const block = locateQuestionBlock(question);
        if (!(block instanceof HTMLElement)) {
            return null;
        }

        const problem = block.closest('.problems-wrapper[data-url]')
            || block.closest('[data-problem-id], .problem, .xblock-student_view-problem, .problems-wrapper');
        return problem instanceof HTMLElement ? problem : block;
    }

    function getProblemAutoKey(question) {
        const container = getQuestionProblemContainer(question);
        if (!(container instanceof HTMLElement)) {
            return question?.questionKey || question?.domId || '';
        }

        const identity = container.getAttribute('data-problem-id')
            || container.getAttribute('id')
            || buildElementPath(container.ownerDocument?.body || document.body, container)
            || question?.domId
            || question?.questionKey
            || '';
        const sourcePath = container.ownerDocument?.location?.pathname || location.pathname;
        return sourcePath + '|' + identity;
    }

    function isVisibleActionElement(element) {
        if (!(element instanceof HTMLElement)) {
            return false;
        }

        if (element.closest(PARAMEXT_WIDGET_SELECTOR)) {
            return false;
        }

        const disabled = element instanceof HTMLButtonElement || element instanceof HTMLInputElement
            ? element.disabled
            : element.getAttribute('aria-disabled') === 'true';
        if (disabled) {
            return false;
        }

        const rect = element.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
    }

    function getActionElementLabel(element) {
        if (!(element instanceof HTMLElement)) {
            return '';
        }

        const parts = [];
        ['data-value', 'aria-label', 'title', 'value'].forEach((attr) => {
            const value = element.getAttribute(attr);
            if (value) {
                parts.push(value);
            }
        });
        if (element instanceof HTMLInputElement && element.value) {
            parts.push(element.value);
        }
        parts.push(textOf(element));
        return normalizeText(parts.join(' '));
    }

    function isPassiveProblemActionLabel(label) {
        return /(сохран|save|show answer|показ.*ответ|hint|подсказ|reset|сброс)/.test(label);
    }

    function isCheckProblemActionElement(element) {
        const label = getActionElementLabel(element);
        return /(провер|check)/.test(label)
            && !/(отправ|submit)/.test(label)
            && !isPassiveProblemActionLabel(label);
    }

    function isSubmitProblemActionElement(element) {
        const label = getActionElementLabel(element);
        if (isPassiveProblemActionLabel(label)) {
            return false;
        }

        return /(провер|check|отправ|submit)/.test(label) || element.matches('button.submit, input[type="submit"]');
    }

    function findCheckButtonForQuestion(question) {
        const container = getQuestionProblemContainer(question);
        if (!(container instanceof HTMLElement)) {
            return null;
        }

        const candidates = container.querySelectorAll([
            '.problem-action-buttons button',
            '.problem-action-buttons-wrapper button',
            '.action button',
            'button',
            'input[type="button"]',
            'input[type="submit"]'
        ].join(', '));
        for (const candidate of candidates) {
            if (isVisibleActionElement(candidate) && isCheckProblemActionElement(candidate)) {
                return candidate;
            }
        }

        return null;
    }

    function findSubmitButtonForQuestion(question) {
        const container = getQuestionProblemContainer(question);
        if (!(container instanceof HTMLElement)) {
            return null;
        }

        const strictCandidates = container.querySelectorAll([
            'button.submit',
            'button.submit.btn-brand',
            'button[type="submit"]',
            'input[type="submit"]'
        ].join(', '));
        for (const candidate of strictCandidates) {
            if (isVisibleActionElement(candidate) && isSubmitProblemActionElement(candidate)) {
                return candidate;
            }
        }

        const textCandidates = container.querySelectorAll('button, input[type="button"], input[type="submit"]');
        for (const candidate of textCandidates) {
            if (!isVisibleActionElement(candidate)) {
                continue;
            }

            if (isSubmitProblemActionElement(candidate)) {
                return candidate;
            }
        }

        return null;
    }

    function getActiveSequenceTabKey(tabsHost, activeTab) {
        if (!(tabsHost instanceof Element) || !(activeTab instanceof Element)) {
            return '';
        }

        const tabs = Array.from(tabsHost.querySelectorAll('button, a, [role="tab"]'));
        const index = tabs.indexOf(activeTab);
        const identity = activeTab.getAttribute('data-id')
            || activeTab.getAttribute('data-element')
            || activeTab.getAttribute('aria-controls')
            || activeTab.getAttribute('href')
            || activeTab.id
            || normalizeText(textOf(activeTab))
            || 'tab';
        return String(index >= 0 ? index : 0) + ':' + String(identity);
    }

    function requestSequenceFrameSync(source, now) {
        if (!isTopFrame) {
            return;
        }

        const currentTime = Number(now || Date.now());
        if (currentTime - lastSequenceForceSyncAt < AUTO_ADVANCE_FORCE_SYNC_MIN_GAP_MS) {
            return;
        }

        lastSequenceForceSyncAt = currentTime;
        broadcastOpeneduMessageToChildFrames({
            type: 'PARAMEXT_OPENEDU_FORCE_SYNC',
            source: String(source || 'sequence-sync'),
            navigationAt: lastSequenceNavigationAt
        });
    }

    function markSequenceNavigation(source, activeTabKey) {
        if (!isTopFrame) {
            return;
        }

        const now = Date.now();
        lastSequenceNavigationAt = now;
        lastSequenceNavigationGeneration += 1;
        clearTopFrameIframeSnapshots(source);
        if (activeTabKey) {
            lastSequenceTabKey = activeTabKey;
        }

        debugSync('sequence_navigation_marked', {
            source: String(source || 'sequence-navigation'),
            generation: lastSequenceNavigationGeneration,
            activeTabKey: lastSequenceTabKey
        });

        AUTO_ADVANCE_FORCE_SYNC_DELAYS_MS.forEach((delayMs) => {
            setTimeout(() => {
                requestSequenceFrameSync('sequence-navigation-' + String(source || 'unknown'), Date.now());
            }, delayMs);
        });
    }

    function getStatsAnswerEvidenceCount(stats) {
        if (!stats || typeof stats !== 'object') {
            return 0;
        }

        return ['verifiedAnswers', 'incorrectAnswers', 'fallbackAnswers'].reduce((count, key) => {
            return count + (Array.isArray(stats[key]) ? stats[key].length : 0);
        }, 0);
    }

    function questionHasParsedAnswerEvidence(question, statsByQuestion) {
        const options = Array.isArray(question?.options) ? question.options : [];
        const optionEvidence = options.some((option) => {
            return Boolean(option?.selected || option?.correct || option?.incorrect);
        });
        if (optionEvidence) {
            return true;
        }

        const stats = statsByQuestion?.[question?.questionKey] || null;
        return getStatsAnswerEvidenceCount(stats) > 0;
    }

    function getAutoAdvanceParsingState(now) {
        const questions = Array.isArray(topFrameIframeQuestions) ? topFrameIframeQuestions : [];
        const questionCount = questions.length;
        const answerEvidenceCount = questions.reduce((count, question) => {
            return count + (questionHasParsedAnswerEvidence(question, topFrameIframeStats) ? 1 : 0);
        }, 0);

        const navigationAt = Math.max(0, Number(lastSequenceNavigationAt || 0));
        const minSyncDelay = lastSequenceNavigationGeneration > 0 ? AUTO_ADVANCE_MIN_POST_NAV_SYNC_MS : 0;
        const syncedAfterNavigation = topFrameIframeSyncAt > 0
            && topFrameIframeSyncAt >= navigationAt + minSyncDelay;

        return {
            waitMs: AUTO_ADVANCE_PARSE_WAIT_MS,
            elapsedMs: navigationAt > 0 ? Math.max(0, Number(now || Date.now()) - navigationAt) : AUTO_ADVANCE_PARSE_WAIT_MS,
            syncedAfterNavigation,
            questionCount,
            answerEvidenceCount,
            syncAgeMs: topFrameIframeSyncAt > 0 ? Math.max(0, Number(now || Date.now()) - topFrameIframeSyncAt) : 0
        };
    }

    function shouldDelayAutoAdvanceForParsing(state) {
        if (typeof openeduShared.shouldDelayAutoAdvanceForParsing === 'function') {
            return openeduShared.shouldDelayAutoAdvanceForParsing(state);
        }

        if (Number(state?.elapsedMs || 0) >= Number(state?.waitMs || 0)) {
            return false;
        }
        if (!state?.syncedAfterNavigation) {
            return true;
        }
        const questionCount = Math.max(0, Number(state?.questionCount || 0));
        return questionCount > 0 && Math.max(0, Number(state?.answerEvidenceCount || 0)) < questionCount;
    }

    function shouldWaitBeforeAutoAdvance(now) {
        const state = getAutoAdvanceParsingState(now);
        const shouldWait = shouldDelayAutoAdvanceForParsing(state);
        if (!shouldWait) {
            return false;
        }

        requestSequenceFrameSync('auto-advance-wait', now);
        if (now - lastAutoAdvanceWaitLogAt >= AUTO_ADVANCE_WAIT_LOG_COOLDOWN_MS) {
            lastAutoAdvanceWaitLogAt = now;
            debugSync('auto_advance_wait_for_parse', state);
        }
        return true;
    }

    function findNextSequenceButton() {
        if (!isTopFrame) {
            return null;
        }

        const candidates = document.querySelectorAll('.next-btn, .next-button, button');
        for (const candidate of candidates) {
            if (!isVisibleActionElement(candidate)) {
                continue;
            }

            if (candidate.matches('.next-btn, .next-button')) {
                return candidate;
            }

            const text = normalizeText(textOf(candidate));
            if (/^(далее|следующ|next)/.test(text)) {
                return candidate;
            }
        }

        return null;
    }

    function requestNextSequencePage() {
        if (hasPendingChecks()) return false;
        if (!isTopFrame) {
            try {
                window.top.postMessage({ type: 'PARAMEXT_OPENEDU_NEXT_REQUEST' }, frameOrigin());
            } catch (_) {
                // Ignore postMessage failures.
            }
            return false;
        }

        const nextButton = findNextSequenceButton();
        if (!nextButton) {
            return false;
        }

        lastAutoAdvanceAt = Date.now();
        nextButton.click();
        markSequenceNavigation('request-next');
        return true;
    }

    function playMissingAnswerSound() {
        try {
            const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
            if (!AudioContextCtor) {
                return;
            }

            const audioContext = new AudioContextCtor();
            const oscillator = audioContext.createOscillator();
            const gain = audioContext.createGain();
            oscillator.type = 'sine';
            oscillator.frequency.value = 880;
            gain.gain.setValueAtTime(0.001, audioContext.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.12, audioContext.currentTime + 0.02);
            gain.gain.exponentialRampToValueAtTime(0.001, audioContext.currentTime + 0.45);
            oscillator.connect(gain);
            gain.connect(audioContext.destination);
            oscillator.start();
            oscillator.stop(audioContext.currentTime + 0.48);
            setTimeout(() => {
                audioContext.close();
            }, 650);
        } catch (_) {
            // Browsers can block audio before a user gesture. Scrolling/highlight still works.
        }
    }

    function prefersReducedMotion(doc) {
        try {
            const win = (doc && doc.defaultView) || window;
            return Boolean(win && typeof win.matchMedia === 'function' && win.matchMedia('(prefers-reduced-motion: reduce)').matches);
        } catch (_) {
            return false;
        }
    }

    const SCROLL_TOP_OFFSET_PX = 96;

    function findNearestScrollableAncestor(element) {
        if (!(element instanceof Element)) return null;
        const doc = element.ownerDocument || document;
        const win = doc.defaultView || window;
        let cur = element.parentElement;
        while (cur && cur !== doc.body && cur !== doc.documentElement) {
            try {
                const cs = win && typeof win.getComputedStyle === 'function' ? win.getComputedStyle(cur) : null;
                const overflowY = String(cs?.overflowY || cs?.overflow || '').toLowerCase();
                const scrollableStyle = /(auto|scroll|overlay)/.test(overflowY);
                if (scrollableStyle && (Number(cur.scrollHeight) || 0) > (Number(cur.clientHeight) || 0) + 2) {
                    return cur;
                }
            } catch (_) {}
            cur = cur.parentElement;
        }
        return null;
    }

    function scrollViewportYToTopOffset(referenceElement, targetYInViewport, topOffset, docRef, scrollOpts) {
        const doc = docRef || referenceElement?.ownerDocument || document;
        const win = doc.defaultView || window;
        const offset = Number.isFinite(Number(topOffset)) ? Number(topOffset) : SCROLL_TOP_OFFSET_PX;
        const instant = Boolean(scrollOpts && scrollOpts.instant === true);
        const behavior = instant ? 'instant' : (prefersReducedMotion(doc) ? 'auto' : 'smooth');
        const ancestor = referenceElement ? findNearestScrollableAncestor(referenceElement) : null;

        if (ancestor) {
            const containerRect = typeof ancestor.getBoundingClientRect === 'function'
                ? ancestor.getBoundingClientRect()
                : { top: 0 };
            const currentTop = Number(ancestor.scrollTop) || 0;
            const nextTop = Math.max(0, Math.round(currentTop + (Number(targetYInViewport) - Number(containerRect.top || 0)) - offset));
            if (instant) {
                ancestor.scrollTop = nextTop;
            } else if (typeof ancestor.scrollTo === 'function') {
                try {
                    ancestor.scrollTo({ top: nextTop, behavior });
                } catch (_) {
                    ancestor.scrollTop = nextTop;
                }
            } else {
                ancestor.scrollTop = nextTop;
            }
            return true;
        }

        const scrollingEl = doc.scrollingElement || doc.documentElement || doc.body;
        const currentY = Number(
            (typeof win?.scrollY === 'number' ? win.scrollY : null)
            ?? (typeof win?.pageYOffset === 'number' ? win.pageYOffset : null)
            ?? scrollingEl?.scrollTop
            ?? 0
        ) || 0;
        const nextY = Math.max(0, Math.round(currentY + Number(targetYInViewport) - offset));
        if (instant) {
            if (win && typeof win.scrollTo === 'function') {
                try {
                    win.scrollTo({ top: nextY, behavior: 'instant' });
                } catch (_) {
                    try { win.scrollTo(0, nextY); } catch (__) {}
                }
            }
            if (scrollingEl) {
                scrollingEl.scrollTop = nextY;
            }
            return true;
        }
        if (win && typeof win.scrollTo === 'function') {
            try {
                win.scrollTo({ top: nextY, behavior });
            } catch (_) {
                try { win.scrollTo(0, nextY); } catch (__) {}
            }
            return true;
        }
        if (scrollingEl) {
            scrollingEl.scrollTop = nextY;
            return true;
        }
        return false;
    }

    function hasInternalDocumentScroll(docRef) {
        const doc = docRef || document;
        const win = doc.defaultView || window;
        const scrollingEl = doc.scrollingElement || doc.documentElement || doc.body;
        const scrollH = Number(scrollingEl?.scrollHeight) || 0;
        const clientH = Number(win?.innerHeight) || Number(scrollingEl?.clientHeight) || 0;
        return scrollH > 0 && clientH > 0 && scrollH > clientH + 2;
    }

    function scrollToQuestionDetailed(question) {
        let block = locateQuestionBlock(question);
        if (!(block instanceof HTMLElement) || !block.isConnected) {
            const fresh = parseQuestions();
            const matched = findQuestionByExactOrReference(fresh, question);
            if (matched) {
                block = locateQuestionBlock(matched);
                if (question && matched.promptElement) {
                    question.promptElement = matched.promptElement;
                }
            }
        }
        if (!(block instanceof HTMLElement) || !block.isConnected) {
            return { ok: false, found: false, offsetTopInFrame: 0, targetHeight: 0 };
        }

        const doc = block.ownerDocument || document;
        const win = doc.defaultView || window;
        const viewportHeight = Number(win?.innerHeight) || 768;
        const blockRect = typeof block.getBoundingClientRect === 'function' ? block.getBoundingClientRect() : null;
        const isTallBlock = Boolean(blockRect && blockRect.height > viewportHeight * 0.65);
        let scrollTarget = block;
        const promptEl = (question?.promptElement instanceof HTMLElement && question.promptElement.isConnected)
            ? question.promptElement
            : resolveQuestionPromptElement(block, question?.prompt || '', question?.visualRoot || block);
        if (isTallBlock && promptEl instanceof HTMLElement && promptEl.isConnected) {
            scrollTarget = promptEl;
        }

        const targetRect = typeof scrollTarget.getBoundingClientRect === 'function'
            ? scrollTarget.getBoundingClientRect()
            : { top: 0, height: 0 };

        const hasScrollContainer = Boolean(findNearestScrollableAncestor(scrollTarget)) || hasInternalDocumentScroll(doc);
        if (isTopFrame) {
            if (targetRect && (targetRect.top !== 0 || targetRect.height > 0 || hasScrollContainer)) {
                scrollViewportYToTopOffset(scrollTarget, targetRect.top, SCROLL_TOP_OFFSET_PX, doc);
            } else if (typeof scrollTarget.scrollIntoView === 'function') {
                const behavior = prefersReducedMotion(doc) ? 'auto' : 'smooth';
                try {
                    scrollTarget.scrollIntoView({ behavior, block: 'start' });
                } catch (_) {
                    scrollTarget.scrollIntoView();
                }
            }
        } else if (hasScrollContainer) {
            scrollViewportYToTopOffset(scrollTarget, targetRect.top, SCROLL_TOP_OFFSET_PX, doc);
        }

        const finalRect = typeof scrollTarget.getBoundingClientRect === 'function'
            ? scrollTarget.getBoundingClientRect()
            : targetRect;
        highlightQuestionBlock(block);
        return {
            ok: true,
            found: true,
            offsetTopInFrame: Number(finalRect?.top || 0),
            targetHeight: Number(finalRect?.height || 0)
        };
    }

    function scrollToQuestion(question) {
        return Boolean(scrollToQuestionDetailed(question).ok);
    }

    function findIframeElementForFrameId(frameId) {
        const frames = Array.from(document.querySelectorAll('iframe, frame'));
        if (!frames.length || !frameId) return null;
        if (topFrameIframeSnapshots.has(frameId)) {
            const srcWin = topFrameIframeSnapshots.get(frameId)?.sourceWindow;
            if (srcWin) {
                const match = frames.find((f) => {
                    try { return f.contentWindow === srcWin; } catch (_) { return false; }
                });
                if (match) return match;
            }
        }
        return null;
    }

    function requestScrollToQuestion(question) {
        if (!question) {
            return false;
        }

        if (isTopFrame && question.fromIframe) {
            const targetFrameId = String(question.frameId || '').trim();
            const frames = Array.from(document.querySelectorAll('iframe, frame'));
            const matchedFrame = targetFrameId ? findIframeElementForFrameId(targetFrameId) : null;
            if (targetFrameId && !matchedFrame) {
                return Promise.resolve(false);
            }
            const targetFrames = matchedFrame ? [matchedFrame] : frames;
            if (!targetFrames.length) {
                return Promise.resolve(false);
            }
            const requestId = 'scroll_' + frameSyncId + '_' + (++crossFrameApplySeq) + '_' + Date.now();
            const sentWindows = new Set();
            const payload = {
                type: 'PARAMEXT_OPENEDU_SCROLL_QUESTION',
                requestId,
                question: {
                    questionKey: question.questionKey,
                    domId: question.domId,
                    prompt: question.prompt,
                    options: Array.isArray(question.options) ? question.options : []
                },
                frameId: targetFrameId
            };
            targetFrames.forEach((frame) => {
                try {
                    if (frame.contentWindow && typeof frame.contentWindow.postMessage === 'function') {
                        frame.contentWindow.postMessage(payload, frameOrigin(frame));
                        sentWindows.add(frame.contentWindow);
                    }
                } catch (_) {}
            });
            if (!sentWindows.size) {
                return Promise.resolve(false);
            }
            const timeoutMs = Math.max(10, Math.min(1800, Number(crossFrameApplyTimeoutMs) || CROSS_FRAME_APPLY_TIMEOUT_MS));
            return new Promise((resolve) => {
                const record = {
                    requestId,
                    targetFrameId,
                    sentWindows,
                    respondedWindows: new Set(),
                    settled: false,
                    timerId: null,
                    settle(res) {
                        if (this.settled) return;
                        this.settled = true;
                        if (this.timerId) {
                            clearTimeout(this.timerId);
                            this.timerId = null;
                        }
                        pendingCrossFrameScrolls.delete(requestId);
                        if (res && res.ok === true) {
                            const scrollFrame = matchedFrame || findIframeElementForFrameId(res.frameId || targetFrameId);
                            if (scrollFrame && typeof scrollFrame.getBoundingClientRect === 'function') {
                                const iframeRect = scrollFrame.getBoundingClientRect();
                                const hasOffset = Number.isFinite(Number(res.offsetTopInFrame));
                                const targetYInViewport = Number(iframeRect.top || 0) + (hasOffset ? Number(res.offsetTopInFrame) : 0);
                                scrollViewportYToTopOffset(scrollFrame, targetYInViewport, SCROLL_TOP_OFFSET_PX, document);
                            } else if (scrollFrame && typeof scrollFrame.scrollIntoView === 'function') {
                                const behavior = prefersReducedMotion(document) ? 'auto' : 'smooth';
                                try {
                                    scrollFrame.scrollIntoView({ behavior, block: 'start' });
                                } catch (_) {
                                    scrollFrame.scrollIntoView();
                                }
                            }
                            resolve(true);
                        } else {
                            resolve(false);
                        }
                    }
                };
                record.timerId = setTimeout(() => record.settle({ ok: false, reason: 'timeout' }), timeoutMs);
                pendingCrossFrameScrolls.set(requestId, record);
            });
        }

        return scrollToQuestion(question);
    }

    function selectHasMeaningfulAnswer(select) {
        if (!(select instanceof HTMLSelectElement)) {
            return false;
        }

        const selected = Array.from(select.options || []).filter((option) => option.selected);
        if (selected.length === 0) {
            return false;
        }

        return selected.some((option) => !isSelectPlaceholderOption(option));
    }

    function isValidHtmlNumberString(raw) {
        const s = String(raw ?? '').trim();
        if (!s) return false;
        if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(s)) {
            return false;
        }
        return Number.isFinite(Number(s));
    }

    function readMatchingTableSemanticState(block) {
        const matchingData = getMatchingTableData(block);
        if (!matchingData) {
            return null;
        }
        const pairsByCell = {};
        if (matchingData.input && typeof matchingData.input.value === 'string' && matchingData.input.value.trim()) {
            const parsed = parseOpenEduDataLiteral(matchingData.input.value) || {};
            const ansObj = parsed?.answer && typeof parsed.answer === 'object' ? parsed.answer : {};
            Object.keys(ansObj).sort().forEach((cellId) => {
                const rawVal = ansObj[cellId];
                const ids = (Array.isArray(rawVal)
                    ? rawVal
                    : (typeof rawVal === 'string' ? [rawVal] : []))
                    .map((id) => String(id || '').trim())
                    .filter(Boolean);
                const uniqueSorted = Array.from(new Set(ids)).sort();
                if (uniqueSorted.length > 0) {
                    pairsByCell[String(cellId).trim()] = uniqueSorted;
                }
            });
        }
        const visualPlacements = [];
        const tableEl = matchingData.app?.querySelector?.('table.conf-table, table.matching-table, table');
        if (tableEl instanceof HTMLTableElement) {
            const itemSelector = '.conf-item[id], .answer[id], [data-problem-type="answer"][id]';
            Array.from(tableEl.rows || []).forEach((tr, rowIndex) => {
                Array.from(tr.cells || []).forEach((cell, colIndex) => {
                    const cellId = String(cell.id || '').trim() || ('cell_r' + String(rowIndex) + '_c' + String(colIndex));
                    const ids = Array.from(cell.querySelectorAll(itemSelector))
                        .map((item) => String(item.id || '').trim())
                        .filter(Boolean)
                        .sort();
                    if (ids.length > 0) {
                        visualPlacements.push(cellId + '=' + ids.join(','));
                    }
                });
            });
        }
        const backingParts = Object.keys(pairsByCell).sort().map((cellId) => cellId + '=' + pairsByCell[cellId].join(','));
        const hasAnyPair = backingParts.length > 0 || visualPlacements.length > 0;
        const canonicalSignature = 'm:' + backingParts.join(';') + '|mv:' + visualPlacements.sort().join(';');
        return {
            matchingData,
            inputDisabled: Boolean(matchingData.input?.disabled),
            pairsByCell,
            hasAnyPair,
            visualPlacements,
            canonicalSignature
        };
    }

    function videoErrorsHasVisibleUserInput(videoData) {
        if (!videoData) return false;
        const rawBacking = String(videoData.input?.value || '').trim();
        if (rawBacking.length > 0) {
            const parsedVideo = typeof validateVideoErrorsPayload === 'function'
                ? validateVideoErrorsPayload(rawBacking)
                : null;
            // Any non-empty backing JSON that is either valid non-empty OR unrecognized/corrupt -> conservatively answered!
            if (parsedVideo === null || (Array.isArray(parsedVideo) && parsedVideo.length > 0)) {
                return true;
            }
        }
        if (videoData.app instanceof HTMLElement) {
            if (typeof extractVideoErrorsDomEntries === 'function' && extractVideoErrorsDomEntries(videoData.app).length > 0) {
                return true;
            }
            const ranges = Array.from(videoData.app.querySelectorAll('.video-error input[type="range"]'));
            if (ranges.some((r) => Number(r.value) > 0)) {
                return true;
            }
        }
        return false;
    }

    function questionHasAnyUserAnswer(question) {
        const block = locateQuestionBlock(question);
        if (!(block instanceof HTMLElement)) {
            return false;
        }

        const matchingState = readMatchingTableSemanticState(block);
        if (matchingState) {
            return matchingState.hasAnyPair;
        }

        const videoData = typeof getVideoErrorsAppData === 'function' ? getVideoErrorsAppData(block) : null;
        if (videoData) {
            return videoErrorsHasVisibleUserInput(videoData);
        }

        if (block.querySelector('input[type="radio"]:checked, input[type="checkbox"]:checked')) {
            return true;
        }

        const selectAnswered = Array.from(block.querySelectorAll('select')).some((select) => selectHasMeaningfulAnswer(select));
        if (selectAnswered) {
            return true;
        }

        if (block.querySelector('table.drag-table td.cell .dragAnswer, table.answerPlaceStudent td.cell .dragAnswer')) {
            return true;
        }

        return Array.from(block.querySelectorAll('input[type="text"], input[type="number"], textarea')).some((input) => {
            if (!(input instanceof HTMLInputElement) && !(input instanceof HTMLTextAreaElement)) {
                return false;
            }
            return input.value.trim().length > 0;
        });
    }

    function findNextManualQuestion(questions, currentQuestion) {
        const missingQuestions = (Array.isArray(questions) ? questions : [])
            .filter((question) => question && !question.correct)
            .filter((question) => !questionHasAnyUserAnswer(question))
            .sort((a, b) => Number(a?.orderIndex || 0) - Number(b?.orderIndex || 0));
        if (missingQuestions.length === 0) {
            return null;
        }

        const currentOrder = Number(currentQuestion?.orderIndex || -1);
        const afterCurrent = missingQuestions.find((question) => Number(question?.orderIndex || 0) > currentOrder);
        return afterCurrent || missingQuestions[0] || null;
    }

    function alertManualQuestion(question, source, missingCount) {
        if (!question) {
            return;
        }

        if (
            pendingManualAnswerQuestion
            && matchesQuestionReference(pendingManualAnswerQuestion, question)
            && !questionHasAnyUserAnswer(pendingManualAnswerQuestion)
        ) {
            return;
        }

        pendingManualAnswerQuestion = question;
        lastMissingAnswerSignature = question.questionKey || question.domId || '';
        lastMissingAnswerActionAt = Date.now();
        const shouldPlaySound = source !== 'manual-answer-next' && !manualAnswerSoundPlayed;
        if (shouldPlaySound) {
            playMissingAnswerSound();
            manualAnswerSoundPlayed = true;
        }
        scrollToQuestion(question);
        debugSync('missing_answer_action', {
            action: 'alert',
            source: String(source || 'missing-answer'),
            missingCount: Math.max(1, Number(missingCount || 1)),
            questionKey: question?.questionKey || '',
            sound: shouldPlaySound
        });
    }

    function isEventInsideQuestion(event, question) {
        const target = event?.target instanceof Element ? event.target : null;
        const block = locateQuestionBlock(question);
        return Boolean(target && block instanceof HTMLElement && block.contains(target));
    }

    function scheduleContinueAfterManualAnswer(reason) {
        if (!isOpeneduPlatformEnabled() || manualAnswerContinuationInFlight || !pendingManualAnswerQuestion || getMissingAnswerAction() !== 'alert') {
            return;
        }

        if (!questionHasAnyUserAnswer(pendingManualAnswerQuestion)) {
            return;
        }

        if (pendingManualAnswerTimer) {
            clearTimeout(pendingManualAnswerTimer);
            trackedTimers.delete(pendingManualAnswerTimer);
            pendingManualAnswerTimer = 0;
        }

        const gen = runtimeGeneration;
        const conn = connectionEpoch;
        pendingManualAnswerTimer = scheduleTrackedTimeout(() => {
            pendingManualAnswerTimer = 0;
            if (!isRuntimeCurrent(gen, conn) || !pendingManualAnswerQuestion) {
                manualAnswerContinuationInFlight = false;
                return;
            }
            manualAnswerContinuationInFlight = true;
            const question = pendingManualAnswerQuestion;
            pendingManualAnswerQuestion = null;

            const delayMs = Math.min(900, Math.max(350, Number(settings?.openedu?.autoAdvanceDelayMs || 700)));
            scheduleTrackedTimeout(() => {
                if (!isRuntimeCurrent(gen, conn)) {
                    manualAnswerContinuationInFlight = false;
                    return;
                }
                const refreshedQuestions = parseQuestions()
                    .filter((item) => item?.ownerDocument === document);
                if (refreshedQuestions.length > 0) {
                    iframeQuestionsCache = refreshedQuestions;
                }

                const nextManualQuestion = findNextManualQuestion(
                    refreshedQuestions.length > 0 ? refreshedQuestions : [question],
                    question
                );
                if (nextManualQuestion) {
                    manualAnswerContinuationInFlight = false;
                    if (!isRuntimeCurrent(gen, conn)) return;
                    alertManualQuestion(nextManualQuestion, 'manual-answer-next', 1);
                    return;
                }

                manualAnswerContinuationInFlight = false;
                if (!isRuntimeCurrent(gen, conn)) {
                    return;
                }
                if (isOpeneduAutoSolveMode() && isAutoAdvanceEnabled() && !requestNextSequencePage()) {
                    scheduleCycle(true, 'manual-answer-complete', { allowNetwork: true });
                } else if (!isOpeneduAutoSolveMode()) {
                    maybeAutoCheckInsertedAnswers(
                        refreshedQuestions.length > 0 ? refreshedQuestions : [question],
                        lastMergedStatsByQuestion || {}
                    );
                    scheduleCycle(true, 'manual-answer-queue-complete', { allowNetwork: true });
                }
            }, delayMs);

            debugSync('manual_missing_answer_continue', {
                reason: String(reason || 'manual-answer'),
                clickedSubmit: false,
                questionKey: question?.questionKey || ''
            });
        }, 550);
    }

    function areMatchingAnswersApplied(block, answers, question) {
        const matchingData = getMatchingTableData(block);
        if (!matchingData) {
            return false;
        }

        const targets = resolveMatchingTargets(block, answers, { matchSource: question?.matchSource || '' });
        if (targets.length === 0 || targets.failureReason === 'table_mapping_ambiguous') {
            return false;
        }

        const current = parseOpenEduDataLiteral(matchingData.input.value || '') || {};
        const currentAnswer = current?.answer && typeof current.answer === 'object' ? current.answer : {};
        return targets.every((target) => {
            const rawVal = currentAnswer[target.cellId];
            const selected = Array.isArray(rawVal)
                ? rawVal
                : (typeof rawVal === 'string' && rawVal.trim() ? [rawVal.trim()] : []);
            return selected.includes(target.answerId);
        });
    }

    function areVideoErrorsAnswersApplied(block, answers) {
        const videoData = getVideoErrorsAppData(block);
        if (!videoData || !(videoData.input instanceof HTMLInputElement || videoData.input instanceof HTMLTextAreaElement)) {
            return false;
        }
        const requested = Array.isArray(answers) ? answers : [answers];
        const expectedRaw = String(requested[0]?.answerText ?? requested[0] ?? '').trim();
        const expectedEntries = validateVideoErrorsPayload(expectedRaw);
        const actualEntries = validateVideoErrorsPayload(String(videoData.input.value || ''));
        if (!Array.isArray(expectedEntries) || !Array.isArray(actualEntries)) {
            return false;
        }
        if (expectedEntries.length !== actualEntries.length) {
            return false;
        }
        const domRows = Array.from(videoData.app.querySelectorAll('.video-error'));
        if (expectedEntries.length === 0 && domRows.length > 0) {
            return false;
        }
        return expectedEntries.every((entry, idx) => videoErrorEntryMatches(actualEntries[idx], entry));
    }

    function resolveDragMatchingTargets(block, answers) {
        const options = buildDragMatchingTableOptions(block);
        if (options.length === 0) {
            return [];
        }

        const isDragOrder = options.some((option) => option.inputType === 'drag-order');
        const byKey = new Map();
        const byText = new Map();
        options.forEach((option) => {
            const cellId = String(option.dragCellId || '').trim();
            const answerId = String(option.dragAnswerId || '').trim();
            if (!cellId || !answerId) {
                return;
            }
            const target = {
                cellId,
                answerId,
                answerText: String(option.answerText || '').trim(),
                answerKey: String(option.answerKey || '').trim()
            };
            byKey.set(target.answerKey, target);
            const key = normalizeMatchingTargetKey(target.answerText);
            if (!byText.has(key)) byText.set(key, []);
            byText.get(key).push(target);
        });

        const resolved = [];
        const seenCells = new Set();
        const seenAnswers = new Set();
        (Array.isArray(answers) ? answers : []).forEach((answer) => {
            const rawKey = String(answer?.answerKey || '').trim();
            const rawText = String(answer?.answerText || answer || '').trim();
            const pairText = answer?.cellLabel && answer?.answerTitle ? answer.cellLabel + ': ' + answer.answerTitle : rawText;
            const target = byKey.get(rawKey) || (byText.get(normalizeMatchingTargetKey(pairText)) || []).find(t => !seenAnswers.has(t.answerId) && (isDragOrder || !seenCells.has(t.cellId)));
            if (!target || seenAnswers.has(target.answerId) || (!isDragOrder && seenCells.has(target.cellId))) {
                return;
            }
            seenAnswers.add(target.answerId);
            seenCells.add(target.cellId);
            resolved.push(target);
        });

        return resolved;
    }

    function areDragMatchingAnswersApplied(block, answers) {
        const dragData = getDragMatchingTableData(block);
        if (!dragData) {
            return false;
        }

        const targets = resolveDragMatchingTargets(block, answers);
        if (targets.length === 0) {
            return false;
        }

        const targetCellIds = new Set(targets.map((target) => target.cellId));
        if (dragData.cells.length === 1 || targetCellIds.size === 1) {
            const cell = dragData.container.querySelector('#' + escapeSelector(targets[0].cellId));
            if (!(cell instanceof HTMLElement)) {
                return false;
            }

            const currentIds = Array.from(cell.querySelectorAll('.dragAnswer[id]'))
                .map((answer) => String(answer.id || '').trim())
                .filter(Boolean);
            const expectedIds = targets.map((target) => target.answerId);
            return expectedIds.every((answerId, index) => currentIds[index] === answerId);
        }

        return targets.every((target) => {
            const cell = dragData.container.querySelector('#' + escapeSelector(target.cellId));
            const answer = dragData.container.querySelector('#' + escapeSelector(target.answerId));
            return cell instanceof HTMLElement && answer instanceof HTMLElement && cell.contains(answer);
        });
    }

    function areTextAnswersApplied(block, answers) {
        if (getMatchingTableData(block)) {
            return false;
        }

        const fields = Array.from(block.querySelectorAll('input[type="text"], input[type="number"], textarea'));
        const requested = Array.isArray(answers) ? answers : [answers];
        return fields.length > 0 && fields.every((input, index) => {
            const value = String(requested[index]?.answerText ?? requested[index] ?? '').trim();
            return Boolean(value) && input.value.trim() === value;
        });
    }

    function areSelectAnswersApplied(block, answers) {
        const options = getAnswerOptions(block);
        const targets = resolveTargetOptions(options, answers);
        if (targets.length === 0) {
            return false;
        }

        return targets.every(target => {
            const select = findSelectForOption(block, target);
            if (!(select instanceof HTMLSelectElement)) return false;
            return Array.from(select.selectedOptions).some(option =>
                normalizeText(option.value) === normalizeText(target.inputValue || '')
                || normalizeText(getSelectOptionAnswerText(option)) === normalizeText(target.answerText || ''));
        });
    }

    function areChoiceAnswersApplied(block, answers) {
        const options = getAnswerOptions(block);
        const targets = resolveTargetOptions(options, answers);
        if (targets.length === 0) {
            return false;
        }

        const multi = questionAllowsMultipleAnswers(block);
        const radioGroups = new Set(Array.from(block.querySelectorAll('input[type="radio"]')).map(i => i.name));
        if (!multi && radioGroups.size > 1) return targets.length >= radioGroups.size && targets.every(t => findInputForOption(block, t)?.checked);
        if (!multi) {
            const input = findInputForOption(block, targets[0]);
            return input instanceof HTMLInputElement && input.checked;
        }

        const targetInputs = new Set();
        targets.forEach((target) => {
            const input = findInputForOption(block, target);
            if (input instanceof HTMLInputElement && input.type === 'checkbox') {
                targetInputs.add(input);
            }
        });
        if (targetInputs.size === 0) {
            return false;
        }

        const allCheckboxes = block.querySelectorAll('input[type="checkbox"]');
        for (const input of allCheckboxes) {
            if (!(input instanceof HTMLInputElement)) {
                continue;
            }
            if (input.checked !== targetInputs.has(input)) {
                return false;
            }
        }
        return true;
    }

    function areAnswersAppliedToQuestion(question, answers) {
        const block = locateQuestionBlock(question);
        if (!(block instanceof HTMLElement)) {
            return false;
        }

        if (getMatchingTableData(block)) {
            return areMatchingAnswersApplied(block, answers, question);
        }

        if (getDragMatchingTableData(block)) {
            return areDragMatchingAnswersApplied(block, answers);
        }

        if (getVideoErrorsAppData(block)) {
            return areVideoErrorsAnswersApplied(block, answers);
        }

        if (block.querySelector('select') instanceof HTMLSelectElement) {
            return areSelectAnswersApplied(block, answers);
        }

        if (block.querySelector('input[type="text"], input[type="number"], textarea')) {
            return areTextAnswersApplied(block, answers);
        }

        return areChoiceAnswersApplied(block, answers);
    }

    function areAllQuestionControlsDisabled(block, question) {
        if (!(block instanceof HTMLElement)) {
            return false;
        }
        const matchingData = getMatchingTableData(block);
        if (matchingData?.input instanceof HTMLInputElement) {
            return Boolean(matchingData.input.disabled);
        }
        const dragData = getDragMatchingTableData(block);
        if (dragData?.textarea instanceof HTMLTextAreaElement) {
            return Boolean(dragData.textarea.disabled);
        }
        const videoData = getVideoErrorsAppData(block);
        if (videoData?.input instanceof HTMLInputElement || videoData?.input instanceof HTMLTextAreaElement) {
            return Boolean(videoData.input.disabled);
        }
        const controls = Array.from(block.querySelectorAll('input[type="radio"], input[type="checkbox"], input[type="text"], input[type="number"], select, textarea'));
        return controls.length > 0 && controls.every((ctrl) => Boolean(ctrl.disabled));
    }

    function buildAutoApplyContextSignature(question, stats, answerCandidates, block) {
        return {
            statsSignature: JSON.stringify({
                matchSource: String(stats?.matchSource || ''),
                candidates: (Array.isArray(answerCandidates) ? answerCandidates : []).map((item) => (
                    String(item?.answerKey || '') + '|' + String(item?.answerText || item || '')
                ))
            }),
            block,
            pageHref: String(window.location?.href || ''),
            optionCount: Array.isArray(question?.options) ? question.options.length : 0
        };
    }

    function handleApplyOutcome(result, onFailure) {
        const finish = (applied) => {
            if (!applied && typeof onFailure === 'function') {
                onFailure();
            }
            return Boolean(applied);
        };
        if (result && typeof result.then === 'function') {
            return result.then(finish, () => finish(false));
        }
        return finish(result);
    }

    function maybeAutoApplyVerifiedAnswers(questions, statsByQuestion) {
        if (!isOpeneduAutoInsertMode()) {
            return { appliedCount: 0, readyCount: 0, knownCount: 0, skippedCount: 0 };
        }

        let appliedCount = 0;
        let readyCount = 0;
        let knownCount = 0;
        let skippedCount = 0;
        const pendingPromises = [];

        (Array.isArray(questions) ? questions : []).forEach((question) => {
            if (!question || question.correct) {
                return;
            }

            const stats = statsByQuestion?.[question.questionKey] || null;
            const answerCandidates = getAutoAnswerCandidates(stats);
            if (answerCandidates.length === 0) {
                return;
            }

            const block = locateQuestionBlock(question);
            if (!(block instanceof HTMLElement)) {
                return;
            }

            if (areAllQuestionControlsDisabled(block, question)) {
                return;
            }

            const autoApplyContext = buildAutoApplyContextSignature(question, stats, answerCandidates, block);
            if (failedApplyQuestionKeys.has(question.questionKey)) {
                const prev = failedApplyContextByQuestionKey.get(question.questionKey);
                if (
                    prev
                    && prev.statsSignature === autoApplyContext.statsSignature
                    && prev.block === autoApplyContext.block
                    && prev.pageHref === autoApplyContext.pageHref
                    && prev.optionCount === autoApplyContext.optionCount
                ) {
                    return;
                }
                failedApplyQuestionKeys.delete(question.questionKey);
                failedApplyContextByQuestionKey.delete(question.questionKey);
            }

            knownCount += 1;
            const isMulti = questionAllowsMultipleAnswers(block);
            const payload = isMulti
                ? answerCandidates
                : [answerCandidates[0]];
            const mode = isMulti ? 'set-all' : 'add';

            if (areAnswersAppliedToQuestion(question, payload)) {
                readyCount += 1;
                return;
            }

            if (questionHasAnyUserAnswer(question)) {
                skippedCount += 1;
                debugSync('auto_apply_skipped_answered', {
                    questionKey: question.questionKey,
                    mode: settings?.openedu?.mode || ''
                });
                return;
            }

            const recordOutcome = (resolvedOk) => {
                if (resolvedOk) {
                    failedApplyQuestionKeys.delete(question.questionKey);
                    failedApplyContextByQuestionKey.delete(question.questionKey);
                    appliedCount += 1;
                    readyCount += 1;
                } else {
                    failedApplyQuestionKeys.add(question.questionKey);
                    failedApplyContextByQuestionKey.set(question.questionKey, autoApplyContext);
                    maybeLogBackendIssue('openedu_auto_apply_failed', {
                        questionKey: question.questionKey,
                        mode,
                        source: 'verified'
                    });
                }
            };

            const applied = requestApplyAnswers(
                question,
                payload,
                mode,
                'auto',
                statsByQuestion[question.questionKey]?.matchSource || 'local',
                { skipIfAnswered: true }
            );
            if (applied && typeof applied.then === 'function') {
                pendingPromises.push(
                    applied.then(
                        (resolvedOk) => recordOutcome(Boolean(resolvedOk)),
                        () => recordOutcome(false)
                    )
                );
            } else {
                recordOutcome(Boolean(applied));
            }
        });

        const finalizeSummary = () => {
            if (appliedCount > 0 || knownCount > 0 || skippedCount > 0) {
                debugSync('auto_apply_verified_answers', {
                    appliedCount,
                    readyCount,
                    knownCount,
                    skippedCount,
                    mode: settings?.openedu?.mode || ''
                });
            }
            return { appliedCount, readyCount, knownCount, skippedCount };
        };

        if (pendingPromises.length > 0) {
            return Promise.all(pendingPromises).then(() => finalizeSummary());
        }
        return finalizeSummary();
    }

    function maybeAutoSubmitSolvedQuestions(questions, statsByQuestion) {
        if (!isOpeneduPlatformEnabled() || !isOpeneduAutoSolveMode()) {
            return 0;
        }

        const grouped = new Map();
        (Array.isArray(questions) ? questions : []).forEach((question) => {
            const key = getProblemAutoKey(question);
            if (!key) {
                return;
            }
            if (!grouped.has(key)) {
                grouped.set(key, []);
            }
            grouped.get(key).push(question);
        });

        const now = Date.now();
        let submittedCount = 0;
        grouped.forEach((groupQuestions, problemKey) => {
            if (!isOpeneduPlatformEnabled() || !isOpeneduAutoSolveMode()) {
                return;
            }
            if (groupQuestions.every((question) => question.correct)) {
                return;
            }

            const ready = groupQuestions.every((question) => {
                if (question.correct) {
                    return true;
                }

                const stats = statsByQuestion?.[question.questionKey] || null;
                const answerCandidates = getAutoAnswerCandidates(stats);
                if (answerCandidates.length === 0) {
                    return false;
                }

                const block = locateQuestionBlock(question);
                if (!(block instanceof HTMLElement)) {
                    return false;
                }

                const payload = questionAllowsMultipleAnswers(block)
                    ? answerCandidates
                    : [answerCandidates[0]];
                return areAnswersAppliedToQuestion(question, payload);
            });
            if (!ready) {
                return;
            }

            const lastSubmitAt = Number(lastAutoSubmitByProblem.get(problemKey) || 0);
            if (now - lastSubmitAt < AUTO_SUBMIT_COOLDOWN_MS) {
                return;
            }

            const submitButton = findSubmitButtonForQuestion(groupQuestions[0]);
            if (!submitButton) {
                debugSync('auto_submit_skipped', {
                    reason: 'submit_button_not_found',
                    problemKey,
                    questionKeys: groupQuestions.map((question) => question.questionKey)
                });
                return;
            }

            if (!isOpeneduPlatformEnabled() || !isOpeneduAutoSolveMode()) {
                return;
            }
            lastAutoSubmitByProblem.set(problemKey, now);
            if (lastAutoSubmitByProblem.size > 200) lastAutoSubmitByProblem.delete(lastAutoSubmitByProblem.keys().next().value);
            lastSubmitActionAt = now;
            submitButton.click();
            requestActiveTabPostSubmitRefresh('auto-submit');
            submittedCount += 1;
            debugSync('auto_submit_clicked', {
                problemKey,
                questionKeys: groupQuestions.map((question) => question.questionKey)
            });
        });

        return submittedCount;
    }

    function maybeAutoCheckInsertedAnswers(questions, statsByQuestion) {
        if (!isOpeneduPlatformEnabled() || !isOpeneduAutoCheckMode()) {
            return 0;
        }

        const grouped = new Map();
        (Array.isArray(questions) ? questions : []).forEach((question) => {
            const key = getProblemAutoKey(question);
            if (!key) {
                return;
            }
            if (!grouped.has(key)) {
                grouped.set(key, []);
            }
            grouped.get(key).push(question);
        });

        const now = Date.now();
        let checkedCount = 0;
        grouped.forEach((groupQuestions, problemKey) => {
            if (groupQuestions.every((question) => question.correct)) {
                return;
            }

            const ready = groupQuestions.every((question) => {
                if (question.correct) {
                    return true;
                }

                const stats = statsByQuestion?.[question.questionKey] || null;
                const answerCandidates = getAutoAnswerCandidates(stats);
                const block = locateQuestionBlock(question);
                if (!(block instanceof HTMLElement)) {
                    return false;
                }

                if (answerCandidates.length > 0) {
                    const payload = questionAllowsMultipleAnswers(block)
                        ? answerCandidates
                        : [answerCandidates[0]];
                    return areAnswersAppliedToQuestion(question, payload);
                }

                return questionHasAnyUserAnswer(question);
            });
            if (!ready) {
                return;
            }

            const lastCheckAt = Number(lastAutoCheckByProblem.get(problemKey) || 0);
            if (now - lastCheckAt < AUTO_SUBMIT_COOLDOWN_MS) {
                return;
            }

            const checkButton = findCheckButtonForQuestion(groupQuestions[0]);
            if (!checkButton) {
                debugSync('auto_check_skipped', {
                    reason: 'check_button_not_found',
                    problemKey,
                    questionKeys: groupQuestions.map((question) => question.questionKey)
                });
                return;
            }

            lastAutoCheckByProblem.set(problemKey, now);
            if (lastAutoCheckByProblem.size > 200) lastAutoCheckByProblem.delete(lastAutoCheckByProblem.keys().next().value);
            lastSubmitActionAt = now;
            checkButton.click();
            requestActiveTabPostSubmitRefresh('auto-check');
            checkedCount += 1;
            debugSync('auto_check_clicked', {
                problemKey,
                questionKeys: groupQuestions.map((question) => question.questionKey),
                label: getActionElementLabel(checkButton)
            });
        });

        return checkedCount;
    }

    function findMissingAutoAnswerQuestions(questions, statsByQuestion) {
        if (!isOpeneduAutoInsertMode()) {
            return [];
        }

        return (Array.isArray(questions) ? questions : []).filter((question) => {
            if (!question || question.correct) {
                return false;
            }
            if (questionHasAnyUserAnswer(question)) {
                return false;
            }

            const stats = statsByQuestion?.[question.questionKey] || null;
            return getAutoAnswerCandidates(stats).length === 0;
        });
    }

    function handleMissingAutoAnswers(questions, statsByQuestion) {
        const action = getMissingAnswerAction();
        if (manualAnswerContinuationInFlight) {
            return;
        }

        if (action === 'stop') {
            pendingManualAnswerQuestion = null;
            return;
        }

        const missingQuestions = findMissingAutoAnswerQuestions(questions, statsByQuestion);
        if (missingQuestions.length === 0) {
            pendingManualAnswerQuestion = null;
            return;
        }

        if (
            pendingManualAnswerQuestion
            && !questionHasAnyUserAnswer(pendingManualAnswerQuestion)
            && missingQuestions.some((question) => matchesQuestionReference(question, pendingManualAnswerQuestion))
        ) {
            return;
        }

        const signature = missingQuestions
            .map((question) => question.questionKey || question.domId || '')
            .filter(Boolean)
            .join('|');
        const now = Date.now();
        if (signature === lastMissingAnswerSignature && now - lastMissingAnswerActionAt < MISSING_ANSWER_ACTION_COOLDOWN_MS) {
            return;
        }

        lastMissingAnswerSignature = signature;
        lastMissingAnswerActionAt = now;

        if (action === 'advance') {
            pendingManualAnswerQuestion = null;
            if (!isOpeneduAutoSolveMode() || !isAutoAdvanceEnabled()) {
                debugSync('missing_answer_action', {
                    action,
                    missingCount: missingQuestions.length,
                    clickedNext: false,
                    reason: 'auto_insert_mode'
                });
                return;
            }

            const clickedNext = requestNextSequencePage();
            if (clickedNext) {
                debugSync('missing_answer_action', {
                    action,
                    missingCount: missingQuestions.length,
                    clickedNext: true
                });
            } else {
                debugSync('missing_answer_action', {
                    action,
                    missingCount: missingQuestions.length,
                    clickedNext: false
                });
            }
            return;
        }

        if (action === 'alert') {
            alertManualQuestion(missingQuestions[0], 'auto-cycle', missingQuestions.length);
        }
    }

    let autoActionsRunId = 0;

    function runOpeneduAutoActions(questions, statsByQuestion) {
        if (!isOpeneduPlatformEnabled()) {
            return;
        }
        const localQuestions = (Array.isArray(questions) ? questions : [])
            .filter((question) => question?.ownerDocument === document);
        if (localQuestions.length === 0) {
            return;
        }

        const runId = ++autoActionsRunId;
        const runGen = runtimeGeneration;
        const runConn = connectionEpoch;
        const finishAutoActions = (autoApply) => {
            if (!isRuntimeCurrent(runGen, runConn) || runId !== autoActionsRunId) {
                return;
            }
            const summary = autoApply && typeof autoApply === 'object'
                ? autoApply
                : { appliedCount: 0, readyCount: 0, knownCount: 0 };
            if (summary.appliedCount > 0 && !isOpeneduAutoSolveMode()) {
                scheduleTrackedTimeout(() => {
                    if (!isRuntimeCurrent(runGen, runConn) || runId !== autoActionsRunId) {
                        return;
                    }
                    quickRerender();
                    const refreshedQuestions = parseQuestions()
                        .filter((question) => question?.ownerDocument === document);
                    if (refreshedQuestions.length > 0) {
                        iframeQuestionsCache = refreshedQuestions;
                    }
                    const nextQuestions = refreshedQuestions.length > 0 ? refreshedQuestions : localQuestions;
                    const nextStats = lastMergedStatsByQuestion || statsByQuestion;
                    maybeAutoCheckInsertedAnswers(nextQuestions, nextStats);
                    handleMissingAutoAnswers(nextQuestions, nextStats);
                }, 250);
                return;
            }

            if (!isOpeneduAutoSolveMode()) {
                maybeAutoCheckInsertedAnswers(localQuestions, statsByQuestion);
                handleMissingAutoAnswers(localQuestions, statsByQuestion);
                return;
            }

            const submitDelay = summary.appliedCount > 0 ? 650 : 0;
            scheduleTrackedTimeout(() => {
                if (!isRuntimeCurrent(runGen, runConn) || runId !== autoActionsRunId) {
                    return;
                }
                const refreshedQuestions = parseQuestions();
                const refreshedLocalQuestions = refreshedQuestions
                    .filter((question) => question?.ownerDocument === document);
                if (refreshedQuestions.length > 0) {
                    iframeQuestionsCache = refreshedQuestions;
                }

                maybeAutoSubmitSolvedQuestions(
                    refreshedLocalQuestions.length > 0 ? refreshedLocalQuestions : localQuestions,
                    lastMergedStatsByQuestion || statsByQuestion,
                );
                handleMissingAutoAnswers(
                    refreshedLocalQuestions.length > 0 ? refreshedLocalQuestions : localQuestions,
                    lastMergedStatsByQuestion || statsByQuestion,
                );
            }, submitDelay);
        };

        const autoApply = maybeAutoApplyVerifiedAnswers(localQuestions, statsByQuestion);
        if (autoApply && typeof autoApply.then === 'function') {
            return autoApply.then(
                (resolvedSummary) => finishAutoActions(resolvedSummary),
                () => finishAutoActions({ appliedCount: 0, readyCount: 0, knownCount: 0 })
            );
        }
        finishAutoActions(autoApply);
    }

    function mergeAndSortAnswers(verifiedAnswers, incorrectAnswers, fallbackAnswers) {
        const map = new Map();

        (verifiedAnswers || []).forEach((ans) => {
            const sig = ans.answerKey + '|' + normalizeText(ans.answerText);
            map.set(sig, {
                answerKey: ans.answerKey,
                answerText: ans.answerText,
                verifiedCount: ans.count || 0,
                incorrectCount: 0,
                fallbackCount: 0,
                isVerified: true
            });
        });

        (incorrectAnswers || []).forEach((ans) => {
            const sig = ans.answerKey + '|' + normalizeText(ans.answerText);
            if (map.has(sig)) {
                map.get(sig).incorrectCount = ans.count || 0;
            } else {
                map.set(sig, {
                    answerKey: ans.answerKey,
                    answerText: ans.answerText,
                    verifiedCount: 0,
                    incorrectCount: ans.count || 0,
                    fallbackCount: 0,
                    isVerified: false
                });
            }
        });

        (fallbackAnswers || []).forEach((ans) => {
            const sig = ans.answerKey + '|' + normalizeText(ans.answerText);
            if (map.has(sig)) {
                map.get(sig).fallbackCount = ans.count || 0;
            } else {
                map.set(sig, {
                    answerKey: ans.answerKey,
                    answerText: ans.answerText,
                    verifiedCount: 0,
                    incorrectCount: 0,
                    fallbackCount: ans.count || 0,
                    isVerified: false
                });
            }
        });

        const merged = Array.from(map.values());
        merged.sort((a, b) => {
            if (a.isVerified !== b.isVerified) return a.isVerified ? -1 : 1;
            if (b.incorrectCount !== a.incorrectCount) return b.incorrectCount - a.incorrectCount;
            if (b.fallbackCount !== a.fallbackCount) return b.fallbackCount - a.fallbackCount;
            if (b.verifiedCount !== a.verifiedCount) return b.verifiedCount - a.verifiedCount;
            return a.answerText.localeCompare(b.answerText);
        });
        return merged;
    }

    let shadowStickUI = null;
    let shadowQuestions = [];
    let shadowInlineKeys = new Set();
    let shadowStats = {};
    let shadowResult = null;
    let shadowCachedAt = null;
    let shadowUnsupported = false;
    function refreshShadowStick() {
        cyclesStopped = false;
        consecutiveCycleFailures = 0;
        if (isTopFrame) broadcastOpeneduMessageToChildFrames({type:'PARAMEXT_OPENEDU_FORCE_SYNC', source:'shadow-refresh'});
        return runStickCycle(true);
    }
    function buildIncorrectAnswerMatcher(incorrectAnswers) {
        const keys = new Set();
        const texts = new Set();
        (Array.isArray(incorrectAnswers) ? incorrectAnswers : []).forEach((item) => {
            const key = String(item?.answerKey || '').trim().toLowerCase();
            if (key) keys.add(key);
            const text = normalizeText(item?.answerText ?? item?.text ?? '');
            if (text) texts.add(text);
        });
        return (item) => {
            if (!item) return false;
            const key = String(item?.answerKey || '').trim().toLowerCase();
            if (key && keys.has(key)) return true;
            const text = normalizeText(item?.answerText ?? item?.text ?? '');
            if (text && texts.has(text)) return true;
            return false;
        };
    }

    function filterOutKnownIncorrectAnswers(answers, incorrectAnswers) {
        const list = Array.isArray(answers) ? answers : [];
        if (!list.length || !Array.isArray(incorrectAnswers) || !incorrectAnswers.length) {
            return list;
        }
        const isKnownIncorrect = buildIncorrectAnswerMatcher(incorrectAnswers);
        return list.filter((item) => !isKnownIncorrect(item));
    }

    function getAnswerSlotQualifier(item) {
        if (!item || typeof item !== 'object') return '';
        const fields = [
            item.slotKey,
            item.fieldKey,
            item.matchingCellId,
            item.inputId,
            item.inputName,
            item.rowKey,
            item.rowId,
            item.rowIndex,
            item.position
        ];
        for (let i = 0; i < fields.length; i += 1) {
            const val = fields[i];
            if (val !== undefined && val !== null) {
                const str = String(val).trim().toLowerCase();
                if (str) return str;
            }
        }
        if (item.orderIndex !== undefined && item.orderIndex !== null && Number.isFinite(Number(item.orderIndex))) {
            return 'ord:' + String(Number(item.orderIndex));
        }
        return '';
    }

    function normalizeAnswerDedupeText(value) {
        return canonicalChoiceText(String(value ?? ''));
    }

    function deduplicateAnswersWithinBucket(list) {
        const result = [];
        const seenSlotKeys = new Map();
        const seenByBareKey = new Map();
        const seenSlotTextEntries = new Map();
        for (const item of (Array.isArray(list) ? list : [])) {
            if (!item) continue;
            const key = String(item?.answerKey || '').trim().toLowerCase();
            const slot = getAnswerSlotQualifier(item);
            const normText = normalizeAnswerDedupeText(item?.answerText ?? item?.text ?? '');
            const slotKeyId = key ? (slot + '::' + key) : '';
            const slotTextId = normText ? (slot + '::' + normText) : '';
            if (slotKeyId && seenSlotKeys.has(slotKeyId)) {
                const existing = seenSlotKeys.get(slotKeyId);
                existing.count = Math.max(Number(existing.count || 0), Number(item.count || 0));
                continue;
            }
            // If same non-empty answerKey appears once with a slot and once without a slot, merge into one entry!
            if (key && seenByBareKey.has(key)) {
                const bareMatches = seenByBareKey.get(key);
                const compatible = bareMatches.find((m) => !m.slot || !slot);
                if (compatible && (bareMatches.length === 1 || !slot)) {
                    compatible.entry.count = Math.max(Number(compatible.entry.count || 0), Number(item.count || 0));
                    if (!compatible.slot && slot) {
                        copyAnswerSlotMetadata(item, compatible.entry);
                        compatible.slot = slot;
                        seenSlotKeys.set(slot + '::' + key, compatible.entry);
                    }
                    continue;
                }
            }
            if (slotTextId && seenSlotTextEntries.has(slotTextId)) {
                const existingKeys = seenSlotTextEntries.get(slotTextId);
                // Only collapse by text within a bucket if either item lacks an answerKey or shares a key.
                // Never merge two items with explicitly distinct non-empty answerKeys by text alone!
                if (!key || existingKeys.has('') || existingKeys.has(key)) {
                    continue;
                }
            }
            const cloned = Object.assign({}, item);
            if (slotKeyId) seenSlotKeys.set(slotKeyId, cloned);
            if (key) {
                if (!seenByBareKey.has(key)) seenByBareKey.set(key, []);
                seenByBareKey.get(key).push({ slot, entry: cloned });
            }
            if (slotTextId) {
                if (!seenSlotTextEntries.has(slotTextId)) {
                    seenSlotTextEntries.set(slotTextId, new Set());
                }
                seenSlotTextEntries.get(slotTextId).add(key);
            }
            result.push(cloned);
        }
        return result;
    }

    function getShadowQuestionSafeBuckets(presentation, question) {
        const verifiedRaw = canonicalizeAnswerStatsWithQuestion(
            Array.isArray(presentation?.verifiedAnswers) ? presentation.verifiedAnswers : [],
            question
        );
        const fallbackRaw = canonicalizeAnswerStatsWithQuestion(
            Array.isArray(presentation?.fallbackAnswers) ? presentation.fallbackAnswers : [],
            question
        );
        const incorrectRaw = canonicalizeAnswerStatsWithQuestion(
            Array.isArray(presentation?.incorrectAnswers) ? presentation.incorrectAnswers : [],
            question
        );
        // 1. Exclude known incorrect answers from candidates (preserves Item 99 for similar/course_fallback).
        const verifiedSafe = deduplicateAnswersWithinBucket(filterOutKnownIncorrectAnswers(verifiedRaw, incorrectRaw));
        const fallbackSafeRaw = filterOutKnownIncorrectAnswers(fallbackRaw, incorrectRaw);

        // Optional DOM option ambiguity map (prevents collapsing two distinct DOM options sharing label text).
        const optionTextCounts = new Map();
        const optionKeysByText = new Map();
        if (Array.isArray(question?.options)) {
            question.options.forEach((opt) => {
                const nt = normalizeAnswerDedupeText(opt?.answerText || '');
                if (!nt) return;
                optionTextCounts.set(nt, (optionTextCounts.get(nt) || 0) + 1);
                const ok = String(opt?.answerKey || '').trim().toLowerCase();
                if (ok) {
                    if (!optionKeysByText.has(nt)) optionKeysByText.set(nt, new Set());
                    optionKeysByText.get(nt).add(ok);
                }
            });
        }

        // 2. Remove from fallback any answer already represented in verified (slot-qualified key or unambiguous slot+text).
        const verifiedSlotKeys = new Set();
        const verifiedSlotTextInfo = new Map();
        verifiedSafe.forEach((item) => {
            const key = String(item?.answerKey || '').trim().toLowerCase();
            const slot = getAnswerSlotQualifier(item);
            if (key) verifiedSlotKeys.add(slot + '::' + key);
            const normText = normalizeAnswerDedupeText(item?.answerText ?? item?.text ?? '');
            if (normText) {
                const slotTextId = slot + '::' + normText;
                if (!verifiedSlotTextInfo.has(slotTextId)) {
                    verifiedSlotTextInfo.set(slotTextId, { count: 0, keys: new Set(), hasKeyless: false, normText });
                }
                const info = verifiedSlotTextInfo.get(slotTextId);
                info.count += 1;
                if (key) info.keys.add(key);
                else info.hasKeyless = true;
            }
        });

        const fallbackUnique = deduplicateAnswersWithinBucket(
            fallbackSafeRaw.filter((item) => {
                const key = String(item?.answerKey || '').trim().toLowerCase();
                const slot = getAnswerSlotQualifier(item);
                if (key && verifiedSlotKeys.has(slot + '::' + key)) return false;
                const normText = normalizeAnswerDedupeText(item?.answerText ?? item?.text ?? '');
                if (!normText) return true;
                const slotTextId = slot + '::' + normText;
                const info = verifiedSlotTextInfo.get(slotTextId);
                if (!info) return true;
                if (!key || info.hasKeyless || info.keys.has(key)) {
                    return false;
                }
                // Distinct non-empty answerKeys with same text and same slot:
                // only treat as duplicate if text is unambiguous in DOM options and neither key identifies another option.
                const domCount = optionTextCounts.get(normText) || 0;
                const domKeys = optionKeysByText.get(normText);
                const itemMatchesDistinctDomOption = Boolean(domKeys && domKeys.has(key) && !info.keys.has(key));
                if (domCount > 1 || info.count > 1 || itemMatchesDistinctDomOption) {
                    return true;
                }
                // Without DOM options (e.g. direct bucket call with distinct keys in same empty slot),
                // keep distinct non-empty answerKeys when slot metadata is absent unless it's clearly a legacy alias.
                return false;
            })
        );

        return {
            verified: verifiedSafe,
            fallback: fallbackUnique,
            incorrect: incorrectRaw
        };
    }

    function buildVerifiedTargetsFingerprint(targets) {
        return (Array.isArray(targets) ? targets : [])
            .map((t) => {
                const slot = getAnswerSlotQualifier(t);
                const key = String(t?.answerKey || '').trim().toLowerCase();
                const text = normalizeAnswerDedupeText(t?.answerText ?? t ?? '');
                return slot + '::' + key + '::' + text;
            })
            .sort()
            .join('||');
    }

    function hasLiveQuestionUserAnswer(question) {
        if (!question) {
            return false;
        }
        if (questionHasAnyUserAnswer(question)) {
            return true;
        }
        if (question.fromIframe && typeof question.hasExistingValue === 'boolean') {
            return question.hasExistingValue;
        }
        return Boolean(question.fromIframe && question.options?.some((o) => o.selected));
    }

    function captureQuestionControlStateSignature(block) {
        if (!(block instanceof HTMLElement) || !block.isConnected) return '';
        const parts = [];
        const matchingState = readMatchingTableSemanticState(block);
        if (matchingState) {
            parts.push(matchingState.canonicalSignature);
        }
        block.querySelectorAll('input[type="radio"], input[type="checkbox"]').forEach((el, idx) => {
            parts.push('c:' + idx + ':' + (el.id || el.name || '') + '=' + (el.checked ? '1' : '0'));
        });
        block.querySelectorAll('input[type="text"], input[type="number"], textarea').forEach((el, idx) => {
            parts.push('t:' + idx + ':' + (el.id || el.name || '') + '=' + String(el.value || '').trim());
        });
        block.querySelectorAll('select').forEach((el, idx) => {
            const selected = Array.from(el.options || []).map((o, oi) => (o.selected ? (oi + ':' + o.value) : '')).filter(Boolean).join(',');
            parts.push('s:' + idx + ':' + (el.id || el.name || '') + '=' + selected);
        });
        block.querySelectorAll('table.drag-table td.cell, table.answerPlaceStudent td.cell').forEach((cell, idx) => {
            const drags = Array.from(cell.querySelectorAll('.dragAnswer')).map((d) => d.id || textOf(d)).join(',');
            if (drags) parts.push('d:' + idx + '=' + drags);
        });
        return parts.join('|');
    }

    function inspectQuestionVerifiedPlan(question, presentation, entry) {
        const base = {
            hasVerified: false,
            hasExistingValue: hasLiveQuestionUserAnswer(question),
            alreadyMatchesVerified: false,
            isLocked: false,
            canApplyEmpty: false,
            canReplaceFilled: false,
            verifiedTargets: [],
            verifiedTargetsFingerprint: '',
            stateSignature: '',
            reason: ''
        };
        if (!question || !presentation || entry?.error) {
            return base;
        }
        const buckets = getShadowQuestionSafeBuckets(presentation, question);
        if (presentation.isSimilar || !buckets.verified.length) {
            return base;
        }

        const verifiedTargets = question.allowsMultipleAnswers ? buckets.verified : [buckets.verified[0]];
        base.hasVerified = true;
        base.verifiedTargets = verifiedTargets;
        base.verifiedTargetsFingerprint = buildVerifiedTargetsFingerprint(verifiedTargets);

        const block = locateQuestionBlock(question);
        if (block instanceof HTMLElement && block.isConnected) {
            base.stateSignature = captureQuestionControlStateSignature(block);

            // MatchingTableVueApp: full semantic state check + exact target comparison
            const matchingState = readMatchingTableSemanticState(block);
            if (matchingState) {
                base.hasExistingValue = matchingState.hasAnyPair;
                if (!matchingState.matchingData.input || matchingState.inputDisabled) {
                    base.isLocked = true;
                    base.reason = 'disabled_controls';
                    return base;
                }
                const resolvedMatching = resolveMatchingTargets(block, verifiedTargets, { matchSource: question?.matchSource || '' });
                if (resolvedMatching.failureReason === 'table_mapping_ambiguous' || resolvedMatching.length === 0 || resolvedMatching.length < verifiedTargets.length) {
                    base.isLocked = true;
                    base.reason = resolvedMatching.failureReason || 'unmatched_targets';
                    return base;
                }
                const expectedByCell = {};
                resolvedMatching.forEach((t) => {
                    if (!expectedByCell[t.cellId]) expectedByCell[t.cellId] = [];
                    if (!expectedByCell[t.cellId].includes(t.answerId)) {
                        expectedByCell[t.cellId].push(t.answerId);
                    }
                });
                const expectedCells = Object.keys(expectedByCell).sort();
                const actualCells = Object.keys(matchingState.pairsByCell).sort();
                const exactMatch = expectedCells.length === actualCells.length
                    && expectedCells.every((cellId, idx) => {
                        if (cellId !== actualCells[idx]) return false;
                        const expIds = expectedByCell[cellId].slice().sort();
                        const actIds = (matchingState.pairsByCell[cellId] || []).slice().sort();
                        return expIds.length === actIds.length && expIds.every((id, i) => id === actIds[i]);
                    });
                base.alreadyMatchesVerified = exactMatch;
                base.canApplyEmpty = !base.hasExistingValue && !exactMatch;
                base.canReplaceFilled = base.hasExistingValue && !exactMatch;
                return base;
            }

            // Complex widgets without 100% guaranteed full semantic snapshot/restore/compare:
            // explicitly exclude BOTH DragMatchingTable AND VideoErrorsApp from ALL bulk operations!
            if (getDragMatchingTableData(block) || (typeof getVideoErrorsAppData === 'function' && getVideoErrorsAppData(block))) {
                base.isLocked = true;
                base.unsupportedForBulk = true;
                base.reason = 'unsupported_bulk_widget';
                base.canApplyEmpty = false;
                base.canReplaceFilled = false;
                return base;
            }

            // Select controls (single & multiple, full selectedOptions set comparison)
            const selects = Array.from(block.querySelectorAll('select'));
            if (selects.length > 0 && (selects.some((s) => s.options?.length > 0) || (Array.isArray(question.options) && question.options.some((o) => o.inputType === 'select')))) {
                if (selects.some((s) => s.disabled)) {
                    base.isLocked = true;
                    base.reason = 'disabled_controls';
                    return base;
                }
                const options = getAnswerOptions(block);
                const directTargets = resolveTargetOptions(options, verifiedTargets);
                const orderedTargets = resolveOrderedSelectTargets(block, options, verifiedTargets);
                const resolvedTargets = verifiedTargets.length > 1
                    && orderedTargets.length >= directTargets.length
                    && orderedTargets.length >= Math.min(verifiedTargets.length, selects.length)
                    ? orderedTargets
                    : directTargets;
                const hasMultipleSelect = selects.some((s) => s.multiple);
                if (resolvedTargets.length === 0 || ((hasMultipleSelect || selects.length > 1) && resolvedTargets.length < verifiedTargets.length)) {
                    base.isLocked = true;
                    base.reason = 'unmatched_targets';
                    return base;
                }
                const expectedBySelect = new Map();
                selects.forEach((s) => expectedBySelect.set(s, []));
                let unmatchedSelect = false;
                resolvedTargets.forEach((target) => {
                    const sel = findSelectForOption(block, target);
                    if (!(sel instanceof HTMLSelectElement) || sel.disabled || !expectedBySelect.has(sel)) {
                        unmatchedSelect = true;
                        return;
                    }
                    expectedBySelect.get(sel).push(target);
                });
                if (unmatchedSelect) {
                    base.isLocked = true;
                    base.reason = 'disabled_controls';
                    return base;
                }
                const matches = selects.every((sel) => {
                    const expectedTargets = expectedBySelect.get(sel) || [];
                    const selectedOpts = Array.from(sel.options || []).filter((o) => o.selected && !isSelectPlaceholderOption(o));
                    if (selectedOpts.length !== expectedTargets.length) return false;
                    const matchedTargetIndices = new Set();
                    return selectedOpts.every((opt) => {
                        const optVal = normalizeText(opt.value || '');
                        const optTxt = canonicalChoiceText(getSelectOptionAnswerText(opt));
                        const idx = expectedTargets.findIndex((t, ti) => {
                            if (matchedTargetIndices.has(ti)) return false;
                            const tVal = normalizeText(t.inputValue || '');
                            const tTxt = canonicalChoiceText(t.answerText || '');
                            return (tVal && optVal === tVal) || (tTxt && optTxt === tTxt);
                        });
                        if (idx < 0) return false;
                        matchedTargetIndices.add(idx);
                        return true;
                    });
                });
                base.alreadyMatchesVerified = matches;
                base.canApplyEmpty = !base.hasExistingValue && !matches;
                base.canReplaceFilled = base.hasExistingValue && !matches;
                return base;
            }

            // Text / Number / Textarea controls
            const textInputs = Array.from(block.querySelectorAll('input[type="text"], input[type="number"], textarea'));
            if (textInputs.length > 0) {
                if (textInputs.some((el) => el.disabled || el.readOnly)) {
                    base.isLocked = true;
                    base.reason = 'disabled_controls';
                    return base;
                }
                if (verifiedTargets.length < textInputs.length) {
                    base.isLocked = true;
                    base.reason = 'incomplete_mapping';
                    return base;
                }
                for (let idx = 0; idx < textInputs.length; idx += 1) {
                    const el = textInputs[idx];
                    const expected = String(verifiedTargets[idx]?.answerText ?? verifiedTargets[idx] ?? '').trim();
                    if (!expected) {
                        base.isLocked = true;
                        base.reason = 'incomplete_mapping';
                        return base;
                    }
                    if (String(el?.type || '').toLowerCase() === 'number' && !isValidHtmlNumberString(expected)) {
                        base.isLocked = true;
                        base.reason = 'invalid_number';
                        return base;
                    }
                }
                const matches = textInputs.every((el, idx) => {
                    const expected = String(verifiedTargets[idx]?.answerText ?? verifiedTargets[idx] ?? '').trim();
                    if (String(el?.type || '').toLowerCase() === 'number') {
                        const cur = String(el.value || '').trim();
                        return cur.length > 0 && Number(cur) === Number(expected);
                    }
                    return expected.length > 0 && String(el.value || '').trim() === expected;
                });
                base.alreadyMatchesVerified = matches;
                base.canApplyEmpty = !base.hasExistingValue && !matches;
                base.canReplaceFilled = base.hasExistingValue && !matches;
                return base;
            }

            // Choice controls (radio / checkbox)
            const choiceInputs = Array.from(block.querySelectorAll('input[type="radio"], input[type="checkbox"]'));
            if (choiceInputs.length > 0) {
                const options = getAnswerOptions(block);
                const resolvedTargets = resolveTargetOptions(options, verifiedTargets);
                if (resolvedTargets.length === 0 || (question.allowsMultipleAnswers && resolvedTargets.length < verifiedTargets.length)) {
                    base.isLocked = true;
                    base.reason = 'unmatched_targets';
                    return base;
                }
                const targetInputs = resolvedTargets.map((opt) => findInputForOption(block, opt)).filter((i) => i instanceof HTMLInputElement);
                if (targetInputs.length !== resolvedTargets.length) {
                    base.isLocked = true;
                    base.reason = 'missing_input';
                    return base;
                }
                const targetSet = new Set(targetInputs);
                const checkedInputs = choiceInputs.filter((i) => i.checked);
                const matches = checkedInputs.length === targetSet.size && checkedInputs.every((i) => targetSet.has(i));
                if (matches) {
                    base.alreadyMatchesVerified = true;
                    base.canApplyEmpty = false;
                    base.canReplaceFilled = false;
                    return base;
                }
                const anyTargetLocked = targetInputs.some((i) => !i.checked && i.disabled);
                const anyExtraCheckboxLocked = choiceInputs.some((i) => i.type === 'checkbox' && i.checked && !targetSet.has(i) && i.disabled);
                if (anyTargetLocked || anyExtraCheckboxLocked) {
                    base.isLocked = true;
                    base.reason = 'disabled_controls';
                    return base;
                }
                base.alreadyMatchesVerified = false;
                base.canApplyEmpty = !base.hasExistingValue;
                base.canReplaceFilled = base.hasExistingValue;
                return base;
            }
        } else if (question.fromIframe) {
            const isUnsupportedIframeWidget = question.rawType === 'video_errors_app'
                || (Array.isArray(question.options) && question.options.some((o) => o && (o.inputType === 'video-errors' || o.inputType === 'drag-table' || o.inputType === 'drag-order')));
            if (isUnsupportedIframeWidget) {
                base.isLocked = true;
                base.unsupportedForBulk = true;
                base.reason = 'unsupported_bulk_widget';
                base.canApplyEmpty = false;
                base.canReplaceFilled = false;
                return base;
            }
            const childSig = typeof question.stateSignature === 'string' ? question.stateSignature : '';
            base.stateSignature = childSig;
            if (typeof question.hasExistingValue === 'boolean') {
                base.hasExistingValue = question.hasExistingValue;
            }
            const childPlan = question.iframePlan && typeof question.iframePlan === 'object' ? question.iframePlan : null;
            if (childSig && childPlan && childPlan.verifiedTargetsFingerprint && childPlan.verifiedTargetsFingerprint === base.verifiedTargetsFingerprint) {
                base.alreadyMatchesVerified = Boolean(childPlan.alreadyMatchesVerified);
                base.isLocked = Boolean(childPlan.isLocked);
                base.canApplyEmpty = Boolean(childPlan.canApplyEmpty);
                base.canReplaceFilled = Boolean(childPlan.canReplaceFilled);
                base.reason = String(childPlan.reason || '');
                return base;
            }
            if (question.controlsDisabled) {
                base.isLocked = true;
                base.reason = 'disabled_controls';
                return base;
            }
            if (Array.isArray(question.options) && question.options.length > 0) {
                const resolvedTargets = resolveTargetOptions(question.options, verifiedTargets);
                if (resolvedTargets.length === 0 || (question.allowsMultipleAnswers && resolvedTargets.length < verifiedTargets.length)) {
                    base.isLocked = true;
                    base.reason = 'unmatched_targets';
                    return base;
                }
                const selectedOptions = question.options.filter((o) => o.selected);
                const targetKeys = new Set(resolvedTargets.map((o) => String(o.answerKey || canonicalChoiceText(o.answerText || ''))));
                const selectedKeys = selectedOptions.map((o) => String(o.answerKey || canonicalChoiceText(o.answerText || '')));
                const matches = selectedKeys.length === targetKeys.size && selectedKeys.every((k) => targetKeys.has(k));
                base.alreadyMatchesVerified = matches;
                base.canApplyEmpty = !base.hasExistingValue && !matches;
                // Replacing filled answers in an iframe strictly requires a canonical stateSignature from child!
                base.canReplaceFilled = Boolean(childSig) && base.hasExistingValue && !matches;
                if (!childSig && base.hasExistingValue && !matches) {
                    base.reason = 'missing_state_signature';
                }
                return base;
            }
            base.isLocked = true;
            base.reason = childSig ? 'unmatched_targets' : 'missing_state_signature';
            return base;
        }

        base.isLocked = true;
        base.reason = 'unsupported_control';
        base.canApplyEmpty = false;
        base.canReplaceFilled = false;
        return base;
    }

    function getShadowQuestionApplyCandidates(question, presentation, mode, options) {
        if (!question || !presentation) {
            return [];
        }
        const isSuggestedMode = mode === 'suggested';
        const replaceFilled = Boolean(options?.replaceFilled) && !isSuggestedMode;
        const buckets = getShadowQuestionSafeBuckets(presentation, question);
        if (!isSuggestedMode) {
            const plan = inspectQuestionVerifiedPlan(question, presentation, null);
            if (!plan.hasVerified || plan.isLocked || plan.alreadyMatchesVerified) {
                return [];
            }
            if (!replaceFilled && plan.hasExistingValue) {
                return [];
            }
            return plan.verifiedTargets;
        }
        const pool = buckets.verified.length > 0 ? buckets.verified : buckets.fallback;
        if (!pool.length) {
            return [];
        }
        return question.allowsMultipleAnswers ? pool : [pool[0]];
    }

    const undoSnapshots = new Map();
    let undoCounter = 0;

    function saveUndoSnapshotRecord(record) {
        if (!record) return '';
        const token = 'undo_' + String(++undoCounter);
        undoSnapshots.set(token, record);
        if (undoSnapshots.size > 30) {
            const oldestKey = undoSnapshots.keys().next().value;
            undoSnapshots.delete(oldestKey);
        }
        return token;
    }

    function captureQuestionDomSnapshot(question) {
        const block = locateQuestionBlock(question);
        if (!(block instanceof HTMLElement) || !block.isConnected) {
            return null;
        }
        // Complex widgets whose complete DOM/component state (range inputs, row order, Vue internal state)
        // cannot be faithfully restored by a DOM snapshot must NOT mint an undoToken!
        const isUnsupportedUndoWidget = question?.rawType === 'video_errors_app'
            || question?.rawType === 'drag_matching_table'
            || (Array.isArray(question?.options) && question.options.some((o) => o && (o.inputType === 'video-errors' || o.inputType === 'drag-table' || o.inputType === 'drag-order')))
            || Boolean(getDragMatchingTableData(block))
            || Boolean(typeof getVideoErrorsAppData === 'function' && getVideoErrorsAppData(block));
        if (isUnsupportedUndoWidget) {
            return null;
        }
        const matchingState = readMatchingTableSemanticState(block);
        const matching = matchingState && matchingState.matchingData?.input
            ? {
                input: matchingState.matchingData.input,
                value: String(matchingState.matchingData.input.value || ''),
                visualItems: Array.from(
                    matchingState.matchingData.app?.querySelectorAll?.('.conf-item[id], .answer[id], [data-problem-type="answer"][id]') || []
                ).map((el) => ({
                    el,
                    parent: el.parentElement
                }))
            }
            : null;
        const checks = Array.from(block.querySelectorAll('input[type="radio"], input[type="checkbox"]')).map((el) => ({
            el,
            checked: Boolean(el.checked)
        }));
        const texts = Array.from(block.querySelectorAll('input[type="text"], input[type="number"], textarea')).map((el) => ({
            el,
            value: String(el.value || '')
        }));
        const selects = Array.from(block.querySelectorAll('select')).map((el) => ({
            el,
            multiple: Boolean(el.multiple),
            value: String(el.value || ''),
            selectedIndex: el.selectedIndex,
            selectedIndices: Array.from(el.options || []).map((o, idx) => (o.selected ? idx : -1)).filter((idx) => idx >= 0),
            selectedValues: Array.from(el.options || []).filter((o) => o.selected).map((o) => String(o.value || ''))
        }));
        const drags = Array.from(block.querySelectorAll('.dragAnswer')).map((el) => ({
            el,
            parent: el.parentElement
        }));
        if (!matching && !checks.length && !texts.length && !selects.length && !drags.length) {
            return null;
        }
        const hadExisting = Boolean(matchingState?.hasAnyPair)
            || checks.some((c) => c.checked)
            || texts.some((t) => t.value.trim().length > 0)
            || selects.some((s) => selectHasMeaningfulAnswer(s.el))
            || Boolean(block.querySelector('table.drag-table td.cell .dragAnswer, table.answerPlaceStudent td.cell .dragAnswer'));
        return {
            block,
            matching,
            checks,
            texts,
            selects,
            drags,
            hadExisting,
            preApplySignature: captureQuestionControlStateSignature(block),
            postApplySignature: ''
        };
    }

    function restoreQuestionDomSnapshot(snapshot) {
        if (!snapshot || !snapshot.block || !snapshot.block.isConnected) {
            return { ok: false, reason: 'detached', message: 'Вопрос больше не на странице' };
        }
        if (snapshot.postApplySignature) {
            const currentSig = captureQuestionControlStateSignature(snapshot.block);
            if (currentSig !== snapshot.postApplySignature) {
                return { ok: false, reason: 'modified', message: 'Ответ уже изменён вручную' };
            }
        }
        if (snapshot.matching) {
            const { input, value, visualItems } = snapshot.matching;
            if (input && input.isConnected && !input.disabled && input.value !== value) {
                setNativeInputValue(input, value);
                input.dispatchEvent(new Event('input', { bubbles: true }));
                input.dispatchEvent(new Event('change', { bubbles: true }));
                input.dispatchEvent(new Event('blur', { bubbles: true }));
            }
            (visualItems || []).forEach(({ el, parent }) => {
                if (el && el.isConnected && parent && parent.isConnected && el.parentElement !== parent) {
                    parent.appendChild(el);
                }
            });
        }
        snapshot.checks.forEach(({ el, checked }) => {
            if (el && el.isConnected && !el.disabled && el.checked !== checked) {
                el.checked = checked;
                el.dispatchEvent(new Event('input', { bubbles: true }));
                el.dispatchEvent(new Event('change', { bubbles: true }));
            }
        });
        snapshot.texts.forEach(({ el, value }) => {
            if (el && el.isConnected && !el.disabled && !el.readOnly && el.value !== value) {
                setNativeInputValue(el, value);
                el.dispatchEvent(new Event('input', { bubbles: true }));
                el.dispatchEvent(new Event('change', { bubbles: true }));
            }
        });
        snapshot.selects.forEach(({ el, multiple, value, selectedIndex, selectedIndices }) => {
            if (el && el.isConnected && !el.disabled) {
                if (multiple || el.multiple) {
                    const targetSet = new Set(Array.isArray(selectedIndices) ? selectedIndices : []);
                    const opts = Array.from(el.options || []);
                    let changed = false;
                    opts.forEach((opt, idx) => {
                        const want = targetSet.has(idx);
                        if (opt.selected !== want) {
                            opt.selected = want;
                            changed = true;
                        }
                    });
                    if (changed) {
                        el.dispatchEvent(new Event('input', { bubbles: true }));
                        el.dispatchEvent(new Event('change', { bubbles: true }));
                    }
                } else {
                    const changed = el.value !== value || (typeof selectedIndex === 'number' && el.selectedIndex !== selectedIndex);
                    if (changed) {
                        el.value = value;
                        if (typeof selectedIndex === 'number') {
                            el.selectedIndex = selectedIndex;
                        }
                        el.dispatchEvent(new Event('input', { bubbles: true }));
                        el.dispatchEvent(new Event('change', { bubbles: true }));
                    }
                }
            }
        });
        (snapshot.drags || []).forEach(({ el, parent }) => {
            if (el && el.isConnected && parent && parent.isConnected && el.parentElement !== parent) {
                parent.appendChild(el);
            }
        });
        // Always verify final canonical signature against preApplySignature (catches disabled/partial failures!).
        const afterSig = captureQuestionControlStateSignature(snapshot.block);
        if (afterSig !== snapshot.preApplySignature) {
            return { ok: false, reason: 'restore_failed', message: 'Не удалось отменить' };
        }
        notifyQuestionAnswerChanged(snapshot.block, null);
        return { ok: true };
    }

    async function executeUndoRecord(undoToken) {
        const token = String(undoToken || '').trim();
        if (!token || !undoSnapshots.has(token)) {
            return { ok: false, reason: 'missing_token', message: 'Не удалось отменить' };
        }
        const record = undoSnapshots.get(token);
        if (record.kind === 'single') {
            const outcome = restoreQuestionDomSnapshot(record.snapshot);
            if (outcome.ok) {
                undoSnapshots.delete(token);
                scheduleShadowModelRefresh(0);
            } else if (outcome.reason === 'modified' || outcome.reason === 'detached') {
                undoSnapshots.delete(token);
            }
            return outcome;
        }
        if (record.kind === 'iframe') {
            const outcome = await requestCrossFrameUndo(record.frameId, record.frameUndoToken);
            if (outcome?.ok || outcome?.reason === 'modified' || outcome?.reason === 'missing_snapshot') {
                undoSnapshots.delete(token);
            }
            if (outcome?.ok) {
                scheduleShadowModelRefresh(0);
            }
            return outcome || { ok: false, reason: 'failed', message: 'Не удалось отменить' };
        }
        if (record.kind === 'batch' && Array.isArray(record.entries)) {
            const restoredQuestionIds = [];
            let modifiedCount = 0;
            let failedCount = 0;
            const failedReasons = [];
            for (const entry of record.entries) {
                let res;
                if (entry.kind === 'iframe') {
                    res = await requestCrossFrameUndo(entry.frameId, entry.frameUndoToken);
                } else {
                    res = restoreQuestionDomSnapshot(entry.snapshot);
                }
                if (res && res.ok === true) {
                    if (entry.questionId) restoredQuestionIds.push(entry.questionId);
                } else if (res && res.reason === 'modified') {
                    modifiedCount += 1;
                    failedCount += 1;
                    failedReasons.push('modified');
                } else {
                    failedCount += 1;
                    failedReasons.push(String(res?.reason || 'restore_failed'));
                }
            }
            undoSnapshots.delete(token);
            const restoredCount = restoredQuestionIds.length;
            if (restoredCount > 0) {
                scheduleShadowModelRefresh(0);
            }
            if (restoredCount > 0 && failedCount === 0) {
                return {
                    ok: true,
                    partial: false,
                    restoredCount,
                    restoredQuestionIds,
                    modifiedCount: 0,
                    failedCount: 0,
                    message: 'Отменено'
                };
            }
            if (restoredCount > 0 && failedCount > 0) {
                const onlyModified = modifiedCount === failedCount;
                return {
                    ok: false,
                    partial: true,
                    restoredCount,
                    restoredQuestionIds,
                    modifiedCount,
                    failedCount,
                    reason: onlyModified ? 'modified' : 'partial_restore',
                    message: onlyModified
                        ? `Отменено: ${restoredCount} (изменённые вручную сохранены: ${modifiedCount})`
                        : `Отменено: ${restoredCount}, не удалось: ${failedCount}`
                };
            }
            if (modifiedCount > 0 && modifiedCount === failedCount) {
                return {
                    ok: false,
                    partial: false,
                    restoredCount: 0,
                    restoredQuestionIds: [],
                    modifiedCount,
                    failedCount,
                    reason: 'modified',
                    message: 'Ответ уже изменён вручную'
                };
            }
            return {
                ok: false,
                partial: false,
                restoredCount: 0,
                restoredQuestionIds: [],
                modifiedCount,
                failedCount,
                reason: failedReasons[0] || 'restore_failed',
                message: 'Не удалось отменить'
            };
        }
        undoSnapshots.delete(token);
        return { ok: false, reason: 'invalid_record', message: 'Не удалось отменить' };
    }

    const PANEL_SIZE_STORAGE_KEY = 'moodushPanelSizeV1:openedu';
    let cachedSavedPanelSize = null;
    let panelSizeLoadRequested = false;

    function sanitizePanelSize(raw) {
        if (!raw || typeof raw !== 'object') return null;
        const w = Number(raw.width);
        const h = Number(raw.height);
        const width = Number.isFinite(w) && w > 0 ? Math.round(w) : null;
        const height = Number.isFinite(h) && h > 0 ? Math.round(h) : null;
        if (width === null && height === null) return null;
        return { width, height };
    }

    function loadSavedPanelSizeForTopFrame() {
        if (!isTopFrame || panelSizeLoadRequested || !chrome?.storage?.local?.get) return;
        panelSizeLoadRequested = true;
        try {
            chrome.storage.local.get(PANEL_SIZE_STORAGE_KEY, (data) => {
                if (chrome?.runtime?.lastError) return;
                const parsed = sanitizePanelSize(data?.[PANEL_SIZE_STORAGE_KEY]);
                cachedSavedPanelSize = parsed;
                if (parsed && shadowStickUI && typeof shadowStickUI.setPanelSize === 'function') {
                    shadowStickUI.setPanelSize(parsed, { silent: true });
                }
            });
        } catch (_) {}
    }

    function persistPanelSizeForTopFrame(size) {
        if (!isTopFrame || !chrome?.storage?.local) return;
        const sanitized = sanitizePanelSize(size);
        cachedSavedPanelSize = sanitized;
        try {
            if (!sanitized) {
                chrome.storage.local.remove?.(PANEL_SIZE_STORAGE_KEY)?.catch?.(() => {});
            } else {
                chrome.storage.local.set?.({ [PANEL_SIZE_STORAGE_KEY]: sanitized })?.catch?.(() => {});
            }
        } catch (_) {}
    }

    let shadowModelRefreshTimer = null;
    function scheduleShadowModelRefresh(delayMs = 80) {
        if (!shadowStickUI || !shadowQuestions.length) return;
        if (shadowModelRefreshTimer) {
            clearTimeout(shadowModelRefreshTimer);
            shadowModelRefreshTimer = null;
        }
        const run = () => {
            shadowModelRefreshTimer = null;
            if (!isOpeneduPlatformEnabled() || !shadowStickUI || !shadowQuestions.length) return;
            renderShadowStick(shadowStats, shadowQuestions, { isCombined: shadowQuestions.some((q) => q && q.fromIframe) });
        };
        if (delayMs <= 0) {
            run();
        } else {
            shadowModelRefreshTimer = setTimeout(run, delayMs);
        }
    }

    let updateNoticeCheckedAt = 0;
    let updateNoticePending = null;
    let cachedUpdateNotice = null;
    let dismissedUpdateVersion = '';
    let updateNoticeEpoch = 0;
    function normalizeUpdateNoticeVersion(raw) {
        return typeof raw === 'string' || typeof raw === 'number'
            ? String(raw).trim().replace(/^v/i, '')
            : '';
    }
    function resetUpdateNoticeCache() {
        updateNoticeEpoch += 1;
        updateNoticePending = null;
        cachedUpdateNotice = null;
        updateNoticeCheckedAt = 0;
        shadowStickUI?.setUpdateInfo?.(null);
    }
    async function syncShadowUpdateNotice() {
        if (!isOpeneduPlatformEnabled()) return;
        const ui = shadowStickUI;
        const notice = window.MoodushUpdateNotice;
        const visible = () => { const state = ui?.getState?.(); return isTopFrame && !state?.inlineOnly && state?.isOpen && !state.isHidden && !wandsHidden; };
        if (!notice || typeof ui?.setUpdateInfo !== 'function' || !visible()) return;
        if (Date.now() - updateNoticeCheckedAt < 6 * 60 * 60 * 1000) {
            ui.setUpdateInfo(cachedUpdateNotice);
            return;
        }
        if (updateNoticePending) return;
        if (typeof notice.checkForExtensionUpdate !== 'function' && typeof notice.checkForUpdate !== 'function') return;
        const reqEpoch = updateNoticeEpoch;
        updateNoticePending = reqEpoch || true;
        try {
            const buildCfg = window.ParamExtBuildConfig || {};
            const info = await (typeof notice.checkForExtensionUpdate === 'function'
                ? notice.checkForExtensionUpdate({
                    baseUrl: getOpeneduBaseUrl(),
                    updateCheckUrl: buildCfg.updateCheckUrl || '',
                    buildId: buildCfg.buildId || '',
                    currentVersion: getExtensionVersion(),
                    storage: chrome?.storage?.local
                })
                : notice.checkForUpdate());
            if (reqEpoch !== updateNoticeEpoch) return;
            const infoVer = normalizeUpdateNoticeVersion(info?.latestVersion || info?.version || '');
            const isDismissedInFlight = Boolean(infoVer && dismissedUpdateVersion && dismissedUpdateVersion === infoVer);
            if (!infoVer) {
                updateNoticeCheckedAt = Date.now() - 6 * 60 * 60 * 1000 + 5 * 60 * 1000;
                cachedUpdateNotice = null;
                if (visible()) ui.setUpdateInfo(null);
            } else {
                updateNoticeCheckedAt = Date.now();
                cachedUpdateNotice = isDismissedInFlight ? null : info;
                if (visible()) ui.setUpdateInfo(cachedUpdateNotice);
            }
        } catch (_) {
            if (reqEpoch !== updateNoticeEpoch) return;
            updateNoticeCheckedAt = Date.now() - 6 * 60 * 60 * 1000 + 5 * 60 * 1000;
        }
        finally {
            if (reqEpoch === updateNoticeEpoch) {
                updateNoticePending = null;
            }
        }
    }

    function syncShadowStickPreferences() {
        if (settings?.openedu?.screenshotButtonEnabled !== true && capturePortClient) {
            capturePortClient.disconnect();
            capturePortClient = null;
        }
        if (!shadowStickUI) return;
        const themePref = settings?.ui?.theme;
        if ((themePref === 'auto' || themePref === 'light' || themePref === 'dark') && typeof shadowStickUI.setTheme === 'function') {
            if (shadowStickUI.getTheme?.().preference !== themePref) {
                shadowStickUI.setTheme(themePref, { silent: true });
            }
        }
        if (typeof shadowStickUI.setShowFallbackStats === 'function') {
            shadowStickUI.setShowFallbackStats(settings?.openedu?.showFallbackStats !== false);
        }
        if (typeof shadowStickUI.setHotkeyHint === 'function') {
            shadowStickUI.setHotkeyHint(settings?.openedu?.stickHotkey || 'Alt+KeyS');
        }
        if (typeof shadowStickUI.setDisplayMode === 'function') {
            const prevDisplayMode = shadowStickUI.getDisplayMode?.() || 'sidebar';
            const nextDisplayMode = settings?.openedu?.displayMode === 'popover' ? 'popover' : 'sidebar';
            if (prevDisplayMode !== nextDisplayMode && isTopFrame) {
                broadcastClosePopoversToChildFrames();
            }
            shadowStickUI.setDisplayMode(nextDisplayMode);
        }
        if (typeof shadowStickUI.setScreenshotButtonEnabled === 'function') {
            shadowStickUI.setScreenshotButtonEnabled(settings?.openedu?.screenshotButtonEnabled === true);
        }
    }

    const problemGroupElementIds = new WeakMap();
    let problemGroupElementSeq = 0;
    let shadowGroupedModelsById = new Map();

    function getQuestionProblemGroupId(question) {
        if (!question) return '';
        if (typeof question.problemGroupId === 'string' && question.problemGroupId.trim()) {
            return question.problemGroupId.trim();
        }
        const block = locateQuestionBlock(question);
        if (block instanceof HTMLElement) {
            const boundary = block.closest(PROBLEM_BOUNDARY_SELECTOR)
                || block.closest('.inline-optionresponse, .inline-input-task')
                || block;
            const explicit = boundary.getAttribute('data-problem-id')
                || boundary.getAttribute('data-usage-id')
                || boundary.getAttribute('data-id')
                || boundary.id
                || '';
            if (explicit.trim()) {
                return explicit.trim();
            }
            if (!problemGroupElementIds.has(boundary)) {
                problemGroupElementSeq += 1;
                problemGroupElementIds.set(boundary, 'prob-el-' + String(problemGroupElementSeq));
            }
            return problemGroupElementIds.get(boundary);
        }
        return String(question.domId || '').trim();
    }

    function extractInlineBlankPattern(promptText) {
        const raw = collapseWhitespace(promptText || '');
        if (!raw) return null;
        const answerMatch = raw.match(/\[ANSWER\s+(\d+)\]/i);
        if (!answerMatch) return null;
        const allMarkers = raw.match(/\[(ANSWER|BLANK)\s+\d+\]/gi);
        if (!allMarkers || allMarkers.length < 2) return null;
        const slotNumber = Number(answerMatch[1]);
        if (!Number.isFinite(slotNumber) || slotNumber <= 0) return null;
        const cleanPrompt = raw.replace(/\[(ANSWER|BLANK)\s+(\d+)\]/gi, '[$2]');
        const normalizedTemplate = normalizeText(cleanPrompt);
        return {
            slotNumber,
            cleanPrompt,
            normalizedTemplate
        };
    }

    function unionRects(rects) {
        let minL = Infinity;
        let minT = Infinity;
        let maxR = -Infinity;
        let maxB = -Infinity;
        rects.forEach((r) => {
            if (!r) return;
            const w = Number(r.width || 0);
            const h = Number(r.height || 0);
            if (w <= 0 || h <= 0) return;
            const l = Number(r.left || 0);
            const t = Number(r.top || 0);
            if (l < minL) minL = l;
            if (t < minT) minT = t;
            if (l + w > maxR) maxR = l + w;
            if (t + h > maxB) maxB = t + h;
        });
        if (!Number.isFinite(minL) || !Number.isFinite(minT) || maxR <= minL || maxB <= minT) {
            return null;
        }
        return {
            left: minL,
            top: minT,
            width: maxR - minL,
            height: maxB - minT
        };
    }

    function measureSemanticQuestionRect(question, preferGroupContainer) {
        const block = locateQuestionBlock(question);
        if (!isHtmlElement(block) || !block.isConnected || typeof block.getBoundingClientRect !== 'function') {
            return null;
        }
        const blockRect = block.getBoundingClientRect();
        const problemRoot = block.closest(PROBLEM_BOUNDARY_SELECTOR)
            || block.closest('.inline-optionresponse, .inline-input-task')
            || null;

        const isExcludedChild = (el) => (
            !isHtmlElement(el)
            || !el.isConnected
            || Boolean(el.closest(widgetSelectorFor(el) + ', .action, .problem-action-buttons-wrapper, .problem-progress, .submission-feedback, .notification'))
        );

        const rects = [blockRect];

        if (isHtmlElement(problemRoot) && problemRoot.isConnected) {
            const responseCount = problemRoot.querySelectorAll('.wrapper-problem-response, fieldset').length;
            const singleProblemScope = Boolean(preferGroupContainer || responseCount <= 1);
            if (singleProblemScope) {
                const contentNodes = Array.from(problemRoot.children).filter((ch) => !isExcludedChild(ch));
                if (contentNodes.length > 0) {
                    contentNodes.forEach((ch) => {
                        if (typeof ch.getBoundingClientRect === 'function') {
                            rects.push(ch.getBoundingClientRect());
                        }
                    });
                } else {
                    rects.push(problemRoot.getBoundingClientRect());
                }
            } else {
                // Multi-question problem: include promptElement and immediately preceding non-input intro sibling(s)
                const promptEl = (isHtmlElement(question?.promptElement) && question.promptElement.isConnected)
                    ? question.promptElement
                    : resolveQuestionPromptElement(block, question?.prompt || '', question?.visualRoot || problemRoot);
                if (isHtmlElement(promptEl) && promptEl.isConnected && problemRoot.contains(promptEl) && !isExcludedChild(promptEl)) {
                    rects.push(promptEl.getBoundingClientRect());
                }
                const wrapper = block.closest('.wrapper-problem-response') || block;
                let prev = wrapper.previousElementSibling;
                let hops = 0;
                while (prev && hops < 3) {
                    hops += 1;
                    if (isExcludedChild(prev) || prev.querySelector('input, select, textarea, fieldset, .wrapper-problem-response')) {
                        break;
                    }
                    const tag = String(prev.tagName || '').toLowerCase();
                    if (/^(p|h[1-6]|div|label|legend|blockquote|pre)$/.test(tag) && collapseWhitespace(prev.textContent || '').length > 0) {
                        rects.push(prev.getBoundingClientRect());
                    }
                    prev = prev.previousElementSibling;
                }
            }
        } else if (isHtmlElement(question?.promptElement) && question.promptElement.isConnected && !isExcludedChild(question.promptElement)) {
            rects.push(question.promptElement.getBoundingClientRect());
        }

        const combined = unionRects(rects);
        return {
            element: problemRoot && (preferGroupContainer || problemRoot.querySelectorAll('.wrapper-problem-response, fieldset').length <= 1) ? problemRoot : block,
            block,
            rect: combined || {
                left: Number(blockRect.left || 0),
                top: Number(blockRect.top || 0),
                width: Number(blockRect.width || 0),
                height: Number(blockRect.height || 0)
            }
        };
    }

    function resolveScreenshotTargetElement(question, preferGroupContainer) {
        const measured = measureSemanticQuestionRect(question, preferGroupContainer);
        return measured ? measured.element : null;
    }

    function resolveGroupedInlineTriggerPlacement(members) {
        const firstMember = Array.isArray(members) && members.length ? members[0] : null;
        if (!firstMember) return null;
        const block = locateQuestionBlock(firstMember.question);
        if (!(block instanceof HTMLElement) || !block.isConnected) return null;

        const problemRoot = block.closest(PROBLEM_BOUNDARY_SELECTOR)
            || block.closest('.inline-optionresponse, .inline-input-task')
            || block;
        const inlineSentenceWrap = block.closest('.inline-optionresponse-text-wrap, .inline-optionresponse, .inline-input-task')
            || block;

        // Prefer placing ONE clean ✨ N trigger on the instruction/header before the blank sentence
        // (never inside the sentence between <select>/<input> controls!).
        const headingSelectors = ['.problem-header', '.problem-title', '.question-title', '.problem-group-label', 'legend', 'h3', 'h4'];
        for (const sel of headingSelectors) {
            const candidate = problemRoot.querySelector(sel);
            if (
                candidate instanceof HTMLElement
                && candidate.isConnected
                && !candidate.querySelector('select, input, textarea')
                && !candidate.closest(PARAMEXT_WIDGET_SELECTOR)
                && collapseWhitespace(candidate.textContent || '').length > 0
            ) {
                return { anchorEl: candidate, placement: 'append', referenceNode: null };
            }
        }

        // Check for an instruction paragraph (e.g. "Выберите верные варианты из выпадающего списка")
        // inside the problem block that has NO inline form controls inside it.
        const paragraphs = Array.from(problemRoot.querySelectorAll('p'));
        const instructionP = paragraphs.find((p) => (
            p instanceof HTMLElement
            && p.isConnected
            && !p.querySelector('select, input, textarea')
            && !p.closest(PARAMEXT_WIDGET_SELECTOR)
            && !p.closest('.problem-progress, .submission-feedback, .notification, .action, .actions')
            && collapseWhitespace(p.textContent || '').length > 0
        ));
        if (instructionP) {
            return { anchorEl: instructionP, placement: 'append', referenceNode: null };
        }

        // Otherwise insert cleanly BEFORE the inline-blanks container/paragraph (never between words/selects!).
        if (inlineSentenceWrap instanceof HTMLElement && inlineSentenceWrap.parentElement) {
            const safeParent = liftOutOfInteractiveInlineAncestor(inlineSentenceWrap.parentElement);
            if (safeParent && safeParent.contains(inlineSentenceWrap)) {
                const ref = safeParent === inlineSentenceWrap.parentElement ? inlineSentenceWrap : null;
                return ref
                    ? { anchorEl: safeParent, placement: 'before', referenceNode: ref }
                    : { anchorEl: safeParent, placement: 'prepend', referenceNode: null };
            }
        }

        return { anchorEl: problemRoot, placement: 'prepend', referenceNode: null };
    }

    function resolveQuestionForCaptureRpc(questionRef) {
        const ref = questionRef && typeof questionRef === 'object' ? questionRef : {};
        const pool = isTopFrame ? topFrameLocalQuestions : iframeQuestionsCache;
        let question = findQuestionByExactOrReference(pool, ref);
        if (!question || !(locateQuestionBlock(question)?.isConnected)) {
            const fresh = parseQuestions();
            if (!isTopFrame && fresh.length > 0) iframeQuestionsCache = fresh;
            question = findQuestionByExactOrReference(fresh, ref);
        }
        return question || null;
    }

    function ensureCapturePortClient() {
        if (settings?.openedu?.screenshotButtonEnabled !== true) return null;
        if (capturePortClient) {
            capturePortClient.connect();
            return capturePortClient;
        }
        const screenshotApi = window.MoodushScreenshot;
        if (!screenshotApi || typeof screenshotApi.createCapturePortClient !== 'function') {
            return null;
        }
        capturePortClient = screenshotApi.createCapturePortClient({
            document,
            window,
            platform: 'openedu',
            frameSyncId,
            rpcHandlers: {
                async PREPARE_LOCAL_TARGET(payload) {
                    const question = resolveQuestionForCaptureRpc(payload?.questionRef);
                    if (!question) return { ok: false, reason: 'missing_target', message: 'Вопрос не найден на экране' };
                    const isGrouped = payload?.isGroupedBlanks === true;
                    let measured = measureSemanticQuestionRect(question, isGrouped);
                    if (!measured || !measured.rect) {
                        return { ok: false, reason: 'missing_target', message: 'Вопрос не найден на экране' };
                    }
                    const stickyTop = screenshotApi.measureStickyHeaderHeight(document, window);
                    const vh = Math.max(200, Number(window.innerHeight) || 768);
                    const topMargin = Math.max(stickyTop + 12, Math.min(SCROLL_TOP_OFFSET_PX, Math.round(vh * 0.16)));
                    const clipped = measured.rect.top < stickyTop + 8 || (measured.rect.top + measured.rect.height) > vh - 12;
                    if (clipped) {
                        scrollViewportYToTopOffset(measured.block || measured.element, measured.rect.top, topMargin, document, { instant: true });
                        await (screenshotApi.waitCompositorCommit ? screenshotApi.waitCompositorCommit(window) : screenshotApi.waitTwoFrames(window));
                        measured = measureSemanticQuestionRect(question, isGrouped) || measured;
                    }
                    return {
                        ok: true,
                        rect: measured.rect,
                        stickyTop,
                        viewport: {
                            width: Math.max(1, Number(window.innerWidth) || 1280),
                            height: Math.max(1, Number(window.innerHeight) || 800)
                        },
                        dpr: Number(window.devicePixelRatio) > 0 ? Number(window.devicePixelRatio) : 1
                    };
                },
                async PREPARE_CHILD_TARGET(payload) {
                    const question = resolveQuestionForCaptureRpc(payload?.questionRef);
                    if (!question) return { ok: false, reason: 'missing_target', message: 'Вопрос не найден на экране' };
                    const isGrouped = payload?.isGroupedBlanks === true;
                    let measured = measureSemanticQuestionRect(question, isGrouped);
                    if (!measured || !measured.rect) {
                        return { ok: false, reason: 'missing_target', message: 'Вопрос не найден на экране' };
                    }
                    const hasInternalScroll = Boolean(findNearestScrollableAncestor(measured.block || measured.element)) || hasInternalDocumentScroll(document);
                    if (hasInternalScroll) {
                        const vh = Math.max(200, Number(window.innerHeight) || 768);
                        if (measured.rect.top < 12 || (measured.rect.top + measured.rect.height) > vh - 12) {
                            scrollViewportYToTopOffset(measured.block || measured.element, measured.rect.top, SCROLL_TOP_OFFSET_PX, document, { instant: true });
                            await (screenshotApi.waitCompositorCommit ? screenshotApi.waitCompositorCommit(window) : screenshotApi.waitTwoFrames(window));
                            measured = measureSemanticQuestionRect(question, isGrouped) || measured;
                        }
                    }
                    return { ok: true, rect: measured.rect };
                },
                async REMEASURE_CHILD_TARGET(payload) {
                    const question = resolveQuestionForCaptureRpc(payload?.questionRef);
                    if (!question) return { ok: false, reason: 'missing_target' };
                    const measured = measureSemanticQuestionRect(question, payload?.isGroupedBlanks === true);
                    if (!measured || !measured.rect) return { ok: false, reason: 'missing_target' };
                    return { ok: true, rect: measured.rect };
                },
                async ALIGN_IFRAME_TARGET(payload) {
                    if (!isTopFrame) return { ok: false, reason: 'not_top_frame' };
                    const targetFrameSyncId = String(payload?.targetFrameSyncId || '').trim();
                    const matchedFrame = findIframeElementForFrameId(targetFrameSyncId);
                    if (!matchedFrame || typeof matchedFrame.getBoundingClientRect !== 'function') {
                        return { ok: false, reason: 'iframe_not_found' };
                    }
                    const childRect = payload?.childRect && typeof payload.childRect === 'object' ? payload.childRect : { top: 0, height: 0 };
                    const stickyTop = screenshotApi.measureStickyHeaderHeight(document, window);
                    const vh = Math.max(200, Number(window.innerHeight) || 768);
                    const topMargin = Math.max(stickyTop + 12, Math.min(SCROLL_TOP_OFFSET_PX, Math.round(vh * 0.16)));

                    let iframeRect = matchedFrame.getBoundingClientRect();
                    const absTop = Number(iframeRect.top || 0) + Number(childRect.top || 0);
                    const absBottom = absTop + Math.max(0, Number(childRect.height || 0));
                    if (absTop < stickyTop + 8 || absBottom > vh - 12) {
                        scrollViewportYToTopOffset(matchedFrame, absTop, topMargin, document, { instant: true });
                        await (screenshotApi.waitCompositorCommit ? screenshotApi.waitCompositorCommit(window) : screenshotApi.waitTwoFrames(window));
                        iframeRect = matchedFrame.getBoundingClientRect();
                    }
                    return {
                        ok: true,
                        stickyTop,
                        iframeRect: {
                            left: Number(iframeRect.left || 0),
                            top: Number(iframeRect.top || 0),
                            width: Number(iframeRect.width || 0),
                            height: Number(iframeRect.height || 0)
                        },
                        viewport: {
                            width: Math.max(1, Number(window.innerWidth) || 1280),
                            height: Math.max(1, Number(window.innerHeight) || 800)
                        },
                        dpr: Number(window.devicePixelRatio) > 0 ? Number(window.devicePixelRatio) : 1
                    };
                }
            }
        });
        return capturePortClient;
    }

    async function requestQuestionScreenshot(ref) {
        if (!ref || ref.isTrusted !== true) {
            return { ok: false, reason: 'untrusted_event', message: 'Скриншот доступен только по клику пользователя' };
        }
        if (settings?.openedu?.screenshotButtonEnabled !== true) {
            return { ok: false, reason: 'not_opted_in', message: 'Кнопка скриншота отключена в настройках' };
        }
        const client = ensureCapturePortClient();
        if (!client) {
            return { ok: false, reason: 'module_unavailable', message: 'Скриншот недоступен' };
        }
        const groupedRec = ref?.questionId ? shadowGroupedModelsById.get(String(ref.questionId)) : null;
        const question = groupedRec?.members?.[0]?.question || findShadowQuestionByUiRef(ref);
        if (!question) {
            return { ok: false, reason: 'question_not_found', message: 'Вопрос не найден' };
        }
        const isGrouped = Boolean(groupedRec || ref?.normalizedQuestion?.isGroupedBlanks);
        const target = {
            mode: (isTopFrame && question.fromIframe) ? 'child_frame' : 'local',
            targetFrameSyncId: (isTopFrame && question.fromIframe) ? String(question.frameId || '') : frameSyncId,
            isGroupedBlanks: isGrouped,
            questionRef: {
                questionKey: question.questionKey,
                domId: question.domId,
                prompt: question.prompt,
                options: Array.isArray(question.options) ? question.options : []
            }
        };
        return client.captureQuestionViaPort({
            target,
            isTrusted: true
        });
    }

    function findShadowQuestionByUiRef(ref) {
        if (!ref) return null;
        if (typeof ref === 'string') {
            return shadowQuestions.find((q) => getQuestionInstanceKey(q) === ref || q.questionKey === ref) || null;
        }
        const instanceKey = String(ref.instanceKey || '').trim();
        if (instanceKey) {
            const byInst = shadowQuestions.find((q) => getQuestionInstanceKey(q) === instanceKey);
            if (byInst) return byInst;
        }
        const qKey = String(ref.questionKey || ref.questionId || ref.id || '').trim();
        const frameId = String(ref.frameId || '').trim();
        const domId = String(ref.domId || '').trim();
        if (qKey && frameId && domId) {
            const exact = shadowQuestions.find((q) => q.questionKey === qKey && String(q.frameId || '') === frameId && String(q.domId || '') === domId);
            if (exact) return exact;
        }
        if (qKey && frameId) {
            const byFrame = shadowQuestions.find((q) => q.questionKey === qKey && String(q.frameId || '') === frameId);
            if (byFrame) return byFrame;
        }
        if (qKey && domId) {
            const byDom = shadowQuestions.find((q) => q.questionKey === qKey && String(q.domId || '') === domId);
            if (byDom) return byDom;
        }
        if (qKey) {
            return shadowQuestions.find((q) => getQuestionInstanceKey(q) === qKey || q.questionKey === qKey) || null;
        }
        return null;
    }

    function matchUiAnswerToTarget(uiAnswer, target) {
        if (!uiAnswer || !target) return false;
        const orig = uiAnswer.raw?.original || uiAnswer.original || null;
        if (orig && orig === target) return true;
        const uiSlot = getAnswerSlotQualifier(orig || uiAnswer);
        const tSlot = getAnswerSlotQualifier(target);
        if (uiSlot && tSlot && uiSlot !== tSlot) return false;
        const uiKey = String(orig?.answerKey || uiAnswer.answerKey || '').trim().toLowerCase();
        const tKey = String(target.answerKey || '').trim().toLowerCase();
        if (uiKey && tKey && uiKey === tKey) return true;
        const uiText = normalizeAnswerDedupeText(orig?.answerText || uiAnswer.text || '');
        const tText = normalizeAnswerDedupeText(target.answerText ?? target ?? '');
        if (uiText && tText && uiText === tText) {
            if (uiKey && tKey && uiKey !== tKey) return false;
            return true;
        }
        return false;
    }

    function getStatsEntryForShadowQuestion(q) {
        if (!q) return createEmptyStatsEntry();
        const key = String(q.questionKey || '');
        if (!key) return createEmptyStatsEntry();
        if (isTopFrame && q.fromIframe) {
            const frameId = String(q.frameId || '').trim();
            if (frameId && topFrameIframeSnapshots.has(frameId)) {
                const snapStats = topFrameIframeSnapshots.get(frameId)?.stats;
                if (snapStats && typeof snapStats === 'object' && Object.prototype.hasOwnProperty.call(snapStats, key)) {
                    return snapStats[key] || createEmptyStatsEntry();
                }
                return createEmptyStatsEntry();
            }
            if (topFrameIframeStats && Object.prototype.hasOwnProperty.call(topFrameIframeStats, key)) {
                return topFrameIframeStats[key] || createEmptyStatsEntry();
            }
        }
        if (isTopFrame && !q.fromIframe && topFrameLocalStats && Object.prototype.hasOwnProperty.call(topFrameLocalStats, key)) {
            return topFrameLocalStats[key] || createEmptyStatsEntry();
        }
        return shadowStats[key] || createEmptyStatsEntry();
    }

    function attachUiAnswerIdsToTargets(targets, uiQuestion, normalizedAnswers) {
        const list = Array.isArray(targets) ? targets : [];
        if (Array.isArray(normalizedAnswers) && normalizedAnswers.length === list.length) {
            return list.map((t, idx) => {
                const uiId = normalizedAnswers[idx]?.id ? String(normalizedAnswers[idx].id) : '';
                if (!uiId) return t;
                return Object.assign({}, typeof t === 'object' && t ? t : { answerText: String(t ?? '') }, { _uiAnswerId: uiId });
            });
        }
        const usable = (uiQuestion && Array.isArray(uiQuestion.answers))
            ? uiQuestion.answers.filter((a) => a && a.source !== 'incorrect')
            : [];
        if (!usable.length) return list;
        const usedIds = new Set();
        return list.map((t) => {
            const match = usable.find((a) => !usedIds.has(a.id) && matchUiAnswerToTarget(a, t));
            if (!match) return t;
            usedIds.add(match.id);
            return Object.assign({}, typeof t === 'object' && t ? t : { answerText: String(t ?? '') }, { _uiAnswerId: String(match.id) });
        });
    }

    function resolveAppliedUiAnswerIds(uiQuestion, candidateAnswers, appliedTargets, appliedOk, appliedCount, totalCount, directAppliedIds) {
        if (Array.isArray(directAppliedIds) && directAppliedIds.length > 0) {
            return Array.from(new Set(directAppliedIds.map(String).filter(Boolean)));
        }
        if (Array.isArray(appliedTargets) && appliedTargets.length > 0) {
            const directFromTargets = appliedTargets.map((t) => String(t?.uiAnswerId || '')).filter(Boolean);
            if (directFromTargets.length > 0) {
                return Array.from(new Set(directFromTargets));
            }
        }
        if (!uiQuestion || !Array.isArray(uiQuestion.answers)) return [];
        const usableAnswers = uiQuestion.answers.filter((a) => a && a.source !== 'incorrect');
        if (Array.isArray(appliedTargets) && appliedTargets.length > 0) {
            const matchedIds = [];
            const usedIds = new Set();
            appliedTargets.forEach((target) => {
                const match = usableAnswers.find((a) => !usedIds.has(a.id) && matchUiAnswerToTarget(a, target));
                if (match) {
                    usedIds.add(match.id);
                    matchedIds.push(match.id);
                }
            });
            return matchedIds;
        }
        if (appliedOk && appliedCount >= totalCount && Array.isArray(candidateAnswers) && candidateAnswers.length > 0) {
            const matchedIds = [];
            const usedIds = new Set();
            candidateAnswers.forEach((c) => {
                const match = usableAnswers.find((a) => !usedIds.has(a.id) && matchUiAnswerToTarget(a, c));
                if (match) {
                    usedIds.add(match.id);
                    matchedIds.push(match.id);
                }
            });
            return matchedIds;
        }
        return [];
    }

    function ensureShadowStickUI() {
        if (!window.MoodushStickUI) return null;
        if (isTopFrame) loadSavedPanelSizeForTopFrame();
        if (!shadowStickUI) shadowStickUI = window.MoodushStickUI.createMoodushStickUI({
            subtitle: 'OpenEdu',
            theme: settings?.ui?.theme || 'auto',
            displayMode: settings?.openedu?.displayMode === 'popover' ? 'popover' : 'sidebar',
            screenshotButtonEnabled: settings?.openedu?.screenshotButtonEnabled === true,
            showFallbackStats: settings?.openedu?.showFallbackStats !== false,
            showRestorePill: false,
            hotkeyHint: settings?.openedu?.stickHotkey || 'Alt+KeyS',
            initialPanelSize: isTopFrame ? cachedSavedPanelSize : null,
            onPanelResize: isTopFrame ? (size) => persistPanelSizeForTopFrame(size) : undefined,
            onPanelToggle: (open) => { if (open) void syncShadowUpdateNotice(); },
            onInlineTriggerOpen: !isTopFrame ? ({ questionId, questionKey, domId }) => {
                if (settings?.openedu?.displayMode === 'popover') return;
                try {
                    window.top.postMessage({
                        type: 'PARAMEXT_OPENEDU_OPEN_PANEL',
                        frameId: frameSyncId,
                        questionId: String(questionId || ''),
                        questionKey: String(questionKey || questionId || ''),
                        domId: String(domId || '')
                    }, frameOrigin());
                } catch (_) {}
            } : undefined,
            onScreenshotQuestion: (ref) => requestQuestionScreenshot(ref),
            onThemeChange: (themeState) => {
                const pref = themeState?.preference;
                if (!pref || !settings || settings.ui?.theme === pref) return;
                settings.ui = Object.assign({}, settings.ui || {}, { theme: pref });
                if (typeof window.ParamExtSettings?.patchSettingsObject === 'function') {
                    void window.ParamExtSettings.patchSettingsObject({ ui: { theme: pref } }).catch(() => {});
                } else if (typeof window.ParamExtSettings?.updateSettings === 'function') {
                    void window.ParamExtSettings.updateSettings((d) => {
                        d.ui.theme = pref;
                        return d;
                    }).catch(() => {});
                }
            },
            onDismissUpdate: (version) => {
                const targetVer = normalizeUpdateNoticeVersion(version || cachedUpdateNotice?.latestVersion || cachedUpdateNotice?.version || '');
                if (targetVer) {
                    dismissedUpdateVersion = targetVer;
                }
                cachedUpdateNotice = null;
                shadowStickUI?.setUpdateInfo?.(null);
                if (targetVer && window.MoodushUpdateNotice?.dismissExtensionUpdate) {
                    void window.MoodushUpdateNotice.dismissExtensionUpdate(targetVer, chrome?.storage?.local);
                }
            },
            inlineOnly: !isTopFrame,
            onApplyAnswer: ({questionId, questionKey, frameId, domId, instanceKey, answer, mode}) => {
                if (!isOpeneduPlatformEnabled()) return {ok:false, appliedCount:0, totalCount:1, appliedAnswerIds: [], undoToken: ''};
                const question = findShadowQuestionByUiRef({ questionId, questionKey, frameId, domId, instanceKey });
                if (!question) return {ok:false, appliedCount:0, totalCount:1, appliedAnswerIds: [], undoToken: ''};
                const preSnapshot = captureQuestionDomSnapshot(question);
                delete question.applyResult;
                const isIframeTarget = Boolean(question.fromVirtualContent || (isTopFrame && question.fromIframe));
                const rawRes = requestApplyAnswers(question, [answer.original || answer], mode === 'add' ? 'add' : 'set-all', 'manual', undefined, { detailed: isIframeTarget });
                const finalizeSingle = (resolved) => {
                    const isObj = Boolean(resolved && typeof resolved === 'object');
                    const appliedOk = isObj ? resolved.ok === true : resolved === true;
                    const appliedCount = isObj
                        ? Number(resolved.applied || 0)
                        : (question.applyResult?.applied ?? (appliedOk ? 1 : 0));
                    const totalCount = isObj
                        ? Number(resolved.total || 1)
                        : (question.applyResult?.total ?? 1);
                    let undoToken = '';
                    if (isObj && resolved.frameUndoToken) {
                        undoToken = saveUndoSnapshotRecord({
                            kind: 'iframe',
                            frameId: resolved.frameId || question.frameId || '',
                            frameUndoToken: resolved.frameUndoToken
                        });
                    } else if (preSnapshot && (appliedOk || appliedCount > 0)) {
                        const postSig = captureQuestionControlStateSignature(preSnapshot.block);
                        if (postSig !== preSnapshot.preApplySignature) {
                            preSnapshot.postApplySignature = postSig;
                            undoToken = saveUndoSnapshotRecord({ kind: 'single', snapshot: preSnapshot });
                        }
                    }
                    const appliedAnswerIds = (appliedOk || appliedCount > 0) && answer?.id ? [answer.id] : [];
                    if (appliedOk || appliedCount > 0) {
                        scheduleShadowModelRefresh(0);
                    }
                    return {
                        ok: appliedOk,
                        appliedCount,
                        totalCount,
                        appliedAnswerIds,
                        replacedExisting: isObj ? Boolean(resolved.replacedExisting) : Boolean(appliedOk && preSnapshot?.hadExisting),
                        undoToken
                    };
                };
                if (rawRes && typeof rawRes.then === 'function') {
                    return rawRes.then(
                        finalizeSingle,
                        () => ({ ok: false, appliedCount: 0, totalCount: question.applyResult?.total ?? 1, appliedAnswerIds: [], undoToken: '' })
                    );
                }
                return finalizeSingle(rawRes);
            },
            onUndo: ({ undoToken } = {}) => {
                return executeUndoRecord(undoToken);
            },
            onApplyQuestion: async ({questionId, questionKey, frameId, domId, instanceKey, answers, normalizedAnswers, mode}) => {
                if (!isOpeneduPlatformEnabled()) return {ok:false, appliedCount:0, totalCount:1, appliedAnswerIds: [], undoToken: ''};
                const groupedRec = questionId ? shadowGroupedModelsById.get(String(questionId)) : null;
                if (groupedRec && Array.isArray(groupedRec.members) && groupedRec.members.length > 0) {
                    const batchUndoEntries = [];
                    const appliedAnswerIds = [];
                    let appliedCount = 0;
                    let totalCount = 0;
                    const applyGen = runtimeGeneration;
                    const applyConn = connectionEpoch;
                    for (const member of groupedRec.members) {
                        if (!isRuntimeCurrent(applyGen, applyConn)) break;
                        const q = member.question;
                        const entry = getStatsEntryForShadowQuestion(q);
                        const presentation = getQuestionPresentationState(entry);
                        const buckets = getShadowQuestionSafeBuckets(presentation, q);
                        const verifiedList = filterOutKnownIncorrectAnswers(buckets.verified, presentation.incorrectAnswers);
                        if (!verifiedList.length) continue;
                        totalCount += 1;
                        const targetAns = q.allowsMultipleAnswers ? verifiedList : [verifiedList[0]];
                        const preSnapshot = captureQuestionDomSnapshot(q);
                        delete q.applyResult;
                        const isIframeTarget = Boolean(q.fromVirtualContent || (isTopFrame && q.fromIframe));
                        try {
                            const resolved = await Promise.resolve(
                                requestApplyAnswers(q, targetAns, 'set-all', 'manual', undefined, { detailed: isIframeTarget })
                            );
                            const isObj = Boolean(resolved && typeof resolved === 'object');
                            const ok = (isObj ? resolved.ok === true : resolved === true) && isRuntimeCurrent(applyGen, applyConn);
                            const itemApplied = isObj ? Number(resolved.applied || 0) : (q.applyResult?.applied ?? (ok ? targetAns.length : 0));
                            if (ok || itemApplied > 0) {
                                appliedCount += 1;
                                const slotMatchedIds = (groupedRec.groupModel.answers || [])
                                    .filter((a) => Number(a.slotNumber) === Number(member.slotNumber) && a.source === 'verified')
                                    .map((a) => a.id);
                                slotMatchedIds.forEach((id) => appliedAnswerIds.push(id));
                                if (isObj && resolved.frameUndoToken) {
                                    batchUndoEntries.push({
                                        kind: 'iframe',
                                        questionId: groupedRec.groupModel.id,
                                        frameId: resolved.frameId || q.frameId || '',
                                        frameUndoToken: resolved.frameUndoToken
                                    });
                                } else if (preSnapshot) {
                                    const postSig = captureQuestionControlStateSignature(preSnapshot.block);
                                    if (postSig !== preSnapshot.preApplySignature) {
                                        preSnapshot.postApplySignature = postSig;
                                        batchUndoEntries.push({
                                            kind: 'single',
                                            questionId: groupedRec.groupModel.id,
                                            snapshot: preSnapshot
                                        });
                                    }
                                }
                            }
                        } catch (_) {}
                    }
                    const undoToken = batchUndoEntries.length > 0
                        ? saveUndoSnapshotRecord({ kind: 'batch', entries: batchUndoEntries })
                        : '';
                    if (appliedCount > 0 || batchUndoEntries.length > 0) {
                        scheduleShadowModelRefresh(0);
                    }
                    return {
                        ok: totalCount > 0 && appliedCount === totalCount,
                        appliedCount,
                        totalCount: Math.max(1, totalCount),
                        appliedAnswerIds,
                        undoToken
                    };
                }
                const question = findShadowQuestionByUiRef({ questionId, questionKey, frameId, domId, instanceKey });
                const rawPairs = (Array.isArray(answers) ? answers : []).map((a, idx) => {
                    const orig = a?.original || a;
                    const uiId = normalizedAnswers?.[idx]?.id || a?.id || '';
                    return orig ? (uiId ? Object.assign({}, orig, { _uiAnswerId: String(uiId) }) : orig) : null;
                }).filter(Boolean);
                let list = rawPairs;
                if (question) {
                    const presentation = getQuestionPresentationState(getStatsEntryForShadowQuestion(question));
                    list = filterOutKnownIncorrectAnswers(list, presentation.incorrectAnswers);
                }
                if (!question || !list.length) return {ok:false, appliedCount:0, totalCount:Math.max(1, list.length), appliedAnswerIds: [], undoToken: ''};
                const uiQuestion = shadowStickUI?.getQuestions?.().find((item) => item.id === questionId || (item.instanceKey && item.instanceKey === getQuestionInstanceKey(question)) || item.id === question.questionKey);
                const payload = attachUiAnswerIdsToTargets(question.allowsMultipleAnswers ? list : [list[0]], uiQuestion);
                const preSnapshot = captureQuestionDomSnapshot(question);
                delete question.applyResult;
                const isIframeTarget = Boolean(question.fromVirtualContent || (isTopFrame && question.fromIframe));
                try {
                    const resolved = await Promise.resolve(
                        requestApplyAnswers(question, payload, mode === 'add' ? 'add' : 'set-all', 'manual', undefined, { detailed: isIframeTarget })
                    );
                    const isObj = Boolean(resolved && typeof resolved === 'object');
                    const appliedOk = isObj ? resolved.ok === true : resolved === true;
                    const appliedCount = isObj
                        ? Number(resolved.applied || 0)
                        : (question.applyResult?.applied ?? (appliedOk ? payload.length : 0));
                    const totalCount = isObj
                        ? Number(resolved.total || payload.length)
                        : (question.applyResult?.total ?? payload.length);
                    const appliedTargets = isObj
                        ? (Array.isArray(resolved.appliedTargets) ? resolved.appliedTargets : [])
                        : (Array.isArray(question.applyResult?.appliedTargets) ? question.applyResult.appliedTargets : []);
                    const directAppliedIds = isObj
                        ? (Array.isArray(resolved.appliedAnswerIds) ? resolved.appliedAnswerIds : [])
                        : (Array.isArray(question.applyResult?.appliedAnswerIds) ? question.applyResult.appliedAnswerIds : []);
                    let undoToken = '';
                    if (isObj && resolved.frameUndoToken) {
                        undoToken = saveUndoSnapshotRecord({
                            kind: 'iframe',
                            frameId: resolved.frameId || question.frameId || '',
                            frameUndoToken: resolved.frameUndoToken
                        });
                    } else if (preSnapshot && (appliedOk || appliedCount > 0)) {
                        const postSig = captureQuestionControlStateSignature(preSnapshot.block);
                        if (postSig !== preSnapshot.preApplySignature) {
                            preSnapshot.postApplySignature = postSig;
                            undoToken = saveUndoSnapshotRecord({ kind: 'single', snapshot: preSnapshot });
                        }
                    }
                    const appliedAnswerIds = resolveAppliedUiAnswerIds(uiQuestion, payload, appliedTargets, appliedOk, appliedCount, totalCount, directAppliedIds);
                    if (appliedOk || appliedCount > 0) {
                        scheduleShadowModelRefresh(0);
                    }
                    return {
                        ok: appliedOk,
                        appliedCount,
                        totalCount,
                        appliedAnswerIds,
                        undoToken
                    };
                } catch (_) {
                    return {
                        ok: false,
                        appliedCount: 0,
                        totalCount: question.applyResult?.total ?? payload.length,
                        appliedAnswerIds: [],
                        undoToken: ''
                    };
                }
            },
            onApplyAll: async ({mode = 'verified', replaceFilled = false, targetPlan = null} = {}) => {
                if (!isOpeneduPlatformEnabled()) {
                    return { ok: false, appliedCount: 0, skippedCount: 0, totalCount: 0, failedCount: 0, undoToken: '', results: [] };
                }
                const allowReplace = Boolean(replaceFilled) && mode === 'verified';
                const uiQuestions = shadowStickUI?.getQuestions?.() || [];
                const targets = [];
                let preSkippedCount = 0;

                if (Array.isArray(targetPlan) && targetPlan.length > 0) {
                    // Execute strictly the frozen plan (never re-scan unrelated questions!)
                    for (const planned of targetPlan) {
                        if (!planned) continue;
                        const q = findShadowQuestionByUiRef(planned);
                        if (!q) {
                            preSkippedCount += 1;
                            continue;
                        }
                        const entry = getStatsEntryForShadowQuestion(q);
                        if (entry?.error) {
                            preSkippedCount += 1;
                            continue;
                        }
                        const presentation = getQuestionPresentationState(entry);
                        const livePlan = inspectQuestionVerifiedPlan(q, presentation, entry);
                        if (mode === 'verified') {
                            if (!livePlan.hasVerified || livePlan.isLocked || livePlan.unsupportedForBulk || livePlan.alreadyMatchesVerified) {
                                preSkippedCount += 1;
                                continue;
                            }
                            if (!allowReplace && livePlan.hasExistingValue) {
                                preSkippedCount += 1;
                                continue;
                            }
                            if (planned.stateSignature && livePlan.stateSignature && livePlan.stateSignature !== planned.stateSignature) {
                                preSkippedCount += 1;
                                continue;
                            }
                            if (allowReplace && q.fromIframe && (!planned.stateSignature || !livePlan.stateSignature || livePlan.stateSignature !== planned.stateSignature)) {
                                preSkippedCount += 1;
                                continue;
                            }
                            if (planned.targetAnswersFingerprint && livePlan.verifiedTargetsFingerprint !== planned.targetAnswersFingerprint) {
                                preSkippedCount += 1;
                                continue;
                            }
                        }
                        const candidateAnswers = mode === 'verified'
                            ? livePlan.verifiedTargets
                            : getShadowQuestionApplyCandidates(q, presentation, mode, { replaceFilled: allowReplace });
                        if (!candidateAnswers.length) {
                            preSkippedCount += 1;
                            continue;
                        }
                        const instKey = getQuestionInstanceKey(q);
                        const uiQuestion = uiQuestions.find((item) => (planned.questionId && item.id === planned.questionId) || item.instanceKey === instKey || item.id === q.questionKey);
                        const taggedAnswers = attachUiAnswerIdsToTargets(candidateAnswers, uiQuestion);
                        targets.push({
                            question: q,
                            uiQuestion,
                            uiQuestionId: uiQuestion?.id || planned.questionId || q.questionKey,
                            groupQuestionId: planned.groupQuestionId ? String(planned.groupQuestionId) : '',
                            answers: taggedAnswers,
                            expectedStateSignature: planned.stateSignature || livePlan.stateSignature || '',
                            expectedTargetsFingerprint: planned.targetAnswersFingerprint || livePlan.verifiedTargetsFingerprint || ''
                        });
                    }
                } else {
                    for (const q of shadowQuestions) {
                        const entry = getStatsEntryForShadowQuestion(q);
                        if (entry?.error) continue;
                        const presentation = getQuestionPresentationState(entry);
                        const livePlan = inspectQuestionVerifiedPlan(q, presentation, entry);
                        if (livePlan.unsupportedForBulk) continue;
                        const candidateAnswers = getShadowQuestionApplyCandidates(q, presentation, mode, { replaceFilled: allowReplace });
                        if (!candidateAnswers.length) continue;
                        const instKey = getQuestionInstanceKey(q);
                        const uiQuestion = uiQuestions.find((item) => item.instanceKey === instKey || item.id === q.questionKey);
                        const taggedAnswers = attachUiAnswerIdsToTargets(candidateAnswers, uiQuestion);
                        targets.push({
                            question: q,
                            uiQuestion,
                            uiQuestionId: uiQuestion?.id || q.questionKey,
                            answers: taggedAnswers,
                            expectedStateSignature: livePlan.stateSignature || '',
                            expectedTargetsFingerprint: livePlan.verifiedTargetsFingerprint || ''
                        });
                    }
                }

                let appliedCount = 0;
                let skippedCount = preSkippedCount;
                let failedCount = 0;
                const results = [];
                const batchUndoEntries = [];
                const applyGen = runtimeGeneration;
                const applyConn = connectionEpoch;
                for (const item of targets) {
                    if (!isRuntimeCurrent(applyGen, applyConn)) {
                        break;
                    }
                    const entry = getStatsEntryForShadowQuestion(item.question);
                    const presentation = getQuestionPresentationState(entry);
                    const livePlan = inspectQuestionVerifiedPlan(item.question, presentation, entry);
                    if (mode === 'verified') {
                        if (livePlan.isLocked || livePlan.unsupportedForBulk || livePlan.alreadyMatchesVerified) {
                            skippedCount += 1;
                            continue;
                        }
                        if (!allowReplace && livePlan.hasExistingValue) {
                            skippedCount += 1;
                            continue;
                        }
                        if (item.expectedStateSignature && livePlan.stateSignature && livePlan.stateSignature !== item.expectedStateSignature) {
                            skippedCount += 1;
                            continue;
                        }
                        if (item.expectedTargetsFingerprint && livePlan.verifiedTargetsFingerprint !== item.expectedTargetsFingerprint) {
                            skippedCount += 1;
                            continue;
                        }
                    }

                    const preSnapshot = captureQuestionDomSnapshot(item.question);
                    const isIframeTarget = Boolean(item.question.fromVirtualContent || (isTopFrame && item.question.fromIframe));
                    delete item.question.applyResult;
                    let ok = false;
                    let skipped = false;
                    let itemApplied = 0;
                    let itemTotal = item.answers.length;
                    let itemAppliedTargets = [];
                    let itemDirectIds = [];
                    try {
                        const res = await Promise.resolve(
                            requestApplyAnswers(item.question, item.answers, 'set-all', 'manual', undefined, {
                                skipIfAnswered: !allowReplace && mode !== 'suggested',
                                detailed: isIframeTarget,
                                expectedStateSignature: item.expectedStateSignature || '',
                                expectedTargetFingerprint: item.expectedTargetsFingerprint || '',
                                requireStateSignature: allowReplace && isIframeTarget && mode === 'verified',
                                isBulkApply: true
                            })
                        );
                        const isObj = Boolean(res && typeof res === 'object');
                        skipped = isObj && res.skipped === true;
                        ok = (isObj ? res.ok === true : res === true) && isRuntimeCurrent(applyGen, applyConn);
                        itemApplied = isObj ? Number(res.applied || 0) : (item.question.applyResult?.applied ?? (ok ? item.answers.length : 0));
                        itemTotal = isObj ? Number(res.total || item.answers.length) : (item.question.applyResult?.total ?? item.answers.length);
                        itemAppliedTargets = isObj
                            ? (Array.isArray(res.appliedTargets) ? res.appliedTargets : [])
                            : (Array.isArray(item.question.applyResult?.appliedTargets) ? item.question.applyResult.appliedTargets : []);
                        itemDirectIds = isObj
                            ? (Array.isArray(res.appliedAnswerIds) ? res.appliedAnswerIds : [])
                            : (Array.isArray(item.question.applyResult?.appliedAnswerIds) ? item.question.applyResult.appliedAnswerIds : []);
                        if (isObj && res.frameUndoToken) {
                            batchUndoEntries.push({
                                kind: 'iframe',
                                questionId: item.uiQuestionId,
                                frameId: res.frameId || item.question.frameId || '',
                                frameUndoToken: res.frameUndoToken
                            });
                        } else if (preSnapshot && (ok || itemApplied > 0)) {
                            const postSig = captureQuestionControlStateSignature(preSnapshot.block);
                            if (postSig !== preSnapshot.preApplySignature) {
                                preSnapshot.postApplySignature = postSig;
                                batchUndoEntries.push({
                                    kind: 'single',
                                    questionId: item.uiQuestionId,
                                    snapshot: preSnapshot
                                });
                            }
                        }
                    } catch (_) {
                        ok = false;
                    }
                    if (skipped) {
                        skippedCount += 1;
                        continue;
                    }
                    if (ok) {
                        appliedCount += 1;
                    } else {
                        failedCount += 1;
                    }
                    const appliedAnswerIds = resolveAppliedUiAnswerIds(
                        item.uiQuestion,
                        item.answers,
                        itemAppliedTargets,
                        ok,
                        itemApplied,
                        itemTotal,
                        itemDirectIds
                    );
                    results.push({
                        questionId: item.uiQuestionId,
                        groupQuestionId: item.groupQuestionId || '',
                        ok,
                        appliedCount: itemApplied,
                        totalCount: itemTotal,
                        appliedAnswerIds,
                        answerIds: appliedAnswerIds
                    });
                }

                const batchUndoToken = batchUndoEntries.length > 0
                    ? saveUndoSnapshotRecord({ kind: 'batch', entries: batchUndoEntries })
                    : '';
                if (appliedCount > 0 || batchUndoEntries.length > 0) {
                    scheduleShadowModelRefresh(0);
                }
                const attemptedTotal = appliedCount + failedCount;
                return {
                    ok: appliedCount > 0 && failedCount === 0,
                    appliedCount,
                    skippedCount,
                    totalCount: attemptedTotal || targets.length,
                    failedCount,
                    undoToken: batchUndoToken,
                    results
                };
            },
            onScrollToQuestion: (q) => {
                const groupedRec = q?.id ? shadowGroupedModelsById.get(String(q.id)) : null;
                if (groupedRec && groupedRec.members && groupedRec.members[0]?.question) {
                    return requestScrollToQuestion(groupedRec.members[0].question);
                }
                const ref = {
                    instanceKey: q?.instanceKey || '',
                    questionKey: q?.questionKey || q?.id || '',
                    frameId: q?.frameId || '',
                    domId: q?.domId || '',
                    prompt: q?.prompt || ''
                };
                const question = findShadowQuestionByUiRef(ref) || findQuestionByExactOrReference(shadowQuestions, ref);
                if (question) {
                    return requestScrollToQuestion(question);
                }
                return false;
            },
            onRefresh: refreshShadowStick,
            onRetry: refreshShadowStick,
            onToggleWandsVisibility: hidden => setWandsHidden(hidden, true)
        });
        shadowStickUI.ensureMounted();
        syncShadowStickPreferences();
        return shadowStickUI;
    }

    function renderShadowStick(stats, questions, renderOpts) {
        if (!isOpeneduPlatformEnabled()) return;
        const ui = ensureShadowStickUI();
        if (!ui) return;
        const showFallback = settings?.openedu?.showFallbackStats !== false;
        if (typeof ui.setShowFallbackStats === 'function') {
            ui.setShowFallbackStats(showFallback);
        }
        const isCombinedCall = Boolean(renderOpts && renderOpts.isCombined === true);
        if (isTopFrame) {
            const incoming = Array.isArray(questions) ? questions : [];
            const incomingLocals = incoming.filter((q) => q && !q.fromIframe);
            if (!isCombinedCall && incomingLocals.length > 0) {
                topFrameLocalQuestions = incomingLocals;
                const localKeys = new Set(incomingLocals.map((q) => String(q.questionKey || '')).filter(Boolean));
                const nextLocalStats = {};
                const srcStats = stats && typeof stats === 'object' ? stats : {};
                localKeys.forEach((k) => {
                    if (Object.prototype.hasOwnProperty.call(srcStats, k)) {
                        nextLocalStats[k] = srcStats[k];
                    }
                });
                topFrameLocalStats = nextLocalStats;
            } else if (!incoming.length && topFrameIframeQuestions?.length) {
                questions = topFrameIframeQuestions;
                stats = topFrameIframeStats;
            }
        }
        shadowQuestions = questions || [];
        shadowStats = stats || {};
        const keyCounts = new Map();
        shadowQuestions.forEach((q) => {
            const k = String(q?.questionKey || '');
            keyCounts.set(k, (keyCounts.get(k) || 0) + 1);
        });
        const rawEntries = shadowQuestions.map((q, index) => {
            const entry = getStatsEntryForShadowQuestion(q);
            const presentation = getQuestionPresentationState(entry);
            const buckets = getShadowQuestionSafeBuckets(presentation, q);
            const plan = inspectQuestionVerifiedPlan(q, presentation, entry);
            const sources = ['verified', 'fallback', 'incorrect'];
            const similarity = presentation.isSimilar && presentation.matchedScore > 0
                ? presentation.matchedScore
                : null;
            const instanceKey = getQuestionInstanceKey(q);
            const modelId = (keyCounts.get(String(q.questionKey || '')) || 0) > 1 ? instanceKey : q.questionKey;
            const promptText = q.prompt || q.questionText || q.questionKey;
            const model = {
                id: modelId,
                instanceKey,
                questionKey: q.questionKey,
                domId: q.domId || '',
                frameId: q.frameId || '',
                number: index + 1,
                prompt: promptText,
                questionType: q.questionType || q.type || '',
                allowsMultipleAnswers: Boolean(q.allowsMultipleAnswers),
                hasExistingValue: plan.hasExistingValue,
                alreadyMatchesVerified: plan.alreadyMatchesVerified,
                canApplyEmpty: plan.canApplyEmpty,
                canReplaceFilled: plan.canReplaceFilled,
                stateSignature: plan.stateSignature,
                verifiedTargetsFingerprint: plan.verifiedTargetsFingerprint,
                matchKind: presentation.matchKind,
                isSimilar: Boolean(presentation.isSimilar),
                similarity,
                validationError: entry?.error || null,
                answers: sources.flatMap((bucketName) => buckets[bucketName].map((a, n) => {
                    const effectiveSource = (presentation.isSimilar && bucketName === 'verified')
                        ? 'similar'
                        : bucketName;
                    const slotPart = getAnswerSlotQualifier(a);
                    const baseKeyPart = a.answerKey ? a.answerKey : String(n);
                    const ansId = bucketName + ':' + (slotPart ? (slotPart + ':' + baseKeyPart) : baseKeyPart);
                    return {
                        id: ansId,
                        answerKey: a.answerKey || '',
                        slotKey: slotPart,
                        orderIndex: (a.orderIndex !== undefined && a.orderIndex !== null && Number.isFinite(Number(a.orderIndex)))
                            ? Number(a.orderIndex)
                            : null,
                        text: a.answerText,
                        source: effectiveSource,
                        trust: bucketName,
                        isSimilar: Boolean(presentation.isSimilar),
                        similarity: presentation.isSimilar && bucketName !== 'incorrect' ? similarity : null,
                        matchKind: presentation.matchKind,
                        original: a,
                        count: Number.isFinite(Number(a.count)) ? Number(a.count) : 0
                    };
                }))
            };
            const blankInfo = extractInlineBlankPattern(promptText);
            const problemGroupId = blankInfo ? getQuestionProblemGroupId(q) : '';
            const groupScopeKey = (blankInfo && problemGroupId)
                ? (String(q.frameId || 'top') + '::' + problemGroupId + '::' + blankInfo.normalizedTemplate)
                : '';
            return { question: q, model, plan, blankInfo, groupScopeKey };
        });

        // Visual grouping of compound inline blanks ([ANSWER k] / [BLANK k] within the same .problem block)
        // into ONE card and ONE inline trigger while keeping V2 keys & API DTOs 100% unchanged!
        const groupBuckets = new Map();
        rawEntries.forEach((entry) => {
            if (!entry.groupScopeKey) return;
            if (!groupBuckets.has(entry.groupScopeKey)) {
                groupBuckets.set(entry.groupScopeKey, []);
            }
            groupBuckets.get(entry.groupScopeKey).push(entry);
        });

        const validGroupScopes = new Set();
        groupBuckets.forEach((members, scopeKey) => {
            const distinctSlots = new Set(members.map((m) => m.blankInfo.slotNumber));
            if (members.length >= 2 && distinctSlots.size >= 2) {
                validGroupScopes.add(scopeKey);
            }
        });

        const nextGroupedMap = new Map();
        const emittedGroups = new Set();
        const visualEntries = [];

        rawEntries.forEach((entry) => {
            if (!entry.groupScopeKey || !validGroupScopes.has(entry.groupScopeKey)) {
                visualEntries.push({ isGroup: false, model: entry.model, question: entry.question });
                return;
            }
            if (emittedGroups.has(entry.groupScopeKey)) {
                return;
            }
            emittedGroups.add(entry.groupScopeKey);

            const sortedMembers = groupBuckets.get(entry.groupScopeKey)
                .slice()
                .sort((a, b) => Number(a.blankInfo.slotNumber) - Number(b.blankInfo.slotNumber));
            const first = sortedMembers[0];
            const groupId = 'group:' + first.model.id;

            const slots = [];
            const combinedAnswers = [];
            const memberPlans = [];
            let anyExisting = false;
            let anyCanApplyEmpty = false;
            let anyCanReplaceFilled = false;
            let verifiedMemberCount = 0;
            let matchedVerifiedMemberCount = 0;
            let firstValidationError = null;

            sortedMembers.forEach((member) => {
                const slotNum = member.blankInfo.slotNumber;
                if (member.model.hasExistingValue) anyExisting = true;
                if (member.model.canApplyEmpty) anyCanApplyEmpty = true;
                if (member.model.canReplaceFilled) anyCanReplaceFilled = true;
                if (member.plan.hasVerified) {
                    verifiedMemberCount += 1;
                    if (member.model.alreadyMatchesVerified) {
                        matchedVerifiedMemberCount += 1;
                    }
                }
                if (!firstValidationError && member.model.validationError) {
                    firstValidationError = member.model.validationError;
                }
                slots.push({
                    slotNumber: slotNum,
                    questionId: member.model.id,
                    questionKey: member.model.questionKey,
                    instanceKey: member.model.instanceKey,
                    domId: member.model.domId,
                    frameId: member.model.frameId,
                    validationError: member.model.validationError || null
                });
                memberPlans.push({
                    questionId: member.model.id,
                    questionKey: member.model.questionKey,
                    instanceKey: member.model.instanceKey,
                    domId: member.model.domId,
                    frameId: member.model.frameId,
                    alreadyMatchesVerified: member.model.alreadyMatchesVerified,
                    canApplyEmpty: member.model.canApplyEmpty,
                    canReplaceFilled: member.model.canReplaceFilled,
                    stateSignature: member.model.stateSignature,
                    verifiedTargetsFingerprint: member.model.verifiedTargetsFingerprint
                });
                member.model.answers.forEach((ans) => {
                    combinedAnswers.push(Object.assign({}, ans, {
                        id: 's' + String(slotNum) + ':' + ans.id,
                        slotNumber: slotNum,
                        slotQuestionId: member.model.id,
                        slotQuestionKey: member.model.questionKey,
                        slotInstanceKey: member.model.instanceKey,
                        slotDomId: member.model.domId,
                        slotFrameId: member.model.frameId
                    }));
                });
            });

            const groupModel = {
                id: groupId,
                instanceKey: first.model.instanceKey,
                questionKey: first.model.questionKey,
                domId: first.model.domId,
                frameId: first.model.frameId,
                number: visualEntries.length + 1,
                prompt: first.blankInfo.cleanPrompt,
                questionType: first.model.questionType || 'select',
                allowsMultipleAnswers: true,
                isGroupedBlanks: true,
                slotCount: sortedMembers.length,
                slots,
                memberQuestionIds: sortedMembers.map((m) => m.model.id),
                memberQuestionKeys: sortedMembers.map((m) => m.model.questionKey),
                memberInstanceKeys: sortedMembers.map((m) => m.model.instanceKey),
                memberPlans,
                hasExistingValue: anyExisting,
                alreadyMatchesVerified: verifiedMemberCount > 0 && matchedVerifiedMemberCount === verifiedMemberCount,
                canApplyEmpty: anyCanApplyEmpty,
                canReplaceFilled: anyCanReplaceFilled,
                stateSignature: sortedMembers.map((m) => m.model.stateSignature || '').join('|'),
                verifiedTargetsFingerprint: sortedMembers.map((m) => m.model.verifiedTargetsFingerprint || '').join('|'),
                matchKind: sortedMembers.some((m) => m.model.matchKind === 'similar' || m.model.matchKind === 'course_fallback') ? 'similar' : first.model.matchKind,
                isSimilar: sortedMembers.every((m) => m.model.isSimilar),
                similarity: first.model.similarity,
                validationError: firstValidationError,
                answers: combinedAnswers
            };

            const groupRecord = {
                groupModel,
                members: sortedMembers.map((m) => ({
                    slotNumber: m.blankInfo.slotNumber,
                    question: m.question,
                    model: m.model,
                    plan: m.plan
                }))
            };
            nextGroupedMap.set(groupId, groupRecord);
            visualEntries.push({ isGroup: true, model: groupModel, groupRecord });
        });

        shadowGroupedModelsById = nextGroupedMap;
        const models = visualEntries.map((ve, idx) => Object.assign({}, ve.model, { number: idx + 1 }));

        ui.setQuestions(models);
        void syncShadowUpdateNotice();
        const matchedCount = models.filter(q => q.answers.some((a) => a.source !== 'incorrect')).length;
        const result = shadowResult;
        let status = !hasOpeneduApiToken() || result?.status === 401 ? 'auth-required'
            : result?.status === 429 ? 'rate-limited'
            : result?.status === 422 || result?.isolated?.length ? 'validation-error'
            : result && !result.ok && shadowCachedAt ? 'offline-with-cache'
            : !models.length ? ((shadowUnsupported || window.ParamExtOpeneduReminders?.hasSavedUnsupportedTask() || openeduShared.findUnsupportedTasks(document).length) ? 'unsupported' : 'empty')
            : matchedCount === models.length ? 'ready' : matchedCount ? 'partial' : 'empty';
        ui.setState({status, matchedCount, totalCount:models.length, cachedAt:shadowCachedAt,
            retryAfterSeconds:Math.max(1, Math.ceil(((rateLimitUntil || (Date.now() + (result?.retryAfterSec || 1) * 1000)) - Date.now()) / 1000)),
            errors:(result?.isolated || []).map(x => ({questionId:x.questionKey, title:x.questionKey, reason:x.error})).concat(result?.status === 422 ? [{reason:describeRequestError(result)}] : [])});
        const activeInlineKeys = new Set(models.map((m) => m.id));
        shadowInlineKeys.forEach(key => { if (!activeInlineKeys.has(key)) ui.unmountInlineTrigger(key); });
        shadowInlineKeys = activeInlineKeys;
        visualEntries.forEach((ve, idx) => {
            const targetId = models[idx]?.id || ve.model.id;
            if (ve.isGroup && ve.groupRecord) {
                const placement = resolveGroupedInlineTriggerPlacement(ve.groupRecord.members);
                if (placement && placement.anchorEl) {
                    ui.mountInlineTrigger(placement.anchorEl, targetId, {
                        placement: placement.placement,
                        referenceNode: placement.referenceNode
                    });
                }
                return;
            }
            const q = ve.question;
            const block = locateQuestionBlock(q);
            if (!block) return;
            const placement = resolveInlineTriggerPlacement(q, block);
            if (placement && placement.anchorEl) {
                ui.mountInlineTrigger(placement.anchorEl, targetId, {
                    placement: placement.placement,
                    referenceNode: placement.referenceNode
                });
            }
        });
    }

    function getInlineInputPrompt(block, options) {
        const type = options[0]?.inputType;
        if (!['text', 'select'].includes(type) || options.some(option => option.inputType !== type)) return '';
        const selector = type === 'select' ? 'select' : 'input[type="text"], input[type="number"], textarea';
        const scopeSelector = type === 'select' ? '.inline-optionresponse-text-wrap, .inline-optionresponse' : '.inline-input-task';
        const target = [...block.querySelectorAll(selector)].find(control => options.some(option =>
            (option.inputId && control.id === option.inputId)
            || (option.inputName && control.name === option.inputName)));
        const scope = target?.closest(scopeSelector) || block.closest(scopeSelector);
        return scope ? (readInputContext(scope, options, selector)?.text || '') : '';
    }

    function readInputContext(scope, options, selector = 'input[type="text"], input[type="number"], textarea') {
        const controls = [...scope.querySelectorAll(selector)];
        const targets = controls.filter(control => options.some(option =>
            (option.inputId && control.id === option.inputId)
            || (option.inputName && control.name === option.inputName)));
        if (!targets.length) return null;
        const clone = scope.cloneNode(true);
        if (typeof openeduShared.replaceMathNodesWithText === 'function') {
            openeduShared.replaceMathNodesWithText(clone);
        }
        const markers = [];
        [...clone.querySelectorAll(selector)].forEach((control, index) => {
            const marker = (targets.includes(controls[index]) ? 'ANSWER ' : 'BLANK ') + (index + 1);
            if (targets.includes(controls[index])) markers.push('[' + marker + ']');
            control.replaceWith(clone.ownerDocument.createTextNode(' [' + marker + '] '));
        });
        clone.querySelectorAll([
            PARAMEXT_WIDGET_SELECTOR, 'script', 'style', 'noscript', 'template', 'button', 'input', 'select',
            '[hidden]', '[aria-hidden="true"]', '.status', '.status-icon', '.indicator-container',
            '[id^="answer_"]', '.feedback', '.message', '.notification', '.solution', '.solution-span', '.trailing_text', '.hint',
            '.problem-progress', '.problem-results', '.submission-feedback', '.action', '.actions',
            '.sr', '.sr-only', '.MathJax_Preview', '.MJX_Assistive_MathML', 'mjx-assistive-mml'
        ].join(',')).forEach(node => node.remove());
        // Keep boundaries between block elements without losing the text nodes
        // on either side of an inline input. Do not read current input values.
        const read = node => {
            if (node.nodeType === Node.TEXT_NODE) return node.textContent || '';
            if (node.nodeType !== Node.ELEMENT_NODE) return '';
            if (node.tagName === 'BR') return ' ';
            const text = [...node.childNodes].map(read).join('');
            return /^(P|DIV|LI|TR|TD|TH|H[1-6]|LEGEND|FIELDSET|SECTION)$/.test(node.tagName) ? ' ' + text + ' ' : text;
        };
        const text = collapseWhitespace([read(clone), ...collectPromptMediaTokens(clone)].join(' '))
            .replace(/\s+([,.;:!?])/g, '$1');
        if (!text || !markers.every(marker => text.includes(marker))) return null;
        return { text, markers };
    }


    function renderInlineWands(statsByQuestion, questions) {
        if (window.MoodushStickUI) { renderShadowStick(statsByQuestion, questions); return; }
        const activeHosts = new Set();

        const docsForCleanup = getSearchDocuments();
        if (!hasOpeneduApiToken()) {
            docsForCleanup.forEach((doc) => {
                doc.querySelectorAll('[' + LEGACY_HOST_ATTR + '=inline]').forEach(node => node.remove());
            });
            return;
        }

        questions.forEach((question) => {
            const block = locateQuestionBlock(question);
            if (!block) {
                return;
            }

            const stats = statsByQuestion?.[question.questionKey] || createEmptyStatsEntry();
            const presentation = getQuestionPresentationState(stats);
            const verifiedAnswers = presentation.verifiedAnswers;
            const incorrectAnswers = presentation.incorrectAnswers;
            const fallbackAnswers = presentation.fallbackAnswers;
            const isMulti = questionAllowsMultipleAnswers(block);
            const hasAnswers = presentation.hasAnswers;
            const isSimilar = presentation.isSimilar;
            const isContentMatch = presentation.isContentMatch;

            let menus = legacyMenus.get(block);
            if (!menus) legacyMenus.set(block, menus = new Map());
            for (const [key, entry] of menus) {
                if (!entry.host.isConnected) menus.delete(key);
            }
            let entry = menus.get(question.questionKey);
            if (!entry?.host.isConnected) {
                const doc = block.ownerDocument;
                const host = doc.createElement('span');
                host.setAttribute(LEGACY_HOST_ATTR, 'inline');
                const shadow = createLegacyShadow(host);
                const menu = doc.createElement('span');
                menu.className = INLINE_MENU_CLASS;
                shadow.appendChild(menu);
                const anchor = block.querySelector('.problem-header, .problem-title, .question-title, legend, h3') || block;
                anchor.prepend(host);
                menus.set(question.questionKey, entry = { host, menu });
            }
            const { host, menu } = entry;
            host.hidden = wandsHidden;
            activeHosts.add(host);

            menu.innerHTML = '';

            const trigger = document.createElement('button');
            trigger.type = 'button';
            trigger.className = 'moodush-openedu-inline-wand'
                + (isSimilar ? ' moodush-openedu-inline-wand--similar' : '')
                + (!hasAnswers ? ' moodush-openedu-inline-wand--empty' : '')
                + (isContentMatch ? ' moodush-openedu-inline-wand--content' : '');
            trigger.textContent = hasAnswers
                ? (isSimilar ? '|*~' : '|*')
                : '|*';
            if (!hasAnswers) {
                trigger.title = isSimilar
                    ? 'Для этого вопроса нет точных ответов, только похожие данные'
                    : 'Для этого вопроса пока нет ответов';
            } else if (isSimilar) {
                trigger.title = isContentMatch
                    ? 'Статистика получена по содержанию вопроса'
                    : 'Статистика получена из похожего вопроса';
            } else {
                trigger.title = 'Открыть список проверенных ответов и статистики';
            }

            const popover = document.createElement('div');
            popover.className = 'moodush-openedu-inline-popover';

            const popTitle = document.createElement('div');
            popTitle.className = 'moodush-openedu-inline-title';
            popTitle.textContent = 'MooDuSh';
            popover.appendChild(popTitle);

            let actionsHost = popover;
            if (isSimilar) {
                const similarNotice = document.createElement('div');
                similarNotice.className = 'moodush-openedu-inline-similar-notice';
                similarNotice.textContent = 'Точный ответ для этого вопроса не найден. Показаны данные похожего вопроса.';
                popover.appendChild(similarNotice);

                const tabs = document.createElement('div');
                tabs.className = 'moodush-openedu-inline-tabs';

                const thisQuestionTab = document.createElement('button');
                thisQuestionTab.type = 'button';
                thisQuestionTab.className = 'moodush-openedu-inline-tab';
                thisQuestionTab.textContent = 'Этот вопрос';

                const similarQuestionTab = document.createElement('button');
                similarQuestionTab.type = 'button';
                similarQuestionTab.className = 'moodush-openedu-inline-tab active';
                similarQuestionTab.textContent = 'Похожий вопрос';

                tabs.appendChild(thisQuestionTab);
                tabs.appendChild(similarQuestionTab);
                popover.appendChild(tabs);

                const thisPane = document.createElement('div');
                thisPane.className = 'moodush-openedu-inline-tab-pane';
                thisPane.classList.add('hidden');
                thisPane.textContent = 'Для этого вопроса пока нет своей статистики.';

                const similarPane = document.createElement('div');
                similarPane.className = 'moodush-openedu-inline-tab-pane';

                thisQuestionTab.addEventListener('click', () => {
                    thisQuestionTab.classList.add('active');
                    similarQuestionTab.classList.remove('active');
                    thisPane.classList.remove('hidden');
                    similarPane.classList.add('hidden');
                });

                similarQuestionTab.addEventListener('click', () => {
                    similarQuestionTab.classList.add('active');
                    thisQuestionTab.classList.remove('active');
                    similarPane.classList.remove('hidden');
                    thisPane.classList.add('hidden');
                });

                popover.appendChild(thisPane);
                popover.appendChild(similarPane);
                actionsHost = similarPane;
            }

            const applyVerified = document.createElement('button');
            applyVerified.type = 'button';
            applyVerified.className = 'moodush-openedu-inline-action';
            applyVerified.textContent = isMulti
                ? (isSimilar ? 'Вставить ответы похожего вопроса' : 'Вставить правильные ответы')
                : (isSimilar ? 'Вставить ответ похожего вопроса' : 'Вставить правильный ответ');
            applyVerified.disabled = verifiedAnswers.length === 0;
            applyVerified.addEventListener('click', () => {
                const payload = isMulti ? verifiedAnswers : [verifiedAnswers[0]];
                const mode = 'set-all';
                void handleApplyOutcome(requestApplyAnswers(question, payload, mode), () => {
                    maybeLogBackendIssue('openedu_apply_failed', {
                        questionKey: question.questionKey,
                        mode,
                        source: 'verified'
                    });
                });
            });
            actionsHost.appendChild(applyVerified);

            if (settings.openedu.showFallbackStats) {
                const applyFallback = document.createElement('button');
                applyFallback.type = 'button';
                applyFallback.className = 'moodush-openedu-inline-action fallback';
                applyFallback.textContent = isMulti
                    ? (isSimilar ? 'Вставить популярные ответы похожего вопроса' : 'Вставить популярные ответы')
                    : (isSimilar ? 'Вставить популярный ответ похожего вопроса' : 'Вставить популярный ответ');
                applyFallback.disabled = fallbackAnswers.length === 0;
                applyFallback.addEventListener('click', () => {
                    const payload = isMulti ? fallbackAnswers : [fallbackAnswers[0]];
                    const mode = 'set-all';
                    void handleApplyOutcome(requestApplyAnswers(question, payload, mode), () => {
                        maybeLogBackendIssue('openedu_apply_failed', {
                            questionKey: question.questionKey,
                            mode,
                            source: 'fallback'
                        });
                    });
                });
                actionsHost.appendChild(applyFallback);
            }

            const list = document.createElement('ul');
            list.className = 'moodush-openedu-inline-stats';

            const allAnswers = mergeAndSortAnswers(verifiedAnswers, incorrectAnswers, fallbackAnswers);

            if (allAnswers.length === 0) {
                const empty = document.createElement('li');
                empty.className = 'moodush-openedu-inline-empty';
                empty.textContent = isSimilar ? 'Нет точных ответов, только похожие данные.' : 'Нет статистики по этому вопросу.';
                list.appendChild(empty);
            } else {
                const sectionHeader = document.createElement('li');
                sectionHeader.className = 'moodush-openedu-inline-section';
                sectionHeader.textContent = 'Ответы';
                list.appendChild(sectionHeader);

                allAnswers.forEach((answer) => {
                    const row = document.createElement('li');
                    row.className = 'moodush-openedu-inline-row';

                    const answerBtn = document.createElement('button');
                    answerBtn.type = 'button';
                    answerBtn.className = 'moodush-openedu-inline-answer';
                    answerBtn.className += answer.incorrectCount > 0 && !answer.isVerified
                        ? ' moodush-openedu-inline-answer--incorrect'
                        : '';
                    answerBtn.textContent = answer.isVerified
                        ? (answer.answerText + ' ✓')
                        : (answer.incorrectCount > 0 ? (answer.answerText + ' ✕') : answer.answerText);
                    answerBtn.title = 'Вставить этот вариант';
                    answerBtn.addEventListener('click', () => {
                        void handleApplyOutcome(requestApplyAnswers(question, [answer], 'set-all'), () => {
                            maybeLogBackendIssue('openedu_apply_failed', {
                                questionKey: question.questionKey,
                                answerText: answer.answerText,
                                answerKey: answer.answerKey || ''
                            });
                        });
                    });
                    
                    row.appendChild(answerBtn);

                    const countsContainer = document.createElement('div');
                    countsContainer.className = 'moodush-openedu-inline-counts';

                    if (answer.isVerified) {
                        const vCount = document.createElement('span');
                        vCount.className = 'moodush-openedu-inline-count verified';
                        vCount.textContent = answer.verifiedCount > 0 ? answer.verifiedCount : '✓';
                        vCount.title = answer.verifiedCount > 0
                            ? 'Подтверждено платформой: ' + answer.verifiedCount + ' раз'
                            : 'Ответ подтверждён платформой';
                        countsContainer.appendChild(vCount);
                    }

                    if (answer.incorrectCount > 0) {
                        const iCount = document.createElement('span');
                        iCount.className = 'moodush-openedu-inline-count incorrect';
                        iCount.textContent = answer.incorrectCount;
                        iCount.title = 'Платформа отметила как неверный: ' + answer.incorrectCount + ' раз';
                        countsContainer.appendChild(iCount);
                    }

                    const fCount = document.createElement('span');
                    fCount.className = 'moodush-openedu-inline-count fallback';
                    fCount.textContent = answer.fallbackCount;
                    fCount.title = 'Выбирали: ' + answer.fallbackCount + ' раз';
                    countsContainer.appendChild(fCount);

                    row.appendChild(countsContainer);
                    list.appendChild(row);
                });
            }

            actionsHost.appendChild(list);

            menu.appendChild(trigger);
            if (isSimilar) {
                const sourceMark = document.createElement('span');
                sourceMark.className = 'moodush-openedu-inline-source-mark';
                sourceMark.textContent = 'похож.';
                sourceMark.title = 'Данные не из этого вопроса, а из похожего';
                menu.appendChild(sourceMark);
            }
            menu.appendChild(popover);
        });

        const docs = getSearchDocuments();
        docs.forEach((doc) => {
            const stale = doc.querySelectorAll('[' + LEGACY_HOST_ATTR + '="inline"]');
            stale.forEach((node) => {
                if (!activeHosts.has(node)) {
                    node.remove();
                }
            });
        });
    }

    function setStickOnline(isOnline, detail) {
        if (!statusDot || !statusText) {
            return;
        }

        statusDot.classList.toggle('online', isOnline);
        statusText.textContent = detail || (isOnline ? 'API доступен' : 'API недоступен');
    }

    function getQuestionStatsKind(stats) {
        const presentation = getQuestionPresentationState(stats);
        if (!presentation.hasAnswers) {
            return 'missing';
        }
        if (presentation.isSimilar) {
            return 'similar';
        }
        if (presentation.isContentMatch) {
            return 'content';
        }
        if (presentation.verifiedAnswers.length > 0) {
            return 'verified';
        }
        if (presentation.incorrectAnswers.length > 0) {
            return 'incorrect';
        }
        if (stats?.localOnly) {
            return 'local';
        }
        return 'fallback';
    }

    function buildQuestionStatusLabel(stats) {
        const kind = getQuestionStatsKind(stats);
        const completedCount = Number(stats?.completedCount || 0);
        if (kind === 'missing') {
            return 'нет ответа';
        }
        if (kind === 'similar') {
            const score = Math.round(Math.max(0, Number(stats?.matchedScore || 0)) * 100);
            return score > 0 ? ('похожий ' + score + '%') : 'похожий';
        }
        if (kind === 'content') {
            return completedCount > 0 ? ('по содержанию · ' + completedCount) : 'по содержанию';
        }
        if (kind === 'verified') {
            return completedCount > 0 ? ('правильный · ' + completedCount) : 'правильный';
        }
        if (kind === 'incorrect') {
            return 'есть неверные';
        }
        if (kind === 'local') {
            return 'локально';
        }
        return completedCount > 0 ? ('популярный · ' + completedCount) : 'популярный';
    }

    function buildQuestionAiExport(items) {
        return (Array.isArray(items) ? items : []).map((item) => {
            const question = item.question || {};
            const stats = item.stats || createEmptyStatsEntry();
            return {
                index: Number(item.index || 0) + 1,
                questionKey: String(question.questionKey || ''),
                type: String(question.questionType || 'unknown'),
                prompt: collapseWhitespace(question.prompt || ''),
                options: (Array.isArray(question.options) ? question.options : [])
                    .map((option) => ({
                        answerKey: String(option.answerKey || ''),
                        answerText: sanitizeAnswerText(option.answerText || ''),
                        inputType: String(option.inputType || '')
                    }))
                    .filter((option) => option.answerText),
                knownAnswers: {
                    verified: normalizeAnswerStatsList(stats.verifiedAnswers).map((answer) => answer.answerText),
                    popular: normalizeAnswerStatsList(stats.fallbackAnswers).map((answer) => answer.answerText),
                    incorrect: normalizeAnswerStatsList(stats.incorrectAnswers).map((answer) => answer.answerText)
                }
            };
        });
    }

    function buildAiPromptText(items) {
        const payload = buildQuestionAiExport(items);
        return [
            'Ниже список вопросов OpenEdu. Нужно определить правильные ответы.',
            'Используй options как список доступных вариантов. knownAnswers.verified уже подтверждены платформой, knownAnswers.popular могут быть подсказкой, knownAnswers.incorrect выбирать нельзя.',
            'Верни только валидный JSON без markdown. Формат строго такой:',
            '{"answers":[{"index":1,"questionKey":"...","answers":[{"answerKey":"...","answerText":"точный текст ответа"}]}]}',
            'Для matching/select/multiple_choice можно указывать несколько answers. Для text_input укажи строку ответа.',
            'Для matching обязательно сохраняй answerText рядом с answerKey: одинаковые технические id могут повторяться в разных вопросах.',
            '',
            JSON.stringify({ questions: payload }, null, 2)
        ].join('\n');
    }

    async function copyTextToClipboard(text) {
        const value = String(text || '');
        if (!value) {
            return false;
        }

        try {
            if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
                await navigator.clipboard.writeText(value);
                return true;
            }
        } catch (_) {
            // Fall through to the legacy copy path.
        }

        try {
            const textarea = document.createElement('textarea');
            textarea.value = value;
            textarea.setAttribute('readonly', 'readonly');
            textarea.style.position = 'fixed';
            textarea.style.left = '-9999px';
            document.documentElement.appendChild(textarea);
            textarea.select();
            const copied = document.execCommand('copy');
            textarea.remove();
            return copied;
        } catch (_) {
            return false;
        }
    }

    function setTemporaryButtonText(button, text) {
        if (!(button instanceof HTMLButtonElement)) {
            return;
        }
        const original = button.textContent || '';
        button.textContent = text;
        setTimeout(() => {
            if (button.isConnected) {
                button.textContent = original;
            }
        }, 1600);
    }

    function showAiPromptHelp() {
        window.alert([
            '1. Нажми «Копировать» и отправь промпт в ИИ.',
            '2. ИИ должен вернуть только JSON в формате {"answers":[{"index":1,"questionKey":"...","answers":[{"answerKey":"...","answerText":"..."}]}]} .',
            '3. Нажми «Вставить JSON», вставь ответ ИИ и примени. MooDuSh сопоставит ответы с вопросами и заполнит поля.'
        ].join('\n'));
    }

    function parseImportedAnswers(raw) {
        let parsed = null;
        try {
            parsed = JSON.parse(String(raw || '').trim());
        } catch (_) {
            return [];
        }

        if (Array.isArray(parsed)) {
            return parsed;
        }
        if (Array.isArray(parsed?.answers)) {
            return parsed.answers;
        }
        if (Array.isArray(parsed?.questions)) {
            return parsed.questions;
        }
        return [];
    }

    function normalizeImportedAnswerList(entry) {
        const raw = Array.isArray(entry?.answers)
            ? entry.answers
            : (Array.isArray(entry?.answer)
                ? entry.answer
                : [entry?.answer || entry?.answerText || entry?.text || entry]);

        return raw
            .map((answer) => {
                if (answer && typeof answer === 'object') {
                    return {
                        answerKey: String(answer.answerKey || answer.key || ''),
                        answerText: String(answer.answerText || answer.text || answer.value || '').trim()
                    };
                }
                return { answerKey: '', answerText: String(answer || '').trim() };
            })
            .filter((answer) => answer.answerKey || answer.answerText);
    }

    function findImportedQuestionItem(items, entry) {
        const list = Array.isArray(items) ? items : [];
        const key = collapseWhitespace(entry?.questionKey || entry?.key || '');
        if (key) {
            const byKey = list.find((item) => collapseWhitespace(item.question?.questionKey || '') === key);
            if (byKey) {
                return byKey;
            }
        }

        const index = Number(entry?.index || entry?.questionIndex || entry?.number || 0);
        if (Number.isInteger(index) && index > 0 && index <= list.length) {
            return list[index - 1];
        }

        const prompt = normalizeText(entry?.prompt || entry?.question || '');
        if (prompt) {
            return list.find((item) => normalizeText(item.question?.prompt || '') === prompt) || null;
        }

        return null;
    }

    async function applyImportedAnswers(items, rawJson) {
        const entries = parseImportedAnswers(rawJson);
        let appliedCount = 0;
        let matchedCount = 0;

        for (const entry of entries) {
            const item = findImportedQuestionItem(items, entry);
            if (!item?.question) {
                continue;
            }
            const answers = normalizeImportedAnswerList(entry);
            if (answers.length === 0) {
                continue;
            }
            matchedCount += 1;
            let applied = false;
            try {
                applied = Boolean(await Promise.resolve(requestApplyAnswers(item.question, answers, 'set-all')));
            } catch (_) {
                applied = false;
            }
            if (applied) {
                appliedCount += 1;
            }
        }

        return { entries: entries.length, matchedCount, appliedCount };
    }

    function showJsonImportPanel(container, items) {
        if (!(container instanceof HTMLElement)) {
            return;
        }

        const existing = container.querySelector('.moodush-stick-import-panel');
        if (existing) {
            existing.remove();
            return;
        }

        const panel = document.createElement('div');
        panel.className = 'moodush-stick-import-panel';

        const textarea = document.createElement('textarea');
        textarea.className = 'moodush-stick-import-textarea';
        textarea.placeholder = '{"answers":[{"index":1,"answers":["ответ"]}]}';
        panel.appendChild(textarea);

        const controls = document.createElement('div');
        controls.className = 'moodush-stick-import-controls';

        const applyButton = document.createElement('button');
        applyButton.type = 'button';
        applyButton.className = 'moodush-stick-tool moodush-stick-tool--primary';
        applyButton.textContent = 'Применить';
        applyButton.addEventListener('click', async () => {
            applyButton.disabled = true;
            applyButton.textContent = 'Применяю...';
            let result = { entries: 0, matchedCount: 0, appliedCount: 0 };
            try {
                result = await applyImportedAnswers(items, textarea.value);
            } catch (_) {
                result = { entries: 0, matchedCount: 0, appliedCount: 0 };
            }
            applyButton.disabled = false;
            applyButton.textContent = 'Готово ' + String(result.appliedCount) + '/' + String(result.entries);
            setTimeout(() => {
                if (panel.isConnected) {
                    panel.remove();
                }
            }, result.appliedCount > 0 ? 1200 : 2200);
        });

        const cancelButton = document.createElement('button');
        cancelButton.type = 'button';
        cancelButton.className = 'moodush-stick-tool';
        cancelButton.textContent = 'Отмена';
        cancelButton.addEventListener('click', () => {
            panel.remove();
        });

        controls.appendChild(applyButton);
        controls.appendChild(cancelButton);
        panel.appendChild(controls);

        const summary = container.querySelector('.moodush-stick-summary');
        if (summary?.nextSibling) {
            container.insertBefore(panel, summary.nextSibling);
        } else {
            container.prepend(panel);
        }
        textarea.focus();
    }

    function buildQuestionCard(question, index, stats) {
        const card = document.createElement('div');
        card.className = 'moodush-question-card';
        card.dataset.answerState = getQuestionStatsKind(stats);

        const head = document.createElement('div');
        head.className = 'moodush-question-head';

        const title = document.createElement('p');
        title.className = 'moodush-question-name';
        title.textContent = 'Вопрос ' + (index + 1);

        const meta = document.createElement('p');
        meta.className = 'moodush-question-meta moodush-question-meta--' + getQuestionStatsKind(stats);
        meta.textContent = buildQuestionStatusLabel(stats);

        head.appendChild(title);
        head.appendChild(meta);
        card.appendChild(head);

        const prompt = document.createElement('p');
        prompt.className = 'moodush-question-prompt';
        prompt.textContent = collapseWhitespace(question?.prompt || '') || 'Без текста вопроса';
        card.appendChild(prompt);

        const list = document.createElement('ul');
        list.className = 'moodush-answer-list';

        const verifiedAnswers = normalizeAnswerStatsList(stats.verifiedAnswers);
        const incorrectAnswers = normalizeAnswerStatsList(stats.incorrectAnswers);
        const selectedAnswers = normalizeAnswerStatsList(stats.fallbackAnswers);
        const allAnswers = mergeAndSortAnswers(verifiedAnswers, incorrectAnswers, selectedAnswers);

        if (allAnswers.length === 0) {
            const emptyItem = document.createElement('li');
            emptyItem.className = 'moodush-answer-item moodush-answer-item--empty';
            emptyItem.textContent = 'Ответов пока нет';
            list.appendChild(emptyItem);
        }

        allAnswers.slice(0, 6).forEach((answer) => {
            const item = document.createElement('li');
            item.className = 'moodush-answer-item';

            const text = document.createElement('span');
            text.className = 'moodush-answer-text';
            if (answer.incorrectCount > 0 && !answer.isVerified) {
                item.classList.add('moodush-answer-item--incorrect');
            }
            text.textContent = answer.isVerified
                ? (answer.answerText + ' ✓')
                : (answer.incorrectCount > 0 ? (answer.answerText + ' ✕') : answer.answerText);
            item.appendChild(text);

            const countsContainer = document.createElement('div');
            countsContainer.className = 'moodush-answer-counts';

            if (answer.isVerified) {
                const vCount = document.createElement('span');
                vCount.className = 'moodush-answer-count verified';
                vCount.textContent = answer.verifiedCount > 0
                    ? answer.verifiedCount + ' подтв.'
                    : 'подтв.';
                countsContainer.appendChild(vCount);
            }

            if (answer.incorrectCount > 0) {
                const iCount = document.createElement('span');
                iCount.className = 'moodush-answer-count incorrect';
                iCount.textContent = answer.incorrectCount + ' неверн.';
                countsContainer.appendChild(iCount);
            }

            const fCount = document.createElement('span');
            fCount.className = 'moodush-answer-count fallback';
            fCount.textContent = answer.fallbackCount + ' отв.';
            countsContainer.appendChild(fCount);

            item.appendChild(countsContainer);
            list.appendChild(item);
        });

        if (allAnswers.length > 6) {
            const moreItem = document.createElement('li');
            moreItem.className = 'moodush-answer-more';
            moreItem.textContent = 'Еще ' + String(allAnswers.length - 6);
            list.appendChild(moreItem);
        }

        card.appendChild(list);

        const topAnswer = allAnswers[0] || null;
        const isMulti = Boolean(question?.allowsMultipleAnswers);
        const controls = document.createElement('div');
        controls.className = 'moodush-question-controls';

        const focusBtn = document.createElement('button');
        focusBtn.className = 'moodush-focus-btn';
        focusBtn.type = 'button';
        focusBtn.textContent = 'К вопросу';
        focusBtn.addEventListener('click', () => {
            requestScrollToQuestion(question);
        });
        controls.appendChild(focusBtn);

        const applyBtn = document.createElement('button');
        applyBtn.className = 'moodush-apply-btn';
        applyBtn.textContent = isMulti
            ? ((topAnswer && topAnswer.isVerified) ? 'Применить правильные' : 'Применить популярные')
            : ((topAnswer && topAnswer.isVerified) ? 'Применить правильный' : 'Применить популярный');
        applyBtn.disabled = !topAnswer;
        applyBtn.addEventListener('click', () => {
            if (!topAnswer) {
                return;
            }

            const payload = isMulti
                ? (topAnswer.isVerified ? verifiedAnswers : selectedAnswers)
                : [topAnswer];
            const mode = isMulti ? 'set-all' : 'add';
            void handleApplyOutcome(requestApplyAnswers(question, payload, mode), () => {
                maybeLogBackendIssue('openedu_apply_failed', {
                    questionKey: question.questionKey,
                    answerText: topAnswer.answerText,
                    answerKey: topAnswer.answerKey || '',
                    mode
                });
            });
        });
        controls.appendChild(applyBtn);
        card.appendChild(controls);

        return card;
    }

    function renderStick(statsByQuestion, questions, renderOpts) {
        if (window.MoodushStickUI) { renderShadowStick(statsByQuestion, questions, renderOpts); return; }
        if (!stickBody) {
            return;
        }

        stickBody.innerHTML = '';

        if (!hasOpeneduApiToken()) {
            if (wandToggle) {
                wandToggle.textContent = '!';
                wandToggle.title = OPENEDU_TOKEN_REQUIRED_TEXT;
                wandToggle.classList.add('moodush-openedu-wand-toggle--token-required');
            }

            const tokenState = document.createElement('div');
            tokenState.className = 'moodush-stick-token-required';

            const title = document.createElement('div');
            title.className = 'moodush-stick-token-title';
            title.textContent = OPENEDU_TOKEN_REQUIRED_TITLE;

            const text = document.createElement('p');
            text.className = 'moodush-stick-token-text';
            text.textContent = OPENEDU_TOKEN_REQUIRED_TEXT;

            tokenState.appendChild(title);
            tokenState.appendChild(text);
            stickBody.appendChild(tokenState);
            return;
        }

        if (wandToggle) {
            wandToggle.textContent = '|*';
            wandToggle.title = 'Открыть MooDuSh OpenEdu';
            wandToggle.classList.remove('moodush-openedu-wand-toggle--token-required');
        }

        if (!Array.isArray(questions) || questions.length === 0) {
            const emptyState = document.createElement('div');
            emptyState.className = 'moodush-stick-empty';
            emptyState.textContent = 'Вопросы на странице пока не найдены.';
            stickBody.appendChild(emptyState);
            return;
        }

        const items = questions.map((question, index) => {
            const stats = statsByQuestion?.[question.questionKey] || createEmptyStatsEntry();
            return { question, index, stats, kind: getQuestionStatsKind(stats) };
        });

        const answerCount = items.filter((item) => item.kind !== 'missing').length;
        const missingCount = items.length - answerCount;
        const similarCount = items.filter((item) => item.kind === 'similar').length;

        const summary = document.createElement('div');
        summary.className = 'moodush-stick-summary';
        summary.textContent = 'Вопросов: ' + String(items.length)
            + ' · с ответами: ' + String(answerCount)
            + ' · без ответа: ' + String(missingCount);
        stickBody.appendChild(summary);

        const tools = document.createElement('div');
        tools.className = 'moodush-stick-tools';

        const copyPromptButton = document.createElement('button');
        copyPromptButton.type = 'button';
        copyPromptButton.className = 'moodush-stick-tool moodush-stick-tool--primary';
        copyPromptButton.textContent = 'Копировать';
        copyPromptButton.title = 'Скопировать промпт со списком вопросов для ИИ';
        copyPromptButton.addEventListener('click', async () => {
            const copied = await copyTextToClipboard(buildAiPromptText(items));
            setTemporaryButtonText(copyPromptButton, copied ? 'Скопировано' : 'Не вышло');
        });

        const importButton = document.createElement('button');
        importButton.type = 'button';
        importButton.className = 'moodush-stick-tool';
        importButton.textContent = 'Вставить JSON';
        importButton.title = 'Вставить JSON с ответами и применить их на странице';
        importButton.addEventListener('click', () => {
            showJsonImportPanel(stickBody, items);
        });

        const helpButton = document.createElement('button');
        helpButton.type = 'button';
        helpButton.className = 'moodush-stick-tool moodush-stick-tool--icon';
        helpButton.textContent = '?';
        helpButton.title = 'Как пользоваться копированием и вставкой JSON';
        helpButton.addEventListener('click', showAiPromptHelp);

        tools.appendChild(copyPromptButton);
        tools.appendChild(importButton);
        tools.appendChild(helpButton);
        stickBody.appendChild(tools);

        const filters = document.createElement('div');
        filters.className = 'moodush-stick-tabs';
        const list = document.createElement('div');
        list.className = 'moodush-stick-question-list';

        const filterDefs = [
            { id: 'all', label: 'Все', count: items.length },
            { id: 'answered', label: 'С ответом', count: answerCount },
            { id: 'missing', label: 'Нет ответа', count: missingCount },
            { id: 'similar', label: 'Похожие', count: similarCount }
        ];
        const filterButtons = [];

        function applyFilter(filterId) {
            filterButtons.forEach((button) => {
                button.classList.toggle('active', button.dataset.filterId === filterId);
            });
            list.querySelectorAll('.moodush-question-card').forEach((card) => {
                const state = card.getAttribute('data-answer-state') || '';
                const visible = filterId === 'all'
                    || (filterId === 'answered' && state !== 'missing')
                    || (filterId === 'missing' && state === 'missing')
                    || (filterId === 'similar' && state === 'similar');
                card.classList.toggle('hidden', !visible);
            });
        }

        filterDefs.forEach((filter) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'moodush-stick-tab' + (filter.id === 'all' ? ' active' : '');
            button.dataset.filterId = filter.id;
            button.textContent = filter.label + ' ' + String(filter.count);
            button.disabled = filter.count === 0;
            button.addEventListener('click', () => {
                applyFilter(filter.id);
            });
            filterButtons.push(button);
            filters.appendChild(button);
        });

        items.forEach((item) => {
            list.appendChild(buildQuestionCard(item.question, item.index, item.stats));
        });

        stickBody.appendChild(filters);
        stickBody.appendChild(list);
    }

    function toggleStick(forceState) {
        if (window.MoodushStickUI) { ensureShadowStickUI().togglePanel(forceState); void syncShadowUpdateNotice(); return; }
        if (!stickRoot || !wandToggle) {
            return;
        }

        if (wandsHidden) {
            return;
        }

        if (typeof forceState === 'boolean') {
            panelVisible = forceState;
        } else {
            panelVisible = !panelVisible;
        }

        stickRoot.classList.toggle('hidden', !panelVisible);
        wandToggle.classList.toggle('active', panelVisible);
    }

    function createLegacyShadow(host) {
        const shadow = host.attachShadow({ mode: 'closed' });
        const link = host.ownerDocument.createElement('link');
        link.rel = 'stylesheet';
        link.href = chrome.runtime.getURL('css/widgets/openedu_stick.css');
        shadow.appendChild(link);
        return shadow;
    }

    function ensureStickUi() {
        if (window.MoodushStickUI) { ensureShadowStickUI(); return; }
        if (!isTopFrame) {
            return;
        }

        if (stickRoot && wandToggle) {
            return;
        }

        const host = document.createElement('div');
        host.setAttribute(LEGACY_HOST_ATTR, 'panel');
        host.hidden = wandsHidden;
        const shadow = createLegacyShadow(host);

        wandToggle = document.createElement('button');
        wandToggle.type = 'button';
        wandToggle.className = 'moodush-openedu-wand-toggle';
        wandToggle.textContent = '|*';
        wandToggle.title = 'MooDuSh OpenEdu: показать статистику';
        wandToggle.addEventListener('click', () => {
            toggleStick();
        });

        stickRoot = document.createElement('aside');
        stickRoot.className = 'moodush-openedu-stick hidden';

        const header = document.createElement('div');
        header.className = 'moodush-stick-header';

        const left = document.createElement('div');
        const title = document.createElement('div');
        title.className = 'moodush-stick-title';
        title.textContent = 'MooDuSh OpenEdu';
        const subtitle = document.createElement('div');
        subtitle.className = 'moodush-stick-subtitle';
        subtitle.textContent = 'Палочка и проверенные ответы';
        left.appendChild(title);
        left.appendChild(subtitle);

        const actions = document.createElement('div');
        actions.className = 'moodush-stick-actions';

        statusDot = document.createElement('span');
        statusDot.className = 'moodush-stick-status';

        statusText = document.createElement('span');
        statusText.className = 'moodush-stick-subtitle';
        statusText.textContent = 'API недоступен';

        const hideButton = document.createElement('button');
        hideButton.className = 'moodush-stick-button';
        hideButton.type = 'button';
        hideButton.textContent = 'Скрыть';
        hideButton.addEventListener('click', () => {
            toggleStick(false);
        });

        actions.appendChild(statusDot);
        actions.appendChild(statusText);
        actions.appendChild(hideButton);

        header.appendChild(left);
        header.appendChild(actions);

        stickBody = document.createElement('div');
        stickBody.className = 'moodush-stick-content';

        stickRoot.appendChild(header);
        stickRoot.appendChild(stickBody);

        shadow.append(wandToggle, stickRoot);
        document.documentElement.appendChild(host);
    }

    function syncIframeStateToTop(statsByQuestion, questions, onlineState) {
        if (isTopFrame) {
            return;
        }

        try {
            const simplifiedQuestions = (Array.isArray(questions) ? questions : []).map((question) => {
                const block = locateQuestionBlock(question);
                const stateSignature = block ? captureQuestionControlStateSignature(block) : '';
                const hasExistingValue = questionHasAnyUserAnswer(question);
                const entry = statsByQuestion?.[question.questionKey] || createEmptyStatsEntry();
                const presentation = getQuestionPresentationState(entry);
                const plan = inspectQuestionVerifiedPlan(question, presentation, entry);
                return {
                    questionKey: question.questionKey,
                    rawType: question.rawType || '',
                    frameId: frameSyncId,
                    domId: question.domId,
                    problemGroupId: getQuestionProblemGroupId(question),
                    correct: question.correct,
                    hasVerifiedAnswer: question.hasVerifiedAnswer,
                    allowsMultipleAnswers: Boolean(question.allowsMultipleAnswers),
                    orderIndex: question.orderIndex,
                    stateSignature,
                    hasExistingValue,
                    controlsDisabled: block ? areAllQuestionControlsDisabled(block, question) : false,
                    iframePlan: {
                        alreadyMatchesVerified: plan.alreadyMatchesVerified,
                        isLocked: plan.isLocked,
                        canApplyEmpty: plan.canApplyEmpty,
                        canReplaceFilled: plan.canReplaceFilled,
                        verifiedTargetsFingerprint: plan.verifiedTargetsFingerprint,
                        reason: plan.reason
                    },
                    prompt: sanitizeQuestionPromptText(
                        question.prompt,
                        Array.isArray(question.options) ? question.options.map((option) => option.answerText) : [],
                    ),
                    fromIframe: true,
                    fromVirtualContent: Boolean(question.fromVirtualContent),
                    course: resolveCourseRefForQuestion(question),
                    options: (Array.isArray(question.options) ? question.options : []).map((option) => ({
                        answerKey: option.answerKey,
                        answerText: sanitizeAnswerText(option.answerText),
                        selected: option.selected,
                        correct: option.correct,
                        incorrect: option.incorrect,
                        inputType: option.inputType || '',
                        inputId: option.inputId || '',
                        inputName: option.inputName || '',
                        matchingCellId: option.matchingCellId || '',
                        matchingAnswerId: option.matchingAnswerId || ''
                    }))
                };
            });

            window.top.postMessage({
                type: 'PARAMEXT_OPENEDU_QUESTIONS_SYNC',
                frameId: frameSyncId,
                stats: statsByQuestion,
                result: shadowResult, cachedAt: shadowCachedAt, rateLimitUntil,
                unsupported: Boolean(openeduShared.findUnsupportedTasks(document).length || window.ParamExtOpeneduReminders?.hasSavedUnsupportedTask()),
                questions: simplifiedQuestions
            }, frameOrigin());
            window.top.postMessage({
                type: 'PARAMEXT_OPENEDU_STICK_ONLINE',
                online: Boolean(onlineState?.online),
                text: String(onlineState?.text || '')
            }, frameOrigin());
            debugSync('iframe_posted_sync_to_top', {
                questionCount: simplifiedQuestions.length,
                mergedKeys: statsByQuestion && typeof statsByQuestion === 'object'
                    ? Object.keys(statsByQuestion).length
                    : 0,
                onlineState
            });
        } catch (_) {
            // Ignore postMessage failures.
        }
    }

    async function runStickCycle(force, options) {
        if (!isOpeneduPlatformEnabled()) {
            return;
        }
        let allowNetwork = options?.allowNetwork !== false;
        const source = String(options?.source || 'generic');

        if (cyclesStopped) {
            return;
        }

        const now = Date.now();
        if (cycleInFlight) {
            queuedNetworkCycle ||= allowNetwork;
            return;
        }
        if (!Boolean(force) && (now - lastCycleAt) < MIN_CYCLE_GAP_MS) {
            return;
        }

        lastCycleAt = now;
        cycleInFlight = true;
        const cycleGen = runtimeGeneration;
        const cycleConn = connectionEpoch;
        try {
            if (allowNetwork && !openeduCourseVerticals.length && !openeduCapturedCourseVerticals.length) {
                await refreshCourseDiscovery(false);
                if (!isRuntimeCurrent(cycleGen, cycleConn)) {
                    return;
                }
            }
            ensureShadowStickUI()?.setState("parsing");
            let questions = parseQuestions();
            iframeQuestionsCache = questions;
            lastParsedQuestionCount = questions.length;
            const debugOverlayEnabled = isDebugOverlayEnabled();
            if (window.ParamExtOpeneduDebugOverlay) {
                window.ParamExtOpeneduDebugOverlay.render(questions, debugOverlayEnabled);
            }
            if (debugOverlayEnabled && allowNetwork) {
                allowNetwork = false;
                debugSync('cycle_network_disabled_for_debug_overlay', {
                    source,
                    questionCount: questions.length
                });
            }
            if (questions.length > 0) {
                lastMeaningfulQuestionsAt = now;
            }

            debugSync('cycle_parsed_questions', {
                force: Boolean(force),
                allowNetwork,
                source,
                questionCount: questions.length,
                questions: summarizeQuestionsForDebug(questions)
            });

            const hasLoadingWidgets = hasAnyLoadingAdvApp();
            if (hasLoadingWidgets) {
                scheduleAdvAppResync('adv-app-mounted');
            } else {
                advAppResyncAttempts = 0;
            }

            if (questions.length === 0) {
                const retainRenderedAnswers = typeof openeduShared.shouldRetainRenderedAnswers === 'function'
                    ? openeduShared.shouldRetainRenderedAnswers({
                        questionCount: 0,
                        hadRenderedAnswers: Boolean(lastMergedStatsByQuestion && Object.keys(lastMergedStatsByQuestion).length > 0),
                        msSinceLastMeaningfulQuestions: now - lastMeaningfulQuestionsAt,
                        msSinceLastSubmit: now - lastSubmitActionAt,
                        transientGraceMs: TRANSIENT_EMPTY_QUESTIONS_GRACE_MS,
                        submitGraceMs: ACTIVE_TAB_REFRESH_AFTER_SUBMIT_WINDOW_MS
                    })
                    : false;

                debugSync('cycle_no_questions', {
                    retainRenderedAnswers,
                    hasLoadingWidgets,
                    usingTopIframeCache: Boolean(isTopFrame && topFrameIframeQuestions && topFrameIframeQuestions.length > 0)
                });

                if (isTopFrame && !hasTopFrameIframeQuestions() && !hasLoadingWidgets) {
                    refreshActiveSequenceTabForEmptySection('cycle-no-questions');
                }

                if (retainRenderedAnswers) {
                    renderShadowStick(lastMergedStatsByQuestion, lastRenderedQuestions);
                    return;
                }

                if (!isTopFrame) renderInlineWands({}, []);
                lastMergedStatsByQuestion = null;
                lastRenderedQuestions = [];

                if (isTopFrame) {
                    topFrameLocalQuestions = [];
                    topFrameLocalStats = {};
                    if (topFrameIframeQuestions && topFrameIframeQuestions.length > 0) {
                        const iframeOnlineState = (typeof topFrameOnlineState !== 'undefined' && topFrameOnlineState)
                            || window.__PARAMEXT_TOPFRAME_ONLINE_STATE
                            || { online: false, text: 'API недоступен' };
                        setStickOnline(Boolean(iframeOnlineState.online), String(iframeOnlineState.text || 'API недоступен'));
                        renderStick(topFrameIframeStats, topFrameIframeQuestions);
                    } else {
                        setStickOnline(false, 'Ожидание данных из iframe');
                        renderStick({}, []);
                    }
                } else {
                    syncIframeStateToTop({}, [], topFrameOnlineState);
                }
                return;
            }

            if (!isTopFrame) {
                await requestTopContext();
                if (!isRuntimeCurrent(cycleGen, cycleConn)) {
                    return;
                }
            }

            if (!hasOpeneduApiToken()) {
                debugSync('cycle_missing_openedu_token', {
                    questionCount: questions.length,
                    source
                });

                if (!isTopFrame) renderInlineWands({}, []);
                lastMergedStatsByQuestion = null;
                lastRenderedQuestions = snapshotQuestionReferences(questions);

                const onlineState = { online: false, text: OPENEDU_TOKEN_REQUIRED_TITLE };
                topFrameOnlineState = onlineState;
                window.__PARAMEXT_TOPFRAME_ONLINE_STATE = topFrameOnlineState;

                if (isTopFrame) {
                    topFrameLocalQuestions = questions;
                    topFrameLocalStats = {};
                    setStickOnline(false, onlineState.text);
                    const combined = getTopFrameCombinedState(topFrameLocalStats, topFrameLocalQuestions);
                    renderStick(combined.stats, combined.questions, { isCombined: true });
                } else {
                    syncIframeStateToTop({}, questions, onlineState);
                }
                return;
            }

            if (allowNetwork) {
                if (hierarchyPath !== location.href) {
                    hierarchyPath = location.href;
                    hierarchyRetries = 0;
                }
                let hierarchyReadiness = getCourseHierarchyReadiness(questions);
                if (!hierarchyReadiness.ready && hierarchyReadiness.incomplete.length === questions.length) {
                    if (isTopFrame) {
                        await refreshCourseDiscovery(true);
                    } else {
                        await requestTopContext(true);
                    }
                    if (!isRuntimeCurrent(cycleGen, cycleConn)) {
                        return;
                    }
                    hierarchyReadiness = getCourseHierarchyReadiness(questions);
                }

                if (hierarchyReadiness.ready) {
                    hierarchyRetries = 0;
                    if (hierarchyTimer) {
                        clearTimeout(hierarchyTimer);
                        trackedTimers.delete(hierarchyTimer);
                        hierarchyTimer = null;
                    }
                }
                else {
                    if (!hierarchyTimer && hierarchyRetries < MAX_HIERARCHY_RETRIES) {
                        hierarchyTimer = scheduleTrackedTimeout(() => {
                            hierarchyTimer = null;
                            scheduleCycle(true, 'course-hierarchy-wait', { allowNetwork: true });
                        }, 1500 * 2 ** hierarchyRetries++);
                    }
                    if (hierarchyReadiness.incomplete.length < questions.length) {
                        if (isTopFrame) void refreshCourseDiscovery(true);
                        else void requestTopContext(true);
                    }
                    const ready = questions.filter(q => hasCompleteCourseHierarchy(q.course));
                    if (ready.length) {
                        questions = ready;
                        hierarchyReadiness.ready = true;
                    }
                }
                if (!hierarchyReadiness.ready) {
                    debugSync('cycle_waiting_for_course_hierarchy', {
                        source,
                        incompleteCount: hierarchyReadiness.incomplete.length,
                        incomplete: hierarchyReadiness.incomplete.slice(0, 5)
                    });

                    const localStatsByQuestion = buildLocalFallbackStats(questions);
                    const mergedStatsByQuestion = mergeStatsByQuestion(
                        null,
                        localStatsByQuestion,
                        questions,
                        lastMergedStatsByQuestion,
                        lastRenderedQuestions,
                    );
                    renderInlineWands(mergedStatsByQuestion, questions);
                    lastMergedStatsByQuestion = mergedStatsByQuestion;
                    lastRenderedQuestions = snapshotQuestionReferences(questions);

                    const onlineState = { online: false, text: 'Ожидание структуры курса' };
                    topFrameOnlineState = onlineState;
                    window.__PARAMEXT_TOPFRAME_ONLINE_STATE = topFrameOnlineState;

                    if (isTopFrame) {
                        topFrameLocalQuestions = questions;
                        topFrameLocalStats = mergedStatsByQuestion;
                        setStickOnline(false, onlineState.text);
                        const combined = getTopFrameCombinedState(topFrameLocalStats, topFrameLocalQuestions);
                        renderStick(combined.stats, combined.questions, { isCombined: true });
                    } else {
                        syncIframeStateToTop(mergedStatsByQuestion, questions, onlineState);
                    }

                    return;
                }
            }

            const localStatsByQuestion = buildLocalFallbackStats(questions);
            let onlineState = {
                online: Boolean(topFrameOnlineState?.online),
                text: String(topFrameOnlineState?.text || 'API недоступен')
            };

            if (isSyncBlocked()) {
                const reason = syncBlockedReason === 'auth_401'
                    ? 'Нужен токен из @paramext_bot'
                    : (syncBlockedReason === 'auth_403'
                        ? '403 доступ'
                        : (syncBlockedReason === 'network_0' ? 'network 0 (пауза)' : syncBlockedReason || 'blocked'));

                debugSync('cycle_sync_blocked', {
                    reason,
                    syncBlockedReason,
                    syncBlockedUntil
                });

                const cachedStats = lastStatsResponse && typeof lastStatsResponse === 'object'
                    ? lastStatsResponse.statsByQuestion || null
                    : null;
                const mergedStatsByQuestion = mergeStatsByQuestion(
                    cachedStats,
                    localStatsByQuestion,
                    questions,
                    lastMergedStatsByQuestion,
                    lastRenderedQuestions,
                );
                renderInlineWands(mergedStatsByQuestion, questions);
                lastMergedStatsByQuestion = mergedStatsByQuestion;
                lastRenderedQuestions = snapshotQuestionReferences(questions);
                runOpeneduAutoActions(questions, mergedStatsByQuestion);

                onlineState = { online: false, text: 'Sync пауза: ' + reason };
                topFrameOnlineState = onlineState;
                window.__PARAMEXT_TOPFRAME_ONLINE_STATE = topFrameOnlineState;

                if (isTopFrame) {
                    topFrameLocalQuestions = questions;
                    topFrameLocalStats = mergedStatsByQuestion;
                    setStickOnline(false, onlineState.text);
                    const combined = getTopFrameCombinedState(topFrameLocalStats, topFrameLocalQuestions);
                    renderStick(combined.stats, combined.questions, { isCombined: true });
                } else {
                    syncIframeStateToTop(mergedStatsByQuestion, questions, onlineState);
                }
                return;
            }

            let pushResult = {
                ok: true,
                status: 204,
                error: allowNetwork ? 'not_changed' : 'skipped_no_network',
                data: null
            };
            let statsResult = {
                ok: true,
                status: 200,
                error: allowNetwork ? 'cached' : 'skipped_no_network',
                data: lastStatsResponse || { statsByQuestion: null }
            };
            let didPushUpdate = false;

            if (allowNetwork) {
                ensureShadowStickUI()?.setState("loading");
                const context = getCourseContext();
                const normalizedQuestions = questions.map((question) => ({
                    questionKey: String(question.questionKey || ''),
                    questionFingerprint: String(question.questionFingerprint || ''),
                    correct: Boolean(question.correct),
                    verified: Boolean(question.hasVerifiedAnswer),
                    answers: (Array.isArray(question.options) ? question.options : [])
                        .filter((option) => Boolean(option.selected) || Boolean(option.correct) || Boolean(option.incorrect))
                        .map((option) => ({
                            answerKey: String(option.answerKey || ''),
                            answerFingerprint: hash(sanitizeAnswerText(option.answerText) || option.answerKey),
                            selected: Boolean(option.selected),
                            correct: Boolean(option.correct),
                            incorrect: Boolean(option.incorrect),
                            inputType: String(option.inputType || '')
                        }))
                        .sort((a, b) => {
                            const keyCmp = a.answerKey.localeCompare(b.answerKey);
                            if (keyCmp !== 0) {
                                return keyCmp;
                            }
                            return a.answerFingerprint.localeCompare(b.answerFingerprint);
                        })
                })).sort((a, b) => a.questionKey.localeCompare(b.questionKey));

                const attemptFingerprint = hash(JSON.stringify({
                    context: {
                        testKey: context.testKey,
                        path: context.path
                    },
                    questions: normalizedQuestions
                }));

                const questionSignature = hash(JSON.stringify(normalizedQuestions.map((item) => item.questionKey)));
                const nowMs = Date.now();
                const pushCooldownActive = !Boolean(force) && (nowMs - lastAttemptPushAt) < PUSH_COOLDOWN_MS;

                if (attemptFingerprint !== lastAttemptPayloadHash && !pushCooldownActive) {
                    pushResult = await pushAttemptSnapshot(questions);
                    if (!isRuntimeCurrent(cycleGen, cycleConn)) {
                        return;
                    }
                    if (pushResult.ok) {
                        lastAttemptPayloadHash = attemptFingerprint;
                        if (!pushResult.skippedEmpty) {
                            lastAttemptPushAt = Date.now();
                            lastNetworkSyncAt = lastAttemptPushAt;
                            didPushUpdate = true;
                        }
                        clearSyncBlock();
                    }
                } else if (attemptFingerprint !== lastAttemptPayloadHash && pushCooldownActive) {
                    debugSync('push_attempt_snapshot_skipped', {
                        reason: 'push_cooldown',
                        sinceLastPushMs: nowMs - lastAttemptPushAt,
                        cooldownMs: PUSH_COOLDOWN_MS
                    });
                } else {
                    debugSync('push_attempt_snapshot_skipped', {
                        reason: 'same_attempt_fingerprint'
                    });
                }

                const networkCooldownActive = !Boolean(force) && !didPushUpdate && (Date.now() - lastNetworkSyncAt) < API_SYNC_MIN_GAP_MS;
                const shouldQueryBase =
                    Boolean(force) ||
                    didPushUpdate ||
                    questionSignature !== lastStatsQuerySignature ||
                    !lastStatsResponse;
                const shouldRespectCooldown = !didPushUpdate && !Boolean(force);
                const shouldQuery = !networkCooldownActive && shouldQueryBase && (!shouldRespectCooldown || (Date.now() - lastStatsQueryAt) >= QUERY_COOLDOWN_MS);

                if (shouldQuery) {
                    statsResult = await pullStatistics(questions);
                    if (!isRuntimeCurrent(cycleGen, cycleConn)) {
                        return;
                    }
                    if (statsResult.ok) {
                        lastStatsQuerySignature = questionSignature;
                        lastStatsQueryAt = Date.now();
                        lastNetworkSyncAt = lastStatsQueryAt;
                        lastStatsResponse = statsResult.data || { statsByQuestion: null };
                        clearSyncBlock();
                    }
                } else {
                    debugSync('pull_statistics_skipped', {
                        reason: networkCooldownActive ? 'api_sync_min_gap' : 'cooldown_or_signature_not_changed',
                        sinceLastMs: Date.now() - lastStatsQueryAt,
                        sinceLastNetworkSyncMs: Date.now() - lastNetworkSyncAt
                    });
                }

                if (!pushResult.ok && !statsResult.ok && Number(pushResult.status || 0) === 0 && Number(statsResult.status || 0) === 0) {
                    blockSync('network_0', 45000);
                    debugSync('cycle_network_backoff', {
                        pushError: pushResult.error || '',
                        statsError: statsResult.error || '',
                        syncBlockedUntil
                    });
                }
            } else {
                debugSync('cycle_network_skipped', {
                    source,
                    reason: 'ui_refresh_only'
                });
            }

            const effectiveStatsResponse = (statsResult.ok && statsResult.data && typeof statsResult.data === 'object')
                ? statsResult.data
                : (lastStatsResponse && typeof lastStatsResponse === 'object'
                    ? lastStatsResponse
                    : { statsByQuestion: null });
            const statsByQuestion = effectiveStatsResponse && typeof effectiveStatsResponse === 'object'
                ? effectiveStatsResponse.statsByQuestion || null
                : null;

            const mergedStatsByQuestion = mergeStatsByQuestion(
                statsByQuestion,
                localStatsByQuestion,
                questions,
                lastMergedStatsByQuestion,
                lastRenderedQuestions,
            );
            debugSync('cycle_stats_merged', {
                pushOk: pushResult.ok,
                pushStatus: pushResult.status,
                pushError: pushResult.error || '',
                statsOk: statsResult.ok,
                statsStatus: statsResult.status,
                statsError: statsResult.error || '',
                allowNetwork,
                mergedKeys: mergedStatsByQuestion && typeof mergedStatsByQuestion === 'object'
                    ? Object.keys(mergedStatsByQuestion).length
                    : 0
            });

            if (!isRuntimeCurrent(cycleGen, cycleConn)) {
                return;
            }
            shadowResult = statsResult;
            if (statsResult.ok && allowNetwork) shadowCachedAt = new Date();
            renderInlineWands(mergedStatsByQuestion, questions);
            lastMergedStatsByQuestion = mergedStatsByQuestion;
            lastRenderedQuestions = snapshotQuestionReferences(questions);
            runOpeneduAutoActions(questions, mergedStatsByQuestion);

            const pushActuallyFailed = allowNetwork && !pushResult.ok && pushResult.error !== 'not_changed';
            const statsActuallyFailed = allowNetwork && !statsResult.ok && statsResult.error !== 'cached';
            const anyCallAttempted = allowNetwork && (
                pushActuallyFailed || statsActuallyFailed ||
                (pushResult.ok && pushResult.error !== 'not_changed') ||
                (statsResult.ok && statsResult.error !== 'cached')
            );

            if (allowNetwork) {
                onlineState = { online: true, text: 'API доступен' };
                if (pushActuallyFailed && statsActuallyFailed) {
                    const pushErr = describeRequestError(pushResult);
                    const statsErr = describeRequestError(statsResult);
                    const errText = [pushErr, statsErr].filter(Boolean).join(' / ');
                    onlineState = { online: false, text: 'API недоступен: ' + (errText || 'network') };
                }
            }

            if (anyCallAttempted) {
                if (!onlineState.online) {
                    consecutiveCycleFailures += 1;
                    if (consecutiveCycleFailures >= MAX_CONSECUTIVE_FAILURES) {
                        cyclesStopped = true;
                        onlineState = { online: false, text: 'Ошибка синхронизации (' + consecutiveCycleFailures + '/' + MAX_CONSECUTIVE_FAILURES + '). Обновите страницу.' };
                        debugSync('cycle_stopped_max_failures', { consecutiveCycleFailures });
                    }
                } else {
                    consecutiveCycleFailures = 0;
                }
            }

            topFrameOnlineState = onlineState;
            window.__PARAMEXT_TOPFRAME_ONLINE_STATE = topFrameOnlineState;

            if (isTopFrame) {
                topFrameLocalQuestions = questions;
                topFrameLocalStats = mergedStatsByQuestion;
                setStickOnline(onlineState.online, onlineState.text);
                const combined = getTopFrameCombinedState(topFrameLocalStats, topFrameLocalQuestions);
                renderStick(combined.stats, combined.questions, { isCombined: true });
            } else {
                syncIframeStateToTop(mergedStatsByQuestion, questions, onlineState);
            }
        } finally {
            cycleInFlight = false;
            if (queuedNetworkCycle) {
                queuedNetworkCycle = false;
                scheduleCycle(true, 'queued-network', { allowNetwork: true });
            }
        }
    }

    function isAutoAdvanceEnabled() {
        return isOpeneduAutoSolveMode() && Boolean(settings?.openedu?.autoAdvanceEnabled);
    }

    function isActiveTabPostSubmitRefreshEnabled() {
        return Boolean(settings?.openedu?.activeTabPostSubmitRefreshEnabled || settings?.openedu?.activeTabRefreshEnabled);
    }

    function requestActiveTabPostSubmitRefresh(source) {
        if (!isActiveTabPostSubmitRefreshEnabled()) {
            return;
        }

        if (!isTopFrame) {
            try {
                window.top.postMessage({
                    type: 'PARAMEXT_OPENEDU_REFRESH_ACTIVE_TAB_REQUEST',
                    source: String(source || 'post-submit')
                }, frameOrigin());
            } catch (_) {
                // Ignore postMessage failures.
            }
            return;
        }

        scheduleActiveTabPostSubmitRefresh(source);
    }

    function findActiveSequenceTab() {
        if (!isTopFrame) {
            return null;
        }

        const tabsHost = document.querySelector('.sequence-navigation-tabs');
        if (!tabsHost) {
            return null;
        }

        const activeTab = tabsHost.querySelector('button.active, [role="tab"].active, a.active');
        return activeTab instanceof HTMLElement ? activeTab : null;
    }

    function isSequenceTabComplete(tab) {
        if (!(tab instanceof HTMLElement)) {
            return false;
        }

        if (tab.classList.contains('complete')) {
            return true;
        }

        return Boolean(tab.querySelector('.text-success, .fa-check, [data-icon="check"]'));
    }

    function hasTopFrameIframeQuestions() {
        return Array.isArray(topFrameIframeQuestions) && topFrameIframeQuestions.length > 0;
    }

    function refreshActiveSequenceTabForEmptySection(source) {
        if (!isOpeneduPlatformEnabled() || !isTopFrame || !settings?.openedu?.activeTabRefreshEnabled) {
            return false;
        }

        const activeTab = findActiveSequenceTab();
        if (!(activeTab instanceof HTMLElement)) {
            return false;
        }

        const tabsHost = activeTab.closest('.sequence-navigation-tabs') || activeTab.parentElement;
        const activeTabKey = getActiveSequenceTabKey(tabsHost, activeTab);
        const now = Date.now();

        if (isSequenceTabComplete(activeTab)) {
            if (isAutoAdvanceEnabled()) {
                scheduleTrackedTimeout(() => maybeClickNextOnSequencePage(), 250);
            }
            return false;
        }

        if (
            activeTabKey === lastEmptySectionRefreshKey
            && now - lastActiveTabRefreshAt < ACTIVE_TAB_EMPTY_REFRESH_MIN_GAP_MS
        ) {
            return false;
        }

        lastEmptySectionRefreshKey = activeTabKey;
        lastActiveTabRefreshAt = now;
        activeTab.click();
        markSequenceNavigation(source || 'empty-section-refresh', activeTabKey);
        requestSequenceFrameSync(source || 'empty-section-refresh', now);

        scheduleTrackedTimeout(() => {
            const refreshedTab = findActiveSequenceTab();
            if (isSequenceTabComplete(refreshedTab) && isAutoAdvanceEnabled()) {
                maybeClickNextOnSequencePage();
            }
        }, 1400);

        scheduleTrackedTimeout(() => {
            scheduleCycle(false, 'empty-section-refresh', { allowNetwork: false });
        }, 1800);

        debugSync('empty_section_active_tab_refresh_clicked', {
            source: String(source || 'empty-section-refresh'),
            activeTabKey,
            title: activeTab.getAttribute('title') || ''
        });
        return true;
    }

    function scheduleActiveTabPostSubmitRefresh(source) {
        if (!isOpeneduPlatformEnabled() || !isTopFrame || !isActiveTabPostSubmitRefreshEnabled()) {
            return;
        }

        const generation = activeTabPostSubmitRefreshGeneration + 1;
        activeTabPostSubmitRefreshGeneration = generation;
        const sourceText = String(source || 'post-submit');

        debugSync('active_tab_post_submit_refresh_scheduled', {
            source: sourceText,
            generation,
            delays: ACTIVE_TAB_POST_SUBMIT_REFRESH_DELAYS_MS
        });

        ACTIVE_TAB_POST_SUBMIT_REFRESH_DELAYS_MS.forEach((delayMs, index) => {
            scheduleTrackedTimeout(() => {
                if (generation !== activeTabPostSubmitRefreshGeneration || !isActiveTabPostSubmitRefreshEnabled()) {
                    return;
                }

                const activeTab = findActiveSequenceTab();
                if (!(activeTab instanceof HTMLElement)) {
                    debugSync('active_tab_post_submit_refresh_skipped', {
                        reason: 'active_tab_not_found',
                        generation,
                        attempt: index + 1
                    });
                    return;
                }

                if (isSequenceTabComplete(activeTab) && index > 0) {
                    debugSync('active_tab_post_submit_refresh_complete', {
                        generation,
                        attempt: index + 1
                    });
                    if (isAutoAdvanceEnabled()) {
                        scheduleTrackedTimeout(() => maybeClickNextOnSequencePage(), 300);
                    }
                    return;
                }

                if (hasPendingChecks()) return;
                lastActiveTabRefreshAt = Date.now();
                activeTab.click();
                markSequenceNavigation('active-tab-post-submit-refresh', getActiveSequenceTabKey(activeTab.parentElement, activeTab));
                requestSequenceFrameSync('active-tab-post-submit-refresh', Date.now());
                debugSync('active_tab_post_submit_refresh_clicked', {
                    generation,
                    attempt: index + 1,
                    title: activeTab.getAttribute('title') || ''
                });

                scheduleTrackedTimeout(() => {
                    if (generation !== activeTabPostSubmitRefreshGeneration) {
                        return;
                    }
                    const refreshedTab = findActiveSequenceTab();
                    if (!isSequenceTabComplete(refreshedTab)) {
                        return;
                    }
                    activeTabPostSubmitRefreshGeneration += 1;
                    debugSync('active_tab_post_submit_refresh_complete_after_click', {
                        generation,
                        attempt: index + 1
                    });
                    if (isAutoAdvanceEnabled()) {
                        maybeClickNextOnSequencePage();
                    }
                }, 1600);

                if (index === ACTIVE_TAB_POST_SUBMIT_REFRESH_DELAYS_MS.length - 1) {
                    scheduleTrackedTimeout(() => {
                        if (generation !== activeTabPostSubmitRefreshGeneration) {
                            return;
                        }
                        const refreshedTab = findActiveSequenceTab();
                        if (isSequenceTabComplete(refreshedTab)) {
                            if (isAutoAdvanceEnabled()) {
                                maybeClickNextOnSequencePage();
                            }
                            return;
                        }
                        if (activeTabPostSubmitSoundGeneration !== generation) {
                            activeTabPostSubmitSoundGeneration = generation;
                            playMissingAnswerSound();
                            debugSync('active_tab_post_submit_refresh_failed', {
                                generation,
                                attempts: ACTIVE_TAB_POST_SUBMIT_REFRESH_DELAYS_MS.length
                            });
                        }
                    }, 1600);
                }
            }, delayMs);
        });
    }

    function hasPendingChecks() {
        for (const [source, time] of frameChecks) if (Date.now() - time > 30000) frameChecks.delete(source);
        return pendingChecks.size > 0 || frameChecks.size > 0;
    }
    function maybeClickNextOnSequencePage() {
        if (hasPendingChecks()) return;
        if (typeof isOpeneduPlatformEnabled === 'function' && !isOpeneduPlatformEnabled()) return;
        if (lastRenderedQuestions.some(q => !q.correct && failedApplyQuestionKeys.has(q.questionKey))) return;
        if (!isTopFrame) {
            return;
        }

        const tabsHost = document.querySelector('.sequence-navigation-tabs');
        if (!tabsHost) {
            return;
        }

        const activeTab = tabsHost.querySelector('button.active');
        if (!activeTab) {
            return;
        }

        const now = Date.now();
        const activeTabKey = getActiveSequenceTabKey(tabsHost, activeTab);
        if (!lastSequenceTabKey) {
            lastSequenceTabKey = activeTabKey;
        } else if (activeTabKey && activeTabKey !== lastSequenceTabKey) {
            markSequenceNavigation('active-tab-changed', activeTabKey);
        }

        const isComplete = isSequenceTabComplete(activeTab);
        if (!isComplete && settings.openedu.activeTabRefreshEnabled) {
            const noQuestionsOnCurrentSection = lastParsedQuestionCount === 0 && !hasTopFrameIframeQuestions();
            const refreshGapMs = noQuestionsOnCurrentSection
                ? ACTIVE_TAB_EMPTY_REFRESH_MIN_GAP_MS
                : ACTIVE_TAB_REFRESH_MIN_GAP_MS;
            const canRefreshActiveTab =
                ((now - lastSubmitActionAt) <= ACTIVE_TAB_REFRESH_AFTER_SUBMIT_WINDOW_MS || noQuestionsOnCurrentSection) &&
                (now - lastActiveTabRefreshAt) >= refreshGapMs;

            if (canRefreshActiveTab) {
                lastActiveTabRefreshAt = now;
                activeTab.click();
                markSequenceNavigation(
                    noQuestionsOnCurrentSection ? 'auto-next-empty-section-refresh' : 'auto-next-active-tab-refresh',
                    activeTabKey
                );
                requestSequenceFrameSync('auto-next-active-tab-refresh', now);
            }
            return;
        }

        if (!isComplete && settings.openedu.requiredCompletionOnly) {
            return;
        }

        const delayMs = Number(settings.openedu.autoAdvanceDelayMs || 1800);
        if (now - lastAutoAdvanceAt < delayMs) {
            return;
        }

        if (shouldWaitBeforeAutoAdvance(now)) {
            return;
        }

        const nextButton = document.querySelector('.next-btn:not([disabled]), .next-button:not([disabled])');
        if (!nextButton) {
            return;
        }

        lastAutoAdvanceAt = now;
        nextButton.click();
        markSequenceNavigation('auto-next');
    }

    let iframeSnapshotPushTimer = null;
    function scheduleIframeSnapshotPush(delayMs = 60) {
        if (isTopFrame || !isOpeneduPlatformEnabled()) return;
        if (iframeSnapshotPushTimer) {
            clearTimeout(iframeSnapshotPushTimer);
            iframeSnapshotPushTimer = null;
        }
        const push = () => {
            iframeSnapshotPushTimer = null;
            if (isTopFrame || !isOpeneduPlatformEnabled()) return;
            const freshQuestions = parseQuestions();
            if (freshQuestions.length > 0) {
                iframeQuestionsCache = freshQuestions;
            }
            const list = freshQuestions.length > 0 ? freshQuestions : iframeQuestionsCache;
            syncIframeStateToTop(lastMergedStatsByQuestion || {}, list, topFrameOnlineState);
        };
        if (delayMs <= 0) {
            push();
        } else {
            iframeSnapshotPushTimer = setTimeout(push, delayMs);
        }
    }

    let monitorController = null;
    const pendingChecks = new Map(), frameChecks = new Map();
    function reportChecking() {
        if (isTopFrame) return;
        try {
            window.top.postMessage({ type: 'PARAMEXT_OPENEDU_CHECK_PENDING', frameId: frameSyncId,
                pending: pendingChecks.size > 0 }, frameOrigin());
        } catch (_) {}
    }
    function checkBlock(node) {
        return node?.closest?.('.problems-wrapper,[data-problem-id],.xblock-student_view-problem') ||
            node?.closest?.('.problem,form');
    }
    function snapshotCheck(target) {
        if (!isOpeneduPlatformEnabled() || !hasOpeneduApiToken() || isDebugOverlayEnabled()) return;
        const block = checkBlock(target);
        if (!block || target.closest(PARAMEXT_WIDGET_SELECTOR)) return;
        const questions = parseQuestions().filter(q => (block.contains(q.root) || q.root?.contains(block)) &&
            q.options.some(o => o.selected));
        if (!questions.length) return;
        getCourseHierarchyReadiness(questions);
        const url = decodeUrlTextSafe(block.dataset.url || '');
        const id = url.match(/(?:block@|\/)([\w.-]+)\/handler\//)?.[1] ||
            (block.dataset.problemId || block.id || '').split('block@').pop().replace(/^problem_/, '');
        const snapshot = { id, questions, context: getCourseContext(), url: location.href };
        if (pendingChecks.size >= 32 && !pendingChecks.has(block)) pendingChecks.delete(pendingChecks.keys().next().value);
        pendingChecks.set(block, snapshot);
        reportChecking();
        scheduleTrackedTimeout(() => {
            if (pendingChecks.get(block) === snapshot) flushCheckedProblem(id, block);
        }, 1500);
        scheduleTrackedTimeout(() => {
            if (pendingChecks.get(block) === snapshot) {
                pendingChecks.delete(block);
                reportChecking();
            }
        }, 30000);
    }
    function flushCheckedProblem(id, target) {
        if (!pendingChecks.size || !isOpeneduPlatformEnabled()) return;
        const block = target || [...pendingChecks.keys()].find(node => pendingChecks.get(node).id === id)
            || (pendingChecks.size === 1 && !pendingChecks.values().next().value.id ? pendingChecks.keys().next().value : null);
        const snapshot = pendingChecks.get(block);
        if (!snapshot || location.href !== snapshot.url) return;
        if (snapshot.sending) {
            snapshot.dirty = true;
            return;
        }
        const live = parseQuestions();
        const ready = [];
        for (const q of snapshot.questions) {
            const current = live.find(item => item.questionKey === q.questionKey);
            const selection = item => JSON.stringify(item.options.filter(o => o.selected).map(o => [o.answerKey, o.answerText]));
            const same = current && selection(current) === selection(q);
            const item = same ? current : { ...q, correct: false, hasVerifiedAnswer: false,
                options: q.options.map(o => ({ ...o, correct: false, incorrect: false })) };
            item.course = resolveCourseRefForQuestion(item);
            if (hasCompleteCourseHierarchy(item.course)) ready.push(item);
        }
        if (!ready.length) {
            scheduleCycle(true, 'check-hierarchy', { allowNetwork: true });
            return;
        }
        // Submit independently of the stats cycle so a slow query cannot swallow a grade.
        snapshot.sending = true;
        void pushAttemptSnapshot(ready, snapshot.context).then(result => {
            if (pendingChecks.get(block) !== snapshot) return;
            if (result.ok && !snapshot.dirty) {
                pendingChecks.delete(block);
                reportChecking();
            }
        }).catch(() => {}).finally(() => {
            snapshot.sending = false;
            if (snapshot.dirty && pendingChecks.get(block) === snapshot) {
                snapshot.dirty = false;
                flushCheckedProblem(id, block);
            }
        });
    }
    function monitor(target, type, listener, capture = false) {
        target.addEventListener(type, listener, capture);
        monitorController.signal.addEventListener('abort', () => target.removeEventListener(type, listener, capture), { once: true });
    }
    function installPageMonitors() {
        monitorController ||= new AbortController();
        monitor(window, 'message', onFrameMessage);
        monitor(document, 'submit', event => snapshotCheck(event.submitter || event.target), true);
        monitor(document, 'keydown', event => {
            if (event.key === 'Enter' && !event.repeat && !event.isComposing && event.target.matches?.('input,select'))
                snapshotCheck(event.target);
        }, true);
        const handleManualAnswerInput = (event) => {
            const target = event.target instanceof Element ? event.target : null;
            if (target && !target.closest(PARAMEXT_WIDGET_SELECTOR) && target.matches('input, textarea, select')) {
                scheduleShadowModelRefresh(80);
                if (!isTopFrame) {
                    scheduleIframeSnapshotPush(60);
                }
            }
            if (!pendingManualAnswerQuestion || !isEventInsideQuestion(event, pendingManualAnswerQuestion)) {
                return;
            }
            scheduleContinueAfterManualAnswer(event.type);
        };

        monitor(document, 'input', handleManualAnswerInput, true);
        monitor(document, 'change', handleManualAnswerInput, true);

        monitor(document, 'click', (event) => {
            if (!isOpeneduPlatformEnabled()) return;
            const source = event.target instanceof Element ? event.target : null;
            if (!source) {
                return;
            }

            const actionable = source.closest('.submit, .submit.btn-brand, .problem button, .sequence-navigation-tabs button, .next-btn, .next-button');
            if (!actionable) {
                return;
            }

            if (isTopFrame && actionable.matches('.sequence-navigation-tabs button, .next-btn, .next-button')) {
                markSequenceNavigation('navigation-click');
            }

            if (isTopFrame && isAutoAdvanceEnabled() && actionable.matches('.sequence-navigation-tabs button, .next-btn, .next-button')) {
                scheduleTrackedTimeout(() => {
                    maybeClickNextOnSequencePage();
                }, 180);
            }

            const actionText = normalizeText(textOf(actionable));
            const isSubmit = actionable.matches('.submit, .submit.btn-brand, .problem button[type="submit"]')
                || (actionable.matches('.problem button') && /(провер|submit|check|save|отправ|answer)/.test(actionText));
            if (isSubmit) {
                lastSubmitActionAt = Date.now();
                snapshotCheck(actionable);
                flushPreNavigationAttempt('manual-submit');
                scheduleTrackedTimeout(() => {
                    flushPreNavigationAttempt('manual-submit-late');
                }, 0);
                requestActiveTabPostSubmitRefresh('manual-submit');
                let rerenderAttempts = 0;
                const tryRerender = () => {
                    rerenderAttempts++;
                    quickRerender();
                    if (rerenderAttempts < 8) {
                        scheduleTrackedTimeout(tryRerender, 150);
                    }
                };
                scheduleTrackedTimeout(tryRerender, 200);
                scheduleCycle(false, 'submit-preview', { allowNetwork: false });
                schedulePostSubmitSyncs();
                return;
            }

            if (shouldHandleDomRefreshTrigger()) {
                scheduleTrackedTimeout(() => {
                    scheduleCycle(false, 'click', { allowNetwork: false });
                }, 250);
            }
        }, true);

        monitor(window, 'message', (event) => {
            if (!trustedOrigin(event.origin)) return;
            const data = event.data;
            if (!data) {
                return;
            }

            if (typeof data === 'object' && Object.keys(data).length === 1 && Object.prototype.hasOwnProperty.call(data, 'offset')) {
                return;
            }

            if (typeof data === 'object' && typeof data.type === 'string' && data.type.startsWith('PARAMEXT_')) {
                return;
            }

            let text = '';
            if (typeof data === 'string') {
                text = data.toLowerCase();
            } else {
                const typeValue = typeof data?.type === 'string' ? data.type.toLowerCase() : '';
                const eventValue = typeof data?.event === 'string' ? data.event.toLowerCase() : '';
                const actionValue = typeof data?.action === 'string' ? data.action.toLowerCase() : '';
                text = [typeValue, eventValue, actionValue].filter(Boolean).join('|');
            }

            if (!text) {
                return;
            }

            if (/(problem|submission|submitted|grade|correct|incorrect|capa)/.test(text)) {
                if (shouldHandleDomRefreshTrigger()) {
                    scheduleCycle(false, 'message', { allowNetwork: false });
                }
            }
        });

        const isRelevantMutationNode = (node) => {
            if (!(node instanceof Element)) {
                return false;
            }
            if (node.matches(PARAMEXT_WIDGET_SELECTOR) || node.closest(PARAMEXT_WIDGET_SELECTOR)) {
                return false;
            }

            const selector = QUESTION_ROOT_SELECTOR + ', .response-label, .status, .message, .feedback, .sequence-navigation-tabs';
            if (node.matches(selector)) {
                return true;
            }

            if (node.closest(selector)) {
                return true;
            }

            return Boolean(node.querySelector(selector));
        };

        const isAdvAppMountMutation = (mutation) => {
            if (!mutation) {
                return false;
            }
            const target = mutation.target;
            const advApp = target instanceof Element ? target.closest('.adv-app') : null;
            if (mutation.type === 'childList') {
                const spinnerRemoved = Array.from(mutation.removedNodes || []).some((node) => (
                    node instanceof Element
                    && (node.matches(ADV_APP_LOADING_SPINNER_SELECTOR) || Boolean(node.querySelector(ADV_APP_LOADING_SPINNER_SELECTOR)))
                ));
                const widgetMounted = Array.from(mutation.addedNodes || []).some((node) => (
                    node instanceof Element
                    && (
                        node.matches('table.matching-table, .video-error, .video-errors-find-block, .adv-app')
                        || Boolean(node.querySelector('table.matching-table, .video-error, .video-errors-find-block'))
                    )
                ));
                if (spinnerRemoved || widgetMounted) {
                    return true;
                }
                if (advApp && (mutation.addedNodes.length > 0 || mutation.removedNodes.length > 0) && !isLoadingAdvAppElement(advApp)) {
                    return true;
                }
            }
            if (mutation.type === 'attributes' && target instanceof Element) {
                if (target.matches(ADV_APP_LOADING_SPINNER_SELECTOR)) {
                    return true;
                }
                if (advApp && Boolean(target.querySelector(ADV_APP_LOADING_SPINNER_SELECTOR)) && !isLoadingAdvAppElement(advApp)) {
                    return true;
                }
            }
            return false;
        };

        const observer = new MutationObserver((mutations) => {
            if (pendingChecks.size) for (const mutation of mutations) {
                const node = mutation.target;
                if (node.matches?.('.status,.feedback,.correct,.incorrect') ||
                    [...mutation.addedNodes].some(n => n.matches?.('.status,.feedback') || n.querySelector?.('.status,.feedback'))) {
                    const block = checkBlock(node);
                    if (block) flushCheckedProblem(null, block);
                }
            }
            for (const mutation of mutations) {
                if (isAdvAppMountMutation(mutation)) {
                    if (!hasAnyLoadingAdvApp()) {
                        advAppResyncAttempts = 0;
                        advAppTimeoutFallbackScheduled = false;
                    }
                    scheduleCycle(true, 'adv-app-mounted', { allowNetwork: true });
                    return;
                }

                if (mutation.type === 'attributes') {
                    const node = mutation.target;
                    if (node instanceof Element && node.matches('.status, .message, .feedback, .choicegroup, .response-label, .sequence-navigation-tabs button, [data-problem-id]')) {
                        if (shouldHandleDomRefreshTrigger()) {
                            scheduleCycle(false, 'mutation', { allowNetwork: false });
                        }
                        return;
                    }
                }

                if (mutation.type === 'childList' && (mutation.addedNodes.length > 0 || mutation.removedNodes.length > 0)) {
                    const changedNodes = [];
                    mutation.addedNodes.forEach((node) => changedNodes.push(node));
                    mutation.removedNodes.forEach((node) => changedNodes.push(node));

                    if (changedNodes.some((node) => isRelevantMutationNode(node))) {
                        if (shouldHandleDomRefreshTrigger()) {
                            scheduleCycle(false, 'mutation', { allowNetwork: false });
                        }
                        return;
                    }
                }
            }
        });

        monitor(document, 'visibilitychange', () => {
            const now = Date.now();
            tickAllAdvAppLoadingTimers(now);
            if (isDocumentHidden(document)) {
                return;
            }
            if (hasAnyLoadingAdvApp(now)) {
                advAppResyncAttempts = 0;
                advAppTimeoutFallbackScheduled = false;
                scheduleAdvAppResync('visibility-visible');
            } else if (document.querySelector('.adv-app') && lastParsedQuestionCount === 0) {
                scheduleCycle(true, 'visibility-visible', { allowNetwork: true });
            }
        });

        monitorController.signal.addEventListener('abort', () => observer.disconnect(), { once: true });
        observer.observe(document.documentElement || document.body, {
            subtree: true,
            childList: true,
            attributes: true,
            attributeFilter: ['class', 'style', 'hidden', 'aria-hidden', 'aria-label', 'data-tooltip']
        });
    }

    let openeduBootstrapped = false;
    let autoAdvanceIntervalId = null;

    function syncMainWorldProbe(enabled) {
        try {
            const targetOrigin = location.origin;
            window.postMessage({
                type: 'PARAMEXT_OPENEDU_PROBE_CONTROL',
                enabled: Boolean(enabled)
            }, targetOrigin);
        } catch (_) {}
    }

    function resetManualAnswerContinuationState() {
        pendingManualAnswerQuestion = null;
        manualAnswerContinuationInFlight = false;
        if (pendingManualAnswerTimer) {
            clearTimeout(pendingManualAnswerTimer);
            trackedTimers.delete(pendingManualAnswerTimer);
            pendingManualAnswerTimer = 0;
        }
    }

    function resetConnectionState(reason) {
        connectionEpoch += 1;
        runtimeGeneration += 1;
        autoActionsRunId += 1;
        activeTabPostSubmitRefreshGeneration += 1;
        resetManualAnswerContinuationState();
        clearAllTrackedTimers();
        queuedNetworkCycle = false;
        hierarchyRetries = 0;
        hierarchyTimer = null;
        pendingChecks.clear();
        frameChecks.clear();
        lastAutoSubmitByProblem.clear();
        lastAutoCheckByProblem.clear();
        abortAllInFlightRequests();
        window.ParamExtOpeneduUnknownCapture?.resetConnection?.();
        window.ParamExtTelemetry?.resetConnection?.();
        topFrameIframeSnapshots.clear();
        topFrameLocalQuestions = [];
        topFrameLocalStats = {};
        topFrameIframeQuestions = [];
        topFrameIframeStats = {};
        iframeQuestionsCache = [];
        shadowQuestions = [];
        shadowStats = {};
        shadowResult = null;
        shadowCachedAt = null;
        undoSnapshots.clear();
        resetUpdateNoticeCache();
        resetRemoteStatsState(reason || 'connection_changed');
    }

    function deactivateOpeneduRuntime() {
        monitorController?.abort();
        monitorController = null;
        lastMergedStatsByQuestion = null;
        if (iframeSnapshotPushTimer) clearTimeout(iframeSnapshotPushTimer);
        iframeSnapshotPushTimer = null;
        runtimeGeneration += 1;
        autoActionsRunId += 1;
        activeTabPostSubmitRefreshGeneration += 1;
        cyclesStopped = true;
        resetManualAnswerContinuationState();
        clearAllTrackedTimers();
        queuedNetworkCycle = false;
        hierarchyRetries = 0;
        hierarchyTimer = null;
        pendingChecks.clear();
        frameChecks.clear();
        lastAutoSubmitByProblem.clear();
        lastAutoCheckByProblem.clear();
        abortAllInFlightRequests();
        syncMainWorldProbe(false);
        if (scheduledCycleTimer) {
            clearTimeout(scheduledCycleTimer);
            scheduledCycleTimer = null;
        }
        if (autoAdvanceIntervalId) {
            clearInterval(autoAdvanceIntervalId);
            autoAdvanceIntervalId = null;
        }
        window.ParamExtOpeneduRules?.stop?.();
        window.ParamExtOpeneduReminders?.stop?.();
        window.ParamExtOpeneduUnknownCapture?.resetConnection?.();
        resetUpdateNoticeCache();
        if (window.ParamExtOpeneduDebugOverlay) {
            window.ParamExtOpeneduDebugOverlay.render([], false);
        }
        if (shadowStickUI) {
            shadowStickUI.setHidden(true);
        }
        if (capturePortClient) {
            capturePortClient.disconnect();
            capturePortClient = null;
        }
        applyWandsVisibilityToDocument(document, false);
    }

    function activateOpeneduRuntime() {
        registerTelemetryGate();
        void initClientIds();
        syncMainWorldProbe(true);
        void window.ParamExtOpeneduRules?.start(settings?.backend?.openedu?.apiBaseUrl || window.ParamExtBuildConfig.openeduApiBaseUrl);
        window.ParamExtOpeneduReminders?.start?.();

        if (!monitorController) {
            monitorController = new AbortController();
            installKeyboardToggle();
            installCrossDocumentPopoverCloseBridge();
            installPageMonitors();
        }
        if (!openeduBootstrapped) {
            openeduBootstrapped = true;

            if (window.ParamExtTelemetry) {
                window.ParamExtTelemetry.push('system_state', {
                    platform: 'openedu',
                    mode: settings.openedu.mode,
                    autoAdvanceEnabled: settings.openedu.autoAdvanceEnabled,
                    locationHost: location.host,
                    frame: isTopFrame ? 'top' : 'iframe'
                }, 'openedu-content');
            }

            ensureStickUi();
            if (settings?.openedu?.screenshotButtonEnabled === true) ensureCapturePortClient();
            setWandsHidden(wandsHidden, false);
            scheduleBootstrapSyncs();
        } else {
            if (settings?.openedu?.screenshotButtonEnabled === true) ensureCapturePortClient();
            syncShadowStickPreferences();
            setWandsHidden(wandsHidden, false);
        }

        if (isTopFrame) {
            if (!hasOpeneduApiToken()) {
                setStickOnline(false, OPENEDU_TOKEN_REQUIRED_TITLE);
            } else if (!normalizeApiBaseUrl()) {
                setStickOnline(false, 'Не указан API URL');
            } else {
                setStickOnline(false, 'Ожидание данных из iframe');
            }
            if (!autoAdvanceIntervalId) {
                autoAdvanceIntervalId = setInterval(() => {
                    if (isOpeneduPlatformEnabled() && isAutoAdvanceEnabled()) {
                        maybeClickNextOnSequencePage();
                    }
                }, 3000);
            }
        }

        clearSyncBlock();
        consecutiveCycleFailures = 0;
        cyclesStopped = false;
        runStickCycle(true, { source: 'boot', allowNetwork: true });
    }

    function installRuntimeMessageBridge() {
        if (!chrome?.runtime?.onMessage?.addListener) {
            return;
        }
        chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
            if (!message || typeof message !== 'object') {
                return;
            }
            if (message.type === 'MOODUSH_PING_TAB' && isTopFrame) {
                if (typeof sendResponse === 'function') {
                    sendResponse({
                        platform: 'openedu',
                        host: location.host,
                        enabled: isOpeneduPlatformEnabled(),
                        canShow: isOpeneduPlatformEnabled(),
                        hidden: Boolean(wandsHidden)
                    });
                }
                return;
            }
            if (message.type === 'MOODUSH_SHOW_STICK' && isTopFrame) {
                const enabled = isOpeneduPlatformEnabled();
                if (enabled) {
                    showStickPanel({ forceOpen: true, propagate: true });
                }
                if (typeof sendResponse === 'function') {
                    sendResponse({ ok: enabled });
                }
                return;
            }
            if (message.type === 'SETTINGS_UPDATED') {
                reloadSettingsAndApply('runtime_message', null).then(() => {
                    if (typeof sendResponse === 'function') {
                        sendResponse({ ok: true });
                    }
                }, () => {
                    if (typeof sendResponse === 'function') {
                        sendResponse({ ok: false });
                    }
                });
                return true;
            }
        });
    }

    function installKeyboardToggle() {
        monitor(document, 'keydown', (event) => {
            if (!isOpeneduPlatformEnabled()) {
                return;
            }
            if (event.repeat || event.isComposing) {
                return;
            }
            if (window.MoodushStickUI?.isEditableEventTarget(event) || event.composedPath().some(node => node?.matches?.("input, textarea, select, [contenteditable]:not([contenteditable=false])"))) {
                return;
            }

            const toggleHotkey = settings?.openedu?.stickHotkey || 'Alt+KeyS';
            if (toggleHotkey.toLowerCase() === 'escape' || toggleHotkey.toLowerCase() === 'esc') {
                return;
            }

            if (window.ParamExtSettings.hotkeyMatches(event, toggleHotkey)) {
                event.preventDefault();
                if (wandsHidden) {
                    showStickPanel({
                        forceOpen: true,
                        propagate: true
                    });
                } else {
                    setWandsHidden(true, true);
                }
            }
        });
    }

    let storageSyncSeq = 0;

    async function reloadSettingsAndApply(reason, rawNewHint) {
        const seq = ++storageSyncSeq;
        const previousSettings = settings;
        const wasEnabled = isOpeneduPlatformEnabled();
        const rawNew = rawNewHint && typeof rawNewHint === 'object' ? rawNewHint : null;
        const syncDisabled = Boolean(rawNew && rawNew.platforms?.openedu?.enabled === false);
        const syncBackendChanged = Boolean(rawNew && (
            String(previousSettings?.backend?.openedu?.apiBaseUrl || '') !== String(rawNew?.backend?.openedu?.apiBaseUrl || '')
            || String(previousSettings?.backend?.openedu?.apiToken || '') !== String(rawNew?.backend?.openedu?.apiToken || '')
            || String(previousSettings?.openedu?.backendVersion || 'v2') !== String(rawNew?.openedu?.backendVersion || 'v2')
        ));

        if (syncBackendChanged) {
            resetConnectionState('backend_settings_changed_sync');
        }
        if (syncDisabled) {
            if (settings?.platforms?.openedu) {
                settings.platforms.openedu.enabled = false;
            }
            deactivateOpeneduRuntime();
        }

        const [loaded, accepted] = await Promise.all([
            window.ParamExtSettings.getSettings(), window.ParamExtSettings.hasConsent()
        ]);
        if (seq !== storageSyncSeq) {
            // Superseded by a newer settings update; never reactivate from stale load.
            return;
        }

        dataConsent = accepted;
        settings = loaded;
        const nowEnabled = isOpeneduPlatformEnabled();
        const backendChanged = syncBackendChanged
            || String(previousSettings?.backend?.openedu?.apiBaseUrl || '') !== String(settings?.backend?.openedu?.apiBaseUrl || '')
            || String(previousSettings?.backend?.openedu?.apiToken || '') !== String(settings?.backend?.openedu?.apiToken || '')
            || String(previousSettings?.openedu?.backendVersion || 'v2') !== String(settings?.openedu?.backendVersion || 'v2');
        if (backendChanged && !syncBackendChanged) {
            resetConnectionState('backend_settings_changed');
        }

        if (!nowEnabled) {
            deactivateOpeneduRuntime();
            return;
        }

        syncShadowStickPreferences();
        if (!wasEnabled || !openeduBootstrapped) {
            activateOpeneduRuntime();
            return;
        }

        if (!backendChanged) {
            if (previousSettings?.openedu?.mode !== settings?.openedu?.mode)
                scheduleCycle(true, 'mode', { allowNetwork: false });
            if (settings?.openedu?.screenshotButtonEnabled === true && !capturePortClient) ensureCapturePortClient();
            return;
        }
        void window.ParamExtOpeneduRules?.start(settings?.backend?.openedu?.apiBaseUrl || window.ParamExtBuildConfig.openeduApiBaseUrl);
        void syncShadowUpdateNotice();
        clearSyncBlock();
        consecutiveCycleFailures = 0;
        cyclesStopped = false;
        runStickCycle(true, { source: reason || 'settings', allowNetwork: true });
    }

    function installStorageSync() {
        window.ParamExtOpeneduRules?.onChange(() => {
            if (!isOpeneduPlatformEnabled()) return;
            runStickCycle(true, { source: 'rules', allowNetwork: false });
        });
        chrome.storage.onChanged.addListener(async (changes, areaName) => {
            if (areaName !== 'local') {
                return;
            }

            if (Object.prototype.hasOwnProperty.call(changes, 'moodush_dismissed_update_version')) {
                const dismissed = normalizeUpdateNoticeVersion(changes.moodush_dismissed_update_version?.newValue);
                dismissedUpdateVersion = dismissed;
                const cachedVer = normalizeUpdateNoticeVersion(cachedUpdateNotice?.latestVersion || cachedUpdateNotice?.version || '');
                if (dismissed && (!cachedVer || dismissed === cachedVer)) {
                    cachedUpdateNotice = null;
                    shadowStickUI?.setUpdateInfo?.(null);
                }
            }

            const storageKey = window.ParamExtSettings.STORAGE_KEY;
            const hasSettingsChange = Object.prototype.hasOwnProperty.call(changes, storageKey);
            if (changes.moodushConsentV1 && changes.moodushConsentV1.newValue?.accepted !== true) {
                dataConsent = false;
                deactivateOpeneduRuntime();
            }
            if (!hasSettingsChange && !changes.moodushConsentV1) {
                return;
            }

            await reloadSettingsAndApply('settings', changes[storageKey]?.newValue || null);
        });
    }

    async function boot() {
        [settings, dataConsent] = await Promise.all([
            window.ParamExtSettings.getSettings(), window.ParamExtSettings.hasConsent()
        ]);
        registerTelemetryGate();
        wandsHidden = await loadWandsHiddenState();
        installStorageSync();
        installRuntimeMessageBridge();

        if (!isOpeneduPlatformEnabled()) {
            deactivateOpeneduRuntime();
            return;
        }

        activateOpeneduRuntime();
    }

    boot();
})();
