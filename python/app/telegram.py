from __future__ import annotations

import asyncio
import json
import logging
import re
import time
from typing import Any, Coroutine

import httpx

from .config import settings

logger = logging.getLogger(__name__)


def _should_forward(kind: str) -> bool:
    lowered = kind.lower()
    return 'error' in lowered or 'exception' in lowered or 'rejection' in lowered


_SECRET_RE = re.compile(
    r'(authorization|x-api-token|api[_-]?token|bearer|cookie|password)'
    r'(["\':=\s]+(?:(?:bearer|basic|token)\s+)?)([^"\',\s}]+)',
    re.IGNORECASE,
)
_forward_cache: dict[str, float] = {}
_forward_cache_last_cleanup: float = 0.0
_FORWARD_CACHE_TTL_DEFAULT = 60
_FORWARD_CACHE_MAX_KEYS = 5000

_background_tasks: set[asyncio.Task[Any]] = set()
_http_client: httpx.AsyncClient | None = None
_http_client_proxy: str | None = None


def _redact(value: Any) -> str:
    text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, default=str)
    text = _SECRET_RE.sub(r'\1=<redacted>', text)
    if len(text) > 2200:
        text = text[:2200] + '... <truncated>'
    return text


def cleanup_forward_cache(now: float | None = None, ttl: int = _FORWARD_CACHE_TTL_DEFAULT) -> int:
    global _forward_cache_last_cleanup
    current = time.monotonic() if now is None else now
    cutoff = current - max(1, ttl)
    removed = 0
    for key in list(_forward_cache.keys()):
        if _forward_cache.get(key, 0.0) <= cutoff:
            _forward_cache.pop(key, None)
            removed += 1
    if len(_forward_cache) > _FORWARD_CACHE_MAX_KEYS:
        oldest = sorted(_forward_cache.items(), key=lambda item: item[1])
        for key, _ in oldest[: len(_forward_cache) - _FORWARD_CACHE_MAX_KEYS]:
            _forward_cache.pop(key, None)
            removed += 1
    _forward_cache_last_cleanup = current
    return removed


def _dedupe(key: str, ttl: int = _FORWARD_CACHE_TTL_DEFAULT) -> bool:
    now = time.monotonic()
    if (
        now - _forward_cache_last_cleanup >= max(30, ttl)
        or len(_forward_cache) > _FORWARD_CACHE_MAX_KEYS
    ):
        cleanup_forward_cache(now=now, ttl=ttl)
    last = _forward_cache.get(key, 0.0)
    if last > 0.0 and now - last < ttl:
        return True
    _forward_cache[key] = now
    return False


async def _get_http_client() -> httpx.AsyncClient:
    global _http_client, _http_client_proxy
    proxy_url = settings.telegram_proxy_url or None
    if _http_client is not None and not _http_client.is_closed and _http_client_proxy == proxy_url:
        return _http_client
    if _http_client is not None and not _http_client.is_closed:
        await _http_client.aclose()
    client_kwargs: dict[str, Any] = {'timeout': 5.0}
    if proxy_url:
        client_kwargs['proxy'] = proxy_url
    _http_client = httpx.AsyncClient(**client_kwargs)
    _http_client_proxy = proxy_url
    return _http_client


async def close_telegram_http_client() -> None:
    global _http_client, _http_client_proxy
    if _http_client is not None and not _http_client.is_closed:
        await _http_client.aclose()
    _http_client = None
    _http_client_proxy = None


async def _send_telegram_message(text: str, *, context_label: str) -> bool:
    body: dict[str, Any] = {
        'chat_id': settings.telegram_chat_id,
        'text': text,
        'disable_web_page_preview': True,
    }
    if settings.telegram_topic_id > 0:
        body['message_thread_id'] = settings.telegram_topic_id

    url = f"https://api.telegram.org/bot{settings.telegram_bot_token}/sendMessage"
    try:
        http_client = await _get_http_client()
        response = await http_client.post(url, json=body)
        if response.status_code >= 400:
            logger.warning(
                'Telegram forward failed (%s): status=%s body=%s',
                context_label,
                response.status_code,
                response.text[:300],
            )
            return False
        return True
    except Exception as exc:
        logger.warning('Telegram forward exception (%s): %s', context_label, exc)
        return False


def _on_task_done(task: asyncio.Task[Any]) -> None:
    _background_tasks.discard(task)
    if task.cancelled():
        return
    try:
        exc = task.exception()
    except Exception:
        return
    if exc is not None:
        logger.warning('Telegram background task failed: %s', exc)


def _spawn_task(coro: Coroutine[Any, Any, Any]) -> asyncio.Task[Any]:
    task = asyncio.create_task(coro)
    _background_tasks.add(task)
    task.add_done_callback(_on_task_done)
    return task


async def forward_log_to_telegram(kind: str, payload: dict, system: dict) -> None:
    if not _should_forward(kind):
        return

    if not settings.telegram_bot_token or not settings.telegram_chat_id:
        return

    signature = '|'.join([
        'v1',
        str(kind or ''),
        str(system.get('scope') or ''),
        str(payload.get('message') or payload.get('error') or '')[:160],
    ])
    if _dedupe(signature):
        return

    text = (
        f"MooDuSh log: {kind}\n"
        f"scope: {system.get('scope', 'unknown')}\n"
        f"url: {system.get('url', 'n/a')}\n"
        f"payload: {_redact(payload)}"
    )
    await _send_telegram_message(text, context_label=f'v1:{kind}')


def spawn_forward(kind: str, payload: dict, system: dict) -> asyncio.Task[Any]:
    return _spawn_task(forward_log_to_telegram(kind, payload, system))


async def forward_log_to_telegram_v2(kind: str, payload: dict, system: dict, client: dict, actor: dict) -> None:
    if not _should_forward(kind) and str(actor.get('severity') or '') not in {'error', 'critical'}:
        return
    if not settings.telegram_bot_token or not settings.telegram_chat_id:
        return

    signature = '|'.join([
        str(actor.get('user_id') or 'anonymous'),
        str(kind or ''),
        str(system.get('scope') or ''),
        str(payload.get('message') or payload.get('error') or '')[:160],
    ])
    if _dedupe(signature):
        return

    text = (
        f"MooDuSh V2 log: {kind}\n"
        f"severity: {actor.get('severity', 'error')}\n"
        f"user_id: {actor.get('user_id', 'anonymous')} ({actor.get('auth_type', 'unknown')})\n"
        f"platform: {client.get('platform', system.get('platform', 'unknown'))}\n"
        f"extension: {client.get('extensionVersion', 'unknown')} build={client.get('buildId', 'unknown')}\n"
        f"parser: {client.get('parserVersion', 'unknown')}\n"
        f"scope: {system.get('scope', 'unknown')}\n"
        f"url: {system.get('url', 'n/a')}\n"
        f"payload: {_redact(payload)}"
    )
    await _send_telegram_message(text, context_label=f'v2:{kind}')


def spawn_forward_v2(kind: str, payload: dict, system: dict, client: dict, actor: dict) -> asyncio.Task[Any]:
    return _spawn_task(forward_log_to_telegram_v2(kind, payload, system, client, actor))
