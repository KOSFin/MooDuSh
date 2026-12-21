"""Limit actual request bytes before FastAPI decodes JSON, including chunked uploads."""
from fastapi import HTTPException, Request
from starlette.requests import ClientDisconnect


async def read_bounded_body(request: Request, limit: int) -> None:
    body = bytearray()
    try:
        async for chunk in request.stream():
            if len(body) + len(chunk) > limit:
                raise HTTPException(413, 'Request too large')
            body.extend(chunk)
    except ClientDisconnect as exc:
        # The peer has gone away. Keep this out of ASGI errors and 5xx metrics.
        raise HTTPException(499, 'Client disconnected') from exc
    request._body = bytes(body)
