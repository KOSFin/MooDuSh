"""PostgreSQL storage for v3. No foreign keys or migrations on legacy tables."""
import logging

import asyncpg

logger = logging.getLogger(__name__)

LMS_SCHEMA = """
CREATE TABLE IF NOT EXISTS lms_runtime_rules (
    id int PRIMARY KEY CHECK(id=1), rules_json jsonb NOT NULL,
    version int NOT NULL DEFAULT 1, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS lms_quarantine (
    id bigserial PRIMARY KEY, platform text NOT NULL, site_host text NOT NULL, course_key text NOT NULL,
    test_key text NOT NULL, qtype text NOT NULL, reason text NOT NULL,
    status text NOT NULL DEFAULT 'new' CHECK(status IN ('new','recovered','discarded')),
    fingerprint text NOT NULL UNIQUE, actor_hash text NOT NULL, attempt_ref text NOT NULL,
    payload jsonb NOT NULL, recovered_question_key text, recovery_error text, recovered_at timestamptz,
    occurrences int NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_lms_quarantine_time ON lms_quarantine(created_at);
CREATE INDEX IF NOT EXISTS idx_lms_quarantine_recovery ON lms_quarantine
    ((recovery_error IS NOT NULL), updated_at, id) WHERE status='new';
CREATE TABLE IF NOT EXISTS lms_questions (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    platform varchar(32) NOT NULL, site_host varchar(260) NOT NULL,
    course_key varchar(160) NOT NULL, test_key varchar(160) NOT NULL,
    question_key varchar(96) NOT NULL, qtype varchar(64) NOT NULL,
    variant varchar(64) NOT NULL DEFAULT '', fingerprint varchar(64) NOT NULL DEFAULT '',
    prompt_hash varchar(64) NOT NULL DEFAULT '', body jsonb NOT NULL DEFAULT '{}'::jsonb,
    completed_count bigint NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (platform, site_host, course_key, test_key, question_key),
    CHECK (platform <> '' AND site_host <> '' AND course_key <> '' AND test_key <> '' AND question_key <> '')
);
CREATE INDEX IF NOT EXISTS idx_lms_questions_fp ON lms_questions
    (platform, site_host, course_key, test_key, fingerprint, completed_count DESC, updated_at DESC, id DESC)
    WHERE fingerprint != '';
CREATE INDEX IF NOT EXISTS idx_lms_questions_prompt ON lms_questions
    (platform, site_host, course_key, test_key, prompt_hash, completed_count DESC, updated_at DESC, id DESC)
    WHERE prompt_hash != '';
CREATE INDEX IF NOT EXISTS idx_lms_questions_scope_updated ON lms_questions (platform, site_host, updated_at DESC);

CREATE TABLE IF NOT EXISTS lms_attempts (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    qid bigint NOT NULL REFERENCES lms_questions(id) ON DELETE CASCADE,
    actor_hash varchar(64) NOT NULL, attempt_ref varchar(96) NOT NULL, fingerprint varchar(64) NOT NULL,
    stage text NOT NULL CHECK (stage IN ('attempt','review')),
    verdict text NOT NULL CHECK (verdict IN ('unknown','correct','partial','incorrect','conflict')),
    evidence jsonb NOT NULL DEFAULT '{}'::jsonb, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_lms_attempts_fp ON lms_attempts (fingerprint) WHERE fingerprint != '';
CREATE INDEX IF NOT EXISTS idx_lms_attempts_actor ON lms_attempts (qid, actor_hash, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_lms_attempts_time ON lms_attempts (created_at);

CREATE TABLE IF NOT EXISTS lms_participant_state (
    qid bigint REFERENCES lms_questions(id) ON DELETE CASCADE, actor_hash varchar(64),
    revision bigint NOT NULL DEFAULT 0, contribution jsonb NOT NULL DEFAULT '{}'::jsonb,
    updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (qid, actor_hash)
);
CREATE TABLE IF NOT EXISTS lms_answers (
    qid bigint REFERENCES lms_questions(id) ON DELETE CASCADE, answer_key varchar(96),
    response jsonb NOT NULL, verified bigint NOT NULL DEFAULT 0,
    incorrect bigint NOT NULL DEFAULT 0, selected bigint NOT NULL DEFAULT 0,
    conflicts bigint NOT NULL DEFAULT 0, updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (qid, answer_key),
    CHECK (verified >= 0 AND incorrect >= 0 AND selected >= 0 AND conflicts >= 0)
);

CREATE TABLE IF NOT EXISTS lms_participant_selections (
    qid bigint NOT NULL REFERENCES lms_questions(id) ON DELETE CASCADE,
    actor_hash varchar(64) NOT NULL,
    answer_key varchar(96) NOT NULL,
    response_json jsonb NOT NULL,
    attempt_ref varchar(96) NOT NULL DEFAULT '',
    revision bigint NOT NULL DEFAULT 0,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (qid, actor_hash)
);
CREATE TABLE IF NOT EXISTS lms_selection_stats (
    qid bigint NOT NULL REFERENCES lms_questions(id) ON DELETE CASCADE,
    answer_key varchar(96) NOT NULL,
    response_json jsonb NOT NULL,
    votes int NOT NULL DEFAULT 0 CHECK (votes >= 0),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (qid, answer_key)
);
CREATE INDEX IF NOT EXISTS idx_lms_selection_stats_rank
    ON lms_selection_stats (qid, votes DESC, answer_key ASC);

CREATE TABLE IF NOT EXISTS lms_unknown_tasks (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    platform varchar(32) NOT NULL, site_host varchar(260) NOT NULL,
    course_key varchar(160) NOT NULL, test_key varchar(160) NOT NULL,
    qtype varchar(64) NOT NULL, reason varchar(64) NOT NULL, structure_hash varchar(64) NOT NULL,
    sample jsonb NOT NULL DEFAULT '{}'::jsonb, status text NOT NULL DEFAULT 'new',
    hits bigint NOT NULL DEFAULT 1, first_seen timestamptz NOT NULL DEFAULT now(),
    last_seen timestamptz NOT NULL DEFAULT now(),
    UNIQUE (platform, site_host, course_key, test_key, qtype, reason, structure_hash)
);
CREATE INDEX IF NOT EXISTS idx_lms_unknown_triage ON lms_unknown_tasks (platform, site_host, status, last_seen DESC);
CREATE INDEX IF NOT EXISTS idx_lms_unknown_time ON lms_unknown_tasks (last_seen);

CREATE TABLE IF NOT EXISTS lms_apply_events (
    event_id uuid PRIMARY KEY, qid bigint NOT NULL REFERENCES lms_questions(id) ON DELETE CASCADE,
    actor_hash varchar(64) NOT NULL, platform varchar(32) NOT NULL, site_host varchar(260) NOT NULL,
    source text NOT NULL, mode text NOT NULL, result text NOT NULL CHECK (result IN ('full','partial','failed')),
    applied int NOT NULL, total int NOT NULL, meta jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(), CHECK (total > 0 AND applied BETWEEN 0 AND total),
    CHECK (result <> 'full' OR applied = total)
);
CREATE INDEX IF NOT EXISTS idx_lms_apply_time ON lms_apply_events (created_at DESC, qid);
CREATE INDEX IF NOT EXISTS idx_lms_apply_scope ON lms_apply_events (platform, site_host, created_at DESC);

CREATE TABLE IF NOT EXISTS lms_query_exposures (
    event_id uuid PRIMARY KEY, platform varchar(32) NOT NULL, site_host varchar(260) NOT NULL,
    course_key varchar(160) NOT NULL, test_key varchar(160) NOT NULL,
    qtype varchar(64) NOT NULL, question_key varchar(96) NOT NULL, actor_hash varchar(64) NOT NULL,
    eligible boolean NOT NULL DEFAULT true, verified_hit boolean NOT NULL DEFAULT false,
    match_source text NOT NULL DEFAULT 'miss', mode text NOT NULL DEFAULT 'stick',
    parser_version text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_lms_exposures_metrics ON lms_query_exposures (platform, site_host, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_lms_exposures_time ON lms_query_exposures (created_at);

CREATE TABLE IF NOT EXISTS lms_event_dedup (
    event_id uuid PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_lms_dedup_time ON lms_event_dedup (created_at);
CREATE TABLE IF NOT EXISTS lms_rules (
    platform varchar(32), site_host varchar(260), profile varchar(64) NOT NULL,
    revision bigint, rules jsonb NOT NULL,
    signature text NOT NULL DEFAULT '', expires_at timestamptz NOT NULL, active boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (platform, site_host, profile, revision)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_lms_rules_current ON lms_rules (platform, site_host, profile) WHERE active;
"""


async def ensure_actor_indexes(conn):
    # CONCURRENTLY requires a separate autocommit statement per index.
    for table, stamp in (
        ('lms_participant_state', 'updated_at'),
        ('lms_participant_selections', 'updated_at'),
        ('lms_attempts', 'created_at'),
        ('lms_query_exposures', 'created_at'),
        ('lms_apply_events', 'created_at'),
    ):
        await conn.execute(
            f'CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_{table}_actor_time '
            f'ON {table} (actor_hash, {stamp} DESC)'
        )


async def upgrade_rules_profile(conn):
    """Upgrade preview databases atomically. Fresh/current installs take no table lock."""
    legacy = await conn.fetchrow("""
        SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema()
        AND table_name='lms_rules' AND column_name='revision'
        AND NOT EXISTS (SELECT FROM information_schema.columns WHERE table_schema=current_schema()
                        AND table_name='lms_rules' AND column_name='profile')
    """)
    if not legacy:
        return
    # Recheck under the lock in case another instance completed startup first.
    await conn.execute("""
        DO $migration$
        BEGIN
            LOCK TABLE lms_rules IN ACCESS EXCLUSIVE MODE;
            IF NOT EXISTS (SELECT FROM information_schema.columns WHERE table_schema=current_schema()
                           AND table_name='lms_rules' AND column_name='profile') THEN
                ALTER TABLE lms_rules ADD COLUMN profile varchar(64);
                UPDATE lms_rules SET profile = rules->>'profile'
                    WHERE rules->>'profile' ~ '^[a-zA-Z0-9_.+-]{1,64}$';
                UPDATE lms_rules SET profile='', active=false WHERE profile IS NULL;
                ALTER TABLE lms_rules DROP CONSTRAINT lms_rules_pkey,
                    ADD PRIMARY KEY (platform, site_host, profile, revision);
                DROP INDEX IF EXISTS idx_lms_rules_current;
                CREATE UNIQUE INDEX idx_lms_rules_current
                    ON lms_rules (platform, site_host, profile) WHERE active;
            END IF;
        END
        $migration$
    """)


async def cleanup_lms_events(conn):
    # One bounded autocommit statement per table. Never wait for active observations.
    for table, pk, stamp, days in (
        ('lms_query_exposures', 'event_id', 'created_at', 30),
        ('lms_apply_events', 'event_id', 'created_at', 30),
        ('lms_event_dedup', 'event_id', 'created_at', 30),
        ('lms_attempts', 'id', 'created_at', 30),
        ('lms_unknown_tasks', 'id', 'last_seen', 14),
        ('lms_quarantine', 'id', 'created_at', 45),
    ):
        try:
            await conn.execute(f"""
                DELETE FROM {table} WHERE {pk} IN (
                    SELECT {pk} FROM {table} WHERE {stamp} < now() - INTERVAL '{days} days'
                    ORDER BY {stamp} LIMIT 5000 FOR UPDATE SKIP LOCKED
                )""", timeout=1.0)
        except (asyncpg.LockNotAvailableError, asyncpg.QueryCanceledError, TimeoutError):
            logger.warning('LMS retention timeout on %s', table)


SCOPE = 'platform=$1 AND site_host=$2 AND course_key=$3 AND test_key=$4'
EXACT = f"""
    SELECT id, question_key, qtype, variant, fingerprint, body FROM lms_questions
    WHERE {SCOPE} AND question_key=$5
"""
CANDIDATES = f"""
    (SELECT id, question_key, qtype, variant, fingerprint, body, 'fingerprint' AS source FROM lms_questions
     WHERE {SCOPE} AND fingerprint=$5 AND fingerprint != ''
     ORDER BY completed_count DESC, updated_at DESC, id DESC LIMIT 250)
    UNION ALL
    (SELECT id, question_key, qtype, variant, fingerprint, body, 'prompt_only' AS source FROM lms_questions
     WHERE {SCOPE} AND prompt_hash=$6 AND prompt_hash != ''
     ORDER BY completed_count DESC, updated_at DESC, id DESC LIMIT 250)
"""
EXPOSURE = """
    INSERT INTO lms_query_exposures
        (platform, site_host, course_key, test_key, event_id, question_key, qtype, actor_hash,
         eligible, verified_hit, match_source, mode, parser_version)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
    ON CONFLICT (event_id) DO NOTHING
"""
INSERT_QUESTION = """
    INSERT INTO lms_questions
        (platform, site_host, course_key, test_key, question_key, qtype, variant, fingerprint, prompt_hash, body)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb)
    ON CONFLICT (platform, site_host, course_key, test_key, question_key) DO NOTHING
    RETURNING id
"""
INSERT_ATTEMPT = """
    INSERT INTO lms_attempts (qid, actor_hash, attempt_ref, fingerprint, stage, verdict, evidence)
    VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)
    ON CONFLICT (fingerprint) WHERE fingerprint != '' DO NOTHING RETURNING id
"""
UPDATE_STATE = """
    INSERT INTO lms_participant_state (qid, actor_hash, revision, contribution)
    VALUES ($1,$2,$3,$4::jsonb)
    ON CONFLICT (qid, actor_hash) DO UPDATE SET revision=excluded.revision,
        contribution=excluded.contribution, updated_at=now()
    WHERE lms_participant_state.revision < excluded.revision
    RETURNING revision
"""
# Signed deltas must satisfy CHECK constraints on the proposed INSERT as well.
UPDATE_ANSWERS = """
    INSERT INTO lms_answers AS a (qid, answer_key, response, verified, incorrect, selected, conflicts)
    VALUES ($1,$2,$3::jsonb,greatest(0,$4::bigint),greatest(0,$5::bigint),
            greatest(0,$6::bigint),greatest(0,$7::bigint))
    ON CONFLICT (qid, answer_key) DO UPDATE SET
        verified=greatest(0,a.verified+$4),
        incorrect=CASE WHEN $8::boolean AND a.verified+$4 > 0 THEN 0
                       ELSE greatest(0,a.incorrect+$5) END,
        selected=greatest(0,a.selected+$6), conflicts=greatest(0,a.conflicts+$7), updated_at=now()
"""
SELECT_PARTICIPANT_SELECTION = """
    SELECT answer_key, attempt_ref, revision
    FROM lms_participant_selections
    WHERE qid=$1 AND actor_hash=$2
    FOR UPDATE
"""
UPSERT_PARTICIPANT_SELECTION = """
    INSERT INTO lms_participant_selections
        (qid, actor_hash, answer_key, response_json, attempt_ref, revision)
    VALUES ($1,$2,$3,$4::jsonb,$5,$6)
    ON CONFLICT (qid, actor_hash) DO UPDATE SET
        answer_key=excluded.answer_key,
        response_json=excluded.response_json,
        attempt_ref=excluded.attempt_ref,
        revision=excluded.revision,
        updated_at=now()
"""
INCREMENT_SELECTION_STAT = """
    INSERT INTO lms_selection_stats AS s (qid, answer_key, response_json, votes)
    VALUES ($1,$2,$3::jsonb,1)
    ON CONFLICT (qid, answer_key) DO UPDATE SET
        votes=s.votes+1,
        updated_at=now()
"""
DECREMENT_SELECTION_STAT = """
    UPDATE lms_selection_stats
    SET votes=greatest(0,votes-1), updated_at=now()
    WHERE qid=$1 AND answer_key=$2
    RETURNING votes
"""
DELETE_ZERO_SELECTION_STAT = """
    DELETE FROM lms_selection_stats
    WHERE qid=$1 AND answer_key=$2 AND votes=0
"""
QUERY_SELECTION_STATS_BATCH = """
    WITH ranked AS (
        SELECT s.qid,
               s.answer_key,
               s.response_json,
               s.votes,
               coalesce(a.verified, 0) AS verified,
               coalesce(a.incorrect, 0) AS incorrect,
               coalesce(a.conflicts, 0) AS conflicts,
               sum(s.votes) OVER (PARTITION BY s.qid)::bigint AS total_votes,
               count(*) OVER (PARTITION BY s.qid)::int AS distinct_count,
               row_number() OVER (PARTITION BY s.qid ORDER BY s.votes DESC, s.answer_key ASC) AS rn
        FROM lms_selection_stats s
        LEFT JOIN lms_answers a ON a.qid=s.qid AND a.answer_key=s.answer_key
        WHERE s.qid = ANY($1::bigint[]) AND s.votes > 0
    )
    SELECT qid, answer_key, response_json, votes, verified, incorrect, conflicts, total_votes, distinct_count
    FROM ranked
    WHERE rn <= 20
    ORDER BY qid ASC, rn ASC
"""
QUERY_NEGATIVE_STATS_BATCH = """
    WITH ranked AS (
        SELECT a.qid,
               a.answer_key,
               a.response,
               a.verified,
               a.incorrect,
               a.conflicts,
               coalesce(s.votes, 0) AS votes,
               count(*) OVER (PARTITION BY a.qid)::int AS neg_count,
               row_number() OVER (
                   PARTITION BY a.qid
                   ORDER BY (a.incorrect + a.conflicts) DESC, a.incorrect DESC, a.conflicts DESC, a.answer_key ASC
               ) AS rn,
               row_number() OVER (
                   PARTITION BY a.qid
                   ORDER BY (coalesce(s.votes, 0) > 0), a.answer_key ASC
               ) AS zero_rn
        FROM lms_answers a
        LEFT JOIN lms_selection_stats s ON s.qid=a.qid AND s.answer_key=a.answer_key
        WHERE a.qid = ANY($1::bigint[]) AND a.verified = 0 AND (a.incorrect > 0 OR a.conflicts > 0)
    )
    SELECT qid, answer_key, response, verified, incorrect, conflicts, votes, neg_count, rn
    FROM ranked
    WHERE rn <= 20 OR (votes = 0 AND zero_rn <= 20)
    ORDER BY qid ASC, rn ASC
"""
UNKNOWN = """
    WITH fresh AS (
        INSERT INTO lms_event_dedup (event_id) VALUES ($1)
        ON CONFLICT (event_id) DO NOTHING RETURNING event_id
    )
    INSERT INTO lms_unknown_tasks AS t
        (platform, site_host, course_key, test_key, qtype, reason, structure_hash, sample)
    SELECT $2,$3,$4,$5,$6,$7,$8,$9::jsonb FROM fresh
    ON CONFLICT (platform, site_host, course_key, test_key, qtype, reason, structure_hash)
    DO UPDATE SET hits=t.hits+1, last_seen=now(), sample=CASE
        WHEN EXCLUDED.sample ? 'domSkeleton' OR NOT (t.sample ? 'domSkeleton') THEN EXCLUDED.sample
        ELSE EXCLUDED.sample || jsonb_build_object('domSkeleton', t.sample->'domSkeleton') END
    RETURNING id, status
"""
_UNKNOWN_FILTER = """
    FROM lms_unknown_tasks
    WHERE last_seen >= now() - make_interval(days => $1)
      AND ($2::text IS NULL OR platform=$2)
      AND ($3::text IS NULL OR site_host=$3)
      AND ($4::text IS NULL OR qtype=$4)
      AND ($5::text IS NULL OR reason=$5)
      AND ($6::text IS NULL OR status=$6)
"""
UNKNOWN_SUMMARY = f"""
    SELECT site_host, qtype, reason, count(*) AS tasks_count, sum(hits)::bigint AS occurrences_total,
           sum(count(*)) OVER ()::bigint AS total
    {_UNKNOWN_FILTER}
    GROUP BY site_host, qtype, reason
    ORDER BY tasks_count DESC, occurrences_total DESC, site_host, qtype, reason LIMIT 30
"""
UNKNOWN_ITEMS = f"""
    SELECT id, platform, site_host, qtype, reason, status, hits AS occurrences,
           first_seen AS first_seen_at, last_seen AS last_seen_at,
           CASE WHEN jsonb_typeof(sample) <> 'object' THEN NULL
                WHEN octet_length((sample - 'domSkeleton')::text) <= 2048
                THEN sample - 'domSkeleton' END AS sample
    {_UNKNOWN_FILTER}
    ORDER BY hits DESC, last_seen DESC, id DESC LIMIT $7
"""
APPLY = f"""
    WITH target AS (
        SELECT id, platform, site_host FROM lms_questions WHERE {SCOPE} AND question_key=$5
    ), saved AS (
        INSERT INTO lms_apply_events
            (event_id, qid, actor_hash, platform, site_host, source, mode, result, applied, total, meta)
        SELECT $6,id,$7,platform,site_host,$8,$9,$10,$11,$12,$13::jsonb FROM target
        ON CONFLICT (event_id) DO NOTHING RETURNING event_id
    )
    SELECT EXISTS (SELECT FROM saved) FROM target
"""
METRICS = """
    WITH inventory AS (
        SELECT platform, site_host, qtype, count(*) AS questions, sum(n) AS verified_answers
        FROM lms_questions q LEFT JOIN (
            SELECT qid, count(*) n FROM lms_answers WHERE verified > 0 GROUP BY qid
        ) a ON q.id=a.qid GROUP BY 1,2,3
    ), exposures AS (
        SELECT platform, site_host, qtype, count(*) AS exposures,
               count(*) FILTER (WHERE eligible) AS eligible,
               count(*) FILTER (WHERE eligible AND verified_hit) AS hits,
               count(DISTINCT actor_hash) AS wau
        FROM lms_query_exposures WHERE created_at >= now() - interval '7 days' GROUP BY 1,2,3
    ), applications AS (
        SELECT e.platform, e.site_host, q.qtype, count(*) AS applies,
               count(*) FILTER (WHERE result='full') AS full_count
        FROM lms_apply_events e JOIN lms_questions q ON q.id=e.qid
        WHERE e.created_at >= now() - interval '7 days' GROUP BY 1,2,3
    ), unknowns AS (
        SELECT platform, site_host, qtype, count(*) AS unknown_tasks
        FROM lms_unknown_tasks WHERE last_seen >= now() - interval '7 days' GROUP BY 1,2,3
    )
    SELECT platform, site_host, qtype, coalesce(questions,0) AS questions,
           coalesce(verified_answers,0)::bigint AS verified_answers,
           coalesce(exposures,0) AS exposures, coalesce(eligible,0) AS eligible,
           coalesce(hits,0) AS verified_hits, hits::float / nullif(eligible,0) AS coverage,
           coalesce(wau,0) AS wau, coalesce(applies,0) AS applies, coalesce(full_count,0) AS full_count,
           full_count::float / nullif(applies,0) AS full_rate, coalesce(unknown_tasks,0) AS unknown_tasks
    FROM inventory FULL JOIN exposures USING (platform,site_host,qtype)
    FULL JOIN applications USING (platform,site_host,qtype)
    FULL JOIN unknowns USING (platform,site_host,qtype) ORDER BY 1,2,3
"""
