(function (root) {
    'use strict';
    function normalizeAutoPolicySettings(raw = {}) {
        const bounded = (key, fallback, min, max) => Number.isInteger(raw?.[key])
            ? Math.max(min, Math.min(max, raw[key])) : fallback;
        return {
            allowPopularity: raw?.allowPopularity !== false,
            minVotes: bounded('minVotes', 5, 2, 50),
            minDiff: bounded('minDiff', 3, 1, 50),
            minPercent: bounded('minPercent', 70, 51, 100),
        };
    }

    function decideMoodleAutoAnswer(input, settings) {
        const policy = normalizeAutoPolicySettings(settings);
        const count = n => Number.isSafeInteger(n) && n >= 0;
        const totalVotes = count(input?.totalVotes) ? input.totalVotes : 0;
        const metrics = { top1Votes: 0, top2Votes: 0, totalVotes, sharePercent: 0 };
        const manual = reason => ({ action: 'manual', tier: 'none', candidate: null, reason, metrics });
        const apply = (tier, candidate) => ({ action: 'apply', tier, candidate, reason: tier, metrics });
        if (input?.locked) return manual(input.source === 'moodush_v2' ? 'conflict' : 'locked');
        if (!Array.isArray(input?.candidates) || !input.candidates.length ||
            !['legacy', 'moodush_v2'].includes(input.source)) return manual('no_data');
        const v2 = input.source === 'moodush_v2';
        const groups = new Map();
        for (const c of input.candidates) {
            if (!c?.answerKey || typeof c.answerKey !== 'string' || c.data == null ||
                !['correct', 'unknown', 'incorrect', 'partial'].includes(c.status) ||
                ![c.votes, c.verified, c.incorrect, c.conflicts].every(n => count(n ?? 0)))
                return manual('no_data');
            const g = groups.get(c.answerKey) || { votes: 0 };
            // Suggestions and statistics can describe the same voters. Never sum them.
            if (g.votes && c.votes && g.votes !== c.votes) return manual('conflict');
            if (c.votes || !g.row) g.row = c;
            g.votes = Math.max(g.votes, c.votes || 0);
            g.negative ||= c.status === 'incorrect' || c.status === 'partial' || c.incorrect || c.conflicts;
            if (c.status === 'correct' || (v2 && c.verified)) {
                if (v2 && g.correct && c.verified !== g.correct.verified) return manual('conflict');
                g.correct = c;
            }
            groups.set(c.answerKey, g);
        }
        if (!v2 && input.candidates.some(c => c.conflicts)) return manual('conflict');
        const all = [...groups.values()];
        const verified = all.filter(g => g.correct);
        if (verified.length) {
            const [{ correct, negative }] = verified;
            if (verified.length !== 1 || negative || correct.status !== 'correct') return manual('conflict');
            if (v2 && (!(correct.verified >= 2) || input.autoAllowed !== true)) return manual('low_verified');
            return apply('verified', correct);
        }
        if (!policy.allowPopularity) return manual('popularity_disabled');
        if (input.distributionComplete !== true || !totalVotes ||
            all.reduce((n, g) => n + g.votes, 0) !== totalVotes) return manual('incomplete_distribution');
        all.sort((a, b) => b.votes - a.votes);
        const best = all.find(g => !g.negative && g.row.status === 'unknown' && g.votes);
        if (!best) return manual('incorrect_only');
        const n = metrics.top1Votes = best.votes;
        const other = metrics.top2Votes = all.find(g => g !== best)?.votes || 0;
        metrics.sharePercent = 100 * n / totalVotes;
        if (n < policy.minVotes) return manual('low_votes');
        if (n <= other || n - other < policy.minDiff) return manual('close_spread');
        if (100n * BigInt(n) < BigInt(policy.minPercent) * BigInt(totalVotes)) return manual('low_share');
        return apply('popularity', best.row);
    }
    function explain({ reason, metrics }, settings) {
        if (reason === 'low_votes') return 'Мало голосов: ' + metrics.top1Votes + ' из ' + normalizeAutoPolicySettings(settings).minVotes;
        if (reason === 'close_spread') return 'Близкий разброс: ' + metrics.top1Votes + ' vs ' + metrics.top2Votes + ' — выберите вручную';
        if (reason === 'conflict') return 'Ответы расходятся — выберите вручную';
        if (reason === 'low_share') return 'Доля ответа ' + Number(metrics.sharePercent.toFixed(2)) +
            '% (нужно от ' + normalizeAutoPolicySettings(settings).minPercent + '%) — выберите вручную';
        if (reason === 'no_data') return 'Нет ответа в базе — выберите вручную';
        if (reason === 'incorrect_only') return 'Только неверные ответы — выберите вручную';
        if (reason === 'incomplete_distribution') return 'Неполная статистика — выберите вручную';
        if (reason === 'locked') return 'Ответ скрыт SyncShare — выберите вручную';
        if (reason === 'low_verified') return 'Недостаточно подтверждений ответа — выберите вручную';
        if (reason === 'popularity_disabled') return 'Автовыбор по статистике отключён — выберите вручную';
        return 'Выберите ответ вручную';
    }
    const api = { decideMoodleAutoAnswer, normalizeAutoPolicySettings, explain };
    if (typeof module !== 'undefined') module.exports = api;
    else root.MoodushMoodleAutoPolicy = api;
})(globalThis);
