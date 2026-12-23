"""Unified comparable metrics and tab queries for OpenEdu, Moodle, Stepik and Users."""
from __future__ import annotations

import json
from contextlib import asynccontextmanager
from typing import Any

import asyncpg
from fastapi import HTTPException

from . import devices, lms_quarantine
from .database import database, limited_admin_query
from .lms_v3_service import actor_hash

# Unified UTC calendar boundaries so KPI cards, platform matrix and 7-day chart match exactly.
UTC_TODAY = "(NOW() AT TIME ZONE 'UTC')::date"
UTC_TODAY_START = "(date_trunc('day', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')"
UTC_7D_START = "((date_trunc('day', NOW() AT TIME ZONE 'UTC') - INTERVAL '6 days') AT TIME ZONE 'UTC')"

PLATFORM_META: dict[str, dict[str, str]] = {
    'openedu': {
        'platform': 'openedu',
        'label': 'OpenEdu',
        'url': '/admin/openedu',
        'scope_label': 'Курсы OpenEdu',
        'scope_col': 'Курс',
    },
    'moodle': {
        'platform': 'moodle',
        'label': 'Moodle',
        'url': '/admin/moodle',
        'scope_label': 'Порталы и вузы Moodle',
        'scope_col': 'Портал (домен)',
    },
    'stepik': {
        'platform': 'stepik',
        'label': 'Stepik',
        'url': '/admin/stepik',
        'scope_label': 'Курсы Stepik',
        'scope_col': 'Курс',
    },
}


def _pct(num: float, den: float) -> float | None:
    if not den or den <= 0:
        return None
    return round(100.0 * float(num) / float(den), 1)


@asynccontextmanager
async def _conn_from(pool: asyncpg.Pool | None):
    active_pool = pool or database.pool
    if active_pool is None:
        raise HTTPException(status_code=503, detail='Database unavailable')
    try:
        async with active_pool.acquire(timeout=2) as conn:
            yield conn
    except (TimeoutError, asyncpg.QueryCanceledError) as exc:
        raise HTTPException(status_code=503, detail='Database busy') from exc


async def fetch_users_summary(conn: asyncpg.Connection) -> dict[str, int]:
    row = await conn.fetchrow(
        f"""
        SELECT
            COUNT(*)::bigint AS total,
            COUNT(*) FILTER (WHERE last_active_at >= {UTC_TODAY_START})::bigint AS active_24h,
            COUNT(*) FILTER (WHERE last_active_at >= {UTC_7D_START})::bigint AS active_7d,
            COUNT(*) FILTER (WHERE created_at >= {UTC_TODAY_START})::bigint AS new_24h,
            COUNT(*) FILTER (WHERE created_at >= {UTC_7D_START})::bigint AS new_7d,
            COUNT(*) FILTER (WHERE NOT is_active)::bigint AS banned
        FROM users
        """,
        timeout=4,
    )
    multi = await conn.fetchval(devices.MULTI_DEVICE_USERS_SQL, timeout=4)
    return {
        'total': int(row['total'] or 0) if row else 0,
        'active_24h': int(row['active_24h'] or 0) if row else 0,
        'active_7d': int(row['active_7d'] or 0) if row else 0,
        'new_24h': int(row['new_24h'] or 0) if row else 0,
        'new_7d': int(row['new_7d'] or 0) if row else 0,
        'multi_device_users': int(multi or 0),
        'banned': int(row['banned'] or 0) if row else 0,
    }


async def fetch_openedu_metrics(
    conn: asyncpg.Connection,
    *,
    include_breakdowns: bool = True,
) -> dict[str, Any]:
    counts = await conn.fetchrow(
        f"""
        SELECT
            (SELECT COUNT(*)::bigint FROM openedu_v2_questions) AS questions_total,
            (SELECT COUNT(*)::bigint FROM openedu_v2_courses) AS scopes_total,
            (SELECT COUNT(*)::bigint FROM openedu_v2_attempts
             WHERE created_at >= {UTC_TODAY_START}) AS attempts_24h,
            (SELECT COUNT(*)::bigint FROM openedu_v2_unknown_tasks
             WHERE status IN ('new', 'triaged')) AS unknown_open,
            (SELECT COUNT(*)::bigint FROM openedu_v2_parse_reports
             WHERE recovered_at IS NULL) AS quarantine_pending
        """,
        timeout=4,
    )
    ans = await conn.fetchrow(
        """
        SELECT
            COUNT(*)::bigint AS answers_total,
            COUNT(DISTINCT (test_key, question_key)) FILTER (WHERE verified_count > 0)::bigint AS verified_total,
            COALESCE(SUM(verified_count), 0)::bigint AS verified_answers_sum,
            COUNT(DISTINCT (test_key, question_key)) FILTER (
                WHERE verified_count > 0 AND incorrect_count > 0
            )::bigint AS contradictions_open
        FROM openedu_v2_answers
        """,
        timeout=4,
    )
    qm = await conn.fetchrow(
        f"""
        SELECT
            COALESCE(SUM(queries_total) FILTER (WHERE metric_date = {UTC_TODAY}), 0)::bigint AS queries_24h,
            COALESCE(SUM(verified_hits) FILTER (WHERE metric_date = {UTC_TODAY}), 0)::bigint AS hits_24h,
            COALESCE(SUM(verified_hits + fallback_hits) FILTER (WHERE metric_date = {UTC_TODAY}), 0)::bigint AS cov_hits_24h,
            COALESCE(SUM(queries_total), 0)::bigint AS queries_7d,
            COALESCE(SUM(verified_hits), 0)::bigint AS hits_7d,
            COALESCE(SUM(verified_hits + fallback_hits), 0)::bigint AS cov_hits_7d
        FROM openedu_v2_query_metrics_daily
        WHERE metric_date >= {UTC_TODAY} - 6
          AND metric_date <= {UTC_TODAY}
        """,
        timeout=4,
    )

    q_total = int(counts['questions_total'] or 0)
    verified_total = int(ans['verified_total'] or 0)
    q24 = int(qm['queries_24h'] or 0)
    h24 = int(qm['hits_24h'] or 0)
    ch24 = int(qm['cov_hits_24h'] or 0)
    q7 = int(qm['queries_7d'] or 0)
    h7 = int(qm['hits_7d'] or 0)
    ch7 = int(qm['cov_hits_7d'] or 0)

    top_scopes: list[dict[str, Any]] = []
    question_types: list[dict[str, Any]] = []

    if include_breakdowns:
        scope_rows = await conn.fetch(
            f"""
            WITH q_agg AS (
                SELECT q.course_id,
                       COUNT(*)::bigint AS questions_total,
                       COUNT(*) FILTER (WHERE EXISTS (
                           SELECT 1 FROM openedu_v2_answers a
                           WHERE a.test_key = q.test_key
                             AND a.question_key = q.question_key
                             AND a.verified_count > 0
                       ))::bigint AS verified_total
                FROM openedu_v2_questions q
                WHERE q.course_id != ''
                GROUP BY q.course_id
            ),
            m_agg AS (
                SELECT course_id,
                       COALESCE(SUM(queries_total), 0)::bigint AS queries_7d,
                       COALESCE(SUM(verified_hits), 0)::bigint AS hits_7d,
                       COALESCE(SUM(verified_hits + fallback_hits), 0)::bigint AS cov_hits_7d
                FROM openedu_v2_query_metrics_daily
                WHERE metric_date >= {UTC_TODAY} - 6
                  AND metric_date <= {UTC_TODAY}
                  AND course_id != ''
                GROUP BY course_id
            ),
            a_agg AS (
                SELECT t.course_id, COUNT(a.id)::bigint AS attempts_24h
                FROM openedu_v2_tests t
                JOIN openedu_v2_attempts a ON a.test_key = t.test_key
                WHERE t.course_id != '' AND a.created_at >= {UTC_TODAY_START}
                GROUP BY t.course_id
            )
            SELECT c.course_id,
                   COALESCE(NULLIF(c.title, ''), c.course_id) AS title,
                   c.host,
                   COALESCE(q.questions_total, 0)::bigint AS questions_total,
                   COALESCE(q.verified_total, 0)::bigint AS verified_total,
                   COALESCE(m.queries_7d, 0)::bigint AS queries_7d,
                   COALESCE(m.hits_7d, 0)::bigint AS hits_7d,
                   COALESCE(m.cov_hits_7d, 0)::bigint AS cov_hits_7d,
                   COALESCE(a.attempts_24h, 0)::bigint AS attempts_24h
            FROM openedu_v2_courses c
            LEFT JOIN q_agg q ON q.course_id = c.course_id
            LEFT JOIN m_agg m ON m.course_id = c.course_id
            LEFT JOIN a_agg a ON a.course_id = c.course_id
            ORDER BY COALESCE(m.queries_7d, 0) DESC,
                     COALESCE(q.questions_total, 0) DESC,
                     c.updated_at DESC
            LIMIT 15
            """,
            timeout=4,
        )
        for r in scope_rows:
            qt = int(r['questions_total'] or 0)
            vt = int(r['verified_total'] or 0)
            qs = int(r['queries_7d'] or 0)
            hs = int(r['hits_7d'] or 0)
            chs = int(r['cov_hits_7d'] or 0)
            top_scopes.append({
                'scope_id': str(r['course_id']),
                'title': str(r['title']),
                'subtitle': str(r['course_id']),
                'host': str(r['host'] or ''),
                'questions_total': qt,
                'verified_total': vt,
                'verified_pct': _pct(vt, qt),
                'queries_7d': qs,
                'hits_7d': hs,
                'hit_rate_7d': _pct(hs, qs),
                'coverage_rate_7d': _pct(chs, qs),
                'attempts_24h': int(r['attempts_24h'] or 0),
            })

        type_rows = await conn.fetch(
            f"""
            WITH q_types AS (
                SELECT COALESCE(NULLIF(q.question_type, ''), 'unknown') AS qtype,
                       COUNT(*)::bigint AS questions_total,
                       COUNT(*) FILTER (WHERE EXISTS (
                           SELECT 1 FROM openedu_v2_answers a
                           WHERE a.test_key = q.test_key
                             AND a.question_key = q.question_key
                             AND a.verified_count > 0
                       ))::bigint AS verified_total
                FROM openedu_v2_questions q
                GROUP BY 1
            ),
            m_types AS (
                SELECT COALESCE(NULLIF(question_type, ''), 'unknown') AS qtype,
                       COALESCE(SUM(queries_total), 0)::bigint AS queries_7d,
                       COALESCE(SUM(verified_hits), 0)::bigint AS hits_7d,
                       COALESCE(SUM(verified_hits + fallback_hits), 0)::bigint AS cov_hits_7d
                FROM openedu_v2_query_metrics_daily
                WHERE metric_date >= {UTC_TODAY} - 6
                  AND metric_date <= {UTC_TODAY}
                GROUP BY 1
            ),
            ap_types AS (
                SELECT COALESCE(NULLIF(question_type, ''), 'unknown') AS qtype,
                       COALESCE(SUM(attempts_count), 0)::bigint AS applies_7d,
                       COALESCE(SUM(full_success_count), 0)::bigint AS successes_7d,
                       COALESCE(SUM(partial_count), 0)::bigint AS partial_7d
                FROM openedu_v2_apply_metrics_daily
                WHERE metric_date >= {UTC_TODAY} - 6
                  AND metric_date <= {UTC_TODAY}
                GROUP BY 1
            )
            SELECT COALESCE(q.qtype, m.qtype, ap.qtype) AS qtype,
                   COALESCE(q.questions_total, 0)::bigint AS questions_total,
                   COALESCE(q.verified_total, 0)::bigint AS verified_total,
                   COALESCE(m.queries_7d, 0)::bigint AS queries_7d,
                   COALESCE(m.hits_7d, 0)::bigint AS hits_7d,
                   COALESCE(m.cov_hits_7d, 0)::bigint AS cov_hits_7d,
                   COALESCE(ap.applies_7d, 0)::bigint AS applies_7d,
                   COALESCE(ap.successes_7d, 0)::bigint AS successes_7d,
                   COALESCE(ap.partial_7d, 0)::bigint AS partial_7d
            FROM q_types q
            FULL OUTER JOIN m_types m ON m.qtype = q.qtype
            FULL OUTER JOIN ap_types ap ON ap.qtype = COALESCE(q.qtype, m.qtype)
            ORDER BY COALESCE(q.questions_total, 0) DESC, COALESCE(m.queries_7d, 0) DESC, qtype ASC
            LIMIT 20
            """,
            timeout=4,
        )
        for r in type_rows:
            qt = int(r['questions_total'] or 0)
            vt = int(r['verified_total'] or 0)
            qs = int(r['queries_7d'] or 0)
            hs = int(r['hits_7d'] or 0)
            chs = int(r['cov_hits_7d'] or 0)
            ap = int(r['applies_7d'] or 0)
            sc = int(r['successes_7d'] or 0)
            question_types.append({
                'qtype': str(r['qtype']),
                'questions_total': qt,
                'verified_total': vt,
                'verified_pct': _pct(vt, qt),
                'queries_7d': qs,
                'hits_7d': hs,
                'hit_rate_7d': _pct(hs, qs),
                'coverage_rate_7d': _pct(chs, qs),
                'applies_7d': ap,
                'successes_7d': sc,
                'partial_7d': int(r['partial_7d'] or 0),
                'apply_rate_7d': _pct(sc, ap),
            })

    return {
        **PLATFORM_META['openedu'],
        'questions_total': q_total,
        'verified_total': verified_total,
        'verified_pct': _pct(verified_total, q_total),
        'answers_total': int(ans['answers_total'] or 0),
        'verified_answers_sum': int(ans['verified_answers_sum'] or 0),
        'scopes_total': int(counts['scopes_total'] or 0),
        'queries_24h': q24,
        'eligible_24h': q24,
        'hits_24h': h24,
        'hit_rate_24h': _pct(h24, q24),
        'coverage_rate_24h': _pct(ch24, q24),
        'queries_7d': q7,
        'eligible_7d': q7,
        'hits_7d': h7,
        'hit_rate_7d': _pct(h7, q7),
        'coverage_rate_7d': _pct(ch7, q7),
        'attempts_24h': int(counts['attempts_24h'] or 0),
        'unknown_open': int(counts['unknown_open'] or 0),
        'quarantine_pending': int(counts['quarantine_pending'] or 0),
        'contradictions_open': int(ans['contradictions_open'] or 0),
        'selection_votes_total': 0,
        'selection_questions_count': 0,
        'top_scopes': top_scopes,
        'question_types': question_types,
    }


async def fetch_lms_platform_metrics(
    conn: asyncpg.Connection,
    platform: str,
    *,
    include_breakdowns: bool = True,
) -> dict[str, Any]:
    if platform not in ('moodle', 'stepik'):
        raise ValueError(f'Unsupported LMS platform: {platform}')

    counts = await conn.fetchrow(
        f"""
        SELECT
            (SELECT COUNT(*)::bigint FROM lms_questions WHERE platform = $1) AS questions_total,
            (SELECT COUNT(DISTINCT CASE WHEN $1 = 'moodle' THEN site_host ELSE course_key END)::bigint
             FROM lms_questions WHERE platform = $1) AS scopes_total,
            (SELECT COUNT(*)::bigint
             FROM lms_attempts a JOIN lms_questions q ON q.id = a.qid
             WHERE q.platform = $1 AND a.created_at >= {UTC_TODAY_START}) AS attempts_24h,
            (SELECT COUNT(*)::bigint FROM lms_unknown_tasks
             WHERE platform = $1 AND status IN ('new', 'triaged')) AS unknown_open,
            (SELECT COUNT(*)::bigint FROM lms_quarantine
             WHERE platform = $1 AND status = 'new') AS quarantine_pending
        """,
        platform,
        timeout=4,
    )
    ans = await conn.fetchrow(
        """
        SELECT
            COUNT(*)::bigint AS answers_total,
            COUNT(DISTINCT a.qid) FILTER (WHERE a.verified > 0)::bigint AS verified_total,
            COALESCE(SUM(a.verified), 0)::bigint AS verified_answers_sum,
            COUNT(DISTINCT a.qid) FILTER (WHERE a.conflicts > 0)::bigint AS contradictions_open
        FROM lms_answers a
        JOIN lms_questions q ON q.id = a.qid
        WHERE q.platform = $1
        """,
        platform,
        timeout=4,
    )
    exp = await conn.fetchrow(
        f"""
        SELECT
            COUNT(*) FILTER (WHERE created_at >= {UTC_TODAY_START})::bigint AS queries_24h,
            COUNT(*) FILTER (WHERE eligible AND created_at >= {UTC_TODAY_START})::bigint AS eligible_24h,
            COUNT(*) FILTER (WHERE eligible AND verified_hit AND created_at >= {UTC_TODAY_START})::bigint AS hits_24h,
            COUNT(*)::bigint AS queries_7d,
            COUNT(*) FILTER (WHERE eligible)::bigint AS eligible_7d,
            COUNT(*) FILTER (WHERE eligible AND verified_hit)::bigint AS hits_7d
        FROM lms_query_exposures
        WHERE platform = $1 AND created_at >= {UTC_7D_START}
        """,
        platform,
        timeout=4,
    )
    sel = await conn.fetchrow(
        """
        SELECT
            COALESCE(SUM(s.votes), 0)::bigint AS votes_total,
            COUNT(DISTINCT s.qid)::bigint AS questions_count
        FROM lms_selection_stats s
        JOIN lms_questions q ON q.id = s.qid
        WHERE q.platform = $1 AND s.votes > 0
        """,
        platform,
        timeout=4,
    )

    q_total = int(counts['questions_total'] or 0)
    verified_total = int(ans['verified_total'] or 0)
    q24 = int(exp['queries_24h'] or 0)
    e24 = int(exp['eligible_24h'] or 0)
    h24 = int(exp['hits_24h'] or 0)
    q7 = int(exp['queries_7d'] or 0)
    e7 = int(exp['eligible_7d'] or 0)
    h7 = int(exp['hits_7d'] or 0)

    top_scopes: list[dict[str, Any]] = []
    question_types: list[dict[str, Any]] = []

    if include_breakdowns:
        if platform == 'moodle':
            scope_rows = await conn.fetch(
                f"""
                WITH q_agg AS (
                    SELECT q.site_host AS scope_id,
                           COUNT(DISTINCT q.course_key)::bigint AS courses_count,
                           COUNT(*)::bigint AS questions_total,
                           COUNT(*) FILTER (WHERE EXISTS (
                               SELECT 1 FROM lms_answers a WHERE a.qid = q.id AND a.verified > 0
                           ))::bigint AS verified_total
                    FROM lms_questions q
                    WHERE q.platform = 'moodle'
                    GROUP BY q.site_host
                ),
                e_agg AS (
                    SELECT site_host AS scope_id,
                           COUNT(*)::bigint AS queries_7d,
                           COUNT(*) FILTER (WHERE eligible)::bigint AS eligible_7d,
                           COUNT(*) FILTER (WHERE eligible AND verified_hit)::bigint AS hits_7d
                    FROM lms_query_exposures
                    WHERE platform = 'moodle' AND created_at >= {UTC_7D_START}
                    GROUP BY site_host
                ),
                a_agg AS (
                    SELECT q.site_host AS scope_id, COUNT(a.id)::bigint AS attempts_24h
                    FROM lms_attempts a
                    JOIN lms_questions q ON q.id = a.qid
                    WHERE q.platform = 'moodle' AND a.created_at >= {UTC_TODAY_START}
                    GROUP BY q.site_host
                )
                SELECT q.scope_id,
                       q.courses_count,
                       q.questions_total,
                       q.verified_total,
                       COALESCE(e.queries_7d, 0)::bigint AS queries_7d,
                       COALESCE(e.eligible_7d, 0)::bigint AS eligible_7d,
                       COALESCE(e.hits_7d, 0)::bigint AS hits_7d,
                       COALESCE(a.attempts_24h, 0)::bigint AS attempts_24h
                FROM q_agg q
                LEFT JOIN e_agg e ON e.scope_id = q.scope_id
                LEFT JOIN a_agg a ON a.scope_id = q.scope_id
                ORDER BY COALESCE(e.queries_7d, 0) DESC, q.questions_total DESC, q.scope_id ASC
                LIMIT 15
                """,
                timeout=4,
            )
            for r in scope_rows:
                qt = int(r['questions_total'] or 0)
                vt = int(r['verified_total'] or 0)
                qs = int(r['queries_7d'] or 0)
                es = int(r['eligible_7d'] or 0)
                hs = int(r['hits_7d'] or 0)
                hr = _pct(hs, es)
                top_scopes.append({
                    'scope_id': str(r['scope_id']),
                    'title': str(r['scope_id']),
                    'subtitle': f"курсов: {int(r['courses_count'] or 0)}",
                    'host': str(r['scope_id']),
                    'questions_total': qt,
                    'verified_total': vt,
                    'verified_pct': _pct(vt, qt),
                    'queries_7d': qs,
                    'hits_7d': hs,
                    'hit_rate_7d': hr,
                    'coverage_rate_7d': hr,
                    'attempts_24h': int(r['attempts_24h'] or 0),
                })
        else:
            scope_rows = await conn.fetch(
                f"""
                WITH q_agg AS (
                    SELECT q.course_key AS scope_id,
                           MIN(q.site_host) AS site_host,
                           COUNT(*)::bigint AS questions_total,
                           COUNT(*) FILTER (WHERE EXISTS (
                               SELECT 1 FROM lms_answers a WHERE a.qid = q.id AND a.verified > 0
                           ))::bigint AS verified_total
                    FROM lms_questions q
                    WHERE q.platform = 'stepik'
                    GROUP BY q.course_key
                ),
                e_agg AS (
                    SELECT course_key AS scope_id,
                           COUNT(*)::bigint AS queries_7d,
                           COUNT(*) FILTER (WHERE eligible)::bigint AS eligible_7d,
                           COUNT(*) FILTER (WHERE eligible AND verified_hit)::bigint AS hits_7d
                    FROM lms_query_exposures
                    WHERE platform = 'stepik' AND created_at >= {UTC_7D_START}
                    GROUP BY course_key
                ),
                a_agg AS (
                    SELECT q.course_key AS scope_id, COUNT(a.id)::bigint AS attempts_24h
                    FROM lms_attempts a
                    JOIN lms_questions q ON q.id = a.qid
                    WHERE q.platform = 'stepik' AND a.created_at >= {UTC_TODAY_START}
                    GROUP BY q.course_key
                )
                SELECT q.scope_id,
                       q.site_host,
                       q.questions_total,
                       q.verified_total,
                       COALESCE(e.queries_7d, 0)::bigint AS queries_7d,
                       COALESCE(e.eligible_7d, 0)::bigint AS eligible_7d,
                       COALESCE(e.hits_7d, 0)::bigint AS hits_7d,
                       COALESCE(a.attempts_24h, 0)::bigint AS attempts_24h
                FROM q_agg q
                LEFT JOIN e_agg e ON e.scope_id = q.scope_id
                LEFT JOIN a_agg a ON a.scope_id = q.scope_id
                ORDER BY COALESCE(e.queries_7d, 0) DESC, q.questions_total DESC, q.scope_id ASC
                LIMIT 15
                """,
                timeout=4,
            )
            for r in scope_rows:
                qt = int(r['questions_total'] or 0)
                vt = int(r['verified_total'] or 0)
                qs = int(r['queries_7d'] or 0)
                es = int(r['eligible_7d'] or 0)
                hs = int(r['hits_7d'] or 0)
                hr = _pct(hs, es)
                top_scopes.append({
                    'scope_id': str(r['scope_id']),
                    'title': str(r['scope_id']),
                    'subtitle': str(r['site_host'] or 'stepik.org'),
                    'host': str(r['site_host'] or 'stepik.org'),
                    'questions_total': qt,
                    'verified_total': vt,
                    'verified_pct': _pct(vt, qt),
                    'queries_7d': qs,
                    'hits_7d': hs,
                    'hit_rate_7d': hr,
                    'coverage_rate_7d': hr,
                    'attempts_24h': int(r['attempts_24h'] or 0),
                })

        type_rows = await conn.fetch(
            f"""
            WITH q_types AS (
                SELECT q.qtype,
                       COUNT(*)::bigint AS questions_total,
                       COUNT(*) FILTER (WHERE EXISTS (
                           SELECT 1 FROM lms_answers a WHERE a.qid = q.id AND a.verified > 0
                       ))::bigint AS verified_total
                FROM lms_questions q
                WHERE q.platform = $1
                GROUP BY q.qtype
            ),
            e_types AS (
                SELECT qtype,
                       COUNT(*)::bigint AS queries_7d,
                       COUNT(*) FILTER (WHERE eligible)::bigint AS eligible_7d,
                       COUNT(*) FILTER (WHERE eligible AND verified_hit)::bigint AS hits_7d
                FROM lms_query_exposures
                WHERE platform = $1 AND created_at >= {UTC_7D_START}
                GROUP BY qtype
            ),
            ap_types AS (
                SELECT q.qtype,
                       COUNT(*)::bigint AS applies_7d,
                       COUNT(*) FILTER (WHERE e.result = 'full')::bigint AS successes_7d,
                       COUNT(*) FILTER (WHERE e.result = 'partial')::bigint AS partial_7d
                FROM lms_apply_events e
                JOIN lms_questions q ON q.id = e.qid
                WHERE e.platform = $1 AND e.created_at >= {UTC_7D_START}
                GROUP BY q.qtype
            )
            SELECT COALESCE(q.qtype, e.qtype, ap.qtype) AS qtype,
                   COALESCE(q.questions_total, 0)::bigint AS questions_total,
                   COALESCE(q.verified_total, 0)::bigint AS verified_total,
                   COALESCE(e.queries_7d, 0)::bigint AS queries_7d,
                   COALESCE(e.eligible_7d, 0)::bigint AS eligible_7d,
                   COALESCE(e.hits_7d, 0)::bigint AS hits_7d,
                   COALESCE(ap.applies_7d, 0)::bigint AS applies_7d,
                   COALESCE(ap.successes_7d, 0)::bigint AS successes_7d,
                   COALESCE(ap.partial_7d, 0)::bigint AS partial_7d
            FROM q_types q
            FULL OUTER JOIN e_types e ON e.qtype = q.qtype
            FULL OUTER JOIN ap_types ap ON ap.qtype = COALESCE(q.qtype, e.qtype)
            ORDER BY COALESCE(q.questions_total, 0) DESC, COALESCE(e.queries_7d, 0) DESC, qtype ASC
            LIMIT 20
            """,
            platform,
            timeout=4,
        )
        for r in type_rows:
            qt = int(r['questions_total'] or 0)
            vt = int(r['verified_total'] or 0)
            qs = int(r['queries_7d'] or 0)
            es = int(r['eligible_7d'] or 0)
            hs = int(r['hits_7d'] or 0)
            ap = int(r['applies_7d'] or 0)
            sc = int(r['successes_7d'] or 0)
            hr = _pct(hs, es)
            question_types.append({
                'qtype': str(r['qtype']),
                'questions_total': qt,
                'verified_total': vt,
                'verified_pct': _pct(vt, qt),
                'queries_7d': qs,
                'hits_7d': hs,
                'hit_rate_7d': hr,
                'coverage_rate_7d': hr,
                'applies_7d': ap,
                'successes_7d': sc,
                'partial_7d': int(r['partial_7d'] or 0),
                'apply_rate_7d': _pct(sc, ap),
            })

    hr24 = _pct(h24, e24)
    hr7 = _pct(h7, e7)
    return {
        **PLATFORM_META[platform],
        'questions_total': q_total,
        'verified_total': verified_total,
        'verified_pct': _pct(verified_total, q_total),
        'answers_total': int(ans['answers_total'] or 0),
        'verified_answers_sum': int(ans['verified_answers_sum'] or 0),
        'scopes_total': int(counts['scopes_total'] or 0),
        'queries_24h': q24,
        'eligible_24h': e24,
        'hits_24h': h24,
        'hit_rate_24h': hr24,
        'coverage_rate_24h': hr24,
        'queries_7d': q7,
        'eligible_7d': e7,
        'hits_7d': h7,
        'hit_rate_7d': hr7,
        'coverage_rate_7d': hr7,
        'attempts_24h': int(counts['attempts_24h'] or 0),
        'unknown_open': int(counts['unknown_open'] or 0),
        'quarantine_pending': int(counts['quarantine_pending'] or 0),
        'contradictions_open': int(ans['contradictions_open'] or 0),
        'selection_votes_total': int(sel['votes_total'] or 0) if sel else 0,
        'selection_questions_count': int(sel['questions_count'] or 0) if sel else 0,
        'top_scopes': top_scopes,
        'question_types': question_types,
    }


async def fetch_daily_series(conn: asyncpg.Connection, days: int = 7) -> list[dict[str, Any]]:
    rows = await conn.fetch(
        f"""
        WITH dates AS (
            SELECT ({UTC_TODAY} - i)::date AS day
            FROM generate_series($1::int - 1, 0, -1) AS i
        ),
        active AS (
            SELECT activity_date AS day, user_id FROM user_daily_activity
            WHERE activity_date >= {UTC_TODAY} - ($1::int - 1)
            UNION
            SELECT metric_date, user_id FROM user_subnet_daily
            WHERE metric_date >= {UTC_TODAY} - ($1::int - 1)
            UNION
            SELECT (last_seen_at AT TIME ZONE 'UTC')::date, user_id FROM user_install_devices
            WHERE last_seen_at >= (({UTC_TODAY} - ($1::int - 1))::timestamp AT TIME ZONE 'UTC')
            UNION
            SELECT (last_active_at AT TIME ZONE 'UTC')::date, id FROM users
            WHERE last_active_at >= (({UTC_TODAY} - ($1::int - 1))::timestamp AT TIME ZONE 'UTC')
        ),
        u_daily AS (
            SELECT day, array_agg(user_id) AS user_ids FROM active GROUP BY day
        ),
        oe_daily AS (
            SELECT metric_date AS day,
                   COALESCE(SUM(queries_total), 0)::bigint AS queries,
                   COALESCE(SUM(verified_hits), 0)::bigint AS hits
            FROM openedu_v2_query_metrics_daily
            WHERE metric_date >= {UTC_TODAY} - ($1::int - 1)
              AND metric_date <= {UTC_TODAY}
            GROUP BY metric_date
        ),
        lms_by_actor AS (
            SELECT (created_at AT TIME ZONE 'UTC')::date AS day, actor_hash,
                   COUNT(*) FILTER (WHERE platform = 'moodle')::bigint AS moodle_queries,
                   COUNT(*) FILTER (WHERE platform = 'moodle' AND eligible AND verified_hit)::bigint AS moodle_hits,
                   COUNT(*) FILTER (WHERE platform = 'stepik')::bigint AS stepik_queries,
                   COUNT(*) FILTER (WHERE platform = 'stepik' AND eligible AND verified_hit)::bigint AS stepik_hits
            FROM lms_query_exposures
            WHERE created_at >= ((date_trunc('day', NOW() AT TIME ZONE 'UTC') - (($1::int - 1) * INTERVAL '1 day')) AT TIME ZONE 'UTC')
            GROUP BY 1, 2
        ),
        lms_daily AS (
            SELECT day, array_agg(actor_hash) FILTER (WHERE actor_hash ~ '^[0-9a-f]{{64}}$') AS actors,
                   sum(moodle_queries) AS moodle_queries, sum(moodle_hits) AS moodle_hits,
                   sum(stepik_queries) AS stepik_queries, sum(stepik_hits) AS stepik_hits
            FROM lms_by_actor
            GROUP BY 1
        )
        SELECT d.day,
               u.user_ids, l.actors,
               COALESCE(oe.queries, 0)::bigint AS openedu_queries,
               COALESCE(oe.hits, 0)::bigint AS openedu_hits,
               COALESCE(l.moodle_queries, 0)::bigint AS moodle_queries,
               COALESCE(l.moodle_hits, 0)::bigint AS moodle_hits,
               COALESCE(l.stepik_queries, 0)::bigint AS stepik_queries,
               COALESCE(l.stepik_hits, 0)::bigint AS stepik_hits
        FROM dates d
        LEFT JOIN u_daily u ON u.day = d.day
        LEFT JOIN oe_daily oe ON oe.day = d.day
        LEFT JOIN lms_daily l ON l.day = d.day
        ORDER BY d.day ASC
        """,
        days,
        timeout=4,
    )
    series: list[dict[str, Any]] = []
    # Same identity across platforms, without sending the signing secret to SQL.
    anonymous = actor_hash(None)
    for r in rows:
        actors = set(r['actors'] or ())
        actors.discard(anonymous)
        actors.update(actor_hash(uid) for uid in r['user_ids'] or ())
        oe_q = int(r['openedu_queries'] or 0)
        mo_q = int(r['moodle_queries'] or 0)
        st_q = int(r['stepik_queries'] or 0)
        series.append({
            'day': r['day'],
            'label': r['day'].strftime('%d.%m'),
            'active_users': len(actors),
            'openedu_queries': oe_q,
            'openedu_hits': int(r['openedu_hits'] or 0),
            'moodle_queries': mo_q,
            'moodle_hits': int(r['moodle_hits'] or 0),
            'stepik_queries': st_q,
            'stepik_hits': int(r['stepik_hits'] or 0),
            'total_queries': oe_q + mo_q + st_q,
        })
    return series


@limited_admin_query
async def get_overview_dashboard(pool: asyncpg.Pool | None = None) -> dict[str, Any]:
    async with _conn_from(pool) as conn:
        users_summary = await fetch_users_summary(conn)
        openedu = await fetch_openedu_metrics(conn, include_breakdowns=False)
        moodle = await fetch_lms_platform_metrics(conn, 'moodle', include_breakdowns=False)
        stepik = await fetch_lms_platform_metrics(conn, 'stepik', include_breakdowns=False)
        daily_series = await fetch_daily_series(conn, days=7)
        users_summary['active_24h'] = daily_series[-1]['active_users']
        versions = await conn.fetch(
            f"""
            SELECT COALESCE(NULLIF(latest_extension_version, ''), 'Без версии') AS version,
                   COUNT(*)::bigint AS n,
                   SUM(COUNT(*)) OVER ()::bigint AS total
            FROM users
            WHERE last_active_at >= {UTC_7D_START}
            GROUP BY 1
            ORDER BY n DESC, 1 ASC
            LIMIT 6
            """,
            timeout=3,
        )
        api_errors_7d = await conn.fetchval(
            f"""
            SELECT COALESCE(SUM(count), 0)::bigint
            FROM api_error_metrics_daily
            WHERE metric_date >= {UTC_TODAY} - 6
            """,
            timeout=3,
        )
        latest_users = await conn.fetch(
            """
            SELECT id, telegram_id, telegram_username, telegram_first_name,
                   is_active, latest_extension_version, last_active_at
            FROM users
            ORDER BY last_active_at DESC
            LIMIT 6
            """,
            timeout=3,
        )

    platforms = [openedu, moodle, stepik]
    q_total = sum(p['questions_total'] for p in platforms)
    v_total = sum(p['verified_total'] for p in platforms)
    ans_total = sum(p['answers_total'] for p in platforms)
    q24 = sum(p['queries_24h'] for p in platforms)
    e24 = sum(p['eligible_24h'] for p in platforms)
    h24 = sum(p['hits_24h'] for p in platforms)
    q7 = sum(p['queries_7d'] for p in platforms)
    e7 = sum(p['eligible_7d'] for p in platforms)
    h7 = sum(p['hits_7d'] for p in platforms)
    att24 = sum(p['attempts_24h'] for p in platforms)
    unk_open = sum(p['unknown_open'] for p in platforms)
    quar_pending = sum(p['quarantine_pending'] for p in platforms)
    contra_open = sum(p['contradictions_open'] for p in platforms)

    return {
        'users_summary': users_summary,
        'platforms': platforms,
        'platforms_by_key': {p['platform']: p for p in platforms},
        'totals': {
            'questions_total': q_total,
            'verified_total': v_total,
            'verified_pct': _pct(v_total, q_total),
            'answers_total': ans_total,
            'queries_24h': q24,
            'hits_24h': h24,
            'hit_rate_24h': _pct(h24, e24),
            'queries_7d': q7,
            'hits_7d': h7,
            'hit_rate_7d': _pct(h7, e7),
            'attempts_24h': att24,
            'unknown_open': unk_open,
            'quarantine_pending': quar_pending,
            'contradictions_open': contra_open,
            'attention_total': unk_open + quar_pending + contra_open,
        },
        'daily_series': daily_series,
        'versions': [dict(r) for r in versions],
        'api_errors_7d': int(api_errors_7d or 0),
        'latest_users': [dict(r) for r in latest_users],
        'db_ok': True,
        'is_utc_calendar': True,
    }


@limited_admin_query
async def get_platform_dashboard(platform: str, pool: asyncpg.Pool | None = None) -> dict[str, Any]:
    async with _conn_from(pool) as conn:
        if platform == 'openedu':
            return await fetch_openedu_metrics(conn, include_breakdowns=True)
        return await fetch_lms_platform_metrics(conn, platform, include_breakdowns=True)


@limited_admin_query
async def list_openedu_questions(
    *,
    q: str = '',
    course_id: str = '',
    qtype: str = '',
    status: str = '',
    page: int = 1,
    size: int = 50,
    pool: asyncpg.Pool | None = None,
) -> dict[str, Any]:
    page = max(1, page)
    offset = (page - 1) * size
    c_filter = course_id.strip()
    qt_filter = qtype.strip()
    q_filter = q.strip()
    st_filter = status.strip()
    where_sql = """
        WHERE ($1::text = '' OR q.course_id = $1)
          AND ($2::text = '' OR q.question_type = $2)
          AND ($3::text = '' OR strpos(lower(q.prompt), lower($3)) > 0
               OR strpos(lower(q.question_key), lower($3)) > 0
               OR strpos(lower(q.course_id), lower($3)) > 0)
          AND CASE $4::text
              WHEN 'verified' THEN EXISTS (
                  SELECT 1 FROM openedu_v2_answers a
                  WHERE a.test_key = q.test_key AND a.question_key = q.question_key AND a.verified_count > 0
              )
              WHEN 'unverified' THEN NOT EXISTS (
                  SELECT 1 FROM openedu_v2_answers a
                  WHERE a.test_key = q.test_key AND a.question_key = q.question_key AND a.verified_count > 0
              )
              WHEN 'conflict' THEN EXISTS (
                  SELECT 1 FROM openedu_v2_answers a
                  WHERE a.test_key = q.test_key AND a.question_key = q.question_key
                    AND a.verified_count > 0 AND a.incorrect_count > 0
              )
              ELSE TRUE END
    """
    async with _conn_from(pool) as conn:
        rows = await conn.fetch(
            f"""
            WITH page AS (
                SELECT q.test_key, q.question_key, q.course_id, q.question_type,
                       q.prompt, q.completed_count, q.updated_at,
                       COALESCE(c.title, '') AS course_title,
                       COUNT(*) OVER () AS total
                FROM openedu_v2_questions q
                LEFT JOIN openedu_v2_courses c ON c.course_id = q.course_id
                {where_sql}
                ORDER BY q.updated_at DESC, q.question_key ASC
                LIMIT $5 OFFSET $6
            )
            SELECT p.*,
                   (
                       SELECT COALESCE(jsonb_agg(jsonb_build_object(
                           'text', a.answer_text,
                           'verified', a.verified_count,
                           'incorrect', a.incorrect_count,
                           'fallback', a.fallback_count
                       ) ORDER BY a.verified_count DESC, a.fallback_count DESC, a.answer_key ASC), '[]'::jsonb)
                       FROM openedu_v2_answers a
                       WHERE a.test_key = p.test_key AND a.question_key = p.question_key
                   ) AS answers
            FROM page p
            ORDER BY p.updated_at DESC, p.question_key ASC
            """,
            c_filter,
            qt_filter,
            q_filter,
            st_filter,
            size,
            offset,
            timeout=4,
        )
        if rows:
            total = int(rows[0]['total'])
        elif page > 1:
            total = int(
                await conn.fetchval(
                    f'SELECT COUNT(*)::bigint FROM openedu_v2_questions q {where_sql}',
                    c_filter,
                    qt_filter,
                    q_filter,
                    st_filter,
                    timeout=4,
                )
                or 0
            )
        else:
            total = 0
        courses = await conn.fetch(
            'SELECT course_id FROM openedu_v2_courses ORDER BY updated_at DESC LIMIT 100',
            timeout=3,
        )
        qtypes = await conn.fetch(
            "SELECT DISTINCT question_type FROM openedu_v2_questions WHERE question_type != '' ORDER BY 1",
            timeout=3,
        )
    items = []
    for row in rows:
        item = dict(row)
        raw_ans = item.get('answers')
        item['answers'] = json.loads(raw_ans) if isinstance(raw_ans, str) else (raw_ans or [])
        items.append(item)
    return {
        'rows': items,
        'total': total,
        'choices': {
            'courses': [str(r['course_id']) for r in courses],
            'qtypes': [str(r['question_type']) for r in qtypes],
        },
    }


@limited_admin_query
async def list_openedu_contradictions(
    *,
    page: int = 1,
    size: int = 50,
    pool: asyncpg.Pool | None = None,
) -> dict[str, Any]:
    page = max(1, page)
    offset = (page - 1) * size
    async with _conn_from(pool) as conn:
        summary = await conn.fetchrow(
            """
            SELECT
                COUNT(*)::bigint AS contradictory_answers,
                COUNT(DISTINCT (a.test_key, a.question_key))::bigint AS contradictory_questions,
                COUNT(*) FILTER (
                    WHERE COALESCE(q.question_type, 'unknown') NOT IN ('multiple_choice', 'drag_table', 'matching_table', 'drag_order')
                )::bigint AS real_contradictory_answers,
                COUNT(*) FILTER (
                    WHERE COALESCE(q.question_type, 'unknown') IN ('multiple_choice', 'drag_table', 'matching_table', 'drag_order')
                )::bigint AS group_graded_artifact_answers
            FROM openedu_v2_answers a
            LEFT JOIN openedu_v2_questions q ON q.test_key = a.test_key AND q.question_key = a.question_key
            WHERE a.verified_count > 0 AND a.incorrect_count > 0
            """,
            timeout=4,
        )
        rows = await conn.fetch(
            """
            SELECT a.test_key, a.question_key, COALESCE(q.course_id, '') AS course_id,
                   COALESCE(q.question_type, 'unknown') AS question_type,
                   LEFT(COALESCE(q.prompt, ''), 180) AS prompt_preview,
                   a.answer_text, a.verified_count, a.incorrect_count, a.fallback_count
            FROM openedu_v2_answers a
            LEFT JOIN openedu_v2_questions q ON q.test_key = a.test_key AND q.question_key = a.question_key
            WHERE a.verified_count > 0 AND a.incorrect_count > 0
            ORDER BY (a.verified_count + a.incorrect_count) DESC, a.test_key ASC, a.question_key ASC, a.answer_key ASC
            LIMIT $1 OFFSET $2
            """,
            size,
            offset,
            timeout=4,
        )
    summary_dict = dict(summary) if summary else {
        'contradictory_answers': 0,
        'contradictory_questions': 0,
        'real_contradictory_answers': 0,
        'group_graded_artifact_answers': 0,
    }
    return {
        'summary': summary_dict,
        'rows': [dict(r) for r in rows],
        'total': int(summary_dict['contradictory_answers'] or 0),
    }


@limited_admin_query
async def list_lms_quarantine_for_platform(
    platform: str,
    *,
    site_host: str = '',
    qtype: str = '',
    reason: str = '',
    status: str = '',
    page: int = 1,
    size: int = 50,
    pool: asyncpg.Pool | None = None,
) -> dict[str, Any]:
    page = max(1, page)
    offset = (page - 1) * size
    host_filter = site_host.strip()
    qt_filter = qtype.strip()
    reason_filter = reason.strip()
    status_filter = status.strip()
    where_sql = f"""
        WHERE platform = $5
          AND {lms_quarantine.FILTER}
          AND ($4::text = '' OR status = $4)
    """
    async with _conn_from(pool) as conn:
        rows = await conn.fetch(
            f"""
            SELECT id, platform, site_host, course_key, test_key, qtype, reason, status,
                   occurrences, payload, recovered_question_key, recovery_error, updated_at,
                   COUNT(*) OVER () AS total
            FROM lms_quarantine
            {where_sql}
            ORDER BY id DESC
            LIMIT $6 OFFSET $7
            """,
            host_filter,
            qt_filter,
            reason_filter,
            status_filter,
            platform,
            size,
            offset,
            timeout=4,
        )
        if rows:
            total = int(rows[0]['total'])
        elif page > 1:
            total = int(
                await conn.fetchval(
                    f'SELECT COUNT(*)::bigint FROM lms_quarantine {where_sql}',
                    host_filter,
                    qt_filter,
                    reason_filter,
                    status_filter,
                    platform,
                    timeout=4,
                )
                or 0
            )
        else:
            total = 0
    return {
        'rows': [dict(r) for r in rows],
        'total': total,
    }


@limited_admin_query
async def list_lms_contradictions(
    platform: str,
    *,
    page: int = 1,
    size: int = 50,
    pool: asyncpg.Pool | None = None,
) -> dict[str, Any]:
    page = max(1, page)
    offset = (page - 1) * size
    async with _conn_from(pool) as conn:
        rows = await conn.fetch(
            """
            SELECT q.id, q.site_host, q.course_key, q.test_key, q.qtype,
                   q.body->'segments' AS segments,
                   a.answer_key, a.response, a.verified, a.incorrect, a.conflicts, a.selected,
                   a.updated_at,
                   COUNT(*) OVER () AS total
            FROM lms_answers a
            JOIN lms_questions q ON q.id = a.qid
            WHERE q.platform = $1
              AND a.conflicts > 0
            ORDER BY a.conflicts DESC, (a.verified + a.incorrect) DESC, a.updated_at DESC, q.id DESC, a.answer_key ASC
            LIMIT $2 OFFSET $3
            """,
            platform,
            size,
            offset,
            timeout=4,
        )
        if rows:
            total = int(rows[0]['total'])
        elif page > 1:
            total = int(
                await conn.fetchval(
                    """
                    SELECT COUNT(*)::bigint
                    FROM lms_answers a
                    JOIN lms_questions q ON q.id = a.qid
                    WHERE q.platform = $1
                      AND a.conflicts > 0
                    """,
                    platform,
                    timeout=4,
                )
                or 0
            )
        else:
            total = 0
    items = []
    for r in rows:
        item = dict(r)
        raw_seg = item.get('segments')
        segs = json.loads(raw_seg) if isinstance(raw_seg, str) else (raw_seg or [])
        item['prompt'] = ' '.join(str(s) for s in segs) if isinstance(segs, list) else str(segs)
        raw_resp = item.get('response')
        parsed_resp = json.loads(raw_resp) if isinstance(raw_resp, str) else raw_resp
        item['answer_text'] = (
            json.dumps(parsed_resp, ensure_ascii=False)
            if isinstance(parsed_resp, (dict, list))
            else str(parsed_resp)
        )
        items.append(item)
    return {
        'rows': items,
        'total': total,
    }
