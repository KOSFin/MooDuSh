from __future__ import annotations

import hmac
import ipaddress
import secrets
import time
from collections import OrderedDict, deque
from typing import TYPE_CHECKING, Optional

from fastapi import Header, HTTPException, Request, status
from itsdangerous import BadSignature, SignatureExpired, URLSafeTimedSerializer

from . import devices
from .config import settings

if TYPE_CHECKING:
    from .database import Database

_db: Database | None = None
_signer: URLSafeTimedSerializer | None = None
_rate_buckets: dict[str, list[float]] = {}
_lms_site_buckets: OrderedDict[str, deque[float]] = OrderedDict()
_rate_buckets_last_cleanup: float = 0.0

RATE_WINDOW_SECONDS = 60
RATE_CLEANUP_INTERVAL_SECONDS = 60.0
RATE_BUCKETS_MAX_KEYS = 20000
LMS_SITE_BUCKETS_MAX_KEYS = 4096

ADMIN_COOKIE = 'paramext_admin'
ADMIN_MAX_AGE = 86400  # 24 hours
ADMIN_CSRF_FIELD = 'csrf_token'


def set_database_ref(db: Database) -> None:
    global _db
    _db = db


def _get_signer() -> URLSafeTimedSerializer:
    global _signer
    if _signer is None:
        secret = settings.admin_secret_key
        if not secret or secret == 'change-me-admin-secret':
            secret = settings.admin_token
        _signer = URLSafeTimedSerializer(secret)
    return _signer


def _parse_ip(value: str) -> ipaddress.IPv4Address | ipaddress.IPv6Address | None:
    text = str(value or '').strip()
    if not text:
        return None
    try:
        return ipaddress.ip_address(text)
    except ValueError:
        return None


_DEFAULT_PROXY_NETWORKS = (
    ipaddress.ip_network('10.0.0.0/8'),
    ipaddress.ip_network('172.16.0.0/12'),
    ipaddress.ip_network('192.168.0.0/16'),
    ipaddress.ip_network('127.0.0.0/8'),
    ipaddress.ip_network('169.254.0.0/16'),
    ipaddress.ip_network('::1/128'),
    ipaddress.ip_network('fc00::/7'),
    ipaddress.ip_network('fe80::/10'),
)


def _is_trusted_proxy_host(host: str) -> bool:
    configured = [
        part.strip()
        for part in str(settings.trusted_proxy_ips or '').split(',')
        if part.strip()
    ]
    if '*' in configured:
        return True
    ip = _parse_ip(host)
    if ip is None:
        return False
    for entry in configured:
        try:
            if '/' in entry:
                if ip in ipaddress.ip_network(entry, strict=False):
                    return True
            else:
                if ip == ipaddress.ip_address(entry):
                    return True
        except ValueError:
            continue
    return any(ip in net for net in _DEFAULT_PROXY_NETWORKS)


def get_client_ip(request: Request) -> str:
    peer_host = request.client.host if request.client and request.client.host else ''
    if not peer_host:
        return 'unknown'

    # Only trust forwarding headers when the immediate peer is a trusted/private reverse proxy.
    if not _is_trusted_proxy_host(peer_host):
        return peer_host

    forwarded = request.headers.get('x-forwarded-for', '')
    if forwarded:
        candidates = [part.strip() for part in forwarded.split(',') if part.strip()]
        valid_ips: list[str] = []
        for candidate in candidates:
            parsed = _parse_ip(candidate)
            if parsed is not None:
                valid_ips.append(str(parsed))
        # Walk right-to-left: reverse proxy appends the real client IP on the right,
        # so the rightmost non-proxy IP cannot be spoofed by a client-supplied XFF prefix.
        for candidate in reversed(valid_ips):
            if not _is_trusted_proxy_host(candidate):
                return candidate
        if valid_ips:
            return valid_ips[-1]

    real_ip = request.headers.get('x-real-ip', '').strip()
    parsed_real = _parse_ip(real_ip)
    if parsed_real is not None:
        return str(parsed_real)

    return peer_host


def cleanup_rate_buckets(now: float | None = None, window_seconds: int = RATE_WINDOW_SECONDS) -> int:
    global _rate_buckets_last_cleanup
    current = time.monotonic() if now is None else now
    cutoff = current - max(1, window_seconds)
    removed = 0
    for key in list(_rate_buckets.keys()):
        entries = _rate_buckets.get(key)
        if not entries or entries[-1] < cutoff:
            _rate_buckets.pop(key, None)
            removed += 1
        else:
            trimmed = [ts for ts in entries if ts >= cutoff]
            if trimmed:
                _rate_buckets[key] = trimmed
            else:
                _rate_buckets.pop(key, None)
                removed += 1
    if len(_rate_buckets) > RATE_BUCKETS_MAX_KEYS:
        oldest = sorted(
            _rate_buckets.items(),
            key=lambda item: item[1][-1] if item[1] else 0.0,
        )
        for key, _ in oldest[: len(_rate_buckets) - RATE_BUCKETS_MAX_KEYS]:
            _rate_buckets.pop(key, None)
            removed += 1
    _rate_buckets_last_cleanup = current
    return removed


def _maybe_cleanup_rate_buckets(now: float, window_seconds: int = RATE_WINDOW_SECONDS) -> None:
    if (
        now - _rate_buckets_last_cleanup >= RATE_CLEANUP_INTERVAL_SECONDS
        or len(_rate_buckets) > RATE_BUCKETS_MAX_KEYS
    ):
        cleanup_rate_buckets(now=now, window_seconds=window_seconds)


def _is_bucket_limited(key: str, limit: int, window_seconds: int = RATE_WINDOW_SECONDS) -> bool:
    now = time.monotonic()
    window_start = now - max(1, window_seconds)
    bucket = [item for item in _rate_buckets.get(key, []) if item >= window_start]
    if bucket:
        _rate_buckets[key] = bucket
    else:
        _rate_buckets.pop(key, None)
    return len(bucket) >= limit


def _enforce_bucket(key: str, limit: int, window_seconds: int = RATE_WINDOW_SECONDS) -> None:
    now = time.monotonic()
    _maybe_cleanup_rate_buckets(now, window_seconds=window_seconds)
    window_start = now - max(1, window_seconds)
    bucket = [item for item in _rate_buckets.get(key, []) if item >= window_start]
    if len(bucket) >= limit:
        _rate_buckets[key] = bucket
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail='Слишком много запросов',
        )
    bucket.append(now)
    _rate_buckets[key] = bucket


def enforce_lms_site_limit(host: str) -> None:
    """Keep client-supplied hostnames outside the shared authentication buckets."""
    now = time.monotonic()
    key = f'lms:site:{host}'
    bucket = _lms_site_buckets.get(key)
    if bucket is None:
        if len(_lms_site_buckets) >= LMS_SITE_BUCKETS_MAX_KEYS:
            _lms_site_buckets.popitem(last=False)
        bucket = _lms_site_buckets[key] = deque()
    else:
        _lms_site_buckets.move_to_end(key)
        while bucket and bucket[0] <= now - RATE_WINDOW_SECONDS:
            bucket.popleft()
    if len(bucket) >= settings.lms_v3_site_rate_limit_per_minute:
        raise HTTPException(status_code=429, detail='Слишком много запросов к сайту')
    bucket.append(now)


def enforce_ip_rate_limit(
    request: Request,
    scope: str,
    limit: int,
    window_seconds: int = RATE_WINDOW_SECONDS,
) -> None:
    safe_limit = max(1, int(limit))
    client_ip = get_client_ip(request)
    _enforce_bucket(f'{scope}:ip:{client_ip}', safe_limit, window_seconds=window_seconds)


def enforce_actor_rate_limit(
    request: Request,
    user_id: int | None,
    scope: str,
    limit: int,
    window_seconds: int = RATE_WINDOW_SECONDS,
) -> None:
    safe_limit = max(1, int(limit))
    if user_id is not None:
        _enforce_bucket(f'{scope}:user:{int(user_id)}', safe_limit, window_seconds=window_seconds)
        return
    client_ip = get_client_ip(request)
    _enforce_bucket(f'{scope}:ip:{client_ip}', safe_limit, window_seconds=window_seconds)


def _extract_token(authorization: str | None, x_api_token: str | None) -> str:
    if authorization and authorization.lower().startswith('bearer '):
        return authorization[7:].strip()
    if x_api_token:
        return x_api_token.strip()
    return ''


async def require_api_token(
    request: Request,
    authorization: Optional[str] = Header(default=None),
    x_api_token: Optional[str] = Header(default=None),
) -> Optional[int]:
    v3 = getattr(request.state, 'lms_v3', False)
    prefix = 'lms:' if v3 else ''
    token = _extract_token(authorization, None if v3 else x_api_token)
    limit = settings.lms_v3_rate_limit_per_minute if v3 else max(10, int(settings.v2_rate_limit_per_minute or 120))
    client_ip = get_client_ip(request)

    # Master token from env — constant-time comparison, grants access without a user record.
    master = settings.api_bearer_token or settings.api_token
    if master and token and hmac.compare_digest(token, master):
        _enforce_bucket(f'{prefix}master:{client_ip}', limit)
        request.state.auth_token_type = 'master'
        request.state.user_id = None
        return None

    # Per-user token from DB — rate-limited per user_id independently from shared NAT/proxy IP.
    if token and _db:
        if _is_bucket_limited(f'{prefix}unauth:{client_ip}', limit):
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail='Слишком много запросов',
            )
        user = await _db.get_user_by_token(token)
        if user:
            user_id = int(user['id'])
            _enforce_bucket(f'{prefix}user:{user_id}', limit)
            await _db.touch_user_activity(user_id)
            devices.observe(_db, request, user_id)
            request.state.auth_token_type = 'user'
            request.state.user_id = user_id
            return user_id

    # Development keeps local work easy, production must never expose the API
    # only because a master token was forgotten.
    if not v3 and not master and settings.app_env != 'production':
        _enforce_bucket(f'ip:{client_ip}', limit)
        request.state.auth_token_type = 'anonymous-dev'
        request.state.user_id = None
        return None

    _enforce_bucket(f'{prefix}unauth:{client_ip}', limit)
    if not token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail='API токен не предоставлен')
    raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail='Неверный API токен')


def verify_admin_password(value: str) -> bool:
    return hmac.compare_digest(str(value or ''), settings.admin_token)


def load_admin_session(request: Request) -> dict | None:
    cookie_value = request.cookies.get(ADMIN_COOKIE, '')
    if not cookie_value:
        return None

    try:
        data = _get_signer().loads(cookie_value, max_age=ADMIN_MAX_AGE)
    except (BadSignature, SignatureExpired):
        return None

    if not isinstance(data, dict):
        return None
    if data.get('sub') != 'admin':
        return None
    if not data.get('sid') or not data.get('csrf'):
        return None

    return data


def require_admin_session(request: Request) -> dict:
    session = load_admin_session(request)
    if session:
        return session
    raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail='Требуется авторизация')


def verify_admin_csrf(request: Request, csrf_token: str) -> None:
    session = require_admin_session(request)
    expected = str(session.get('csrf') or '')
    if not expected or not hmac.compare_digest(expected, str(csrf_token or '')):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail='Неверный CSRF токен')


def create_admin_cookie_value() -> str:
    return _get_signer().dumps({
        'v': 1,
        'sub': 'admin',
        'sid': secrets.token_urlsafe(24),
        'csrf': secrets.token_urlsafe(24),
        'iat': int(time.time()),
    })
