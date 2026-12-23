'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');
const news = require('../js/core/announcements');
const banner = require('../js/ui/announcement_banner');
const { createMoodushStickUI } = require('../js/ui/moodush_stick_ui');
const tick = () => new Promise(resolve => setImmediate(resolve));
const base = 'https://local.test/api';
const item = { id: 1, title: 'Новое в Moodle', updatedAt: '2026-12-22', ctaLabel: 'Подробнее',
    ctaUrl: 'https://example.org/news', body: 'Теперь видно, сколько участников выбрали каждый вариант.' };
const media = '/api/v3/announcements/media/0123456789abcdef';
function profile(announcements = []) {
    const listeners = new Set(), tabs = [], messages = [];
    const data = { moodushConsentV1: { accepted: true },
        paramExtPlatformSettingsV2: { backend: { openedu: { apiBaseUrl: base } } },
        [news.CACHE]: { apiBaseUrl: base, announcements } };
    const local = { get: async () => structuredClone(data), set: async patch => {
        Object.assign(data, patch);
        listeners.forEach(fn => fn(patch, 'local'));
    } };
    const chrome = { runtime: { getManifest: () => require('../manifest.json'), sendMessage: m => messages.push(m) && Promise.resolve() },
        tabs: { create: options => tabs.push(options) }, storage: { local,
            onChanged: { addListener: fn => listeners.add(fn), removeListener: fn => listeners.delete(fn) } } };
    return { data, chrome, tabs, messages, local };
}

test('public announcements respect consent, version, ETag, both TTLs, API changes and offline failures', async () => {
    const { data, chrome } = profile();
    const calls = [];
    let now = 1000, reply = () => Response.json({ announcements: [item] }, { headers: { ETag: '"v1"' } });
    const refresh = news.createRefresh(chrome, async (...args) => { calls.push(args); return reply(); }, () => now);
    data.moodushConsentV1.accepted = false;
    await refresh(true);
    assert.equal(calls.length, 0);
    data.moodushConsentV1.accepted = true;
    await Promise.all([refresh(), refresh(true)]);
    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], base + '/v3/announcements?version=' + require('../manifest.json').version);
    assert.equal(calls[0][1].credentials, 'omit');
    assert.deepEqual(calls[0][1].headers, {});
    reply = () => new Response(null, { status: 304 });
    now += 119999;
    await refresh(true);
    now += 2;
    await refresh();
    assert.equal(calls.length, 1);
    await refresh(true);
    assert.equal(calls[1][1].headers['If-None-Match'], '"v1"');
    assert.equal(data[news.CACHE].fetchedAt, now);
    now += 599999;
    await refresh();
    assert.equal(calls.length, 2);
    now++;
    const cache = data[news.CACHE];
    for (reply of [() => new Response('', { status: 404 }), () => new Response('', { status: 503 }),
        () => new Response('bad json'), () => Response.json({ announcements: [{}] }), () => { throw Error('offline'); }]) {
        await refresh();
        assert.equal(data[news.CACHE], cache);
    }
    assert.equal(calls.length, 7);
    now = cache.fetchedAt;
    data.paramExtPlatformSettingsV2.backend.openedu.apiBaseUrl = 'https://other.test/api';
    assert.deepEqual(news.visible(data), []);
    await refresh(true);
    assert.equal(calls.length, 8);
    assert.deepEqual(calls.at(-1)[1].headers, {});
});

test('popup uses literal text, validated media and CTA, paginates, respects locks and reopens edits', async () => {
    const unsafe = '<img src=x onerror=alert(1)>';
    const { chrome, data, local, tabs } = profile([{ ...item, title: unsafe, body: unsafe + '\ntext' },
        { ...item, id: 2, dismissible: false, severity: 'critical' }]);
    for (const url of ['javascript:alert(1)', 'data:text/html,test', 'https://evil.test/image', media + '/../file']) {
        const [row] = news.visible({ ...data, [news.CACHE]: { apiBaseUrl: base, announcements: [
            { ...item, imagePath: url, ctaUrl: url.startsWith('https:') ? 'data:x' : url }] } });
        assert.equal(row.ctaUrl, '');
        assert.equal(row.resolvedImageUrl, '');
    }
    const host = new JSDOM().window.document.body;
    const detail = host.ownerDocument.createElement('article');
    let opens = 0;
    const stop = banner.mount(host, chrome, news, { detail, open: () => opens++, back() {} });
    await tick();
    assert.equal(host.querySelector('img'), null);
    assert.equal(host.querySelector('h2').textContent, unsafe);
    assert.equal(host.querySelector('p').textContent, unsafe + '\ntext');
    assert.equal(host.querySelector('span').textContent, '1/2');
    assert.equal(host.querySelector('.news-link'), null);
    assert.equal(detail.querySelector('img'), null);
    assert.equal(detail.querySelector('h2').textContent, unsafe);
    assert.equal(detail.querySelector('p').textContent, unsafe + '\ntext');
    detail.querySelector('.news-link').click();
    assert.deepEqual(tabs, [{ url: item.ctaUrl }]);
    const button = text => [...host.querySelectorAll('button')].find(el => el.textContent === text);
    button('›').click();
    assert.equal(host.dataset.severity, 'critical');
    assert.equal(button('×'), undefined);
    assert.equal(detail.querySelector('.news-hide'), null);
    assert.equal(detail.querySelector('.news-badge').textContent, 'Срочно');
    button('‹').click();
    data[news.DISMISSED] = Array.from({ length: 50 }, (_, i) => i + ':old');
    button('×').click();
    await tick();
    assert.equal(opens, 0);
    host.querySelector('.news-open').click();
    assert.equal(opens, 1);
    assert.equal(data[news.DISMISSED].length, 50);
    assert.equal(data[news.DISMISSED].at(-1), '1:2026-12-22');
    assert.equal(host.querySelector('span'), null);
    data[news.CACHE].announcements[0].updatedAt = 'edited';
    await local.set({ [news.CACHE]: data[news.CACHE] });
    await tick();
    assert.equal(host.querySelector('span').textContent, '2/2');
    button('‹').click();
    assert.equal(host.querySelector('h2').textContent, unsafe);
    stop();
    assert.ok(host.hidden);
});

test('StickUI only observes local cache in open sidebar and shares dismissals', async t => {
    const { chrome, data, local, messages } = profile([item]);
    const w = new JSDOM('', { runScripts: 'outside-only', url: 'https://campus.test' }).window;
    w.chrome = chrome;
    w.eval(fs.readFileSync('js/core/announcements.js', 'utf8'));
    const ui = createMoodushStickUI({ document: w.document, displayMode: 'sidebar', initialOpen: false });
    t.after(() => { ui.destroy(); w.close(); });
    const rows = () => ui.getShadowRoot().querySelectorAll('.ms-news');
    ui.openPanel();
    await tick();
    assert.equal(rows().length, 0);
    ui.closePanel();
    await local.set({ [news.CACHE]: { apiBaseUrl: base, announcements: [item, { ...item, id: 2, showInStick: true }] } });
    await tick();
    assert.equal(rows().length, 0);
    ui.openPanel();
    await tick();
    assert.equal(rows().length, 1);
    ui.setHidden(true);
    assert.equal(rows().length, 0);
    ui.setHidden(false);
    ui.openPanel();
    await tick();
    rows()[0].querySelector('button').click();
    await tick();
    assert.equal(rows().length, 0);
    assert.deepEqual(news.visible(data).map(row => row.id), [1]);
    assert.deepEqual(messages, []);
});

async function launchPopup(t) {
    const { chromium } = require('playwright');
    const root = process.cwd();
    const context = await chromium.launchPersistentContext('', {
        executablePath: process.env.MOODUSH_CHROMIUM, headless: true, viewport: { width: 380, height: 600 },
        args: ['--disable-extensions-except=' + root, '--load-extension=' + root, '--no-proxy-server',
            '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
    });
    t.after(() => context.close());
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
    const page = await context.newPage();
    const png = Buffer.from(await page.evaluate(() => {
        const canvas = document.createElement('canvas');
        canvas.width = 660;
        canvas.height = 200;
        const ctx = canvas.getContext('2d');
        const sky = ctx.createLinearGradient(0, 0, 0, 200);
        sky.addColorStop(0, '#9edede');
        sky.addColorStop(1, '#fff0bd');
        ctx.fillStyle = sky;
        ctx.fillRect(0, 0, 660, 200);
        ctx.fillStyle = '#fff4cb';
        ctx.beginPath();
        ctx.arc(466, 77, 43, 0, 2 * Math.PI);
        ctx.fill();
        for (const [i, color] of ['#75b8b5', '#328885', '#145e62', '#103f4a'].entries()) {
            ctx.fillStyle = color;
            ctx.beginPath();
            ctx.moveTo(0, 200);
            for (let x = 0; x <= 660; x++)
                ctx.lineTo(x, 101 + i * 27 + 28 * Math.sin(x / 82 + i) + 10 * Math.cos(x / 36 - i));
            ctx.lineTo(660, 200);
            ctx.fill();
        }
        return canvas.toDataURL().split(',')[1];
    }), 'base64');
    return { worker, page, context, png };
}

test('Chromium MV3 renders a local PNG, CTA and pager on login and main in both themes', {
    skip: !process.env.MOODUSH_CHROMIUM, timeout: 60000,
}, async t => {
    const { worker, page, context, png } = await launchPopup(t);
    await page.addInitScript(() => {
        const revoke = URL.revokeObjectURL.bind(URL);
        window.revokedUrls = [];
        URL.revokeObjectURL = url => { window.revokedUrls.push(url); revoke(url); };
    });
    const body = item.body + '\n\nОткройте палочку на странице теста. Под проверенными ответами вы увидите, как распределились голоса участников.' +
        '\n\nПопулярный вариант можно выбрать вручную. Зелёная отметка появится только после проверки ответа.';
    const calls = [];
    const server = require('node:http').createServer((req, res) => {
        if (req.url === media) return res.writeHead(200, { 'Content-Type': 'image/png' }).end(png);
        if (!req.url.startsWith('/api/v3/announcements?')) return res.writeHead(200).end('{}');
        calls.push(req);
        res.writeHead(200, { 'Content-Type': 'application/json', ETag: '"news"' }).end(JSON.stringify({
            announcements: [{ ...item, body, imagePath: media, ctaUrl: apiBaseUrl + '/news' }, { ...item, id: 2, title: 'Длинное название '.repeat(6).trim(), body: 'Строка текста.\n'.repeat(38).trim(), dismissible: false, severity: 'warning' }],
        }));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());
    const apiBaseUrl = 'http://127.0.0.1:' + server.address().port + '/api';
    const url = new URL('/html/popup/popup_new.html', worker.url()).href;
    async function checkLayout(expectedScrollers = []) {
        const layout = await page.evaluate(() => {
            const root = document.documentElement;
            const scrollers = [];
            for (const el of document.body.querySelectorAll('*')) {
                const { overflowX, overflowY } = getComputedStyle(el);
                if (el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(overflowX))
                    scrollers.push(el.id + ':x');
                if (el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(overflowY))
                    scrollers.push(el.id + ':y');
            }
            return { width: Math.max(root.scrollWidth, document.body.scrollWidth),
                height: Math.max(root.scrollHeight, document.body.scrollHeight), scrollers };
        });
        assert.ok(layout.width <= 380 && layout.height <= 600, JSON.stringify(layout));
        assert.deepEqual(layout.scrollers, expectedScrollers);
    }
    for (const theme of ['light', 'dark']) {
        await page.goto('about:blank');
        await worker.evaluate(async ({ theme, apiBaseUrl }) => chrome.storage.local.set({
            moodushConsentV1: { accepted: false }, paramExtPlatformSettingsV2: {
                ui: { theme }, backend: { openedu: { apiBaseUrl } },
            },
        }), { theme, apiBaseUrl });
        await page.goto(url);
        await page.locator('#acceptConsentBtn').waitFor();
        await checkLayout();
    }
    for (const theme of ['', 'light', 'dark']) {
        await page.goto('about:blank');
        await worker.evaluate(async ({ theme, apiBaseUrl }) => chrome.storage.local.set({
            moodushConsentV1: { accepted: true }, paramExtPlatformSettingsV2: {
                ui: { theme: theme || 'light' }, onboarding: { completed: true, privacyAccepted: true },
                moodle: { providerMode: 'moodush', mode: 'wand' },
                backend: { openedu: { apiToken: theme ? 'fixture' : '', apiBaseUrl } },
            },
        }), { theme, apiBaseUrl });
        await page.goto(url);
        await page.waitForFunction(() => document.querySelector('#newsBanner img')?.naturalWidth === 660, null, { timeout: 8000 });
        const host = page.locator('#newsBanner');
        assert.equal(await host.locator('header span').textContent(), '1/2');
        const detail = page.locator('#newsDetail');
        const origin = page.locator(theme ? '#appScreen' : '#setupScreen');
        assert.equal(await host.locator('.news-link').count(), 0);
        assert.equal(await host.locator('h2').textContent(), item.title);
        assert.equal(await host.locator('p').textContent(), item.body);
        assert.ok(await host.evaluate(el => {
            const img = el.querySelector('img');
            return el.offsetHeight <= 104 && el.offsetHeight === img.offsetHeight && el.offsetWidth === img.offsetWidth &&
                getComputedStyle(img).objectFit === 'cover' && getComputedStyle(img).position === 'absolute' &&
                getComputedStyle(el, '::before').backgroundImage.includes('linear-gradient') &&
                el.querySelector('p').offsetHeight <= 32;
        }));
        assert.equal(await page.locator('#moodleGearBtn').isVisible(), !!theme);
        if (theme && process.env.MOODUSH_SCREENSHOTS)
            await page.screenshot({ path: process.env.MOODUSH_SCREENSHOTS + '/' + theme + '-popup-banner.png' });
        await checkLayout();
        if (theme) {
            await page.evaluate(() => {
                document.querySelector('#currentSiteTitle').textContent = ('w'.repeat(62) + '.').repeat(4) + 'z';
                document.querySelector('#openBadgeMoodle').classList.remove('hidden');
                document.querySelector('#updateNoticeTitle').textContent = 'Доступна новая версия 3.5.4';
                document.querySelector('#updateNoticeBanner').classList.remove('hidden');
            });
            await checkLayout();
        }
        if (!theme) await page.locator('#backendApiToken').fill('unsaved');
        if (!theme) await host.locator('.news-open').press('Enter');
        else await host.click();
        await detail.waitFor();
        await checkLayout();
        assert.equal(await origin.isVisible(), false);
        assert.equal(await detail.locator('h2').textContent(), item.title);
        assert.equal(await detail.locator('p').textContent(), body);
        assert.equal(await detail.locator('.news-link').textContent(), item.ctaLabel);
        assert.ok(await detail.locator('img').evaluate(img => img.naturalWidth === 660 && img.height <= 180));
        if (theme && process.env.MOODUSH_SCREENSHOTS)
            await page.screenshot({ path: process.env.MOODUSH_SCREENSHOTS + '/' + theme + '-popup-banner-full.png' });
        await page.locator('#newsBackBtn').click();
        await origin.waitFor();
        if (!theme) assert.equal(await page.locator('#backendApiToken').inputValue(), 'unsaved');
        const imageUrl = await host.locator('img').getAttribute('src');
        await host.getByLabel('Следующая новость').click();
        assert.equal(await host.locator('header span').textContent(), '2/2');
        assert.equal(await host.getByLabel('Скрыть новость').count(), 0);
        assert.equal(await host.locator('img').count(), 0);
        assert.ok(await page.evaluate(url => window.revokedUrls.includes(url), imageUrl));
        assert.equal(await detail.isVisible(), false);
        await host.locator('.news-open').press('Space');
        assert.equal(await detail.locator('.news-badge').textContent(), 'Важно');
        await checkLayout(['newsDetail:y']);
        await page.locator('#newsBackBtn').click();
        await host.getByLabel('Предыдущая новость').click();
        assert.equal(await detail.isVisible(), false);
        if (theme === 'dark') {
            await host.click();
            const [tab] = await Promise.all([context.waitForEvent('page'), detail.locator('.news-link').click()]);
            await tab.waitForURL(apiBaseUrl + '/news');
            await tab.close();
            await detail.getByText('Скрыть это объявление').click();
            await origin.waitFor();
            assert.equal(await host.locator('header span').count(), 0);
            assert.equal(await host.getByLabel('Скрыть новость').count(), 0);
        }
    }
    await page.locator('#moodleGearBtn').click();
    for (const mode of ['autoInsert', 'autoSolve']) {
        await page.selectOption('#moodleMode', mode);
        await page.locator('#minVotes').waitFor();
        await checkLayout();
    }
    await page.selectOption('#moodleProviderMode', 'auto');
    await checkLayout();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].headers.authorization, undefined);
});

test('FastAPI + PG16 uploaded announcement reaches the real 3.5.4 MV3 popup and revalidates with 304', {
    skip: !process.env.MOODUSH_CHROMIUM || !process.env.MOODUSH_PYTHON || !process.env.LMS_TEST_DSN,
    timeout: 60000,
}, async t => {
    const { worker, page, png } = await launchPopup(t);
    const server = require('node:child_process').spawn(process.env.MOODUSH_PYTHON,
        ['tests/fixtures/announcement_server.py'], {
            env: { ...process.env, PYTHONPATH: 'python', PYTHONDONTWRITEBYTECODE: '1' },
            stdio: ['pipe', 'pipe', 'inherit'],
        });
    const done = require('node:events').once(server, 'close');
    t.after(async () => {
        server.stdin.end();
        assert.equal((await done)[0], 0);
    });
    server.stdin.write(png.toString('base64') + '\n');
    const lines = require('node:readline').createInterface({ input: server.stdout });
    let apiBaseUrl;
    for await (const line of lines) {
        if (line.startsWith('http://127.0.0.1:')) {
            apiBaseUrl = line;
            break;
        }
    }
    assert.ok(apiBaseUrl);
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));
    page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
    assert.equal(await worker.evaluate(() => chrome.runtime.id), 'lngijbnmdkejbgnkakeiapeppbpaapib');
    await worker.evaluate(async apiBaseUrl => chrome.storage.local.set({
        moodushConsentV1: { accepted: true },
        paramExtPlatformSettingsV2: { backend: { openedu: { apiBaseUrl } } },
    }), apiBaseUrl);
    const url = new URL('/html/popup/popup_new.html', worker.url()).href;
    await page.goto(url);
    await page.waitForFunction(() => document.querySelector('#newsBanner img')?.naturalWidth === 660);
    const host = page.locator('#newsBanner');
    assert.equal((await host.boundingBox()).height, 80);
    assert.equal(await host.locator('h2').textContent(), 'Новости Moodle');
    const cache = await worker.evaluate(async key => (await chrome.storage.local.get(key))[key], news.CACHE);
    assert.ok(cache.etag);
    const mediaResponse = await fetch(cache.announcements[0].resolvedImageUrl);
    assert.equal(mediaResponse.headers.get('content-type'), 'image/png');
    assert.deepEqual(Buffer.from(await mediaResponse.arrayBuffer()), png);
    await host.click();
    await page.locator('#newsDetail').waitFor();
    assert.equal(await page.locator('#newsScreen .sub-title').textContent(), 'Новость');
    assert.equal(await page.locator('#newsDetail img').evaluate(img => img.naturalWidth), 660);
    await page.goto('about:blank');
    const revalidated = await worker.evaluate(async key => {
        const previous = (await chrome.storage.local.get(key))[key];
        const now = previous.fetchedAt + 121000;
        const trace = {};
        const refresh = MoodushAnnouncements.createRefresh(chrome, async (url, opts) => {
            trace.url = url;
            trace.etag = opts.headers['If-None-Match'];
            const response = await fetch(url, opts);
            trace.status = response.status;
            return response;
        }, () => now);
        await refresh(true);
        return { ...trace, cached: (await chrome.storage.local.get(key))[key] };
    }, news.CACHE);
    assert.equal(revalidated.url, apiBaseUrl + '/v3/announcements?version=3.5.4');
    assert.equal(revalidated.etag, cache.etag);
    assert.equal(revalidated.status, 304);
    assert.deepEqual(revalidated.cached, { ...cache, fetchedAt: cache.fetchedAt + 121000 });
    assert.deepEqual(errors, []);
});
