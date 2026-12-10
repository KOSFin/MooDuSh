from __future__ import annotations

import pytest

from app.database import (
    Database,
    compute_question_fingerprint,
    normalize_prompt,
    sanitize_question_prompt,
)
from conftest import FakeConnection, FakePool


def test_sanitize_question_prompt_preserves_numbers_years_and_formulas():
    prompt = (
        'В 1917 году произошла революция, а ускорение свободного падения g = 9.81 м/с^2. '
        'Найдите значение выражения 2 + 2 = 4 при температуре 273 K и давлении 101325 Па '
        'для расчёта модели 2026 года. ' + 'Дополнительное условие задачи. ' * 8
    )
    cleaned = sanitize_question_prompt(prompt, ['1917', '2026', 'Ответ вариант 1', 'Ответ вариант 2'])
    assert '1917' in cleaned
    assert '9.81' in cleaned
    assert '2 + 2 = 4' in cleaned
    assert '273' in cleaned
    assert '101325' in cleaned
    assert '2026' in cleaned


def test_sanitize_question_prompt_strips_ui_phrases_and_handles_162_matching_pairs():
    prompt = 'Сопоставьте события 1945 года и даты. MooDuSh Набрано баллов Разместите ответ здесь'
    matching_pairs = [f'Событие {i}: Дата {1900 + i}' for i in range(162)]
    cleaned = sanitize_question_prompt(prompt, matching_pairs)
    assert '1945' in cleaned
    assert 'MooDuSh' not in cleaned
    assert 'Набрано баллов' not in cleaned
    assert 'Разместите ответ здесь' not in cleaned


@pytest.mark.parametrize(
    ('qtype', 'total', 'selected', 'expected_reason'),
    [
        ('matching_table', 162, 10, ''),
        ('drag_table', 100, 10, ''),
        ('select', 93, 3, ''),
        ('multiple_choice', 100, 4, ''),
        ('matching_table', 501, 10, 'too_many_answers'),
        ('matching_table', 162, 121, 'too_many_selected_answers'),
        ('single_choice', 100, 81, 'too_many_selected_answers'),
    ],
)
def test_v2_quarantine_reason_handles_matrix_and_selected_thresholds(
    qtype: str,
    total: int,
    selected: int,
    expected_reason: str,
):
    db = Database()
    answers = [
        {'answerKey': f'k_{i}', 'answerText': f'Opt {i}', 'selected': i < selected}
        for i in range(total)
    ]
    question = {
        'prompt': 'Нормальный текст вопроса OpenEdu',
        'questionType': qtype,
        'parseConfidence': 0.9,
        'answers': answers,
    }
    answer_texts = [a['answerText'] for a in answers]
    assert db._v2_question_quarantine_reason(question, answer_texts) == expected_reason


@pytest.mark.asyncio
async def test_query_openedu_v2_stats_sorts_by_count_before_order_index():
    def handler(op, sql, args):
        if op == 'fetch' and 'FROM openedu_v2_questions' in sql:
            return [{'question_key': 'q1', 'completed_count': 101}]
        if op == 'fetch' and 'FROM openedu_v2_answers' in sql:
            return [
                {
                    'question_key': 'q1',
                    'answer_key': 'a_popular',
                    'answer_text': 'Правильный (100)',
                    'verified_count': 100,
                    'incorrect_count': 0,
                    'fallback_count': 100,
                },
                {
                    'question_key': 'q1',
                    'answer_key': 'a_recent_noise',
                    'answer_text': 'Последний шумный (1)',
                    'verified_count': 1,
                    'incorrect_count': 0,
                    'fallback_count': 1,
                },
                {
                    'question_key': 'q1',
                    'answer_key': 'a_tie_second',
                    'answer_text': 'Равный второй (10)',
                    'verified_count': 10,
                    'incorrect_count': 0,
                    'fallback_count': 10,
                },
                {
                    'question_key': 'q1',
                    'answer_key': 'a_tie_first',
                    'answer_text': 'Равный первый (10)',
                    'verified_count': 10,
                    'incorrect_count': 0,
                    'fallback_count': 10,
                },
            ]
        if op == 'fetch' and 'FROM openedu_v2_participant_question_state' in sql:
            return [
                {
                    'question_key': 'q1',
                    # Recent user has a_recent_noise at orderIndex=0 and ties at 1, 2; a_popular has no orderIndex
                    'verified_answer_keys': ['a_recent_noise', 'a_tie_first', 'a_tie_second'],
                }
            ]
        return []

    db = Database()
    db.pool = FakePool(FakeConnection(handler))

    stats = await db.query_openedu_v2_stats('test_1', ['q1'])
    verified = stats['q1']['verifiedAnswers']
    assert [item['answerKey'] for item in verified] == [
        'a_popular',
        'a_tie_first',
        'a_tie_second',
        'a_recent_noise',
    ]
    assert verified[0]['count'] == 100
    assert verified[1]['orderIndex'] == 1
    assert verified[2]['orderIndex'] == 2
    assert verified[3]['orderIndex'] == 0
    assert stats['q1']['matchSource'] == 'exact'


def test_attempt_fingerprint_distinguishes_completed_and_confidence():
    ctx = {'testKey': 't1', 'path': '/course/t1'}
    q_low = [{
        'questionKey': 'q1',
        'prompt': 'Какой год?',
        'questionType': 'single_choice',
        'parseConfidence': 0.2,
        'isCorrect': False,
        'answers': [{'answerKey': 'a1', 'answerText': '1991', 'selected': True, 'correct': False, 'incorrect': False}],
    }]
    q_high = [{
        **q_low[0],
        'parseConfidence': 0.95,
    }]

    fp_incomplete = Database._compute_attempt_fingerprint(ctx, q_high, 'user:1', completed=False, include_v2_meta=True)
    fp_complete = Database._compute_attempt_fingerprint(ctx, q_high, 'user:1', completed=True, include_v2_meta=True)
    fp_low_conf = Database._compute_attempt_fingerprint(ctx, q_low, 'user:1', completed=False, include_v2_meta=True)

    assert fp_incomplete != fp_complete
    assert fp_low_conf != fp_incomplete


@pytest.mark.asyncio
async def test_upsert_openedu_v2_attempt_dedupes_answers_sorts_locks_caches_hierarchy_and_updates_raw_type():
    def handler(op, sql, args):
        if op == 'fetchval' and 'INSERT INTO openedu_v2_attempts' in sql:
            return 42
        if op == 'fetchrow' and 'FROM openedu_v2_participant_question_state' in sql:
            return None
        return None

    conn = FakeConnection(handler)
    db = Database()
    db.pool = FakePool(conn)

    shared_course = {
        'courseId': 'course-v1:urfu+ITS+fall_2026',
        'courseTitle': 'ITS',
        'chapterId': 'ch1',
        'chapterTitle': 'Chapter 1',
        'sequentialId': 'seq1',
        'sequentialTitle': 'Seq 1',
        'verticalId': 'vert1',
        'verticalTitle': 'Vert 1',
    }

    payload = {
        'source': 'extension',
        'completed': True,
        'context': {
            'host': 'apps.openedu.ru',
            'path': '/test/1',
            'fullUrl': 'https://apps.openedu.ru/test/1',
            'title': 'Test 1',
            'testKey': 't1',
            'participantKey': 'p1',
        },
        'client': {
            'platform': 'openedu',
            'extensionVersion': '3.1.1',
            'buildId': 'b1',
            'parserVersion': 'openedu-parser-v2.0.0',
            'clientId': 'c1',
            'sessionId': 's1',
        },
        'questions': [
            {
                'questionKey': 'q_b',
                'prompt': 'Вопрос B',
                'questionType': 'single_choice',
                'rawType': 'choicegroup',
                'parseConfidence': 0.9,
                'isCorrect': True,
                'course': shared_course,
                'answers': [
                    # Duplicate answerKey in the same question payload!
                    {'answerKey': 'dup_key', 'answerText': 'Ответ B', 'selected': True, 'correct': True, 'incorrect': False},
                    {'answerKey': 'dup_key', 'answerText': 'Ответ B', 'selected': True, 'correct': True, 'incorrect': False},
                ],
            },
            {
                'questionKey': 'q_a',
                'prompt': 'Вопрос A',
                'questionType': 'single_choice',
                'rawType': 'choicegroup',
                'parseConfidence': 0.9,
                'isCorrect': True,
                'course': shared_course,
                'answers': [
                    {'answerKey': 'a_key', 'answerText': 'Ответ A', 'selected': True, 'correct': True, 'incorrect': False},
                ],
            },
        ],
    }

    res = await db.upsert_openedu_v2_attempt(payload, user_id=7)
    assert res == {'accepted': 2, 'quarantined': 0, 'duplicate': 0}

    # 1. Advisory locks acquired in sorted question_key order: q_a before q_b
    lock_calls = [args[1] for sql, args in conn.executed if 'pg_advisory_xact_lock' in sql]
    assert lock_calls == ['p1|q_a', 'p1|q_b']

    # 2. Duplicate answerKey incremented ONLY ONCE
    answer_inserts = [
        (args[1], args[2], args[9], args[11])
        for sql, args in conn.executed
        if 'INSERT INTO openedu_v2_answers' in sql
    ]
    assert answer_inserts == [
        ('q_a', 'a_key', 1, 1),
        ('q_b', 'dup_key', 1, 1),
    ]

    # 3. Hierarchy cached within transaction: 1 course, 1 chapter, 1 sequential, 1 vertical (not 3x each!)
    course_inserts = [sql for sql, _ in conn.executed if 'INSERT INTO openedu_v2_courses' in sql]
    vertical_inserts = [sql for sql, _ in conn.executed if 'INSERT INTO openedu_v2_verticals' in sql]
    assert len(course_inserts) == 1
    assert len(vertical_inserts) == 1

    # 4. raw_type updated on ON CONFLICT in openedu_v2_questions
    q_insert_sqls = [sql for sql, _ in conn.executed if 'INSERT INTO openedu_v2_questions' in sql]
    assert q_insert_sqls
    assert 'raw_type = COALESCE(NULLIF(EXCLUDED.raw_type' in q_insert_sqls[0]

    # 5. user_daily_activity recorded with 2 verified contributions
    activity_inserts = [args for sql, args in conn.executed if 'INSERT INTO user_daily_activity' in sql]
    assert activity_inserts == [(7, 2)]


@pytest.mark.asyncio
async def test_query_openedu_v2_stats_fallback_fingerprint_and_course():
    prompt_a = 'Какой протокол работает на транспортном уровне модели OSI?'
    prompt_b = 'Назовите основную единицу измерения электрического сопротивления в системе СИ.'
    server_fp_b = compute_question_fingerprint(prompt_b, ['Ом', 'Вольт'])

    def handler(op, sql, args):
        # Exact lookup: nothing for q_fp and q_course
        if op == 'fetch' and 'SELECT question_key, completed_count FROM openedu_v2_questions' in sql:
            return []
        if op == 'fetch' and 'FROM openedu_v2_answers' in sql and 'unnest' not in sql:
            return []
        if op == 'fetch' and 'FROM openedu_v2_participant_question_state' in sql and 'unnest' not in sql:
            return []
        # Step 1: same test_key fallback matches q_fp via client FNV-128 fingerprint
        if op == 'fetch' and 'WHERE q.test_key = $1' in sql and 'question_fingerprint' in sql:
            return [
                {
                    'test_key': 'test_current',
                    'question_key': 'q_old_same_test',
                    'question_fingerprint': 'fnv128_client_hash_aaa',
                    'prompt_norm': normalize_prompt(prompt_a),
                    'completed_count': 12,
                    'verified_sum': 10,
                    'incorrect_sum': 0,
                    'fallback_sum': 12,
                    'updated_at': None,
                }
            ]
        # Step 2: course_id fallback matches q_course via server SHA256 fingerprint
        if op == 'fetch' and 'WHERE q.course_id = ANY($1::text[])' in sql:
            return [
                {
                    'course_id': 'course-v1:urfu+ITS+fall_2026',
                    'test_key': 'test_other_in_course',
                    'question_key': 'q_in_other_test',
                    'question_fingerprint': server_fp_b,
                    'prompt_norm': normalize_prompt(prompt_b),
                    'completed_count': 8,
                    'verified_sum': 7,
                    'incorrect_sum': 0,
                    'fallback_sum': 8,
                    'updated_at': None,
                }
            ]
        # Fetch stats for matched pairs
        if op == 'fetch' and 'JOIN unnest($1::text[], $2::text[])' in sql and 'openedu_v2_answers' in sql:
            pairs = set(zip(args[0], args[1]))
            rows = []
            if ('test_current', 'q_old_same_test') in pairs:
                rows.append({
                    'test_key': 'test_current',
                    'question_key': 'q_old_same_test',
                    'answer_key': 'ans_tcp',
                    'answer_text': 'TCP',
                    'verified_count': 10,
                    'incorrect_count': 0,
                    'fallback_count': 12,
                })
            if ('test_other_in_course', 'q_in_other_test') in pairs:
                rows.append({
                    'test_key': 'test_other_in_course',
                    'question_key': 'q_in_other_test',
                    'answer_key': 'ans_ohm',
                    'answer_text': 'Ом',
                    'verified_count': 7,
                    'incorrect_count': 0,
                    'fallback_count': 8,
                })
            return rows
        return []

    db = Database()
    db.pool = FakePool(FakeConnection(handler))

    stats = await db.query_openedu_v2_stats(
        'test_current',
        ['q_fp', 'q_course'],
        questions=[
            {
                'questionKey': 'q_fp',
                'prompt': prompt_a,
                'answers': ['TCP', 'HTTP'],
                'questionFingerprint': 'fnv128_client_hash_aaa',
                'course': {'courseId': 'course-v1:urfu+ITS+fall_2026'},
            },
            {
                'questionKey': 'q_course',
                'prompt': prompt_b,
                'answers': ['Ом', 'Вольт'],
                'questionFingerprint': '',
                'course': {'courseId': 'course-v1:urfu+ITS+fall_2026'},
            },
        ],
    )

    assert stats['q_fp']['matchSource'] == 'fingerprint'
    assert stats['q_fp']['matchedQuestionKey'] == 'q_old_same_test'
    assert stats['q_fp']['verifiedAnswers'][0]['answerText'] == 'TCP'

    assert stats['q_course']['matchSource'] == 'course_fallback'
    assert stats['q_course']['matchedTestKey'] == 'test_other_in_course'
    assert stats['q_course']['verifiedAnswers'][0]['answerText'] == 'Ом'
