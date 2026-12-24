/**
 * MooDuSh Stick UI v3.3 — Minimalist Autonomous Shadow DOM UI
 *
 * Hybrid Astra A ("Quiet Tool") + Crisp Sheet + Keyboard (↑/↓/Enter, 1-9, Esc) + 3-4px stealth strip.
 * Zero runtime dependencies, UMD compatible (Chrome Extension content script, browser global,
 * CommonJS/Node + jsdom).
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        const api = factory();
        root.MoodushStickUI = api;
        root.createMoodushStickUI = api.createMoodushStickUI;
    }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof self !== 'undefined' ? self : this), function () {
    'use strict';

    const SVG_NS = 'http://www.w3.org/2000/svg';
    const pageId = Array.from(crypto.getRandomValues(new Uint8Array(16)),
        byte => byte.toString(16).padStart(2, '0')).join('');
    const HOST_ATTRIBUTE = 'data-' + pageId;
    const CAPTURE_ATTRIBUTE = HOST_ATTRIBUTE + '-capture';
    const HOST_SELECTOR = '[' + HOST_ATTRIBUTE + ']';
    const DEFAULT_INITIAL_VISIBLE_ANSWERS = 6;
    const DEFAULT_LONG_ANSWER_THRESHOLD = 140;
    const DEFAULT_LONG_PROMPT_THRESHOLD = 180;
    const TOOLBAR_AUTO_SHOW_THRESHOLD = 6;

    /**
     * Synchronous Shadow DOM stylesheet (single source of truth synced with
     * css/widgets/moodush_stick_shadow.css and verified by tests/stick_ui.test.js).
     */
    const DEFAULT_SHADOW_CSS = `/* MooDuSh Stick UI v3.3 — Shadow DOM Stylesheet (Single Source of Truth)
 * Hybrid Astra A ("Quiet Tool") + Crisp Sheet + 3-4px stealth edge strip.
 * Zero nested cards, flat neutral surfaces, WCAG AA/AAA light/dark tokens,
 * explicit color-scheme isolation, keyboard focus states, system font stack.
 */

/* @shared-tokens-start */
:host {
    all: initial !important;
    box-sizing: border-box !important;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif !important;
    font-size: 13.5px !important;
    line-height: 1.4 !important;
    font-variant-numeric: tabular-nums !important;
    color-scheme: only light;
    -webkit-font-smoothing: antialiased;
    -moz-osx-font-smoothing: grayscale;

    /* Geometry */
    --ms-radius-xs: 4px;
    --ms-radius-sm: 6px;
    --ms-radius-md: 10px;
    --ms-edge-gap: 14px;

    /* Light theme — Astra A WCAG AA/AAA */
    --ms-bg: #ffffff;
    --ms-bg-subtle: #f6f8f9;
    --ms-bg-hover: #e9eff2;
    --ms-border: #dce2e5;
    --ms-border-strong: #717e87;

    --ms-text: #17232a;
    --ms-text-secondary: #505f69;
    --ms-text-muted: #505f69;

    --ms-accent: #00675e;
    --ms-accent-hover: #17232a;
    --ms-accent-contrast: #ffffff;
    --ms-accent-soft: #e0f3ef;

    --ms-primary-btn-bg: #17232a;
    --ms-primary-btn-hover: #00675e;
    --ms-primary-btn-text: #ffffff;

    --ms-warn: #8b4b04;
    --ms-warn-soft: #fef5e7;

    --ms-danger: #9f2222;
    --ms-danger-soft: #fef2f2;

    --ms-verified-count: #16794b;
    --ms-incorrect-count: #b91c1c;
    --ms-incorrect-strike: rgba(185, 28, 28, 0.55);

    --ms-shadow: 0 8px 24px rgba(23, 35, 42, 0.11), 0 1px 3px rgba(23, 35, 42, 0.08);
    --ms-backdrop: rgba(23, 35, 42, 0.28);
}

:host([data-resolved-theme="light"]) {
    color-scheme: only light;
}

:host([data-resolved-theme="dark"]) {
    color-scheme: only dark;

    /* Dark theme — Astra A WCAG AAA */
    --ms-bg: #22292f;
    --ms-bg-subtle: #181d22;
    --ms-bg-hover: #333e46;
    --ms-border: #333c44;
    --ms-border-strong: #9facb5;

    --ms-text: #f2f6f8;
    --ms-text-secondary: #b9c6cf;
    --ms-text-muted: #b9c6cf;

    --ms-accent: #80e2d0;
    --ms-accent-hover: #f2f6f8;
    --ms-accent-contrast: #181d22;
    --ms-accent-soft: #1d3534;

    --ms-primary-btn-bg: #c2cece;
    --ms-primary-btn-hover: #f2f6f8;
    --ms-primary-btn-text: #181d22;

    --ms-warn: #d8a96c;
    --ms-warn-soft: #332717;

    --ms-danger: #f89a9a;
    --ms-danger-soft: #361d20;

    --ms-verified-count: #5cc996;
    --ms-incorrect-count: #e57373;
    --ms-incorrect-strike: rgba(229, 115, 115, 0.6);

    --ms-shadow: 0 12px 30px rgba(0, 0, 0, 0.45), 0 1px 3px rgba(0, 0, 0, 0.32);
    --ms-backdrop: rgba(0, 0, 0, 0.48);
}

*, *::before, *::after {
    box-sizing: border-box;
    font-family: inherit;
}

button, input, a {
    font-family: inherit;
    font-size: inherit;
    line-height: inherit;
    color: inherit;
    touch-action: manipulation;
}

button:focus-visible,
input:focus-visible,
a:focus-visible {
    outline: 2px solid var(--ms-accent);
    outline-offset: 1px;
}

.ms-icon {
    display: inline-block;
    width: 15px;
    height: 15px;
    flex-shrink: 0;
    vertical-align: middle;
}

.ms-icon--inline {
    width: 16px;
    height: 16px;
}

.ms-icon--sm {
    width: 14px;
    height: 14px;
}

.ms-icon--xs {
    width: 13px;
    height: 13px;
}

.ms-icon--xxs {
    width: 11.5px;
    height: 11.5px;
}

.ms-sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
}

@keyframes ms-spin {
    to { transform: rotate(360deg); }
}

.ms-spin {
    animation: ms-spin 0.9s linear infinite;
}

@media (prefers-reduced-motion: reduce) {
    *, *::before, *::after {
        animation-duration: 0.01ms !important;
        animation-iteration-count: 1 !important;
        transition-duration: 0.01ms !important;
    }
}
/* Guaranteed screenshot capture suppression for fixed root host (zero page layout shift) */
:host([data-ui-host="root"][data-ui-capturing="true"]) {
    display: none !important;
    visibility: hidden !important;
    opacity: 0 !important;
    pointer-events: none !important;
}
/* @shared-tokens-end */

/* @inline-trigger-start */
/* Inline host spacing & layout (declared after :host { all: initial !important } so 6px gap is preserved in Chromium) */
:host([data-ui-host="inline"]) {
    display: inline-flex !important;
    vertical-align: middle !important;
    margin: 0 0 0 6px !important;
    margin-inline-start: 6px !important;
    line-height: 1 !important;
}

/* High-contrast, always-readable inline wand pill next to question prompt */
.ms-inline-trigger {
    appearance: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    min-width: 26px;
    height: 26px;
    padding: 0 7px;
    border: 1px solid #8a99a3;
    border-radius: 6px;
    background: #ffffff;
    color: #17232a;
    box-shadow: 0 1px 2px rgba(23, 35, 42, 0.12);
    font-size: 12px;
    font-weight: 600;
    line-height: 1;
    cursor: pointer;
    user-select: none;
    opacity: 1;
    vertical-align: middle;
    transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease, box-shadow 0.14s ease;
}

.ms-inline-trigger[data-tone="verified"] {
    border-color: #00675e;
    color: #005a52;
    background: #f2faf8;
}

.ms-inline-trigger[data-tone="error"] {
    border-color: #b91c1c;
    color: #9f2222;
    background: #fef2f2;
}

.ms-inline-trigger:hover,
.ms-inline-trigger:focus-visible,
.ms-inline-trigger[aria-expanded="true"] {
    opacity: 1;
    border-color: #00675e;
    background: #e0f3ef;
    color: #004e47;
    box-shadow: 0 1px 4px rgba(0, 103, 94, 0.22);
}

:host([data-resolved-theme="dark"]) .ms-inline-trigger {
    background: #1f272e;
    color: #f2f6f8;
    border-color: #5b6b77;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.34);
}

:host([data-resolved-theme="dark"]) .ms-inline-trigger[data-tone="verified"] {
    background: #1b2d2d;
    color: #8ce7d6;
    border-color: #4aa89b;
}

:host([data-resolved-theme="dark"]) .ms-inline-trigger[data-tone="error"] {
    background: #361d20;
    color: #f89a9a;
    border-color: #c86464;
}

:host([data-resolved-theme="dark"]) .ms-inline-trigger:hover,
:host([data-resolved-theme="dark"]) .ms-inline-trigger:focus-visible,
:host([data-resolved-theme="dark"]) .ms-inline-trigger[aria-expanded="true"] {
    opacity: 1;
    background: #273b3c;
    color: #ffffff;
    border-color: #80e2d0;
    box-shadow: 0 1px 5px rgba(0, 0, 0, 0.42);
}

:host([data-resolved-theme="light"][data-page-surface="dark"]) .ms-inline-trigger {
    background: #f6f8f9;
    color: #17232a;
    border-color: #c7d2d8;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.38);
}

:host([data-resolved-theme="light"][data-page-surface="dark"]) .ms-inline-trigger[data-tone="verified"] {
    background: #eaf7f4;
    color: #00544d;
    border-color: #62b8aa;
}

.ms-inline-trigger[data-hidden="true"] {
    display: none !important;
}

.ms-inline-trigger__dot {
    display: none;
}

.ms-inline-trigger__count {
    font-variant-numeric: tabular-nums;
    font-size: 11.5px;
    font-weight: 600;
    line-height: 1;
}

.ms-inline-trigger[data-tone="neutral"] .ms-inline-trigger__count {
    display: none;
}

/* Zero-layout-shift screenshot suppression for inline triggers (preserves exact box flow, hides painting only) */
:host([data-ui-host="inline"][data-ui-capturing="true"]) {
    display: inline-flex !important;
    visibility: hidden !important;
    opacity: 0 !important;
    pointer-events: none !important;
}

:host([data-ui-host="inline"][data-ui-capturing="true"]) .ms-inline-trigger {
    visibility: hidden !important;
    opacity: 0 !important;
    pointer-events: none !important;
}
/* @inline-trigger-end */

/* Root overlay layer */
.ms-layer {
    position: fixed;
    inset: 0;
    pointer-events: none;
    z-index: 2147483646;
}

.ms-backdrop {
    position: fixed;
    inset: 0;
    background: var(--ms-backdrop);
    pointer-events: auto;
    opacity: 0;
    visibility: hidden;
    transition: opacity 0.16s ease, visibility 0.16s ease;
}

.ms-backdrop[data-visible="true"] {
    opacity: 1;
    visibility: visible;
}

/* Collapsed 3-4px stealth vertical edge strip with comfortable transparent hit target */
.ms-toggle {
    pointer-events: auto;
    position: fixed;
    right: 2px;
    top: 50%;
    transform: translateY(-50%);
    width: 28px;
    height: 40px;
    padding: 0 5px 0 0;
    margin: 0;
    border: 0;
    background: transparent;
    display: flex;
    align-items: center;
    justify-content: flex-end;
    cursor: pointer;
    user-select: none;
    transition: opacity 0.14s ease;
}

.ms-toggle::after {
    content: "";
    width: 3.5px;
    height: 22px;
    border-radius: 4px;
    background: var(--ms-border-strong);
    opacity: 0.72;
    transition: background-color 0.14s ease, opacity 0.14s ease, width 0.14s ease, height 0.14s ease;
}

.ms-toggle:hover::after,
.ms-toggle:focus-visible::after {
    width: 4px;
    height: 26px;
    background: var(--ms-accent);
    opacity: 1;
}

.ms-toggle[data-hidden="true"] {
    display: none !important;
}

.ms-toggle__icon,
.ms-toggle__status-dot,
.ms-toggle__badge {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
}

/* Optional restore pill (hidden by default in exam-stealth mode) */
.ms-restore-pill {
    pointer-events: auto;
    position: fixed;
    right: var(--ms-edge-gap);
    bottom: var(--ms-edge-gap);
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 30px;
    padding: 0 10px;
    border-radius: var(--ms-radius-sm);
    border: 1px solid var(--ms-border-strong);
    background: var(--ms-bg);
    color: var(--ms-text);
    font-size: 12px;
    font-weight: 500;
    box-shadow: var(--ms-shadow);
    cursor: pointer;
    opacity: 0;
    visibility: hidden;
    transition: opacity 0.14s ease, visibility 0.14s ease;
}

.ms-restore-pill[data-visible="true"] {
    opacity: 1;
    visibility: visible;
}

.ms-restore-pill:hover {
    background: var(--ms-bg-hover);
    color: var(--ms-accent);
}

/* Main Quiet Sheet Panel (resizable on desktop >= 640px, default 336px, top-right pinned) */
.ms-news {
    display: flex;
    flex: none;
    align-items: center;
    gap: 8px;
    padding: 3px 12px;
    font-size: 12px;
    color: var(--ms-text-secondary);
    border-bottom: 1px solid var(--ms-border);
}
.ms-news span { flex: 1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ms-news button { background: none; border: 0; cursor: pointer; color: inherit; font: inherit; font-size: 16px; }

.ms-panel {
    pointer-events: auto;
    position: fixed;
    right: var(--ms-edge-gap);
    top: var(--ms-edge-gap);
    width: var(--ms-panel-width, 336px);
    height: var(--ms-panel-height, auto);
    min-width: 320px;
    max-width: calc(100vw - 28px);
    max-height: min(640px, calc(100vh - 28px));
    display: flex;
    flex-direction: column;
    background: var(--ms-bg);
    color: var(--ms-text);
    border: 1px solid var(--ms-border);
    border-radius: var(--ms-radius-md);
    box-shadow: var(--ms-shadow);
    overflow: hidden;
    overscroll-behavior: contain;
    opacity: 0;
    visibility: hidden;
    transform: translateY(6px);
    transition: opacity 0.16s ease, transform 0.16s ease, visibility 0.16s ease;
}

.ms-panel[data-resized-height="true"] {
    max-height: calc(100vh - 28px);
}

.ms-panel[data-resizing="true"] {
    transition: none;
    user-select: none;
}

.ms-panel[data-open="true"]:not([data-hidden="true"]) {
    opacity: 1;
    visibility: visible;
    transform: translateY(0);
}

.ms-panel[data-hidden="true"] {
    display: none !important;
}

.ms-panel__sheet-handle {
    display: none;
}

/* Desktop Free-Resize Handles (top-right pinned: left edge, bottom edge, bottom-left corner) */
.ms-resize-handle {
    position: absolute;
    z-index: 6;
    background: transparent;
    border: 0;
    padding: 0;
    margin: 0;
    touch-action: none;
    outline: none;
}

.ms-resize-handle:focus-visible {
    outline: 2px solid var(--ms-accent);
    outline-offset: -2px;
}

.ms-resize-handle--w {
    top: 8px;
    bottom: 16px;
    left: 0;
    width: 6px;
    cursor: ew-resize;
}

.ms-resize-handle--s {
    left: 16px;
    right: 8px;
    bottom: 0;
    height: 6px;
    cursor: ns-resize;
}

.ms-resize-handle--sw {
    left: 0;
    bottom: 0;
    width: 16px;
    height: 16px;
    cursor: nesw-resize;
    display: flex;
    align-items: flex-end;
    justify-content: flex-start;
    padding: 3px;
    color: var(--ms-border-strong);
    opacity: 0.7;
    transition: opacity 0.14s ease, color 0.14s ease;
}

.ms-resize-handle--sw:hover,
.ms-resize-handle--sw:focus-visible {
    opacity: 1;
    color: var(--ms-accent);
}

.ms-resize-handle--sw svg {
    width: 10px;
    height: 10px;
    display: block;
}

/* Single compact 40px top header (title/count left + search/collapse ALWAYS on row 1) */
.ms-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: nowrap;
    gap: 6px;
    min-height: 40px;
    padding: 6px 8px 6px 12px;
    border-bottom: 1px solid var(--ms-border);
    background: var(--ms-bg);
    flex-shrink: 0;
}

/* Dedicated compact bulk-action bar directly under header when dual actions are shown */
.ms-header-bulk-row {
    display: none;
    align-items: center;
    gap: 6px;
    padding: 6px 12px;
    border-bottom: 1px solid var(--ms-border);
    background: var(--ms-bg);
    flex-shrink: 0;
}

.ms-header-bulk-row[data-visible="true"] {
    display: flex;
}

.ms-header-bulk-row .ms-apply-all-btn {
    flex: 1 1 auto;
}

.ms-header-bulk-row .ms-replace-btn {
    flex: 0 0 auto;
}

.ms-header__left {
    display: flex;
    align-items: baseline;
    gap: 6px;
    min-width: 0;
    margin-right: auto;
}

.ms-header__title {
    margin: 0;
    font-size: 14px;
    font-weight: 600;
    letter-spacing: -0.015em;
    color: var(--ms-text);
    white-space: nowrap;
}

.ms-header__count {
    font-size: 12px;
    font-weight: 500;
    color: var(--ms-text-secondary);
    white-space: nowrap;
}

.ms-header__actions {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
    min-width: 0;
}

/* Primary action button in header: Применить пустые (N) / Заменить всё (M) */
.ms-apply-all-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 28px;
    padding: 0 9px;
    border: 1px solid transparent;
    border-radius: var(--ms-radius-sm);
    background: var(--ms-primary-btn-bg);
    color: var(--ms-primary-btn-text);
    font-size: 12px;
    font-weight: 600;
    white-space: nowrap;
    cursor: pointer;
    transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease, opacity 0.14s ease;
}

.ms-apply-all-btn:hover:not(:disabled) {
    background: var(--ms-primary-btn-hover);
}

.ms-apply-all-btn[data-variant="replace"] {
    background: var(--ms-bg);
    color: var(--ms-text);
    border-color: var(--ms-border-strong);
}

.ms-apply-all-btn[data-variant="replace"]:hover:not(:disabled) {
    background: var(--ms-bg-hover);
    border-color: var(--ms-accent);
    color: var(--ms-accent);
}

.ms-apply-all-btn[data-variant="done"] {
    background: var(--ms-accent-soft);
    color: var(--ms-accent);
    border-color: transparent;
    opacity: 0.92;
    cursor: default;
}

.ms-apply-all-btn:disabled:not([data-variant="done"]) {
    background: var(--ms-bg-subtle);
    color: var(--ms-text-secondary);
    border-color: var(--ms-border);
    opacity: 0.72;
    cursor: default;
}

/* Secondary calm outline action: Заменить (M) when both empty & replaceable exist */
.ms-replace-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 28px;
    padding: 0 8px;
    border: 1px solid var(--ms-border-strong);
    border-radius: var(--ms-radius-sm);
    background: var(--ms-bg);
    color: var(--ms-text-secondary);
    font-size: 11.5px;
    font-weight: 600;
    white-space: nowrap;
    cursor: pointer;
    transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}

.ms-replace-btn:hover:not(:disabled) {
    background: var(--ms-bg-hover);
    border-color: var(--ms-accent);
    color: var(--ms-accent);
}

.ms-replace-btn:disabled {
    opacity: 0.55;
    cursor: default;
}

/* Inline Confirmation Strip for Replace Filled (non-modal, directly under header) */
.ms-confirm-bar {
    display: none;
    flex-direction: column;
    gap: 5px;
    padding: 9px 12px;
    border-bottom: 1px solid var(--ms-border);
    background: var(--ms-bg-subtle);
    flex-shrink: 0;
}

.ms-confirm-bar[data-open="true"] {
    display: flex;
}

.ms-confirm-bar__title {
    font-size: 12.5px;
    font-weight: 600;
    color: var(--ms-text);
    line-height: 1.35;
}

.ms-confirm-bar__sub {
    font-size: 11.5px;
    color: var(--ms-text-secondary);
    line-height: 1.3;
}

.ms-confirm-bar__actions {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-top: 2px;
}

.ms-icon-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    padding: 0;
    border: 0;
    border-radius: var(--ms-radius-sm);
    background: transparent;
    color: var(--ms-text-secondary);
    cursor: pointer;
    transition: background-color 0.12s ease, color 0.12s ease;
}

.ms-icon-btn:hover {
    background: var(--ms-bg-hover);
    color: var(--ms-text);
}

.ms-icon-btn[aria-pressed="true"] {
    background: var(--ms-accent-soft);
    color: var(--ms-accent);
}

/* Compact generic buttons (used in state actions & popover) */
.ms-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    height: 26px;
    padding: 0 10px;
    border: 1px solid var(--ms-border-strong);
    border-radius: var(--ms-radius-sm);
    background: var(--ms-bg);
    color: var(--ms-text);
    font-size: 12px;
    font-weight: 600;
    white-space: nowrap;
    cursor: pointer;
    transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}

.ms-btn:hover:not(:disabled) {
    background: var(--ms-bg-hover);
}

.ms-btn:disabled {
    opacity: 0.55;
    cursor: default;
}

.ms-btn--primary {
    border-color: transparent;
    background: var(--ms-accent);
    color: var(--ms-accent-contrast);
}

.ms-btn--primary:hover:not(:disabled) {
    background: var(--ms-accent-hover);
}

.ms-btn--subtle {
    border-color: transparent;
    background: transparent;
    color: var(--ms-accent);
    padding: 0 6px;
}

.ms-btn--subtle:hover:not(:disabled) {
    background: var(--ms-accent-soft);
}

/* Actionable State Strip (collapsed to 0px during normal Ready/Partial with questions!) */
.ms-state-banner {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 9px 14px;
    border-bottom: 1px solid var(--ms-border);
    background: var(--ms-bg-subtle);
    flex-shrink: 0;
}

.ms-state-banner[data-compact-hidden="true"] {
    display: none;
}

.ms-state-banner__row {
    display: flex;
    align-items: flex-start;
    gap: 8px;
}

.ms-state-banner__icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    margin-top: 2px;
    color: var(--ms-text-secondary);
    flex-shrink: 0;
}

.ms-state-banner[data-tone="warning"] .ms-state-banner__icon {
    color: var(--ms-warn);
}

.ms-state-banner[data-tone="danger"] .ms-state-banner__icon {
    color: var(--ms-danger);
}

.ms-state-banner[data-tone="info"] .ms-state-banner__icon {
    color: var(--ms-accent);
}

.ms-state-banner__copy {
    min-width: 0;
    flex: 1;
}

.ms-state-banner__title {
    font-size: 13px;
    font-weight: 600;
    color: var(--ms-text);
    line-height: 1.3;
}

.ms-state-banner__desc {
    margin-top: 2px;
    font-size: 12px;
    color: var(--ms-text-secondary);
    line-height: 1.35;
}

.ms-state-banner__meta {
    margin-top: 3px;
    font-size: 11.5px;
    color: var(--ms-text-secondary);
}

.ms-state-banner__errors {
    margin: 5px 0 0;
    padding: 0 0 0 16px;
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: 12px;
    color: var(--ms-danger);
}

.ms-state-banner__actions {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 2px;
}

/* Search & Filter Toolbar (hidden on <= 6 questions unless toggled!) */
.ms-toolbar {
    display: none;
    flex-direction: column;
    gap: 6px;
    padding: 8px 14px;
    border-bottom: 1px solid var(--ms-border);
    background: var(--ms-bg);
    flex-shrink: 0;
}

.ms-toolbar[data-visible="true"] {
    display: flex;
}

.ms-search {
    width: 100%;
    height: 30px;
    padding: 0 9px;
    border: 1px solid var(--ms-border-strong);
    border-radius: var(--ms-radius-sm);
    background: var(--ms-bg);
    color: var(--ms-text);
    font-size: 12.5px;
    outline: none;
}

.ms-search::placeholder {
    color: var(--ms-text-secondary);
    opacity: 1;
}

.ms-search:focus {
    border-color: var(--ms-accent);
}

.ms-tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
}

.ms-tab {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 24px;
    padding: 0 8px;
    border: 1px solid var(--ms-border);
    border-radius: var(--ms-radius-xs);
    background: transparent;
    color: var(--ms-text-secondary);
    font-size: 11.5px;
    font-weight: 500;
    cursor: pointer;
    transition: background-color 0.12s ease, color 0.12s ease, border-color 0.12s ease;
}

.ms-tab:hover {
    background: var(--ms-bg-hover);
    color: var(--ms-text);
}

.ms-tab[aria-pressed="true"] {
    background: var(--ms-accent-soft);
    border-color: var(--ms-accent);
    color: var(--ms-accent);
    font-weight: 600;
}

.ms-tab__count {
    font-size: 11px;
    opacity: 0.85;
}

/* Scrollable Hairline Question List */
.ms-body {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    background: var(--ms-bg);
    scrollbar-width: thin;
    scrollbar-color: var(--ms-border) transparent;
}

.ms-cards {
    display: flex;
    flex-direction: column;
}

/* Single Question Row — hairline separated, ZERO nested cards */
.ms-card {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 8px 14px 7px;
    border-top: 1px solid var(--ms-border);
    background: var(--ms-bg);
}

.ms-card:first-child {
    border-top: 0;
}

.ms-card[data-filtered-out="true"] {
    display: none;
}

.ms-card.ms-question-focused {
    background: var(--ms-accent-soft);
    box-shadow: inset 0 0 0 1px var(--ms-accent);
    transition: background-color 0.25s ease, box-shadow 0.25s ease;
}

.ms-card__head {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: space-between;
    gap: 3px 8px;
}

.ms-card__head-row {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 4px;
    width: 100%;
    min-width: 0;
}

.ms-shot-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    padding: 0;
    margin-top: -1px;
    border: 0;
    border-radius: var(--ms-radius-xs);
    background: transparent;
    color: var(--ms-text-secondary);
    cursor: pointer;
    flex-shrink: 0;
    transition: background-color 0.12s ease, color 0.12s ease;
}

.ms-shot-btn:hover:not(:disabled),
.ms-shot-btn:focus-visible {
    background: var(--ms-bg-hover);
    color: var(--ms-accent);
}

.ms-shot-btn[data-status="ok"] {
    color: var(--ms-verified-count);
}

.ms-shot-btn[data-status="error"] {
    color: var(--ms-danger);
}

.ms-shot-btn:disabled {
    opacity: 0.55;
    cursor: default;
}

/* Unified clickable question jump button: number + prompt + visible jump icon */
.ms-card__jump-btn {
    appearance: none;
    display: grid;
    grid-template-columns: 20px minmax(0, 1fr) auto;
    align-items: first baseline;
    column-gap: 6px;
    flex: 1 1 190px;
    min-width: 0;
    margin: -2px -4px;
    padding: 2px 4px;
    border: 0;
    border-radius: var(--ms-radius-xs);
    background: transparent;
    text-align: left;
    color: inherit;
    cursor: pointer;
    transition: background-color 0.12s ease, color 0.12s ease;
}

.ms-card__jump-btn:disabled {
    cursor: default;
}

.ms-card__jump-btn:not(:disabled):hover,
.ms-card__jump-btn:not(:disabled):focus-visible {
    background: var(--ms-bg-hover);
}

.ms-card__jump-btn:not(:disabled):hover .ms-card__prompt,
.ms-card__jump-btn:not(:disabled):focus-visible .ms-card__prompt {
    color: var(--ms-accent);
}

.ms-card__jump-btn:not(:disabled):hover .ms-card__jump-icon,
.ms-card__jump-btn:not(:disabled):focus-visible .ms-card__jump-icon {
    color: var(--ms-accent);
    opacity: 1;
}

.ms-card__num {
    font-size: 12px;
    line-height: 1.36;
    font-variant-numeric: tabular-nums;
    color: var(--ms-text-secondary);
    font-weight: 600;
    user-select: none;
}

.ms-card__prompt {
    font-size: 13px;
    font-weight: 600;
    line-height: 1.36;
    letter-spacing: -0.008em;
    color: var(--ms-text);
    overflow-wrap: break-word;
    min-width: 0;
    transition: color 0.12s ease;
}

.ms-card__prompt[data-clamped="true"] {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
}

.ms-card__jump-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 14px;
    height: 14px;
    margin-top: 2px;
    color: var(--ms-text-secondary);
    opacity: 0.65;
    flex-shrink: 0;
    transition: color 0.12s ease, opacity 0.12s ease;
}

.ms-card__jump-btn:disabled .ms-card__jump-icon {
    display: none;
}

.ms-card__head-actions {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
    padding-top: 1px;
    padding-left: 26px;
}

.ms-card__status {
    font-size: 11.5px;
    font-weight: 600;
    white-space: nowrap;
    color: var(--ms-accent);
}

.ms-card__status[data-tone="partial"] {
    color: var(--ms-warn);
}

.ms-card__status[data-tone="error"] {
    color: var(--ms-danger);
}

.ms-card__status[data-tone="muted"] {
    color: var(--ms-text-secondary);
    font-weight: 500;
}

.ms-card__body {
    padding-left: 26px;
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
}

.ms-card__group-btn {
    appearance: none;
    flex-shrink: 0;
    padding: 1px 5px;
    border: 0;
    border-radius: var(--ms-radius-xs);
    background: transparent;
    color: var(--ms-accent);
    font-size: 11.5px;
    font-weight: 600;
    white-space: nowrap;
    cursor: pointer;
}

.ms-card__group-btn:hover:not(:disabled) {
    background: var(--ms-accent-soft);
}

.ms-card__group-btn:disabled {
    color: var(--ms-text-secondary);
    cursor: default;
}

.ms-card__error {
    margin-top: 2px;
    font-size: 12px;
    color: var(--ms-danger);
    line-height: 1.35;
}

.ms-card__stale-note {
    font-size: 11px;
    color: var(--ms-warn);
}

/* Direct-click answer rows */
.ms-answers {
    list-style: none;
    margin: 3px 0 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 1px;
}

.ms-answer {
    display: flex;
    flex-direction: column;
    gap: 2px;
}

.ms-ans-row {
    appearance: none;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: first baseline;
    column-gap: 8px;
    row-gap: 2px;
    width: calc(100% + 12px);
    min-height: 27px;
    margin: 0 -6px;
    padding: 3px 6px;
    border: 0;
    border-radius: var(--ms-radius-xs);
    background: transparent;
    text-align: left;
    cursor: pointer;
    transition: background-color 0.12s ease, color 0.12s ease;
}

.ms-ans-row:hover:not(:disabled),
.ms-ans-row:focus-visible {
    background: var(--ms-accent-soft);
}

.ms-ans-row--incorrect {
    cursor: default;
}

.ms-ans-row--incorrect:hover,
.ms-ans-row--incorrect:focus-visible {
    background: transparent;
}

.ms-ans-row--incorrect:hover .ms-answer__text,
.ms-ans-row--incorrect:focus-visible .ms-answer__text {
    color: var(--ms-text-secondary);
}

.ms-ans-row:disabled {
    opacity: 0.65;
    cursor: default;
}

.ms-answer__text {
    grid-column: 1;
    grid-row: 1;
    min-width: 0;
    font-size: 13px;
    line-height: 1.4;
    font-weight: 400;
    color: var(--ms-text);
    overflow-wrap: anywhere;
    white-space: pre-wrap;
    transition: color 0.12s ease;
}

.ms-ans-row:hover:not(:disabled) .ms-answer__text,
.ms-ans-row:focus-visible .ms-answer__text {
    color: var(--ms-accent);
}

.ms-answer__text[data-clamped="true"] {
    display: -webkit-box;
    -webkit-line-clamp: 3;
    -webkit-box-orient: vertical;
    overflow: hidden;
}

.ms-ans-row[data-applied="true"] .ms-answer__text {
    color: var(--ms-text-secondary);
}

.ms-answer[data-source="similar"] .ms-answer__text,
.ms-answer[data-source="fallback"] .ms-answer__text {
    color: var(--ms-text);
    font-weight: 400;
}

.ms-answer:not([data-source="selection"]) + .ms-answer[data-source="selection"] {
    border-top: 1px solid var(--ms-border);
    padding-top: 4px;
}

.ms-answer[data-source="selection"] .ms-ans-row:disabled {
    opacity: 1;
    background: transparent;
}

.ms-answer[data-source="incorrect"] .ms-answer__text {
    color: var(--ms-text-secondary);
    text-decoration: line-through;
    text-decoration-color: var(--ms-incorrect-strike);
    text-decoration-thickness: 1.25px;
    font-weight: 400;
}

.ms-ans-right {
    grid-column: 2;
    grid-row: 1;
    display: inline-flex;
    align-items: center;
    justify-content: flex-end;
    gap: 5px;
    flex-shrink: 0;
    white-space: nowrap;
}

.ms-ans-count {
    display: inline-flex;
    align-items: center;
    justify-content: flex-end;
    gap: 2.5px;
    min-width: 2.5ch;
    text-align: right;
    font-size: 11.5px;
    line-height: 1.36;
    font-variant-numeric: tabular-nums;
    color: var(--ms-text-secondary);
    font-weight: 500;
}

.ms-answer[data-source="verified"] .ms-ans-count {
    color: var(--ms-verified-count);
}

.ms-answer[data-source="incorrect"] .ms-ans-count {
    color: var(--ms-incorrect-count);
}

.ms-ans-count__icon {
    display: inline-block;
    width: 11.5px;
    height: 11.5px;
    flex-shrink: 0;
}

.ms-ans-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 14px;
    height: 14px;
    color: var(--ms-text-secondary);
    opacity: 0.72;
    transition: color 0.12s ease, opacity 0.12s ease;
}

.ms-ans-row:hover:not(:disabled) .ms-ans-icon,
.ms-ans-row:focus-visible .ms-ans-icon {
    color: var(--ms-accent);
    opacity: 1;
}

.ms-ans-row[data-applied="true"] .ms-ans-icon {
    color: var(--ms-accent);
    opacity: 1;
}

.ms-ans-meta {
    grid-column: 1 / -1;
    grid-row: 2;
    display: none;
    align-items: center;
    gap: 4px;
    font-size: 11.5px;
    line-height: 1.3;
    color: var(--ms-text-secondary);
    overflow-wrap: anywhere;
}

.ms-ans-meta[data-visible="true"] {
    display: inline-flex;
}

.ms-ans-row[data-applied="true"] .ms-ans-meta {
    color: var(--ms-accent);
    font-weight: 500;
}

.ms-ans-meta[data-tone="warn"] {
    color: var(--ms-warn);
    font-weight: 500;
}

.ms-ans-meta[data-tone="muted"] {
    color: var(--ms-text-secondary);
}

.ms-ans-meta[data-tone="error"] {
    color: var(--ms-danger);
    font-weight: 500;
}

.ms-ans-sub {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 2px;
}

.ms-link-btn {
    appearance: none;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--ms-accent);
    font-size: 11.5px;
    font-weight: 500;
    cursor: pointer;
    text-align: left;
}

.ms-link-btn:hover {
    text-decoration: underline;
    text-underline-offset: 2px;
}

.ms-empty-row {
    font-size: 12.5px;
    color: var(--ms-text-secondary);
    line-height: 25px;
}

.ms-slot-badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 22px;
    height: 18px;
    padding: 0 4px;
    margin-right: 6px;
    border-radius: var(--ms-radius-xs);
    border: 1px solid var(--ms-border);
    background: var(--ms-bg-subtle);
    color: var(--ms-text-secondary);
    font-size: 11px;
    font-weight: 600;
    line-height: 1;
    font-variant-numeric: tabular-nums;
    flex-shrink: 0;
    vertical-align: baseline;
}

.ms-ans-row:hover:not(:disabled) .ms-slot-badge,
.ms-ans-row:focus-visible .ms-slot-badge {
    border-color: var(--ms-accent);
    color: var(--ms-accent);
    background: var(--ms-bg);
}

.ms-slot-empty-row {
    display: flex;
    align-items: center;
    gap: 2px;
    min-height: 25px;
    padding: 2px 0;
    font-size: 12.5px;
    color: var(--ms-text-secondary);
}

.ms-show-more-btn {
    appearance: none;
    display: block;
    width: 100%;
    margin-top: 3px;
    padding: 4px 6px;
    border: 0;
    border-radius: var(--ms-radius-xs);
    background: var(--ms-bg-subtle);
    color: var(--ms-accent);
    font-size: 11.5px;
    font-weight: 500;
    text-align: center;
    cursor: pointer;
}

.ms-show-more-btn:hover {
    background: var(--ms-bg-hover);
}

.ms-empty-box {
    display: none;
    padding: 18px 14px;
    text-align: center;
}

.ms-empty-box[data-visible="true"] {
    display: block;
}

.ms-empty-box__title {
    font-size: 13px;
    font-weight: 600;
    color: var(--ms-text);
}

.ms-empty-box__desc {
    margin-top: 3px;
    font-size: 12px;
    color: var(--ms-text-secondary);
}

/* Stealth 1-line Update Notice Bar (strictly inside open .ms-panel, above .ms-footer) */
.ms-update-bar {
    display: none;
    align-items: center;
    gap: 6px;
    min-height: 29px;
    padding: 4px 10px 4px 14px;
    border-top: 1px solid var(--ms-border);
    background: var(--ms-bg-subtle);
    color: var(--ms-text-secondary);
    font-size: 11.5px;
    line-height: 1.3;
    flex-shrink: 0;
}

.ms-update-bar[data-visible="true"] {
    display: flex;
}

.ms-update-bar__text {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}

.ms-update-bar__sep {
    opacity: 0.55;
    flex-shrink: 0;
}

.ms-update-bar__link {
    color: var(--ms-accent);
    font-weight: 600;
    text-decoration: underline;
    text-underline-offset: 2px;
    white-space: nowrap;
    flex-shrink: 0;
}

.ms-update-bar__dismiss {
    appearance: none;
    margin-left: auto;
    width: 22px;
    height: 22px;
    padding: 0;
    border: 0;
    border-radius: var(--ms-radius-xs);
    background: transparent;
    color: var(--ms-text-secondary);
    font-size: 15px;
    line-height: 1;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    flex-shrink: 0;
}

.ms-update-bar__dismiss:hover {
    background: var(--ms-bg-hover);
    color: var(--ms-text);
}

/* Compact 1-line Footer with role="status" */
.ms-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: 34px;
    padding: 6px 14px;
    border-top: 1px solid var(--ms-border);
    background: var(--ms-bg);
    color: var(--ms-text-secondary);
    font-size: 11.5px;
    flex-shrink: 0;
}

.ms-footer__status-wrap {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    flex: 1;
}

.ms-footer__status {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.ms-footer__status[data-status="ok"] {
    color: var(--ms-accent);
    font-weight: 500;
}

.ms-footer__status[data-status="partial"] {
    color: var(--ms-warn);
    font-weight: 500;
}

.ms-footer__status[data-status="error"] {
    color: var(--ms-danger);
    font-weight: 500;
}

.ms-footer__right {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
}

.ms-footer__reset-size {
    appearance: none;
    padding: 0 4px;
    border: 0;
    border-radius: var(--ms-radius-xs);
    background: transparent;
    color: var(--ms-text-secondary);
    font-size: 11px;
    font-weight: 500;
    cursor: pointer;
    white-space: nowrap;
}

.ms-footer__reset-size:hover {
    color: var(--ms-accent);
    background: var(--ms-bg-hover);
}

.ms-footer__hint {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    white-space: nowrap;
    flex-shrink: 0;
}

.ms-kbd {
    display: inline-block;
    padding: 1px 5px;
    border: 1px solid var(--ms-border-strong);
    border-radius: var(--ms-radius-xs);
    font-size: 11px;
    line-height: 1.25;
    color: var(--ms-text-secondary);
    background: var(--ms-bg);
}

/* Portal Overlay Popover (for inline question triggers) */
.ms-popover {
    pointer-events: auto;
    position: fixed;
    top: 0;
    left: 0;
    width: 324px;
    max-width: calc(100vw - 24px);
    max-height: min(400px, calc(100vh - 24px));
    display: flex;
    flex-direction: column;
    background: var(--ms-bg);
    color: var(--ms-text);
    border: 1px solid var(--ms-border);
    border-radius: var(--ms-radius-md);
    box-shadow: var(--ms-shadow);
    overflow: hidden;
    overscroll-behavior: contain;
    opacity: 0;
    visibility: hidden;
    transform: translateY(4px);
    transition: opacity 0.14s ease, transform 0.14s ease, visibility 0.14s ease;
    z-index: 2147483647;
}

.ms-popover[data-open="true"]:not([data-hidden="true"]) {
    opacity: 1;
    visibility: visible;
    transform: translateY(0);
}

.ms-popover[data-hidden="true"] {
    display: none !important;
}

.ms-popover__header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 8px 8px 12px;
    border-bottom: 1px solid var(--ms-border);
    background: var(--ms-bg);
}

.ms-popover__header-actions {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    flex-shrink: 0;
}

.ms-popover__title {
    font-size: 12.5px;
    font-weight: 600;
    line-height: 1.35;
    color: var(--ms-text);
    min-width: 0;
    display: -webkit-box;
    -webkit-line-clamp: 3;
    -webkit-box-orient: vertical;
    overflow: hidden;
}

.ms-popover__status {
    font-size: 11.5px;
    font-weight: 500;
    color: var(--ms-accent);
    line-height: 1.3;
}

.ms-popover__status[data-tone="error"] {
    color: var(--ms-danger);
}

.ms-popover__body {
    padding: 8px 12px 10px;
    overflow-y: auto;
    overscroll-behavior: contain;
    display: flex;
    flex-direction: column;
    gap: 6px;
}

.ms-popover__meta {
    font-size: 11.5px;
    color: var(--ms-text-secondary);
}

.ms-quick-apply {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
}

.ms-quick-apply__status {
    font-size: 11.5px;
    color: var(--ms-text-secondary);
}

/* Responsive bottom-sheet on narrow viewports (< 640px) */
@media (max-width: 639px) {
    .ms-panel {
        left: 0;
        right: 0;
        top: auto;
        bottom: 0;
        width: 100% !important;
        min-width: 0;
        height: auto !important;
        max-width: 100%;
        max-height: 78vh !important;
        border-left: 0;
        border-right: 0;
        border-bottom: 0;
        border-radius: 12px 12px 0 0;
    }

    .ms-resize-handle,
    .ms-footer__reset-size {
        display: none !important;
    }

    .ms-panel__sheet-handle {
        display: block;
        width: 36px;
        height: 4px;
        border-radius: 999px;
        background: var(--ms-border-strong);
        margin: 8px auto 2px;
        flex-shrink: 0;
    }
}
`;

    const STATES = Object.freeze({
        INITIALIZING: 'initializing',
        PARSING: 'parsing',
        LOADING: 'loading',
        READY: 'ready',
        PARTIAL: 'partial',
        EMPTY: 'empty',
        AUTH_REQUIRED: 'auth-required',
        VALIDATION_ERROR: 'validation-error',
        RATE_LIMITED: 'rate-limited',
        OFFLINE_WITH_CACHE: 'offline-with-cache',
        UNSUPPORTED: 'unsupported'
    });

    const ANSWER_SOURCES = Object.freeze({
        VERIFIED: 'verified',
        SELECTION: 'selection',
        FALLBACK: 'fallback',
        SIMILAR: 'similar',
        INCORRECT: 'incorrect',
        STALE: 'stale'
    });

    const SOURCE_LABELS = Object.freeze({
        verified: 'Проверено',
        fallback: 'не проверено',
        similar: 'похожий',
        incorrect: 'неверный',
        stale: 'кэш'
    });

    const THEME_MODES = ['auto', 'light', 'dark'];
    const COLLAPSED_MODES = ['strip', 'hidden'];
    const DISPLAY_MODES = ['sidebar', 'popover'];

    const STATE_CATALOG = {
        [STATES.INITIALIZING]: {
            title: 'Запуск…',
            description: 'Подготовка помощника.',
            tone: 'info',
            icon: 'spinner',
            badge: '…'
        },
        [STATES.PARSING]: {
            title: 'Поиск вопросов…',
            description: 'Читаем задания на странице.',
            tone: 'info',
            icon: 'spinner',
            badge: '…'
        },
        [STATES.LOADING]: {
            title: 'Загрузка ответов…',
            description: 'Запрашиваем проверенные решения.',
            tone: 'info',
            icon: 'spinner',
            badge: '…'
        },
        [STATES.READY]: {
            title: 'Готово',
            description: 'Найдены ответы для вопросов на странице.',
            tone: 'success',
            icon: 'check',
            badge: null
        },
        [STATES.PARTIAL]: {
            title: 'Найдена часть ответов',
            description: 'Для остальных вопросов выберите ответ вручную.',
            tone: 'info',
            icon: 'info',
            badge: null
        },
        [STATES.EMPTY]: {
            title: 'Ответов пока нет',
            description: 'Для вопросов на странице ещё нет записей в базе.',
            tone: 'neutral',
            icon: 'info',
            badge: '0'
        },
        [STATES.AUTH_REQUIRED]: {
            title: 'Подключите MooDuSh',
            description: 'Подключите токен в окне расширения.',
            tone: 'warning',
            icon: 'lock',
            badge: '!'
        },
        [STATES.VALIDATION_ERROR]: {
            title: 'Ошибка проверки вопросов',
            description: 'Часть вопросов не прошла проверку формата.',
            tone: 'danger',
            icon: 'alert',
            badge: '!'
        },
        [STATES.RATE_LIMITED]: {
            title: 'Слишком много запросов',
            description: 'Подождите немного перед повтором.',
            tone: 'warning',
            icon: 'clock',
            badge: '429'
        },
        [STATES.OFFLINE_WITH_CACHE]: {
            title: 'Нет связи — локальный кэш',
            description: 'Показаны сохранённые ранее ответы.',
            tone: 'warning',
            icon: 'wifi-off',
            badge: 'кэш'
        },
        [STATES.UNSUPPORTED]: {
            title: 'Интерактивное задание',
            description: 'Выполните это задание вручную.',
            tone: 'neutral',
            icon: 'info',
            badge: '—'
        }
    };

    function createSvgIcon(doc, name, extraClass) {
        const svg = doc.createElementNS(SVG_NS, 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('fill', 'none');
        svg.setAttribute('stroke', 'currentColor');
        svg.setAttribute('stroke-width', '1.9');
        svg.setAttribute('stroke-linecap', 'round');
        svg.setAttribute('stroke-linejoin', 'round');
        svg.setAttribute('aria-hidden', 'true');
        svg.setAttribute('focusable', 'false');
        svg.setAttribute('class', 'ms-icon' + (extraClass ? (' ' + extraClass) : '') + (name === 'spinner' ? ' ms-spin' : ''));

        const add = (tag, attrs) => {
            const el = doc.createElementNS(SVG_NS, tag);
            Object.keys(attrs).forEach((k) => el.setAttribute(k, attrs[k]));
            svg.appendChild(el);
        };

        switch (name) {
            case 'wand':
                add('path', { d: 'M15 4V2' });
                add('path', { d: 'M15 16v-2' });
                add('path', { d: 'M8 9h2' });
                add('path', { d: 'M20 9h2' });
                add('path', { d: 'M17.8 11.8 19 13' });
                add('path', { d: 'M17.8 6.2 19 5' });
                add('path', { d: 'm3 21 9-9' });
                add('path', { d: 'M12.2 6.2 11 5' });
                break;
            case 'enter':
                add('path', { d: 'M19 6v8H5' });
                add('path', { d: 'm9 10-4 4 4 4' });
                break;
            case 'check':
                add('path', { d: 'M4.5 12.5 9.5 17.5 19.5 6.5' });
                break;
            case 'user':
                add('circle', { cx: '12', cy: '8', r: '4' });
                add('path', { d: 'M5 20a7 7 0 0 1 14 0' });
                break;
            case 'minus':
                add('path', { d: 'M5 12h14' });
                break;
            case 'close':
                add('path', { d: 'M18 6 6 18' });
                add('path', { d: 'm6 6 12 12' });
                break;
            case 'search':
                add('circle', { cx: '11', cy: '11', r: '7' });
                add('path', { d: 'm20 20-3.5-3.5' });
                break;
            case 'spinner':
                add('path', { d: 'M21 12a9 9 0 1 1-6.219-8.56' });
                break;
            case 'lock':
                add('rect', { x: '4', y: '11', width: '16', height: '10', rx: '2' });
                add('path', { d: 'M8 11V7a4 4 0 0 1 8 0v4' });
                break;
            case 'alert':
                add('circle', { cx: '12', cy: '12', r: '9' });
                add('path', { d: 'M12 8v4' });
                add('path', { d: 'M12 16h.01' });
                break;
            case 'clock':
                add('circle', { cx: '12', cy: '12', r: '9' });
                add('path', { d: 'M12 7v5l3 2' });
                break;
            case 'wifi-off':
                add('path', { d: 'M2 2l20 20' });
                add('path', { d: 'M8.5 16.5a5 5 0 0 1 7 0' });
                add('path', { d: 'M12 20h.01' });
                break;
            case 'info':
            default:
                add('circle', { cx: '12', cy: '12', r: '9' });
                add('path', { d: 'M12 16v-4' });
                add('path', { d: 'M12 8h.01' });
                break;
            case 'jump':
                add('path', { d: 'M7 17 17 7' });
                add('path', { d: 'M9 7h8v8' });
                break;
            case 'resize-grip':
                add('path', { d: 'M3 10 14 21' });
                add('path', { d: 'M3 16 8 21' });
                break;
            case 'camera':
                add('path', { d: 'M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3Z' });
                add('circle', { cx: '12', cy: '13', r: '3' });
                break;
        }
        return svg;
    }

    function formatHotkeyDisplay(rawHotkey) {
        const raw = String(rawHotkey || 'Alt+KeyS').trim();
        if (!raw) return 'Alt+S';
        return raw
            .split('+')
            .map((part) => {
                const token = part.trim();
                if (!token) return '';
                if (/^Control$/i.test(token)) return 'Ctrl';
                if (/^Key([A-Z])$/i.test(token)) return token.slice(3).toUpperCase();
                if (/^Digit(\d)$/i.test(token)) return token.slice(5);
                if (/^Arrow(Up|Down|Left|Right)$/i.test(token)) return token.slice(5);
                return token;
            })
            .filter(Boolean)
            .join('+') || 'Alt+S';
    }

    function detectHostPageSurface(el) {
        let cur = el;
        const win = el?.ownerDocument?.defaultView || null;
        if (!win || typeof win.getComputedStyle !== 'function') return 'light';
        for (let depth = 0; cur && cur.nodeType === 1 && depth < 12; depth += 1) {
            try {
                const bg = win.getComputedStyle(cur).backgroundColor;
                const match = bg && bg.match(/^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[,\s/]+([\d.]+))?\s*\)$/i);
                if (match) {
                    const alpha = match[4] !== undefined ? parseFloat(match[4]) : 1;
                    if (Number.isFinite(alpha) && alpha >= 0.15) {
                        const r = Number(match[1]);
                        const g = Number(match[2]);
                        const b = Number(match[3]);
                        const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
                        return lum < 128 ? 'dark' : 'light';
                    }
                }
            } catch (_) {
                break;
            }
            cur = cur.parentElement;
        }
        return 'light';
    }

    function normalizeAnswerDedupeText(text) {
        return String(text || '')
            .trim()
            .toLowerCase()
            .replace(/ё/g, 'е')
            .replace(/[«»„“”"'‘’]/g, '')
            .replace(/[—–]/g, '-')
            .replace(/[\s\u00a0\u202f]+/g, ' ')
            .replace(/[.;,]+$/g, '')
            .trim();
    }

    function getAnswerSlotId(raw) {
        if (!raw || typeof raw !== 'object') return '';
        const src = raw.original && typeof raw.original === 'object' ? raw.original : raw;
        if (Number.isFinite(Number(raw.slotNumber)) && Number(raw.slotNumber) > 0) {
            return 'slot:' + String(Math.round(Number(raw.slotNumber)));
        }
        const explicit = raw.slotKey ?? src.slotKey ?? src.fieldKey ?? src.matchingCellId ?? src.inputId ?? src.inputName ?? src.rowKey ?? src.rowId ?? src.rowIndex ?? src.position ?? '';
        const explicitStr = String(explicit).trim().toLowerCase();
        if (explicitStr) return explicitStr;
        const ord = raw.orderIndex !== undefined && raw.orderIndex !== null ? raw.orderIndex : src.orderIndex;
        if (ord !== undefined && ord !== null && Number.isFinite(Number(ord))) {
            return 'ord:' + String(Number(ord));
        }
        return '';
    }

    function hasOpenExternalDialog(doc, rootHost) {
        if (!doc || typeof doc.querySelectorAll !== 'function') return false;
        try {
            const dialogs = doc.querySelectorAll('dialog[open], [role="dialog"], [aria-modal="true"]');
            for (const dlg of dialogs) {
                if (!dlg || (rootHost && (dlg === rootHost || rootHost.contains(dlg)))) continue;
                if (dlg.hasAttribute('hidden') || dlg.getAttribute('aria-hidden') === 'true') continue;
                const win = doc.defaultView;
                if (win && typeof win.getComputedStyle === 'function') {
                    const cs = win.getComputedStyle(dlg);
                    if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) continue;
                }
                return true;
            }
        } catch (_) {}
        return false;
    }

    function extractInlineTriggerCss(fullCss) {
        const tokenStart = fullCss.indexOf('/* @shared-tokens-start */');
        const tokenEnd = fullCss.indexOf('/* @shared-tokens-end */');
        const inlineStart = fullCss.indexOf('/* @inline-trigger-start */');
        const inlineEnd = fullCss.indexOf('/* @inline-trigger-end */');

        const tokens = (tokenStart >= 0 && tokenEnd > tokenStart)
            ? fullCss.slice(tokenStart, tokenEnd + '/* @shared-tokens-end */'.length)
            : '';
        const inlinePart = (inlineStart >= 0 && inlineEnd > inlineStart)
            ? fullCss.slice(inlineStart, inlineEnd + '/* @inline-trigger-end */'.length)
            : '';
        return (tokens + '\n' + inlinePart).trim() || fullCss;
    }

    function setImportantStyles(el, styles) {
        Object.keys(styles).forEach((prop) => {
            el.style.setProperty(prop, styles[prop], 'important');
        });
    }

    function computePopoverPosition(anchorRect, popoverSize, viewport, options) {
        const margin = Math.max(4, Number(options?.margin ?? 12));
        const offset = Math.max(0, Number(options?.offset ?? 8));
        const vw = Math.max(200, Number(viewport?.width || 1024));
        const vh = Math.max(200, Number(viewport?.height || 768));

        const desiredWidth = Math.max(220, Number(popoverSize?.width || 324));
        const width = Math.min(desiredWidth, Math.max(180, vw - margin * 2));
        const popHeight = Math.max(80, Number(popoverSize?.height || 240));

        const aTop = Number(anchorRect?.top ?? 0);
        const aBottom = Number(anchorRect?.bottom ?? (aTop + Number(anchorRect?.height ?? 24)));
        const aLeft = Number(anchorRect?.left ?? margin);

        const spaceBelow = vh - aBottom - margin - offset;
        const spaceAbove = aTop - margin - offset;

        let placement = 'bottom';
        let flippedVertical = false;
        let top;
        let maxHeight;

        if (spaceBelow >= popHeight || spaceBelow >= spaceAbove) {
            placement = 'bottom';
            top = aBottom + offset;
            maxHeight = Math.max(120, vh - top - margin);
        } else {
            placement = 'top';
            flippedVertical = true;
            maxHeight = Math.max(120, spaceAbove);
            const effectiveHeight = Math.min(popHeight, maxHeight);
            top = Math.max(margin, aTop - offset - effectiveHeight);
        }

        if (top + Math.min(popHeight, maxHeight) > vh - margin) {
            top = Math.max(margin, vh - margin - Math.min(popHeight, maxHeight));
        }
        if (top < margin) {
            top = margin;
        }

        let left = aLeft;
        let shiftedHorizontal = false;
        if (left + width > vw - margin) {
            left = vw - margin - width;
            shiftedHorizontal = true;
        }
        if (left < margin) {
            left = margin;
            shiftedHorizontal = true;
        }

        return {
            top: Math.round(top),
            left: Math.round(left),
            width: Math.round(width),
            maxHeight: Math.round(Math.min(400, maxHeight)),
            placement,
            flippedVertical,
            shiftedHorizontal
        };
    }

    function normalizeAnswer(raw, index, question) {
        const item = raw && typeof raw === 'object' ? raw : { text: String(raw ?? '') };
        const rawSource = String(item.source || item.kind || '').toLowerCase();
        let source = ANSWER_SOURCES.FALLBACK;
        if (Object.values(ANSWER_SOURCES).includes(rawSource)) {
            source = rawSource;
        } else if (item.verified === true) {
            source = ANSWER_SOURCES.VERIFIED;
        } else if (item.incorrect === true) {
            source = ANSWER_SOURCES.INCORRECT;
        } else if (item.similar === true) {
            source = ANSWER_SOURCES.SIMILAR;
        } else if (item.stale === true) {
            source = ANSWER_SOURCES.STALE;
        }

        const text = String(item.text ?? item.answerText ?? item.label ?? '').trim();
        const id = String(item.id ?? item.answerKey ?? (source + ':' + index + ':' + text.slice(0, 32)));
        const count = Number.isFinite(Number(item.count)) ? Number(item.count) : 0;
        const rawSimilarity = item.similarity !== undefined && item.similarity !== null
            ? item.similarity
            : (question?.similarity !== undefined && question?.similarity !== null ? question.similarity : null);
        const similarity = rawSimilarity !== null && Number.isFinite(Number(rawSimilarity)) ? Number(rawSimilarity) : null;
        const isSimilar = Boolean(
            item.isSimilar
            || source === ANSWER_SOURCES.SIMILAR
            || (question?.isSimilar && source !== ANSWER_SOURCES.INCORRECT)
            || ((question?.matchKind === 'similar' || question?.matchKind === 'course_fallback') && source !== ANSWER_SOURCES.INCORRECT)
        );
        const trust = typeof item.trust === 'string' && item.trust ? item.trust : source;
        const allowsMultiple = Boolean(question?.allowsMultipleAnswers);
        const hasExisting = Boolean(question?.hasExistingValue);
        const applyMode = item.applyMode || (allowsMultiple ? 'add' : 'replace');
        const willReplaceExisting = item.willReplaceExisting !== undefined
            ? Boolean(item.willReplaceExisting)
            : (!allowsMultiple && hasExisting && applyMode !== 'add');

        const slotNumber = Number.isFinite(Number(item.slotNumber)) && Number(item.slotNumber) > 0
            ? Math.round(Number(item.slotNumber))
            : null;

        return {
            id,
            text,
            source,
            trust,
            isSimilar,
            count,
            similarity,
            isStale: Boolean(item.isStale || item.stale || source === ANSWER_SOURCES.STALE),
            applyMode,
            willReplaceExisting,
            slotNumber,
            slotQuestionId: item.slotQuestionId ? String(item.slotQuestionId) : '',
            slotQuestionKey: item.slotQuestionKey ? String(item.slotQuestionKey) : '',
            slotInstanceKey: item.slotInstanceKey ? String(item.slotInstanceKey) : '',
            slotDomId: item.slotDomId ? String(item.slotDomId) : '',
            slotFrameId: item.slotFrameId ? String(item.slotFrameId) : '',
            note: typeof item.note === 'string' ? item.note : '',
            raw: item
        };
    }

    function normalizeQuestion(raw, index) {
        const q = raw && typeof raw === 'object' ? raw : {};
        const id = String(q.id ?? q.questionKey ?? ('q-' + (index + 1)));
        const number = Number.isFinite(Number(q.number)) ? Number(q.number) : (index + 1);
        const prompt = String(q.prompt ?? q.title ?? q.questionText ?? ('Вопрос ' + number)).trim();
        const rawAnswers = Array.isArray(q.answers) ? q.answers : [];
        const mappedAnswers = rawAnswers.map((a, idx) => normalizeAnswer(a, idx, q));
        // P1-8: Exclude conflicting answers that appear in both incorrect and verified/similar/fallback.
        const incorrectKeys = new Set();
        const incorrectTexts = new Set();
        mappedAnswers.forEach((a) => {
            if (a.source !== ANSWER_SOURCES.INCORRECT) return;
            const k = String(a.raw?.answerKey || '').trim().toLowerCase();
            if (k) incorrectKeys.add(k);
            const t = a.text.trim().toLowerCase();
            if (t) incorrectTexts.add(t);
        });
        const withoutIncorrect = mappedAnswers.filter((a) => {
            if (a.source === ANSWER_SOURCES.INCORRECT) return true;
            const k = String(a.raw?.answerKey || '').trim().toLowerCase();
            if (k && incorrectKeys.has(k)) return false;
            const t = a.text.trim().toLowerCase();
            if (t && incorrectTexts.has(t)) return false;
            return true;
        });

        // Deduplicate verified answers and remove any fallback duplicate already present in verified (slot-aware).
        const verifiedSlotKeys = new Set();
        const verifiedSlotTextEntries = new Map();
        const seenFallbackSlotKeys = new Set();
        const seenFallbackSlotTextEntries = new Map();
        const answers = [];

        withoutIncorrect.forEach((a) => {
            if (a.source === ANSWER_SOURCES.VERIFIED || a.source === ANSWER_SOURCES.SIMILAR) {
                const k = String(a.raw?.answerKey || a.raw?.original?.answerKey || '').trim().toLowerCase();
                const slot = getAnswerSlotId(a.raw);
                const normText = normalizeAnswerDedupeText(a.text);
                const slotKey = k ? (slot + '::' + k) : '';
                const slotText = normText ? (slot + '::' + normText) : '';
                if (slotKey && verifiedSlotKeys.has(slotKey)) {
                    return;
                }
                if (slotText && verifiedSlotTextEntries.has(slotText)) {
                    const existingKeys = verifiedSlotTextEntries.get(slotText);
                    if (!k || existingKeys.has('') || existingKeys.has(k)) {
                        return;
                    }
                }
                if (slotKey) verifiedSlotKeys.add(slotKey);
                if (slotText) {
                    if (!verifiedSlotTextEntries.has(slotText)) {
                        verifiedSlotTextEntries.set(slotText, new Set());
                    }
                    verifiedSlotTextEntries.get(slotText).add(k);
                }
                answers.push(a);
            }
        });

        withoutIncorrect.forEach((a) => {
            if (a.source === ANSWER_SOURCES.VERIFIED || a.source === ANSWER_SOURCES.SIMILAR) return;
            if (a.source === ANSWER_SOURCES.FALLBACK) {
                const k = String(a.raw?.answerKey || a.raw?.original?.answerKey || '').trim().toLowerCase();
                const slot = getAnswerSlotId(a.raw);
                const normText = normalizeAnswerDedupeText(a.text);
                const slotKey = k ? (slot + '::' + k) : '';
                const slotText = normText ? (slot + '::' + normText) : '';
                if (slotKey && (verifiedSlotKeys.has(slotKey) || seenFallbackSlotKeys.has(slotKey))) {
                    return;
                }
                if (slotText && verifiedSlotTextEntries.has(slotText)) {
                    const vKeys = verifiedSlotTextEntries.get(slotText);
                    if (!k || vKeys.has('') || vKeys.has(k) || vKeys.size === 1) {
                        if (!k || vKeys.has('') || vKeys.has(k)) {
                            return;
                        }
                    }
                }
                if (slotText && seenFallbackSlotTextEntries.has(slotText)) {
                    const fKeys = seenFallbackSlotTextEntries.get(slotText);
                    if (!k || fKeys.has('') || fKeys.has(k)) {
                        return;
                    }
                }
                if (slotKey) seenFallbackSlotKeys.add(slotKey);
                if (slotText) {
                    if (!seenFallbackSlotTextEntries.has(slotText)) {
                        seenFallbackSlotTextEntries.set(slotText, new Set());
                    }
                    seenFallbackSlotTextEntries.get(slotText).add(k);
                }
            }
            answers.push(a);
        });

        let validationError = null;
        if (q.validationError) {
            if (typeof q.validationError === 'string') {
                validationError = { reason: q.validationError, code: '' };
            } else if (typeof q.validationError === 'object') {
                validationError = {
                    reason: String(q.validationError.reason || q.validationError.message || 'Ошибка проверки вопроса'),
                    code: String(q.validationError.code || '')
                };
            }
        }

        const hasVerified = answers.some((a) => a.source === ANSWER_SOURCES.VERIFIED);
        const hasSimilar = answers.some((a) => a.source === ANSWER_SOURCES.SIMILAR)
            || q.matchKind === 'similar'
            || q.matchKind === 'course_fallback';
        const hasFallback = answers.some((a) => [ANSWER_SOURCES.FALLBACK, ANSWER_SOURCES.SELECTION].includes(a.source));
        const hasIncorrect = answers.some((a) => a.source === ANSWER_SOURCES.INCORRECT);

        let kind = 'missing';
        if (validationError) {
            kind = 'error';
        } else if (hasVerified) {
            kind = 'verified';
        } else if (hasSimilar) {
            kind = 'similar';
        } else if (hasFallback) {
            kind = 'fallback';
        } else if (hasIncorrect) {
            kind = 'incorrect';
        }

        const hasExistingValue = Boolean(q.hasExistingValue);
        const alreadyMatchesVerified = Boolean(q.alreadyMatchesVerified);
        const canApplyEmpty = q.canApplyEmpty !== undefined
            ? Boolean(q.canApplyEmpty)
            : Boolean(!validationError && hasVerified && !hasSimilar && !hasExistingValue && !alreadyMatchesVerified);
        const canReplaceFilled = q.canReplaceFilled !== undefined
            ? Boolean(q.canReplaceFilled)
            : Boolean(!validationError && hasVerified && !hasSimilar && hasExistingValue && !alreadyMatchesVerified);

        return {
            id,
            instanceKey: String(q.instanceKey || ''),
            questionKey: String(q.questionKey || id),
            domId: String(q.domId || ''),
            frameId: String(q.frameId || ''),
            number,
            prompt,
            questionType: String(q.questionType || q.type || '').trim().toLowerCase(),
            allowsMultipleAnswers: Boolean(q.allowsMultipleAnswers),
            isGroupedBlanks: Boolean(q.isGroupedBlanks),
            slotCount: Number.isFinite(Number(q.slotCount)) && Number(q.slotCount) > 0 ? Math.round(Number(q.slotCount)) : 0,
            slots: Array.isArray(q.slots) ? q.slots : null,
            memberQuestionIds: Array.isArray(q.memberQuestionIds) ? q.memberQuestionIds.map(String) : [],
            memberQuestionKeys: Array.isArray(q.memberQuestionKeys) ? q.memberQuestionKeys.map(String) : [],
            memberInstanceKeys: Array.isArray(q.memberInstanceKeys) ? q.memberInstanceKeys.map(String) : [],
            memberPlans: Array.isArray(q.memberPlans) ? q.memberPlans : null,
            hasExistingValue,
            alreadyMatchesVerified,
            canApplyEmpty,
            canReplaceFilled,
            manualOnly: Boolean(q.manualOnly),
            stateSignature: String(q.stateSignature || ''),
            verifiedTargetsFingerprint: String(q.verifiedTargetsFingerprint || ''),
            isStale: Boolean(q.isStale),
            cachedAt: q.cachedAt || null,
            validationError,
            answers,
            kind,
            raw: q
        };
    }

    function formatTimestamp(ts) {
        if (!ts) return '';
        try {
            const date = ts instanceof Date ? ts : new Date(ts);
            if (Number.isNaN(date.getTime())) return String(ts);
            const pad = (n) => String(n).padStart(2, '0');
            return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
        } catch (_) {
            return String(ts);
        }
    }

    function pluralVariants(count) {
        const mod100 = count % 100;
        const mod10 = count % 10;
        if (mod100 >= 11 && mod100 <= 14) return 'вариантов';
        if (mod10 === 1) return 'вариант';
        if (mod10 >= 2 && mod10 <= 4) return 'варианта';
        return 'вариантов';
    }

    function pluralEmpty(count) {
        const n = Math.abs(Math.trunc(Number(count) || 0));
        const mod100 = n % 100;
        const mod10 = n % 10;
        if (mod10 === 1 && mod100 !== 11) return 'пустой';
        return 'пустых';
    }

    function pluralFilled(count) {
        const n = Math.abs(Math.trunc(Number(count) || 0));
        const mod100 = n % 100;
        const mod10 = n % 10;
        if (mod10 === 1 && mod100 !== 11) return 'заполненный';
        return 'заполненных';
    }

    const globalInstances = new Set();

    function createPublicRegistry(boundInstance) {
        return {
            getInstances() {
                return Array.from(globalInstances);
            },
            getInlineTriggers() {
                const list = [];
                const targets = boundInstance ? [boundInstance] : Array.from(globalInstances);
                targets.forEach((inst) => {
                    if (typeof inst._getInlineTriggerRecords === 'function') {
                        inst._getInlineTriggerRecords().forEach((rec) => list.push(rec));
                    }
                });
                return list;
            },
            setAllHidden(hidden) {
                const targets = boundInstance ? [boundInstance] : Array.from(globalInstances);
                targets.forEach((inst) => inst.setHidden(Boolean(hidden)));
            },
            toggleAllHidden() {
                const targets = boundInstance ? [boundInstance] : Array.from(globalInstances);
                const anyVisible = targets.some((inst) => !inst.isHidden());
                targets.forEach((inst) => inst.setHidden(anyVisible));
                return anyVisible;
            },
            restoreAll() {
                const targets = boundInstance ? [boundInstance] : Array.from(globalInstances);
                targets.forEach((inst) => inst.setHidden(false));
            },
            ensureAllMounted() {
                const targets = boundInstance ? [boundInstance] : Array.from(globalInstances);
                targets.forEach((inst) => inst.ensureMounted());
            }
        };
    }

    function getRegistry() {
        return createPublicRegistry(null);
    }

    function sanitizeUpdateReleaseUrl(rawUrl) {
        const g = typeof globalThis !== 'undefined' ? globalThis : (typeof self !== 'undefined' ? self : null);
        if (g && g.MoodushUpdateNotice && typeof g.MoodushUpdateNotice.sanitizeReleaseUrl === 'function') {
            return g.MoodushUpdateNotice.sanitizeReleaseUrl(rawUrl);
        }
        if (typeof rawUrl !== 'string' || /[\u0000-\u001f\u007f]/.test(rawUrl)) return '';
        const trimmed = rawUrl.trim();
        if (!trimmed) return '';
        try {
            const parsed = new URL(trimmed);
            if (parsed.protocol !== 'https:') return '';
            if (parsed.username || parsed.password || parsed.port) return '';
            if (parsed.hostname.toLowerCase() !== 'github.com') return '';
            if (/%2f|%5c|\\/i.test(parsed.pathname)) return '';
            const p = parsed.pathname.toLowerCase();
            if (p !== '/kosfin/moodush' && !p.startsWith('/kosfin/moodush/')) return '';
            return parsed.href;
        } catch (_) {
            return '';
        }
    }

    function setTextIfChanged(el, nextText) {
        const value = String(nextText ?? '');
        if (el.textContent !== value) {
            el.textContent = value;
        }
    }

    function setAttrIfChanged(el, name, value) {
        const str = String(value);
        if (el.getAttribute(name) !== str) {
            el.setAttribute(name, str);
        }
    }

    const EDITABLE_SELECTOR = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';

    function isEditableEventTarget(event, extraSelector) {
        const selector = extraSelector ? EDITABLE_SELECTOR + ', ' + extraSelector : EDITABLE_SELECTOR;
        const path = event.composedPath?.() || [event.target];
        if (path.some(node => node?.matches?.(selector))) return true;
        // Outside a closed root, a key event identifies the host instead of the focused control.
        for (const instance of globalInstances) {
            if (path.includes(instance.getRootHost())) {
                return Boolean(instance.getShadowRoot().activeElement?.closest(selector));
            }
        }
        return false;
    }

    let instanceCounter = 0;

    function createMoodushStickUI(options) {
        const opts = options || {};
        const doc = opts.document || opts.container?.ownerDocument || (typeof document !== 'undefined' ? document : null);
        if (!doc) {
            throw new Error('MoodushStickUI requires a DOM document or container.');
        }
        const win = doc.defaultView || (typeof window !== 'undefined' ? window : null);

        instanceCounter += 1;
        const instanceId = 'ms-' + instanceCounter;
        const fullCss = typeof opts.shadowCss === 'string' && opts.shadowCss.trim()
            ? opts.shadowCss
            : DEFAULT_SHADOW_CSS;
        const scopedCss = fullCss.replaceAll('[data-ui-host', '[' + HOST_ATTRIBUTE)
            .replaceAll('[data-ui-capturing', '[' + CAPTURE_ATTRIBUTE);
        const inlineCss = extractInlineTriggerCss(scopedCss);

        const initialVisibleAnswers = Math.max(1, Number(opts.initialVisibleAnswers) || DEFAULT_INITIAL_VISIBLE_ANSWERS);
        const longAnswerThreshold = Math.max(40, Number(opts.longAnswerThreshold) || DEFAULT_LONG_ANSWER_THRESHOLD);
        // Exam-stealth default: Esc hides everything with zero leftover pill unless explicitly opted in.
        const showRestorePill = opts.showRestorePill === true;
        const dockPosition = opts.dockPosition === 'top-right' ? 'top-right' : 'bottom-right';

        let destroyed = false;
        let displayMode = DISPLAY_MODES.includes(opts.displayMode) ? opts.displayMode : 'sidebar';
        let screenshotButtonEnabled = opts.screenshotButtonEnabled === true;
        let isOpen = displayMode === 'popover' ? false : Boolean(opts.initialOpen);
        let isHidden = Boolean(opts.initialHidden);
        let themePreference = THEME_MODES.includes(opts.theme) ? opts.theme : 'auto';
        let collapsedMode = COLLAPSED_MODES.includes(opts.collapsedMode) ? opts.collapsedMode : 'strip';
        let showFallbackStats = opts.showFallbackStats !== false;
        let hotkeyHint = typeof opts.hotkeyHint === 'string' && opts.hotkeyHint.trim() ? opts.hotkeyHint.trim() : 'Alt+KeyS';
        let activeFilter = 'all';
        let searchQuery = '';
        let searchManuallyToggled = false;
        let isReplaceConfirmOpen = false;
        let pendingReplacePlan = null;
        let focusedCardEl = null;
        let focusedCardTimer = null;
        let screenshotStatusTimer = null;
        let popoverScreenshotFeedback = null;

        let preferredPanelSize = null;
        if (!opts.inlineOnly && opts.initialPanelSize && typeof opts.initialPanelSize === 'object') {
            const initW = Number(opts.initialPanelSize.width);
            const initH = Number(opts.initialPanelSize.height);
            const w = Number.isFinite(initW) && initW > 0 ? Math.round(initW) : null;
            const h = Number.isFinite(initH) && initH > 0 ? Math.round(initH) : null;
            if (w !== null || h !== null) {
                preferredPanelSize = { width: w, height: h };
            }
        }
        let activeResizeSession = null;

        let currentState = {
            status: STATES.INITIALIZING,
            message: '',
            detail: '',
            retryAfterSeconds: 0,
            cachedAt: null,
            updatedAt: null,
            errors: [],
            matchedCount: null,
            totalCount: null,
            canRetry: true
        };

        let rateLimitRemaining = 0;
        let rateLimitTimer = null;

        let questions = [];
        let questionsById = new Map();

        const expandedAnswerLists = new Set();
        const expandedAnswerTexts = new Set();
        const expandedPrompts = new Set();
        const applyFeedbackByKey = new Map();
        const questionApplyFeedbackById = new Map();
        const applyingQuestionIds = new Set();
        let isApplyingAll = false;
        let applyAllFeedback = null;
        let lastUndoContext = null;
        let lastQuestionIdsSig = '';
        let updateInfo = null;

        const cardMap = new Map();
        const popoverRowMap = new Map();
        const inlineTriggers = new Map();

        let openPopoverQuestionId = null;
        let activePopoverAnchor = null;
        let activePopoverTriggerButton = null;
        let popoverRenderQuestionId = null;

        let rootHost = null;
        let shadowRoot = null;
        let layerEl = null;
        let backdropEl = null;
        let toggleBtn = null;
        let toggleIconWrap = null;
        let toggleStatusDot = null;
        let toggleBadge = null;
        let restorePillBtn = null;
        let panelEl = null;
        let headerCountEl = null;
        let headerActionsEl = null;
        let headerBulkRowEl = null;
        let applyAllBtn = null;
        let replaceAllBtn = null;
        let searchToggleBtn = null;
        let closeBtn = null;
        let replaceConfirmBarEl = null;
        let replaceConfirmTitleEl = null;
        let replaceConfirmSubEl = null;
        let replaceConfirmBtn = null;
        let replaceCancelBtn = null;
        let stateBannerEl = null;
        let stateBannerIcon = null;
        let stateBannerTitle = null;
        let stateBannerDesc = null;
        let stateBannerMeta = null;
        let stateBannerErrors = null;
        let stateBannerActions = null;
        let toolbarEl = null;
        let searchInput = null;
        let tabsEl = null;
        const filterButtons = new Map();
        let bodyEl = null;
        let emptyBoxEl = null;
        let emptyBoxTitle = null;
        let emptyBoxDesc = null;
        let cardsContainerEl = null;
        let updateNoticeBarEl = null;
        let updateNoticeTextEl = null;
        let stopNews, newsRow;
        function syncNews(open) {
            const news = win?.MoodushAnnouncements;
            if (!open || !news) {
                stopNews?.();
                stopNews = null;
                newsRow?.remove();
                newsRow = null;
                return;
            }
            if (stopNews) return;
            stopNews = news.observe(items => {
                newsRow?.remove();
                const item = items.find(row => row.showInStick);
                if (!item || !panelEl || !isOpen || isHidden || destroyed || isSidebarDisabled()) return;
                newsRow = doc.createElement('div');
                newsRow.className = 'ms-news';
                const title = doc.createElement('span');
                title.textContent = item.title;
                title.title = [item.title, item.body].filter(Boolean).join(' — ');
                newsRow.append(title);
                if (item.dismissible) {
                    const close = doc.createElement('button');
                    close.type = 'button';
                    close.textContent = '×';
                    close.setAttribute('aria-label', 'Скрыть новость');
                    close.addEventListener('click', () => news.dismiss(item));
                    newsRow.append(close);
                }
                panelEl.insertBefore(newsRow, headerBulkRowEl);
            });
        }
        let updateNoticeLinkEl = null;
        let updateNoticeDismissBtn = null;
        let footerEl = null;
        let footerStatusEl = null;
        let footerUndoBtn = null;
        let footerResetSizeBtn = null;
        let footerHintEl = null;
        let footerHotkeyKbdEl = null;
        let resizeHandleW = null;
        let resizeHandleS = null;
        let resizeHandleSW = null;
        let popoverEl = null;
        let popoverHeaderActionsEl = null;
        let popoverShotBtn = null;
        let popoverTitleEl = null;
        let popoverCloseBtn = null;
        let popoverMetaEl = null;
        let popoverStatusEl = null;
        let popoverQuickWrap = null;
        let popoverApplyQuestionBtn = null;
        let popoverApplyQuestionStatus = null;
        let popoverUndoBtn = null;
        let popoverBodyEl = null;
        let popoverListEl = null;
        let popoverShowMoreBtn = null;
        let popoverErrorEl = null;
        let liveRegionEl = null;
        let sidebarBuilt = false;

        let healObserver = null;
        let mediaQueryList = null;

        function getTargetContainer() {
            if (opts.container && opts.container.isConnected !== false) {
                return opts.container;
            }
            return doc.documentElement || doc.body;
        }

        function resolveTheme() {
            if (themePreference === 'light' || themePreference === 'dark') {
                return themePreference;
            }
            if (win && typeof win.matchMedia === 'function') {
                try {
                    return win.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
                } catch (_) {
                    return 'light';
                }
            }
            return 'light';
        }

        function syncThemeAttributes() {
            const resolved = resolveTheme();
            if (rootHost) {
                setAttrIfChanged(rootHost, 'data-theme', themePreference);
                setAttrIfChanged(rootHost, 'data-resolved-theme', resolved);
                rootHost.style.setProperty('color-scheme', resolved === 'dark' ? 'only dark' : 'only light', 'important');
            }
            inlineTriggers.forEach((rec) => {
                if (rec.host) {
                    setAttrIfChanged(rec.host, 'data-theme', themePreference);
                    setAttrIfChanged(rec.host, 'data-resolved-theme', resolved);
                    const surface = detectHostPageSurface(rec.anchorEl);
                    setAttrIfChanged(rec.host, 'data-page-surface', surface);
                    rec.host.style.setProperty('color-scheme', resolved === 'dark' ? 'only dark' : 'only light', 'important');
                }
            });
        }

        function announce(message) {
            if (!liveRegionEl || !message) return;
            liveRegionEl.textContent = '';
            liveRegionEl.textContent = String(message);
        }

        function stopRateLimitTimer() {
            if (rateLimitTimer) {
                clearInterval(rateLimitTimer);
                rateLimitTimer = null;
            }
        }

        function startRateLimitTimer(seconds) {
            stopRateLimitTimer();
            rateLimitRemaining = Math.max(0, Math.ceil(Number(seconds) || 0));
            if (rateLimitRemaining <= 0) return;
            rateLimitTimer = setInterval(() => {
                if (destroyed) {
                    stopRateLimitTimer();
                    return;
                }
                rateLimitRemaining = Math.max(0, rateLimitRemaining - 1);
                renderStateBanner();
                renderToggleState();
                if (rateLimitRemaining <= 0) {
                    stopRateLimitTimer();
                }
            }, 1000);
        }

        function applyHostIsolationStyles(hostEl) {
            setImportantStyles(hostEl, {
                position: 'fixed',
                inset: '0',
                width: '0',
                height: '0',
                overflow: 'visible',
                'pointer-events': 'none',
                'z-index': '2147483646',
                display: 'block',
                margin: '0',
                padding: '0',
                border: '0',
                transform: 'none',
                contain: 'none',
                visibility: 'visible',
                opacity: '1'
            });
        }

        function applyInlineHostIsolationStyles(hostEl) {
            setImportantStyles(hostEl, {
                display: 'inline-flex',
                'vertical-align': 'middle',
                position: 'relative',
                margin: '0 0 0 6px',
                'margin-inline-start': '6px',
                padding: '0',
                border: '0',
                background: 'transparent',
                'line-height': '1',
                'pointer-events': 'auto'
            });
        }

        function isDesktopViewport() {
            const vw = Number(win?.innerWidth);
            return !(vw > 0 && vw < 640);
        }

        function getPanelSizeBounds() {
            const vw = Math.max(200, Number(win?.innerWidth) || 1280);
            const vh = Math.max(200, Number(win?.innerHeight) || 800);
            const maxWidth = Math.max(200, vw - 28);
            const maxHeight = Math.max(200, vh - 28);
            const minWidth = Math.min(320, maxWidth);
            const minHeight = Math.min(240, maxHeight);
            return { minWidth, maxWidth, minHeight, maxHeight };
        }

        function applyPanelSizeStyles() {
            if (!panelEl || opts.inlineOnly) return;
            const desktop = isDesktopViewport();
            const hasCustom = Boolean(preferredPanelSize && (preferredPanelSize.width !== null || preferredPanelSize.height !== null));
            const hasCustomHeight = Boolean(preferredPanelSize && preferredPanelSize.height !== null);
            if (!desktop || !hasCustom) {
                panelEl.style.removeProperty('--ms-panel-width');
                panelEl.style.removeProperty('--ms-panel-height');
                setAttrIfChanged(panelEl, 'data-resized', 'false');
                setAttrIfChanged(panelEl, 'data-resized-height', 'false');
            } else {
                const bounds = getPanelSizeBounds();
                if (preferredPanelSize.width !== null) {
                    const clampedW = Math.round(Math.min(bounds.maxWidth, Math.max(bounds.minWidth, preferredPanelSize.width)));
                    panelEl.style.setProperty('--ms-panel-width', clampedW + 'px');
                } else {
                    panelEl.style.removeProperty('--ms-panel-width');
                }
                if (preferredPanelSize.height !== null) {
                    const clampedH = Math.round(Math.min(bounds.maxHeight, Math.max(bounds.minHeight, preferredPanelSize.height)));
                    panelEl.style.setProperty('--ms-panel-height', clampedH + 'px');
                } else {
                    panelEl.style.removeProperty('--ms-panel-height');
                }
                setAttrIfChanged(panelEl, 'data-resized', 'true');
                setAttrIfChanged(panelEl, 'data-resized-height', String(hasCustomHeight));
            }
            if (footerResetSizeBtn) {
                footerResetSizeBtn.style.display = (desktop && hasCustom) ? 'inline-block' : 'none';
            }
        }

        function commitPanelSize(nextSize, commitOpts) {
            if (opts.inlineOnly) return;
            if (!nextSize || (nextSize.width === null && nextSize.height === null)) {
                preferredPanelSize = null;
            } else if (commitOpts?.silent) {
                // Preserve exact stored preference across cold-start on narrow viewports (<640px);
                // clamping is applied dynamically at render time in applyPanelSizeStyles().
                const rawW = Number(nextSize.width);
                const rawH = Number(nextSize.height);
                const w = Number.isFinite(rawW) && rawW > 0 ? Math.round(rawW) : null;
                const h = Number.isFinite(rawH) && rawH > 0 ? Math.round(rawH) : null;
                preferredPanelSize = (w !== null || h !== null) ? { width: w, height: h } : null;
            } else {
                const bounds = getPanelSizeBounds();
                const w = Number.isFinite(Number(nextSize.width)) && Number(nextSize.width) > 0
                    ? Math.round(Math.min(bounds.maxWidth, Math.max(bounds.minWidth, Number(nextSize.width))))
                    : null;
                const h = Number.isFinite(Number(nextSize.height)) && Number(nextSize.height) > 0
                    ? Math.round(Math.min(bounds.maxHeight, Math.max(bounds.minHeight, Number(nextSize.height))))
                    : null;
                preferredPanelSize = (w !== null || h !== null) ? { width: w, height: h } : null;
            }
            applyPanelSizeStyles();
            if (!commitOpts?.silent && typeof opts.onPanelResize === 'function') {
                opts.onPanelResize(preferredPanelSize ? Object.assign({}, preferredPanelSize) : null, { ui: api });
            }
        }

        function resetPanelSize(resetOpts) {
            commitPanelSize(null, resetOpts);
            announce('Размер панели сброшен');
        }

        function setPanelSize(size, setOpts) {
            commitPanelSize(size, setOpts);
        }

        function endActiveResizeSession(commit) {
            const session = activeResizeSession;
            if (!session) return;
            activeResizeSession = null;
            if (panelEl) setAttrIfChanged(panelEl, 'data-resizing', 'false');
            try {
                if (session.handle && typeof session.handle.releasePointerCapture === 'function' && session.pointerId != null) {
                    session.handle.releasePointerCapture(session.pointerId);
                }
            } catch (_) {}
            if (commit && session.didMove && session.currentSize) {
                commitPanelSize(session.currentSize);
            } else if (!commit) {
                preferredPanelSize = session.initialPreferred ? Object.assign({}, session.initialPreferred) : null;
                applyPanelSizeStyles();
            }
        }

        function isMatchingResizePointer(event, handleEl) {
            if (!activeResizeSession || activeResizeSession.handle !== handleEl) return false;
            if (activeResizeSession.pointerId != null && event?.pointerId != null && event.pointerId !== activeResizeSession.pointerId) {
                return false;
            }
            return true;
        }

        function attachResizeHandleEvents(handleEl, edges) {
            if (!handleEl || opts.inlineOnly) return;
            handleEl.addEventListener('pointerdown', (event) => {
                if (!isDesktopViewport() || destroyed || !panelEl) return;
                if (event.button !== undefined && event.button !== 0) return;
                if (activeResizeSession) {
                    endActiveResizeSession(false);
                }
                event.preventDefault();
                event.stopPropagation();
                const rect = typeof panelEl.getBoundingClientRect === 'function'
                    ? panelEl.getBoundingClientRect()
                    : { width: 336, height: 420 };
                const startWidth = rect.width > 0 ? rect.width : (preferredPanelSize?.width || 336);
                const startHeight = rect.height > 0 ? rect.height : (preferredPanelSize?.height || 420);
                activeResizeSession = {
                    handle: handleEl,
                    edges,
                    pointerId: event.pointerId,
                    startX: Number(event.clientX) || 0,
                    startY: Number(event.clientY) || 0,
                    startWidth,
                    startHeight,
                    initialPreferred: preferredPanelSize ? Object.assign({}, preferredPanelSize) : null,
                    currentSize: null,
                    didMove: false
                };
                setAttrIfChanged(panelEl, 'data-resizing', 'true');
                try {
                    if (typeof handleEl.setPointerCapture === 'function' && event.pointerId != null) {
                        handleEl.setPointerCapture(event.pointerId);
                    }
                } catch (_) {}
            });

            handleEl.addEventListener('pointermove', (event) => {
                if (!isMatchingResizePointer(event, handleEl)) return;
                if (!isDesktopViewport()) {
                    endActiveResizeSession(false);
                    return;
                }
                const dx = (Number(event.clientX) || 0) - activeResizeSession.startX;
                const dy = (Number(event.clientY) || 0) - activeResizeSession.startY;
                const bounds = getPanelSizeBounds();
                const nextW = edges.left
                    ? Math.round(Math.min(bounds.maxWidth, Math.max(bounds.minWidth, activeResizeSession.startWidth - dx)))
                    : (preferredPanelSize?.width ?? null);
                const nextH = edges.bottom
                    ? Math.round(Math.min(bounds.maxHeight, Math.max(bounds.minHeight, activeResizeSession.startHeight + dy)))
                    : (preferredPanelSize?.height ?? null);
                activeResizeSession.didMove = true;
                activeResizeSession.currentSize = { width: nextW, height: nextH };
                preferredPanelSize = { width: nextW, height: nextH };
                applyPanelSizeStyles();
            });

            handleEl.addEventListener('pointerup', (event) => {
                if (!isMatchingResizePointer(event, handleEl)) return;
                endActiveResizeSession(true);
            });

            handleEl.addEventListener('pointercancel', (event) => {
                if (!isMatchingResizePointer(event, handleEl)) return;
                endActiveResizeSession(false);
            });

            handleEl.addEventListener('lostpointercapture', (event) => {
                if (!isMatchingResizePointer(event, handleEl)) return;
                // Unexpected capture loss without pointerup cancels the drag cleanly without a false commit.
                endActiveResizeSession(false);
            });

            handleEl.addEventListener('dblclick', (event) => {
                event.preventDefault();
                event.stopPropagation();
                if (!isDesktopViewport()) return;
                resetPanelSize();
            });

            handleEl.addEventListener('keydown', (event) => {
                if (!isDesktopViewport() || destroyed || !panelEl) return;
                if (event.key === 'Home') {
                    event.preventDefault();
                    resetPanelSize();
                    return;
                }
                const step = event.shiftKey ? 40 : 20;
                const rect = typeof panelEl.getBoundingClientRect === 'function'
                    ? panelEl.getBoundingClientRect()
                    : { width: 336, height: 420 };
                let nextW = preferredPanelSize?.width ?? Math.round(rect.width > 0 ? rect.width : 336);
                let nextH = preferredPanelSize?.height ?? Math.round(rect.height > 0 ? rect.height : 420);
                let handled = false;
                if (edges.left && event.key === 'ArrowLeft') {
                    nextW += step;
                    handled = true;
                } else if (edges.left && event.key === 'ArrowRight') {
                    nextW -= step;
                    handled = true;
                } else if (edges.bottom && event.key === 'ArrowDown') {
                    nextH += step;
                    handled = true;
                } else if (edges.bottom && event.key === 'ArrowUp') {
                    nextH -= step;
                    handled = true;
                }
                if (handled) {
                    event.preventDefault();
                    commitPanelSize({
                        width: edges.left ? nextW : (preferredPanelSize?.width ?? null),
                        height: edges.bottom ? nextH : (preferredPanelSize?.height ?? null)
                    });
                }
            });
        }

        function attachInlineHostToAnchor(rec) {
            if (!rec || !rec.host || !rec.anchorEl || !rec.anchorEl.isConnected) return false;
            applyInlineHostIsolationStyles(rec.host);
            const placement = rec.placement || 'append';
            const refNode = rec.referenceNode;
            if (placement === 'before' && refNode && refNode.parentNode === rec.anchorEl) {
                if (rec.host.parentNode !== rec.anchorEl || rec.host.nextSibling !== refNode) {
                    rec.anchorEl.insertBefore(rec.host, refNode);
                    return true;
                }
                return false;
            }
            if (placement === 'prepend') {
                if (rec.host.parentNode !== rec.anchorEl || rec.anchorEl.firstChild !== rec.host) {
                    rec.anchorEl.insertBefore(rec.host, rec.anchorEl.firstChild || null);
                    return true;
                }
                return false;
            }
            if (!rec.host.isConnected || rec.host.parentNode !== rec.anchorEl) {
                rec.anchorEl.appendChild(rec.host);
                return true;
            }
            return false;
        }

        function getVisibleAnswersForQuestion(question) {
            if (!question || !Array.isArray(question.answers)) return [];
            if (showFallbackStats) return question.answers;
            return question.answers.filter((a) => a.source !== ANSWER_SOURCES.FALLBACK);
        }

        function getUsefulVisibleAnswersForQuestion(question) {
            return getVisibleAnswersForQuestion(question).filter((a) => a.source !== ANSWER_SOURCES.INCORRECT);
        }

        function buildRootShadowDom() {
            rootHost = doc.createElement('div');
            rootHost.setAttribute(HOST_ATTRIBUTE, 'root');
            applyHostIsolationStyles(rootHost);

            shadowRoot = rootHost.attachShadow({ mode: 'closed' });
            shadowRoot.addEventListener('pointerdown', handleDocumentPointerDown, true);
            shadowRoot.addEventListener('mousedown', handleDocumentPointerDown, true);

            const styleEl = doc.createElement('style');
            styleEl.setAttribute('data-moodush-style', 'root');
            styleEl.textContent = scopedCss;
            shadowRoot.appendChild(styleEl);

            layerEl = doc.createElement('div');
            layerEl.className = 'ms-layer';
            layerEl.setAttribute('data-dock', dockPosition);

            liveRegionEl = doc.createElement('div');
            liveRegionEl.className = 'ms-sr-only';
            liveRegionEl.setAttribute('role', 'status');
            liveRegionEl.setAttribute('aria-live', 'polite');
            liveRegionEl.setAttribute('aria-atomic', 'true');
            layerEl.appendChild(liveRegionEl);

            backdropEl = doc.createElement('div');
            backdropEl.className = 'ms-backdrop';
            backdropEl.setAttribute('data-visible', 'false');
            backdropEl.addEventListener('click', () => {
                if (openPopoverQuestionId) {
                    closePopover({ restoreFocus: false });
                } else if (isOpen) {
                    closePanel({ restoreFocus: true });
                }
            });
            layerEl.appendChild(backdropEl);

            // Optional restore pill (data-visible="false" by default in exam-stealth mode)
            restorePillBtn = doc.createElement('button');
            restorePillBtn.type = 'button';
            restorePillBtn.className = 'ms-restore-pill';
            restorePillBtn.setAttribute('data-testid', 'restore-wands-pill');
            restorePillBtn.setAttribute('data-visible', 'false');
            const restoreTitle = opts.hotkeyHint
                ? ('Показать палочку (' + opts.hotkeyHint + ')')
                : 'Показать палочку';
            restorePillBtn.setAttribute('title', restoreTitle);
            restorePillBtn.setAttribute('aria-label', restoreTitle);
            restorePillBtn.appendChild(createSvgIcon(doc, 'wand', 'ms-icon--xs'));
            const restoreLabel = doc.createElement('span');
            restoreLabel.textContent = 'Показать';
            restorePillBtn.appendChild(restoreLabel);
            restorePillBtn.addEventListener('click', () => {
                setHidden(false);
                if (typeof opts.onToggleWandsVisibility === 'function') {
                    opts.onToggleWandsVisibility(false, { source: 'restore-pill', ui: api });
                }
            });
            layerEl.appendChild(restorePillBtn);

            // Portal Overlay Popover (for inline question triggers)
            popoverEl = doc.createElement('div');
            popoverEl.id = instanceId + '-popover';
            popoverEl.className = 'ms-popover';
            popoverEl.setAttribute('role', 'dialog');
            popoverEl.setAttribute('aria-modal', 'false');
            popoverEl.setAttribute('aria-label', 'Варианты ответов');
            popoverEl.setAttribute('data-testid', 'portal-popover');
            popoverEl.setAttribute('data-open', 'false');
            popoverEl.setAttribute('data-hidden', String(isHidden));

            const popHeader = doc.createElement('div');
            popHeader.className = 'ms-popover__header';

            popoverTitleEl = doc.createElement('div');
            popoverTitleEl.className = 'ms-popover__title';
            popoverTitleEl.setAttribute('data-testid', 'popover-title');

            popoverHeaderActionsEl = doc.createElement('div');
            popoverHeaderActionsEl.className = 'ms-popover__header-actions';

            popoverCloseBtn = doc.createElement('button');
            popoverCloseBtn.type = 'button';
            popoverCloseBtn.className = 'ms-icon-btn';
            popoverCloseBtn.setAttribute('data-testid', 'popover-close-btn');
            popoverCloseBtn.setAttribute('aria-label', 'Закрыть');
            popoverCloseBtn.setAttribute('title', 'Закрыть (Esc)');
            popoverCloseBtn.appendChild(createSvgIcon(doc, 'close', 'ms-icon--sm'));
            popoverCloseBtn.addEventListener('click', () => {
                closePopover({ restoreFocus: true });
            });

            popoverHeaderActionsEl.appendChild(popoverCloseBtn);
            popHeader.appendChild(popoverTitleEl);
            popHeader.appendChild(popoverHeaderActionsEl);

            popoverBodyEl = doc.createElement('div');
            popoverBodyEl.className = 'ms-popover__body';

            popoverMetaEl = doc.createElement('div');
            popoverMetaEl.className = 'ms-popover__meta';

            popoverStatusEl = doc.createElement('div');
            popoverStatusEl.className = 'ms-popover__status';
            popoverStatusEl.setAttribute('data-testid', 'popover-status');
            popoverStatusEl.setAttribute('role', 'status');
            popoverStatusEl.setAttribute('aria-live', 'polite');
            popoverStatusEl.style.display = 'none';

            popoverQuickWrap = doc.createElement('div');
            popoverQuickWrap.className = 'ms-quick-apply';
            popoverQuickWrap.setAttribute('data-testid', 'popover-quick-action');
            popoverQuickWrap.style.display = 'none';

            popoverApplyQuestionBtn = doc.createElement('button');
            popoverApplyQuestionBtn.type = 'button';
            popoverApplyQuestionBtn.className = 'ms-btn ms-btn--primary';
            popoverApplyQuestionBtn.setAttribute('data-testid', 'popover-apply-question-btn');
            popoverApplyQuestionBtn.addEventListener('click', () => {
                if (!openPopoverQuestionId) return;
                const q = questionsById.get(openPopoverQuestionId);
                if (q) triggerApplyQuestion(q);
            });

            popoverApplyQuestionStatus = doc.createElement('div');
            popoverApplyQuestionStatus.className = 'ms-quick-apply__status';
            popoverApplyQuestionStatus.setAttribute('data-testid', 'popover-apply-question-status');
            popoverApplyQuestionStatus.style.display = 'none';

            popoverUndoBtn = doc.createElement('button');
            popoverUndoBtn.type = 'button';
            popoverUndoBtn.className = 'ms-link-btn';
            popoverUndoBtn.setAttribute('data-testid', 'popover-undo-btn');
            popoverUndoBtn.textContent = 'Отменить';
            popoverUndoBtn.style.display = 'none';
            popoverUndoBtn.addEventListener('click', () => {
                if (!openPopoverQuestionId) return;
                const q = questionsById.get(openPopoverQuestionId);
                const qFeedback = questionApplyFeedbackById.get(openPopoverQuestionId);
                if (qFeedback?.batch) return runUndoOperation(qFeedback.batch);
                if (q && qFeedback && qFeedback.canUndo && qFeedback.undoToken) {
                    runUndoOperation({
                        scope: qFeedback.singleAnswer ? 'answer' : 'question',
                        questionId: q.id,
                        questionIds: [q.id],
                        question: q.raw,
                        result: qFeedback.result,
                        undoToken: qFeedback.undoToken
                    });
                }
            });

            popoverQuickWrap.appendChild(popoverApplyQuestionBtn);
            popoverQuickWrap.appendChild(popoverApplyQuestionStatus);
            popoverQuickWrap.appendChild(popoverUndoBtn);

            popoverErrorEl = doc.createElement('div');
            popoverErrorEl.className = 'ms-card__error';
            popoverErrorEl.style.display = 'none';

            popoverListEl = doc.createElement('ul');
            popoverListEl.className = 'ms-answers';
            popoverListEl.setAttribute('data-testid', 'popover-answers');

            popoverShowMoreBtn = doc.createElement('button');
            popoverShowMoreBtn.type = 'button';
            popoverShowMoreBtn.className = 'ms-show-more-btn';
            popoverShowMoreBtn.setAttribute('data-testid', 'popover-show-more');
            popoverShowMoreBtn.style.display = 'none';
            popoverShowMoreBtn.addEventListener('click', () => {
                if (!openPopoverQuestionId) return;
                if (expandedAnswerLists.has(openPopoverQuestionId)) {
                    expandedAnswerLists.delete(openPopoverQuestionId);
                } else {
                    expandedAnswerLists.add(openPopoverQuestionId);
                }
                const q = questionsById.get(openPopoverQuestionId);
                if (q) {
                    renderPopoverContent(q);
                    const cardRec = cardMap.get(q.id);
                    if (cardRec) updateCardAnswers(cardRec, q);
                    repositionPopover();
                }
            });

            popoverBodyEl.appendChild(popoverMetaEl);
            popoverBodyEl.appendChild(popoverStatusEl);
            popoverBodyEl.appendChild(popoverQuickWrap);
            popoverBodyEl.appendChild(popoverErrorEl);
            popoverBodyEl.appendChild(popoverListEl);
            popoverBodyEl.appendChild(popoverShowMoreBtn);

            popoverEl.appendChild(popHeader);
            popoverEl.appendChild(popoverBodyEl);
            layerEl.appendChild(popoverEl);

            if (shouldMountSidebarDom()) {
                ensureSidebarMounted();
            }

            shadowRoot.appendChild(layerEl);
        }

        function shouldMountSidebarDom() {
            return displayMode === 'sidebar';
        }

        function unmountSidebarDom() {
            closeReplaceConfirm();
            endActiveResizeSession(false);
            clearFocusedCardHighlight();
            if (toggleBtn && toggleBtn.parentNode) {
                toggleBtn.parentNode.removeChild(toggleBtn);
            }
            if (panelEl && panelEl.parentNode) {
                panelEl.parentNode.removeChild(panelEl);
            }
            cardMap.clear();
            if (cardsContainerEl) {
                cardsContainerEl.replaceChildren();
            }
        }

        function ensureSidebarMounted() {
            if (destroyed || !layerEl || !shouldMountSidebarDom()) return false;
            if (!sidebarBuilt) {
                sidebarBuilt = true;

                // Collapsed 3-4px stealth vertical edge strip
                toggleBtn = doc.createElement('button');
                toggleBtn.type = 'button';
                toggleBtn.className = 'ms-toggle';
                toggleBtn.setAttribute('data-testid', 'stick-toggle');
                toggleBtn.setAttribute('aria-controls', instanceId + '-panel');
                toggleBtn.setAttribute('aria-expanded', String(isOpen));
                toggleBtn.setAttribute('aria-label', 'Открыть панель ответов');

                toggleIconWrap = doc.createElement('span');
                toggleIconWrap.className = 'ms-toggle__icon';
                toggleIconWrap.appendChild(createSvgIcon(doc, 'wand'));

                toggleStatusDot = doc.createElement('span');
                toggleStatusDot.className = 'ms-toggle__status-dot';
                toggleStatusDot.setAttribute('aria-hidden', 'true');

                toggleBadge = doc.createElement('span');
                toggleBadge.className = 'ms-toggle__badge';
                toggleBadge.setAttribute('data-testid', 'stick-toggle-badge');
                toggleBadge.textContent = '';

                toggleBtn.appendChild(toggleIconWrap);
                toggleBtn.appendChild(toggleStatusDot);
                toggleBtn.appendChild(toggleBadge);
                toggleBtn.addEventListener('click', () => {
                    togglePanel();
                });

                // Main Quiet Sheet Panel
                panelEl = doc.createElement('section');
                panelEl.id = instanceId + '-panel';
                panelEl.className = 'ms-panel';
                panelEl.setAttribute('role', 'dialog');
                panelEl.setAttribute('aria-modal', 'false');
                panelEl.setAttribute('aria-label', 'Ответы');
                panelEl.setAttribute('data-testid', 'stick-panel');
                panelEl.setAttribute('data-open', String(isOpen));
                panelEl.setAttribute('data-hidden', String(isHidden));

                const sheetHandle = doc.createElement('div');
                sheetHandle.className = 'ms-panel__sheet-handle';
                sheetHandle.setAttribute('aria-hidden', 'true');
                panelEl.appendChild(sheetHandle);

                // Compact 40px Single-Row Header: "Ответы 4/5" + "Применить всё" + Search + "–"
                const headerEl = doc.createElement('header');
                headerEl.className = 'ms-header';

                const headerLeft = doc.createElement('div');
                headerLeft.className = 'ms-header__left';

                const titleEl = doc.createElement('h2');
                titleEl.className = 'ms-header__title';
                titleEl.textContent = 'Ответы';

                headerCountEl = doc.createElement('span');
                headerCountEl.className = 'ms-header__count';
                headerCountEl.setAttribute('data-testid', 'header-count');
                headerCountEl.textContent = '';

                headerLeft.appendChild(titleEl);
                headerLeft.appendChild(headerCountEl);

                headerActionsEl = doc.createElement('div');
                headerActionsEl.className = 'ms-header__actions';

                headerBulkRowEl = doc.createElement('div');
                headerBulkRowEl.className = 'ms-header-bulk-row';
                headerBulkRowEl.setAttribute('data-testid', 'header-bulk-row');
                headerBulkRowEl.setAttribute('data-visible', 'false');

                applyAllBtn = doc.createElement('button');
                applyAllBtn.type = 'button';
                applyAllBtn.className = 'ms-apply-all-btn';
                applyAllBtn.setAttribute('data-testid', 'apply-all-btn');
                applyAllBtn.setAttribute('title', 'Вставить проверенные ответы');
                applyAllBtn.textContent = 'Применить пустые';
                applyAllBtn.addEventListener('click', () => {
                    const variant = applyAllBtn.getAttribute('data-variant');
                    if (variant === 'replace') {
                        openReplaceConfirm();
                    } else {
                        const emptyPlan = buildFrozenTargetPlan(getBulkApplyTargetQuestions());
                        triggerApplyAll({ replaceFilled: false, targetPlan: emptyPlan });
                    }
                });

                replaceAllBtn = doc.createElement('button');
                replaceAllBtn.type = 'button';
                replaceAllBtn.className = 'ms-replace-btn';
                replaceAllBtn.setAttribute('data-testid', 'replace-all-btn');
                replaceAllBtn.setAttribute('title', 'Заменить заполненные и пустые проверенными ответами');
                replaceAllBtn.style.display = 'none';
                replaceAllBtn.addEventListener('click', () => {
                    openReplaceConfirm();
                });

                searchToggleBtn = doc.createElement('button');
                searchToggleBtn.type = 'button';
                searchToggleBtn.className = 'ms-icon-btn';
                searchToggleBtn.setAttribute('data-testid', 'search-toggle-btn');
                searchToggleBtn.setAttribute('title', 'Поиск и фильтры');
                searchToggleBtn.setAttribute('aria-label', 'Поиск и фильтры');
                searchToggleBtn.setAttribute('aria-pressed', 'false');
                searchToggleBtn.appendChild(createSvgIcon(doc, 'search', 'ms-icon--sm'));
                searchToggleBtn.addEventListener('click', () => {
                    searchManuallyToggled = !searchManuallyToggled;
                    updateToolbarVisibility();
                    if (searchManuallyToggled && searchInput && typeof searchInput.focus === 'function') {
                        searchInput.focus();
                    }
                });

                closeBtn = doc.createElement('button');
                closeBtn.type = 'button';
                closeBtn.className = 'ms-icon-btn';
                closeBtn.setAttribute('data-testid', 'collapse-panel-btn');
                closeBtn.setAttribute('title', 'Свернуть в полоску (Esc)');
                closeBtn.setAttribute('aria-label', 'Свернуть в полоску');
                closeBtn.appendChild(createSvgIcon(doc, 'minus', 'ms-icon--sm'));
                closeBtn.addEventListener('click', () => {
                    closeReplaceConfirm();
                    closePanel({ restoreFocus: true });
                });

                headerActionsEl.appendChild(applyAllBtn);
                headerActionsEl.appendChild(replaceAllBtn);
                headerActionsEl.appendChild(searchToggleBtn);
                headerActionsEl.appendChild(closeBtn);

                headerEl.appendChild(headerLeft);
                headerEl.appendChild(headerActionsEl);
                panelEl.appendChild(headerEl);
                panelEl.appendChild(headerBulkRowEl);

                // Compact Inline Replace Confirmation Bar (directly under header, non-modal)
                replaceConfirmBarEl = doc.createElement('div');
                replaceConfirmBarEl.className = 'ms-confirm-bar';
                replaceConfirmBarEl.setAttribute('data-testid', 'replace-confirm-bar');
                replaceConfirmBarEl.setAttribute('data-open', 'false');
                replaceConfirmBarEl.setAttribute('role', 'region');
                replaceConfirmBarEl.setAttribute('aria-label', 'Подтверждение замены ответов');

                replaceConfirmTitleEl = doc.createElement('div');
                replaceConfirmTitleEl.className = 'ms-confirm-bar__title';
                replaceConfirmTitleEl.setAttribute('data-testid', 'replace-confirm-title');

                replaceConfirmSubEl = doc.createElement('div');
                replaceConfirmSubEl.className = 'ms-confirm-bar__sub';
                replaceConfirmSubEl.textContent = 'Только проверенные · форма не отправляется';

                const replaceConfirmActions = doc.createElement('div');
                replaceConfirmActions.className = 'ms-confirm-bar__actions';

                replaceConfirmBtn = doc.createElement('button');
                replaceConfirmBtn.type = 'button';
                replaceConfirmBtn.className = 'ms-btn ms-btn--primary';
                replaceConfirmBtn.setAttribute('data-testid', 'confirm-replace-btn');
                replaceConfirmBtn.textContent = 'Заменить';
                replaceConfirmBtn.addEventListener('click', () => {
                    const plan = pendingReplacePlan;
                    closeReplaceConfirm();
                    if (plan && plan.targetPlan && plan.targetPlan.length > 0) {
                        triggerApplyAll({ replaceFilled: true, targetPlan: plan.targetPlan });
                    }
                });

                replaceCancelBtn = doc.createElement('button');
                replaceCancelBtn.type = 'button';
                replaceCancelBtn.className = 'ms-btn';
                replaceCancelBtn.setAttribute('data-testid', 'cancel-replace-btn');
                replaceCancelBtn.textContent = 'Отмена';
                replaceCancelBtn.addEventListener('click', () => {
                    closeReplaceConfirm();
                });

                replaceConfirmActions.appendChild(replaceConfirmBtn);
                replaceConfirmActions.appendChild(replaceCancelBtn);

                replaceConfirmBarEl.appendChild(replaceConfirmTitleEl);
                replaceConfirmBarEl.appendChild(replaceConfirmSubEl);
                replaceConfirmBarEl.appendChild(replaceConfirmActions);
                panelEl.appendChild(replaceConfirmBarEl);

                // Compact Actionable State Strip (hidden when ready/partial with questions)
                stateBannerEl = doc.createElement('div');
                stateBannerEl.className = 'ms-state-banner';
                stateBannerEl.setAttribute('data-testid', 'state-banner');
                stateBannerEl.setAttribute('data-compact-hidden', 'false');

                const bannerRow = doc.createElement('div');
                bannerRow.className = 'ms-state-banner__row';

                stateBannerIcon = doc.createElement('span');
                stateBannerIcon.className = 'ms-state-banner__icon';

                const bannerCopy = doc.createElement('div');
                bannerCopy.className = 'ms-state-banner__copy';

                stateBannerTitle = doc.createElement('div');
                stateBannerTitle.className = 'ms-state-banner__title';
                stateBannerTitle.setAttribute('data-testid', 'state-title');

                stateBannerDesc = doc.createElement('div');
                stateBannerDesc.className = 'ms-state-banner__desc';
                stateBannerDesc.setAttribute('data-testid', 'state-desc');

                stateBannerMeta = doc.createElement('div');
                stateBannerMeta.className = 'ms-state-banner__meta';
                stateBannerMeta.setAttribute('data-testid', 'state-meta');

                stateBannerErrors = doc.createElement('ul');
                stateBannerErrors.className = 'ms-state-banner__errors';
                stateBannerErrors.setAttribute('data-testid', 'state-errors');

                bannerCopy.appendChild(stateBannerTitle);
                bannerCopy.appendChild(stateBannerDesc);
                bannerCopy.appendChild(stateBannerMeta);
                bannerCopy.appendChild(stateBannerErrors);

                bannerRow.appendChild(stateBannerIcon);
                bannerRow.appendChild(bannerCopy);

                stateBannerActions = doc.createElement('div');
                stateBannerActions.className = 'ms-state-banner__actions';
                stateBannerActions.setAttribute('data-testid', 'state-actions');

                stateBannerEl.appendChild(bannerRow);
                stateBannerEl.appendChild(stateBannerActions);
                panelEl.appendChild(stateBannerEl);

                // Search & Filter Toolbar (only shown when > 6 questions or toggled via search icon)
                toolbarEl = doc.createElement('div');
                toolbarEl.className = 'ms-toolbar';
                toolbarEl.setAttribute('data-testid', 'stick-toolbar');
                toolbarEl.setAttribute('data-visible', 'false');

                searchInput = doc.createElement('input');
                searchInput.type = 'search';
                searchInput.className = 'ms-search';
                searchInput.setAttribute('data-testid', 'search-input');
                searchInput.setAttribute('placeholder', 'Поиск по вопросам и ответам…');
                searchInput.setAttribute('aria-label', 'Поиск по вопросам и ответам');
                searchInput.setAttribute('autocomplete', 'off');
                searchInput.addEventListener('input', () => {
                    searchQuery = searchInput.value;
                    applyFiltersToCards();
                });
                toolbarEl.appendChild(searchInput);

                tabsEl = doc.createElement('div');
                tabsEl.className = 'ms-tabs';
                tabsEl.setAttribute('role', 'group');
                tabsEl.setAttribute('aria-label', 'Фильтр вопросов');

                const filterDefs = [
                    { id: 'all', label: 'Все' },
                    { id: 'answered', label: 'С ответом' },
                    { id: 'missing', label: 'Вручную' },
                    { id: 'similar', label: 'Похожие' },
                    { id: 'errors', label: 'Ошибки' }
                ];

                filterButtons.clear();
                filterDefs.forEach((def) => {
                    const btn = doc.createElement('button');
                    btn.type = 'button';
                    btn.className = 'ms-tab';
                    btn.setAttribute('data-filter', def.id);
                    btn.setAttribute('aria-pressed', String(def.id === activeFilter));
                    const lbl = doc.createElement('span');
                    lbl.textContent = def.label;
                    const cnt = doc.createElement('span');
                    cnt.className = 'ms-tab__count';
                    cnt.textContent = '0';
                    btn.appendChild(lbl);
                    btn.appendChild(cnt);
                    btn.addEventListener('click', () => {
                        setFilter(def.id);
                    });
                    filterButtons.set(def.id, { btn, countEl: cnt });
                    tabsEl.appendChild(btn);
                });

                toolbarEl.appendChild(tabsEl);
                panelEl.appendChild(toolbarEl);

                // Scrollable Body
                bodyEl = doc.createElement('div');
                bodyEl.className = 'ms-body';
                bodyEl.setAttribute('data-testid', 'stick-body');

                emptyBoxEl = doc.createElement('div');
                emptyBoxEl.className = 'ms-empty-box';
                emptyBoxEl.setAttribute('data-testid', 'empty-box');
                emptyBoxTitle = doc.createElement('div');
                emptyBoxTitle.className = 'ms-empty-box__title';
                emptyBoxDesc = doc.createElement('div');
                emptyBoxDesc.className = 'ms-empty-box__desc';
                emptyBoxEl.appendChild(emptyBoxTitle);
                emptyBoxEl.appendChild(emptyBoxDesc);

                cardsContainerEl = doc.createElement('div');
                cardsContainerEl.className = 'ms-cards';
                cardsContainerEl.setAttribute('data-testid', 'cards-container');

                bodyEl.appendChild(emptyBoxEl);
                bodyEl.appendChild(cardsContainerEl);
                panelEl.appendChild(bodyEl);

                // Stealth 1-line Update Notice Bar (strictly inside open .ms-panel, above .ms-footer)
                updateNoticeBarEl = doc.createElement('div');
                updateNoticeBarEl.className = 'ms-update-bar';
                updateNoticeBarEl.setAttribute('data-testid', 'update-notice-bar');
                updateNoticeBarEl.setAttribute('data-visible', 'false');
                updateNoticeBarEl.setAttribute('aria-hidden', 'true');
                updateNoticeBarEl.setAttribute('role', 'status');
                updateNoticeBarEl.setAttribute('aria-live', 'polite');

                updateNoticeTextEl = doc.createElement('span');
                updateNoticeTextEl.className = 'ms-update-bar__text';
                updateNoticeTextEl.setAttribute('data-testid', 'update-notice-text');

                const updateSepEl = doc.createElement('span');
                updateSepEl.className = 'ms-update-bar__sep';
                updateSepEl.setAttribute('aria-hidden', 'true');
                updateSepEl.textContent = '·';

                updateNoticeLinkEl = doc.createElement('a');
                updateNoticeLinkEl.className = 'ms-update-bar__link';
                updateNoticeLinkEl.setAttribute('data-testid', 'update-notice-link');
                updateNoticeLinkEl.setAttribute('href', '#');
                updateNoticeLinkEl.setAttribute('target', '_blank');
                updateNoticeLinkEl.setAttribute('rel', 'noopener noreferrer');
                updateNoticeLinkEl.textContent = 'Скачать';

                updateNoticeDismissBtn = doc.createElement('button');
                updateNoticeDismissBtn.type = 'button';
                updateNoticeDismissBtn.className = 'ms-update-bar__dismiss';
                updateNoticeDismissBtn.setAttribute('data-testid', 'update-notice-dismiss');
                updateNoticeDismissBtn.setAttribute('aria-label', 'Скрыть уведомление для этой версии');
                updateNoticeDismissBtn.setAttribute('title', 'Скрыть уведомление для этой версии');
                updateNoticeDismissBtn.textContent = '×';
                updateNoticeDismissBtn.addEventListener('click', () => {
                    const dismissedVersion = updateInfo ? updateInfo.latestVersion : '';
                    updateInfo = null;
                    renderUpdateNoticeBar();
                    if (dismissedVersion && typeof opts.onDismissUpdate === 'function') {
                        opts.onDismissUpdate(dismissedVersion, { ui: api });
                    }
                });

                updateNoticeBarEl.appendChild(updateNoticeTextEl);
                updateNoticeBarEl.appendChild(updateSepEl);
                updateNoticeBarEl.appendChild(updateNoticeLinkEl);
                updateNoticeBarEl.appendChild(updateNoticeDismissBtn);
                panelEl.appendChild(updateNoticeBarEl);

                // Compact 1-line Footer
                footerEl = doc.createElement('footer');
                footerEl.className = 'ms-footer';

                const statusWrap = doc.createElement('div');
                statusWrap.className = 'ms-footer__status-wrap';

                footerStatusEl = doc.createElement('span');
                footerStatusEl.className = 'ms-footer__status';
                footerStatusEl.setAttribute('role', 'status');
                footerStatusEl.setAttribute('aria-live', 'polite');
                footerStatusEl.setAttribute('data-testid', 'apply-all-status');

                footerUndoBtn = doc.createElement('button');
                footerUndoBtn.type = 'button';
                footerUndoBtn.className = 'ms-link-btn';
                footerUndoBtn.setAttribute('data-testid', 'footer-undo-btn');
                footerUndoBtn.textContent = 'Отменить';
                footerUndoBtn.style.display = 'none';
                footerUndoBtn.addEventListener('click', () => {
                    if (lastUndoContext && typeof lastUndoContext.run === 'function') {
                        lastUndoContext.run();
                    }
                });

                statusWrap.appendChild(footerStatusEl);
                statusWrap.appendChild(footerUndoBtn);

                const footerRight = doc.createElement('div');
                footerRight.className = 'ms-footer__right';

                footerResetSizeBtn = doc.createElement('button');
                footerResetSizeBtn.type = 'button';
                footerResetSizeBtn.className = 'ms-footer__reset-size';
                footerResetSizeBtn.setAttribute('data-testid', 'reset-size-btn');
                footerResetSizeBtn.textContent = 'Сбросить размер';
                footerResetSizeBtn.style.display = 'none';
                footerResetSizeBtn.addEventListener('click', () => {
                    resetPanelSize();
                });

                footerHintEl = doc.createElement('span');
                footerHintEl.className = 'ms-footer__hint';
                footerHintEl.setAttribute('data-testid', 'footer-hotkey-hint');
                footerHotkeyKbdEl = doc.createElement('kbd');
                footerHotkeyKbdEl.className = 'ms-kbd';
                footerHotkeyKbdEl.textContent = formatHotkeyDisplay(hotkeyHint);
                const hideText = doc.createElement('span');
                hideText.textContent = 'скрыть';
                footerHintEl.appendChild(footerHotkeyKbdEl);
                footerHintEl.appendChild(hideText);

                footerRight.appendChild(footerResetSizeBtn);
                footerRight.appendChild(footerHintEl);

                footerEl.appendChild(statusWrap);
                footerEl.appendChild(footerRight);
                panelEl.appendChild(footerEl);

                if (!opts.inlineOnly) {
                    resizeHandleW = doc.createElement('div');
                    resizeHandleW.className = 'ms-resize-handle ms-resize-handle--w';
                    resizeHandleW.setAttribute('role', 'separator');
                    resizeHandleW.setAttribute('aria-orientation', 'vertical');
                    resizeHandleW.setAttribute('aria-label', 'Изменить ширину панели');
                    resizeHandleW.setAttribute('tabindex', '0');
                    resizeHandleW.setAttribute('data-testid', 'resize-handle-w');
                    resizeHandleW.setAttribute('title', 'Потяните для изменения ширины (двойной клик — сбросить)');

                    resizeHandleS = doc.createElement('div');
                    resizeHandleS.className = 'ms-resize-handle ms-resize-handle--s';
                    resizeHandleS.setAttribute('role', 'separator');
                    resizeHandleS.setAttribute('aria-orientation', 'horizontal');
                    resizeHandleS.setAttribute('aria-label', 'Изменить высоту панели');
                    resizeHandleS.setAttribute('tabindex', '0');
                    resizeHandleS.setAttribute('data-testid', 'resize-handle-s');
                    resizeHandleS.setAttribute('title', 'Потяните для изменения высоты (двойной клик — сбросить)');

                    resizeHandleSW = doc.createElement('div');
                    resizeHandleSW.className = 'ms-resize-handle ms-resize-handle--sw';
                    resizeHandleSW.setAttribute('role', 'separator');
                    resizeHandleSW.setAttribute('aria-label', 'Изменить размер панели');
                    resizeHandleSW.setAttribute('tabindex', '0');
                    resizeHandleSW.setAttribute('data-testid', 'resize-handle-sw');
                    resizeHandleSW.setAttribute('title', 'Потяните за угол для изменения размера (Home или двойной клик — сбросить)');
                    resizeHandleSW.appendChild(createSvgIcon(doc, 'resize-grip'));

                    attachResizeHandleEvents(resizeHandleW, { left: true, bottom: false });
                    attachResizeHandleEvents(resizeHandleS, { left: false, bottom: true });
                    attachResizeHandleEvents(resizeHandleSW, { left: true, bottom: true });

                    panelEl.appendChild(resizeHandleW);
                    panelEl.appendChild(resizeHandleS);
                    panelEl.appendChild(resizeHandleSW);
                }
            }

            if (toggleBtn && toggleBtn.parentNode !== layerEl) {
                layerEl.insertBefore(toggleBtn, restorePillBtn || popoverEl || null);
            }
            if (panelEl && panelEl.parentNode !== layerEl) {
                layerEl.insertBefore(panelEl, popoverEl || null);
            }
            applyPanelSizeStyles();
            return true;
        }

        function ensureMounted() {
            if (destroyed) return false;
            if (!rootHost) buildRootShadowDom();
            const target = getTargetContainer();
            if (!target) return false;
            let healed = false;
            if (!rootHost.isConnected) {
                applyHostIsolationStyles(rootHost);
                target.appendChild(rootHost);
                healed = true;
            }

            inlineTriggers.forEach((rec) => {
                if (attachInlineHostToAnchor(rec)) {
                    healed = true;
                }
            });

            syncThemeAttributes();
            return healed || rootHost.isConnected;
        }

        function getBulkApplyTargetQuestions() {
            return questions.filter((q) => !q.validationError && !q.manualOnly && q.canApplyEmpty && (q.raw.popularityEligible || getQuestionVerifiedAnswers(q).length > 0));
        }

        function getReplaceableFilledQuestions() {
            return questions.filter((q) => !q.validationError && !q.manualOnly && q.canReplaceFilled && getQuestionVerifiedAnswers(q).length > 0);
        }

        function getAllReplaceableVerifiedQuestions() {
            return questions.filter((q) => !q.validationError && !q.manualOnly && (q.canApplyEmpty || q.canReplaceFilled) && getQuestionVerifiedAnswers(q).length > 0);
        }

        function computeStatsSummary() {
            const total = questions.length;
            let answered = 0;
            let verified = 0;
            let unverifiedOnly = 0;
            let applyableVerified = 0;
            let replaceableFilled = 0;
            let totalReplaceable = 0;
            let alreadyMatchedVerified = 0;
            let missing = 0;
            let similar = 0;
            let errors = 0;

            questions.forEach((q) => {
                const visibleAnswers = getVisibleAnswersForQuestion(q);
                const usefulAnswers = getUsefulVisibleAnswersForQuestion(q);
                if (q.validationError) {
                    errors += 1;
                }
                if (usefulAnswers.length > 0 && !q.validationError) {
                    answered += 1;
                } else if (!q.validationError) {
                    missing += 1;
                }
                const hasVerified = !q.validationError && visibleAnswers.some((a) => a.source === ANSWER_SOURCES.VERIFIED);
                if (hasVerified) {
                    verified += 1;
                    if (q.isGroupedBlanks && Array.isArray(q.memberPlans) && q.memberPlans.length > 0) {
                        let emptyUnits = 0;
                        let replaceUnits = 0;
                        q.memberPlans.forEach((mp) => {
                            if (mp.canApplyEmpty) {
                                emptyUnits += 1;
                            } else if (mp.canReplaceFilled) {
                                replaceUnits += 1;
                            }
                        });
                        applyableVerified += emptyUnits;
                        replaceableFilled += replaceUnits;
                        totalReplaceable += emptyUnits + replaceUnits;
                        if (emptyUnits === 0 && replaceUnits === 0 && q.alreadyMatchesVerified) {
                            alreadyMatchedVerified += 1;
                        }
                    } else {
                        const isEmpty = Boolean(q.canApplyEmpty);
                        const isReplace = Boolean(q.canReplaceFilled);
                        if (isEmpty) {
                            applyableVerified += 1;
                        }
                        if (isReplace) {
                            replaceableFilled += 1;
                        }
                        if (isEmpty || isReplace) {
                            totalReplaceable += 1;
                        } else if (q.alreadyMatchesVerified) {
                            alreadyMatchedVerified += 1;
                        }
                    }
                } else if (usefulAnswers.length > 0 && !q.validationError) {
                    unverifiedOnly += 1;
                    if (q.raw.popularityEligible && q.canApplyEmpty) applyableVerified += 1;
                }
                if (q.kind === 'similar') {
                    similar += 1;
                }
            });

            return {
                total,
                answered,
                verified,
                unverifiedOnly,
                applyableVerified,
                replaceableFilled,
                alreadyMatchedVerified,
                totalReplaceable,
                missing,
                similar,
                errors
            };
        }

        function getGroupedVerifiedProgress(question) {
            const quickInfo = getQuestionQuickApplyInfo(question);
            const total = quickInfo ? quickInfo.count : 0;
            if (!total) return { matched: 0, total: 0 };
            if (question.isGroupedBlanks && Array.isArray(question.memberPlans) && question.memberPlans.length > 0) {
                let matched = 0;
                question.memberPlans.forEach((mp) => {
                    const slotVerified = quickInfo.targets.filter((a) => (
                        (mp.questionId && a.slotQuestionId === mp.questionId)
                        || (mp.questionKey && a.slotQuestionKey === mp.questionKey)
                    ));
                    if (!slotVerified.length) return;
                    const fbMatched = slotVerified.some((a) => {
                        const fb = applyFeedbackByKey.get(question.id + '::' + a.id);
                        return fb && fb.status === 'ok';
                    });
                    if (mp.alreadyMatchesVerified || fbMatched) {
                        matched += 1;
                    }
                });
                return { matched, total };
            }
            let fbCount = 0;
            quickInfo.targets.forEach((a) => {
                const fb = applyFeedbackByKey.get(question.id + '::' + a.id);
                if (fb && fb.status === 'ok') fbCount += 1;
            });
            return {
                matched: question.alreadyMatchesVerified ? total : fbCount,
                total
            };
        }

        function getQuestionVerifiedAnswers(question) {
            if (!question || question.validationError) return [];
            return getVisibleAnswersForQuestion(question).filter((a) => a.source === ANSWER_SOURCES.VERIFIED);
        }

        function getQuestionQuickApplyInfo(question) {
            const verifiedAnswers = getQuestionVerifiedAnswers(question);
            if (!verifiedAnswers.length) return null;
            const targets = question.allowsMultipleAnswers ? verifiedAnswers : [verifiedAnswers[0]];
            return {
                mode: 'verified',
                targets,
                count: targets.length
            };
        }

        function closeReplaceConfirm() {
            isReplaceConfirmOpen = false;
            pendingReplacePlan = null;
            if (replaceConfirmBarEl) {
                setAttrIfChanged(replaceConfirmBarEl, 'data-open', 'false');
            }
        }

        function isSidebarDisabled() {
            return Boolean(opts.inlineOnly || displayMode === 'popover');
        }

        function createScreenshotButton(onClick) {
            const btn = doc.createElement('button');
            btn.type = 'button';
            btn.className = 'ms-shot-btn';
            btn.setAttribute('data-testid', 'screenshot-question-btn');
            btn.setAttribute('aria-label', 'Скопировать скриншот вопроса');
            btn.setAttribute('title', 'Скриншот вопроса в буфер');
            btn.appendChild(createSvgIcon(doc, 'camera', 'ms-icon--xs'));
            btn.addEventListener('click', (event) => {
                event.stopPropagation();
                onClick(btn, event);
            });
            return btn;
        }

        function setPopoverStatusMessage(text, tone) {
            if (!popoverStatusEl) return;
            if (!text) {
                popoverScreenshotFeedback = null;
                popoverStatusEl.style.display = 'none';
                setTextIfChanged(popoverStatusEl, '');
                return;
            }
            popoverScreenshotFeedback = { text: String(text), tone: tone || 'ok' };
            popoverStatusEl.style.display = 'block';
            setAttrIfChanged(popoverStatusEl, 'data-tone', popoverScreenshotFeedback.tone);
            setTextIfChanged(popoverStatusEl, popoverScreenshotFeedback.text);
        }

        function triggerScreenshotQuestion(question, btnEl, sourceView, clickEvent) {
            if (destroyed || !question || !btnEl || btnEl.disabled) return;
            const restoreBtn = (status) => {
                if (!btnEl || destroyed) return;
                btnEl.disabled = false;
                btnEl.removeAttribute('data-loading');
                if (status === 'ok') {
                    btnEl.setAttribute('data-status', 'ok');
                    btnEl.replaceChildren(createSvgIcon(doc, 'check', 'ms-icon--xs'));
                } else if (status === 'error') {
                    btnEl.setAttribute('data-status', 'error');
                    btnEl.replaceChildren(createSvgIcon(doc, 'camera', 'ms-icon--xs'));
                } else {
                    btnEl.removeAttribute('data-status');
                    btnEl.replaceChildren(createSvgIcon(doc, 'camera', 'ms-icon--xs'));
                }
                if (status === 'ok' || status === 'error') {
                    setTimeout(() => {
                        if (destroyed || !btnEl) return;
                        btnEl.removeAttribute('data-status');
                        btnEl.replaceChildren(createSvgIcon(doc, 'camera', 'ms-icon--xs'));
                    }, status === 'ok' ? 2000 : 2500);
                }
            };

            const reportOutcome = (res) => {
                if (destroyed) return;
                const ok = res === true || Boolean(res && typeof res === 'object' && res.ok === true);
                const msg = ok
                    ? String((res && typeof res === 'object' && res.message) || 'Скриншот скопирован')
                    : String((res && typeof res === 'object' && res.message) || 'Не удалось скопировать в буфер');
                restoreBtn(ok ? 'ok' : 'error');
                if (sourceView === 'popover' || openPopoverQuestionId === question.id) {
                    setPopoverStatusMessage(msg, ok ? 'ok' : 'error');
                }
                const holdMs = ok ? 2000 : 2800;
                applyAllFeedback = {
                    status: ok ? 'ok' : 'error',
                    text: msg,
                    isScreenshotFeedback: true,
                    expiresAt: Date.now() + holdMs
                };
                renderHeaderAndFooter();
                announce(msg);
                if (screenshotStatusTimer) {
                    clearTimeout(screenshotStatusTimer);
                    screenshotStatusTimer = null;
                }
                screenshotStatusTimer = setTimeout(() => {
                    screenshotStatusTimer = null;
                    if (destroyed) return;
                    if (applyAllFeedback && applyAllFeedback.text === msg) {
                        applyAllFeedback = null;
                        renderHeaderAndFooter();
                    }
                    if (popoverScreenshotFeedback && popoverScreenshotFeedback.text === msg) {
                        setPopoverStatusMessage('', '');
                    }
                }, holdMs);
            };

            if (typeof opts.onScreenshotQuestion !== 'function') {
                reportOutcome({ ok: false, reason: 'unavailable', message: 'Скриншот недоступен на этой странице' });
                return;
            }

            btnEl.disabled = true;
            btnEl.setAttribute('data-loading', 'true');
            btnEl.removeAttribute('data-status');
            btnEl.replaceChildren(createSvgIcon(doc, 'spinner', 'ms-icon--xs'));

            try {
                const res = opts.onScreenshotQuestion({
                    questionId: question.id,
                    questionKey: question.questionKey || question.id,
                    frameId: question.frameId || '',
                    domId: question.domId || '',
                    instanceKey: question.instanceKey || '',
                    question: question.raw,
                    normalizedQuestion: question,
                    isTrusted: Boolean(clickEvent && clickEvent.isTrusted === true),
                    sourceView: sourceView || 'card',
                    ui: api
                });
                if (res && typeof res.then === 'function') {
                    res.then(reportOutcome, (err) => {
                        reportOutcome({
                            ok: false,
                            reason: 'capture_error',
                            message: (err && err.message) ? String(err.message) : 'Не удалось скопировать в буфер'
                        });
                    });
                } else {
                    reportOutcome(res);
                }
            } catch (err) {
                reportOutcome({
                    ok: false,
                    reason: 'capture_error',
                    message: (err && err.message) ? String(err.message) : 'Не удалось скопировать в буфер'
                });
            }
        }

        function buildFrozenTargetPlan(list, options) {
            const replaceFilled = Boolean(options && options.replaceFilled === true);
            const entries = [];
            (Array.isArray(list) ? list : []).forEach((q) => {
                if (q.isGroupedBlanks && Array.isArray(q.memberPlans) && q.memberPlans.length > 0) {
                    q.memberPlans.forEach((mp) => {
                        const eligible = replaceFilled
                            ? Boolean(mp.canApplyEmpty || mp.canReplaceFilled)
                            : Boolean(mp.canApplyEmpty);
                        if (!eligible) return;
                        entries.push({
                            instanceKey: mp.instanceKey || '',
                            questionId: mp.questionId || mp.questionKey || '',
                            groupQuestionId: q.id,
                            questionKey: mp.questionKey || '',
                            frameId: mp.frameId || q.frameId || '',
                            domId: mp.domId || q.domId || '',
                            stateSignature: mp.stateSignature || '',
                            targetAnswersFingerprint: mp.verifiedTargetsFingerprint || '',
                            action: mp.canApplyEmpty ? 'empty' : 'replace'
                        });
                    });
                    return;
                }
                entries.push({
                    instanceKey: q.instanceKey || '',
                    questionId: q.id,
                    questionKey: q.questionKey || q.id,
                    frameId: q.frameId || '',
                    domId: q.domId || '',
                    stateSignature: q.stateSignature || '',
                    targetAnswersFingerprint: q.verifiedTargetsFingerprint || '',
                    action: q.canApplyEmpty ? 'empty' : 'replace'
                });
            });
            return entries;
        }

        function openReplaceConfirm() {
            if (isApplyingAll || typeof opts.onApplyAll !== 'function') return;
            const combined = getAllReplaceableVerifiedQuestions();
            if (!combined.length) {
                closeReplaceConfirm();
                return;
            }
            const targetPlan = buildFrozenTargetPlan(combined, { replaceFilled: true });
            if (!targetPlan.length) {
                closeReplaceConfirm();
                return;
            }
            let emptyCount = 0;
            let replaceCount = 0;
            targetPlan.forEach((entry) => {
                if (entry.action === 'empty') emptyCount += 1;
                else replaceCount += 1;
            });
            const totalCount = targetPlan.length;
            pendingReplacePlan = {
                emptyCount,
                replaceCount,
                totalCount,
                targetPlan
            };
            isReplaceConfirmOpen = true;
            if (replaceConfirmTitleEl) {
                const titleText = emptyCount > 0 && replaceCount > 0
                    ? `Заполним ${emptyCount} ${pluralEmpty(emptyCount)}, заменим ${replaceCount} ${pluralFilled(replaceCount)}`
                    : (replaceCount > 0
                        ? `Заменим ${replaceCount} ${pluralFilled(replaceCount)}`
                        : `Заполним ${emptyCount} ${pluralEmpty(emptyCount)}`);
                setTextIfChanged(replaceConfirmTitleEl, titleText);
            }
            if (replaceConfirmBtn) {
                setTextIfChanged(replaceConfirmBtn, `Заменить (${totalCount})`);
            }
            if (replaceConfirmBarEl) {
                setAttrIfChanged(replaceConfirmBarEl, 'data-open', 'true');
            }
        }

        function renderHeaderAndFooter() {
            const summary = computeStatsSummary();
            if (headerCountEl) {
                if (summary.total > 0) {
                    setTextIfChanged(headerCountEl, `${summary.answered}/${summary.total}`);
                    const tooltip = `Проверено: ${summary.verified} · Непроверено: ${summary.unverifiedOnly} · Без ответа: ${summary.missing}`;
                    setAttrIfChanged(headerCountEl, 'title', tooltip);
                } else {
                    setTextIfChanged(headerCountEl, '');
                    setAttrIfChanged(headerCountEl, 'title', '');
                }
            }

            let useDedicatedBulkRow = false;
            if (applyAllBtn) {
                const hasHandler = typeof opts.onApplyAll === 'function';
                if (!hasHandler || summary.total === 0) {
                    applyAllBtn.style.display = 'none';
                    applyAllBtn.disabled = true;
                    if (replaceAllBtn) replaceAllBtn.style.display = 'none';
                } else {
                    applyAllBtn.style.display = 'inline-flex';
                    applyAllBtn.setAttribute('data-apply-mode', 'verified');
                    if (isApplyingAll) {
                        applyAllBtn.disabled = true;
                        setAttrIfChanged(applyAllBtn, 'data-variant', 'primary');
                        setTextIfChanged(applyAllBtn, 'Применяю…');
                        if (replaceAllBtn) replaceAllBtn.style.display = 'none';
                    } else if (summary.applyableVerified > 0) {
                        applyAllBtn.disabled = false;
                        setAttrIfChanged(applyAllBtn, 'data-variant', 'primary');
                        setTextIfChanged(applyAllBtn, `Применить пустые (${summary.applyableVerified})`);
                        setAttrIfChanged(applyAllBtn, 'title', questions.some(q => q.raw.popularityEligible) ? 'Вставить проверенные ответы и варианты по статистике в пустые поля' : 'Вставить проверенные ответы только в пустые вопросы');
                        if (replaceAllBtn) {
                            if (summary.replaceableFilled > 0) {
                                replaceAllBtn.style.display = 'inline-flex';
                                replaceAllBtn.disabled = false;
                                setTextIfChanged(replaceAllBtn, `Заменить (${summary.totalReplaceable})`);
                                useDedicatedBulkRow = true;
                            } else {
                                replaceAllBtn.style.display = 'none';
                            }
                        }
                    } else if (summary.replaceableFilled > 0) {
                        applyAllBtn.disabled = false;
                        setAttrIfChanged(applyAllBtn, 'data-variant', 'replace');
                        setTextIfChanged(applyAllBtn, `Заменить всё (${summary.replaceableFilled})`);
                        setAttrIfChanged(applyAllBtn, 'title', 'Заменить заполненные ответы проверенными (с подтверждением)');
                        if (replaceAllBtn) replaceAllBtn.style.display = 'none';
                    } else if (summary.verified > 0 && summary.alreadyMatchedVerified === summary.verified) {
                        applyAllBtn.disabled = true;
                        setAttrIfChanged(applyAllBtn, 'data-variant', 'done');
                        setTextIfChanged(applyAllBtn, 'Всё вставлено');
                        setAttrIfChanged(applyAllBtn, 'title', 'Все проверенные ответы уже совпадают с выбранными на странице');
                        if (replaceAllBtn) replaceAllBtn.style.display = 'none';
                    } else if (summary.verified > 0) {
                        applyAllBtn.disabled = true;
                        setAttrIfChanged(applyAllBtn, 'data-variant', 'empty');
                        setTextIfChanged(applyAllBtn, 'Нет доступных');
                        setAttrIfChanged(applyAllBtn, 'title', 'Остались заблокированные или составные вопросы — вставьте их вручную');
                        if (replaceAllBtn) replaceAllBtn.style.display = 'none';
                    } else {
                        applyAllBtn.disabled = true;
                        setAttrIfChanged(applyAllBtn, 'data-variant', 'empty');
                        setTextIfChanged(applyAllBtn, 'Применить пустые (0)');
                        setAttrIfChanged(applyAllBtn, 'title', 'Нет проверенных ответов для вставки');
                        if (replaceAllBtn) replaceAllBtn.style.display = 'none';
                    }
                }
            }

            if (headerBulkRowEl && headerActionsEl && applyAllBtn && replaceAllBtn) {
                if (useDedicatedBulkRow) {
                    if (applyAllBtn.parentNode !== headerBulkRowEl) headerBulkRowEl.appendChild(applyAllBtn);
                    if (replaceAllBtn.parentNode !== headerBulkRowEl) headerBulkRowEl.appendChild(replaceAllBtn);
                    setAttrIfChanged(headerBulkRowEl, 'data-visible', 'true');
                } else {
                    if (applyAllBtn.parentNode !== headerActionsEl) headerActionsEl.insertBefore(applyAllBtn, searchToggleBtn);
                    if (replaceAllBtn.parentNode !== headerActionsEl) headerActionsEl.insertBefore(replaceAllBtn, searchToggleBtn);
                    setAttrIfChanged(headerBulkRowEl, 'data-visible', 'false');
                }
            }

            if (searchToggleBtn) {
                searchToggleBtn.style.display = summary.total > 0 ? 'inline-flex' : 'none';
            }

            if (footerStatusEl) {
                if (applyAllFeedback && applyAllFeedback.text) {
                    setTextIfChanged(footerStatusEl, applyAllFeedback.text);
                    setAttrIfChanged(footerStatusEl, 'data-status', applyAllFeedback.status || 'ok');
                } else if (summary.total > 0) {
                    const statusText = summary.verified > 0
                        ? `Проверено ${summary.verified} из ${summary.total}`
                        : (summary.answered > 0
                            ? `Найдено ${summary.answered} из ${summary.total}`
                            : 'Ответов в базе пока нет');
                    setTextIfChanged(footerStatusEl, statusText);
                    setAttrIfChanged(footerStatusEl, 'data-status', 'idle');
                } else {
                    const meta = STATE_CATALOG[currentState.status] || STATE_CATALOG[STATES.INITIALIZING];
                    setTextIfChanged(footerStatusEl, meta.title);
                    setAttrIfChanged(footerStatusEl, 'data-status', 'idle');
                }
            }

            if (footerUndoBtn) {
                const canFooterUndo = Boolean(lastUndoContext && lastUndoContext.undoToken && typeof opts.onUndo === 'function');
                footerUndoBtn.style.display = canFooterUndo ? 'inline-block' : 'none';
            }

            if (footerHotkeyKbdEl) {
                setTextIfChanged(footerHotkeyKbdEl, formatHotkeyDisplay(hotkeyHint));
            }
        }

        function renderToggleState() {
            if (!toggleBtn) return;
            const meta = STATE_CATALOG[currentState.status] || STATE_CATALOG[STATES.INITIALIZING];
            const summary = computeStatsSummary();
            const sidebarOff = isSidebarDisabled();

            setAttrIfChanged(toggleBtn, 'data-tone', meta.tone);
            setAttrIfChanged(toggleBtn, 'aria-expanded', String(isOpen && !isHidden && !sidebarOff));
            const toggleHidden = Boolean(isHidden || isOpen || sidebarOff);
            setAttrIfChanged(toggleBtn, 'data-hidden', String(toggleHidden));

            const desiredIcon = meta.icon === 'spinner' ? 'spinner' : 'wand';
            if (toggleIconWrap.dataset.iconName !== desiredIcon) {
                toggleIconWrap.dataset.iconName = desiredIcon;
                toggleIconWrap.replaceChildren(createSvgIcon(doc, desiredIcon));
            }

            const labelText = `Открыть ответы (${summary.answered}/${summary.total})`;
            setAttrIfChanged(toggleBtn, 'aria-label', labelText);
            setAttrIfChanged(toggleBtn, 'title', labelText);
        }

        function renderUpdateNoticeBar() {
            if (!updateNoticeBarEl || !updateNoticeTextEl || !updateNoticeLinkEl) return;
            const shouldShow = Boolean(
                updateInfo
                && updateInfo.available
                && updateInfo.latestVersion
                && updateInfo.releaseUrl
                && isOpen
                && !isHidden
                && !isSidebarDisabled()
            );
            setAttrIfChanged(updateNoticeBarEl, 'data-visible', String(shouldShow));
            setAttrIfChanged(updateNoticeBarEl, 'aria-hidden', String(!shouldShow));
            if (shouldShow) {
                setTextIfChanged(updateNoticeTextEl, 'Доступна v' + updateInfo.latestVersion);
                setAttrIfChanged(updateNoticeLinkEl, 'href', updateInfo.releaseUrl);
            } else {
                setAttrIfChanged(updateNoticeLinkEl, 'href', '#');
            }
        }

        function renderVisibility() {
            if (!restorePillBtn || !popoverEl) return;
            const sidebarOff = isSidebarDisabled();
            syncNews(isOpen && !isHidden && !sidebarOff);
            const toggleHidden = Boolean(isHidden || isOpen || sidebarOff);
            if (toggleBtn) {
                setAttrIfChanged(toggleBtn, 'data-hidden', String(toggleHidden));
            }
            if (panelEl) {
                setAttrIfChanged(panelEl, 'data-hidden', String(isHidden || sidebarOff));
                setAttrIfChanged(panelEl, 'data-open', String(isOpen && !isHidden && !sidebarOff));
            }
            setAttrIfChanged(popoverEl, 'data-hidden', String(isHidden));
            setAttrIfChanged(popoverEl, 'data-open', String(Boolean(openPopoverQuestionId) && !isHidden));
            setAttrIfChanged(restorePillBtn, 'data-visible', String(isHidden && showRestorePill && !sidebarOff));

            const isNarrow = Boolean(win && Number(win.innerWidth) > 0 && win.innerWidth < 640);
            setAttrIfChanged(backdropEl, 'data-visible', String(!isHidden && isOpen && isNarrow && !sidebarOff));

            inlineTriggers.forEach((rec) => {
                if (rec.button) {
                    setAttrIfChanged(rec.button, 'data-hidden', String(isHidden));
                }
                if (rec.host) {
                    rec.host.style.setProperty('display', isHidden ? 'none' : 'inline-flex', 'important');
                }
            });

            applyPanelSizeStyles();
            renderUpdateNoticeBar();
        }

        function createActionButton(label, testId, variant, onClick, disabled) {
            const btn = doc.createElement('button');
            btn.type = 'button';
            btn.className = 'ms-btn' + (variant ? (' ms-btn--' + variant) : '');
            if (testId) btn.setAttribute('data-testid', testId);
            btn.textContent = label;
            btn.disabled = Boolean(disabled);
            btn.addEventListener('click', onClick);
            return btn;
        }

        function renderStateBanner() {
            if (!stateBannerEl) return;
            const status = currentState.status;
            const meta = STATE_CATALOG[status] || STATE_CATALOG[STATES.INITIALIZING];
            const summary = computeStatsSummary();

            setAttrIfChanged(stateBannerEl, 'data-state', status);
            setAttrIfChanged(stateBannerEl, 'data-tone', meta.tone);

            // In normal ready/partial states with questions, hide the state banner completely (0px chrome!)
            const compactHidden = (status === STATES.READY || status === STATES.PARTIAL) && summary.total > 0;
            setAttrIfChanged(stateBannerEl, 'data-compact-hidden', String(compactHidden));

            if (stateBannerIcon.dataset.iconName !== meta.icon) {
                stateBannerIcon.dataset.iconName = meta.icon;
                stateBannerIcon.replaceChildren(createSvgIcon(doc, meta.icon, 'ms-icon--sm'));
            }

            let title = meta.title;
            let desc = currentState.message || meta.description;
            let metaText = '';

            if (status === STATES.PARTIAL && summary.total > 0) {
                const matched = Number.isFinite(currentState.matchedCount) ? currentState.matchedCount : summary.answered;
                const total = Number.isFinite(currentState.totalCount) ? currentState.totalCount : summary.total;
                title = `Найдено ${matched} из ${total}`;
            } else if (status === STATES.READY && summary.total > 0) {
                title = `Готово · ${summary.answered} из ${summary.total}`;
            } else if (status === STATES.RATE_LIMITED) {
                metaText = rateLimitRemaining > 0
                    ? `Повтор через ${rateLimitRemaining} с`
                    : 'Можно повторить запрос';
            } else if (status === STATES.OFFLINE_WITH_CACHE) {
                const stamp = formatTimestamp(currentState.cachedAt || currentState.updatedAt);
                metaText = stamp ? `Локальный кэш · ${stamp}` : 'Локальный кэш';
            } else if (currentState.detail) {
                metaText = String(currentState.detail);
            }

            setTextIfChanged(stateBannerTitle, title);
            setTextIfChanged(stateBannerDesc, desc);

            if (metaText) {
                stateBannerMeta.style.display = 'block';
                setTextIfChanged(stateBannerMeta, metaText);
            } else {
                stateBannerMeta.style.display = 'none';
                setTextIfChanged(stateBannerMeta, '');
            }

            const errorsList = Array.isArray(currentState.errors) ? currentState.errors : [];
            if (status === STATES.VALIDATION_ERROR && errorsList.length > 0) {
                stateBannerErrors.style.display = 'flex';
                const signature = errorsList.map((e) => (e.questionId || '') + '|' + (e.title || '') + '|' + (e.reason || '')).join(';;');
                if (stateBannerErrors.dataset.sig !== signature) {
                    stateBannerErrors.dataset.sig = signature;
                    stateBannerErrors.replaceChildren();
                    errorsList.forEach((err) => {
                        const li = doc.createElement('li');
                        const prefix = err.title
                            ? err.title
                            : (err.questionIndex != null ? ('Вопрос ' + (Number(err.questionIndex) + 1)) : (err.questionId ? ('Вопрос ' + err.questionId) : 'Вопрос'));
                        const reason = err.reason || err.message || 'Неверный формат данных';
                        const limitSuffix = (Number.isFinite(err.optionsCount) && Number.isFinite(err.limit))
                            ? ` (${err.optionsCount} из допустимых ${err.limit})`
                            : '';
                        li.textContent = `${prefix}: ${reason}${limitSuffix}`;
                        stateBannerErrors.appendChild(li);
                    });
                }
            } else {
                stateBannerErrors.style.display = 'none';
                if (stateBannerErrors.dataset.sig) {
                    stateBannerErrors.dataset.sig = '';
                    stateBannerErrors.replaceChildren();
                }
            }

            const actionDescriptors = [];
            if (status === STATES.AUTH_REQUIRED && typeof opts.onOpenSettings === 'function') {
                actionDescriptors.push({
                    key: 'open-settings',
                    label: 'Подключить',
                    variant: 'primary',
                    disabled: false,
                    handler: () => opts.onOpenSettings({ ui: api, reason: 'auth-required' })
                });
            }
            if (status === STATES.VALIDATION_ERROR && typeof opts.onRetry === 'function') {
                actionDescriptors.push({
                    key: 'retry-validation',
                    label: 'Повторить',
                    variant: 'primary',
                    disabled: false,
                    handler: () => opts.onRetry({ ui: api, status })
                });
            }
            if (status === STATES.RATE_LIMITED && typeof opts.onRetry === 'function') {
                actionDescriptors.push({
                    key: 'retry-rate-limit:' + (rateLimitRemaining > 0 ? 'wait' : 'ready'),
                    label: rateLimitRemaining > 0 ? `Повторить (${rateLimitRemaining} с)` : 'Повторить',
                    variant: 'primary',
                    disabled: rateLimitRemaining > 0,
                    handler: () => opts.onRetry({ ui: api, status })
                });
            }
            if ((status === STATES.OFFLINE_WITH_CACHE || status === STATES.EMPTY || status === STATES.UNSUPPORTED) && typeof opts.onRefresh === 'function') {
                actionDescriptors.push({
                    key: 'refresh-' + status,
                    label: 'Обновить',
                    variant: status === STATES.OFFLINE_WITH_CACHE ? 'primary' : 'subtle',
                    disabled: false,
                    handler: () => opts.onRefresh({ ui: api, status })
                });
            }

            const actionSig = actionDescriptors.map((a) => a.key + '|' + a.label + '|' + a.disabled).join(';');
            if (stateBannerActions.dataset.sig !== actionSig) {
                stateBannerActions.dataset.sig = actionSig;
                stateBannerActions.replaceChildren();
                actionDescriptors.forEach((act) => {
                    const testId = act.key.startsWith('retry-rate-limit') ? 'state-retry-btn' : ('state-action-' + act.key);
                    stateBannerActions.appendChild(createActionButton(act.label, testId, act.variant, act.handler, act.disabled));
                });
            }
            stateBannerActions.style.display = actionDescriptors.length > 0 ? 'flex' : 'none';
            renderHeaderAndFooter();
        }

        function formatApplyAllResult(result, expectedTotal) {
            const fallbackTotal = Math.max(0, Number(expectedTotal) || 0);
            if (result === false) {
                return {
                    status: 'error',
                    text: fallbackTotal > 0 ? `Не удалось применить (0 из ${fallbackTotal})` : 'Не удалось применить',
                    results: [],
                    undoToken: ''
                };
            }
            if (result === true || result == null) {
                return {
                    status: 'ok',
                    text: fallbackTotal > 0 ? `✓ Вставлено ${fallbackTotal} из ${fallbackTotal}` : '✓ Ответы вставлены',
                    results: [],
                    undoToken: ''
                };
            }
            if (typeof result === 'object') {
                const applied = Number(result.appliedCount);
                const skipped = Number.isFinite(Number(result.skippedCount)) ? Math.max(0, Number(result.skippedCount)) : 0;
                const total = Number(result.totalCount);
                const results = Array.isArray(result.results) ? result.results : [];
                const undoToken = typeof result.undoToken === 'string' ? result.undoToken.trim() : '';
                if (Number.isFinite(applied) && Number.isFinite(total) && total > 0) {
                    const failed = Number.isFinite(Number(result.failedCount))
                        ? Math.max(0, Number(result.failedCount))
                        : Math.max(0, total - applied);
                    if (result.ok !== false && applied > 0 && failed === 0) {
                        const msg = result.message || (skipped > 0
                            ? `✓ Вставлено ${applied}, пропущено ${skipped}`
                            : (applied < total ? `✓ Вставлено ${applied} из ${total}` : `✓ Вставлено ${applied}`));
                        return { status: 'ok', text: msg, results, undoToken };
                    }
                    if (applied > 0) {
                        const suffix = failed > 0
                            ? (skipped > 0 ? ` (ошибки: ${failed}, пропущено: ${skipped})` : ` (ошибки: ${failed})`)
                            : (skipped > 0 ? `, пропущено ${skipped}` : '');
                        return {
                            status: 'partial',
                            text: result.message || `Вставлено ${applied} из ${total}${suffix}`,
                            results,
                            undoToken
                        };
                    }
                    if (skipped > 0 && failed === 0) {
                        return {
                            status: 'idle',
                            text: result.message || `Пропущено ${skipped}`,
                            results,
                            undoToken: ''
                        };
                    }
                    return {
                        status: 'error',
                        text: result.message || `Не удалось вставить (ошибки: ${failed || total})`,
                        results,
                        undoToken: ''
                    };
                }
                if (result.ok === false) {
                    return {
                        status: 'error',
                        text: result.message || 'Не удалось вставить ответы',
                        results,
                        undoToken: ''
                    };
                }
                return {
                    status: 'ok',
                    text: result.message || (fallbackTotal > 0 ? `✓ Вставлено ${fallbackTotal}` : '✓ Ответы вставлены'),
                    results,
                    undoToken
                };
            }
            return {
                status: 'ok',
                text: fallbackTotal > 0 ? `✓ Вставлено ${fallbackTotal}` : '✓ Ответы вставлены',
                results: [],
                undoToken: ''
            };
        }

        function formatAnswerApplyResult(res) {
            if (res === false) {
                return { status: 'error', text: 'Ошибка вставки', canUndo: false, undoToken: '', appliedCount: 0, totalCount: 0, appliedAnswerIds: [] };
            }
            if (res === true || res == null) {
                return { status: 'ok', text: 'Вставлено', canUndo: false, undoToken: '', appliedCount: 1, totalCount: 1, appliedAnswerIds: [] };
            }
            if (typeof res === 'object') {
                const applied = Number(res.appliedCount);
                const total = Number(res.totalCount);
                const replacedExisting = Boolean(res.replacedExisting);
                const undoToken = typeof res.undoToken === 'string' ? res.undoToken.trim() : '';
                const hasActualMutation = (res.ok !== false) || (Number.isFinite(applied) && applied > 0);
                const canUndo = Boolean(
                    typeof opts.onUndo === 'function'
                    && res.canUndo !== false
                    && hasActualMutation
                    && undoToken.length > 0
                );
                const rawAppliedIds = Array.isArray(res.appliedAnswerIds)
                    ? res.appliedAnswerIds
                    : (Array.isArray(res.answerIds) ? res.answerIds : []);
                const appliedAnswerIds = rawAppliedIds.map(String);
                const okLabel = res.message || (replacedExisting ? 'Заменено' : 'Вставлено');
                if (Number.isFinite(applied) && Number.isFinite(total) && total > 0) {
                    if (applied >= total && res.ok !== false) {
                        return { status: 'ok', text: okLabel, canUndo, undoToken, replacedExisting, appliedCount: applied, totalCount: total, appliedAnswerIds };
                    }
                    if (applied > 0) {
                        return { status: 'partial', text: res.message || `Вставлено ${applied} из ${total}`, canUndo, undoToken, replacedExisting, appliedCount: applied, totalCount: total, appliedAnswerIds };
                    }
                    return { status: 'error', text: res.message || `Не удалось (${applied}/${total})`, canUndo: false, undoToken: '', replacedExisting: false, appliedCount: 0, totalCount: total, appliedAnswerIds: [] };
                }
                if (res.ok === false) {
                    return { status: 'error', text: res.message || 'Ошибка вставки', canUndo: false, undoToken: '', replacedExisting: false, appliedCount: 0, totalCount: 0, appliedAnswerIds: [] };
                }
                return { status: 'ok', text: okLabel, canUndo, undoToken, replacedExisting, appliedCount: 1, totalCount: 1, appliedAnswerIds };
            }
            return { status: 'ok', text: 'Вставлено', canUndo: false, undoToken: '', appliedCount: 1, totalCount: 1, appliedAnswerIds: [] };
        }

        function clearQuestionAppliedFeedback(questionId) {
            questionApplyFeedbackById.delete(questionId);
            const prefix = questionId + '::';
            Array.from(applyFeedbackByKey.keys()).forEach((k) => {
                if (k.startsWith(prefix)) {
                    applyFeedbackByKey.delete(k);
                }
            });
            const q = questionsById.get(questionId);
            if (q) syncQuestionViews(q);
        }

        function runUndoOperation(context) {
            if (!context || typeof opts.onUndo !== 'function') return;
            const undoToken = String(context.undoToken || '').trim();
            if (!undoToken) return;

            const payload = {
                questionId: context.questionId || '',
                question: context.question || null,
                answer: context.answer || null,
                result: context.result || null,
                undoToken,
                scope: context.scope || 'question',
                ui: api
            };

            const onUndoResolved = (res) => {
                if (destroyed) return;
                const succeeded = res === true || (res && typeof res === 'object' && res.ok === true);
                if (succeeded) {
                    const affectedIds = (res && typeof res === 'object' && Array.isArray(res.restoredQuestionIds) && res.restoredQuestionIds.length)
                        ? res.restoredQuestionIds.map(String)
                        : (Array.isArray(context.questionIds) && context.questionIds.length
                            ? context.questionIds
                            : (context.questionId ? [context.questionId] : []));
                    affectedIds.forEach((qId) => {
                        clearQuestionAppliedFeedback(qId);
                    });
                    if (lastUndoContext && lastUndoContext.undoToken === undoToken) {
                        lastUndoContext = null;
                    }
                    const okMsg = (res && typeof res === 'object' && res.message) ? String(res.message) : 'Отменено';
                    applyAllFeedback = { status: 'idle', text: okMsg };
                    announce('Вставка ответа отменена');
                    renderHeaderAndFooter();
                    return;
                }

                // Partial batch Undo: clear ONLY actually restored questions and report honest partial status!
                const isPartial = Boolean(
                    res && typeof res === 'object'
                    && res.partial === true
                    && Array.isArray(res.restoredQuestionIds)
                    && res.restoredQuestionIds.length > 0
                );
                if (isPartial) {
                    res.restoredQuestionIds.map(String).forEach((qId) => {
                        clearQuestionAppliedFeedback(qId);
                    });
                    if (lastUndoContext && lastUndoContext.undoToken === undoToken) {
                        lastUndoContext = null;
                    }
                    const partialMsg = String(res.message || `Отменено: ${res.restoredQuestionIds.length}`);
                    applyAllFeedback = { status: 'partial', text: partialMsg };
                    announce(partialMsg);
                    renderHeaderAndFooter();
                    return;
                }

                // Undo was rejected or failed: DO NOT lie about success!
                const reason = (res && typeof res === 'object' && res.reason) ? String(res.reason) : '';
                const errText = (res && typeof res === 'object' && res.message)
                    ? String(res.message)
                    : (reason === 'modified' ? 'Ответ уже изменён вручную' : 'Не удалось отменить');
                const dropToken = reason === 'modified' || reason === 'missing_token' || reason === 'missing_snapshot' || reason === 'detached';
                if (dropToken) {
                    if (context.questionId) {
                        const prev = questionApplyFeedbackById.get(context.questionId);
                        if (prev) {
                            questionApplyFeedbackById.set(context.questionId, Object.assign({}, prev, { canUndo: false, undoToken: '' }));
                            const q = questionsById.get(context.questionId);
                            if (q) syncQuestionViews(q);
                        }
                    }
                    if (lastUndoContext && lastUndoContext.undoToken === undoToken) {
                        lastUndoContext = null;
                    }
                }
                applyAllFeedback = { status: 'error', text: errText };
                announce(errText);
                renderHeaderAndFooter();
            };

            const onUndoFailed = () => {
                if (destroyed) return;
                applyAllFeedback = { status: 'error', text: 'Не удалось отменить' };
                announce('Не удалось отменить');
                renderHeaderAndFooter();
            };

            try {
                const res = opts.onUndo(payload);
                if (res && typeof res.then === 'function') {
                    res.then(onUndoResolved, onUndoFailed);
                } else {
                    onUndoResolved(res);
                }
            } catch (_) {
                onUndoFailed();
            }
        }

        function markPerQuestionResultsFromBatch(batchResults, targetQuestions) {
            const byId = new Map();
            const byGroupId = new Map();
            if (Array.isArray(batchResults)) {
                batchResults.forEach((item) => {
                    if (!item) return;
                    if (item.questionId) byId.set(String(item.questionId), item);
                    const grpId = item.groupQuestionId ? String(item.groupQuestionId) : '';
                    if (grpId) {
                        if (!byGroupId.has(grpId)) byGroupId.set(grpId, []);
                        byGroupId.get(grpId).push(item);
                    }
                });
            }
            const appliedQuestionIds = [];
            targetQuestions.forEach((q) => {
                if (q.isGroupedBlanks) {
                    const memberEntries = byGroupId.get(q.id)
                        || (Array.isArray(q.memberQuestionIds) ? q.memberQuestionIds.map((mId) => byId.get(mId)).filter(Boolean) : []);
                    if (!memberEntries.length) return;
                    let totalApplied = 0;
                    let totalExpected = 0;
                    const appliedAnsIds = [];
                    const verifiedAnswers = getQuestionVerifiedAnswers(q);
                    memberEntries.forEach((entry) => {
                        const fmt = formatAnswerApplyResult(entry);
                        totalApplied += fmt.appliedCount || (fmt.status === 'ok' ? 1 : 0);
                        totalExpected += fmt.totalCount || 1;
                        if (fmt.status === 'ok' || fmt.status === 'partial') {
                            const explicitIds = Array.isArray(entry.appliedAnswerIds) && entry.appliedAnswerIds.length
                                ? entry.appliedAnswerIds
                                : (Array.isArray(entry.answerIds) && entry.answerIds.length ? entry.answerIds : []);
                            if (explicitIds.length > 0) {
                                explicitIds.forEach((aId) => appliedAnsIds.push(String(aId)));
                            } else {
                                verifiedAnswers.forEach((a) => {
                                    if (
                                        (entry.questionId && a.slotQuestionId === String(entry.questionId))
                                        || (entry.questionKey && a.slotQuestionKey === String(entry.questionKey))
                                    ) {
                                        appliedAnsIds.push(a.id);
                                    }
                                });
                            }
                        }
                    });
                    const groupTotal = Math.max(totalExpected, verifiedAnswers.length || totalExpected);
                    const groupStatus = totalApplied > 0
                        ? (totalApplied >= groupTotal ? 'ok' : 'partial')
                        : 'error';
                    questionApplyFeedbackById.set(q.id, {
                        status: groupStatus,
                        text: groupStatus === 'ok' ? 'Вставлено' : (groupStatus === 'partial' ? `Вставлено ${totalApplied} из ${groupTotal}` : 'Ошибка вставки'),
                        canUndo: false,
                        undoToken: '',
                        appliedCount: totalApplied,
                        totalCount: groupTotal,
                        appliedAnswerIds: appliedAnsIds
                    });
                    if (totalApplied > 0) {
                        appliedQuestionIds.push(q.id);
                        const idsToMark = appliedAnsIds.length
                            ? appliedAnsIds
                            : (groupStatus === 'ok' ? verifiedAnswers.map((a) => a.id) : []);
                        idsToMark.forEach((aId) => {
                            applyFeedbackByKey.set(q.id + '::' + aId, { status: 'ok', text: 'Вставлено', canUndo: false });
                        });
                    }
                    syncQuestionViews(q);
                    return;
                }
                const entry = byId.get(q.id);
                if (!entry) return;
                const formatted = formatAnswerApplyResult(entry);
                questionApplyFeedbackById.set(q.id, formatted);
                if (formatted.status === 'ok') {
                    appliedQuestionIds.push(q.id);
                    const explicitIds = Array.isArray(entry.appliedAnswerIds) && entry.appliedAnswerIds.length
                        ? entry.appliedAnswerIds
                        : (Array.isArray(entry.answerIds) && entry.answerIds.length ? entry.answerIds : []);
                    const answerIds = explicitIds.length
                        ? explicitIds
                        : getQuestionVerifiedAnswers(q).map((a) => a.id);
                    answerIds.forEach((aId) => {
                        applyFeedbackByKey.set(q.id + '::' + aId, { status: 'ok', text: formatted.text, canUndo: false });
                    });
                } else if (formatted.status === 'partial') {
                    appliedQuestionIds.push(q.id);
                    // Only mark explicitly confirmed applied answer IDs on partial!
                    const confirmedIds = Array.isArray(entry.appliedAnswerIds) && entry.appliedAnswerIds.length
                        ? entry.appliedAnswerIds
                        : (Array.isArray(entry.answerIds) && entry.answerIds.length ? entry.answerIds : []);
                    confirmedIds.forEach((aId) => {
                        applyFeedbackByKey.set(q.id + '::' + aId, { status: 'ok', text: 'Вставлено', canUndo: false });
                    });
                }
                syncQuestionViews(q);
            });
            return appliedQuestionIds;
        }

        function triggerApplyAll(applyOpts) {
            if (isApplyingAll || typeof opts.onApplyAll !== 'function') return;
            const replaceFilled = Boolean(applyOpts && applyOpts.replaceFilled === true);
            const targetPlan = Array.isArray(applyOpts?.targetPlan) ? applyOpts.targetPlan : null;
            const resolvePlanQuestions = (plan) => {
                const seen = new Set();
                const out = [];
                plan.forEach((p) => {
                    const q = questionsById.get(String(p.groupQuestionId || p.questionId));
                    if (q && !seen.has(q.id)) {
                        seen.add(q.id);
                        out.push(q);
                    }
                });
                return out;
            };
            const targetQuestions = replaceFilled
                ? (targetPlan
                    ? resolvePlanQuestions(targetPlan)
                    : getAllReplaceableVerifiedQuestions())
                : getBulkApplyTargetQuestions();
            if (!targetQuestions.length) return;

            closeReplaceConfirm();
            isApplyingAll = true;
            applyAllFeedback = null;
            lastUndoContext = null;
            renderHeaderAndFooter();

            const finish = (rawResult) => {
                isApplyingAll = false;
                const expectedTotal = (targetPlan && targetPlan.length > 0) ? targetPlan.length : targetQuestions.length;
                const formatted = formatApplyAllResult(rawResult, expectedTotal);
                applyAllFeedback = formatted;
                let affectedQuestionIds = [];
                if (formatted.results && formatted.results.length > 0) {
                    affectedQuestionIds = markPerQuestionResultsFromBatch(formatted.results, targetQuestions);
                } else if (formatted.status === 'ok') {
                    targetQuestions.forEach((q) => {
                        const verifiedList = getQuestionVerifiedAnswers(q);
                        const okFeedback = {
                            status: 'ok',
                            text: 'Вставлено',
                            canUndo: false,
                            undoToken: '',
                            appliedCount: verifiedList.length,
                            totalCount: verifiedList.length
                        };
                        questionApplyFeedbackById.set(q.id, okFeedback);
                        verifiedList.forEach((a) => {
                            applyFeedbackByKey.set(q.id + '::' + a.id, { status: 'ok', text: 'Вставлено', canUndo: false });
                        });
                        affectedQuestionIds.push(q.id);
                        syncQuestionViews(q);
                    });
                }
                if (formatted.undoToken && typeof opts.onUndo === 'function') {
                    const batchIds = affectedQuestionIds.length ? affectedQuestionIds : targetQuestions.map((q) => q.id);
                    const batchUndoCtx = {
                        scope: 'batch',
                        undoToken: formatted.undoToken,
                        questionIds: batchIds,
                        result: rawResult
                    };
                    lastUndoContext = {
                        undoToken: formatted.undoToken,
                        questionIds: batchIds,
                        run: () => runUndoOperation(batchUndoCtx)
                    };
                }
                renderHeaderAndFooter();
                announce(formatted.text);
            };

            const fail = (err) => {
                isApplyingAll = false;
                applyAllFeedback = {
                    status: 'error',
                    text: err?.message || 'Не удалось вставить ответы'
                };
                renderHeaderAndFooter();
                announce(applyAllFeedback.text);
            };

            try {
                const res = opts.onApplyAll({
                    mode: 'verified',
                    replaceFilled,
                    targetPlan,
                    questions: targetQuestions.map((q) => q.raw),
                    normalizedQuestions: targetQuestions,
                    ui: api
                });
                if (res && typeof res.then === 'function') {
                    res.then(finish, fail);
                } else {
                    finish(res);
                }
            } catch (err) {
                fail(err);
            }
        }

        function syncQuestionViews(question) {
            const latest = questionsById.get(question.id) || question;
            const cardRec = cardMap.get(latest.id);
            if (cardRec) {
                updateQuestionCard(cardRec, latest);
            }
            if (openPopoverQuestionId === latest.id) {
                renderPopoverContent(latest);
            }
        }

        function triggerApplyQuestion(question) {
            if (!question) return;
            const qId = question.id;
            if (applyingQuestionIds.has(qId)) return;
            const info = getQuestionQuickApplyInfo(question);
            if (!info || !info.targets.length) return;

            const hasQuestionHandler = typeof opts.onApplyQuestion === 'function';
            const hasAnswerHandler = typeof opts.onApplyAnswer === 'function';
            if (!hasQuestionHandler && !hasAnswerHandler) return;

            const finish = (rawResult) => {
                applyingQuestionIds.delete(qId);
                const latestQuestion = questionsById.get(qId);
                const formatted = formatAnswerApplyResult(rawResult);
                const qFeedback = Object.assign({ result: rawResult }, formatted);
                if (latestQuestion) {
                    const prefix = qId + '::';
                    Array.from(applyFeedbackByKey.keys()).forEach((k) => {
                        if (k.startsWith(prefix)) applyFeedbackByKey.delete(k);
                    });
                    questionApplyFeedbackById.set(qId, qFeedback);
                    if (formatted.status === 'ok') {
                        info.targets.forEach((a) => {
                            applyFeedbackByKey.set(qId + '::' + a.id, { status: 'ok', text: formatted.text, canUndo: false });
                        });
                    } else if (formatted.status === 'partial') {
                        // Mark ONLY explicitly confirmed appliedAnswerIds (never all targets on unknown partial!)
                        const confirmed = Array.isArray(formatted.appliedAnswerIds) ? formatted.appliedAnswerIds : [];
                        confirmed.forEach((aId) => {
                            applyFeedbackByKey.set(qId + '::' + aId, { status: 'ok', text: 'Вставлено', canUndo: false });
                        });
                    }
                    syncQuestionViews(latestQuestion);
                }
                if (formatted.canUndo && formatted.undoToken) {
                    const qUndoCtx = {
                        scope: 'question',
                        questionId: qId,
                        questionIds: [qId],
                        question: latestQuestion?.raw || question.raw,
                        result: rawResult,
                        undoToken: formatted.undoToken
                    };
                    lastUndoContext = {
                        undoToken: formatted.undoToken,
                        questionIds: [qId],
                        run: () => runUndoOperation(qUndoCtx)
                    };
                } else {
                    lastUndoContext = null;
                }
                applyAllFeedback = {
                    status: formatted.status,
                    text: formatted.status === 'ok' ? `✓ Вставлено (${info.count})` : formatted.text
                };
                renderHeaderAndFooter();
                announce(formatted.text);
            };

            const fail = (err) => {
                applyingQuestionIds.delete(qId);
                const latestQuestion = questionsById.get(qId);
                const formatted = { status: 'error', text: err?.message || 'Ошибка вставки', canUndo: false, undoToken: '' };
                if (latestQuestion) {
                    questionApplyFeedbackById.set(qId, formatted);
                    syncQuestionViews(latestQuestion);
                }
                applyAllFeedback = formatted;
                lastUndoContext = null;
                renderHeaderAndFooter();
                announce(formatted.text);
            };

            applyingQuestionIds.add(qId);
            try {
                let res;
                if (hasQuestionHandler) {
                    res = opts.onApplyQuestion({
                        questionId: qId,
                        questionKey: question.questionKey || qId,
                        frameId: question.frameId || '',
                        domId: question.domId || '',
                        instanceKey: question.instanceKey || '',
                        question: question.raw,
                        normalizedQuestion: question,
                        answers: info.targets.map((a) => a.raw),
                        normalizedAnswers: info.targets,
                        mode: 'set-all',
                        sourceMode: info.mode,
                        ui: api
                    });
                } else {
                    const single = info.targets[0];
                    res = opts.onApplyAnswer({
                        questionId: qId,
                        questionKey: question.questionKey || qId,
                        frameId: question.frameId || '',
                        domId: question.domId || '',
                        instanceKey: question.instanceKey || '',
                        question: question.raw,
                        normalizedQuestion: question,
                        answer: single.raw,
                        normalizedAnswer: single,
                        mode: 'set-all',
                        willReplaceExisting: single.willReplaceExisting,
                        index: 0,
                        ui: api
                    });
                }

                if (res && typeof res.then === 'function') {
                    const latest = questionsById.get(qId);
                    if (latest) syncQuestionViews(latest);
                    res.then(finish, fail);
                } else {
                    finish(res);
                }
            } catch (err) {
                fail(err);
            }
        }

        function updateToolbarVisibility() {
            if (!toolbarEl) return;
            const autoShow = questions.length > TOOLBAR_AUTO_SHOW_THRESHOLD
                || activeFilter !== 'all'
                || searchQuery.trim().length > 0;
            const visible = questions.length > 0 && (autoShow || searchManuallyToggled);
            setAttrIfChanged(toolbarEl, 'data-visible', String(visible));
            if (searchToggleBtn) {
                setAttrIfChanged(searchToggleBtn, 'aria-pressed', String(visible));
            }
        }

        function updateToolbarCounts() {
            const summary = computeStatsSummary();
            const map = {
                all: summary.total,
                answered: summary.answered,
                missing: summary.missing,
                similar: summary.similar,
                errors: summary.errors
            };
            filterButtons.forEach((rec, id) => {
                setTextIfChanged(rec.countEl, String(map[id] ?? 0));
                setAttrIfChanged(rec.btn, 'aria-pressed', String(id === activeFilter));
                if ((id === 'similar' || id === 'errors') && (map[id] || 0) === 0 && activeFilter !== id) {
                    rec.btn.style.display = 'none';
                } else {
                    rec.btn.style.display = 'inline-flex';
                }
            });
            updateToolbarVisibility();
        }

        function questionMatchesFilter(question) {
            const visibleAnswers = getVisibleAnswersForQuestion(question);
            const usefulAnswers = getUsefulVisibleAnswersForQuestion(question);
            if (activeFilter === 'answered' && (usefulAnswers.length === 0 || question.validationError)) return false;
            if (activeFilter === 'missing' && (usefulAnswers.length > 0 || question.validationError)) return false;
            if (activeFilter === 'similar' && question.kind !== 'similar') return false;
            if (activeFilter === 'errors' && !question.validationError) return false;

            const q = searchQuery.trim().toLowerCase();
            if (!q) return true;
            if (question.prompt.toLowerCase().includes(q)) return true;
            if (question.validationError && question.validationError.reason.toLowerCase().includes(q)) return true;
            return visibleAnswers.some((a) => a.text.toLowerCase().includes(q));
        }

        function applyFiltersToCards() {
            let visibleCount = 0;
            questions.forEach((q) => {
                const cardRec = cardMap.get(q.id);
                if (!cardRec) return;
                const match = questionMatchesFilter(q);
                setAttrIfChanged(cardRec.root, 'data-filtered-out', String(!match));
                if (match) visibleCount += 1;
            });

            if (emptyBoxEl) {
                const showEmpty = questions.length > 0 && visibleCount === 0;
                setAttrIfChanged(emptyBoxEl, 'data-visible', String(showEmpty));
                if (showEmpty) {
                    setTextIfChanged(emptyBoxTitle, 'Ничего не найдено');
                    setTextIfChanged(emptyBoxDesc, 'Измените фильтр или запрос поиска.');
                }
            }
            updateToolbarVisibility();
        }

        function createAnswerRow(questionId, answerKey, isIncorrectRow = false) {
            const li = doc.createElement('li');
            li.className = 'ms-answer';
            li.setAttribute('data-answer-id', answerKey);

            // P1-9: Incorrect answers render as non-interactive informational rows (<div role="note">),
            // never focusable/activatable via Tab+Enter, Space, or accidental click.
            const buildRowContainer = (incorrectMode) => {
                const el = doc.createElement(incorrectMode ? 'div' : 'button');
                if (incorrectMode) {
                    el.className = 'ms-ans-row ms-ans-row--incorrect';
                    el.setAttribute('role', 'note');
                    el.setAttribute('data-testid', 'incorrect-answer-row');
                } else {
                    el.type = 'button';
                    el.className = 'ms-ans-row';
                    el.setAttribute('data-testid', 'apply-answer-btn');
                }
                return el;
            };

            const rowBtn = buildRowContainer(Boolean(isIncorrectRow));

            const textEl = doc.createElement('span');
            textEl.className = 'ms-answer__text';

            const rightEl = doc.createElement('span');
            rightEl.className = 'ms-ans-right';

            const countEl = doc.createElement('span');
            countEl.className = 'ms-ans-count';
            countEl.setAttribute('data-testid', 'answer-count');
            countEl.setAttribute('aria-hidden', 'true');

            const iconEl = doc.createElement('span');
            iconEl.className = 'ms-ans-icon';
            iconEl.setAttribute('aria-hidden', 'true');

            rightEl.appendChild(countEl);
            rightEl.appendChild(iconEl);

            const metaEl = doc.createElement('span');
            metaEl.className = 'ms-ans-meta';
            metaEl.setAttribute('data-testid', 'answer-meta');

            rowBtn.appendChild(textEl);
            rowBtn.appendChild(rightEl);
            rowBtn.appendChild(metaEl);

            const subRow = doc.createElement('div');
            subRow.className = 'ms-ans-sub';
            subRow.style.display = 'none';

            const expandTextBtn = doc.createElement('button');
            expandTextBtn.type = 'button';
            expandTextBtn.className = 'ms-link-btn';
            expandTextBtn.setAttribute('data-testid', 'expand-answer-text');
            expandTextBtn.style.display = 'none';

            subRow.appendChild(expandTextBtn);

            li.appendChild(rowBtn);
            li.appendChild(subRow);

            const rowRec = {
                root: li,
                rowBtn,
                isIncorrectRow: Boolean(isIncorrectRow),
                buildRowContainer,
                textEl,
                rightEl,
                countEl,
                iconEl,
                metaEl,
                subRow,
                expandTextBtn,
                boundQuestion: null,
                boundAnswer: null,
                boundIndex: 0
            };

            const compositeKey = questionId + '::' + answerKey;

            expandTextBtn.addEventListener('click', (event) => {
                event.stopPropagation();
                if (expandedAnswerTexts.has(compositeKey)) {
                    expandedAnswerTexts.delete(compositeKey);
                } else {
                    expandedAnswerTexts.add(compositeKey);
                }
                if (rowRec.boundQuestion && rowRec.boundAnswer) {
                    updateAnswerRow(rowRec, rowRec.boundQuestion, rowRec.boundAnswer, rowRec.boundIndex);
                    syncMatchingRowAcrossViews(rowRec.boundQuestion, rowRec.boundAnswer, rowRec.boundIndex);
                }
            });

            const handleRowClick = () => {
                const q = rowRec.boundQuestion;
                const a = rowRec.boundAnswer;
                if (!q || !a || a.raw.readOnly || a.source === ANSWER_SOURCES.INCORRECT || rowRec.isIncorrectRow || typeof opts.onApplyAnswer !== 'function') return;
                if (q.manualOnly) {
                    const manualMsg = { status: 'idle', text: 'Введите ответ вручную', canUndo: false, undoToken: '' };
                    applyFeedbackByKey.set(compositeKey, manualMsg);
                    questionApplyFeedbackById.set(q.id, manualMsg);
                    applyAllFeedback = manualMsg;
                    syncQuestionViews(q);
                    renderHeaderAndFooter();
                    announce(manualMsg.text);
                    return;
                }
                const payload = {
                    questionId: a.slotQuestionId || q.id,
                    groupQuestionId: q.isGroupedBlanks ? q.id : '',
                    slotNumber: a.slotNumber || null,
                    questionKey: a.slotQuestionKey || q.questionKey || q.id,
                    frameId: a.slotFrameId || q.frameId || '',
                    domId: a.slotDomId || q.domId || '',
                    instanceKey: a.slotInstanceKey || q.instanceKey || '',
                    question: q.raw,
                    normalizedQuestion: q,
                    answer: a.raw,
                    normalizedAnswer: a,
                    mode: a.applyMode,
                    willReplaceExisting: a.willReplaceExisting,
                    index: rowRec.boundIndex,
                    ui: api
                };
                const onResolved = (resolved) => {
                    const formatted = formatAnswerApplyResult(resolved);
                    const latestQ = questionsById.get(q.id) || q;
                    const latestIdx = latestQ.answers.findIndex((item) => item.id === a.id);
                    const latestA = latestIdx >= 0 ? latestQ.answers[latestIdx] : a;
                    if (!latestQ.allowsMultipleAnswers && (formatted.status === 'ok' || formatted.status === 'partial')) {
                        const prefix = q.id + '::';
                        Array.from(applyFeedbackByKey.keys()).forEach((k) => {
                            if (k.startsWith(prefix)) applyFeedbackByKey.delete(k);
                        });
                    }
                    applyFeedbackByKey.set(compositeKey, Object.assign({ result: resolved }, formatted));
                    questionApplyFeedbackById.set(q.id, Object.assign({ result: resolved, singleAnswer: true }, formatted));
                    applyAllFeedback = {
                        status: formatted.status,
                        text: formatted.status === 'ok' ? '✓ Вставлено' : formatted.text
                    };
                    if (formatted.canUndo && formatted.undoToken) {
                        const singleUndoCtx = {
                            scope: 'answer',
                            questionId: q.id,
                            questionIds: [q.id],
                            question: latestQ.raw,
                            answer: latestA.raw,
                            result: resolved,
                            undoToken: formatted.undoToken
                        };
                        lastUndoContext = {
                            undoToken: formatted.undoToken,
                            questionIds: [q.id],
                            run: () => runUndoOperation(singleUndoCtx)
                        };
                    } else {
                        lastUndoContext = null;
                    }
                    syncQuestionViews(latestQ);
                    renderHeaderAndFooter();
                    announce(formatted.text);
                };
                const onRejected = (err) => {
                    const formatted = { status: 'error', text: err?.message || 'Ошибка вставки', canUndo: false, undoToken: '' };
                    const latestQ = questionsById.get(q.id) || q;
                    const latestIdx = latestQ.answers.findIndex((item) => item.id === a.id);
                    const latestA = latestIdx >= 0 ? latestQ.answers[latestIdx] : a;
                    applyFeedbackByKey.set(compositeKey, formatted);
                    questionApplyFeedbackById.set(q.id, formatted);
                    applyAllFeedback = formatted;
                    lastUndoContext = null;
                    syncMatchingRowAcrossViews(latestQ, latestA, latestIdx >= 0 ? latestIdx : rowRec.boundIndex);
                    syncQuestionViews(latestQ);
                    renderHeaderAndFooter();
                    announce(formatted.text);
                };
                try {
                    const res = opts.onApplyAnswer(payload);
                    if (res && typeof res.then === 'function') {
                        rowRec.rowBtn.disabled = true;
                        res.then((resolved) => {
                            if (destroyed) return;
                            rowRec.rowBtn.disabled = false;
                            onResolved(resolved);
                        }, (err) => {
                            if (destroyed) return;
                            rowRec.rowBtn.disabled = false;
                            onRejected(err);
                        });
                    } else {
                        onResolved(res);
                    }
                } catch (err) {
                    onRejected(err);
                }
            };

            rowRec.attachInteractiveHandler = (el) => {
                el.addEventListener('click', handleRowClick);
            };
            if (!rowRec.isIncorrectRow) {
                rowRec.attachInteractiveHandler(rowBtn);
            }

            return rowRec;
        }

        function syncMatchingRowAcrossViews(question, answer, index) {
            const cardRec = cardMap.get(question.id);
            if (cardRec) {
                const cardRow = cardRec.answerRowMap.get(answer.id);
                if (cardRow) updateAnswerRow(cardRow, question, answer, index);
            }
            if (openPopoverQuestionId === question.id) {
                const popRow = popoverRowMap.get(answer.id);
                if (popRow) updateAnswerRow(popRow, question, answer, index);
            }
        }

        function updateAnswerRow(rowRec, question, answer, index) {
            rowRec.boundQuestion = question;
            rowRec.boundAnswer = answer;
            rowRec.boundIndex = index;

            const wantsIncorrect = answer.source === ANSWER_SOURCES.INCORRECT;
            if (rowRec.isIncorrectRow !== wantsIncorrect) {
                const nextEl = rowRec.buildRowContainer(wantsIncorrect);
                nextEl.appendChild(rowRec.textEl);
                nextEl.appendChild(rowRec.rightEl);
                nextEl.appendChild(rowRec.metaEl);
                if (!wantsIncorrect) {
                    rowRec.attachInteractiveHandler(nextEl);
                }
                rowRec.root.replaceChild(nextEl, rowRec.rowBtn);
                rowRec.rowBtn = nextEl;
                rowRec.isIncorrectRow = wantsIncorrect;
            }

            if (!wantsIncorrect) rowRec.rowBtn.disabled = !!answer.raw.readOnly;
            const compositeKey = question.id + '::' + answer.id;
            setAttrIfChanged(rowRec.root, 'data-source', answer.source);

            const isLong = answer.text.length > longAnswerThreshold || answer.text.includes('\n');
            const isExpanded = expandedAnswerTexts.has(compositeKey);
            const displayAnswerText = answer.text || 'Пустой вариант ответа';
            if (answer.slotNumber && answer.slotNumber > 0) {
                const slotSig = String(answer.slotNumber) + '|' + displayAnswerText;
                if (rowRec.textEl.dataset.slotSig !== slotSig) {
                    rowRec.textEl.dataset.slotSig = slotSig;
                    rowRec.textEl.replaceChildren();
                    const badge = doc.createElement('span');
                    badge.className = 'ms-slot-badge';
                    badge.setAttribute('data-testid', 'slot-badge');
                    badge.textContent = '[' + String(answer.slotNumber) + ']';
                    const labelSpan = doc.createElement('span');
                    labelSpan.textContent = displayAnswerText;
                    rowRec.textEl.appendChild(badge);
                    rowRec.textEl.appendChild(labelSpan);
                }
            } else {
                if (rowRec.textEl.dataset.slotSig) {
                    delete rowRec.textEl.dataset.slotSig;
                }
                setTextIfChanged(rowRec.textEl, displayAnswerText);
            }
            setAttrIfChanged(rowRec.textEl, 'data-clamped', String(isLong && !isExpanded));

            const feedback = applyFeedbackByKey.get(compositeKey);
            const isAppliedOk = Boolean(feedback && feedback.status === 'ok');
            setAttrIfChanged(rowRec.rowBtn, 'data-applied', String(isAppliedOk));

            // Compact right column: quiet tabular count (+ person icon on verified) + enter/check icon
            const positiveCount = Number.isFinite(Number(answer.count)) && Number(answer.count) > 0
                ? Math.round(Number(answer.count))
                : 0;
            const countDisplay = positiveCount > 0
                ? (answer.source === ANSWER_SOURCES.INCORRECT ? `×${positiveCount}` : String(positiveCount))
                : '';
            const showVerifiedUserIcon = Boolean(countDisplay && answer.source === ANSWER_SOURCES.VERIFIED);
            const countSig = countDisplay + '|' + (showVerifiedUserIcon ? 'user' : 'plain');
            if (rowRec.countEl.dataset.sig !== countSig) {
                rowRec.countEl.dataset.sig = countSig;
                rowRec.countEl.replaceChildren();
                if (countDisplay) {
                    if (showVerifiedUserIcon) {
                        rowRec.countEl.appendChild(createSvgIcon(doc, 'user', 'ms-icon--xxs ms-ans-count__icon'));
                    }
                    rowRec.countEl.appendChild(doc.createTextNode(countDisplay));
                }
            }
            rowRec.countEl.style.display = countDisplay ? 'inline-flex' : 'none';

            let iconName = '';
            if (isAppliedOk) {
                iconName = 'check';
            } else if (!answer.raw.readOnly && answer.source !== ANSWER_SOURCES.INCORRECT) {
                iconName = 'enter';
            }
            const rightSig = countDisplay + '|' + iconName;
            if (rowRec.rightEl.dataset.sig !== rightSig) {
                rowRec.rightEl.dataset.sig = rightSig;
                rowRec.iconEl.replaceChildren();
                if (iconName) {
                    rowRec.iconEl.appendChild(createSvgIcon(doc, iconName, 'ms-icon--xs'));
                }
            }

            // Under-row quiet status / source line:
            // Applied ok rows stay single-line (quiet ✓ on right, ZERO "Вставлено" or "Отменить" rows underneath!).
            let metaTone = 'muted';
            let metaText = '';
            const pct = answer.similarity != null
                ? (answer.similarity <= 1 ? Math.round(answer.similarity * 100) : Math.round(answer.similarity))
                : null;
            const similarLabel = (answer.source === ANSWER_SOURCES.SIMILAR || answer.isSimilar)
                ? (pct != null ? `похожий · ${pct}%` : 'похожий')
                : '';

            if (feedback && feedback.status === 'error') {
                metaTone = 'error';
                metaText = feedback.text;
            } else if (feedback && feedback.status === 'partial') {
                metaTone = 'warn';
                metaText = feedback.text;
            } else if (feedback && feedback.status === 'undone') {
                metaTone = 'muted';
                metaText = 'Отменено';
            } else if (answer.source === ANSWER_SOURCES.VERIFIED) {
                metaTone = 'muted';
                metaText = '';
            } else if (answer.source === ANSWER_SOURCES.SIMILAR) {
                metaTone = 'muted';
                metaText = similarLabel;
            } else if (answer.source === ANSWER_SOURCES.FALLBACK) {
                metaTone = 'warn';
                metaText = similarLabel ? `${similarLabel} · не проверено` : 'не проверено';
            } else if (answer.source === ANSWER_SOURCES.INCORRECT) {
                metaTone = 'muted';
                metaText = answer.raw.note || 'неверный';
            } else if (answer.source === ANSWER_SOURCES.SELECTION) {
                const last = positiveCount % 10, pair = positiveCount % 100;
                const teens = pair >= 11 && pair <= 14;
                const voters = !teens && last === 1 ? `Выбрал ${positiveCount} участник` :
                    !teens && last >= 2 && last <= 4 ? `Выбрали ${positiveCount} участника` :
                        `Выбрали ${positiveCount} участников`;
                metaText = voters + ' · правильность не проверена';
            } else {
                metaTone = 'muted';
                metaText = SOURCE_LABELS[answer.source] || '';
            }

            const ariaParts = answer.source === ANSWER_SOURCES.SELECTION
                ? [answer.raw.readOnly ? answer.text : 'Выбрать вариант из статистики: ' + answer.text]
                : answer.source === ANSWER_SOURCES.INCORRECT
                ? [`Неверный ответ на вопрос ${question.number}: ${answer.text}`]
                : [`Вставить ответ на вопрос ${question.number}: ${answer.text}`];
            if (isAppliedOk) ariaParts.push('вставлено');
            if (answer.source === ANSWER_SOURCES.VERIFIED) ariaParts.push('проверенный');
            else if (metaText && answer.source !== ANSWER_SOURCES.INCORRECT) ariaParts.push(metaText);
            if (positiveCount > 0 && answer.source !== ANSWER_SOURCES.SELECTION) {
                ariaParts.push(answer.source === ANSWER_SOURCES.INCORRECT
                    ? `отмечен неверным: ${positiveCount}`
                    : `подтверждений: ${positiveCount}`);
            }
            rowRec.rowBtn.setAttribute('aria-label', ariaParts.join(', '));

            const metaSig = metaTone + '|' + metaText + '|' + countDisplay;
            setAttrIfChanged(rowRec.metaEl, 'data-tone', metaTone);
            setAttrIfChanged(rowRec.metaEl, 'data-visible', String(Boolean(metaText)));
            if (rowRec.metaEl.dataset.sig !== metaSig) {
                rowRec.metaEl.dataset.sig = metaSig;
                setTextIfChanged(rowRec.metaEl, metaText);
            }

            if (isLong) {
                rowRec.expandTextBtn.style.display = 'inline-block';
                setTextIfChanged(rowRec.expandTextBtn, isExpanded ? 'Свернуть текст' : 'Показать полностью');
                setAttrIfChanged(rowRec.expandTextBtn, 'aria-expanded', String(isExpanded));
            } else {
                rowRec.expandTextBtn.style.display = 'none';
            }

            rowRec.subRow.style.display = isLong ? 'flex' : 'none';
        }

        function reconcileAnswerList(listEl, rowMap, showMoreBtn, question) {
            const allVisibleAnswers = getVisibleAnswersForQuestion(question);
            const isGrouped = Boolean(question.isGroupedBlanks && Array.isArray(question.slots) && question.slots.length > 0);
            const isExpanded = expandedAnswerLists.has(question.id);
            const totalAnswers = allVisibleAnswers.length;
            const visibleAnswers = (isExpanded || isGrouped)
                ? allVisibleAnswers
                : allVisibleAnswers.slice(0, initialVisibleAnswers);

            const desiredKeys = new Set(visibleAnswers.map((a) => a.id));

            Array.from(rowMap.keys()).forEach((key) => {
                if (!desiredKeys.has(key)) {
                    const rec = rowMap.get(key);
                    if (rec && rec.root && rec.root.parentNode === listEl) {
                        listEl.removeChild(rec.root);
                    }
                    rowMap.delete(key);
                }
            });

            listEl.querySelectorAll(':scope > [data-slot-empty]').forEach((node) => node.remove());

            const existingEmpty = listEl.querySelector(':scope > [data-empty-placeholder="true"]');
            if ((visibleAnswers.length > 0 || isGrouped) && existingEmpty) {
                listEl.removeChild(existingEmpty);
            }

            if (isGrouped) {
                let domIdx = 0;
                const sortedSlots = question.slots.slice().sort((a, b) => Number(a.slotNumber || 0) - Number(b.slotNumber || 0));
                sortedSlots.forEach((slot, sIdx) => {
                    const slotNum = Number(slot.slotNumber) || (sIdx + 1);
                    const slotAnswers = visibleAnswers.filter((a) => Number(a.slotNumber) === slotNum);
                    if (slotAnswers.length === 0) {
                        const emptySlotLi = doc.createElement('li');
                        emptySlotLi.className = 'ms-slot-empty-row';
                        emptySlotLi.setAttribute('data-slot-empty', String(slotNum));
                        const badge = doc.createElement('span');
                        badge.className = 'ms-slot-badge';
                        badge.setAttribute('data-testid', 'slot-badge');
                        badge.textContent = '[' + String(slotNum) + ']';
                        const txt = doc.createElement('span');
                        txt.textContent = slot.validationError ? 'Ошибка формата' : 'Вручную';
                        emptySlotLi.appendChild(badge);
                        emptySlotLi.appendChild(txt);
                        const currentAtIdx = listEl.children[domIdx];
                        if (currentAtIdx !== emptySlotLi) {
                            listEl.insertBefore(emptySlotLi, currentAtIdx || null);
                        }
                        domIdx += 1;
                        return;
                    }
                    slotAnswers.forEach((answer) => {
                        let rowRec = rowMap.get(answer.id);
                        if (!rowRec) {
                            rowRec = createAnswerRow(question.id, answer.id, answer.source === ANSWER_SOURCES.INCORRECT);
                            rowMap.set(answer.id, rowRec);
                        }
                        updateAnswerRow(rowRec, question, answer, domIdx);
                        const currentAtIdx = listEl.children[domIdx];
                        if (currentAtIdx !== rowRec.root) {
                            listEl.insertBefore(rowRec.root, currentAtIdx || null);
                        }
                        domIdx += 1;
                    });
                });
            } else if (visibleAnswers.length === 0) {
                if (!existingEmpty) {
                    const emptyLi = doc.createElement('li');
                    emptyLi.className = 'ms-empty-row';
                    emptyLi.setAttribute('data-empty-placeholder', 'true');
                    emptyLi.textContent = question.validationError ? 'Ошибка формата' : 'Вручную';
                    listEl.appendChild(emptyLi);
                } else {
                    setTextIfChanged(existingEmpty, question.validationError ? 'Ошибка формата' : 'Вручную');
                }
            } else {
                visibleAnswers.forEach((answer, idx) => {
                    let rowRec = rowMap.get(answer.id);
                    if (!rowRec) {
                        rowRec = createAnswerRow(question.id, answer.id, answer.source === ANSWER_SOURCES.INCORRECT);
                        rowMap.set(answer.id, rowRec);
                    }
                    updateAnswerRow(rowRec, question, answer, idx);

                    const currentAtIdx = listEl.children[idx];
                    if (currentAtIdx !== rowRec.root) {
                        listEl.insertBefore(rowRec.root, currentAtIdx || null);
                    }
                });
            }

            if (showMoreBtn) {
                if (!isGrouped && totalAnswers > initialVisibleAnswers) {
                    showMoreBtn.style.display = 'block';
                    setTextIfChanged(
                        showMoreBtn,
                        isExpanded
                            ? `Свернуть до ${initialVisibleAnswers}`
                            : `Показать все ${totalAnswers} ${pluralVariants(totalAnswers)}`
                    );
                    setAttrIfChanged(showMoreBtn, 'aria-expanded', String(isExpanded));
                } else {
                    showMoreBtn.style.display = 'none';
                }
            }
        }

        function createQuestionCard(question) {
            const card = doc.createElement('article');
            card.className = 'ms-card';
            card.setAttribute('data-question-id', question.id);

            const head = doc.createElement('div');
            head.className = 'ms-card__head';

            const headRow = doc.createElement('div');
            headRow.className = 'ms-card__head-row';

            const jumpBtn = doc.createElement('button');
            jumpBtn.type = 'button';
            jumpBtn.className = 'ms-card__jump-btn';
            jumpBtn.setAttribute('data-testid', 'jump-question-btn');

            const numEl = doc.createElement('span');
            numEl.className = 'ms-card__num';

            const promptEl = doc.createElement('span');
            promptEl.className = 'ms-card__prompt';

            const jumpIconEl = doc.createElement('span');
            jumpIconEl.className = 'ms-card__jump-icon';
            jumpIconEl.setAttribute('aria-hidden', 'true');
            jumpIconEl.appendChild(createSvgIcon(doc, 'jump', 'ms-icon--xs'));

            jumpBtn.appendChild(numEl);
            jumpBtn.appendChild(promptEl);
            jumpBtn.appendChild(jumpIconEl);

            headRow.appendChild(jumpBtn);

            const headActions = doc.createElement('div');
            headActions.className = 'ms-card__head-actions';

            const applyQuestionBtn = doc.createElement('button');
            applyQuestionBtn.type = 'button';
            applyQuestionBtn.className = 'ms-card__group-btn';
            applyQuestionBtn.setAttribute('data-testid', 'card-apply-question-btn');
            applyQuestionBtn.style.display = 'none';

            const questionStatusEl = doc.createElement('span');
            questionStatusEl.className = 'ms-card__status';
            questionStatusEl.setAttribute('data-testid', 'question-apply-status');
            questionStatusEl.style.display = 'none';

            const undoQuestionBtn = doc.createElement('button');
            undoQuestionBtn.type = 'button';
            undoQuestionBtn.className = 'ms-link-btn';
            undoQuestionBtn.setAttribute('data-testid', 'undo-question-btn');
            undoQuestionBtn.textContent = 'Отменить';
            undoQuestionBtn.style.display = 'none';

            headActions.appendChild(applyQuestionBtn);
            headActions.appendChild(questionStatusEl);
            headActions.appendChild(undoQuestionBtn);

            head.appendChild(headRow);
            head.appendChild(headActions);

            const bodyCol = doc.createElement('div');
            bodyCol.className = 'ms-card__body';

            const promptExpandBtn = doc.createElement('button');
            promptExpandBtn.type = 'button';
            promptExpandBtn.className = 'ms-link-btn';
            promptExpandBtn.style.display = 'none';

            const errorEl = doc.createElement('div');
            errorEl.className = 'ms-card__error';
            errorEl.style.display = 'none';

            const staleEl = doc.createElement('div');
            staleEl.className = 'ms-card__stale-note';
            staleEl.style.display = 'none';

            const answersListEl = doc.createElement('ul');
            answersListEl.className = 'ms-answers';

            const showMoreBtn = doc.createElement('button');
            showMoreBtn.type = 'button';
            showMoreBtn.className = 'ms-show-more-btn';
            showMoreBtn.setAttribute('data-testid', 'card-show-more');
            showMoreBtn.style.display = 'none';

            bodyCol.appendChild(promptExpandBtn);
            bodyCol.appendChild(errorEl);
            bodyCol.appendChild(staleEl);
            bodyCol.appendChild(answersListEl);
            bodyCol.appendChild(showMoreBtn);

            card.appendChild(head);
            card.appendChild(bodyCol);

            const rec = {
                root: card,
                headRow,
                shotBtn: null,
                jumpBtn,
                numEl,
                promptEl,
                jumpIconEl,
                headActions,
                applyQuestionBtn,
                questionStatusEl,
                undoQuestionBtn,
                promptExpandBtn,
                errorEl,
                staleEl,
                answersListEl,
                showMoreBtn,
                answerRowMap: new Map(),
                boundQuestion: question
            };

            jumpBtn.addEventListener('click', () => {
                const q = rec.boundQuestion;
                if (!q || typeof opts.onScrollToQuestion !== 'function') return;
                const handleScrollOutcome = (scrolled) => {
                    if (destroyed) return;
                    if (scrolled === false) {
                        applyAllFeedback = { status: 'partial', text: 'Вопрос не найден на странице' };
                        renderHeaderAndFooter();
                        announce('Вопрос не найден на странице');
                    }
                };
                try {
                    const res = opts.onScrollToQuestion(q.raw, {
                        questionId: q.id,
                        questionKey: q.questionKey || q.id,
                        instanceKey: q.instanceKey || '',
                        frameId: q.frameId,
                        domId: q.domId,
                        ui: api
                    });
                    if (res && typeof res.then === 'function') {
                        res.then(handleScrollOutcome, () => handleScrollOutcome(false));
                    } else {
                        handleScrollOutcome(res);
                    }
                } catch (_) {
                    handleScrollOutcome(false);
                }
            });

            applyQuestionBtn.addEventListener('click', (event) => {
                event.stopPropagation();
                if (rec.boundQuestion) triggerApplyQuestion(rec.boundQuestion);
            });

            undoQuestionBtn.addEventListener('click', (event) => {
                event.stopPropagation();
                const q = rec.boundQuestion;
                if (!q) return;
                const qFeedback = questionApplyFeedbackById.get(q.id);
                if (qFeedback?.batch) return runUndoOperation(qFeedback.batch);
                if (qFeedback && qFeedback.canUndo && qFeedback.undoToken) {
                    runUndoOperation({
                        scope: qFeedback.singleAnswer ? 'answer' : 'question',
                        questionId: q.id,
                        questionIds: [q.id],
                        question: q.raw,
                        result: qFeedback.result,
                        undoToken: qFeedback.undoToken
                    });
                }
            });

            promptExpandBtn.addEventListener('click', () => {
                const q = rec.boundQuestion;
                if (!q) return;
                if (expandedPrompts.has(q.id)) expandedPrompts.delete(q.id);
                else expandedPrompts.add(q.id);
                updateQuestionCard(rec, q);
            });

            showMoreBtn.addEventListener('click', () => {
                const q = rec.boundQuestion;
                if (!q) return;
                if (expandedAnswerLists.has(q.id)) expandedAnswerLists.delete(q.id);
                else expandedAnswerLists.add(q.id);
                updateCardAnswers(rec, q);
                if (openPopoverQuestionId === q.id) renderPopoverContent(q);
            });

            return rec;
        }

        function updateCardAnswers(cardRec, question) {
            reconcileAnswerList(cardRec.answersListEl, cardRec.answerRowMap, cardRec.showMoreBtn, question);
        }

        function syncCardScreenshotButton(cardRec) {
            if (!cardRec || !cardRec.headRow) return;
            if (screenshotButtonEnabled) {
                if (!cardRec.shotBtn) {
                    cardRec.shotBtn = createScreenshotButton((btn, event) => {
                        if (cardRec.boundQuestion) {
                            triggerScreenshotQuestion(cardRec.boundQuestion, btn, 'card', event);
                        }
                    });
                    cardRec.headRow.appendChild(cardRec.shotBtn);
                }
            } else if (cardRec.shotBtn) {
                if (cardRec.shotBtn.parentNode) {
                    cardRec.shotBtn.parentNode.removeChild(cardRec.shotBtn);
                }
                cardRec.shotBtn = null;
            }
        }

        function syncPopoverScreenshotButton() {
            if (!popoverHeaderActionsEl || !popoverCloseBtn) return;
            if (screenshotButtonEnabled && Boolean(openPopoverQuestionId)) {
                if (!popoverShotBtn) {
                    popoverShotBtn = createScreenshotButton((btn, event) => {
                        if (!openPopoverQuestionId) return;
                        const q = questionsById.get(openPopoverQuestionId);
                        if (q) triggerScreenshotQuestion(q, btn, 'popover', event);
                    });
                    popoverHeaderActionsEl.insertBefore(popoverShotBtn, popoverCloseBtn);
                }
            } else if (popoverShotBtn) {
                if (popoverShotBtn.parentNode) {
                    popoverShotBtn.parentNode.removeChild(popoverShotBtn);
                }
                popoverShotBtn = null;
            }
        }

        function updateQuestionCard(cardRec, question) {
            cardRec.boundQuestion = question;
            setAttrIfChanged(cardRec.root, 'data-kind', question.kind);
            setAttrIfChanged(cardRec.root, 'data-grouped-blanks', String(Boolean(question.isGroupedBlanks)));
            setTextIfChanged(cardRec.numEl, String(question.number));
            syncCardScreenshotButton(cardRec);

            const isLongPrompt = question.prompt.length > DEFAULT_LONG_PROMPT_THRESHOLD;
            const isPromptExpanded = expandedPrompts.has(question.id);
            const canScroll = typeof opts.onScrollToQuestion === 'function';
            setTextIfChanged(cardRec.promptEl, question.prompt);
            setAttrIfChanged(cardRec.promptEl, 'data-clamped', String(isLongPrompt && !isPromptExpanded));
            setAttrIfChanged(cardRec.promptEl, 'data-clickable', String(canScroll));
            cardRec.jumpBtn.disabled = !canScroll;
            setAttrIfChanged(cardRec.jumpBtn, 'aria-label', `Перейти к вопросу ${question.number}`);
            setAttrIfChanged(cardRec.jumpBtn, 'title', canScroll ? `Перейти к вопросу ${question.number}` : '');

            if (isLongPrompt) {
                cardRec.promptExpandBtn.style.display = 'inline-block';
                setTextIfChanged(cardRec.promptExpandBtn, isPromptExpanded ? 'Свернуть' : 'Весь вопрос');
            } else {
                cardRec.promptExpandBtn.style.display = 'none';
            }

            if (question.validationError) {
                cardRec.errorEl.style.display = 'block';
                const codeNote = question.validationError.code ? ` [${question.validationError.code}]` : '';
                setTextIfChanged(cardRec.errorEl, question.validationError.reason + codeNote);
            } else {
                cardRec.errorEl.style.display = 'none';
            }

            if (question.isStale || currentState.status === STATES.OFFLINE_WITH_CACHE) {
                cardRec.staleEl.style.display = 'block';
                const ts = formatTimestamp(question.cachedAt || currentState.cachedAt || currentState.updatedAt);
                setTextIfChanged(cardRec.staleEl, ts ? `Кэш · ${ts}` : 'Локальный кэш');
            } else {
                cardRec.staleEl.style.display = 'none';
            }

            // Question-level group apply, single status, and single real Undo link (zero per-answer bloat!)
            const quickInfo = getQuestionQuickApplyInfo(question);
            const busy = applyingQuestionIds.has(question.id);
            const qFeedback = questionApplyFeedbackById.get(question.id);
            const hasQuestionOk = Boolean(qFeedback && qFeedback.status === 'ok');
            const hasQuestionPartial = Boolean(qFeedback && qFeedback.status === 'partial');
            const showGroupBtn = Boolean(
                quickInfo
                && question.allowsMultipleAnswers
                && quickInfo.count >= 2
                && (typeof opts.onApplyQuestion === 'function' || typeof opts.onApplyAnswer === 'function')
            );

            if (showGroupBtn) {
                cardRec.applyQuestionBtn.style.display = 'inline-block';
                cardRec.applyQuestionBtn.disabled = busy;
                const progress = getGroupedVerifiedProgress(question);
                const isSingleSlotPartial = Boolean(hasQuestionOk && qFeedback.singleAnswer && progress.matched < quickInfo.count);
                const isFullGroupDone = Boolean(
                    hasQuestionOk
                    && !isSingleSlotPartial
                    && (
                        qFeedback.singleAnswer
                            ? progress.matched >= quickInfo.count
                            : (!qFeedback.totalCount || Number(qFeedback.appliedCount || quickInfo.count) >= quickInfo.count)
                    )
                );
                if (busy) {
                    setTextIfChanged(cardRec.applyQuestionBtn, 'Применяю…');
                    cardRec.questionStatusEl.style.display = 'none';
                } else if (isFullGroupDone) {
                    const countLabel = Number(qFeedback.appliedCount) >= quickInfo.count ? qFeedback.appliedCount : quickInfo.count;
                    setTextIfChanged(cardRec.applyQuestionBtn, `✓ Вставлено (${countLabel})`);
                    cardRec.questionStatusEl.style.display = 'none';
                } else if (isSingleSlotPartial) {
                    setTextIfChanged(cardRec.applyQuestionBtn, `Все верные (${quickInfo.count})`);
                    cardRec.questionStatusEl.style.display = 'inline-block';
                    setAttrIfChanged(cardRec.questionStatusEl, 'data-tone', 'partial');
                    setTextIfChanged(cardRec.questionStatusEl, `Вставлено ${Math.max(1, progress.matched)} из ${quickInfo.count}`);
                } else if (hasQuestionPartial) {
                    setTextIfChanged(cardRec.applyQuestionBtn, `Все верные (${quickInfo.count})`);
                    cardRec.questionStatusEl.style.display = 'inline-block';
                    setAttrIfChanged(cardRec.questionStatusEl, 'data-tone', 'partial');
                    setTextIfChanged(cardRec.questionStatusEl, qFeedback.text || `Вставлено ${qFeedback.appliedCount} из ${qFeedback.totalCount}`);
                } else {
                    setTextIfChanged(cardRec.applyQuestionBtn, `Все верные (${quickInfo.count})`);
                    cardRec.questionStatusEl.style.display = 'none';
                }
            } else {
                cardRec.applyQuestionBtn.style.display = 'none';
                if (hasQuestionOk) {
                    cardRec.questionStatusEl.style.display = 'inline-block';
                    setAttrIfChanged(cardRec.questionStatusEl, 'data-tone', 'ok');
                    const n = Number(qFeedback.appliedCount);
                    setTextIfChanged(cardRec.questionStatusEl, n > 1 ? `✓ Вставлено (${n})` : '✓ Вставлено');
                } else if (hasQuestionPartial) {
                    cardRec.questionStatusEl.style.display = 'inline-block';
                    setAttrIfChanged(cardRec.questionStatusEl, 'data-tone', 'partial');
                    setTextIfChanged(cardRec.questionStatusEl, qFeedback.text || `Вставлено ${qFeedback.appliedCount} из ${qFeedback.totalCount}`);
                } else {
                    cardRec.questionStatusEl.style.display = 'none';
                }
            }

            if (question.raw.autoStatus) {
                cardRec.questionStatusEl.style.display = 'inline-block';
                setAttrIfChanged(cardRec.questionStatusEl, 'data-tone', 'muted');
                setTextIfChanged(cardRec.questionStatusEl, question.raw.autoStatus);
            }
            const showQuestionUndo = Boolean(
                qFeedback
                && (qFeedback.status === 'ok' || qFeedback.status === 'partial')
                && qFeedback.canUndo
                && qFeedback.undoToken
                && typeof opts.onUndo === 'function'
            );
            setTextIfChanged(cardRec.undoQuestionBtn, qFeedback?.batch ? 'Отменить все' : 'Отменить');
            cardRec.undoQuestionBtn.style.display = showQuestionUndo ? 'inline-block' : 'none';

            updateCardAnswers(cardRec, question);
        }

        function reconcileQuestionCards() {
            if (!cardsContainerEl || isSidebarDisabled()) {
                if (cardMap.size > 0) {
                    cardMap.clear();
                    if (cardsContainerEl) cardsContainerEl.replaceChildren();
                }
                renderHeaderAndFooter();
                return;
            }
            const desiredIds = new Set(questions.map((q) => q.id));

            Array.from(cardMap.keys()).forEach((id) => {
                if (!desiredIds.has(id)) {
                    const rec = cardMap.get(id);
                    if (rec && rec.root && rec.root.parentNode === cardsContainerEl) {
                        cardsContainerEl.removeChild(rec.root);
                    }
                    cardMap.delete(id);
                }
            });

            questions.forEach((question, idx) => {
                let cardRec = cardMap.get(question.id);
                if (!cardRec) {
                    cardRec = createQuestionCard(question);
                    cardMap.set(question.id, cardRec);
                }
                updateQuestionCard(cardRec, question);

                const currentAtIdx = cardsContainerEl.children[idx];
                if (currentAtIdx !== cardRec.root) {
                    cardsContainerEl.insertBefore(cardRec.root, currentAtIdx || null);
                }
            });

            updateToolbarCounts();
            applyFiltersToCards();
            renderHeaderAndFooter();
        }

        function updateInlineTriggerAppearance(rec, metaOverride) {
            const q = questionsById.get(rec.questionId);
            const mergedMeta = Object.assign({}, rec.meta || {}, metaOverride || {});
            rec.meta = mergedMeta;

            let tone = mergedMeta.tone || 'neutral';
            let countLabel = mergedMeta.label || '';

            if (q) {
                const usefulAnswers = getUsefulVisibleAnswersForQuestion(q);
                if (q.validationError) {
                    tone = 'error';
                    countLabel = '!';
                } else if (q.isGroupedBlanks && Array.isArray(q.slots) && q.slots.length > 0) {
                    const answeredSlots = q.slots.filter((slot) => {
                        const slotNum = Number(slot.slotNumber || 0);
                        return usefulAnswers.some((a) => Number(a.slotNumber) === slotNum);
                    });
                    if (answeredSlots.length > 0) {
                        tone = usefulAnswers.some((a) => a.source === ANSWER_SOURCES.VERIFIED) ? 'verified' : 'fallback';
                        countLabel = String(answeredSlots.length);
                    } else {
                        tone = 'neutral';
                        countLabel = '';
                    }
                } else if (usefulAnswers.some((a) => a.source === ANSWER_SOURCES.VERIFIED)) {
                    tone = 'verified';
                    countLabel = String(usefulAnswers.length);
                } else if (usefulAnswers.length > 0) {
                    tone = 'fallback';
                    countLabel = String(usefulAnswers.length);
                } else {
                    tone = 'neutral';
                    countLabel = '';
                }
            } else if (!countLabel) {
                countLabel = currentState.status === STATES.LOADING ? '…' : '';
            }

            setAttrIfChanged(rec.button, 'data-tone', tone);
            setAttrIfChanged(rec.button, 'aria-expanded', String(openPopoverQuestionId === rec.questionId && !isHidden));
            setAttrIfChanged(rec.button, 'data-hidden', String(isHidden));
            setTextIfChanged(rec.countEl, countLabel);
            setTextIfChanged(rec.statusEl, q?.raw.autoStatus || '');

            const ariaLabel = mergedMeta.ariaLabel
                || (q ? `Ответы для вопроса ${q.number}` : `Ответы для вопроса ${rec.questionId}`);
            setAttrIfChanged(rec.button, 'aria-label', ariaLabel);
            setAttrIfChanged(rec.button, 'title', ariaLabel);
        }

        function syncAllInlineTriggers() {
            inlineTriggers.forEach((rec) => updateInlineTriggerAppearance(rec));
        }

        function renderPopoverContent(question) {
            if (!popoverEl || !question) return;
            if (popoverRenderQuestionId !== question.id) {
                popoverRowMap.clear();
                popoverListEl.replaceChildren();
                popoverRenderQuestionId = question.id;
                setPopoverStatusMessage('', '');
            }
            syncPopoverScreenshotButton();

            setTextIfChanged(popoverTitleEl, `${question.number}. ${question.prompt}`);
            const visibleAnswers = getVisibleAnswersForQuestion(question);
            const metaParts = [];
            if (question.isGroupedBlanks && question.slotCount > 0) {
                metaParts.push(`${question.slotCount} пропуск${question.slotCount === 1 ? '' : (question.slotCount <= 4 ? 'а' : 'ов')}`);
            } else if (visibleAnswers.length > 0) {
                metaParts.push(`${visibleAnswers.length} ${pluralVariants(visibleAnswers.length)}`);
            }
            if (question.isStale || currentState.status === STATES.OFFLINE_WITH_CACHE) {
                metaParts.push('Локальный кэш');
            }
            if (question.raw.autoStatus) metaParts.push(question.raw.autoStatus);
            setTextIfChanged(popoverMetaEl, metaParts.join(' · '));
            popoverMetaEl.style.display = metaParts.length > 0 ? 'block' : 'none';

            if (question.validationError) {
                popoverErrorEl.style.display = 'block';
                setTextIfChanged(popoverErrorEl, question.validationError.reason);
            } else {
                popoverErrorEl.style.display = 'none';
            }

            const quickInfo = getQuestionQuickApplyInfo(question);
            const qFeedback = questionApplyFeedbackById.get(question.id);
            const showQuickBtn = Boolean(
                quickInfo
                && question.allowsMultipleAnswers
                && quickInfo.count >= 2
                && (typeof opts.onApplyQuestion === 'function' || typeof opts.onApplyAnswer === 'function')
            );
            setTextIfChanged(popoverUndoBtn, qFeedback?.batch ? 'Отменить все' : 'Отменить');
            const showPopoverUndo = Boolean(
                qFeedback
                && (qFeedback.status === 'ok' || qFeedback.status === 'partial')
                && qFeedback.canUndo
                && qFeedback.undoToken
                && typeof opts.onUndo === 'function'
            );
            const progress = showQuickBtn ? getGroupedVerifiedProgress(question) : { matched: 0, total: 0 };
            const isSingleSlotPartial = Boolean(showQuickBtn && qFeedback && qFeedback.status === 'ok' && qFeedback.singleAnswer && progress.matched < quickInfo.count);
            const isFullGroupDone = Boolean(
                showQuickBtn
                && qFeedback
                && qFeedback.status === 'ok'
                && !isSingleSlotPartial
                && (
                    qFeedback.singleAnswer
                        ? progress.matched >= quickInfo.count
                        : (!qFeedback.totalCount || Number(qFeedback.appliedCount || quickInfo.count) >= quickInfo.count)
                )
            );
            const showPopoverStatus = Boolean(
                qFeedback
                && (qFeedback.status === 'partial' || isSingleSlotPartial || (!showQuickBtn && qFeedback.status === 'ok'))
            );
            if (showQuickBtn || showPopoverUndo || showPopoverStatus) {
                popoverQuickWrap.style.display = 'flex';
                if (showQuickBtn) {
                    popoverApplyQuestionBtn.style.display = 'inline-flex';
                    const busy = applyingQuestionIds.has(question.id);
                    popoverApplyQuestionBtn.disabled = busy;
                    if (busy) {
                        setTextIfChanged(popoverApplyQuestionBtn, 'Применяю…');
                    } else if (isFullGroupDone) {
                        const countLabel = Number(qFeedback.appliedCount) >= quickInfo.count ? qFeedback.appliedCount : quickInfo.count;
                        setTextIfChanged(popoverApplyQuestionBtn, `✓ Вставлено (${countLabel})`);
                    } else {
                        setTextIfChanged(popoverApplyQuestionBtn, `Все верные (${quickInfo.count})`);
                    }
                } else {
                    popoverApplyQuestionBtn.style.display = 'none';
                }
                if (showPopoverStatus) {
                    popoverApplyQuestionStatus.style.display = 'block';
                    setTextIfChanged(
                        popoverApplyQuestionStatus,
                        isSingleSlotPartial
                            ? `Вставлено ${Math.max(1, progress.matched)} из ${quickInfo.count}`
                            : (qFeedback.status === 'partial'
                                ? (qFeedback.text || `Вставлено ${qFeedback.appliedCount} из ${qFeedback.totalCount}`)
                                : '✓ Вставлено')
                    );
                } else {
                    popoverApplyQuestionStatus.style.display = 'none';
                }
                if (popoverUndoBtn) {
                    popoverUndoBtn.style.display = showPopoverUndo ? 'inline-block' : 'none';
                }
            } else {
                popoverQuickWrap.style.display = 'none';
            }

            reconcileAnswerList(popoverListEl, popoverRowMap, popoverShowMoreBtn, question);
        }

        function repositionPopover() {
            if (!openPopoverQuestionId || !popoverEl || isHidden) return null;
            const anchor = activePopoverAnchor || inlineTriggers.get(openPopoverQuestionId)?.button || null;
            if (!anchor || typeof anchor.getBoundingClientRect !== 'function') return null;
            const anchorRect = anchor.getBoundingClientRect();
            const viewport = {
                width: Number(win?.innerWidth) || 1024,
                height: Number(win?.innerHeight) || 768
            };
            const width = Math.min(324, viewport.width - 24);
            popoverEl.style.width = width + 'px';
            const height = popoverEl.getBoundingClientRect?.().height || 240;
            const pos = computePopoverPosition(
                anchorRect,
                { width, height },
                viewport
            );
            popoverEl.style.top = pos.top + 'px';
            popoverEl.style.left = pos.left + 'px';
            popoverEl.style.width = pos.width + 'px';
            popoverEl.style.maxHeight = pos.maxHeight + 'px';
            setAttrIfChanged(popoverEl, 'data-placement', pos.placement);
            setAttrIfChanged(popoverEl, 'data-flipped', String(pos.flippedVertical));
            setAttrIfChanged(popoverEl, 'data-shifted', String(pos.shiftedHorizontal));
            return pos;
        }

        function openPopover(questionId, anchorEl) {
            if (destroyed) return false;
            ensureMounted();
            if (isHidden) return false;
            const qId = String(questionId);
            let question = questionsById.get(qId);
            if (!question) {
                question = normalizeQuestion({ id: qId, prompt: 'Вопрос ' + qId, answers: [] }, 0);
            }
            const triggerRec = inlineTriggers.get(qId);
            activePopoverAnchor = anchorEl || triggerRec?.button || triggerRec?.host || null;
            activePopoverTriggerButton = triggerRec?.button || (anchorEl && typeof anchorEl.focus === 'function' ? anchorEl : null);
            openPopoverQuestionId = qId;

            renderPopoverContent(question);
            setAttrIfChanged(popoverEl, 'data-open', 'true');
            setAttrIfChanged(popoverEl, 'data-question-id', qId);
            syncAllInlineTriggers();
            repositionPopover();
            return true;
        }

        function closePopover(closeOpts) {
            if (!openPopoverQuestionId) {
                activePopoverAnchor = null;
                activePopoverTriggerButton = null;
                if (popoverEl) setAttrIfChanged(popoverEl, 'data-open', 'false');
                syncPopoverScreenshotButton();
                syncAllInlineTriggers();
                return;
            }
            const restoreFocus = closeOpts?.restoreFocus !== false;
            const focusTarget = activePopoverTriggerButton;

            openPopoverQuestionId = null;
            activePopoverAnchor = null;
            activePopoverTriggerButton = null;

            if (popoverEl) setAttrIfChanged(popoverEl, 'data-open', 'false');
            syncPopoverScreenshotButton();
            syncAllInlineTriggers();

            if (restoreFocus && focusTarget && typeof focusTarget.focus === 'function') {
                focusTarget.focus();
            }
        }

        function getVisiblePanelAnswerButtons() {
            if (!cardsContainerEl) return [];
            const cards = Array.from(cardsContainerEl.querySelectorAll('.ms-card:not([data-filtered-out="true"])'));
            const buttons = [];
            cards.forEach((card) => {
                // P1-9: Never include incorrect answers in keyboard quick-selection (arrows or 1-9).
                card.querySelectorAll('.ms-answer:not([data-source="incorrect"]) .ms-ans-row:not(:disabled)')
                    .forEach((btn) => buttons.push(btn));
            });
            return buttons;
        }

        function isFocusInsidePanel() {
            const active = shadowRoot && shadowRoot.activeElement;
            if (!active || !panelEl) return false;
            return panelEl.contains(active);
        }

        function isFocusInsideStickUi() {
            const active = shadowRoot && shadowRoot.activeElement;
            if (!active) return false;
            return Boolean(
                (panelEl && panelEl.contains(active))
                || (popoverEl && popoverEl.contains(active))
                || (toggleBtn && (toggleBtn === active || toggleBtn.contains(active)))
            );
        }

        function openPanel() {
            if (destroyed) return;
            ensureMounted();
            if (isSidebarDisabled()) return;
            if (isHidden) setHidden(false);
            if (!isOpen) {
                isOpen = true;
                renderVisibility();
                renderToggleState();
                if (typeof opts.onPanelToggle === 'function') {
                    opts.onPanelToggle(true, { ui: api });
                }
            }
        }

        function closePanel(closeOpts) {
            if (!isOpen) return;
            const restoreFocus = closeOpts?.restoreFocus !== false;
            isOpen = false;
            renderVisibility();
            renderToggleState();
            if (typeof opts.onPanelToggle === 'function') {
                opts.onPanelToggle(false, { ui: api });
            }
            if (restoreFocus && !isHidden && !isSidebarDisabled() && collapsedMode === 'strip' && toggleBtn && typeof toggleBtn.focus === 'function') {
                toggleBtn.focus();
            }
        }

        function togglePanel(force) {
            if (isSidebarDisabled()) return;
            const next = typeof force === 'boolean' ? force : !isOpen;
            if (next) openPanel();
            else closePanel({ restoreFocus: false });
        }

        function setDisplayMode(mode) {
            if (!DISPLAY_MODES.includes(mode)) return;
            if (displayMode === mode) return;
            // Always close any open popover and clear anchor/ARIA state on mode transition.
            closePopover({ restoreFocus: false });
            displayMode = mode;
            if (displayMode === 'popover') {
                isOpen = false;
                unmountSidebarDom();
            } else {
                ensureSidebarMounted();
                reconcileQuestionCards();
                renderStateBanner();
                renderUpdateNoticeBar();
            }
            renderVisibility();
            renderToggleState();
            syncAllInlineTriggers();
        }

        function getDisplayMode() {
            return displayMode;
        }

        function setScreenshotButtonEnabled(enabled) {
            const next = enabled === true;
            if (screenshotButtonEnabled === next) return;
            screenshotButtonEnabled = next;
            cardMap.forEach((cardRec) => syncCardScreenshotButton(cardRec));
            syncPopoverScreenshotButton();
        }

        function getScreenshotButtonEnabled() {
            return screenshotButtonEnabled;
        }

        function setHidden(hidden) {
            if (destroyed) return;
            ensureMounted();
            const nextHidden = Boolean(hidden);
            if (nextHidden) {
                closeReplaceConfirm();
                if (openPopoverQuestionId) {
                    closePopover({ restoreFocus: false });
                }
            }
            isHidden = nextHidden;
            renderVisibility();
            renderToggleState();
            syncAllInlineTriggers();
            announce(nextHidden ? 'Палочка скрыта.' : 'Палочка показана.');
        }

        function setHotkeyHint(nextHint) {
            const cleaned = typeof nextHint === 'string' && nextHint.trim() ? nextHint.trim() : 'Alt+KeyS';
            hotkeyHint = cleaned;
            if (footerHotkeyKbdEl) {
                setTextIfChanged(footerHotkeyKbdEl, formatHotkeyDisplay(hotkeyHint));
            }
            if (restorePillBtn) {
                const label = 'Показать палочку (' + formatHotkeyDisplay(hotkeyHint) + ')';
                setAttrIfChanged(restorePillBtn, 'title', label);
                setAttrIfChanged(restorePillBtn, 'aria-label', label);
            }
        }

        function getHotkeyHint() {
            return hotkeyHint;
        }

        function getPanelSize() {
            return preferredPanelSize ? Object.assign({}, preferredPanelSize) : null;
        }

        function setTheme(theme, themeOpts) {
            if (!THEME_MODES.includes(theme)) return;
            themePreference = theme;
            syncThemeAttributes();
            if (!themeOpts?.silent && typeof opts.onThemeChange === 'function') {
                opts.onThemeChange(getTheme(), { ui: api });
            }
        }

        function getTheme() {
            return { preference: themePreference, resolved: resolveTheme() };
        }

        function setCollapsedMode(mode) {
            if (!COLLAPSED_MODES.includes(mode)) return;
            collapsedMode = mode;
            renderVisibility();
            renderToggleState();
        }

        function getCollapsedMode() {
            return collapsedMode;
        }

        function setShowFallbackStats(show) {
            const next = Boolean(show);
            if (showFallbackStats === next) return;
            showFallbackStats = next;
            reconcileQuestionCards();
            renderStateBanner();
            renderToggleState();
            syncAllInlineTriggers();
            if (openPopoverQuestionId) {
                const openQ = questionsById.get(openPopoverQuestionId);
                if (openQ) renderPopoverContent(openQ);
            }
        }

        function getShowFallbackStats() {
            return showFallbackStats;
        }

        function setState(nextState) {
            if (destroyed) return;
            ensureMounted();
            const patch = typeof nextState === 'string'
                ? { status: nextState }
                : (nextState && typeof nextState === 'object' ? nextState : {});

            const nextStatus = Object.values(STATES).includes(patch.status)
                ? patch.status
                : currentState.status;

            currentState = {
                status: nextStatus,
                message: patch.message !== undefined ? String(patch.message) : (patch.status && patch.status !== currentState.status ? '' : currentState.message),
                detail: patch.detail !== undefined ? String(patch.detail) : (patch.status && patch.status !== currentState.status ? '' : currentState.detail),
                retryAfterSeconds: patch.retryAfterSeconds !== undefined
                    ? Math.max(0, Number(patch.retryAfterSeconds) || 0)
                    : (patch.retryAfter !== undefined ? Math.max(0, Number(patch.retryAfter) || 0) : 0),
                cachedAt: patch.cachedAt !== undefined ? patch.cachedAt : (nextStatus === STATES.OFFLINE_WITH_CACHE ? currentState.cachedAt : null),
                updatedAt: patch.updatedAt !== undefined ? patch.updatedAt : currentState.updatedAt,
                errors: Array.isArray(patch.errors) ? patch.errors : (nextStatus === STATES.VALIDATION_ERROR ? currentState.errors : []),
                matchedCount: patch.matchedCount !== undefined ? patch.matchedCount : null,
                totalCount: patch.totalCount !== undefined ? patch.totalCount : null,
                canRetry: patch.canRetry !== undefined ? Boolean(patch.canRetry) : true
            };

            if (nextStatus === STATES.RATE_LIMITED) {
                startRateLimitTimer(currentState.retryAfterSeconds);
            } else {
                stopRateLimitTimer();
                rateLimitRemaining = 0;
            }

            renderStateBanner();
            renderToggleState();
            reconcileQuestionCards();
            syncAllInlineTriggers();

            if (openPopoverQuestionId) {
                const openQ = questionsById.get(openPopoverQuestionId);
                if (openQ) renderPopoverContent(openQ);
            }
        }

        function getState() {
            return Object.assign({}, currentState, {
                rateLimitRemaining,
                isOpen,
                isHidden,
                displayMode,
                screenshotButtonEnabled,
                collapsedMode,
                showFallbackStats,
                theme: getTheme(),
                openPopoverQuestionId
            });
        }

        function clearExpansions() {
            expandedPrompts.clear();
            expandedAnswerLists.clear();
            expandedAnswerTexts.clear();
        }

        function setQuestions(rawQuestions) {
            if (destroyed) return;
            ensureMounted();
            const list = Array.isArray(rawQuestions) ? rawQuestions : [];
            questions = list.map((q, idx) => normalizeQuestion(q, idx));
            questionsById = new Map();
            questions.forEach((q) => questionsById.set(q.id, q));

            const nextIdsSig = questions.map((q) => q.id).join('|');
            if (nextIdsSig !== lastQuestionIdsSig) {
                clearExpansions();
                if (lastQuestionIdsSig !== '') {
                    const keepScreenshotMsg = Boolean(
                        applyAllFeedback
                        && applyAllFeedback.isScreenshotFeedback
                        && Number(applyAllFeedback.expiresAt || 0) > Date.now()
                    );
                    // Only drop undo context if none of its referenced questions remain on the page
                    // (preserves local Undo/confirm when an iframe syncs an additional question on a mixed page!).
                    if (lastUndoContext) {
                        const undoIds = Array.isArray(lastUndoContext.questionIds) ? lastUndoContext.questionIds : [];
                        const stillPresent = undoIds.length > 0 && undoIds.some((qId) => questionsById.has(qId));
                        if (!stillPresent) {
                            lastUndoContext = null;
                            if (!keepScreenshotMsg) applyAllFeedback = null;
                        }
                    } else if (!keepScreenshotMsg) {
                        applyAllFeedback = null;
                    }
                }
                lastQuestionIdsSig = nextIdsSig;
                Array.from(questionApplyFeedbackById.keys()).forEach((qId) => {
                    if (!questionsById.has(qId)) questionApplyFeedbackById.delete(qId);
                });
                Array.from(applyFeedbackByKey.keys()).forEach((compKey) => {
                    const qId = compKey.split('::')[0];
                    if (!questionsById.has(qId)) applyFeedbackByKey.delete(compKey);
                });
            }

            if (isReplaceConfirmOpen && pendingReplacePlan && Array.isArray(pendingReplacePlan.targetPlan)) {
                const planStillValid = pendingReplacePlan.targetPlan.every((entry) => {
                    const matchQ = questionsById.get(String(entry.groupQuestionId || entry.questionId));
                    if (!matchQ) return false;
                    if (entry.groupQuestionId && Array.isArray(matchQ.memberPlans)) {
                        const mp = matchQ.memberPlans.find((m) => String(m.questionId) === String(entry.questionId) || String(m.questionKey) === String(entry.questionKey));
                        if (!mp) return false;
                        if (entry.stateSignature && mp.stateSignature && entry.stateSignature !== mp.stateSignature) return false;
                        if (entry.targetAnswersFingerprint && mp.verifiedTargetsFingerprint && entry.targetAnswersFingerprint !== mp.verifiedTargetsFingerprint) return false;
                        return true;
                    }
                    if (entry.stateSignature && matchQ.stateSignature && entry.stateSignature !== matchQ.stateSignature) return false;
                    if (entry.targetAnswersFingerprint && matchQ.verifiedTargetsFingerprint && entry.targetAnswersFingerprint !== matchQ.verifiedTargetsFingerprint) return false;
                    return true;
                });
                if (!planStillValid) {
                    closeReplaceConfirm();
                }
            }

            reconcileQuestionCards();
            renderStateBanner();
            renderToggleState();
            syncAllInlineTriggers();

            if (openPopoverQuestionId) {
                const updatedQ = questionsById.get(openPopoverQuestionId);
                if (updatedQ) {
                    renderPopoverContent(updatedQ);
                    repositionPopover();
                }
            }
        }

        function getQuestions() {
            return questions.slice();
        }

        function setUpdateInfo(info) {
            if (destroyed) return;
            ensureMounted();
            if (!info || typeof info !== 'object' || info.available !== true) {
                updateInfo = null;
                renderUpdateNoticeBar();
                return;
            }
            const latestVersion = String(info.latestVersion || '').trim().replace(/^v/i, '');
            const safeUrl = sanitizeUpdateReleaseUrl(info.releaseUrl);
            if (!latestVersion || !safeUrl) {
                updateInfo = null;
                renderUpdateNoticeBar();
                return;
            }
            updateInfo = {
                available: true,
                latestVersion,
                currentVersion: String(info.currentVersion || '').trim().replace(/^v/i, ''),
                releaseUrl: safeUrl,
                requiredVersion: String(info.requiredVersion || '').trim().replace(/^v/i, ''),
                isMandatory: Boolean(info.isMandatory),
                dismissed: false
            };
            renderUpdateNoticeBar();
        }

        function setFilter(filterId) {
            if (!filterButtons.has(filterId)) return;
            activeFilter = filterId;
            updateToolbarCounts();
            applyFiltersToCards();
        }

        function setSearch(query) {
            searchQuery = String(query || '');
            if (searchInput && searchInput.value !== searchQuery) {
                searchInput.value = searchQuery;
            }
            applyFiltersToCards();
        }

        function mountInlineTrigger(anchorEl, questionId, meta) {
            if (destroyed || !anchorEl) return null;
            ensureMounted();
            const qId = String(questionId);
            const placement = (meta && typeof meta.placement === 'string') ? meta.placement : 'append';
            const referenceNode = (meta && meta.referenceNode) ? meta.referenceNode : null;
            let rec = inlineTriggers.get(qId);

            if (rec) {
                rec.anchorEl = anchorEl;
                rec.placement = placement;
                rec.referenceNode = referenceNode;
                attachInlineHostToAnchor(rec);
                syncThemeAttributes();
                updateInlineTriggerAppearance(rec, meta);
                return rec.handle;
            }

            const host = doc.createElement('span');
            host.setAttribute(HOST_ATTRIBUTE, 'inline');
            applyInlineHostIsolationStyles(host);

            const tShadow = host.attachShadow({ mode: 'closed' });
            const styleEl = doc.createElement('style');
            styleEl.setAttribute('data-moodush-style', 'inline-trigger');
            styleEl.textContent = inlineCss;
            tShadow.appendChild(styleEl);

            const btn = doc.createElement('button');
            btn.type = 'button';
            btn.className = 'ms-inline-trigger';
            btn.setAttribute('data-testid', 'inline-trigger');
            btn.setAttribute('data-question-id', qId);
            btn.setAttribute('aria-haspopup', 'dialog');
            btn.setAttribute('aria-controls', instanceId + '-popover');
            btn.setAttribute('aria-expanded', 'false');

            const iconEl = createSvgIcon(doc, 'wand', 'ms-icon--inline');
            const dotEl = doc.createElement('span');
            dotEl.className = 'ms-inline-trigger__dot';
            dotEl.setAttribute('aria-hidden', 'true');
            const countEl = doc.createElement('span');
            countEl.className = 'ms-inline-trigger__count';
            countEl.textContent = '';

            btn.appendChild(iconEl);
            btn.appendChild(dotEl);
            btn.appendChild(countEl);

            btn.addEventListener('click', (event) => {
                event.stopPropagation();
                if (displayMode === 'popover') {
                    if (openPopoverQuestionId === qId) {
                        closePopover({ restoreFocus: true });
                    } else {
                        openPopover(qId, btn);
                    }
                    return;
                }
                // displayMode === 'sidebar': strictly open/focus/scroll sidebar, NEVER open popover!
                if (openPopoverQuestionId) {
                    closePopover({ restoreFocus: false });
                }
                if (opts.inlineOnly) {
                    if (typeof opts.onInlineTriggerOpen === 'function') {
                        const q = questionsById.get(qId);
                        opts.onInlineTriggerOpen({
                            questionId: qId,
                            questionKey: q?.questionKey || qId,
                            domId: q?.domId || '',
                            frameId: q?.frameId || '',
                            ui: api
                        });
                    }
                    return;
                }
                if (!isOpen) {
                    openPanel();
                }
                focusQuestion(qId);
            });

            tShadow.appendChild(btn);
            const statusEl = doc.createElement('small');
            statusEl.style.cssText = 'align-self:center;white-space:normal;font:12px/1.35 system-ui;color:var(--ms-text-secondary);max-width:22em';
            tShadow.appendChild(statusEl);

            const handle = {
                questionId: qId,
                host,
                shadowRoot: tShadow,
                button: btn,
                update(nextMeta) {
                    updateInlineTriggerAppearance(rec, nextMeta);
                },
                unmount() {
                    unmountInlineTrigger(qId);
                }
            };

            rec = {
                questionId: qId,
                anchorEl,
                placement,
                referenceNode,
                host,
                shadowRoot: tShadow,
                button: btn,
                statusEl,
                countEl,
                meta: meta || {},
                handle,
                isConnected() {
                    return Boolean(host && host.isConnected);
                }
            };

            attachInlineHostToAnchor(rec);
            inlineTriggers.set(qId, rec);
            syncThemeAttributes();
            updateInlineTriggerAppearance(rec, meta);
            return handle;
        }

        function unmountInlineTrigger(questionId) {
            const qId = String(questionId);
            const rec = inlineTriggers.get(qId);
            if (!rec) return;
            if (openPopoverQuestionId === qId) closePopover({ restoreFocus: false });
            if (rec.host && rec.host.parentNode) rec.host.parentNode.removeChild(rec.host);
            inlineTriggers.delete(qId);
        }

        function clearFocusedCardHighlight() {
            if (focusedCardTimer) {
                clearTimeout(focusedCardTimer);
                focusedCardTimer = null;
            }
            if (focusedCardEl) {
                focusedCardEl.classList.remove('ms-question-focused');
                focusedCardEl = null;
            }
        }

        function focusQuestion(questionId) {
            if (destroyed || !questionId) return false;
            const targetId = String(questionId);
            const cardRec = cardMap.get(targetId)
                || Array.from(cardMap.values()).find((rec) => {
                    const bq = rec.boundQuestion;
                    if (!bq) return false;
                    return bq.questionKey === targetId
                        || bq.instanceKey === targetId
                        || (bq.domId && bq.domId === targetId)
                        || (Array.isArray(bq.memberQuestionIds) && bq.memberQuestionIds.includes(targetId))
                        || (Array.isArray(bq.memberQuestionKeys) && bq.memberQuestionKeys.includes(targetId))
                        || (Array.isArray(bq.memberInstanceKeys) && bq.memberInstanceKeys.includes(targetId));
                });
            if (!cardRec) return false;

            // Reset blocking filter/search if the target question is currently hidden!
            if (cardRec.root.getAttribute('data-filtered-out') === 'true') {
                activeFilter = 'all';
                searchQuery = '';
                if (searchInput && searchInput.value !== '') {
                    searchInput.value = '';
                }
                updateToolbarCounts();
                applyFiltersToCards();
            }

            try {
                if (bodyEl) {
                    const cardRect = typeof cardRec.root.getBoundingClientRect === 'function'
                        ? cardRec.root.getBoundingClientRect()
                        : null;
                    const bodyRect = typeof bodyEl.getBoundingClientRect === 'function'
                        ? bodyEl.getBoundingClientRect()
                        : null;
                    let targetScrollTop = 0;
                    const bodyHeight = (bodyRect && bodyRect.height > 0)
                        ? bodyRect.height
                        : (Number(bodyEl.clientHeight) || 360);
                    const upperThirdOffset = Math.round(bodyHeight * 0.28);
                    if (cardRect && bodyRect && (cardRect.height > 0 || bodyRect.height > 0)) {
                        const currentTop = Number(bodyEl.scrollTop) || 0;
                        const offsetInBody = (cardRect.top - bodyRect.top) + currentTop;
                        targetScrollTop = Math.max(0, Math.round(offsetInBody - upperThirdOffset));
                    } else {
                        const offsetTop = Number(cardRec.root.offsetTop) || 0;
                        targetScrollTop = Math.max(0, Math.round(offsetTop - upperThirdOffset));
                    }
                    const reduced = Boolean(win && typeof win.matchMedia === 'function' && win.matchMedia('(prefers-reduced-motion: reduce)').matches);
                    const behavior = reduced ? 'auto' : 'smooth';
                    if (typeof bodyEl.scrollTo === 'function') {
                        try {
                            bodyEl.scrollTo({ top: targetScrollTop, behavior });
                        } catch (_) {
                            bodyEl.scrollTop = targetScrollTop;
                        }
                    } else {
                        bodyEl.scrollTop = targetScrollTop;
                    }
                } else if (typeof cardRec.root.scrollIntoView === 'function') {
                    cardRec.root.scrollIntoView({ behavior: 'auto', block: 'nearest' });
                }

                clearFocusedCardHighlight();
                focusedCardEl = cardRec.root;
                focusedCardEl.classList.add('ms-question-focused');
                focusedCardTimer = setTimeout(() => {
                    clearFocusedCardHighlight();
                }, 1600);

                if (cardRec.jumpBtn && typeof cardRec.jumpBtn.focus === 'function') {
                    cardRec.jumpBtn.focus({ preventScroll: true });
                }
            } catch (_) {}
            return true;
        }

        // Keyboard handler (3-state visibility model):
        // - Escape works ONLY when panel/popover/confirm is open, NEVER in collapsed/hidden,
        //   NEVER when an external LMS dialog is open (even if focus is inside the panel),
        //   and NEVER when focus is inside an external LMS input.
        //   Stepwise closes confirm -> popover -> active search (even auto-shown!) -> collapses panel to clickable edge strip (never hidden!).
        // - ArrowDown / ArrowUp and 1-9 work ONLY when focus is inside the Stick UI panel (outside editable inputs).
        function handleDocumentKeydown(event) {
            if (destroyed || isHidden || event.isComposing || event.repeat) {
                return;
            }

            if (event.key === 'Escape') {
                if (!isOpen && !openPopoverQuestionId && !isReplaceConfirmOpen) {
                    return;
                }
                // Never intercept Escape when an external LMS dialog/modal is open (even if focus is inside the panel).
                if (hasOpenExternalDialog(doc, rootHost)) {
                    return;
                }
                const insideStick = isFocusInsideStickUi();
                if (!insideStick && isEditableEventTarget(event)) {
                    return;
                }
                if (insideStick) {
                    event.preventDefault();
                }
                if (isReplaceConfirmOpen) {
                    closeReplaceConfirm();
                    return;
                }
                if (openPopoverQuestionId) {
                    closePopover({ restoreFocus: true });
                    return;
                }
                if (isOpen && (searchQuery.trim().length > 0 || (searchManuallyToggled && shadowRoot?.activeElement === searchInput))) {
                    searchQuery = '';
                    if (searchInput) searchInput.value = '';
                    searchManuallyToggled = false;
                    applyFiltersToCards();
                    updateToolbarVisibility();
                    return;
                }
                if (isOpen) {
                    closePanel({ restoreFocus: insideStick });
                }
                return;
            }

            if (!isOpen || isSidebarDisabled()) {
                return;
            }

            if (!isFocusInsidePanel() || isEditableEventTarget(event)) {
                return;
            }

            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                const buttons = getVisiblePanelAnswerButtons();
                if (!buttons.length) return;
                const active = shadowRoot?.activeElement;
                const idx = buttons.indexOf(active);
                event.preventDefault();
                const nextIdx = idx < 0
                    ? (event.key === 'ArrowDown' ? 0 : buttons.length - 1)
                    : (idx + (event.key === 'ArrowDown' ? 1 : buttons.length - 1)) % buttons.length;
                const target = buttons[nextIdx];
                if (target && typeof target.focus === 'function') {
                    target.focus();
                }
                return;
            }

            if (!event.ctrlKey && !event.altKey && !event.metaKey && /^[1-9]$/.test(String(event.key || ''))) {
                const buttons = getVisiblePanelAnswerButtons();
                const digitIdx = Number(event.key) - 1;
                if (digitIdx >= 0 && digitIdx < buttons.length) {
                    event.preventDefault();
                    buttons[digitIdx].click();
                }
            }
        }

        function handleDocumentPointerDown(event) {
            if (destroyed || !openPopoverQuestionId) return;
            const path = typeof event.composedPath === 'function' ? event.composedPath() : [event.target];
            if (path.includes(popoverEl) || (path[0] === rootHost && event.currentTarget === doc)) return;
            const triggerRec = inlineTriggers.get(openPopoverQuestionId);
            if (triggerRec && (path.includes(triggerRec.host) || path.includes(triggerRec.button))) return;
            if (activePopoverAnchor && path.includes(activePopoverAnchor)) return;
            closePopover({ restoreFocus: false });
        }

        function handleViewportChange() {
            if (destroyed) return;
            if (!isDesktopViewport() && activeResizeSession) {
                endActiveResizeSession(false);
            }
            if (openPopoverQuestionId) repositionPopover();
            renderVisibility();
        }

        function handleSystemThemeChange() {
            if (!destroyed && themePreference === 'auto') syncThemeAttributes();
        }

        function attachGlobalListeners() {
            doc.addEventListener('keydown', handleDocumentKeydown, true);
            doc.addEventListener('pointerdown', handleDocumentPointerDown, true);
            doc.addEventListener('mousedown', handleDocumentPointerDown, true);
            doc.addEventListener('scroll', handleViewportChange, true);
            if (win) {
                win.addEventListener('resize', handleViewportChange);
                if (typeof win.matchMedia === 'function') {
                    try {
                        mediaQueryList = win.matchMedia('(prefers-color-scheme: dark)');
                        if (typeof mediaQueryList.addEventListener === 'function') {
                            mediaQueryList.addEventListener('change', handleSystemThemeChange);
                        }
                    } catch (_) {
                        mediaQueryList = null;
                    }
                }
            }

            if (opts.autoHeal !== false && typeof win?.MutationObserver === 'function') {
                const observeTarget = doc.documentElement || doc.body;
                if (observeTarget) {
                    healObserver = new win.MutationObserver(() => {
                        if (!destroyed && rootHost && !rootHost.isConnected) ensureMounted();
                    });
                    healObserver.observe(observeTarget, { childList: true, subtree: true });
                }
            }
        }

        function destroy() {
            if (destroyed) return;
            destroyed = true;
            clearExpansions();
            syncNews(false);
            endActiveResizeSession(false);
            clearFocusedCardHighlight();
            if (screenshotStatusTimer) {
                clearTimeout(screenshotStatusTimer);
                screenshotStatusTimer = null;
            }
            stopRateLimitTimer();
            if (healObserver) {
                healObserver.disconnect();
                healObserver = null;
            }
            doc.removeEventListener('keydown', handleDocumentKeydown, true);
            doc.removeEventListener('pointerdown', handleDocumentPointerDown, true);
            doc.removeEventListener('mousedown', handleDocumentPointerDown, true);
            doc.removeEventListener('scroll', handleViewportChange, true);
            if (win) win.removeEventListener('resize', handleViewportChange);
            if (mediaQueryList && typeof mediaQueryList.removeEventListener === 'function') {
                mediaQueryList.removeEventListener('change', handleSystemThemeChange);
            }
            Array.from(inlineTriggers.keys()).forEach((qId) => unmountInlineTrigger(qId));
            inlineTriggers.clear();
            if (rootHost && rootHost.parentNode) rootHost.parentNode.removeChild(rootHost);
            cardMap.clear();
            popoverRowMap.clear();
            globalInstances.delete(api);
        }

        const api = {
            id: instanceId,
            setState,
            getState,
            setQuestions,
            registerBatchUndo(undoToken, questionIds) {
                const context = { scope: 'batch', undoToken, questionIds };
                lastUndoContext = { ...context, run: () => runUndoOperation(context) };
                for (const id of questionIds) questionApplyFeedbackById.set(id, {
                    status: 'ok', canUndo: true, undoToken, batch: context,
                });
                renderHeaderAndFooter();
            },
            getQuestions,
            mountInlineTrigger,
            unmountInlineTrigger,
            openPopover,
            closePopover,
            isPopoverOpen: () => Boolean(openPopoverQuestionId),
            repositionPopover,
            openPanel,
            closePanel,
            togglePanel,
            focusQuestion,
            setHidden,
            isHidden: () => isHidden,
            setDisplayMode,
            getDisplayMode,
            setScreenshotButtonEnabled,
            getScreenshotButtonEnabled,
            setTheme,
            getTheme,
            setCollapsedMode,
            getCollapsedMode,
            setHotkeyHint,
            getHotkeyHint,
            setPanelSize,
            getPanelSize,
            resetPanelSize,
            setShowFallbackStats,
            getShowFallbackStats,
            setUpdateInfo,
            setFilter,
            setSearch,
            ensureMounted,
            getRegistry: () => createPublicRegistry(api),
            getRootHost: () => rootHost,
            getShadowRoot: () => shadowRoot,
            _getInlineTriggerRecords: () => Array.from(inlineTriggers.values()).map((r) => ({
                questionId: r.questionId,
                host: r.host,
                shadowRoot: r.shadowRoot,
                button: r.button,
                anchorEl: r.anchorEl,
                placement: r.placement,
                isConnected: r.isConnected()
            })),
            destroy
        };

        ensureMounted();
        if (opts.updateInfo) setUpdateInfo(opts.updateInfo);
        renderStateBanner();
        renderToggleState();
        renderVisibility();
        applyFiltersToCards();
        attachGlobalListeners();
        globalInstances.add(api);

        return api;
    }

    return {
        createMoodushStickUI,
        getRegistry,
        HOST_ATTRIBUTE,
        CAPTURE_ATTRIBUTE,
        HOST_SELECTOR,
        isEditableEventTarget,
        computePopoverPosition,
        STATES,
        ANSWER_SOURCES,
        SOURCE_LABELS,
        DEFAULT_SHADOW_CSS
    };
});
