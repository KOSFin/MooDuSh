"""Both v3 route prefixes share validation, authorization and rate buckets."""
import hashlib
import hmac
from typing import Annotated
from uuid import uuid4

import asyncpg
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute
from pydantic import ValidationError

from . import lms_v3_service as service
from .config import settings
from .database import database
from .lms_v3_schemas import ApplyEvent, Attempt, Batch, QueryItem, Rules, RulesQuery, UnknownTask
from .runtime_rules import etag_matches
from .security import enforce_lms_site_limit, require_api_token


class LMSRoute(APIRoute):
    def get_route_handler(self):
        handler = super().get_route_handler()

        async def limited(request: Request):
            if not settings.lms_v3_enabled:
                raise HTTPException(503, 'LMS v3 disabled', headers={'Retry-After': '60'})
            # Bound actual bytes before FastAPI parses JSON, including chunked requests.
            body = bytearray()
            async for chunk in request.stream():
                if len(body) + len(chunk) > settings.lms_v3_max_body_bytes:
                    raise HTTPException(413, 'LMS request too large')
                body.extend(chunk)
            request._body = bytes(body)
            request.state.lms_v3 = True
            try:
                return await handler(request)
            except HTTPException as exc:
                if exc.status_code == 429:
                    exc.headers = {'Retry-After': '60'}
                raise
            except (TimeoutError, asyncpg.LockNotAvailableError, asyncpg.QueryCanceledError,
                    asyncpg.DeadlockDetectedError, asyncpg.SerializationError) as exc:
                raise HTTPException(503, 'LMS busy', headers={'Retry-After': '2'}) from exc

        return limited


router = APIRouter(prefix='/v3/lms', route_class=LMSRoute)
Actor = Annotated[int | None, Depends(require_api_token)]


def envelope(results):
    return {'requestId': str(uuid4()), 'results': results}


@router.post('/query')
async def query(payload: Batch[QueryItem], user_id: Actor):
    enforce_lms_site_limit(payload.scope.siteHost)
    return envelope(await service.query_lms_v3_solutions(database, payload, user_id))


@router.post('/submit')
@router.post('/attempts')
async def attempts(payload: Batch[Attempt], user_id: Actor):
    enforce_lms_site_limit(payload.scope.siteHost)
    return envelope(await service.ingest_lms_v3_attempts(database, payload, user_id))


@router.post('/unknown')
@router.post('/unknown-tasks')
async def unknown_tasks(payload: Batch[UnknownTask], user_id: Actor):
    enforce_lms_site_limit(payload.scope.siteHost)
    return envelope(await service.record_unknown(database, payload))


@router.post('/apply-events')
async def apply_events(payload: Batch[ApplyEvent], user_id: Actor):
    enforce_lms_site_limit(payload.scope.siteHost)
    try:
        return envelope(await service.record_apply(database, payload, user_id))
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


@router.get('/rules')
async def rules(request: Request, params: Annotated[RulesQuery, Query()], user_id: Actor):
    enforce_lms_site_limit(params.siteHost)
    async with database.pool.acquire(timeout=2) as conn:
        row = await conn.fetchrow("""
            SELECT revision, rules, signature, expires_at FROM lms_rules
            WHERE platform=$1 AND site_host=$2 AND profile=$3 AND active AND expires_at > now()
        """, params.platform, params.siteHost, params.profileVersion)
    missing = HTTPException(404, 'No active rules for this profile')
    if not row:
        raise missing
    try:
        document = Rules.model_validate_json(row['rules'])
    except ValidationError:
        raise missing from None
    if (document.platform, document.siteHost, document.profile, document.revision) != (
        params.platform, params.siteHost, params.profileVersion, row['revision']
    ):
        raise missing
    content = document.model_dump(by_alias=True)
    content['expiresAt'] = row['expires_at'].isoformat()
    signature = row['signature']
    if settings.lms_v3_signing_secret.strip():
        signature = hmac.new(settings.lms_v3_signing_secret.encode(),
                             service.canonical(content).encode(), hashlib.sha256).hexdigest()
    if not signature or not signature.strip():
        raise missing
    content['signature'] = signature
    etag = f'"{service.digest(content)}"'
    headers = {'ETag': etag, 'Cache-Control': 'private, no-cache'}
    if etag_matches(request.headers.get('if-none-match'), etag):
        return Response(status_code=304, headers=headers)
    return JSONResponse(content, headers=headers)
