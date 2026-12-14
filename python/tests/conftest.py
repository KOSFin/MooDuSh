from __future__ import annotations

import sys
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

import pytest

PYTHON_ROOT = Path(__file__).resolve().parents[1]
if str(PYTHON_ROOT) not in sys.path:
    sys.path.insert(0, str(PYTHON_ROOT))


class FakeTransaction:
    async def __aenter__(self):
        return self

    async def __aexit__(self, exc_type, exc, tb):
        return False


class FakeConnection:
    def __init__(self, handler=None):
        self.executed: list[tuple[str, tuple[Any, ...]]] = []
        self.fetched: list[tuple[str, tuple[Any, ...]]] = []
        self.fetchrowed: list[tuple[str, tuple[Any, ...]]] = []
        self.fetchvaled: list[tuple[str, tuple[Any, ...]]] = []
        self._handler = handler

    def transaction(self, **kwargs) -> FakeTransaction:
        return FakeTransaction()

    async def execute(self, sql: str, *args: Any, timeout: float | None = None) -> str:
        self.executed.append((sql, args))
        if self._handler:
            res = self._handler('execute', sql, args)
            if res is not None:
                return res
        return 'OK 1'

    async def executemany(self, sql, args):
        for row in args:
            await self.execute(sql, *row)

    async def fetch(self, sql: str, *args: Any) -> list[dict[str, Any]]:
        self.fetched.append((sql, args))
        if self._handler:
            res = self._handler('fetch', sql, args)
            if res is not None:
                return res
        return []

    async def fetchrow(self, sql: str, *args: Any) -> dict[str, Any] | None:
        self.fetchrowed.append((sql, args))
        if self._handler:
            res = self._handler('fetchrow', sql, args)
            if res is not None:
                return res
        return None

    async def fetchval(self, sql: str, *args: Any) -> Any:
        self.fetchvaled.append((sql, args))
        if self._handler:
            res = self._handler('fetchval', sql, args)
            if res is not None:
                return res
        return 1


class FakePool:
    def __init__(self, conn: FakeConnection):
        self.conn = conn

    @asynccontextmanager
    async def acquire(self, *, timeout=None):
        yield self.conn

    async def close(self):
        return None


@pytest.fixture(autouse=True)
def reset_in_memory_state():
    from app import admin, security, telegram

    security._rate_buckets.clear()
    security._rate_buckets_last_cleanup = 0.0
    admin._login_attempts.clear()
    admin._login_attempts_last_cleanup = 0.0
    telegram._forward_cache.clear()
    telegram._forward_cache_last_cleanup = 0.0
    yield
    security._rate_buckets.clear()
    admin._login_attempts.clear()
    telegram._forward_cache.clear()
