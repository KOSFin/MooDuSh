document.addEventListener('DOMContentLoaded', async () => {
    'use strict';
    const facade = window.MoodushSettingsFacade;
    const button = document.getElementById('acceptBtn');
    const error = document.getElementById('consentError');
    function showAccepted() {
        button.hidden = true;
        document.getElementById('acceptedStatus').hidden = false;
    }
    button.addEventListener('click', async () => {
        button.disabled = true;
        error.textContent = '';
        try {
            await facade.acceptPrivacyConsent({ allowTechnicalDataCollection: true });
            showAccepted();
        } catch {
            error.textContent = 'Не удалось сохранить соглашение. Попробуйте ещё раз.';
            button.disabled = false;
        }
    });
    const [settings, accepted] = await Promise.all([facade.getSettings(), facade.hasConsent()]);
    if (['light', 'dark'].includes(settings.ui.theme))
        document.documentElement.dataset.resolvedTheme = settings.ui.theme;
    if (accepted) showAccepted();
}, { once: true });
