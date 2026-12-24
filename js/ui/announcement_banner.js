(function (root) {
    'use strict';
    function mount(host, chrome, news, { detail, open, back, fetcher = root.fetch.bind(root) }) {
        const doc = host.ownerDocument;
        let items = [], index = 0, imageRequest, objectUrl;
        function clear() {
            imageRequest?.abort();
            if (objectUrl) URL.revokeObjectURL(objectUrl);
            objectUrl = null;
            host.replaceChildren();
            detail.replaceChildren();
            host.hidden = true;
        }
        function element(parent, tag, text = '') {
            const node = doc.createElement(tag);
            node.textContent = text;
            parent.append(node);
            return node;
        }
        function button(parent, text, label, action) {
            const btn = element(parent, 'button', text);
            btn.type = 'button';
            btn.setAttribute('aria-label', label);
            btn.addEventListener('click', event => {
                event.stopPropagation();
                action();
            });
            return btn;
        }
        async function preview(url) {
            const controller = imageRequest = new AbortController();
            const timer = setTimeout(() => controller.abort(), 8000);
            try {
                const res = await fetcher(url, { credentials: 'omit', redirect: 'error',
                    referrerPolicy: 'no-referrer', signal: controller.signal });
                if (!res.ok) return;
                const blob = await res.blob();
                if (controller.signal.aborted || !/^image\/(png|jpeg|webp|gif)$/.test(blob.type) ||
                    !blob.size || blob.size > 1572864) return;
                objectUrl = URL.createObjectURL(blob);
                for (const parent of [host, detail]) {
                    const img = doc.createElement('img');
                    img.alt = '';
                    img.onerror = () => img.remove();
                    img.src = objectUrl;
                    parent.prepend(img);
                }
            } catch { /* Keep the text and actions available. */ }
            finally { clearTimeout(timer); }
        }
        function render() {
            clear();
            if (!items.length) return;
            index = Math.min(index, items.length - 1);
            const item = items[index];
            host.hidden = false;
            host.dataset.severity = item.severity;
            button(host, '', item.title, open).className = 'news-open';
            const head = element(host, 'header');
            element(head, 'h2', item.title);
            if (items.length > 1) {
                const move = delta => {
                    index = (index + delta + items.length) % items.length;
                    render();
                };
                button(head, '‹', 'Предыдущая новость', () => move(-1));
                element(head, 'span', (index + 1) + '/' + items.length);
                button(head, '›', 'Следующая новость', () => move(1));
            }
            if (item.dismissible) button(head, '×', 'Скрыть новость', () => news.dismiss(item, chrome.storage.local));
            if (item.body) element(host, 'p', item.body.split(/\n\s*\n/, 1)[0]);
            detail.dataset.severity = item.severity;
            if (item.severity !== 'info')
                element(detail, 'span', item.severity === 'critical' ? 'Срочно' : 'Важно').className = 'news-badge';
            element(detail, 'h2', item.title);
            if (item.body) element(detail, 'p', item.body);
            if (item.ctaUrl) button(detail, item.ctaLabel, item.ctaLabel,
                () => chrome.tabs.create({ url: item.ctaUrl })).className = 'btn btn-primary news-link';
            if (item.dismissible) {
                const label = 'Скрыть это объявление';
                button(detail, label, label, () => news.dismiss(item, chrome.storage.local)).className = 'news-hide';
            }
            if (item.resolvedImageUrl) void preview(item.resolvedImageUrl);
        }
        let ready;
        const initialRender = new Promise(resolve => { ready = resolve; });
        const unsubscribe = news.observe(list => {
            const current = items[index];
            const next = current ? list.findIndex(item => news.keyOf(item) === news.keyOf(current)) : -1;
            if (next >= 0) index = next;
            items = list;
            render();
            ready();
            if (current && next < 0) back();
        }, chrome);
        chrome.runtime.sendMessage({ type: news.REFRESH })?.catch(() => {});
        return Object.assign(() => { unsubscribe(); clear(); }, { initialRender });
    }
    if (typeof module !== 'undefined') module.exports = { mount };
    else root.MoodushAnnouncementBanner = { mount };
})(globalThis);
