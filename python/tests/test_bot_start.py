from unittest.mock import AsyncMock
from urllib.parse import parse_qs, urlsplit

import pytest
from aiogram.methods import AnswerCallbackQuery, SendMessage
from aiogram.types import Update

from app import bot
from app.database import Database
from conftest import FakeConnection, FakePool

pytestmark = pytest.mark.asyncio

SENDER = {'id': 555, 'is_bot': False, 'first_name': 'Test', 'username': 'tester'}
RELEASE = 'https://github.com/KOSFin/MooDuSh/releases/latest'


async def dispatch(**payload):
    telegram = AsyncMock()
    update = Update.model_validate({'update_id': 1, **payload}, context={'bot': telegram})
    await bot.router.propagate_event(update.event_type, update.event, bot=telegram)
    telegram.assert_awaited_once()
    return telegram.await_args.args[0]


async def start(chat_type='private'):
    return await dispatch(message={
        'message_id': 1, 'date': 1, 'from': SENDER, 'text': '/start',
        'chat': {'id': 555 if chat_type == 'private' else -123, 'type': chat_type},
    })


async def click_stats():
    answer = await dispatch(callback_query={
        'id': 'click', 'from': SENDER, 'chat_instance': '123', 'data': 'my_stats',
    })
    assert isinstance(answer, AnswerCallbackQuery)
    assert answer.callback_query_id == 'click'
    assert answer.show_alert is True
    assert 0 < len(answer.text) <= 200
    return answer.text


@pytest.mark.parametrize('registered', [True, False])
async def test_start_token_and_keyboard(monkeypatch, registered, caplog):
    user = {'api_token': 'private<&>'}
    db = AsyncMock(spec=Database)
    db.get_user_by_telegram_id.return_value = user if registered else None
    db.create_user.return_value = user
    monkeypatch.setattr(bot, '_db', db)

    reply = await start()
    db.get_user_by_telegram_id.assert_awaited_once_with(555)
    if registered:
        db.create_user.assert_not_awaited()
    else:
        db.create_user.assert_awaited_once_with(555, 'tester', 'Test')
    assert isinstance(reply, SendMessage)
    assert reply.parse_mode == 'HTML'
    assert 'MooDuSh' in reply.text and 'проверенные ответы для OpenEdu и Moodle' in reply.text
    assert '<code>private&lt;&amp;&gt;</code>' in reply.text
    assert reply.text.endswith('Скопируй токен выше и вставь его в окно расширения MooDuSh')
    assert 'private' not in caplog.text
    (download, stats), (share, news) = reply.reply_markup.inline_keyboard
    assert (download.text, download.url) == ('Скачать расширение', RELEASE)
    assert (stats.text, stats.callback_data) == ('Моя статистика', 'my_stats')
    assert (news.text, news.url) == ('Канал новостей', 'https://t.me/moodush_news')
    assert share.text == 'Поделиться'
    link = urlsplit(share.url)
    assert (link.scheme, link.netloc, link.path) == ('https', 't.me', '/share/url')
    params = parse_qs(link.query, strict_parsing=True)
    assert params['url'] == [RELEASE]
    assert 'MooDuSh' in params['text'][0] and '@moodush_news' in params['text'][0]
    assert 'private' not in str(params)


async def test_start_never_posts_a_token_to_a_group(monkeypatch):
    db = AsyncMock(spec=Database)
    monkeypatch.setattr(bot, '_db', db)
    reply = await start('supergroup')
    assert 'личном чате' in reply.text
    db.get_user_by_telegram_id.assert_not_awaited()
    db.create_user.assert_not_awaited()


@pytest.mark.parametrize('questions, correct', [(12, 9), (0, 0)])
async def test_stats_scoped_to_callback_sender(monkeypatch, questions, correct):
    def handle(method, sql, args):
        if 'FROM users' in sql:
            return {'id': 42}
        return dict(tests=1 if questions else 0, courses=0, questions=questions,
                    completions=correct, attempts=questions)

    db = Database()
    conn = FakeConnection(handle)
    db.pool = FakePool(conn)
    monkeypatch.setattr(bot, '_db', db)

    text = await click_stats()
    assert f'Вопросов: {questions}\n' in text
    assert f'Правильных ответов: {correct}\n' in text
    (lookup, sender), (stats, user) = conn.fetchrowed
    assert 'WHERE telegram_id = $1' in lookup and sender == (555,)
    assert 'WHERE ps.user_id = $1' in stats and user == (42,)
    assert 'FROM openedu_v2_attempts WHERE user_id = $1' in stats


@pytest.mark.parametrize('failure', [ConnectionError, TimeoutError])
async def test_stats_db_failure_acknowledged_without_secrets(monkeypatch, caplog, failure):
    db = AsyncMock(spec=Database)
    db.get_user_by_telegram_id.return_value = {'id': 42}
    db.get_user_public_stats.side_effect = failure('secret-database-url')
    monkeypatch.setattr(bot, '_db', db)

    text = await click_stats()
    assert 'Попробуй чуть позже' in text
    assert 'secret-database-url' not in text + caplog.text
