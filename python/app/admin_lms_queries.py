"""Read-only dashboard queries. Inventory is cumulative, events use the selected window."""
import asyncio
import json
from contextlib import asynccontextmanager

import asyncpg
from fastapi import HTTPException

from .database import database, limited_admin_query
from .lms_privacy import skeleton
from .lms_v3_service import _unknown_item


# One row per question or event. Never multiply attempts by answers or exposures.
# WAU includes the whole week even when the selected window is shorter.
SUMMARY = """
WITH facts AS (
    SELECT platform, site_host, qtype, course_key, test_key, 'question' kind,
           coalesce(a.n,0) verified, NULL::text actor_hash, NULL::timestamptz stamp,
           false eligible, false hit, NULL::text result
    FROM lms_questions q LEFT JOIN (
        SELECT qid, count(*) n FROM lms_answers WHERE verified>0 GROUP BY qid
    ) a ON q.id=a.qid
    UNION ALL
    SELECT platform, site_host, qtype, NULL, NULL, 'query', 0, actor_hash, created_at,
           eligible, eligible AND verified_hit, NULL
    FROM lms_query_exposures WHERE created_at >= now()-greatest($3::int,7)*interval '1 day'
    UNION ALL
    SELECT e.platform, e.site_host, q.qtype, NULL, NULL, 'apply', 0, NULL,
           e.created_at, false, false, e.result
    FROM lms_apply_events e JOIN lms_questions q ON q.id=e.qid
    WHERE e.created_at >= now()-$3*interval '1 day'
    UNION ALL
    SELECT platform, site_host, qtype, NULL, NULL, 'task', 0, NULL, last_seen,
           false, false, status FROM lms_unknown_tasks
    WHERE last_seen >= now()-$3*interval '1 day'
), scoped AS (
    SELECT *, stamp >= now()-$3*interval '1 day' recent FROM facts
    WHERE ($1::text='' OR platform=$1) AND ($2::text='' OR site_host=$2)
)
SELECT platform, site_host, qtype,
       count(DISTINCT (platform,site_host)) portals,
       count(DISTINCT (platform,site_host,course_key)) FILTER (WHERE kind='question') courses,
       count(DISTINCT (platform,site_host,course_key,test_key)) FILTER (WHERE kind='question') tests,
       count(*) FILTER (WHERE kind='question') questions, coalesce(sum(verified),0)::bigint answers,
       count(*) FILTER (WHERE kind='query' AND recent) exposures,
       count(*) FILTER (WHERE eligible AND recent) eligible,
       count(*) FILTER (WHERE hit AND recent) hits,
       count(DISTINCT actor_hash) FILTER (WHERE stamp >= now()-interval '7 days') wau,
       count(*) FILTER (WHERE kind='apply') applies,
       count(*) FILTER (WHERE kind='apply' AND result='full') successes,
       count(*) FILTER (WHERE kind='apply' AND result='partial') partial,
       count(*) FILTER (WHERE kind='task') unknowns,
       count(*) FILTER (WHERE kind='task' AND result='new') fresh
FROM scoped GROUP BY GROUPING SETS ((), (platform), (platform,site_host), (qtype))
ORDER BY exposures DESC, questions DESC, platform, site_host, qtype
"""

SCOPE = "($1::text='' OR platform=$1) AND ($2::text='' OR site_host=$2) AND ($3::text='' OR qtype=$3)"
CATALOG_WHERE = f"""{SCOPE}
      AND ($4::text='' OR strpos(lower(body->>'segments'),lower($4))>0)
      AND CASE $5::text
          WHEN 'verified' THEN EXISTS (SELECT FROM lms_answers WHERE qid=q.id AND verified>0)
          WHEN 'unverified' THEN NOT EXISTS (SELECT FROM lms_answers WHERE qid=q.id AND verified>0)
          WHEN 'conflict' THEN EXISTS (SELECT FROM lms_answers WHERE qid=q.id AND conflicts>0)
          ELSE true END"""
CATALOG = f"""
WITH page AS (
    SELECT id, platform, site_host, course_key, test_key, qtype, body->'segments' segments,
           updated_at, count(*) OVER () total
    FROM lms_questions q WHERE {CATALOG_WHERE}
    ORDER BY updated_at DESC,id DESC LIMIT $6 OFFSET $7
)
SELECT p.*, (SELECT count(*) FROM lms_participant_state WHERE qid=p.id) participants,
       (SELECT count(*) FROM lms_attempts WHERE qid=p.id) attempts,
       (SELECT jsonb_agg(jsonb_build_object('value',response,'verified',verified,
                'incorrect',incorrect,'conflicts',conflicts,'selected',selected)
                ORDER BY verified DESC, selected DESC, answer_key)
        FROM lms_answers WHERE qid=p.id) answers
FROM page p ORDER BY updated_at DESC,id DESC
"""
CATALOG_COUNT = f"SELECT count(*)::bigint FROM lms_questions q WHERE {CATALOG_WHERE}"
TASKS_WHERE = f"{SCOPE} AND ($4::text='' OR reason=$4)"
TASKS = f"""
SELECT id,platform,site_host,course_key,test_key,qtype,reason,status,hits occurrences,
       first_seen first_seen_at,last_seen last_seen_at,sample,count(*) OVER () total
FROM lms_unknown_tasks WHERE {TASKS_WHERE}
ORDER BY CASE WHEN $5::text='occurrences' THEN hits END DESC,last_seen DESC,id DESC
LIMIT $6 OFFSET $7
"""
TASKS_COUNT = f"SELECT count(*)::bigint FROM lms_unknown_tasks WHERE {TASKS_WHERE}"


def readable(value):
    if isinstance(value, dict):
        return '\n'.join(f'{key} → {readable(part)}' for key, part in value.items())
    if isinstance(value, list):
        return ' • '.join(map(readable, value))
    return str(value)


@asynccontextmanager
async def _admin_connection():
    try:
        async with database.pool.acquire(timeout=2) as conn:
            yield conn
    except (TimeoutError, asyncio.TimeoutError, asyncpg.QueryCanceledError) as exc:
        raise HTTPException(status_code=503, detail='Database busy') from exc


@limited_admin_query
async def listing(filters, page, size, tasks=False):
    args = [filters[k] for k in ('platform', 'site_host', 'qtype')]
    args.extend(filters[k] for k in (('reason', 'sort') if tasks else ('q', 'status')))
    async with _admin_connection() as conn:
        rows = await conn.fetch(TASKS if tasks else CATALOG, *args, size, (page-1)*size)
        if rows:
            total = int(rows[0]['total'])
        elif page > 1:
            total = int(
                await conn.fetchval(
                    TASKS_COUNT if tasks else CATALOG_COUNT,
                    *(args[:4] if tasks else args),
                ) or 0
            )
        else:
            total = 0
        options = await conn.fetch("""
            SELECT DISTINCT platform,site_host,qtype,reason FROM lms_unknown_tasks
            WHERE $1::text='' OR platform=$1
        """ if tasks else """
            SELECT DISTINCT platform,site_host,qtype FROM lms_questions
            WHERE $1::text='' OR platform=$1
        """, args[0])
    items = []
    for row in rows:
        if tasks:
            item = _unknown_item(row)
            item.update(course_key=row['course_key'], test_key=row['test_key'])
            item['diagnostic'] = json.dumps(item, ensure_ascii=False, default=str, indent=2)
            sample = json.loads(row['sample']) if isinstance(row['sample'], str) else row['sample']
            dom = skeleton(sample.get('domSkeleton')) if isinstance(sample, dict) else None
            item['dom'] = json.dumps(dom, ensure_ascii=False, indent=2) if dom else None
        else:
            item = dict(row)
            item['prompt'] = ' '.join(json.loads(row['segments'] or '[]') or [])
            item['answers'] = json.loads(row['answers'] or '[]')
            for answer in item['answers']:
                answer['text'] = readable(answer['value'])
        items.append(item)
    return dict(rows=items, total=total,
                choices={k: sorted({r[k] for r in options}) for k in
                         (['site_host','qtype','reason'] if tasks else ['site_host','qtype'])})


async def quarantine(conn, platform, host, days):
    # Optional on newer installations. Only expose grouped reasons, never payloads.
    if not await conn.fetchval("SELECT to_regclass('lms_quarantine')"):
        return None
    return await conn.fetch("""
        SELECT platform,site_host,reason,count(*) n,max(created_at) latest
        FROM lms_quarantine WHERE ($1::text='' OR platform=$1) AND ($2::text='' OR site_host=$2)
          AND created_at >= now()-$3::int*interval '1 day'
        GROUP BY 1,2,3 ORDER BY n DESC,latest DESC
    """, platform, host, days)


@limited_admin_query
async def dashboard(days=7, platform='', site_host='', section='lms'):
    async with _admin_connection() as conn:
        rows = await conn.fetch(SUMMARY, platform, site_host, days)
        result = dict(summary=next(r for r in rows if not any(r[k] for k in ('platform','site_host','qtype'))),
                      hosts=[r for r in rows if r['site_host']],
                      types=[r for r in rows if r['qtype']],
                      platforms={r['platform']: r for r in rows if r['platform'] and not r['site_host']},
                      quarantine=await quarantine(conn, platform, site_host, days))
        if section == 'lms':
            return result
        result['versions'] = await conn.fetch("""
            SELECT latest_extension_version version,count(*) n, sum(count(*)) OVER () total
            FROM users WHERE last_active_at >= now()-$1::int*interval '1 day'
            GROUP BY 1 ORDER BY n DESC,1
        """, days)
        result['errors'] = await conn.fetch("""
            SELECT status_code,sum(count) n FROM api_error_metrics_daily
            WHERE metric_date > current_date-$1::int GROUP BY 1 ORDER BY 1
        """, days)
        result['daily'] = await conn.fetch("""
            SELECT current_date-i AS day,coalesce(sum(queries_total),0) queries,
                   coalesce(sum(verified_hits+fallback_hits),0) hits
            FROM generate_series($1::int-1,0,-1) i LEFT JOIN openedu_v2_query_metrics_daily
              ON metric_date=current_date-i GROUP BY 1 ORDER BY 1
        """, days)
        if section == 'overview':
            result['courses'] = {r['course_id']: r for r in await conn.fetch("""
                SELECT course_id,sum(queries_total) queries,sum(verified_hits+fallback_hits) hits
                FROM openedu_v2_query_metrics_daily WHERE metric_date > current_date-7 GROUP BY 1
            """)}
            return result
        result['apply'] = await conn.fetch("""
            SELECT question_type qtype,sum(attempts_count) applies,sum(full_success_count) successes,
                   sum(partial_count) partial FROM openedu_v2_apply_metrics_daily
            WHERE metric_date > current_date-$1::int GROUP BY 1 ORDER BY applies DESC
        """, days)
        result['lms_daily'] = await conn.fetch("""
            SELECT current_date-i AS day,count(event_id) queries,
                   count(*) FILTER (WHERE eligible AND verified_hit) hits,
                   count(*) FILTER (WHERE eligible) eligible
            FROM generate_series($1::int-1,0,-1) i LEFT JOIN lms_query_exposures
              ON created_at >= current_date-i AND created_at < current_date-i+1
            GROUP BY 1 ORDER BY 1
        """, days)
        return result
