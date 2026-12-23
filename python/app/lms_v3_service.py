"""LMS v3 identity, observation replacement, and bounded solution lookup."""
import asyncio
import hashlib
import hmac
import json
import logging
import re
from dataclasses import dataclass

import asyncpg

from . import lms_v3_db as sql
from .config import settings
from .lms_privacy import PRIVATE_IDENTIFIER, redact
from .lms_v3_schemas import Attempt, Batch, FieldSchema, Question, QueryItem

CALCULATED = {'calculated', 'calculatedsimple', 'calculatedmulti'}
PARAMETRIC = CALCULATED | {'stack'}
GROUPS = {'ddmatch', 'wordselect', 'multichoiceset', 'oumultiresponse', 'match', 'randomsamatch', 'gapselect',
          'ddwtos', 'ddimageortext', 'ddmarker', 'multianswer', 'ordering', 'kprime', 'matrix'}
CHOICES = {'wordselect', 'multichoice', 'multichoiceset', 'oumultiresponse', 'truefalse', 'calculatedmulti'}
SLOTTED_GROUPS = GROUPS - CHOICES - {'ordering'}
MANUAL = {'description', 'essay', 'coderunner'}
SUPPORTED = CHOICES | GROUPS | PARAMETRIC | {'shortanswer', 'numerical'}
SELECTION_STATS_QTYPES = frozenset({
    'multichoice', 'multichoiceset', 'oumultiresponse', 'truefalse',
    'match', 'randomsamatch', 'gapselect', 'ddwtos',
    'ordering', 'wordselect', 'ddmatch', 'ddimageortext', 'multianswer',
})


def is_closed_selection_qtype(q):
    return q.qtype in SELECTION_STATS_QTYPES and bool(q.options)


def is_closed_selection_response(q, response):
    if not is_closed_selection_qtype(q) or response is None:
        return False
    allowed = set(q.options)
    if isinstance(response, str):
        return response in allowed
    if isinstance(response, list):
        return bool(response) and all(isinstance(v, str) and v in allowed for v in response)
    if isinstance(response, dict):
        if not response:
            return False
        for part in response.values():
            values = part if isinstance(part, list) else [part]
            if not values or not all(isinstance(v, str) and v in allowed for v in values):
                return False
        return True
    return False


def canonical(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(',', ':'), allow_nan=False)


def digest(value):
    return hashlib.sha256(canonical(value).encode()).hexdigest()


def actor_hash(user_id):
    # A shared master credential is a single participant, regardless of caller IP.
    secret = settings.admin_secret_key
    if not secret or secret == 'change-me-admin-secret':
        secret = settings.admin_token
    return hmac.new(secret.encode(), f'lms:v3:{user_id}'.encode(), 'sha256').hexdigest()


def identity(q: Question, profile: str):
    options = sorted(q.options)
    body = dict(profile=profile, segments=q.segments, slots=q.slots, options=options, multi=q.multi)
    slot_schema = {'multi': True, 'slots': q.slots} if q.multi else q.slots
    fingerprint = digest([profile, q.qtype, q.segments, slot_schema, options, q.variant])
    return body, fingerprint, 'mq2_' + digest([fingerprint, q.bankId])


def invalid_question(q, fingerprint, key):
    if q.qtype in MANUAL:
        return 'manual'
    if q.qtype not in SUPPORTED:
        return 'unsupported'
    if q.qtype in PARAMETRIC and not q.variant:
        return 'missing_variant'
    if q.qtype in CALCULATED and q.slots:
        return 'unexpected_slots'
    if q.fingerprint != fingerprint or q.questionKey != key:
        return 'identity_mismatch'
    if len(set(q.slots)) != len(q.slots) or len(set(q.options)) != len(q.options):
        return 'ambiguous_controls'
    if q.multi and q.qtype not in CHOICES - {'truefalse'}:
        return 'invalid_multi'
    if (q.qtype in CHOICES or q.qtype in {'ordering', 'ddmatch'}) and not q.options:
        return 'missing_options'
    if q.qtype == 'wordselect':
        if not q.multi or q.slots:
            return 'invalid_multi'
        # Require one unambiguous, 1-based position per selectable word.
        positions = {label.partition(': ')[0] for label in q.options if label.partition(': ')[2].strip()}
        if positions != {str(i + 1) for i in range(len(q.options))}:
            return 'invalid_tokens'
    if q.qtype in SLOTTED_GROUPS and not q.slots:
        return 'missing_slots'
    return ''


def compatible(row, q, body):
    return (row['qtype'] == q.qtype and row['variant'] == q.variant
            and json.loads(row['body']) == body)


def whole_group(q):
    return q.qtype in GROUPS or (q.qtype in {'multichoice', 'calculatedmulti'} and q.multi)


def response_for(q, value):
    if value is None:
        return None
    if q.qtype in CHOICES:
        if whole_group(q):
            if (not isinstance(value, list) or not value
                    or not all(isinstance(v, str) for v in value)
                    or len(set(value)) != len(value)
                    or not set(value) <= set(q.options)):
                raise ValueError('invalid_combination')
            return sorted(value)
        if not isinstance(value, str) or value not in q.options:
            raise ValueError('invalid_choice')
    elif q.qtype == 'ordering':
        if (not isinstance(value, list)
                or not all(isinstance(v, str) for v in value)
                or sorted(value) != sorted(q.options)):
            raise ValueError('invalid_order')
    elif q.slots or whole_group(q):
        if not isinstance(value, dict) or set(value) != set(q.slots):
            raise ValueError('incomplete_slots')
        for part in value.values():
            if q.qtype == 'ddmatch' and not isinstance(part, str):
                raise ValueError('invalid_slot')
            # Cloze can mix free text and dropdowns. The flat option list only
            # constrains selections, not every scalar in the response map.
            if q.qtype == 'multianswer' and isinstance(part, str):
                continue
            values = part if isinstance(part, list) else [part]
            if (not values or not all(isinstance(v, str) for v in values)
                    or (q.options and not set(values) <= set(q.options))):
                raise ValueError('invalid_slot')
    elif not isinstance(value, str):
        raise ValueError('invalid_scalar')
    return value


def contributions(item, *, platform='moodle'):
    q = item.question
    selected = response_for(q, item.selected)
    votes = {}

    def vote(response):
        key = digest([q.qtype, q.variant, response])
        return votes.setdefault(key, dict(response=canonical(response), verified=0, incorrect=0,
                                          selected=0, conflicts=0))

    if selected is not None:
        vote(selected)['selected'] = 1
    partial = False
    conflict = False
    for evidence in item.evidence:
        # A local mark cannot certify or condemn an entire combination.
        if evidence.scope not in ('question', 'group') or evidence.kind == 'feedback':
            continue
        target = response_for(q, evidence.response) if evidence.response is not None else selected
        if target is None or evidence.verdict == 'unknown':
            continue
        if evidence.kind == 'rightanswer':
            if evidence.response is None or evidence.verdict != 'correct':
                raise ValueError('invalid_reference')
        elif target != selected:
            raise ValueError('unbound_evidence')
        if evidence.kind == 'grade' and evidence.grade is None:
            continue
        v = vote(target)
        verdict = evidence.verdict
        if evidence.grade is not None:
            expected = {0: 'incorrect', 1: 'correct'}.get(evidence.grade, 'partial')
            if verdict != expected:
                verdict = 'conflict'
        if verdict == 'correct':
            v['verified'] = 1
        elif verdict == 'incorrect':
            v['incorrect'] = 1
            # Preserve real negative group evidence even when repairing legacy incorrect.
            v['conflicts'] = int(whole_group(q)) or v['conflicts']
        elif verdict == 'partial':
            partial = True
            if platform == 'moodle':
                # Record partial credit as a reversible contradiction on the exact selected response.
                v['conflicts'] = 1
        else:
            conflict = True
            v['conflicts'] = 1

    verified = [v for v in votes.values() if v['verified']]
    for v in verified:
        if len(verified) > 1 or v['incorrect'] or v['conflicts'] or (partial and v['selected']):
            conflict = True
            v['conflicts'], v['verified'] = 1, 0
    if conflict:
        verdict = 'conflict'
    elif verified:
        verdict = 'correct'
    elif any(v['incorrect'] for v in votes.values()):
        verdict = 'incorrect'
    else:
        verdict = 'partial' if partial else 'unknown'
    return selected, votes, verdict


@dataclass
class Observation:
    item: Attempt
    scope: tuple
    actor: str
    fingerprint: str
    body: dict
    body_json: str
    prompt_hash: str
    votes: dict
    state_json: str
    verdict: str
    evidence_json: str
    selected_key: str | None = None
    selected_json: str | None = None
    has_graded: bool = False
    qualifies_selection: bool = False
    platform: str = 'moodle'


def prepare(item, scope, profile, actor):
    q = item.question
    body, fp, key = identity(q, profile)
    reason = invalid_question(q, fp, key)
    if reason:
        raise ValueError(reason)
    platform = scope[0] if scope else 'moodle'
    selected, votes, verdict = contributions(item, platform=platform)
    selected_key = digest([q.qtype, q.variant, selected]) if selected is not None else None
    selected_json = canonical(selected) if selected is not None else None
    has_graded = verdict != 'unknown'
    sel_vote = votes.get(selected_key) if selected_key else None
    selected_contradicted = bool(sel_vote and (sel_vote['incorrect'] or sel_vote['conflicts']))
    qualifies_selection = (
        bool(scope)
        and platform == 'moodle'
        and item.selectionOrigin == 'independent_submitted'
        and item.attemptSubmitted is True
        and selected_key is not None
        and is_closed_selection_response(q, selected)
        and not selected_contradicted
    )
    fp_parts = [scope, actor, item.attemptRef, item.slot, item.stage,
                digest([key, selected]), item.revision]
    if platform == 'moodle':
        if not has_graded:
            fp_parts.append('ungraded')
        if item.selectionOrigin is not None or item.attemptSubmitted is not None:
            fp_parts.extend([item.selectionOrigin, item.attemptSubmitted, verdict])
    fingerprint = digest(fp_parts)
    if not fingerprint:
        raise ValueError('empty_fingerprint')
    evidence_fields = {'revision', 'slot', 'selected', 'evidence'}
    if platform == 'moodle' and (item.selectionOrigin is not None or item.attemptSubmitted is not None):
        evidence_fields |= {'selectionOrigin', 'attemptSubmitted'}
    return Observation(
        item, scope, actor, fingerprint, body, canonical(body), digest(q.segments),
        votes, canonical(votes), verdict, canonical(item.model_dump(include=evidence_fields)),
        selected_key, selected_json, has_graded, qualifies_selection, platform,
    )


class Reject(Exception):
    """Roll back even a newly allocated question before returning a per-item status."""

    def __init__(self, status, reason):
        self.status, self.reason = status, reason


def deltas(qid, previous, current, group):
    rows = []
    for key in sorted(previous.keys() | current.keys()):
        old, new = previous.get(key, {}), current.get(key, {})
        changes = [new.get(k, 0) - old.get(k, 0) for k in ('verified', 'incorrect', 'selected', 'conflicts')]
        if any(changes) or (group and new.get('verified')):
            rows.append((qid, key, (new or old)['response'], *changes, group))
    return rows


async def _decrement_selection_stat(conn, qid, answer_key):
    remaining = await conn.fetchval(sql.DECREMENT_SELECTION_STAT, qid, answer_key)
    if remaining == 0:
        await conn.execute(sql.DELETE_ZERO_SELECTION_STAT, qid, answer_key)


async def _swap_selection_stat(conn, qid, old_key, new_key, new_json):
    if old_key < new_key:
        await _decrement_selection_stat(conn, qid, old_key)
        await conn.execute(sql.INCREMENT_SELECTION_STAT, qid, new_key, new_json)
    else:
        await conn.execute(sql.INCREMENT_SELECTION_STAT, qid, new_key, new_json)
        await _decrement_selection_stat(conn, qid, old_key)


async def _update_selection_channel(conn, qid, obs):
    """Apply independent selection updates and same-attempt review retractions.

    Returns True when the selection channel actually mutated state.
    """
    item = obs.item
    if not (obs.scope and obs.platform == 'moodle'):
        return False
    check_review_mismatch = (
        obs.has_graded
        and item.stage == 'review'
        and obs.selected_key is not None
        and bool(item.attemptRef)
    )
    if not obs.qualifies_selection and not check_review_mismatch:
        return False
    prev_sel = await conn.fetchrow(sql.SELECT_PARTICIPANT_SELECTION, qid, obs.actor)
    if prev_sel and item.revision < prev_sel['revision']:
        return False
    same_attempt_mismatch = bool(
        check_review_mismatch
        and prev_sel
        and prev_sel['answer_key']
        and prev_sel['attempt_ref']
        and prev_sel['attempt_ref'] == item.attemptRef
        and prev_sel['answer_key'] != obs.selected_key
    )
    if same_attempt_mismatch:
        old_key = prev_sel['answer_key']
        new_rev = max(prev_sel['revision'], item.revision)
        if obs.qualifies_selection:
            await conn.execute(
                sql.UPSERT_PARTICIPANT_SELECTION,
                qid, obs.actor, obs.selected_key, obs.selected_json, item.attemptRef, new_rev,
            )
            await _swap_selection_stat(conn, qid, old_key, obs.selected_key, obs.selected_json)
        else:
            # Keep a revision tombstone so delayed lower-revision retries cannot resurrect old votes.
            await conn.execute(
                sql.UPSERT_PARTICIPANT_SELECTION,
                qid, obs.actor, '', '{}', '', new_rev,
            )
            await _decrement_selection_stat(conn, qid, old_key)
        return True
    if not obs.qualifies_selection:
        return False
    if prev_sel:
        if item.revision <= prev_sel['revision']:
            return False
        old_key = prev_sel['answer_key']
        await conn.execute(
            sql.UPSERT_PARTICIPANT_SELECTION,
            qid, obs.actor, obs.selected_key, obs.selected_json, item.attemptRef, item.revision,
        )
        if old_key == obs.selected_key:
            return True
        if old_key:
            await _swap_selection_stat(conn, qid, old_key, obs.selected_key, obs.selected_json)
        else:
            await conn.execute(sql.INCREMENT_SELECTION_STAT, qid, obs.selected_key, obs.selected_json)
        return True
    await conn.execute(
        sql.UPSERT_PARTICIPANT_SELECTION,
        qid, obs.actor, obs.selected_key, obs.selected_json, item.attemptRef, item.revision,
    )
    await conn.execute(sql.INCREMENT_SELECTION_STAT, qid, obs.selected_key, obs.selected_json)
    return True


async def write_observation(conn, obs):
    item, actor = obs.item, obs.actor
    q = item.question
    if not obs.fingerprint:
        raise Reject('quarantined', 'empty_fingerprint')
    if await conn.fetchval("SELECT 1 FROM lms_attempts WHERE fingerprint = $1 AND fingerprint != ''",
                           obs.fingerprint):
        raise Reject('duplicate', 'fingerprint')
    async with conn.transaction():
        await conn.execute("SET LOCAL lock_timeout='300ms'; SET LOCAL statement_timeout='2s'")
        if not await conn.fetchval(
            "SELECT pg_try_advisory_xact_lock(hashtextextended('lms_attempt:' || $1, 0))", obs.fingerprint
        ):
            raise Reject('busy', 'attempt_lock')
        params = (*obs.scope, q.questionKey)
        row = await conn.fetchrow(sql.EXACT, *params)
        if not row:
            qid = await conn.fetchval(sql.INSERT_QUESTION, *params, q.qtype, q.variant,
                                      q.fingerprint, obs.prompt_hash, obs.body_json)
            if qid is None:
                row = await conn.fetchrow(sql.EXACT, *params)
                if not row:
                    raise Reject('busy', 'question_changed')
        if row:
            if row['fingerprint'] != q.fingerprint or not compatible(row, q, obs.body):
                raise Reject('quarantined', 'question_collision')
            qid = row['id']
        if not await conn.fetchval(
            "SELECT pg_try_advisory_xact_lock(hashtextextended('lms_pstate:' || $1 || ':' || $2, 0))",
            str(qid), actor
        ):
            raise Reject('busy', 'participant_lock')
        if not await conn.fetchval(sql.INSERT_ATTEMPT, qid, actor, item.attemptRef, obs.fingerprint,
                                   item.stage, obs.verdict, obs.evidence_json):
            raise Reject('duplicate', 'fingerprint')
        should_update_graded = obs.has_graded or obs.platform != 'moodle'
        graded_stale = False
        if should_update_graded:
            previous = await conn.fetchrow(
                'SELECT revision, contribution FROM lms_participant_state WHERE qid=$1 AND actor_hash=$2',
                qid, actor)
            if previous and item.revision <= previous['revision']:
                graded_stale = True
            else:
                if await conn.fetchval(sql.UPDATE_STATE, qid, actor, item.revision, obs.state_json) is None:
                    graded_stale = True
                else:
                    rows = deltas(qid, json.loads(previous['contribution']) if previous else {},
                                  obs.votes, whole_group(q))
                    if rows:
                        await conn.executemany(sql.UPDATE_ANSWERS, rows)
                    if not previous:
                        await conn.execute("""UPDATE lms_questions SET completed_count=completed_count+1,
                                            updated_at=now() WHERE id=$1""", qid)
        selection_changed = await _update_selection_channel(conn, qid, obs)
        if graded_stale and not selection_changed:
            raise Reject('quarantined', 'stale_revision')


async def _record_activity(conn, user_id):
    # Called outside observation/apply transactions, once per authenticated batch.
    if user_id is None:
        return
    try:
        await conn.execute("""
            INSERT INTO user_daily_activity(activity_date, user_id)
            VALUES ((now() AT TIME ZONE 'UTC')::date, $1)
            ON CONFLICT DO NOTHING
        """, user_id, timeout=0.5)
    except (asyncpg.PostgresError, asyncpg.InterfaceError, OSError):
        logging.getLogger(__name__).warning('LMS daily activity unavailable')


def _rejection(scope, item, actor, reason):
    # Diagnostic only. Do not retain prompts, answers, raw references or recovery data.
    platform, host, course, test = scope
    if PRIVATE_IDENTIFIER.search(host) or redact(host) != host:
        host = 'redacted'
    qtype = item.question.qtype if item.question.qtype in SUPPORTED | MANUAL else 'unknown'
    attempt = digest([actor, item.attemptRef])
    fp = digest(['prepare', actor, scope, attempt, item.slot, item.question.questionKey, reason])
    return fp, platform, host, digest(course), digest(test), qtype, reason, actor, attempt


async def _record_rejections(conn, rejected):
    if not rejected:
        return
    try:
        async with asyncio.timeout(1):
            await conn.executemany("""
                INSERT INTO lms_quarantine AS q(fingerprint,platform,site_host,course_key,test_key,
                    qtype,reason,actor_hash,attempt_ref,payload)
                VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'{"redacted":true,"source":"prepare"}')
                ON CONFLICT(fingerprint) DO UPDATE SET occurrences=q.occurrences+1, updated_at=now()
            """, sorted(rejected))
    except (asyncpg.PostgresError, asyncpg.InterfaceError, OSError):
        logging.getLogger(__name__).warning('LMS quarantine unavailable')


async def ingest_lms_v3_attempts(db, batch: Batch[Attempt], user_id):
    actor = actor_hash(user_id)
    results = [None] * len(batch.items)
    pending = {}
    repeats = {}
    rejected = []
    for i, item in enumerate(batch.items):
        try:
            obs = prepare(item, batch.scope.params(), batch.client.profileVersion, actor)
        except ValueError as exc:
            rejected.append(_rejection(batch.scope.params(), item, actor, str(exc)))
            results[i] = dict(ref=item.ref, status='quarantined', reason=str(exc))
            continue
        if obs.fingerprint in pending:
            repeats[i] = pending[obs.fingerprint][0]
        else:
            pending[obs.fingerprint] = (i, obs)
    ordered = sorted(pending.values(), key=lambda p: (
        p[1].scope, p[1].item.question.questionKey, p[1].item.revision, sorted(p[1].votes)))
    if not ordered:
        # A diagnostic outage must not change the response for an entirely rejected batch.
        try:
            async with db.pool.acquire(timeout=1) as conn:
                await _record_activity(conn, user_id)
                await _record_rejections(conn, rejected)
        except (asyncpg.PostgresError, asyncpg.InterfaceError, OSError):
            logging.getLogger(__name__).warning('LMS diagnostics unavailable')
        return results
    async with db.pool.acquire(timeout=2) as conn:
        for i, obs in ordered:
            try:
                await write_observation(conn, obs)
                status, reason = 'accepted', ''
            except Reject as exc:
                status, reason = exc.status, exc.reason
            except (asyncpg.LockNotAvailableError, asyncpg.QueryCanceledError, asyncpg.DeadlockDetectedError,
                    asyncpg.SerializationError, TimeoutError):
                status, reason = 'busy', 'retry'
            results[i] = dict(ref=obs.item.ref, status=status, reason=reason)
        await db._touch_user_client_meta(conn, user_id, batch.client.model_dump())
        await _record_activity(conn, user_id)
        await _record_rejections(conn, rejected)
    for i, original in repeats.items():
        result = results[original]
        if result['status'] == 'accepted':
            result = dict(status='duplicate', reason='batch')
        results[i] = dict(result, ref=batch.items[i].ref)
    return results


def _build_moodle_stats_for_question(q, question_key, sel_rows, neg_rows):
    extras = {}
    valid_neg = []
    incorrect_items = []
    conflict_only_items = []
    neg_skipped = False
    neg_truncated = bool(neg_rows) and int(neg_rows[0].get('neg_count', 0)) > 20
    for row in neg_rows:
        inc_val = int(row.get('incorrect', 0))
        conf_val = int(row.get('conflicts', 0))
        if int(row.get('verified', 0)) != 0 or (inc_val <= 0 and conf_val <= 0):
            continue
        try:
            response = json.loads(row['response'])
            if (
                response is None
                or response_for(q, response) != response
                or not is_closed_selection_response(q, response)
                or digest([q.qtype, q.variant, response]) != row['answer_key']
            ):
                neg_skipped = True
                continue
        except (ValueError, TypeError):
            neg_skipped = True
            continue
        valid_neg.append({
            'answerKey': row['answer_key'],
            'response': response,
            'incorrect': inc_val,
            'conflicts': conf_val,
            'votes': int(row.get('votes', 0)),
        })
        if int(row.get('rn', 1)) <= 20:
            if inc_val > 0:
                incorrect_items.append({
                    'answerKey': row['answer_key'],
                    'response': response,
                    'incorrect': inc_val,
                })
            elif conf_val > 0:
                conflict_only_items.append({
                    'answerKey': row['answer_key'],
                    'response': response,
                    'conflicts': conf_val,
                })

    incorrect_items.sort(key=lambda item: (-item['incorrect'], item['answerKey']))
    conflict_only_items.sort(key=lambda item: (-item['conflicts'], item['answerKey']))

    seen_keys = set()
    if sel_rows:
        total_votes = int(sel_rows[0]['total_votes'])
        distinct_count = int(sel_rows[0]['distinct_count'])
        items = []
        skipped = False
        overflowed_neg = False
        for row in sel_rows:
            if row.get('votes', 0) <= 0:
                continue
            try:
                response = json.loads(row['response_json'])
                if (
                    response is None
                    or response_for(q, response) != response
                    or not is_closed_selection_response(q, response)
                    or digest([q.qtype, q.variant, response]) != row['answer_key']
                ):
                    skipped = True
                    continue
            except (ValueError, TypeError):
                skipped = True
                continue
            seen_keys.add(row['answer_key'])
            items.append({
                'answerKey': row['answer_key'],
                'response': response,
                'votes': int(row['votes']),
                'verified': int(row['verified']),
                'incorrect': int(row['incorrect']),
                'conflicts': int(row['conflicts']),
            })
        zero_vote_negs = []
        for neg in valid_neg:
            if neg['answerKey'] in seen_keys:
                continue
            if neg['votes'] > 0:
                # Never fabricate votes=0 for an omitted positive bucket.
                overflowed_neg = True
                continue
            zero_vote_negs.append(neg)
        # Preserve frozen selectionStats.items ordering: votes DESC, answerKey ASC.
        zero_vote_negs.sort(key=lambda neg: neg['answerKey'])
        for neg in zero_vote_negs:
            if len(items) >= 20:
                overflowed_neg = True
                break
            seen_keys.add(neg['answerKey'])
            items.append({
                'answerKey': neg['answerKey'],
                'response': neg['response'],
                'votes': 0,
                'verified': 0,
                'incorrect': neg['incorrect'],
                'conflicts': neg['conflicts'],
            })
        if total_votes > 0:
            extras['selectionStats'] = {
                'questionKey': question_key,
                'totalVotes': total_votes,
                'complete': (
                    distinct_count <= 20
                    and not neg_truncated
                    and not skipped
                    and not neg_skipped
                    and not overflowed_neg
                ),
                'items': items,
            }

    if incorrect_items:
        extras['incorrectStats'] = incorrect_items
        extras['incorrectStatsQuestionKey'] = question_key
    if conflict_only_items and (
        'selectionStats' not in extras
        or any(item['answerKey'] not in seen_keys for item in conflict_only_items)
    ):
        extras['conflictStats'] = conflict_only_items
        extras['conflictStatsQuestionKey'] = question_key
    return extras


async def _attach_batched_moodle_stats(conn, results, stats_targets):
    if not stats_targets:
        return
    qids = sorted({qid for _, qid, _, _ in stats_targets})
    sel_by_qid = {}
    for row in await conn.fetch(sql.QUERY_SELECTION_STATS_BATCH, qids):
        if 'qid' in row:
            sel_by_qid.setdefault(row['qid'], []).append(row)
    neg_by_qid = {}
    for row in await conn.fetch(sql.QUERY_NEGATIVE_STATS_BATCH, qids):
        if 'qid' in row:
            neg_by_qid.setdefault(row['qid'], []).append(row)
    for idx, qid, q, question_key in stats_targets:
        results[idx].update(
            _build_moodle_stats_for_question(
                q, question_key, sel_by_qid.get(qid, ()), neg_by_qid.get(qid, ())
            )
        )


async def _lookup_one(conn, scope, profile, q):
    """Return the public result, verified hit, coverage eligibility, and optional stats target."""
    result = dict(ref=q.ref, status='miss', matchSource='miss', answers=[], autoAllowed=False)
    body, fp, key = identity(q, profile)
    if invalid_question(q, fp, key):
        return result, False, False, None
    row = await conn.fetchrow(sql.EXACT, *scope, key)
    source = 'exact'
    if row:
        if row['fingerprint'] != fp or not compatible(row, q, body):
            return result, False, False, None
    else:
        candidates = await conn.fetch(sql.CANDIDATES, *scope, fp, digest(q.segments))
        strong = {c['id']: c for c in candidates if c['source'] == 'fingerprint'
                  and c['fingerprint'] == fp and compatible(c, q, body)}
        if not strong:
            if any(c['source'] == 'prompt_only' and json.loads(c['body']).get('segments') == q.segments
                   for c in candidates):
                result['matchSource'] = 'prompt_only'
            return result, False, True, None
        if len(strong) != 1:
            return dict(result, status='ambiguous', matchSource='fingerprint'), False, True, None
        row, source = next(iter(strong.values())), 'fingerprint'
    answers = await conn.fetch("""
        SELECT answer_key, response, verified, incorrect, conflicts FROM lms_answers
        WHERE qid=$1 AND verified > 0 ORDER BY verified DESC, answer_key LIMIT 51
    """, row['id'])
    stats_target = (
        (row['id'], q, row['question_key'])
        if bool(scope) and scope[0] == 'moodle' and source == 'exact' and is_closed_selection_qtype(q)
        else None
    )
    if not answers:
        return result, False, True, stats_target
    result.update(matchSource=source, matchedQuestionKey=row['question_key'])
    if len(answers) > 50:
        return dict(result, status='ambiguous'), False, True, stats_target
    for a in answers:
        try:
            response = json.loads(a['response'])
            if response is None or response_for(q, response) != response:
                return dict(result, status='ambiguous', answers=[]), False, True, stats_target
        except (ValueError, TypeError):
            return dict(result, status='ambiguous', answers=[]), False, True, stats_target
        result['answers'].append(dict(answerKey=a['answer_key'], response=response,
                                      verified=a['verified'], incorrect=a['incorrect'],
                                      conflicts=a['conflicts']))
    only = answers[0]
    clean = len(answers) == 1 and not only['incorrect'] and not only['conflicts']
    result.update(status='hit' if clean else 'ambiguous', autoAllowed=clean and only['verified'] >= 2)
    return result, clean, True, stats_target


async def lookup(conn, scope, profile, q):
    """Return the public result, verified hit and coverage eligibility."""
    result, clean, eligible, stats_target = await _lookup_one(conn, scope, profile, q)
    if stats_target is not None:
        await _attach_batched_moodle_stats(conn, [result], [(0, *stats_target)])
    return result, clean, eligible


async def query_lms_v3_solutions(db, batch: Batch[QueryItem], user_id):
    actor, scope = actor_hash(user_id), batch.scope.params()
    results, exposures, stats_targets = [], [], []
    async with db.pool.acquire(timeout=2) as conn:
        for idx, q in enumerate(batch.items):
            result, verified, eligible, stats_target = await _lookup_one(
                conn, scope, batch.client.profileVersion, q
            )
            results.append(result)
            if stats_target is not None:
                stats_targets.append((idx, *stats_target))
            exposures.append((*scope, q.eventId, q.questionKey, q.qtype, actor, eligible,
                              verified, result['matchSource'], q.mode, batch.client.parserVersion))
        await _attach_batched_moodle_stats(conn, results, stats_targets)
        await conn.executemany(sql.EXPOSURE, sorted(exposures, key=lambda row: row[4]))
        await db._touch_user_client_meta(conn, user_id, batch.client.model_dump())
        await _record_activity(conn, user_id)
    return results


async def record_unknown(db, batch):
    results = []
    async with db.pool.acquire(timeout=2) as conn:
        for item in batch.items:
            if item.qtype in MANUAL:
                results.append(dict(ref=item.ref, status='ignored'))
                continue
            sample = item.fieldSchema.model_dump()
            if item.domSkeleton:
                sample['domSkeleton'] = item.domSkeleton
            sample['extensionVersion'] = _diagnostic_version(batch.client.extensionVersion)
            sample['parserVersion'] = _diagnostic_version(batch.client.parserVersion)
            row = await conn.fetchrow(sql.UNKNOWN, item.eventId, *batch.scope.params(), item.qtype,
                                      item.reason, item.structureHash, canonical(sample))
            if row:
                status = 'ignored' if row['status'] == 'ignored' else 'aggregated'
                results.append(dict(ref=item.ref, status=status, ticketId=row['id']))
            else:
                results.append(dict(ref=item.ref, status='duplicate'))
    return results


def _diagnostic_version(value):
    # Version fields are client-supplied. Only expose short numeric releases.
    return value if isinstance(value, str) and re.fullmatch(r'v?[0-9]{1,6}(?:\.[0-9]{1,6}){0,3}', value) else None


def _unknown_item(row):
    # Never echo arbitrary JSON, even for legacy or malformed samples.
    raw = row['sample']
    try:
        sample = raw if isinstance(raw, dict) else json.loads(raw or '{}')
    except (TypeError, ValueError):
        sample = {}
    if not isinstance(sample, dict):
        sample = {}
    counts = {key: value for key, value in sample.items()
              if key in FieldSchema.model_fields and type(value) is int and 0 <= value <= 10000}
    item = {key: row[key] for key in ('id', 'platform', 'site_host', 'qtype', 'reason', 'status',
                                      'occurrences', 'first_seen_at', 'last_seen_at')}
    return dict(item, sample_summary=counts,
                extension_version=_diagnostic_version(sample.get('extensionVersion')),
                parser_version=_diagnostic_version(sample.get('parserVersion')))


async def list_unknown_tasks(pool, *, platform, site_host, qtype, reason, status, days, limit):
    days = max(1, min(days, 90))
    filters = (days, platform, site_host, qtype, reason, status)
    async with pool.acquire(timeout=2) as conn, conn.transaction(isolation='repeatable_read', readonly=True):
        groups = [dict(row) for row in await conn.fetch(sql.UNKNOWN_SUMMARY, *filters)]
        rows = await conn.fetch(sql.UNKNOWN_ITEMS, *filters, max(1, min(limit, 500)))
    total = groups[0]['total'] if groups else 0
    for group in groups:
        del group['total']
    return dict(windowDays=days, total=total, summary={'by_qtype_reason': groups},
                items=[_unknown_item(row) for row in rows])


async def record_apply(db, batch, user_id):
    actor = actor_hash(user_id)
    results = [None] * len(batch.items)
    ordered = sorted(enumerate(batch.items), key=lambda pair: pair[1].eventId)
    rows = [(i, item, canonical(dict(reason=item.reason, durationMs=item.durationMs))) for i, item in ordered]
    # A missing scoped question rejects the whole batch. Never persist a prefix on 422.
    async with db.pool.acquire(timeout=2) as conn:
        async with conn.transaction():
            await conn.execute("SET LOCAL lock_timeout='300ms'; SET LOCAL statement_timeout='2s'")
            for i, item, meta in rows:
                saved = await conn.fetchval(sql.APPLY, *batch.scope.params(), item.questionKey, item.eventId,
                                            actor, item.matchSource, item.mode, item.result, item.applied,
                                            item.total, meta)
                if saved is None:
                    raise ValueError('Unknown question in this scope')
                results[i] = dict(ref=item.ref, status='accepted' if saved else 'duplicate')
        await _record_activity(conn, user_id)
    return results
