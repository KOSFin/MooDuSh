from __future__ import annotations

import asyncio
import json
import logging
import re
from contextlib import asynccontextmanager, suppress
from datetime import datetime, timezone
from typing import Any, Optional

import asyncpg
from fastapi import APIRouter, Depends, FastAPI, Request, Response
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute

from .admin import admin_router
from .announcements import announcements_router
from .db_maintenance import router as maintenance_router
from .bot import start_bot, stop_bot
from .config import settings
from .database import database
from .lms_v3_router import router as lms_v3_router
from .public_stats import create_public_router
from .request_limits import read_bounded_body
from .runtime_rules import compute_rules_etag, etag_matches
from .schemas import (
    ApplyEventsBatchIn,
    ExtensionEventIn,
    LogPayloadIn,
    LogPayloadV2In,
    OpenEduAttemptIn,
    OpenEduSolutionsQueryIn,
    OpenEduV2AttemptIn,
    OpenEduV2SolutionsQueryIn,
    UnknownTasksBatchIn,
)
from .security import enforce_actor_rate_limit, enforce_ip_rate_limit, require_api_token, set_database_ref
from .telegram import close_telegram_http_client, spawn_forward, spawn_forward_v2

logger = logging.getLogger('moodush.api')
if not logger.handlers:
    _handler = logging.StreamHandler()
    _handler.setFormatter(logging.Formatter('%(asctime)s %(levelname)s %(name)s %(message)s'))
    logger.addHandler(_handler)
    logger.setLevel(logging.INFO)

_SEMVER_RE = re.compile(r'^[vV]?(\d+(?:\.\d+)*)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$')


def parse_semver(value: str) -> tuple[tuple[int, ...], str] | None:
    text = str(value or '').strip()
    if not text:
        return None
    match = _SEMVER_RE.match(text)
    if not match:
        return None
    numeric_parts = tuple(int(part) for part in match.group(1).split('.'))
    prerelease = str(match.group(2) or '').strip()
    return numeric_parts, prerelease


def is_version_outdated(current: str, target: str) -> bool:
    cur = parse_semver(current)
    tgt = parse_semver(target)
    if cur is None or tgt is None:
        return False
    cur_nums, cur_pre = cur
    tgt_nums, tgt_pre = tgt
    max_len = max(len(cur_nums), len(tgt_nums))
    cur_padded = cur_nums + (0,) * (max_len - len(cur_nums))
    tgt_padded = tgt_nums + (0,) * (max_len - len(tgt_nums))
    if cur_padded != tgt_padded:
        return cur_padded < tgt_padded
    # Same numeric core: prerelease is older than final release (e.g. 3.1.1-beta.1 < 3.1.1).
    if cur_pre and not tgt_pre:
        return True
    if not cur_pre and tgt_pre:
        return False
    if cur_pre and tgt_pre:
        return cur_pre < tgt_pre
    return False


def _normalize_metric_endpoint(path: str) -> str:
    clean = str(path or '').strip() or '/'
    if clean.startswith('/api/'):
        clean = clean[4:]
    elif clean == '/api':
        clean = '/'
    return clean[:160]


def _summarize_validation_errors(errors: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], str]:
    summary: list[dict[str, Any]] = []
    first_type = 'validation_error'
    for idx, err in enumerate(errors[:5]):
        err_type = str(err.get('type') or 'validation_error')
        if idx == 0:
            first_type = err_type
        loc = '.'.join(str(part) for part in (err.get('loc') or []))
        inp = err.get('input')
        input_len: int | None = None
        if isinstance(inp, (list, dict, str, bytes, tuple, set)):
            input_len = len(inp)
        summary.append({
            'loc': loc,
            'type': err_type,
            'input_len': input_len,
        })
    return summary, first_type


async def _monitor_loop() -> None:
    loop = asyncio.get_running_loop()
    while True:
        started = loop.time()
        await asyncio.sleep(1)
        lag = loop.time() - started - 1
        if lag >= 0.5:
            logger.warning('Event loop lag_ms=%.1f', lag * 1000)


@asynccontextmanager
async def lifespan(_: FastAPI):
    await database.connect()
    set_database_ref(database)
    monitor = asyncio.create_task(_monitor_loop())
    repair_task = asyncio.create_task(database.run_repair_worker())
    try:
        await start_bot(database)
        yield
    finally:
        monitor.cancel()
        with suppress(asyncio.CancelledError):
            await monitor
        repair_task.cancel()
        with suppress(asyncio.CancelledError):
            await repair_task
        await stop_bot()
        await close_telegram_http_client()
        await database.disconnect()


def create_app(app_env: str | None = None) -> FastAPI:
    effective_env = (settings.app_env if app_env is None else app_env).strip().lower()
    is_prod = effective_env == 'production'

    application = FastAPI(
        title=settings.app_name,
        lifespan=lifespan,
        docs_url=None if is_prod else '/docs',
        redoc_url=None if is_prod else '/redoc',
        openapi_url=None if is_prod else '/openapi.json',
    )

    application.add_middleware(
        CORSMiddleware,
        allow_origins=[
            'https://paramext.ruka.me',
            'https://syncshare.naloaty.me',
            'https://syncshare.ru',
        ],
        allow_origin_regex=r'^(https://([a-z0-9-]+\.)?openedu\.ru|chrome-extension://[a-z]{32})$',
        allow_credentials=False,
        allow_methods=['*'],
        allow_headers=['*'],
        expose_headers=['ETag', 'X-Moodush-Lms-Capabilities'],
        max_age=86400,
    )

    @application.exception_handler(RequestValidationError)
    async def validation_exception_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
        errors = list(exc.errors())
        summary, first_type = _summarize_validation_errors(errors)
        user_id = getattr(request.state, 'user_id', None)
        request.state.error_type = first_type
        log_record = {
            'event': 'request_validation_error',
            'path': request.url.path,
            'user_id': user_id,
            'error_count': len(errors),
            'errors': summary,
        }
        logger.warning(json.dumps(log_record, ensure_ascii=False))
        await database.record_api_error_metric(
            _normalize_metric_endpoint(request.url.path),
            422,
            first_type,
        )
        request.state.error_metric_recorded = True
        return JSONResponse(
            status_code=422,
            content={'detail': jsonable_encoder(errors)},
        )

    @application.middleware('http')
    async def add_security_headers_and_metrics(request: Request, call_next):
        try:
            response = await call_next(request)
        except Exception as exc:
            await database.record_api_error_metric(
                _normalize_metric_endpoint(request.url.path),
                500,
                type(exc).__name__,
            )
            raise

        response.headers.setdefault('X-Content-Type-Options', 'nosniff')
        response.headers.setdefault('X-Frame-Options', 'DENY')
        response.headers.setdefault('Referrer-Policy', 'same-origin')
        response.headers.setdefault('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
        if request.url.path.startswith('/admin') or request.url.path.startswith('/api/admin'):
            response.headers.setdefault('Cache-Control', 'no-store')

        if (
            not getattr(request.state, 'error_metric_recorded', False)
            and (response.status_code in {401, 422, 429} or response.status_code >= 500)
        ):
            error_type = getattr(request.state, 'error_type', '') or f'http_{response.status_code}'
            await database.record_api_error_metric(
                _normalize_metric_endpoint(request.url.path),
                response.status_code,
                error_type,
            )
        return response

    application.include_router(admin_router)
    application.include_router(announcements_router)
    application.include_router(maintenance_router)
    application.include_router(lms_v3_router)
    application.include_router(lms_v3_router, prefix='/api')
    public_router = create_public_router()
    application.include_router(public_router)
    application.include_router(public_router, prefix='/api')
    _register_routes(application)
    return application


def _split_csv(value: str) -> set[str]:
    return {part.strip() for part in str(value or '').split(',') if part.strip()}


def _is_known_build_id(value: str) -> bool:
    known = _split_csv(settings.extension_known_build_ids)
    return not known or str(value or '').strip() in known


def _is_known_parser_version(value: str) -> bool:
    known = _split_csv(settings.openedu_known_parser_versions)
    return not known or str(value or '').strip() in known


class OpenEduDataRoute(APIRoute):
    def get_route_handler(self):
        handler = super().get_route_handler()

        async def limited(request: Request):
            await read_bounded_body(request, 4 * 1024 * 1024)
            try:
                return await handler(request)
            except (TimeoutError, asyncpg.QueryCanceledError, asyncpg.LockNotAvailableError, asyncpg.DeadlockDetectedError) as exc:
                logger.warning('OpenEdu busy path=%s type=%s', request.url.path, type(exc).__name__)
                return JSONResponse({'detail': 'OpenEdu busy'}, status_code=503, headers={'Retry-After': '2'})

        return limited


def _register_routes(application: FastAPI) -> None:
    # ── Health ─────────────────────────────────────────────────────

    @application.get('/')
    @application.get('/api')
    async def root() -> dict:
        return {'service': settings.app_name, 'env': settings.app_env, 'status': 'ok'}

    @application.get('/health')
    @application.get('/healthz')
    @application.get('/api/health')
    @application.get('/api/healthz')
    async def healthcheck(request: Request):
        db_ok = await database.check_health(timeout=2.0)
        payload = {
            'status': 'ok' if db_ok else 'degraded',
            'database': 'ok' if db_ok else 'unavailable',
            'service': settings.app_name,
            'env': settings.app_env,
            'timestamp': datetime.now(timezone.utc).isoformat().replace('+00:00', 'Z'),
        }
        if not db_ok:
            # Do not acquire another connection for metrics when the probe timed out.
            request.state.error_metric_recorded = True
            return JSONResponse(status_code=503, content=payload)
        return payload

    @application.get('/v2/status')
    @application.get('/api/v2/status')
    async def legacy_status() -> dict:
        return {'maintenance': False, 'highDemand': False}

    @application.get('/v2/update')
    @application.get('/api/v2/update')
    async def legacy_update(version: str = '', build_id: str = '') -> dict:
        latest = settings.extension_project_version or settings.extension_latest_version or '3.5.2'
        required = settings.extension_required_version or ''
        update_required = bool(
            version and (
                is_version_outdated(version, latest)
                or (required and is_version_outdated(version, required))
            )
        )
        return {
            'updateRequired': update_required,
            'latestVersion': latest,
            'projectVersion': latest,
            'requiredVersion': required,
            'releaseUrl': settings.extension_release_url,
            'repositoryUrl': settings.extension_repository_url,
            'buildKnown': _is_known_build_id(build_id),
        }

    @application.get('/v2/version')
    @application.get('/api/v2/version')
    async def extension_project_version() -> dict:
        version = settings.extension_project_version or settings.extension_latest_version or '3.5.2'
        return {
            'projectVersion': version,
            'latestVersion': version,
            'requiredVersion': settings.extension_required_version or '',
            'releaseUrl': settings.extension_release_url,
            'repositoryUrl': settings.extension_repository_url,
        }

    # ── OpenEdu API V1 ─────────────────────────────────────────────

    @application.post('/v1/openedu/attempts')
    @application.post('/api/v1/openedu/attempts')
    async def post_openedu_attempt(payload: OpenEduAttemptIn, user_id: Optional[int] = Depends(require_api_token)) -> dict:
        await database.upsert_openedu_attempt(payload.model_dump(), user_id=user_id)
        return {'ok': True}

    @application.post('/v1/openedu/solutions/query')
    @application.post('/api/v1/openedu/solutions/query')
    async def post_openedu_query(payload: OpenEduSolutionsQueryIn, user_id: Optional[int] = Depends(require_api_token)) -> dict:
        from .database import (
            compute_question_fingerprint as _fingerprint,
            is_exact_question_content_match as _is_exact_match,
            normalize_answer_text as _norm_answer,
            normalize_prompt as _norm,
        )

        question_keys = payload.questionKeys
        if not question_keys and payload.questions:
            question_keys = [q.questionKey for q in payload.questions]

        stats = await database.query_openedu_stats(payload.context.testKey, question_keys)
        question_meta = await database.query_openedu_question_metadata(payload.context.testKey, question_keys)

        if payload.questions:
            missing = []
            for q in payload.questions:
                entry = stats.get(q.questionKey)
                has_answers = entry and (entry.get('verifiedAnswers') or entry.get('incorrectAnswers') or entry.get('fallbackAnswers'))
                if has_answers:
                    meta = question_meta.get(q.questionKey) or {}
                    if meta and not _is_exact_match(
                        meta.get('promptNorm', ''),
                        meta.get('questionFingerprint', ''),
                        q.prompt,
                        q.answers or [],
                    ):
                        stats[q.questionKey] = {'completedCount': 0, 'verifiedAnswers': [], 'incorrectAnswers': [], 'fallbackAnswers': []}
                        entry = stats[q.questionKey]
                        has_answers = False
                if not has_answers and q.prompt:
                    answer_norms_set = set()
                    for answer in (q.answers or []):
                        answer_norm = _norm_answer(answer)
                        if answer_norm:
                            answer_norms_set.add(answer_norm)
                    answer_norms = sorted(answer_norms_set)
                    missing.append(
                        {
                            'questionKey': q.questionKey,
                            'promptNorm': _norm(q.prompt),
                            'answerNorms': answer_norms,
                            'questionFingerprint': _fingerprint(q.prompt, q.answers or []),
                        }
                    )
            if missing:
                content_matches = await database.find_question_stats_by_fingerprint(payload.context.testKey, missing)
                for qk, content_stats in content_matches.items():
                    stats[qk] = content_stats

                remaining = [item for item in missing if item['questionKey'] not in content_matches]
                if remaining:
                    similar = await database.find_similar_question_stats(payload.context.testKey, remaining)
                    for qk, sim_stats in similar.items():
                        stats[qk] = sim_stats

        return {'statsByQuestion': stats}

    # ── OpenEdu API V2 ─────────────────────────────────────────────

    data_router = APIRouter(route_class=OpenEduDataRoute)

    @data_router.post('/v2/openedu/attempts')
    @data_router.post('/api/v2/openedu/attempts')
    async def post_openedu_v2_attempt(payload: OpenEduV2AttemptIn, user_id: Optional[int] = Depends(require_api_token)) -> dict:
        result = await database.upsert_openedu_v2_attempt(payload.model_dump(), user_id=user_id)
        return {
            'ok': True,
            'accepted': result.get('accepted', 0),
            'quarantined': result.get('quarantined', 0),
            'duplicate': bool(result.get('duplicate', 0)),
            'buildKnown': _is_known_build_id(payload.client.buildId),
            'parserKnown': _is_known_parser_version(payload.client.parserVersion),
        }

    @data_router.post('/v2/openedu/solutions/query')
    @data_router.post('/api/v2/openedu/solutions/query')
    async def post_openedu_v2_query(payload: OpenEduV2SolutionsQueryIn, user_id: Optional[int] = Depends(require_api_token)) -> dict:
        await database.update_user_client_meta(user_id, payload.client.model_dump())
        question_keys = payload.questionKeys
        if not question_keys and payload.questions:
            question_keys = [q.questionKey for q in payload.questions]

        questions_payload = []
        for q in payload.questions:
            dumped = q.model_dump()
            dumped['rawAnswersLen'] = q.raw_answers_len
            questions_payload.append(dumped)

        stats = await database.query_openedu_v2_stats(
            payload.context.testKey,
            question_keys,
            questions=questions_payload or None,
        )
        try:
            await database.record_v2_query_metrics(
                payload.context.testKey,
                questions_payload,
                stats,
                user_id=user_id,
            )
        except Exception as exc:
            logger.debug('Failed to record v2 query metrics: %s', exc)

        return {
            'statsByQuestion': stats,
            'buildKnown': _is_known_build_id(payload.client.buildId),
            'parserKnown': _is_known_parser_version(payload.client.parserVersion),
        }

    application.include_router(data_router)

    @application.post('/v2/openedu/unknown-tasks')
    @application.post('/api/v2/openedu/unknown-tasks')
    async def post_openedu_unknown_tasks(
        request: Request,
        payload: UnknownTasksBatchIn,
        user_id: Optional[int] = Depends(require_api_token),
    ) -> dict:
        enforce_actor_rate_limit(
            request,
            user_id,
            'unknown_tasks',
            settings.unknown_tasks_rate_limit_per_minute,
        )
        result = await database.upsert_openedu_v2_unknown_tasks(
            [item.model_dump() for item in payload.items],
            user_id=user_id,
            client=payload.client.model_dump() if payload.client else None,
        )
        return {'ok': True, 'accepted': result.get('accepted', 0)}

    @application.get('/v2/openedu/rules')
    @application.get('/api/v2/openedu/rules')
    async def get_openedu_rules(request: Request) -> Response:
        data = await database.get_openedu_runtime_rules()
        rules_version = int(data.get('rulesVersion') or 1)
        rules = data.get('rules') or {}
        etag = compute_rules_etag(rules_version, rules)
        headers = {
            'ETag': etag,
            'Cache-Control': 'public, max-age=300',
        }
        if etag_matches(request.headers.get('if-none-match'), etag):
            return Response(status_code=304, headers=headers)
        return JSONResponse(
            content={
                'rulesVersion': rules_version,
                'updatedAt': data.get('updatedAt'),
                'rules': rules,
            },
            headers=headers,
        )

    @application.post('/v2/openedu/apply-events')
    @application.post('/api/v2/openedu/apply-events')
    async def post_openedu_apply_events(
        request: Request,
        payload: ApplyEventsBatchIn,
        user_id: Optional[int] = Depends(require_api_token),
    ) -> dict:
        enforce_actor_rate_limit(
            request,
            user_id,
            'apply_events',
            settings.apply_events_rate_limit_per_minute,
        )
        result = await database.record_openedu_v2_apply_events(
            [item.model_dump() for item in payload.items],
            user_id=user_id,
            client=payload.client.model_dump() if payload.client else None,
        )
        return {'ok': True, 'accepted': result.get('accepted', 0)}

    @application.get('/v2/users/me/stats')
    @application.get('/api/v2/users/me/stats')
    async def get_v2_me_stats(user_id: Optional[int] = Depends(require_api_token)) -> dict:
        return {'ok': True, 'stats': await database.get_user_public_stats(user_id)}

    @application.post('/v2/extension/events')
    @application.post('/api/v2/extension/events')
    async def post_extension_event(request: Request, payload: ExtensionEventIn) -> dict:
        enforce_ip_rate_limit(
            request,
            'extension_events',
            settings.extension_events_rate_limit_per_minute,
        )
        data = payload.model_dump()
        known_builds = _split_csv(settings.extension_known_build_ids)
        if known_builds and data.get('buildId') and data['buildId'] not in known_builds and data['buildId'] != 'local-dev':
            data['buildId'] = 'other'
        await database.record_extension_event(data)
        return {'ok': True}

    # ── Client logs ────────────────────────────────────────────────

    @application.post('/v1/logs/client')
    @application.post('/api/v1/logs/client')
    async def post_extension_log(payload: LogPayloadIn, user_id: Optional[int] = Depends(require_api_token)) -> dict:
        serialized = payload.model_dump()
        spawn_forward(serialized['kind'], serialized['payload'], serialized['system'])
        return {'ok': True}

    @application.post('/v2/logs/client')
    @application.post('/api/v2/logs/client')
    async def post_extension_log_v2(request: Request, payload: LogPayloadV2In, user_id: Optional[int] = Depends(require_api_token)) -> dict:
        serialized = payload.model_dump()
        await database.write_client_log_v2(serialized, user_id=user_id)
        severity = serialized.get('severity') or 'error'
        if severity in {'warning', 'error', 'critical'}:
            spawn_forward_v2(
                serialized['kind'],
                serialized.get('payload') or {},
                serialized.get('system') or {},
                serialized.get('client') or {},
                {
                    'user_id': user_id,
                    'auth_type': getattr(request.state, 'auth_token_type', ''),
                    'severity': severity,
                },
            )
        return {'ok': True}


app = create_app()
