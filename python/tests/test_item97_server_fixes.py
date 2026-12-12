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
    async def acquire(self):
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
    ticks = iter([10, 12.1])
    monkeypatch.setattr('app.database.time.monotonic', lambda: next(ticks))
    # logging also reads monotonic in some environments; restore before logging.
    with db._sql_timer('same_test_candidates', candidates=250):
        pass
    assert 'Slow SQL query=same_test_candidates' in caplog.text


def test_fanout_and_group_cleanup_guards():
    import inspect
    query = inspect.getsource(Database.query_openedu_v2_stats)
    assert query.count('ORDER BY completed_count DESC LIMIT 250') == 2
    for method in (Database.upsert_openedu_v2_attempt, Database.recover_v2_quarantine):
        source = inspect.getsource(method)
        assert 'incorrect_key_list = [] if is_group_graded else' in source
        assert 'CASE WHEN $13 AND (openedu_v2_answers.verified_count + EXCLUDED.verified_count) > 0 THEN 0' in source
    cleanup = inspect.getsource(Database.cleanup_v2_mc_contradictions)
    assert 'SET incorrect_count = 0' in cleanup
    assert 'AND a.incorrect_count > 0' in cleanup
