"""Item 103: duplicate arbitration, batching, and bounded candidate SQL."""
from contextlib import asynccontextmanager
import inspect
import re

import pytest
from app.database import Database
from conftest import FakeConnection, FakePool


class StatefulConnection(FakeConnection):
    def __init__(self, *, committed=False, lock=True):
        super().__init__(self.handle)
        self.committed = committed
        self.lock = lock
        self.active = False
        self.begins = 0
        self.answers = {'a': [1, 4, 1]}
        self.states = {}
        self.attempts = 0
        self.batches = 0

    @asynccontextmanager
    async def transaction(self):
        assert not self.active
        self.begins += 1
        self.active = True
        try:
            yield
        finally:
            self.active = False

    def handle(self, op, sql, args):
        placeholders = [int(n) for n in re.findall(r'\$(\d+)', sql)]
        if placeholders:
            assert max(placeholders) == len(args)
        if 'SELECT 1 FROM openedu_v2_attempts' in sql:
            assert not self.active
            return {'exists': 1} if self.committed else None
        if 'pg_try_advisory_xact_lock' in sql:
            assert self.active
            assert args[0].startswith('openedu_v2_attempt:')
            return self.lock
        if 'INSERT INTO openedu_v2_attempts' in sql:
            assert self.active and self.lock
            self.attempts += 1
            return self.attempts
        if op == 'fetchrow' and 'openedu_v2_participant_question_state' in sql:
            return self.states.get(args[2])
        if 'INSERT INTO openedu_v2_participant_question_state' in sql:
            self.states[args[2]] = dict(selected_answer_keys=args[4], verified_answer_keys=args[5],
                                       incorrect_answer_keys=args[6], is_correct=args[7])
        if 'INSERT INTO openedu_v2_answers' in sql:
            old = self.answers.setdefault(args[2], [0, 0, 0])
            old[0] += args[9]
            old[1] = 0 if args[12] and old[0] > 0 else old[1] + args[10]
            old[2] += args[11]

    async def executemany(self, sql, rows):
        self.batches += 1
        assert [r[2] for r in rows] == sorted(r[2] for r in rows)
        await super().executemany(sql, rows)


def payload():
    return {'context': {'testKey': 't', 'host': 'h', 'path': '/', 'participantKey': 'p'},
            'completed': True, 'questions': [{
                'questionKey': 'q', 'prompt': 'Выберите правильный ответ на вопрос',
                'questionType': 'multiple_choice', 'isCorrect': True, 'parseConfidence': 0.9,
                'answers': [{'answerKey': k, 'answerText': 'Ответ '+k,
                             'selected': True, 'correct': True} for k in ['b', 'a']]}]}


@pytest.mark.asyncio
@pytest.mark.parametrize('committed,lock,begins', [(True, True, 0), (False, False, 1)])
async def test_duplicates(committed, lock, begins):
    conn = StatefulConnection(committed=committed, lock=lock)
    db = Database()
    db.pool = FakePool(conn)
    assert (await db.upsert_openedu_v2_attempt(payload()))['duplicate'] == 1
    assert conn.begins == begins
    assert conn.attempts == 0
    assert not conn.active
    assert not conn.batches


@pytest.mark.asyncio
async def test_winner_batches_answers_and_clears_group_incorrect():
    conn = StatefulConnection()
    db = Database()
    db.pool = FakePool(conn)
    result = await db.upsert_openedu_v2_attempt(payload())
    assert result == {'accepted': 1, 'quarantined': 0, 'duplicate': 0}
    assert conn.attempts == 1 and conn.batches == 1
    assert conn.answers == {'a': [2, 0, 2], 'b': [1, 0, 1]}
    assert conn.states['q']['incorrect_answer_keys'] == []
    assert not conn.active
    question_calls = [(sql, args) for sql, args in conn.executed if 'INSERT INTO openedu_v2_questions' in sql]
    assert question_calls[0][1][17] == 1
    # A subsequent submission with the same participant must not add counts.
    await db.upsert_openedu_v2_attempt(payload())
    assert conn.answers == {'a': [2, 0, 2], 'b': [1, 0, 1]}
    question_calls = [(sql, args) for sql, args in conn.executed if 'INSERT INTO openedu_v2_questions' in sql]
    assert len(question_calls) == 2
    assert question_calls[1][1][17] == 0


def test_bounded_pg16_union_and_existing_safe_indexes():
    source = inspect.getsource(Database.query_openedu_v2_stats)
    for scope in ['test_key = $1', 'course_id = ANY($1::text[])']:
        branches = [line.strip() for line in source.splitlines()
                    if '(SELECT * FROM openedu_v2_questions WHERE '+scope in line and 'LIMIT 250)' in line]
        assert len(branches) == 2
        assert all(line.endswith('ORDER BY completed_count DESC, updated_at DESC LIMIT 250)') for line in branches)
    schema = inspect.getsource(Database._init_schema)
    for name in ['test_prompt_norm', 'course_prompt_norm']:
        line = next(line for line in schema.splitlines() if 'idx_openedu_v2_questions_'+name in line)
        assert 'md5(prompt_norm)' in line
    for line in schema.splitlines():
        if 'CREATE INDEX CONCURRENTLY' in line:
            assert not re.search(r'\([^)]*\bprompt_norm\b', line) or 'md5(prompt_norm)' in line
    assert 'RESET statement_timeout' in schema


@pytest.mark.asyncio
async def test_preparation_outside_transaction_and_exception_releases_transaction(monkeypatch):
    conn = StatefulConnection()
    db = Database()
    db.pool = FakePool(conn)
    prepare = db._prepare_v2_question_for_storage

    def checked_prepare(*args, **kwargs):
        assert not conn.active
        return prepare(*args, **kwargs)

    monkeypatch.setattr(db, '_prepare_v2_question_for_storage', checked_prepare)

    async def broken_batch(sql, rows):
        assert conn.active
        raise RuntimeError('simulated batch failure')

    monkeypatch.setattr(conn, 'executemany', broken_batch)
    with pytest.raises(RuntimeError, match='simulated batch failure'):
        await db.upsert_openedu_v2_attempt(payload())
    assert not conn.active


@pytest.mark.asyncio
async def test_v1_busy_duplicate_does_not_write():
    conn = FakeConnection(lambda op, sql, args: False if 'pg_try_advisory_xact_lock' in sql else None)
    db = Database()
    db.pool = FakePool(conn)
    await db.upsert_openedu_attempt(payload())
    assert not conn.executed


def test_candidate_placeholder_alignment():
    import ast
    import textwrap
    tree = ast.parse(textwrap.dedent(inspect.getsource(Database.query_openedu_v2_stats)))
    candidates = []
    for node in ast.walk(tree):
        if not isinstance(node, ast.Call) or not isinstance(node.func, ast.Attribute):
            continue
        if node.func.attr != 'fetch' or not node.args or not isinstance(node.args[0], ast.Constant):
            continue
        sql = node.args[0].value
        if isinstance(sql, str) and 'UNION ALL' in sql:
            candidates.append(sql)
            assert set(map(int, re.findall(r'\$(\d+)', sql))) == set(range(1, len(node.args)))
    assert len(candidates) == 2


@pytest.mark.asyncio
@pytest.mark.parametrize('version', ['v1', 'v2'])
async def test_empty_fingerprint_skips_duplicate_arbitration(monkeypatch, version):
    conn = FakeConnection()
    db = Database()
    db.pool = FakePool(conn)
    monkeypatch.setattr(db, '_compute_attempt_fingerprint', lambda *args, **kwargs: '')
    request = payload()
    request['questions'] = []
    method = db.upsert_openedu_v2_attempt if version == 'v2' else db.upsert_openedu_attempt
    result = await method(request)
    assert not any('SELECT 1 FROM openedu' in sql for sql, _ in conn.fetchrowed)
    assert not any('pg_try_advisory_xact_lock' in sql for sql, _ in conn.fetchvaled)
    table = 'openedu_v2_attempts' if version == 'v2' else 'openedu_attempts'
    assert any('INSERT INTO '+table in sql for sql, _ in conn.fetchvaled)
    if version == 'v2':
        assert result['duplicate'] == 0


@pytest.mark.asyncio
@pytest.mark.parametrize('method,table', [
    ('upsert_openedu_attempt', 'openedu_attempts'),
    ('upsert_openedu_v2_attempt', 'openedu_v2_attempts'),
])
async def test_precheck_explicitly_matches_partial_index(method, table):
    conn = FakeConnection(lambda op, sql, args: {'exists': 1} if op == 'fetchrow' else None)
    db = Database()
    db.pool = FakePool(conn)
    await getattr(db, method)(payload())
    assert conn.fetchrowed[0][0] == f"SELECT 1 FROM {table} WHERE fingerprint = $1 AND fingerprint != ''"


@pytest.mark.asyncio
@pytest.mark.parametrize('method,normalizer,row', [
    ('_backfill_prompt_norms', 'normalize_prompt',
     {'test_key': 't', 'question_key': 'q', 'prompt': 'Текст вопроса', 'prompt_norm': ''}),
    ('_backfill_question_fingerprints', 'compute_question_fingerprint',
     {'test_key': 't', 'question_key': 'q', 'prompt': 'Текст вопроса', 'answer_texts': ['Ответ']}),
    ('_backfill_answer_norms', 'normalize_answer_text',
     {'test_key': 't', 'question_key': 'q', 'answer_key': 'a', 'answer_text': 'Ответ'}),
])
@pytest.mark.parametrize('mode', ['empty', 'update', 'unchanged'])
async def test_backfill_prepares_outside_short_transaction(monkeypatch, method, normalizer, row, mode):
    conn = StatefulConnection()
    original_handler = conn._handler

    def handler(op, sql, args):
        if op == 'fetch':
            assert not conn.active
            assert 'LIMIT 5000' in sql
            return [] if mode == 'empty' else [row]
        if op == 'execute':
            assert conn.active
        return original_handler(op, sql, args)

    conn._handler = handler
    batches = []

    async def batch(sql, rows):
        assert conn.active
        assert sql.strip().startswith('UPDATE ')
        batches.append((sql, rows))

    def normalize(*args):
        assert not conn.active
        return '' if mode == 'unchanged' else 'normalized'

    monkeypatch.setattr('app.database.'+normalizer, normalize)
    monkeypatch.setattr(conn, 'executemany', batch)
    db = Database()
    db.pool = FakePool(conn)
    await getattr(db, method)()
    assert conn.begins == (1 if mode == 'update' else 0)
    assert len(batches) == (1 if mode == 'update' else 0)
    if batches:
        assert batches[0][1][0][0] == 'normalized'
    assert not conn.active


@pytest.mark.asyncio
async def test_backfill_resets_legacy_whitespace_prompt_norm():
    conn = StatefulConnection()
    conn._handler = lambda op, sql, args: [
        {'test_key': 't', 'question_key': 'q', 'prompt': '', 'prompt_norm': ' '},
    ] if op == 'fetch' else None
    batches = []

    async def batch(sql, rows):
        assert conn.active
        batches.extend(rows)

    conn.executemany = batch
    db = Database()
    db.pool = FakePool(conn)
    await db._backfill_prompt_norms()
    assert batches == [('', 't', 'q')]
    assert not conn.active
