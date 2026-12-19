/**
 * MooDuSh Stepik Safe DOM Apply & Local Undo Engine (v3.5.0)
 *
 * Contract:
 * - User-triggered only; NEVER presses Submit or dispatches Enter.
 * - Preflights identity, active run liveness, editable controls, dataset agreement, and target response.
 * - Uses native value setters with bubbling input/change for text/number inputs and native clicks for
 *   choices, tables, custom select boxes, and adjacent reorder arrow buttons (bounded ops, no direct DOM moves).
 * - Re-queries after each Ember render tick and verifies full readback after settling.
 * - Offers local undo from a pre-apply snapshot ONLY while controls still match the inserted result.
 */
(function (root) {
    'use strict';

    const common = typeof module !== 'undefined' && module.exports;
    const parser = common ? require('./stepik_parser.js') : root.MoodushStepikParser;

    function tick(ms = 0) {
        return new Promise((resolve) => setTimeout(resolve, ms));
    }

    function isEditableControl(el) {
        if (!el || !el.isConnected) return false;
        if (el.disabled === true || el.readOnly === true) return false;
        if (el.getAttribute('aria-disabled') === 'true') return false;
        return true;
    }

    function setNativeTextValue(el, value) {
        const win = el.ownerDocument?.defaultView || root;
        const proto = Object.getPrototypeOf(el);
        const desc = Object.getOwnPropertyDescriptor(proto, 'value');
        if (desc && typeof desc.set === 'function') {
            desc.set.call(el, value);
        } else {
            el.value = value;
        }
        const EventCtor = win.Event || Event;
        el.dispatchEvent(new EventCtor('input', { bubbles: true }));
        el.dispatchEvent(new EventCtor('change', { bubbles: true }));
    }

    function sameCanonical(a, b) {
        return parser.canonical(a) === parser.canonical(b);
    }

    function readChoiceEntries(controlsEl, multi) {
        const selector = multi
            ? 'label.s-checkbox input.s-checkbox__input[type="checkbox"]'
            : 'label.s-radio input.s-radio__input[type="radio"]';
        return Array.from(controlsEl.querySelectorAll(selector)).map((input) => {
            const labelEl = input.closest('label');
            const optEl = labelEl?.querySelector('.choice-quiz-show__option');
            return {
                input,
                label: parser.readElementText(optEl || labelEl),
                checked: Boolean(input.checked),
            };
        });
    }

    function readChoiceState(controlsEl, multi) {
        const entries = readChoiceEntries(controlsEl, multi);
        const checked = entries.filter((e) => e.checked).map((e) => e.label);
        if (!multi) return checked.length === 1 ? checked[0] : (checked.length === 0 ? null : '__invalid__');
        return checked.slice().sort(parser.compareCodePoints);
    }

    function readMatchingRightOrder(controlsEl) {
        const quiz = controlsEl.matches('.matching-quiz')
            ? controlsEl
            : controlsEl.querySelector('.matching-quiz');
        if (!quiz) return null;
        return Array.from(quiz.querySelectorAll('.matching-quiz__right .matching-quiz__item')).map((item) => {
            const content = item.querySelector('.matching-quiz__item-content');
            const upBtn =
                item.querySelector('button.dnd-quiz__item-btn:has(.up-arrow_icon)') ||
                Array.from(item.querySelectorAll('button.dnd-quiz__item-btn')).find((b) => b.querySelector('.up-arrow_icon')) ||
                item.querySelector('button.matching-quiz__arrow-up');
            const downBtn =
                item.querySelector('button.dnd-quiz__item-btn:has(.down-arrow_icon)') ||
                Array.from(item.querySelectorAll('button.dnd-quiz__item-btn')).find((b) => b.querySelector('.down-arrow_icon')) ||
                item.querySelector('button.matching-quiz__arrow-down');
            return {
                item,
                label: parser.readElementText(content),
                upBtn: upBtn || null,
                downBtn: downBtn || null,
            };
        });
    }

    function readMatchingLeftLabels(controlsEl) {
        const quiz = controlsEl.matches('.matching-quiz')
            ? controlsEl
            : controlsEl.querySelector('.matching-quiz');
        if (!quiz) return null;
        return Array.from(quiz.querySelectorAll('.matching-quiz__left .matching-quiz__item .matching-quiz__item-content'))
            .map((el) => parser.readElementText(el));
    }

    function readSortingItems(controlsEl) {
        return Array.from(controlsEl.querySelectorAll('.sorting-quiz__drag-and-drop .sorting-quiz__item')).map((item) => {
            const content = item.querySelector('.dnd-quiz__item-content');
            const upBtn =
                item.querySelector('button.sorting-quiz__arrow-up') ||
                Array.from(item.querySelectorAll('button.dnd-quiz__item-btn')).find((b) => b.querySelector('.up-arrow_icon'));
            const downBtn =
                item.querySelector('button.sorting-quiz__arrow-down') ||
                Array.from(item.querySelectorAll('button.dnd-quiz__item-btn')).find((b) => b.querySelector('.down-arrow_icon'));
            return {
                item,
                label: parser.readElementText(content),
                upBtn: upBtn || null,
                downBtn: downBtn || null,
            };
        });
    }

    async function reorderViaAdjacentClicks({ readItems, targetOrder, isAlive, settleMs = 0 }) {
        const n = targetOrder.length;
        const maxOps = n * n + 4;
        let ops = 0;

        for (let targetIdx = 0; targetIdx < n; targetIdx += 1) {
            const desiredLabel = targetOrder[targetIdx];
            while (ops < maxOps) {
                if (!isAlive()) return { ok: false, reason: 'aborted' };
                const items = readItems();
                if (!items || items.length !== n) return { ok: false, reason: 'dom_changed' };
                const curIdx = items.findIndex((it) => it.label === desiredLabel);
                if (curIdx < 0) return { ok: false, reason: 'item_missing' };
                if (curIdx === targetIdx) break;

                const movingUp = curIdx > targetIdx;
                const btn = movingUp ? items[curIdx].upBtn : items[curIdx].downBtn;
                if (!btn || !isEditableControl(btn)) {
                    return { ok: false, reason: 'reorder_button_unavailable' };
                }
                const expectedNextIdx = movingUp ? curIdx - 1 : curIdx + 1;
                btn.click();
                ops += 1;
                await tick(settleMs);
                if (!isAlive()) return { ok: false, reason: 'aborted' };
                const after = readItems();
                if (!after || after.length !== n || after[expectedNextIdx]?.label !== desiredLabel) {
                    return { ok: false, reason: 'reorder_no_progress' };
                }
            }
            if (ops >= maxOps) {
                return { ok: false, reason: 'reorder_op_limit' };
            }
        }
        const finalItems = readItems();
        if (!finalItems || finalItems.length !== n) return { ok: false, reason: 'dom_changed' };
        const finalLabels = finalItems.map((it) => it.label);
        if (!sameCanonical(finalLabels, targetOrder)) {
            return { ok: false, reason: 'verification_failed' };
        }
        return { ok: true, ops };
    }

    function readTableMatrix(controlsEl, isCheckbox) {
        const table = controlsEl.querySelector('table.table-quiz__table');
        if (!table) return null;
        const ths = Array.from(table.querySelectorAll('thead th'));
        const columns = ths.slice(1).map((th) => parser.readElementText(th));
        const inputSel = isCheckbox
            ? 'input.s-checkbox__input[type="checkbox"]'
            : 'input.s-radio__input[type="radio"]';
        const rows = [];
        for (const tr of Array.from(table.querySelectorAll('tbody tr'))) {
            const tds = Array.from(tr.querySelectorAll('td'));
            if (tds.length !== columns.length + 1) return null;
            const rowLabel = parser.readElementText(tds[0]);
            const cells = [];
            for (let c = 0; c < columns.length; c += 1) {
                const input = tds[c + 1].querySelector(inputSel);
                if (!input) return null;
                cells.push({
                    colLabel: columns[c],
                    input,
                    checked: Boolean(input.checked),
                });
            }
            rows.push({ rowLabel, cells });
        }
        return { columns, rows };
    }

    function readTableState(controlsEl, isCheckbox) {
        const matrix = readTableMatrix(controlsEl, isCheckbox);
        if (!matrix) return null;
        const out = {};
        for (const row of matrix.rows) {
            const checked = row.cells.filter((c) => c.checked).map((c) => c.colLabel);
            out[row.rowLabel] = isCheckbox
                ? checked.slice().sort(parser.compareCodePoints)
                : (checked.length === 1 ? checked[0] : (checked.length === 0 ? null : '__invalid__'));
        }
        return out;
    }

    function readFillBlankControls(controlsEl) {
        const quiz = controlsEl.matches('.fill-blanks-quiz')
            ? controlsEl
            : controlsEl.querySelector('.fill-blanks-quiz');
        if (!quiz) return null;
        const blanks = [];
        for (const comp of Array.from(quiz.querySelectorAll('.fill-blanks-quiz__component'))) {
            const input = comp.querySelector('input.fill-blanks-quiz__input');
            if (input) {
                blanks.push({
                    type: 'input',
                    container: comp,
                    input,
                    readValue: () => String(input.value || ''),
                });
                continue;
            }
            const selectBox = comp.querySelector('.fill-blanks-quiz__select');
            if (selectBox) {
                const nativeSelect = selectBox.querySelector('select');
                const toggleBtn = selectBox.querySelector('button.select-box__toggle-btn');
                blanks.push({
                    type: 'select',
                    container: comp,
                    selectBox,
                    nativeSelect: nativeSelect || null,
                    toggleBtn: toggleBtn || null,
                    readValue: () => {
                        if (nativeSelect) {
                            const selectedOpt = nativeSelect.selectedOptions?.[0];
                            if (!selectedOpt || selectedOpt.disabled || selectedOpt.hidden) return '';
                            return parser.clean(selectedOpt.textContent || '');
                        }
                        if (toggleBtn) {
                            if (toggleBtn.getAttribute('data-placeholder') === 'true' || toggleBtn.classList.contains('is-placeholder')) {
                                return '';
                            }
                            return parser.readElementText(toggleBtn);
                        }
                        return '';
                    },
                });
            }
        }
        return blanks;
    }

    function getClickableCustomOptions(blank) {
        if (!blank?.selectBox) return [];
        return Array.from(blank.selectBox.querySelectorAll('li.select-box__option button')).filter((btn) => {
            const li = btn.closest('li.select-box__option');
            if (li && (li.hidden || li.getAttribute('aria-hidden') === 'true' || li.classList.contains('is-disabled'))) {
                return false;
            }
            return isEditableControl(btn);
        });
    }

    function isBlankReversible(blank, beforeVal) {
        if (!blank) return false;
        if (blank.type === 'input') {
            return isEditableControl(blank.input);
        }
        if (blank.type === 'select') {
            if (blank.nativeSelect) {
                if (!isEditableControl(blank.nativeSelect)) return false;
                if (!beforeVal) {
                    return Array.from(blank.nativeSelect.options).some(
                        (o) => !o.disabled && !o.hidden && (o.value === '' || parser.clean(o.textContent || '') === ''),
                    );
                }
                return Array.from(blank.nativeSelect.options).some(
                    (o) => !o.disabled && !o.hidden && parser.clean(o.textContent || '') === beforeVal,
                );
            }
            if (!blank.toggleBtn || !isEditableControl(blank.toggleBtn)) return false;
            const clickable = getClickableCustomOptions(blank);
            if (!beforeVal) {
                // Custom Stepik select boxes with hidden/disabled placeholder cannot be reset to empty state
                return clickable.some((btn) => btn.getAttribute('data-reset') === 'true' || parser.readElementText(btn) === '');
            }
            return clickable.some((btn) => parser.readElementText(btn) === beforeVal);
        }
        return false;
    }

    function isStepikAnswerAutoApplySupported(built, controlsEl) {
        if (!built?.ok || !controlsEl?.isConnected) return false;
        if (built.blockName !== 'fill-blanks') return true;
        const blanks = readFillBlankControls(controlsEl);
        const specs = built.meta?.blankSpecs || [];
        if (!blanks || blanks.length !== specs.length) return false;
        for (let i = 0; i < blanks.length; i += 1) {
            if (blanks[i].type !== specs[i].type) return false;
            if (!isBlankReversible(blanks[i], blanks[i].readValue())) {
                return false;
            }
        }
        return true;
    }

    async function selectStepikCustomOption(blank, targetValue, isAlive, settleMs = 0) {
        if (blank.nativeSelect) {
            if (!isEditableControl(blank.nativeSelect)) return false;
            const opts = Array.from(blank.nativeSelect.options).filter((o) => !o.disabled && !o.hidden);
            const match = opts.find((o) => parser.clean(o.textContent || '') === targetValue);
            if (!match) return false;
            setNativeTextValue(blank.nativeSelect, match.value);
            await tick(settleMs);
            return blank.readValue() === targetValue;
        }
        if (!blank.toggleBtn || !isEditableControl(blank.toggleBtn)) return false;
        if (blank.readValue() === targetValue) return true;
        blank.toggleBtn.click();
        await tick(settleMs);
        if (!isAlive()) return false;
        const optionButtons = getClickableCustomOptions(blank);
        const matchBtn = optionButtons.find((btn) => parser.readElementText(btn) === targetValue);
        if (!matchBtn) {
            // Close menu if still open
            try { blank.toggleBtn.click(); } catch (_) {}
            return false;
        }
        matchBtn.click();
        await tick(settleMs);
        return blank.readValue() === targetValue;
    }

    /**
     * Apply a verified LMS v3 answer to the currently mounted Stepik quiz controls.
     */
    async function applyStepikAnswer({ built, controlsEl, response, signal, isRunAlive, settleMs = 0 }) {
        const fail = (reason, total = 1, applied = 0) => ({
            status: applied > 0 ? 'partial' : 'failed',
            reason,
            applied,
            total: Math.max(1, total),
            undo: null,
        });

        const alive = () =>
            !signal?.aborted &&
            Boolean(controlsEl?.isConnected) &&
            (typeof isRunAlive !== 'function' || isRunAlive() === true);

        if (!alive() || !built?.ok) {
            return fail('unavailable', 1, 0);
        }
        if (!parser.validateResponseForQuestion(built, response)) {
            return fail('incompatible', 1, 0);
        }

        const { blockName, question, meta } = built;

        // 1. choice (single / multi)
        if (blockName === 'choice') {
            const multi = Boolean(question.multi);
            const entries = readChoiceEntries(controlsEl, multi);
            const total = multi ? response.length : 1;
            if (entries.length !== question.options.length || entries.some((e) => !isEditableControl(e.input))) {
                return fail('unavailable', total, 0);
            }
            const beforeState = readChoiceState(controlsEl, multi);
            const targetSet = new Set(multi ? response : [response]);

            for (const entry of entries) {
                if (!alive()) return fail('aborted', total, 0);
                const shouldCheck = targetSet.has(entry.label);
                if (entry.input.checked !== shouldCheck) {
                    if (multi || shouldCheck) {
                        entry.input.click();
                        await tick(settleMs);
                    }
                }
            }

            await tick(settleMs);
            if (!alive()) return fail('aborted', total, 0);
            const afterState = readChoiceState(controlsEl, multi);
            const expectedState = multi ? response.slice().sort(parser.compareCodePoints) : response;
            if (!sameCanonical(afterState, expectedState)) {
                const matched = multi
                    ? (Array.isArray(afterState) ? afterState.filter((v) => targetSet.has(v)).length : 0)
                    : 0;
                return fail('verification', total, matched);
            }

            const undo = async () => {
                if (!alive()) return false;
                if (!sameCanonical(readChoiceState(controlsEl, multi), expectedState)) return false;
                const curEntries = readChoiceEntries(controlsEl, multi);
                if (multi) {
                    const prevSet = new Set(Array.isArray(beforeState) ? beforeState : []);
                    for (const entry of curEntries) {
                        const shouldCheck = prevSet.has(entry.label);
                        if (entry.input.checked !== shouldCheck) {
                            if (!isEditableControl(entry.input)) return false;
                            entry.input.click();
                            await tick(settleMs);
                        }
                    }
                    return sameCanonical(readChoiceState(controlsEl, multi), beforeState);
                }
                if (beforeState === null) {
                    // Uncheck radio back to empty state using native setter + change if possible
                    const checkedEntry = curEntries.find((e) => e.input.checked);
                    if (checkedEntry) {
                        const desc = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(checkedEntry.input), 'checked');
                        if (desc && typeof desc.set === 'function') desc.set.call(checkedEntry.input, false);
                        else checkedEntry.input.checked = false;
                        const EventCtor = checkedEntry.input.ownerDocument?.defaultView?.Event || Event;
                        checkedEntry.input.dispatchEvent(new EventCtor('change', { bubbles: true }));
                        await tick(settleMs);
                    }
                    return readChoiceState(controlsEl, false) === null;
                }
                const prevEntry = curEntries.find((e) => e.label === beforeState);
                if (!prevEntry || !isEditableControl(prevEntry.input)) return false;
                if (!prevEntry.input.checked) {
                    prevEntry.input.click();
                    await tick(settleMs);
                }
                return readChoiceState(controlsEl, false) === beforeState;
            };

            return { status: 'full', reason: '', applied: total, total, undo };
        }

        // 2. string
        if (blockName === 'string') {
            if (controlsEl.querySelector('input[type="file"], .string-quiz__file-upload')) {
                return fail('file_upload_excluded', 1, 0);
            }
            const ta = controlsEl.querySelector('textarea.string-quiz__textarea');
            if (!ta || !isEditableControl(ta)) return fail('unavailable', 1, 0);
            const beforeVal = String(ta.value || '');
            setNativeTextValue(ta, response);
            await tick(settleMs);
            if (!alive()) return fail('aborted', 1, 0);
            const taAfter = controlsEl.querySelector('textarea.string-quiz__textarea');
            if (!taAfter || String(taAfter.value || '') !== response) {
                return fail('verification', 1, 0);
            }
            const undo = async () => {
                if (!alive()) return false;
                const cur = controlsEl.querySelector('textarea.string-quiz__textarea');
                if (!cur || !isEditableControl(cur) || String(cur.value || '') !== response) return false;
                setNativeTextValue(cur, beforeVal);
                await tick(settleMs);
                return String(cur.value || '') === beforeVal;
            };
            return { status: 'full', reason: '', applied: 1, total: 1, undo };
        }

        // 3. number
        if (blockName === 'number') {
            const input = controlsEl.querySelector('input.number-quiz__input.number-input');
            if (!input || !isEditableControl(input)) return fail('unavailable', 1, 0);
            const beforeVal = String(input.value || '');
            setNativeTextValue(input, response);
            await tick(settleMs);
            if (!alive()) return fail('aborted', 1, 0);
            const after = controlsEl.querySelector('input.number-quiz__input.number-input');
            if (!after || String(after.value || '') !== response) {
                return fail('verification', 1, 0);
            }
            const undo = async () => {
                if (!alive()) return false;
                const cur = controlsEl.querySelector('input.number-quiz__input.number-input');
                if (!cur || !isEditableControl(cur) || String(cur.value || '') !== response) return false;
                setNativeTextValue(cur, beforeVal);
                await tick(settleMs);
                return String(cur.value || '') === beforeVal;
            };
            return { status: 'full', reason: '', applied: 1, total: 1, undo };
        }

        // 4. matching
        if (blockName === 'matching') {
            const leftDom = readMatchingLeftLabels(controlsEl);
            const rightBeforeItems = readMatchingRightOrder(controlsEl);
            const total = question.slots.length;
            if (!leftDom || !rightBeforeItems || leftDom.length !== total || rightBeforeItems.length !== total) {
                return fail('unavailable', total, 0);
            }
            const beforeOrder = rightBeforeItems.map((it) => it.label);
            const targetOrder = [];
            for (const leftLabel of leftDom) {
                const idx = meta.sortedLeft.indexOf(leftLabel);
                if (idx < 0) return fail('incompatible', total, 0);
                targetOrder.push(response['l' + (idx + 1)]);
            }
            const moved = await reorderViaAdjacentClicks({
                readItems: () => readMatchingRightOrder(controlsEl),
                targetOrder,
                isAlive: alive,
                settleMs,
            });
            if (!moved.ok) {
                const cur = readMatchingRightOrder(controlsEl);
                const applied = cur
                    ? cur.filter((it, i) => it.label === targetOrder[i]).length
                    : 0;
                return fail(moved.reason, total, applied);
            }
            const undo = async () => {
                if (!alive()) return false;
                const cur = readMatchingRightOrder(controlsEl);
                if (!cur || !sameCanonical(cur.map((it) => it.label), targetOrder)) return false;
                const rev = await reorderViaAdjacentClicks({
                    readItems: () => readMatchingRightOrder(controlsEl),
                    targetOrder: beforeOrder,
                    isAlive: alive,
                    settleMs,
                });
                return rev.ok === true;
            };
            return { status: 'full', reason: '', applied: total, total, undo };
        }

        // 5. sorting
        if (blockName === 'sorting') {
            const beforeItems = readSortingItems(controlsEl);
            const total = response.length;
            if (!beforeItems || beforeItems.length !== total) {
                return fail('unavailable', total, 0);
            }
            const beforeOrder = beforeItems.map((it) => it.label);
            const moved = await reorderViaAdjacentClicks({
                readItems: () => readSortingItems(controlsEl),
                targetOrder: response,
                isAlive: alive,
                settleMs,
            });
            if (!moved.ok) {
                const cur = readSortingItems(controlsEl);
                const applied = cur
                    ? cur.filter((it, i) => it.label === response[i]).length
                    : 0;
                return fail(moved.reason, total, applied);
            }
            const undo = async () => {
                if (!alive()) return false;
                const cur = readSortingItems(controlsEl);
                if (!cur || !sameCanonical(cur.map((it) => it.label), response)) return false;
                const rev = await reorderViaAdjacentClicks({
                    readItems: () => readSortingItems(controlsEl),
                    targetOrder: beforeOrder,
                    isAlive: alive,
                    settleMs,
                });
                return rev.ok === true;
            };
            return { status: 'full', reason: '', applied: total, total, undo };
        }

        // 6. table (radio / checkbox)
        if (blockName === 'table') {
            const isCheckbox = Boolean(meta.isCheckbox);
            const matrix = readTableMatrix(controlsEl, isCheckbox);
            const total = meta.sortedRows.length;
            if (!matrix || matrix.rows.length !== total) {
                return fail('unavailable', total, 0);
            }
            for (const row of matrix.rows) {
                if (row.cells.some((c) => !isEditableControl(c.input))) {
                    return fail('unavailable', total, 0);
                }
            }
            const beforeState = readTableState(controlsEl, isCheckbox);
            const expectedState = {};
            for (let i = 0; i < meta.sortedRows.length; i += 1) {
                const rowLabel = meta.sortedRows[i];
                const slotVal = response['r' + (i + 1)];
                expectedState[rowLabel] = isCheckbox
                    ? slotVal.slice().sort(parser.compareCodePoints)
                    : slotVal;
            }

            for (const row of matrix.rows) {
                if (!alive()) return fail('aborted', total, 0);
                const targetVal = expectedState[row.rowLabel];
                const targetSet = new Set(isCheckbox ? targetVal : [targetVal]);
                for (const cell of row.cells) {
                    const shouldCheck = targetSet.has(cell.colLabel);
                    if (cell.input.checked !== shouldCheck) {
                        if (isCheckbox || shouldCheck) {
                            cell.input.click();
                            await tick(settleMs);
                        }
                    }
                }
            }

            await tick(settleMs);
            if (!alive()) return fail('aborted', total, 0);
            const afterState = readTableState(controlsEl, isCheckbox);
            if (!sameCanonical(afterState, expectedState)) {
                let applied = 0;
                if (afterState) {
                    for (const rowLabel of meta.sortedRows) {
                        if (sameCanonical(afterState[rowLabel], expectedState[rowLabel])) applied += 1;
                    }
                }
                return fail('verification', total, applied);
            }

            const undo = async () => {
                if (!alive()) return false;
                if (!sameCanonical(readTableState(controlsEl, isCheckbox), expectedState)) return false;
                const curMatrix = readTableMatrix(controlsEl, isCheckbox);
                if (!curMatrix) return false;
                for (const row of curMatrix.rows) {
                    const prevVal = beforeState[row.rowLabel];
                    if (isCheckbox) {
                        const prevSet = new Set(Array.isArray(prevVal) ? prevVal : []);
                        for (const cell of row.cells) {
                            const shouldCheck = prevSet.has(cell.colLabel);
                            if (cell.input.checked !== shouldCheck) {
                                if (!isEditableControl(cell.input)) return false;
                                cell.input.click();
                                await tick(settleMs);
                            }
                        }
                    } else if (prevVal === null) {
                        const checkedCell = row.cells.find((c) => c.input.checked);
                        if (checkedCell) {
                            const desc = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(checkedCell.input), 'checked');
                            if (desc && typeof desc.set === 'function') desc.set.call(checkedCell.input, false);
                            else checkedCell.input.checked = false;
                            const EventCtor = checkedCell.input.ownerDocument?.defaultView?.Event || Event;
                            checkedCell.input.dispatchEvent(new EventCtor('change', { bubbles: true }));
                            await tick(settleMs);
                        }
                    } else {
                        const prevCell = row.cells.find((c) => c.colLabel === prevVal);
                        if (!prevCell || !isEditableControl(prevCell.input)) return false;
                        if (!prevCell.input.checked) {
                            prevCell.input.click();
                            await tick(settleMs);
                        }
                    }
                }
                return sameCanonical(readTableState(controlsEl, isCheckbox), beforeState);
            };

            return { status: 'full', reason: '', applied: total, total, undo };
        }

        // 7. fill-blanks (input / select / mixed)
        if (blockName === 'fill-blanks') {
            const blanks = readFillBlankControls(controlsEl);
            const specs = meta.blankSpecs;
            const total = specs.length;
            if (!blanks || blanks.length !== total) {
                return fail('unavailable', total, 0);
            }
            for (let i = 0; i < total; i += 1) {
                if (blanks[i].type !== specs[i].type) return fail('incompatible', total, 0);
                if (blanks[i].type === 'input' && !isEditableControl(blanks[i].input)) {
                    return fail('unavailable', total, 0);
                }
            }
            const beforeValues = blanks.map((b) => b.readValue());
            // Preflight reversibility for ALL controls BEFORE mutating any DOM element (P1-4)
            for (let i = 0; i < total; i += 1) {
                if (!isBlankReversible(blanks[i], beforeValues[i])) {
                    return fail('manual_only', total, 0);
                }
            }
            const targetValues = specs.map((s) => response[s.slot]);
            let appliedCount = 0;

            for (let i = 0; i < total; i += 1) {
                if (!alive()) return fail('aborted', total, appliedCount);
                const freshBlanks = readFillBlankControls(controlsEl);
                if (!freshBlanks || freshBlanks.length !== total) return fail('dom_changed', total, appliedCount);
                const blank = freshBlanks[i];
                const val = targetValues[i];
                if (blank.type === 'input') {
                    if (!isEditableControl(blank.input)) return fail('unavailable', total, appliedCount);
                    setNativeTextValue(blank.input, val);
                    await tick(settleMs);
                    if (blank.readValue() === val) appliedCount += 1;
                } else {
                    const ok = await selectStepikCustomOption(blank, val, alive, settleMs);
                    if (ok) appliedCount += 1;
                }
            }

            await tick(settleMs);
            if (!alive()) return fail('aborted', total, appliedCount);
            const finalBlanks = readFillBlankControls(controlsEl);
            if (!finalBlanks || finalBlanks.length !== total) return fail('dom_changed', total, 0);
            const finalValues = finalBlanks.map((b) => b.readValue());
            const verifiedCount = finalValues.filter((v, i) => v === targetValues[i]).length;
            if (verifiedCount !== total) {
                return fail('verification', total, verifiedCount);
            }

            const undo = async () => {
                if (!alive()) return false;
                const curBlanks = readFillBlankControls(controlsEl);
                if (!curBlanks || curBlanks.length !== total) return false;
                if (!sameCanonical(curBlanks.map((b) => b.readValue()), targetValues)) return false;
                for (let i = 0; i < total; i += 1) {
                    const b = readFillBlankControls(controlsEl)?.[i];
                    if (!b) return false;
                    const prev = beforeValues[i];
                    if (b.type === 'input') {
                        if (!isEditableControl(b.input)) return false;
                        setNativeTextValue(b.input, prev);
                        await tick(settleMs);
                    } else if (prev) {
                        const ok = await selectStepikCustomOption(b, prev, alive, settleMs);
                        if (!ok) return false;
                    } else if (b.nativeSelect) {
                        setNativeTextValue(b.nativeSelect, '');
                        await tick(settleMs);
                    } else {
                        // Custom Stepik select boxes have no unselected state once a choice is picked
                        return false;
                    }
                }
                const afterUndo = readFillBlankControls(controlsEl);
                return Boolean(afterUndo && sameCanonical(afterUndo.map((b) => b.readValue()), beforeValues));
            };

            return { status: 'full', reason: '', applied: total, total, undo };
        }

        return fail('unsupported', 1, 0);
    }

    const api = {
        applyStepikAnswer,
        isStepikAnswerAutoApplySupported,
        readChoiceState,
        readMatchingRightOrder,
        readSortingItems,
        readTableState,
        readFillBlankControls,
    };

    if (common) {
        module.exports = api;
    } else {
        root.MoodushStepikApply = api;
    }
})(globalThis);
