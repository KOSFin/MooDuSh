import os
from unittest.mock import AsyncMock

import asyncpg
import pytest
from app import telegram
from app.database import Database

URL = 'https://login:pw@campus.test/mod/quiz/review.php?attempt=452&token=topsecret#fragment'
SAFE = 'https://campus.test/mod/quiz/review.php'
LOG = {
    'message': 'Bearer abcdefgh contact student@example.org user_id=34712 X-Install-Id: device-secret',
    'stack': 'at ' + URL,
    'nested': [{'apiToken': 'rawtoken', 'user_id': 478, 'fullName': 'Private Name'}],
}


@pytest.mark.asyncio
async def test_telegram_drops_opaque_only_and_scrubs_urls(monkeypatch):
    monkeypatch.setattr(telegram.settings, 'telegram_bot_token', 'dummy')
    monkeypatch.setattr(telegram.settings, 'telegram_chat_id', '123')
    send = AsyncMock()
    monkeypatch.setattr(telegram, '_send_telegram_message', send)
    for fn, extra in [(telegram.forward_log_to_telegram, ()), (telegram.forward_log_to_telegram_v2, ({}, {}))]:
        opaque = {'message': 'Script error.', 'source': '', 'stack': '', 'line': 0, 'column': 0}
        await fn('error', opaque, {'url': URL}, *extra)
        send.assert_not_awaited()
        await fn('error', dict(opaque, line=12, details=LOG), {'url': URL}, *extra)
        send.assert_awaited_once()
        verify(send.await_args.args[0])
        send.reset_mock()


def verify(text):
    assert SAFE in text
    for secret in ['login', 'attempt=', 'topsecret', 'fragment', 'abcdefgh', 'student@', 'rawtoken', '478', 'Private Name', '34712', 'device-secret']:
        assert secret not in text


@pytest.mark.asyncio
@pytest.mark.skipif(not os.getenv('LMS_TEST_DSN'), reason='requires LMS_TEST_DSN')
async def test_persisted_log_is_redacted():
    db = Database()
    async with asyncpg.create_pool(os.environ['LMS_TEST_DSN'], min_size=1, max_size=1) as pool:
        db.pool = pool
        await pool.execute("""CREATE TEMP TABLE client_logs (user_id bigint, kind text, severity text,
            platform text, extension_version text, build_id text, parser_version text, scope text,
            url text, payload jsonb, system jsonb)""")
        await db.write_client_log_v2({'kind': 'error', 'system': {'url': URL}, 'payload': LOG})
        row = await pool.fetchrow('SELECT * FROM client_logs')
        assert row['url'] == SAFE
        verify(str(dict(row)))
        assert LOG['stack'].endswith(URL)
