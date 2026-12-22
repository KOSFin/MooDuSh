"""Sanitized diagnostic intake and explicit operator-driven recovery."""
import json
import re
from typing import Annotated, Literal

import asyncpg
from pydantic import AliasChoices, Field, StrictInt
from starlette.concurrency import run_in_threadpool

from . import lms_runtime, lms_v3_service as service
from .lms_privacy import PRIVATE_IDENTIFIER, redact
from .lms_v3_schemas import (
    Attempt, Batch, Code, Diagnostic, Digest, Key, Model, Question, ResponseValue, Values, Version, normalize,
)

Stem = Annotated[str, Field(max_length=lms_runtime.MAX_STEM_LENGTH)]
Controls = Annotated[list[tuple[Code, Values]], Field(max_length=128)]


class Entry(Diagnostic):
    ref: Key | None = None
    qtype: Code
    reason: Code
    rawStem: Stem | Annotated[list[Stem], Field(max_length=128)]
    rawOptions: Values = []
    selectedRaw: ResponseValue | None = None
    rightAnswerRaw: ResponseValue | None = None
    slots: list[Key] = Field(default_factory=list, max_length=128)
    multi: bool = Field(False, strict=True)
    profile: Version | None = None
    fieldSchema: Controls | None = Field(None, validation_alias=AliasChoices('fieldSchema', 'controlSchema'))
    attemptRef: Key | None = None
    slot: Key = 'recovery'
    revision: StrictInt = Field(0, ge=0, le=2**63-1)
    bankId: Key | None = None
    variant: Digest | None = None


class Intake(Batch[Entry]):
    items: list[Entry] = Field(min_length=1, max_length=20)


class Recovery(Model):
    dry_run: bool = True
    limit: int = Field(50, ge=1, le=200)
    platform: Literal['', 'moodle', 'stepik'] = ''
    site_host: str = Field('', max_length=260)
    qtype: str = Field('', max_length=64)
    reason: str = Field('', max_length=64)
    status: Literal['', 'new'] = ''


def map_strings(obj, transform):
    if isinstance(obj, list):
        return [map_strings(v, transform) for v in obj]
    if isinstance(obj, dict):
        return {k: map_strings(v, transform) for k, v in obj.items()}
    return transform(obj) if isinstance(obj, str) else obj


def sanitized(item, client):
    raw = item.model_dump(mode='json', exclude_none=True,
                          exclude={'ref', 'attemptRef', 'qtype', 'reason', 'domSkeleton', 'variant', 'bankId'})
    raw['profile'] = item.profile or client.profileVersion
    for name in ('selectedRaw', 'rightAnswerRaw'):
        response = raw.get(name)
        if isinstance(response, dict) and any(redact(k) != k for k in response):
            return None
    data = map_strings(raw, redact)
    if data != raw:
        data['redacted'] = True
    if item.bankId:
        data['bankId'] = item.bankId
    if item.variant:
        data['variant'] = item.variant
    if item.domSkeleton:
        data['domSkeleton'] = item.domSkeleton
    for key in ('extensionVersion', 'parserVersion'):
        data[key] = service._diagnostic_version(getattr(client, key))
    if re.fullmatch(r'(?:moodle|stepik)-parser-v?[0-9.]{1,20}', client.parserVersion):
        data['parserVersion'] = client.parserVersion
    return data if len(service.canonical(data).encode()) <= 49152 else None


async def intake(pool, batch, user_id):
    actor = service.actor_hash(user_id)
    scope = batch.scope.params()
    result = dict(accepted=0, deduplicated=0, skipped=0)
    rows = []
    for item in batch.items:
        data = await run_in_threadpool(sanitized, item, batch.client)
        identifiers = (*scope, item.qtype, item.reason, item.bankId or '')
        if not data or any(PRIVATE_IDENTIFIER.search(value) for value in identifiers):
            result['skipped'] += 1
            continue
        attempt = service.digest([actor, item.attemptRef]) if item.attemptRef else 'recovery'
        fp = service.digest([scope, actor, attempt, item.qtype, item.reason, data])
        rows.append((fp, *scope, item.qtype, item.reason, actor, attempt, service.canonical(data)))
    if rows:
        async with pool.acquire(timeout=2) as conn:
            for row in sorted(rows):
                hits = await conn.fetchval("""
                    INSERT INTO lms_quarantine AS q(fingerprint,platform,site_host,course_key,test_key,
                        qtype,reason,actor_hash,attempt_ref,payload)
                    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb)
                    ON CONFLICT(fingerprint) DO UPDATE SET occurrences=q.occurrences+1, updated_at=now()
                    RETURNING occurrences
                """, *row, timeout=1)
                result['accepted' if hits == 1 else 'deduplicated'] += 1
    return result


def rebuild(row, doc):
    data = json.loads(row['payload'])
    platform = row['platform']
    if data.get('redacted') or platform not in ('moodle', 'stepik'):
        raise ValueError('still_invalid')
    limits, patterns, urls = {}, [], []
    for layer in (doc['defaults'], doc['platforms'][platform], doc['siteOverrides'].get(row['site_host'], {})):
        limits.update(layer.get('limits', {}))
        patterns.extend(layer.get('stripTextPatterns', []))
        urls.extend(layer.get('urlNormalizers', []))

    def clean(value):
        for pattern in patterns:
            value = re.sub(pattern, '', value)
        for rule in urls:
            value = re.sub(rule['pattern'], rule['replace'], value)
            if len(value) > lms_runtime.MAX_STEM_LENGTH:
                raise ValueError('still_invalid')
        return normalize(re.sub(r'[\s\ufeff]+', ' ', value).strip())

    stem = data['rawStem']
    segments = [clean(x) for x in (stem if isinstance(stem, list) else [stem])]
    slots = data['slots']
    options = sorted(clean(x) for x in data['rawOptions'])
    controls = data.get('fieldSchema')
    if (sum(map(len, segments)) > limits['maxStemLength'] or len(options) > limits['maxOptions']
            or max(len(slots), len(controls or [])) > limits['maxSubquestions']):
        raise ValueError('limit_exceeded')
    if platform == 'moodle':
        if not controls:
            raise ValueError('missing_schema')
        schema = [[kind, sorted(clean(x) for x in labels)] for kind, labels in controls]
        union = {x for _, labels in schema for x in labels}
        if (any(len(set(labels)) != len(labels) for _, labels in schema)
                or (set(options) != union and not (row['qtype'] == 'stack' and not options))):
            raise ValueError('still_invalid')
        if slots and len(slots) != len(schema):
            raise ValueError('still_invalid')
        for kind, labels in schema:
            if kind not in ('radio', 'checkbox', 'select-one', 'select', 'number', 'text', 'textarea', 'drag', 'order'):
                raise ValueError('still_invalid')
            if bool(labels) == (kind in ('text', 'textarea', 'number')):
                raise ValueError('still_invalid')
        if row['qtype'] in service.CHOICES and (
                len(schema) != 1 or schema[0][0] != ('checkbox' if data['multi'] else 'radio')):
            raise ValueError('still_invalid')
        variant = service.digest([segments, schema])
        if data.get('variant', variant) != variant or data.get('bankId'):
            raise ValueError('identity_mismatch')
    else:
        if not data.get('bankId') or not data.get('variant'):
            raise ValueError('missing_schema')
        variant = data['variant']
    q = Question(qtype=row['qtype'], segments=segments, slots=slots, multi=data['multi'],
                 options=options, variant=variant, bankId=data.get('bankId'), fingerprint='0'*64,
                 questionKey='pending')
    _, q.fingerprint, q.questionKey = service.identity(q, data['profile'])
    selected = map_strings(data.get('selectedRaw'), clean)
    right = map_strings(data.get('rightAnswerRaw'), clean)
    if selected is None and right is None:
        raise ValueError('missing_answer')
    if platform == 'moodle' and slots:
        for response in (selected, right):
            if isinstance(response, dict):
                for slot, (_, labels) in zip(slots, schema):
                    value = response.get(slot)
                    parts = value if isinstance(value, list) else [value]
                    if len(set(parts)) != len(parts) or (labels and not set(parts) <= set(labels)):
                        raise ValueError('still_invalid')
    evidence = [] if right is None else [dict(scope='group' if service.whole_group(q) else 'question',
                                              kind='rightanswer', verdict='correct', response=right)]
    attempt = Attempt(ref='recovery', attemptRef=row['attempt_ref'], slot=data['slot'], question=q,
                      stage='review' if right is not None else 'attempt', selected=selected,
                      evidence=evidence, revision=data['revision'])
    scope = tuple(row[k] for k in ('platform', 'site_host', 'course_key', 'test_key'))
    return service.prepare(attempt, scope, data['profile'], row['actor_hash'])


FILTER = """($1::text='' OR site_host=$1) AND ($2::text='' OR qtype=$2) AND ($3::text='' OR reason=$3)"""


async def preview_conflict(conn, obs):
    q = obs.item.question
    row = await conn.fetchrow('''
        SELECT q.fingerprint,q.body,q.variant,q.qtype,p.revision,
               EXISTS(SELECT FROM lms_attempts WHERE fingerprint=$7 AND fingerprint!='') AS duplicate
        FROM lms_questions q LEFT JOIN lms_participant_state p ON p.qid=q.id AND p.actor_hash=$6
        WHERE q.platform=$1 AND q.site_host=$2 AND q.course_key=$3 AND q.test_key=$4 AND q.question_key=$5
    ''', *obs.scope, q.questionKey, obs.actor, obs.fingerprint, timeout=2)
    if row:
        if row['duplicate']:
            return 'duplicate'
        if row['fingerprint'] != q.fingerprint or not service.compatible(row, q, obs.body):
            return 'question_collision'
        if row['revision'] is not None and row['revision'] >= obs.item.revision:
            return 'stale_revision'
    return None


async def recover(pool, params):
    doc, _, _ = await lms_runtime.read(pool, fresh=True)
    results = []
    async with pool.acquire(timeout=2) as conn:
        rows = await conn.fetch(f"""SELECT * FROM lms_quarantine WHERE status='new' AND {FILTER}
            AND ($5::text='' OR platform=$5)
            ORDER BY recovery_error IS NOT NULL, updated_at, id LIMIT $4""",
            params.site_host, params.qtype, params.reason, params.limit, params.platform, timeout=3)
        seen = set()
        for row in rows:
            result = dict(id=row['id'])
            results.append(result)
            try:
                obs = await run_in_threadpool(rebuild, row, doc)
                q = obs.item.question
                result.update(question_key=q.questionKey, fingerprint=q.fingerprint, variant=q.variant)
            except (ValueError, KeyError, TypeError) as exc:
                reason = str(exc)
                result['skip_reason'] = reason if reason in {
                    'missing_schema', 'missing_answer', 'identity_mismatch', 'limit_exceeded'} else 'still_invalid'
            if params.dry_run:
                if 'skip_reason' not in result:
                    if obs.fingerprint in seen:
                        result['skip_reason'] = 'duplicate'
                    elif reason := await preview_conflict(conn, obs):
                        result['skip_reason'] = reason
                    seen.add(obs.fingerprint)
                continue
            async with conn.transaction():
                if not await conn.fetchval("""SELECT id FROM lms_quarantine WHERE id=$1 AND status='new'
                                               FOR UPDATE SKIP LOCKED""", row['id']):
                    result['skip_reason'] = 'busy_or_processed'
                    continue
                if 'skip_reason' not in result:
                    try:
                        await service.write_observation(conn, obs)
                    except service.Reject as exc:
                        result['skip_reason'] = 'duplicate' if exc.status == 'duplicate' else exc.reason
                    except (TimeoutError, asyncpg.LockNotAvailableError, asyncpg.QueryCanceledError,
                            asyncpg.DeadlockDetectedError, asyncpg.SerializationError):
                        result['skip_reason'] = 'busy'
                if 'skip_reason' in result:
                    await conn.execute("""UPDATE lms_quarantine SET recovery_error=$2, updated_at=now()
                                          WHERE id=$1""", row['id'], result['skip_reason'])
                else:
                    await conn.execute("""UPDATE lms_quarantine SET status='recovered', recovery_error=NULL,
                        recovered_at=now(), updated_at=now(), recovered_question_key=$2 WHERE id=$1""",
                        row['id'], result['question_key'])
    skipped = sum('skip_reason' in r for r in results)
    return dict(dry_run=params.dry_run, processed=len(results), skipped=skipped,
                recovered=0 if params.dry_run else len(results)-skipped, results=results)
