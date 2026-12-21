(function (root) {
    'use strict';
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
    const own = '[data-moodush-host],[data-moodush-inline-host]';
    const nodes = (doc) =>
        all(doc, '.que').filter(
            (n) => !n.closest(own) && !n.parentElement?.closest('.que') && n.querySelector('.formulation'),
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
    function extractOwnUserId(doc) {
        const ids = new Set();
        const add = (val) => {
            const s = String(val || '').trim();
            if (/^\d{1,20}$/.test(s)) ids.add(s);
        };
        add(doc.body?.dataset?.userid);
        for (const el of all(doc, '.usermenu [data-userid], #page-header [data-userid], nav [data-userid]')) {
            if (!el.closest('.quizreviewsummary,.quizattemptsummary,.que')) add(el.dataset.userid);
        }
        for (const a of all(doc, '.usermenu a[href*="/user/profile.php"], .usermenu a[href*="/user/view.php"], #user-menu-toggle[data-userid]')) {
            if (a.dataset?.userid) add(a.dataset.userid);
            try {
                const link = new URL(a.getAttribute('href'), doc.URL);
                for (const id of link.searchParams.getAll('id')) add(id);
            } catch {}
        }
        return ids.size === 1 ? [...ids][0] : null;
    }
    function isForeignReviewSummary(doc) {
        const summaries = all(doc, '.quizreviewsummary, .quizattemptsummary');
        if (!summaries.length) return false;
        const ownUid = extractOwnUserId(doc);
        for (const summary of summaries) {
            if (summary.querySelector('.otherattempts, a[href*="report.php"]')) return true;
            const userLinks = all(summary, 'a[href*="/user/"]');
            const userPics = all(summary, '.userpicture');
            if (!userLinks.length && !userPics.length) continue;
            if (!ownUid || !userLinks.length) return true;
            const linkIds = new Set();
            for (const a of userLinks) {
                try {
                    const link = new URL(a.getAttribute('href'), doc.URL);
                    const ids = link.searchParams.getAll('id').filter((v) => /^\d{1,20}$/.test(v));
                    if (ids.length !== 1) return true;
                    linkIds.add(ids[0]);
                } catch {
                    return true;
                }
            }
            if (linkIds.size !== 1 || !linkIds.has(ownUid)) return true;
        }
        return false;
    }
    function matchPage(url, doc) {
        const ctx = context(url);
        if (
            !ctx ||
            doc.querySelector(
                'body.preview,body.quizpreview,body.quiz-preview,.quiz-preview,.quizreviewsummary .otherattempts,.quizreviewsummary a[href*="report.php"],.mod_quiz-preview,body.path-mod-quiz-report,.quizpreview,.quizattemptpreview,.mod-quiz-preview,[data-preview="1"],[data-own-attempt="false"],.otherattempt,.otheruser,form[action*="startattempt.php"] [name="forcenew"]',
            ) ||
            isForeignReviewSummary(doc) ||
            !nodes(doc).length
        )
            return null;
        return ctx.stage;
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
        const courses = new Set(),
            tests = new Set(u.searchParams.getAll('cmid'));
        for (const cls of doc.body.classList) {
            if (/^course-\d+$/.test(cls)) courses.add(cls.slice(7));
            if (/^cmid-\d+$/.test(cls)) tests.add(cls.slice(5));
        }
        if (doc.body.dataset.courseid) courses.add(doc.body.dataset.courseid);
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
            if (extraCourses.size === 1) courses.add([...extraCourses][0]);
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
            if (extraTests.size === 1) tests.add([...extraTests][0]);
        }
        if ([...courses, ...tests].some((s) => !/^\d+$/.test(s))) return null;
        const courseKeys = new Set([...courses].map((id) => ctx.prefix + '|course:' + id));
        const testKeys = new Set([...tests].map((id) => 'cm:' + id));
        if (ctx.stage === 'review') {
            const matches = hints.filter(
                (x) =>
                    x.origin === ctx.origin &&
                    x.prefix === ctx.prefix &&
                    x.id === ctx.id &&
                    x.time > Date.now() - 86400000,
            );
            for (const x of matches) {
                if (!x.courseKey?.startsWith(ctx.prefix + '|course:')) return null;
                courseKeys.add(x.courseKey);
                testKeys.add(x.testKey);
            }
        }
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
    const MAX_SEGMENT_LEN = 4096;
    const MAX_STEM_TOTAL_LEN = 24576;
    const EMAIL_RE = /[\w.+-]+@[\w.-]+\.[a-z]{2,}/giu;
    const HARD_SECRET_RE =
        /[\0]|(?:sesskey|moodlesession|csrftoken|user_?id|auth_?token|access_?token|api_?key|bearer)\s*[:=]|(?:password|cookie|token|signature)\s*=\s*\S+|\b\d{3}-\d{3}-\d{3}\s?\d{2}\b/iu;
    const PII_SECRET_RE =
        /[\0]|(?:sesskey|user_?id|password|cookie|token|signature)\s*[:=]|[\w.+-]+@[\w.-]+\.[a-z]{2,}|\b\d{3}-\d{3}-\d{3}\s?\d{2}\b/iu;
    const valid = (s, maxLen = MAX_SEGMENT_LEN) =>
        typeof s === 'string' &&
        !!s.trim() &&
        s.length <= maxLen &&
        !HARD_SECRET_RE.test(s);
    // Keep strict PII/secret/email/token/password filtering for student-typed inputs
    // without rejecting legitimate 3-word academic answers ("Лев Николаевич Толстой").
    const validInput = (s) =>
        typeof s === 'string' &&
        !!s.trim() &&
        s.length <= MAX_SEGMENT_LEN &&
        !PII_SECRET_RE.test(s);
    function extractOwnEmails(doc) {
        const emails = new Set();
        if (!doc) return emails;
        for (const el of all(doc, '.usermenu,.usertext,.logininfo,#page-header [data-userid],nav [data-userid]')) {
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
        if (HARD_SECRET_RE.test(text) || (role === 'option' && PII_SECRET_RE.test(text)))
            return role === 'option' ? 'parse_pii_option' : 'parse_pii_stem';
        return 'parse_failed';
    }
    const EXCLUDED_TEXT_ANCESTOR_SELECTOR =
        own +
        ',.info,.grade,.outcome,.profile,.answernumber,.accesshide,.sr-only,.visually-hidden,.feedback,.feedbackspan,.feedbacktrigger,.icon,.smallicon,.questioncorrectnessicon,.specificfeedback,.generalfeedback,.numpartscorrect,.validationerror,.im-controls,.popover,.tooltip,.comment,.history,.userpicture,.fullname,.usertext,.userinitials,.username,[data-userid],a[href*="/user/"],.qtype_multichoice_clearchoice,.MathJax_Preview,.MJX_Assistive_MathML,.vjs-control-bar,.vjs-modal-dialog,.vjs-text-track-display,.vjs-loading-spinner,.vjs-error-display,.vjs-poster,.vjs-big-play-button,.vjs-control-text,.mejs-controls,.mejs__controls,.mejs-layers,.mejs__layers,style,noscript,textarea,button,[hidden]';
    const EXCLUDED_MATH_NODE_SELECTOR = EXCLUDED_TEXT_ANCESTOR_SELECTOR + ',[aria-hidden=true]';
    const EXCLUDED_DRAG_HOME_SELECTOR = EXCLUDED_TEXT_ANCESTOR_SELECTOR + ',.d-none';
    const DRAG_ARIA_CONTAINER_SELECTOR = '.draghome,.draghomes,.dragitems,[class*="draggrouphomes"]';
    const MEDIA_PLAYER_SELECTOR = '.mediaplugin,.video-js,.mejs-container,.mejs__container,.plyr,audio,video';
    const AUDIO_EXT_RE = /\.(?:mp3|ogg|oga|wav|m4a|aac|flac|opus)(?:$|[?#])/i;
    const VIDEO_EXT_RE = /\.(?:mp4|webm|ogv|mov|mkv|m4v)(?:$|[?#])/i;
    const PLUGINFILE_URL_RE = /https?:\/\/[^\s<>"']+\/(?:token)?pluginfile\.php\/[^\s<>"']+/gi;
    const CLOZE_INLINE_GRADE_RE =
        /(□\s*)(?:(?:Баллов|Баллы|Оценка)\s*:\s*\d+(?:[.,]\d+)?\s+(?:из|з)\s+\d+(?:[.,]\d+)?|Mark\s+\d+(?:[.,]\d+)?\s+out\s+of\s+\d+(?:[.,]\d+)?)/giu;
    function canonicalMoodleMediaPath(rawUrl, doc, { strictImage = false } = {}) {
        let path;
        try {
            path = new URL(rawUrl, doc.URL);
        } catch {
            if (strictImage) failParse('parse_bad_image');
            return null;
        }
        if (!/^https?:$/.test(path.protocol)) {
            if (strictImage) failParse('parse_bad_image');
            return null;
        }
        const sameHost = path.host === doc.location.host;
        if (!sameHost) {
            if (strictImage) failParse('parse_bad_image');
            // For non-image external audio/video embeds, keep only host + clean pathname (no query/credentials).
            if (path.username || path.password) return null;
            return path.host + path.pathname;
        }
        // Strip per-user token from Moodle 4.x tokenpluginfile.php/<token>/<ctx>/(question|qtype_*|...)/...
        let sanitizedPath = path.pathname.replace(
            /^((?:.*)\/)tokenpluginfile\.php\/[^/]+\/(\d+\/(?:question|qtype_[a-zA-Z0-9_-]+)\/.+)$/,
            '$1pluginfile.php/$2',
        );
        if (
            /(?:^|\/)(?:tokenpluginfile\.php|sesskey|user)(?:\/|$)/i.test(sanitizedPath) ||
            /\/draftfile\.php\//i.test(sanitizedPath)
        ) {
            if (strictImage) failParse('parse_bad_image');
            return null;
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
    function extractMediaTokens(el, doc) {
        const rawUrls = [];
        const addUrl = (u) => {
            const s = String(u || '').trim();
            if (s && !/^blob:|^data:/i.test(s)) rawUrls.push(s);
        };
        if (el.matches('audio,video')) addUrl(el.getAttribute('src'));
        for (const node of all(el, 'audio[src],video[src],source[src],a.mediafallbacklink[href],a[href*="pluginfile.php"]')) {
            addUrl(node.getAttribute('src') || node.getAttribute('href'));
        }
        const tokens = [];
        const seen = new Set();
        for (const rawUrl of rawUrls) {
            const canon = canonicalMoodleMediaPath(rawUrl, doc, { strictImage: false });
            if (!canon) continue;
            const kind = mediaKindFor(el, rawUrl);
            const token = '[' + kind + ':' + canon + ']';
            if (!seen.has(token)) {
                seen.add(token);
                tokens.push(token);
            }
        }
        return tokens;
    }
    function sanitizeRawPluginfileUrls(text, doc) {
        return text.replace(PLUGINFILE_URL_RE, (match) => {
            const canon = canonicalMoodleMediaPath(match, doc, { strictImage: false });
            if (!canon) return match;
            const kind = mediaKindFor(null, match);
            return '[' + kind + ':' + canon + ']';
        });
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
        if (node.matches?.(EXCLUDED_TEXT_ANCESTOR_SELECTOR)) return true;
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
                const tokens = extractMediaTokens(n, doc);
                return tokens.length ? ' ' + tokens.join(' ') + ' ' : '';
            }
            if (n.matches('a[href]')) {
                const href = String(n.getAttribute('href') || '').trim();
                const linkText = clean(n.textContent || '');
                if (
                    n.matches('.mediafallbacklink') ||
                    (/\/(?:token)?pluginfile\.php\//i.test(href) &&
                        (!linkText || /pluginfile\.php/i.test(linkText) || AUDIO_EXT_RE.test(href) || VIDEO_EXT_RE.test(href)))
                ) {
                    const canon = canonicalMoodleMediaPath(href, doc, { strictImage: false });
                    if (canon) return ' [' + mediaKindFor(n, href) + ':' + canon + '] ';
                }
            }
            if (n.matches('img')) {
                if (
                    n.getAttribute('role') === 'presentation' &&
                    !clean(n.getAttribute('alt') || '')
                ) {
                    return '';
                }
                const rawSrc = String(n.getAttribute('src') || '').trim();
                if (!rawSrc) {
                    const alt = clean(n.getAttribute('alt') || '');
                    return alt ? ' ' + alt + ' ' : '';
                }
                if (/\/theme\/image\.php\/.*\/grade_(?:correct|incorrect|partiallycorrect)/i.test(rawSrc)) {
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
        result = sanitizeRawPluginfileUrls(result, doc);
        if (role === 'stem') {
            result = clean(result.replace(CLOZE_INLINE_GRADE_RE, '$1'));
            result = sanitizeStemEmails(result, doc);
            if (!valid(result, MAX_STEM_TOTAL_LEN)) failParse(textFailureReason(result, role, MAX_STEM_TOTAL_LEN));
        } else {
            if (!valid(result, MAX_SEGMENT_LEN) || PII_SECRET_RE.test(result))
                failParse(textFailureReason(result, role, MAX_SEGMENT_LEN));
        }
        return result;
    }
    function isHardMediaOrPiiError(err) {
        return (
            err instanceof ParseError &&
            ['parse_bad_image', 'parse_bad_math', 'parse_pii_stem', 'parse_pii_option', 'parse_stem_too_long', 'parse_option_too_long'].includes(
                err.reason,
            )
        );
    }
    function tryReadLabelText(node, boundary) {
        if (!node) return '';
        try {
            const text = readText(node, null, 'option', boundary).replace(/^□\s*/, '').replace(/\s*□$/, '').trim();
            return valid(text) ? text : '';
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
    function labelOf(el, box) {
        const ids = (el.getAttribute('aria-labelledby') || '').trim().split(/\s+/).filter(Boolean);
        if (ids.length) {
            const ariaNodes = ids
                .map((k) => el.ownerDocument.getElementById(k))
                .filter((n) => n && box.contains(n) && !isExcludedTextRoot(n, box) && isOwnChoiceLabelNode(n, el));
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
            if (
                n &&
                box.contains(n) &&
                !isExcludedTextRoot(n, box) &&
                isOwnChoiceLabelNode(n, el) &&
                !candidates.includes(n)
            ) {
                candidates.push(n);
            }
        };
        for (const lbl of Array.from(el.labels || [])) addCandidate(lbl);
        if (el.id) {
            for (const lbl of all(box, 'label[for]')) {
                if (lbl.getAttribute('for') === el.id) addCandidate(lbl);
            }
        }
        const parentControls = el.parentElement
            ? all(el.parentElement, 'input[type=radio],input[type=checkbox]').filter((n) => n.value !== '-1')
            : [];
        if (parentControls.length <= 1) {
            addCandidate(el.parentElement?.querySelector('[data-region="answer-label"],.flex-fill'));
        } else {
            const nextSib = el.nextElementSibling;
            if (nextSib && !nextSib.matches?.('input,select,textarea')) addCandidate(nextSib);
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
    function field(elements, box, type) {
        const el = elements[0];
        ensure(el, 'parse_no_controls');
        const kind = el.type;
        const entries = [];
        if (el.tagName === 'SELECT') {
            ensure(!el.multiple, 'parse_bad_control');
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
                    // Intentional empty / zero-article selectable option in Cloze (e.g., <option value="3">&nbsp;</option>)
                    if (type === 'multianswer') {
                        entries.push(['∅', o]);
                    }
                    continue;
                }
                entries.push([readText(o, null, 'option', box), o]);
            }
        } else if (['radio', 'checkbox'].includes(kind)) {
            for (const input of elements) {
                ensure(input.type === kind, 'parse_bad_control');
                const label = labelOf(input, box);
                const normalized = type === 'truefalse' ? boolean(label) : label;
                if (type === 'truefalse') ensure(normalized !== null, 'parse_bad_control');
                entries.push([normalized, input]);
            }
        } else ensure(['number', 'text', 'textarea'].includes(kind), 'parse_bad_control');
        const options = new Map(entries);
        ensure(entries.length || ['number', 'text', 'textarea'].includes(kind), 'parse_no_options');
        ensure(entries.length === options.size, 'parse_dup_options');
        for (const [s] of entries) {
            if (!valid(s) || PII_SECRET_RE.test(s)) failParse(textFailureReason(s, 'option'));
        }
        return { el, elements, kind, options };
    }
    function valueOf(f) {
        if (f.kind === 'drag') return f.placed || f.options.get(f.el.value) || null;
        if (f.kind === 'order') return all(f.el, ':scope > li').map(readText);
        if (!f.options.size) return validInput(f.el.value) ? normalize(f.el.value) : null;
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
            fields.push({ kind: 'drag', el, elements: [el], options, context, placed: label });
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
    function controls(box, type) {
        const fields = [];
        const excludedInside =
            own +
            ',.info,.profile,[data-userid],.qtype_multichoice_clearchoice,.feedbackspan,[hidden],.d-none,[aria-hidden=true]';
        const excludedDragInside =
            own + ',.info,.profile,[data-userid],.qtype_multichoice_clearchoice,.feedbackspan,[hidden],.d-none';
        const visible = (selector, excludeSel = excludedInside) =>
            all(box, selector).filter(
                (el) =>
                    !hasExcludedAncestorInsideBox(el, box, excludeSel) &&
                    !isInlineHiddenControl(el, box) &&
                    !/password|sesskey|user_?id|fullname|firstname|lastname|email|cookie|token/i.test(
                        el.name || '',
                    ),
            );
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
            for (const el of visible('input.placeinput', excludedDragInside)) {
                const options = new Map();
                const group = [...el.classList].find((c) => /^group\d+$/.test(c));
                for (const home of homes) {
                    if (group && !home.classList.contains(group)) continue;
                    const id = home.className.match(/\bchoice(\d+)\b/)?.[1];
                    ensure(id, 'parse_no_slot');
                    const word = readText(home, null, 'option', box);
                    ensure(!options.has(id) || options.get(id) === word, 'parse_dup_options');
                    options.set(id, word);
                }
                ensure(options.size, 'parse_no_options');
                ensure(new Set(options.values()).size === options.size, 'parse_dup_options');
                fields.push({ kind: 'drag', el, options, elements: [el] });
            }
        } else if (type === 'ordering') {
            const el = box.querySelector('.sortablelist');
            ensure(el && !hasExcludedAncestorInsideBox(el, box, EXCLUDED_TEXT_ANCESTOR_SELECTOR), 'parse_no_controls');
            const entries = all(el, ':scope > li').map((li) => [readText(li, null, 'option', box), li]);
            ensure(entries.length > 1, 'parse_no_options');
            ensure(new Map(entries).size === entries.length, 'parse_dup_options');
            fields.push({ kind: 'order', el, elements: [el], options: new Map(entries) });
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
            if (el.closest(own) || el.type === 'hidden') continue;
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
        }));
    }
    function snapshot(q) {
        return q.fields.flatMap((f) =>
            f.elements.map((el) =>
                ['checkbox', 'radio'].includes(f.kind)
                    ? checked(el)
                    : f.kind === 'order'
                      ? valueOf(f)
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
        const ref = 's' + (node.id.match(/^question-\d+-(\d{1,20})$/)?.[1] || index + 1);
        if (!supported.includes(qtype)) return { unknown: await unknown(node, qtype, ref, 'unsupported') };
        try {
            const box = node.querySelector('.formulation');
            ensure(box, 'parse_no_formulation');
            ensure(!isExcludedTextRoot(box, node) && !isExcludedTextRoot(node, node), 'parse_no_formulation');
            const fields = controls(box, qtype);
            const segments = splitStemSegments(readStemText(box, qtype, fields));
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
                schema.push([f.kind, labels]);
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
            const question = { qtype, segments, options, slots, multi, variant, fingerprint, questionKey };
            const q = { node, ref, fields, question, promptHash: await digest(segments) };
            q.selected = selectedOf(q);
            q.initial = snapshot(q);
            return q;
        } catch (err) {
            const reason =
                err instanceof ParseError && /^[a-z][a-z0-9_-]{0,63}$/.test(err.reason)
                    ? err.reason
                    : 'parse_failed';
            return { unknown: await unknown(node, qtype, ref, reason) };
        }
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
    function extractClozeSlotRightAnswer(field, doc) {
        const sub =
            field.el.closest('.subquestion,.subq,.answerfield') ||
            field.el.closest('tr') ||
            field.el.parentElement;
        if (!sub) return null;
        const rawSources = [];
        for (const fb of all(sub, '.feedbackspan,.rightanswer')) {
            const t = clean(fb.textContent || '');
            if (t) rawSources.push(t);
        }
        for (const trig of all(sub, '[data-content],[data-bs-content]')) {
            const html = trig.getAttribute('data-content') || trig.getAttribute('data-bs-content') || '';
            if (!html) continue;
            try {
                const tpl = doc.createElement('template');
                tpl.innerHTML = html;
                const t = clean(tpl.content.textContent || '');
                if (t) rawSources.push(t);
            } catch {}
        }
        for (const src of rawSources) {
            const m = src.match(
                /(?:(?:the\s+)?correct\s+answer(?:\s+is)?|(?:правильный|верный)\s+ответ|правильна\s+відповідь|дұрыс\s+жауап)\s*:\s*([^\n]+)/iu,
            );
            if (!m) continue;
            let ans = clean(m[1])
                .replace(/\s*(?:Баллов|Баллы|Оценка)\s*:\s*\d+(?:[.,]\d+)?\s+(?:из|з)\s+\d+(?:[.,]\d+)?.*$/iu, '')
                .replace(/\s*Mark\s+\d+(?:[.,]\d+)?\s+out\s+of\s+\d+(?:[.,]\d+)?.*$/iu, '')
                .trim();
            if (!ans) continue;
            if (field.kind === 'checkbox') return null;
            if (field.options.size) {
                if (field.options.has(ans)) return ans;
                const noDot = ans.replace(/\.$/, '').trim();
                if (noDot && field.options.has(noDot)) return noDot;
                return null;
            }
            if (validInput(ans) && !/[*\n]/.test(ans)) return ans;
        }
        return null;
    }
    function extractClozeCompleteReference(q) {
        if (q.question.qtype !== 'multianswer' || !q.fields.length) return null;
        const doc = q.node.ownerDocument;
        const map = {};
        let usedSubRightAnswer = false;
        for (const f of q.fields) {
            if (!f.slot) return null;
            const row =
                f.el.closest('tr') ||
                f.el.closest('.control,.subquestion,.subq,.answerfield,.feedbackspan,.dropzone');
            const isIncorrect =
                f.el.matches('.incorrect') ||
                Boolean(row?.matches('.incorrect')) ||
                Boolean(row?.querySelector('.incorrect,.feedbackspan.incorrect,.icon.text-danger'));
            const isCorrect =
                !isIncorrect &&
                (f.el.matches('.correct') ||
                    Boolean(row?.matches('.correct')) ||
                    Boolean(row?.querySelector('.feedbackspan.correct,.feedbackspan .correct,.icon.text-success')) ||
                    Boolean(f.el.nextElementSibling?.matches('.feedbackspan.correct')));
            const val = valueOf(f);
            if (isCorrect && val != null) {
                map[f.slot] = val;
                continue;
            }
            const refVal = extractClozeSlotRightAnswer(f, doc);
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
            if (text === prose || /[*\n]/.test(text)) return null;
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
    const GRADE_RATIO_SEP_RE = /(?:из|out of|\/|of|\bз\b|ішінен|ден|дан|von|sur|\bde\b)/iu;
    const STATE_NEGATIVE_RE = /(?:неверно|неправильно|incorrect|wrong|частично|partially|не заверш|not yet|not answered|ответ сохранен|answer saved|требует оценки|requires grading)/iu;
    function extractReviewEvidence(q) {
        const { node, question, selected } = q;
        const refs = all(node, '.outcome .rightanswer,.content > .rightanswer,:scope > .rightanswer').filter(
            (el) =>
                !hasExcludedAncestorInsideBox(
                    el,
                    node,
                    own + ',[hidden],.d-none,[aria-hidden=true],.profile,[data-userid],.fullname,.username,.usertext,a[href*="/user/"]',
                ),
        );
        if (refs.length > 1) return [];
        const isNotAnsweredWithRef =
            node.matches('.notanswered') && !node.matches('.notyetanswered,.answersaved') && refs.length === 1;
        if (
            !isNotAnsweredWithRef &&
            node.matches(
                '.notyetanswered,.notanswered,.incomplete,.invalid,.todo,.ungraded,.needsgrading,.answersaved',
            )
        )
            return [];
        const marks = ['correct', 'incorrect', 'partiallycorrect'].filter((c) => node.classList.contains(c));
        if (marks.length > 1) return [];
        const gradeEl = node.querySelector('.info .grade');
        const nums = gradeEl?.textContent
            .match(/[-+−]?\d+(?:[.,]\d+)?/g)
            ?.map((s) => Number(s.replace(',', '.').replace('−', '-')));
        if (nums?.length === 2 && !GRADE_RATIO_SEP_RE.test(gradeEl.textContent)) return [];
        if (nums?.length > 2 || (nums?.length === 2 && (nums[1] <= 0 || nums[0] < 0 || nums[0] > nums[1])))
            return [];
        const grade = nums?.length === 2 ? nums[0] / nums[1] : null;
        const [state] = marks;
        const expected = grade === 1 ? 'correct' : grade === 0 ? 'incorrect' : 'partiallycorrect';
        if (grade !== null && state && state !== expected) return [];
        if (
            state === 'correct' &&
            node.querySelector('.formulation :is(input,select,.control,.feedbackspan,.subquestion).incorrect')
        )
            return [];
        const stateText = clean(node.querySelector('.info .state')?.textContent || '');
        const hasAuthoritativeCorrectState =
            state === 'correct' && grade === null && (!stateText || !STATE_NEGATIVE_RE.test(stateText));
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
        if (selected !== null && state === 'correct' && grade === 1)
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
                    !field.el.matches('.incorrect') &&
                    !row?.matches('.incorrect') &&
                    !row?.querySelector('.incorrect')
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
                extensionVersion: root.chrome?.runtime?.getManifest?.().version || '3.5.0',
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
    function findOrderingHiddenInput(q) {
        const box = q.node.querySelector('.formulation');
        if (!box) return null;
        return (
            box.querySelector('input[type=hidden][name*="_response_"]') ||
            box.querySelector('input[type=hidden][id*="_response_"]') ||
            null
        );
    }
    function syncDdwtosDropVisual(q, field, choiceId) {
        const box = q.node.querySelector('.formulation');
        if (!box) return;
        const placeClass = [...field.el.classList].find((c) => /^place\d+$/.test(c));
        const drop = placeClass ? box.querySelector('.drop.' + placeClass) : null;
        if (!drop) return;
        const prev = drop.querySelector('[data-moodush-ddwtos-placed]');
        if (prev) prev.remove();
        const label = choiceId ? field.options.get(String(choiceId)) : null;
        if (label && !drop.querySelector('.placed:not([data-moodush-ddwtos-placed])')) {
            const chip = q.node.ownerDocument.createElement('span');
            chip.setAttribute('data-moodush-ddwtos-placed', '1');
            chip.className = 'placed moodush-ddwtos-placed';
            chip.textContent = label;
            drop.appendChild(chip);
        }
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
    async function applyOrderingAnswer(q, response, live, fail) {
        const total = q.fields.length;
        const f = q.fields[0];
        const listEl = f.el;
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
        const hiddenInput = findOrderingHiddenInput(q);
        const beforeHiddenVal = hiddenInput ? hiddenInput.value : null;
        let idMode = null;
        if (hiddenInput) {
            const tokens = beforeHiddenVal ? beforeHiddenVal.split(',').map((s) => s.trim()).filter(Boolean) : [];
            const domIds = beforeItems.map((li) => String(li.id || '').trim());
            const domDataIds = beforeItems.map((li) => String(li.dataset?.id || '').trim());
            if (tokens.length === beforeItems.length) {
                if (domIds.every(Boolean) && same(tokens, domIds)) idMode = 'id';
                else if (domDataIds.every(Boolean) && same(tokens, domDataIds)) idMode = 'data-id';
                else return fail('incompatible');
            } else if (!tokens.length) {
                if (domIds.every(Boolean)) idMode = 'id';
                else if (domDataIds.every(Boolean)) idMode = 'data-id';
                else return fail('incompatible');
            } else {
                return fail('incompatible');
            }
        }
        const targetItems = response.map((label) => byLabel.get(label));
        const targetHiddenVal =
            hiddenInput && idMode
                ? targetItems.map((li) => (idMode === 'id' ? li.id : li.dataset.id)).join(',')
                : null;
        const applyOrder = (items, hiddenVal) => {
            for (const li of items) listEl.appendChild(li);
            if (hiddenInput && hiddenVal !== null) {
                Object.getOwnPropertyDescriptor(Object.getPrototypeOf(hiddenInput), 'value').set.call(
                    hiddenInput,
                    hiddenVal,
                );
                for (const name of ['input', 'change'])
                    hiddenInput.dispatchEvent(new win.Event(name, { bubbles: true }));
            } else {
                for (const name of ['input', 'change'])
                    listEl.dispatchEvent(new win.Event(name, { bubbles: true }));
            }
        };
        applyOrder(targetItems, targetHiddenVal);
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (
            !live() ||
            !same(valueOf(f), response) ||
            (hiddenInput && targetHiddenVal !== null && hiddenInput.value !== targetHiddenVal)
        ) {
            if (live()) applyOrder(beforeItems, beforeHiddenVal);
            return fail('verification');
        }
        return {
            status: 'full',
            reason: '',
            applied: total,
            total,
            undo: () => {
                if (!live() || !same(valueOf(f), response)) return false;
                if (hiddenInput && targetHiddenVal !== null && hiddenInput.value !== targetHiddenVal) return false;
                applyOrder(beforeItems, beforeHiddenVal);
                return (
                    same(valueOf(f), beforeLabels) &&
                    (!hiddenInput || hiddenInput.value === beforeHiddenVal)
                );
            },
        };
    }
    async function applyMoodleAnswer(q, response, { signal } = {}) {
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
        if (manualOnly.includes(q.question.qtype)) return fail('manual_only');
        const isFieldPopulated = (f) => {
            if (f.kind === 'order') return false;
            return !f.options.size ? String(f.el.value || '').trim() !== '' : valueOf(f) !== null;
        };
        if (!same(q.initial, snapshot(q)) || q.fields.some(isFieldPopulated))
            return fail('manual_input');
        if (q.question.qtype === 'ordering') {
            return applyOrderingAnswer(q, response, live, fail);
        }
        let target;
        try {
            target = plan(q, response);
        } catch {
            return fail('incompatible');
        }
        const before = snapshot(q);
        const isDdwtos = q.question.qtype === 'ddwtos';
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
        }
        function restore() {
            if (!live()) return false;
            elements.forEach((el, i) => {
                write(el, before[i]);
                if (isDdwtos) syncDdwtosDropVisual(q, q.fields[i], before[i]);
            });
            return same(snapshot(q), before);
        }
        for (const [i, el] of elements.entries()) {
            if (!live() || snapshot(q)[i] !== before[i]) {
                rollback();
                return fail('changed');
            }
            write(el, target[i]);
            if (isDdwtos) syncDdwtosDropVisual(q, q.fields[i], target[i]);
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
        parseQuestions,
        parseQuestion,
        extractReviewEvidence,
        attemptRef,
        answerKey,
        queryItem,
        attemptItem,
        applyEvent,
        batch,
        applyMoodleAnswer,
        uuid,
        typeOf,
        nodes,
        supported,
        manualOnly,
    };
    if (typeof module !== 'undefined') module.exports = api;
    else root.MoodushMoodleV2Parser = api;
})(globalThis);
