from __future__ import annotations

import json
import re
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from jinja2 import Environment, FileSystemLoader, StrictUndefined

from app.config import Settings
from app.database import (
    Database,
    database,
    extract_table_cell_labels,
    extract_table_label_units,
    infer_v2_question_type,
    normalize_prompt,
    sanitize_table_prompt,
    synthesize_v2_prompt,
)
from app.main import create_app
from app.runtime_rules import DEFAULT_OPENEDU_RUNTIME_RULES, get_default_runtime_rules, validate_runtime_rules
from app.security import ADMIN_COOKIE, create_admin_cookie_value, load_admin_session
from conftest import FakeConnection, FakePool

REPO_ROOT = Path(__file__).resolve().parents[2]
TEMPLATES_DIR = REPO_ROOT / 'python' / 'app' / 'templates'


def _assert_sql_placeholders_match(sql: str, args: tuple[Any, ...]) -> None:
    nums = [int(m) for m in re.findall(r'\$(\d+)', sql)]
    if not nums:
        assert len(args) == 0, f'SQL has no placeholders but got {len(args)} args'
        return
    max_idx = max(nums)
    assert set(nums) == set(range(1, max_idx + 1)), f'Non-contiguous placeholders {sorted(set(nums))} in SQL'
    assert max_idx == len(args), f'SQL expects {max_idx} args, got {len(args)}'


def _admin_cookies_and_csrf() -> tuple[dict[str, str], str]:
    cookie_val = create_admin_cookie_value()
    from starlette.requests import Request

    scope = {
        'type': 'http',
        'method': 'GET',
        'path': '/admin',
        'headers': [(b'cookie', f'{ADMIN_COOKIE}={cookie_val}'.encode('utf-8'))],
    }
    session = load_admin_session(Request(scope))
    assert session is not None
    return {ADMIN_COOKIE: cookie_val}, str(session['csrf'])


# ── 1. drag_table quarantine rescue & deterministic prompt synthesis ─────────


def test_drag_table_promptless_rescued_with_deterministic_prompt():
    db = Database()
    answers_order_a = [
        {'answerKey': 'm:c2:a2', 'answerText': 'Естественные силы природы / Примеры: закаливание', 'selected': True, 'correct': True, 'inputType': 'matching-table'},
        {'answerKey': 'm:c1:a1', 'answerText': 'Физические упражнения / Примеры: бег', 'selected': True, 'correct': True, 'inputType': 'matching-table'},
    ]
    answers_order_b = list(reversed(answers_order_a))

    q_a = {
        'questionKey': 'q2_be5b148b11111111',
        'prompt': '',
        'questionType': 'drag_table',
        'parseConfidence': 0.25,
        'verified': True,
        'isCorrect': True,
        'answers': answers_order_a,
    }
    q_b = {**q_a, 'answers': answers_order_b}

    assert db._v2_question_quarantine_reason(q_a, [a['answerText'] for a in answers_order_a]) == ''
    prompt_a, norm_a, rescued_a = synthesize_v2_prompt(q_a['questionKey'], 'drag_table', answers_order_a, is_correct=True)
    prompt_b, norm_b, rescued_b = synthesize_v2_prompt(q_b['questionKey'], 'drag_table', answers_order_b, is_correct=True)

    assert rescued_a is True and rescued_b is True
    assert prompt_a == prompt_b
    assert norm_a == norm_b
    assert prompt_a.startswith('Таблица соответствия: ')
    assert 'Естественные силы природы / Примеры' in prompt_a
    assert 'Физические упражнения / Примеры' in prompt_a
    assert len(norm_a) > 12


def test_empty_drag_table_without_answers_still_quarantined():
    db = Database()
    q_empty = {
        'questionKey': 'q2_empty_table',
        'prompt': '',
        'questionType': 'drag_table',
        'parseConfidence': 0.25,
        'isCorrect': False,
        'answers': [],
    }
    assert db._v2_question_quarantine_reason(q_empty, []) == 'empty_prompt'


def test_promptless_choice_rescued_without_polluting_prompt_norm():
    prompt, prompt_norm, rescued = synthesize_v2_prompt(
        'q2_1234567890abcdef',
        'single_choice',
        [{'answerKey': 'a1', 'answerText': 'Вариант А', 'selected': True, 'correct': True}],
        is_correct=True,
    )
    assert rescued is True
    assert 'q2_1234567890abc' in prompt
    assert prompt_norm == ''


def test_infer_v2_question_type_keeps_label_phantom_unknown_and_recovers_pairs():
    phantom_label = [{'answer_key': 'k1', 'answer_text': 'Введите пропущенные слова', 'input_type': 'label', 'selected': False, 'correct': False}]
    assert infer_v2_question_type('unknown', phantom_label) == 'unknown'

    real_table = [
        {'answer_key': 'k1', 'answer_text': 'Категория А: Значение 1', 'input_type': '', 'selected': True, 'correct': True},
        {'answer_key': 'k2', 'answer_text': 'Категория Б: Значение 2', 'input_type': '', 'selected': True, 'correct': True},
    ]
    assert infer_v2_question_type('unknown', real_table) == 'drag_table'


@pytest.mark.asyncio
async def test_upsert_v2_attempt_accepts_promptless_drag_table_and_checks_placeholders():
    def handler(op, sql, args):
        _assert_sql_placeholders_match(sql, args)
        if op == 'fetchval' and 'INSERT INTO openedu_v2_attempts' in sql:
            return 101
        if op == 'fetchrow' and 'FROM openedu_v2_participant_question_state' in sql:
            return None
        return None

    conn = FakeConnection(handler)
    db = Database()
    db.pool = FakePool(conn)

    payload = {
        'source': 'extension',
        'completed': True,
        'context': {
            'host': 'courses.openedu.ru',
            'path': '/xblock/physcult',
            'fullUrl': 'https://courses.openedu.ru/xblock/physcult',
            'title': 'Физическая культура',
            'testKey': 't_physcult',
            'participantKey': 'p_user1',
        },
        'client': {
            'platform': 'openedu',
            'extensionVersion': '3.2.0',
            'buildId': 'b320',
            'parserVersion': 'openedu-parser-v2.0.0',
            'clientId': 'cid1',
            'sessionId': 'sid1',
        },
        'questions': [
            {
                'questionKey': 'q2_be5b148b_table',
                'prompt': '',
                'questionType': 'drag_table',
                'parseConfidence': 0.25,
                'verified': True,
                'isCorrect': True,
                'course': {'courseId': 'course-v1:urfu+PhysCult+fall_2026'},
                'answers': [
                    {'answerKey': 'm:c1:a1', 'answerText': 'Физические упражнения / Примеры средств: бег', 'selected': True, 'correct': True, 'incorrect': False, 'inputType': 'matching-table'},
                    {'answerKey': 'm:c2:a2', 'answerText': 'Естественные силы природы / Примеры средств: закаливание', 'selected': True, 'correct': True, 'incorrect': False, 'inputType': 'matching-table'},
                ],
            }
        ],
    }

    res = await db.upsert_openedu_v2_attempt(payload, user_id=5)
    assert res == {'accepted': 1, 'quarantined': 0, 'duplicate': 0}

    q_inserts = [args for sql, args in conn.executed if 'INSERT INTO openedu_v2_questions' in sql]
    assert len(q_inserts) == 1
    assert q_inserts[0][7].startswith('Таблица соответствия: ')
    assert q_inserts[0][8] != ''  # prompt_norm computed for >=2 cell labels
    assert q_inserts[0][18] is True  # prompt_synthesized flag

    parse_report_inserts = [sql for sql, _ in conn.executed if 'INSERT INTO openedu_v2_parse_reports' in sql]
    assert parse_report_inserts == []


# ── 2 & 3. drag_table cleanup, cell-label fallback & 0-answer exact row fix ──


def test_sanitize_table_prompt_strips_matching_table_version_and_answer_bank():
    raw = (
        'Группы средств физической культуры Примеры средств физической культуры '
        'Физические упражнения Естественные силы природы Гигиенические факторы '
        'Варианты ответа: прыжки бег закаливание MatchingTable v.1.0.2'
    )
    cleaned = sanitize_table_prompt(raw)
    assert 'MatchingTable' not in cleaned
    assert 'v.1.0.2' not in cleaned
    assert 'Варианты ответа:' not in cleaned
    assert 'Физические упражнения' in cleaned
    assert sanitize_table_prompt('MatchingTable v.1.0.4') == ''


@pytest.mark.asyncio
async def test_drag_table_0_answer_exact_row_does_not_block_table_label_fallback():
    """Real PhysCult scenario: exact row q2_f6f956b2 has 0 answers, while q2_be5b148b has 12 verified answers."""
    def handler(op, sql, args):
        _assert_sql_placeholders_match(sql, args)
        # Exact query returns the 0-answer row q2_f6f956b2!
        if op == 'fetch' and 'SELECT question_key, completed_count, question_type FROM openedu_v2_questions' in sql:
            return [{'question_key': 'q2_f6f956b2', 'completed_count': 0, 'question_type': 'drag_table'}]
        if op == 'fetch' and 'FROM openedu_v2_answers' in sql and 'unnest' not in sql:
            return []  # 0 answers on exact row!
        if op == 'fetch' and 'FROM openedu_v2_participant_question_state' in sql and 'unnest' not in sql:
            return []
        # Fingerprint/prompt same-test and course lookups return empty (prompt mutated)
        if op == 'fetch' and 'q.question_fingerprint = ANY' in sql:
            return []
        # Same-test table fallback returns q2_be5b148b with its cell-labeled answers
        if op == 'fetch' and "q.question_type IN ('drag_table', 'matching_table')" in sql and 'WHERE q.test_key = $1' in sql:
            return [
                {
                    'test_key': 't_physcult',
                    'question_key': 'q2_be5b148b',
                    'question_type': 'drag_table',
                    'prompt': 'Задание 2',
                    'prompt_norm': 'задание 2',
                    'completed_count': 15,
                    'verified_sum': 12,
                    'fallback_sum': 12,
                    'answer_texts': [
                        'Физические упражнения / Примеры средств физической культуры: бег',
                        'Естественные силы природы / Примеры средств физической культуры: закаливание',
                        'Гигиенические факторы / Примеры средств физической культуры: режим сна',
                    ],
                    'updated_at': None,
                }
            ]
        if op == 'fetch' and 'JOIN unnest($1::text[], $2::text[])' in sql and 'openedu_v2_answers' in sql:
            return [
                {
                    'test_key': 't_physcult',
                    'question_key': 'q2_be5b148b',
                    'answer_key': 'm:c1:a1',
                    'answer_text': 'Физические упражнения / Примеры средств физической культуры: бег',
                    'verified_count': 12,
                    'incorrect_count': 0,
                    'fallback_count': 12,
                },
                {
                    'test_key': 't_physcult',
                    'question_key': 'q2_be5b148b',
                    'answer_key': 'm:c2:a2',
                    'answer_text': 'Естественные силы природы / Примеры средств физической культуры: закаливание',
                    'verified_count': 12,
                    'incorrect_count': 0,
                    'fallback_count': 12,
                },
            ]
        return []

    db = Database()
    db.pool = FakePool(FakeConnection(handler))

    stats = await db.query_openedu_v2_stats(
        't_physcult',
        ['q2_f6f956b2'],
        questions=[
            {
                'questionKey': 'q2_f6f956b2',
                'prompt': (
                    'Группы средств физической культуры Примеры средств физической культуры '
                    'Физические упражнения Естественные силы природы Гигиенические факторы '
                    'Варианты ответа: прыжки бег закаливание MatchingTable v.1.0.2'
                ),
                'answers': [],
                'questionType': 'drag_table',
                'course': {'courseId': 'course-v1:urfu+PhysCult+fall_2026'},
            }
        ],
    )

    entry = stats['q2_f6f956b2']
    assert entry['matchSource'] == 'fingerprint'
    assert entry['matchedQuestionKey'] == 'q2_be5b148b'
    assert entry['matchedBy'] == 'table_label_fallback'
    assert len(entry['verifiedAnswers']) == 2
    assert 'бег' in entry['verifiedAnswers'][0]['answerText']


@pytest.mark.asyncio
async def test_drag_table_single_table_same_test_and_strict_course_fallback():
    def handler(op, sql, args):
        _assert_sql_placeholders_match(sql, args)
        if op == 'fetch' and 'SELECT question_key, completed_count, question_type FROM openedu_v2_questions' in sql:
            return []
        if op == 'fetch' and 'q.question_fingerprint = ANY' in sql:
            return []
        # Same-test has 1 table for t_single, 0 tables for t_other
        if op == 'fetch' and "q.question_type IN ('drag_table', 'matching_table')" in sql and 'WHERE q.test_key = $1' in sql:
            if args[0] == 't_single':
                return [
                    {
                        'test_key': 't_single',
                        'question_key': 'q_only_table',
                        'question_type': 'drag_table',
                        'prompt': 'Таблица соответствия: A | B',
                        'prompt_norm': 'таблица соответствия a b',
                        'completed_count': 4,
                        'verified_sum': 4,
                        'fallback_sum': 4,
                        'answer_texts': ['Техника Помодоро: 25 минут работы', 'Матрица Эйзенхауэра: срочно и важно'],
                        'updated_at': None,
                    }
                ]
            return []
        # Course-level table fallback for t_other
        if op == 'fetch' and "q.question_type IN ('drag_table', 'matching_table')" in sql and 'WHERE q.course_id = ANY' in sql:
            return [
                {
                    'course_id': 'course-v1:urfu+SoftSkills+fall_2026',
                    'test_key': 't_prev_soft',
                    'question_key': 'q_soft_prev',
                    'question_type': 'drag_table',
                    'prompt': 'Соотнесите техники тайм-менеджмента',
                    'prompt_norm': 'соотнесите техники таймменеджмента',
                    'completed_count': 9,
                    'verified_sum': 9,
                    'fallback_sum': 9,
                    'answer_texts': [
                        'Техника Помодоро: 25 минут работы',
                        'Матрица Эйзенхауэра: срочно и важно',
                        'Метод GTD: разбор входящих задач',
                    ],
                    'updated_at': None,
                }
            ]
        if op == 'fetch' and 'JOIN unnest($1::text[], $2::text[])' in sql and 'openedu_v2_answers' in sql:
            pairs = set(zip(args[0], args[1]))
            out = []
            if ('t_single', 'q_only_table') in pairs:
                out.append({
                    'test_key': 't_single',
                    'question_key': 'q_only_table',
                    'answer_key': 'a1',
                    'answer_text': 'Техника Помодоро: 25 минут работы',
                    'verified_count': 4,
                    'incorrect_count': 0,
                    'fallback_count': 4,
                })
            if ('t_prev_soft', 'q_soft_prev') in pairs:
                out.append({
                    'test_key': 't_prev_soft',
                    'question_key': 'q_soft_prev',
                    'answer_key': 'a1',
                    'answer_text': 'Техника Помодоро: 25 минут работы',
                    'verified_count': 9,
                    'incorrect_count': 0,
                    'fallback_count': 9,
                })
            return out
        return []

    db = Database()
    db.pool = FakePool(FakeConnection(handler))

    # Case 1: empty prompt, 1 table in same test -> matches via single-table same-test fallback
    stats1 = await db.query_openedu_v2_stats(
        't_single',
        ['q_promptless'],
        questions=[{
            'questionKey': 'q_promptless',
            'prompt': '',
            'answers': [],
            'questionType': 'drag_table',
            'course': {'courseId': 'course-v1:urfu+SoftSkills+fall_2026'},
        }],
    )
    assert stats1['q_promptless']['matchSource'] == 'fingerprint'
    assert stats1['q_promptless']['matchedQuestionKey'] == 'q_only_table'

    # Case 2: cross-test course fallback with 3/3 matching cell labels (100% >= 70%)
    stats2 = await db.query_openedu_v2_stats(
        't_other',
        ['q_new_soft'],
        questions=[{
            'questionKey': 'q_new_soft',
            'prompt': 'Техника Помодоро, Матрица Эйзенхауэра, Метод GTD',
            'answers': [],
            'questionType': 'drag_table',
            'course': {'courseId': 'course-v1:urfu+SoftSkills+fall_2026'},
        }],
    )
    assert stats2['q_new_soft']['matchSource'] == 'course_fallback'
    assert stats2['q_new_soft']['matchedTestKey'] == 't_prev_soft'

    # Case 3: cross-test course fallback with only 2/3 labels (< 3 minimum) -> NO false match
    stats3 = await db.query_openedu_v2_stats(
        't_other',
        ['q_partial_soft'],
        questions=[{
            'questionKey': 'q_partial_soft',
            'prompt': 'Техника Помодоро и Матрица Эйзенхауэра',
            'answers': [],
            'questionType': 'drag_table',
            'course': {'courseId': 'course-v1:urfu+SoftSkills+fall_2026'},
        }],
    )
    assert stats3['q_partial_soft']['verifiedAnswers'] == []
    assert 'matchSource' not in stats3['q_partial_soft']


# ── 4. multiple_choice contradictions fix (write & read) ─────────────────────


@pytest.mark.asyncio
async def test_multiple_choice_incorrect_submission_does_not_increment_incorrect_count():
    def handler(op, sql, args):
        _assert_sql_placeholders_match(sql, args)
        if op == 'fetchval' and 'INSERT INTO openedu_v2_attempts' in sql:
            return 202
        if op == 'fetchrow' and 'FROM openedu_v2_participant_question_state' in sql:
            return None
        return None

    conn = FakeConnection(handler)
    db = Database()
    db.pool = FakePool(conn)

    payload = {
        'source': 'extension',
        'completed': False,
        'context': {
            'host': 'courses.openedu.ru',
            'path': '/xblock/its',
            'fullUrl': 'https://courses.openedu.ru/xblock/its',
            'title': 'ITS',
            'testKey': 't_its',
            'participantKey': 'p_student',
        },
        'client': {
            'platform': 'openedu',
            'extensionVersion': '3.2.0',
            'buildId': 'b320',
            'parserVersion': 'openedu-parser-v2.0.0',
            'clientId': 'c1',
            'sessionId': 's1',
        },
        'questions': [
            {
                'questionKey': 'q2_ba16d0f9',
                'prompt': 'Классификация может использоваться для:',
                'questionType': 'multiple_choice',
                'parseConfidence': 0.9,
                'isCorrect': False,
                'course': {'courseId': 'course-v1:urfu+ITS+fall_2026'},
                'answers': [
                    {'answerKey': 'a1', 'answerText': 'предсказания месторождений полезных ископаемых', 'selected': True, 'correct': False, 'incorrect': True, 'inputType': 'checkbox'},
                    {'answerKey': 'a2', 'answerText': 'оценивания кредитоспособности заемщиков', 'selected': True, 'correct': False, 'incorrect': True, 'inputType': 'checkbox'},
                ],
            },
            {
                'questionKey': 'q2_single_wrong',
                'prompt': 'Выберите один правильный ответ о протоколе HTTP:',
                'questionType': 'single_choice',
                'parseConfidence': 0.9,
                'isCorrect': False,
                'course': {'courseId': 'course-v1:urfu+ITS+fall_2026'},
                'answers': [
                    {'answerKey': 's1', 'answerText': 'Транспортный уровень', 'selected': True, 'correct': False, 'incorrect': True, 'inputType': 'radio'},
                ],
            },
        ],
    }

    res = await db.upsert_openedu_v2_attempt(payload, user_id=9)
    assert res == {'accepted': 2, 'quarantined': 0, 'duplicate': 0}

    answer_inserts = {
        (args[1], args[2]): (args[9], args[10], args[11])  # verified, incorrect, fallback
        for sql, args in conn.executed
        if 'INSERT INTO openedu_v2_answers' in sql
    }
    # multiple_choice: incorrect_inc MUST be 0, fallback_inc=1
    assert answer_inserts[('q2_ba16d0f9', 'a1')] == (0, 0, 1)
    assert answer_inserts[('q2_ba16d0f9', 'a2')] == (0, 0, 1)
    # single_choice: incorrect_inc MUST still be 1
    assert answer_inserts[('q2_single_wrong', 's1')] == (0, 1, 1)


@pytest.mark.asyncio
async def test_query_stats_hides_verified_mc_variants_from_incorrect_even_when_incorrect_gt_verified():
    """Exact prod case ITS q2_ba16d0f9: verified=22, incorrect=31 must NOT appear in incorrectAnswers!"""
    def handler(op, sql, args):
        if op == 'fetch' and 'FROM openedu_v2_questions' in sql:
            return [
                {'question_key': 'q2_ba16d0f9', 'completed_count': 22, 'question_type': 'multiple_choice'},
                {'question_key': 'q2_sc_consensus', 'completed_count': 10, 'question_type': 'single_choice'},
            ]
        if op == 'fetch' and 'FROM openedu_v2_answers' in sql:
            return [
                # multiple_choice poisoned correct answers (verified=22, incorrect=31)
                {'question_key': 'q2_ba16d0f9', 'answer_key': 'a1', 'answer_text': 'предсказания месторождений полезных ископаемых', 'verified_count': 22, 'incorrect_count': 31, 'fallback_count': 42},
                {'question_key': 'q2_ba16d0f9', 'answer_key': 'a2', 'answer_text': 'оценивания кредитоспособности заемщиков', 'verified_count': 22, 'incorrect_count': 30, 'fallback_count': 41},
                # multiple_choice genuinely wrong option (verified=0, incorrect=15)
                {'question_key': 'q2_ba16d0f9', 'answer_key': 'a_wrong', 'answer_text': 'неверный вариант', 'verified_count': 0, 'incorrect_count': 15, 'fallback_count': 15},
                # single_choice strong verified consensus (v=10 > i=2 -> suppress incorrect)
                {'question_key': 'q2_sc_consensus', 'answer_key': 'sc1', 'answer_text': 'Верный', 'verified_count': 10, 'incorrect_count': 2, 'fallback_count': 12},
                # single_choice real contradiction (v=1, i=3 -> keep in incorrect too)
                {'question_key': 'q2_sc_consensus', 'answer_key': 'sc2', 'answer_text': 'Спорный', 'verified_count': 1, 'incorrect_count': 3, 'fallback_count': 4},
            ]
        return []

    db = Database()
    db.pool = FakePool(FakeConnection(handler))
    stats = await db.query_openedu_v2_stats('t_its', ['q2_ba16d0f9', 'q2_sc_consensus'])

    mc = stats['q2_ba16d0f9']
    assert {a['answerKey'] for a in mc['verifiedAnswers']} == {'a1', 'a2'}
    assert {a['answerKey'] for a in mc['incorrectAnswers']} == {'a_wrong'}

    sc = stats['q2_sc_consensus']
    assert {a['answerKey'] for a in sc['verifiedAnswers']} == {'sc1', 'sc2'}
    assert {a['answerKey'] for a in sc['incorrectAnswers']} == {'sc2'}


# ── 5 & 6. Admin quarantine recovery & MC cleanup (idempotency + CSRF) ──────


@pytest.mark.asyncio
async def test_recover_v2_quarantine_dedupes_and_is_idempotent():
    drag_payload = {
        'question': {
            'questionKey': 'q2_table_rec',
            'prompt': '',
            'questionType': 'drag_table',
            'parseConfidence': 0.25,
            'verified': True,
            'isCorrect': True,
            'course': {'courseId': 'course-v1:urfu+PhysCult+fall_2026'},
            'answers': [
                {'answerKey': 'm:c1:a1', 'answerText': 'Физические упражнения: бег', 'selected': True, 'correct': True, 'incorrect': False, 'inputType': 'matching-table'},
                {'answerKey': 'm:c2:a2', 'answerText': 'Гигиенические факторы: сон', 'selected': True, 'correct': True, 'incorrect': False, 'inputType': 'matching-table'},
            ],
        },
        'client': {'clientId': 'client_dup_1', 'extensionVersion': '3.2.0', 'buildId': 'b1', 'parserVersion': 'openedu-parser-v2.0.0'},
    }
    phantom_payload = {
        'question': {
            'questionKey': 'q2_phantom',
            'prompt': 'Введите пропущенные слова',
            'questionType': 'unknown',
            'parseConfidence': 0.25,
            'isCorrect': False,
            'answers': [{'answerKey': 'lbl1', 'answerText': 'Введите пропущенные слова', 'selected': False, 'correct': False, 'inputType': 'label'}],
        },
        'client': {'clientId': 'client_dup_1'},
    }
    recovered_ids: set[int] = set()
    state_store: dict[tuple[str, str, str], dict[str, Any]] = {}
    answer_counts: dict[tuple[str, str, str], list[int]] = {}

    reports = [
        # Two identical duplicate reports in the same second!
        {'id': 1, 'test_key': 't1', 'question_key': 'q2_table_rec', 'course_id': 'course-v1:urfu+PhysCult+fall_2026', 'vertical_id': 'v1', 'reason': 'empty_prompt', 'prompt_preview': '', 'question_type': 'drag_table', 'parser_version': 'openedu-parser-v2.0.0', 'parser_source': 'live_dom', 'parse_confidence': 0.25, 'payload': drag_payload, 'created_at': None},
        {'id': 2, 'test_key': 't1', 'question_key': 'q2_table_rec', 'course_id': 'course-v1:urfu+PhysCult+fall_2026', 'vertical_id': 'v1', 'reason': 'empty_prompt', 'prompt_preview': '', 'question_type': 'drag_table', 'parser_version': 'openedu-parser-v2.0.0', 'parser_source': 'live_dom', 'parse_confidence': 0.25, 'payload': drag_payload, 'created_at': None},
        # Unrecoverable phantom unknown report
        {'id': 3, 'test_key': 't1', 'question_key': 'q2_phantom', 'course_id': 'course-v1:urfu+PhysCult+fall_2026', 'vertical_id': 'v1', 'reason': 'unknown_question_type', 'prompt_preview': 'Введите пропущенные слова', 'question_type': 'unknown', 'parser_version': 'openedu-parser-v2.0.0', 'parser_source': 'live_dom', 'parse_confidence': 0.25, 'payload': phantom_payload, 'created_at': None},
    ]

    def handler(op, sql, args):
        _assert_sql_placeholders_match(sql, args)
        if op == 'fetch' and 'FROM openedu_v2_parse_reports' in sql:
            return [r for r in reports if r['id'] not in recovered_ids]
        if op == 'fetchrow' and 'FROM openedu_v2_participant_question_state' in sql:
            return state_store.get((args[0], args[1], args[2]))
        if op == 'execute' and 'INSERT INTO openedu_v2_answers' in sql:
            key = (args[0], args[1], args[2])
            cur = answer_counts.setdefault(key, [0, 0, 0])
            cur[0] += args[9]
            cur[1] += args[10]
            cur[2] += args[11]
        if op == 'execute' and 'INSERT INTO openedu_v2_participant_question_state' in sql:
            state_store[(args[0], args[1], args[2])] = {
                'selected_answer_keys': list(args[4]),
                'verified_answer_keys': list(args[5]),
                'incorrect_answer_keys': list(args[6]),
                'is_correct': bool(args[7]),
            }
        if op == 'execute' and 'UPDATE openedu_v2_parse_reports' in sql:
            new_ids = [int(i) for i in args[0] if int(i) not in recovered_ids]
            recovered_ids.update(new_ids)
            return f'UPDATE {len(new_ids)}'
        return None

    db = Database()
    db.pool = FakePool(FakeConnection(handler))

    # 1. Dry-run does not mutate DB
    dry = await db.recover_v2_quarantine(dry_run=True)
    assert dry['dry_run'] is True
    assert dry['scanned'] == 3
    assert dry['recoverable_reports'] == 2
    assert dry['unique_recoverable_attempts'] == 1
    assert dry['duplicates_collapsed'] == 1
    assert dry['unique_questions'] == 1
    assert dry['recovered_answers'] == 2
    assert dry['verified_answers'] == 2
    assert dry['skipped'] == 1
    assert len(dry['samples']) == 1
    assert recovered_ids == set()
    assert answer_counts == {}

    # 2. Real run recovers once and marks both duplicate report IDs (1 & 2)
    real = await db.recover_v2_quarantine(dry_run=False)
    assert real['dry_run'] is False
    assert real['applied_questions'] == 1
    assert real['applied_answers'] == 2
    assert real['marked_reports'] == 2
    assert recovered_ids == {1, 2}
    # Duplicates did NOT inflate verified_count!
    assert answer_counts[('t1', 'q2_table_rec', 'm:c1:a1')] == [1, 0, 1]
    assert answer_counts[('t1', 'q2_table_rec', 'm:c2:a2')] == [1, 0, 1]

    # 3. Re-running is 100% idempotent
    second = await db.recover_v2_quarantine(dry_run=False)
    assert second['scanned'] == 1  # only unrecoverable #3 remains
    assert second['recoverable_reports'] == 0
    assert second['applied_answers'] == 0
    assert answer_counts[('t1', 'q2_table_rec', 'm:c1:a1')] == [1, 0, 1]


@pytest.mark.asyncio
async def test_cleanup_v2_mc_contradictions_dry_run_and_apply():
    updated_calls = []

    def handler(op, sql, args):
        _assert_sql_placeholders_match(sql, args)
        if op == 'fetch' and 'GROUP BY q.question_type' in sql:
            return [{'question_type': 'multiple_choice', 'answer_rows': 2656, 'question_count': 1461}]
        if op == 'fetch' and 'LIMIT 5' in sql:
            return [{
                'test_key': '2092785855',
                'question_key': 'q2_ba16d0f9',
                'course_id': 'course-v1:urfu+ITS+fall_2026',
                'question_type': 'multiple_choice',
                'prompt_preview': 'Классификация может использоваться для:',
                'answer_text': 'предсказания месторождений полезных ископаемых',
                'verified_count': 22,
                'incorrect_count': 31,
            }]
        if op == 'execute' and 'UPDATE openedu_v2_answers a' in sql:
            updated_calls.append(args[0])
            return 'UPDATE 2656'
        return None

    db = Database()
    db.pool = FakePool(FakeConnection(handler))

    dry = await db.cleanup_v2_mc_contradictions(dry_run=True)
    assert dry['candidate_answers'] == 2656
    assert dry['candidate_questions'] == 1461
    assert dry['updated_answers'] == 0
    assert updated_calls == []

    real = await db.cleanup_v2_mc_contradictions(dry_run=False)
    assert real['dry_run'] is False
    assert real['updated_answers'] == 2656
    assert len(updated_calls) == 1
    assert 'multiple_choice' in updated_calls[0]


def test_admin_recovery_and_cleanup_routes_enforce_auth_and_csrf(monkeypatch):
    cookies, csrf = _admin_cookies_and_csrf()
    rec_calls = []
    mc_calls = []

    async def fake_recover(**kwargs):
        rec_calls.append(kwargs)
        return {
            'ok': True, 'dry_run': kwargs['dry_run'], 'limit': kwargs['limit'],
            'after_id': kwargs.get('after_id', 0), 'next_cursor': 500 if kwargs.get('after_id', 0) == 0 else None,
            'has_more': kwargs.get('after_id', 0) == 0,
            'scanned': 10, 'recoverable_reports': 8, 'unique_recoverable_attempts': 4,
            'duplicates_collapsed': 4, 'legacy_anonymous_actor_rows': 0,
            'unique_questions': 3, 'recovered_answers': 12,
            'verified_answers': 10, 'applied_questions': 0 if kwargs['dry_run'] else 3,
            'applied_answers': 0 if kwargs['dry_run'] else 12, 'marked_reports': 0 if kwargs['dry_run'] else 8,
            'by_question_type': {'drag_table': 4}, 'by_original_reason': {'empty_prompt': 8},
            'skipped': 2, 'skipped_by_reason': {'no_selected_answers': 2}, 'samples': [],
        }

    async def fake_cleanup(**kwargs):
        mc_calls.append(kwargs)
        return {
            'ok': True, 'dry_run': kwargs['dry_run'], 'target_types': ['multiple_choice'],
            'candidate_answers': 2656, 'candidate_questions': 1461,
            'updated_answers': 0 if kwargs['dry_run'] else 2656,
            'by_question_type': {'multiple_choice': {'answer_rows': 2656, 'question_count': 1461}},
            'samples': [],
        }

    monkeypatch.setattr(database, 'recover_v2_quarantine', fake_recover)
    monkeypatch.setattr(database, 'cleanup_v2_mc_contradictions', fake_cleanup)

    anon = TestClient(create_app(app_env='development'))
    assert anon.post('/admin/v2/quarantine/recover', data={'csrf_token': 'x'}, headers={'Accept': 'application/json'}).status_code == 401
    assert anon.post('/admin/v2/contradictions/cleanup-mc', data={'csrf_token': 'x'}, headers={'Accept': 'application/json'}).status_code == 401

    auth = TestClient(create_app(app_env='development'), cookies=cookies)
    # Bad CSRF -> 403
    assert auth.post('/admin/v2/quarantine/recover', data={'dry_run': 'true', 'csrf_token': 'bad'}, headers={'Accept': 'application/json'}).status_code == 403
    assert auth.post('/admin/v2/contradictions/cleanup-mc', data={'dry_run': 'true', 'csrf_token': 'bad'}, headers={'Accept': 'application/json'}).status_code == 403

    # Valid CSRF + JSON Accept (form) -> JSON response with after_id
    r1 = auth.post(
        '/api/admin/v2/quarantine/recover',
        data={'dry_run': 'true', 'limit': '500', 'after_id': '120', 'reasons': 'empty_prompt,low_confidence', 'question_types': 'drag_table', 'csrf_token': csrf},
        headers={'Accept': 'application/json'},
    )
    assert r1.status_code == 200
    assert r1.json()['recoverable_reports'] == 8
    assert rec_calls[-1] == {'dry_run': True, 'limit': 500, 'after_id': 120, 'reasons': ['empty_prompt', 'low_confidence'], 'question_types': ['drag_table']}

    # Valid CSRF + JSON body -> JSON response with after_id
    r1_json = auth.post(
        '/api/admin/v2/quarantine/recover',
        json={'dry_run': False, 'limit': 250, 'after_id': 500, 'reasons': ['empty_prompt'], 'csrf_token': csrf},
    )
    assert r1_json.status_code == 200
    assert rec_calls[-1] == {'dry_run': False, 'limit': 250, 'after_id': 500, 'reasons': ['empty_prompt'], 'question_types': None}

    r2 = auth.post(
        '/admin/v2/quarantine/recover',
        data={'dry_run': 'false', 'csrf_token': csrf},
        follow_redirects=False,
    )
    assert r2.status_code == 303
    assert '/admin/logs?' in r2.headers['location']
    assert 'recover_after_id=500' in r2.headers['location']
    assert 'recover_next_cursor=500' in r2.headers['location']
    assert rec_calls[-1]['dry_run'] is False

    r3 = auth.post(
        '/api/admin/v2/contradictions/cleanup-mc',
        data={'dry_run': 'false', 'include_tables': 'true', 'csrf_token': csrf},
        headers={'Accept': 'application/json'},
    )
    assert r3.status_code == 200
    assert r3.json()['updated_answers'] == 2656
    assert mc_calls[-1] == {'dry_run': False, 'include_tables': True}


# ── 7. StrictUndefined rendering for admin_logs.html with JSON payload ───────


def test_admin_logs_template_renders_payload_details_under_strict_undefined():
    env = Environment(loader=FileSystemLoader(str(TEMPLATES_DIR)), autoescape=True, undefined=StrictUndefined)
    tmpl = env.get_template('admin_logs.html')
    now = datetime.now(timezone.utc)
    rendered = tmpl.render(
        active_page='logs',
        csrf_token='csrf-test',
        app_env='development',
        op_notice='Dry-run: ok',
        page=1,
        page_size=50,
        data={
            'tab': 'all',
            'kind': '',
            'status_filter': '',
            'reason': '',
            'client_logs': [],
            'client_logs_total': 0,
            'parse_reports': [
                {
                    'id': 77,
                    'test_key': 't_physcult',
                    'question_key': 'q2_be5b',
                    'course_id': 'course-v1:urfu+PhysCult+fall_2026',
                    'vertical_id': 'v1',
                    'reason': 'empty_prompt',
                    'prompt_preview': '',
                    'question_type': 'drag_table',
                    'parser_version': 'openedu-parser-v2.0.0',
                    'parser_source': 'live_dom',
                    'parse_confidence': 0.25,
                    'answers_count': 4,
                    'payload_pretty': json.dumps({'question': {'questionType': 'drag_table'}}, indent=2),
                    'recovered_at': now,
                    'created_at': now,
                }
            ],
            'parse_reports_total': 1,
            'available_kinds': [],
            'available_reasons': ['empty_prompt'],
        },
    )
    assert '<details' in rendered
    assert '<pre' in rendered
    assert 'q2_be5b' in rendered
    assert 'recovered' in rendered
    assert 'Dry-run: ok' in rendered

    # Also verify rendering with next_cursor set (button for next batch) under StrictUndefined
    rendered_cursor = tmpl.render(
        active_page='logs',
        csrf_token='csrf-test',
        app_env='development',
        op_notice='Batch done',
        next_cursor=5000,
        page=1,
        page_size=50,
        data={
            'tab': 'parse_reports',
            'kind': '',
            'status_filter': '',
            'reason': '',
            'client_logs': [],
            'client_logs_total': 0,
            'parse_reports': [],
            'parse_reports_total': 0,
            'available_kinds': [],
            'available_reasons': [],
        },
    )
    assert 'after_id=5000' in rendered_cursor
    assert 'name="after_id"' in rendered_cursor


# ── 8. No raw B-tree indexes on unbounded TEXT columns in _init_schema ───────


@pytest.mark.asyncio
async def test_init_schema_has_no_raw_btree_index_on_unbounded_text_columns():
    conn = FakeConnection()
    db = Database()
    db.pool = FakePool(conn)
    await db._init_schema()

    all_ddl = '\n'.join(sql for sql, _ in conn.executed)
    # Every new/existing V2 index on prompt_norm MUST use md5(prompt_norm), never raw prompt_norm!
    v2_index_lines = [
        line.strip()
        for line in all_ddl.splitlines()
        if 'CREATE' in line.upper() and 'INDEX' in line.upper() and 'openedu_v2_' in line
    ]
    assert v2_index_lines
    for line in v2_index_lines:
        assert not re.search(r'\(\s*[^)]*\b(prompt|sanitized_dom|answer_text)\b', line), f'Unsafe unbounded TEXT index: {line}'
        if 'prompt_norm' in line:
            assert 'md5(prompt_norm)' in line, f'Raw prompt_norm index without md5(): {line}'
    assert any('idx_openedu_v2_questions_test_type' in line for line in v2_index_lines)
    assert any('idx_openedu_v2_questions_course_type' in line for line in v2_index_lines)
    assert any('idx_openedu_v2_parse_reports_unrecovered' in line for line in v2_index_lines)


# ── 9. Contract test: DEFAULT_OPENEDU_RUNTIME_RULES vs real js/openedu_content.js ──


def test_default_runtime_rules_contract_with_real_openedu_content_js():
    """Executes the real isGenericQuestionInstructionText from js/openedu_content.js against server rules."""
    rules = validate_runtime_rules(get_default_runtime_rules())
    script = r'''
const fs = require('fs');
const vm = require('vm');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<body></body>', { runScripts: 'outside-only', url: 'https://courses.openedu.ru/test' });
const w = dom.window;
w.eval(fs.readFileSync('js/openedu_rules_client.js', 'utf8'));
w.eval(fs.readFileSync('js/openedu_shared.js', 'utf8'));
const rules = JSON.parse(fs.readFileSync(0, 'utf8'));
const validated = w.ParamExtOpeneduRules.validate(rules);
w.ParamExtOpeneduRules.get = () => validated;

// Extract real isGenericQuestionInstructionText directly from js/openedu_content.js!
const contentSrc = fs.readFileSync('js/openedu_content.js', 'utf8');
const fnStart = contentSrc.indexOf('function isGenericQuestionInstructionText(');
if (fnStart < 0) throw new Error('isGenericQuestionInstructionText not found in js/openedu_content.js');
let depth = 0, fnEnd = -1;
for (let i = contentSrc.indexOf('{', fnStart); i < contentSrc.length; i++) {
  if (contentSrc[i] === '{') depth++;
  else if (contentSrc[i] === '}') { depth--; if (depth === 0) { fnEnd = i + 1; break; } }
}
const fnCode = contentSrc.slice(fnStart, fnEnd);
const ctx = vm.createContext({
  window: w,
  normalizeText: (v) => w.ParamExtOpeneduShared.normalizeText(v),
});
vm.runInContext(fnCode, ctx);
const isGeneric = ctx.isGenericQuestionInstructionText;

const out = {
  patternCountIn: rules.genericInstructionPatterns.length,
  patternCountValidated: validated.genericInstructionPatterns.length,
  // Real questions MUST NOT be rejected as generic instructions:
  realMatchTable: isGeneric('Сопоставьте группы средств физической культуры'),
  realSoftSkills: isGeneric('Соотнесите названия техник тайм-менеджмента с их сутью'),
  realSetCorrespondence: isGeneric('Установите соответствие между названиями техник тайм-менеджмента и их сутью'),
  realSingleChoice: isGeneric('Выберите один правильный ответ: какой протокол используется на транспортном уровне?'),
  // Standalone boilerplate labels MUST be rejected:
  boilerChooseOneAnswer: isGeneric('Выберите один правильный ответ.'),
  boilerChooseMultiAnswers: isGeneric('Выберите несколько правильных ответов'),
  boilerEnterMissingColon: isGeneric('Введите пропущенные слова:'),
  boilerInsertMissing: isGeneric('Вставьте пропущенные слова'),
  boilerMatchElements: isGeneric('Соотнесите элементы.'),
  boilerTaskNumber: isGeneric('Задание 1'),
  // MatchingTable version noise MUST be stripped from prompts:
  cleanedMatchingPrompt: w.ParamExtOpeneduShared.sanitizeQuestionPrompt('Сопоставьте группы средств MatchingTable v.1.0.2', []),
};
console.log(JSON.stringify(out));
dom.window.close();
'''
    proc = subprocess.run(
        ['node', '-e', script],
        input=json.dumps(rules),
        text=True,
        capture_output=True,
        check=True,
        cwd=REPO_ROOT,
    )
    res = json.loads(proc.stdout)
    assert res['patternCountValidated'] == res['patternCountIn']
    assert res['realMatchTable'] is False
    assert res['realSoftSkills'] is False
    assert res['realSetCorrespondence'] is False
    assert res['realSingleChoice'] is False
    assert res['boilerChooseOneAnswer'] is True
    assert res['boilerChooseMultiAnswers'] is True
    assert res['boilerEnterMissingColon'] is True
    assert res['boilerInsertMissing'] is True
    assert res['boilerMatchElements'] is True
    assert res['boilerTaskNumber'] is True
    assert 'MatchingTable' not in res['cleanedMatchingPrompt']
    assert 'Сопоставьте группы средств' in res['cleanedMatchingPrompt']


# ── 10. V2_RATE_LIMIT_PER_MINUTE default = 240 ───────────────────────────────


def test_v2_rate_limit_default_raised_to_240(monkeypatch):
    monkeypatch.delenv('V2_RATE_LIMIT_PER_MINUTE', raising=False)
    fresh = Settings(_env_file=None)
    assert fresh.v2_rate_limit_per_minute == 240
    assert 'V2_RATE_LIMIT_PER_MINUTE:-240' in (REPO_ROOT / 'docker-compose.yml').read_text(encoding='utf-8')
    assert 'V2_RATE_LIMIT_PER_MINUTE=240' in (REPO_ROOT / 'env.example').read_text(encoding='utf-8')


# ── 11. Codex P1 Regression: Recovery keyset cursor advances past skipped prefix ──


@pytest.mark.asyncio
async def test_recover_v2_quarantine_keyset_cursor_advances_past_unrecoverable_prefix():
    """5 unrecoverable prefix rows + 2 valid tail rows with limit=3 MUST recover tail via after_id cursor."""
    empty_payload = {
        'question': {
            'questionKey': 'q2_empty',
            'prompt': '',
            'questionType': 'drag_table',
            'parseConfidence': 0.25,
            'isCorrect': False,
            'answers': [],
        },
        'client': {'clientId': 'cid_empty'},
    }
    valid_payload_1 = {
        'question': {
            'questionKey': 'q2_tail_1',
            'prompt': '',
            'questionType': 'drag_table',
            'parseConfidence': 0.25,
            'verified': True,
            'isCorrect': True,
            'course': {'courseId': 'course-v1:urfu+PhysCult+fall_2026'},
            'answers': [
                {'answerKey': 'm:c1:a1', 'answerText': 'Строка 1: Значение 1', 'selected': True, 'correct': True, 'inputType': 'matching-table'},
                {'answerKey': 'm:c2:a2', 'answerText': 'Строка 2: Значение 2', 'selected': True, 'correct': True, 'inputType': 'matching-table'},
            ],
        },
        'client': {'clientId': 'cid_tail_1'},
    }
    valid_payload_2 = {
        'question': {
            'questionKey': 'q2_tail_2',
            'prompt': '',
            'questionType': 'drag_table',
            'parseConfidence': 0.25,
            'verified': True,
            'isCorrect': True,
            'course': {'courseId': 'course-v1:urfu+PhysCult+fall_2026'},
            'answers': [
                {'answerKey': 'm:c3:a3', 'answerText': 'Строка 3: Значение 3', 'selected': True, 'correct': True, 'inputType': 'matching-table'},
                {'answerKey': 'm:c4:a4', 'answerText': 'Строка 4: Значение 4', 'selected': True, 'correct': True, 'inputType': 'matching-table'},
            ],
        },
        'client': {'clientId': 'cid_tail_2'},
    }

    all_rows = [
        {'id': idx, 'test_key': 't1', 'question_key': f'q2_skip_{idx}', 'course_id': 'c1', 'vertical_id': 'v1', 'reason': 'empty_prompt', 'prompt_preview': '', 'question_type': 'drag_table', 'parser_version': 'v2', 'parser_source': 'live_dom', 'parse_confidence': 0.25, 'payload': empty_payload, 'created_at': None}
        for idx in range(1, 6)
    ] + [
        {'id': 6, 'test_key': 't1', 'question_key': 'q2_tail_1', 'course_id': 'c1', 'vertical_id': 'v1', 'reason': 'empty_prompt', 'prompt_preview': '', 'question_type': 'drag_table', 'parser_version': 'v2', 'parser_source': 'live_dom', 'parse_confidence': 0.25, 'payload': valid_payload_1, 'created_at': None},
        {'id': 7, 'test_key': 't1', 'question_key': 'q2_tail_2', 'course_id': 'c1', 'vertical_id': 'v1', 'reason': 'empty_prompt', 'prompt_preview': '', 'question_type': 'drag_table', 'parser_version': 'v2', 'parser_source': 'live_dom', 'parse_confidence': 0.25, 'payload': valid_payload_2, 'created_at': None},
    ]
    recovered_ids: set[int] = set()

    def handler(op, sql, args):
        _assert_sql_placeholders_match(sql, args)
        if op == 'fetch' and 'FROM openedu_v2_parse_reports' in sql:
            after_id_arg = int(args[0])
            limit_arg = int(args[3])
            eligible = [r for r in all_rows if r['id'] not in recovered_ids and r['id'] > after_id_arg]
            return eligible[:limit_arg]
        if op == 'fetchrow' and 'FROM openedu_v2_participant_question_state' in sql:
            return None
        if op == 'execute' and 'UPDATE openedu_v2_parse_reports' in sql:
            new_ids = [int(i) for i in args[0] if int(i) not in recovered_ids]
            recovered_ids.update(new_ids)
            return f'UPDATE {len(new_ids)}'
        return None

    db = Database()
    db.pool = FakePool(FakeConnection(handler))

    # Batch 1: hits first 3 unrecoverable rows -> returns next_cursor=3, has_more=True
    b1 = await db.recover_v2_quarantine(dry_run=False, limit=3, after_id=0)
    assert b1['scanned'] == 3
    assert b1['recoverable_reports'] == 0
    assert b1['has_more'] is True
    assert b1['next_cursor'] == 3

    # Batch 2: starts after_id=3 -> skips #4,#5 and recovers #6, returns next_cursor=6, has_more=True
    b2 = await db.recover_v2_quarantine(dry_run=False, limit=3, after_id=b1['next_cursor'])
    assert b2['scanned'] == 3
    assert b2['recoverable_reports'] == 1
    assert b2['applied_questions'] == 1
    assert b2['has_more'] is True
    assert b2['next_cursor'] == 6
    assert recovered_ids == {6}

    # Batch 3: starts after_id=6 -> recovers #7, reaches end (has_more=False, next_cursor=None)
    b3 = await db.recover_v2_quarantine(dry_run=False, limit=3, after_id=b2['next_cursor'])
    assert b3['scanned'] == 1
    assert b3['recoverable_reports'] == 1
    assert b3['applied_questions'] == 1
    assert b3['has_more'] is False
    assert b3['next_cursor'] is None
    assert recovered_ids == {6, 7}


# ── 12. Codex P1 Regression: Strict ambiguity & mapping checks in Stage A & B ──


def test_table_fallback_rejects_ambiguous_conflicting_mappings_in_stage_a_and_b():
    cand_popular = {
        'course_id': 'course-v1:urfu+PhysCult+fall_2026',
        'test_key': 't_physcult',
        'question_key': 'q_table_v1',
        'question_type': 'drag_table',
        'completed_count': 100,
        'verified_sum': 95,
        'fallback_sum': 100,
        'answer_texts': [
            'Физические упражнения / Примеры средств физической культуры: бег',
            'Естественные силы природы / Примеры средств физической культуры: закаливание',
            'Гигиенические факторы / Примеры средств физической культуры: режим сна',
        ],
    }
    cand_conflicting = {
        'course_id': 'course-v1:urfu+PhysCult+fall_2026',
        'test_key': 't_physcult',
        'question_key': 'q_table_v2',
        'question_type': 'drag_table',
        'completed_count': 3,
        'verified_sum': 2,
        'fallback_sum': 3,
        'answer_texts': [
            'Физические упражнения / Примеры средств физической культуры: плавание',
            'Естественные силы природы / Примеры средств физической культуры: солнце',
            'Гигиенические факторы / Примеры средств физической культуры: питание',
        ],
    }
    cand_compatible_dup = {
        **cand_popular,
        'question_key': 'q_table_v1_dup',
        'completed_count': 5,
        'verified_sum': 4,
        'fallback_sum': 5,
    }

    noisy_item = {
        'questionKey': 'q_incoming',
        'promptRaw': (
            'Группы средств физической культуры Примеры средств физической культуры '
            'Физические упражнения Естественные силы природы Гигиенические факторы '
            'Варианты ответа: MatchingTable v.1.0.2'
        ),
        'answersRaw': [],
    }

    # 1. Stage A with two conflicting tables -> MUST return None despite 95 vs 2 popularity!
    assert Database._pick_best_table_label_candidate(
        noisy_item,
        [cand_popular, cand_conflicting],
        exclude_test_key='t_physcult',
        min_matched=2,
        min_coverage=0.5,
        allow_single_table_fallback=True,
    ) is None

    # 2. Stage B (course_id) with two conflicting tables -> MUST return None!
    assert Database._pick_best_table_label_candidate(
        noisy_item,
        [cand_popular, {**cand_conflicting, 'test_key': 't_other'}],
        exclude_test_key='t_new',
        min_matched=3,
        min_coverage=0.70,
        allow_single_table_fallback=False,
    ) is None

    # 3. Compatible duplicates of the SAME table (same labels AND compatible mappings) -> MAY return best verified!
    picked = Database._pick_best_table_label_candidate(
        noisy_item,
        [cand_compatible_dup, cand_popular],
        exclude_test_key='t_physcult',
        min_matched=2,
        min_coverage=0.5,
        allow_single_table_fallback=True,
    )
    assert picked is not None
    assert picked['question_key'] == 'q_table_v1'

    # 4. Partial 1-row structured answer with empty prompt against 3-row table -> 1/3 = 33% < 50% -> MUST NOT match!
    partial_one_row_item = {
        'questionKey': 'q_partial_row',
        'promptRaw': '',
        'answersRaw': ['Физические упражнения / Примеры средств физической культуры: бег'],
    }
    assert Database._pick_best_table_label_candidate(
        partial_one_row_item,
        [cand_popular],
        exclude_test_key='t_physcult',
        min_matched=2,
        min_coverage=0.5,
        allow_single_table_fallback=True,
    ) is None

    # 5. Two unanswered promptless tables on the same page against 1 answered table -> MUST NOT blindly map both!
    empty_item = {'questionKey': 'q_empty_1', 'promptRaw': '', 'answersRaw': []}
    assert Database._pick_best_table_label_candidate(
        empty_item,
        [cand_popular],
        exclude_test_key='t_physcult',
        min_matched=2,
        min_coverage=0.5,
        allow_single_table_fallback=True,
        total_table_queries_in_test=2,
    ) is None


# ── 13. Codex P2 Regression: Full SHA-256 clientId digest & actorHash storage ──


@pytest.mark.asyncio
async def test_recover_v2_quarantine_full_client_id_digest_and_legacy_counter():
    """Two 128-char clientIds sharing the same 64-char prefix MUST stay distinct participants."""
    shared_prefix = 'a' * 64
    cid_1 = shared_prefix + ('1' * 64)
    cid_2 = shared_prefix + ('2' * 64)
    assert len(cid_1) == 128 and len(cid_2) == 128

    base_q = {
        'questionKey': 'q2_shared_table',
        'prompt': '',
        'questionType': 'drag_table',
        'parseConfidence': 0.25,
        'verified': True,
        'isCorrect': True,
        'course': {'courseId': 'course-v1:urfu+PhysCult+fall_2026'},
        'answers': [
            {'answerKey': 'm:c1:a1', 'answerText': 'Строка 1: Ответ 1', 'selected': True, 'correct': True, 'inputType': 'matching-table'},
            {'answerKey': 'm:c2:a2', 'answerText': 'Строка 2: Ответ 2', 'selected': True, 'correct': True, 'inputType': 'matching-table'},
        ],
    }
    rows = [
        {'id': 10, 'test_key': 't1', 'question_key': 'q2_shared_table', 'course_id': 'c1', 'vertical_id': 'v1', 'reason': 'empty_prompt', 'prompt_preview': '', 'question_type': 'drag_table', 'parser_version': 'v2', 'parser_source': 'live_dom', 'parse_confidence': 0.25, 'payload': {'question': base_q, 'client': {'clientId': cid_1}}, 'created_at': None},
        {'id': 11, 'test_key': 't1', 'question_key': 'q2_shared_table', 'course_id': 'c1', 'vertical_id': 'v1', 'reason': 'empty_prompt', 'prompt_preview': '', 'question_type': 'drag_table', 'parser_version': 'v2', 'parser_source': 'live_dom', 'parse_confidence': 0.25, 'payload': {'question': base_q, 'client': {'clientId': cid_2}}, 'created_at': None},
        # Legacy anonymous row with no clientId/sessionId/actorHash
        {'id': 12, 'test_key': 't1', 'question_key': 'q2_shared_table', 'course_id': 'c1', 'vertical_id': 'v1', 'reason': 'empty_prompt', 'prompt_preview': '', 'question_type': 'drag_table', 'parser_version': 'v2', 'parser_source': 'live_dom', 'parse_confidence': 0.25, 'payload': {'question': base_q, 'client': {}}, 'created_at': None},
    ]
    state_store: dict[tuple[str, str, str], dict[str, Any]] = {}
    verified_totals: dict[str, int] = {}
    seen_pkeys: list[str] = []

    def handler(op, sql, args):
        _assert_sql_placeholders_match(sql, args)
        if op == 'fetch' and 'FROM openedu_v2_parse_reports' in sql:
            return rows
        if op == 'fetchrow' and 'FROM openedu_v2_participant_question_state' in sql:
            return state_store.get((args[0], args[1], args[2]))
        if op == 'execute' and 'INSERT INTO openedu_v2_answers' in sql:
            verified_totals[args[2]] = verified_totals.get(args[2], 0) + int(args[9])
        if op == 'execute' and 'INSERT INTO openedu_v2_participant_question_state' in sql:
            seen_pkeys.append(str(args[1]))
            state_store[(args[0], args[1], args[2])] = {
                'selected_answer_keys': list(args[4]),
                'verified_answer_keys': list(args[5]),
                'incorrect_answer_keys': list(args[6]),
                'is_correct': bool(args[7]),
            }
        if op == 'execute' and 'UPDATE openedu_v2_parse_reports' in sql:
            return f'UPDATE {len(args[0])}'
        return None

    db = Database()
    db.pool = FakePool(FakeConnection(handler))
    res = await db.recover_v2_quarantine(dry_run=False)

    assert res['unique_recoverable_attempts'] == 3
    assert res['legacy_anonymous_actor_rows'] == 1
    assert len(set(seen_pkeys)) == 3  # cid_1, cid_2, and legacy anonymous are ALL distinct!
    assert all(pk.startswith('qrec:') and len(pk) == 5 + 64 for pk in seen_pkeys)
    assert verified_totals['m:c1:a1'] == 3
    assert verified_totals['m:c2:a2'] == 3


@pytest.mark.asyncio
async def test_upsert_v2_quarantine_stores_actor_hash_in_payload():
    saved_payloads: list[dict[str, Any]] = []

    def handler(op, sql, args):
        _assert_sql_placeholders_match(sql, args)
        if op == 'fetchval' and 'INSERT INTO openedu_v2_attempts' in sql:
            return 303
        if op == 'execute' and 'INSERT INTO openedu_v2_parse_reports' in sql:
            saved_payloads.append(json.loads(args[10]))
        return None

    db = Database()
    db.pool = FakePool(FakeConnection(handler))
    res = await db.upsert_openedu_v2_attempt(
        {
            'source': 'extension',
            'completed': False,
            'context': {
                'host': 'courses.openedu.ru',
                'path': '/xblock/test',
                'fullUrl': 'https://courses.openedu.ru/xblock/test',
                'title': 'Test',
                'testKey': 't_q',
                'participantKey': 'p_real_actor',
            },
            'client': {
                'platform': 'openedu',
                'extensionVersion': '3.2.0',
                'buildId': 'b320',
                'parserVersion': 'openedu-parser-v2.0.0',
                'clientId': 'cid',
                'sessionId': 'sid',
            },
            'questions': [
                {
                    'questionKey': 'q_empty',
                    'prompt': '',
                    'questionType': 'drag_table',
                    'parseConfidence': 0.25,
                    'isCorrect': False,
                    'answers': [],
                }
            ],
        },
        user_id=42,
    )
    assert res['quarantined'] == 1
    assert len(saved_payloads) == 1
    assert isinstance(saved_payloads[0].get('actorHash'), str)
    assert len(saved_payloads[0]['actorHash']) == 64


# ── 14. Codex Re-Review P1: dry_run redirect keeps reviewed after_id; real apply advances cursor ──


def test_admin_recovery_dry_run_redirect_keeps_reviewed_after_id_and_filters(monkeypatch):
    cookies, csrf = _admin_cookies_and_csrf()

    async def fake_recover(**kwargs):
        return {
            'ok': True, 'dry_run': kwargs['dry_run'], 'limit': kwargs['limit'],
            'after_id': kwargs.get('after_id', 0), 'next_cursor': 5000, 'has_more': True,
            'scanned': 5000, 'recoverable_reports': 120, 'unique_recoverable_attempts': 40,
            'duplicates_collapsed': 80, 'legacy_anonymous_actor_rows': 0,
            'unique_questions': 20, 'recovered_answers': 60, 'verified_answers': 50,
            'applied_questions': 0 if kwargs['dry_run'] else 20,
            'applied_answers': 0 if kwargs['dry_run'] else 60,
            'marked_reports': 0 if kwargs['dry_run'] else 120,
            'by_question_type': {'drag_table': 40}, 'by_original_reason': {'empty_prompt': 120},
            'skipped': 4880, 'skipped_by_reason': {}, 'samples': [],
        }

    async def fake_logs_page(**kwargs):
        return {
            'tab': kwargs.get('tab', 'parse_reports'),
            'kind': '', 'status_filter': '', 'reason': '',
            'client_logs': [], 'client_logs_total': 0,
            'parse_reports': [], 'parse_reports_total': 0,
            'available_kinds': [], 'available_reasons': [],
        }

    monkeypatch.setattr(database, 'recover_v2_quarantine', fake_recover)
    monkeypatch.setattr(database, 'get_admin_logs_page', fake_logs_page)
    auth = TestClient(create_app(app_env='development'), cookies=cookies)

    # 1. dry_run=true at after_id=0 with filters -> redirect MUST keep recover_after_id=0 for Apply!
    r_dry = auth.post(
        '/admin/v2/quarantine/recover',
        data={
            'dry_run': 'true',
            'after_id': '0',
            'reasons': 'empty_prompt',
            'question_types': 'drag_table',
            'csrf_token': csrf,
        },
        follow_redirects=False,
    )
    assert r_dry.status_code == 303
    loc_dry = r_dry.headers['location']
    assert 'recover_after_id=0' in loc_dry
    assert 'recover_next_cursor=5000' in loc_dry
    assert 'recover_was_dry_run=1' in loc_dry
    assert 'recover_reasons=empty_prompt' in loc_dry
    assert 'recover_question_types=drag_table' in loc_dry

    page_dry = auth.get(loc_dry)
    assert page_dry.status_code == 200
    assert 'Применить просмотренный батч (after_id=0)' in page_dry.text
    assert 'Просмотреть следующий батч dry-run (after_id=5000)' in page_dry.text
    assert 'name="reasons" value="empty_prompt"' in page_dry.text
    assert 'name="question_types" value="drag_table"' in page_dry.text
    assert 'name="after_id" min="0" value="0"' in page_dry.text

    # 2. dry_run=false at after_id=0 -> redirect advances recover_after_id to 5000!
    r_apply = auth.post(
        '/admin/v2/quarantine/recover',
        data={'dry_run': 'false', 'after_id': '0', 'csrf_token': csrf},
        follow_redirects=False,
    )
    assert r_apply.status_code == 303
    loc_apply = r_apply.headers['location']
    assert 'recover_after_id=5000' in loc_apply
    assert 'recover_next_cursor=5000' in loc_apply
    assert 'recover_was_dry_run=0' in loc_apply

    page_apply = auth.get(loc_apply)
    assert page_apply.status_code == 200
    assert 'Следующий батч (after_id=5000)' in page_apply.text
    assert 'name="after_id" min="0" value="5000"' in page_apply.text

    # 3. StrictUndefined render check for both dry-run and applied modes
    env = Environment(loader=FileSystemLoader(str(TEMPLATES_DIR)), autoescape=True, undefined=StrictUndefined)
    tmpl = env.get_template('admin_logs.html')
    base_ctx = {
        'active_page': 'logs', 'csrf_token': 'tok', 'app_env': 'development',
        'op_notice': 'Done', 'page': 1, 'page_size': 50,
        'data': {
            'tab': 'parse_reports', 'kind': '', 'status_filter': '', 'reason': '',
            'client_logs': [], 'client_logs_total': 0,
            'parse_reports': [], 'parse_reports_total': 0,
            'available_kinds': [], 'available_reasons': [],
        },
    }
    html_dry = tmpl.render(**base_ctx, recover_after_id=0, recover_next_cursor=5000, recover_was_dry_run=True, recover_reasons='empty_prompt', recover_question_types='drag_table')
    assert 'Применить просмотренный батч (after_id=0)' in html_dry
    html_applied = tmpl.render(**base_ctx, recover_after_id=5000, recover_next_cursor=5000, recover_was_dry_run=False, recover_reasons='', recover_question_types='')
    assert 'Следующий батч (after_id=5000)' in html_applied


# ── 15. Codex Re-Review P1: Multi-table test_key must NOT reuse exact-matched table via blind fallback ──


@pytest.mark.asyncio
async def test_query_openedu_v2_stats_second_generic_table_does_not_steal_first_exact_table_answers():
    """If q_known matched via exact and q_other has generic prompt 'Задание 2' + empty answers in the same test_key, q_other MUST miss."""
    def handler(op, sql, args):
        _assert_sql_placeholders_match(sql, args)
        if op == 'fetch' and 'SELECT question_key, completed_count, question_type FROM openedu_v2_questions' in sql:
            return [{'question_key': 'q_known', 'completed_count': 10, 'question_type': 'drag_table'}]
        if op == 'fetch' and 'FROM openedu_v2_answers' in sql and 'unnest' not in sql:
            return [
                {
                    'question_key': 'q_known',
                    'answer_key': 'm:c1:a1',
                    'answer_text': 'Физические упражнения: бег',
                    'verified_count': 10,
                    'incorrect_count': 0,
                    'fallback_count': 10,
                },
                {
                    'question_key': 'q_known',
                    'answer_key': 'm:c2:a2',
                    'answer_text': 'Гигиенические факторы: сон',
                    'verified_count': 10,
                    'incorrect_count': 0,
                    'fallback_count': 10,
                },
            ]
        if op == 'fetch' and 'q.question_fingerprint = ANY' in sql:
            return []
        if op == 'fetch' and "q.question_type IN ('drag_table', 'matching_table')" in sql and 'WHERE q.test_key = $1' in sql:
            return [
                {
                    'test_key': 't_multi_table',
                    'question_key': 'q_known',
                    'question_type': 'drag_table',
                    'prompt': 'Задание 1',
                    'prompt_norm': 'задание 1',
                    'completed_count': 10,
                    'verified_sum': 20,
                    'fallback_sum': 20,
                    'answer_texts': ['Физические упражнения: бег', 'Гигиенические факторы: сон'],
                    'updated_at': None,
                }
            ]
        return []

    db = Database()
    db.pool = FakePool(FakeConnection(handler))

    stats = await db.query_openedu_v2_stats(
        't_multi_table',
        ['q_known', 'q_other'],
        questions=[
            {
                'questionKey': 'q_known',
                'prompt': 'Задание 1',
                'answers': [],
                'questionType': 'drag_table',
                'course': {'courseId': 'course-v1:urfu+PhysCult+fall_2026'},
            },
            {
                'questionKey': 'q_other',
                'prompt': 'Задание 2',
                'answers': [],
                'questionType': 'drag_table',
                'course': {'courseId': 'course-v1:urfu+PhysCult+fall_2026'},
            },
        ],
    )

    assert stats['q_known']['matchSource'] == 'exact'
    assert len(stats['q_known']['verifiedAnswers']) == 2
    # q_other MUST NOT steal q_known's answers!
    assert stats['q_other']['verifiedAnswers'] == []
    assert stats['q_other']['fallbackAnswers'] == []
    assert 'matchSource' not in stats['q_other']
