(function (root) {
    const outlined = new Map();
    const titles = new Map();
    const outlines = {
        question: ['2px solid rgba(37, 99, 235, .75)', '2px'],
        prompt: ['2px solid rgba(124, 58, 237, .75)', '2px'],
        answer: ['2px solid rgba(22, 163, 74, .7)', '1px'],
        'answer-correct': ['3px solid rgba(22, 163, 74, .95)', '1px'],
        'answer-incorrect': ['3px solid rgba(220, 38, 38, .9)', '1px'],
        control: ['2px dashed rgba(245, 158, 11, .85)', '2px']
    };
    const outlineProperties = ['outline', 'outline-offset'];

    function mark(node, type) {
        if (!outlined.has(node)) {
            outlined.set(node, outlineProperties.map(property => [
                property, node.style.getPropertyValue(property), node.style.getPropertyPriority(property)
            ]));
        }
        outlineProperties.forEach((property, i) => node.style.setProperty(property, outlines[type][i], 'important'));
    }

    function clear() {
        outlined.forEach((properties, node) => properties.forEach(args => node.style.setProperty(...args)));
        outlined.clear();
        titles.forEach((title, node) => {
            if (title === null) node.removeAttribute('title');
            else node.setAttribute('title', title);
        });
        titles.clear();
    }

    function getElementByPath(root, path) {
        if (!(root instanceof Element) || !path) {
            return null;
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
        return current instanceof Element ? current : null;
    }

    function escapeSelector(value) {
        if (root.CSS && typeof root.CSS.escape === 'function') {
            return root.CSS.escape(String(value || ''));
        }
        return String(value || '').replace(/"/g, '\\"');
    }

    function labelFor(rootNode, text) {
        if (!titles.has(rootNode)) titles.set(rootNode, rootNode.getAttribute('title'));
        rootNode.setAttribute('title', text);
    }

    function asElement(value) {
        return value instanceof Element ? value : null;
    }

    function questionStateText(question) {
        const options = Array.isArray(question?.options) ? question.options : [];
        const selected = options.filter((option) => option.selected).length;
        const correct = options.filter((option) => option.correct).length;
        const incorrect = options.filter((option) => option.incorrect).length;
        const verified = Boolean(question?.hasVerifiedAnswer || correct > 0 || incorrect > 0);
        const parts = [];
        parts.push(verified ? 'checked' : 'not checked');
        if (question?.correct) {
            parts.push('correct');
        } else if (verified) {
            parts.push('not correct');
        }
        if (selected > 0) {
            parts.push('selected ' + selected);
        }
        if (correct > 0) {
            parts.push('ok ' + correct);
        }
        if (incorrect > 0) {
            parts.push('bad ' + incorrect);
        }
        return parts.join(' · ');
    }

    function promptPreview(question) {
        const raw = String(question?.prompt || '').replace(/\s+/g, ' ').trim();
        if (!raw) {
            return 'prompt: empty';
        }
        return raw.length > 120
            ? ('prompt: ' + raw.slice(0, 117) + '...')
            : ('prompt: ' + raw);
    }

    function normalizedText(value) {
        return String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
    }

    function textOf(node) {
        if (!(node instanceof Element)) {
            return '';
        }
        const clone = node.cloneNode(true);
        clone.querySelectorAll('script, style, noscript, template, link, meta, button, [hidden], [aria-hidden="true"], [data-moodush-extension], .moodush-openedu-debug-label, .moodush-openedu-inline-menu').forEach((item) => item.remove());
        return normalizedText(clone.textContent || '');
    }

    function problemScope(rootNode) {
        return rootNode.closest('.xblock-student_view-problem, [data-problem-id], .problems-wrapper, .problem, .vert')
            || rootNode;
    }

    function controlText(node) {
        return normalizedText([
            node.textContent || '',
            node.value || '',
            node.getAttribute?.('data-value') || '',
            node.getAttribute?.('aria-label') || '',
            node.getAttribute?.('title') || '',
            node.className || ''
        ].join(' '));
    }

    function render(questions, enabled) {
        const list = Array.isArray(questions) ? questions : [];
        clear();
        if (!enabled) {
            return;
        }
        list.forEach((question) => {
            const rootNode = question?.root instanceof Element ? question.root : null;
            if (!rootNode) {
                return;
            }
            const visualRoot = asElement(question?.visualRoot) || problemScope(rootNode);
            const contextRoot = asElement(question?.contextRoot);
            const scope = problemScope(rootNode);
            const promptText = normalizedText(question?.prompt || '');
            mark(visualRoot, 'question');
            if (contextRoot) {
                mark(contextRoot, 'prompt');
                contextRoot.querySelectorAll('img, svg, canvas, object, embed, p, h1, h2, h3, h4').forEach((node) => {
                    mark(node, 'prompt');
                });
            }
            scope.querySelectorAll('.problem-header, .problem-title, .question-title, .problem-group-label, legend, h2, h3, h4, .wrapper-problem-response > p').forEach((node) => {
                const nodeText = textOf(node);
                if (!promptText || !nodeText || promptText.includes(nodeText) || nodeText.includes(promptText)) {
                    mark(node, 'prompt');
                }
            });
            scope.querySelectorAll('img, svg, canvas, object, embed').forEach((node) => {
                if (!node.getAttribute(ATTR)) {
                    mark(node, 'prompt');
                }
            });
            (Array.isArray(question.options) ? question.options : []).forEach((option) => {
                const answerNode = getElementByPath(rootNode, option.inputPath || option.dragAnswerPath || '')
                    || (option.inputId ? rootNode.querySelector('#' + escapeSelector(option.inputId)) : null);
                if (answerNode instanceof Element) {
                    mark(answerNode, option.correct ? 'answer-correct' : (option.incorrect ? 'answer-incorrect' : 'answer'));
                }
                const cellNode = getElementByPath(rootNode, option.dragCellPath || '');
                if (cellNode instanceof Element) {
                    mark(cellNode, 'answer');
                }
            });
            rootNode.querySelectorAll('label, input[type="radio"], input[type="checkbox"], textarea.answer, select, .dragAnswer').forEach((node) => {
                if (!node.getAttribute(ATTR)) {
                    mark(node, 'answer');
                }
            });
            scope.querySelectorAll('button, input[type="submit"], input[type="button"], [role="button"], .submit, .check').forEach((node) => {
                const text = controlText(node);
                if (/провер|check|отправ|submit/.test(text)) {
                    mark(node, 'control');
                }
            });
            labelFor(rootNode, `${question.questionType || 'question'} · ${question.parseConfidence ?? '?'} · ${questionStateText(question)} · ${promptPreview(question)}`);
        });
    }

    root.ParamExtOpeneduDebugOverlay = { render, clear };
})(typeof globalThis !== 'undefined' ? globalThis : window);
