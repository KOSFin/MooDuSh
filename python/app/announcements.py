"""Extension announcements / news banner channel (v3.5.2+ contract)."""
from __future__ import annotations

import hashlib
import json
import logging
import re
import time
from datetime import UTC, datetime
from typing import Any
from urllib.parse import urlparse

import asyncpg
from fastapi import APIRouter, HTTPException, Request, Response
from fastapi import status as http_status
from fastapi.responses import JSONResponse
from starlette.datastructures import UploadFile as StarletteUploadFile
from starlette.formparsers import MultiPartException, MultiPartParser

from .database import database
from .runtime_rules import etag_matches
from .security import (
    ADMIN_CSRF_FIELD,
    enforce_ip_rate_limit,
    require_admin_session,
    verify_admin_csrf,
)

logger = logging.getLogger(__name__)

MAX_MEDIA_BYTES = 1_572_864  # 1.5 MiB
MAX_MULTIPART_OVERHEAD_BYTES = 65_536  # 64 KiB for boundaries and part headers
MAX_MULTIPART_BODY_BYTES = MAX_MEDIA_BYTES + MAX_MULTIPART_OVERHEAD_BYTES
MAX_PUBLIC_ANNOUNCEMENTS = 5
PUBLIC_CACHE_TTL_SECONDS = 30.0
PUBLIC_RATE_LIMIT_PER_MINUTE = 180

MEDIA_ID_RE = re.compile(r'^[a-f0-9]{16,64}$')
STRICT_SEMVER_RE = re.compile(r'^(\d+)\.(\d+)\.(\d+)$')
VALID_SEVERITIES = frozenset({'info', 'warning', 'critical'})

ANNOUNCEMENTS_SCHEMA = """
CREATE TABLE IF NOT EXISTS extension_announcement_media (
    id TEXT PRIMARY KEY,
    content_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL CHECK (size_bytes >= 1 AND size_bytes <= 1572864),
    sha256 TEXT NOT NULL,
    data BYTEA NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_announcement_media_sha256
    ON extension_announcement_media (sha256);

CREATE TABLE IF NOT EXISTS extension_announcements (
    id BIGSERIAL PRIMARY KEY,
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    severity TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'warning', 'critical')),
    image_id TEXT NULL REFERENCES extension_announcement_media(id) ON DELETE SET NULL,
    cta_label TEXT NULL,
    cta_url TEXT NULL,
    min_version TEXT NULL,
    max_version TEXT NULL,
    dismissible BOOLEAN NOT NULL DEFAULT TRUE,
    show_in_stick BOOLEAN NOT NULL DEFAULT FALSE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    priority INTEGER NOT NULL DEFAULT 100,
    starts_at TIMESTAMPTZ NULL,
    ends_at TIMESTAMPTZ NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_announcements_active_priority
    ON extension_announcements (is_active, priority DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_announcements_image_id
    ON extension_announcements (image_id) WHERE image_id IS NOT NULL;
"""

_active_cache_expires_at: float = 0.0
_active_cache_pool_id: int | None = None
_active_cache_rows: list[dict[str, Any]] | None = None
_cache_generation: int = 0

announcements_router = APIRouter()


def invalidate_announcements_cache() -> None:
    global _active_cache_expires_at, _active_cache_pool_id, _active_cache_rows, _cache_generation
    _cache_generation += 1
    _active_cache_expires_at = 0.0
    _active_cache_pool_id = None
    _active_cache_rows = None


def detect_safe_image_type(data: bytes) -> str | None:
    """Detect allowed raster image MIME strictly from magic bytes (never SVG/HTML)."""
    if not data:
        return None
    if data.startswith(b'\x89PNG\r\n\x1a\n'):
        return 'image/png'
    if data.startswith(b'\xff\xd8\xff'):
        return 'image/jpeg'
    if len(data) >= 12 and data[:4] == b'RIFF' and data[8:12] == b'WEBP':
        return 'image/webp'
    if data.startswith((b'GIF87a', b'GIF89a')):
        return 'image/gif'
    return None


def parse_strict_semver(value: str | None) -> tuple[int, int, int] | None:
    if value is None:
        return None
    text = str(value).strip()
    if not text:
        return None
    match = STRICT_SEMVER_RE.fullmatch(text)
    if not match:
        return None
    return int(match.group(1)), int(match.group(2)), int(match.group(3))


def validate_cta_url(raw_url: str) -> str:
    url = str(raw_url or '').strip()
    if len(url) > 500:
        raise ValueError('Ссылка кнопки не должна превышать 500 символов')
    if any(ch.isspace() or ord(ch) < 32 for ch in url):
        raise ValueError('Ссылка кнопки содержит недопустимые символы')
    parsed = urlparse(url)
    if parsed.scheme.lower() not in ('http', 'https'):
        raise ValueError('Ссылка кнопки должна начинаться с http:// или https://')
    if parsed.username is not None or parsed.password is not None:
        raise ValueError('Ссылка кнопки не должна содержать учётные данные (логин/пароль)')
    try:
        _ = parsed.port
    except ValueError as exc:
        raise ValueError('Укажите корректный порт в ссылке кнопки') from exc
    if not parsed.netloc or not parsed.hostname:
        raise ValueError('Укажите корректный адрес (домен) в ссылке кнопки')
    return url


def _parse_iso_datetime(value: Any, field_label: str) -> datetime | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        dt = value
    else:
        text = str(value).strip()
        if not text:
            return None
        if text.endswith(('Z', 'z')):
            text = text[:-1] + '+00:00'
        try:
            dt = datetime.fromisoformat(text)
        except ValueError as exc:
            raise ValueError(f'Некорректная дата в поле «{field_label}»') from exc
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=UTC)
    else:
        dt = dt.astimezone(UTC)
    return dt


def _format_utc(dt: datetime | None, *, include_millis: bool = False) -> str | None:
    if dt is None:
        return None
    dt = dt.replace(tzinfo=UTC) if dt.tzinfo is None else dt.astimezone(UTC)
    if include_millis:
        return f'{dt.strftime("%Y-%m-%dT%H:%M:%S")}.{dt.microsecond // 1000:03d}Z'
    return dt.replace(microsecond=0).isoformat().replace('+00:00', 'Z')


def _pick_field(payload: dict[str, Any], *names: str, default: Any = None) -> Any:
    for name in names:
        if name in payload:
            return payload[name]
    return default


def _parse_bool(value: Any, default: bool) -> bool:
    if value is None:
        return default
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return bool(value)
    text = str(value).strip().lower()
    if text in ('1', 'true', 'yes', 'on'):
        return True
    if text in ('0', 'false', 'no', 'off', ''):
        return False
    return default


def validate_announcement_payload(payload: dict[str, Any]) -> dict[str, Any]:
    if not isinstance(payload, dict):
        raise TypeError('Тело запроса должно быть JSON-объектом')

    title = str(_pick_field(payload, 'title', default='') or '').strip()
    if not title:
        raise ValueError('Укажите заголовок новости')
    if len(title) > 120:
        raise ValueError('Заголовок не должен превышать 120 символов')

    raw_body = _pick_field(payload, 'body', default='')
    body = str('' if raw_body is None else raw_body).replace('\r\n', '\n').replace('\r', '\n').strip()
    if len(body) > 600:
        raise ValueError('Текст новости не должен превышать 600 символов')

    severity = str(_pick_field(payload, 'severity', default='info') or 'info').strip().lower()
    if severity not in VALID_SEVERITIES:
        raise ValueError('Уровень важности должен быть info, warning или critical')

    raw_image_id = _pick_field(payload, 'imageId', 'image_id', default=None)
    image_id: str | None = None
    if raw_image_id is not None:
        candidate = str(raw_image_id).strip()
        if candidate:
            if not MEDIA_ID_RE.fullmatch(candidate):
                raise ValueError('Некорректный идентификатор изображения')
            image_id = candidate

    raw_cta_label = _pick_field(payload, 'ctaLabel', 'cta_label', default=None)
    raw_cta_url = _pick_field(payload, 'ctaUrl', 'cta_url', default=None)
    cta_label = str(raw_cta_label).strip() if raw_cta_label is not None else ''
    cta_url_raw = str(raw_cta_url).strip() if raw_cta_url is not None else ''
    if bool(cta_label) != bool(cta_url_raw):
        raise ValueError('Текст кнопки и ссылка должны быть заполнены вместе либо оба пусты')
    if cta_label:
        if len(cta_label) > 48:
            raise ValueError('Текст кнопки не должен превышать 48 символов')
        cta_url: str | None = validate_cta_url(cta_url_raw)
        cta_label_out: str | None = cta_label
    else:
        cta_label_out = None
        cta_url = None

    raw_min_ver = _pick_field(payload, 'minVersion', 'min_version', default=None)
    raw_max_ver = _pick_field(payload, 'maxVersion', 'max_version', default=None)
    min_version = str(raw_min_ver).strip() if raw_min_ver is not None else ''
    max_version = str(raw_max_ver).strip() if raw_max_ver is not None else ''
    min_tuple = parse_strict_semver(min_version) if min_version else None
    max_tuple = parse_strict_semver(max_version) if max_version else None
    if min_version and min_tuple is None:
        raise ValueError('Минимальная версия должна быть в формате X.Y.Z (например, 3.5.2)')
    if max_version and max_tuple is None:
        raise ValueError('Максимальная версия должна быть в формате X.Y.Z (например, 3.6.0)')
    if min_tuple is not None and max_tuple is not None and min_tuple > max_tuple:
        raise ValueError('Минимальная версия не может быть больше максимальной')

    starts_at = _parse_iso_datetime(_pick_field(payload, 'startsAt', 'starts_at', default=None), 'Начало показа')
    ends_at = _parse_iso_datetime(_pick_field(payload, 'endsAt', 'ends_at', default=None), 'Окончание показа')
    if starts_at is not None and ends_at is not None and starts_at >= ends_at:
        raise ValueError('Дата начала показа должна быть раньше даты окончания')

    raw_priority = _pick_field(payload, 'priority', default=100)
    try:
        priority = int(raw_priority if raw_priority not in (None, '') else 100)
    except (TypeError, ValueError) as exc:
        raise ValueError('Приоритет должен быть целым числом') from exc
    if priority < -10000 or priority > 10000:
        raise ValueError('Приоритет должен быть в диапазоне от -10000 до 10000')

    dismissible = _parse_bool(_pick_field(payload, 'dismissible', default=True), True)
    show_in_stick = _parse_bool(_pick_field(payload, 'showInStick', 'show_in_stick', default=False), False)
    is_active = _parse_bool(_pick_field(payload, 'isActive', 'is_active', default=True), True)

    return {
        'title': title,
        'body': body,
        'severity': severity,
        'image_id': image_id,
        'cta_label': cta_label_out,
        'cta_url': cta_url,
        'min_version': min_version or None,
        'max_version': max_version or None,
        'dismissible': dismissible,
        'show_in_stick': show_in_stick,
        'is_active': is_active,
        'priority': priority,
        'starts_at': starts_at,
        'ends_at': ends_at,
    }


def compute_announcement_status(row: dict[str, Any], now: datetime | None = None) -> str:
    current = now or datetime.now(UTC)
    if not row.get('is_active'):
        return 'disabled'
    starts_at = row.get('starts_at')
    ends_at = row.get('ends_at')
    if starts_at is not None:
        if starts_at.tzinfo is None:
            starts_at = starts_at.replace(tzinfo=UTC)
        if starts_at > current:
            return 'scheduled'
    if ends_at is not None:
        if ends_at.tzinfo is None:
            ends_at = ends_at.replace(tzinfo=UTC)
        if ends_at <= current:
            return 'expired'
    return 'active'


def serialize_public_announcement(row: dict[str, Any]) -> dict[str, Any]:
    image_id = row.get('image_id')
    return {
        'id': int(row['id']),
        'title': str(row['title']),
        'body': str(row.get('body') or ''),
        'severity': str(row['severity']),
        'imagePath': f'/api/v3/announcements/media/{image_id}' if image_id else None,
        'ctaLabel': row.get('cta_label') or None,
        'ctaUrl': row.get('cta_url') or None,
        'dismissible': bool(row['dismissible']),
        'showInStick': bool(row['show_in_stick']),
        'priority': int(row['priority']),
        'updatedAt': _format_utc(row.get('updated_at'), include_millis=True),
    }


def serialize_admin_announcement(row: dict[str, Any], now: datetime | None = None) -> dict[str, Any]:
    image_id = row.get('image_id')
    status_code = compute_announcement_status(row, now=now)
    return {
        'id': int(row['id']),
        'title': str(row['title']),
        'body': str(row.get('body') or ''),
        'severity': str(row['severity']),
        'imageId': image_id or None,
        'imagePath': f'/api/v3/announcements/media/{image_id}' if image_id else None,
        'imageContentType': row.get('media_content_type') or None,
        'imageSizeBytes': int(row['media_size_bytes']) if row.get('media_size_bytes') is not None else None,
        'ctaLabel': row.get('cta_label') or None,
        'ctaUrl': row.get('cta_url') or None,
        'minVersion': row.get('min_version') or None,
        'maxVersion': row.get('max_version') or None,
        'dismissible': bool(row['dismissible']),
        'showInStick': bool(row['show_in_stick']),
        'isActive': bool(row['is_active']),
        'priority': int(row['priority']),
        'startsAt': _format_utc(row.get('starts_at')),
        'endsAt': _format_utc(row.get('ends_at')),
        'createdAt': _format_utc(row.get('created_at')),
        'updatedAt': _format_utc(row.get('updated_at'), include_millis=True),
        'status': status_code,
    }


def _matches_version(row: dict[str, Any], client_ver: tuple[int, int, int] | None) -> bool:
    min_ver_str = row.get('min_version')
    max_ver_str = row.get('max_version')
    if not min_ver_str and not max_ver_str:
        return True
    if client_ver is None:
        return False
    min_ver = parse_strict_semver(min_ver_str) if min_ver_str else None
    max_ver = parse_strict_semver(max_ver_str) if max_ver_str else None
    if min_ver is not None and client_ver < min_ver:
        return False
    return not (max_ver is not None and client_ver > max_ver)


def _require_pool() -> asyncpg.Pool:
    pool = database.pool
    if pool is None:
        raise HTTPException(status_code=http_status.HTTP_503_SERVICE_UNAVAILABLE, detail='Database unavailable')
    return pool


async def _load_active_announcements(pool: asyncpg.Pool) -> list[dict[str, Any]]:
    global _active_cache_expires_at, _active_cache_pool_id, _active_cache_rows
    now_mono = time.monotonic()
    pool_id = id(pool)
    if (
        _active_cache_rows is not None
        and _active_cache_pool_id == pool_id
        and now_mono < _active_cache_expires_at
    ):
        return _active_cache_rows

    generation = _cache_generation
    try:
        async with pool.acquire(timeout=2) as conn:
            rows = await conn.fetch(
                """
                SELECT id, title, body, severity, image_id, cta_label, cta_url,
                       min_version, max_version, dismissible, show_in_stick,
                       is_active, priority, starts_at, ends_at, created_at, updated_at
                FROM extension_announcements
                WHERE is_active = TRUE
                ORDER BY priority DESC, id DESC
                """,
                timeout=3,
            )
    except asyncpg.UndefinedTableError as exc:
        logger.warning('Announcements schema is not initialized yet: %s', exc)
        raise HTTPException(
            status_code=http_status.HTTP_503_SERVICE_UNAVAILABLE,
            detail='Announcements storage not initialized',
        ) from exc
    except (TimeoutError, asyncpg.QueryCanceledError) as exc:
        raise HTTPException(status_code=http_status.HTTP_503_SERVICE_UNAVAILABLE, detail='Database busy') from exc

    parsed = [dict(r) for r in rows]
    # Publish to cache only if no invalidation occurred while the query was in flight.
    if _cache_generation == generation:
        _active_cache_rows = parsed
        _active_cache_pool_id = pool_id
        _active_cache_expires_at = time.monotonic() + PUBLIC_CACHE_TTL_SECONDS
    return parsed


async def list_admin_announcements(pool: asyncpg.Pool) -> dict[str, Any]:
    now = datetime.now(UTC)
    async with pool.acquire(timeout=2) as conn:
        rows = await conn.fetch(
            """
            SELECT a.id, a.title, a.body, a.severity, a.image_id, a.cta_label, a.cta_url,
                   a.min_version, a.max_version, a.dismissible, a.show_in_stick,
                   a.is_active, a.priority, a.starts_at, a.ends_at, a.created_at, a.updated_at,
                   m.content_type AS media_content_type,
                   m.size_bytes AS media_size_bytes
            FROM extension_announcements a
            LEFT JOIN extension_announcement_media m ON m.id = a.image_id
            ORDER BY a.is_active DESC, a.priority DESC, a.id DESC
            """,
            timeout=3,
        )
    items = [serialize_admin_announcement(dict(r), now=now) for r in rows]
    counts = {'total': len(items), 'active': 0, 'scheduled': 0, 'expired': 0, 'disabled': 0}
    for item in items:
        st = item['status']
        if st in counts:
            counts[st] += 1
    return {'items': items, 'counts': counts}


async def get_announcements_overview_summary(pool: asyncpg.Pool | None) -> dict[str, Any]:
    empty = {'counts': {'total': 0, 'active': 0, 'scheduled': 0, 'expired': 0, 'disabled': 0}, 'featured': None}
    if pool is None:
        return empty
    try:
        data = await list_admin_announcements(pool)
    except (asyncpg.PostgresError, TimeoutError, OSError):
        return empty
    active_items = [item for item in data['items'] if item['status'] == 'active']
    return {
        'counts': data['counts'],
        'featured': active_items[0] if active_items else (data['items'][0] if data['items'] else None),
    }


def _extract_admin_csrf(request: Request, body: dict[str, Any] | None = None) -> str:
    header_token = request.headers.get('x-csrf-token', '').strip()
    if header_token:
        return header_token
    if isinstance(body, dict) and body.get(ADMIN_CSRF_FIELD):
        return str(body[ADMIN_CSRF_FIELD]).strip()
    return ''


async def _read_bounded_multipart_file(request: Request) -> bytes:
    """Stream request body with an early hard cap before parsing multipart payload."""
    content_length = request.headers.get('content-length')
    if content_length is not None:
        try:
            declared = int(content_length.strip())
        except ValueError:
            declared = -1
        if declared > MAX_MULTIPART_BODY_BYTES:
            raise HTTPException(
                status_code=http_status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail='Размер изображения превышает 1,5 МБ',
            )

    content_type = (request.headers.get('content-type') or '').lower()
    if not content_type.startswith('multipart/form-data'):
        raise HTTPException(
            status_code=http_status.HTTP_400_BAD_REQUEST,
            detail='Ожидается multipart/form-data с полем file',
        )

    buf = bytearray()
    async for chunk in request.stream():
        if not chunk:
            continue
        if len(buf) + len(chunk) > MAX_MULTIPART_BODY_BYTES:
            raise HTTPException(
                status_code=http_status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail='Размер изображения превышает 1,5 МБ',
            )
        buf.extend(chunk)

    raw_body = bytes(buf)

    async def _bounded_stream():
        yield raw_body

    parser = MultiPartParser(
        headers=request.headers,
        stream=_bounded_stream(),
        max_files=2,
        max_fields=8,
        max_part_size=MAX_MEDIA_BYTES + 4096,
    )
    try:
        form = await parser.parse()
    except MultiPartException as exc:
        raise HTTPException(
            status_code=http_status.HTTP_400_BAD_REQUEST,
            detail=f'Некорректный multipart-запрос: {exc}',
        ) from exc

    try:
        uploaded = form.get('file')
        if not isinstance(uploaded, StarletteUploadFile):
            raise HTTPException(
                status_code=http_status.HTTP_400_BAD_REQUEST,
                detail='Поле file обязательно',
            )
        file_bytes = await uploaded.read()
    finally:
        await form.close()

    if len(file_bytes) > MAX_MEDIA_BYTES:
        raise HTTPException(
            status_code=http_status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail='Размер изображения превышает 1,5 МБ',
        )
    if not file_bytes:
        raise HTTPException(
            status_code=http_status.HTTP_400_BAD_REQUEST,
            detail='Файл изображения пуст',
        )
    return file_bytes


# ── Public Read API (Extension → paramext) ─────────────────────────

@announcements_router.get('/v3/announcements')
@announcements_router.get('/api/v3/announcements')
async def get_public_announcements(request: Request, version: str | None = None) -> Response:
    enforce_ip_rate_limit(request, 'public_announcements', PUBLIC_RATE_LIMIT_PER_MINUTE)
    pool = _require_pool()
    rows = await _load_active_announcements(pool)
    now = datetime.now(UTC)
    client_ver = parse_strict_semver(version)

    visible: list[dict[str, Any]] = []
    for row in rows:
        if compute_announcement_status(row, now=now) != 'active':
            continue
        if not _matches_version(row, client_ver):
            continue
        visible.append(serialize_public_announcement(row))
        if len(visible) >= MAX_PUBLIC_ANNOUNCEMENTS:
            break

    canonical = json.dumps(visible, ensure_ascii=False, sort_keys=True, separators=(',', ':'))
    etag = f'"{hashlib.sha256(canonical.encode("utf-8")).hexdigest()[:24]}"'
    headers = {
        'ETag': etag,
        'Cache-Control': 'public, max-age=30, must-revalidate',
    }
    if etag_matches(request.headers.get('if-none-match'), etag):
        return Response(status_code=http_status.HTTP_304_NOT_MODIFIED, headers=headers)

    return JSONResponse(
        content={
            'serverTime': _format_utc(now),
            'announcements': visible,
        },
        headers=headers,
    )


@announcements_router.get('/v3/announcements/media/{media_id}')
@announcements_router.get('/api/v3/announcements/media/{media_id}')
async def get_public_announcement_media(request: Request, media_id: str) -> Response:
    enforce_ip_rate_limit(request, 'public_announcements_media', PUBLIC_RATE_LIMIT_PER_MINUTE * 2)
    if not MEDIA_ID_RE.fullmatch(media_id):
        raise HTTPException(status_code=http_status.HTTP_404_NOT_FOUND, detail='Media not found')
    pool = _require_pool()
    try:
        async with pool.acquire(timeout=2) as conn:
            row = await conn.fetchrow(
                """
                SELECT content_type, sha256, data
                FROM extension_announcement_media
                WHERE id = $1
                """,
                media_id,
                timeout=3,
            )
    except asyncpg.UndefinedTableError as exc:
        logger.warning('Announcements media schema is not initialized yet: %s', exc)
        raise HTTPException(
            status_code=http_status.HTTP_503_SERVICE_UNAVAILABLE,
            detail='Announcements storage not initialized',
        ) from exc
    except (TimeoutError, asyncpg.QueryCanceledError) as exc:
        raise HTTPException(status_code=http_status.HTTP_503_SERVICE_UNAVAILABLE, detail='Database busy') from exc

    if not row:
        raise HTTPException(status_code=http_status.HTTP_404_NOT_FOUND, detail='Media not found')

    etag = f'"{row["sha256"]}"'
    headers = {
        'Cache-Control': 'public, max-age=31536000, immutable',
        'ETag': etag,
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Content-Disposition': 'inline',
    }
    if etag_matches(request.headers.get('if-none-match'), etag):
        return Response(status_code=http_status.HTTP_304_NOT_MODIFIED, headers=headers)

    return Response(
        content=bytes(row['data']),
        media_type=str(row['content_type']),
        headers=headers,
    )


# ── Admin CRUD API ─────────────────────────────────────────────────

@announcements_router.get('/api/admin/announcements')
async def api_admin_list_announcements(request: Request) -> JSONResponse:
    require_admin_session(request)
    pool = _require_pool()
    data = await list_admin_announcements(pool)
    return JSONResponse(data)


@announcements_router.post('/api/admin/announcements/media')
async def api_admin_upload_announcement_media(request: Request) -> JSONResponse:
    require_admin_session(request)
    verify_admin_csrf(request, _extract_admin_csrf(request))
    pool = _require_pool()

    raw_bytes = await _read_bounded_multipart_file(request)
    content_type = detect_safe_image_type(raw_bytes)
    if content_type is None:
        raise HTTPException(
            status_code=http_status.HTTP_400_BAD_REQUEST,
            detail='Разрешены только PNG, JPEG, WEBP и GIF (проверка по заголовку файла)',
        )

    sha256 = hashlib.sha256(raw_bytes).hexdigest()
    media_id = sha256[:32]
    size_bytes = len(raw_bytes)

    async with pool.acquire(timeout=2) as conn:
        existing = await conn.fetchrow(
            'SELECT id, content_type, size_bytes FROM extension_announcement_media WHERE sha256 = $1',
            sha256,
        )
        if existing:
            media_id = str(existing['id'])
            content_type = str(existing['content_type'])
            size_bytes = int(existing['size_bytes'])
        else:
            await conn.execute(
                """
                INSERT INTO extension_announcement_media (id, content_type, size_bytes, sha256, data)
                VALUES ($1, $2, $3, $4, $5)
                ON CONFLICT (sha256) DO NOTHING
                """,
                media_id,
                content_type,
                size_bytes,
                sha256,
                raw_bytes,
            )
            saved = await conn.fetchrow(
                'SELECT id, content_type, size_bytes FROM extension_announcement_media WHERE sha256 = $1',
                sha256,
            )
            if saved:
                media_id = str(saved['id'])
                content_type = str(saved['content_type'])
                size_bytes = int(saved['size_bytes'])

    return JSONResponse(
        {
            'id': media_id,
            'imagePath': f'/api/v3/announcements/media/{media_id}',
            'contentType': content_type,
            'sizeBytes': size_bytes,
        },
        status_code=http_status.HTTP_201_CREATED,
    )


@announcements_router.post('/api/admin/announcements')
async def api_admin_create_announcement(request: Request) -> JSONResponse:
    require_admin_session(request)
    try:
        raw_body = await request.json()
    except (json.JSONDecodeError, ValueError, TypeError) as exc:
        raise HTTPException(status_code=http_status.HTTP_400_BAD_REQUEST, detail=f'Некорректный JSON: {exc}') from exc

    verify_admin_csrf(request, _extract_admin_csrf(request, raw_body if isinstance(raw_body, dict) else None))
    try:
        cleaned = validate_announcement_payload(raw_body)
    except (ValueError, TypeError) as exc:
        raise HTTPException(status_code=http_status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc

    pool = _require_pool()
    async with pool.acquire(timeout=2) as conn:
        try:
            row = await conn.fetchrow(
                """
                INSERT INTO extension_announcements (
                    title, body, severity, image_id, cta_label, cta_url,
                    min_version, max_version, dismissible, show_in_stick,
                    is_active, priority, starts_at, ends_at
                )
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
                RETURNING id, title, body, severity, image_id, cta_label, cta_url,
                          min_version, max_version, dismissible, show_in_stick,
                          is_active, priority, starts_at, ends_at, created_at, updated_at
                """,
                cleaned['title'],
                cleaned['body'],
                cleaned['severity'],
                cleaned['image_id'],
                cleaned['cta_label'],
                cleaned['cta_url'],
                cleaned['min_version'],
                cleaned['max_version'],
                cleaned['dismissible'],
                cleaned['show_in_stick'],
                cleaned['is_active'],
                cleaned['priority'],
                cleaned['starts_at'],
                cleaned['ends_at'],
            )
        except asyncpg.ForeignKeyViolationError as exc:
            raise HTTPException(
                status_code=http_status.HTTP_400_BAD_REQUEST,
                detail='Указанное изображение не найдено на сервере',
            ) from exc
        media_meta = None
        if row and row['image_id']:
            media_meta = await conn.fetchrow(
                'SELECT content_type, size_bytes FROM extension_announcement_media WHERE id = $1',
                row['image_id'],
            )

    invalidate_announcements_cache()
    result_row = dict(row)
    if media_meta:
        result_row['media_content_type'] = media_meta['content_type']
        result_row['media_size_bytes'] = media_meta['size_bytes']
    return JSONResponse(serialize_admin_announcement(result_row), status_code=http_status.HTTP_201_CREATED)


@announcements_router.put('/api/admin/announcements/{announcement_id}')
async def api_admin_update_announcement(request: Request, announcement_id: int) -> JSONResponse:
    require_admin_session(request)
    try:
        raw_body = await request.json()
    except (json.JSONDecodeError, ValueError, TypeError) as exc:
        raise HTTPException(status_code=http_status.HTTP_400_BAD_REQUEST, detail=f'Некорректный JSON: {exc}') from exc

    verify_admin_csrf(request, _extract_admin_csrf(request, raw_body if isinstance(raw_body, dict) else None))
    try:
        cleaned = validate_announcement_payload(raw_body)
    except (ValueError, TypeError) as exc:
        raise HTTPException(status_code=http_status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc

    pool = _require_pool()
    async with pool.acquire(timeout=2) as conn, conn.transaction():
        try:
            row = await conn.fetchrow(
                """
                UPDATE extension_announcements
                SET title = $2,
                    body = $3,
                    severity = $4,
                    image_id = $5,
                    cta_label = $6,
                    cta_url = $7,
                    min_version = $8,
                    max_version = $9,
                    dismissible = $10,
                    show_in_stick = $11,
                    is_active = $12,
                    priority = $13,
                    starts_at = $14,
                    ends_at = $15,
                    updated_at = GREATEST(NOW(), updated_at + INTERVAL '1 millisecond')
                WHERE id = $1
                RETURNING id, title, body, severity, image_id, cta_label, cta_url,
                          min_version, max_version, dismissible, show_in_stick,
                          is_active, priority, starts_at, ends_at, created_at, updated_at
                """,
                announcement_id,
                cleaned['title'],
                cleaned['body'],
                cleaned['severity'],
                cleaned['image_id'],
                cleaned['cta_label'],
                cleaned['cta_url'],
                cleaned['min_version'],
                cleaned['max_version'],
                cleaned['dismissible'],
                cleaned['show_in_stick'],
                cleaned['is_active'],
                cleaned['priority'],
                cleaned['starts_at'],
                cleaned['ends_at'],
            )
        except asyncpg.ForeignKeyViolationError as exc:
            raise HTTPException(
                status_code=http_status.HTTP_400_BAD_REQUEST,
                detail='Указанное изображение не найдено на сервере',
            ) from exc
        if not row:
            raise HTTPException(status_code=http_status.HTTP_404_NOT_FOUND, detail='Новость не найдена')
        media_meta = None
        if row['image_id']:
            media_meta = await conn.fetchrow(
                'SELECT content_type, size_bytes FROM extension_announcement_media WHERE id = $1',
                row['image_id'],
            )

    invalidate_announcements_cache()
    result_row = dict(row)
    if media_meta:
        result_row['media_content_type'] = media_meta['content_type']
        result_row['media_size_bytes'] = media_meta['size_bytes']
    return JSONResponse(serialize_admin_announcement(result_row))


@announcements_router.post('/api/admin/announcements/{announcement_id}/toggle')
async def api_admin_toggle_announcement(request: Request, announcement_id: int) -> JSONResponse:
    require_admin_session(request)
    body: dict[str, Any] | None = None
    if (request.headers.get('content-type') or '').lower().startswith('application/json'):
        try:
            parsed = await request.json()
            if isinstance(parsed, dict):
                body = parsed
        except (json.JSONDecodeError, ValueError, TypeError):
            body = None
    verify_admin_csrf(request, _extract_admin_csrf(request, body))

    pool = _require_pool()
    async with pool.acquire(timeout=2) as conn:
        row = await conn.fetchrow(
            """
            UPDATE extension_announcements
            SET is_active = NOT is_active,
                updated_at = GREATEST(NOW(), updated_at + INTERVAL '1 millisecond')
            WHERE id = $1
            RETURNING id, title, body, severity, image_id, cta_label, cta_url,
                      min_version, max_version, dismissible, show_in_stick,
                      is_active, priority, starts_at, ends_at, created_at, updated_at
            """,
            announcement_id,
        )
        if not row:
            raise HTTPException(status_code=http_status.HTTP_404_NOT_FOUND, detail='Новость не найдена')
        media_meta = None
        if row['image_id']:
            media_meta = await conn.fetchrow(
                'SELECT content_type, size_bytes FROM extension_announcement_media WHERE id = $1',
                row['image_id'],
            )

    invalidate_announcements_cache()
    result_row = dict(row)
    if media_meta:
        result_row['media_content_type'] = media_meta['content_type']
        result_row['media_size_bytes'] = media_meta['size_bytes']
    return JSONResponse(serialize_admin_announcement(result_row))


@announcements_router.delete('/api/admin/announcements/{announcement_id}')
async def api_admin_delete_announcement(request: Request, announcement_id: int) -> JSONResponse:
    require_admin_session(request)
    verify_admin_csrf(request, _extract_admin_csrf(request))

    pool = _require_pool()
    async with pool.acquire(timeout=2) as conn:
        deleted_id = await conn.fetchval(
            'DELETE FROM extension_announcements WHERE id = $1 RETURNING id',
            announcement_id,
        )
        if deleted_id is None:
            raise HTTPException(status_code=http_status.HTTP_404_NOT_FOUND, detail='Новость не найдена')

    invalidate_announcements_cache()
    return JSONResponse({'ok': True, 'deleted': True, 'id': announcement_id})
