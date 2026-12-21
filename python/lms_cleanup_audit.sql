-- Run with psql -X -v ON_ERROR_STOP=1 -f lms_cleanup_audit.sql on a snapshot.
-- Diagnostic hints only. Flattened text cannot establish DOM provenance.
BEGIN READ ONLY;
SET LOCAL statement_timeout = '15s';
SET LOCAL lock_timeout = '1s';

WITH candidates AS (
    SELECT id, qtype,
           body->'segments' AS segments
    FROM lms_questions
    WHERE platform = 'moodle' AND jsonb_typeof(body->'segments') = 'array'
), flags AS (
    SELECT id, qtype,
           bool_or(segment ~* '(Видеоплеер загружается|Текущ[её]е время [0-9]+:|Video Player is loading|ПРЯМОЙ ЭФИР)') AS player,
           bool_or(segment ~ '/pluginfile[.]php/[0-9]+/question/[a-zA-Z0-9_-]+/[0-9]+/[0-9]+/[0-9]+/') AS usage_path,
           bool_or(segment ~* 'Баллов:[[:space:]]*[0-9]+([.,][0-9]+)?[[:space:]]+из[[:space:]]+[0-9]+([.,][0-9]+)?') AS grade
    FROM candidates
    CROSS JOIN LATERAL jsonb_array_elements_text(segments) AS s(segment)
    GROUP BY id, qtype
)
SELECT id, qtype, player, usage_path, grade, count(*) OVER () AS flagged_questions
FROM flags WHERE player OR usage_path OR grade ORDER BY id;

SELECT reason, question_type, count(*) AS pending,
       count(*) FILTER (WHERE jsonb_typeof(payload->'question'->'answers') = 'array') AS with_answers
FROM openedu_v2_parse_reports WHERE recovered_at IS NULL
GROUP BY reason, question_type ORDER BY pending DESC;
ROLLBACK;
