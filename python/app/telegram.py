from __future__ import annotations

import asyncio
import json
import logging
import re
import time
from typing import Any, Coroutine
from urllib.parse import urlsplit

import httpx

from .config import settings
from .lms_privacy import redact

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
    if isinstance(value, str):
        # Gecko uses function@URL in stack traces. Protect that delimiter from the email matcher.
        text = re.sub(r'@(?=https?://)', ' @ ', value)
        text = _LOG_IDENTIFIER.sub(r'\1=<redacted>', text)
        text = redact(_SECRET_RE.sub(r'\1=<redacted>', text))
        text = re.sub(r' @ (?=https?://)', '@', text).replace('[redacted]', '<redacted>')
    else:
        text = json.dumps(sanitize_log(value), ensure_ascii=False, default=str)
    if len(text) > 2200:
        text = text[:2200] + '... <truncated>'
    return text


_LOG_IDENTIFIER = re.compile(
    r'\b(user[_-]?id|attempt(?:[_-]?id)?|x-install-id|session[_-]?id)\s*[:=]\s*[^,;\s]+', re.IGNORECASE,
)
_PRIVATE_FIELD = re.compile(
    r'token|secret|password|cookie|authorization|api[_-]?key|session[_-]?id|install[_-]?id|'
    r'email|phone|full[_-]?name|first[_-]?name|last[_-]?name|user[_-]?(?:name|id)|attempt(?:[_-]?id)?$',
    re.IGNORECASE,
)
_LOG_URL = re.compile(r'https?://[^\s"\'<>()]+', re.IGNORECASE)


def _is_opaque_script_error(payload: dict) -> bool:
    return (str(payload.get('message') or '').strip() == 'Script error.'
            and not any(str(payload.get(key) or '').strip() for key in ('stack', 'source', 'filename'))
            and all(payload.get(key) in (None, '', 0, '0') for key in ('line', 'column', 'lineno', 'colno', 'col')))


def _log_url(value: Any) -> str:
    try:
        parts = urlsplit(str(value or ''))
        if parts.scheme not in ('http', 'https', 'chrome-extension', 'moz-extension') or not parts.hostname:
            return ''
        return _redact(f"{parts.scheme}://{parts.netloc.rsplit('@', 1)[-1]}{parts.path}")
    except ValueError:
        return ''


def sanitize_log(value: Any, depth: int = 0) -> Any:
    if depth > 16:
        return '<redacted>'
    if isinstance(value, dict):
        return {sanitize_log(str(k), depth + 1): (
            '<redacted>' if _PRIVATE_FIELD.search(str(k)) else
            _log_url(v) if str(k).lower() in ('url', 'href') else sanitize_log(v, depth + 1)
        ) for k, v in value.items()}
    if isinstance(value, list):
        return [sanitize_log(v, depth + 1) for v in value]
    if isinstance(value, str):
        return _redact(_LOG_URL.sub(lambda m: _log_url(m[0]), value))
    return value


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
    if _is_opaque_script_error(payload):
        return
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
        f"url: {_log_url(system.get('url')) or 'n/a'}\n"
        f"payload: {_redact(payload)}"
    )
    await _send_telegram_message(text, context_label=f'v1:{kind}')


def spawn_forward(kind: str, payload: dict, system: dict) -> asyncio.Task[Any]:
    return _spawn_task(forward_log_to_telegram(kind, payload, system))


_KPFU_ORIGIN = 'https://edu.kpfu.ru/'
_TOOLTIP_ERROR = re.compile(
    r"""can't access property "enable", (?:_tooltip\.default|Tooltip)\.getInstance\(\.\.\.\) is null"""
    r"|Cannot read properties of null \(reading 'enable'\)"
)
_DRAWER_SCRIPT = re.compile(r'lib/requirejs\.php/[0-9]+/core/first\.js')
# Gecko uses name@location, V8 uses "at name (location)" or "at location".
_STACK_LOCATION = r'https://[^\s()]+:[0-9]+:[0-9]+'
_GECKO_FRAME = re.compile(rf'([^@:]*)@({_STACK_LOCATION})')
_V8_FRAME = re.compile(rf'at ([^():]+) \(({_STACK_LOCATION})\)')
_V8_ANONYMOUS = re.compile(rf'at ({_STACK_LOCATION})')


def _kpfu_drawer_rejection(payload: dict, system: dict) -> bool:
    url, message, stack = system.get('url'), payload.get('message'), payload.get('stack')
    if not all(isinstance(value, str) for value in (url, message, stack)):
        return False
    if not url.startswith(_KPFU_ORIGIN) or not _TOOLTIP_ERROR.fullmatch(message):
        return False

    lines = stack.strip().splitlines()
    if lines and lines[0].strip() == f'TypeError: {message}':
        lines.pop(0)
    if not lines:
        return False
    for index, line in enumerate(lines):
        line = line.strip()
        # Never discard unrecognized frames or accept nested locations.
        if line.count('://') != 1:
            return False
        frame = _GECKO_FRAME.fullmatch(line) or _V8_FRAME.fullmatch(line)
        if frame:
            name, location = frame.groups()
        elif anonymous := _V8_ANONYMOUS.fullmatch(line):
            name, location = '', anonymous[1]
        else:
            return False
        if not location.startswith(_KPFU_ORIGIN):
            return False
        if index == 0:
            path = location[len(_KPFU_ORIGIN):].rsplit(':', 2)[0]
            if name not in {'enableButtonTooltip', 'Object.enableButtonTooltip'}:
                return False
            if not _DRAWER_SCRIPT.fullmatch(path):
                return False
    return True


async def forward_log_to_telegram_v2(kind: str, payload: dict, system: dict, client: dict, actor: dict) -> None:
    if _is_opaque_script_error(payload):
        return
    if not _should_forward(kind) and str(actor.get('severity') or '') not in {'error', 'critical'}:
        return
    if not settings.telegram_bot_token or not settings.telegram_chat_id:
        return

    if (kind == 'unhandledrejection' and actor.get('severity') != 'critical'
            and _kpfu_drawer_rejection(payload, system)):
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
        f"url: {_log_url(system.get('url')) or 'n/a'}\n"
        f"payload: {_redact(payload)}"
    )
    await _send_telegram_message(text, context_label=f'v2:{kind}')


def spawn_forward_v2(kind: str, payload: dict, system: dict, client: dict, actor: dict) -> asyncio.Task[Any]:
    return _spawn_task(forward_log_to_telegram_v2(kind, payload, system, client, actor))
