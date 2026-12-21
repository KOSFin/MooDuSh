from __future__ import annotations

import asyncio
import logging
from html import escape
from typing import TYPE_CHECKING, Any
from urllib.parse import quote, urlencode

from aiogram import Bot, Dispatcher, F, Router
from aiogram.client.session.aiohttp import AiohttpSession
from aiogram.exceptions import TelegramForbiddenError, TelegramNetworkError, TelegramServerError
from aiogram.filters import Command
from aiogram.types import CallbackQuery, InlineKeyboardButton, InlineKeyboardMarkup, Message

from .config import settings

if TYPE_CHECKING:
    from .database import Database

logger = logging.getLogger(__name__)

RELEASE_URL = 'https://github.com/KOSFin/MooDuSh/releases/latest'
SHARE_URL = 'https://t.me/share/url?' + urlencode({
    'url': RELEASE_URL,
    'text': 'Попробуй MooDuSh — проверенные ответы для OpenEdu и Moodle. Новости — @moodush_news',
}, quote_via=quote)

START_KEYBOARD = InlineKeyboardMarkup(inline_keyboard=[
    [
        InlineKeyboardButton(text='Скачать расширение', url=RELEASE_URL),
        InlineKeyboardButton(text='Моя статистика', callback_data='my_stats'),
    ],
    [
        InlineKeyboardButton(text='Поделиться', url=SHARE_URL),
        InlineKeyboardButton(text='Канал новостей', url='https://t.me/moodush_news'),
    ],
])

router = Router()
_db: Database | None = None
_bot: Bot | None = None
_polling_task: asyncio.Task | None = None


def _set_db(db: Database) -> None:
    global _db
    _db = db


async def _safe_answer(message: Message, text: str, **kwargs: Any) -> bool:
    try:
        await message.answer(text, **kwargs)
        return True
    except (ConnectionError, TimeoutError, TelegramNetworkError, TelegramServerError) as exc:
        logger.warning('Telegram delivery failed type=%s', type(exc).__name__)
        return False
    except TelegramForbiddenError:
        tg_id = message.from_user.id if message.from_user else 'unknown'
        logger.warning('Telegram user %s blocked the bot during answer', tg_id)
        return False


async def _safe_edit_text(callback: CallbackQuery, text: str, **kwargs: Any) -> bool:
    try:
        if callback.message:
            await callback.message.edit_text(text, **kwargs)
        return True
    except (ConnectionError, TimeoutError, TelegramNetworkError, TelegramServerError) as exc:
        logger.warning('Telegram delivery failed type=%s', type(exc).__name__)
        return False
    except TelegramForbiddenError:
        tg_id = callback.from_user.id if callback.from_user else 'unknown'
        logger.warning('Telegram user %s blocked the bot during edit_text', tg_id)
        return False


async def _safe_callback_answer(callback: CallbackQuery, text: str | None = None, **kwargs: Any) -> bool:
    try:
        if text is None:
            await callback.answer(**kwargs)
        else:
            await callback.answer(text, **kwargs)
        return True
    except (ConnectionError, TimeoutError, TelegramNetworkError, TelegramServerError) as exc:
        logger.warning('Telegram delivery failed type=%s', type(exc).__name__)
        return False
    except TelegramForbiddenError:
        tg_id = callback.from_user.id if callback.from_user else 'unknown'
        logger.warning('Telegram user %s blocked the bot during callback.answer', tg_id)
        return False


# ── Handlers ───────────────────────────────────────────────────────

@router.message(Command('start'))
async def cmd_start(message: Message) -> None:
    assert _db is not None
    if message.chat.type != 'private':
        await _safe_answer(message, 'Чтобы получить личный токен, напиши мне /start в личном чате.')
        return

    tg_id = message.from_user.id
    username = message.from_user.username or ''
    first_name = message.from_user.first_name or ''

    user = await _db.get_user_by_telegram_id(tg_id)
    if not user:
        user = await _db.create_user(tg_id, username, first_name)

    await _safe_answer(
        message,
        "Привет! Я бот <b>MooDuSh</b>.\nРасширение показывает проверенные ответы для OpenEdu и Moodle.\n\n"
        f"Твой личный токен:\n<code>{escape(user['api_token'])}</code>\n\n"
        "Скопируй токен выше и вставь его в окно расширения MooDuSh",
        parse_mode='HTML',
        reply_markup=START_KEYBOARD,
    )


@router.callback_query(F.data == 'my_stats')
async def cb_my_stats(callback: CallbackQuery) -> None:
    try:
        # Keep the callback responsive even if the connection pool stalls.
        async with asyncio.timeout(3):
            assert _db is not None
            user = await _db.get_user_by_telegram_id(callback.from_user.id)
            stats = await _db.get_user_public_stats(user['id'] if user else None)
    except Exception:
        logger.warning('Telegram personal statistics unavailable')
        text = 'Не удалось загрузить статистику. Попробуй чуть позже.'
    else:
        text = (
            "Твоя статистика в OpenEdu\n\n"
            f"Тестов: {stats['tests']}\n"
            f"Вопросов: {stats['questions']}\n"
            f"Правильных ответов: {stats['completions']}\n"
            f"Попыток: {stats['attempts']}"
        )
    await _safe_callback_answer(callback, text, show_alert=True)


@router.message(Command('token'))
async def cmd_token(message: Message) -> None:
    assert _db is not None
    user = await _db.get_user_by_telegram_id(message.from_user.id)
    if not user:
        await _safe_answer(message, "Вы не зарегистрированы. Отправьте /start")
        return

    kb = InlineKeyboardMarkup(inline_keyboard=[
        [InlineKeyboardButton(text='Перегенерировать токен', callback_data='regen_token')],
    ])
    await _safe_answer(
        message,
        f"Ваш текущий токен:\n<code>{user['api_token']}</code>",
        parse_mode='HTML',
        reply_markup=kb,
    )


@router.callback_query(F.data == 'regen_token')
async def cb_regen_token(callback: CallbackQuery) -> None:
    assert _db is not None
    user = await _db.get_user_by_telegram_id(callback.from_user.id)
    if not user:
        await _safe_callback_answer(callback, 'Вы не зарегистрированы', show_alert=True)
        return

    new_token = await _db.regenerate_user_token(user['id'])
    await _safe_edit_text(
        callback,
        f"Токен обновлён!\n\nНовый токен:\n<code>{new_token}</code>\n\n"
        f"Старый токен больше не работает. Обновите его в расширении.",
        parse_mode='HTML',
    )
    await _safe_callback_answer(callback)


@router.message(Command('stats'))
async def cmd_stats(message: Message) -> None:
    assert _db is not None
    stats = await _db.get_user_stats(message.from_user.id)
    lines = ["Ваша статистика (OpenEdu):\n"]
    if stats.get('courses', 0) or stats.get('source') == 'v2':
        lines.append(f"Курсов: <b>{stats.get('courses', 0)}</b>")
    lines.append(f"Тестов: <b>{stats.get('tests', 0)}</b>")
    lines.append(f"Вопросов: <b>{stats.get('questions', 0)}</b>")
    lines.append(f"Правильных: <b>{stats.get('completions', 0)}</b>")
    if stats.get('attempts', 0) or stats.get('source') == 'v2':
        lines.append(f"Попыток: <b>{stats.get('attempts', 0)}</b>")
    if stats.get('source') == 'v1_fallback':
        lines.append("\n<i>Показаны данные из архивной базы V1.</i>")
    await _safe_answer(message, "\n".join(lines), parse_mode='HTML')


@router.message(Command('help'))
async def cmd_help(message: Message) -> None:
    await _safe_answer(
        message,
        "<b>MooDuSh — расширение для OpenEdu</b>\n\n"
        "<b>Команды:</b>\n"
        "/start — Регистрация и получение токена\n"
        "/token — Показать текущий токен\n"
        "/stats — Ваша статистика\n"
        "/help — Эта справка\n\n"
        "<b>Настройка расширения:</b>\n"
        "1. Установите и откройте расширение MooDuSh\n"
        "2. Нажмите на раздел «Настройки API» внизу страницы\n"
        "3. Перейдите в раздел OpenEdu\n"
        "4. Вставьте токен из /token в поле «Bearer токен»\n"
        "5. Нажмите «Проверить API»\n\n"
        "После этого расширение будет собирать и показывать статистику ответов.",
        parse_mode='HTML',
    )


# ── Lifecycle ──────────────────────────────────────────────────────

async def start_bot(db: Database) -> None:
    global _bot, _polling_task
    _set_db(db)

    if not settings.telegram_bot_token:
        logger.info('TELEGRAM_BOT_TOKEN not set, bot disabled')
        return

    if settings.telegram_proxy_url:
        _bot = Bot(
            token=settings.telegram_bot_token,
            session=AiohttpSession(proxy=settings.telegram_proxy_url),
        )
        logger.info('Telegram bot proxy enabled')
    else:
        _bot = Bot(token=settings.telegram_bot_token)

    dp = Dispatcher()
    dp.include_router(router)

    async def _poll() -> None:
        try:
            await dp.start_polling(_bot, handle_signals=False)
        except asyncio.CancelledError:
            pass
        except Exception:
            logger.exception('Bot polling failed')

    _polling_task = asyncio.create_task(_poll())
    logger.info('Telegram bot polling started')


async def stop_bot() -> None:
    global _polling_task, _bot
    if _polling_task and not _polling_task.done():
        _polling_task.cancel()
        try:
            await _polling_task
        except asyncio.CancelledError:
            pass
    if _bot:
        await _bot.session.close()
    _polling_task = None
    _bot = None
    logger.info('Telegram bot stopped')
