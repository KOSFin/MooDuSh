const key = 'paramExtPlatformSettingsV2', outbox = 'moodush.v3.lms.outbox';
function event() {
    const listeners = new Set();
    return { listeners, addListener: fn => listeners.add(fn), removeListener: fn => listeners.delete(fn),
        emit: (...args) => [...listeners].map(fn => fn(...args)) };
}
function fixture() {
    const data = { moodushConsentV1: { accepted: true }, [key]: {
        platforms: { moodle: { enabled: true }, openedu: { enabled: true } }, moodle: { providerMode: 'auto' },
        backend: { openedu: { apiBaseUrl: 'https://paramext.ruka.me/api', apiToken: 'test-secret' } },
    } };
    const storage = values => ({
        get: async (keys, cb) => { cb?.(values); return structuredClone(values); },
        set: async patch => Object.assign(values, structuredClone(patch)),
        remove: async keys => [keys].flat().forEach(k => delete values[k]),
    });
    const chrome = {
        runtime: { id: 'ext', onMessage: event(), onConnect: event(), onStartup: event(), onInstalled: event(),
            getURL: path => 'chrome-extension://ext/' + path, getManifest: () => ({ version: '3.5.4' }) },
        storage: { local: storage(data), session: storage({}), onChanged: event() },
        alarms: { onAlarm: event(), create() {}, clear() {} },
        i18n: { getMessage: name => name },
        contextMenus: { onClicked: event(), removeAll: async () => {} },
    };
    return { data, chrome };
}

module.exports = { event, fixture, key, outbox };

module.exports.startBus = async function startBus(chrome, fetch) {
    const vm = require('node:vm');
    const script = name => require('node:fs').readFileSync(require.resolve('../../js/' + name), 'utf8');
    const context = vm.createContext({ chrome, URL, URLSearchParams, AbortController, setTimeout, clearTimeout,
        location: 'chrome-extension://ext/js/background.js', navigator: { userAgent: 'Chrome' },
        fetch,
        importScripts: () => vm.runInContext(script('commons.js'), context) });
    vm.runInContext('self = globalThis; browser = {...chrome}', context);
    vm.runInContext(script('background.js'), context);
    await new Promise(resolve => setImmediate(resolve));
};
