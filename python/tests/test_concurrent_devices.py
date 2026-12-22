"""Tests for 7-day peak concurrent device counting and readable /admin/users labels."""
from __future__ import annotations

import os
import re
from uuid import uuid4

import asyncpg
import httpx
import pytest
from app import admin, admin_metrics
from app.database import database
from app.main import create_app
from app.security import ADMIN_COOKIE, create_admin_cookie_value


def test_plural_ru_and_devices_cell_macro_variants():
    env = admin.templates.env
    plural_tmpl = env.from_string(
        "{% from 'admin_macros.jinja' import plural_ru %}{{ plural_ru(n, 'сеть', 'сети', 'сетей') }}"
    )
    expected = {
        0: 'сетей',
        1: 'сеть',
        2: 'сети',
        3: 'сети',
        4: 'сети',
        5: 'сетей',
        11: 'сетей',
        12: 'сетей',
        14: 'сетей',
        21: 'сеть',
        22: 'сети',
        25: 'сетей',
        111: 'сетей',
    }
    for n, word in expected.items():
        assert plural_tmpl.render(n=n) == word

    cell_tmpl = env.from_string(
        "{% from 'admin_macros.jinja' import devices_cell %}{{ devices_cell(c, t, s, 2) }}"
    )

    reinstall_html = cell_tmpl.render(c=1, t=5, s=1)
    assert '1 устр. · 1 сеть' in reinstall_html
    assert 'переустановок: 4' in reinstall_html
    assert 'Одновременно активных устройств за 7д: 1 · Всего ID установок: 5' in reinstall_html
    assert 'badge-amber' not in reinstall_html
    assert 'badge-danger' not in reinstall_html
    assert 'бр' not in reinstall_html and 'сет.' not in reinstall_html

    parallel_html = cell_tmpl.render(c=2, t=3, s=2)
    assert '<span class="badge badge-amber">2 актив.</span> · 2 сети' in parallel_html
    assert 'Всего установок за 7д: 3' in parallel_html
    assert 'бр' not in parallel_html and 'сет.' not in parallel_html

    legacy_html = cell_tmpl.render(c=0, t=0, s=5)
    assert '— · 5 сетей' in legacy_html
    assert 'бр' not in legacy_html and 'сет.' not in legacy_html

    empty_html = cell_tmpl.render(c=0, t=0, s=0)
    assert '>—</td>' in empty_html
    assert '·' not in empty_html


@pytest.mark.skipif(not os.getenv('LMS_TEST_DSN'), reason='requires LMS_TEST_DSN')
@pytest.mark.asyncio
async def test_concurrent_devices_sweep_line_and_admin_rendering(monkeypatch):
    schema = 'test_concurrent_devices_' + uuid4().hex
    async with asyncpg.create_pool(
        os.environ['LMS_TEST_DSN'],
        min_size=1,
        max_size=3,
        server_settings={'search_path': schema},
    ) as pool:
        monkeypatch.setattr(database, 'pool', pool)
        await pool.execute(f'CREATE SCHEMA {schema}')
        try:
            await database._init_schema()

            async def add_user(tg_id: int, username: str) -> int:
                return int(
                    await pool.fetchval(
                        """
                        INSERT INTO users(telegram_id, api_token, telegram_username, telegram_first_name, latest_extension_version)
                        VALUES($1, $2, $3, $4, '3.5.2')
                        RETURNING id
                        """,
                        tg_id,
                        f'tok-{username}',
                        username,
                        username,
                    )
                )

            u_reinstall = await add_user(1001, 'reinstaller')
            u_two_par = await add_user(1002, 'two_parallel')
            u_three_par = await add_user(1003, 'three_parallel')
            u_same_sec = await add_user(1004, 'same_second')
            u_old_only = await add_user(1005, 'old_devices_only')
            u_recent_old = await add_user(1006, 'one_recent_one_old')
            u_skew = await add_user(1007, 'clock_skew_single')
            u_legacy = await add_user(1008, 'legacy_subnets')
            await add_user(1009, 'inactive_empty')

            # 1) 5 sequential reinstalls A -> B -> C -> D -> E in 1 subnet: concurrent=1, total=5
            await pool.execute(
                """
                INSERT INTO user_install_devices(user_id, install_id, last_ext_version, first_seen_at, last_seen_at)
                VALUES
                  ($1, 'reinst_aaaaaaaaaa1', '3.5.2', NOW() - INTERVAL '5 hours',                 NOW() - INTERVAL '4 hours 55 minutes'),
                  ($1, 'reinst_bbbbbbbbbb2', '3.5.2', NOW() - INTERVAL '4 hours 54 minutes',      NOW() - INTERVAL '4 hours 50 minutes'),
                  ($1, 'reinst_cccccccccc3', '3.5.2', NOW() - INTERVAL '4 hours 45 minutes',      NOW() - INTERVAL '4 hours 40 minutes'),
                  ($1, 'reinst_dddddddddd4', '3.5.2', NOW() - INTERVAL '4 hours 39 minutes',      NOW() - INTERVAL '4 hours 35 minutes'),
                  ($1, 'reinst_eeeeeeeeee5', '3.5.2', NOW() - INTERVAL '4 hours 30 minutes',      NOW() - INTERVAL '4 hours 25 minutes')
                """,
                u_reinstall,
            )
            await pool.execute(
                """
                INSERT INTO user_subnet_daily(user_id, metric_date, subnet_hash)
                VALUES ($1, (NOW() AT TIME ZONE 'UTC')::date, 'sub-reinstall-01')
                """,
                u_reinstall,
            )

            # 2) 2 parallel browsers A:[10:00..12:00], B:[11:00..11:05] + 1 earlier sequential install: concurrent=2, total=3
            await pool.execute(
                """
                INSERT INTO user_install_devices(user_id, install_id, last_ext_version, first_seen_at, last_seen_at)
                VALUES
                  ($1, 'twopar_0000000000', '3.5.2', NOW() - INTERVAL '6 hours',             NOW() - INTERVAL '5 hours'),
                  ($1, 'twopar_aaaaaaaaaa', '3.5.2', NOW() - INTERVAL '4 hours',             NOW() - INTERVAL '2 hours'),
                  ($1, 'twopar_bbbbbbbbbb', '3.5.2', NOW() - INTERVAL '3 hours',             NOW() - INTERVAL '2 hours 55 minutes')
                """,
                u_two_par,
            )
            await pool.execute(
                """
                INSERT INTO user_subnet_daily(user_id, metric_date, subnet_hash)
                VALUES
                  ($1, (NOW() AT TIME ZONE 'UTC')::date, 'sub-two-01'),
                  ($1, (NOW() AT TIME ZONE 'UTC')::date, 'sub-two-02')
                """,
                u_two_par,
            )

            # 3) 3 parallel devices: concurrent=3, total=3
            await pool.execute(
                """
                INSERT INTO user_install_devices(user_id, install_id, last_ext_version, first_seen_at, last_seen_at)
                VALUES
                  ($1, 'threepar_aaaaaaa1', '3.5.2', NOW() - INTERVAL '4 hours',             NOW() - INTERVAL '1 hour'),
                  ($1, 'threepar_bbbbbbb2', '3.5.2', NOW() - INTERVAL '3 hours 30 minutes',  NOW() - INTERVAL '1 hour 30 minutes'),
                  ($1, 'threepar_ccccccc3', '3.5.2', NOW() - INTERVAL '3 hours',             NOW() - INTERVAL '2 hours')
                """,
                u_three_par,
            )
            await pool.execute(
                """
                INSERT INTO user_subnet_daily(user_id, metric_date, subnet_hash)
                VALUES ($1, (NOW() AT TIME ZONE 'UTC')::date, 'sub-three-01')
                """,
                u_three_par,
            )

            # 4) 2 devices at exact same timestamp: concurrent=2, total=2
            await pool.execute(
                """
                WITH t AS (SELECT NOW() - INTERVAL '1 hour' AS ts)
                INSERT INTO user_install_devices(user_id, install_id, last_ext_version, first_seen_at, last_seen_at)
                SELECT $1, id, '3.5.2', t.ts, t.ts
                FROM t, (VALUES ('samesec_aaaaaaaa1'), ('samesec_bbbbbbbb2')) AS v(id)
                """,
                u_same_sec,
            )

            # 5) 2 overlapping devices older than 7 days: ignored completely
            await pool.execute(
                """
                INSERT INTO user_install_devices(user_id, install_id, last_ext_version, first_seen_at, last_seen_at)
                VALUES
                  ($1, 'olddev_aaaaaaaaa1', '3.5.1', NOW() - INTERVAL '12 days', NOW() - INTERVAL '8 days'),
                  ($1, 'olddev_bbbbbbbbb2', '3.5.1', NOW() - INTERVAL '11 days', NOW() - INTERVAL '8 days')
                """,
                u_old_only,
            )

            # 6) 1 recent device + 1 old (>7d) device: concurrent=1, total=1
            await pool.execute(
                """
                INSERT INTO user_install_devices(user_id, install_id, last_ext_version, first_seen_at, last_seen_at)
                VALUES
                  ($1, 'mixdev_aaaaaaaaa1', '3.5.2', NOW() - INTERVAL '10 days', NOW() - INTERVAL '1 hour'),
                  ($1, 'mixdev_bbbbbbbbb2', '3.5.1', NOW() - INTERVAL '10 days', NOW() - INTERVAL '8 days')
                """,
                u_recent_old,
            )

            # 7) Inverted timestamps due to clock skew on 1 device: safely normalized to concurrent=1
            await pool.execute(
                """
                INSERT INTO user_install_devices(user_id, install_id, last_ext_version, first_seen_at, last_seen_at)
                VALUES ($1, 'skewdev_aaaaaaaa1', '3.5.2', NOW() - INTERVAL '1 hour', NOW() - INTERVAL '2 hours')
                """,
                u_skew,
            )

            # 8) Legacy user without install_id, 5 distinct subnets in 7d -> suspicious by subnets only
            await pool.execute(
                """
                INSERT INTO user_subnet_daily(user_id, metric_date, subnet_hash)
                SELECT $1, (NOW() AT TIME ZONE 'UTC')::date, 'legacy-sub-' || g
                FROM generate_series(1, 5) AS g
                """,
                u_legacy,
            )

            # Check overview multi_device_users metric: ONLY u_two_par, u_three_par, u_same_sec (3 users)
            async with pool.acquire() as conn:
                users_summary = await admin_metrics.fetch_users_summary(conn)
            assert users_summary['multi_device_users'] == 3

            # Check full /admin/users data
            all_page = await database.get_admin_users_page(limit=50, offset=0, suspicious=False)
            assert all_page['total'] == 9
            by_name = {row['telegram_username']: row for row in all_page['users']}
            assert (by_name['reinstaller']['concurrent_devices_7d'], by_name['reinstaller']['total_installs_7d'], by_name['reinstaller']['subnets_7d']) == (1, 5, 1)
            assert (by_name['two_parallel']['concurrent_devices_7d'], by_name['two_parallel']['total_installs_7d'], by_name['two_parallel']['subnets_7d']) == (2, 3, 2)
            assert (by_name['three_parallel']['concurrent_devices_7d'], by_name['three_parallel']['total_installs_7d'], by_name['three_parallel']['subnets_7d']) == (3, 3, 1)
            assert (by_name['same_second']['concurrent_devices_7d'], by_name['same_second']['total_installs_7d'], by_name['same_second']['subnets_7d']) == (2, 2, 0)
            assert (by_name['old_devices_only']['concurrent_devices_7d'], by_name['old_devices_only']['total_installs_7d'], by_name['old_devices_only']['subnets_7d']) == (0, 0, 0)
            assert (by_name['one_recent_one_old']['concurrent_devices_7d'], by_name['one_recent_one_old']['total_installs_7d'], by_name['one_recent_one_old']['subnets_7d']) == (1, 1, 0)
            assert (by_name['clock_skew_single']['concurrent_devices_7d'], by_name['clock_skew_single']['total_installs_7d'], by_name['clock_skew_single']['subnets_7d']) == (1, 1, 0)
            assert (by_name['legacy_subnets']['concurrent_devices_7d'], by_name['legacy_subnets']['total_installs_7d'], by_name['legacy_subnets']['subnets_7d']) == (0, 0, 5)
            assert (by_name['inactive_empty']['concurrent_devices_7d'], by_name['inactive_empty']['total_installs_7d'], by_name['inactive_empty']['subnets_7d']) == (0, 0, 0)

            # Check ?suspicious=1 filter & sorting
            susp_page = await database.get_admin_users_page(limit=50, offset=0, suspicious=True)
            assert susp_page['total'] == 4
            susp_names = [row['telegram_username'] for row in susp_page['users']]
            assert set(susp_names) == {'three_parallel', 'two_parallel', 'same_second', 'legacy_subnets'}
            assert susp_names[0] == 'three_parallel'
            assert susp_names[-1] == 'legacy_subnets'
            assert 'reinstaller' not in susp_names
            assert 'old_devices_only' not in susp_names
            assert 'one_recent_one_old' not in susp_names
            assert 'clock_skew_single' not in susp_names
            assert 'inactive_empty' not in susp_names

            # Render HTTP pages and verify HTML labels, badges, and tooltips
            transport = httpx.ASGITransport(app=create_app(app_env='development'))
            async with httpx.AsyncClient(
                transport=transport,
                base_url='http://test',
                headers={'Accept': 'text/html'},
                follow_redirects=False,
            ) as client:
                client.cookies.set(ADMIN_COOKIE, create_admin_cookie_value())

                users_resp = await client.get('/admin/users')
                assert users_resp.status_code == 200
                users_html = users_resp.text
                tbody = users_html.split('<tbody>', 1)[1].split('</tbody>', 1)[0]
                assert 'бр' not in tbody
                assert 'сет.' not in tbody

                # Extract individual <tr> blocks to verify per-user styling
                rows_html = re.findall(r'<tr\b[^>]*>.*?</tr>', tbody, flags=re.DOTALL)
                row_by_user = {}
                for row_html in rows_html:
                    for name in (
                        'reinstaller', 'two_parallel', 'three_parallel', 'same_second',
                        'old_devices_only', 'legacy_subnets', 'inactive_empty',
                    ):
                        if f'@{name}' in row_html:
                            row_by_user[name] = row_html

                # Reinstaller: clean 1 устр. + 1 сеть + quiet reinstalls note, NO amber/danger badge
                assert '1 устр. · 1 сеть' in row_by_user['reinstaller']
                assert 'переустановок: 4' in row_by_user['reinstaller']
                assert 'Одновременно активных устройств за 7д: 1 · Всего ID установок: 5' in row_by_user['reinstaller']
                assert 'badge-amber' not in row_by_user['reinstaller']
                assert 'badge-danger' not in row_by_user['reinstaller']

                # Two parallel: amber badge + 2 сети + tooltip with total_installs=3
                assert '<span class="badge badge-amber">2 актив.</span> · 2 сети' in row_by_user['two_parallel']
                assert 'Всего установок за 7д: 3' in row_by_user['two_parallel']

                # Three parallel: amber badge + 1 сеть
                assert '<span class="badge badge-amber">3 актив.</span> · 1 сеть' in row_by_user['three_parallel']

                # Legacy subnets: em-dash + 5 сетей
                assert '— · 5 сетей' in row_by_user['legacy_subnets']

                # Empty user: plain em-dash without bullet
                assert 'title="Нет активности устройств и подсетей за 7д">—</td>' in row_by_user['inactive_empty']

                # ?suspicious=1 page
                susp_resp = await client.get('/admin/users?suspicious=1')
                assert susp_resp.status_code == 200
                susp_html = susp_resp.text
                assert '@three_parallel' in susp_html
                assert '@two_parallel' in susp_html
                assert '@same_second' in susp_html
                assert '@legacy_subnets' in susp_html
                assert '@reinstaller' not in susp_html
                assert '@old_devices_only' not in susp_html
                assert 'бр' not in susp_html.split('<tbody>', 1)[1]
                assert 'сет.' not in susp_html.split('<tbody>', 1)[1]

                # /admin overview card tooltip & counter
                ov_resp = await client.get('/admin')
                assert ov_resp.status_code == 200
                ov_html = ov_resp.text
                assert 'Мульти-устройства: 3' in ov_html
                assert 'title="Пользователи с 2+ одновременно активными установками за 7 дней"' in ov_html

                # /admin/users/{id} detail panel shows concurrent vs total installs
                detail_resp = await client.get(f'/admin/users/{u_reinstall}')
                assert detail_resp.status_code == 200
                assert 'Одновременно активных (7д): 1 (установок: 5)' in detail_resp.text
        finally:
            await pool.execute(f'DROP SCHEMA {schema} CASCADE')
