"""Anonymous, aggregate-only README metrics shared by both API prefixes."""
import asyncio
import logging
from dataclasses import dataclass
from datetime import datetime, timezone
from decimal import ROUND_HALF_UP, Decimal
from time import monotonic
from xml.sax.saxutils import escape

from fastapi import APIRouter, HTTPException, Response
from fastapi.responses import JSONResponse

from .database import database

TTL = 300
RETRY_SECONDS = 15
BADGES = {
    'verified_answers': ('Проверенных ответов', '0f766e'),
    'questions': ('Вопросов в базе', '0284c7'),
    'courses': ('Курсов', '0f766e'),
    'tests': ('Тестов', '475569'),
    'coverage': ('Покрытие базы', '16a34a'),
}


@dataclass(frozen=True)
class Stats:
    verified_answers: int = 0
    questions: int = 0
    courses: int = 0
    tests: int = 0
    coverage: int | None = None
    updated_at: str | None = None

    def display(self, metric: str) -> str:
        if self.updated_at is None:
            return '—'
        if metric == 'coverage':
            return '—' if self.coverage is None else f'{self.coverage}%'
        return f'{getattr(self, metric):,}'.replace(',', ' ')


class StatsCache:
    def __init__(self):
        self.lock = asyncio.Lock()
        self.refresh_at = 0.0
        self.stats = Stats()
        self.stale = True

    async def read(self) -> tuple[Stats, bool]:
        async with self.lock:
            if monotonic() >= self.refresh_at:
                try:
                    row = await asyncio.wait_for(database.get_public_stats(), timeout=5)
                    rate = row['coverage_rate_7d']
                    self.stats = Stats(
                        verified_answers=int(row['verified_answers']),
                        questions=int(row['questions']),
                        courses=int(row['courses']),
                        tests=int(row['tests']),
                        coverage=None if rate is None else int(
                            (Decimal(str(rate)) * 100).to_integral_value(rounding=ROUND_HALF_UP)
                        ),
                        updated_at=datetime.now(timezone.utc).isoformat(timespec='seconds').replace('+00:00', 'Z'),
                    )
                except Exception:
                    # Back off even on a cold start so queued image requests cannot stampede the DB.
                    logging.getLogger(__name__).warning('Public stats refresh failed')
                    self.stale = True
                    self.refresh_at = monotonic() + RETRY_SECONDS
                else:
                    self.stale = False
                    self.refresh_at = monotonic() + TTL
            return self.stats, self.stale


def render_card(stats: Stats, theme: str) -> str:
    if theme == 'dark':
        bg, border, ink, label = '#161b22', '#30363d', '#f0f6fc', '#8b949e'
        teal, green, divider = '#5ecdb0', '#3fb950', '#262c34'
    else:
        bg, border, ink, label = '#ffffff', '#d0d7de', '#172026', '#57606a'
        teal, green, divider = '#0f766e', '#1a7f37', '#e5ebf0'

    course_word = 'курсе' if stats.courses % 10 == 1 and stats.courses % 100 != 11 else 'курсах'
    tests_label = f"Тестов в {stats.display('courses')} {course_word}" if stats.updated_at else 'Тестов'
    columns = (
        ('verified_answers', 'Проверенных ответов', teal),
        ('questions', 'Вопросов в базе', ink),
        ('tests', tests_label, ink),
        ('coverage', 'Покрытие за 7 дн.', green),
    )
    cells = ''.join(
        f'<g transform="translate({105 + i * 210} 0)">'
        f'<text y="39" font-size="24" font-weight="700" fill="{color}">{escape(stats.display(key))}</text>'
        f'<text y="62" font-size="12" fill="{label}">{escape(caption)}</text></g>'
        for i, (key, caption, color) in enumerate(columns)
    )
    return f"""<svg xmlns="http://www.w3.org/2000/svg" width="840" height="86" viewBox="0 0 840 86"
    font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif">
  <title>Статистика базы MooDuSh</title>
  <rect x=".5" y=".5" width="839" height="85" rx="10" fill="{bg}" stroke="{border}"/>
  <path d="M210.5 18V68 M420.5 18V68 M630.5 18V68" stroke="{divider}"/>
  <g text-anchor="middle" style="font-variant-numeric:tabular-nums">{cells}</g>
</svg>"""


def _headers(stale: bool) -> dict[str, str]:
    return {'Cache-Control': 'no-store' if stale else f'public, max-age={TTL}, s-maxage={TTL}'}


def create_public_router() -> APIRouter:
    router = APIRouter(prefix='/v2/public')
    cache = StatsCache()

    @router.head('/stats', include_in_schema=False)
    @router.get('/stats')
    async def stats() -> JSONResponse:
        snapshot, stale = await cache.read()
        return JSONResponse({
            'verifiedAnswers': snapshot.verified_answers,
            'questions': snapshot.questions,
            'courses': snapshot.courses,
            'tests': snapshot.tests,
            'coveragePercent': snapshot.coverage,
            'platforms': ['openedu', 'moodle', 'stepik'],
            'updatedAt': snapshot.updated_at,
            **({'stale': True} if stale else {}),
        }, headers=_headers(stale))

    @router.head('/badge/{metric}', include_in_schema=False)
    @router.get('/badge/{metric}')
    async def badge(metric: str) -> JSONResponse:
        if metric not in BADGES:
            raise HTTPException(404, 'Unknown metric')
        label, color = BADGES[metric]
        snapshot, stale = await cache.read()
        return JSONResponse({
            'schemaVersion': 1, 'label': label, 'message': snapshot.display(metric),
            'color': color, 'cacheSeconds': TTL,
        }, headers=_headers(stale))

    @router.head('/stats-card.svg', include_in_schema=False)
    @router.get('/stats-card.svg', response_class=Response)
    async def stats_card(theme: str = 'light') -> Response:
        snapshot, stale = await cache.read()
        return Response(render_card(snapshot, theme), media_type='image/svg+xml; charset=utf-8',
                        headers=_headers(stale))

    return router
