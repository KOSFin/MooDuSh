"""Admin maintenance. All SQL identifiers below are internal constants."""

import asyncio
import json
import re
from collections import Counter, defaultdict
from datetime import timedelta
from typing import Literal, get_args

import asyncpg
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from . import maintenance_moodle as moodle
from .config import settings
from .database import (
    _WHOLE_GROUP_GRADED_TYPES,
    database,
    is_generic_fallback_prompt,
    limited_admin_query,
    redact_unknown_task_text,
)
from .lms_privacy import redact
from .request_limits import read_bounded_body
from .security import (
    ADMIN_CSRF_FIELD,
    require_admin_session,
    verify_admin_csrf,
    verify_admin_password,
)

router = APIRouter(prefix='/api/admin/maintenance')

Action = Literal[
    'purge_openedu_quarantine_unrecoverable',
    'purge_openedu_unknown_obsolete',
    'cleanup_openedu_mc_contradictions',
    'purge_openedu_garbage_questions',
    'rehash_moodle_dirty_verifiable',
    'purge_moodle_dirty_unrehashable',
    'purge_lms_unknown_obsolete',
    'prune_client_logs',
]


class Options(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    client_logs_older_than_days: int = Field(14, ge=7, le=36500)
    quarantine_older_than_days: int = Field(0, ge=0, le=36500)
    only_zero_verified: bool = True
    before_id: int | None = Field(None, gt=0, le=2**63 - 1)


class Cleanup(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    dry_run: bool = True
    actions: list[Action] = Field(min_length=1, max_length=len(get_args(Action)))
    batch_limit: int = Field(500, ge=1, le=2000)
    params: Options = Field(default_factory=Options)


def cookie_auth(request):
    auth = request.headers.get('authorization', '')
    token = request.headers.get('x-admin-token') or (auth[7:] if auth[:7].lower() == 'bearer ' else '')
    if (
        token
        and token.isascii()
        and settings.admin_token.strip()
        and not re.search(r'change[_-]?me', settings.admin_token, re.IGNORECASE)
        and verify_admin_password(token)
    ):
        return False
    require_admin_session(request)
    return True


def safe(value):
    text = re.sub(r'(?i)(?:https?://|(?:token)?pluginfile\.php/|<[^>]*>)[^\s]*', '[resource]', str(value))
    text = re.sub(
        r'(?i)\b(?:student|student_id|user_id|username|participant|signature|sessionid|moodlesession|фио)\s*[:=]\s*\S+',
        '[redacted]',
        text,
    )
    text = re.sub(r'\b\d{3}[- ]\d{3}[- ]\d{3}[- ]?\d{2}\b', '[redacted]', text)
    return redact_unknown_task_text(redact(text), max_chars=140)


def sample(row, *fields):
    result = {}
    for key in fields:
        value = row[key]
        if key == 'question_key' and isinstance(value, str) and re.fullmatch(r'q2_[0-9a-fA-F]{32,64}', value):
            result[key] = value
        else:
            result[key] = safe(value) if isinstance(value, str) else value
    return result


def age(stamp, logs=False):
    middle = f"WHEN {stamp} >= now()-interval '14 days' THEN '7-14d'" if logs else ''
    return f"""CASE WHEN {stamp} >= now()-interval '7 days' THEN '<7d' {middle}
               WHEN {stamp} >= now()-interval '30 days' THEN '{'14-30d' if logs else '7-30d'}'
               ELSE '>30d' END"""


async def breakdown(conn, table, dimensions):
    """Compute independent marginals in one pass, without a high-cardinality cross product."""
    columns = ','.join(dimensions)
    sets = ','.join(f'({name})' for name in dimensions)
    result = {f'by_{name}': Counter() for name in dimensions}
    sql = f"""SELECT {columns}, count(*) AS n FROM (
        SELECT {','.join(f'{expr} AS {name}' for name, expr in dimensions.items())}
        FROM {table}
    ) source GROUP BY GROUPING SETS ((),{sets})"""
    for row in await conn.fetch(sql):
        for name in dimensions:
            if row[name] is not None:
                result['by_' + name][safe(row[name])] += row['n']
                break
        else:
            result['total'] = row['n']
    return result


class ShortReads:
    """Return each page to the caller only after the connection is back in the pool."""

    async def fetch(self, sql, *args, log_aggregate=False):
        async with database.pool.acquire(timeout=3) as conn, conn.transaction(readonly=True):
            timeout = '30s' if log_aggregate else '15s'
            await conn.execute(f"SET LOCAL lock_timeout='500ms'; SET LOCAL statement_timeout='{timeout}'")
            return await conn.fetch(sql, *args)

    async def fetchval(self, sql, *args):
        return (await self.fetch(sql, *args))[0][0]


PAGE = 250


async def pages(reader, sql, before=None):
    """Scan descending positive identity keys. New arrivals cannot extend the scan."""
    while True:
        rows = await reader.fetch(sql, before, PAGE)
        if not rows:
            return
        yield rows
        if len(rows) < PAGE:
            return
        before = rows[-1]['id']


async def inventory(conn):
    tables = [
        dict(r)
        for r in await conn.fetch("""
        SELECT relname AS name, pg_total_relation_size(relid) AS total_bytes,
            pg_relation_size(relid) AS relation_bytes, pg_indexes_size(relid) AS index_bytes,
            n_live_tup,n_dead_tup,last_autovacuum,last_autoanalyze
        FROM pg_stat_user_tables WHERE schemaname=current_schema() ORDER BY total_bytes DESC
    """)
    ]
    legacy_names = {
        'openedu_tests',
        'openedu_questions',
        'openedu_answer_stats',
        'openedu_participant_question_state',
        'openedu_attempts',
        'extension_logs',
        'questions',
        'answers',
        'submissions',
    }
    legacy = [
        {
            'name': row['name'],
            'rows': row['n_live_tup'],
            'estimated': True,
            'size_mb': round(row['total_bytes'] / 1048576, 3),
        }
        for row in tables
        if row['name'] in legacy_names
    ]
    return tables, legacy


UNRECOVERABLE = {
    'no_selected_answers',
    'still_quarantined:empty_prompt',
    'still_quarantined:unknown_question_type',
}


def recovery(row):
    try:
        raw = json.loads(row['payload'])
        question = raw.get('question', {}) if isinstance(raw, dict) else {}
        answers = question.get('answers', []) if isinstance(question, dict) else []
        if answers is None:
            answers = []
        if not isinstance(answers, list) or not all(isinstance(a, dict) for a in answers):
            return 'invalid_payload', 0, 0
        selected = sum(bool(a.get('selected')) for a in answers)
        if row['recovered_at']:
            return 'recovered', len(answers), selected
        reason, _ = database.prepare_quarantine_recovery(dict(row, payload=raw))
        return reason or 'recoverable', len(answers), selected
    except (ValueError, TypeError, AttributeError, OverflowError, RecursionError):
        return 'invalid_payload', 0, 0


REPORTS = """
    SELECT id,xmin::text AS version,test_key,question_key,course_id,vertical_id,payload,prompt_preview,
           reason,question_type,recovered_at,created_at,now() AS stamp
    FROM openedu_v2_parse_reports WHERE ($1::bigint IS NULL OR id<$1)
    ORDER BY id DESC LIMIT $2
"""


def validate_reports(rows):
    return [(row, *recovery(row)) for row in rows]


async def quarantine(conn, batch=None):
    counts, examples = Counter(), defaultdict(list)
    stats = {'by_reason': Counter(), 'by_question_type': Counter(), 'by_age': Counter()}
    empty = recovered = total = 0
    before = batch.params.before_id if batch else None
    async for rows in pages(conn, REPORTS, before):
        for row, reason, answers, selected in await asyncio.to_thread(validate_reports, rows):
            total += 1
            empty += not selected
            if row['recovered_at']:
                recovered += 1
                reason = 'recovered'
            counts[reason] += 1
            if batch:
                cutoff = row['stamp'] - timedelta(days=batch.params.quarantine_older_than_days)
                if (reason not in UNRECOVERABLE and reason != 'recovered') or (
                    row['recovered_at'] or row['created_at']
                ) >= cutoff:
                    batch.skipped += 1
                    continue
            original = safe(row['reason'])
            if not batch:
                days = (row['stamp'] - row['created_at']).total_seconds() / 86400
                stats['by_age']['<7d' if days < 7 else '7-30d' if days <= 30 else '>30d'] += 1
                stats['by_reason'][original] += 1
                stats['by_question_type'][safe(row['question_type'])] += 1
                if len(examples[original]) >= 5:
                    continue
            item = sample(row, 'id', 'question_type', 'prompt_preview', 'created_at')
            item.update(reason=original, current=reason, answers=answers, selected=selected)
            if batch:
                batch.add(row['id'], item)
                if not batch.dry_run:
                    batch.versions.append(row['version'])
                    if len(batch.ids) == batch.limit:
                        if await conn.fetchval(
                            'SELECT EXISTS(SELECT FROM openedu_v2_parse_reports WHERE id<$1)', row['id']
                        ):
                            batch.next_before_id = row['id']
                        return
            else:
                examples[original].append(item)
    if batch:
        return
    stats['total'] = total
    for reason in ('empty_prompt', 'unknown_question_type'):
        stats['by_reason'].setdefault(reason, 0)
    for reason in (*UNRECOVERABLE, 'recoverable', 'recovered'):
        counts.setdefault(reason, 0)
    return dict(
        **stats,
        by_status={'pending': total - recovered, 'recovered': recovered},
        by_current_validation=counts,
        empty_or_missing_selected=empty,
        samples=examples,
        recovery_scope='Logs include recovered reports. Recovery scans recovered_at IS NULL '
        'after the cursor, subject to filters and a 5000-row page limit.',
    )


OPEN_QUESTIONS = """
    SELECT q.test_key,q.question_key,q.question_type,q.prompt,q.completed_count,
        q.updated_at AS last_seen_at, coalesce(a.verified,0) AS verified_count,
        coalesce(a.other,0) AS other_count,a.contradictions
    FROM (SELECT * FROM openedu_v2_questions
          WHERE ($1::text IS NULL OR (test_key,question_key)>($1,$2))
          ORDER BY test_key,question_key LIMIT $3) q
    CROSS JOIN LATERAL (
        SELECT sum(verified_count)::bigint verified,
               sum(fallback_count+incorrect_count)::bigint other,
               count(*) FILTER(WHERE verified_count>0 AND incorrect_count>0) contradictions
        FROM openedu_v2_answers WHERE test_key=q.test_key AND question_key=q.question_key
    ) a ORDER BY q.test_key,q.question_key
"""
NOISE = re.compile(
    r'MatchingTableVueApp|^Загрузка[.… ]*$|^[-+]?\d+(?:[.,]\d+)?$|'
    r'^Если в ответе получается не целое число',
    re.IGNORECASE,
)


async def questions(conn):
    categories = {
        key: {'count': 0, 'samples': []}
        for key in ('orphaned', 'empty', 'tiny', 'noise', 'mc_contradictions', 'non_mc_contradictions')
    }
    contradictions = {'mc': 0, 'non_mc': 0}
    total = 0
    cursor = (None, None)
    while rows := await conn.fetch(OPEN_QUESTIONS, *cursor, PAGE):
        await asyncio.to_thread(scan_questions, rows, categories, contradictions)
        total += len(rows)
        cursor = (rows[-1]['test_key'], rows[-1]['question_key'])
        if len(rows) < PAGE:
            break
    return {
        'total': total,
        'categories': categories,
        'contradictory_answers': contradictions,
        'activity': 'updated_at is last_seen_at. Attempts are test-wide. No per-question hit log.',
    }


def scan_questions(rows, categories, contradictions):
    for row in rows:
        prompt = row['prompt'].strip()
        group = 'mc' if row['question_type'] in _WHOLE_GROUP_GRADED_TYPES else 'non_mc'
        contradictions[group] += row['contradictions']
        flags = {
            'orphaned': not (row['verified_count'] or row['other_count']),
            'empty': not prompt,
            'tiny': len(prompt) < 8,
            'noise': NOISE.search(prompt) or is_generic_fallback_prompt(prompt),
            group + '_contradictions': row['contradictions'],
        }
        for key, hit in flags.items():
            if hit:
                info = categories[key]
                info['count'] += 1
                samples = info['samples']
                if len(samples) < 10 or row['last_seen_at'] > samples[-1]['last_seen_at']:
                    info['samples'].append(
                        sample(
                            row,
                            'question_key',
                            'question_type',
                            'prompt',
                            'verified_count',
                            'other_count',
                            'completed_count',
                            'last_seen_at',
                            'contradictions',
                        )
                    )
                    samples.sort(key=lambda r: r['last_seen_at'], reverse=True)
                    del samples[10:]


LMS_ROWS = """
    SELECT q.*,coalesce(a.verified,0) verified_count
    FROM (SELECT * FROM lms_questions WHERE ($1::bigint IS NULL OR id<$1)
          {platform} ORDER BY id DESC LIMIT $2) q
    CROSS JOIN LATERAL (SELECT sum(verified)::bigint verified FROM lms_answers WHERE qid=q.id) a
    ORDER BY q.id DESC
"""


def classify_page(rows):
    return [(row, *moodle.classify_with_reason(row)) for row in rows]


async def classified_rows(conn, moodle_only):
    sql = LMS_ROWS.format(platform="AND platform='moodle'" if moodle_only else '')
    async for rows in pages(conn, sql):
        classified = await asyncio.to_thread(classify_page, rows)
        candidates = [(row, plan) for row, _, _, plan, _ in classified if plan]
        targets = {}
        if candidates:
            # One indexed, scope-aware join for all destinations in this page.
            hits = await conn.fetch(
                """
                SELECT src,t.id,t.qtype,t.variant,t.fingerprint,t.body
                FROM unnest($1::bigint[],$2::text[]) AS pairs(src,new_key)
                JOIN lms_questions q ON q.id=src JOIN lms_questions t ON
                  (t.platform,t.site_host,t.course_key,t.test_key,t.question_key)=
                  (q.platform,q.site_host,q.course_key,q.test_key,new_key)
            """,
                [row['id'] for row, _ in candidates],
                [plan['question_key'] for _, plan in candidates],
            )
            targets = {r['src']: r for r in hits}
        for row, kind, reasons, plan, review_reason in classified:
            yield row, kind, reasons, plan, review_reason, targets.get(row['id'])


async def fill_last_hits(conn, items):
    if not items:
        return
    hits = await conn.fetch(
        """
        SELECT q.id,max(e.created_at) AS last_hit_at FROM lms_questions q
        JOIN lms_query_exposures e USING(platform,site_host,course_key,test_key,question_key)
        WHERE verified_hit AND q.id=ANY($1::bigint[]) GROUP BY q.id
    """,
        [item['id'] for item in items],
    )
    by_id = {r['id']: r['last_hit_at'] for r in hits}
    for item in items:
        item['last_hit_at'] = by_id.get(item['id'])


LMS_TYPES = ('clean', 'review', 'rehash_verifiable', 'dead_unmatchable')


async def lms_questions(conn, batch=None):
    groups = defaultdict(Counter)
    classes = {name: Counter(has_verified=0, zero_verified=0) for name in LMS_TYPES}
    examples, flags = defaultdict(list), Counter()
    review_reasons, review_flags, rehash_skips = Counter(), Counter(), Counter()
    collisions = total = 0
    async for row, kind, reasons, plan, review_reason, target in classified_rows(conn, batch is not None):
        total += 1
        status = 'has_verified' if row['verified_count'] else 'zero_verified'
        groups[safe(row['platform']), safe(row['qtype'])][status] += 1
        classes[kind][status] += 1
        flags.update(reasons)
        if kind == 'clean':
            continue
        item = sample(row, 'id', 'platform', 'site_host', 'qtype', 'verified_count', 'updated_at')
        item.update(classification=kind, flags=reasons, dead_unrehashable=kind == 'dead_unmatchable')
        if kind == 'review':
            item['review_reason'] = review_reason
            review_reasons[review_reason] += 1
            review_flags.update(reasons)
        body = json.loads(row['body'])
        if isinstance(body, dict):
            segments = body.get('segments')
            if isinstance(segments, list) and segments and isinstance(segments[0], str):
                item['prompt'] = safe(segments[0])
        if plan:
            collisions += bool(target)
            item.update(
                new_variant=plan['variant'],
                new_question_key=plan['question_key'],
                new_fingerprint=plan['fingerprint'],
                target_id=target['id'] if target else None,
                collision=bool(target),
                compatible=not target or moodle.compatible(row, target, plan),
            )
        can_rehash = plan and item['compatible']
        if row['platform'] == 'moodle' and not can_rehash:
            rehash_skips[review_reason or ('incompatible_target' if plan else kind)] += 1
        if batch:
            if batch.action == 'rehash_moodle_dirty_verifiable':
                eligible = can_rehash
            else:
                eligible = kind == 'dead_unmatchable' and (
                    not batch.params.only_zero_verified or not row['verified_count']
                )
            if eligible:
                batch.add(row['id'], item)
            else:
                batch.skipped += 1
        elif len(examples[kind + '_' + status]) < 10:
            examples[kind + '_' + status].append(item)
    await fill_last_hits(conn, batch.samples if batch else [item for group in examples.values() for item in group])
    totals = Counter()
    for count in groups.values():
        totals.update(count)
    return {
        'total': total,
        'has_verified': totals['has_verified'],
        'zero_verified': totals['zero_verified'],
        'by_platform_qtype': [
            {
                'platform': p,
                'qtype': q,
                'has_verified': c['has_verified'],
                'zero_verified': c['zero_verified'],
                'total': sum(c.values()),
            }
            for (p, q), c in groups.items()
        ],
        'classifications': classes,
        'review_by_reason': review_reasons,
        'review_by_flag': review_flags,
        'rehash_skipped_by_reason': rehash_skips,
        'flags': flags,
        'collisions': collisions,
        'samples': examples,
    }


def version(column):
    return f"""CASE WHEN {column} ~ '^v?[0-9]{{1,6}}([.][0-9]{{1,6}}){{2}}$'
        THEN string_to_array(ltrim({column},'v'),'.')::int[] END"""


async def diagnostics(conn, table, column, stamp):
    value = f"{column}->>'extensionVersion'"
    client = f"CASE WHEN {value} ~ '^v?[0-9]{{1,6}}([.][0-9]{{1,6}}){{0,3}}$' THEN {value} END"
    release = version(client)
    stats = await breakdown(
        conn,
        table,
        {
            'platform': 'platform',
            'site_host': 'site_host',
            'qtype': 'qtype',
            'reason': 'reason',
            'status': 'status',
            'age': age(stamp),
            'client_version': f"coalesce({client},'unknown')",
            'release': f"""CASE WHEN {release} < ARRAY[3,5,1] THEN 'pre-3.5.1'
                     WHEN {release} IS NOT NULL THEN '3.5.1+' ELSE 'unknown' END""",
        },
    )

    stats['recent_groups'] = [
        sample(r, *r.keys())
        for r in await conn.fetch(f"""
        SELECT platform, site_host, qtype, reason, status, {client} AS client_version,
            max({stamp}) AS last_seen_at, count(*) AS rows
        FROM {table} GROUP BY 1,2,3,4,5,6 ORDER BY max({stamp}) DESC LIMIT 50
    """)
    ]
    return stats


async def openedu_unknown_tasks(conn):
    unknown = await breakdown(
        conn,
        'openedu_v2_unknown_tasks',
        {
            'status': 'status',
            'reason': 'reason',
            'kind': 'block_type',
            'parser_version': 'parser_version',
            'client_version': 'extension_version',
            'age': age('last_seen_at'),
        },
    )
    unknown['top'] = [
        sample(r, *r.keys())
        for r in await conn.fetch("""
        SELECT status, reason, block_type, parser_version, extension_version, last_seen_at,
               occurrence_count AS occurrences,prompt_preview FROM openedu_v2_unknown_tasks
        ORDER BY occurrence_count DESC,last_seen_at DESC LIMIT 15""")
    ]
    return unknown


async def client_logs(conn):
    rows = await conn.fetch(
        f"""
        SELECT kind, severity AS level, {age('created_at', True)} AS age, count(*) AS n
        FROM client_logs GROUP BY 1, 2, 3
    """,
        log_aggregate=True,
    )
    by_kind, by_level, by_age, pairs = Counter(), Counter(), Counter(), Counter()
    for row in rows:
        kind, level, n = safe(row['kind']), safe(row['level']), row['n']
        by_kind[kind] += n
        by_level[level] += n
        by_age[row['age']] += n
        pairs[kind, level] += n
    top = [{'kind': kind, 'level': level, 'count': count} for (kind, level), count in pairs.most_common(10)]
    return {
        'total': sum(by_age.values()),
        'total_bytes': await conn.fetchval("SELECT pg_total_relation_size('client_logs')"),
        'by_kind': by_kind,
        'by_level': by_level,
        'by_age': by_age,
        'top': top,
        'top_kind_level': top,
    }


SECTIONS = frozenset(
    {
        'tables',
        'database_bytes',
        'openedu_quarantine',
        'openedu_questions',
        'openedu_unknown_tasks',
        'moodle_lms_questions',
        'lms_unknown_tasks',
        'lms_quarantine',
        'client_logs',
    }
)


async def audit(conn, sections=SECTIONS):
    result = {}
    if sections & {'tables', 'openedu_questions'}:
        tables, legacy = await inventory(conn)
        if 'tables' in sections:
            result['tables'] = tables
        if 'openedu_questions' in sections:
            result['openedu_questions'] = {**await questions(conn), 'legacy': legacy}
    if 'database_bytes' in sections:
        result['database_bytes'] = await conn.fetchval('SELECT pg_database_size(current_database())')
    if 'openedu_quarantine' in sections:
        result['openedu_quarantine'] = await quarantine(conn)
    if 'openedu_unknown_tasks' in sections:
        result['openedu_unknown_tasks'] = await openedu_unknown_tasks(conn)
    if 'moodle_lms_questions' in sections:
        result['moodle_lms_questions'] = await lms_questions(conn)
    if 'lms_unknown_tasks' in sections:
        result['lms_unknown_tasks'] = await diagnostics(conn, 'lms_unknown_tasks', 'sample', 'last_seen')
    if 'lms_quarantine' in sections:
        result['lms_quarantine'] = await diagnostics(conn, 'lms_quarantine', 'payload', 'updated_at')
    if 'client_logs' in sections:
        result['client_logs'] = await client_logs(conn)
    return result


class Batch:
    def __init__(self, action, request):
        self.dry_run = request.dry_run
        self.action = action
        self.limit = request.batch_limit
        self.params = request.params
        self.ids = []
        self.versions = []
        self.next_before_id = None
        self.samples = []
        self.matched = self.skipped = self.affected = self.deleted = self.merged = 0

    def add(self, key, item):
        self.matched += 1
        if len(self.ids) < self.limit:
            self.ids.append(key)
            if len(self.samples) < 10:
                self.samples.append(item)

    def summary(self):
        return {
            'matched': self.matched,
            'affected': self.affected,
            'skipped': self.skipped,
            'merged': self.merged,
            'deleted': self.deleted,
            'has_more': self.next_before_id is not None
            or self.matched > (self.limit if self.dry_run else self.affected),
            'next_before_id': self.next_before_id,
            'samples': self.samples,
        }


# A short prompt can be a valid formula. Only empty/punctuation shells and known
# preload placeholders qualify. There are no per-question hit timestamps in V2.
GARBAGE = """
    q.completed_count=0 AND (q.prompt ~ '^[[:space:]]*$'
        OR q.prompt ~ '^[.?!…_ -]{1,4}$'
        OR q.prompt ~* '^[[:space:]]*(MatchingTableVueApp|Загрузка)[.…[:space:]]*$')
    AND NOT EXISTS (SELECT FROM openedu_v2_answers a
        WHERE a.test_key=q.test_key AND a.question_key=q.question_key
          AND (a.verified_count<>0 OR a.fallback_count<>0 OR a.incorrect_count<>0))
    AND NOT EXISTS (SELECT FROM openedu_v2_participant_question_state p
        WHERE p.test_key=q.test_key AND p.question_key=q.question_key)
"""
OBSOLETE = """platform='openedu' AND (status='ignored' OR
    (status='new' AND (lower(block_type) IN ('openassessment','peerinstruction')
        OR lower(reason) IN ('openassessment','peerinstruction'))))"""
OLD_LMS = f"""platform='moodle' AND NOT (sample ? 'domSkeleton')
    AND {version("sample->>'extensionVersion'")} < ARRAY[3,5,1]
    AND (status='ignored' OR (status='new' AND (
        reason IN ('parse_stem_too_long','parse_pii_stem','parse_dup_options','parse_bad_image')
        OR (reason='parse_no_options' AND qtype IN ('multianswer','ddimageortext')))))"""


async def simple_action(conn, batch, dry_run):
    args = []
    if batch.action == 'prune_client_logs':
        table, columns, order = 'client_logs', 'id,kind,severity,created_at', 'created_at,id'
        where = 'created_at < now()-make_interval(days=>$1)'
        args = [batch.params.client_logs_older_than_days]
    elif batch.action == 'purge_openedu_unknown_obsolete':
        table, columns, order = (
            'openedu_v2_unknown_tasks',
            'block_type,reason,status,last_seen_at',
            'last_seen_at,structure_hash',
        )
        where = OBSOLETE
    elif batch.action == 'purge_lms_unknown_obsolete':
        table, columns, order = 'lms_unknown_tasks', 'id,qtype,reason,status,last_seen', 'last_seen,id'
        where = OLD_LMS
    elif batch.action == 'purge_openedu_garbage_questions':
        table, columns, order = (
            'openedu_v2_questions',
            'test_key,question_key,question_type,prompt',
            'test_key,question_key',
        )
        where = GARBAGE
    else:
        raise ValueError('unsupported action')
    batch.matched = await conn.fetchval(f'SELECT count(*) FROM {table} q WHERE {where}', *args)
    if not batch.matched:
        return
    lock = '' if dry_run else ' FOR UPDATE SKIP LOCKED'
    rows = await conn.fetch(
        f"""SELECT q.ctid,{columns} FROM {table} q WHERE {where}
        ORDER BY {order} LIMIT {batch.limit} {lock}""",
        *args,
    )
    batch.samples = [sample(r, *[k for k in columns.split(',') if k != 'test_key']) for r in rows[:10]]
    if dry_run:
        return
    if table == 'openedu_v2_questions':
        # No V2 foreign keys. Ingestion upserts the parent before updating answers.
        # Recheck after acquiring the parent lock, then remove only empty statistics.
        await conn.execute(
            f"""
            DELETE FROM openedu_v2_answers a USING openedu_v2_questions q
            WHERE q.ctid=ANY($1::tid[]) AND {GARBAGE}
                AND a.test_key=q.test_key AND a.question_key=q.question_key
                AND a.verified_count=0 AND a.fallback_count=0 AND a.incorrect_count=0
        """,
            [r['ctid'] for r in rows],
        )
    status = await conn.execute(
        f"""
        DELETE FROM {table} q WHERE q.ctid=ANY(${len(args) + 1}::tid[]) AND {where}
    """,
        *args,
        [r['ctid'] for r in rows],
    )
    batch.deleted = batch.affected = database._command_count(status)
    batch.skipped = max(0, min(batch.matched, batch.limit) - batch.affected)


async def apply_reports(conn, batch):
    # Match the exact tuple versions validated off-thread. Concurrent edits
    # (including recovery) invalidate eligibility, without CPU work under locks.
    ids = await conn.fetch(
        """
        WITH locked AS (
            SELECT r.id FROM openedu_v2_parse_reports r
            JOIN unnest($1::bigint[],$2::text[]) AS checked(id,version)
                ON r.id=checked.id AND r.xmin::text=checked.version
            WHERE coalesce(recovered_at,created_at)<now()-make_interval(days=>$3)
            FOR UPDATE OF r SKIP LOCKED
        )
        DELETE FROM openedu_v2_parse_reports WHERE id IN (SELECT id FROM locked) RETURNING id
    """,
        batch.ids,
        batch.versions,
        batch.params.quarantine_older_than_days,
    )
    batch.deleted = batch.affected = len(ids)
    batch.skipped += len(batch.ids) - len(ids)


async def apply_moodle(conn, batch):
    for qid in batch.ids:
        row = await conn.fetchrow(
            """
            SELECT * FROM lms_questions WHERE platform='moodle' AND id=$1 FOR UPDATE SKIP LOCKED
        """,
            qid,
        )
        if not row:
            batch.skipped += 1
            continue
        kind, _, plan = await asyncio.to_thread(moodle.classify, row)
        if batch.action == 'rehash_moodle_dirty_verifiable' and plan:
            try:
                async with conn.transaction():
                    target = await moodle.target_for(conn, row, plan, lock=True)
                    if target and not moodle.compatible(row, target, plan):
                        batch.skipped += 1
                        continue
                    await moodle.rekey(conn, row, plan, target)
            except (asyncpg.LockNotAvailableError, asyncpg.UniqueViolationError):
                batch.skipped += 1
                continue
            except (KeyError, TypeError, ValueError, AttributeError):
                # Inconsistent legacy observations must not partially migrate a question.
                batch.skipped += 1
                continue
            batch.merged += bool(target)
            batch.deleted += bool(target)
        elif batch.action == 'purge_moodle_dirty_unrehashable' and kind == 'dead_unmatchable':
            if batch.params.only_zero_verified and await conn.fetchval(
                'SELECT EXISTS(SELECT FROM lms_answers WHERE qid=$1 AND verified>0)', qid
            ):
                batch.skipped += 1
                continue
            await conn.execute('DELETE FROM lms_questions WHERE id=$1', qid)
            batch.deleted += 1
        else:
            batch.skipped += 1
            continue
        batch.affected += 1


async def run_action(action, request):
    batch = Batch(action, request)
    if action == 'cleanup_openedu_mc_contradictions':
        result = await database.cleanup_v2_mc_contradictions(dry_run=request.dry_run, batch_limit=batch.limit)
        batch.matched, batch.affected = result['candidate_answers'], result['updated_answers']
        if not request.dry_run:
            batch.skipped = max(0, min(batch.matched, batch.limit) - batch.affected)
        batch.samples = [
            sample(r, 'question_key', 'question_type', 'prompt_preview', 'verified_count', 'incorrect_count')
            for r in result['samples'][: batch.limit]
        ]
        return dict(**batch.summary(), by_question_type=result['by_question_type'])
    reports = action == 'purge_openedu_quarantine_unrecoverable'
    lms = action in ('rehash_moodle_dirty_verifiable', 'purge_moodle_dirty_unrehashable')
    if reports or lms:
        scan = quarantine if reports else lms_questions
        await scan(ShortReads(), batch)
        if request.dry_run or not batch.ids:
            return batch.summary()
    async with database.pool.acquire(timeout=3) as conn, conn.transaction(readonly=request.dry_run):
        await conn.execute("SET LOCAL lock_timeout='500ms'; SET LOCAL statement_timeout='15s'")
        if reports:
            await apply_reports(conn, batch)
        elif lms:
            await apply_moodle(conn, batch)
        else:
            await simple_action(conn, batch, request.dry_run)
    return batch.summary()


@router.get('/audit')
async def maintenance_audit(request: Request, sections: str | None = None):
    cookie_auth(request)
    selected = SECTIONS if sections is None else frozenset(name.strip() for name in sections.split(','))
    if len(request.query_params.getlist('sections')) > 1 or not selected <= SECTIONS:
        raise HTTPException(422, 'Invalid audit sections')
    return await read_audit(selected)


@limited_admin_query
async def read_audit(sections):
    try:
        async with asyncio.timeout(90):
            return await audit(ShortReads(), sections)
    except (TimeoutError, asyncpg.QueryCanceledError, asyncpg.LockNotAvailableError):
        raise HTTPException(503, 'Audit timed out') from None


@router.post('/cleanup')
async def maintenance_cleanup(request: Request):
    session = cookie_auth(request)
    try:
        await read_bounded_body(request, 16384)
        body = await request.json()
        if not isinstance(body, dict):
            raise TypeError
        token = body.pop(ADMIN_CSRF_FIELD, request.headers.get('x-csrf-token', ''))
        if session:
            verify_admin_csrf(request, token if isinstance(token, str) and token.isascii() else '')
        params = Cleanup.model_validate(body)
        if len(set(params.actions)) != len(params.actions):
            raise ValueError
    except (TypeError, ValueError):
        raise HTTPException(422, 'Invalid maintenance request') from None
    return await cleanup(params)


@limited_admin_query
async def cleanup(params: Cleanup):
    results = {}
    for action in params.actions:
        try:
            async with asyncio.timeout(60):
                results[action] = await run_action(action, params)
        except (TimeoutError, asyncpg.PostgresError):
            raise HTTPException(503, {'failed_action': action, 'completed': list(results)}) from None
    return {
        'dry_run': params.dry_run,
        'batch_limit': params.batch_limit,
        'params': params.params.model_dump(),
        'results': results,
        'criteria': {
            name: ' '.join(sql.split())
            for name, sql in (
                ('purge_openedu_unknown_obsolete', OBSOLETE),
                ('purge_lms_unknown_obsolete', OLD_LMS),
                ('purge_openedu_garbage_questions', GARBAGE),
            )
            if name in results
        },
    }
