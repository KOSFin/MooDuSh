(function (root) {
    'use strict';
    const runtime = typeof module !== 'undefined' ? require('../core/lms_runtime.js') : root.MoodushLmsRuntime;

    const rulesFor = node => runtime?.documents.get(node.ownerDocument || node);
    const extras = (node, name) => {
        const selector = rulesFor(node)?.extra(name);
        return selector ? all(node, selector) : [];
    };
    const failures = new WeakMap();
    const PROFILE = 'moodle-v2';
    const PARSER_VERSION = '2.1.0';
    const TELEMETRY_PARSER_VERSION = 'moodle-parser-v2.1.0';
    const all = (node, selector) => Array.from(node.querySelectorAll(selector));
    const normalize = (s) => s.replace(/\u00a0/g, ' ').normalize('NFC');
    const clean = (s) => normalize(s).replace(/\s+/gu, ' ').trim();
    const compare = (a, b) => {
        const x = Array.from(a),
            y = Array.from(b);
        for (let i = 0; i < Math.min(x.length, y.length); i++) {
            const d = x[i].codePointAt(0) - y[i].codePointAt(0);
            if (d) return d;
        }
        return x.length - y.length;
    };
    function canonical(value) {
        if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
        if (value && typeof value === 'object')
            return (
                '{' +
                Object.keys(value)
                    .sort(compare)
                    .map((k) => canonical(k) + ':' + canonical(value[k]))
                    .join(',') +
                '}'
            );
        return JSON.stringify(typeof value === 'string' ? normalize(value) : value);
    }
    const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    // FIPS 180-4, used on HTTP installations without SubtleCrypto.
    function sha256(bytes) {
        const h = new Uint32Array([
            0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
        ]);
        const k = [
            0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
            0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
            0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
            0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
            0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
            0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
            0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
            0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
        ];
        const data = new DataView(new ArrayBuffer(Math.ceil((bytes.length + 9) / 64) * 64));
        new Uint8Array(data.buffer).set(bytes);
        data.setUint8(bytes.length, 128);
        data.setBigUint64(data.byteLength - 8, BigInt(bytes.length) * 8n);
        const rot = (x, n) => (x >>> n) | (x << (32 - n)),
            w = new Uint32Array(64);
        for (let offset = 0; offset < data.byteLength; offset += 64) {
            for (let i = 0; i < 16; i++) w[i] = data.getUint32(offset + 4 * i);
            for (let i = 16; i < 64; i++) {
                const x = w[i - 15],
                    y = w[i - 2];
                w[i] =
                    w[i - 16] +
                    (rot(x, 7) ^ rot(x, 18) ^ (x >>> 3)) +
                    w[i - 7] +
                    (rot(y, 17) ^ rot(y, 19) ^ (y >>> 10));
            }
            let [a, b, c, d, e, f, g, j] = h;
            for (let i = 0; i < 64; i++) {
                const t = j + (rot(e, 6) ^ rot(e, 11) ^ rot(e, 25)) + ((e & f) ^ (~e & g)) + k[i] + w[i];
                const u = (rot(a, 2) ^ rot(a, 13) ^ rot(a, 22)) + ((a & b) ^ (a & c) ^ (b & c));
                j = g;
                g = f;
                f = e;
                e = d + t;
                d = c;
                c = b;
                b = a;
                a = t + u;
            }
            [a, b, c, d, e, f, g, j].forEach((v, i) => (h[i] += v));
        }
        return Array.from(h, (n) => n.toString(16).padStart(8, '0')).join('');
    }
    async function digest(value) {
        const bytes = new TextEncoder().encode(canonical(value));
        return root.crypto?.subtle
            ? hex(new Uint8Array(await root.crypto.subtle.digest('SHA-256', bytes)))
            : sha256(bytes);
    }
    const skip = new Set(['description', 'essay', 'coderunner']);
    const choices = ['multichoice', 'multichoiceset', 'oumultiresponse', 'truefalse', 'calculatedmulti'];
    const numericTypes = ['numerical', 'calculated', 'calculatedsimple'];
    const supported = [
        ...choices,
        'shortanswer',
        ...numericTypes,
        'match',
        'randomsamatch',
        'ddmatch',
        'wordselect',
        'ddimageortext',
        'stack',
        'gapselect',
        'ddwtos',
        'ordering',
        'multianswer',
    ];
    const manualOnly = ['ddmatch', 'ddimageortext'];
    function isInsideStick(node) {
        const selector = node.ownerDocument.defaultView?.MoodushStickUI?.HOST_SELECTOR;
        return selector && node.closest(selector);
    }
    const nodes = (doc) =>
        all(doc, '.que').filter(
            (n) => !isInsideStick(n) && !n.parentElement?.closest('.que') && n.querySelector('.formulation'),
        );
    function typeOf(n) {
        const tokens = [...n.classList];
        return (
            tokens.find((t) => skip.has(t)) ||
            tokens.find((t) => supported.includes(t)) ||
            tokens.find(
                (t) =>
                    /^[a-z][a-z0-9_-]{0,63}$/.test(t) &&
                    !/^(que|deferredfeedback|interactive|adaptive|correct|incorrect|partiallycorrect|notyetanswered|complete|invalid|answersaved|notanswered|gradedright|gradedwrong)$/.test(
                        t,
                    ),
            ) ||
            'unknown'
        );
    }
    function context(url) {
        const u = new URL(url);
        const m = u.pathname.match(/^(.*?)\/mod\/quiz\/(attempt|review)\.php$/);
        const ids = u.searchParams.getAll('attempt');
        if (
            u.username ||
            u.password ||
            !/^https?:$/.test(u.protocol) ||
            !m ||
            ids.length !== 1 ||
            !/^\d{1,20}$/.test(ids[0]) ||
            ['preview', 'userid', 'user', 'studentid', 'report', 'showallusers'].some((k) =>
                u.searchParams.getAll(k).some((v) => v !== '0'),
            )
        )
            return null;
        return { origin: u.origin, prefix: m[1], stage: m[2], id: ids[0] };
    }
    const SUMMARY_OWNER_ROW_RE =
        /^(?:started\s+by|attempted\s+by|completed\s+by|user|student|participant|пользователь|студент|ученик|участник|слушатель|обучающийся|тестируемый|выполнил|автор)(?:$|[\s:–—-])/iu;
    const ACCOUNT = '.usermenu,#user-menu-toggle,.logininfo,[data-region="usermenu"]';
    const NAV_ACCOUNT = 'nav.navbar img.userpicture,nav.navbar .usertext,nav.navbar .userfullname,nav.navbar .userfirstname';
    const OUTSIDE_ACCOUNT = '.quizreviewsummary,.quizattemptsummary,.que,.otherattempts';
    const normalizedName = (value, picture = false) => {
        const name = clean(value || '').toLowerCase();
        return picture ? name.replace(/^(?:picture of|изображение|фото) /u, '') : name;
    };
    function avatar(img, ctx) {
        let url;
        try { url = new URL(img.getAttribute('src'), img.ownerDocument.URL); } catch { return {}; }
        if (url.origin !== ctx.origin || !url.pathname.startsWith(ctx.prefix + '/')) return {};
        const path = url.pathname.slice(ctx.prefix.length);
        if (!/^\/(?:pluginfile|theme\/image)\.php(?:\/|$)/.test(path)) return {};
        // pluginfile path numbers are context IDs. Theme revisions are shared by all users.
        const file = path === '/pluginfile.php' ? url.searchParams.get('file') :
            path.startsWith('/pluginfile.php/') ? path.slice('/pluginfile.php'.length) : '';
        const icon = file?.match(/^\/(\d+)\/user\/icon\//)?.[1];
        return { icon, ids: url.searchParams.getAll('userid') };
    }
    function account(doc, ctx) {
        const ids = new Set(), icons = new Set(), names = new Set();
        const menus = new Set([...all(doc, ACCOUNT + ',' + NAV_ACCOUNT), ...extras(doc, 'UserId')]);
        if (doc.body?.dataset.userid) ids.add(doc.body.dataset.userid.trim());
        for (const menu of menus) {
            if (menu.closest(OUTSIDE_ACCOUNT) || (menu.matches(NAV_ACCOUNT) &&
                menu.parentElement.closest(ACCOUNT))) continue;
            for (const el of [menu, ...all(menu, '[data-userid],a[href],img[src]')]) {
                if (el.closest(OUTSIDE_ACCOUNT)) continue;
                if (el.dataset.userid) ids.add(el.dataset.userid.trim());
                if (el.matches('img[src]')) {
                    const { icon, ids: values } = avatar(el, ctx);
                    if (icon) icons.add(icon);
                    for (const id of values || []) ids.add(id);
                }
                if (!el.matches('a[href]')) continue;
                let link;
                try { link = new URL(el.getAttribute('href'), doc.URL); } catch { continue; }
                if (link.origin !== ctx.origin || !['/user/profile.php', '/user/view.php']
                    .some(path => link.pathname === ctx.prefix + path)) continue;
                for (const id of link.searchParams.getAll('id')) ids.add(id);
            }
            // Runtime selectors may identify an account ID, never a display name outside the menu.
            if (!menu.matches(ACCOUNT) && !menu.matches(NAV_ACCOUNT)) continue;
            const label = '.userfullname,.fullname,.usertext';
            const full = menu.matches(label) ? menu : menu.querySelector(label);
            const picture = menu.matches('img.userpicture') ? menu : menu.querySelector('img.userpicture[alt]');
            const first = menu.matches('.userfirstname') ? menu : menu.querySelector('.userfirstname');
            const name = normalizedName(full?.textContent) || normalizedName(picture?.alt, true) ||
                normalizedName(first?.textContent) ||
                (!menu.matches('.logininfo') && !menu.querySelector('a,button,.dropdown-menu,.userinitials') ?
                    normalizedName(menu.textContent) : '');
            if (name) names.add(name);
        }
        const uid = ids.size === 1 && /^\d{1,20}$/.test([...ids][0]) ? [...ids][0] : null;
        return { uid, name: names.size === 1 ? [...names][0] : null, icon: icons.size === 1 ? [...icons][0] : null,
            ambiguous: ids.size > 0 && !uid };
    }
    const extractOwnUserId = (doc, ctx) => account(doc, ctx).uid;
    function foreignReason(doc, ctx, own = account(doc, ctx)) {
        if (doc.querySelector('.otherattempts,.quizreviewsummary a[href*="report.php"],.quizattemptsummary a[href*="report.php"]') ||
            all(doc, 'a[href*="/mod/quiz/report.php"]').some(a => !a.closest('.que'))) return 'report';
        if (doc.querySelector('body.preview,.quiz-preview,.mod_quiz-preview,body.path-mod-quiz-report,.quizpreview,.quizattemptpreview,.mod-quiz-preview,[data-preview="1"],[data-own-attempt="false"],.otherattempt,.otheruser,form[action*="startattempt.php"] [name="forcenew"]'))
            return 'preview_or_other';
        for (const summary of all(doc, '.quizreviewsummary,.quizattemptsummary')) {
            const ids = new Set(), names = new Set(), icons = new Set();
            const addName = value => { if (normalizedName(value)) names.add(normalizedName(value)); };
            for (const el of [summary, ...all(summary, '[data-userid]')])
                if (el.hasAttribute('data-userid')) ids.add(el.dataset.userid.trim());
            for (const a of all(summary, 'a[href*="/user/"]')) {
                let link;
                try { link = new URL(a.getAttribute('href'), doc.URL); } catch { return 'invalid_link'; }
                const values = link.searchParams.getAll('id');
                if (link.origin !== ctx.origin || !['/user/profile.php','/user/view.php']
                    .some(path => link.pathname === ctx.prefix + path) || values.length > 1) return 'invalid_link';
                if (values.length) ids.add(values[0]);
                else if (!normalizedName(a.textContent)) return 'invalid_link';
                addName(a.textContent);
            }
            for (const img of all(summary, 'img.userpicture,img[src*="/user/icon/"]')) {
                const picture = avatar(img, ctx);
                if (picture.icon) icons.add(picture.icon);
                for (const id of picture.ids || []) ids.add(id);
                if (!img.closest('a')?.textContent.trim()) addName(normalizedName(img.alt, true));
            }
            for (const el of all(summary, '.fullname,.username,.usertext')) addName(el.textContent);
            for (const row of all(summary, 'tr')) {
                const header = row.querySelector('th,td.c0') || row.cells[0];
                if (header && SUMMARY_OWNER_ROW_RE.test(clean(header.textContent)))
                    addName(header.nextElementSibling?.textContent);
            }
            if (ids.size > 1 || [...ids].some(id => !/^\d{1,20}$/.test(id) || (own.uid && id !== own.uid)))
                return 'user_id';
            if (icons.size > 1) return 'avatar';
            if (own.name && [...names].some(name => name !== own.name)) return 'owner_name';
            if (own.icon && [...icons].some(icon => icon !== own.icon)) return 'avatar';
            if ((ids.size || names.size || icons.size || summary.querySelector('.userinitials')) && (own.ambiguous ||
                !(ids.has(own.uid) || names.has(own.name) || icons.has(own.icon)))) return 'unverified_owner';
        }
        return '';
    }
    function matchPage(url, doc) {
        const ctx = context(url);
        return ctx && !foreignReason(doc, ctx) && nodes(doc).length ? ctx.stage : null;
    }
    function extractScope(url, doc, hints = []) {
        const u = new URL(url),
            ctx = context(u);
        if (!ctx || !matchPage(url, doc)) return null;
        const siteHost = u.hostname.replace(/\.$/, '') + (u.port ? ':' + u.port : '');
        if (
            siteHost.length > 260 ||
            u.port === '0' ||
            (!u.hostname.startsWith('[') &&
                u.hostname
                    .replace(/\.$/, '')
                    .split('.')
                    .some((s) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(s)))
        )
            return null;
        const { courseKeys, testKeys } = scopeKeys(u, doc, ctx, hints);
        const [courseKey] = courseKeys,
            [testKey] = testKeys;
        if (
            courseKeys.size !== 1 ||
            testKeys.size !== 1 ||
            !/^[a-zA-Z0-9._:/+-]*\|course:\d+$/.test(courseKey) ||
            !/^cm:\d+$/.test(testKey) ||
            courseKey.length > 160 ||
            testKey.length > 160
        )
            return null;
        return { platform: 'moodle', siteHost, courseKey, testKey };
    }
    function scopeKeys(u, doc, ctx, hints) {
        const courses = new Set(),
            tests = new Set(u.searchParams.getAll('cmid'));
        for (const cls of doc.body.classList) {
            if (/^course-\d+$/.test(cls)) courses.add(cls.slice(7));
            if (/^cmid-\d+$/.test(cls)) tests.add(cls.slice(5));
        }
        if (doc.body.dataset.courseid) courses.add(doc.body.dataset.courseid);
        if (!courses.size) for (const el of extras(doc, 'CourseId')) {
            if (!el.closest('.que') && /^\d+$/.test(el.dataset.courseid)) courses.add(el.dataset.courseid);
        }
        if (doc.body.dataset.cmid) tests.add(doc.body.dataset.cmid);
        const formIds = all(doc, 'form input[name="cmid"]:not([type=password])').filter((field) =>
            field.value.trim(),
        );
        const quizIds = formIds.filter((field) =>
            field.closest('form#responseform,form[action*="attempt.php"]'),
        );
        for (const field of quizIds.length ? quizIds : formIds) tests.add(field.value.trim());
        for (const a of all(
            doc,
            '.breadcrumb a[href],.breadcrumb-item a[href],#page-navbar a[href],nav[aria-label*="breadcrumb" i] a[href]',
        )) {
            let link;
            try {
                link = new URL(a.getAttribute('href'), u);
            } catch {
                continue;
            }
            if (link.origin !== ctx.origin) continue;
            for (const id of link.searchParams.getAll('id')) {
                if (link.pathname === ctx.prefix + '/course/view.php') courses.add(id);
                if (link.pathname === ctx.prefix + '/mod/quiz/view.php') tests.add(id);
            }
        }
        // Fallback for custom Moodle 4.x themes that place data-courseid on #page/drawers
        // or omit breadcrumbs on review.php (leaving only Finish Review -> /mod/quiz/view.php?id=...).
        if (!courses.size) {
            const extraCourses = new Set();
            for (const el of all(doc, '#page[data-courseid],[data-region][data-courseid],nav[data-courseid]')) {
                const cid = String(el.dataset.courseid || '').trim();
                if (/^\d+$/.test(cid)) extraCourses.add(cid);
            }
            for (const id of extraCourses) courses.add(id);
        }
        if (!tests.size) {
            const extraTests = new Set();
            for (const a of all(
                doc,
                '.submitbtns a[href*="/mod/quiz/view.php"],a.mod_quiz-next-nav[href*="/mod/quiz/view.php"],a.mod_quiz-prev-nav[href*="/mod/quiz/view.php"]',
            )) {
                let link;
                try {
                    link = new URL(a.getAttribute('href'), u);
                } catch {
                    continue;
                }
                if (link.origin !== ctx.origin || link.pathname !== ctx.prefix + '/mod/quiz/view.php') continue;
                for (const id of link.searchParams.getAll('id')) {
                    if (/^\d+$/.test(id)) extraTests.add(id);
                }
            }
            for (const id of extraTests) tests.add(id);
        }
        const courseKeys = new Set([...courses].map(id => ctx.prefix + '|course:' + id));
        const testKeys = new Set([...tests].map(id => 'cm:' + id));
        if (ctx.stage === 'review') {
            const local = hints.filter(x => x?.origin === ctx.origin && x.prefix === ctx.prefix &&
                x.time > Date.now() - 86400000 && (!x.siteHost || x.siteHost === u.host));
            for (const x of local.filter(x => x.id === ctx.id)) {
                courseKeys.add(x.courseKey?.startsWith(ctx.prefix + '|course:') ? x.courseKey : '');
                testKeys.add(x.testKey);
            }
            if (!courses.size && testKeys.size === 1) {
                for (const x of local) {
                    if (x.stage === 'attempt' && testKeys.has(x.testKey))
                        courseKeys.add(x.courseKey?.startsWith(ctx.prefix + '|course:') ? x.courseKey : '');
                }
            }
        }
        return { courseKeys, testKeys };
    }
    const MAX_SEGMENT_LEN = 4096;
    const MAX_STEM_TOTAL_LEN = 24576;
    const EMAIL_RE = /[\w.+-]+@[\w.-]+\.[a-z]{2,}/giu;
    const EMAIL_TEST_RE = /[\w.+-]+@[\w.-]+\.[a-z]{2,}/iu;
    // Unified secret detector for ALL channels (stem, options, validInput, rightanswer/feedback).
    // Allows only blank slot placeholder "Password: □" while rejecting password:/token:/api_key:/Bearer/SNILS.
    const SECRET_RE =
        /[\0]|(?:sesskey|moodlesession|csrftoken|user_?id|auth_?token|access_?token|api_?key|password|cookie|token|signature)\s*[:=](?!\s*□(?:\s|$))|(?:^|[\s:(])bearer\s+[A-Za-z0-9._~+/=-]{4,}/iu;
    const SNILS_RE =
        /(?:^|[^\d])\d{3}[-\s]\d{3}[-\s]\d{3}[-\s]?\d{2}(?!\d)|(?:^|[^\d])\d{9}[-\s]\d{2}(?!\d)|(?:^|[^a-zа-яё0-9])(?:снилс|snils)\s*[:=#-]?\s*\d{3}[-\s]?\d{3}[-\s]?\d{3}[-\s]?\d{2}(?!\d)/iu;
    const hasSecret = (s) => typeof s === 'string' && (SECRET_RE.test(s) || SNILS_RE.test(s));
    const valid = (s, maxLen = MAX_SEGMENT_LEN) =>
        typeof s === 'string' &&
        !!s.trim() &&
        s.length <= maxLen &&
        !hasSecret(s);
    // Strict PII/secret/email/token/password filtering for student-typed inputs and free feedback
    // without rejecting legitimate 3-word academic answers ("Лев Николаевич Толстой").
    const validInput = (s) =>
        typeof s === 'string' &&
        !!s.trim() &&
        s.length <= MAX_SEGMENT_LEN &&
        !hasSecret(s) &&
        !EMAIL_TEST_RE.test(s);
    function extractOwnEmails(doc) {
        const emails = new Set();
        if (!doc) return emails;
        // Strictly inspect logged-in account UI only (never #page-header or body).
        for (const el of all(doc, '.usermenu, .logininfo')) {
            if (el === doc.body || el === doc.documentElement || el.closest('.que') || el.querySelector('.que'))
                continue;
            const matches = String(el.textContent || '').match(EMAIL_RE);
            if (matches) for (const m of matches) emails.add(m.toLowerCase());
        }
        return emails;
    }
    function sanitizeStemEmails(text, doc) {
        const ownEmails = extractOwnEmails(doc);
        return text.replace(EMAIL_RE, (match) => {
            if (ownEmails.has(match.toLowerCase())) failParse('parse_pii_stem');
            return '[email]';
        });
    }
    function splitStemSegments(stem, maxLen = MAX_SEGMENT_LEN) {
        if (stem.length <= maxLen) return [stem];
        const parts = [];
        let rest = stem;
        while (rest.length > maxLen) {
            let cut = rest.lastIndexOf(' ', maxLen);
            if (cut < Math.floor(maxLen * 0.5)) cut = maxLen;
            parts.push(rest.slice(0, cut).trim());
            rest = rest.slice(cut).trim();
        }
        if (rest) parts.push(rest);
        return parts;
    }
    class ParseError extends Error {
        constructor(reason) {
            super(reason);
            this.reason = reason;
        }
    }
    function failParse(reason) {
        throw new ParseError(reason);
    }
    function ensure(ok, reason = 'parse_failed') {
        if (!ok) failParse(reason);
    }
    function textFailureReason(s, role = 'stem', maxLen = role === 'stem' ? MAX_STEM_TOTAL_LEN : MAX_SEGMENT_LEN) {
        const text = typeof s === 'string' ? s : '';
        if (!text.trim()) return role === 'option' ? 'parse_no_options' : 'parse_no_stem';
        if (text.length > maxLen) return role === 'option' ? 'parse_option_too_long' : 'parse_stem_too_long';
        if (hasSecret(text) || (role === 'option' && EMAIL_TEST_RE.test(text)))
            return role === 'option' ? 'parse_pii_option' : 'parse_pii_stem';
        return 'parse_failed';
    }
    const EXCLUDED_TEXT_ANCESTOR_SELECTOR =
        '.info,.grade,.outcome,.profile,.answernumber,.accesshide,.sr-only,.visually-hidden,.feedback,.feedbackspan,.feedbacktrigger,.icon,.smallicon,.questioncorrectnessicon,.specificfeedback,.generalfeedback,.numpartscorrect,.validationerror,.im-controls,.popover,.tooltip,.comment,.history,.userpicture,.fullname,.usertext,.userinitials,.username,[data-userid],a[href*="/user/"],.qtype_multichoice_clearchoice,.MathJax_Preview,.MJX_Assistive_MathML,.vjs-control-bar,.vjs-modal-dialog,.vjs-text-track-display,.vjs-loading-spinner,.vjs-error-display,.vjs-poster,.vjs-big-play-button,.vjs-control-text,.mejs-controls,.mejs__controls,.mejs-layers,.mejs__layers,style,noscript,textarea,button,[hidden]';
    const EXCLUDED_MATH_NODE_SELECTOR = EXCLUDED_TEXT_ANCESTOR_SELECTOR + ',[aria-hidden=true]';
    const EXCLUDED_DRAG_HOME_SELECTOR = EXCLUDED_TEXT_ANCESTOR_SELECTOR + ',.d-none';
    const DRAG_ARIA_CONTAINER_SELECTOR = '.draghome,.draghomes,.dragitems,[class*="draggrouphomes"]';
    const MEDIA_PLAYER_SELECTOR = '.mediaplugin,.video-js,.mejs-container,.mejs__container,.plyr,audio,video';
    const AUDIO_EXT_RE = /\.(?:mp3|ogg|oga|wav|m4a|aac|flac|opus)(?:$|[?#])/i;
    const VIDEO_EXT_RE = /\.(?:mp4|webm|ogv|mov|mkv|m4v)(?:$|[?#])/i;
    const PLUGINFILE_URL_RE = new RegExp(
        '(?:^|(?<=[\\s(\\[{"\'<>=]))(?:' +
            '(?:https?:\\/\\/[^\\s<>"\')\\]]+\\/|\\/\\/[^\\s<>"\')\\]]+\\/|\\/(?:[^\\s<>"\')\\]]*\\/)?)(?:tokenpluginfile|pluginfile|draftfile)\\.php(?:[/?][^\\s<>"\')\\]]*)?' +
            '|(?:[a-zA-Z0-9._-]+\\/)*(?:tokenpluginfile|draftfile)\\.php(?:[/?][^\\s<>"\')\\]]*)?' +
            '|(?:[a-zA-Z0-9._-]+\\/)*pluginfile\\.php[/?][^\\s<>"\')\\]]+' +
            ')',
        'gi',
    );
    const RESIDUAL_UNSAFE_URL_RE = /(?:^|[^a-zA-Z0-9_])(?:tokenpluginfile|draftfile)\.php(?:[/?#]|$)/i;
    const UNSAFE_PATH_SEGMENT_RE = /(?:^|\/)(?:tokenpluginfile\.php|draftfile\.php|sesskey|user)(?:\/|$)/i;
    const FOREIGN_UNSAFE_PATH_RE = /(?:^|\/)(?:tokenpluginfile\.php|pluginfile\.php|draftfile\.php|sesskey|token|signature|user)(?:\/|$)/i;
    const CLOZE_INLINE_GRADE_RE =
        /(□\s*)(?:(?:Баллов|Баллы|Оценка)\s*:\s*\d+(?:[.,]\d+)?\s+(?:из|з)\s+\d+(?:[.,]\d+)?|Mark\s+\d+(?:[.,]\d+)?\s+out\s+of\s+\d+(?:[.,]\d+)?)/giu;
    const MOODLE_DECORATIVE_THEME_ICON_RE =
        /\/theme\/image\.php\/.*\/(?:grade_(?:correct|incorrect|partiallycorrect)|i\/(?:valid|invalid|checked|unchecked|caution|info|warning)|t\/)/i;
    function canonicalMoodleMediaPath(rawUrl, doc, { strictImage = false, failReason = null } = {}) {
        const reject = () => {
            if (strictImage) failParse('parse_bad_image');
            if (failReason) failParse(failReason);
            return null;
        };
        let path;
        try {
            path = new URL(rawUrl, doc.URL);
        } catch {
            return reject();
        }
        if (!/^https?:$/.test(path.protocol) || path.username || path.password) {
            return reject();
        }
        const sameHost = path.host === doc.location.host;
        if (!sameHost) {
            if (strictImage) return reject();
            if (UNSAFE_PATH_SEGMENT_RE.test(path.pathname) || FOREIGN_UNSAFE_PATH_RE.test(path.pathname)) {
                return reject();
            }
            return path.host + path.pathname;
        }
        // Strip per-user token ONLY from confirmed same-host Moodle 4.x tokenpluginfile.php/<token>/<ctx>/(question|qtype_*)/...
        let sanitizedPath = path.pathname.replace(
            /^((?:.*)\/)tokenpluginfile\.php\/[^/]+\/(\d+\/(?:question|qtype_[a-zA-Z0-9_-]+)\/.+)$/,
            '$1pluginfile.php/$2',
        );
        if (UNSAFE_PATH_SEGMENT_RE.test(sanitizedPath)) {
            return reject();
        }
        // Strip attempt-specific <questionusageid>/<slot>/ from BOTH /question/<area>/ and /qtype_<name>/<area>/.
        sanitizedPath = sanitizedPath.replace(
            /(\/pluginfile\.php\/\d+\/(?:question|qtype_[a-zA-Z0-9_-]+)\/[a-zA-Z0-9_-]+\/)\d+\/\d+\/(?=\d+\/.+)/,
            '$1',
        );
        return sanitizedPath;
    }
    function mediaKindFor(el, rawUrl) {
        if (
            el?.matches?.('audio,.vjs-audio,.mediaplugin_audio') ||
            el?.querySelector?.('audio,.vjs-audio') ||
            AUDIO_EXT_RE.test(rawUrl)
        )
            return 'audio';
        if (
            el?.matches?.('video,.vjs-video,.mediaplugin_video') ||
            el?.querySelector?.('video') ||
            VIDEO_EXT_RE.test(rawUrl)
        )
            return 'video';
        return 'media';
    }
    function extractConfigMediaUrls(el) {
        const urls = [];
        const nodesWithConfig = [el, ...all(el, '[data-setup],[data-setup-lazy],[data-src],[data-original-src],[data-media-src]')];
        for (const node of nodesWithConfig) {
            for (const attr of ['data-src', 'data-original-src', 'data-media-src']) {
                const v = String(node.getAttribute?.(attr) || '').trim();
                if (v) urls.push(v);
            }
            for (const attr of ['data-setup', 'data-setup-lazy']) {
                const raw = String(node.getAttribute?.(attr) || '').trim();
                if (!raw || raw[0] !== '{') continue;
                try {
                    const cfg = JSON.parse(raw);
                    if (typeof cfg?.src === 'string') urls.push(cfg.src);
                    if (Array.isArray(cfg?.sources)) {
                        for (const s of cfg.sources) {
                            if (typeof s === 'string') urls.push(s);
                            else if (typeof s?.src === 'string') urls.push(s.src);
                        }
                    }
                } catch {}
            }
        }
        return urls;
    }
    function extractMediaTokens(el, doc, role = 'stem') {
        const rawUrls = [];
        let sawBlob = false;
        const addUrl = (u) => {
            const s = String(u || '').trim();
            if (!s) return;
            if (/^blob:/i.test(s)) {
                sawBlob = true;
                return;
            }
            if (!/^data:/i.test(s)) rawUrls.push(s);
        };
        if (el.matches('audio,video')) addUrl(el.getAttribute('src'));
        for (const node of all(el, 'audio[src],video[src],source[src],a.mediafallbacklink[href],a[href*="pluginfile.php"],a[href*="draftfile.php"]')) {
            addUrl(node.getAttribute('src') || node.getAttribute('href'));
        }
        for (const cfgUrl of extractConfigMediaUrls(el)) addUrl(cfgUrl);
        const tokens = [];
        const seen = new Set();
        const failReason = role === 'option' ? 'parse_pii_option' : 'parse_pii_stem';
        for (const rawUrl of rawUrls) {
            const canon = canonicalMoodleMediaPath(rawUrl, doc, { strictImage: false, failReason });
            if (!canon) continue;
            const kind = mediaKindFor(el, rawUrl);
            const token = '[' + kind + ':' + canon + ']';
            if (!seen.has(token)) {
                seen.add(token);
                tokens.push(token);
            }
        }
        if (sawBlob && !tokens.length) {
            // Do not silently drop media when Video.js replaced src with blob: and no stable URL remains;
            // otherwise distinct listening prompts with identical text would collide.
            failParse('parse_unresolved_media');
        }
        return tokens;
    }
    function sanitizeRawPluginfileUrls(text, doc, role = 'stem') {
        const failReason = role === 'option' ? 'parse_pii_option' : 'parse_pii_stem';
        const out = text.replace(PLUGINFILE_URL_RE, (match) => {
            const canon = canonicalMoodleMediaPath(match, doc, { strictImage: false, failReason });
            if (!canon) failParse(failReason);
            const kind = mediaKindFor(null, match);
            return '[' + kind + ':' + canon + ']';
        });
        if (RESIDUAL_UNSAFE_URL_RE.test(out)) {
            failParse(failReason);
        }
        return out;
    }
    function hasExcludedAncestorBetween(el, stopAt) {
        let cur = el;
        while (cur && cur.nodeType === 1) {
            if (cur.matches?.(EXCLUDED_MATH_NODE_SELECTOR)) return true;
            if (cur === stopAt) break;
            cur = cur.parentElement;
        }
        return false;
    }
    const MATHML_INLINE_TAGS = new Set([
        'mjx-assistive-mml',
        'math',
        'mrow',
        'mstyle',
        'mpadded',
        'mphantom',
        'merror',
        'mtd',
        'mi',
        'mn',
        'mo',
        'mtext',
        'ms',
    ]);
    function readCleanMathSubtree(root, container) {
        if (!root || root.nodeType !== 1 || hasExcludedAncestorBetween(root, container)) {
            return { text: '', excluded: true, unsupported: false };
        }
        let excluded = false;
        let unsupported = false;
        function walkMath(el) {
            if (el.nodeType === 3) return el.data;
            if (el.nodeType !== 1) return '';
            if (el.matches?.(EXCLUDED_MATH_NODE_SELECTOR)) {
                excluded = true;
                return '';
            }
            const tag = String(el.tagName || '').toLowerCase();
            if (tag === 'mspace') return ' ';
            if (tag === 'annotation' || tag === 'annotation-xml') {
                // Non-TeX annotations inside <semantics> should not duplicate presentation MathML,
                // but still scan descendants for excluded private subtrees.
                Array.from(el.childNodes, walkMath);
                return '';
            }
            if (tag === 'semantics') {
                const kids = Array.from(el.children);
                let out = '';
                for (const child of kids) {
                    const childTag = String(child.tagName || '').toLowerCase();
                    if (childTag === 'annotation' || childTag === 'annotation-xml') {
                        walkMath(child);
                        continue;
                    }
                    if (!out) out = walkMath(child);
                    else walkMath(child);
                }
                return out;
            }
            if (MATHML_INLINE_TAGS.has(tag)) {
                return Array.from(el.childNodes, walkMath).join('');
            }
            const kids = Array.from(el.children);
            const parts = kids.map((child) => clean(walkMath(child)));
            if (tag === 'msup') {
                if (parts.length !== 2) {
                    unsupported = true;
                    return '';
                }
                return '(' + parts[0] + ')^(' + parts[1] + ')';
            }
            if (tag === 'msub') {
                if (parts.length !== 2) {
                    unsupported = true;
                    return '';
                }
                return '(' + parts[0] + ')_(' + parts[1] + ')';
            }
            if (tag === 'msubsup') {
                if (parts.length !== 3) {
                    unsupported = true;
                    return '';
                }
                return '(' + parts[0] + ')_(' + parts[1] + ')^(' + parts[2] + ')';
            }
            if (tag === 'mfrac') {
                if (parts.length !== 2) {
                    unsupported = true;
                    return '';
                }
                return '(' + parts[0] + ')/(' + parts[1] + ')';
            }
            if (tag === 'msqrt') {
                if (parts.length < 1) {
                    unsupported = true;
                    return '';
                }
                return 'sqrt(' + parts.join('') + ')';
            }
            if (tag === 'mroot') {
                if (parts.length !== 2) {
                    unsupported = true;
                    return '';
                }
                return 'root(' + parts[1] + ', ' + parts[0] + ')';
            }
            if (tag === 'mover') {
                if (parts.length !== 2) {
                    unsupported = true;
                    return '';
                }
                return 'over(' + parts[0] + ', ' + parts[1] + ')';
            }
            if (tag === 'munder') {
                if (parts.length !== 2) {
                    unsupported = true;
                    return '';
                }
                return 'under(' + parts[0] + ', ' + parts[1] + ')';
            }
            if (tag === 'munderover') {
                if (parts.length !== 3) {
                    unsupported = true;
                    return '';
                }
                return 'underover(' + parts[0] + ', ' + parts[1] + ', ' + parts[2] + ')';
            }
            if (tag === 'mfenced') {
                const open = el.getAttribute('open') ?? '(';
                const close = el.getAttribute('close') ?? ')';
                const sep = (el.getAttribute('separators') ?? ',').charAt(0) || ',';
                return open + parts.join(sep + ' ') + close;
            }
            if (tag === 'mtable') {
                if (parts.length < 1) {
                    unsupported = true;
                    return '';
                }
                return '[' + parts.join('; ') + ']';
            }
            if (tag === 'mtr' || tag === 'mlabeledtr') {
                if (parts.length < 1) {
                    unsupported = true;
                    return '';
                }
                return '[' + parts.join(', ') + ']';
            }
            // Unrecognized structural MathML element: still scan children for excluded nodes,
            // and reject fallback serialization instead of blindly concatenating digits.
            unsupported = true;
            return '';
        }
        return { text: clean(walkMath(root)), excluded, unsupported };
    }
    function isExcludedTextRoot(node, boundary) {
        if (!node || node.nodeType !== 1) return true;
        const allowDragAria = Boolean(node.matches?.('.draghome'));
        if (isInsideStick(node) || node.matches?.(EXCLUDED_TEXT_ANCESTOR_SELECTOR)) return true;
        if (!allowDragAria && node.matches?.('[aria-hidden=true]')) return true;
        if (!boundary || node === boundary) return false;
        let cur = node.parentElement;
        while (cur && cur !== boundary) {
            if (cur.matches?.(EXCLUDED_TEXT_ANCESTOR_SELECTOR)) return true;
            if (cur.matches?.('[aria-hidden=true]') && !(allowDragAria && cur.matches?.(DRAG_ARIA_CONTAINER_SELECTOR))) {
                return true;
            }
            cur = cur.parentElement;
        }
        return false;
    }
    function readText(node, clozeFields = null, role = 'stem', boundary = null) {
        if (isExcludedTextRoot(node, boundary)) {
            failParse(role === 'option' ? 'parse_no_options' : 'parse_no_stem');
        }
        const allowDragAria = Boolean(node.matches?.('.draghome'));
        const doc = node.ownerDocument;
        // Inline Cloze can contain the entire choice group inside the stem.
        // Its labels already belong to the sorted option schema, not the prompt.
        const groupByNode = new Map(),
            emitted = new Set();
        if (Array.isArray(clozeFields))
            for (const f of clozeFields) {
                if (!['radio', 'checkbox'].includes(f.kind)) continue;
                for (const input of f.elements) {
                    groupByNode.set(input, f);
                    for (const label of input.labels || []) groupByNode.set(label, f);
                    const block = input.closest('.answer,.subquestion');
                    if (
                        block &&
                        block !== node &&
                        node.contains(block) &&
                        all(block, 'select,input:not([type=hidden])').every((el) => f.elements.includes(el))
                    )
                        groupByNode.set(block, f);
                }
            }
        const atoms = [];
        function walk(n) {
            if (n.nodeType === 3) return n.data;
            if (
                n.nodeType !== 1 ||
                (n !== node && rulesFor(node)?.strip(n)) ||
                n.matches(EXCLUDED_TEXT_ANCESTOR_SELECTOR) ||
                (n !== node && n.matches('.rightanswer')) ||
                (n.matches('[aria-hidden=true]') && !allowDragAria) ||
                (n !== node && n.matches('.sortablelist'))
            )
                return '';
            const group = groupByNode.get(n);
            if (group) {
                if (emitted.has(group)) return '';
                emitted.add(group);
                return ' □ ';
            }
            if (n !== node && n.matches('.draghome,.drag')) return '';
            if (n.matches('select,input:not([type=hidden]),.drop')) return ' □ ';
            // Media players (Video.js, MediaElement, HTML5 audio/video, Moodle mediaplugin):
            // strip all localized player chrome and emit stable canonical [audio:...]/[video:...] tokens.
            if (
                n.matches(MEDIA_PLAYER_SELECTOR) &&
                (!n.matches('.mediaplugin') ||
                    (!n.querySelector('select,input:not([type=hidden]),textarea') &&
                        n.querySelector('audio,video,.video-js,.mejs-container,.mejs__container,a.mediafallbacklink,a[href*="pluginfile.php"]')))
            ) {
                const tokens = extractMediaTokens(n, doc, role);
                return tokens.length ? ' ' + tokens.join(' ') + ' ' : '';
            }
            // Never intercept <a> wrapping <img>: let the strict <img> branch handle images without key drift or token bypass.
            if (n.matches('a[href]') && !n.querySelector('img')) {
                const href = String(n.getAttribute('href') || '').trim();
                const linkText = clean(n.textContent || '');
                if (
                    n.matches('.mediafallbacklink') ||
                    (/(?:^|\/)(?:tokenpluginfile|pluginfile|draftfile)\.php(?:\/|\?|$)/i.test(href) &&
                        (!linkText ||
                            /(?:tokenpluginfile|pluginfile|draftfile)\.php/i.test(linkText) ||
                            AUDIO_EXT_RE.test(href) ||
                            VIDEO_EXT_RE.test(href)))
                ) {
                    const failReason = role === 'option' ? 'parse_pii_option' : 'parse_pii_stem';
                    const canon = canonicalMoodleMediaPath(href, doc, { strictImage: false, failReason });
                    if (canon) return ' [' + mediaKindFor(n, href) + ':' + canon + '] ';
                }
            }
            if (n.matches('img')) {
                const rawSrc = String(n.getAttribute('src') || '').trim();
                if (!rawSrc) {
                    const alt = clean(n.getAttribute('alt') || '');
                    return alt ? ' ' + alt + ' ' : '';
                }
                // Strip ONLY known Moodle decorative theme/grading icons and 1x1 spacers —
                // NEVER drop /pluginfile.php/ content illustrations even when role="presentation" alt="".
                if (MOODLE_DECORATIVE_THEME_ICON_RE.test(rawSrc)) {
                    return '';
                }
                if (
                    n.getAttribute('role') === 'presentation' &&
                    !clean(n.getAttribute('alt') || '') &&
                    !/\/(?:tokenpluginfile|pluginfile|draftfile)\.php/i.test(rawSrc) &&
                    (/\/theme\/image\.php\/|\/pix\//i.test(rawSrc) ||
                        (Number(n.getAttribute('width')) === 1 && Number(n.getAttribute('height')) === 1))
                ) {
                    return '';
                }
                if (/^data:image\//i.test(rawSrc)) {
                    const bytes = new TextEncoder().encode(rawSrc);
                    return ' [img:data-' + sha256(bytes).slice(0, 16) + '] ';
                }
                const resource = canonicalMoodleMediaPath(rawSrc, doc, { strictImage: true });
                return ' [img:' + resource + '] ';
            }
            if (n.matches('.katex,.MathJax,.MathJax_Display,.MathJax_SVG,mjx-container,math,script[type^="math/tex"]')) {
                const texCandidates = n.matches('script')
                    ? [n]
                    : all(n, 'annotation[encoding="application/x-tex"],script[type^="math/tex"]');
                let tex = null;
                let sawExcludedTex = false;
                for (const cand of texCandidates) {
                    if (hasExcludedAncestorBetween(cand, n) || cand.querySelector?.(EXCLUDED_MATH_NODE_SELECTOR)) {
                        sawExcludedTex = true;
                        continue;
                    }
                    tex = cand;
                    break;
                }
                if (sawExcludedTex) {
                    failParse('parse_bad_math');
                }
                if (!tex) {
                    if (
                        n.nextElementSibling?.matches('script[type^="math/tex"]') ||
                        n.parentElement?.nextElementSibling?.matches('script[type^="math/tex"]')
                    ) {
                        return '';
                    }
                    if (n.querySelector?.(EXCLUDED_TEXT_ANCESTOR_SELECTOR)) {
                        failParse('parse_bad_math');
                    }
                    const mathTarget = n.matches('math,mjx-assistive-mml')
                        ? n
                        : n.querySelector('mjx-assistive-mml, math');
                    let extracted = null;
                    if (mathTarget) {
                        extracted = readCleanMathSubtree(mathTarget, n);
                        if (extracted.excluded) {
                            failParse('parse_bad_math');
                        }
                    }
                    const ariaLabel = clean(
                        n.getAttribute('aria-label') ||
                            mathTarget?.getAttribute('aria-label') ||
                            mathTarget?.querySelector?.('math')?.getAttribute('aria-label') ||
                            '',
                    );
                    let fallback = '';
                    if (ariaLabel) {
                        fallback = ariaLabel;
                    } else if (extracted) {
                        if (extracted.unsupported) {
                            failParse('parse_bad_math');
                        }
                        fallback = extracted.text;
                    }
                    ensure(valid(fallback), 'parse_bad_math');
                    return ' ' + fallback + ' ';
                }
                atoms.push(normalize(tex.textContent.trim()));
                return ' \u0001' + (atoms.length - 1) + '\u0002 ';
            }
            if (n.matches('script,input')) return '';
            const text = Array.from(n.childNodes, walk).join('');
            if (n.matches('sup,sub')) return (n.matches('sup') ? '^' : '_') + '{' + text + '}';
            return n.matches('p,br,div,li,tr') ? ' ' + text + ' ' : text;
        }
        let result = clean(walk(node)).replace(/\u0001(\d+)\u0002/g, (_, i) => '\\(' + atoms[i] + '\\)');
        result = sanitizeRawPluginfileUrls(result, doc, role);
        // Run unified secret detection BEFORE any [email] masking across all channels.
        if (hasSecret(result)) {
            failParse(role === 'option' ? 'parse_pii_option' : 'parse_pii_stem');
        }
        if (role === 'stem') {
            result = clean(result.replace(CLOZE_INLINE_GRADE_RE, '$1'));
            result = sanitizeStemEmails(result, doc);
        } else {
            if (!valid(result, MAX_SEGMENT_LEN) || EMAIL_TEST_RE.test(result))
                failParse(textFailureReason(result, role, MAX_SEGMENT_LEN));
        }
        const rules = rulesFor(node);
        if (rules) {
            const stem = role === 'stem';
            const reason = stem ? 'parse_pii_stem' : 'parse_pii_option';
            if (rules.blocked(result, stem)) failParse(reason);
            result = clean(rules.clean(result));
            if (rules.blocked(result, stem) || hasSecret(result) || EMAIL_TEST_RE.test(result)) failParse(reason);
            if (!result) failParse(stem ? 'parse_no_stem' : 'parse_no_options');
            if (!stem && result.length > MAX_SEGMENT_LEN) failParse('parse_option_too_long');
        }
        // Check the whole normalized stem before exposing any segments to diagnostics.
        if (role === 'stem' && !valid(result, MAX_STEM_TOTAL_LEN)) {
            const error = new ParseError(textFailureReason(result, role, MAX_STEM_TOTAL_LEN));
            // Diagnostic intake can retain segmented text beyond the current recovery limit.
            if (error.reason === 'parse_stem_too_long' && result.length <= 48000) error.stem = result;
            throw error;
        }
        return result;
    }
    function isHardMediaOrPiiError(err) {
        return (
            err instanceof ParseError &&
            [
                'parse_bad_image',
                'parse_bad_math',
                'parse_unresolved_media',
                'parse_pii_stem',
                'parse_pii_option',
                'parse_stem_too_long',
                'parse_option_too_long',
            ].includes(err.reason)
        );
    }
    function tryReadLabelText(node, boundary) {
        if (!node) return '';
        try {
            const text = readText(node, null, 'option', boundary).replace(/^□\s*/, '').replace(/\s*□$/, '').trim();
            return valid(text) && !EMAIL_TEST_RE.test(text) ? text : '';
        } catch (err) {
            if (isHardMediaOrPiiError(err)) throw err;
            return '';
        }
    }
    function isOwnChoiceLabelNode(node, el) {
        if (!node) return false;
        if (node.matches?.('.qtext,.prompt') || node.querySelector?.('.qtext')) return false;
        const controlsInNode = all(node, 'input[type=radio],input[type=checkbox]').filter((n) => n.value !== '-1');
        return controlsInNode.length === 0 || (controlsInNode.length === 1 && controlsInNode[0] === el);
    }
    // Two-pass label resolution: strictRecovery=false preserves exact v3.5.0 keys on all clean DOMs;
    // strictRecovery=true activates ONLY when pass 1 fails or collides (parse_dup_options / parse_no_options).
    function labelOf(el, box, strictRecovery = false) {
        const acceptNode = (n) =>
            Boolean(n && box.contains(n) && !isExcludedTextRoot(n, box) && (!strictRecovery || isOwnChoiceLabelNode(n, el)));
        const ids = (el.getAttribute('aria-labelledby') || '').trim().split(/\s+/).filter(Boolean);
        if (ids.length) {
            const ariaNodes = ids.filter(id => !strictRecovery || !all(box, 'input[type=radio][aria-labelledby],input[type=checkbox][aria-labelledby]')
                .some(other => other !== el && other.getAttribute('aria-labelledby').split(/\s+/).includes(id))).map((k) => el.ownerDocument.getElementById(k)).filter(acceptNode);
            const parts = [];
            for (const node of ariaNodes) {
                if (ariaNodes.some((other) => other !== node && other.contains(node))) continue;
                const text = tryReadLabelText(node, box);
                if (text && !parts.includes(text)) parts.push(text);
            }
            if (parts.length) return clean(parts.join(' '));
        }

        const candidates = [];
        const addCandidate = (n) => {
            if (acceptNode(n) && !candidates.includes(n)) {
                candidates.push(n);
            }
        };
        for (const lbl of Array.from(el.labels || [])) addCandidate(lbl);
        if (el.id) {
            for (const lbl of all(box, 'label[for]')) {
                if (lbl.getAttribute('for') === el.id) addCandidate(lbl);
            }
        }
        if (!strictRecovery) {
            addCandidate(el.parentElement?.querySelector('[data-region="answer-label"],.flex-fill'));
        } else {
            const parentControls = el.parentElement
                ? all(el.parentElement, 'input[type=radio],input[type=checkbox]').filter((n) => n.value !== '-1')
                : [];
            if (parentControls.length <= 1) {
                addCandidate(el.parentElement?.querySelector('[data-region="answer-label"],.flex-fill'));
            } else {
                const nextSib = el.nextElementSibling;
                if (nextSib && !nextSib.matches?.('input,select,textarea')) addCandidate(nextSib);
            }
        }
        // Cloze vertical/horizontal radio tables put <input> in <td class="c0"> and label in sibling <td class="c1">
        const td = el.closest('td');
        if (
            td &&
            box.contains(td) &&
            all(td, 'input[type=radio],input[type=checkbox]').filter((n) => n.value !== '-1').length === 1
        ) {
            const nextTd = td.nextElementSibling;
            if (nextTd && box.contains(nextTd) && !nextTd.querySelector('input:not([type=hidden]),select')) {
                addCandidate(nextTd);
            }
        }
        if (el.parentElement && all(el.parentElement, 'input[type=radio],input[type=checkbox]').length === 1)
            for (const label of extras(el.parentElement, 'OptionLabel')) addCandidate(label);
        const row = el.closest('.r0,.r1,.form-check,.custom-control,.answer > div,.answer > p,.answer > li');
        if (
            row &&
            box.contains(row) &&
            all(row, 'input[type=radio],input[type=checkbox]').filter((n) => n.value !== '-1').length === 1
        ) {
            addCandidate(row.querySelector('[data-region="answer-label"],.flex-fill'));
            addCandidate(row.querySelector('label'));
            addCandidate(row);
        }

        for (const cand of candidates) {
            const text = tryReadLabelText(cand, box);
            if (text) return text;
        }
        failParse('parse_no_options');
    }
    function boolean(s) {
        const trimmed = clean(String(s || '')).replace(/[.!?:;]+$/, '').trim();
        if (/^(true|верно|правильно|истина|истинно|да)$/iu.test(trimmed)) return 'true';
        if (/^(false|неверно|неправильно|ложь|ложно|нет)$/iu.test(trimmed)) return 'false';
        return null;
    }
    const BLANK_CLOZE_OPTION_TOKEN = '[blank]';
    function field(elements, box, type) {
        const el = elements[0];
        ensure(el, 'parse_no_controls');
        const kind = el.type;
        let entries = [];
        let blankToken = null;
        if (el.tagName === 'SELECT') {
            ensure(!el.multiple, 'parse_bad_control');
            const blankOptionEls = [];
            for (const o of el.options) {
                const rawText = clean(o.textContent || '');
                if (
                    !o.value ||
                    o.disabled ||
                    o.hidden ||
                    ((o.value === '0' || o.value === '-1') &&
                        (['match', 'randomsamatch', 'gapselect'].includes(type) ||
                            !rawText ||
                            /^(?:choose|выбер|выбор|…+|\.{2,}|[-—–]{2,})/i.test(rawText)))
                )
                    continue;
                if (!rawText) {
                    if (o.index === 0) continue;
                    if (type === 'multianswer') {
                        blankOptionEls.push(o);
                    }
                    continue;
                }
                entries.push([readText(o, null, 'option', box), o]);
            }
            if (blankOptionEls.length) {
                const literalLabels = new Set(entries.map(([label]) => label));
                let candidate = BLANK_CLOZE_OPTION_TOKEN;
                if (literalLabels.has(candidate)) {
                    let idx = 1;
                    while (literalLabels.has('[blank#' + idx + ']')) idx++;
                    candidate = '[blank#' + idx + ']';
                }
                blankToken = candidate;
                for (const blankEl of blankOptionEls) {
                    entries.push([blankToken, blankEl]);
                }
            }
        } else if (['radio', 'checkbox'].includes(kind)) {
            const resolveChoiceEntries = (strictRecovery) => {
                const out = [];
                for (const input of elements) {
                    ensure(input.type === kind, 'parse_bad_control');
                    const label = labelOf(input, box, strictRecovery);
                    const normalized = type === 'truefalse' ? boolean(label) : label;
                    if (type === 'truefalse') ensure(normalized !== null, 'parse_bad_control');
                    out.push([normalized, input]);
                }
                return out;
            };
            let pass1Error = null;
            try {
                entries = resolveChoiceEntries(false);
            } catch (err) {
                if (isHardMediaOrPiiError(err)) throw err;
                pass1Error = err;
            }
            const pass1Invalid = Boolean(pass1Error) || new Map(entries).size !== entries.length;
            if (pass1Invalid) {
                try {
                    const recovered = resolveChoiceEntries(true);
                    if (new Map(recovered).size === recovered.length) {
                        entries = recovered;
                        pass1Error = null;
                    }
                } catch (err) {
                    if (isHardMediaOrPiiError(err)) throw err;
                }
            }
            if (pass1Error) throw pass1Error;
        } else ensure(['number', 'text', 'textarea'].includes(kind), 'parse_bad_control');
        const options = new Map(entries);
        ensure(entries.length || ['number', 'text', 'textarea'].includes(kind), 'parse_no_options');
        ensure(entries.length === options.size, 'parse_dup_options');
        for (const [s] of entries) {
            if (!valid(s) || EMAIL_TEST_RE.test(s)) failParse(textFailureReason(s, 'option'));
        }
        return blankToken ? { el, elements, kind, options, blankToken } : { el, elements, kind, options };
    }
    function valueOf(f) {
        if (f.kind === 'drag') {
            if (!f.target) return f.options.get(f.el.value) || null;
            const control = f.target.querySelector('select,input[type=hidden][name*="_sub"]');
            const chip = f.target.querySelector('.matchdrag');
            if (control?.value && control.value !== '0') return f.options.get(control.value) || null;
            return chip ? readText(chip, null, 'option', f.box) : null;
        }
        if (f.kind === 'order') return all(f.el, ':scope > li').map(readText);
        if (!f.options.size) return validInput(f.el.value) && !rulesFor(f.el)?.blocked(f.el.value, false)
            ? normalize(f.el.value) : null;
        const selected = [...f.options]
            .filter(([, n]) => n.matches('option') ? n.selected : checked(n))
            .map(([v]) => v)
            .sort(compare);
        if (!selected.length) return null;
        return f.kind === 'checkbox' ? selected : selected.length === 1 ? selected[0] : null;
    }
    const slotTypes = ['match', 'randomsamatch', 'gapselect', 'multianswer', 'ddwtos'];
    function selectedOf(q) {
        const values = q.fields.map(valueOf);
        if (values.includes(null)) return null;
        if (q.question.slots.length) return Object.fromEntries(q.fields.map((f, i) => [f.slot, values[i]]));
        if (numericTypes.includes(q.question.qtype) && values.length === 2)
            return valid(canonical(values)) ? canonical(values) : null;
        return values[0];
    }
    function hasExcludedAncestorInsideBox(el, box, selector) {
        let cur = el;
        while (cur && cur !== box) {
            if (cur.matches?.(selector)) return true;
            cur = cur.parentElement;
        }
        return false;
    }
    function checked(el) {
        if (el.matches('input')) return el.checked;
        return el.hasAttribute('aria-checked')
            ? el.getAttribute('aria-checked') === 'true'
            : el.classList.contains('selected');
    }
    function wordField(box, visible) {
        const words = visible('.selectable,span[role=checkbox],input[type=checkbox]').filter(
            (el) => !el.parentElement.closest('.selectable,[role=checkbox]'),
        );
        const options = new Map();
        for (const [i, word] of words.entries()) {
            const inputs = all(word, 'input[type=checkbox]');
            ensure(inputs.length <= 1, 'parse_bad_control');
            const el = inputs[0] || word;
            ensure(!isExcludedTextRoot(el, box), 'parse_bad_control');
            const label = word.matches('input') ? labelOf(word, box) : tryReadLabelText(word, box);
            const token = (i + 1) + ': ' + label;
            ensure(label && valid(token), 'parse_no_options');
            options.set(token, el);
        }
        const elements = [...options.values()];
        ensure(elements.length, 'parse_no_controls');
        return { kind: 'checkbox', el: elements[0], elements, options };
    }
    function dragChoices(homes, box, positional = false) {
        const options = new Map();
        const ids = homes.map((home) =>
            home.dataset.choice || home.dataset.value || home.dataset.id ||
            home.className.match(/\bchoice(\d+)\b/)?.[1],
        );
        const indexed = positional && ids.every((id) => !id);
        for (const [i, home] of homes.entries()) {
            const id = indexed ? String(i + 1) : ids[i];
            ensure(/^[1-9]\d*$/.test(id), 'parse_no_slot');
            ensure(!options.has(id), 'parse_dup_options');
            options.set(id, readText(home, null, 'option', box));
        }
        ensure(new Set(options.values()).size === options.size, 'parse_dup_options');
        return options;
    }
    function dragMatchFields(box, visible) {
        const rows = visible('table.answer tr,.answer table tr,.ddmatch-table tr').filter((tr) =>
            tr.querySelector('td'),
        );
        const homes = visible('.matchorigin .matchdrag,.matchorigin > li,.matchorigin > div,.draghome', EXCLUDED_DRAG_HOME_SELECTOR)
            .filter((el) => !el.closest('td.control,td.c1') && !el.querySelector('.matchdrag,.draghome'));
        const pool = dragChoices(homes, box, true);
        const fields = [];
        for (const tr of rows) {
            const cell = tr.querySelector('.text,td.c0');
            const target = tr.querySelector('.control,td.c1');
            ensure(cell && target && !isExcludedTextRoot(target, box), 'parse_bad_control');
            const context = readText(cell, null, 'stem', box);
            const controls = all(target, 'select,input[type=hidden][name*="_sub"]');
            const placed = all(target, '.matchdrag');
            ensure(controls.length <= 1 && placed.length <= 1, 'parse_bad_control');
            const el = controls[0] || target;
            ensure(!isExcludedTextRoot(el, box), 'parse_bad_control');
            // Native select rows are also used as the non-JS fallback.
            let options = pool;
            if (el.matches('select')) {
                const labels = field([el], box, 'match').options;
                options = new Map([...labels].map(([label, o]) => [o.value, label]));
                ensure(options.size === labels.size, 'parse_dup_options');
            }
            ensure(options.size, 'parse_no_options');
            const label = placed.length ? readText(placed[0], null, 'option', box) : null;
            if (label) {
                ensure([...options.values()].includes(label), 'parse_bad_control');
                ensure(!el.value || el.value === '0' || options.get(el.value) === label, 'parse_bad_control');
            }
            fields.push({ kind: 'drag', el, elements: [el], options, context, placed: label, target, box });
        }
        fields.sort((a, b) => compare(a.context, b.context));
        ensure(new Set(fields.map((f) => f.context)).size === fields.length, 'parse_dup_rows');
        return fields;
    }
    function imageFields(box, visible, excludedDragInside) {
        let homes = visible(
            '.draghomes .draghome:not(.dragplaceholder), .dragitems .draghome:not(.dragplaceholder), [class*="draggrouphomes"] .draghome:not(.dragplaceholder)',
            EXCLUDED_DRAG_HOME_SELECTOR,
        );
        if (!homes.length) {
            homes = visible('.draghome:not(.dragplaceholder)', EXCLUDED_DRAG_HOME_SELECTOR);
        }
        // If Moodle cloned placed drags alongside original .draghomes, keep non-placed homes when available
        // so identical clones don't falsely trigger parse_dup_options.
        const unplaced = homes.filter((h) => !h.classList.contains('placed'));
        if (unplaced.length) homes = unplaced;
        ensure(homes.length, 'parse_no_options');
        // Moodle restarts numeric choice IDs in each group.
        let pool;
        const fields = [];
        for (const el of visible('input.placeinput,input[type=hidden][name*="_p"]', excludedDragInside)) {
            const place = el.className.match(/\bplace([1-9]\d*)\b/)?.[1];
            const name = el.name.match(/_p([1-9]\d*)$/)?.[1];
            if (!name && !el.matches('.placeinput')) continue;
            ensure((place || name) && (!place || !name || place === name), 'parse_no_slot');
            const group = el.className.match(/\bgroup\d+\b/)?.[0];
            const options = group
                ? dragChoices(homes.filter((home) => home.classList.contains(group)), box)
                : (pool ||= dragChoices(homes, box));
            ensure(options.size, 'parse_no_options');
            fields.push({ kind: 'drag', slot: 'p' + (place || name), el, elements: [el], options });
        }
        return fields.sort((a, b) => compare(a.slot, b.slot));
    }
    function isInlineHiddenControl(el, box) {
        if (el.matches?.('input[type=hidden]')) return false;
        let cur = el;
        while (cur && cur !== box && cur.nodeType === 1) {
            const st = cur.style;
            if (st && (st.display === 'none' || st.visibility === 'hidden')) return true;
            cur = cur.parentElement;
        }
        return false;
    }
    const excludedControls =
        '.info,.profile,[data-userid],.qtype_multichoice_clearchoice,.feedbackspan,[hidden],.d-none,[aria-hidden=true]';
    function visibleControl(el, box, excludeSel = excludedControls) {
        return !isInsideStick(el) && !hasExcludedAncestorInsideBox(el, box, excludeSel) &&
            !isInlineHiddenControl(el, box) &&
            !/password|sesskey|user_?id|fullname|firstname|lastname|email|cookie|token/i.test(el.name || '');
    }
    function controls(box, type) {
        const fields = [];
        const excludedDragInside =
            '.info,.profile,[data-userid],.qtype_multichoice_clearchoice,.feedbackspan,[hidden],.d-none';
        const visible = (selector, excludeSel) =>
            all(box, selector).filter(el => visibleControl(el, box, excludeSel));
        const checks = ':is(input[type=radio],input[type=checkbox])';
        if (type === 'ddmatch') {
            fields.push(...dragMatchFields(box, visible));
        } else if (type === 'ddimageortext') {
            fields.push(...imageFields(box, visible, excludedDragInside));
        } else if (type === 'wordselect') {
            fields.push(wordField(box, visible));
        } else if (type === 'stack') {
            for (const el of visible('input:not([type=hidden]),select,textarea')) {
                if (isExcludedTextRoot(el.parentElement, box) || el.closest('.stackinputfeedback,.stackvalidation')) continue;
                const slot = el.name.match(/(?:^|_)(ans[a-zA-Z0-9]*)$/)?.[1];
                if (!slot) continue;
                ensure(slot.length <= 96 && !el.matches(checks), 'parse_bad_control');
                fields.push({ ...field([el], box, type), slot });
            }
            if (fields.length === 1) delete fields[0].slot;
        } else if (choices.includes(type)) {
            let choiceInputs = visible('.answer ' + checks).filter((n) => n.value !== '-1');
            if (!choiceInputs.length) choiceInputs = visible(checks).filter((n) => n.value !== '-1');
            const f = field(choiceInputs, box, type);
            ensure(
                type === 'multichoice' ||
                    type === 'calculatedmulti' ||
                    (type === 'truefalse'
                        ? f.kind === 'radio' && f.options.size === 2
                        : f.kind === 'checkbox'),
                'parse_bad_control',
            );
            fields.push(f);
        } else if (type === 'shortanswer' || numericTypes.includes(type)) {
            const inputs = visible('input:is([type=text],[type=number],:not([type]))');
            ensure(inputs.length === 1, inputs.length === 0 ? 'parse_no_controls' : 'parse_bad_control');
            fields.push(field(inputs, box, type));
            const units = visible('select,input[type=radio]');
            if (units.length) {
                ensure(
                    numericTypes.includes(type) &&
                        (units.length === 1 || units.every((e) => e.type === 'radio')),
                    'parse_bad_control',
                );
                fields.push(field(units, box, type));
            }
        } else if (type === 'match' || type === 'randomsamatch') {
            let rows = visible('table.answer tr');
            if (!rows.length) rows = visible('.answer table tr, table tr');
            for (const tr of rows) {
                const sel = tr.querySelector('.control select') || tr.querySelector('select');
                if (!sel) continue;
                const cell =
                    tr.querySelector('.text') ||
                    Array.from(tr.cells || []).find((td) => !td.contains(sel));
                if (!cell) continue;
                const f = field([sel], box, type);
                f.context = readText(cell, null, 'stem', box);
                fields.push(f);
            }
            fields.sort((a, b) => compare(a.context, b.context));
            ensure(new Set(fields.map((f) => f.context)).size === fields.length, 'parse_dup_rows');
        } else if (type === 'ddwtos') {
            const homes = visible('.draghome[class*="choice"]:not(.dragplaceholder)', excludedDragInside);
            const groupOf = (n) => [...(n?.classList || [])].find((c) => /^group\d+$/.test(c)) || null;
            const homeGroups = new Set(homes.map(groupOf).filter(Boolean));
            const inputs = visible('input.placeinput', excludedDragInside);
            const drops = visible('.qtext .drop', excludedDragInside);
            const place = el => {
                const keys = [...el.classList].filter(c => /^place[1-9]\d*$/.test(c));
                ensure(keys.length === 1, 'parse_no_slot');
                return keys[0];
            };
            const ordered = inputs.slice();
            if (drops.length || inputs.length > 1) {
                const byPlace = new Map(inputs.map(el => [place(el), el]));
                ensure(byPlace.size === inputs.length, 'parse_no_slot');
                if (drops.some(drop => [...drop.classList].some(c => /^place[0-9]+$/.test(c)))) {
                    ensure(drops.length === inputs.length && new Set(drops.map(place)).size === drops.length, 'parse_no_slot');
                    drops.forEach((drop, i) => {
                        ordered[i] = byPlace.get(place(drop));
                        ensure(ordered[i], 'parse_no_slot');
                    });
                } else ordered.sort((a, b) => Number(place(a).slice(5)) - Number(place(b).slice(5)));
            }
            for (const el of ordered) {
                const options = new Map();
                const inputGroup = groupOf(el);
                const placeClass = [...el.classList].find((c) => /^place[1-9]\d*$/.test(c)) || null;
                const placeDrops = placeClass ? all(box, '.drop.' + placeClass) : [];
                const dropGroups = new Set(placeDrops.map(groupOf).filter(Boolean));
                ensure(dropGroups.size <= 1, 'parse_no_slot');
                const dropGroup = dropGroups.size === 1 ? [...dropGroups][0] : null;
                ensure(!inputGroup || !dropGroup || inputGroup === dropGroup, 'parse_no_slot');
                const group = inputGroup || dropGroup || null;
                ensure(group || homeGroups.size <= 1, 'parse_no_slot');
                for (const home of homes) {
                    const homeGroup = groupOf(home);
                    if (group && homeGroup !== group) continue;
                    const id = home.className.match(/\bchoice(\d+)\b/)?.[1];
                    ensure(id, 'parse_no_slot');
                    const word = readText(home, null, 'option', box);
                    ensure(!options.has(id) || options.get(id) === word, 'parse_dup_options');
                    options.set(id, word);
                }
                ensure(options.size, 'parse_no_options');
                ensure(new Set(options.values()).size === options.size, 'parse_dup_options');
                fields.push({ kind: 'drag', el, options, elements: [el], placeClass, groupClass: group });
            }
        } else if (type === 'ordering') {
            const el = box.querySelector('.sortablelist');
            ensure(el && !hasExcludedAncestorInsideBox(el, box, EXCLUDED_TEXT_ANCESTOR_SELECTOR), 'parse_no_controls');
            const items = all(el, ':scope > li');
            const entries = items.map((li) => [readText(li, null, 'option', box), li]);
            ensure(entries.length > 1, 'parse_no_options');
            ensure(new Map(entries).size === entries.length, 'parse_dup_options');
            const binding = resolveOrderingHiddenBinding(box, items, box.closest('.que') || box);
            fields.push({
                kind: 'order',
                el,
                elements: [el],
                options: new Map(entries),
                orderInput: binding?.input || null,
                orderIdMode: binding?.idMode || null,
            });
        } else {
            const inputs = visible(
                type === 'gapselect'
                    ? 'select'
                    : 'select,input:is([type=text],[type=number],[type=radio],[type=checkbox],:not([type]))',
            ).filter((el) => !(el.type === 'radio' && el.value === '-1'));
            const groups = new Map();
            for (const el of inputs) {
                let key = el;
                if (el.matches(checks)) {
                    ensure(el.name, 'parse_bad_control');
                    key = el.type + ':' + el.name.replace(/(?:_choice\d+|\[\d*\])$/, '');
                }
                if (!groups.has(key)) groups.set(key, []);
                groups.get(key).push(el);
            }
            for (const group of groups.values()) fields.push(field(group, box, type));
        }
        ensure(fields.length > 0, 'parse_no_controls');
        ensure(fields.length <= 128, 'parse_too_many_slots');
        for (const f of fields) ensure(f.options.size <= 128, 'parse_too_many_options');
        return fields;
    }
    function unknown(node, qtype, ref, reason) {
        const fieldSchema = {};
        for (const el of all(node, '.formulation :is(input,textarea,select,img,option)')) {
            if (isInsideStick(el) || el.type === 'hidden') continue;
            const key =
                { IMG: 'images', OPTION: 'options', SELECT: 'select', TEXTAREA: 'textarea' }[el.tagName] ||
                (['radio', 'checkbox', 'text', 'number'].includes(el.type) ? el.type : 'other');
            fieldSchema[key] = Math.min(10000, (fieldSchema[key] || 0) + 1);
        }
        return digest([qtype, reason, fieldSchema]).then((structureHash) => ({
            ref,
            qtype,
            reason,
            fieldSchema,
            structureHash,
            domSkeleton: runtime?.buildDomSkeleton(node),
        }));
    }
    function isSubmittableOrderingHidden(input, qNode) {
        if (!input || !qNode || !qNode.contains(input)) return false;
        if (!String(input.name || '').trim()) return false;
        if (input.disabled || input.matches(':disabled,[readonly],[aria-disabled=true]')) return false;
        const form = qNode.closest('form');
        if (!form || input.form !== form) return false;
        return true;
    }
    function resolveOrderingHiddenBinding(box, items, qNode = box) {
        if (!box || !items?.length) return null;
        const hiddenInputs = all(
            box,
            'input[type=hidden][name*="_response_"],input[type=hidden][id*="_response_"]',
        ).filter((inp) => !inp.matches(':disabled,[readonly],[aria-disabled=true]'));
        if (hiddenInputs.length !== 1) return null;
        const input = hiddenInputs[0];
        if (!isSubmittableOrderingHidden(input, qNode)) return null;
        const raw = String(input.value || '').trim();
        if (!raw) return null;
        const tokens = raw.split(',').map((s) => s.trim());
        if (tokens.length !== items.length || tokens.some((t) => !t) || new Set(tokens).size !== tokens.length) {
            return null;
        }
        const domIds = items.map((li) => String(li.id || '').trim());
        if (domIds.every(Boolean) && new Set(domIds).size === items.length && same(tokens, domIds)) {
            return { input, idMode: 'id' };
        }
        const domDataIds = items.map((li) => String(li.dataset?.id || '').trim());
        if (domDataIds.every(Boolean) && new Set(domDataIds).size === items.length && same(tokens, domDataIds)) {
            return { input, idMode: 'data-id' };
        }
        return null;
    }
    function snapshot(q) {
        return q.fields.flatMap((f) =>
            f.elements.map((el) =>
                ['checkbox', 'radio'].includes(f.kind)
                    ? checked(el)
                    : f.kind === 'order'
                      ? [valueOf(f), f.orderInput ? f.orderInput.value : null]
                      : el.value,
            ),
        );
    }
    function readStemText(box, qtype, fields) {
        if (['stack', 'wordselect', 'ddmatch', 'ddimageortext'].includes(qtype)) {
            const stem = box.cloneNode(true);
            all(stem, '.validationerror,.stackinputfeedback,.stackvalidation,.im-controls,.d-none,.rightanswer').forEach((el) => el.remove());
            if (qtype === 'wordselect') all(stem, 'input').forEach((el) => el.remove());
            if (qtype === 'stack') {
                for (const el of all(stem, 'input,select,textarea')) {
                    if (el.type === 'hidden' || !/(?:^|_)ans[a-zA-Z0-9]*$/.test(el.name)) el.remove();
                    else if (el.matches('textarea')) el.replaceWith(' □ ');
                }
            }
            if (qtype === 'ddmatch') {
                all(stem, 'table.answer,.answer table,.ddmatch-table,.matchorigin,.draghome').forEach((el) => el.remove());
            }
            if (qtype === 'ddimageortext') {
                const backgrounds = all(stem, 'img.dropbackground');
                ensure(backgrounds.length === 1 && backgrounds[0].getAttribute('src'), 'parse_bad_image');
                const background = readText(backgrounds[0], null, 'stem', stem);
                all(stem, '.dropbackground,.draghomes,.dropzones,.dragitems').forEach((el) => el.remove());
                stem.append(' ' + background);
            }
            return readText(stem, null, 'stem', stem);
        }
        const qtext = box.querySelector('.qtext');
        if (qtype === 'gapselect' && qtext && !qtext.querySelector('select') && box.querySelector('.ablock select, .answer select')) {
            return readText(box, null, 'stem', box);
        }
        if (qtext) {
            try {
                return readText(qtext, qtype === 'multianswer' ? fields : null, 'stem', box);
            } catch (err) {
                if (isHardMediaOrPiiError(err)) throw err;
            }
        }
        if (slotTypes.includes(qtype)) {
            return readText(box, qtype === 'multianswer' ? fields : null, 'stem', box);
        }
        const clone = box.cloneNode(true);
        all(
            clone,
            '.answer, .qtype_multichoice_clearchoice, .prompt, .im-controls, .validationerror, h4.accesshide, input, select, textarea',
        ).forEach((el) => el.remove());
        try {
            return readText(clone, null, 'stem', clone);
        } catch (err) {
            if (isHardMediaOrPiiError(err)) throw err;
            const promptEl = box.querySelector('.ablock .prompt, .prompt');
            ensure(promptEl, 'parse_no_stem');
            return readText(promptEl, null, 'stem', box);
        }
    }
    async function parseQuestion(node, index = 0) {
        const qtype = typeOf(node);
        if (skip.has(qtype)) return null;
        const slot = node.id.match(/^question-\d+-(\d{1,20})$/)?.[1] ||
            node.querySelector('[name^="q"][name*=":"]')?.name?.match(/^q\d+:(\d{1,20})_/)?.[1];
        const page = new URL(node.ownerDocument.URL).searchParams.get('page') || '0';
        let ref = slot ? 's' + slot : 'p' + page.replace(/\D/g, '').slice(0, 10) + '_' + (index + 1);
        const failed = async (reason, candidate) => {
            const diagnostic = await unknown(node, qtype, ref, reason);
            failures.set(diagnostic, { node, candidate });
            return { unknown: diagnostic };
        };
        if (!supported.includes(qtype)) return failed('unsupported');
        try {
            const box = node.querySelector('.formulation');
            ensure(box, 'parse_no_formulation');
            ensure(!isExcludedTextRoot(box, node) && !isExcludedTextRoot(node, node), 'parse_no_formulation');
            const fields = controls(box, qtype);
            let stem, overLimit = false;
            try {
                stem = readStemText(box, qtype, fields);
            } catch (error) {
                if (!error.stem || error.reason !== 'parse_stem_too_long') throw error;
                stem = error.stem;
                overLimit = true;
            }
            const segments = splitStemSegments(stem);
            const slots = [],
                schema = [],
                values = new Set();
            for (const [i, f] of fields.entries()) {
                if (slotTypes.includes(qtype)) {
                    f.slot = 'p' + (i + 1);
                }
                if (qtype === 'ddmatch') f.slot = 's' + (i + 1);
                if (f.slot) slots.push(f.slot);
                if (f.context) segments.push(f.context);
                const labels = [...(f.kind === 'drag' ? f.options.values() : f.options.keys())].sort(compare);
                labels.forEach((label) => values.add(label));
                schema.push(f.blankToken ? [f.kind, labels, { blank: f.blankToken }] : [f.kind, labels]);
            }
            ensure(new Set(slots).size === slots.length, 'parse_dup_rows');
            // A flat allowlist cannot describe mixed CAS text and dropdown answers.
            // Keep each dropdown's labels bound into the ordered variant instead.
            const options = qtype === 'stack' && fields.some((f) => !f.options.size)
                ? [] : [...values].sort(compare);
            ensure(segments.length <= 128, 'parse_too_many_slots');
            ensure(options.length <= 128, 'parse_too_many_options');
            const multi = qtype === 'wordselect' || (choices.includes(qtype) && fields[0].kind === 'checkbox');
            const variant = await digest([segments, schema]);
            const fingerprint = await digest([
                PROFILE,
                qtype,
                segments,
                multi ? { multi, slots } : slots,
                options,
                variant,
            ]);
            const questionKey = 'mq2_' + (await digest([fingerprint, null]));
            if (!slot) ref += "_" + questionKey.slice(4, 28);
            const question = { qtype, segments, options, slots, multi, variant, fingerprint, questionKey };
            const q = { node, ref, fields, question, promptHash: await digest(segments) };
            q.selected = selectedOf(q);
            const rules = rulesFor(node);
            if (rules && (fields.some(f => f.options.size > rules.limits.maxOptions)))
                return failed('parse_too_many_options', q);
            const failure = overLimit ? 'parse_stem_too_long' : rules?.failure(question, fields.length);
            if (failure) return failed(failure, q);
            q.initial = snapshot(q);
            return q;
        } catch (err) {
            const reason =
                err instanceof ParseError && /^[a-z][a-z0-9_-]{0,63}$/.test(err.reason)
                    ? err.reason
                    : 'parse_failed';
            return failed(reason);
        }
    }
    // Keep references to failed DOM nodes out of wire DTOs and ordinary attempt/query paths.
    function quarantineItem(diagnostic, attemptRef, revision = Date.now()) {
        const { node, candidate } = failures.get(diagnostic) || {};
        const { reason, qtype, ref } = diagnostic;
        if (!node?.isConnected || matchPage(node.ownerDocument.URL, node.ownerDocument) !== 'review' ||
            !['parse_stem_too_long', 'parse_too_many_options', 'parse_too_many_slots',
              'parse_dup_options', 'parse_no_options', 'unsupported'].includes(reason)) return null;
        const box = node.querySelector('.formulation');
        if (!box || isExcludedTextRoot(box, node) || isExcludedTextRoot(node, node) ||
            box.querySelector('input[type=password],pre code,.editor_atto_content,[contenteditable=true]') ||
            all(box, 'input:not([type=hidden]),textarea').some(el => el.value &&
                (!validInput(el.value) || rulesFor(node)?.blocked(el.value, false)))) return null;
        let q = candidate;
        if (!q) {
            // Unknown plugins can only reuse the simple choice layout. Never infer answers from IDs.
            if (box.querySelector('select,textarea,input:not([type=radio]):not([type=checkbox])' +
                ':not([type=hidden]):not([type=submit]):not([type=button]):not([type=reset])')) return null;
            const inputs = all(box, 'input[type=radio],input[type=checkbox]')
                .filter(el => el.value !== '-1' && visibleControl(el, box));
            const kind = inputs[0]?.type;
            if (!kind || inputs.length > 128 || inputs.some(el => el.type !== kind || el.name !== inputs[0].name ||
                isExcludedTextRoot(el.parentElement, box))) return null;
            const options = new Map(), selected = [];
            for (const el of inputs) {
                let label;
                try {
                    label = labelOf(el, box, true);
                } catch (error) {
                    if (error.reason !== 'parse_no_options') throw error;
                    label = clean(el.getAttribute('aria-label') || '');
                    if (!validInput(label)) return null;
                }
                if (options.has(label)) return null;
                if (checked(el)) selected.push(label);
                options.set(label, el);
            }
            if (options.size !== inputs.length) return null;
            const multi = kind === 'checkbox';
            if (!multi && selected.length > 1) return null;
            const fields = [{ kind, options, elements: inputs, el: inputs[0] }];
            const segments = splitStemSegments(readStemText(box, qtype, fields));
            q = { node, fields, ref, selected: selected.length ? (multi ? selected.sort(compare) : selected[0]) : null,
                question: { qtype, segments, multi, slots: [], options: [...options.keys()].sort(compare) } };
        }
        if (q.fields.some(f => f.blankToken)) return null; // No third schema element in protocol v1.
        const evidence = extractReviewEvidence(q).find(e => e.scope !== 'slot' && e.verdict === 'correct');
        if (!evidence) return null;
        const schema = q.fields.map(f => [f.kind, [...(f.kind === 'drag' ? f.options.values() : f.options.keys())].sort(compare)]);
        return runtime.quarantine({ ...q, attemptRef, slot: ref, revision }, evidence.response ?? q.selected,
            PROFILE, reason, node, schema);
    }

    async function parseQuestions(doc) {
        return (await Promise.all(nodes(doc).map(parseQuestion))).filter(Boolean);
    }
    // Match entire labels first. Commas may occur inside a label. Refuse ambiguous
    // decompositions, and cap work on adversarial option sets.
    function listedAnswers(text, options) {
        let budget = 1024;
        const solutions = [];
        function visit(rest, picked) {
            if (--budget < 0 || solutions.length > 1) return;
            for (const label of options) {
                if (!rest.startsWith(label) || picked.includes(label)) continue;
                if (rest === label) solutions.push([...picked, label]);
                else {
                    const tail = rest.slice(label.length);
                    const separator = tail.match(/^[,;]\s*/);
                    if (separator) visit(tail.slice(separator[0].length), [...picked, label]);
                }
            }
        }
        visit(text, []);
        return budget >= 0 && solutions.length === 1 ? solutions[0] : [];
    }
    const RIGHT_ANSWER_PREFIX_RE =
        /^(?:the\s+)?(?:correct\s+answers?(?:\s+(?:is|are))?|(?:правильны[ей]|верны[ей])\s+ответ[ы]?|правильна\s+відповідь|дұрыс\s+жауап)\s*[:—–-]?\s*/iu;
    function matchArrowPairs(text, fields) {
        // Deterministically decompose "context1 → opt1, context2 → opt2" (even if commas occur inside labels)
        // using the exact known field contexts and allowed option sets.
        const fieldPairs = fields.map((f) => ({
            slot: f.slot,
            context: f.context,
            opts: [...(f.kind === 'drag' ? f.options.values() : f.options.keys())],
        }));
        let budget = 2048;
        const solutions = [];
        function visit(rest, usedSlots, map) {
            if (--budget < 0 || solutions.length > 1) return;
            const trimmed = rest.trim();
            if (!trimmed) {
                if (usedSlots.size === fieldPairs.length) solutions.push({ ...map });
                return;
            }
            for (const fp of fieldPairs) {
                if (usedSlots.has(fp.slot)) continue;
                if (!trimmed.startsWith(fp.context)) continue;
                const afterCtx = trimmed.slice(fp.context.length);
                const arrow = afterCtx.match(/^\s*(?:→|->|—>)\s*/);
                if (!arrow) continue;
                const afterArrow = afterCtx.slice(arrow[0].length);
                for (const opt of fp.opts) {
                    if (!afterArrow.startsWith(opt)) continue;
                    const tail = afterArrow.slice(opt.length);
                    if (!tail || /^\.?$/.test(tail)) {
                        usedSlots.add(fp.slot);
                        map[fp.slot] = opt;
                        if (usedSlots.size === fieldPairs.length) solutions.push({ ...map });
                        delete map[fp.slot];
                        usedSlots.delete(fp.slot);
                    } else {
                        const sep = tail.match(/^\s*[,;\n]\s*/);
                        if (sep) {
                            usedSlots.add(fp.slot);
                            map[fp.slot] = opt;
                            visit(tail.slice(sep[0].length), usedSlots, map);
                            delete map[fp.slot];
                            usedSlots.delete(fp.slot);
                        }
                    }
                }
            }
        }
        visit(text, new Set(), {});
        return budget >= 0 && solutions.length === 1 ? solutions[0] : null;
    }
    function isExclusiveFieldContainer(container, field, box) {
        if (!container || container === box || container.matches?.('.qtext,.formulation')) return false;
        const ctrls = all(container, 'select,input:not([type=hidden]),textarea');
        return ctrls.length > 0 && ctrls.every((el) => field.elements.includes(el));
    }
    function findExclusiveClozeContainer(field, box) {
        const candidates = [
            field.el.closest('.subquestion,.subq,.answerfield'),
            field.el.closest('td'),
            field.el.parentElement,
        ].filter(Boolean);
        for (const cand of candidates) {
            if (isExclusiveFieldContainer(cand, field, box)) return cand;
        }
        return null;
    }
    function extractFeedbackLinesFromHtml(html, doc) {
        try {
            const tpl = doc.createElement('template');
            tpl.innerHTML = html;
            all(
                tpl.content,
                'script,style,noscript,.grade,.info,.accesshide,.sr-only,.visually-hidden',
            ).forEach((el) => el.remove());
            for (const br of all(tpl.content, 'br')) br.replaceWith('\n');
            for (const blk of all(tpl.content, 'p,div,li,tr')) {
                blk.prepend('\n');
                blk.append('\n');
            }
            return String(tpl.content.textContent || '')
                .split(/\r?\n/)
                .map((line) => clean(line))
                .filter(Boolean);
        } catch {
            return [];
        }
    }
    function extractFeedbackLinesFromNode(node, doc) {
        try {
            return extractFeedbackLinesFromHtml(node.innerHTML || '', doc);
        } catch {
            const t = clean(node.textContent || '');
            return t ? [t] : [];
        }
    }
    const CLOZE_SLOT_RIGHT_LINE_RE =
        /^(?:(?:the\s+)?correct\s+answer(?:\s+is)?|(?:правильный|верный)\s+ответ|правильна\s+відповідь|дұрыс\s+жауап)\s*:\s*(.+)$/iu;
    function extractClozeSlotRightAnswer(field, sub, doc) {
        if (!sub || field.kind === 'checkbox') return null;
        const lineSources = [];
        for (const fb of all(sub, '.feedbackspan,.rightanswer')) {
            const lines = extractFeedbackLinesFromNode(fb, doc);
            if (lines.length) lineSources.push(lines);
        }
        for (const trig of all(sub, '[data-content],[data-bs-content]')) {
            const html = trig.getAttribute('data-content') || trig.getAttribute('data-bs-content') || '';
            if (!html) continue;
            const lines = extractFeedbackLinesFromHtml(html, doc);
            if (lines.length) lineSources.push(lines);
        }
        const candidates = new Set();
        for (const lines of lineSources) {
            for (const line of lines) {
                if (/\bincorrect\s+answer\b/iu.test(line)) continue;
                const m = line.match(CLOZE_SLOT_RIGHT_LINE_RE);
                if (!m) continue;
                if (lines.slice(lines.indexOf(line) + 1).some(next =>
                    !/^(?:Баллов|Баллы|Оценка|Marks?)\s*:?\s*\d/iu.test(next))) return null;
                let ans = clean(m[1])
                    .replace(/\s*(?:Баллов|Баллы|Оценка)\s*:\s*\d+(?:[.,]\d+)?\s+(?:из|з)\s+\d+(?:[.,]\d+)?.*$/iu, '')
                    .replace(/\s*Mark\s+\d+(?:[.,]\d+)?\s+out\s+of\s+\d+(?:[.,]\d+)?.*$/iu, '')
                    .trim();
                if (!ans || hasSecret(ans)) return null;
                if (field.options.size) {
                    if (field.options.has(ans)) {
                        candidates.add(ans);
                        continue;
                    }
                    const noDot = ans.replace(/\.$/, '').trim();
                    if (noDot && field.options.has(noDot)) {
                        candidates.add(noDot);
                        continue;
                    }
                    return null;
                }
                // Free-text Cloze answer: reject multi-sentence prose/explanations (any case), secrets, emails, wildcards.
                if (/[*\n]|[.!?]\s+\S/u.test(ans) || !validInput(ans)) return null;
                candidates.add(ans);
            }
        }
        return candidates.size === 1 ? [...candidates][0] : null;
    }
    function extractClozeCompleteReference(q) {
        if (q.question.qtype !== 'multianswer' || !q.fields.length) return null;
        const doc = q.node.ownerDocument;
        const box = q.node.querySelector('.formulation');
        if (!box) return null;
        const map = {};
        const usedContainers = new Set();
        let usedSubRightAnswer = false;
        for (const f of q.fields) {
            if (!f.slot) return null;
            const sub = findExclusiveClozeContainer(f, box);
            if (!sub || usedContainers.has(sub)) return null;
            usedContainers.add(sub);
            const isNonCorrect = hasNonCorrectIndicator(sub);
            const isCorrect =
                (f.el.matches('.correct') ||
                    Boolean(sub.matches('.correct')) ||
                    Boolean(
                        sub.querySelector(
                            '.feedbackspan.correct,.feedbackspan .correct,.icon.text-success,img[src*="/grade_correct"]',
                        ),
                    ) ||
                    Boolean(f.el.nextElementSibling?.matches('.feedbackspan.correct')));
            const val = valueOf(f);
            if (isCorrect && isNonCorrect) return null;
            if (isCorrect && val != null) {
                map[f.slot] = val;
                continue;
            }
            const refVal = extractClozeSlotRightAnswer(f, sub, doc);
            if (refVal != null) {
                map[f.slot] = refVal;
                usedSubRightAnswer = true;
                continue;
            }
            return null;
        }
        return usedSubRightAnswer && Object.keys(map).length === q.fields.length ? map : null;
    }
    function reference(q, el) {
        const { qtype, multi, options, slots } = q.question;
        if (qtype === 'stack') return null; // CAS feedback is not necessarily a literal input.
        const entries = all(el, 'li');
        if (['ddmatch', 'match', 'randomsamatch'].includes(qtype) && !entries.some((n) => n.hasAttribute('data-slot'))) {
            // Accept complete, explicit stem → option lists only. Never infer
            // bindings from order or accept unbound prose feedback.
            if (entries.length) {
                const rows = entries.map((n) => readText(n, null, 'option', el));
                if (rows.length !== slots.length) return null;
                const map = {};
                for (const row of rows) {
                    const parts = row.split(/\s*(?:→|->|—>)\s*/);
                    const f = q.fields.find((field) => field.context === parts[0]);
                    const opts = f ? [...(f.kind === 'drag' ? f.options.values() : f.options.keys())] : [];
                    if (parts.length !== 2 || !f || map[f.slot] || !opts.includes(parts[1])) return null;
                    map[f.slot] = parts[1];
                }
                return map;
            }
            const rawProse = readText(el);
            const stripped = rawProse.replace(RIGHT_ANSWER_PREFIX_RE, '');
            if (!/(?:→|->|—>)/.test(stripped)) return null;
            return matchArrowPairs(stripped, q.fields);
        }
        if (slots.length) {
            // Only explicit, complete slot bindings are safe. Prose feedback is not a map.
            const map = {};
            for (const f of q.fields) {
                const part = entries.filter((n) => n.dataset.slot === f.slot);
                if (part.length !== 1) return null;
                if (qtype === 'multianswer' && part[0].querySelector('br')) return null;
                const value = readText(part[0], null, 'option', el);
                if (
                    f.kind === 'checkbox' ||
                    (f.options.size &&
                        !(f.kind === 'drag' ? [...f.options.values()].includes(value) : f.options.has(value)))
                )
                    return null;
                map[f.slot] = value;
            }
            return entries.length === slots.length ? map : null;
        }
        const prose = readText(el);
        if (qtype === 'truefalse') {
            const label = prose
                .replace(RIGHT_ANSWER_PREFIX_RE, '')
                .replace(/\.$/, '')
                .trim()
                .replace(/^(?:'([^']+)'|"([^"]+)"|«([^»]+)»|“([^”]+)”)$/u, '$1$2$3$4')
                .trim();
            return boolean(label);
        }
        const text = prose.replace(
            /^(?:the\s+)?(?:correct\s+answers?(?:\s+(?:is|are))?|(?:правильны[ей]|верны[ей])\s+ответ[ы]?|правильна\s+відповідь|дұрыс\s+жауап)\s*:\s*/iu,
            '',
        );
        if (!valid(text)) return null;
        if (qtype === 'shortanswer') {
            if (el.querySelector('br,p,div,li') || text === prose || /[*\n]/.test(text)) return null;
            // Moodle collapses whitespace in prose. Preserve the exact graded input.
            if (typeof q.selected === 'string' && clean(q.selected) === text && q.selected !== text)
                return null;
            if (!validInput(text)) return null;
        }
        if (qtype === 'ordering' || multi) {
            let answers = entries.length ? entries.map(readText) : listedAnswers(text, options);
            if (!answers.length && !entries.length && text.endsWith('.')) {
                answers = listedAnswers(text.replace(/\.$/, '').trim(), options);
            }
            if (!answers.length) return null;
            if (new Set(answers).size !== answers.length || !answers.every((v) => options.includes(v)))
                return null;
            if (qtype === 'ordering') return answers.length === options.length ? answers : null;
            return answers.sort(compare);
        }
        if (choices.includes(qtype)) {
            if (options.includes(text)) return text;
            const trimmedDot = text.replace(/\.$/, '').trim();
            return trimmedDot && options.includes(trimmedDot) ? trimmedDot : null;
        }
        if (numericTypes.includes(qtype)) {
            if (q.fields.length > 1) {
                const unit = options.filter((u) => text.endsWith(' ' + u));
                if (unit.length !== 1) return null;
                const literal = text.slice(0, -unit[0].length).trim();
                const pair = canonical([literal, unit[0]]);
                return valid(pair) && /^[-+]?\d+(?:[.,]\d+)?(?:e[+-]?\d+)?$/i.test(literal) ? pair : null;
            }
            if (!/^[-+]?\d+(?:[.,]\d+)?(?:e[+-]?\d+)?$/i.test(text)) return null;
        }
        return /[*\n]/.test(text) ? null : text;
    }
    const GRADE_RATIO_SEP_RE = /\d\s*(?:из|out of|\/|of|з|ішінен|ден|дан|von|sur|de)\s*[-+−]?\d/iu;
    const GRADE_HIDDEN_MARKS_RE =
        /^(?:(?:marked\s+)?out\s+of|отмечено\s+из|макс(?:имальный|\.?)\s*балл|балл(?:ов|ы)?\s+из|балл|оценка\s+из|из\s+макс\.?)\s*:?\s*\d+(?:[.,]\d+)?$/iu;
    const STATE_NEGATIVE_RE = /(?:неверно|неправильно|incorrect|wrong|частично|partially|не заверш|not yet|not answered|ответ сохран[её]н|answer saved|требует оценки|requires grading)/iu;
    const LOCAL_NON_CORRECT_SELECTOR =
        '.incorrect,.partiallycorrect,.notanswered,.notyetanswered,.invalid,img[src*="grade_incorrect" i],img[src*="grade_partiallycorrect" i],img[src*="/i/invalid" i],img[src*="/i/caution" i],.questioncorrectnessicon[src*="incorrect" i],.questioncorrectnessicon[src*="partiallycorrect" i]';
    const ICON_NEGATIVE_ALT_RE =
        /^(?:неверно|неправильно|частично\s+верно|частично\s+правильно|incorrect|partially\s+correct|wrong|not\s+answered)$/iu;
    function hasNonCorrectIndicator(container) {
        if (!container) return false;
        for (const el of [container, ...all(container, '.text-danger,.text-warning')]) {
            if (el.matches('.text-danger,.text-warning') &&
                el.closest('.outcome,.feedback,.specificfeedback,.generalfeedback,.rightanswer,.feedbackspan,.subquestion .icon,.ablock .icon,.answer .icon,.validationerror'))
                return true;
        }
        if (container.matches?.(LOCAL_NON_CORRECT_SELECTOR)) return true;
        if (container.querySelector(LOCAL_NON_CORRECT_SELECTOR)) return true;
        for (const el of all(
            container,
            'img[alt],img[title],.icon[title],.icon[aria-label],.questioncorrectnessicon[alt],.questioncorrectnessicon[title]',
        )) {
            const label = clean(el.getAttribute('alt') || el.getAttribute('title') || el.getAttribute('aria-label') || '');
            if (label && ICON_NEGATIVE_ALT_RE.test(label)) return true;
        }
        return false;
    }
    function extractReviewEvidence(q) {
        const { node, question, selected } = q;
        const primary = all(node, '.outcome .rightanswer,.content > .rightanswer,:scope > .rightanswer');
        const refs = (primary.length ? primary : extras(node, 'RightAnswer')).filter(
            (el) =>
                !hasExcludedAncestorInsideBox(
                    el,
                    node,
                    '[hidden],.d-none,[aria-hidden=true],.profile,[data-userid],.fullname,.username,.usertext,a[href*="/user/"]',
                ),
        );
        if (refs.length > 1) return [];
        const isNotAnsweredWithRef =
            node.matches('.notanswered') && !node.matches('.notyetanswered,.answersaved,.ungraded,.needsgrading,.invalid,.incomplete,.todo') && refs.length === 1;
        if (
            !isNotAnsweredWithRef &&
            node.matches(
                '.notyetanswered,.notanswered,.incomplete,.invalid,.todo,.ungraded,.needsgrading,.answersaved',
            )
        )
            return [];
        const marks = ['correct', 'incorrect', 'partiallycorrect'].filter((c) =>
            node.classList.contains(c) || node.querySelector('.info .state.' + c));
        const correct = rulesFor(node)?.extra('Correct');
        if (!marks.length && correct && (node.matches(correct) || extras(node, 'Correct').some(el =>
            el.closest('.info,.outcome') && !el.closest('[hidden],.d-none,[aria-hidden=true]')))) marks.push('correct');
        if (marks.length > 1) return [];
        const gradeEls = all(node, '.info .grade');
        if (gradeEls.length > 1) return [];
        const [gradeEl] = gradeEls;
        const gradeText = clean(gradeEl?.textContent || '');
        const nums = gradeText
            ? gradeText
                  .match(/[-+−]?\d+(?:[.,]\d+)?/g)
                  ?.map((s) => Number(s.replace(',', '.').replace('−', '-')))
            : null;
        if (nums?.length === 2 && !GRADE_RATIO_SEP_RE.test(gradeText)) return [];
        if (nums?.length > 2 || (nums?.length === 2 && (nums[1] <= 0 || nums[0] < 0 || nums[0] > nums[1])))
            return [];
        if (nums?.some(n => !Number.isFinite(n))) return [];
        const ratio = nums?.length === 2 ? nums[0] / nums[1] : null;
        // The service validates verdicts against exact grade endpoints.
        const grade = ratio === null ? null : ratio >= 0.999 ? 1 : ratio <= 0.001 ? 0 : ratio;
        const [state] = marks;
        const expected = grade === 1 ? 'correct' : grade === 0 ? 'incorrect' : 'partiallycorrect';
        if (grade !== null && state && state !== expected) return [];
        const stateText = all(node, '.info .state').map(el => clean(el.textContent)).join(' ');
        const unanswered = /нет ответа|без оценки|не отвечен|not (?:yet )?answered|ungraded|not graded|requires grading|требует оценки|answer saved|ответ сохран[её]н/iu.test(stateText + ' ' + gradeText);
        if (unanswered && !refs.length) return [];
        const inferred = !state && grade !== null && !isNotAnsweredWithRef && !unanswered &&
            context(node.ownerDocument.URL)?.stage === 'review' && selected != null &&
            canonical(selectedOf(q)) === canonical(selected);
        const hasLocalNonCorrectSignal = all(node, '.formulation,.outcome,.feedback,.specificfeedback,.generalfeedback,.rightanswer,.validationerror').some(hasNonCorrectIndicator);
        if ((state === 'correct' || (inferred && grade === 1)) && hasLocalNonCorrectSignal) return [];
        const marksGenuinelyHidden =
            !gradeText || (nums?.length === 1 && GRADE_HIDDEN_MARKS_RE.test(gradeText));
        if (grade === 1 && STATE_NEGATIVE_RE.test(stateText)) return [];
        if (inferred && grade === 0 && node.querySelector('.outcome.correct,.outcome.partiallycorrect,.feedback.correct,.feedback.partiallycorrect')) return [];
        if (inferred && grade !== 1 && /^(?:верно|правильно|correct|right)[.!]?$/iu.test(stateText)) return [];
        if (inferred && grade === 0 && /частично|partially/iu.test(stateText)) return [];
        const hasAuthoritativeCorrectState =
            state === 'correct' &&
            grade === null &&
            marksGenuinelyHidden &&
            (!stateText || !STATE_NEGATIVE_RE.test(stateText));
        if (state === 'correct' && grade !== 1 && !hasAuthoritativeCorrectState && !refs.length) return [];
        const scope =
            question.multi || question.slots.length || question.qtype === 'ordering' ? 'group' : 'question';
        const evidence = [];
        // Moodle commonly describes a whole match/Cloze in prose. Only structured arrow pairs
        // or explicit slot lists are accepted; unbound prose never overrides graded responses.
        if (
            refs.length &&
            (['ddmatch', 'match', 'randomsamatch'].includes(question.qtype) ||
                !question.slots.length ||
                refs[0].querySelector('li[data-slot]'))
        ) {
            let response;
            try {
                response = reference(q, refs[0]);
            } catch {
                response = null;
            }
            // An unrecognized reference gives no evidence, but an independently
            // graded selection remains valid unless a parsed reference contradicts it.
            if (response != null) {
                const same = canonical(response) === canonical(selected);
                if (
                    selected !== null &&
                    ((state && same !== (state === 'correct')) || (grade !== null && same !== (grade === 1)))
                )
                    return [];
                evidence.push({ scope, kind: 'rightanswer', verdict: 'correct', response });
            }
        }
        // For partiallycorrect / incorrect Cloze (multianswer), assemble a complete N/N verified map
        // when EVERY slot is either locally .correct or explicitly given by its subquestion feedback.
        if (
            question.qtype === 'multianswer' &&
            !evidence.some((e) => e.kind === 'rightanswer') &&
            (state === 'partiallycorrect' || state === 'incorrect' || isNotAnsweredWithRef)
        ) {
            const clozeRef = extractClozeCompleteReference(q);
            if (clozeRef != null) {
                const same = selected !== null && canonical(clozeRef) === canonical(selected);
                if (!(selected !== null && state && same !== (state === 'correct'))) {
                    evidence.push({ scope: 'group', kind: 'rightanswer', verdict: 'correct', response: clozeRef });
                }
            }
        }
        if (unanswered || isNotAnsweredWithRef) return evidence;
        // Keep opaque or unbound reference prose from certifying a classless selection.
        if (inferred && refs.length && !evidence.length) return [];
        if (inferred)
            evidence.push({ scope, kind: 'grade', verdict: grade === 1 ? 'correct' : grade === 0 ? 'incorrect' : 'partial', grade });
        else if (selected !== null && state === 'correct' && grade === 1)
            evidence.push({ scope, kind: 'grade', verdict: 'correct', grade });
        else if (selected !== null && hasAuthoritativeCorrectState)
            evidence.push({ scope, kind: 'state', verdict: 'correct' });
        if (selected !== null && state === 'incorrect')
            evidence.push({ scope, kind: 'state', verdict: 'incorrect' });
        if (state === 'partiallycorrect') {
            if (selected !== null) evidence.push({ scope, kind: 'state', verdict: 'partial' });
            for (const field of q.fields) {
                if (!field.slot || evidence.length >= 64) continue;
                const row =
                    field.el.closest('tr') ||
                    field.el.closest('.control,.subquestion,.subq,.answerfield,.feedbackspan,.dropzone');
                const local =
                    field.el.matches('.correct') ||
                    row?.matches('.correct') ||
                    row?.querySelector('.feedbackspan.correct,.feedbackspan .correct') ||
                    field.el.nextElementSibling?.matches('.feedbackspan.correct');
                const value = valueOf(field);
                if (
                    local &&
                    value != null &&
                    !hasNonCorrectIndicator(field.el) &&
                    !hasNonCorrectIndicator(row)
                )
                    evidence.push({
                        scope: 'slot',
                        kind: 'feedback',
                        verdict: 'correct',
                        response: { [field.slot]: value },
                    });
            }
        }
        return evidence;
    }
    const uuid = () => {
        const bytes = root.crypto.getRandomValues(new Uint8Array(16));
        bytes[6] = (bytes[6] & 15) | 64;
        bytes[8] = (bytes[8] & 63) | 128;
        return hex(bytes).replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, '$1-$2-$3-$4-$5');
    };
    const answerKey = (q, response) => digest([q.question.qtype, q.question.variant, response]);
    const attemptRef = (ctx, salt) => digest([ctx.origin, ctx.prefix, ctx.id, salt]);
    function batch(scope, items) {
        return {
            scope,
            client: {
                extensionVersion: root.chrome?.runtime?.getManifest?.().version || '3.5.5',
                parserVersion: PARSER_VERSION,
                profileVersion: PROFILE,
            },
            items,
        };
    }
    function queryItem(q, mode = 'shadow') {
        return { ...q.question, ref: q.ref, eventId: uuid(), mode };
    }
    async function attemptItem(q, stage, attemptRef, revision = Date.now()) {
        const evidence = extractReviewEvidence(q);
        if (!evidence.length) return null;
        const item = {
            ref: q.ref,
            attemptRef,
            slot: q.ref,
            stage,
            question: q.question,
            selected: q.selected,
            evidence,
            revision,
        };
        // Local only. The service derives its own fingerprint with the actor HMAC.
        item.attemptFingerprint = await digest([
            attemptRef,
            q.ref,
            stage,
            q.question.questionKey,
            q.selected,
            evidence,
        ]);
        return item;
    }
    function applyEvent(q, hit, result, durationMs) {
        return {
            ref: q.ref,
            eventId: uuid(),
            questionKey: hit.matchedQuestionKey,
            mode: 'stick',
            matchSource: hit.matchSource,
            applied: result.applied,
            total: result.total,
            result: result.status,
            reason: result.reason,
            durationMs: Math.min(86400000, Math.max(0, Math.round(durationMs))),
        };
    }
    const same = (a, b) => canonical(a) === canonical(b);
    const ddwtosGroupOf = (el) => [...(el?.classList || [])].find((c) => /^group\d+$/.test(c)) || null;
    function resolveDdwtosDrop(q, field) {
        const box = q.node.querySelector('.formulation');
        if (!box || !field.placeClass) return null;
        const inputGroup = ddwtosGroupOf(field.el);
        const allDrops = all(box, '.drop.' + field.placeClass);
        if (allDrops.length !== 1) return null;
        const drop = allDrops[0];
        const dropGroup = ddwtosGroupOf(drop);
        if (inputGroup && dropGroup && inputGroup !== dropGroup) return null;
        if (field.groupClass) {
            if ((inputGroup && inputGroup !== field.groupClass) || (dropGroup && dropGroup !== field.groupClass))
                return null;
        }
        return drop;
    }
    function hasDdwtosHomeForChoice(q, field, choiceId) {
        const box = q.node.querySelector('.formulation');
        if (!box || !choiceId) return false;
        const drop = resolveDdwtosDrop(q, field);
        if (!drop) return false;
        const inputGroup = ddwtosGroupOf(field.el);
        const dropGroup = ddwtosGroupOf(drop);
        const effectiveGroup = inputGroup || dropGroup || field.groupClass || null;
        const allHomes = all(box, '.draghome[class*="choice"]:not(.dragplaceholder)');
        const homeGroups = new Set(allHomes.map(ddwtosGroupOf).filter(Boolean));
        if (!effectiveGroup && homeGroups.size > 1) return false;
        return all(box, '.draghome.choice' + choiceId + ':not(.dragplaceholder)').some((h) => {
            const hg = ddwtosGroupOf(h);
            return effectiveGroup ? hg === effectiveGroup : true;
        });
    }
    function isQuestionManualOnly(q) {
        if (!q?.question) return true;
        const qtype = q.question.qtype;
        if (manualOnly.includes(qtype)) return true;
        if (qtype === 'ordering') {
            const f = q.fields?.[0];
            return !(f?.orderInput && f?.orderIdMode && isSubmittableOrderingHidden(f.orderInput, q.node));
        }
        if (qtype === 'ddwtos') {
            return !q.fields?.length || q.fields.some((f) => !resolveDdwtosDrop(q, f));
        }
        return false;
    }
    const placedChips = new WeakMap();
    function nativePlacedChip(drop) {
        const ownChip = placedChips.get(drop);
        return [...drop.querySelectorAll('.placed')].find(chip => chip !== ownChip);
    }
    function syncDdwtosDropVisual(q, field, choiceId) {
        const drop = resolveDdwtosDrop(q, field);
        if (!drop) return false;
        const prev = placedChips.get(drop);
        if (prev) prev.remove();
        const normalizedId = String(choiceId || '').trim();
        if (!normalizedId || normalizedId === '0') return true;
        const label = field.options.get(normalizedId);
        if (!label) return false;
        if (!nativePlacedChip(drop)) {
            const chip = q.node.ownerDocument.createElement('span');
            placedChips.set(drop, chip);
            chip.className = 'placed';
            chip.textContent = label;
            drop.appendChild(chip);
        }
        return true;
    }
    function reconcileDdwtosNativeVisual(q, field) {
        const drop = resolveDdwtosDrop(q, field);
        if (!drop) return;
        const nativePlaced = nativePlacedChip(drop);
        const ownChip = placedChips.get(drop);
        if (nativePlaced && ownChip) ownChip.remove();
    }
    function validSelection(q, response) {
        try {
            const values = q.question.slots.length ? q.question.slots.map(slot => response[slot]) : [response];
            if (values.length !== q.fields.length || (q.question.slots.length &&
                Object.keys(response).length !== values.length)) return false;
            return q.fields.every((field, i) => {
                const value = values[i];
                const options = field.kind === 'drag' ? new Set(field.options.values()) : field.options;
                if (['order', 'checkbox'].includes(field.kind))
                    return Array.isArray(value) && value.length > 0 && new Set(value).size === value.length &&
                        (field.kind !== 'order' || value.length === options.size) && value.every(v => options.has(v));
                return typeof value === 'string' && options.has(value);
            });
        } catch { return false; }
    }
    function plan(q, response) {
        let parts = [response];
        if (q.question.slots.length) {
            ensure(response && same(Object.keys(response).sort(), [...q.question.slots].sort()));
            parts = q.fields.map((f) => response[f.slot]);
        } else if (q.fields.length === 2) {
            parts = JSON.parse(response);
            ensure(Array.isArray(parts) && parts.length === 2);
        }
        const target = [];
        for (const [i, f] of q.fields.entries()) {
            const v = parts[i];
            if (f.kind === 'drag') {
                ensure(q.question.qtype === 'ddwtos' && typeof v === 'string');
                const found = [...f.options.entries()].find(([, label]) => label === v);
                ensure(found && /^[1-9]\d*$/.test(found[0]));
                target.push(found[0]);
            } else if (f.kind === 'order') {
                ensure(
                    Array.isArray(v) &&
                        v.length === f.options.size &&
                        new Set(v).size === v.length &&
                        v.every((label) => f.options.has(label)),
                );
                target.push(v);
            } else if (f.kind === 'checkbox') {
                ensure(
                    Array.isArray(v) &&
                        v.length &&
                        v.every((s) => f.options.has(s)) &&
                        new Set(v).size === v.length,
                );
                for (const s of f.options.keys()) target.push(v.includes(s));
            } else if (f.kind === 'radio') {
                ensure(f.options.has(v));
                for (const s of f.options.keys()) target.push(s === v);
            } else if (f.options.size) {
                const option = f.options.get(v);
                ensure(
                    option &&
                        !option.disabled &&
                        [...f.el.options].filter((o) => o.value === option.value).length === 1,
                );
                target.push(option.value);
            } else {
                ensure(valid(v) && (f.el.maxLength < 0 || v.length <= f.el.maxLength));
                if (f.kind === 'number') ensure(/^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(v));
                target.push(v);
            }
        }
        return target;
    }
    function write(el, v) {
        if (typeof v === 'boolean' && !el.matches('input')) {
            if (checked(el) !== v) el.click();
            return;
        }
        const prop = typeof v === 'boolean' ? 'checked' : 'value';
        if (el[prop] === v) return;
        if (prop === 'checked' && (v || el.type === 'checkbox')) {
            el.click();
            return;
        }
        const win = el.ownerDocument.defaultView;
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), prop).set.call(el, v);
        for (const name of ['input', 'change']) el.dispatchEvent(new win.Event(name, { bubbles: true }));
    }
    async function applyOrderingAnswer(q, response, live, fail, beforeWrite) {
        const total = q.fields.length;
        const f = q.fields[0];
        const listEl = f.el;
        const hiddenInput = f.orderInput;
        const idMode = f.orderIdMode;
        if (!hiddenInput || !idMode) {
            return fail('manual_only');
        }
        const hiddenLive = () => live() && isSubmittableOrderingHidden(hiddenInput, q.node);
        if (!hiddenLive()) return fail('unavailable');
        const win = listEl.ownerDocument.defaultView;
        const beforeItems = all(listEl, ':scope > li');
        const beforeLabels = beforeItems.map(readText);
        const byLabel = new Map(beforeItems.map((li, i) => [beforeLabels[i], li]));
        if (
            !Array.isArray(response) ||
            response.length !== beforeItems.length ||
            new Set(response).size !== response.length ||
            !response.every((label) => byLabel.has(label))
        ) {
            return fail('incompatible');
        }
        const beforeHiddenVal = hiddenInput.value;
        const expectedBeforeHidden = beforeItems
            .map((li) => String(idMode === 'id' ? li.id : li.dataset?.id || '').trim())
            .join(',');
        if (!beforeHiddenVal || beforeHiddenVal !== expectedBeforeHidden) {
            return fail('changed');
        }
        const targetItems = response.map((label) => byLabel.get(label));
        const targetHiddenVal = targetItems
            .map((li) => String(idMode === 'id' ? li.id : li.dataset?.id || '').trim())
            .join(',');
        if (!targetHiddenVal) return fail('incompatible');
        const applyOrder = (items, hiddenVal) => {
            for (const li of items) listEl.appendChild(li);
            Object.getOwnPropertyDescriptor(Object.getPrototypeOf(hiddenInput), 'value').set.call(
                hiddenInput,
                hiddenVal,
            );
            for (const name of ['input', 'change'])
                hiddenInput.dispatchEvent(new win.Event(name, { bubbles: true }));
        };
        beforeWrite?.();
        applyOrder(targetItems, targetHiddenVal);
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (!hiddenLive() || !same(valueOf(f), response) || hiddenInput.value !== targetHiddenVal) {
            // Only revert elements still carrying the exact values written by this operation.
            if (hiddenLive()) {
                if (same(valueOf(f), response)) {
                    for (const li of beforeItems) listEl.appendChild(li);
                }
                if (hiddenInput.value === targetHiddenVal) {
                    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(hiddenInput), 'value').set.call(
                        hiddenInput,
                        beforeHiddenVal,
                    );
                    for (const name of ['input', 'change'])
                        hiddenInput.dispatchEvent(new win.Event(name, { bubbles: true }));
                }
            }
            return fail('verification');
        }
        return {
            status: 'full',
            reason: '',
            applied: total,
            total,
            undo: () => {
                if (!hiddenLive() || !same(valueOf(f), response) || hiddenInput.value !== targetHiddenVal) {
                    return false;
                }
                applyOrder(beforeItems, beforeHiddenVal);
                return same(valueOf(f), beforeLabels) && hiddenInput.value === beforeHiddenVal;
            },
        };
    }
    async function applyMoodleAnswer(q, response, { signal, beforeWrite } = {}) {
        const total = q.fields.length;
        const fail = (reason) => ({ status: 'failed', reason, applied: 0, total });
        const elements = q.fields.flatMap((f) => f.elements);
        const live = () =>
            !signal?.aborted &&
            q.node.isConnected &&
            context(q.node.ownerDocument.URL)?.stage === 'attempt' &&
            elements.every((el) => q.node.contains(el) && !el.matches(':disabled,[readonly],[aria-disabled=true]'));
        if (!live() || matchPage(q.node.ownerDocument.URL, q.node.ownerDocument) !== 'attempt')
            return fail('unavailable');
        if (isQuestionManualOnly(q)) return fail('manual_only');
        const isFieldPopulated = (f) => {
            if (f.kind === 'order') return false;
            if (f.kind === 'drag') {
                // Only explicitly empty ("") or "0" is blank; any unknown non-empty value (e.g. "9") is populated.
                const raw = String(f.el.value || '').trim();
                return Boolean(f.placed) || (raw !== '' && raw !== '0');
            }
            return !f.options.size ? String(f.el.value || '').trim() !== '' : valueOf(f) !== null;
        };
        if (!same(q.initial, snapshot(q)) || q.fields.some(isFieldPopulated))
            return fail('manual_input');
        if (q.question.qtype === 'ordering') {
            return applyOrderingAnswer(q, response, live, fail, beforeWrite);
        }
        let target;
        try {
            target = plan(q, response);
        } catch {
            return fail('incompatible');
        }
        const before = snapshot(q);
        const isDdwtos = q.question.qtype === 'ddwtos';
        if (isDdwtos) {
            for (const [i, f] of q.fields.entries()) {
                const drop = resolveDdwtosDrop(q, f);
                if (
                    !drop ||
                    nativePlacedChip(drop) ||
                    !hasDdwtosHomeForChoice(q, f, target[i])
                ) {
                    return fail('incompatible');
                }
            }
        }
        // Moodle's hidden -1 radio represents an unanswered group and is not an answer option.
        const cleared = elements.some(el => el.type === 'radio')
            ? [...q.node.querySelectorAll('input[type="radio"][value="-1"]:checked')].filter(el =>
                !el.disabled && !elements.includes(el) && el.name && elements.some(option =>
                    option.type === 'radio' && option.name === el.name && option.form === el.form))
            : [];
        function restoreCleared() {
            for (const el of cleared) {
                if (!q.node.contains(el) || el.checked ||
                    elements.some(option => option.name === el.name && option.checked)) continue;
                // Moodle disables the sentinel on selection. Its clear link also resets the visible prompt.
                const clear = el.closest('.qtype_multichoice_clearchoice')?.querySelector('a[href="#"], button[type="button"]');
                if (el.disabled && clear) clear.click();
                if (!el.disabled) el.checked = true;
            }
        }
        // Only revert controls still carrying the values written by this operation.
        // Reactive handlers may replace controls or write independent values.
        function rollback() {
            if (!live()) return;
            const actual = snapshot(q);
            for (const [i, el] of elements.entries()) {
                if (actual[i] === target[i] && actual[i] !== before[i]) {
                    write(el, before[i]);
                    if (isDdwtos) syncDdwtosDropVisual(q, q.fields[i], before[i]);
                }
            }
            restoreCleared();
            if (isDdwtos) {
                try {
                    q.node.ownerDocument.defaultView?.dispatchEvent(
                        new q.node.ownerDocument.defaultView.Event('resize'),
                    );
                } catch {}
            }
        }
        function restore() {
            if (!live()) return false;
            elements.forEach((el, i) => {
                write(el, before[i]);
                if (isDdwtos) syncDdwtosDropVisual(q, q.fields[i], before[i]);
            });
            restoreCleared();
            if (isDdwtos) {
                try {
                    q.node.ownerDocument.defaultView?.dispatchEvent(
                        new q.node.ownerDocument.defaultView.Event('resize'),
                    );
                } catch {}
            }
            return same(snapshot(q), before);
        }
        for (const [i, el] of elements.entries()) {
            if (!live() || snapshot(q)[i] !== before[i]) {
                rollback();
                return fail('changed');
            }
            if (!i) beforeWrite?.();
            write(el, target[i]);
            if (isDdwtos && !syncDdwtosDropVisual(q, q.fields[i], target[i])) {
                rollback();
                return fail('incompatible');
            }
            if (!live() || snapshot(q)[i] !== target[i]) {
                rollback();
                return fail('rejected');
            }
        }
        if (isDdwtos) {
            try {
                q.node.ownerDocument.defaultView?.dispatchEvent(new q.node.ownerDocument.defaultView.Event('resize'));
            } catch {}
        }
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (isDdwtos) {
            for (const f of q.fields) reconcileDdwtosNativeVisual(q, f);
        }
        if (!live() || !same(snapshot(q), target) || !same(selectedOf(q), response)) {
            rollback();
            return fail('verification');
        }
        return {
            status: 'full',
            reason: '',
            applied: total,
            total,
            undo: () => live() && same(snapshot(q), target) && restore(),
        };
    }
    const api = {
        PROFILE,
        PARSER_VERSION,
        TELEMETRY_PARSER_VERSION,
        VERSION: PARSER_VERSION,
        canonical,
        sha256,
        digest,
        matchPage,
        context,
        extractScope,
        extractOwnUserId,
        account,
        foreignReason,
        scopeKeys,
        selectedOf,
        validSelection,
        parseQuestions,
        quarantineItem,
        parseQuestion,
        extractReviewEvidence,
        attemptRef,
        answerKey,
        queryItem,
        attemptItem,
        applyEvent,
        batch,
        applyMoodleAnswer,
        isQuestionManualOnly,
        uuid,
        typeOf,
        nodes,
        supported,
        manualOnly,
    };
    if (typeof module !== 'undefined') module.exports = api;
    else root.MoodushMoodleV2Parser = api;
})(globalThis);
