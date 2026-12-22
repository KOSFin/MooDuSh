import json
import re
from jinja2 import StrictUndefined
from pathlib import Path
import time
from collections import deque
from urllib.parse import quote, quote_plus, urlencode

import asyncpg
from fastapi import APIRouter, Form, HTTPException, Request, status as http_status
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse
from fastapi.templating import Jinja2Templates
from pydantic import ValidationError
from starlette.concurrency import run_in_threadpool

from . import admin_lms_queries as reports, admin_metrics as unified_metrics, devices, lms_quarantine, lms_runtime
from .announcements import get_announcements_overview_summary, list_admin_announcements
from .config import settings
from .database import database, redact_unknown_task_text
from .lms_v3_db import METRICS as LMS_METRICS
from .lms_v3_service import list_unknown_tasks
from .runtime_rules import (
    compute_rules_etag,
    get_default_runtime_rules,
    validate_runtime_rules,
)
from .schemas import UNKNOWN_TASK_STATUSES
from .security import (
    ADMIN_COOKIE,
    ADMIN_CSRF_FIELD,
    ADMIN_MAX_AGE,
    create_admin_cookie_value,
    get_client_ip,
    load_admin_session,
    require_admin_session,
    verify_admin_csrf,
    verify_admin_password,
)

templates = Jinja2Templates(directory=str(Path(__file__).resolve().parent / 'templates'))
templates.env.undefined = StrictUndefined

admin_router = APIRouter()

PAGE_SIZE = 50
LOGIN_WINDOW_SECONDS = 300
LOGIN_MAX_ATTEMPTS = 8
LOGIN_CLEANUP_INTERVAL_SECONDS = 60.0
LOGIN_ATTEMPTS_MAX_KEYS = 10000
_login_attempts: dict[str, deque[float]] = {}
_login_attempts_last_cleanup: float = 0.0


async def _render(**kwargs):
    # Jinja loads, compiles and renders synchronously, including large catalog pages.
    return await run_in_threadpool(templates.TemplateResponse, **kwargs)


def _client_key(request: Request) -> str:
    return get_client_ip(request)


def cleanup_login_attempts(now: float | None = None) -> int:
    global _login_attempts_last_cleanup
    current = time.monotonic() if now is None else now
    cutoff = current - LOGIN_WINDOW_SECONDS
    removed = 0
    for key in list(_login_attempts.keys()):
        attempts = _login_attempts.get(key)
        if not attempts:
            _login_attempts.pop(key, None)
            removed += 1
            continue
        while attempts and attempts[0] < cutoff:
            attempts.popleft()
        if not attempts:
            _login_attempts.pop(key, None)
            removed += 1
    if len(_login_attempts) > LOGIN_ATTEMPTS_MAX_KEYS:
        oldest = sorted(
            _login_attempts.items(),
            key=lambda item: item[1][-1] if item[1] else 0.0,
        )
        for key, _ in oldest[: len(_login_attempts) - LOGIN_ATTEMPTS_MAX_KEYS]:
            _login_attempts.pop(key, None)
            removed += 1
    _login_attempts_last_cleanup = current
    return removed


def _maybe_cleanup_login_attempts(now: float) -> None:
    if (
        now - _login_attempts_last_cleanup >= LOGIN_CLEANUP_INTERVAL_SECONDS
        or len(_login_attempts) > LOGIN_ATTEMPTS_MAX_KEYS
    ):
        cleanup_login_attempts(now=now)


def _login_limited(request: Request) -> bool:
    key = _client_key(request)
    now = time.monotonic()
    _maybe_cleanup_login_attempts(now)
    attempts = _login_attempts.get(key)
    if not attempts:
        return False
    while attempts and now - attempts[0] > LOGIN_WINDOW_SECONDS:
        attempts.popleft()
    if not attempts:
        _login_attempts.pop(key, None)
        return False
    return len(attempts) >= LOGIN_MAX_ATTEMPTS


def _record_failed_login(request: Request) -> None:
    now = time.monotonic()
    _maybe_cleanup_login_attempts(now)
    key = _client_key(request)
    attempts = _login_attempts.setdefault(key, deque())
    attempts.append(now)


def _clear_failed_logins(request: Request) -> None:
    _login_attempts.pop(_client_key(request), None)


def _admin_context(request: Request, active_page: str, **extra):
    session = load_admin_session(request)
    context = {
        'active_page': active_page,
        'csrf_token': session.get('csrf') if session else '',
        'app_env': settings.app_env,
    }
    context.update(extra)
    return context


def _require_admin_or_login(request: Request):
    session = load_admin_session(request)
    if session:
        return session
    raise HTTPException(status_code=http_status.HTTP_303_SEE_OTHER, headers={'Location': '/admin/login'})


def _safe_admin_redirect(value: str, fallback: str = '/admin') -> str:
    value = str(value or '').strip()
    if value.startswith('/admin') and not value.startswith('//') and '\n' not in value and '\r' not in value:
        return value
    return fallback


def _wants_json(request: Request) -> bool:
    accept = request.headers.get('accept', '')
    requested_with = request.headers.get('x-requested-with', '')
    return 'application/json' in accept.lower() or requested_with.lower() == 'fetch'


# ── Login / Logout ─────────────────────────────────────────────────

@admin_router.get('/admin/login', response_class=HTMLResponse)
@admin_router.get('/api/admin/login', response_class=HTMLResponse)
async def admin_login_page(request: Request):
    if load_admin_session(request):
        return RedirectResponse(url='/admin', status_code=303)
    return await _render(request=request, name='admin_login.html', context={'error': None})


@admin_router.post('/admin/login', response_class=HTMLResponse)
@admin_router.post('/api/admin/login', response_class=HTMLResponse)
async def admin_login_submit(request: Request, password: str = Form(...)):
    if _login_limited(request):
        return await _render(
            request=request,
            name='admin_login.html',
            context={'error': 'Слишком много попыток. Подождите несколько минут.'},
            status_code=429,
        )

    if not verify_admin_password(password):
        _record_failed_login(request)
        return await _render(
            request=request,
            name='admin_login.html',
            context={'error': 'Неверный пароль администратора'},
            status_code=401,
        )
    _clear_failed_logins(request)
    response = RedirectResponse(url='/admin', status_code=303)
    response.set_cookie(
        key=ADMIN_COOKIE,
        value=create_admin_cookie_value(),
        max_age=ADMIN_MAX_AGE,
        httponly=True,
        samesite='lax',
        secure=settings.app_env == 'production',
    )
    return response


@admin_router.post('/admin/logout')
@admin_router.post('/api/admin/logout')
async def admin_logout(request: Request, csrf_token: str = Form(..., alias=ADMIN_CSRF_FIELD)):
    verify_admin_csrf(request, csrf_token)
    response = RedirectResponse(url='/admin/login', status_code=303)
    response.delete_cookie(ADMIN_COOKIE)
    return response


# ── Overview ───────────────────────────────────────────────────────

def _fallback_overview_from_legacy(data: dict) -> dict:
    c = data.get('counters') or {}
    empty_moodle = {
        **unified_metrics.PLATFORM_META['moodle'],
        'questions_total': 0, 'verified_total': 0, 'verified_pct': None,
        'answers_total': 0, 'verified_answers_sum': 0, 'scopes_total': 0,
        'queries_24h': 0, 'eligible_24h': 0, 'hits_24h': 0, 'hit_rate_24h': None, 'coverage_rate_24h': None,
        'queries_7d': 0, 'eligible_7d': 0, 'hits_7d': 0, 'hit_rate_7d': None, 'coverage_rate_7d': None,
        'attempts_24h': 0, 'unknown_open': 0, 'quarantine_pending': 0,
        'contradictions_open': 0, 'selection_votes_total': 0, 'selection_questions_count': 0,
        'top_scopes': [], 'question_types': [],
    }
    empty_stepik = {**empty_moodle, **unified_metrics.PLATFORM_META['stepik']}
    oe_q = int(c.get('v2_questions_count') or 0)
    oe_att = int(c.get('v2_attempts_24h') or 0)
    oe_unk = int(c.get('unknown_tasks_new_count') or 0)
    oe_quar = int(c.get('v2_parse_reports_count') or 0)
    openedu = {
        **unified_metrics.PLATFORM_META['openedu'],
        'questions_total': oe_q, 'verified_total': 0, 'verified_pct': None,
        'answers_total': int(c.get('v2_verified_answers_count') or 0),
        'verified_answers_sum': int(c.get('v2_verified_answers_count') or 0),
        'scopes_total': int(c.get('v2_courses_count') or 0),
        'queries_24h': 0, 'eligible_24h': 0, 'hits_24h': 0, 'hit_rate_24h': None, 'coverage_rate_24h': None,
        'queries_7d': 0, 'eligible_7d': 0, 'hits_7d': 0, 'hit_rate_7d': None, 'coverage_rate_7d': None,
        'attempts_24h': oe_att, 'unknown_open': oe_unk, 'quarantine_pending': oe_quar,
        'contradictions_open': 0, 'selection_votes_total': 0, 'selection_questions_count': 0,
        'top_scopes': [], 'question_types': [],
    }
    platforms = [openedu, empty_moodle, empty_stepik]
    return {
        'users_summary': {
            'total': int(c.get('users_count') or 0),
            'active_24h': int(c.get('active_users_24h') or 0),
            'active_7d': int(c.get('active_users_7d') or 0),
            'new_24h': 0, 'new_7d': 0, 'multi_device_users': 0, 'banned': 0,
        },
        'platforms': platforms,
        'platforms_by_key': {p['platform']: p for p in platforms},
        'totals': {
            'questions_total': oe_q, 'verified_total': 0, 'verified_pct': None,
            'answers_total': openedu['answers_total'],
            'queries_24h': 0, 'hits_24h': 0, 'hit_rate_24h': None,
            'queries_7d': 0, 'hits_7d': 0, 'hit_rate_7d': None,
            'attempts_24h': oe_att, 'unknown_open': oe_unk,
            'quarantine_pending': oe_quar, 'contradictions_open': 0,
            'attention_total': oe_unk + oe_quar,
        },
        'daily_series': [],
        'versions': [],
        'api_errors_7d': 0,
        'latest_users': data.get('latest_users') or [],
        'db_ok': True,
        'is_utc_calendar': False,
    }


@admin_router.get('/admin', response_class=HTMLResponse)
@admin_router.get('/api/admin', response_class=HTMLResponse)
async def admin_overview(request: Request):
    _require_admin_or_login(request)
    latest_ver = settings.extension_project_version or settings.extension_latest_version or '3.5.3'
    if database.pool is not None:
        overview = await unified_metrics.get_overview_dashboard(database.pool)
        announcements_summary = await get_announcements_overview_summary(database.pool)
        top_courses_fallback: list[dict] = []
    else:
        legacy_data = await database.get_admin_overview()
        overview = _fallback_overview_from_legacy(legacy_data)
        announcements_summary = {'counts': {'total': 0, 'active': 0, 'scheduled': 0, 'expired': 0, 'disabled': 0}, 'featured': None}
        top_courses_fallback = legacy_data.get('top_v2_courses') or []
    return await _render(
        request=request,
        name='admin_overview.html',
        context=_admin_context(
            request,
            'overview',
            overview=overview,
            announcements_summary=announcements_summary,
            latest_extension_version=latest_ver,
            top_courses_fallback=top_courses_fallback,
        ),
    )


# ── Unified Platform Pages (OpenEdu, Moodle, Stepik) ──────────────

async def _render_platform_page(
    request: Request,
    platform: str,
    tab: str = 'overview',
    page: int = 1,
    op_notice: str = '',
):
    _require_admin_or_login(request)
    valid_tabs = ('overview', 'questions', 'unknown', 'quarantine', 'contradictions')
    active_tab = tab if tab in valid_tabs else 'overview'
    current_page = max(1, min(page, 10**6))
    metrics = await unified_metrics.get_platform_dashboard(platform, database.pool)
    qp = request.query_params
    filters: dict[str, str] = {}
    tab_data: dict = {}

    if active_tab == 'questions':
        if platform == 'openedu':
            filters = {
                'course_id': qp.get('course_id', '').strip(),
                'qtype': qp.get('qtype', '').strip(),
                'status': qp.get('status', '').strip(),
                'q': qp.get('q', '').strip(),
            }
            tab_data = await unified_metrics.list_openedu_questions(
                q=filters['q'],
                course_id=filters['course_id'],
                qtype=filters['qtype'],
                status=filters['status'],
                page=current_page,
                size=PAGE_SIZE,
                pool=database.pool,
            )
        else:
            filters = {
                'platform': platform,
                'site_host': qp.get('site_host', '').strip(),
                'qtype': qp.get('qtype', '').strip(),
                'status': qp.get('status', '').strip(),
                'q': qp.get('q', '').strip(),
            }
            tab_data = await reports.listing(filters, current_page, PAGE_SIZE, tasks=False)
    elif active_tab == 'unknown':
        if platform == 'openedu':
            filters = {
                'status': _unknown_task_status(qp.get('status', '')),
                'reason': qp.get('reason', '').strip(),
                'course_id': qp.get('course_id', '').strip(),
            }
            tab_data = await database.get_admin_unknown_tasks_page(
                status_filter=filters['status'],
                reason=filters['reason'],
                course_id=filters['course_id'],
                limit=PAGE_SIZE,
                offset=(current_page - 1) * PAGE_SIZE,
            )
        else:
            filters = {
                'platform': platform,
                'site_host': qp.get('site_host', '').strip(),
                'qtype': qp.get('qtype', '').strip(),
                'reason': qp.get('reason', '').strip(),
                'sort': qp.get('sort', 'occurrences').strip() or 'occurrences',
            }
            tab_data = await reports.listing(filters, current_page, PAGE_SIZE, tasks=True)
    elif active_tab == 'quarantine':
        if platform == 'openedu':
            filters = {'reason': qp.get('reason', '').strip()}
            tab_data = await database.get_admin_logs_page(
                tab='parse_reports',
                reason=filters['reason'],
                limit=PAGE_SIZE,
                offset=(current_page - 1) * PAGE_SIZE,
            )
        else:
            filters = {
                'site_host': qp.get('site_host', '').strip(),
                'qtype': qp.get('qtype', '').strip(),
                'reason': qp.get('reason', '').strip(),
                'status': qp.get('status', '').strip(),
            }
            tab_data = await unified_metrics.list_lms_quarantine_for_platform(
                platform,
                site_host=filters['site_host'],
                qtype=filters['qtype'],
                reason=filters['reason'],
                status=filters['status'],
                page=current_page,
                size=PAGE_SIZE,
                pool=database.pool,
            )
    elif active_tab == 'contradictions':
        if platform == 'openedu':
            tab_data = await unified_metrics.list_openedu_contradictions(
                page=current_page,
                size=PAGE_SIZE,
                pool=database.pool,
            )
        else:
            tab_data = await unified_metrics.list_lms_contradictions(
                platform,
                page=current_page,
                size=PAGE_SIZE,
                pool=database.pool,
            )

    filter_query = urlencode({k: v for k, v in filters.items() if v and k != 'platform'})
    return await _render(
        request=request,
        name='admin_platform.html.jinja',
        context=_admin_context(
            request,
            platform,
            metrics=metrics,
            tab=active_tab,
            tab_data=tab_data,
            filters=filters,
            filter_query=filter_query,
            page=current_page,
            page_size=PAGE_SIZE,
            op_notice=str(op_notice or '')[:400],
        ),
    )


@admin_router.get('/admin/openedu', response_class=HTMLResponse)
@admin_router.get('/api/admin/openedu', response_class=HTMLResponse)
async def admin_openedu_page(request: Request, tab: str = 'overview', page: int = 1, op_notice: str = ''):
    return await _render_platform_page(request, 'openedu', tab=tab, page=page, op_notice=op_notice)


@admin_router.get('/admin/moodle', response_class=HTMLResponse)
@admin_router.get('/api/admin/moodle', response_class=HTMLResponse)
async def admin_moodle_page(request: Request, tab: str = 'overview', page: int = 1, op_notice: str = ''):
    return await _render_platform_page(request, 'moodle', tab=tab, page=page, op_notice=op_notice)


@admin_router.get('/admin/stepik', response_class=HTMLResponse)
@admin_router.get('/api/admin/stepik', response_class=HTMLResponse)
async def admin_stepik_page(request: Request, tab: str = 'overview', page: int = 1, op_notice: str = ''):
    return await _render_platform_page(request, 'stepik', tab=tab, page=page, op_notice=op_notice)


# ── Extension Announcements Management UI ─────────────────────────

@admin_router.get('/admin/announcements', response_class=HTMLResponse)
async def admin_announcements_page(request: Request):
    _require_admin_or_login(request)
    initial_data = (
        await list_admin_announcements(database.pool)
        if database.pool is not None
        else {'items': [], 'counts': {'total': 0, 'active': 0, 'scheduled': 0, 'expired': 0, 'disabled': 0}}
    )
    return await _render(
        request=request,
        name='admin_announcements.html.jinja',
        context=_admin_context(request, 'announcements', initial_data=initial_data),
    )


# ── Friendly Legacy Aliases ───────────────────────────────────────

@admin_router.get('/admin/quarantine')
async def admin_quarantine_alias(request: Request):
    _require_admin_or_login(request)
    return RedirectResponse(url='/admin/openedu?tab=quarantine', status_code=303)


@admin_router.get('/admin/unknown')
async def admin_unknown_alias(request: Request):
    _require_admin_or_login(request)
    return RedirectResponse(url='/admin/openedu?tab=unknown', status_code=303)


@admin_router.get('/admin/contradictions')
async def admin_contradictions_alias(request: Request):
    _require_admin_or_login(request)
    return RedirectResponse(url='/admin/openedu?tab=contradictions', status_code=303)


# ── Logs & Quarantine ─────────────────────────────────────────────

def _period(days):
    return days if days in (1, 7, 14, 30) else 7


@admin_router.get('/admin/lms', response_class=HTMLResponse)
@admin_router.get('/api/admin/lms', response_class=HTMLResponse)
async def admin_lms(request: Request, platform: str = '', site_host: str = '', days: int = 7):
    _require_admin_or_login(request)
    days = _period(days)
    report = await reports.dashboard(days, platform, site_host)
    return await _render(
        request=request, name='admin_lms.html.jinja',
        context=_admin_context(request, 'lms', platform=platform, site_host=site_host, days=days, **report),
    )


async def _catalog(request, page, tasks=False):
    keys = ['platform', 'site_host', 'qtype'] + (['reason', 'sort'] if tasks else ['q', 'status'])
    filters = {key: request.query_params.get(key, '').strip() for key in keys}
    if tasks and filters['sort'] != 'last_seen_at':
        filters['sort'] = 'occurrences'
    page = max(1, min(page, 10**9))
    data = await reports.listing(filters, page, PAGE_SIZE, tasks)
    return await _render(
        request=request, name='admin_catalog.html.jinja',
        context=_admin_context(request, 'unknown_tasks' if tasks else 'lms', tasks=tasks,
                               page=page, size=PAGE_SIZE, filters=filters, **data),
    )


@admin_router.get('/admin/lms/questions', response_class=HTMLResponse)
@admin_router.get('/api/admin/lms/questions', response_class=HTMLResponse)
async def admin_lms_questions(request: Request, page: int = 1):
    _require_admin_or_login(request)
    return await _catalog(request, page)


def _parse_bool_flag(value: str | bool | None, *, default: bool = True) -> bool:
    if isinstance(value, bool):
        return value
    raw = str(value if value is not None else '').strip().lower()
    if not raw:
        return default
    if raw in {'0', 'false', 'no', 'off'}:
        return False
    if raw in {'1', 'true', 'yes', 'on'}:
        return True
    return default


def _split_csv_list(value: str) -> list[str]:
    return [part.strip() for part in str(value or '').split(',') if part.strip()]


def _diagnostic_text(value):
    # Also handle JSON-shaped summaries that may have been truncated by SQL.
    text = re.sub(r'(?i)("[\w-]*(?:token|password|secret|cookie|authorization|api[_-]?key)"\s*:\s*)'
                  r'(?:"(?:[^"\\]|\\.)*(?:"|$)|[^,}]+)', r'\1"[скрыто]"', str(value or ''))
    return redact_unknown_task_text(text)


@admin_router.get('/admin/logs', response_class=HTMLResponse)
@admin_router.get('/api/admin/logs', response_class=HTMLResponse)
async def admin_logs(
    request: Request,
    tab: str = 'all',
    kind: str = '',
    status_filter: str = '',
    status: str = '',
    reason: str = '',
    op_notice: str = '',
    recover_after_id: int = 0,
    recover_next_cursor: int = 0,
    recover_was_dry_run: int = 0,
    recover_reasons: str = '',
    recover_question_types: str = '',
    next_cursor: int = 0,
    page: int = 1,
):
    _require_admin_or_login(request)
    effective_status = status or status_filter
    offset = (max(1, page) - 1) * PAGE_SIZE
    data = await database.get_admin_logs_page(
        tab=tab,
        kind=kind,
        status_filter=effective_status,
        reason=reason,
        limit=PAGE_SIZE,
        offset=offset,
    )
    for log in data.get('client_logs', []):
        for key in ('summary', 'url', 'api_path', 'scope'):
            if log.get(key):
                log[key] = _diagnostic_text(log[key])
    for report in data.get('parse_reports', []):
        if report.get('payload_pretty'):
            report['payload_pretty'] = _diagnostic_text(report['payload_pretty'])
    safe_next_cursor = max(0, int(recover_next_cursor or next_cursor or 0))
    return await _render(
        request=request,
        name='admin_logs.html',
        context=_admin_context(
            request,
            'logs',
            data=data,
            page=max(1, page),
            page_size=PAGE_SIZE,
            op_notice=str(op_notice or '')[:400],
            recover_after_id=max(0, int(recover_after_id or 0)),
            recover_next_cursor=safe_next_cursor,
            recover_was_dry_run=bool(int(recover_was_dry_run or 0)),
            recover_reasons=str(recover_reasons or '').strip()[:200],
            recover_question_types=str(recover_question_types or '').strip()[:200],
            next_cursor=safe_next_cursor,
        ),
    )


def _normalize_str_list(value) -> list[str]:
    if isinstance(value, list):
        return [str(v).strip() for v in value if str(v or '').strip()]
    return _split_csv_list(str(value or ''))


def _parse_int_param(value, *, default: int, minimum: int = 0, maximum: int | None = None) -> int:
    try:
        parsed = int(str(value).strip()) if value is not None and str(value).strip() != '' else default
    except (TypeError, ValueError):
        parsed = default
    if parsed < minimum:
        parsed = minimum
    if maximum is not None and parsed > maximum:
        parsed = maximum
    return parsed


@admin_router.post('/admin/v2/quarantine/recover')
@admin_router.post('/api/admin/v2/quarantine/recover')
async def admin_v2_quarantine_recover(request: Request):
    content_type = (request.headers.get('content-type') or '').lower()
    is_json_request = 'application/json' in content_type
    wants_json = _wants_json(request) or is_json_request
    if wants_json:
        require_admin_session(request)
    else:
        _require_admin_or_login(request)

    if is_json_request:
        try:
            raw_body = await request.json()
        except Exception as exc:
            raise HTTPException(status_code=http_status.HTTP_400_BAD_REQUEST, detail=f'Invalid JSON body: {exc}') from exc
        if not isinstance(raw_body, dict):
            raise HTTPException(status_code=http_status.HTTP_400_BAD_REQUEST, detail='JSON body must be an object')
        csrf_token = str(raw_body.get(ADMIN_CSRF_FIELD) or request.headers.get('x-csrf-token') or '')
        raw_dry_run = raw_body.get('dry_run', request.query_params.get('dry_run', 'true'))
        raw_limit = raw_body.get('limit', request.query_params.get('limit', 5000))
        raw_after_id = raw_body.get('after_id', request.query_params.get('after_id', 0))
        raw_reasons = raw_body.get('reasons', request.query_params.get('reasons', ''))
        raw_qtypes = raw_body.get('question_types', request.query_params.get('question_types', ''))
        raw_return_to = ''
    else:
        form = await request.form()
        csrf_token = str(form.get(ADMIN_CSRF_FIELD) or request.headers.get('x-csrf-token') or '')
        raw_dry_run = form.get('dry_run', request.query_params.get('dry_run', 'true'))
        raw_limit = form.get('limit', request.query_params.get('limit', 5000))
        raw_after_id = form.get('after_id', request.query_params.get('after_id', 0))
        raw_reasons = form.get('reasons', request.query_params.get('reasons', ''))
        raw_qtypes = form.get('question_types', request.query_params.get('question_types', ''))
        raw_return_to = str(form.get('return_to') or '').strip()

    verify_admin_csrf(request, csrf_token)
    is_dry_run = _parse_bool_flag(raw_dry_run, default=True)
    safe_limit = _parse_int_param(raw_limit, default=5000, minimum=1, maximum=5000)
    safe_after_id = _parse_int_param(raw_after_id, default=0, minimum=0)
    clean_reasons_list = _normalize_str_list(raw_reasons)
    clean_qtypes_list = _normalize_str_list(raw_qtypes)
    result = await database.recover_v2_quarantine(
        dry_run=is_dry_run,
        limit=safe_limit,
        after_id=safe_after_id,
        reasons=clean_reasons_list or None,
        question_types=clean_qtypes_list or None,
    )
    if wants_json:
        return JSONResponse(result)
    mode_label = 'Dry-run карантина' if is_dry_run else 'Восстановление карантина'
    cursor_suffix = (
        f", next_cursor={result['next_cursor']}"
        if result.get('next_cursor') is not None
        else ', достигнут конец очереди'
    )
    notice = (
        f"{mode_label} (after_id={result.get('after_id', safe_after_id)}): просмотрено {result['scanned']}, "
        f"подходят {result['recoverable_reports']} (уникальных попыток {result['unique_recoverable_attempts']}, "
        f"дубликатов схлопнуто {result['duplicates_collapsed']}, вопросов {result['unique_questions']}, "
        f"ответов {result['recovered_answers']}, проверенных {result['verified_answers']}){cursor_suffix}"
    )
    redirect_params: dict[str, str | int] = {
        'tab': 'parse_reports',
        'op_notice': notice,
        'recover_was_dry_run': 1 if is_dry_run else 0,
    }
    if is_dry_run:
        # Keep the reviewed batch cursor on the Apply form so the reviewed batch is NOT skipped!
        redirect_params['recover_after_id'] = safe_after_id
        if result.get('next_cursor') is not None:
            redirect_params['recover_next_cursor'] = int(result['next_cursor'])
    else:
        if result.get('next_cursor') is not None:
            next_id = int(result['next_cursor'])
            redirect_params['recover_after_id'] = next_id
            redirect_params['recover_next_cursor'] = next_id
        else:
            redirect_params['recover_after_id'] = 0
    if clean_reasons_list:
        redirect_params['recover_reasons'] = ','.join(clean_reasons_list)
    if clean_qtypes_list:
        redirect_params['recover_question_types'] = ','.join(clean_qtypes_list)
    if raw_return_to:
        safe_base = _safe_admin_redirect(raw_return_to, '/admin/logs')
        sep = '&' if '?' in safe_base else '?'
        return RedirectResponse(url=f"{safe_base}{sep}{urlencode({'op_notice': notice})}", status_code=303)
    return RedirectResponse(
        url='/admin/logs?' + urlencode(redirect_params),
        status_code=303,
    )


@admin_router.post('/admin/v2/contradictions/cleanup-mc')
@admin_router.post('/api/admin/v2/contradictions/cleanup-mc')
async def admin_v2_contradictions_cleanup_mc(
    request: Request,
    dry_run: str = Form('true'),
    include_tables: str = Form('true'),
    return_to: str = Form(''),
    csrf_token: str = Form(..., alias=ADMIN_CSRF_FIELD),
):
    if _wants_json(request):
        require_admin_session(request)
    else:
        _require_admin_or_login(request)
    verify_admin_csrf(request, csrf_token)
    is_dry_run = _parse_bool_flag(dry_run, default=True)
    inc_tables = _parse_bool_flag(include_tables, default=True)
    result = await database.cleanup_v2_mc_contradictions(
        dry_run=is_dry_run,
        include_tables=inc_tables,
    )
    if _wants_json(request):
        return JSONResponse(result)
    mode_label = 'Dry-run очистки MC' if is_dry_run else 'Очистка ложных incorrect MC'
    notice = (
        f"{mode_label}: кандидатов {result['candidate_answers']} ответов в {result['candidate_questions']} вопросах"
        + ('' if is_dry_run else f", очищено {result['updated_answers']}")
    )
    if return_to:
        safe_base = _safe_admin_redirect(return_to, '/admin/logs')
        sep = '&' if '?' in safe_base else '?'
        return RedirectResponse(url=f"{safe_base}{sep}{urlencode({'op_notice': notice})}", status_code=303)
    return RedirectResponse(
        url='/admin/logs?' + urlencode({'tab': 'parse_reports', 'op_notice': notice}),
        status_code=303,
    )


# ── Users ──────────────────────────────────────────────────────────

@admin_router.get('/admin/users', response_class=HTMLResponse)
@admin_router.get('/api/admin/users', response_class=HTMLResponse)
async def admin_users(request: Request, page: int = 1, q: str = '', suspicious: bool = False):
    _require_admin_or_login(request)
    offset = (max(1, page) - 1) * PAGE_SIZE
    data = await database.get_admin_users_page(search=q, limit=PAGE_SIZE, offset=offset, suspicious=suspicious)
    return await _render(
        request=request,
        name='admin_users.html',
        context=_admin_context(
            request,
            'users',
            suspicious=suspicious, install_threshold=devices.INSTALL_THRESHOLD,
            network_threshold=devices.NETWORK_THRESHOLD,
            data=data,
            page=max(1, page),
            page_size=PAGE_SIZE,
            search=q,
            search_url=quote_plus(q),
        ),
    )


@admin_router.get('/admin/users/{user_id}', response_class=HTMLResponse)
@admin_router.get('/api/admin/users/{user_id}', response_class=HTMLResponse)
async def admin_user_detail(request: Request, user_id: int):
    _require_admin_or_login(request)
    data = await database.get_admin_user_detail(user_id)
    if not data.get('user'):
        raise HTTPException(status_code=404, detail='Пользователь не найден')
    return await _render(
        request=request,
        name='admin_user_detail.html',
        context=_admin_context(request, 'users', data=data),
    )


# ── Tests (legacy) ─────────────────────────────────────────────────

@admin_router.get('/admin/tests', response_class=HTMLResponse)
@admin_router.get('/api/admin/tests', response_class=HTMLResponse)
async def admin_tests(request: Request, page: int = 1, q: str = ''):
    _require_admin_or_login(request)
    offset = (max(1, page) - 1) * PAGE_SIZE
    data = await database.get_admin_tests_page(search=q, limit=PAGE_SIZE, offset=offset)
    return await _render(
        request=request,
        name='admin_tests.html',
        context=_admin_context(
            request,
            'tests',
            data=data,
            page=max(1, page),
            page_size=PAGE_SIZE,
            search=q,
            search_url=quote_plus(q),
        ),
    )


@admin_router.get('/admin/tests/{test_key}', response_class=HTMLResponse)
@admin_router.get('/api/admin/tests/{test_key}', response_class=HTMLResponse)
async def admin_test_detail(request: Request, test_key: str, page: int = 1):
    _require_admin_or_login(request)
    offset = (max(1, page) - 1) * PAGE_SIZE
    data = await database.get_admin_test_detail(test_key, limit=PAGE_SIZE, offset=offset)
    if not data.get('test'):
        raise HTTPException(status_code=404, detail='Тест не найден')
    return await _render(
        request=request,
        name='admin_test_detail.html',
        context=_admin_context(request, 'tests', data=data, page=max(1, page), page_size=PAGE_SIZE),
    )


# ── Questions (legacy) ─────────────────────────────────────────────

@admin_router.get('/admin/questions', response_class=HTMLResponse)
@admin_router.get('/api/admin/questions', response_class=HTMLResponse)
async def admin_questions(request: Request, page: int = 1, q: str = ''):
    _require_admin_or_login(request)
    offset = (max(1, page) - 1) * PAGE_SIZE
    data = await database.get_admin_questions_page(search=q, limit=PAGE_SIZE, offset=offset)
    return await _render(
        request=request,
        name='admin_questions.html',
        context=_admin_context(
            request,
            'questions',
            data=data,
            page=max(1, page),
            page_size=PAGE_SIZE,
            search=q,
            search_url=quote_plus(q),
        ),
    )


@admin_router.post('/admin/questions/delete')
@admin_router.post('/api/admin/questions/delete')
async def admin_question_delete(
    request: Request,
    test_key: str = Form(...),
    question_key: str = Form(...),
    return_to: str = Form('/admin/questions'),
    csrf_token: str = Form(..., alias=ADMIN_CSRF_FIELD),
):
    _require_admin_or_login(request)
    verify_admin_csrf(request, csrf_token)
    deleted = await database.delete_admin_question(test_key, question_key)
    if _wants_json(request):
        return JSONResponse({'ok': True, 'deleted': deleted})
    fallback = f'/admin/tests/{quote(test_key, safe="")}' if test_key else '/admin/questions'
    return RedirectResponse(url=_safe_admin_redirect(return_to, fallback), status_code=303)


# ── OpenEdu V2 course hierarchy ───────────────────────────────────

@admin_router.get('/admin/v2/courses', response_class=HTMLResponse)
@admin_router.get('/api/admin/v2/courses', response_class=HTMLResponse)
async def admin_v2_courses(request: Request, page: int = 1, q: str = ''):
    _require_admin_or_login(request)
    offset = (max(1, page) - 1) * PAGE_SIZE
    data = await database.get_admin_v2_courses_page(search=q, limit=PAGE_SIZE, offset=offset)
    return await _render(
        request=request,
        name='admin_v2_courses.html',
        context=_admin_context(
            request,
            'v2_courses',
            data=data,
            page=max(1, page),
            page_size=PAGE_SIZE,
            search=q,
            search_url=quote_plus(q),
        ),
    )


@admin_router.get('/admin/v2/courses/{course_id:path}', response_class=HTMLResponse)
@admin_router.get('/api/admin/v2/courses/{course_id:path}', response_class=HTMLResponse)
async def admin_v2_course_detail(request: Request, course_id: str):
    _require_admin_or_login(request)
    data = await database.get_admin_v2_course_detail(course_id)
    if not data.get('course'):
        raise HTTPException(status_code=404, detail='Курс не найден')
    return await _render(
        request=request,
        name='admin_v2_course_detail.html',
        context=_admin_context(request, 'v2_courses', data=data),
    )


@admin_router.post('/admin/v2/purge')
@admin_router.post('/api/admin/v2/purge')
async def admin_v2_purge(request: Request, csrf_token: str = Form(..., alias=ADMIN_CSRF_FIELD)):
    _require_admin_or_login(request)
    verify_admin_csrf(request, csrf_token)
    await database.delete_admin_v2_all()
    return RedirectResponse(url='/admin/v2/courses', status_code=303)


@admin_router.post('/admin/v2/courses/delete')
@admin_router.post('/api/admin/v2/courses/delete')
async def admin_v2_course_delete(
    request: Request,
    course_id: str = Form(...),
    csrf_token: str = Form(..., alias=ADMIN_CSRF_FIELD),
):
    _require_admin_or_login(request)
    verify_admin_csrf(request, csrf_token)
    deleted = await database.delete_admin_v2_course(course_id)
    if _wants_json(request):
        return JSONResponse({'ok': True, 'deleted': deleted})
    return RedirectResponse(url='/admin/v2/courses', status_code=303)


@admin_router.post('/admin/v2/chapters/delete')
@admin_router.post('/api/admin/v2/chapters/delete')
async def admin_v2_chapter_delete(
    request: Request,
    course_id: str = Form(...),
    chapter_id: str = Form(...),
    csrf_token: str = Form(..., alias=ADMIN_CSRF_FIELD),
):
    _require_admin_or_login(request)
    verify_admin_csrf(request, csrf_token)
    deleted = await database.delete_admin_v2_chapter(course_id, chapter_id)
    if _wants_json(request):
        return JSONResponse({'ok': True, 'deleted': deleted})
    return RedirectResponse(url=f'/admin/v2/courses/{quote(course_id, safe="")}', status_code=303)


@admin_router.post('/admin/v2/sequentials/delete')
@admin_router.post('/api/admin/v2/sequentials/delete')
async def admin_v2_sequential_delete(
    request: Request,
    course_id: str = Form(...),
    sequential_id: str = Form(...),
    csrf_token: str = Form(..., alias=ADMIN_CSRF_FIELD),
):
    _require_admin_or_login(request)
    verify_admin_csrf(request, csrf_token)
    deleted = await database.delete_admin_v2_sequential(course_id, sequential_id)
    if _wants_json(request):
        return JSONResponse({'ok': True, 'deleted': deleted})
    return RedirectResponse(url=f'/admin/v2/courses/{quote(course_id, safe="")}', status_code=303)


@admin_router.post('/admin/v2/questions/delete')
@admin_router.post('/api/admin/v2/questions/delete')
async def admin_v2_question_delete(
    request: Request,
    test_key: str = Form(...),
    question_key: str = Form(...),
    course_id: str = Form(''),
    csrf_token: str = Form(..., alias=ADMIN_CSRF_FIELD),
):
    _require_admin_or_login(request)
    verify_admin_csrf(request, csrf_token)
    deleted = await database.delete_admin_v2_question(test_key, question_key)
    if _wants_json(request):
        return JSONResponse({'ok': True, 'deleted': deleted})
    if course_id:
        return RedirectResponse(url=f'/admin/v2/courses/{quote(course_id, safe="")}', status_code=303)
    return RedirectResponse(url='/admin/v2/courses', status_code=303)


# ── Unknown Tasks & Runtime Rules (Wave 3) ────────────────────────

def _unknown_task_status(value: str) -> str:
    status = value.strip().lower()
    return 'supported' if status == 'resolved' else status


@admin_router.get('/admin/unknown-tasks', response_class=HTMLResponse)
@admin_router.get('/api/admin/unknown-tasks', response_class=HTMLResponse)
async def admin_unknown_tasks(
    request: Request,
    status_filter: str = '',
    status: str = '',
    reason: str = '',
    course_id: str = '',
    block_type: str = '',
    page: int = 1,
):
    _require_admin_or_login(request)
    if request.query_params.get('tab') == 'lms_quarantine':
        return await _quarantine_page(request, request.query_params, page)
    if request.query_params.get('tab') == 'lms':
        return await _catalog(request, page, tasks=True)
    effective_status = _unknown_task_status(status or status_filter)
    current_page = max(1, page)
    offset = (current_page - 1) * PAGE_SIZE
    data = await database.get_admin_unknown_tasks_page(
        status_filter=effective_status,
        reason=reason,
        course_id=course_id,
        block_type=block_type,
        limit=PAGE_SIZE,
        offset=offset,
    )
    total_pages = max(1, (int(data.get('total') or 0) + PAGE_SIZE - 1) // PAGE_SIZE)
    filter_params = {
        k: v
        for k, v in {
            'status': data.get('status_filter', ''),
            'reason': data.get('reason', ''),
            'course_id': data.get('course_id', ''),
            'block_type': data.get('block_type', ''),
        }.items()
        if v
    }
    return await _render(
        request=request,
        name='admin_unknown_tasks.html',
        context=_admin_context(
            request,
            'unknown_tasks',
            data=data,
            page=current_page,
            page_size=PAGE_SIZE,
            total_pages=total_pages,
            statuses=('new', 'triaged', 'supported', 'ignored'),
            filter_query=urlencode(filter_params),
        ),
    )


@admin_router.get('/admin/unknown-tasks.json')
@admin_router.get('/api/admin/unknown-tasks.json')
async def admin_unknown_tasks_export(
    request: Request,
    status_filter: str = '',
    status: str = '',
    reason: str = '',
    course_id: str = '',
    block_type: str = '',
    limit: int = 500,
):
    require_admin_session(request)
    effective_status = _unknown_task_status(status or status_filter)
    items = await database.export_unknown_tasks(
        status_filter=effective_status,
        reason=reason,
        course_id=course_id,
        block_type=block_type,
        limit=limit,
    )
    return await run_in_threadpool(
        JSONResponse,
        {
            'count': len(items),
            'filters': {
                'status': effective_status,
                'reason': reason.strip().lower(),
                'course_id': course_id.strip(),
                'block_type': block_type.strip(),
            },
            'items': items,
        }
    )


@admin_router.post('/admin/unknown-tasks/status')
@admin_router.post('/api/admin/unknown-tasks/status')
async def admin_unknown_task_status_update(
    request: Request,
    structure_hash: str = Form(...),
    status: str = Form(...),
    return_to: str = Form('/admin/unknown-tasks'),
    csrf_token: str = Form(..., alias=ADMIN_CSRF_FIELD),
):
    _require_admin_or_login(request)
    verify_admin_csrf(request, csrf_token)
    clean_status = _unknown_task_status(status)
    if clean_status not in UNKNOWN_TASK_STATUSES:
        raise HTTPException(
            status_code=http_status.HTTP_400_BAD_REQUEST,
            detail='Недопустимый статус (разрешены: new, triaged, supported, ignored)',
        )
    hashes = (await request.form()).getlist('structure_hash')
    if len(hashes) > 1:
        async with database.pool.acquire(timeout=2) as conn:
            updated = await conn.fetchval('''
                WITH changed AS (
                    UPDATE openedu_v2_unknown_tasks SET status=$2
                    WHERE structure_hash=ANY($1::text[]) RETURNING 1
                ) SELECT count(*) FROM changed
            ''', hashes, clean_status)
    else:
        updated = await database.update_unknown_task_status(structure_hash, clean_status)
    if _wants_json(request):
        return JSONResponse({'ok': True, 'updated': updated, 'status': clean_status})
    return RedirectResponse(url=_safe_admin_redirect(return_to, '/admin/unknown-tasks'), status_code=303)


async def _lms_editor(request, raw=None, error=None):
    doc, etag, updated = await lms_runtime.read(database.pool, fresh=True)
    return await _render(
        request=request, name='admin_rules.html', status_code=400 if error else 200,
        context=_admin_context(request, 'rules', lms=True, rules_version=doc['version'],
            updated_at=updated.strftime('%d.%m.%Y %H:%M') if updated else '—',
            updated_by='Система' if doc['version'] == 1 else 'Администратор', etag=etag,
            rules_json_text=raw if raw is not None else json.dumps(doc, ensure_ascii=False, indent=2),
            default_rules_json=json.dumps(lms_runtime.baseline(), ensure_ascii=False, indent=2),
            saved=not error and request.query_params.get('saved') == '1', error=error),
    )


@admin_router.get('/admin/rules', response_class=HTMLResponse)
@admin_router.get('/api/admin/rules', response_class=HTMLResponse)
async def admin_rules_page(request: Request):
    _require_admin_or_login(request)
    if request.query_params.get('tab') == 'lms':
        return await _lms_editor(request)
    data = await database.get_openedu_runtime_rules()
    rules = data.get('rules') or get_default_runtime_rules()
    rules_version = int(data.get('rulesVersion') or 1)
    etag = compute_rules_etag(rules_version, rules)
    return await _render(
        request=request,
        name='admin_rules.html',
        context=_admin_context(
            request,
            'rules',
            rules_version=rules_version,
            updated_at=data.get('updatedAt') or '-',
            updated_by=data.get('updatedBy') or 'system',
            etag=etag,
            rules_json_text=json.dumps(rules, ensure_ascii=False, indent=2),
            default_rules_json=json.dumps(get_default_runtime_rules(), ensure_ascii=False, indent=2),
            error=None,
            saved=(request.query_params.get('saved') == '1'),
        ),
    )


@admin_router.post('/admin/rules', response_class=HTMLResponse)
@admin_router.post('/api/admin/rules', response_class=HTMLResponse)
async def admin_rules_submit(
    request: Request,
    rules_json: str = Form(...),
    csrf_token: str = Form(..., alias=ADMIN_CSRF_FIELD),
):
    _require_admin_or_login(request)
    verify_admin_csrf(request, csrf_token)

    error_message: str | None = None
    if request.query_params.get('tab') == 'lms' or (await request.form()).get('tab') == 'lms':
        try:
            doc = lms_runtime.validate(rules_json)
        except ValidationError as exc:
            first = exc.errors(include_input=False)[0]
            location = '.'.join(map(str, first['loc'])) or 'JSON'
            return await _lms_editor(request, rules_json, f"Ошибка в {location} — {first['msg']}")
        except ValueError as exc:
            return await _lms_editor(request, rules_json, str(exc))
        await lms_runtime.save(database.pool, doc)
        return RedirectResponse(url='/admin/rules?tab=lms&saved=1', status_code=303)
    validated_rules: dict | None = None
    try:
        parsed = json.loads(rules_json)
        if not isinstance(parsed, dict):
            raise ValueError('Корневой JSON должен быть объектом')
        validated_rules = validate_runtime_rules(parsed)
    except json.JSONDecodeError as exc:
        error_message = f'Ошибка разбора JSON: {exc}'
    except ValidationError as exc:
        parts = []
        for err in exc.errors()[:6]:
            loc = '.'.join(str(p) for p in (err.get('loc') or []))
            msg = str(err.get('msg') or 'validation error')
            parts.append(f'{loc}: {msg}' if loc else msg)
        error_message = 'Ошибка валидации правил: ' + '; '.join(parts)
    except ValueError as exc:
        error_message = f'Ошибка валидации правил: {exc}'

    if error_message is not None or validated_rules is None:
        if _wants_json(request):
            return JSONResponse({'ok': False, 'error': error_message}, status_code=400)
        current = await database.get_openedu_runtime_rules()
        current_rules = current.get('rules') or get_default_runtime_rules()
        current_version = int(current.get('rulesVersion') or 1)
        return await _render(
            request=request,
            name='admin_rules.html',
            context=_admin_context(
                request,
                'rules',
                rules_version=current_version,
                updated_at=current.get('updatedAt') or '-',
                updated_by=current.get('updatedBy') or 'system',
                etag=compute_rules_etag(current_version, current_rules),
                rules_json_text=rules_json,
                default_rules_json=json.dumps(get_default_runtime_rules(), ensure_ascii=False, indent=2),
                error=error_message,
                saved=False,
            ),
            status_code=400,
        )

    saved_data = await database.update_openedu_runtime_rules(validated_rules, updated_by='admin')
    if _wants_json(request):
        return JSONResponse({'ok': True, **saved_data})
    return RedirectResponse(url='/admin/rules?saved=1', status_code=303)


# ── Data / Metrics API (JSON) ─────────────────────────────────────

@admin_router.get('/admin/data')
@admin_router.get('/api/admin/data')
async def admin_data(request: Request):
    require_admin_session(request)
    return await database.get_admin_overview()


@admin_router.get('/admin/metrics')
@admin_router.get('/api/admin/metrics')
async def admin_metrics(request: Request, days: int = 7):
    # Keep the original JSON contract for programmatic clients and explicit exports.
    output = request.query_params.get('format')
    if output == 'json' or (output != 'html' and 'text/html' not in request.headers.get('accept', '')):
        require_admin_session(request)
        return await database.get_admin_metrics()
    _require_admin_or_login(request)
    days = _period(days)
    metrics = await database.get_admin_metrics()
    report = await reports.dashboard(days, section='metrics')
    return await _render(
        request=request, name='admin_metrics.html.jinja',
        context=_admin_context(request, 'metrics', days=days, conflicts=metrics['contradictions'],
                               public=await database.get_public_stats(), **report),
        headers={'Vary': 'Accept'},
    )


@admin_router.get('/admin/api/v3/metrics')
@admin_router.get('/api/admin/api/v3/metrics')
async def lms_v3_metrics(request: Request):
    require_admin_session(request)
    pool = database.pool
    if pool is None:
        raise HTTPException(503, 'LMS metrics unavailable')
    try:
        async with pool.acquire(timeout=2) as conn:
            rows = await conn.fetch(LMS_METRICS)
    except (TimeoutError, asyncpg.QueryCanceledError) as exc:
        raise HTTPException(503, 'LMS metrics unavailable') from exc
    return {'windowDays': 7, 'results': [dict(row) for row in rows]}


@admin_router.get('/admin/api/v3/unknown-tasks')
@admin_router.get('/api/admin/api/v3/unknown-tasks')
async def lms_v3_unknown_tasks(
    request: Request, platform: str | None = None, site_host: str | None = None,
    qtype: str | None = None, reason: str | None = None, status: str | None = None,
    days: int = 14, limit: int = 100,
):
    require_admin_session(request)
    pool = database.pool
    if pool is None:
        raise HTTPException(503, 'LMS unknown tasks unavailable')
    try:
        return await list_unknown_tasks(
            pool, platform=platform or None, site_host=site_host or None, qtype=qtype or None,
            reason=reason or None, status=status or None, days=days, limit=limit,
        )
    except (TimeoutError, asyncpg.QueryCanceledError) as exc:
        raise HTTPException(503, 'LMS unknown tasks unavailable') from exc

async def _quarantine_page(request, values, page=1, report=None):
    filters = {k: values.get(k, '').strip() for k in ('site_host', 'qtype', 'reason', 'status')}
    page = max(1, min(page, 10**6))
    async with database.pool.acquire(timeout=2) as conn:
        rows = await conn.fetch(f"""
            SELECT id,platform,site_host,qtype,reason,status,occurrences,payload,recovered_question_key,
                   recovery_error,updated_at FROM lms_quarantine WHERE {lms_quarantine.FILTER}
                   AND ($4::text='' OR status=$4) ORDER BY id DESC LIMIT $5 OFFSET $6
        """, *filters.values(), PAGE_SIZE+1, (page-1)*PAGE_SIZE, timeout=3)
    return await _render(request=request, name='admin_quarantine.html', context=_admin_context(
        request, 'unknown_tasks', filters=filters, page=page, more=len(rows)>PAGE_SIZE,
        rows=rows[:PAGE_SIZE], report=report))


@admin_router.post('/admin/lms/quarantine/recover')
@admin_router.post('/api/admin/lms/quarantine/recover')
async def admin_lms_recover(request: Request):
    api = request.url.path.startswith('/api/')
    if api:
        require_admin_session(request)
    else:
        _require_admin_or_login(request)
    try:
        values = await request.json() if api else dict(await request.form())
        if not isinstance(values, dict):
            raise ValueError
        token = values.pop(ADMIN_CSRF_FIELD, request.headers.get('x-csrf-token', ''))
        return_to = str(values.pop('return_to', '') or '').strip() if not api else ''
        verify_admin_csrf(request, token)
        raw_status = str(values.get('status') or '').strip().lower()
        if raw_status in ('recovered', 'discarded'):
            err_msg = 'Восстановление доступно только для записей со статусом «Новые»'
            if api or not return_to:
                raise HTTPException(http_status.HTTP_400_BAD_REQUEST, err_msg)
            safe_base = _safe_admin_redirect(return_to, '/admin/unknown-tasks?tab=lms_quarantine')
            sep = '&' if '?' in safe_base else '?'
            return RedirectResponse(url=f"{safe_base}{sep}{urlencode({'op_notice': err_msg})}", status_code=303)
        params = lms_quarantine.Recovery.model_validate(values, strict=api)
    except (ValueError, TypeError):
        raise HTTPException(422, 'Проверьте фильтры и размер пакета от 1 до 200') from None
    result = await lms_quarantine.recover(database.pool, params)
    if api:
        return result
    if return_to:
        safe_base = _safe_admin_redirect(return_to, '/admin/unknown-tasks?tab=lms_quarantine')
        sep = '&' if '?' in safe_base else '?'
        mode = 'Проверка без записи' if result.get('dry_run') else 'Восстановление'
        notice = (
            f"{mode}: обработано {result.get('processed', 0)}, "
            f"пропущено {result.get('skipped', 0)}, записано {result.get('recovered', 0)}"
        )
        return RedirectResponse(url=f"{safe_base}{sep}{urlencode({'op_notice': notice})}", status_code=303)
    return await _quarantine_page(request, values, report=result)
