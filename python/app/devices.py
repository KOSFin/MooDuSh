"""Best-effort install observations. Never used for access control."""
import asyncio
import hmac
import ipaddress
import re
import time
from collections import OrderedDict
from datetime import datetime, timezone
from functools import lru_cache

from .config import settings

CONCURRENT_THRESHOLD = 2
INSTALL_THRESHOLD = CONCURRENT_THRESHOLD
NETWORK_THRESHOLD = 5
MAX_KEYS = 8192
TTL = 600
_seen = OrderedDict()
_writers = set()

SCHEMA = """
CREATE TABLE IF NOT EXISTS user_install_devices (
    user_id bigint REFERENCES users(id) ON DELETE CASCADE, install_id text,
    first_seen_at timestamptz NOT NULL DEFAULT now(), last_seen_at timestamptz NOT NULL DEFAULT now(),
    last_ext_version text, last_subnet_hash text, hits bigint NOT NULL DEFAULT 1,
    PRIMARY KEY(user_id,install_id)
);
CREATE INDEX IF NOT EXISTS idx_device_activity ON user_install_devices(user_id,last_seen_at);
CREATE INDEX IF NOT EXISTS idx_device_last_seen ON user_install_devices(last_seen_at);
CREATE TABLE IF NOT EXISTS user_subnet_daily (
    user_id bigint REFERENCES users(id) ON DELETE CASCADE, metric_date date, subnet_hash text,
    first_seen_at timestamptz NOT NULL DEFAULT now(), last_seen_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(user_id,metric_date,subnet_hash)
);
CREATE INDEX IF NOT EXISTS idx_daily_networks ON user_subnet_daily(metric_date,user_id);
CREATE TABLE IF NOT EXISTS user_install_subnets (
    user_id bigint, install_id text, metric_date date, subnet_hash text,
    PRIMARY KEY(user_id,install_id,metric_date,subnet_hash),
    FOREIGN KEY(user_id,metric_date,subnet_hash) REFERENCES user_subnet_daily ON DELETE CASCADE,
    FOREIGN KEY(user_id,install_id) REFERENCES user_install_devices ON DELETE CASCADE
);
"""

# UTC calendar days match daily subnet buckets; device concurrency uses a rolling 7-day window.
TODAY = "(now() AT TIME ZONE 'UTC')::date"
RECENT = f"(({TODAY}-6)::timestamp AT TIME ZONE 'UTC')"
RECENT_WINDOW = "NOW() - INTERVAL '7 days'"


def concurrent_stats_ctes(
    join_clause: str = '',
    user_filter: str = '',
    *,
    include_totals: bool = True,
) -> str:
    """Single-scan sweep-line CTEs for 7-day peak concurrent and total installs per user."""
    totals_cte = (
        """,
        device_totals AS (
            SELECT user_id, COUNT(DISTINCT install_id)::int AS total_installs_7d
            FROM recent_devices
            GROUP BY user_id
        )"""
        if include_totals
        else ''
    )
    return f"""
        recent_devices AS (
            SELECT
                d.user_id,
                d.install_id,
                LEAST(d.first_seen_at, d.last_seen_at) AS start_at,
                GREATEST(d.first_seen_at, d.last_seen_at) AS end_at
            FROM user_install_devices d
            {join_clause}
            WHERE d.last_seen_at >= {RECENT_WINDOW}
            {user_filter}
        ),
        device_events AS (
            SELECT user_id, start_at AS ts, 1 AS delta FROM recent_devices
            UNION ALL
            SELECT user_id, end_at AS ts, -1 AS delta FROM recent_devices
        ),
        device_running AS (
            SELECT
                user_id,
                SUM(delta) OVER (
                    PARTITION BY user_id
                    ORDER BY ts ASC, delta DESC
                    ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
                ) AS active_count
            FROM device_events
        ),
        device_peaks AS (
            SELECT user_id, MAX(active_count)::int AS concurrent_devices_7d
            FROM device_running
            GROUP BY user_id
        ){totals_cte}
    """


MULTI_DEVICE_USERS_SQL = f"""
    WITH {concurrent_stats_ctes(include_totals=False)}
    SELECT COUNT(*)::bigint
    FROM device_peaks
    WHERE concurrent_devices_7d >= {CONCURRENT_THRESHOLD}
"""

SUSPICIOUS = f"""u.id IN (
    WITH {concurrent_stats_ctes(include_totals=False)}
    SELECT user_id FROM device_peaks
        WHERE concurrent_devices_7d >= {CONCURRENT_THRESHOLD}
    UNION
    SELECT user_id FROM user_subnet_daily WHERE metric_date >= {TODAY}-6
        GROUP BY user_id HAVING count(DISTINCT subnet_hash) >= {NETWORK_THRESHOLD}
)"""


async def detail(conn, user_id):
    summary = await conn.fetchrow(f"""
        WITH {concurrent_stats_ctes(user_filter='AND d.user_id = $1')}
        SELECT
            (SELECT count(DISTINCT subnet_hash) FILTER (WHERE metric_date >= {TODAY}-6)
             FROM user_subnet_daily WHERE user_id=$1 AND metric_date >= {TODAY}-29) AS n7,
            (SELECT count(DISTINCT subnet_hash)
             FROM user_subnet_daily WHERE user_id=$1 AND metric_date >= {TODAY}-29) AS n30,
            COALESCE((SELECT concurrent_devices_7d FROM device_peaks WHERE user_id=$1), 0)::int
                AS concurrent_devices_7d,
            COALESCE((SELECT total_installs_7d FROM device_totals WHERE user_id=$1), 0)::int
                AS total_installs_7d
    """, user_id)
    rows = await conn.fetch(f"""
        SELECT left(d.install_id,8) prefix,d.last_ext_version,d.first_seen_at,d.last_seen_at,
               count(DISTINCT s.subnet_hash) FILTER (WHERE s.metric_date >= {TODAY}-6) n7,
               count(DISTINCT s.subnet_hash) n30
        FROM user_install_devices d LEFT JOIN user_install_subnets s
          ON d.user_id=s.user_id AND d.install_id=s.install_id AND s.metric_date >= {TODAY}-29
        WHERE d.user_id=$1 AND d.last_seen_at >= (({TODAY}-29)::timestamp AT TIME ZONE 'UTC')
        GROUP BY d.user_id,d.install_id ORDER BY d.last_seen_at DESC LIMIT 100
    """, user_id)
    return {'summary': summary, 'rows': rows}


@lru_cache(maxsize=4)
def _trusted(value):
    return tuple(ipaddress.ip_network(s.strip(), strict=False) for s in value.split(',') if s.strip())


def _parse_ip(raw):
    ip = ipaddress.ip_address(raw.strip())
    return getattr(ip, 'ipv4_mapped', None) or ip


def subnet_hash(request):
    if not request.client:
        return None
    trusted = _trusted(settings.trusted_proxy_cidrs)
    ip = _parse_ip(request.client.host)
    if any(ip in net for net in trusted):
        chain = request.headers.getlist('x-forwarded-for') or request.headers.getlist('x-real-ip')
        for part in reversed(','.join(chain).split(',')):
            if not part.strip():
                return None
            ip = _parse_ip(part)
            if not any(ip in net for net in trusted):
                break
        else:
            return None
    network = ipaddress.ip_network((ip, 24 if ip.version == 4 else 48), strict=False)
    secret = settings.admin_secret_key
    if not secret or secret == 'change-me-admin-secret':
        secret = settings.admin_token
    return hmac.digest(secret.encode(), str(network).encode(), 'sha256').hex()[:16]


async def _write(pool, key, version):
    user, install, subnet, day = key
    try:
        async with asyncio.timeout(0.5), pool.acquire(timeout=0.1) as conn, conn.transaction():
            if install:
                await conn.execute("""
                    INSERT INTO user_install_devices AS d(user_id,install_id,last_ext_version,last_subnet_hash)
                    VALUES ($1,$2,$3,$4) ON CONFLICT(user_id,install_id) DO UPDATE SET
                    last_seen_at=now(),hits=d.hits+1,last_ext_version=coalesce($3,d.last_ext_version),
                    last_subnet_hash=coalesce($4,d.last_subnet_hash)
                """, user, install, version, subnet)
            if subnet:
                await conn.execute("""
                    INSERT INTO user_subnet_daily(user_id,metric_date,subnet_hash) VALUES ($1,$2,$3)
                    ON CONFLICT(user_id,metric_date,subnet_hash) DO UPDATE SET last_seen_at=now()
                """, user, day, subnet)
            if install and subnet:
                await conn.execute("""
                    INSERT INTO user_install_subnets(user_id,install_id,metric_date,subnet_hash)
                    VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING
                """, user, install, day, subnet)
    except Exception:
        # Keep the debounce entry during failures to avoid retry storms.
        return


def observe(db, request, user_id):
    try:
        install = request.headers.get('x-install-id', '')
        if not re.fullmatch('[A-Za-z0-9_-]{16,64}', install):
            install = None
        try:
            subnet = subnet_hash(request)
        except ValueError:
            subnet = None
        if not (install or subnet) or len(_writers) >= 4:
            return
        key = user_id, install, subnet, datetime.now(timezone.utc).date()
        now = time.monotonic()
        if now < _seen.get(key, -TTL) + TTL:
            return
        _seen[key] = now
        _seen.move_to_end(key)
        if len(_seen) > MAX_KEYS:
            _seen.popitem(last=False)
        body = getattr(request, '_json', None)
        client = body.get('client') if isinstance(body, dict) else None
        version = client.get('extensionVersion') if isinstance(client, dict) else None
        version = version or request.headers.get('x-extension-version')
        if not isinstance(version, str) or not re.fullmatch(r'v?\d{1,6}(?:\.\d{1,6}){0,3}', version):
            version = None
        task = asyncio.create_task(_write(db.pool, key, version))
        _writers.add(task)
        task.add_done_callback(_writers.discard)
    except Exception:
        return
