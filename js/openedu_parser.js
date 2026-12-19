(function (root) {
    const VERSION = 'openedu-parser-v2.0.0';
    const QUESTION_SELECTOR = '.wrapper-problem-response, .xblock-student_view-multiengine .problem, .xblock-student_view-problem .problem, [data-problem-id], fieldset, .choicegroup, [id^="problem_"]';
    const INPUT_SELECTOR = 'input[type="radio"], input[type="checkbox"], input[type="text"], textarea, select';
    const LABEL_SELECTOR = 'label.response-label, label.field-label, .choicegroup label[for], label[for], label';
    const SYSTEM_TEXT_RE = /(MooDuSh|Вставить правильн|Вставить популярн|Нет статистики|Проверить|Отправить|Сохранить|Show answer|Ответы в задаче отмечены|Набрано\s+баллов|Использовано\s+попыток|Вы\s+использовали|Разместите\s+ответ\s+здесь)/i;
    const PROMPT_NOISE_RE = /\b(Выберите\s+((один|несколько|все|\d+|правильн)[^.:\n]*)|Дополните|Набрано\s+баллов:\s*\d+\s*из\s*\d+|Использовано\s+попыток:\s*\d+\s*из\s*\d+|Вы\s+использовали\s+\d+\s*из\s*\d+\s*попыток|Разместите\s+ответ\s+здесь|Вопрос\s+\d+|Show answer|Save|Сохранить|Проверить|Отправить|Ответы в задаче отмечены|None)\b/gi;
    const CSS_DECLARATION_RE = /\b(?:align-items|animation|background(?:-color)?|border(?:-(?:color|radius|top-color))?|box-sizing|color|display|font(?:-size|-weight)?|height|justify-content|line-height|margin(?:-(?:bottom|left|right|top))?|max-width|min-height|opacity|overflow|padding(?:-(?:bottom|left|right|top))?|pointer-events|position|text-align|transform|transition|width|z-index)\s*:/ig;
    const CSS_SELECTOR_RE = /(^|\s)[.#][a-z_-][\w-]*(?:[.#][a-z_-][\w-]*)?(?=\s|[,{:.#])/i;
    const OPENEDU_CSS_MARKER_RE = /\b(?:answerPlaceStudent|allAnswers|loadingspinner|ui-sortable|btn-brand|submit-attempt-container|problem-action-buttons-wrapper)\b/i;

    const shared = root.ParamExtOpeneduShared
        || ((typeof module !== 'undefined' && typeof require === 'function') ? require('./openedu_shared.js') : {});

    function collapseWhitespace(value) {
        if (typeof shared.collapseWhitespace === 'function') {
            return shared.collapseWhitespace(value);
        }
        return String(value || '').replace(/\s+/g, ' ').trim();
    }

    function sanitizePrompt(value, answers) {
        if (typeof shared.sanitizeQuestionPrompt === 'function') {
            return shared.sanitizeQuestionPrompt(value, answers);
        }
        return cleanPromptText(value);
    }

    function sanitizeAnswer(value) {
        if (typeof shared.sanitizeAnswerText === 'function') {
            return shared.sanitizeAnswerText(value);
        }
        return collapseWhitespace(value);
    }

    function hashText(value) {
        let hash = 2166136261;
        const text = String(value || '');
        for (let i = 0; i < text.length; i += 1) {
            hash ^= text.charCodeAt(i);
            hash = Math.imul(hash, 16777619);
        }
        return (hash >>> 0).toString(16).padStart(8, '0');
    }

    function decodeHtml(value) {
        const text = String(value || '');
        if (!/[<&][a-z#]/i.test(text) && !/&lt;|&#34;|&quot;|&#39;|&amp;/i.test(text)) {
            return text;
        }
        if (typeof document !== 'undefined') {
            const textarea = document.createElement('textarea');
            textarea.innerHTML = text;
            return textarea.value;
        }
        return text
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&quot;|&#34;/g, '"')
            .replace(/&#39;/g, "'")
            .replace(/&amp;/g, '&');
    }

    function parseDataLiteral(value) {
        const raw = decodeHtml(String(value || '').trim());
        if (!raw) {
            return null;
        }
        if (typeof shared.parsePythonishDataLiteral === 'function') {
            return shared.parsePythonishDataLiteral(raw);
        }

        try {
            return JSON.parse(raw);
        } catch (_) {
            // Continue with a small Python-literal fallback for OpenEdu configs.
        }

        try {
            const jsonish = raw
                .replace(/'/g, '"')
                .replace(/\bTrue\b/g, 'true')
                .replace(/\bFalse\b/g, 'false')
                .replace(/\bNone\b/g, 'null');
            return JSON.parse(jsonish);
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

    function cleanPromptText(value) {
        let runtimeText = String(value || '');
        for (const phrase of root.ParamExtOpeneduRules?.get().uiNoisePhrases || []) if (phrase) runtimeText = runtimeText.split(phrase).join(' ');
        for (const pattern of root.ParamExtOpeneduRules?.get().genericInstructionPatterns || []) { try { runtimeText = runtimeText.replace(new RegExp(pattern, 'gi'), ' '); } catch (_) {} }
        const text = collapseWhitespace(runtimeText
            .replace(PROMPT_NOISE_RE, ' ')
            .replace(/\s+([?.!,;:])/g, '$1'));
        return looksLikeCssNoiseText(text) ? '' : text;
    }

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

    function fingerprintQuestion(prompt, answers) {
        if (typeof shared.buildQuestionFingerprint === 'function') {
            return shared.buildQuestionFingerprint(prompt, answers);
        }
        return hashText(JSON.stringify({
            prompt: collapseWhitespace(prompt).toLowerCase(),
            answers: (answers || []).map((item) => collapseWhitespace(item).toLowerCase()).sort()
        }));
    }

    function parseHtml(html, sourceUrl) {
        if (typeof DOMParser === 'undefined') {
            return [];
        }
        const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
        doc.__PARAMEXT_SOURCE_PATH = sourceUrl || '';
        return parseDocumentTree(doc, { sourceUrl });
    }

    function replaceMathNodesInClone(clone) {
        if (typeof shared.replaceMathNodesWithText === 'function') {
            shared.replaceMathNodesWithText(clone);
            return;
        }
        if (!clone || typeof clone.querySelectorAll !== 'function') {
            return;
        }
        const doc = clone.ownerDocument || (typeof document !== 'undefined' ? document : null);
        if (!doc || typeof doc.createTextNode !== 'function') {
            return;
        }
        Array.from(clone.querySelectorAll('script')).forEach((script) => {
            if (!/^math\/tex\b/i.test(script.getAttribute('type') || '') || !script.parentNode) {
                return;
            }
            const tex = collapseWhitespace(script.textContent || '');
            let prev = script.previousElementSibling;
            while (prev && prev.matches && prev.matches('.MathJax_SVG, .MathJax_SVG_Display, .MathJax, .MathJax_Display, .MathJax_CHTML, .MathJax_Preview, .MJX_Assistive_MathML')) {
                const toRemove = prev;
                prev = prev.previousElementSibling;
                toRemove.remove();
            }
            if (tex) {
                script.replaceWith(doc.createTextNode(tex));
            } else {
                script.remove();
            }
        });
    }

    function textOf(node) {
        if (!node) {
            return '';
        }
        const clone = node.cloneNode(true);
        replaceMathNodesInClone(clone);
        clone.querySelectorAll('script, style, noscript, template, link, meta, button, [hidden], [aria-hidden="true"], [data-moodush-extension], [data-moodush-openedu-debug], .moodush-openedu-debug-label, .moodush-openedu-inline-menu, .moodush-openedu-inline-popover, .moodush-openedu-wand-toggle, .moodush-openedu-stick, .MathJax_Preview, .MJX_Assistive_MathML, mjx-assistive-mml').forEach((item) => item.remove());
        return collapseWhitespace(clone.textContent || '');
    }

    function mediaToken(node) {
        const img = node.querySelector('img');
        if (img) {
            const src = img.getAttribute('src') || '';
            const clean = src.split('?')[0].split('/').filter(Boolean).pop() || hashText(src);
            return 'img:' + clean;
        }
        const svgs = Array.from(node.querySelectorAll('svg'));
        const svg = svgs.find((candidate) => !(typeof shared.hasExtractableMathText === 'function' && shared.hasExtractableMathText(candidate)));
        if (svg) {
            return 'svg:' + hashText(svg.outerHTML || textOf(svg));
        }
        return '';
    }

    function adjacentHtmlContext(root) {
        const currentVert = root.closest?.('.vert');
        if (!currentVert) {
            return { text: '', node: null };
        }

        let previous = currentVert.previousElementSibling;
        for (let i = 0; previous && i < 6; i += 1, previous = previous.previousElementSibling) {
            if (!previous.matches?.('.vert')) {
                continue;
            }
            if (previous.querySelector(INPUT_SELECTOR + ', table.drag-table, table.answerPlaceStudent, .dragAnswer[id]')) {
                break;
            }
            if (!previous.querySelector('.xblock-student_view-html, [data-block-type="html"], img, svg, canvas')) {
                continue;
            }

            const text = cleanPromptText(textOf(previous));
            const media = mediaToken(previous);
            const candidate = collapseWhitespace([text, media].filter(Boolean).join(' '));
            if (candidate && !SYSTEM_TEXT_RE.test(candidate)) {
                return { text: candidate, node: previous };
            }
        }

        return { text: '', node: null };
    }

    function adjacentHtmlContextPrompt(root) {
        return adjacentHtmlContext(root).text;
    }

    function deriveAnswerText(input, root) {
        const inputType = String(input.type || input.tagName || '').toLowerCase();
        if (inputType === 'text' || input.tagName.toLowerCase() === 'textarea') {
            if (input.hidden || input.getAttribute('hidden') !== null) {
                return '';
            }
            return sanitizeAnswer(input.value || '');
        }
        if (input.tagName.toLowerCase() === 'select') {
            return selectedOptionText(input);
        }
        const id = input.getAttribute('id') || '';
        const label = id ? root.querySelector('label[for="' + cssEscape(id) + '"]') : input.closest('label');
        const labelText = sanitizeAnswer(textOf(label) || '');
        if (labelText) {
            const cardItem = input.closest?.('.card-item');
            if (cardItem && cardItem.querySelectorAll?.('input[type="checkbox"], input[type="radio"]').length === 1) {
                const cardText = sanitizeAnswer(textOf(cardItem));
                if (cardText && cardText.length > labelText.length) {
                    return cardText;
                }
            }
            return labelText;
        }
        const cardItem = input.closest?.('.card-item');
        if (cardItem && cardItem.querySelectorAll?.('input[type="checkbox"], input[type="radio"]').length === 1) {
            const cardText = sanitizeAnswer(textOf(cardItem));
            if (cardText) {
                return cardText;
            }
        }
        const cell = input.closest?.('td, th');
        if (cell) {
            const cellText = sanitizeAnswer(textOf(cell));
            if (cellText) {
                return cellText;
            }
            const row = cell.parentElement;
            const cellIndex = row && row.cells ? Array.from(row.cells).indexOf(cell) : -1;
            const rowParts = [];
            if (row && cellIndex > 0) {
                for (let idx = cellIndex - 1; idx >= 0; idx -= 1) {
                    const prevText = sanitizeAnswer(textOf(row.cells[idx]));
                    if (prevText) {
                        rowParts.push(prevText);
                        break;
                    }
                }
            }
            const table = cell.closest?.('table');
            if (table && table.rows && cellIndex >= 0) {
                const firstCell = table.rows[0]?.cells?.[cellIndex];
                if (firstCell && firstCell !== cell) {
                    const colText = sanitizeAnswer(textOf(firstCell));
                    if (colText) {
                        rowParts.push(colText);
                    }
                }
            }
            if (rowParts.length > 0) {
                return rowParts.join(' / ');
            }
        }
        const explicitValue = input.hasAttribute?.('value') ? (input.getAttribute('value') || '') : '';
        const text = sanitizeAnswer(mediaToken(label || cardItem || input) || explicitValue || '');
        return text;
    }

    function cssEscape(value) {
        if (root.CSS && typeof root.CSS.escape === 'function') {
            return root.CSS.escape(String(value || ''));
        }
        return String(value || '').replace(/"/g, '\\"');
    }

    function isSelectPlaceholderOption(option) {
        if (!option) {
            return false;
        }
        const value = collapseWhitespace(option.getAttribute?.('value') || option.value || '').toLowerCase();
        const text = collapseWhitespace(textOf(option) || option.label || '').toLowerCase();
        if (option.disabled) {
            return true;
        }
        if (!text && !value) {
            return true;
        }
        if ((root.ParamExtOpeneduRules?.get().placeholderOptionPatterns || []).some(pattern => { try { return new RegExp(pattern, 'i').test(text); } catch (_) { return false; } })) return true;
        return (value === '' || /dummy|placeholder|default/.test(value)) && /(выберите|choose|select)/.test(text);
    }

    function selectedOptionText(select) {
        const selected = Array.from(select.options || [])
            .filter((option) => option && option.selected && !isSelectPlaceholderOption(option))
            .map((option) => sanitizeAnswer(textOf(option) || option.label || option.value || ''))
            .filter(Boolean);
        return selected.join(' / ');
    }

    function isInputSelected(input) {
        const tag = String(input.tagName || '').toLowerCase();
        const type = String(input.type || '').toLowerCase();
        if (tag === 'select') {
            return Boolean(selectedOptionText(input));
        }
        return Boolean(input.checked || (input.value && type === 'text'));
    }

    function getQuestionType(inputs) {
        const types = new Set(inputs.map((input) => input.type || input.tagName.toLowerCase()));
        if (types.has('drag-order')) {
            return 'drag_order';
        }
        if (types.has('drag-table')) {
            return 'drag_table';
        }
        if (types.has('checkbox')) {
            return 'multiple_choice';
        }
        if (types.has('radio')) {
            return 'single_choice';
        }
        if (types.has('text') || types.has('textarea')) {
            return 'text_input';
        }
        if (types.has('select-one') || types.has('select')) {
            return 'select';
        }
        return 'unknown';
    }

    function buildDragQuestions(doc, options) {
        const questions = [];
        const roots = Array.from(doc.querySelectorAll('.problem, .xblock-student_view-problem, [data-problem-id]'))
            .filter((root) => {
                if (!root.querySelector('table.drag-table, table.answerPlaceStudent') || !root.querySelector('.dragAnswer[id]')) {
                    return false;
                }
                const nestedProblem = root.querySelector('.problem');
                return !(nestedProblem && nestedProblem !== root && nestedProblem.querySelector('table.drag-table, table.answerPlaceStudent'));
            });

        roots.forEach((root, index) => {
            const table = root.querySelector('table.drag-table, table.answerPlaceStudent');
            const cells = Array.from(table?.querySelectorAll('td.cell[id], th.cell[id]') || []);
            const answers = Array.from(root.querySelectorAll('.dragAnswer[id]'));
            if (!cells.length || !answers.length) {
                return;
            }

            const answerItems = answers.map((answer, answerIndex) => {
                const answerText = sanitizeAnswer(textOf(answer));
                return {
                    answerKey: answer.getAttribute('id') || ('drag_' + answerIndex),
                    answerText,
                    inputType: cells.length === 1 ? 'drag-order' : 'drag-table',
                    selected: Boolean(cells.some((cell) => cell.contains(answer))),
                    correct: false,
                    incorrect: false,
                    answerFingerprint: hashText(answerText || answer.getAttribute('id') || '')
                };
            }).filter((item) => item.answerText);

            if (!answerItems.length) {
                return;
            }

            const answerTexts = answerItems.map((item) => item.answerText);
            const context = adjacentHtmlContext(root);
            const prompt = extractDragPrompt(root, answerTexts, context.text) || extractPrompt(root, answerTexts);
            const questionType = cells.length === 1 ? 'drag_order' : 'drag_table';
            const questionFingerprint = fingerprintQuestion(prompt, answerItems.map((item) => item.answerText));
            const question = {
                questionKey: 'qv2_' + questionFingerprint,
                prompt,
                questionType,
                questionFingerprint,
                parserSource: 'openedu_parser_dom',
                parseConfidence: 0,
                rawType: root.className || root.tagName.toLowerCase(),
                problemId: root.getAttribute('data-problem-id') || root.id || '',
                answers: answerItems,
                sourceFrame: options?.sourceUrl || doc.__PARAMEXT_SOURCE_PATH || '',
                root,
                contextRoot: context.node || null,
                visualRoot: root.closest?.('.xblock-student_view-multiengine, .xblock-student_view-problem, [data-problem-id], .vert') || root
            };
            question.parseConfidence = confidenceFor(question);
            questions.push(question);
        });

        return questions;
    }

    function extractDragPrompt(root, answerTexts, knownContextText) {
        const container = root.closest?.('.xblock-student_view-problem, [data-problem-id], .problems-wrapper, .vert') || root;
        const header = container.querySelector?.('.problem-header, .problem-title, .question-title, h2, h3, h4, legend');
        const headerText = cleanPromptText(textOf(header));
        const contextText = typeof knownContextText === 'string' ? knownContextText : adjacentHtmlContextPrompt(root);
        if (headerText && !SYSTEM_TEXT_RE.test(headerText)) {
            return sanitizePrompt(collapseWhitespace([contextText, headerText].filter(Boolean).join(' ')), answerTexts);
        }
        return sanitizePrompt(contextText || nearbyPrompt(root), answerTexts);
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

    function getPhilosophyTestConfig(root) {
        const scripts = Array.from(root.querySelectorAll?.('script') || [])
            .map((script) => String(script.textContent || ''))
            .filter((text) => /new\s+PhilosophyTest\s*\(/.test(text) && /\bquestions\s*:/.test(text));
        const scriptText = scripts[0] || '';
        if (!scriptText) {
            return null;
        }

        const questionsIndex = scriptText.search(/\bquestions\s*:/);
        const questionsLiteral = findBalancedObjectLiteral(scriptText, questionsIndex);
        const questions = parseDataLiteral(questionsLiteral);
        if (!questions || typeof questions !== 'object') {
            return null;
        }

        const typeMatch = scriptText.match(/\btype\s*:\s*["']([^"']+)["']/);
        const inputSelectorMatch = scriptText.match(/\binput\s*:\s*document\.querySelector\(\s*["']([^"']+)["']\s*\)/);
        return {
            questions,
            inputType: collapseWhitespace(typeMatch?.[1] || 'checkbox').toLowerCase() === 'radio' ? 'radio' : 'checkbox',
            inputSelector: inputSelectorMatch?.[1] || ''
        };
    }

    function getPhilosophyTestSelectedAnswers(root, config) {
        const selected = {};
        const doc = root.ownerDocument || document;
        let inputHost = null;
        if (config?.inputSelector && doc?.querySelector) {
            try {
                inputHost = doc.querySelector(config.inputSelector);
            } catch (_) {
                inputHost = null;
            }
        }
        if (!inputHost || typeof inputHost.querySelector !== 'function') {
            inputHost = root.querySelector?.('[id^="philosophy_test_input_"]') || null;
        }

        const input = inputHost?.querySelector?.('input[type="text"], input[type="hidden"], textarea')
            || root.querySelector?.('[id^="philosophy_test_input_"] input[type="text"], [id^="philosophy_test_input_"] input[type="hidden"], [id^="philosophy_test_input_"] textarea');
        const rawValue = (input?.value && input.value !== '{' ? input.value : '')
            || input?.textContent
            || extractPhilosophyTestInputValueFromRawContent(doc, config);
        const parsed = parseDataLiteral(rawValue);
        const answers = parsed?.answer?.answers;
        if (!answers || typeof answers !== 'object') {
            return selected;
        }

        Object.keys(answers).forEach((questionId) => {
            const values = Array.isArray(answers[questionId]) ? answers[questionId] : [answers[questionId]];
            selected[questionId] = new Set(values.map((item) => String(item || '').trim()).filter(Boolean));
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
        return decodeHtml(valueMatch?.[1] || valueMatch?.[2] || valueMatch?.[3] || '');
    }

    const LOADING_SPINNER_SELECTOR = '.loadingspinner, .initial-load-spinner';
    const MAX_ADV_APP_LOAD_WAIT_MS = 20000;
    const advAppLoadingFirstSeenAt = root.__PARAMEXT_ADV_APP_LOADING_SEEN || (root.__PARAMEXT_ADV_APP_LOADING_SEEN = new WeakMap());
    const CONTEXT_STRIP_SELECTOR = [
        'script', 'style', 'noscript', 'template', 'link', 'meta', 'button',
        'input', 'textarea', 'select', 'option',
        '.capa_inputtype', '.wrapper-problem-response',
        '.solution', '.solution-span', 'p.answer', '.answer', '[id^="answer_"]',
        '.status', '.status-icon', '.indicator-container', '.sr', '.sr-only',
        '.error_message', '.message', '.feedback', '.notification', '.action', '.problem-progress',
        '[hidden]', '[aria-hidden="true"]',
        '[data-moodush-extension]', '[data-moodush-openedu-debug]',
        '.moodush-openedu-debug-label', '.moodush-openedu-inline-menu', '.moodush-openedu-inline-popover', '.moodush-openedu-wand-toggle', '.moodush-openedu-stick',
        '.MathJax_Preview', '.MJX_Assistive_MathML', 'mjx-assistive-mml'
    ].join(',');

    function isNodeVisiblyDisplayed(node, stopAt) {
        let current = node;
        while (current && current.nodeType === 1) {
            if (current.hidden || current.hasAttribute?.('hidden') || current.getAttribute?.('aria-hidden') === 'true') {
                return false;
            }
            const cl = current.classList;
            if (cl && (cl.contains('is-hidden') || cl.contains('hidden') || cl.contains('d-none') || cl.contains('u-hidden'))) {
                return false;
            }
            const inlineStyle = current.style;
            if (inlineStyle && (inlineStyle.display === 'none' || inlineStyle.visibility === 'hidden' || inlineStyle.visibility === 'collapse' || inlineStyle.opacity === '0')) {
                return false;
            }
            const styleAttr = String(current.getAttribute?.('style') || '');
            if (styleAttr && /\b(?:display\s*:\s*none|visibility\s*:\s*(?:hidden|collapse)|opacity\s*:\s*0(?:\.0+)?(?:\s*;|\s*$))/i.test(styleAttr)) {
                return false;
            }
            try {
                const cs = current.ownerDocument?.defaultView?.getComputedStyle?.(current);
                if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse' || cs.opacity === '0')) {
                    return false;
                }
            } catch (_) {}
            if (current === stopAt) {
                break;
            }
            current = current.parentElement;
        }
        return true;
    }

    function hasVisibleLoadingSpinner(scope) {
        if (!scope || typeof scope.querySelectorAll !== 'function') {
            return false;
        }
        return Array.from(scope.querySelectorAll(LOADING_SPINNER_SELECTOR)).some((spinner) => isNodeVisiblyDisplayed(spinner, scope));
    }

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

    function hasMatchingTableStaticNonCardText(cell) {
        const clone = cell.cloneNode(true);
        if (!clone || typeof clone.querySelectorAll !== 'function') {
            return false;
        }
        clone.querySelectorAll('.answer[id], [data-problem-type="answer"][id]').forEach((n) => n.remove());
        return collapseWhitespace(clone.textContent || '') !== '';
    }

    function isMatchingTableVueHeaderCell(cell) {
        if (!cell || cell.nodeType !== 1) {
            return false;
        }
        if (String(cell.tagName || '').toUpperCase() === 'TH') {
            return true;
        }
        const cl = cell.classList;
        if (cl && (cl.contains('conf-header') || cl.contains('conf-text') || cl.contains('bg-grey-1'))) {
            return true;
        }
        return Boolean(cell.querySelector?.('.answer:not([id])'));
    }

    function isMatchingTableVueDropCell(cell) {
        if (!cell || cell.nodeType !== 1 || String(cell.tagName || '').toUpperCase() !== 'TD') {
            return false;
        }
        const cl = cell.classList;
        if (cl && (cl.contains('conf-header') || cl.contains('conf-text'))) {
            return false;
        }
        if (
            (cl && (cl.contains('conf-answers-place') || cl.contains('conf-inputable') || cl.contains('input-place')))
            || cell.getAttribute?.('data-problem-type') === 'answers'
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
        const rowCells = row && String(row.tagName || '').toUpperCase() === 'TR'
            ? Array.from(row.cells || [])
            : [];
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

    function isAdvAppMountedElement(app) {
        const dataType = String(app.getAttribute('data-type') || '').trim();
        if (dataType === 'MatchingTableVueApp') {
            const hasDropCell = Array.from(app.querySelectorAll('table.matching-table td')).some(isMatchingTableVueDropCell);
            const hasMountedTable = Boolean(
                hasDropCell
                && app.querySelector('.answers .answer[id], td .answer[id], [data-problem-type="answer"][id]')
            );
            if (hasMountedTable) {
                return true;
            }
            if (hasVisibleLoadingSpinner(app)) {
                return false;
            }
            const initialData = parseDataLiteral(app.getAttribute('data-initial-data') || '');
            return Boolean(initialData && typeof initialData === 'object' && Array.isArray(initialData.table) && Array.isArray(initialData.answers));
        }
        if (dataType === 'VideoErrorsApp') {
            return Boolean(app.querySelector('.video-error, .video-errors-find-block, .add-error-button, .error-time-input'));
        }
        return Boolean(app.querySelector('table.matching-table, table.drag-table, table.conf-table, .dragAnswer, input:not([type="hidden"]), select, textarea, canvas, [draggable="true"]'));
    }

    function isUnmountedKnownAdvAppWithSpinner(app) {
        if (!app || typeof app.matches !== 'function' || !app.matches('.adv-app')) {
            return false;
        }
        if (isAdvAppMountedElement(app)) {
            return false;
        }
        return hasVisibleLoadingSpinner(app);
    }

    function hasUnmountedKnownAdvAppSpinner(node) {
        if (!node || typeof node.querySelectorAll !== 'function') {
            return false;
        }
        if (typeof node.matches === 'function' && node.matches('.adv-app')) {
            return isUnmountedKnownAdvAppWithSpinner(node);
        }
        if (Array.from(node.querySelectorAll('.adv-app')).some(isUnmountedKnownAdvAppWithSpinner)) {
            return true;
        }
        if (typeof node.closest === 'function') {
            const ownApp = node.closest('.adv-app');
            if (ownApp && isUnmountedKnownAdvAppWithSpinner(ownApp)) {
                return true;
            }
            const isBackingTextOnly = (
                node.matches?.('input[type="text"], textarea, .capa_inputtype, .wrapper-problem-response')
                && !node.querySelector?.('input[type="radio"], input[type="checkbox"], select')
            );
            if (isBackingTextOnly) {
                const boundary = node.closest('.problem') || node.closest('[data-problem-id], .problems-wrapper, .xblock-student_view-problem');
                if (boundary && boundary !== node && Array.from(boundary.querySelectorAll('.adv-app')).some(isUnmountedKnownAdvAppWithSpinner)) {
                    return true;
                }
            }
        }
        return false;
    }

    function isLoadingAdvAppElement(app, now = Date.now()) {
        if (!app || typeof app.matches !== 'function' || !app.matches('.adv-app')) {
            return false;
        }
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
        if (!node || typeof node.querySelectorAll !== 'function') {
            return false;
        }
        if (typeof node.matches === 'function' && node.matches('.adv-app')) {
            return isLoadingAdvAppElement(node, now);
        }
        if (Array.from(node.querySelectorAll('.adv-app')).some((app) => isLoadingAdvAppElement(app, now))) {
            return true;
        }
        if (typeof node.closest === 'function') {
            const ownApp = node.closest('.adv-app');
            if (ownApp && isLoadingAdvAppElement(ownApp, now)) {
                return true;
            }
            const isBackingTextOnly = (
                node.matches?.('input[type="text"], textarea, .capa_inputtype, .wrapper-problem-response')
                && !node.querySelector?.('input[type="radio"], input[type="checkbox"], select')
            );
            if (isBackingTextOnly) {
                const boundary = node.closest('.problem') || node.closest('[data-problem-id], .problems-wrapper, .xblock-student_view-problem');
                if (boundary && boundary !== node && Array.from(boundary.querySelectorAll('.adv-app')).some((app) => isLoadingAdvAppElement(app, now))) {
                    return true;
                }
            }
        }
        return false;
    }

    function cleanContextNodeText(node) {
        if (!node) {
            return '';
        }
        if (node.nodeType === 1 && typeof node.matches === 'function' && node.matches(CONTEXT_STRIP_SELECTOR)) {
            return '';
        }
        const clone = node.cloneNode(true);
        replaceMathNodesInClone(clone);
        clone.querySelectorAll?.(CONTEXT_STRIP_SELECTOR).forEach((item) => item.remove());
        return cleanPromptText(collapseWhitespace(clone.textContent || ''));
    }

    function isPhilosophyTestInputBlock(root) {
        return Boolean(root?.closest?.('[id^="philosophy_test_input_"]'))
            || Boolean(root?.querySelector?.('[id^="philosophy_test_input_"]'));
    }

    function isRsvStageProblem(node) {
        const container = node?.closest?.('.rsv1-problem, .rsw-problem, .rsv1-root, .rsw-root')
            || (node?.matches?.('.rsv1-problem, .rsw-problem, .rsv1-root, .rsw-root') ? node : null);
        if (!container) {
            return false;
        }
        return Boolean(container.querySelector('.rsv1-stage .rsv1-field, .rsw-stage .rsw-field'));
    }

    function isRsvStorageBlock(block) {
        if (!block || typeof block.closest !== 'function') {
            return false;
        }
        const storage = block.closest('.rsv1-storage, .rsw-storage');
        return Boolean(storage && isRsvStageProblem(storage));
    }

    function extractRsvFieldLabel(field) {
        if (!field || typeof field.querySelector !== 'function') {
            return '';
        }
        const select = field.querySelector('select');
        const ariaLabel = cleanPromptText(String(select?.getAttribute?.('aria-label') || '').replace(/[:：]+$/, ''));
        if (ariaLabel && !SYSTEM_TEXT_RE.test(ariaLabel)) {
            return ariaLabel;
        }
        const label = field.querySelector('.rsv1-label, .rsw-label');
        if (label) {
            const clone = label.cloneNode(true);
            clone.querySelectorAll?.('select, option, input, textarea').forEach((el) => el.remove());
            const text = cleanPromptText(textOf(clone).replace(/[:：]+$/, ''));
            if (text && !SYSTEM_TEXT_RE.test(text)) {
                return text;
            }
        }
        const legend = field.querySelector('legend');
        if (legend) {
            const text = cleanPromptText(textOf(legend).replace(/[:：]+$/, ''));
            if (text && !SYSTEM_TEXT_RE.test(text)) {
                return text;
            }
        }
        return '';
    }

    function buildRsvStageQuestions(doc, options) {
        const result = [];
        const stages = Array.from(doc.querySelectorAll('.rsv1-stage, .rsw-stage'));
        const seenFingerprints = new Set();

        stages.forEach((stage, stageIdx) => {
            const fields = Array.from(stage.querySelectorAll('.rsv1-field, .rsw-field'));
            if (!fields.length) {
                return;
            }
            const stageHeading = cleanPromptText(textOf(stage.querySelector('h3, h2, h4')));
            const problemRoot = stage.closest?.('.rsv1-problem, .rsw-problem, [data-problem-id]') || stage;
            const problemId = problemRoot.getAttribute?.('data-problem-id') || problemRoot.id || '';
            const sourceFrame = options?.sourceUrl || doc.__PARAMEXT_SOURCE_PATH || '';

            fields.forEach((field, fieldIdx) => {
                const select = field.querySelector('select');
                const checkboxes = Array.from(field.querySelectorAll('input[type="checkbox"]')).filter((el) => !el.disabled);
                const fieldLabel = extractRsvFieldLabel(field);
                const promptParts = [];
                if (stageHeading && !SYSTEM_TEXT_RE.test(stageHeading)) {
                    promptParts.push(stageHeading);
                }
                if (fieldLabel && !promptParts.some((p) => p.toLowerCase().includes(fieldLabel.toLowerCase()))) {
                    promptParts.push(fieldLabel);
                }
                const rawPrompt = collapseWhitespace(promptParts.join(' — ')) || ('Поле ' + String(fieldIdx + 1));

                let answers = [];
                let questionType = 'unknown';

                if (select && !select.disabled) {
                    questionType = 'select';
                    answers = Array.from(select.options || [])
                        .filter((opt) => opt && !isSelectPlaceholderOption(opt))
                        .map((opt, optIdx) => {
                            const answerText = sanitizeAnswer(textOf(opt) || opt.label || opt.value || '');
                            return {
                                answerKey: (select.name || select.id || ('rsv_select_' + stageIdx + '_' + fieldIdx)) + ':' + String(opt.value || optIdx),
                                answerText,
                                inputType: 'select',
                                selected: Boolean(opt.selected),
                                correct: false,
                                incorrect: false,
                                answerFingerprint: hashText(answerText || String(optIdx))
                            };
                        })
                        .filter((item) => item.answerText);
                } else if (checkboxes.length > 0) {
                    questionType = 'multiple_choice';
                    answers = checkboxes.map((input, cbIdx) => {
                        const answerText = deriveAnswerText(input, field);
                        const answerKey = input.name || input.id || ('rsv_cb_' + stageIdx + '_' + fieldIdx + '_' + cbIdx);
                        return {
                            answerKey,
                            answerText,
                            inputType: 'checkbox',
                            selected: Boolean(input.checked),
                            correct: /\b(correct|choicegroup_correct)\b/i.test(input.className || ''),
                            incorrect: /\b(incorrect|choicegroup_incorrect)\b/i.test(input.className || ''),
                            answerFingerprint: hashText(answerText || answerKey)
                        };
                    }).filter((item) => item.answerText);
                }

                if (!answers.length) {
                    return;
                }

                const visibleAnswers = answers.map((a) => a.answerText);
                const prompt = sanitizePrompt(rawPrompt, visibleAnswers);
                const questionFingerprint = fingerprintQuestion(prompt, visibleAnswers);
                if (!prompt || seenFingerprints.has(questionFingerprint)) {
                    return;
                }
                seenFingerprints.add(questionFingerprint);

                const question = {
                    questionKey: 'qv2_' + questionFingerprint,
                    prompt,
                    questionType,
                    questionFingerprint,
                    parserSource: 'openedu_parser_rsv_stage',
                    parseConfidence: 0,
                    rawType: field.className || 'rsv_field',
                    problemId,
                    answers,
                    sourceFrame,
                    root: field
                };
                question.parseConfidence = confidenceFor(question);
                result.push(question);
            });
        });

        return result;
    }

    function buildPhilosophyTestQuestions(doc, options) {
        const result = [];
        const roots = Array.from(doc.querySelectorAll('[data-problem-id], .problems-wrapper, .xblock-student_view-problem, body'));
        const seenFingerprints = new Set();

        roots.forEach((root) => {
            const config = getPhilosophyTestConfig(root);
            if (!config) {
                return;
            }

            const selectedByQuestion = getPhilosophyTestSelectedAnswers(root, config);
            const sourceFrame = options?.sourceUrl || doc.__PARAMEXT_SOURCE_PATH || '';
            const problemId = root.getAttribute('data-problem-id') || root.id || '';

            Object.keys(config.questions).sort(naturalQuestionIdCompare).forEach((questionId) => {
                const sourceQuestion = config.questions[questionId];
                const prompt = sanitizePrompt(sourceQuestion?.text || questionId, []);
                const answers = (Array.isArray(sourceQuestion?.answers) ? sourceQuestion.answers : [])
                    .map((answer, answerIndex) => {
                        const letter = collapseWhitespace(answer?.let || answer?.letter || answer?.value || '');
                        const answerText = sanitizeAnswer(answer?.text || letter || ('answer_' + String(answerIndex + 1)));
                        return {
                            answerKey: 'philosophy:' + questionId + ':' + (letter || String(answerIndex + 1)),
                            answerText,
                            inputType: config.inputType,
                            selected: Boolean(selectedByQuestion[questionId]?.has(letter)),
                            correct: false,
                            incorrect: false,
                            answerFingerprint: hashText(answerText || letter || String(answerIndex + 1))
                        };
                    })
                    .filter((answer) => answer.answerText);
                const answerTexts = answers.map((answer) => answer.answerText);
                const questionFingerprint = fingerprintQuestion(prompt, answerTexts);
                if (!prompt || answers.length === 0 || seenFingerprints.has(questionFingerprint)) {
                    return;
                }
                seenFingerprints.add(questionFingerprint);

                const question = {
                    questionKey: 'qv2_' + questionFingerprint,
                    prompt,
                    questionType: config.inputType === 'radio' ? 'single_choice' : 'multiple_choice',
                    questionFingerprint,
                    parserSource: 'openedu_parser_philosophy_test',
                    parseConfidence: 0,
                    rawType: 'philosophy_test',
                    problemId,
                    answers,
                    sourceFrame
                };
                question.parseConfidence = confidenceFor(question);
                result.push(question);
            });
        });

        return result;
    }

    function parseEmbeddedDocuments(doc) {
        const embedded = [];
        doc.querySelectorAll('[data-content]').forEach((node) => {
            const raw = node.getAttribute('data-content') || '';
            const decoded = decodeHtml(raw);
            if (!decoded.includes('<input') && !decoded.includes('<textarea') && !decoded.includes('wrapper-problem-response')) {
                return;
            }
            const child = doc.implementation.createHTMLDocument('openedu-frame');
            child.body.innerHTML = decoded;
            child.__PARAMEXT_SOURCE_PATH = node.getAttribute('data-usage-id') || node.getAttribute('data-id') || doc.__PARAMEXT_SOURCE_PATH || '';
            child.__PARAMEXT_RAW_CONTENT = raw;
            embedded.push(child);
        });
        return embedded;
    }

    function runtimeNodes(node, name) {
        return (root.ParamExtOpeneduRules?.get().selectors[name] || []).flatMap(selector => { try { return Array.from(node.querySelectorAll(selector)); } catch (_) { return []; } });
    }
    function getQuestionBlocks(doc) {
        const wrappers = Array.from(doc.querySelectorAll('.wrapper-problem-response'));
        const multiengine = Array.from(doc.querySelectorAll('.xblock-student_view-multiengine .problem'))
            .filter((node) => node.querySelector('textarea.answer, textarea[name="answer"]'));
        if (wrappers.length || multiengine.length) {
            return [...new Set([...runtimeNodes(doc, 'extraQuestionRoots'), ...runtimeNodes(doc, 'extraTableRootSelectors'), ...wrappers, ...multiengine])];
        }
        return [...new Set([...runtimeNodes(doc, 'extraQuestionRoots'), ...runtimeNodes(doc, 'extraTableRootSelectors'), ...doc.querySelectorAll(QUESTION_SELECTOR)])];
    }

    function nearbyPrompt(block) {
        const chunks = [];
        let current = block.previousElementSibling;
        for (let i = 0; current && i < 5; i += 1, current = current.previousElementSibling) {
            if (current.matches?.('.wrapper-problem-response, ' + INPUT_SELECTOR) || current.querySelector?.('.wrapper-problem-response, ' + INPUT_SELECTOR)) {
                break;
            }
            if (current.matches?.(CONTEXT_STRIP_SELECTOR)) {
                continue;
            }
            const text = cleanContextNodeText(current);
            if (text && !SYSTEM_TEXT_RE.test(text)) {
                chunks.unshift(text);
            }
        }
        const header = block.closest('.xblock-student_view-problem, .xblock-student_view-multiengine')?.querySelector('.problem-header, h2, h3');
        const headerText = cleanPromptText(textOf(header));
        return collapseWhitespace([headerText, ...chunks].filter(Boolean).join(' '));
    }

    function extractTrailingText(block) {
        if (!block || typeof block.querySelectorAll !== 'function' || block.closest?.('.inline-input-task')) {
            return '';
        }
        const parts = [];
        block.querySelectorAll('.trailing_text').forEach((node) => {
            if (node.hidden || node.classList?.contains('is-hidden') || node.getAttribute?.('aria-hidden') === 'true') {
                return;
            }
            const text = cleanPromptText(textOf(node));
            if (text && !SYSTEM_TEXT_RE.test(text)) {
                parts.push(text);
            }
        });
        return collapseWhitespace(parts.join(' '));
    }

    function extractBoundedTextContext(block) {
        if (!block || typeof block.closest !== 'function' || block.closest('.inline-input-task')) {
            return { localText: '', trailingText: '', stemText: '', marker: '' };
        }
        const trailingText = extractTrailingText(block);
        const problemScope = block.closest('.problem') || block.closest('[data-problem-id], .problems-wrapper, .xblock-student_view-problem');

        const localBefore = [];
        let cursor = block;
        while (cursor && cursor !== problemScope && cursor.parentNode) {
            const parent = cursor.parentElement;
            if (!parent) break;
            let sibling = cursor.previousSibling;
            let steps = 0;
            while (sibling && steps < 8) {
                steps += 1;
                if (sibling.nodeType === 3) {
                    const txt = cleanPromptText(sibling.textContent || '');
                    if (txt && !SYSTEM_TEXT_RE.test(txt)) {
                        localBefore.unshift(txt);
                    }
                } else if (sibling.nodeType === 1) {
                    if (sibling.matches?.('.wrapper-problem-response, ' + INPUT_SELECTOR) || sibling.querySelector?.('.wrapper-problem-response, ' + INPUT_SELECTOR)) {
                        break;
                    }
                    if (!sibling.matches?.(CONTEXT_STRIP_SELECTOR)) {
                        const txt = cleanContextNodeText(sibling);
                        if (txt && !SYSTEM_TEXT_RE.test(txt)) {
                            localBefore.unshift(txt);
                            if (sibling.matches?.('p, li, div, h1, h2, h3, h4, blockquote')) {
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
            if (!parent.matches?.('p, li, td, th, span, div') || parent === problemScope) {
                break;
            }
            cursor = parent;
        }

        if (localBefore.length === 0) {
            const innerControl = block.querySelector?.('input[type="text"], textarea, select');
            const cell = block.closest('td, th') || innerControl?.closest?.('td, th');
            if (cell) {
                let prevCell = cell.previousElementSibling;
                while (prevCell) {
                    const cellTxt = cleanContextNodeText(prevCell);
                    if (cellTxt && !SYSTEM_TEXT_RE.test(cellTxt)) {
                        localBefore.unshift(cellTxt);
                        break;
                    }
                    prevCell = prevCell.previousElementSibling;
                }
            }
        }
        if (localBefore.length === 0 && problemScope) {
            const innerControl = block.querySelector?.('input[type="text"], textarea, select');
            const controlId = String(innerControl?.getAttribute?.('id') || '').trim();
            if (controlId) {
                const explicitLabel = problemScope.querySelector?.('label[for="' + cssEscape(controlId) + '"]');
                if (explicitLabel && !block.contains(explicitLabel)) {
                    const lblTxt = cleanContextNodeText(explicitLabel);
                    if (lblTxt && !SYSTEM_TEXT_RE.test(lblTxt)) {
                        localBefore.push(lblTxt);
                    }
                }
            }
        }

        const localText = collapseWhitespace([...localBefore, trailingText].filter(Boolean).join(' '));

        let stemText = '';
        if (problemScope) {
            const firstResponse = problemScope.querySelector('.wrapper-problem-response, ' + INPUT_SELECTOR);
            const candidates = Array.from(problemScope.querySelectorAll('p, blockquote, .problem-group-label, legend, .problem-header, h2, h3, h4'));
            for (const candidate of candidates) {
                if (candidate.closest?.('.wrapper-problem-response, .capa_inputtype, .action, .notification, .solution-span, .answer, p.answer')) {
                    continue;
                }
                if (firstResponse && typeof candidate.compareDocumentPosition === 'function' && (candidate.compareDocumentPosition(firstResponse) & 4) === 0) {
                    continue;
                }
                const txt = cleanPromptText(textOf(candidate));
                if (txt && txt.length >= 4 && !SYSTEM_TEXT_RE.test(txt) && !/^(?:выберите|впишите|введите|дополните|заполните)(?:\s+(?:ответ|пропуск|пропущенн\S*|слово|слова|значение))?[.!?:;]*$/i.test(txt)) {
                    stemText = txt;
                    break;
                }
            }
        }

        const ariaLabel = collapseWhitespace(block.getAttribute?.('aria-label') || '');
        const firstInput = block.querySelector?.('input[type="text"], textarea, select');
        const inputName = String(firstInput?.getAttribute?.('name') || firstInput?.getAttribute?.('id') || '').trim();
        const slotMatch = inputName.match(/_(\d+_\d+)$/);
        const marker = ariaLabel || (slotMatch ? ('Поле ' + slotMatch[1]) : '');

        return { localText, trailingText, stemText, marker };
    }

    function extractPrompt(block, answerTexts) {
        const directPrompt = [...runtimeNodes(block, 'extraPromptSelectors'), ...Array.from(block.querySelectorAll('.field-group-hd, legend, .problem-group-label, .problem-header, h2.problem-header, h3.problem-header'))]
            .map((node) => cleanPromptText(textOf(node)))
            .find((text) => text && !SYSTEM_TEXT_RE.test(text) && !/^выберите/i.test(text));
        if (directPrompt) {
            return sanitizePrompt(directPrompt, answerTexts);
        }

        const clone = block.cloneNode(true);
        replaceMathNodesInClone(clone);
        clone.querySelectorAll('input[type="text"], textarea, select').forEach((node) => {
            node.replaceWith((clone.ownerDocument || document).createTextNode(' ____ '));
        });
        clone.querySelectorAll([
            'script',
            'style',
            'button',
            '[data-moodush-extension]',
            '[data-moodush-openedu-debug]',
            '.moodush-openedu-debug-label',
            '.moodush-openedu-inline-menu',
            '.moodush-openedu-inline-popover',
            '.moodush-openedu-wand-toggle',
            '.moodush-openedu-stick',
            'input',
            'textarea',
            'select',
            'label',
            '.choicegroup',
            '.capa_inputtype',
            '.problem-progress',
            '.notification',
            '.notification-message',
            '.status',
            '.status-icon',
            '.submit-attempt-container'
        ].join(',')).forEach((node) => node.remove());
        let prompt = cleanPromptText(clone.textContent || '');
        if (!prompt || prompt.length < 8 || SYSTEM_TEXT_RE.test(prompt)) {
            prompt = nearbyPrompt(block);
        }
        return sanitizePrompt(prompt, answerTexts);
    }

    function confidenceFor(question) {
        if (!question.prompt || question.prompt.length < 8 || SYSTEM_TEXT_RE.test(question.prompt)) {
            return 0.25;
        }
        let score = 0;
        score += 0.45;
        if (question.answers.length > 0 || question.questionType === 'text_input') {
            score += 0.35;
        }
        if (question.problemId || question.questionFingerprint) {
            score += 0.15;
        }
        if (question.questionType !== 'unknown') {
            score += 0.05;
        }
        return Math.min(1, Number(score.toFixed(2)));
    }

    function parseDocument(doc, options) {
        const roots = getQuestionBlocks(doc);
        const seen = new Set();
        const questions = buildDragQuestions(doc, options);
        buildPhilosophyTestQuestions(doc, options).forEach((question) => {
            questions.push(question);
        });
        buildRsvStageQuestions(doc, options).forEach((question) => {
            questions.push(question);
        });
        questions.forEach((question) => {
            seen.add(question.questionFingerprint || question.questionKey);
        });

        roots.forEach((block, index) => {
            if (isLoadingAdvApp(block) || hasUnmountedKnownAdvAppSpinner(block)) {
                return;
            }
            if (block.querySelector('table.drag-table, table.answerPlaceStudent') && block.querySelector('.dragAnswer[id]')) {
                return;
            }
            if (block.closest?.('.adv-app[data-type="VideoErrorsApp"]')) {
                return;
            }
            if (isPhilosophyTestInputBlock(block) || isRsvStorageBlock(block) || block.closest?.('.rsv1-stage, .rsw-stage') || block.matches?.('.rsv1-problem, .rsw-problem')) {
                return;
            }
            const inputs = Array.from(block.querySelectorAll(INPUT_SELECTOR))
                .filter((input) => !input.disabled && input.type !== 'hidden' && !input.closest?.('.adv-app[data-type="VideoErrorsApp"]'));
            const hiddenTextInputs = Array.from(block.querySelectorAll('textarea.answer[hidden], textarea[name="answer"][hidden]'));
            const effectiveInputs = inputs.length ? inputs : hiddenTextInputs;
            if (effectiveInputs.length === 0) {
                return;
            }

            const answers = effectiveInputs.map((input, answerIndex) => {
                const answerText = deriveAnswerText(input, block);
                const answerKey = input.name || input.id || ('answer_' + answerIndex);
                return {
                    answerKey,
                    answerText,
                    inputType: input.type || input.tagName.toLowerCase(),
                    selected: isInputSelected(input),
                    correct: /\b(correct|choicegroup_correct)\b/i.test(input.className || ''),
                    incorrect: /\b(incorrect|choicegroup_incorrect)\b/i.test(input.className || ''),
                    answerFingerprint: hashText(answerText || answerKey)
                };
            });
            const visibleAnswers = answers.map((item) => item.answerText).filter(Boolean);
            const questionType = getQuestionType(effectiveInputs);
            let prompt = extractPrompt(block, visibleAnswers);
            if (questionType === 'text_input' && !block.closest?.('.inline-input-task')) {
                const problemScope = block.closest?.('.problem') || block.closest?.('[data-problem-id], .problems-wrapper');
                const siblingTextBlanks = problemScope
                    ? Array.from(problemScope.querySelectorAll('.wrapper-problem-response')).filter((el) => el.querySelector('input[type="text"], textarea') && !el.querySelector('input[type="radio"], input[type="checkbox"], select')).length
                    : 1;
                if (siblingTextBlanks >= 2 || !prompt || prompt.length < 4) {
                    const ctx = extractBoundedTextContext(block);
                    const parts = [];
                    const cleanPart = (val) => collapseWhitespace(String(val || '').replace(/^[\s—–\-:]+/, ''));
                    const pushPart = (val) => {
                        const cleaned = cleanPart(val);
                        if (!cleaned) return;
                        const lower = cleaned.toLowerCase();
                        if (parts.some((p) => p.toLowerCase().includes(lower))) return;
                        if (parts.length === 1 && lower.includes(parts[0].toLowerCase())) {
                            parts[0] = cleaned;
                            return;
                        }
                        parts.push(cleaned);
                    };
                    if (ctx.stemText) {
                        pushPart(ctx.stemText);
                    } else if (prompt && prompt.length >= 4) {
                        pushPart(prompt);
                    }
                    if (ctx.localText) {
                        pushPart(ctx.localText);
                    } else if (siblingTextBlanks >= 2 && ctx.marker && parts.length > 0 && !parts[0].toLowerCase().includes(ctx.marker.toLowerCase())) {
                        parts.push('[' + ctx.marker + ']');
                    }
                    const combined = collapseWhitespace(parts.join(' — '));
                    if (combined) {
                        prompt = sanitizePrompt(combined, visibleAnswers);
                    }
                }
            } else if (questionType === 'select' && (!prompt || prompt.length < 4) && !block.closest?.('.inline-input-task')) {
                const ctx = extractBoundedTextContext(block);
                const parts = [];
                const cleanPart = (val) => collapseWhitespace(String(val || '').replace(/^[\s—–\-:]+/, ''));
                const pushPart = (val) => {
                    const cleaned = cleanPart(val);
                    if (!cleaned) return;
                    const lower = cleaned.toLowerCase();
                    if (parts.some((p) => p.toLowerCase().includes(lower))) return;
                    if (parts.length === 1 && lower.includes(parts[0].toLowerCase())) {
                        parts[0] = cleaned;
                        return;
                    }
                    parts.push(cleaned);
                };
                if (ctx.stemText) {
                    pushPart(ctx.stemText);
                }
                if (ctx.localText) {
                    pushPart(ctx.localText);
                }
                const combined = collapseWhitespace(parts.join(' — '));
                if (combined) {
                    prompt = sanitizePrompt(combined, visibleAnswers);
                }
            }
            const problemId = block.getAttribute('data-problem-id') || block.id || '';
            const questionFingerprint = fingerprintQuestion(prompt, questionType === 'text_input' ? [] : visibleAnswers);
            const key = questionFingerprint || hashText(problemId + '|' + index);
            if (seen.has(key)) {
                return;
            }
            seen.add(key);

            const question = {
                questionKey: 'qv2_' + key,
                prompt,
                questionType,
                questionFingerprint,
                parserSource: 'openedu_parser_dom',
                parseConfidence: 0,
                rawType: block.className || block.tagName.toLowerCase(),
                problemId,
                answers,
                sourceFrame: options?.sourceUrl || doc.__PARAMEXT_SOURCE_PATH || ''
            };
            question.parseConfidence = confidenceFor(question);
            questions.push(question);
        });

        return questions;
    }

    function parseDocumentTree(doc, options) {
        const allQuestions = [];
        const seen = new Set();
        [doc, ...parseEmbeddedDocuments(doc)].forEach((sourceDoc) => {
            parseDocument(sourceDoc, options).forEach((question) => {
                const key = question.questionFingerprint || question.questionKey;
                if (seen.has(key)) {
                    return;
                }
                seen.add(key);
                allQuestions.push(question);
            });
        });
        return allQuestions;
    }

    root.ParamExtOpeneduParser = {
        VERSION,
        parseHtml,
        parseDocument,
        parseDocumentTree,
        confidenceFor,
        fingerprintQuestion,
        isLoadingAdvApp,
        hasUnmountedKnownAdvAppSpinner
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = root.ParamExtOpeneduParser;
    }
})(typeof globalThis !== 'undefined' ? globalThis : window);
