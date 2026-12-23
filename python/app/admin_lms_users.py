"""Combine LMS activity for just the users selected by the admin page."""
from .lms_v3_service import actor_hash

# Aggregate each stream independently so repeat views cannot multiply attempts.
_ACTIVITY = """
WITH activity AS (
    SELECT s.actor_hash, q.platform, q.site_host, q.course_key, q.test_key,
           count(*) AS questions_count,
           count(*) FILTER (WHERE contribution @? '$.* ? (@.verified == 1)') AS completions_count,
           0 AS attempts_count, 0 AS attempts_24h, 0 AS exposures, max(s.updated_at) AS last_activity
    FROM lms_participant_state s JOIN lms_questions q ON q.id=s.qid
    WHERE s.actor_hash = ANY($1::varchar[])
    GROUP BY 1,2,3,4,5
    UNION ALL
    SELECT a.actor_hash, q.platform, q.site_host, q.course_key, q.test_key,
           0, 0, count(*), count(*) FILTER (WHERE a.created_at >= now() - interval '24 hours'),
           0, max(a.created_at)
    FROM lms_attempts a JOIN lms_questions q ON q.id=a.qid
    WHERE a.actor_hash = ANY($1::varchar[])
    GROUP BY 1,2,3,4,5
    UNION ALL
    SELECT actor_hash, platform, site_host, course_key, test_key,
           0, 0, 0, 0, count(*), max(created_at)
    FROM lms_query_exposures
    WHERE actor_hash = ANY($1::varchar[]) AND created_at >= now() - interval '30 days'
    GROUP BY 1,2,3,4,5
)
SELECT actor_hash, count(*) FILTER (WHERE questions_count > 0) AS tests_count,
       sum(questions_count)::bigint AS questions_count,
       sum(completions_count)::bigint AS completions_count,
       sum(attempts_count)::bigint AS attempts_count, sum(attempts_24h)::bigint AS attempts_24h,
       sum(exposures)::bigint AS lms_exposures_30d,
       count(DISTINCT (platform, site_host)) FILTER (WHERE exposures > 0) AS lms_portals_30d,
       max(last_activity) AS last_activity
"""
_PAGE = _ACTIVITY + " FROM activity GROUP BY actor_hash"
_DETAIL = _ACTIVITY + """
    , platform, site_host, course_key, test_key
    FROM activity
    GROUP BY GROUPING SETS ((actor_hash), (actor_hash, platform, site_host, course_key, test_key))
    ORDER BY grouping(test_key) DESC, last_activity DESC, platform, site_host, course_key, test_key
    LIMIT 31
"""


async def add_lms_activity(conn, users, *, detail=False):
    """Update counters in place. For a single profile also return its 30 latest tests."""
    by_actor = {actor_hash(uid): counters for uid, counters in users.items()}
    tests = []
    if not by_actor:
        return tests
    for counters in users.values():
        counters.update(lms_exposures_30d=0, lms_portals_30d=0)
    for row in await conn.fetch(_DETAIL if detail else _PAGE, list(by_actor)):
        if detail and row['test_key'] is not None:
            tests.append(dict(row))
            continue
        counters = by_actor[row['actor_hash']]
        for key in ('tests_count', 'questions_count', 'completions_count', 'attempts_count', 'attempts_24h'):
            if key in counters:
                counters[key] += row[key]
        for key in ('lms_exposures_30d', 'lms_portals_30d'):
            counters[key] = row[key]
    return tests
