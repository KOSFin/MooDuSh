import json
from unittest.mock import AsyncMock

import pytest
from fastapi.testclient import TestClient

from app import telegram
from app.config import settings
from app.database import database
from app.main import create_app
from conftest import FakeConnection, FakePool


PAGE = 'https://edu.kpfu.ru/mod/quiz/attempt.php?attempt=42'
SCRIPT = 'https://edu.kpfu.ru/lib/requirejs.php/1796667590/core/first.js'
FIREFOX = """can't access property "enable", _tooltip.default.getInstance(...) is null"""
GECKO_STACK = (
    f'enableButtonTooltip@{SCRIPT}:7020:3780\n'
    f'@{SCRIPT}:7020:13989\n'
    f'setTimeout handler*debounce/<@{SCRIPT}:295:1388\n'
    f'resize_ob<@{PAGE}:1450:1\n'
)
CHROME = "Cannot read properties of null (reading 'enable')"
V8_STACK = (
    f'TypeError: {CHROME}\n'
    f'    at Object.enableButtonTooltip ({SCRIPT}:7020:3873)\n'
    f'    at {SCRIPT}:295:1263\n'
    f'    at ResizeObserver.resize_ob ({PAGE}:1449:2)'
)


@pytest.fixture
def sent(monkeypatch):
    monkeypatch.setattr(settings, 'telegram_bot_token', 'dummy')
    monkeypatch.setattr(settings, 'telegram_chat_id', '123')
    send = AsyncMock()
    monkeypatch.setattr(telegram, '_send_telegram_message', send)
    return send


@pytest.mark.parametrize('message,stack,severity', [
    (FIREFOX, GECKO_STACK, 'error'),
    (FIREFOX.replace('_tooltip.default', 'Tooltip'), GECKO_STACK, 'warning'),
    (CHROME, V8_STACK, 'error'),
])
def test_host_rejection_stored_before_filter(monkeypatch, sent, message, stack, severity):
    conn = FakeConnection()
    monkeypatch.setattr(database, 'pool', FakePool(conn))
    monkeypatch.setattr(settings, 'api_bearer_token', 'test')
    client = TestClient(create_app(), headers={'Authorization': 'Bearer test'})
    payload = dict(message=message, stack=stack)
    data = dict(kind='unhandledrejection', severity=severity, system=dict(url=PAGE, scope='bootstrap'),
                payload=payload)
    result = client.post('/api/v2/logs/client', json=data)
    assert result.status_code == 200 and result.json() == {'ok': True}
    stored, = [args for sql, args in conn.executed if 'INSERT INTO client_logs' in sql]
    assert stored[1:3] == ('unhandledrejection', severity)
    stored_payload = json.loads(stored[9])
    assert stored_payload['message'] == message
    assert SCRIPT in stored_payload['stack']
    assert 'attempt=42' not in stored_payload['stack']
    assert stored[8] == PAGE.split('?')[0]
    sent.assert_not_awaited()
    assert not telegram._forward_cache

    # A mixed stack with the very same dedupe signature must still reach Telegram.
    payload['stack'] += '\nat chrome-extension://abc/content.js:2:1'
    assert client.post('/v2/logs/client', json=data).status_code == 200
    sent.assert_awaited_once()


@pytest.mark.asyncio
@pytest.mark.parametrize('change', [
    {'severity': 'critical'}, {'kind': 'error'}, {'url': ''}, {'url': PAGE.replace('edu.', 'fake.')},
    {'url': PAGE.replace('.ru/', '.ru.evil.org/')},
    {'stack': ''}, {'stack': None}, {'stack': 42}, {'stack': 'TypeError: ' + FIREFOX},
    {'stack': GECKO_STACK + 'unparsed frame'},
    {'stack': GECKO_STACK + 'handler@moz-extension://abc/content.js:4:2'},
    {'stack': GECKO_STACK + 'at callback (chrome-extension://abc/content.js:4:2)'},
    {'stack': GECKO_STACK + 'handler@https://other.example/file.js:4:2'},
    {'stack': GECKO_STACK.replace('edu.kpfu.ru', 'other.edu'), 'url': 'https://other.edu/'},
    {'stack': GECKO_STACK.replace('.ru/', '.ru@evil.org/')},
    {'stack': GECKO_STACK.replace('core/first.js', 'core/other.js')},
    {'stack': GECKO_STACK.replace('lib/requirejs.php', 'lib/fake.php')},
    {'stack': GECKO_STACK.replace('enableButtonTooltip', 'disableButtonTooltip')},
    {'stack': 'MooDuSh.' + GECKO_STACK},
    {'stack': f'other@{PAGE}:1:2\n' + GECKO_STACK},
    {'stack': V8_STACK + '\n    at <anonymous>', 'message': CHROME},
    {'message': FIREFOX.replace('enable', 'disable')}, {'message': 'Tooltip is null'},
    {'message': FIREFOX.replace('tooltip', 'dropdown')}, {'message': None},
])
async def test_other_alerts_forward(sent, change):
    await telegram.forward_log_to_telegram_v2(
        change.get('kind', 'unhandledrejection'),
        dict(message=change.get('message', FIREFOX), stack=change.get('stack', GECKO_STACK)),
        dict(url=change.get('url', PAGE)), {}, dict(severity=change.get('severity', 'error')),
    )
    sent.assert_awaited_once()
