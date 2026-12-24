const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const { registerLmsV3WorkerPort } = require('../js/core/lms_v3_worker_bridge');
const script = name => fs.readFileSync(require.resolve('../js/' + name), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));
const { event, fixture, key, outbox, startBus } = require('./fixtures/v355_chrome');

test('real webpack Bus ignores foreign IPC synchronously and worker startup is offline', async () => {
    const { chrome, data } = fixture();
    const calls = [];
    await startBus(chrome, async url => { calls.push(url); return new Response('{}'); });
    const listeners = [...chrome.runtime.onMessage.listeners];
    assert.equal(listeners.length, 1);
    const [bus] = listeners;
    for (const type of ['PARAMEXT_HTTP', 'MOODUSH_MOODLE_AUTOSOLVE_STATE', 'MOODUSH_OPENEDU_REMINDER'])
        assert.equal(bus({ type, request: { headers: { Authorization: 'private' } } }, {}), undefined);
    for (const value of [null, 1, { topic: 42 }]) assert.equal(bus(value, {}), undefined);
    const url = 'https://openedu.ru/course';
    await bus({ topic: 'IsEnabled' }, { id: 'ext', tab: { id: 1, url }, url });
    const moodle = 'https://campus.test/mod/quiz/attempt.php';
    const request = () => bus({ topic: 'quiz-bootstrap' }, { id: 'ext', tab: { id: 2, url: moodle }, url: moodle });
    data[key].moodle.providerMode = 'moodush';
    await request();
    data[key].moodle.providerMode = 'auto';
    data.moodushConsentV1.accepted = false;
    await request();
    data.moodushConsentV1.accepted = true;
    data[key].platforms.moodle.enabled = false;
    await request();
    data[key].platforms.moodle.enabled = true;
    await tick();
    assert.deepEqual(calls, []);
    await request();
    await tick();
    assert.equal(calls.length, 1);
    assert.match(calls[0], /^https:\/\/syncshare\.naloaty\.me\/api\/v2\/feature-flags/);
});

test('PARAMEXT_HTTP validates sender and configured origin before installing credentials', async () => {
    const { chrome, data } = fixture();
    const calls = [];
    const context = vm.createContext({ chrome, URL, AbortController, setTimeout, clearTimeout, importScripts() {},
        MoodushSettingsFacade: { installHeaders: (_, headers) => headers },
        fetch: async (url, init) => { calls.push(init); return new Response('{}'); } });
    vm.runInContext('self = globalThis; self.addEventListener = () => {}', context);
    vm.runInContext(script('background_worker.js'), context);
    const send = (url, sender = 'https://courses.openedu.ru/') => new Promise(resolve =>
        chrome.runtime.onMessage.emit({ type: 'PARAMEXT_HTTP', request: { url, headers: { 'X-API-Token': 'private' } } },
            { id: 'ext', url: sender, tab: { id: 1 } }, resolve));
    const valid = 'https://paramext.ruka.me/api/v2/status';
    for (const url of ['https://syncshare.naloaty.me/api', 'https://evil.test', 'https://paramext.ruka.me:7777'])
        assert.equal((await send(url)).ok, false);
    assert.equal((await send(valid, 'https://other.test')).ok, false);
    assert.equal((await send(valid)).ok, true);
    assert.equal((await send(valid, chrome.runtime.getURL('html/popup/popup_new.html'))).ok, true);
    data[key].moodle.providerMode = 'syncshare';
    assert.equal((await send(valid, 'https://campus.test/mod/quiz/review.php')).ok, true);
    data[key].backend.openedu.apiBaseUrl = 'https://syncshare.naloaty.me/api';
    assert.equal((await send('https://syncshare.naloaty.me/api')).ok, false);
    assert.deepEqual(calls.map(c => c.redirect), ['error', 'error', 'error']);
});

function connect(chrome) {
    const url = 'https://campus.test/mod/quiz/review.php?attempt=4321';
    const replies = [];
    const port = { name: 'moodush.lms.v3', onMessage: event(), onDisconnect: event(),
        sender: { id: 'ext', frameId: 0, url, tab: { id: 1, url } }, postMessage: reply => replies.push(reply) };
    chrome.runtime.onConnect.emit(port);
    return { port, async send(items, op = 'attempts') {
        await Promise.all(port.onMessage.emit({ id: 1, op, payload: {
            scope: { platform: 'moodle', siteHost: 'campus.test' }, ...(op === 'rules' ? { capabilitiesOnly: true } : { items }) } }));
        return replies.pop();
    } };
}
const result = (results, status = 200) => Response.json({ results }, { status,
    headers: { 'X-Moodush-Lms-Capabilities': 'selection-stats-v1' } });

test('SW persists before fetch, survives closed port, isolates 422, resumes only busy items after restart', async () => {
    const { chrome, data } = fixture();
    let closed = false;
    const calls = [];
    const stop = registerLmsV3WorkerPort({ chrome, fetch: async (_, init) => {
        assert.ok(data[outbox].length);
        assert.doesNotMatch(JSON.stringify(data[outbox]), /test-secret|4321/);
        if (!closed) { closed = true; port.onDisconnect.emit(); }
        assert.equal(init.signal.aborted, false);
        const refs = JSON.parse(init.body).items.map(i => i.ref);
        calls.push(refs);
        if (refs.includes('bad')) return result([], 422);
        return result(refs.map(ref => ({ ref, status: ref === 'later' ? 'busy' : 'accepted' })));
    } });
    const { port, send } = connect(chrome);
    await send(['ok', 'bad', 'later'].map(ref => ({ ref })));
    assert.ok(calls.some(refs => refs.length === 1 && refs[0] === 'ok'));
    assert.deepEqual(data[outbox][0].payload.items, [{ ref: 'later' }]);
    stop();
    data[outbox][0].after = 0;
    const replay = [];
    const restart = registerLmsV3WorkerPort({ chrome, fetch: async (_, init) => {
        const { items } = JSON.parse(init.body);
        replay.push(items);
        return result(items.map(({ ref }) => ({ ref, status: 'accepted' })));
    } });
    await tick();
    assert.deepEqual(replay, [[{ ref: 'later' }]]);
    assert.equal(data[outbox], undefined);
    restart();
});

test('session capability survives SW sleep, UI and provider changes preserve pending, revocation clears queue', async () => {
    const { chrome, data } = fixture();
    let fullReads = 0;
    const get = chrome.storage.local.get;
    chrome.storage.local.get = keys => { if (keys === null) fullReads++; return get(keys); };
    const stop = registerLmsV3WorkerPort({ chrome, fetch: async () => result([]) });
    await connect(chrome).send([], 'query');
    stop();
    const restart = registerLmsV3WorkerPort({ chrome, fetch: async () => { throw Error('offline'); } });
    const reply = await connect(chrome).send([{ ref: 'pending', selectionOrigin: 'independent_submitted' }]);
    assert.equal(reply.status, 202);
    const oldValue = data[key];
    for (const patch of [{ ui: { lastTab: 'about' } }, { moodle: { providerMode: 'syncshare' } }])
        chrome.storage.onChanged.emit({ [key]: { oldValue, newValue: { ...oldValue, ...patch } } }, 'local');
    await tick();
    assert.equal(fullReads, 0);
    assert.equal(data[outbox].length, 1);
    data.moodushConsentV1 = { accepted: false };
    chrome.storage.onChanged.emit({ moodushConsentV1: { oldValue: { accepted: true }, newValue: data.moodushConsentV1 } }, 'local');
    await tick();
    assert.equal(data[outbox], undefined);
    assert.equal(fullReads, 1);
    restart();
});

test('telemetry avoids non-LMS listeners and suppresses only opaque errors', async () => {
    for (const url of ['https://other.test/?x=openedu.ru', 'https://user:pass@campus.test/mod/quiz/attempt.php?attempt=12#x']) {
        const { chrome } = fixture();
        const handlers = {}, packets = [];
        const ParamExtSettings = { hasConsent: async () => true, getSettings: async () => (await chrome.storage.local.get())[key] };
        chrome.runtime.sendMessage = (msg, cb) => { packets.push(JSON.parse(msg.request.body)); cb({ ok: true }); };
        const context = vm.createContext({ chrome, URL, AbortController, ParamExtSettings, location: new URL(url), navigator: {}, setTimeout, clearTimeout,
            addEventListener: (type, fn) => { handlers[type] = fn; } });
        vm.runInContext('window = globalThis; top = window', context);
        vm.runInContext(script('telemetry.js'), context);
        if (url.includes('other.test')) {
            assert.equal(handlers.error, undefined);
            assert.equal(handlers.unhandledrejection, undefined);
            continue;
        }
        handlers.error({ message: 'Script error.', filename: '', lineno: 0, colno: 0 });
        handlers.error({ message: 'real', filename: 'chrome-extension://ext/script.js', lineno: 1 });
        await tick();
        assert.equal(packets.length, 1);
        assert.equal(packets[0].system.url, 'https://campus.test/mod/quiz/attempt.php');
    }
});

test('getInstallId closes a stale port and reconnects once on timeout or disconnect', async () => {
    for (const timeout of [true, false]) {
        const { chrome } = fixture();
        const timers = new Map(), ports = [];
        chrome.runtime.connect = () => {
            const port = { onMessage: event(), onDisconnect: event(),
                disconnect() { this.closed = true; },
                postMessage({ requestId }) {
                    if (ports.length > 1) this.onMessage.emit({ requestId, installId: 'recovered' });
                    else if (!timeout) this.onDisconnect.emit();
                } };
            ports.push(port);
            return port;
        };
        const context = vm.createContext({ chrome, URL,
            setTimeout(fn, ms) { timers.set(fn, ms); return fn; }, clearTimeout(fn) { timers.delete(fn); } });
        vm.runInContext(script('core/settings_facade.js'), context);
        const id = context.MoodushSettingsFacade.getInstallId();
        if (timeout) {
            const [[fn, ms]] = timers;
            assert.equal(ms, 4000);
            fn();
            assert.ok(ports[0].closed);
        }
        assert.equal(await id, 'recovered');
        assert.equal(ports.length, 2);
    }
});

test('SyncShare blocks hints only, retaining Moodle rules, passive attempts and diagnostics', async () => {
    const { chrome, data } = fixture();
    data[key].moodle.providerMode = 'syncshare';
    const calls = [];
    const stop = registerLmsV3WorkerPort({ chrome, fetch: async (url, init) => {
        calls.push(new URL(url).pathname.split('/').pop());
        return result((JSON.parse(init.body || '{}').items || []).map(({ ref }) => ({ ref, status: 'accepted' })));
    } });
    const { send } = connect(chrome);
    assert.equal((await send([], 'query')).ok, false);
    for (const op of ['rules', 'unknown_tasks', 'quarantine', 'apply_events'])
        assert.equal((await send([], op)).ok, true);
    for (const item of [{ stage: 'review' }, { selectionOrigin: 'independent_submitted' }])
        assert.equal((await send([{ ref: 'a', ...item }])).ok, true);
    assert.deepEqual(calls, ['rules', 'unknown-tasks', 'quarantine', 'apply-events', 'attempts', 'attempts']);
    stop();
});

test('disconnect removes private caches and outbox while retaining unrelated settings', async () => {
    const { chrome, data } = fixture();
    const keys = ['moodush.v3.sent_fingerprints', 'moodush.v3.moodle.drafts', 'moodushLmsRulesV1',
        'moodushAnnouncementsCache', 'openeduRulesCache', outbox, 'paramExtClientId'];
    for (const k of keys) data[k] = 'private';
    const facade = require('../js/core/settings_facade');
    const reply = await facade.disconnect({ storage: chrome.storage.local });
    assert.equal(reply.ok, true);
    for (const k of keys) assert.equal(data[k], undefined);
    assert.equal(data[key].backend.openedu.apiToken, '');
    assert.equal(data.moodushConsentV1.accepted, true);
});

test('offline outbox preserves 50 batches, deduplicates at capacity and releases expired slots', async t => {
    const { chrome, data } = fixture();
    let calls = 0;
    t.after(registerLmsV3WorkerPort({ chrome, fetch: async () => { calls++; throw Error('offline'); } }));
    const { send } = connect(chrome);
    const start = Date.now();
    for (let i = 0; i < 50; i++) assert.equal((await send([{ ref: String(i) }])).status, 202);
    const first = data[outbox][0];
    assert.ok(first.expiresAt >= start + 86400000 && first.expiresAt <= Date.now() + 86400000);
    assert.equal((await send([{ ref: '0' }])).status, 202);
    assert.equal((await send([{ ref: 'new' }])).status, 503);
    assert.equal(calls, 50);
    assert.equal(data[outbox].length, 50);
    assert.deepEqual(data[outbox][0], first);
    data[outbox][0].expiresAt = Date.now() - 1;
    assert.equal((await send([{ ref: 'new' }])).status, 202);
    assert.equal(data[outbox].length, 50);
    assert.equal(data[outbox][0].payload.items[0].ref, '1');
    assert.equal(data[outbox].at(-1).payload.items[0].ref, 'new');
});

test('outbox restart prunes expired batches and safely rejects malformed backend URLs', async () => {
    const { chrome, data } = fixture();
    const stop = registerLmsV3WorkerPort({ chrome, fetch: async () => result([], 503) });
    await connect(chrome).send([{ ref: 'old' }]);
    stop();
    const job = data[outbox][0];
    job.expiresAt = Date.now() - 1;
    const legacy = { ...job, id: 'legacy', after: 0 };
    delete legacy.expiresAt;
    data[outbox].push(legacy);
    data[key].backend.openedu.apiBaseUrl = 'broken URL';
    let calls = 0;
    const restart = registerLmsV3WorkerPort({ chrome, fetch: async () => { calls++; return result([]); } });
    await tick();
    restart();
    assert.equal(calls, 0);
    assert.equal(data[outbox], undefined);
});
