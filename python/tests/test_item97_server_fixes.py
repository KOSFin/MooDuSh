from contextlib import asynccontextmanager
from unittest.mock import AsyncMock
import asyncpg
import pytest
from app.database import Database
from app.schemas import ApplyEventIn


class Pool:
    def __init__(self, conn):
        self.conn = conn
    @asynccontextmanager
    async def acquire(self, *, timeout=None):
        yield self.conn
    def get_size(self): return 2
    def get_idle_size(self): return 1
    def get_max_size(self): return 10


@pytest.mark.asyncio
@pytest.mark.parametrize('error', [asyncpg.exceptions.LockNotAvailableError(), asyncpg.exceptions.QueryCanceledError(), TimeoutError()])
async def test_activity_contention_is_best_effort(error):
    conn = AsyncMock()
    conn.execute.side_effect = error
    db = Database()
    db.pool = Pool(conn)
    await db.touch_user_activity(123)
    assert db.skipped_activity_touches == 1
    assert 'FOR UPDATE SKIP LOCKED' in conn.execute.call_args.args[0]


@pytest.mark.asyncio
async def test_activity_does_not_hide_bugs():
    conn = AsyncMock()
    conn.execute.side_effect = RuntimeError('bug')
    db = Database()
    db.pool = Pool(conn)
    with pytest.raises(RuntimeError):
        await db.touch_user_activity(123)


@pytest.mark.asyncio
async def test_health_timeout_diagnostics(caplog):
    conn = AsyncMock()
    conn.fetchval.side_effect = TimeoutError()
    db = Database()
    db.pool = Pool(conn)
    assert not await db.check_health()
    for value in ('TimeoutError', 'TimeoutError()', 'stage=select1', 'elapsed_ms=', 'pool_size=2', 'pool_idle=1', 'pool_max=10'):
        assert value in caplog.text


def test_compat_and_failure_normalization():
    assert ApplyEventIn().extensionVersion == ''
    event = ApplyEventIn(extensionVersion='3.2.2', failureReason=' Radio: NOT FOUND! ')
    assert event.failureReason == 'radio_not_found'


@pytest.mark.asyncio
async def test_apply_diagnostics_and_client_version_fallback():
    conn = AsyncMock()
    @asynccontextmanager
    async def transaction():
        yield
    conn.transaction = transaction
    db = Database()
    db.pool = Pool(conn)
    await db.record_openedu_v2_apply_events([{'failureReason': 'No Radio!'}], client={'extensionVersion': '3.2.2'})
    calls = [c.args for c in conn.execute.call_args_list]
    diagnostic = next(c for c in calls if 'INSERT INTO openedu_v2_apply_diagnostics_daily' in c[0])
    assert diagnostic[1:] == ('3.2.2', 'unknown', 'exact', 'failed', 'no_radio', 1)


def test_slow_sql_warning(monkeypatch, caplog):
    db = Database()
    db.pool = Pool(None)
    from types import SimpleNamespace
    from itertools import count
    ticks = count(10, 2.1)
    monkeypatch.setattr('app.database.time', SimpleNamespace(monotonic=lambda: next(ticks)))
    with db._sql_timer('same_test_candidates', candidates=250):
        pass
    assert 'Slow SQL query=same_test_candidates' in caplog.text


def test_fanout_and_group_cleanup_guards():
    import inspect
    query = inspect.getsource(Database.query_openedu_v2_stats)
    assert query.count('ORDER BY completed_count DESC, updated_at DESC LIMIT 250') == 2
    for method in (Database.upsert_openedu_v2_attempt, Database.recover_v2_quarantine):
        source = inspect.getsource(method)
        assert 'incorrect_key_list = [] if is_group_graded else' in source
        assert 'CASE WHEN $13 AND (openedu_v2_answers.verified_count + EXCLUDED.verified_count) > 0 THEN 0' in source
    cleanup = inspect.getsource(Database.cleanup_v2_mc_contradictions)
    assert 'SET incorrect_count = 0' in cleanup
    assert 'AND a.incorrect_count > 0' in cleanup


@pytest.mark.parametrize('value, expected', [(None, ''), ('x' * 64, 'x' * 32), (' 3.2.2 ', '3.2.2')])
def test_extension_version_normalization(value, expected):
    assert ApplyEventIn(extensionVersion=value).extensionVersion == expected


@pytest.mark.asyncio
@pytest.mark.parametrize('error', [TimeoutError(), asyncpg.exceptions.LockNotAvailableError(), None])
async def test_meta_touch_preserves_outer_transaction(error, monkeypatch):
    import asyncio

    class Connection:
        def __init__(self):
            self.depth = 0
            self.aborted = False
            self.events = []

        @asynccontextmanager
        async def transaction(self):
            self.depth += 1
            nested = self.depth > 1
            self.events.append('SAVEPOINT' if nested else 'BEGIN')
            try:
                yield
            except Exception:
                self.events.append('ROLLBACK TO SAVEPOINT' if nested else 'ROLLBACK')
                self.aborted = False
                raise
            else:
                self.events.append('RELEASE SAVEPOINT' if nested else 'COMMIT')
            finally:
                self.depth -= 1

        async def execute(self, sql, *args, timeout=None):
            assert not self.aborted
            if 'UPDATE users' in sql:
                assert self.depth == 2
                assert timeout == 1.0
                self.events.append('UPDATE')
                if error:
                    self.aborted = True
                    raise error
            else:
                self.events.append('INSERT')

    def forbidden_outer_timeout(*args, **kwargs):
        pytest.fail('A deadline must not enclose savepoint control commands')

    monkeypatch.setattr(asyncio, 'timeout', forbidden_outer_timeout)
    conn = Connection()
    db = Database()
    async with conn.transaction():
        await db._touch_user_client_meta(conn, 1, {'extensionVersion': '3.2.2'})
        await conn.execute('INSERT useful data')
    assert conn.events == ['BEGIN', 'SAVEPOINT', 'UPDATE',
                           'ROLLBACK TO SAVEPOINT' if error else 'RELEASE SAVEPOINT',
                           'INSERT', 'COMMIT']
    assert db.skipped_activity_touches == int(error is not None)


@pytest.mark.asyncio
async def test_admin_failure_counts_are_int():
    from decimal import Decimal
    from conftest import FakeConnection, FakePool

    def handler(method, sql, args):
        if method == 'fetch' and "WHERE status != 'full'" in sql:
            assert 'SUM(events_count)::bigint' in sql
            return [{'extension_version': '3.2.2', 'question_type': 'radio',
                     'match_source': 'exact', 'status': 'failed',
                     'failure_reason': 'missing_radio', 'events_count': Decimal('42')}]
        if method == 'fetch' and 'GROUP BY extension_version' in sql:
            assert 'LIMIT 50' in sql

    db = Database()
    db.pool = FakePool(FakeConnection(handler))
    metrics = await db.get_admin_metrics()
    count = metrics['apply_metrics']['top_failure_reasons'][0]['events_count']
    assert type(count) is int
    assert count == 42


def test_v1_does_not_reference_v2_group_state():
    import ast
    import inspect
    import textwrap
    tree = ast.parse(textwrap.dedent(inspect.getsource(Database.upsert_openedu_attempt)))
    names = {node.id for node in ast.walk(tree) if isinstance(node, ast.Name)}
    assert not names & {'is_group_graded', 'prev_verified'}


@pytest.mark.asyncio
@pytest.mark.parametrize('method, items', [
    ('record_openedu_v2_apply_events', [{'status': 'full'}]),
    ('upsert_openedu_v2_unknown_tasks', [{'reason': 'unknown_type', 'blockType': 'test'}]),
])
async def test_meta_touch_precedes_main_transaction(method, items):
    from conftest import FakeConnection
    conn = FakeConnection()
    depth = 0

    @asynccontextmanager
    async def transaction():
        nonlocal depth
        depth += 1
        try:
            yield
        finally:
            depth -= 1

    conn.transaction = transaction
    db = Database()
    db.pool = Pool(conn)

    async def touch(*args):
        assert depth == 0

    db._touch_user_client_meta = AsyncMock(side_effect=touch)
    await getattr(db, method)(items, client={'extensionVersion': '3.2.2'})
    db._touch_user_client_meta.assert_awaited_once()
