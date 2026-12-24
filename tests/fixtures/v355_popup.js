const fs = require('node:fs');
const { JSDOM } = require('jsdom');
const facade = require('../../js/core/settings_facade.js');

async function popup(t, moodle = {}) {
    const { window: w } = new JSDOM(fs.readFileSync('html/popup/popup_new.html', 'utf8'), {
        runScripts: 'outside-only', url: 'https://extension.invalid/'
    });
    t.after(() => w.close());
    const $ = id => w.document.getElementById(id);
    const writes = [], rules = [];
    let settings = facade.normalizeSettings({ backend: { openedu: { apiToken: 'test' } }, moodle });
    w.MoodushSettingsFacade = {
        ...facade, hasConsent: async () => true, getSettings: async () => settings,
        async patchSettingsObject(patch) {
            writes.push(patch);
            settings = facade.normalizeSettings({
                ...settings, moodle: { ...settings.moodle, ...patch.moodle },
                openedu: { ...settings.openedu, ...patch.openedu }
            });
            return settings;
        }
    };
    w.ParamExtOpeneduRules = { start: () => rules.push('start'), refresh: () => rules.push('refresh') };
    w.chrome = {
        runtime: { getManifest: () => ({ version: '3.5.4' }), getURL: path => path },
        storage: { local: { get: async () => ({}) } }
    };
    w.fetch = async () => ({ ok: true });
    w.eval(fs.readFileSync('js/popup_new.js', 'utf8'));
    await new Promise(resolve => setImmediate(resolve));
    const key = (id, key, extra) => $(id).dispatchEvent(new w.KeyboardEvent('keydown', {
        key, code: key, bubbles: true, cancelable: true, ...extra
    }));
    const change = (id, value) => {
        $(id).value = value;
        $(id).dispatchEvent(new w.Event('change'));
    };
    return { $, w, key, change, writes, rules };
}

module.exports = popup;
