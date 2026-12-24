(function (root) {
    let fingerprintPunctRe = null;
    try {
        fingerprintPunctRe = new RegExp('[^\\p{L}\\p{N}_\\s]', 'gu');
    } catch (_) {
        fingerprintPunctRe = /[^\w\s]/g;
    }

    const FNV64_OFFSET_A = 0xcbf29ce484222325n;
    const FNV64_OFFSET_B = 0x84222325cbf29ce4n;
    const FNV64_PRIME = 0x100000001b3n;

    function collapseWhitespace(value) {
        return String(value || '').replace(/\s+/g, ' ').trim();
    }

    const TEX_COMMANDS = {
        Alpha: 'Α',
        Beta: 'Β',
        Gamma: 'Γ',
        Delta: 'Δ',
        Epsilon: 'Ε',
        Zeta: 'Ζ',
        Eta: 'Η',
        Theta: 'Θ',
        Iota: 'Ι',
        Kappa: 'Κ',
        Lambda: 'Λ',
        Mu: 'Μ',
        Nu: 'Ν',
        Xi: 'Ξ',
        Omicron: 'Ο',
        Pi: 'Π',
        Rho: 'Ρ',
        Sigma: 'Σ',
        Tau: 'Τ',
        Upsilon: 'Υ',
        Phi: 'Φ',
        Chi: 'Χ',
        Psi: 'Ψ',
        Omega: 'Ω',
        alpha: 'α',
        beta: 'β',
        gamma: 'γ',
        delta: 'δ',
        epsilon: 'ε',
        varepsilon: 'ε',
        zeta: 'ζ',
        eta: 'η',
        theta: 'θ',
        vartheta: 'θ',
        iota: 'ι',
        kappa: 'κ',
        lambda: 'λ',
        mu: 'μ',
        nu: 'ν',
        xi: 'ξ',
        omicron: 'ο',
        pi: 'π',
        rho: 'ρ',
        sigma: 'σ',
        tau: 'τ',
        upsilon: 'υ',
        phi: 'φ',
        varphi: 'φ',
        chi: 'χ',
        psi: 'ψ',
        omega: 'ω',
        times: '×',
        cdot: '·',
        le: '≤',
        leq: '≤',
        ge: '≥',
        geq: '≥',
        neq: '≠',
        ne: '≠',
        pm: '±',
        infty: '∞'
    };

    function stripTexDelimiters(value) {
        let text = String(value || '');
        for (let i = 0; i < 3; i += 1) {
            const next = text
                .replace(/\\\(([\s\S]*?)\\\)/g, '$1')
                .replace(/\\\[([\s\S]*?)\\\]/g, '$1')
                .replace(/\$\$([\s\S]*?)\$\$/g, '$1')
                .replace(/(^|[^\w$])\$([^$\n]+)\$/g, '$1$2');
            if (next === text) {
                break;
            }
            text = next;
        }
        return text;
    }

    function isJsonStructuredText(value) {
        const trimmed = String(value || '').trim();
        if (!trimmed) {
            return false;
        }
        const isBraced = trimmed.startsWith('{') && trimmed.endsWith('}');
        const isBracketed = trimmed.startsWith('[') && trimmed.endsWith(']');
        if (!isBraced && !isBracketed) {
            return false;
        }
        try {
            const parsed = JSON.parse(trimmed);
            return parsed !== null && typeof parsed === 'object';
        } catch (_) {
            return false;
        }
    }

    function unwrapTexCommandArguments(value, allowLeadingBrace) {
        let text = String(value || '');
        const trimmed = text.trim();
        if (!trimmed) {
            return text;
        }
        if (isJsonStructuredText(trimmed)) {
            return text;
        }
        if (!allowLeadingBrace && !/[\\$^_]/.test(text)) {
            return text;
        }
        for (let i = 0; i < 4; i += 1) {
            const next = text
                .replace(/\\(?:text|mathrm|mathbf|mathit|mathsf|textrm)\s*\{([^{}]*)\}/g, '$1')
                .replace(/\{([^{}]*)\}/g, '$1');
            if (next === text) {
                break;
            }
            text = next;
        }
        return text;
    }

    function normalizeTexMathText(value) {
        const raw = String(value || '');
        const trimmed = raw.trim();
        if (!trimmed) {
            return '';
        }
        if (isJsonStructuredText(trimmed)) {
            return collapseWhitespace(raw);
        }
        const hadTexMarkers = /[\\$^_]/.test(raw);
        let text = stripTexDelimiters(raw);
        text = unwrapTexCommandArguments(text, hadTexMarkers);
        if (hadTexMarkers) {
            text = text
                .replace(/\\[,;:! ]/g, ' ')
                .replace(/\\([A-Za-z]+)\b/g, (match, command) => TEX_COMMANDS[command] || command)
                .replace(/\\([{}()[\],.;:+\-*/=])/g, '$1');
        }
        text = text
            .replace(/\s+([)\],.;:])/g, '$1')
            .replace(/([([])\s+/g, '$1');
        return collapseWhitespace(text);
    }

    const MATH_WRAPPER_SELECTOR = '.MathJax_SVG, .MathJax_SVG_Display, .MathJax, .MathJax_Display, .MathJax_CHTML, .MathJax_Preview, .MJX_Assistive_MathML';
    const MATH_CONTAINER_SELECTOR = 'mjx-container, .katex, .MathJax_SVG_Display, .MathJax_Display, .MathJax_SVG, .MathJax, .MathJax_CHTML';

    function isMathJaxSvgNode(node) {
        if (!node || typeof node.tagName !== 'string' || node.tagName.toLowerCase() !== 'svg') {
            return false;
        }
        if (node.classList && node.classList.contains('mjx-svg-math')) {
            return true;
        }
        return Boolean(typeof node.closest === 'function' && node.closest(MATH_CONTAINER_SELECTOR));
    }

    function extractMathFormulaFromWrapper(wrapper) {
        if (!wrapper || typeof wrapper.querySelector !== 'function') {
            return '';
        }
        const annotation = wrapper.querySelector('annotation[encoding="application/x-tex"]');
        if (annotation && collapseWhitespace(annotation.textContent || '')) {
            return normalizeTexMathText('\\(' + collapseWhitespace(annotation.textContent || '') + '\\)');
        }
        const assistive = wrapper.querySelector('.MJX_Assistive_MathML, mjx-assistive-mml, .katex-mathml');
        if (assistive) {
            const innerAnnotation = assistive.querySelector('annotation[encoding="application/x-tex"]');
            if (innerAnnotation && collapseWhitespace(innerAnnotation.textContent || '')) {
                return normalizeTexMathText('\\(' + collapseWhitespace(innerAnnotation.textContent || '') + '\\)');
            }
            const assistiveText = collapseWhitespace(assistive.textContent || '');
            if (assistiveText) {
                return assistiveText;
            }
        }
        const ariaHolder = wrapper.getAttribute('aria-label')
            ? wrapper
            : wrapper.querySelector('.MathJax_SVG[aria-label], [aria-label]');
        const ariaLabel = collapseWhitespace(ariaHolder?.getAttribute?.('aria-label') || '');
        if (ariaLabel) {
            return ariaLabel;
        }
        return '';
    }

    function hasExtractableMathText(svgNode) {
        if (!isMathJaxSvgNode(svgNode)) {
            return false;
        }
        const wrapper = typeof svgNode.closest === 'function'
            ? svgNode.closest(MATH_CONTAINER_SELECTOR)
            : null;
        if (!wrapper) {
            return Boolean(collapseWhitespace(svgNode.getAttribute?.('aria-label') || ''));
        }
        if (extractMathFormulaFromWrapper(wrapper)) {
            return true;
        }
        let sibling = wrapper.nextElementSibling;
        while (sibling && sibling.matches && sibling.matches('.MathJax_Preview, .MJX_Assistive_MathML')) {
            sibling = sibling.nextElementSibling;
        }
        if (sibling && sibling.tagName && sibling.tagName.toLowerCase() === 'script' && /^math\/tex\b/i.test(sibling.getAttribute('type') || '')) {
            return Boolean(normalizeTexMathText(sibling.textContent || ''));
        }
        return false;
    }

    function replaceMathNodesWithText(clone) {
        if (!clone || typeof clone.querySelectorAll !== 'function') {
            return;
        }
        const doc = clone.ownerDocument || (typeof document !== 'undefined' ? document : null);
        if (!doc || typeof doc.createTextNode !== 'function') {
            return;
        }

        const mathScripts = Array.from(clone.querySelectorAll('script')).filter((script) =>
            /^math\/tex\b/i.test(script.getAttribute('type') || '')
        );
        mathScripts.forEach((script) => {
            if (!script.parentNode) {
                return;
            }
            const rawTex = collapseWhitespace(script.textContent || '');
            const tex = rawTex ? normalizeTexMathText('\\(' + rawTex + '\\)') : '';
            let prev = script.previousElementSibling;
            while (prev && typeof prev.matches === 'function' && prev.matches(MATH_WRAPPER_SELECTOR)) {
                const toRemove = prev;
                prev = prev.previousElementSibling;
                toRemove.remove();
            }
            const scriptId = String(script.getAttribute('id') || '').trim();
            if (scriptId) {
                const frameId = scriptId + '-Frame';
                Array.from(clone.querySelectorAll('[id]')).forEach((el) => {
                    if (el.getAttribute('id') === frameId && el.parentNode) {
                        el.remove();
                    }
                });
            }
            if (tex) {
                script.replaceWith(doc.createTextNode(tex));
            } else {
                script.remove();
            }
        });

        Array.from(clone.querySelectorAll(MATH_CONTAINER_SELECTOR)).forEach((wrapper) => {
            if (!wrapper.parentNode) {
                return;
            }
            const formula = extractMathFormulaFromWrapper(wrapper);
            if (!formula) {
                return;
            }
            let prev = wrapper.previousElementSibling;
            while (prev && typeof prev.matches === 'function' && prev.matches('.MathJax_Preview')) {
                const toRemove = prev;
                prev = prev.previousElementSibling;
                toRemove.remove();
            }
            wrapper.replaceWith(doc.createTextNode(formula));
        });
    }

    function normalizeText(value) {
        return collapseWhitespace(value).toLowerCase();
    }

    function escapeRegExp(value) {
        return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }

    const QUESTION_UI_PHRASES = [
        'Вставить популярные ответы похожего вопроса',
        'Вставить популярный ответ похожего вопроса',
        'Вставить правильные ответы',
        'Вставить правильный ответ',
        'Вставить популярные ответы',
        'Вставить популярный ответ',
        'Вставить ответы похожего вопроса',
        'Вставить ответ похожего вопроса',
        'Нет точных ответов, только похожие данные.',
        'Нет статистики по этому вопросу.',
        'Для этого вопроса пока нет своей статистики.',
        'Точный ответ для этого вопроса не найден.',
        'Показаны данные похожего вопроса.',
        'Похожий вопрос',
        'Этот вопрос',
        'MooDuSh OpenEdu',
        'MooDuSh',
        'Набрано баллов',
        'Использовано попыток',
        'Вы использовали',
        'Разместите ответ здесь',
        'Пока нет ответов.',
        'Ответы'
    ].sort((a, b) => b.length - a.length);

    const QUESTION_UI_RE = /(\|\*\~?\??|\?+\s*(?=MooDuSh|Вставить)|похож\.)/gi;

    function containsQuestionUiArtifact(value) {
        const text = String(value || '');
        if (QUESTION_UI_RE.test(text)) {
            QUESTION_UI_RE.lastIndex = 0;
            return true;
        }
        QUESTION_UI_RE.lastIndex = 0;
        return QUESTION_UI_PHRASES.some((phrase) => text.toLowerCase().includes(phrase.toLowerCase()));
    }

    function stripQuestionUiPhrases(value) {
        let text = String(value || '').replace(/[\u200b-\u200f\ufeff]/g, ' ');
        text = text.replace(QUESTION_UI_RE, ' ');
        QUESTION_UI_RE.lastIndex = 0;

        QUESTION_UI_PHRASES.forEach((phrase) => {
            text = text.replace(new RegExp(escapeRegExp(phrase), 'gi'), ' ');
        });

        return text;
    }

    function stripAnswerTextArtifacts(text, answerTexts) {
        let result = String(text || '');
        const answers = Array.isArray(answerTexts) ? answerTexts : [];
        const normalizedAnswers = [];
        const seen = new Set();

        answers.forEach((answerText) => {
            const answer = collapseWhitespace(answerText);
            const answerNorm = normalizeText(answer);
            if (!answer || answerNorm.length < 4 || seen.has(answerNorm)) {
                return;
            }
            seen.add(answerNorm);
            normalizedAnswers.push(answer);
        });

        normalizedAnswers
            .sort((a, b) => b.length - a.length)
            .forEach((answer) => {
                result = result.replace(
                    new RegExp(escapeRegExp(answer) + '\\s*\\d*(?=\\s|$|\\D)', 'giu'),
                    ' '
                );
            });

        return result;
    }

    function sanitizeQuestionPrompt(value, answerTexts) {
        const raw = normalizeTexMathText(value);
        if (!raw) {
            return '';
        }

        const hadUiArtifact = containsQuestionUiArtifact(raw);
        let text = stripQuestionUiPhrases(raw);
        const runtime = root.ParamExtOpeneduRules?.get();
        for (const phrase of runtime?.uiNoisePhrases || []) if (phrase) text = text.split(phrase).join(' ');
        for (const pattern of runtime?.genericInstructionPatterns || []) { try { text = text.replace(new RegExp(pattern, 'gi'), ' '); } catch (_) {} }

        const answers = Array.isArray(answerTexts) ? answerTexts : [];
        const answerHits = answers.reduce((count, answerText) => {
            const answer = collapseWhitespace(answerText);
            return answer && answer.length >= 4 && text.includes(answer) ? count + 1 : count;
        }, 0);
        const shouldStripAnswers = hadUiArtifact || answerHits >= 2 || (answerHits >= 1 && raw.length > 240);
        if (shouldStripAnswers) {
            text = stripAnswerTextArtifacts(text, answers);
        }

        text = text
            .replace(/\b(верно|неверно|правильно|неправильно|correct|incorrect|true|false)\s*:\s*/ig, '')
            .replace(/\s*\b(верно|неверно|правильно|неправильно|correct|incorrect|true|false)\b\s*$/ig, '')
            .replace(/\s+([?.!,;:])/g, '$1');
        if (shouldStripAnswers || hadUiArtifact) {
            text = text.replace(/(^|\s)\d+(?=\s|$)/g, ' ');
        }

        const cleaned = collapseWhitespace(text);
        if (!cleaned) {
            return hadUiArtifact ? '' : raw;
        }
        return cleaned;
    }

    function sanitizeAnswerText(value) {
        return normalizeTexMathText(stripQuestionUiPhrases(value))
            .replace(/\s+([?.!,;:])/g, '$1');
    }

    function normalizeFingerprintText(value) {
        return collapseWhitespace(String(value || '').replace(fingerprintPunctRe, '')).toLowerCase();
    }

    function hashHex64(input, offset) {
        let hash = offset;
        const source = String(input || '');
        for (let i = 0; i < source.length; i += 1) {
            hash ^= BigInt(source.charCodeAt(i));
            hash = BigInt.asUintN(64, hash * FNV64_PRIME);
        }
        return hash.toString(16).padStart(16, '0');
    }

    function hashHex128(input) {
        const source = String(input || '');
        return hashHex64('a|' + source, FNV64_OFFSET_A) + hashHex64('b|' + source, FNV64_OFFSET_B);
    }

    function buildQuestionFingerprint(prompt, answerTexts) {
        const safeAnswerTexts = Array.isArray(answerTexts) ? answerTexts : [];
        const promptNorm = normalizeFingerprintText(sanitizeQuestionPrompt(prompt, safeAnswerTexts));
        const normalizedAnswers = [];
        const seen = new Set();

        safeAnswerTexts.forEach((answerText) => {
            const answerNorm = normalizeFingerprintText(sanitizeAnswerText(answerText));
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

        return hashHex128(JSON.stringify({
            prompt: promptNorm,
            answers: normalizedAnswers
        }));
    }

    function buildStableQuestionKeyBase(payload) {
        const answerTexts = Array.isArray(payload?.answerTexts) ? payload.answerTexts : [];
        const prompt = sanitizeQuestionPrompt(String(payload?.prompt || ''), answerTexts);
        const choiceCount = Math.max(0, Number(payload?.choiceCount || 0));
        const textInputCount = Math.max(0, Number(payload?.textInputCount || 0));
        const allowsMultipleAnswers = Boolean(payload?.allowsMultipleAnswers);

        return 'q2_' + hashHex128(JSON.stringify({
            promptNorm: normalizeFingerprintText(prompt),
            questionFingerprint: buildQuestionFingerprint(prompt, answerTexts),
            choiceCount,
            textInputCount,
            allowsMultipleAnswers
        }));
    }

    function normalizeMediaSource(raw) {
        const value = collapseWhitespace(raw);
        if (!value) {
            return '';
        }

        try {
            const parsed = new URL(value, 'https://openedu.ru');
            return collapseWhitespace(parsed.pathname + (parsed.search || ''));
        } catch (_) {
            return value.replace(/^https?:\/\/[^/]+/i, '');
        }
    }

    function getMediaFileName(path) {
        const normalized = collapseWhitespace(path);
        if (!normalized) {
            return '';
        }

        const parts = normalized.split('/');
        return collapseWhitespace(parts[parts.length - 1] || '');
    }

    function buildMediaToken(item, index) {
        const kind = normalizeText(item?.kind || item?.tag || 'media') || 'media';
        const source = normalizeMediaSource(item?.src || item?.href || '');
        const title = collapseWhitespace(item?.title || item?.ariaLabel || item?.alt || '');
        const signature = collapseWhitespace(item?.signature || item?.fingerprint || '');
        const fileName = getMediaFileName(source);
        const primary = fileName || source || signature || title || ('item-' + String(index + 1));
        return title && title !== primary
            ? (kind + ':' + primary + ' | ' + title)
            : (kind + ':' + primary);
    }

    function deriveOptionAnswerText(payload) {
        const text = sanitizeAnswerText(payload?.text || '');
        const mediaDescriptors = Array.isArray(payload?.mediaDescriptors) ? payload.mediaDescriptors : [];
        if (text) {
            if (payload?.includeMediaWithText && mediaDescriptors.length > 0) {
                const imgDescriptors = mediaDescriptors.filter((item) => normalizeText(item?.kind || item?.tag || '') === 'img');
                const chosen = imgDescriptors.length > 0 ? imgDescriptors : mediaDescriptors;
                const mediaSuffix = chosen.map((item, index) => buildMediaToken(item, index)).filter(Boolean).join(' + ');
                if (mediaSuffix) {
                    return collapseWhitespace(text + ' ' + mediaSuffix);
                }
            }
            return text;
        }

        const labelled = sanitizeAnswerText(payload?.ariaLabel || payload?.title || '');
        if (labelled) {
            return labelled;
        }

        if (mediaDescriptors.length > 0) {
            return mediaDescriptors.map((item, index) => buildMediaToken(item, index)).join(' + ');
        }

        const inputValue = collapseWhitespace(payload?.inputValue || '');
        if (inputValue) {
            return inputValue;
        }

        return '';
    }

    function normalizeOptionList(options) {
        if (!Array.isArray(options)) {
            return [];
        }

        return options
            .map((option) => normalizeText(option?.answerText || ''))
            .filter(Boolean)
            .sort();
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

    function parsePythonishDataLiteral(source) {
        const raw = decodeHtmlEntities(String(source || '').trim());
        if (!raw) {
            return null;
        }

        try {
            return JSON.parse(raw);
        } catch (_) {
            // OpenEdu advanced components often put a Python-like literal into
            // data-initial-data: single-quoted strings plus True/False/None.
        }

        let json = '';
        let i = 0;
        while (i < raw.length) {
            const ch = raw[i];
            if (ch !== "'") {
                json += ch;
                i += 1;
                continue;
            }

            i += 1;
            let value = '';
            while (i < raw.length) {
                const inner = raw[i];
                if (inner === '\\' && i + 1 < raw.length) {
                    value += inner + raw[i + 1];
                    i += 2;
                    continue;
                }
                if (inner === "'") {
                    i += 1;
                    break;
                }
                value += inner;
                i += 1;
            }
            let decodedValue = value;
            try {
                decodedValue = JSON.parse('"' + value
                    .replace(/"/g, '\\"')
                    .replace(/\r/g, '\\r')
                    .replace(/\n/g, '\\n') + '"');
            } catch (_) {
                decodedValue = value;
            }
            json += JSON.stringify(decodedValue);
        }

        json = json
            .replace(/\bTrue\b/g, 'true')
            .replace(/\bFalse\b/g, 'false')
            .replace(/\bNone\b/g, 'null');

        try {
            return JSON.parse(json);
        } catch (_) {
            return null;
        }
    }

    function normalizeMatchingText(value) {
        return collapseWhitespace(String(value || '')
            .replace(/\.\s*\{[^{}]*\}/g, ' ')
            .replace(/\{[^{}]*\}/g, ' ')
            .replace(/[*_`~]/g, ' ')
            .replace(/(^|\s)\.(?=\s|$)/g, ' ')
            .replace(/\s+/g, ' '));
    }

    function matchingCellText(cell) {
        if (!cell || typeof cell !== 'object') {
            return '';
        }
        const values = Array.isArray(cell.value) ? cell.value : [];
        return normalizeMatchingText(values.join(' '));
    }

    function isMatchingHeaderOnlyRow(row) {
        if (!Array.isArray(row) || row.length === 0) {
            return false;
        }
        if (row.some((cell) => cell && !cell.isFixed && cell.id)) {
            return false;
        }
        return row.some((cell) => cell && cell.isFixed && matchingCellText(cell));
    }

    function buildMatchingCellLabels(initialData) {
        const table = Array.isArray(initialData?.table) ? initialData.table : [];
        const labels = {};
        if (table.length === 0) {
            return labels;
        }

        const headerRow = Array.isArray(table[0]) ? table[0] : [];
        const hasHeaderRow = headerRow.length > 0
            && !headerRow.some((cell) => cell && !cell.isFixed && cell.id);
        const startIndex = hasHeaderRow ? 1 : 0;

        table.forEach((row, rowIndex) => {
            if (!Array.isArray(row) || rowIndex < startIndex) {
                return;
            }

            row.forEach((cell, colIndex) => {
                if (!cell || typeof cell !== 'object' || cell.isFixed || !cell.id) {
                    return;
                }

                const rowFixed = row
                    .filter((candidate) => candidate && candidate.isFixed)
                    .map(matchingCellText)
                    .filter(Boolean);
                let columnHeader = '';
                for (let r = rowIndex - 1; r >= 0; r -= 1) {
                    if (!isMatchingHeaderOnlyRow(table[r])) {
                        continue;
                    }
                    const candidate = matchingCellText(table[r][colIndex]);
                    if (candidate) {
                        columnHeader = candidate;
                        break;
                    }
                }
                const parts = [];
                if (rowFixed.length > 0) {
                    parts.push(rowFixed.join(' | '));
                }
                if (columnHeader) {
                    parts.push(columnHeader);
                }
                labels[String(cell.id)] = parts.join(' / ') || ('Ячейка ' + String(rowIndex + 1) + ':' + String(colIndex + 1));
            });
        });

        return labels;
    }

    function normalizeMatchingAnswerValue(answerValue) {
        if (!answerValue) {
            return {};
        }
        if (typeof answerValue === 'string') {
            const parsed = parsePythonishDataLiteral(answerValue);
            return parsed && typeof parsed === 'object' ? parsed : {};
        }
        return typeof answerValue === 'object' ? answerValue : {};
    }

    function buildMatchingTablePairs(initialData, answerValue, includeCandidates) {
        const data = initialData && typeof initialData === 'object' ? initialData : {};
        const answerById = {};
        (Array.isArray(data.answers) ? data.answers : []).forEach((answer) => {
            const id = collapseWhitespace(answer?.id || '');
            const title = normalizeMatchingText(answer?.title || '');
            if (id && title) {
                answerById[id] = title;
            }
        });

        const cellLabels = buildMatchingCellLabels(data);
        const answerObject = normalizeMatchingAnswerValue(answerValue);
        const selectedMap = answerObject && typeof answerObject.answer === 'object'
            ? answerObject.answer
            : {};

        const pairs = [];
        Object.keys(cellLabels).forEach((cellId) => {
            const rawVal = selectedMap[cellId];
            const selectedIdsRaw = Array.isArray(rawVal)
                ? rawVal
                : (typeof rawVal === 'string' && rawVal.trim() ? [rawVal.trim()] : []);
            const selectedIds = selectedIdsRaw.map((item) => collapseWhitespace(item)).filter(Boolean);
            selectedIds.forEach((answerId) => {
                const answerTitle = answerById[answerId] || answerId;
                pairs.push({
                    cellId,
                    answerId,
                    cellLabel: cellLabels[cellId],
                    answerTitle,
                    answerText: cellLabels[cellId] + ': ' + answerTitle,
                    selected: true
                });
            });

            if (includeCandidates && selectedIds.length === 0) {
                Object.keys(answerById).forEach((answerId) => {
                    pairs.push({
                        cellId,
                        answerId,
                        cellLabel: cellLabels[cellId],
                        answerTitle: answerById[answerId],
                        answerText: cellLabels[cellId] + ': ' + answerById[answerId],
                        selected: false
                    });
                });
            }
        });

        return pairs;
    }

    function matchesQuestionReference(candidate, reference) {
        if (!candidate || !reference) {
            return false;
        }

        const candidateKey = collapseWhitespace(candidate.questionKey);
        const referenceKey = collapseWhitespace(reference.questionKey);
        if (candidateKey && referenceKey && candidateKey === referenceKey) {
            return true;
        }

        const candidateDomId = collapseWhitespace(candidate.domId);
        const referenceDomId = collapseWhitespace(reference.domId);
        if (candidateDomId && referenceDomId && candidateDomId === referenceDomId) {
            return true;
        }

        const candidatePrompt = normalizeText(candidate.prompt);
        const referencePrompt = normalizeText(reference.prompt);
        if (!candidatePrompt || !referencePrompt || candidatePrompt !== referencePrompt) {
            return false;
        }

        const candidateOptions = normalizeOptionList(candidate.options);
        const referenceOptions = normalizeOptionList(reference.options);
        if (candidateOptions.length === 0 || referenceOptions.length === 0) {
            return true;
        }

        return candidateOptions.join('|') === referenceOptions.join('|');
    }

    function shouldRetainRenderedAnswers(state) {
        const questionCount = Math.max(0, Number(state?.questionCount || 0));
        if (questionCount > 0) {
            return false;
        }

        if (!state?.hadRenderedAnswers) {
            return false;
        }

        const msSinceLastMeaningfulQuestions = Math.max(0, Number(state?.msSinceLastMeaningfulQuestions || Number.MAX_SAFE_INTEGER));
        const msSinceLastSubmit = Math.max(0, Number(state?.msSinceLastSubmit || Number.MAX_SAFE_INTEGER));
        const transientGraceMs = Math.max(0, Number(state?.transientGraceMs || 8000));
        const submitGraceMs = Math.max(0, Number(state?.submitGraceMs || 15000));

        return msSinceLastMeaningfulQuestions <= transientGraceMs || msSinceLastSubmit <= submitGraceMs;
    }

    function shouldDelayAutoAdvanceForParsing(state) {
        const waitMs = Math.max(0, Number(state?.waitMs || 0));
        if (waitMs === 0) {
            return false;
        }

        const elapsedMs = Math.max(0, Number(state?.elapsedMs || 0));
        if (elapsedMs >= waitMs) {
            return false;
        }

        if (!state?.syncedAfterNavigation) {
            return true;
        }

        const questionCount = Math.max(0, Number(state?.questionCount || 0));
        if (questionCount === 0) {
            return false;
        }

        const answerEvidenceCount = Math.max(0, Number(state?.answerEvidenceCount || 0));
        return answerEvidenceCount < questionCount;
    }

    // Wire projection never mutates parser options: their IDs remain available for apply.
    function compactAnswers(options, attempts = false) {
        const seen = new Set(), keys = new Set();
        return (options || []).filter(o => !attempts || o.selected || o.correct || o.incorrect)
            .filter(o => {
                const text = normalizeText(o.answerText || '');
                const key = attempts ? JSON.stringify([o.slot, o.position, o.answerKey, text]) : text;
                if (!text || seen.has(key) || (!attempts && o.answerKey && keys.has(o.answerKey))) return false;
                seen.add(key);
                if (o.answerKey) keys.add(o.answerKey);
                return true;
            });
    }

    function queryAnswers(options) {
        const unique = compactAnswers(options).filter(o => o.inputType !== 'text' && o.inputType !== 'video-errors');
        if (unique.length <= (root.ParamExtOpeneduRules?.get().limits.maxAnswersPerQuestion || 80)) return unique.map(o => o.answerText);
        // Matching candidates are represented by their unique cells and titles, not M*N pairs.
        if (unique.every(o => ['matching-table', 'drag-matching-table', 'drag-table', 'drag-order', 'select'].includes(o.inputType))) {
            return [...new Set(unique.flatMap(o => o.answerAliases?.length ? o.answerAliases : [o.answerText]))];
        }
        return unique.map(o => o.answerText);
    }

    function preflightQuestions(questions) {
        const isolated = [], valid = [];
        for (const q of questions || []) {
            if (!q || !q.questionKey || !Array.isArray(q.answers) || q.answers.length > (root.ParamExtOpeneduRules?.get().limits.maxAnswersPerQuestion || 80)) {
                isolated.push({ questionKey: q?.questionKey || '', error: `Вопрос изолирован: некорректные данные или более ${root.ParamExtOpeneduRules?.get().limits.maxAnswersPerQuestion || 80} ответов` });
            } else valid.push(q);
        }
        const chunks = [];
        for (let i = 0; i < valid.length; i += (root.ParamExtOpeneduRules?.get().limits.maxQuestionsPerBatch || 100)) chunks.push(valid.slice(i, i + (root.ParamExtOpeneduRules?.get().limits.maxQuestionsPerBatch || 100)));
        return { chunks, isolated };
    }

    const MARKERS = '.jsinput, [data-block-type="lti"], [data-block-type="lti_consumer"], [data-block-type="drag-and-drop-v2"], [data-block-type="drag_and_drop_v2"], [data-block-type="openassessment"], [data-block-type="peerinstruction"]';

    function findUnsupportedTasks(doc) {
        // Inspect decoded problem markup as well: Open edX can mount it later.
        const roots = [...doc.querySelectorAll('.problems-wrapper, [data-block-type="lti"], [data-block-type="lti_consumer"], [data-block-type="drag-and-drop-v2"], [data-block-type="drag_and_drop_v2"], [data-block-type="openassessment"], [data-block-type="peerinstruction"]')];
        const extra = new Set();
        for (const selector of (root.ParamExtOpeneduRules?.get().selectors.extraUnsupportedSelectors || [])) { try { for (const node of doc.querySelectorAll(selector)) { roots.push(node); extra.add(node); } } catch (_) {} }
        return [...new Set(roots)].filter(root => {
            if (extra.has(root) || root.matches(MARKERS) || root.querySelector(MARKERS)) return true;
            const encoded = root.getAttribute('data-content');
            if (!encoded) return false;
            const template = doc.createElement('template');
            template.innerHTML = encoded;
            return Boolean(template.content.querySelector(MARKERS));
        });
    }

    const api = {
        findUnsupportedTasks,
        compactAnswers, queryAnswers, preflightQuestions,
        collapseWhitespace,
        normalizeText,
        isJsonStructuredText,
        normalizeTexMathText,
        normalizeFingerprintText,
        sanitizeQuestionPrompt,
        sanitizeAnswerText,
        normalizeMediaSource,
        buildMediaToken,
        deriveOptionAnswerText,
        isMathJaxSvgNode,
        hasExtractableMathText,
        replaceMathNodesWithText,
        buildQuestionFingerprint,
        buildStableQuestionKeyBase,
        matchesQuestionReference,
        shouldRetainRenderedAnswers,
        shouldDelayAutoAdvanceForParsing,
        parsePythonishDataLiteral,
        normalizeMatchingText,
        buildMatchingTablePairs
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }

    if (root && typeof root === 'object') {
        root.ParamExtOpeneduShared = api;
    }
})(typeof globalThis !== 'undefined' ? globalThis : this);
