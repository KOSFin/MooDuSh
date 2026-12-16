(function () {
    const V2_KEY = 'paramExtPlatformSettingsV2';
    const LEGACY_KEY = 'paramExtSettings';
    const OLD_SETTINGS_KEY = 'settings';
    const SETTINGS_PORT_NAME = 'moodush.settings.v3';

    function storageGet(keys) {
        return new Promise((resolve) => {
            chrome.storage.local.get(keys, (result) => resolve(result || {}));
        });
    }

    function sendConsentViaWorkerPort(allowTechnical) {
        return new Promise((resolve, reject) => {
            let port;
            try {
                port = chrome.runtime.connect({ name: SETTINGS_PORT_NAME });
            } catch (err) {
                reject(err);
                return;
            }
            const requestId = 'pp_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
            let settled = false;
            const timer = setTimeout(() => {
                if (settled) return;
                settled = true;
                try { port.disconnect(); } catch (_) {}
                reject(new Error('Таймаут сохранения согласия'));
            }, 10000);
            port.onMessage.addListener((msg) => {
                if (settled || !msg || msg.requestId !== requestId) return;
                settled = true;
                clearTimeout(timer);
                try { port.disconnect(); } catch (_) {}
                if (msg.ok === true) {
                    resolve(msg.settings);
                } else {
                    reject(new Error(msg.error || 'Не удалось сохранить согласие'));
                }
            });
            port.onDisconnect.addListener(() => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                reject(new Error('Соединение с фоновым процессом прервано'));
            });
            port.postMessage({
                requestId,
                op: 'acceptPrivacyConsent',
                payload: { allowTechnicalDataCollection: allowTechnical }
            });
        });
    }

    function showConsentError(message) {
        let el = document.getElementById('consentError');
        if (!el) {
            el = document.createElement('div');
            el.id = 'consentError';
            el.setAttribute('role', 'alert');
            el.style.cssText = 'margin:12px 0;padding:10px 12px;border-radius:8px;border:1px solid #dc2626;background:#fef2f2;color:#991b1b;font-size:13px;';
            const btnGroup = document.querySelector('.button-group');
            if (btnGroup && btnGroup.parentNode) {
                btnGroup.parentNode.insertBefore(el, btnGroup);
            } else if (document.body) {
                document.body.appendChild(el);
            }
        }
        el.textContent = message || 'Не удалось сохранить согласие. Попробуйте ещё раз.';
        el.style.display = 'block';
    }

    function clearConsentError() {
        const el = document.getElementById('consentError');
        if (el) {
            el.textContent = '';
            el.style.display = 'none';
        }
    }

    /**
     * P1-11: Consent changes go strictly through the single serialized worker writer
     * (MoodushSettingsFacade.acceptPrivacyConsent / 'moodush.settings.v3' port) as a
     * consent-only patch — NEVER writing a full V2 snapshot from the client page.
     */
    async function markAccepted() {
        const allowTechnical = document.getElementById('technicalConsent')?.checked !== false;
        if (window.MoodushSettingsFacade && typeof window.MoodushSettingsFacade.acceptPrivacyConsent === 'function') {
            await window.MoodushSettingsFacade.acceptPrivacyConsent({
                allowTechnicalDataCollection: allowTechnical
            });
            return;
        }
        if (typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.connect === 'function') {
            await sendConsentViaWorkerPort(allowTechnical);
            return;
        }
        throw new Error('Не удалось связаться с фоновым процессом расширения');
    }

    async function loadConsentState() {
        const payload = await storageGet([V2_KEY, LEGACY_KEY, OLD_SETTINGS_KEY]);
        const v2 = payload[V2_KEY];
        const hasV2 = Boolean(v2 && typeof v2 === 'object');
        const legacy = payload[LEGACY_KEY] || {};
        const oldSettings = payload[OLD_SETTINGS_KEY] || {};
        const v2Accepted = Boolean(hasV2 && v2?.onboarding?.privacyAccepted);
        let allowTechnical = true;
        if (hasV2 && v2.onboarding && Object.prototype.hasOwnProperty.call(v2.onboarding, 'allowTechnicalDataCollection')) {
            allowTechnical = v2.onboarding.allowTechnicalDataCollection !== false;
        } else if (Object.prototype.hasOwnProperty.call(legacy, 'allowTechnicalDataCollection')) {
            allowTechnical = legacy.allowTechnicalDataCollection !== false;
        } else if (Object.prototype.hasOwnProperty.call(oldSettings, 'allowTechnicalDataCollection')) {
            allowTechnical = oldSettings.allowTechnicalDataCollection !== false;
        }
        return {
            hasV2,
            v2Accepted,
            allowTechnical
        };
    }

    function decline() {
        if (chrome.management && typeof chrome.management.uninstallSelf === 'function') {
            chrome.management.uninstallSelf({ showConfirmDialog: true }, () => {
                if (chrome.runtime.lastError) {
                    window.close();
                }
            });
            return;
        }
        window.close();
    }

    document.addEventListener('DOMContentLoaded', () => {
        loadConsentState().then((state) => {
            const technicalConsent = document.getElementById('technicalConsent');
            if (technicalConsent) {
                technicalConsent.checked = state.allowTechnical;
            }
            // Auto-close with ZERO writes strictly ONLY when V2 itself confirms consent!
            // If V2 says false (even if legacy/old `settings` has true), keep the page open
            // so the user can explicitly click "Accept" and confirm V2.
            if (state.v2Accepted) {
                window.close();
            }
        }).catch(() => {});

        const acceptBtn = document.getElementById('acceptBtn');
        acceptBtn?.addEventListener('click', async (event) => {
            event.preventDefault();
            event.stopImmediatePropagation();
            clearConsentError();
            acceptBtn.disabled = true;
            try {
                await markAccepted();
                window.close();
            } catch (err) {
                acceptBtn.disabled = false;
                const msg = (err && err.message) ? String(err.message) : 'Не удалось сохранить согласие';
                showConsentError(`Не удалось сохранить согласие: ${msg}. Попробуйте ещё раз.`);
            }
        }, { capture: true });

        document.getElementById('declineBtn')?.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopImmediatePropagation();
            decline();
        }, { capture: true });
    });
})();
