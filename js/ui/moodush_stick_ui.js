/**
 * MooDuSh Stick UI v2 — Autonomous Shadow DOM UI Module
 *
 * Zero runtime dependencies, UMD compatible (Chrome Extension content script, browser global,
 * CommonJS/Node + jsdom). Designed for Wave 2 integration with OpenEdu and Moodle.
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
    const ROOT_HOST_ID_PREFIX = 'moodush-stick-root-host';
    const DEFAULT_INITIAL_VISIBLE_ANSWERS = 6;
    const DEFAULT_LONG_ANSWER_THRESHOLD = 140;
    const DEFAULT_LONG_PROMPT_THRESHOLD = 180;

    /**
     * Synchronous Shadow DOM stylesheet (single source of truth synced with
     * css/widgets/moodush_stick_shadow.css and verified by tests/stick_ui.test.js).
     */
    const DEFAULT_SHADOW_CSS = `/* MooDuSh Stick UI v2 — Shadow DOM Stylesheet (Single Source of Truth)
 * Fully isolated via :host reset, WCAG AA light/dark tokens, responsive bottom-sheet,
 * portal overlay popover, and compact inline trigger styles.
 */

/* @shared-tokens-start */
:host {
    all: initial !important;
    box-sizing: border-box !important;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif !important;
    font-size: 14px !important;
    line-height: 1.45 !important;
    color-scheme: light dark;
    -webkit-font-smoothing: antialiased;
    -moz-osx-font-smoothing: grayscale;

    /* Spacing & radii */
    --ms-radius-xs: 6px;
    --ms-radius-sm: 8px;
    --ms-radius-md: 12px;
    --ms-radius-lg: 16px;
    --ms-radius-pill: 999px;
    --ms-edge-gap: 16px;
    --ms-shadow-sm: 0 2px 8px rgba(15, 23, 42, 0.12), 0 1px 2px rgba(15, 23, 42, 0.08);
    --ms-shadow-lg: 0 16px 40px rgba(15, 23, 42, 0.2), 0 4px 12px rgba(15, 23, 42, 0.1);
    --ms-focus-ring: 0 0 0 3px rgba(37, 99, 235, 0.35);

    /* Light theme palette (WCAG AA verified >= 4.5:1) */
    --ms-bg: #ffffff;
    --ms-bg-subtle: #f5f7fb;
    --ms-bg-hover: #eef2f9;
    --ms-bg-elevated: #ffffff;
    --ms-border: #d7dfec;
    --ms-border-strong: #b8c5db;
    --ms-text: #111827;
    --ms-text-secondary: #475467;
    --ms-text-muted: #5a677b;

    --ms-accent: #1d4ed8;
    --ms-accent-hover: #1e40af;
    --ms-accent-contrast: #ffffff;
    --ms-accent-soft: #eff4ff;
    --ms-accent-border: #bfdbfe;
    --ms-accent-text: #1e40af;

    --ms-verified-bg: #ecfdf3;
    --ms-verified-text: #065f46;
    --ms-verified-border: #a7f3d0;
    --ms-verified-dot: #10b981;

    --ms-fallback-bg: #eff6ff;
    --ms-fallback-text: #1e40af;
    --ms-fallback-border: #bfdbfe;
    --ms-fallback-dot: #3b82f6;

    --ms-similar-bg: #f5f3ff;
    --ms-similar-text: #5b21b6;
    --ms-similar-border: #ddd6fe;
    --ms-similar-dot: #8b5cf6;

    --ms-incorrect-bg: #fef2f2;
    --ms-incorrect-text: #991b1b;
    --ms-incorrect-border: #fecaca;
    --ms-incorrect-dot: #ef4444;

    --ms-stale-bg: #fffbeb;
    --ms-stale-text: #92400e;
    --ms-stale-border: #fde68a;
    --ms-stale-dot: #d97706;

    --ms-backdrop: rgba(15, 23, 42, 0.36);
}

:host([data-resolved-theme="dark"]) {
    --ms-shadow-sm: 0 2px 10px rgba(0, 0, 0, 0.45), 0 1px 2px rgba(0, 0, 0, 0.35);
    --ms-shadow-lg: 0 20px 48px rgba(0, 0, 0, 0.6), 0 6px 16px rgba(0, 0, 0, 0.45);
    --ms-focus-ring: 0 0 0 3px rgba(147, 197, 253, 0.45);

    --ms-bg: #0f172a;
    --ms-bg-subtle: #1e293b;
    --ms-bg-hover: #273549;
    --ms-bg-elevated: #172033;
    --ms-border: #334155;
    --ms-border-strong: #475569;
    --ms-text: #f8fafc;
    --ms-text-secondary: #cbd5e1;
    --ms-text-muted: #94a3b8;

    --ms-accent: #2563eb;
    --ms-accent-hover: #1d4ed8;
    --ms-accent-contrast: #ffffff;
    --ms-accent-soft: #172554;
    --ms-accent-border: #1e40af;
    --ms-accent-text: #93c5fd;

    --ms-verified-bg: #052e16;
    --ms-verified-text: #86efac;
    --ms-verified-border: #166534;
    --ms-verified-dot: #34d399;

    --ms-fallback-bg: #172554;
    --ms-fallback-text: #93c5fd;
    --ms-fallback-border: #1e40af;
    --ms-fallback-dot: #60a5fa;

    --ms-similar-bg: #2e1065;
    --ms-similar-text: #d8b4fe;
    --ms-similar-border: #6b21a8;
    --ms-similar-dot: #c084fc;

    --ms-incorrect-bg: #450a0a;
    --ms-incorrect-text: #fca5a5;
    --ms-incorrect-border: #991b1b;
    --ms-incorrect-dot: #f87171;

    --ms-stale-bg: #451a03;
    --ms-stale-text: #fcd34d;
    --ms-stale-border: #92400e;
    --ms-stale-dot: #fbbf24;

    --ms-backdrop: rgba(2, 6, 23, 0.62);
}

@media (prefers-color-scheme: dark) {
    :host([data-theme="auto"]) {
        --ms-shadow-sm: 0 2px 10px rgba(0, 0, 0, 0.45), 0 1px 2px rgba(0, 0, 0, 0.35);
        --ms-shadow-lg: 0 20px 48px rgba(0, 0, 0, 0.6), 0 6px 16px rgba(0, 0, 0, 0.45);
        --ms-focus-ring: 0 0 0 3px rgba(147, 197, 253, 0.45);

        --ms-bg: #0f172a;
        --ms-bg-subtle: #1e293b;
        --ms-bg-hover: #273549;
        --ms-bg-elevated: #172033;
        --ms-border: #334155;
        --ms-border-strong: #475569;
        --ms-text: #f8fafc;
        --ms-text-secondary: #cbd5e1;
        --ms-text-muted: #94a3b8;

        --ms-accent: #2563eb;
        --ms-accent-hover: #1d4ed8;
        --ms-accent-contrast: #ffffff;
        --ms-accent-soft: #172554;
        --ms-accent-border: #1e40af;
        --ms-accent-text: #93c5fd;

        --ms-verified-bg: #052e16;
        --ms-verified-text: #86efac;
        --ms-verified-border: #166534;
        --ms-verified-dot: #34d399;

        --ms-fallback-bg: #172554;
        --ms-fallback-text: #93c5fd;
        --ms-fallback-border: #1e40af;
        --ms-fallback-dot: #60a5fa;

        --ms-similar-bg: #2e1065;
        --ms-similar-text: #d8b4fe;
        --ms-similar-border: #6b21a8;
        --ms-similar-dot: #c084fc;

        --ms-incorrect-bg: #450a0a;
        --ms-incorrect-text: #fca5a5;
        --ms-incorrect-border: #991b1b;
        --ms-incorrect-dot: #f87171;

        --ms-stale-bg: #451a03;
        --ms-stale-text: #fcd34d;
        --ms-stale-border: #92400e;
        --ms-stale-dot: #fbbf24;

        --ms-backdrop: rgba(2, 6, 23, 0.62);
    }
}

*, *::before, *::after {
    box-sizing: border-box;
    margin: 0;
    padding: 0;
}

button, input {
    font: inherit;
    color: inherit;
}

button {
    background: none;
    border: none;
    cursor: pointer;
    touch-action: manipulation;
}

button:focus-visible,
input:focus-visible {
    outline: none;
    box-shadow: var(--ms-focus-ring);
}

button:disabled {
    cursor: not-allowed;
    opacity: 0.55;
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

.ms-icon {
    display: inline-block;
    width: 18px;
    height: 18px;
    flex-shrink: 0;
    vertical-align: middle;
}

.ms-icon--sm {
    width: 15px;
    height: 15px;
}

.ms-icon--xs {
    width: 13px;
    height: 13px;
}

@keyframes ms-spin {
    to {
        transform: rotate(360deg);
    }
}

.ms-spin {
    animation: ms-spin 0.9s linear infinite;
}
/* @shared-tokens-end */

/* @inline-trigger-start */
.ms-inline-trigger {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-height: 30px;
    padding: 4px 9px;
    border-radius: var(--ms-radius-pill);
    border: 1px solid var(--ms-border-strong);
    background: var(--ms-bg);
    color: var(--ms-text);
    font-size: 12px;
    font-weight: 600;
    line-height: 1.2;
    box-shadow: var(--ms-shadow-sm);
    transition: background-color 0.15s ease, border-color 0.15s ease, transform 0.12s ease, box-shadow 0.15s ease;
    white-space: nowrap;
    user-select: none;
}

.ms-inline-trigger:hover {
    background: var(--ms-accent-soft);
    border-color: var(--ms-accent);
    color: var(--ms-accent-text);
}

.ms-inline-trigger[aria-expanded="true"] {
    background: var(--ms-accent);
    border-color: var(--ms-accent);
    color: var(--ms-accent-contrast);
}

.ms-inline-trigger[data-tone="verified"] {
    background: var(--ms-verified-bg);
    border-color: var(--ms-verified-border);
    color: var(--ms-verified-text);
}

.ms-inline-trigger[data-tone="verified"][aria-expanded="true"] {
    background: var(--ms-verified-dot);
    border-color: var(--ms-verified-dot);
    color: #052e16;
}

.ms-inline-trigger[data-tone="fallback"] {
    background: var(--ms-fallback-bg);
    border-color: var(--ms-fallback-border);
    color: var(--ms-fallback-text);
}

.ms-inline-trigger[data-tone="similar"] {
    background: var(--ms-similar-bg);
    border-color: var(--ms-similar-border);
    color: var(--ms-similar-text);
}

.ms-inline-trigger[data-tone="error"],
.ms-inline-trigger[data-tone="incorrect"] {
    background: var(--ms-incorrect-bg);
    border-color: var(--ms-incorrect-border);
    color: var(--ms-incorrect-text);
}

.ms-inline-trigger[data-tone="stale"],
.ms-inline-trigger[data-tone="warning"] {
    background: var(--ms-stale-bg);
    border-color: var(--ms-stale-border);
    color: var(--ms-stale-text);
}

.ms-inline-trigger__dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: currentColor;
    flex-shrink: 0;
}

.ms-inline-trigger__count {
    font-variant-numeric: tabular-nums;
}

.ms-inline-trigger[data-hidden="true"] {
    display: none !important;
}
/* @inline-trigger-end */

/* Root overlay layer */
.ms-layer {
    position: fixed;
    inset: 0;
    pointer-events: none;
    z-index: 2147483646;
    color: var(--ms-text);
}

.ms-backdrop {
    position: fixed;
    inset: 0;
    background: var(--ms-backdrop);
    pointer-events: auto;
    opacity: 0;
    visibility: hidden;
    transition: opacity 0.18s ease, visibility 0.18s ease;
    z-index: 1;
}

.ms-backdrop[data-visible="true"] {
    opacity: 1;
    visibility: visible;
}

/* Floating toggle button (dockable) */
.ms-toggle {
    position: fixed;
    right: max(var(--ms-edge-gap), env(safe-area-inset-right, 0px));
    bottom: max(var(--ms-edge-gap), env(safe-area-inset-bottom, 0px));
    min-width: 44px;
    min-height: 44px;
    padding: 0 14px 0 12px;
    border-radius: var(--ms-radius-pill);
    border: 1px solid var(--ms-border-strong);
    background: var(--ms-bg-elevated);
    color: var(--ms-text);
    box-shadow: var(--ms-shadow-lg);
    pointer-events: auto;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
    font-weight: 600;
    z-index: 3;
    transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease, transform 0.15s ease;
}

.ms-layer[data-dock="top-right"] .ms-toggle {
    bottom: auto;
    top: max(76px, calc(12px + env(safe-area-inset-top, 0px)));
}

.ms-toggle:hover {
    border-color: var(--ms-accent);
    background: var(--ms-accent-soft);
    color: var(--ms-accent-text);
}

.ms-toggle[aria-expanded="true"] {
    background: var(--ms-accent);
    border-color: var(--ms-accent);
    color: var(--ms-accent-contrast);
}

.ms-toggle[data-tone="warning"] {
    border-color: var(--ms-stale-border);
    background: var(--ms-stale-bg);
    color: var(--ms-stale-text);
}

.ms-toggle[data-tone="error"] {
    border-color: var(--ms-incorrect-border);
    background: var(--ms-incorrect-bg);
    color: var(--ms-incorrect-text);
}

.ms-toggle[data-tone="verified"]:not([aria-expanded="true"]) {
    border-color: var(--ms-verified-border);
}

.ms-toggle[data-hidden="true"] {
    display: none !important;
}

.ms-toggle__status-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--ms-text-muted);
    flex-shrink: 0;
}

.ms-toggle[data-tone="verified"] .ms-toggle__status-dot {
    background: var(--ms-verified-dot);
}

.ms-toggle[data-tone="fallback"] .ms-toggle__status-dot,
.ms-toggle[data-tone="loading"] .ms-toggle__status-dot {
    background: var(--ms-fallback-dot);
}

.ms-toggle[data-tone="warning"] .ms-toggle__status-dot {
    background: var(--ms-stale-dot);
}

.ms-toggle[data-tone="error"] .ms-toggle__status-dot {
    background: var(--ms-incorrect-dot);
}

.ms-toggle[aria-expanded="true"] .ms-toggle__status-dot {
    background: #ffffff;
}

.ms-toggle__badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 22px;
    height: 22px;
    padding: 0 7px;
    border-radius: var(--ms-radius-pill);
    background: var(--ms-bg-subtle);
    color: var(--ms-text);
    font-size: 12px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
}

.ms-toggle[aria-expanded="true"] .ms-toggle__badge {
    background: rgba(15, 23, 42, 0.34);
    color: #ffffff;
}

/* Unobtrusive persistent restore pill when wands are hidden */
.ms-restore-pill {
    position: fixed;
    right: max(12px, env(safe-area-inset-right, 0px));
    bottom: max(12px, env(safe-area-inset-bottom, 0px));
    min-height: 36px;
    padding: 0 12px;
    border-radius: var(--ms-radius-pill);
    border: 1px solid var(--ms-border);
    background: var(--ms-bg-elevated);
    color: var(--ms-text-secondary);
    box-shadow: var(--ms-shadow-sm);
    pointer-events: auto;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    font-weight: 600;
    opacity: 0.78;
    z-index: 3;
    transition: opacity 0.15s ease, border-color 0.15s ease, color 0.15s ease;
}

.ms-restore-pill:hover,
.ms-restore-pill:focus-visible {
    opacity: 1;
    border-color: var(--ms-accent);
    color: var(--ms-accent-text);
}

.ms-restore-pill[data-visible="false"] {
    display: none !important;
}

/* Main Drawer / Card Panel */
.ms-panel {
    position: fixed;
    right: max(var(--ms-edge-gap), env(safe-area-inset-right, 0px));
    bottom: calc(var(--ms-edge-gap) + 54px + env(safe-area-inset-bottom, 0px));
    width: min(410px, calc(100vw - 32px - env(safe-area-inset-left, 0px) - env(safe-area-inset-right, 0px)));
    max-height: calc(100vh - 86px);
    max-height: calc(100dvh - 86px - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px));
    display: flex;
    flex-direction: column;
    overflow: hidden;
    border-radius: var(--ms-radius-lg);
    border: 1px solid var(--ms-border);
    background: var(--ms-bg);
    color: var(--ms-text);
    box-shadow: var(--ms-shadow-lg);
    pointer-events: auto;
    z-index: 4;
    transform-origin: bottom right;
    transition: opacity 0.16s ease, transform 0.16s ease;
}

.ms-layer[data-dock="top-right"] .ms-panel {
    bottom: auto;
    top: calc(76px + 52px + env(safe-area-inset-top, 0px));
    max-height: calc(100vh - 144px);
    max-height: calc(100dvh - 144px - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px));
    transform-origin: top right;
}

.ms-panel[data-open="false"],
.ms-panel[data-hidden="true"] {
    display: none !important;
}

.ms-panel__sheet-handle {
    display: none;
    width: 36px;
    height: 4px;
    border-radius: var(--ms-radius-pill);
    background: var(--ms-border-strong);
    margin: 8px auto 2px;
    flex-shrink: 0;
}

/* Header */
.ms-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 12px 14px;
    border-bottom: 1px solid var(--ms-border);
    background: var(--ms-bg-elevated);
    flex-shrink: 0;
}

.ms-header__brand {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
}

.ms-header__logo {
    width: 34px;
    height: 34px;
    border-radius: 10px;
    background: var(--ms-accent-soft);
    border: 1px solid var(--ms-accent-border);
    color: var(--ms-accent-text);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
}

.ms-header__titles {
    min-width: 0;
}

.ms-header__title {
    font-size: 14px;
    font-weight: 700;
    color: var(--ms-text);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}

.ms-header__subtitle {
    font-size: 12px;
    color: var(--ms-text-secondary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}

.ms-header__actions {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
}

.ms-icon-btn {
    width: 34px;
    height: 34px;
    border-radius: var(--ms-radius-sm);
    color: var(--ms-text-secondary);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    transition: background-color 0.14s ease, color 0.14s ease;
}

.ms-icon-btn:hover {
    background: var(--ms-bg-hover);
    color: var(--ms-text);
}

/* State Banner */
.ms-state-banner {
    padding: 10px 14px;
    border-bottom: 1px solid var(--ms-border);
    background: var(--ms-bg-subtle);
    display: flex;
    flex-direction: column;
    gap: 8px;
    flex-shrink: 0;
}

.ms-state-banner[data-tone="verified"] {
    background: var(--ms-verified-bg);
    border-bottom-color: var(--ms-verified-border);
    color: var(--ms-verified-text);
}

.ms-state-banner[data-tone="fallback"],
.ms-state-banner[data-tone="loading"] {
    background: var(--ms-fallback-bg);
    border-bottom-color: var(--ms-fallback-border);
    color: var(--ms-fallback-text);
}

.ms-state-banner[data-tone="warning"],
.ms-state-banner[data-tone="stale"] {
    background: var(--ms-stale-bg);
    border-bottom-color: var(--ms-stale-border);
    color: var(--ms-stale-text);
}

.ms-state-banner[data-tone="error"] {
    background: var(--ms-incorrect-bg);
    border-bottom-color: var(--ms-incorrect-border);
    color: var(--ms-incorrect-text);
}

.ms-state-banner__row {
    display: flex;
    align-items: flex-start;
    gap: 9px;
}

.ms-state-banner__icon {
    margin-top: 2px;
    flex-shrink: 0;
}

.ms-state-banner__copy {
    min-width: 0;
    flex: 1 1 auto;
}

.ms-state-banner__title {
    font-size: 13px;
    font-weight: 700;
    line-height: 1.3;
}

.ms-state-banner__desc {
    font-size: 12px;
    line-height: 1.4;
    margin-top: 2px;
    opacity: 0.92;
}

.ms-state-banner__meta {
    font-size: 11px;
    font-weight: 600;
    margin-top: 4px;
    display: inline-flex;
    align-items: center;
    gap: 6px;
}

.ms-state-banner__errors {
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin-top: 6px;
    padding: 7px 9px;
    border-radius: var(--ms-radius-xs);
    background: rgba(15, 23, 42, 0.06);
    font-size: 12px;
}

:host([data-resolved-theme="dark"]) .ms-state-banner__errors {
    background: rgba(255, 255, 255, 0.06);
}

.ms-state-banner__actions {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
}

/* Sticky Top Action Bar (Page-level Apply All) */
.ms-action-bar {
    padding: 10px 14px;
    border-bottom: 1px solid var(--ms-border);
    background: var(--ms-bg-elevated);
    display: flex;
    flex-direction: column;
    gap: 6px;
    flex-shrink: 0;
}

.ms-action-bar[data-visible="false"] {
    display: none;
}

.ms-action-bar__btn {
    width: 100%;
    min-height: 36px;
    padding: 7px 12px;
    font-size: 13px;
    font-weight: 700;
}

.ms-action-bar__hint {
    font-size: 11px;
    line-height: 1.35;
    color: var(--ms-text-secondary);
    text-align: center;
}

.ms-action-bar__status {
    font-size: 12px;
    font-weight: 600;
    line-height: 1.35;
    padding: 6px 10px;
    border-radius: var(--ms-radius-sm);
    border: 1px solid var(--ms-verified-border);
    background: var(--ms-verified-bg);
    color: var(--ms-verified-text);
    display: flex;
    align-items: center;
    justify-content: center;
    text-align: center;
}

.ms-action-bar__status[data-status="partial"] {
    border-color: var(--ms-stale-border);
    background: var(--ms-stale-bg);
    color: var(--ms-stale-text);
}

.ms-action-bar__status[data-status="error"] {
    border-color: var(--ms-incorrect-border);
    background: var(--ms-incorrect-bg);
    color: var(--ms-incorrect-text);
}

/* Per-question quick group apply bar (card & popover) */
.ms-quick-apply {
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding: 8px 12px 0;
}

.ms-quick-apply--popover {
    padding: 0;
}

.ms-quick-apply__btn {
    width: 100%;
    min-height: 34px;
    font-size: 12px;
    font-weight: 700;
}

.ms-quick-apply__status {
    font-size: 11px;
    font-weight: 600;
    line-height: 1.3;
    padding: 4px 8px;
    border-radius: var(--ms-radius-xs);
    border: 1px solid var(--ms-verified-border);
    background: var(--ms-verified-bg);
    color: var(--ms-verified-text);
    text-align: center;
}

.ms-quick-apply__status[data-status="partial"] {
    border-color: var(--ms-stale-border);
    background: var(--ms-stale-bg);
    color: var(--ms-stale-text);
}

.ms-quick-apply__status[data-status="error"] {
    border-color: var(--ms-incorrect-border);
    background: var(--ms-incorrect-bg);
    color: var(--ms-incorrect-text);
}

/* Toolbar: Search & Filters */
.ms-toolbar {
    padding: 10px 14px 8px;
    border-bottom: 1px solid var(--ms-border);
    display: flex;
    flex-direction: column;
    gap: 8px;
    background: var(--ms-bg);
    flex-shrink: 0;
}

.ms-toolbar[data-visible="false"] {
    display: none;
}

.ms-toolbar__top {
    display: flex;
    align-items: center;
    gap: 8px;
}

.ms-search {
    flex: 1 1 auto;
    min-width: 0;
    height: 34px;
    padding: 0 10px;
    border-radius: var(--ms-radius-sm);
    border: 1px solid var(--ms-border);
    background: var(--ms-bg-subtle);
    color: var(--ms-text);
    font-size: 13px;
}

.ms-search::placeholder {
    color: var(--ms-text-muted);
}

.ms-tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
}

.ms-tab {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-height: 28px;
    padding: 3px 9px;
    border-radius: var(--ms-radius-pill);
    border: 1px solid var(--ms-border);
    background: var(--ms-bg-subtle);
    color: var(--ms-text-secondary);
    font-size: 12px;
    font-weight: 600;
    transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}

.ms-tab:hover {
    background: var(--ms-bg-hover);
    color: var(--ms-text);
}

.ms-tab[aria-pressed="true"] {
    background: var(--ms-accent);
    border-color: var(--ms-accent);
    color: var(--ms-accent-contrast);
}

.ms-tab__count {
    font-variant-numeric: tabular-nums;
    opacity: 0.85;
}

/* Scrollable body */
.ms-body {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 12px 14px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    background: var(--ms-bg-subtle);
}

.ms-empty-box {
    padding: 20px 14px;
    border-radius: var(--ms-radius-md);
    border: 1px dashed var(--ms-border-strong);
    background: var(--ms-bg);
    text-align: center;
    color: var(--ms-text-secondary);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
}

.ms-empty-box__title {
    font-size: 13px;
    font-weight: 700;
    color: var(--ms-text);
}

.ms-empty-box__desc {
    font-size: 12px;
    line-height: 1.45;
}

/* Question Card */
.ms-card {
    border-radius: var(--ms-radius-md);
    border: 1px solid var(--ms-border);
    background: var(--ms-bg);
    overflow: hidden;
    display: flex;
    flex-direction: column;
}

.ms-card[data-filtered-out="true"] {
    display: none;
}

.ms-card__header {
    padding: 10px 12px;
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
    border-bottom: 1px solid var(--ms-border);
    background: var(--ms-bg-elevated);
}

.ms-card__heading {
    min-width: 0;
    flex: 1 1 auto;
}

.ms-card__kicker {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    font-size: 11px;
    font-weight: 700;
    color: var(--ms-text-secondary);
    margin-bottom: 3px;
}

.ms-card__prompt {
    font-size: 13px;
    font-weight: 600;
    color: var(--ms-text);
    line-height: 1.38;
    word-break: break-word;
}

.ms-card__prompt[data-clamped="true"] {
    display: -webkit-box;
    -webkit-line-clamp: 3;
    -webkit-box-orient: vertical;
    overflow: hidden;
}

.ms-card__error {
    margin: 8px 12px 0;
    padding: 8px 10px;
    border-radius: var(--ms-radius-sm);
    border: 1px solid var(--ms-incorrect-border);
    background: var(--ms-incorrect-bg);
    color: var(--ms-incorrect-text);
    font-size: 12px;
    line-height: 1.4;
}

.ms-card__stale-note {
    margin: 8px 12px 0;
    padding: 6px 10px;
    border-radius: var(--ms-radius-sm);
    border: 1px solid var(--ms-stale-border);
    background: var(--ms-stale-bg);
    color: var(--ms-stale-text);
    font-size: 11px;
    font-weight: 600;
}

/* Badges */
.ms-badge {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 7px;
    border-radius: var(--ms-radius-pill);
    border: 1px solid var(--ms-border);
    background: var(--ms-bg-subtle);
    color: var(--ms-text-secondary);
    font-size: 11px;
    font-weight: 700;
    line-height: 1.25;
    white-space: nowrap;
}

.ms-badge[data-source="verified"] {
    background: var(--ms-verified-bg);
    border-color: var(--ms-verified-border);
    color: var(--ms-verified-text);
}

.ms-badge[data-source="fallback"] {
    background: var(--ms-fallback-bg);
    border-color: var(--ms-fallback-border);
    color: var(--ms-fallback-text);
}

.ms-badge[data-source="similar"] {
    background: var(--ms-similar-bg);
    border-color: var(--ms-similar-border);
    color: var(--ms-similar-text);
}

.ms-badge[data-source="incorrect"] {
    background: var(--ms-incorrect-bg);
    border-color: var(--ms-incorrect-border);
    color: var(--ms-incorrect-text);
}

.ms-badge[data-source="stale"] {
    background: var(--ms-stale-bg);
    border-color: var(--ms-stale-border);
    color: var(--ms-stale-text);
}

/* Answer List */
.ms-answers {
    list-style: none;
    padding: 8px 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
}

.ms-answer {
    padding: 9px 10px;
    border-radius: var(--ms-radius-sm);
    border: 1px solid var(--ms-border);
    background: var(--ms-bg-subtle);
    display: flex;
    flex-direction: column;
    gap: 6px;
}

.ms-answer[data-source="verified"] {
    border-color: var(--ms-verified-border);
}

.ms-answer[data-source="incorrect"] {
    border-color: var(--ms-incorrect-border);
    background: var(--ms-incorrect-bg);
}

.ms-answer__top {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
}

.ms-answer__badges {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 5px;
}

.ms-answer__count {
    font-size: 11px;
    font-weight: 600;
    color: var(--ms-text-secondary);
    font-variant-numeric: tabular-nums;
}

.ms-answer__text-wrap {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 4px;
}

.ms-answer__text {
    font-size: 13px;
    line-height: 1.42;
    color: var(--ms-text);
    white-space: pre-wrap;
    word-break: break-word;
}

.ms-answer__text[data-clamped="true"] {
    display: -webkit-box;
    -webkit-line-clamp: 3;
    -webkit-box-orient: vertical;
    overflow: hidden;
}

.ms-link-btn {
    font-size: 12px;
    font-weight: 600;
    color: var(--ms-accent-text);
    padding: 2px 0;
    text-decoration: underline;
    text-underline-offset: 2px;
}

.ms-link-btn:hover {
    opacity: 0.85;
}

.ms-answer__footer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
}

.ms-answer__mode {
    font-size: 11px;
    color: var(--ms-text-secondary);
}

.ms-answer__actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
}

.ms-answer__result {
    font-size: 11px;
    font-weight: 700;
    padding: 2px 7px;
    border-radius: var(--ms-radius-xs);
    background: var(--ms-verified-bg);
    color: var(--ms-verified-text);
}

.ms-answer__result[data-status="partial"] {
    background: var(--ms-stale-bg);
    color: var(--ms-stale-text);
}

.ms-answer__result[data-status="error"] {
    background: var(--ms-incorrect-bg);
    color: var(--ms-incorrect-text);
}

.ms-answer__result[data-status="undone"] {
    background: var(--ms-bg-hover);
    color: var(--ms-text-secondary);
}

.ms-show-more-btn {
    width: 100%;
    min-height: 34px;
    padding: 6px 10px;
    border-radius: var(--ms-radius-sm);
    border: 1px dashed var(--ms-border-strong);
    background: var(--ms-bg);
    color: var(--ms-accent-text);
    font-size: 12px;
    font-weight: 600;
    transition: background-color 0.14s ease, border-color 0.14s ease;
}

.ms-show-more-btn:hover {
    background: var(--ms-accent-soft);
    border-color: var(--ms-accent);
}

.ms-card__footer {
    padding: 8px 12px 10px;
    border-top: 1px solid var(--ms-border);
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
}

/* Buttons */
.ms-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-height: 32px;
    padding: 5px 11px;
    border-radius: var(--ms-radius-sm);
    border: 1px solid var(--ms-border-strong);
    background: var(--ms-bg);
    color: var(--ms-text);
    font-size: 12px;
    font-weight: 600;
    line-height: 1.2;
    transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease;
}

.ms-btn:hover:not(:disabled) {
    background: var(--ms-bg-hover);
}

.ms-btn--primary {
    background: var(--ms-accent);
    border-color: var(--ms-accent);
    color: var(--ms-accent-contrast);
}

.ms-btn--primary:hover:not(:disabled) {
    background: var(--ms-accent-hover);
    border-color: var(--ms-accent-hover);
}

.ms-btn--secondary {
    background: var(--ms-accent-soft);
    border-color: var(--ms-accent-border);
    color: var(--ms-accent-text);
}

.ms-btn--secondary:hover:not(:disabled) {
    background: var(--ms-bg-hover);
    border-color: var(--ms-accent);
}

.ms-btn--applied,
.ms-btn[data-applied="true"] {
    background: var(--ms-verified-bg);
    border-color: var(--ms-verified-border);
    color: var(--ms-verified-text);
}

.ms-btn--applied:hover:not(:disabled),
.ms-btn[data-applied="true"]:hover:not(:disabled) {
    background: var(--ms-verified-bg);
    border-color: var(--ms-verified-dot);
    color: var(--ms-verified-text);
}

.ms-btn--subtle {
    background: var(--ms-bg-subtle);
    border-color: var(--ms-border);
    color: var(--ms-text-secondary);
}

.ms-btn--danger {
    background: var(--ms-incorrect-bg);
    border-color: var(--ms-incorrect-border);
    color: var(--ms-incorrect-text);
}

/* Subtle 1-line Update Notice Bar (strictly inside open .ms-panel, above .ms-footer) */
.ms-update-bar {
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 30px;
    padding: 5px 14px;
    border-top: 1px solid var(--ms-accent-border);
    background: var(--ms-accent-soft);
    color: var(--ms-text);
    font-size: 12px;
    line-height: 1.25;
    flex-shrink: 0;
}

.ms-update-bar[data-visible="false"] {
    display: none !important;
}

.ms-update-bar__text {
    font-weight: 600;
    color: var(--ms-text);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    min-width: 0;
}

.ms-update-bar__sep {
    color: var(--ms-text-secondary);
    flex-shrink: 0;
    user-select: none;
}

.ms-update-bar__link {
    color: var(--ms-accent-text);
    font-weight: 700;
    text-decoration: underline;
    text-underline-offset: 2px;
    white-space: nowrap;
    flex-shrink: 0;
    border-radius: 4px;
}

.ms-update-bar__link:hover {
    opacity: 0.85;
}

.ms-update-bar__link:focus-visible {
    outline: none;
    box-shadow: var(--ms-focus-ring);
}

.ms-update-bar__dismiss {
    margin-left: auto;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 22px;
    height: 22px;
    border-radius: var(--ms-radius-xs);
    color: var(--ms-text-secondary);
    font-size: 15px;
    line-height: 1;
    flex-shrink: 0;
    transition: background-color 0.14s ease, color 0.14s ease;
}

.ms-update-bar__dismiss:hover {
    background: var(--ms-bg-hover);
    color: var(--ms-text);
}

/* Panel Footer */
.ms-footer {
    padding: 9px 14px;
    border-top: 1px solid var(--ms-border);
    background: var(--ms-bg-elevated);
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-shrink: 0;
}

.ms-footer__group {
    display: flex;
    align-items: center;
    gap: 6px;
}

.ms-footer__hint {
    font-size: 11px;
    color: var(--ms-text-muted);
}

/* Portal Overlay Popover (fixed inside Shadow Root, never clipped by LMS overflow) */
.ms-popover {
    position: fixed;
    top: 0;
    left: 0;
    width: min(360px, calc(100vw - 24px));
    max-height: min(380px, calc(100vh - 24px));
    max-height: min(380px, calc(100dvh - 24px));
    display: flex;
    flex-direction: column;
    overflow: hidden;
    border-radius: var(--ms-radius-md);
    border: 1px solid var(--ms-border-strong);
    background: var(--ms-bg);
    color: var(--ms-text);
    box-shadow: var(--ms-shadow-lg);
    pointer-events: auto;
    z-index: 6;
}

.ms-popover[data-open="false"],
.ms-popover[data-hidden="true"] {
    display: none !important;
}

.ms-popover__header {
    padding: 10px 12px;
    border-bottom: 1px solid var(--ms-border);
    background: var(--ms-bg-elevated);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-shrink: 0;
}

.ms-popover__title {
    font-size: 13px;
    font-weight: 700;
    color: var(--ms-text);
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.ms-popover__body {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 8px 10px 10px;
    display: flex;
    flex-direction: column;
    gap: 8px;
}

.ms-popover__meta {
    font-size: 11px;
    color: var(--ms-text-secondary);
    padding: 0 2px;
}

/* Responsive bottom-sheet for narrow screens (< 640px) */
@media (max-width: 639px) {
    .ms-panel {
        left: 0;
        right: 0;
        top: auto;
        bottom: 0;
        width: 100%;
        max-width: 100%;
        max-height: calc(84vh);
        max-height: calc(84dvh - env(safe-area-inset-top, 0px));
        border-radius: var(--ms-radius-lg) var(--ms-radius-lg) 0 0;
        border-left: none;
        border-right: none;
        border-bottom: none;
        padding-bottom: env(safe-area-inset-bottom, 0px);
        transform-origin: bottom center;
    }

    .ms-layer[data-dock="top-right"] .ms-panel {
        top: auto;
        bottom: 0;
        max-height: calc(84vh);
        max-height: calc(84dvh - env(safe-area-inset-top, 0px));
    }

    .ms-panel__sheet-handle {
        display: block;
    }

    .ms-icon-btn,
    .ms-btn {
        min-height: 40px;
    }

    .ms-popover {
        width: calc(100vw - 16px);
    }
}

@media (prefers-reduced-motion: reduce) {
    *, *::before, *::after {
        animation-duration: 0.01ms !important;
        animation-iteration-count: 1 !important;
        transition-duration: 0.01ms !important;
        scroll-behavior: auto !important;
    }
}`;

    function extractInlineTriggerCss(fullCss) {
        const sharedMatch = fullCss.match(/\/\* @shared-tokens-start \*\/([\s\S]*?)\/\* @shared-tokens-end \*\//);
        const inlineMatch = fullCss.match(/\/\* @inline-trigger-start \*\/([\s\S]*?)\/\* @inline-trigger-end \*\//);
        if (sharedMatch && inlineMatch) {
            return (sharedMatch[1] + '\n' + inlineMatch[1]).trim();
        }
        return fullCss;
    }

    /**
     * Supported explicit UI states.
     */
    const STATES = Object.freeze({
        INITIALIZING: 'initializing',
        PARSING: 'parsing',
        LOADING: 'loading',
        READY: 'ready',
        PARTIAL: 'partial',
        EMPTY: 'empty',
        UNSUPPORTED: 'unsupported',
        AUTH_REQUIRED: 'auth-required',
        VALIDATION_ERROR: 'validation-error',
        RATE_LIMITED: 'rate-limited',
        OFFLINE_WITH_CACHE: 'offline-with-cache'
    });

    const STATE_CATALOG = Object.freeze({
        [STATES.INITIALIZING]: {
            title: 'Инициализация помощника…',
            description: 'Подготавливаем интерфейс палочки и проверяем страницу.',
            tone: 'loading',
            icon: 'spinner',
            badge: '…'
        },
        [STATES.PARSING]: {
            title: 'Анализ заданий на странице…',
            description: 'Ищем вопросы, варианты ответа и поля ввода.',
            tone: 'loading',
            icon: 'spinner',
            badge: '…'
        },
        [STATES.LOADING]: {
            title: 'Загрузка ответов…',
            description: 'Запрашиваем проверенную статистику по найденным вопросам.',
            tone: 'loading',
            icon: 'spinner',
            badge: '…'
        },
        [STATES.READY]: {
            title: 'Ответы готовы',
            description: 'Найдена статистика для вопросов на этой странице.',
            tone: 'verified',
            icon: 'check',
            badge: null
        },
        [STATES.PARTIAL]: {
            title: 'Частично найдены ответы',
            description: 'Для части вопросов ответы есть, для остальных статистика пока отсутствует.',
            tone: 'fallback',
            icon: 'info',
            badge: null
        },
        [STATES.EMPTY]: {
            title: 'Ответов пока нет',
            description: 'Вопросы распознаны, но в базе ещё нет сохранённой статистики по ним.',
            tone: 'neutral',
            icon: 'info',
            badge: '0'
        },
        [STATES.UNSUPPORTED]: {
            title: 'Страница не поддерживается',
            description: 'На этой странице не найдено распознаваемых тестовых вопросов или формат пока не поддержан.',
            tone: 'neutral',
            icon: 'info',
            badge: '—'
        },
        [STATES.AUTH_REQUIRED]: {
            title: 'Нужен токен из @paramext_bot',
            description: 'Откройте @paramext_bot, нажмите /start и вставьте личный токен в настройках.',
            tone: 'warning',
            icon: 'lock',
            badge: '!'
        },
        [STATES.VALIDATION_ERROR]: {
            title: 'Не удалось проверить часть заданий',
            description: 'Сервер отклонил часть данных из-за превышения лимитов или некорректного формата вопроса.',
            tone: 'error',
            icon: 'alert',
            badge: '!'
        },
        [STATES.RATE_LIMITED]: {
            title: 'Слишком много запросов — скоро продолжу',
            description: 'Сервер временно ограничил частоту запросов. Дождитесь окончания таймера.',
            tone: 'warning',
            icon: 'clock',
            badge: 'Пауза'
        },
        [STATES.OFFLINE_WITH_CACHE]: {
            title: 'Нет связи с сервером · показаны сохранённые ответы',
            description: 'Нет связи с сервером — показаны ранее сохранённые локальные данные. Они могут быть устаревшими.',
            tone: 'stale',
            icon: 'wifi-off',
            badge: 'кэш'
        }
    });

    /**
     * Normalized answer source types and Russian labels.
     */
    const ANSWER_SOURCES = Object.freeze({
        VERIFIED: 'verified',
        FALLBACK: 'fallback',
        SIMILAR: 'similar',
        INCORRECT: 'incorrect',
        STALE: 'stale'
    });

    const SOURCE_LABELS = Object.freeze({
        [ANSWER_SOURCES.VERIFIED]: 'Проверено',
        [ANSWER_SOURCES.FALLBACK]: 'Выбирали',
        [ANSWER_SOURCES.SIMILAR]: 'Похожий вопрос',
        [ANSWER_SOURCES.INCORRECT]: 'Неверный',
        [ANSWER_SOURCES.STALE]: 'Локальный кэш'
    });

    const THEME_MODES = Object.freeze(['auto', 'light', 'dark']);

    /**
     * Global public registry tracking mounted instances and inline triggers
     * (replaces fragile closed-Shadow-DOM tree crawling).
     */
    const globalInstances = new Set();

    function createPublicRegistry(scopedInstance) {
        return {
            getInstances() {
                return Array.from(globalInstances);
            },
            getInlineTriggers() {
                if (scopedInstance) {
                    return scopedInstance._getInlineTriggerRecords();
                }
                const all = [];
                globalInstances.forEach((inst) => {
                    all.push(...inst._getInlineTriggerRecords());
                });
                return all;
            },
            setAllHidden(hidden) {
                const targets = scopedInstance ? [scopedInstance] : Array.from(globalInstances);
                targets.forEach((inst) => inst.setHidden(Boolean(hidden)));
            },
            toggleAllHidden() {
                const targets = scopedInstance ? [scopedInstance] : Array.from(globalInstances);
                const anyVisible = targets.some((inst) => !inst.isHidden());
                targets.forEach((inst) => inst.setHidden(anyVisible));
                return anyVisible;
            },
            restoreAll() {
                const targets = scopedInstance ? [scopedInstance] : Array.from(globalInstances);
                targets.forEach((inst) => {
                    inst.ensureMounted();
                    inst.setHidden(false);
                });
            },
            ensureAllMounted() {
                const targets = scopedInstance ? [scopedInstance] : Array.from(globalInstances);
                targets.forEach((inst) => inst.ensureMounted());
            },
            closeAllPopovers() {
                const targets = scopedInstance ? [scopedInstance] : Array.from(globalInstances);
                targets.forEach((inst) => inst.closePopover({ restoreFocus: false }));
            }
        };
    }

    function getRegistry() {
        return createPublicRegistry(null);
    }

    /**
     * Pure flip/shift positioning calculation for fixed overlay popover.
     *
     * @param {{top:number,left:number,right?:number,bottom?:number,width?:number,height?:number}} anchorRect
     * @param {{width:number,height:number}} popoverSize
     * @param {{width:number,height:number}} viewport
     * @param {{margin?:number,gap?:number,minHeight?:number,maxHeight?:number}} [options]
     */
    function computePopoverPosition(anchorRect, popoverSize, viewport, options) {
        const opts = options || {};
        const margin = Number.isFinite(opts.margin) ? opts.margin : 12;
        const gap = Number.isFinite(opts.gap) ? opts.gap : 8;
        const minHeight = Number.isFinite(opts.minHeight) ? opts.minHeight : 140;
        const maxHeightCap = Number.isFinite(opts.maxHeight) ? opts.maxHeight : 380;

        const vw = Math.max(240, Number(viewport?.width) || 1024);
        const vh = Math.max(240, Number(viewport?.height) || 768);

        const aTop = Number(anchorRect?.top) || 0;
        const aLeft = Number(anchorRect?.left) || 0;
        const aBottom = Number.isFinite(anchorRect?.bottom) ? anchorRect.bottom : aTop + (Number(anchorRect?.height) || 32);

        const maxAllowedWidth = Math.max(180, vw - margin * 2);
        const width = Math.min(Math.max(220, Number(popoverSize?.width) || 340), maxAllowedWidth);
        const desiredHeight = Math.min(Math.max(100, Number(popoverSize?.height) || 260), Math.max(minHeight, vh - margin * 2));

        const spaceBelow = vh - aBottom - gap - margin;
        const spaceAbove = aTop - gap - margin;

        let placement = 'bottom';
        let availableHeight = Math.min(maxHeightCap, Math.max(minHeight, spaceBelow));
        let top = aBottom + gap;

        if (spaceBelow < desiredHeight && spaceAbove > spaceBelow) {
            placement = 'top';
            availableHeight = Math.min(maxHeightCap, Math.max(minHeight, spaceAbove));
            const effectiveHeight = Math.min(desiredHeight, availableHeight);
            top = Math.max(margin, aTop - gap - effectiveHeight);
        } else {
            placement = 'bottom';
            availableHeight = Math.min(maxHeightCap, Math.max(minHeight, spaceBelow));
            const effectiveHeight = Math.min(desiredHeight, availableHeight);
            top = Math.min(Math.max(margin, aBottom + gap), Math.max(margin, vh - margin - effectiveHeight));
        }

        const maxLeft = Math.max(margin, vw - margin - width);
        const clampedLeft = Math.min(Math.max(margin, aLeft), maxLeft);

        return {
            top: Math.round(top),
            left: Math.round(clampedLeft),
            width: Math.round(width),
            maxHeight: Math.round(Math.min(availableHeight, vh - margin * 2)),
            placement,
            flippedVertical: placement === 'top',
            shiftedHorizontal: Math.round(clampedLeft) !== Math.round(aLeft)
        };
    }

    /**
     * Safe SVG icon factory (no innerHTML, no external font dependency).
     */
    function createSvgIcon(doc, name, extraClass) {
        const svg = doc.createElementNS(SVG_NS, 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('fill', 'none');
        svg.setAttribute('stroke', 'currentColor');
        svg.setAttribute('stroke-width', '2');
        svg.setAttribute('stroke-linecap', 'round');
        svg.setAttribute('stroke-linejoin', 'round');
        svg.setAttribute('aria-hidden', 'true');
        svg.setAttribute('focusable', 'false');
        svg.setAttribute('class', extraClass ? ('ms-icon ' + extraClass) : 'ms-icon');

        function add(tag, attrs) {
            const el = doc.createElementNS(SVG_NS, tag);
            Object.keys(attrs).forEach((key) => {
                el.setAttribute(key, attrs[key]);
            });
            svg.appendChild(el);
        }

        switch (name) {
            case 'wand':
                add('path', { d: 'M15 4V2' });
                add('path', { d: 'M15 16v-2' });
                add('path', { d: 'M8 9h2' });
                add('path', { d: 'M20 9h2' });
                add('path', { d: 'M17.8 11.8 19 13' });
                add('path', { d: 'M15 9h.01' });
                add('path', { d: 'M17.8 6.2 19 5' });
                add('path', { d: 'M3 21l9-9' });
                add('path', { d: 'M12.2 6.2 11 5' });
                break;
            case 'close':
                add('path', { d: 'M18 6 6 18' });
                add('path', { d: 'm6 6 12 12' });
                break;
            case 'refresh':
                add('path', { d: 'M21 12a9 9 0 1 1-2.64-6.36' });
                add('path', { d: 'M21 3v6h-6' });
                break;
            case 'settings':
                add('circle', { cx: '12', cy: '12', r: '3' });
                add('path', { d: 'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z' });
                break;
            case 'sun':
                add('circle', { cx: '12', cy: '12', r: '4' });
                add('path', { d: 'M12 2v2' });
                add('path', { d: 'M12 20v2' });
                add('path', { d: 'm4.93 4.93 1.41 1.41' });
                add('path', { d: 'm17.66 17.66 1.41 1.41' });
                add('path', { d: 'M2 12h2' });
                add('path', { d: 'M20 12h2' });
                add('path', { d: 'm6.34 17.66-1.41 1.41' });
                add('path', { d: 'm19.07 4.93-1.41 1.41' });
                break;
            case 'moon':
                add('path', { d: 'M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z' });
                break;
            case 'theme-auto':
                add('circle', { cx: '12', cy: '12', r: '9' });
                add('path', { d: 'M12 3v18' });
                add('path', { d: 'M12 8l5-3' });
                add('path', { d: 'M12 13l6-3.5' });
                add('path', { d: 'M12 18l5-3' });
                break;
            case 'eye-off':
                add('path', { d: 'M9.88 9.88a3 3 0 1 0 4.24 4.24' });
                add('path', { d: 'M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68' });
                add('path', { d: 'M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61' });
                add('line', { x1: '2', y1: '2', x2: '22', y2: '22' });
                break;
            case 'check':
                add('path', { d: 'M20 6 9 17l-5-5' });
                break;
            case 'alert':
                add('path', { d: 'm21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z' });
                add('path', { d: 'M12 9v4' });
                add('path', { d: 'M12 17h.01' });
                break;
            case 'clock':
                add('circle', { cx: '12', cy: '12', r: '9' });
                add('path', { d: 'M12 7v5l3 2' });
                break;
            case 'wifi-off':
                add('line', { x1: '2', y1: '2', x2: '22', y2: '22' });
                add('path', { d: 'M8.5 16.5a5 5 0 0 1 7 0' });
                add('path', { d: 'M2 8.82a15 15 0 0 1 4.17-2.65' });
                add('path', { d: 'M10.66 5c4.01-.36 8.14.9 11.34 3.76' });
                add('path', { d: 'M16.85 11.25a10 10 0 0 1 2.22 1.68' });
                add('path', { d: 'M5 13a10 10 0 0 1 5.24-2.76' });
                add('line', { x1: '12', y1: '20', x2: '12.01', y2: '20' });
                break;
            case 'lock':
                add('rect', { x: '5', y: '11', width: '14', height: '10', rx: '2' });
                add('path', { d: 'M8 11V7a4 4 0 0 1 8 0v4' });
                break;
            case 'spinner':
                svg.setAttribute('class', (extraClass ? ('ms-icon ' + extraClass + ' ms-spin') : 'ms-icon ms-spin'));
                add('path', { d: 'M21 12a9 9 0 1 1-6.219-8.56' });
                break;
            case 'info':
            default:
                add('circle', { cx: '12', cy: '12', r: '9' });
                add('path', { d: 'M12 16v-4' });
                add('path', { d: 'M12 8h.01' });
                break;
        }

        return svg;
    }

    function formatTimestamp(input) {
        if (!input) {
            return '';
        }
        const date = input instanceof Date ? input : new Date(input);
        if (Number.isNaN(date.getTime())) {
            return String(input);
        }
        const pad = (n) => String(n).padStart(2, '0');
        return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()}, ${pad(date.getHours())}:${pad(date.getMinutes())}`;
    }

    function setImportantStyles(el, styles) {
        if (!el || !el.style) {
            return;
        }
        Object.keys(styles).forEach((prop) => {
            el.style.setProperty(prop, styles[prop], 'important');
        });
    }

    function normalizeAnswerSource(raw) {
        const explicit = String(raw?.source || raw?.kind || '').toLowerCase().trim();
        if (explicit === 'verified' || explicit === 'correct') {
            return ANSWER_SOURCES.VERIFIED;
        }
        if (explicit === 'similar' || explicit === 'course_fallback' || explicit === 'similar_question') {
            return ANSWER_SOURCES.SIMILAR;
        }
        if (explicit === 'incorrect' || explicit === 'wrong') {
            return ANSWER_SOURCES.INCORRECT;
        }
        if (explicit === 'stale' || explicit === 'local' || explicit === 'cache' || explicit === 'cached') {
            return ANSWER_SOURCES.STALE;
        }
        if (explicit === 'fallback' || explicit === 'selected' || explicit === 'popular') {
            return ANSWER_SOURCES.FALLBACK;
        }
        if (raw?.isVerified || Number(raw?.verifiedCount) > 0) {
            return ANSWER_SOURCES.VERIFIED;
        }
        if (raw?.isIncorrect || (Number(raw?.incorrectCount) > 0 && !raw?.isVerified)) {
            return ANSWER_SOURCES.INCORRECT;
        }
        if (raw?.isSimilar || raw?.matchKind === 'similar' || raw?.matchKind === 'course_fallback') {
            return ANSWER_SOURCES.SIMILAR;
        }
        if (raw?.isStale || raw?.fromCache) {
            return ANSWER_SOURCES.STALE;
        }
        return ANSWER_SOURCES.FALLBACK;
    }

    function normalizeAnswer(raw, index, question) {
        const text = String(raw?.text ?? raw?.answerText ?? raw?.label ?? '').trim();
        const id = String(raw?.id ?? raw?.answerKey ?? (text ? ('ans:' + text) : ('ans#' + index)));
        const source = normalizeAnswerSource(raw);
        const isStale = Boolean(raw?.isStale || raw?.fromCache || source === ANSWER_SOURCES.STALE || question?.isStale);
        const count = Number.isFinite(Number(raw?.count))
            ? Number(raw.count)
            : (source === ANSWER_SOURCES.VERIFIED
                ? Number(raw?.verifiedCount || raw?.fallbackCount || 0)
                : (source === ANSWER_SOURCES.INCORRECT
                    ? Number(raw?.incorrectCount || 0)
                    : Number(raw?.fallbackCount || raw?.selectedCount || 0)));
        const applyMode = raw?.applyMode
            || (question?.allowsMultipleAnswers ? 'add' : 'replace');
        const willReplaceExisting = typeof raw?.willReplaceExisting === 'boolean'
            ? raw.willReplaceExisting
            : (applyMode === 'replace' || applyMode === 'set-all') && Boolean(question?.hasExistingValue);

        return {
            id,
            text,
            source,
            isStale,
            count,
            verifiedCount: Number(raw?.verifiedCount || 0),
            incorrectCount: Number(raw?.incorrectCount || 0),
            fallbackCount: Number(raw?.fallbackCount || 0),
            similarity: Number.isFinite(Number(raw?.similarity)) ? Number(raw.similarity) : null,
            applyMode,
            willReplaceExisting,
            cachedAt: raw?.cachedAt || question?.cachedAt || null,
            note: raw?.note ? String(raw.note) : '',
            raw
        };
    }

    function normalizeQuestion(raw, index) {
        const id = String(raw?.id ?? raw?.questionId ?? raw?.questionKey ?? ('q-' + (index + 1)));
        const prompt = String(raw?.prompt ?? raw?.title ?? raw?.text ?? ('Вопрос ' + (index + 1))).trim();
        const rawAnswers = Array.isArray(raw?.answers) ? raw.answers : [];
        const answers = rawAnswers.map((ans, ansIdx) => normalizeAnswer(ans, ansIdx, raw));
        const hasVerified = answers.some((a) => a.source === ANSWER_SOURCES.VERIFIED);
        const hasSimilar = answers.some((a) => a.source === ANSWER_SOURCES.SIMILAR) || raw?.matchKind === 'similar';
        const hasIncorrectOnly = answers.length > 0 && answers.every((a) => a.source === ANSWER_SOURCES.INCORRECT);
        const validationError = raw?.validationError || raw?.error || null;

        let kind = 'missing';
        if (validationError) {
            kind = 'error';
        } else if (hasVerified) {
            kind = 'verified';
        } else if (hasSimilar) {
            kind = 'similar';
        } else if (hasIncorrectOnly) {
            kind = 'incorrect';
        } else if (answers.length > 0) {
            kind = 'fallback';
        }

        return {
            id,
            index,
            number: Number.isFinite(Number(raw?.number)) ? Number(raw.number) : (index + 1),
            prompt,
            answers,
            kind,
            questionType: String(raw?.questionType || raw?.type || '').toLowerCase().trim(),
            allowsMultipleAnswers: Boolean(raw?.allowsMultipleAnswers),
            hasExistingValue: Boolean(raw?.hasExistingValue),
            isStale: Boolean(raw?.isStale || raw?.fromCache),
            cachedAt: raw?.cachedAt || raw?.updatedAt || null,
            validationError: validationError
                ? (typeof validationError === 'string'
                    ? { reason: validationError }
                    : {
                        reason: String(validationError.reason || validationError.message || 'Ошибка валидации вопроса'),
                        code: validationError.code ? String(validationError.code) : ''
                    })
                : null,
            raw
        };
    }

    function isTableOrFieldQuestion(question) {
        const qType = String(question?.questionType || '').toLowerCase();
        return qType === 'drag_table'
            || qType === 'matching_table'
            || qType === 'drag_order'
            || qType === 'text_input'
            || qType === 'select';
    }

    function pluralVariants(count) {
        const mod100 = count % 100;
        const mod10 = count % 10;
        if (mod100 >= 11 && mod100 <= 19) {
            return 'вариантов';
        }
        if (mod10 === 1) {
            return 'вариант';
        }
        if (mod10 >= 2 && mod10 <= 4) {
            return 'варианта';
        }
        return 'вариантов';
    }

    function formatApplyModeHint(answer, question) {
        if (answer.applyMode === 'set-all') {
            return answer.willReplaceExisting ? 'Заменит текущие ответы' : 'Подставит готовый набор ответов';
        }
        if (answer.applyMode === 'add') {
            return isTableOrFieldQuestion(question)
                ? 'Подставит значение в поле задания'
                : 'Выберет вариант в задании';
        }
        return answer.willReplaceExisting ? 'Заменит текущий ответ' : 'Подставит ответ в задание';
    }

    function formatApplyButtonLabel(answer, question) {
        if (answer.willReplaceExisting) {
            return 'Заменить';
        }
        if (answer.applyMode === 'add') {
            return isTableOrFieldQuestion(question) ? 'Подставить' : 'Выбрать';
        }
        return 'Применить';
    }

    function formatAppliedButtonLabel(answer, question) {
        if (answer.applyMode === 'add' && !isTableOrFieldQuestion(question)) {
            return '✓ Выбрано';
        }
        return '✓ Применено';
    }

    function formatApplyButtonTitle(answer, question, isApplied) {
        if (isApplied) {
            return 'Ответ уже применён · нажмите ещё раз, чтобы подставить повторно';
        }
        if (answer.source === ANSWER_SOURCES.INCORRECT) {
            return 'Вариант помечен как неверный · нажать для принудительного выбора';
        }
        if (answer.willReplaceExisting) {
            return 'Заменить текущий ответ в задании';
        }
        if (answer.applyMode === 'add') {
            return isTableOrFieldQuestion(question)
                ? 'Подставить этот ответ в поле'
                : 'Выбрать этот вариант в задании';
        }
        return 'Подставить этот ответ в задание';
    }

    function sanitizeUpdateReleaseUrl(url) {
        if (typeof url !== 'string' || /[\u0000-\u001f\u007f]/.test(url)) {
            return '';
        }
        const trimmed = url.trim();
        if (!trimmed) {
            return '';
        }
        try {
            const parsed = new URL(trimmed);
            if (parsed.protocol !== 'https:') {
                return '';
            }
            if (parsed.username || parsed.password || parsed.port) {
                return '';
            }
            if (parsed.hostname.toLowerCase() !== 'github.com') {
                return '';
            }
            if (/%2f|%5c|\\/i.test(parsed.pathname)) {
                return '';
            }
            const lowerPath = parsed.pathname.toLowerCase();
            if (lowerPath !== '/kosfin/moodush' && !lowerPath.startsWith('/kosfin/moodush/')) {
                return '';
            }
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

    let instanceCounter = 0;

    /**
     * Create an autonomous MooDuSh Stick UI instance.
     *
     * @param {Object} [options]
     * @param {Element} [options.container] Target container element for root Shadow DOM host
     * @param {Document} [options.document] Document reference (defaults to container.ownerDocument or global document)
     * @param {'auto'|'light'|'dark'} [options.theme='auto'] Theme preference
     * @param {string} [options.title='MooDuSh'] Panel header title
     * @param {string} [options.subtitle='Помощник по тестам'] Panel header subtitle
     * @param {'bottom-right'|'top-right'} [options.dockPosition='bottom-right'] Floating toggle anchor corner
     * @param {string} [options.hotkeyHint=''] Optional hotkey hint displayed in UI
     * @param {boolean} [options.initialOpen=false] Whether panel starts open
     * @param {boolean} [options.initialHidden=false] Whether wands start hidden
     * @param {boolean} [options.showRestorePill=true] Show unobtrusive restore pill when hidden
     * @param {boolean} [options.autoHeal=true] Observe DOM removal and self-heal host attachment
     * @param {number} [options.initialVisibleAnswers=6] Max answers shown before "Показать все N"
     * @param {number} [options.longAnswerThreshold=140] Character length threshold for expandable answer clamp
     * @param {string} [options.shadowCss] Optional custom Shadow DOM stylesheet
     * @param {Function} [options.onApplyAnswer] Callback when user clicks Apply on an answer
     * @param {Function} [options.onUndo] Optional callback when user clicks Undo after Apply
     * @param {Function} [options.onApplyAll] Callback when user clicks Apply All Verified
     * @param {Function} [options.onRefresh] Callback when user clicks Refresh
     * @param {Function} [options.onOpenSettings] Callback when user clicks Settings / Token setup
     * @param {Function} [options.onToggleWandsVisibility] Callback when visibility toggles (hidden: boolean)
     * @param {Function} [options.onRetry] Callback when user clicks Retry in error/rate-limited state
     * @param {Function} [options.onScrollToQuestion] Callback when user clicks "К вопросу"
     * @param {Function} [options.onThemeChange] Callback when theme preference changes
     * @param {Function} [options.onPanelToggle] Callback when panel opens or closes
     * @param {Function} [options.onDismissUpdate] Callback(version, ctx) when user dismisses update notice
     */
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
        const inlineCss = extractInlineTriggerCss(fullCss);

        const initialVisibleAnswers = Math.max(1, Number(opts.initialVisibleAnswers) || DEFAULT_INITIAL_VISIBLE_ANSWERS);
        const longAnswerThreshold = Math.max(40, Number(opts.longAnswerThreshold) || DEFAULT_LONG_ANSWER_THRESHOLD);
        const showRestorePill = opts.showRestorePill !== false;
        const dockPosition = opts.dockPosition === 'top-right' ? 'top-right' : 'bottom-right';

        let destroyed = false;
        let isOpen = Boolean(opts.initialOpen);
        let isHidden = Boolean(opts.initialHidden);
        let themePreference = THEME_MODES.includes(opts.theme) ? opts.theme : 'auto';
        let activeFilter = 'all';
        let searchQuery = '';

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

        /** @type {Array<ReturnType<typeof normalizeQuestion>>} */
        let questions = [];
        /** @type {Map<string, ReturnType<typeof normalizeQuestion>>} */
        let questionsById = new Map();

        // Preserved UI interaction states across keyed re-renders
        const expandedAnswerLists = new Set();
        const expandedAnswerTexts = new Set();
        const expandedPrompts = new Set();
        const applyFeedbackByKey = new Map();
        const questionApplyFeedbackById = new Map();
        const applyingQuestionIds = new Set();
        let isApplyingAll = false;
        let applyAllFeedback = null;
        let lastQuestionIdsSig = '';
        let updateInfo = null;

        // Keyed DOM registries
        const cardMap = new Map();
        const popoverRowMap = new Map();
        const inlineTriggers = new Map();

        // Active popover state
        let openPopoverQuestionId = null;
        let activePopoverAnchor = null;
        let activePopoverTriggerButton = null;
        let popoverRenderQuestionId = null;

        // DOM references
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
        let themeBtn = null;
        let refreshBtn = null;
        let settingsBtn = null;
        let closeBtn = null;
        let stateBannerEl = null;
        let stateBannerIcon = null;
        let stateBannerTitle = null;
        let stateBannerDesc = null;
        let stateBannerMeta = null;
        let stateBannerErrors = null;
        let stateBannerActions = null;
        let actionBarEl = null;
        let applyAllBtn = null;
        let applyAllHintEl = null;
        let applyAllStatusEl = null;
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
        let updateNoticeLinkEl = null;
        let updateNoticeDismissBtn = null;
        let footerEl = null;
        let footerHintEl = null;
        let hideWandsBtn = null;
        let popoverEl = null;
        let popoverTitleEl = null;
        let popoverCloseBtn = null;
        let popoverMetaEl = null;
        let popoverQuickWrap = null;
        let popoverApplyQuestionBtn = null;
        let popoverApplyQuestionStatus = null;
        let popoverBodyEl = null;
        let popoverListEl = null;
        let popoverShowMoreBtn = null;
        let popoverErrorEl = null;
        let liveRegionEl = null;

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
            }
            inlineTriggers.forEach((rec) => {
                if (rec.host) {
                    setAttrIfChanged(rec.host, 'data-theme', themePreference);
                    setAttrIfChanged(rec.host, 'data-resolved-theme', resolved);
                }
            });
            if (themeBtn) {
                const iconName = themePreference === 'dark' ? 'moon' : (themePreference === 'light' ? 'sun' : 'theme-auto');
                const label = themePreference === 'dark'
                    ? 'Тема: тёмная (переключить)'
                    : (themePreference === 'light' ? 'Тема: светлая (переключить)' : 'Тема: системная (переключить)');
                if (themeBtn.dataset.iconName !== iconName) {
                    themeBtn.dataset.iconName = iconName;
                    themeBtn.replaceChildren(createSvgIcon(doc, iconName, 'ms-icon--sm'));
                }
                setAttrIfChanged(themeBtn, 'title', label);
                setAttrIfChanged(themeBtn, 'aria-label', label);
            }
        }

        function announce(message) {
            if (!liveRegionEl || !message) {
                return;
            }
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
            if (rateLimitRemaining <= 0) {
                return;
            }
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
                padding: '0',
                border: '0',
                background: 'transparent',
                'line-height': '1',
                'pointer-events': 'auto'
            });
        }

        function buildRootShadowDom() {
            rootHost = doc.createElement('div');
            rootHost.id = ROOT_HOST_ID_PREFIX + '-' + instanceId;
            rootHost.setAttribute('data-moodush-host', 'root');
            rootHost.setAttribute('data-moodush-instance', instanceId);
            applyHostIsolationStyles(rootHost);

            shadowRoot = rootHost.attachShadow({ mode: 'open' });

            const styleEl = doc.createElement('style');
            styleEl.setAttribute('data-moodush-style', 'root');
            styleEl.textContent = fullCss;
            shadowRoot.appendChild(styleEl);

            layerEl = doc.createElement('div');
            layerEl.className = 'ms-layer';
            layerEl.setAttribute('data-dock', dockPosition);

            // Live region for accessibility
            liveRegionEl = doc.createElement('div');
            liveRegionEl.className = 'ms-sr-only';
            liveRegionEl.setAttribute('role', 'status');
            liveRegionEl.setAttribute('aria-live', 'polite');
            liveRegionEl.setAttribute('aria-atomic', 'true');
            layerEl.appendChild(liveRegionEl);

            // Backdrop (used for narrow bottom-sheet dismissal)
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

            // Floating toggle button
            toggleBtn = doc.createElement('button');
            toggleBtn.type = 'button';
            toggleBtn.className = 'ms-toggle';
            toggleBtn.setAttribute('data-testid', 'stick-toggle');
            toggleBtn.setAttribute('aria-controls', instanceId + '-panel');
            toggleBtn.setAttribute('aria-expanded', String(isOpen));
            toggleBtn.setAttribute('aria-label', 'Открыть панель MooDuSh');

            toggleIconWrap = doc.createElement('span');
            toggleIconWrap.className = 'ms-toggle__icon';
            toggleIconWrap.appendChild(createSvgIcon(doc, 'wand'));

            toggleStatusDot = doc.createElement('span');
            toggleStatusDot.className = 'ms-toggle__status-dot';
            toggleStatusDot.setAttribute('aria-hidden', 'true');

            toggleBadge = doc.createElement('span');
            toggleBadge.className = 'ms-toggle__badge';
            toggleBadge.setAttribute('data-testid', 'stick-toggle-badge');
            toggleBadge.textContent = '…';

            toggleBtn.appendChild(toggleIconWrap);
            toggleBtn.appendChild(toggleStatusDot);
            toggleBtn.appendChild(toggleBadge);
            toggleBtn.addEventListener('click', () => {
                togglePanel();
            });
            layerEl.appendChild(toggleBtn);

            // Unobtrusive persistent restore pill (visible only when hidden)
            restorePillBtn = doc.createElement('button');
            restorePillBtn.type = 'button';
            restorePillBtn.className = 'ms-restore-pill';
            restorePillBtn.setAttribute('data-testid', 'restore-wands-pill');
            restorePillBtn.setAttribute('data-visible', 'false');
            const restoreTitle = opts.hotkeyHint
                ? ('Показать палочки MooDuSh (' + opts.hotkeyHint + ')')
                : 'Показать палочки MooDuSh';
            restorePillBtn.setAttribute('title', restoreTitle);
            restorePillBtn.setAttribute('aria-label', restoreTitle);
            restorePillBtn.appendChild(createSvgIcon(doc, 'wand', 'ms-icon--xs'));
            const restoreLabel = doc.createElement('span');
            restoreLabel.textContent = 'Показать MooDuSh';
            restorePillBtn.appendChild(restoreLabel);
            restorePillBtn.addEventListener('click', () => {
                setHidden(false);
                if (typeof opts.onToggleWandsVisibility === 'function') {
                    opts.onToggleWandsVisibility(false, { source: 'restore-pill', ui: api });
                }
                if (toggleBtn && typeof toggleBtn.focus === 'function') {
                    toggleBtn.focus();
                }
            });
            layerEl.appendChild(restorePillBtn);

            // Main Panel
            panelEl = doc.createElement('section');
            panelEl.id = instanceId + '-panel';
            panelEl.className = 'ms-panel';
            panelEl.setAttribute('role', 'dialog');
            panelEl.setAttribute('aria-modal', 'false');
            panelEl.setAttribute('aria-label', opts.title || 'MooDuSh');
            panelEl.setAttribute('data-testid', 'stick-panel');
            panelEl.setAttribute('data-open', String(isOpen));
            panelEl.setAttribute('data-hidden', String(isHidden));

            const sheetHandle = doc.createElement('div');
            sheetHandle.className = 'ms-panel__sheet-handle';
            sheetHandle.setAttribute('aria-hidden', 'true');
            panelEl.appendChild(sheetHandle);

            // Header
            const headerEl = doc.createElement('header');
            headerEl.className = 'ms-header';

            const brandEl = doc.createElement('div');
            brandEl.className = 'ms-header__brand';

            const logoEl = doc.createElement('div');
            logoEl.className = 'ms-header__logo';
            logoEl.appendChild(createSvgIcon(doc, 'wand'));

            const titlesEl = doc.createElement('div');
            titlesEl.className = 'ms-header__titles';
            const titleEl = doc.createElement('div');
            titleEl.className = 'ms-header__title';
            titleEl.textContent = opts.title || 'MooDuSh';
            const subtitleEl = doc.createElement('div');
            subtitleEl.className = 'ms-header__subtitle';
            subtitleEl.textContent = opts.subtitle || 'Помощник по тестам';
            titlesEl.appendChild(titleEl);
            titlesEl.appendChild(subtitleEl);

            brandEl.appendChild(logoEl);
            brandEl.appendChild(titlesEl);

            const headerActions = doc.createElement('div');
            headerActions.className = 'ms-header__actions';

            themeBtn = doc.createElement('button');
            themeBtn.type = 'button';
            themeBtn.className = 'ms-icon-btn';
            themeBtn.setAttribute('data-testid', 'theme-toggle-btn');
            themeBtn.addEventListener('click', () => {
                const idx = THEME_MODES.indexOf(themePreference);
                const next = THEME_MODES[(idx + 1) % THEME_MODES.length];
                setTheme(next);
            });

            refreshBtn = doc.createElement('button');
            refreshBtn.type = 'button';
            refreshBtn.className = 'ms-icon-btn';
            refreshBtn.setAttribute('data-testid', 'refresh-btn');
            refreshBtn.setAttribute('title', 'Обновить статистику');
            refreshBtn.setAttribute('aria-label', 'Обновить статистику');
            refreshBtn.appendChild(createSvgIcon(doc, 'refresh', 'ms-icon--sm'));
            refreshBtn.addEventListener('click', () => {
                if (typeof opts.onRefresh === 'function') {
                    opts.onRefresh({ ui: api, state: getState() });
                }
            });

            settingsBtn = doc.createElement('button');
            settingsBtn.type = 'button';
            settingsBtn.className = 'ms-icon-btn';
            settingsBtn.setAttribute('data-testid', 'settings-btn');
            settingsBtn.setAttribute('title', 'Настройки');
            settingsBtn.setAttribute('aria-label', 'Настройки');
            settingsBtn.appendChild(createSvgIcon(doc, 'settings', 'ms-icon--sm'));
            settingsBtn.addEventListener('click', () => {
                if (typeof opts.onOpenSettings === 'function') {
                    opts.onOpenSettings({ ui: api, state: getState() });
                }
            });

            closeBtn = doc.createElement('button');
            closeBtn.type = 'button';
            closeBtn.className = 'ms-icon-btn';
            closeBtn.setAttribute('data-testid', 'collapse-panel-btn');
            closeBtn.setAttribute('title', 'Свернуть панель');
            closeBtn.setAttribute('aria-label', 'Свернуть панель');
            closeBtn.appendChild(createSvgIcon(doc, 'close', 'ms-icon--sm'));
            closeBtn.addEventListener('click', () => {
                closePanel({ restoreFocus: true });
            });

            headerActions.appendChild(themeBtn);
            headerActions.appendChild(refreshBtn);
            if (typeof opts.onOpenSettings === 'function') {
                headerActions.appendChild(settingsBtn);
            }
            headerActions.appendChild(closeBtn);

            headerEl.appendChild(brandEl);
            headerEl.appendChild(headerActions);
            panelEl.appendChild(headerEl);

            // State banner
            stateBannerEl = doc.createElement('div');
            stateBannerEl.className = 'ms-state-banner';
            stateBannerEl.setAttribute('data-testid', 'state-banner');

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

            // Sticky Top Action Bar (Page-level Apply All)
            actionBarEl = doc.createElement('div');
            actionBarEl.className = 'ms-action-bar';
            actionBarEl.setAttribute('data-testid', 'apply-all-bar');
            actionBarEl.setAttribute('data-visible', 'false');

            applyAllBtn = doc.createElement('button');
            applyAllBtn.type = 'button';
            applyAllBtn.className = 'ms-btn ms-btn--primary ms-action-bar__btn';
            applyAllBtn.setAttribute('data-testid', 'apply-all-btn');
            applyAllBtn.textContent = 'Применить всё';
            applyAllBtn.addEventListener('click', () => {
                triggerApplyAll();
            });

            applyAllHintEl = doc.createElement('div');
            applyAllHintEl.className = 'ms-action-bar__hint';
            applyAllHintEl.style.display = 'none';

            applyAllStatusEl = doc.createElement('div');
            applyAllStatusEl.className = 'ms-action-bar__status';
            applyAllStatusEl.setAttribute('data-testid', 'apply-all-status');
            applyAllStatusEl.style.display = 'none';

            actionBarEl.appendChild(applyAllBtn);
            actionBarEl.appendChild(applyAllHintEl);
            actionBarEl.appendChild(applyAllStatusEl);
            panelEl.appendChild(actionBarEl);

            // Toolbar (Search + Filters)
            toolbarEl = doc.createElement('div');
            toolbarEl.className = 'ms-toolbar';
            toolbarEl.setAttribute('data-visible', 'false');

            const toolbarTop = doc.createElement('div');
            toolbarTop.className = 'ms-toolbar__top';

            searchInput = doc.createElement('input');
            searchInput.type = 'search';
            searchInput.className = 'ms-search';
            searchInput.setAttribute('data-testid', 'search-input');
            searchInput.setAttribute('placeholder', 'Поиск по вопросам и ответам…');
            searchInput.setAttribute('aria-label', 'Поиск по вопросам и ответам');
            searchInput.addEventListener('input', () => {
                searchQuery = searchInput.value;
                applyFiltersToCards();
            });
            toolbarTop.appendChild(searchInput);

            tabsEl = doc.createElement('div');
            tabsEl.className = 'ms-tabs';
            tabsEl.setAttribute('role', 'group');
            tabsEl.setAttribute('aria-label', 'Фильтр вопросов');

            const filterDefs = [
                { id: 'all', label: 'Все' },
                { id: 'answered', label: 'С ответом' },
                { id: 'missing', label: 'Без ответа' },
                { id: 'similar', label: 'Похожие' },
                { id: 'errors', label: 'Ошибки' }
            ];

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

            toolbarEl.appendChild(toolbarTop);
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
            cardsContainerEl.style.display = 'flex';
            cardsContainerEl.style.flexDirection = 'column';
            cardsContainerEl.style.gap = '10px';
            cardsContainerEl.setAttribute('data-testid', 'cards-container');

            bodyEl.appendChild(emptyBoxEl);
            bodyEl.appendChild(cardsContainerEl);
            panelEl.appendChild(bodyEl);

            // Subtle 1-line Update Notice Bar (strictly inside open .ms-panel, above .ms-footer)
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

            // Footer
            footerEl = doc.createElement('footer');
            footerEl.className = 'ms-footer';

            const leftGroup = doc.createElement('div');
            leftGroup.className = 'ms-footer__group';

            footerHintEl = doc.createElement('span');
            footerHintEl.className = 'ms-footer__hint';
            footerHintEl.textContent = opts.hotkeyHint ? ('Клавиши: ' + opts.hotkeyHint) : '';
            leftGroup.appendChild(footerHintEl);

            const rightGroup = doc.createElement('div');
            rightGroup.className = 'ms-footer__group';

            hideWandsBtn = doc.createElement('button');
            hideWandsBtn.type = 'button';
            hideWandsBtn.className = 'ms-btn ms-btn--subtle';
            hideWandsBtn.setAttribute('data-testid', 'hide-wands-btn');
            hideWandsBtn.appendChild(createSvgIcon(doc, 'eye-off', 'ms-icon--xs'));
            const hideLabel = doc.createElement('span');
            hideLabel.textContent = 'Скрыть палочки';
            hideWandsBtn.appendChild(hideLabel);
            hideWandsBtn.addEventListener('click', () => {
                setHidden(true);
                if (typeof opts.onToggleWandsVisibility === 'function') {
                    opts.onToggleWandsVisibility(true, { source: 'panel-footer', ui: api });
                }
            });
            rightGroup.appendChild(hideWandsBtn);

            footerEl.appendChild(leftGroup);
            footerEl.appendChild(rightGroup);
            panelEl.appendChild(footerEl);

            layerEl.appendChild(panelEl);

            // Portal Overlay Popover (inside Shadow Root, fixed positioned via getBoundingClientRect)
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

            popoverCloseBtn = doc.createElement('button');
            popoverCloseBtn.type = 'button';
            popoverCloseBtn.className = 'ms-icon-btn';
            popoverCloseBtn.setAttribute('data-testid', 'popover-close-btn');
            popoverCloseBtn.setAttribute('aria-label', 'Закрыть меню ответов');
            popoverCloseBtn.setAttribute('title', 'Закрыть (Esc)');
            popoverCloseBtn.appendChild(createSvgIcon(doc, 'close', 'ms-icon--sm'));
            popoverCloseBtn.addEventListener('click', () => {
                closePopover({ restoreFocus: true });
            });

            popHeader.appendChild(popoverTitleEl);
            popHeader.appendChild(popoverCloseBtn);

            popoverBodyEl = doc.createElement('div');
            popoverBodyEl.className = 'ms-popover__body';

            popoverMetaEl = doc.createElement('div');
            popoverMetaEl.className = 'ms-popover__meta';

            popoverQuickWrap = doc.createElement('div');
            popoverQuickWrap.className = 'ms-quick-apply ms-quick-apply--popover';
            popoverQuickWrap.setAttribute('data-testid', 'popover-quick-action');
            popoverQuickWrap.style.display = 'none';

            popoverApplyQuestionBtn = doc.createElement('button');
            popoverApplyQuestionBtn.type = 'button';
            popoverApplyQuestionBtn.className = 'ms-btn ms-btn--primary ms-quick-apply__btn';
            popoverApplyQuestionBtn.setAttribute('data-testid', 'popover-apply-question-btn');
            popoverApplyQuestionBtn.addEventListener('click', () => {
                if (!openPopoverQuestionId) {
                    return;
                }
                const q = questionsById.get(openPopoverQuestionId);
                if (q) {
                    triggerApplyQuestion(q);
                }
            });

            popoverApplyQuestionStatus = doc.createElement('div');
            popoverApplyQuestionStatus.className = 'ms-quick-apply__status';
            popoverApplyQuestionStatus.setAttribute('data-testid', 'popover-apply-question-status');
            popoverApplyQuestionStatus.style.display = 'none';

            popoverQuickWrap.appendChild(popoverApplyQuestionBtn);
            popoverQuickWrap.appendChild(popoverApplyQuestionStatus);

            popoverErrorEl = doc.createElement('div');
            popoverErrorEl.className = 'ms-card__error';
            popoverErrorEl.style.margin = '0';
            popoverErrorEl.style.display = 'none';

            popoverListEl = doc.createElement('ul');
            popoverListEl.className = 'ms-answers';
            popoverListEl.style.padding = '0';
            popoverListEl.setAttribute('data-testid', 'popover-answers');

            popoverShowMoreBtn = doc.createElement('button');
            popoverShowMoreBtn.type = 'button';
            popoverShowMoreBtn.className = 'ms-show-more-btn';
            popoverShowMoreBtn.setAttribute('data-testid', 'popover-show-more');
            popoverShowMoreBtn.style.display = 'none';
            popoverShowMoreBtn.addEventListener('click', () => {
                if (!openPopoverQuestionId) {
                    return;
                }
                if (expandedAnswerLists.has(openPopoverQuestionId)) {
                    expandedAnswerLists.delete(openPopoverQuestionId);
                } else {
                    expandedAnswerLists.add(openPopoverQuestionId);
                }
                const q = questionsById.get(openPopoverQuestionId);
                if (q) {
                    renderPopoverContent(q);
                    const cardRec = cardMap.get(q.id);
                    if (cardRec) {
                        updateCardAnswers(cardRec, q);
                    }
                    repositionPopover();
                }
            });

            popoverBodyEl.appendChild(popoverMetaEl);
            popoverBodyEl.appendChild(popoverQuickWrap);
            popoverBodyEl.appendChild(popoverErrorEl);
            popoverBodyEl.appendChild(popoverListEl);
            popoverBodyEl.appendChild(popoverShowMoreBtn);

            popoverEl.appendChild(popHeader);
            popoverEl.appendChild(popoverBodyEl);
            layerEl.appendChild(popoverEl);

            shadowRoot.appendChild(layerEl);
        }

        function ensureMounted() {
            if (destroyed) {
                return false;
            }
            if (!rootHost) {
                buildRootShadowDom();
            }
            const target = getTargetContainer();
            if (!target) {
                return false;
            }
            let healed = false;
            if (!rootHost.isConnected) {
                applyHostIsolationStyles(rootHost);
                target.appendChild(rootHost);
                healed = true;
            }

            // Also heal detached inline triggers whose anchor is still in DOM
            inlineTriggers.forEach((rec) => {
                if (rec.anchorEl && rec.anchorEl.isConnected && rec.host && !rec.host.isConnected) {
                    applyInlineHostIsolationStyles(rec.host);
                    rec.anchorEl.appendChild(rec.host);
                    healed = true;
                }
            });

            syncThemeAttributes();
            return healed || rootHost.isConnected;
        }

        function normalizeAnswerIdentityText(value) {
            return String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
        }

        function extractAnswerIdentityKey(answer) {
            const rawKey = String(
                answer?.raw?.original?.answerKey
                ?? answer?.raw?.answerKey
                ?? answer?.answerKey
                ?? ''
            ).trim().toLowerCase();
            if (rawKey) {
                return rawKey;
            }
            const id = String(answer?.id || '').trim();
            const stripped = id.replace(/^(verified|fallback|similar|incorrect|stale):/i, '').trim().toLowerCase();
            return stripped && stripped !== id.toLowerCase() ? stripped : '';
        }

        function getSafeSuggestedAnswers(question) {
            if (!question || question.validationError) {
                return [];
            }
            const incorrectAnswers = question.answers.filter((a) => a.source === ANSWER_SOURCES.INCORRECT);
            const incorrectIds = new Set();
            const incorrectKeys = new Set();
            const incorrectTexts = new Set();

            incorrectAnswers.forEach((ans) => {
                const id = String(ans.id || '').trim().toLowerCase();
                if (id) {
                    incorrectIds.add(id);
                }
                const key = extractAnswerIdentityKey(ans);
                if (key) {
                    incorrectKeys.add(key);
                }
                const normText = normalizeAnswerIdentityText(ans.text);
                if (normText) {
                    incorrectTexts.add(normText);
                }
            });

            return question.answers.filter((ans) => {
                if (ans.source === ANSWER_SOURCES.INCORRECT) {
                    return false;
                }
                if (ans.source === ANSWER_SOURCES.VERIFIED) {
                    return true;
                }
                const id = String(ans.id || '').trim().toLowerCase();
                if (id && incorrectIds.has(id)) {
                    return false;
                }
                const key = extractAnswerIdentityKey(ans);
                if (key && incorrectKeys.has(key)) {
                    return false;
                }
                const normText = normalizeAnswerIdentityText(ans.text);
                if (normText && incorrectTexts.has(normText)) {
                    return false;
                }
                return true;
            });
        }

        function computeStatsSummary() {
            const total = questions.length;
            let answered = 0;
            let verified = 0;
            let suggested = 0;
            let missing = 0;
            let similar = 0;
            let errors = 0;

            questions.forEach((q) => {
                if (q.validationError) {
                    errors += 1;
                }
                if (q.answers.length > 0 && !q.validationError) {
                    answered += 1;
                } else if (!q.validationError) {
                    missing += 1;
                }
                if (!q.validationError && q.answers.some((a) => a.source === ANSWER_SOURCES.VERIFIED)) {
                    verified += 1;
                }
                if (!q.validationError && getSafeSuggestedAnswers(q).length > 0) {
                    suggested += 1;
                }
                if (q.kind === 'similar') {
                    similar += 1;
                }
            });

            return { total, answered, verified, suggested, missing, similar, errors };
        }

        function getQuestionQuickApplyInfo(question) {
            if (!question || question.validationError) {
                return null;
            }
            const verifiedAnswers = question.answers.filter((a) => a.source === ANSWER_SOURCES.VERIFIED);
            if (verifiedAnswers.length > 0) {
                const targets = question.allowsMultipleAnswers ? verifiedAnswers : [verifiedAnswers[0]];
                return {
                    mode: 'verified',
                    targets,
                    count: targets.length
                };
            }
            const suggestedAnswers = getSafeSuggestedAnswers(question);
            if (suggestedAnswers.length > 0) {
                const targets = question.allowsMultipleAnswers ? suggestedAnswers : [suggestedAnswers[0]];
                return {
                    mode: 'suggested',
                    targets,
                    count: targets.length
                };
            }
            return null;
        }

        function renderToggleState() {
            if (!toggleBtn) {
                return;
            }
            const meta = STATE_CATALOG[currentState.status] || STATE_CATALOG[STATES.INITIALIZING];
            const summary = computeStatsSummary();

            setAttrIfChanged(toggleBtn, 'data-tone', meta.tone);
            setAttrIfChanged(toggleBtn, 'aria-expanded', String(isOpen && !isHidden && !opts.inlineOnly));
            setAttrIfChanged(toggleBtn, 'data-hidden', String(isHidden || Boolean(opts.inlineOnly)));

            const desiredIcon = meta.icon === 'spinner' ? 'spinner' : 'wand';
            if (toggleIconWrap.dataset.iconName !== desiredIcon) {
                toggleIconWrap.dataset.iconName = desiredIcon;
                toggleIconWrap.replaceChildren(createSvgIcon(doc, desiredIcon));
            }

            let badgeText = meta.badge;
            if (currentState.status === STATES.RATE_LIMITED && rateLimitRemaining > 0) {
                badgeText = rateLimitRemaining + 'с';
            } else if (badgeText === null) {
                const matched = Number.isFinite(currentState.matchedCount) ? currentState.matchedCount : summary.answered;
                const total = Number.isFinite(currentState.totalCount) ? currentState.totalCount : summary.total;
                badgeText = total > 0 ? (matched + '/' + total) : '0';
            }
            setTextIfChanged(toggleBadge, badgeText);

            const labelText = isOpen
                ? ('Свернуть панель ' + (opts.title || 'MooDuSh'))
                : ('Открыть ' + (opts.title || 'MooDuSh') + ': ' + meta.title + (summary.total > 0 ? (' (' + summary.answered + ' из ' + summary.total + ')') : ''));
            setAttrIfChanged(toggleBtn, 'aria-label', labelText);
            setAttrIfChanged(toggleBtn, 'title', labelText);
        }

        function renderUpdateNoticeBar() {
            if (!updateNoticeBarEl || !updateNoticeTextEl || !updateNoticeLinkEl) {
                return;
            }
            const shouldShow = Boolean(
                updateInfo
                && updateInfo.available
                && updateInfo.latestVersion
                && updateInfo.releaseUrl
                && isOpen
                && !isHidden
                && !opts.inlineOnly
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
            if (!panelEl || !toggleBtn || !restorePillBtn || !popoverEl) {
                return;
            }
            setAttrIfChanged(toggleBtn, 'data-hidden', String(isHidden || Boolean(opts.inlineOnly)));
            setAttrIfChanged(panelEl, 'data-hidden', String(isHidden || Boolean(opts.inlineOnly)));
            setAttrIfChanged(panelEl, 'data-open', String(isOpen && !isHidden && !opts.inlineOnly));
            setAttrIfChanged(popoverEl, 'data-hidden', String(isHidden));
            setAttrIfChanged(popoverEl, 'data-open', String(Boolean(openPopoverQuestionId) && !isHidden));
            setAttrIfChanged(restorePillBtn, 'data-visible', String(isHidden && showRestorePill && !opts.inlineOnly));

            const isNarrow = Boolean(win && Number(win.innerWidth) > 0 && win.innerWidth < 640);
            setAttrIfChanged(backdropEl, 'data-visible', String(!isHidden && isOpen && isNarrow && !opts.inlineOnly));

            inlineTriggers.forEach((rec) => {
                if (rec.button) {
                    setAttrIfChanged(rec.button, 'data-hidden', String(isHidden));
                }
                if (rec.host) {
                    rec.host.style.setProperty('display', isHidden ? 'none' : 'inline-flex', 'important');
                }
            });

            renderUpdateNoticeBar();
        }

        function createActionButton(label, testId, variant, onClick, disabled) {
            const btn = doc.createElement('button');
            btn.type = 'button';
            btn.className = 'ms-btn' + (variant ? (' ms-btn--' + variant) : '');
            if (testId) {
                btn.setAttribute('data-testid', testId);
            }
            btn.textContent = label;
            btn.disabled = Boolean(disabled);
            btn.addEventListener('click', onClick);
            return btn;
        }

        function renderStateBanner() {
            if (!stateBannerEl) {
                return;
            }
            const status = currentState.status;
            const meta = STATE_CATALOG[status] || STATE_CATALOG[STATES.INITIALIZING];
            const summary = computeStatsSummary();

            setAttrIfChanged(stateBannerEl, 'data-state', status);
            setAttrIfChanged(stateBannerEl, 'data-tone', meta.tone);

            if (stateBannerIcon.dataset.iconName !== meta.icon) {
                stateBannerIcon.dataset.iconName = meta.icon;
                stateBannerIcon.replaceChildren(createSvgIcon(doc, meta.icon, 'ms-icon--sm'));
            }

            let title = meta.title;
            let desc = currentState.message || meta.description;
            let metaText = '';

            if (status === STATES.PARTIAL) {
                const matched = Number.isFinite(currentState.matchedCount) ? currentState.matchedCount : summary.answered;
                const total = Number.isFinite(currentState.totalCount) ? currentState.totalCount : summary.total;
                if (total > 0) {
                    title = `Найдены ответы для ${matched} из ${total}`;
                }
            } else if (status === STATES.READY && summary.total > 0) {
                title = `Готово · ${summary.answered} из ${summary.total}`;
                if (!currentState.message) {
                    desc = summary.verified > 0
                        ? `Проверенных вопросов: ${summary.verified}. Можно применять ответы.`
                        : 'Найдены варианты по статистике пользователей.';
                }
            } else if (status === STATES.RATE_LIMITED) {
                metaText = rateLimitRemaining > 0
                    ? `Повторный запрос возможен через ${rateLimitRemaining} с`
                    : 'Ограничение снято — можно повторить запрос';
            } else if (status === STATES.OFFLINE_WITH_CACHE) {
                const stamp = formatTimestamp(currentState.cachedAt || currentState.updatedAt);
                metaText = stamp
                    ? `Источник: локальный кэш · обновлено ${stamp}`
                    : 'Источник: локальный кэш (время обновления неизвестно)';
            } else if (currentState.detail) {
                metaText = String(currentState.detail);
            } else if (currentState.updatedAt) {
                metaText = 'Обновлено: ' + formatTimestamp(currentState.updatedAt);
            }

            setTextIfChanged(stateBannerTitle, title);
            setTextIfChanged(stateBannerDesc, desc);

            if (metaText) {
                stateBannerMeta.style.display = 'inline-flex';
                setTextIfChanged(stateBannerMeta, metaText);
            } else {
                stateBannerMeta.style.display = 'none';
                setTextIfChanged(stateBannerMeta, '');
            }

            // Detailed validation errors list (e.g. 422 specific questions)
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

            // Contextual state action buttons (re-rendered only when action signature changes)
            const actionDescriptors = [];
            if (status === STATES.AUTH_REQUIRED && typeof opts.onOpenSettings === 'function') {
                actionDescriptors.push({
                    key: 'open-settings',
                    label: 'Как подключить',
                    variant: 'primary',
                    disabled: false,
                    handler: () => opts.onOpenSettings({ ui: api, reason: 'auth-required' })
                });
            }
            if (status === STATES.VALIDATION_ERROR && typeof opts.onRetry === 'function') {
                actionDescriptors.push({
                    key: 'retry-validation',
                    label: 'Повторить проверку',
                    variant: 'primary',
                    disabled: false,
                    handler: () => opts.onRetry({ ui: api, status })
                });
            }
            if (status === STATES.RATE_LIMITED && typeof opts.onRetry === 'function') {
                actionDescriptors.push({
                    key: 'retry-rate-limit:' + (rateLimitRemaining > 0 ? 'wait' : 'ready'),
                    label: rateLimitRemaining > 0 ? `Повторить (${rateLimitRemaining} с)` : 'Повторить сейчас',
                    variant: 'primary',
                    disabled: rateLimitRemaining > 0,
                    handler: () => opts.onRetry({ ui: api, status })
                });
            }
            if ((status === STATES.OFFLINE_WITH_CACHE || status === STATES.EMPTY || status === STATES.UNSUPPORTED) && typeof opts.onRefresh === 'function') {
                actionDescriptors.push({
                    key: 'refresh-' + status,
                    label: status === STATES.OFFLINE_WITH_CACHE ? 'Повторить подключение' : 'Обновить',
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
        }

        function formatApplyAllResult(result, expectedTotal) {
            const fallbackTotal = Math.max(0, Number(expectedTotal) || 0);
            if (result === false) {
                return {
                    status: 'error',
                    text: fallbackTotal > 0 ? `Не удалось применить (0 из ${fallbackTotal})` : 'Не удалось применить ответы',
                    results: []
                };
            }
            if (result === true || result == null) {
                return {
                    status: 'ok',
                    text: fallbackTotal > 0 ? `✓ Применено ${fallbackTotal} из ${fallbackTotal}` : '✓ Ответы применены',
                    results: []
                };
            }
            if (typeof result === 'object') {
                const applied = Number(result.appliedCount);
                const total = Number(result.totalCount);
                const results = Array.isArray(result.results) ? result.results : [];
                if (Number.isFinite(applied) && Number.isFinite(total) && total > 0) {
                    const failed = Number.isFinite(Number(result.failedCount))
                        ? Math.max(0, Number(result.failedCount))
                        : Math.max(0, total - applied);
                    if (result.ok !== false && applied >= total && failed === 0) {
                        return {
                            status: 'ok',
                            text: result.message || `✓ Применено ${applied} из ${total}`,
                            results
                        };
                    }
                    if (applied > 0) {
                        return {
                            status: 'partial',
                            text: result.message || `Применено ${applied} из ${total} (ошибки: ${failed})`,
                            results
                        };
                    }
                    return {
                        status: 'error',
                        text: result.message || `Не удалось применить (ошибки: ${failed || total})`,
                        results
                    };
                }
                if (result.ok === false) {
                    return {
                        status: 'error',
                        text: result.message || 'Не удалось применить ответы',
                        results
                    };
                }
                return {
                    status: 'ok',
                    text: result.message || (fallbackTotal > 0 ? `✓ Применено ${fallbackTotal} из ${fallbackTotal}` : '✓ Ответы применены'),
                    results
                };
            }
            return {
                status: 'ok',
                text: fallbackTotal > 0 ? `✓ Применено ${fallbackTotal} из ${fallbackTotal}` : '✓ Ответы применены',
                results: []
            };
        }

        function applyBatchResultsToQuestions(results) {
            if (!Array.isArray(results) || results.length === 0) {
                return;
            }
            results.forEach((item) => {
                if (!item || !item.questionId) {
                    return;
                }
                const q = questionsById.get(String(item.questionId));
                if (!q) {
                    return;
                }
                const formatted = formatAnswerApplyResult(item);
                questionApplyFeedbackById.set(q.id, Object.assign({ result: item }, formatted));

                const targetIds = Array.isArray(item.answerIds) && item.answerIds.length > 0
                    ? item.answerIds
                    : (getQuestionQuickApplyInfo(q)?.targets || []).map((a) => a.id);
                if (formatted.status === 'ok') {
                    targetIds.forEach((ansId) => {
                        applyFeedbackByKey.set(q.id + '::' + ansId, {
                            status: 'ok',
                            text: 'Применено',
                            canUndo: false,
                            showBadge: false
                        });
                    });
                }
                syncQuestionViews(q);
            });
        }

        function updateActionBar() {
            if (!actionBarEl || !applyAllBtn) {
                return;
            }
            const summary = computeStatsSummary();
            const hasHandler = typeof opts.onApplyAll === 'function';
            const visible = hasHandler && summary.total > 0;
            setAttrIfChanged(actionBarEl, 'data-visible', String(visible));
            if (!visible) {
                return;
            }

            if (isApplyingAll) {
                applyAllBtn.disabled = true;
                setAttrIfChanged(applyAllBtn, 'data-busy', 'true');
                setAttrIfChanged(applyAllBtn, 'data-apply-mode', 'busy');
                applyAllBtn.className = 'ms-btn ms-btn--primary ms-action-bar__btn';
                setTextIfChanged(applyAllBtn, 'Применяю…');
                setAttrIfChanged(applyAllBtn, 'title', 'Применяем ответы на странице…');
            } else if (summary.verified > 0) {
                applyAllBtn.disabled = false;
                setAttrIfChanged(applyAllBtn, 'data-busy', 'false');
                setAttrIfChanged(applyAllBtn, 'data-apply-mode', 'verified');
                applyAllBtn.className = 'ms-btn ms-btn--primary ms-action-bar__btn';
                setTextIfChanged(applyAllBtn, `Применить всё (${summary.verified})`);
                setAttrIfChanged(applyAllBtn, 'title', `Применить все проверенные ответы на странице (${summary.verified})`);
            } else if (summary.suggested > 0) {
                applyAllBtn.disabled = false;
                setAttrIfChanged(applyAllBtn, 'data-busy', 'false');
                setAttrIfChanged(applyAllBtn, 'data-apply-mode', 'suggested');
                applyAllBtn.className = 'ms-btn ms-btn--secondary ms-action-bar__btn';
                setTextIfChanged(applyAllBtn, `Применить подбор (${summary.suggested})`);
                setAttrIfChanged(applyAllBtn, 'title', `Проверенных ответов нет — подставить варианты из статистики (${summary.suggested})`);
            } else {
                applyAllBtn.disabled = true;
                setAttrIfChanged(applyAllBtn, 'data-busy', 'false');
                setAttrIfChanged(applyAllBtn, 'data-apply-mode', 'none');
                applyAllBtn.className = 'ms-btn ms-btn--subtle ms-action-bar__btn';
                setTextIfChanged(applyAllBtn, 'Применить всё (0)');
                setAttrIfChanged(applyAllBtn, 'title', 'Нет готовых ответов для автоподстановки');
            }

            if (applyAllFeedback) {
                applyAllStatusEl.style.display = 'flex';
                setAttrIfChanged(applyAllStatusEl, 'data-status', applyAllFeedback.status);
                setTextIfChanged(applyAllStatusEl, applyAllFeedback.text);
                applyAllHintEl.style.display = 'none';
            } else {
                applyAllStatusEl.style.display = 'none';
                if (!isApplyingAll && summary.verified === 0 && summary.suggested > 0) {
                    applyAllHintEl.style.display = 'block';
                    setTextIfChanged(applyAllHintEl, 'Проверенных нет — подставит варианты из статистики');
                } else if (!isApplyingAll && summary.verified === 0 && summary.suggested === 0) {
                    applyAllHintEl.style.display = 'block';
                    setTextIfChanged(applyAllHintEl, 'На странице пока нет готовых ответов для автоподстановки');
                } else {
                    applyAllHintEl.style.display = 'none';
                }
            }
        }

        function triggerApplyAll() {
            if (destroyed || isApplyingAll || typeof opts.onApplyAll !== 'function') {
                return;
            }
            const verifiedQuestions = questions.filter((q) => !q.validationError && q.answers.some((a) => a.source === ANSWER_SOURCES.VERIFIED));
            const suggestedQuestions = questions.filter((q) => !q.validationError && getSafeSuggestedAnswers(q).length > 0);
            const mode = verifiedQuestions.length > 0 ? 'verified' : (suggestedQuestions.length > 0 ? 'suggested' : 'none');
            const targetQuestions = mode === 'verified' ? verifiedQuestions : suggestedQuestions;
            if (mode === 'none' || targetQuestions.length === 0) {
                return;
            }

            const payload = {
                mode,
                questions: targetQuestions,
                allQuestions: questions,
                ui: api
            };

            const finish = (rawResult) => {
                if (destroyed) {
                    return;
                }
                isApplyingAll = false;
                const formatted = formatApplyAllResult(rawResult, targetQuestions.length);
                applyAllFeedback = formatted;
                if (formatted.results.length > 0) {
                    applyBatchResultsToQuestions(formatted.results);
                }
                updateActionBar();
                announce(formatted.text);
            };

            const fail = (err) => {
                if (destroyed) {
                    return;
                }
                isApplyingAll = false;
                applyAllFeedback = {
                    status: 'error',
                    text: err?.message || 'Ошибка при применении ответов',
                    results: []
                };
                updateActionBar();
                announce(applyAllFeedback.text);
            };

            isApplyingAll = true;
            applyAllFeedback = null;
            try {
                const res = opts.onApplyAll(payload);
                if (res && typeof res.then === 'function') {
                    updateActionBar();
                    res.then(finish, fail);
                } else {
                    finish(res);
                }
            } catch (err) {
                fail(err);
            }
        }

        function updateToolbarCounts() {
            const summary = computeStatsSummary();
            setAttrIfChanged(toolbarEl, 'data-visible', String(summary.total > 0));

            const counts = {
                all: summary.total,
                answered: summary.answered,
                missing: summary.missing,
                similar: summary.similar,
                errors: summary.errors
            };

            filterButtons.forEach((rec, id) => {
                setTextIfChanged(rec.countEl, String(counts[id] || 0));
                setAttrIfChanged(rec.btn, 'aria-pressed', String(activeFilter === id));
                if (id === 'errors') {
                    rec.btn.style.display = counts.errors > 0 || activeFilter === 'errors' ? 'inline-flex' : 'none';
                }
            });

            updateActionBar();
        }

        function matchesFilterAndSearch(question) {
            if (activeFilter === 'answered' && !(question.answers.length > 0 && !question.validationError)) {
                return false;
            }
            if (activeFilter === 'missing' && !(question.answers.length === 0 && !question.validationError)) {
                return false;
            }
            if (activeFilter === 'similar' && question.kind !== 'similar') {
                return false;
            }
            if (activeFilter === 'errors' && !question.validationError) {
                return false;
            }
            const q = searchQuery.trim().toLowerCase();
            if (!q) {
                return true;
            }
            if (question.prompt.toLowerCase().includes(q)) {
                return true;
            }
            return question.answers.some((a) => a.text.toLowerCase().includes(q));
        }

        function applyFiltersToCards() {
            let visibleCount = 0;
            questions.forEach((question) => {
                const rec = cardMap.get(question.id);
                if (!rec) {
                    return;
                }
                const visible = matchesFilterAndSearch(question);
                setAttrIfChanged(rec.root, 'data-filtered-out', String(!visible));
                if (visible) {
                    visibleCount += 1;
                }
            });

            if (questions.length === 0) {
                emptyBoxEl.style.display = 'flex';
                const meta = STATE_CATALOG[currentState.status] || STATE_CATALOG[STATES.EMPTY];
                setTextIfChanged(emptyBoxTitle, meta.title);
                setTextIfChanged(emptyBoxDesc, currentState.message || meta.description);
            } else if (visibleCount === 0) {
                emptyBoxEl.style.display = 'flex';
                setTextIfChanged(emptyBoxTitle, 'Ничего не найдено по фильтру');
                setTextIfChanged(emptyBoxDesc, 'Попробуйте сбросить поиск или выбрать вкладку «Все».');
            } else {
                emptyBoxEl.style.display = 'none';
            }
        }

        function formatAnswerApplyResult(result) {
            if (result === false) {
                return { status: 'error', text: 'Не удалось применить', canUndo: false, showBadge: true };
            }
            if (result === true || result == null) {
                return { status: 'ok', text: 'Применено', canUndo: true, showBadge: false };
            }
            if (typeof result === 'object') {
                const ok = result.ok !== false;
                const applied = Number(result.appliedCount);
                const total = Number(result.totalCount);
                if (Number.isFinite(applied) && Number.isFinite(total) && total > 0) {
                    const text = result.message || `Заполнено ${applied} из ${total}`;
                    const status = !ok || applied === 0
                        ? 'error'
                        : (applied < total ? 'partial' : 'ok');
                    const showBadge = status !== 'ok' || total > 1 || Boolean(result.message);
                    return { status, text, canUndo: ok && applied > 0 && result.canUndo !== false, showBadge };
                }
                if (!ok) {
                    return { status: 'error', text: result.message || 'Не удалось применить', canUndo: false, showBadge: true };
                }
                return {
                    status: 'ok',
                    text: result.message || 'Применено',
                    canUndo: result.canUndo !== false,
                    showBadge: Boolean(result.message)
                };
            }
            return { status: 'ok', text: 'Применено', canUndo: true, showBadge: false };
        }

        function syncAnswerRowFeedback(rowRec, compositeKey) {
            const feedback = applyFeedbackByKey.get(compositeKey);
            if (!feedback) {
                rowRec.resultEl.style.display = 'none';
                rowRec.undoBtn.style.display = 'none';
                return;
            }
            const showResultBadge = feedback.showBadge !== false || feedback.status !== 'ok';
            rowRec.resultEl.style.display = showResultBadge ? 'inline-flex' : 'none';
            setAttrIfChanged(rowRec.resultEl, 'data-status', feedback.status);
            setTextIfChanged(rowRec.resultEl, feedback.text);

            const showUndo = Boolean(feedback.canUndo && typeof opts.onUndo === 'function' && feedback.status !== 'undone');
            rowRec.undoBtn.style.display = showUndo ? 'inline-flex' : 'none';
        }

        function syncQuestionViews(question) {
            if (!question) {
                return;
            }
            const cardRec = cardMap.get(question.id);
            if (cardRec) {
                updateQuestionCard(cardRec, question);
            }
            if (openPopoverQuestionId === question.id) {
                renderPopoverContent(question);
            }
        }

        function updateQuickApplyBar(wrapEl, btnEl, statusEl, question, context) {
            const canApply = typeof opts.onApplyQuestion === 'function' || typeof opts.onApplyAnswer === 'function';
            const info = canApply ? getQuestionQuickApplyInfo(question) : null;
            const showForContext = info && (
                context === 'popover'
                || (info.mode === 'verified' && info.count > 1)
                || (info.mode === 'suggested' && question.allowsMultipleAnswers && info.count > 1)
            );
            if (!showForContext) {
                wrapEl.style.display = 'none';
                return;
            }

            wrapEl.style.display = 'flex';
            const isBusy = applyingQuestionIds.has(question.id);
            const feedback = questionApplyFeedbackById.get(question.id);
            const isAppliedOk = Boolean(feedback && feedback.status === 'ok');

            if (isBusy) {
                btnEl.disabled = true;
                setAttrIfChanged(btnEl, 'data-busy', 'true');
                setAttrIfChanged(btnEl, 'data-applied', 'false');
                btnEl.className = 'ms-btn ms-btn--primary ms-quick-apply__btn';
                setTextIfChanged(btnEl, 'Применяю…');
                setAttrIfChanged(btnEl, 'title', 'Применяем ответы вопроса…');
            } else {
                btnEl.disabled = false;
                setAttrIfChanged(btnEl, 'data-busy', 'false');
                setAttrIfChanged(btnEl, 'data-applied', String(isAppliedOk));
                let label = '';
                let title = '';
                if (isAppliedOk) {
                    label = info.count > 1 ? `✓ Применено (${info.count})` : '✓ Применено';
                    title = 'Ответы уже применены · нажмите ещё раз, чтобы подставить повторно';
                } else if (info.mode === 'verified') {
                    label = info.count > 1 ? `Применить все верные (${info.count})` : 'Применить ответ';
                    title = info.count > 1
                        ? `Подставить все проверенные ответы этого вопроса разом (${info.count})`
                        : 'Подставить проверенный ответ в задание';
                } else {
                    label = info.count > 1 ? `Применить подбор (${info.count})` : 'Применить вариант';
                    title = info.count > 1
                        ? `Подставить варианты из статистики для этого вопроса (${info.count})`
                        : 'Подставить вариант из статистики в задание';
                }
                const variantClass = isAppliedOk
                    ? 'ms-btn--applied'
                    : (info.mode === 'verified' ? 'ms-btn--primary' : 'ms-btn--secondary');
                btnEl.className = 'ms-btn ' + variantClass + ' ms-quick-apply__btn';
                setTextIfChanged(btnEl, label);
                setAttrIfChanged(btnEl, 'title', title);
            }

            if (feedback && (feedback.status !== 'ok' || Boolean(feedback.result?.message))) {
                statusEl.style.display = 'block';
                setAttrIfChanged(statusEl, 'data-status', feedback.status);
                setTextIfChanged(statusEl, feedback.text);
            } else {
                statusEl.style.display = 'none';
            }
        }

        function triggerApplyQuestion(question) {
            if (destroyed || !question || applyingQuestionIds.has(question.id)) {
                return;
            }
            const qId = question.id;
            const info = getQuestionQuickApplyInfo(question);
            if (!info || info.targets.length === 0) {
                return;
            }
            const hasQuestionHandler = typeof opts.onApplyQuestion === 'function';
            const hasAnswerHandler = typeof opts.onApplyAnswer === 'function';
            if (!hasQuestionHandler && !hasAnswerHandler) {
                return;
            }

            const finish = (rawResult) => {
                if (destroyed) {
                    return;
                }
                applyingQuestionIds.delete(qId);
                const latestQuestion = questionsById.get(qId);
                const formatted = formatAnswerApplyResult(rawResult);
                if (latestQuestion) {
                    questionApplyFeedbackById.set(qId, Object.assign({ result: rawResult }, formatted));
                    if (formatted.status === 'ok') {
                        info.targets.forEach((ans) => {
                            applyFeedbackByKey.set(qId + '::' + ans.id, {
                                status: 'ok',
                                text: 'Применено',
                                canUndo: false,
                                showBadge: false
                            });
                        });
                    }
                    syncQuestionViews(latestQuestion);
                }
                announce(formatted.text);
            };

            const fail = (err) => {
                if (destroyed) {
                    return;
                }
                applyingQuestionIds.delete(qId);
                const latestQuestion = questionsById.get(qId);
                const formatted = {
                    status: 'error',
                    text: err?.message || 'Не удалось применить',
                    canUndo: false,
                    showBadge: true
                };
                if (latestQuestion) {
                    questionApplyFeedbackById.set(qId, formatted);
                    syncQuestionViews(latestQuestion);
                }
                announce(formatted.text);
            };

            const runFallbackAnswerCalls = async () => {
                let appliedCount = 0;
                const totalCount = info.targets.length;
                for (let idx = 0; idx < info.targets.length; idx += 1) {
                    const ans = info.targets[idx];
                    const res = await Promise.resolve(opts.onApplyAnswer({
                        questionId: qId,
                        question: question.raw,
                        normalizedQuestion: question,
                        answer: ans.raw,
                        normalizedAnswer: ans,
                        mode: totalCount > 1 ? 'add' : 'set-all',
                        willReplaceExisting: totalCount === 1 ? ans.willReplaceExisting : false,
                        index: idx,
                        ui: api
                    }));
                    const ok = res === true || (res && typeof res === 'object' && res.ok !== false) || res == null;
                    if (ok) {
                        appliedCount += 1;
                    }
                }
                return {
                    ok: appliedCount === totalCount,
                    appliedCount,
                    totalCount
                };
            };

            applyingQuestionIds.add(qId);
            try {
                let res;
                if (hasQuestionHandler) {
                    res = opts.onApplyQuestion({
                        questionId: qId,
                        question: question.raw,
                        normalizedQuestion: question,
                        answers: info.targets.map((a) => a.raw),
                        normalizedAnswers: info.targets,
                        mode: 'set-all',
                        sourceMode: info.mode,
                        ui: api
                    });
                } else if (info.targets.length === 1) {
                    const single = info.targets[0];
                    res = opts.onApplyAnswer({
                        questionId: qId,
                        question: question.raw,
                        normalizedQuestion: question,
                        answer: single.raw,
                        normalizedAnswer: single,
                        mode: 'set-all',
                        willReplaceExisting: single.willReplaceExisting,
                        index: 0,
                        ui: api
                    });
                } else {
                    res = runFallbackAnswerCalls();
                }

                if (res && typeof res.then === 'function') {
                    const currentQuestion = questionsById.get(qId);
                    if (currentQuestion) {
                        syncQuestionViews(currentQuestion);
                    }
                    res.then(finish, fail);
                } else {
                    finish(res);
                }
            } catch (err) {
                fail(err);
            }
        }

        function createAnswerRow(questionId, answerKey) {
            const li = doc.createElement('li');
            li.className = 'ms-answer';
            li.setAttribute('data-answer-id', answerKey);

            const top = doc.createElement('div');
            top.className = 'ms-answer__top';

            const badges = doc.createElement('div');
            badges.className = 'ms-answer__badges';

            const primaryBadge = doc.createElement('span');
            primaryBadge.className = 'ms-badge';

            const staleBadge = doc.createElement('span');
            staleBadge.className = 'ms-badge';
            staleBadge.setAttribute('data-source', ANSWER_SOURCES.STALE);
            staleBadge.textContent = SOURCE_LABELS[ANSWER_SOURCES.STALE];
            staleBadge.style.display = 'none';

            badges.appendChild(primaryBadge);
            badges.appendChild(staleBadge);

            const countEl = doc.createElement('span');
            countEl.className = 'ms-answer__count';

            top.appendChild(badges);
            top.appendChild(countEl);

            const textWrap = doc.createElement('div');
            textWrap.className = 'ms-answer__text-wrap';

            const textEl = doc.createElement('div');
            textEl.className = 'ms-answer__text';

            const expandTextBtn = doc.createElement('button');
            expandTextBtn.type = 'button';
            expandTextBtn.className = 'ms-link-btn';
            expandTextBtn.setAttribute('data-testid', 'expand-answer-text');
            expandTextBtn.style.display = 'none';

            textWrap.appendChild(textEl);
            textWrap.appendChild(expandTextBtn);

            const footer = doc.createElement('div');
            footer.className = 'ms-answer__footer';

            const modeEl = doc.createElement('span');
            modeEl.className = 'ms-answer__mode';

            const actions = doc.createElement('div');
            actions.className = 'ms-answer__actions';

            const resultEl = doc.createElement('span');
            resultEl.className = 'ms-answer__result';
            resultEl.setAttribute('data-testid', 'apply-result');
            resultEl.style.display = 'none';

            const undoBtn = doc.createElement('button');
            undoBtn.type = 'button';
            undoBtn.className = 'ms-btn ms-btn--subtle';
            undoBtn.setAttribute('data-testid', 'undo-answer-btn');
            undoBtn.textContent = 'Отменить';
            undoBtn.style.display = 'none';

            const applyBtn = doc.createElement('button');
            applyBtn.type = 'button';
            applyBtn.className = 'ms-btn ms-btn--primary';
            applyBtn.setAttribute('data-testid', 'apply-answer-btn');

            actions.appendChild(resultEl);
            actions.appendChild(undoBtn);
            actions.appendChild(applyBtn);

            footer.appendChild(modeEl);
            footer.appendChild(actions);

            li.appendChild(top);
            li.appendChild(textWrap);
            li.appendChild(footer);

            const rowRec = {
                root: li,
                primaryBadge,
                staleBadge,
                countEl,
                textEl,
                expandTextBtn,
                modeEl,
                resultEl,
                undoBtn,
                applyBtn,
                boundQuestion: null,
                boundAnswer: null,
                boundIndex: 0
            };

            const compositeKey = questionId + '::' + answerKey;

            expandTextBtn.addEventListener('click', () => {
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

            applyBtn.addEventListener('click', () => {
                const q = rowRec.boundQuestion;
                const a = rowRec.boundAnswer;
                if (!q || !a || typeof opts.onApplyAnswer !== 'function') {
                    return;
                }
                const payload = {
                    questionId: q.id,
                    question: q.raw,
                    normalizedQuestion: q,
                    answer: a.raw,
                    normalizedAnswer: a,
                    mode: a.applyMode,
                    willReplaceExisting: a.willReplaceExisting,
                    index: rowRec.boundIndex,
                    ui: api
                };
                try {
                    const res = opts.onApplyAnswer(payload);
                    if (res && typeof res.then === 'function') {
                        applyBtn.disabled = true;
                        res.then((resolved) => {
                            if (destroyed) {
                                return;
                            }
                            applyBtn.disabled = false;
                            const formatted = formatAnswerApplyResult(resolved);
                            const latestQ = questionsById.get(q.id);
                            if (latestQ) {
                                const latestIdx = latestQ.answers.findIndex((item) => item.id === a.id);
                                const latestA = latestIdx >= 0 ? latestQ.answers[latestIdx] : null;
                                if (latestA) {
                                    applyFeedbackByKey.set(compositeKey, Object.assign({ result: resolved }, formatted));
                                    syncMatchingRowAcrossViews(latestQ, latestA, latestIdx);
                                }
                            }
                            announce(formatted.text);
                        }).catch((err) => {
                            if (destroyed) {
                                return;
                            }
                            applyBtn.disabled = false;
                            const formatted = { status: 'error', text: err?.message || 'Ошибка применения', canUndo: false, showBadge: true };
                            const latestQ = questionsById.get(q.id);
                            if (latestQ) {
                                const latestIdx = latestQ.answers.findIndex((item) => item.id === a.id);
                                const latestA = latestIdx >= 0 ? latestQ.answers[latestIdx] : null;
                                if (latestA) {
                                    applyFeedbackByKey.set(compositeKey, formatted);
                                    syncMatchingRowAcrossViews(latestQ, latestA, latestIdx);
                                }
                            }
                            announce(formatted.text);
                        });
                    } else {
                        const formatted = formatAnswerApplyResult(res);
                        applyFeedbackByKey.set(compositeKey, Object.assign({ result: res }, formatted));
                        announce(formatted.text);
                        syncMatchingRowAcrossViews(q, a, rowRec.boundIndex);
                    }
                } catch (err) {
                    const formatted = { status: 'error', text: err?.message || 'Ошибка применения', canUndo: false, showBadge: true };
                    applyFeedbackByKey.set(compositeKey, formatted);
                    announce(formatted.text);
                    syncMatchingRowAcrossViews(q, a, rowRec.boundIndex);
                }
            });

            undoBtn.addEventListener('click', () => {
                const q = rowRec.boundQuestion;
                const a = rowRec.boundAnswer;
                if (!q || !a || typeof opts.onUndo !== 'function') {
                    return;
                }
                const prev = applyFeedbackByKey.get(compositeKey);
                const undoPayload = {
                    questionId: q.id,
                    question: q.raw,
                    answer: a.raw,
                    result: prev?.result,
                    ui: api
                };
                const finishUndo = () => {
                    applyFeedbackByKey.set(compositeKey, { status: 'undone', text: 'Отменено', canUndo: false });
                    announce('Применение ответа отменено');
                    syncMatchingRowAcrossViews(q, a, rowRec.boundIndex);
                };
                try {
                    const res = opts.onUndo(undoPayload);
                    if (res && typeof res.then === 'function') {
                        res.then(finishUndo).catch(() => {
                            applyFeedbackByKey.set(compositeKey, { status: 'error', text: 'Не удалось отменить', canUndo: true });
                            syncMatchingRowAcrossViews(q, a, rowRec.boundIndex);
                        });
                    } else {
                        finishUndo();
                    }
                } catch (_) {
                    applyFeedbackByKey.set(compositeKey, { status: 'error', text: 'Не удалось отменить', canUndo: true });
                    syncMatchingRowAcrossViews(q, a, rowRec.boundIndex);
                }
            });

            return rowRec;
        }

        function syncMatchingRowAcrossViews(question, answer, index) {
            const cardRec = cardMap.get(question.id);
            if (cardRec) {
                const cardRow = cardRec.answerRowMap.get(answer.id);
                if (cardRow) {
                    updateAnswerRow(cardRow, question, answer, index);
                }
            }
            if (openPopoverQuestionId === question.id) {
                const popRow = popoverRowMap.get(answer.id);
                if (popRow) {
                    updateAnswerRow(popRow, question, answer, index);
                }
            }
        }

        function updateAnswerRow(rowRec, question, answer, index) {
            rowRec.boundQuestion = question;
            rowRec.boundAnswer = answer;
            rowRec.boundIndex = index;

            const compositeKey = question.id + '::' + answer.id;

            setAttrIfChanged(rowRec.root, 'data-source', answer.source);
            setAttrIfChanged(rowRec.primaryBadge, 'data-source', answer.source);

            let badgeLabel = SOURCE_LABELS[answer.source] || SOURCE_LABELS[ANSWER_SOURCES.FALLBACK];
            if (answer.source === ANSWER_SOURCES.SIMILAR && answer.similarity != null) {
                const pct = answer.similarity <= 1 ? Math.round(answer.similarity * 100) : Math.round(answer.similarity);
                badgeLabel += ` (${pct}%)`;
            }
            setTextIfChanged(rowRec.primaryBadge, badgeLabel);

            const showExtraStale = (answer.isStale || currentState.status === STATES.OFFLINE_WITH_CACHE) && answer.source !== ANSWER_SOURCES.STALE;
            rowRec.staleBadge.style.display = showExtraStale ? 'inline-flex' : 'none';

            let countText = '';
            if (answer.source === ANSWER_SOURCES.VERIFIED && answer.count > 0) {
                countText = `${answer.count} подтв.`;
            } else if (answer.source === ANSWER_SOURCES.INCORRECT && answer.count > 0) {
                countText = `${answer.count} неверн.`;
            } else if (answer.count > 0) {
                countText = `${answer.count} выб.`;
            }
            setTextIfChanged(rowRec.countEl, countText);

            const isLong = answer.text.length > longAnswerThreshold || answer.text.includes('\n');
            const isExpanded = expandedAnswerTexts.has(compositeKey);
            setTextIfChanged(rowRec.textEl, answer.text || 'Пустой вариант ответа');
            setAttrIfChanged(rowRec.textEl, 'data-clamped', String(isLong && !isExpanded));

            if (isLong) {
                rowRec.expandTextBtn.style.display = 'inline-block';
                setTextIfChanged(rowRec.expandTextBtn, isExpanded ? 'Свернуть текст' : 'Показать полностью');
                setAttrIfChanged(rowRec.expandTextBtn, 'aria-expanded', String(isExpanded));
            } else {
                rowRec.expandTextBtn.style.display = 'none';
            }

            const modeHint = answer.source === ANSWER_SOURCES.INCORRECT
                ? (answer.note || 'Помечен как неверный — проверьте перед выбором')
                : (answer.note || formatApplyModeHint(answer, question));
            setTextIfChanged(rowRec.modeEl, modeHint);

            if (typeof opts.onApplyAnswer === 'function') {
                const feedback = applyFeedbackByKey.get(compositeKey);
                const isAppliedOk = Boolean(feedback && feedback.status === 'ok');
                rowRec.applyBtn.style.display = 'inline-flex';
                const btnLabel = isAppliedOk
                    ? formatAppliedButtonLabel(answer, question)
                    : (answer.source === ANSWER_SOURCES.INCORRECT
                        ? 'Выбрать всё равно'
                        : formatApplyButtonLabel(answer, question));
                setTextIfChanged(rowRec.applyBtn, btnLabel);
                setAttrIfChanged(rowRec.applyBtn, 'data-applied', String(isAppliedOk));
                setAttrIfChanged(rowRec.applyBtn, 'title', formatApplyButtonTitle(answer, question, isAppliedOk));
                rowRec.applyBtn.className = isAppliedOk
                    ? 'ms-btn ms-btn--applied'
                    : (answer.source === ANSWER_SOURCES.INCORRECT
                        ? 'ms-btn ms-btn--danger'
                        : 'ms-btn ms-btn--primary');
            } else {
                rowRec.applyBtn.style.display = 'none';
            }

            syncAnswerRowFeedback(rowRec, compositeKey);
        }

        /**
         * Keyed reconciliation of an answer list without destroying existing DOM nodes or focus.
         */
        function reconcileAnswerList(listEl, rowMap, showMoreBtn, question) {
            const isExpanded = expandedAnswerLists.has(question.id);
            const totalAnswers = question.answers.length;
            const visibleAnswers = isExpanded
                ? question.answers
                : question.answers.slice(0, initialVisibleAnswers);

            const desiredKeys = new Set(visibleAnswers.map((a) => a.id));

            // Remove rows no longer visible
            Array.from(rowMap.keys()).forEach((key) => {
                if (!desiredKeys.has(key)) {
                    const rec = rowMap.get(key);
                    if (rec && rec.root && rec.root.parentNode === listEl) {
                        listEl.removeChild(rec.root);
                    }
                    rowMap.delete(key);
                }
            });

            // Remove empty placeholder if answers exist
            const existingEmpty = listEl.querySelector(':scope > [data-empty-placeholder="true"]');
            if (visibleAnswers.length > 0 && existingEmpty) {
                listEl.removeChild(existingEmpty);
            }

            if (visibleAnswers.length === 0) {
                if (!existingEmpty) {
                    const emptyLi = doc.createElement('li');
                    emptyLi.setAttribute('data-empty-placeholder', 'true');
                    emptyLi.style.fontSize = '12px';
                    emptyLi.style.color = 'var(--ms-text-secondary)';
                    emptyLi.style.padding = '4px 2px';
                    emptyLi.textContent = question.validationError
                        ? 'Ответы недоступны из-за ошибки проверки вопроса.'
                        : 'Для этого вопроса ответов пока нет.';
                    listEl.appendChild(emptyLi);
                }
            } else {
                visibleAnswers.forEach((answer, idx) => {
                    let rowRec = rowMap.get(answer.id);
                    if (!rowRec) {
                        rowRec = createAnswerRow(question.id, answer.id);
                        rowMap.set(answer.id, rowRec);
                    }
                    updateAnswerRow(rowRec, question, answer, idx);

                    // Only move DOM node if out of position (preserves focus & scroll!)
                    const currentAtIdx = listEl.children[idx];
                    if (currentAtIdx !== rowRec.root) {
                        listEl.insertBefore(rowRec.root, currentAtIdx || null);
                    }
                });
            }

            if (showMoreBtn) {
                if (totalAnswers > initialVisibleAnswers) {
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

            const header = doc.createElement('div');
            header.className = 'ms-card__header';

            const heading = doc.createElement('div');
            heading.className = 'ms-card__heading';

            const kicker = doc.createElement('div');
            kicker.className = 'ms-card__kicker';

            const numberEl = doc.createElement('span');
            const kindBadge = doc.createElement('span');
            kindBadge.className = 'ms-badge';

            kicker.appendChild(numberEl);
            kicker.appendChild(kindBadge);

            const promptEl = doc.createElement('div');
            promptEl.className = 'ms-card__prompt';

            const promptExpandBtn = doc.createElement('button');
            promptExpandBtn.type = 'button';
            promptExpandBtn.className = 'ms-link-btn';
            promptExpandBtn.style.display = 'none';

            heading.appendChild(kicker);
            heading.appendChild(promptEl);
            heading.appendChild(promptExpandBtn);

            header.appendChild(heading);

            const errorEl = doc.createElement('div');
            errorEl.className = 'ms-card__error';
            errorEl.style.display = 'none';

            const staleEl = doc.createElement('div');
            staleEl.className = 'ms-card__stale-note';
            staleEl.style.display = 'none';

            const quickWrap = doc.createElement('div');
            quickWrap.className = 'ms-quick-apply';
            quickWrap.setAttribute('data-testid', 'card-quick-action');
            quickWrap.style.display = 'none';

            const applyQuestionBtn = doc.createElement('button');
            applyQuestionBtn.type = 'button';
            applyQuestionBtn.className = 'ms-btn ms-btn--primary ms-quick-apply__btn';
            applyQuestionBtn.setAttribute('data-testid', 'card-apply-question-btn');

            const applyQuestionStatus = doc.createElement('div');
            applyQuestionStatus.className = 'ms-quick-apply__status';
            applyQuestionStatus.setAttribute('data-testid', 'card-apply-question-status');
            applyQuestionStatus.style.display = 'none';

            quickWrap.appendChild(applyQuestionBtn);
            quickWrap.appendChild(applyQuestionStatus);

            const answersListEl = doc.createElement('ul');
            answersListEl.className = 'ms-answers';

            const showMoreWrap = doc.createElement('div');
            showMoreWrap.style.padding = '0 12px 8px';

            const showMoreBtn = doc.createElement('button');
            showMoreBtn.type = 'button';
            showMoreBtn.className = 'ms-show-more-btn';
            showMoreBtn.setAttribute('data-testid', 'card-show-more');
            showMoreBtn.style.display = 'none';
            showMoreWrap.appendChild(showMoreBtn);

            const cardFooter = doc.createElement('div');
            cardFooter.className = 'ms-card__footer';

            const focusBtn = doc.createElement('button');
            focusBtn.type = 'button';
            focusBtn.className = 'ms-btn ms-btn--subtle';
            focusBtn.setAttribute('data-testid', 'scroll-to-question-btn');
            focusBtn.textContent = 'К вопросу';

            const metaRight = doc.createElement('span');
            metaRight.style.fontSize = '11px';
            metaRight.style.color = 'var(--ms-text-muted)';

            cardFooter.appendChild(focusBtn);
            cardFooter.appendChild(metaRight);

            card.appendChild(header);
            card.appendChild(errorEl);
            card.appendChild(staleEl);
            card.appendChild(quickWrap);
            card.appendChild(answersListEl);
            card.appendChild(showMoreWrap);
            card.appendChild(cardFooter);

            const rec = {
                root: card,
                numberEl,
                kindBadge,
                promptEl,
                promptExpandBtn,
                errorEl,
                staleEl,
                quickWrap,
                applyQuestionBtn,
                applyQuestionStatus,
                answersListEl,
                showMoreBtn,
                showMoreWrap,
                cardFooter,
                focusBtn,
                metaRight,
                answerRowMap: new Map(),
                boundQuestion: question
            };

            applyQuestionBtn.addEventListener('click', () => {
                if (rec.boundQuestion) {
                    triggerApplyQuestion(rec.boundQuestion);
                }
            });

            promptExpandBtn.addEventListener('click', () => {
                const q = rec.boundQuestion;
                if (!q) {
                    return;
                }
                if (expandedPrompts.has(q.id)) {
                    expandedPrompts.delete(q.id);
                } else {
                    expandedPrompts.add(q.id);
                }
                updateQuestionCard(rec, q);
            });

            showMoreBtn.addEventListener('click', () => {
                const q = rec.boundQuestion;
                if (!q) {
                    return;
                }
                if (expandedAnswerLists.has(q.id)) {
                    expandedAnswerLists.delete(q.id);
                } else {
                    expandedAnswerLists.add(q.id);
                }
                updateCardAnswers(rec, q);
                if (openPopoverQuestionId === q.id) {
                    renderPopoverContent(q);
                }
            });

            focusBtn.addEventListener('click', () => {
                const q = rec.boundQuestion;
                if (q && typeof opts.onScrollToQuestion === 'function') {
                    opts.onScrollToQuestion(q.raw, { questionId: q.id, ui: api });
                }
            });

            return rec;
        }

        function updateCardAnswers(cardRec, question) {
            reconcileAnswerList(cardRec.answersListEl, cardRec.answerRowMap, cardRec.showMoreBtn, question);
            cardRec.showMoreWrap.style.display = cardRec.showMoreBtn.style.display === 'none' ? 'none' : 'block';
        }

        function updateQuestionCard(cardRec, question) {
            cardRec.boundQuestion = question;
            setAttrIfChanged(cardRec.root, 'data-kind', question.kind);
            setTextIfChanged(cardRec.numberEl, 'Вопрос ' + question.number);

            const badgeMap = {
                verified: { source: ANSWER_SOURCES.VERIFIED, label: SOURCE_LABELS[ANSWER_SOURCES.VERIFIED] },
                fallback: { source: ANSWER_SOURCES.FALLBACK, label: SOURCE_LABELS[ANSWER_SOURCES.FALLBACK] },
                similar: { source: ANSWER_SOURCES.SIMILAR, label: SOURCE_LABELS[ANSWER_SOURCES.SIMILAR] },
                incorrect: { source: ANSWER_SOURCES.INCORRECT, label: SOURCE_LABELS[ANSWER_SOURCES.INCORRECT] },
                error: { source: ANSWER_SOURCES.INCORRECT, label: 'Ошибка проверки' },
                missing: { source: 'none', label: 'Без ответа' }
            };
            const badgeInfo = badgeMap[question.kind] || badgeMap.missing;
            setAttrIfChanged(cardRec.kindBadge, 'data-source', badgeInfo.source);
            setTextIfChanged(cardRec.kindBadge, badgeInfo.label);

            const isLongPrompt = question.prompt.length > DEFAULT_LONG_PROMPT_THRESHOLD;
            const isPromptExpanded = expandedPrompts.has(question.id);
            setTextIfChanged(cardRec.promptEl, question.prompt);
            setAttrIfChanged(cardRec.promptEl, 'data-clamped', String(isLongPrompt && !isPromptExpanded));

            if (isLongPrompt) {
                cardRec.promptExpandBtn.style.display = 'inline-block';
                setTextIfChanged(cardRec.promptExpandBtn, isPromptExpanded ? 'Свернуть вопрос' : 'Весь текст вопроса');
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
                setTextIfChanged(
                    cardRec.staleEl,
                    ts ? `Локальный кэш · обновлено ${ts}` : 'Локальный кэш (возможны устаревшие данные)'
                );
            } else {
                cardRec.staleEl.style.display = 'none';
            }

            updateQuickApplyBar(cardRec.quickWrap, cardRec.applyQuestionBtn, cardRec.applyQuestionStatus, question, 'card');
            updateCardAnswers(cardRec, question);

            cardRec.focusBtn.style.display = typeof opts.onScrollToQuestion === 'function' ? 'inline-flex' : 'none';
            const total = question.answers.length;
            setTextIfChanged(
                cardRec.metaRight,
                total > 0 ? `${total} ${pluralVariants(total)}` : 'Нет статистики'
            );
            cardRec.cardFooter.style.display = (typeof opts.onScrollToQuestion === 'function' || total > 0) ? 'flex' : 'none';
        }

        function reconcileQuestionCards() {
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
        }

        function updateInlineTriggerAppearance(rec, metaOverride) {
            const q = questionsById.get(rec.questionId);
            const mergedMeta = Object.assign({}, rec.meta || {}, metaOverride || {});
            rec.meta = mergedMeta;

            let tone = mergedMeta.tone || 'neutral';
            let countLabel = mergedMeta.label || '';

            if (q) {
                if (q.validationError) {
                    tone = 'error';
                    countLabel = '!';
                } else if (q.isStale || currentState.status === STATES.OFFLINE_WITH_CACHE) {
                    tone = 'stale';
                    countLabel = String(q.answers.length);
                } else if (q.kind === 'verified') {
                    tone = 'verified';
                    countLabel = String(q.answers.length);
                } else if (q.kind === 'similar') {
                    tone = 'similar';
                    countLabel = String(q.answers.length);
                } else if (q.kind === 'incorrect') {
                    tone = 'incorrect';
                    countLabel = '!';
                } else if (q.answers.length > 0) {
                    tone = 'fallback';
                    countLabel = String(q.answers.length);
                } else {
                    tone = 'neutral';
                    countLabel = '0';
                }
            } else if (!countLabel) {
                countLabel = currentState.status === STATES.LOADING ? '…' : '0';
            }

            setAttrIfChanged(rec.button, 'data-tone', tone);
            setAttrIfChanged(rec.button, 'aria-expanded', String(openPopoverQuestionId === rec.questionId && !isHidden));
            setAttrIfChanged(rec.button, 'data-hidden', String(isHidden));
            setTextIfChanged(rec.countEl, countLabel);

            const ariaLabel = mergedMeta.ariaLabel
                || (q
                    ? `Ответы MooDuSh для вопроса ${q.number}: найдено ${q.answers.length}`
                    : `Ответы MooDuSh для вопроса ${rec.questionId}`);
            setAttrIfChanged(rec.button, 'aria-label', ariaLabel);
            setAttrIfChanged(rec.button, 'title', ariaLabel);
        }

        function syncAllInlineTriggers() {
            inlineTriggers.forEach((rec) => {
                updateInlineTriggerAppearance(rec);
            });
        }

        function renderPopoverContent(question) {
            if (!popoverEl || !question) {
                return;
            }
            if (popoverRenderQuestionId !== question.id) {
                // Switching to a different question: clear old row bindings
                popoverRowMap.clear();
                popoverListEl.replaceChildren();
                popoverRenderQuestionId = question.id;
            }

            setTextIfChanged(popoverTitleEl, `Вопрос ${question.number}: ${question.prompt}`);

            const metaParts = [];
            if (question.answers.length > 0) {
                metaParts.push(`${question.answers.length} ${pluralVariants(question.answers.length)}`);
            }
            if (question.isStale || currentState.status === STATES.OFFLINE_WITH_CACHE) {
                const ts = formatTimestamp(question.cachedAt || currentState.cachedAt || currentState.updatedAt);
                metaParts.push(ts ? `Локальный кэш (${ts})` : 'Локальный кэш');
            }
            setTextIfChanged(popoverMetaEl, metaParts.join(' · '));
            popoverMetaEl.style.display = metaParts.length > 0 ? 'block' : 'none';

            if (question.validationError) {
                popoverErrorEl.style.display = 'block';
                setTextIfChanged(popoverErrorEl, question.validationError.reason);
            } else {
                popoverErrorEl.style.display = 'none';
            }

            updateQuickApplyBar(popoverQuickWrap, popoverApplyQuestionBtn, popoverApplyQuestionStatus, question, 'popover');
            reconcileAnswerList(popoverListEl, popoverRowMap, popoverShowMoreBtn, question);
        }

        function repositionPopover() {
            if (!openPopoverQuestionId || !popoverEl || isHidden) {
                return null;
            }
            const anchor = activePopoverAnchor || inlineTriggers.get(openPopoverQuestionId)?.button || null;
            if (!anchor || typeof anchor.getBoundingClientRect !== 'function') {
                return null;
            }
            const anchorRect = anchor.getBoundingClientRect();
            const popRect = typeof popoverEl.getBoundingClientRect === 'function'
                ? popoverEl.getBoundingClientRect()
                : { width: 340, height: 260 };
            const viewport = {
                width: Number(win?.innerWidth) || 1024,
                height: Number(win?.innerHeight) || 768
            };

            const pos = computePopoverPosition(
                anchorRect,
                {
                    width: popRect.width > 0 ? popRect.width : 340,
                    height: popRect.height > 0 ? popRect.height : 260
                },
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
            if (destroyed) {
                return false;
            }
            ensureMounted();
            if (isHidden) {
                return false;
            }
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
                return;
            }
            const restoreFocus = closeOpts?.restoreFocus !== false;
            const focusTarget = activePopoverTriggerButton;

            openPopoverQuestionId = null;
            activePopoverAnchor = null;
            activePopoverTriggerButton = null;

            if (popoverEl) {
                setAttrIfChanged(popoverEl, 'data-open', 'false');
            }
            syncAllInlineTriggers();

            if (restoreFocus && focusTarget && typeof focusTarget.focus === 'function') {
                focusTarget.focus();
            }
        }

        function openPanel() {
            if (destroyed) {
                return;
            }
            ensureMounted();
            if (isHidden) {
                setHidden(false);
            }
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
            if (!isOpen) {
                return;
            }
            const restoreFocus = closeOpts?.restoreFocus !== false;
            isOpen = false;
            renderVisibility();
            renderToggleState();
            if (typeof opts.onPanelToggle === 'function') {
                opts.onPanelToggle(false, { ui: api });
            }
            if (restoreFocus && !isHidden && toggleBtn && typeof toggleBtn.focus === 'function') {
                toggleBtn.focus();
            }
        }

        function togglePanel(force) {
            const next = typeof force === 'boolean' ? force : !isOpen;
            if (next) {
                openPanel();
            } else {
                closePanel({ restoreFocus: false });
            }
        }

        function setHidden(hidden) {
            if (destroyed) {
                return;
            }
            ensureMounted();
            const nextHidden = Boolean(hidden);
            if (nextHidden && openPopoverQuestionId) {
                closePopover({ restoreFocus: false });
            }
            isHidden = nextHidden;
            renderVisibility();
            renderToggleState();
            syncAllInlineTriggers();
            announce(nextHidden ? 'Палочки MooDuSh скрыты. Используйте кнопку в углу, чтобы вернуть их.' : 'Палочки MooDuSh снова показаны.');
        }

        function setTheme(theme) {
            if (!THEME_MODES.includes(theme)) {
                return;
            }
            themePreference = theme;
            syncThemeAttributes();
            if (typeof opts.onThemeChange === 'function') {
                opts.onThemeChange(getTheme(), { ui: api });
            }
        }

        function getTheme() {
            return {
                preference: themePreference,
                resolved: resolveTheme()
            };
        }

        function setState(nextState) {
            if (destroyed) {
                return;
            }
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
                if (openQ) {
                    renderPopoverContent(openQ);
                }
            }

            const stateMeta = STATE_CATALOG[nextStatus];
            if (stateMeta) {
                announce(stateMeta.title);
            }
        }

        function getState() {
            return Object.assign({}, currentState, {
                rateLimitRemaining,
                isOpen,
                isHidden,
                theme: getTheme(),
                openPopoverQuestionId
            });
        }

        function setQuestions(rawQuestions) {
            if (destroyed) {
                return;
            }
            ensureMounted();
            const list = Array.isArray(rawQuestions) ? rawQuestions : [];
            questions = list.map((q, idx) => normalizeQuestion(q, idx));
            questionsById = new Map();
            questions.forEach((q) => {
                questionsById.set(q.id, q);
            });

            const nextIdsSig = questions.map((q) => q.id).join('|');
            if (nextIdsSig !== lastQuestionIdsSig) {
                if (lastQuestionIdsSig !== '') {
                    applyAllFeedback = null;
                }
                lastQuestionIdsSig = nextIdsSig;
                Array.from(questionApplyFeedbackById.keys()).forEach((qId) => {
                    if (!questionsById.has(qId)) {
                        questionApplyFeedbackById.delete(qId);
                    }
                });
                Array.from(applyFeedbackByKey.keys()).forEach((compKey) => {
                    const qId = compKey.split('::')[0];
                    if (!questionsById.has(qId)) {
                        applyFeedbackByKey.delete(compKey);
                    }
                });
            }

            reconcileQuestionCards();
            renderStateBanner();
            renderToggleState();
            syncAllInlineTriggers();

            // Keyed update of open popover without closing or stealing focus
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
            if (destroyed) {
                return;
            }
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
            if (!filterButtons.has(filterId)) {
                return;
            }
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

        /**
         * Mount or update an isolated Shadow DOM inline trigger button for a question.
         */
        function mountInlineTrigger(anchorEl, questionId, meta) {
            if (destroyed || !anchorEl) {
                return null;
            }
            ensureMounted();
            const qId = String(questionId);
            let rec = inlineTriggers.get(qId);

            if (rec) {
                rec.anchorEl = anchorEl;
                if (!rec.host.isConnected || rec.host.parentNode !== anchorEl) {
                    applyInlineHostIsolationStyles(rec.host);
                    anchorEl.appendChild(rec.host);
                }
                updateInlineTriggerAppearance(rec, meta);
                return rec.handle;
            }

            const host = doc.createElement('span');
            host.setAttribute('data-moodush-host', 'inline-trigger');
            host.setAttribute('data-question-id', qId);
            host.setAttribute('data-moodush-instance', instanceId);
            applyInlineHostIsolationStyles(host);

            const tShadow = host.attachShadow({ mode: 'open' });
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

            const iconEl = createSvgIcon(doc, 'wand', 'ms-icon--xs');
            const dotEl = doc.createElement('span');
            dotEl.className = 'ms-inline-trigger__dot';
            dotEl.setAttribute('aria-hidden', 'true');
            const countEl = doc.createElement('span');
            countEl.className = 'ms-inline-trigger__count';
            countEl.textContent = '0';

            btn.appendChild(iconEl);
            btn.appendChild(dotEl);
            btn.appendChild(countEl);

            btn.addEventListener('click', (event) => {
                event.stopPropagation();
                if (openPopoverQuestionId === qId) {
                    closePopover({ restoreFocus: true });
                } else {
                    openPopover(qId, btn);
                }
            });

            tShadow.appendChild(btn);
            anchorEl.appendChild(host);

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
                host,
                shadowRoot: tShadow,
                button: btn,
                countEl,
                meta: meta || {},
                handle,
                isConnected() {
                    return Boolean(host && host.isConnected);
                }
            };

            inlineTriggers.set(qId, rec);
            syncThemeAttributes();
            updateInlineTriggerAppearance(rec, meta);
            return handle;
        }

        function unmountInlineTrigger(questionId) {
            const qId = String(questionId);
            const rec = inlineTriggers.get(qId);
            if (!rec) {
                return;
            }
            if (openPopoverQuestionId === qId) {
                closePopover({ restoreFocus: false });
            }
            if (rec.host && rec.host.parentNode) {
                rec.host.parentNode.removeChild(rec.host);
            }
            inlineTriggers.delete(qId);
        }

        // Global event listeners (Escape, Outside click, Scroll/Resize reposition)
        function handleDocumentKeydown(event) {
            if (destroyed || isHidden) {
                return;
            }
            if (event.key === 'Escape') {
                if (openPopoverQuestionId) {
                    event.preventDefault();
                    closePopover({ restoreFocus: true });
                } else if (isOpen) {
                    event.preventDefault();
                    closePanel({ restoreFocus: true });
                }
            }
        }

        function handleDocumentPointerDown(event) {
            if (destroyed || !openPopoverQuestionId) {
                return;
            }
            const path = typeof event.composedPath === 'function' ? event.composedPath() : [event.target];
            if (path.includes(popoverEl)) {
                return;
            }
            const triggerRec = inlineTriggers.get(openPopoverQuestionId);
            if (triggerRec && (path.includes(triggerRec.host) || path.includes(triggerRec.button))) {
                return;
            }
            if (activePopoverAnchor && path.includes(activePopoverAnchor)) {
                return;
            }
            closePopover({ restoreFocus: false });
        }

        function handleViewportChange() {
            if (destroyed) {
                return;
            }
            if (openPopoverQuestionId) {
                repositionPopover();
            }
            renderVisibility();
        }

        function handleSystemThemeChange() {
            if (!destroyed && themePreference === 'auto') {
                syncThemeAttributes();
            }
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
                        if (!destroyed && rootHost && !rootHost.isConnected) {
                            ensureMounted();
                        }
                    });
                    healObserver.observe(observeTarget, { childList: true, subtree: true });
                }
            }
        }

        function destroy() {
            if (destroyed) {
                return;
            }
            destroyed = true;
            stopRateLimitTimer();

            if (healObserver) {
                healObserver.disconnect();
                healObserver = null;
            }
            doc.removeEventListener('keydown', handleDocumentKeydown, true);
            doc.removeEventListener('pointerdown', handleDocumentPointerDown, true);
            doc.removeEventListener('mousedown', handleDocumentPointerDown, true);
            doc.removeEventListener('scroll', handleViewportChange, true);
            if (win) {
                win.removeEventListener('resize', handleViewportChange);
            }
            if (mediaQueryList && typeof mediaQueryList.removeEventListener === 'function') {
                mediaQueryList.removeEventListener('change', handleSystemThemeChange);
            }

            Array.from(inlineTriggers.keys()).forEach((qId) => {
                unmountInlineTrigger(qId);
            });
            inlineTriggers.clear();

            if (rootHost && rootHost.parentNode) {
                rootHost.parentNode.removeChild(rootHost);
            }

            cardMap.clear();
            popoverRowMap.clear();
            globalInstances.delete(api);
        }

        const api = {
            id: instanceId,
            setState,
            getState,
            setQuestions,
            getQuestions,
            mountInlineTrigger,
            unmountInlineTrigger,
            openPopover,
            closePopover,
            repositionPopover,
            openPanel,
            closePanel,
            togglePanel,
            setHidden,
            isHidden: () => isHidden,
            setTheme,
            getTheme,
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
                isConnected: r.isConnected()
            })),
            destroy
        };

        // Initial mount & render
        ensureMounted();
        if (opts.updateInfo) {
            setUpdateInfo(opts.updateInfo);
        }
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
        computePopoverPosition,
        STATES,
        ANSWER_SOURCES,
        SOURCE_LABELS,
        DEFAULT_SHADOW_CSS
    };
});
