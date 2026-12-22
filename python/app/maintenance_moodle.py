"""Conservative backfill for the flattened moodle-v2 wire format."""

import json
import re
import unicodedata
from collections import Counter
from urllib.parse import quote, urlsplit

from .lms_v3_schemas import Question
from .lms_v3_service import canonical, digest, identity, invalid_question

AREA = r'/pluginfile\.php/[0-9]+/(?:question|qtype_[\w-]+)/[\w-]+/'
USAGE = re.compile(f'({AREA})' + r'[0-9]+/[0-9]+/(?=[0-9]+/.+)', re.ASCII)
TOKEN = re.compile(r'/tokenpluginfile\.php/[^/\s]+/(?=[0-9]+/(?:question|qtype_[\w-]+)/)', re.ASCII)
URL = re.compile(r"""(?:https?://[^\s<>"'\])]+|(?:/[\w.%-]+)*/(?:token)?pluginfile\.php/[^\s<>"'\])]+)""")
MEDIA = re.compile(r'\[(?:audio|video|media):/(?:[\w.%-]+/)*pluginfile\.php/[^\s\[\]]+\]')
_MEDIA_BEFORE_BAR = re.compile(MEDIA.pattern + r'\s*')
PLAYER = re.compile(
    r'Видеоплеер загружается|Video Player is loading|Тип потока ПРЯМОЙ ЭФИР|'
    r'Текущее время \d+:|mediaelement|mejs[-_]+controls|video\.js|'
    r'модальное окно|диалогового окна|Сбросить все настройки|Полноэкранный режим|'
    r'настройки субтитров|modal window|dialog window|Close Modal Dialog|End of dialog|'
    r'Reset restore all settings|captions settings|captions off, selected|Субтитры выкл\.|'
    r'\bFullscreen\b|\bАудиодорожки\b',
    re.IGNORECASE,
)
_PLAYER_START = r'(?:Видеоплеер загружается\.|Video Player is loading\.|MediaElement(?:\.js)?)'
# Neither a control bar nor a dialog can span a resource, blank or another player.
_PLAYER_TEXT = rf'(?:(?!{_PLAYER_START})[^□\[\]]){{0,4096}}?'
_RU_CLOSE = r'(?:Закрыть модальное окно\.?(?:\s*Конец диалогового окна\.?)?|Конец диалогового окна\.?)'
_EN_CLOSE = r'(?:Close Modal Dialog\.?(?:\s*End of dialog window\.?)?|End of dialog window\.?)'
# Stop at the first selection announcement. A dialog belongs to this bar only
# when its opening follows immediately, apart from known control labels.
_RU_BAR = (
    r'настройки субтитров, откроется диалог настройки субтитров Субтитры выкл\., выбрано\b'
    r'(?:\s+(?:Полноэкранный режим\b|Субтитры выкл\.|Аудиодорожки\b)){0,3}'
    rf'(?:\s+Это модальное окно\.{_PLAYER_TEXT}{_RU_CLOSE})?'
)
_EN_BAR = (
    r'captions settings, opens captions settings dialog captions off, selected\b'
    r'(?:\s+Fullscreen\b)?'
    rf'(?:\s+This is a modal window\.{_PLAYER_TEXT}{_EN_CLOSE})?'
)
CHROME = re.compile(
    rf'{_PLAYER_START}{_PLAYER_TEXT}(?:{_RU_BAR}|{_EN_BAR}|{_RU_CLOSE}|{_EN_CLOSE})',
    re.IGNORECASE,
)
GRADE = re.compile(
    r'(?:Баллов|Баллы|Оценка)\s*:\s*\d+(?:[.,]\d+)?\s+(?:из|з)\s+\d+(?:[.,]\d+)?'
    r'|Mark\s+\d+(?:[.,]\d+)?\s+out of\s+\d+(?:[.,]\d+)?',
    re.IGNORECASE,
)
INLINE = re.compile(r'(□\s*)(?:' + GRADE.pattern + ')', re.IGNORECASE)
FEEDBACK = re.compile(r'Отзыв\s*:', re.IGNORECASE)


def signals(text, cloze):
    flags = []
    if PLAYER.search(text):
        flags.append('player')
    if TOKEN.search(text) or USAGE.search(text):
        flags.append('personal_url')
    if cloze and (GRADE.search(text) or FEEDBACK.search(text)):
        flags.append('cloze_review')
    return flags


class MissingMediaToken(ValueError):
    """Flattened controls cannot be associated with an individual recording."""


def normalize_segment(segment, host, cloze):
    def media(match):
        value = match[0]
        if 'pluginfile.php/' not in value:
            return value
        url = urlsplit(value)
        if url.netloc and url.netloc.lower() != host.lower():
            raise ValueError('foreign host')
        path = USAGE.sub(r'\1', TOKEN.sub('/pluginfile.php/', url.path, count=1), count=1)
        if (
            not re.search(AREA, path)
            or '..' in path
            or '\\' in path
            or re.search(r'/(?:tokenpluginfile[.]php|draftfile[.]php|sesskey|user)(?:/|$)', path, re.IGNORECASE)
        ):
            raise ValueError('ambiguous resource')
        path = quote(path, safe="/!$&'()*+,;=:@-._~%")
        if re.search(r'\[(?:audio|video|media|img):(?:/[\w.-]+)*$', segment[: match.start()]):
            return path
        kind = 'media'
        if re.search(r'\.(?:mp3|ogg|oga|wav|m4a|aac|flac|opus)$', path, re.IGNORECASE):
            kind = 'audio'
        elif re.search(r'\.(?:mp4|webm|ogv|mov|mkv|m4v)$', path, re.IGNORECASE):
            kind = 'video'
        return f'[{kind}:{path}]'

    # A scheme-relative URL must still undergo the same-host check.
    if re.search(r'(?<!:)//[^/\s]+/[^\s]*pluginfile[.]php/', segment):
        raise ValueError('ambiguous host')
    text = URL.sub(media, segment)
    if PLAYER.search(text):
        # Count alone is insufficient: two URLs before player one cannot
        # supply the missing source of player two.
        media_ends = {token.end() for token in _MEDIA_BEFORE_BAR.finditer(text)}
        if media_ends and any(bar.start() not in media_ends for bar in CHROME.finditer(text)):
            raise MissingMediaToken
        text = CHROME.sub(' ', text)
    if cloze:
        text = INLINE.sub(r'\1', text)
    return ' '.join(unicodedata.normalize('NFC', text).split())


def classify(row):
    kind, flags, plan, _ = classify_with_reason(row)
    return kind, flags, plan


def classify_with_reason(row):
    """Distinguish ambiguous textual hints from evidence strong enough to purge."""
    body = json.loads(row['body'])
    segments = body.get('segments') if isinstance(body, dict) else None
    if not isinstance(segments, list) or not all(isinstance(s, str) for s in segments):
        return 'review', ['degenerate'], None, 'invalid_segments'
    text = ' '.join(segments)
    cloze = row['qtype'] == 'multianswer'
    flags = signals(text, cloze)
    if not re.search(r'\w', text):
        flags.append('degenerate')
    options = body.get('options')
    if isinstance(options, list) and any(signals(o, False) for o in options if isinstance(o, str)):
        # Labels also occur in responses and slot-specific control schemas.
        return 'review', flags + ['dirty_options'], None, 'dirty_options'
    if not flags:
        return 'clean', [], None, None
    if row['platform'] != 'moodle' or body.get('profile') != 'moodle-v2':
        return 'review', flags, None, 'unsupported_profile'
    try:
        q = Question(
            qtype=row['qtype'],
            variant=row['variant'],
            questionKey=row['question_key'],
            fingerprint=row['fingerprint'],
            **{k: body[k] for k in ('segments', 'slots', 'options', 'multi')},
        )
    except (ValueError, KeyError, TypeError):
        return 'review', flags, None, 'invalid_question_fields'
    try:
        clean = [normalize_segment(s, row['site_host'], cloze) for s in segments]
    except MissingMediaToken:
        return 'review', flags, None, 'missing_media_tokens'
    except (ValueError, KeyError, TypeError):
        return 'review', flags, None, 'ambiguous_resource'
    if any(PLAYER.search(s) for s in clean):
        return 'review', flags, None, 'residual_noise'
    if clean == segments:
        return 'review', flags, None, 'unchanged_after_normalization'
    if not all(clean):
        return 'review', flags, None, 'empty_clean_segment'
    if signals(' '.join(clean), cloze):
        return 'review', flags, None, 'residual_noise'
    if any(len(s.encode('utf-16-le')) > 8192 for s in clean):
        return 'review', flags, None, 'overlong_segment'
    # A matching variant alone cannot recover a missing bankId or repair a different profile.
    if identity(q, 'moodle-v2') != (body, q.fingerprint, q.questionKey):
        return 'review', flags, None, 'identity_mismatch'
    if q.qtype in {'match', 'randomsamatch', 'ddmatch'}:
        # The client sorts contexts before assigning slots. Never relabel stored answers.
        contexts = clean[1:]
        if (
            len(contexts) != len(q.slots)
            or contexts != sorted(set(contexts))
            or segments[1:] != sorted(set(segments[1:]))
        ):
            return 'review', flags, None, 'unsafe_context_order'
    elif len(segments) > 1:
        return 'review', flags, None, 'multiple_segments'
    if 'player' in flags:
        # Old players often emitted controls but no <source> URL. The schema
        # hash alone cannot distinguish recordings with identical instructions.
        for old, new in zip(segments, clean, strict=True):
            if PLAYER.search(old) and not MEDIA.search(new):
                return 'dead_unmatchable', flags, None, None
            if len(CHROME.findall(old)) > len(MEDIA.findall(new)):
                return 'review', flags, None, 'missing_media_tokens'
    labels = sorted(q.options)
    for kind in ('text', 'number', 'radio', 'checkbox', 'select-one', 'drag', 'order'):
        schema = [[kind, labels]] * (len(q.slots) or 1)
        if digest([segments, schema]) != q.variant:
            continue
        q.segments = clean
        q.variant = digest([clean, schema])
        new_body, fp, key = identity(q, 'moodle-v2')
        q.fingerprint, q.questionKey = fp, key
        if invalid_question(q, fp, key):
            return 'review', flags, None, 'invalid_new_identity'
        return (
            'rehash_verifiable',
            flags,
            {
                'body': new_body,
                'variant': q.variant,
                'fingerprint': fp,
                'question_key': key,
                'prompt_hash': digest(clean),
            },
            None,
        )
    return 'dead_unmatchable', flags, None, None


async def target_for(conn, row, plan, lock=False):
    return await conn.fetchrow(
        """
        SELECT id, qtype, variant, fingerprint, body FROM lms_questions
        WHERE platform=$1 AND site_host=$2 AND course_key=$3 AND test_key=$4 AND question_key=$5
    """
        + (' FOR UPDATE NOWAIT' if lock else ''),
        row['platform'],
        row['site_host'],
        row['course_key'],
        row['test_key'],
        plan['question_key'],
    )


def compatible(row, target, plan):
    return (
        target['qtype'] == row['qtype']
        and target['variant'] == plan['variant']
        and target['fingerprint'] == plan['fingerprint']
        and json.loads(target['body']) == plan['body']
    )


async def rekey(conn, row, plan, target):
    """Caller holds source and target row locks. Attempts retain their historical dedup hashes."""
    src = row['id']
    dst = target['id'] if target else src
    answers = await conn.fetch('SELECT * FROM lms_answers WHERE qid=$1 FOR UPDATE', src)
    keys = {a['answer_key']: digest([row['qtype'], plan['variant'], json.loads(a['response'])]) for a in answers}
    states = await conn.fetch('SELECT * FROM lms_participant_state WHERE qid=$1 FOR UPDATE', src)
    # A newer revision replaces the same actor's earlier votes. Subtract the loser
    # once so later observations can still reverse each participant's contribution.
    overlap = 0
    removed = []
    others = {}
    if target and states:
        others = {
            r['actor_hash']: r
            for r in await conn.fetch(
                """
            SELECT actor_hash, revision, updated_at, contribution FROM lms_participant_state
            WHERE qid=$1 AND actor_hash=ANY($2::varchar[]) FOR UPDATE
        """,
                dst,
                [r['actor_hash'] for r in states],
            )
        }
    pending = []
    for state in states:
        votes = {}
        for key, vote in json.loads(state['contribution']).items():
            # A zero-delta vote may never have created an answer row.
            if key not in keys:
                response = json.loads(vote['response'])
                if digest([row['qtype'], row['variant'], response]) != key:
                    raise ValueError('inconsistent observation')
                keys[key] = digest([row['qtype'], plan['variant'], response])
            votes[keys[key]] = vote
        other = others.get(state['actor_hash'])
        if other:
            overlap += 1
            if (other['revision'], other['updated_at']) >= (state['revision'], state['updated_at']):
                removed.append(votes)
                continue
            removed.append(json.loads(other['contribution']))
        pending.append((dst, state['actor_hash'], state['revision'], canonical(votes), state['updated_at']))
    await conn.executemany(
        """
            INSERT INTO lms_participant_state(qid,actor_hash,revision,contribution,updated_at)
            VALUES ($1,$2,$3,$4,$5) ON CONFLICT(qid,actor_hash) DO UPDATE SET
            revision=excluded.revision, contribution=excluded.contribution, updated_at=excluded.updated_at
        """,
        pending,
    )
    await conn.execute('DELETE FROM lms_answers WHERE qid=$1', src)
    await conn.executemany(
        """
        INSERT INTO lms_answers AS a(qid,answer_key,response,verified,incorrect,selected,conflicts,updated_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(qid,answer_key) DO UPDATE SET
        verified=a.verified+excluded.verified, incorrect=a.incorrect+excluded.incorrect,
        selected=a.selected+excluded.selected, conflicts=a.conflicts+excluded.conflicts,
        updated_at=greatest(a.updated_at,excluded.updated_at)
    """,
        [
            (
                dst,
                keys[a['answer_key']],
                a['response'],
                a['verified'],
                a['incorrect'],
                a['selected'],
                a['conflicts'],
                a['updated_at'],
            )
            for a in answers
        ],
    )
    selections = await conn.fetch('SELECT * FROM lms_participant_selections WHERE qid=$1 FOR UPDATE', src)
    sel_stats = await conn.fetch('SELECT * FROM lms_selection_stats WHERE qid=$1 FOR UPDATE', src)
    sel_keys = {
        s['answer_key']: digest([row['qtype'], plan['variant'], json.loads(s['response_json'])])
        for s in sel_stats
    }
    other_sels = {}
    if target and selections:
        other_sels = {
            r['actor_hash']: r
            for r in await conn.fetch(
                """
            SELECT actor_hash, answer_key, revision, updated_at FROM lms_participant_selections
            WHERE qid=$1 AND actor_hash=ANY($2::varchar[]) FOR UPDATE
        """,
                dst,
                [r['actor_hash'] for r in selections],
            )
        }
    pending_sels = []
    removed_sel_counts = Counter()
    for sel in selections:
        old_key = sel['answer_key']
        if old_key == '':
            new_key = ''
        else:
            if old_key not in sel_keys:
                response = json.loads(sel['response_json'])
                if digest([row['qtype'], row['variant'], response]) != old_key:
                    raise ValueError('inconsistent selection')
                sel_keys[old_key] = digest([row['qtype'], plan['variant'], response])
            new_key = sel_keys[old_key]
        other = other_sels.get(sel['actor_hash'])
        if other:
            if (other['revision'], other['updated_at']) >= (sel['revision'], sel['updated_at']):
                if new_key:
                    removed_sel_counts[new_key] += 1
                continue
            if other['answer_key']:
                removed_sel_counts[other['answer_key']] += 1
        pending_sels.append(
            (
                dst,
                sel['actor_hash'],
                new_key,
                sel['response_json'],
                sel['attempt_ref'],
                sel['revision'],
                sel['updated_at'],
            )
        )
    if pending_sels:
        await conn.executemany(
            """
            INSERT INTO lms_participant_selections
                (qid, actor_hash, answer_key, response_json, attempt_ref, revision, updated_at)
            VALUES ($1,$2,$3,$4,$5,$6,$7)
            ON CONFLICT(qid, actor_hash) DO UPDATE SET
                answer_key=excluded.answer_key,
                response_json=excluded.response_json,
                attempt_ref=excluded.attempt_ref,
                revision=excluded.revision,
                updated_at=excluded.updated_at
        """,
            pending_sels,
        )
    if sel_stats:
        await conn.execute('DELETE FROM lms_selection_stats WHERE qid=$1', src)
        await conn.executemany(
            """
            INSERT INTO lms_selection_stats AS s(qid, answer_key, response_json, votes, updated_at)
            VALUES ($1,$2,$3,$4,$5)
            ON CONFLICT(qid, answer_key) DO UPDATE SET
                votes=s.votes+excluded.votes,
                updated_at=greatest(s.updated_at, excluded.updated_at)
        """,
            [
                (dst, sel_keys[s['answer_key']], s['response_json'], s['votes'], s['updated_at'])
                for s in sel_stats
            ],
        )
    if not target:
        await conn.execute(
            """
            UPDATE lms_questions SET question_key=$2, variant=$3, fingerprint=$4, prompt_hash=$5,
                body=$6, updated_at=now() WHERE id=$1
        """,
            src,
            plan['question_key'],
            plan['variant'],
            plan['fingerprint'],
            plan['prompt_hash'],
            canonical(plan['body']),
        )
        return
    if removed_sel_counts:
        await conn.executemany(
            """
            UPDATE lms_selection_stats SET votes=greatest(0, votes-$3), updated_at=now()
            WHERE qid=$1 AND answer_key=$2
        """,
            [(dst, key, count) for key, count in sorted(removed_sel_counts.items())],
        )
        await conn.execute('DELETE FROM lms_selection_stats WHERE qid=$1 AND votes=0', dst)
    await conn.executemany(
        """
        UPDATE lms_answers SET verified=greatest(0,verified-$3), incorrect=greatest(0,incorrect-$4),
            selected=greatest(0,selected-$5), conflicts=greatest(0,conflicts-$6)
        WHERE qid=$1 AND answer_key=$2
    """,
        [
            (dst, key, v['verified'], v['incorrect'], v['selected'], v['conflicts'])
            for votes in removed
            for key, v in votes.items()
        ],
    )
    for table in ('lms_attempts', 'lms_apply_events'):
        await conn.execute(f'UPDATE {table} SET qid=$2 WHERE qid=$1', src, dst)
    await conn.execute(
        """
        UPDATE lms_questions SET completed_count=completed_count+$2, updated_at=now(),
            created_at=least(created_at,$3), prompt_hash=$4 WHERE id=$1
    """,
        dst,
        max(0, row['completed_count'] - overlap),
        row['created_at'],
        plan['prompt_hash'],
    )
    await conn.execute('DELETE FROM lms_questions WHERE id=$1', src)
