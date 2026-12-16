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
                reject(new Error('privacy_port_timeout'));
            }, 10000);
            port.onMessage.addListener((msg) => {
                if (settled || !msg || msg.requestId !== requestId) return;
                settled = true;
                clearTimeout(timer);
                try { port.disconnect(); } catch (_) {}
                if (msg.ok === true) {
                    resolve(msg.settings);
                } else {
                    reject(new Error(msg.error || 'privacy_port_failed'));
                }
            });
            port.onDisconnect.addListener(() => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                reject(new Error('privacy_port_disconnected'));
            });
            port.postMessage({
                requestId,
                op: 'acceptPrivacyConsent',
                payload: { allowTechnicalDataCollection: allowTechnical }
            });
        });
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
        }
    }

    async function loadConsentState() {
        const payload = await storageGet([V2_KEY, LEGACY_KEY, OLD_SETTINGS_KEY]);
        const v2 = payload[V2_KEY] || {};
        const legacy = payload[LEGACY_KEY] || {};
        const oldSettings = payload[OLD_SETTINGS_KEY] || {};
        const v2Accepted = Boolean(v2?.onboarding?.privacyAccepted);
        const accepted = Boolean(
            v2Accepted
            || legacy?.privacyPolicyAcceptedByUser
            || oldSettings?.privacyPolicyAcceptedByUser
        );
        const allowTechnical = v2?.onboarding?.allowTechnicalDataCollection
            ?? legacy?.allowTechnicalDataCollection
            ?? oldSettings?.allowTechnicalDataCollection
            ?? true;
        return { accepted, v2Accepted, allowTechnical: allowTechnical !== false };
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
            if (state.accepted) {
                // P1-11: Already-accepted consent MUST NOT re-write V2 on page load.
                window.close();
            }
        }).catch(() => {});

        document.getElementById('acceptBtn')?.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopImmediatePropagation();
            markAccepted().catch(() => {}).finally(() => window.close());
        }, { capture: true });

        document.getElementById('declineBtn')?.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopImmediatePropagation();
            decline();
        }, { capture: true });
    });
})();
