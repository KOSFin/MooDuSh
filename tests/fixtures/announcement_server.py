"""Loopback server for the Chromium extension test, isolated in a temporary schema."""
import asyncio
import base64
import os
import socket
import sys
from types import SimpleNamespace
from uuid import uuid4

import asyncpg
import httpx
import uvicorn
from app.database import database
from app.main import create_app
from app.security import ADMIN_COOKIE, create_admin_cookie_value, load_admin_session
from fastapi import FastAPI


async def run():
    png = base64.b64decode(sys.stdin.readline())
    schema = 'test_popup_' + uuid4().hex
    async with asyncpg.create_pool(
        os.environ['LMS_TEST_DSN'], min_size=1, max_size=3, server_settings={'search_path': schema},
    ) as pool:
        database.pool = pool
        await pool.execute(f'CREATE SCHEMA {schema}')
        try:
            await database._init_schema()
            app = create_app(app_env='development')
            cookie = create_admin_cookie_value()
            session = load_admin_session(SimpleNamespace(cookies={ADMIN_COOKIE: cookie}))
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url='https://test',
                cookies={ADMIN_COOKIE: cookie}, headers={'X-CSRF-Token': session['csrf']},
            ) as client:
                upload = await client.post('/api/admin/announcements/media',
                                           files={'file': ('news.png', png, 'image/png')})
                upload.raise_for_status()
                result = await client.post('/api/admin/announcements', json={
                    'title': 'Новости Moodle', 'body': 'Новая версия доступна.',
                    'imageId': upload.json()['id'], 'minVersion': '3.5.5', 'maxVersion': '3.5.5',
                })
                result.raise_for_status()
                assert result.json()['status'] == 'active'

            with socket.socket() as sock:
                sock.bind(('127.0.0.1', 0))
                # The test controls the pool, so the production startup hooks must stay off.
                host = FastAPI()
                host.mount('/', app)
                server = uvicorn.Server(uvicorn.Config(host, log_level='error'))
                serving = asyncio.create_task(server.serve(sockets=[sock]))
                while not server.started:
                    if serving.done():
                        return await serving
                    await asyncio.sleep(0.01)
                print(f'http://127.0.0.1:{sock.getsockname()[1]}/api', flush=True)
                await asyncio.to_thread(sys.stdin.readline)
                server.should_exit = True
                await serving
        finally:
            await pool.execute(f'DROP SCHEMA {schema} CASCADE')


asyncio.run(run())
