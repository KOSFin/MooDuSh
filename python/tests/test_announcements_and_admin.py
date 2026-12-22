"""Integration & unit tests for announcements channel, unified admin metrics, and redesigned /admin* pages."""
from __future__ import annotations

import asyncio
import os
import re
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from uuid import uuid4

import asyncpg
import httpx
import pytest
from app import admin_metrics
from app import announcements as ann_mod
from app.announcements import (
    MAX_MEDIA_BYTES,
    detect_safe_image_type,
    invalidate_announcements_cache,
    parse_strict_semver,
    validate_announcement_payload,
    validate_cta_url,
)
from app.database import database
from app.main import create_app
from app.security import ADMIN_COOKIE, create_admin_cookie_value, load_admin_session

# Minimal valid raster headers for magic-byte testing
PNG_BYTES = b'\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x02\x00\x00\x00\x90wS\xde'
JPEG_BYTES = b'\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00\xff\xd9'
WEBP_BYTES = b'RIFF\x1a\x00\x00\x00WEBPVP8 \x0e\x00\x00\x00\x30\x01\x00\x9d\x01\x2a\x01\x00\x01\x00'
GIF_BYTES = b'GIF89a\x01\x00\x01\x00\x80\x00\x00\x00\x00\x00\xff\xff\xff!\xf9\x04\x01\x00\x00\x00\x00,\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02D\x01\x00;'


def test_magic_bytes_detection_and_rejections():
    assert detect_safe_image_type(PNG_BYTES) == 'image/png'
    assert detect_safe_image_type(JPEG_BYTES) == 'image/jpeg'
    assert detect_safe_image_type(WEBP_BYTES) == 'image/webp'
    assert detect_safe_image_type(GIF_BYTES) == 'image/gif'
    assert detect_safe_image_type(b'GIF87a123456') == 'image/gif'
    assert detect_safe_image_type(b'<svg xmlns="http://www.w3.org/2000/svg"></svg>') is None
    assert detect_safe_image_type(b'<!doctype html><script>alert(1)</script>') is None
    assert detect_safe_image_type(b'RIFF\x00\x00\x00\x00WAVEfmt ') is None
    assert detect_safe_image_type(b'') is None


def test_cta_url_and_payload_validation():
    assert validate_cta_url('https://github.com/KOSFin/MooDuSh/releases') == 'https://github.com/KOSFin/MooDuSh/releases'
    assert validate_cta_url('http://example.com/path') == 'http://example.com/path'
    assert validate_cta_url('https://example.org:8443/ok') == 'https://example.org:8443/ok'
    for bad in (
        'javascript:alert(1)',
        'data:text/html,<script>',
        'vbscript:msgbox(1)',
        'ftp://example.com',
        'https://',
        '/relative',
        'https://example.org:bad/news',
        'https://example.org:99999/news',
        'https://user:pass@example.org/news',
        'https://user@example.org/',
    ):
        with pytest.raises(ValueError):
            validate_cta_url(bad)

    with pytest.raises(TypeError):
        validate_announcement_payload(['not', 'a', 'dict'])  # type: ignore[arg-type]

    assert parse_strict_semver('3.5.2') == (3, 5, 2)
    assert parse_strict_semver('v3.5.2') is None
    assert parse_strict_semver('3.5') is None

    # Mismatched CTA
    with pytest.raises(ValueError):
        validate_announcement_payload({'title': 'Ok', 'ctaLabel': 'Open'})
    with pytest.raises(ValueError):
        validate_announcement_payload({'title': 'Ok', 'ctaUrl': 'https://example.com'})

    # Invalid version ordering
    with pytest.raises(ValueError):
        validate_announcement_payload({'title': 'Ok', 'minVersion': '3.6.0', 'maxVersion': '3.5.2'})

    # Invalid schedule ordering
    with pytest.raises(ValueError):
        validate_announcement_payload({
            'title': 'Ok',
            'startsAt': '2026-12-25T10:00:00Z',
            'endsAt': '2026-12-24T10:00:00Z',
        })

    # Invalid severity & length
    with pytest.raises(ValueError):
        validate_announcement_payload({'title': 'Ok', 'severity': 'urgent'})
    with pytest.raises(ValueError):
        validate_announcement_payload({'title': 'x' * 121})
    with pytest.raises(ValueError):
        validate_announcement_payload({'title': 'Ok', 'body': 'y' * 601})


UNIFIED_SEED = """
INSERT INTO users(telegram_id, api_token, telegram_username, telegram_first_name, is_active, latest_extension_version, created_at, last_active_at)
VALUES
  (101, 'tok-u1', 'alice', 'Alice', TRUE, '3.5.2', (date_trunc('day', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') + INTERVAL '5 minutes', (date_trunc('day', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') + INTERVAL '10 minutes'),
  (102, 'tok-u2', 'bob', 'Bob', TRUE, '3.5.1', NOW() - INTERVAL '3 days', NOW() - INTERVAL '2 days'),
  (103, 'tok-u3', 'charlie', 'Charlie', FALSE, '3.4.0', NOW() - INTERVAL '15 days', NOW() - INTERVAL '10 days');

INSERT INTO user_install_devices(user_id, install_id, last_ext_version, first_seen_at, last_seen_at)
VALUES
  (1, 'inst_aaaaaaaaaaaaaaaa1', '3.5.2', NOW() - INTERVAL '5 hours', NOW() - INTERVAL '1 hour'),
  (1, 'inst_bbbbbbbbbbbbbbbb2', '3.5.2', NOW() - INTERVAL '4 hours', NOW() - INTERVAL '2 hours'),
  (2, 'inst_cccccccccccccccc3', '3.5.1', NOW() - INTERVAL '2 days', NOW() - INTERVAL '1 day');

INSERT INTO user_daily_activity(activity_date, user_id, queries_count, attempts_count)
VALUES
  ((NOW() AT TIME ZONE 'UTC')::date, 1, 25, 3),
  ((NOW() AT TIME ZONE 'UTC')::date - 1, 1, 12, 1),
  ((NOW() AT TIME ZONE 'UTC')::date - 1, 2, 8, 1);

-- OpenEdu data
INSERT INTO openedu_v2_courses(course_id, host, title) VALUES ('urfu+PY+2026', 'apps.openedu.ru', 'Python Basics');
INSERT INTO openedu_v2_tests(test_key, course_id, host, path, title) VALUES ('oe-t1', 'urfu+PY+2026', 'apps.openedu.ru', '/test1', 'Week 1');
INSERT INTO openedu_v2_questions(test_key, question_key, course_id, question_type, prompt)
VALUES
  ('oe-t1', 'oe-q1', 'urfu+PY+2026', 'single_choice', 'What is 2+2?'),
  ('oe-t1', 'oe-q2', 'urfu+PY+2026', 'multiple_choice', 'Select primes');
INSERT INTO openedu_v2_answers(test_key, question_key, answer_key, answer_text, verified_count, incorrect_count, fallback_count)
VALUES
  ('oe-t1', 'oe-q1', 'a1', '4', 12, 0, 1),
  ('oe-t1', 'oe-q2', 'a2', '2', 5, 2, 0);
INSERT INTO openedu_v2_attempts(test_key, user_id, completed, fingerprint, created_at)
VALUES ('oe-t1', 1, TRUE, 'fp-oe-1', (date_trunc('day', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') + INTERVAL '5 minutes');
INSERT INTO openedu_v2_query_metrics_daily(metric_date, course_id, question_type, queries_total, verified_hits, fallback_hits, misses)
VALUES
  ((NOW() AT TIME ZONE 'UTC')::date, 'urfu+PY+2026', 'single_choice', 20, 15, 1, 4),
  ((NOW() AT TIME ZONE 'UTC')::date - 2, 'urfu+PY+2026', 'multiple_choice', 10, 5, 0, 5);
INSERT INTO openedu_v2_unknown_tasks(structure_hash, platform, course_id, block_type, reason, status, prompt_preview, sanitized_dom)
VALUES ('oe-unk-1', 'openedu', 'urfu+PY+2026', 'drag_v2', 'unsupported_xblock', 'new', 'Drag task', '<div class="xblock"></div>');
INSERT INTO openedu_v2_parse_reports(test_key, question_key, course_id, reason, question_type, parse_confidence, prompt_preview)
VALUES ('oe-t1', 'oe-q2', 'urfu+PY+2026', 'low_confidence', 'multiple_choice', 0.4, 'Uncertain block');

-- Moodle & Stepik data
INSERT INTO lms_questions(platform, site_host, course_key, test_key, question_key, qtype, body)
VALUES
  ('moodle', 'exam1.urfu.ru', 'c-math', 't1', 'mq1', 'multichoice', '{"segments":["Moodle question 1"]}'),
  ('moodle', 'exam1.urfu.ru', 'c-math', 't1', 'mq2', 'shortanswer', '{"segments":["Moodle question 2"]}'),
  ('stepik', 'stepik.org', 'course-99', 'lesson-1', 'sq1', 'choice', '{"segments":["Stepik question 1"]}');

INSERT INTO lms_answers(qid, answer_key, response, verified, incorrect, selected, conflicts)
VALUES
  (1, 'ma1', '"Answer A"', 8, 0, 10, 0),
  (2, 'ma2', '"Answer B"', 3, 1, 4, 1),
  (3, 'sa1', '"Stepik A"', 6, 0, 7, 0);

INSERT INTO lms_selection_stats(qid, answer_key, response_json, votes)
VALUES
  (1, 'ma1', '"Answer A"', 14),
  (2, 'ma2', '"Answer B"', 5);

INSERT INTO lms_attempts(qid, actor_hash, attempt_ref, fingerprint, stage, verdict, created_at)
VALUES
  (1, 'actor-1', 'ref-1', 'fp-m1', 'review', 'correct', (date_trunc('day', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') + INTERVAL '5 minutes'),
  (3, 'actor-2', 'ref-2', 'fp-s1', 'review', 'correct', (date_trunc('day', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') + INTERVAL '6 minutes');

INSERT INTO lms_query_exposures(event_id, platform, site_host, course_key, test_key, question_key, qtype, actor_hash, eligible, verified_hit, created_at)
VALUES
  (gen_random_uuid(), 'moodle', 'exam1.urfu.ru', 'c-math', 't1', 'mq1', 'multichoice', 'actor-1', TRUE, TRUE, (date_trunc('day', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') + INTERVAL '5 minutes'),
  (gen_random_uuid(), 'moodle', 'exam1.urfu.ru', 'c-math', 't1', 'mq2', 'shortanswer', 'actor-1', TRUE, FALSE, (date_trunc('day', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') + INTERVAL '6 minutes'),
  (gen_random_uuid(), 'stepik', 'stepik.org', 'course-99', 'lesson-1', 'sq1', 'choice', 'actor-2', TRUE, TRUE, (date_trunc('day', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') + INTERVAL '7 minutes');

INSERT INTO lms_unknown_tasks(platform, site_host, course_key, test_key, qtype, reason, structure_hash, hits, status, sample)
VALUES
  ('moodle', 'exam1.urfu.ru', 'c-math', 't1', 'ddwtos', 'parse_empty', 'mh1', 4, 'new', '{"domSkeleton":{"tag":"div"}}'),
  ('stepik', 'stepik.org', 'course-99', 'lesson-1', 'table', 'unsupported_widget', 'sh1', 2, 'new', '{"domSkeleton":{"tag":"table"}}');

INSERT INTO lms_quarantine(platform, site_host, course_key, test_key, qtype, reason, status, fingerprint, actor_hash, attempt_ref, payload)
VALUES
  ('moodle', 'exam1.urfu.ru', 'c-math', 't1', 'multichoice', 'ambiguous_option', 'new', 'qfp-m1', 'actor-1', 'ref-q1', '{}'),
  ('stepik', 'stepik.org', 'course-99', 'lesson-1', 'choice', 'noise_text', 'new', 'qfp-s1', 'actor-2', 'ref-q2', '{}');
"""


@pytest.mark.skipif(not os.getenv('LMS_TEST_DSN'), reason='requires LMS_TEST_DSN')
@pytest.mark.asyncio
async def test_announcements_full_lifecycle_and_public_api(monkeypatch):
    invalidate_announcements_cache()
    schema = 'test_ann_' + uuid4().hex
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
            app = create_app(app_env='development')
            transport = httpx.ASGITransport(app=app)
            async with httpx.AsyncClient(transport=transport, base_url='http://test') as client:
                # 1. Auth required for admin announcements API
                assert (await client.get('/api/admin/announcements')).status_code == 401
                assert (await client.post('/api/admin/announcements', json={'title': 'x'})).status_code == 401

                cookie = create_admin_cookie_value()
                csrf = load_admin_session(SimpleNamespace(cookies={ADMIN_COOKIE: cookie}))['csrf']
                client.cookies.set(ADMIN_COOKIE, cookie)

                # Bad/missing CSRF rejected
                assert (await client.post('/api/admin/announcements', json={'title': 'x'})).status_code == 403
                assert (await client.post('/api/admin/announcements', json={'title': 'x'}, headers={'X-CSRF-Token': 'wrong'})).status_code == 403

                headers = {'X-CSRF-Token': csrf}

                # 2. Media upload: reject SVG, HTML, empty, oversized; accept PNG/JPEG/WEBP/GIF & deduplicate
                bad_svg = await client.post(
                    '/api/admin/announcements/media',
                    files={'file': ('evil.svg', b'<svg onload=alert(1)></svg>', 'image/svg+xml')},
                    headers=headers,
                )
                assert bad_svg.status_code == 400

                fake_png = await client.post(
                    '/api/admin/announcements/media',
                    files={'file': ('trick.png', b'<html><script>alert(1)</script></html>', 'image/png')},
                    headers=headers,
                )
                assert fake_png.status_code == 400

                oversized = await client.post(
                    '/api/admin/announcements/media',
                    files={'file': ('big.png', PNG_BYTES + b'\x00' * (MAX_MEDIA_BYTES + 10), 'image/png')},
                    headers=headers,
                )
                assert oversized.status_code == 413

                up_png = await client.post(
                    '/api/admin/announcements/media',
                    files={'file': ('banner.bin', PNG_BYTES, 'application/octet-stream')},
                    headers=headers,
                )
                assert up_png.status_code == 201
                png_meta = up_png.json()
                assert png_meta['contentType'] == 'image/png'
                assert png_meta['sizeBytes'] == len(PNG_BYTES)
                assert re.fullmatch(r'^[a-f0-9]{32}$', png_meta['id'])
                assert png_meta['imagePath'] == f"/api/v3/announcements/media/{png_meta['id']}"

                # Deduplication returns identical ID
                up_png_dup = await client.post(
                    '/api/admin/announcements/media',
                    files={'file': ('banner2.png', PNG_BYTES, 'image/png')},
                    headers=headers,
                )
                assert up_png_dup.status_code == 201
                assert up_png_dup.json()['id'] == png_meta['id']

                for raw, expected_mime in ((JPEG_BYTES, 'image/jpeg'), (WEBP_BYTES, 'image/webp'), (GIF_BYTES, 'image/gif')):
                    res = await client.post(
                        '/api/admin/announcements/media',
                        files={'file': ('img', raw, 'application/octet-stream')},
                        headers=headers,
                    )
                    assert res.status_code == 201
                    assert res.json()['contentType'] == expected_mime

                # 3. Public media serving + security headers + ETag 304 + invalid ID rejection
                assert (await client.get('/api/v3/announcements/media/not-valid-id')).status_code == 404
                assert (await client.get('/api/v3/announcements/media/' + 'f' * 32)).status_code == 404

                media_resp = await client.get(png_meta['imagePath'])
                assert media_resp.status_code == 200
                assert media_resp.content == PNG_BYTES
                assert media_resp.headers['content-type'] == 'image/png'
                assert media_resp.headers['cache-control'] == 'public, max-age=31536000, immutable'
                assert media_resp.headers['x-content-type-options'] == 'nosniff'
                assert media_resp.headers['content-security-policy'] == "default-src 'none'; sandbox"
                assert media_resp.headers['content-disposition'] == 'inline'
                media_etag = media_resp.headers['etag']
                assert (await client.get(png_meta['imagePath'], headers={'If-None-Match': media_etag})).status_code == 304

                # 4. Create announcements (validation + version targeting + schedule + priority)
                bad_cta = await client.post(
                    '/api/admin/announcements',
                    json={'title': 'XSS', 'ctaLabel': 'Click', 'ctaUrl': 'javascript:alert(1)'},
                    headers=headers,
                )
                assert bad_cta.status_code == 422

                now = datetime.now(UTC)
                r1 = await client.post(
                    '/api/admin/announcements',
                    json={
                        'title': 'Важное обновление 3.5.2',
                        'body': 'Улучшена точность Moodle\nДобавлены баннеры',
                        'severity': 'warning',
                        'imageId': png_meta['id'],
                        'ctaLabel': 'Скачать',
                        'ctaUrl': 'https://github.com/KOSFin/MooDuSh/releases/latest',
                        'minVersion': '3.5.0',
                        'maxVersion': '3.5.5',
                        'dismissible': True,
                        'showInStick': False,
                        'priority': 200,
                    },
                    headers=headers,
                )
                assert r1.status_code == 201
                ann1 = r1.json()
                assert ann1['status'] == 'active'
                assert ann1['imagePath'] == png_meta['imagePath']

                # Untargeted active announcement (lower priority)
                r2 = await client.post(
                    '/api/admin/announcements',
                    json={'title': 'Общая новость', 'body': 'Для всех версий', 'severity': 'info', 'priority': 100},
                    headers=headers,
                )
                assert r2.status_code == 201
                ann2 = r2.json()

                # Scheduled (future) & Expired (past) should NOT appear publicly
                r_sched = await client.post(
                    '/api/admin/announcements',
                    json={
                        'title': 'Будущая новость',
                        'startsAt': (now + timedelta(hours=2)).isoformat(),
                        'endsAt': (now + timedelta(hours=4)).isoformat(),
                    },
                    headers=headers,
                )
                assert r_sched.status_code == 201
                assert r_sched.json()['status'] == 'scheduled'

                r_exp = await client.post(
                    '/api/admin/announcements',
                    json={
                        'title': 'Прошлая новость',
                        'startsAt': (now - timedelta(hours=4)).isoformat(),
                        'endsAt': (now - timedelta(hours=1)).isoformat(),
                    },
                    headers=headers,
                )
                assert r_exp.status_code == 201
                assert r_exp.json()['status'] == 'expired'

                # 5. Public GET /api/v3/announcements (without cookies/token!)
                async with httpx.AsyncClient(transport=transport, base_url='http://test') as anon:
                    pub_v352 = await anon.get('/api/v3/announcements?version=3.5.2')
                    assert pub_v352.status_code == 200
                    assert pub_v352.headers['cache-control'] == 'public, max-age=30, must-revalidate'
                    etag1 = pub_v352.headers['etag']
                    body_352 = pub_v352.json()
                    assert 'serverTime' in body_352
                    items_352 = body_352['announcements']
                    assert [it['id'] for it in items_352] == [ann1['id'], ann2['id']]
                    assert set(items_352[0].keys()) == {
                        'id', 'title', 'body', 'severity', 'imagePath', 'ctaLabel',
                        'ctaUrl', 'dismissible', 'showInStick', 'priority', 'updatedAt',
                    }

                    # If-None-Match returns 304
                    not_mod = await anon.get('/api/v3/announcements?version=3.5.2', headers={'If-None-Match': etag1})
                    assert not_mod.status_code == 304

                    # Version outside range or invalid/missing only receives untargeted announcement
                    pub_old = await anon.get('/api/v3/announcements?version=3.4.9')
                    assert [it['id'] for it in pub_old.json()['announcements']] == [ann2['id']]

                    pub_invalid = await anon.get('/api/v3/announcements?version=not-a-semver')
                    assert pub_invalid.status_code == 200
                    assert [it['id'] for it in pub_invalid.json()['announcements']] == [ann2['id']]

                    pub_none = await anon.get('/api/v3/announcements')
                    assert [it['id'] for it in pub_none.json()['announcements']] == [ann2['id']]

                # 6. Cache invalidation on toggle, update, delete + orphaned media cleanup
                tog = await client.post(f"/api/admin/announcements/{ann1['id']}/toggle", json={}, headers=headers)
                assert tog.status_code == 200
                assert tog.json()['isActive'] is False
                assert tog.json()['status'] == 'disabled'

                pub_after_toggle = await client.get('/api/v3/announcements?version=3.5.2')
                assert [it['id'] for it in pub_after_toggle.json()['announcements']] == [ann2['id']]

                # Re-enable and clear image via PUT -> media stays safely preserved (no synchronous GC race)
                upd = await client.put(
                    f"/api/admin/announcements/{ann1['id']}",
                    json={
                        'title': 'Обновлённый заголовок',
                        'body': 'Новый текст',
                        'severity': 'critical',
                        'imageId': None,
                        'showInStick': True,
                        'isActive': True,
                        'priority': 300,
                    },
                    headers=headers,
                )
                assert upd.status_code == 200
                assert upd.json()['imageId'] is None
                assert upd.json()['showInStick'] is True
                assert (await client.get(png_meta['imagePath'])).status_code == 200

                # Non-dict JSON body returns 422 (P2-8)
                non_dict = await client.post('/api/admin/announcements', json=['bad'], headers=headers)
                assert non_dict.status_code == 422

                pub_after_upd = await client.get('/api/v3/announcements?version=3.5.2')
                assert pub_after_upd.json()['announcements'][0]['title'] == 'Обновлённый заголовок'
                assert pub_after_upd.headers['etag'] != etag1

                # Delete announcement
                del_res = await client.delete(f"/api/admin/announcements/{ann1['id']}", headers=headers)
                assert del_res.status_code == 200
                assert del_res.json()['deleted'] is True
        finally:
            invalidate_announcements_cache()
            await pool.execute(f'DROP SCHEMA {schema} CASCADE')


@pytest.mark.skipif(not os.getenv('LMS_TEST_DSN'), reason='requires LMS_TEST_DSN')
@pytest.mark.asyncio
async def test_unified_metrics_and_redesigned_admin_pages(monkeypatch):
    invalidate_announcements_cache()
    schema = 'test_unified_admin_' + uuid4().hex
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
            await pool.execute(UNIFIED_SEED)

            # 1. Verify unified metrics schema & values across all 3 platforms + users
            ov = await admin_metrics.get_overview_dashboard(pool)
            us = ov['users_summary']
            assert us['total'] == 3
            assert us['active_24h'] == 1
            assert us['active_7d'] == 2
            assert us['new_24h'] == 1
            assert us['new_7d'] == 2
            assert us['multi_device_users'] == 1
            assert us['banned'] == 1
            assert len(ov['daily_series']) == 7

            required_keys = {
                'platform', 'label', 'url', 'questions_total', 'verified_total',
                'verified_pct', 'answers_total', 'queries_24h', 'queries_7d',
                'hit_rate_24h', 'hit_rate_7d', 'attempts_24h', 'unknown_open',
                'quarantine_pending', 'contradictions_open', 'top_scopes', 'question_types',
            }
            for plat in ('openedu', 'moodle', 'stepik'):
                pm = await admin_metrics.get_platform_dashboard(plat, pool)
                assert required_keys.issubset(pm.keys()), plat
                assert pm['questions_total'] >= 1
                assert pm['verified_total'] >= 1
                assert pm['queries_24h'] >= 1
                assert pm['attempts_24h'] >= 1
                assert pm['unknown_open'] == 1
                assert pm['quarantine_pending'] == 1
                assert len(pm['top_scopes']) >= 1
                assert len(pm['question_types']) >= 1

            moodle_m = await admin_metrics.get_platform_dashboard('moodle', pool)
            assert moodle_m['selection_votes_total'] == 19
            assert moodle_m['selection_questions_count'] == 2
            assert moodle_m['hit_rate_24h'] == 50.0
            assert moodle_m['contradictions_open'] == 1

            openedu_m = await admin_metrics.get_platform_dashboard('openedu', pool)
            assert openedu_m['questions_total'] == 2
            assert openedu_m['verified_total'] == 2
            assert openedu_m['hit_rate_24h'] == 75.0
            assert openedu_m['coverage_rate_24h'] == 80.0
            assert openedu_m['contradictions_open'] == 1

            # 2. Render ALL redesigned pages + tabs + legacy aliases & check no V1/V2/V3 in UI
            transport = httpx.ASGITransport(app=create_app(app_env='development'))
            async with httpx.AsyncClient(
                transport=transport,
                base_url='http://test',
                headers={'Accept': 'text/html'},
                follow_redirects=False,
            ) as client:
                cookie = create_admin_cookie_value()
                client.cookies.set(ADMIN_COOKIE, cookie)

                pages = [
                    '/admin',
                    '/admin/openedu',
                    '/admin/openedu?tab=questions',
                    '/admin/openedu?tab=unknown',
                    '/admin/openedu?tab=quarantine',
                    '/admin/openedu?tab=contradictions',
                    '/admin/moodle',
                    '/admin/moodle?tab=questions',
                    '/admin/moodle?tab=unknown',
                    '/admin/moodle?tab=quarantine',
                    '/admin/moodle?tab=contradictions',
                    '/admin/stepik',
                    '/admin/stepik?tab=questions',
                    '/admin/stepik?tab=unknown',
                    '/admin/stepik?tab=quarantine',
                    '/admin/stepik?tab=contradictions',
                    '/admin/announcements',
                    '/admin/users',
                    '/admin/rules',
                    '/admin/logs',
                ]
                for url in pages:
                    resp = await client.get(url)
                    assert resp.status_code == 200, (url, resp.text[:300])
                    html = resp.text
                    nav = html.split('<nav')[1].split('</nav>')[0]
                    for label in ('Обзор', 'OpenEdu', 'Moodle', 'Stepik', 'Пользователи', 'Новости в расширении', 'Правила парсеров', 'Логи и система'):
                        assert label in nav, (url, label)
                    # Strip script/style/tags and verify no V1/V2/V3 or legacy leaks in visible UI
                    stripped = re.sub(r'<(script|style)\b[^>]*>.*?</\1>', '', html, flags=re.DOTALL | re.IGNORECASE)
                    visible = re.sub(r'<[^>]+>', ' ', stripped)
                    assert not re.search(r'\bV[123]\b|legacy', visible, re.IGNORECASE), (url, visible[:400])

                # Check overview shows Users block and all 3 platforms in unified matrix
                ov_html = (await client.get('/admin')).text
                assert 'Мульти-устройства: 1' in ov_html
                assert 'Платформы: OpenEdu, Moodle, Stepik' in ov_html
                assert 'Активность за 7 дней (UTC)' in ov_html

                # Check Moodle page shows independent votes
                mo_html = (await client.get('/admin/moodle')).text
                assert 'Голосов: 19' in mo_html

                # Check friendly legacy redirects
                for alias, target in (
                    ('/admin/quarantine', '/admin/openedu?tab=quarantine'),
                    ('/admin/unknown', '/admin/openedu?tab=unknown'),
                    ('/admin/contradictions', '/admin/openedu?tab=contradictions'),
                ):
                    r = await client.get(alias)
                    assert r.status_code == 303
                    assert r.headers['location'] == target
        finally:
            invalidate_announcements_cache()
            await pool.execute(f'DROP SCHEMA {schema} CASCADE')


@pytest.mark.skipif(not os.getenv('LMS_TEST_DSN'), reason='requires LMS_TEST_DSN')
@pytest.mark.asyncio
async def test_p1_1_quarantine_recovery_isolated_by_platform(monkeypatch):
    schema = 'test_p1_1_' + uuid4().hex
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
            await pool.execute(UNIFIED_SEED)
            before_stepik = await pool.fetchrow(
                "SELECT id, status, recovery_error, updated_at FROM lms_quarantine WHERE platform = 'stepik'"
            )
            before_moodle = await pool.fetchrow(
                "SELECT id, status, recovery_error, updated_at FROM lms_quarantine WHERE platform = 'moodle'"
            )

            transport = httpx.ASGITransport(app=create_app(app_env='development'))
            async with httpx.AsyncClient(
                transport=transport,
                base_url='http://test',
                follow_redirects=False,
            ) as client:
                cookie = create_admin_cookie_value()
                csrf = load_admin_session(SimpleNamespace(cookies={ADMIN_COOKIE: cookie}))['csrf']
                client.cookies.set(ADMIN_COOKIE, cookie)

                # Verify Moodle quarantine page embeds hidden platform=moodle in recovery form
                moodle_page = await client.get('/admin/moodle?tab=quarantine')
                assert moodle_page.status_code == 200
                assert '<input type="hidden" name="platform" value="moodle">' in moodle_page.text

                # 1. Dry-run from Moodle only processes Moodle row
                dry = await client.post(
                    '/api/admin/lms/quarantine/recover',
                    json={'platform': 'moodle', 'dry_run': True, 'limit': 50},
                    headers={'X-CSRF-Token': csrf},
                )
                assert dry.status_code == 200
                dry_body = dry.json()
                assert dry_body['processed'] == 1
                assert [r['id'] for r in dry_body['results']] == [before_moodle['id']]

                # Stepik row completely untouched after Moodle dry-run
                mid_stepik = await pool.fetchrow(
                    "SELECT id, status, recovery_error, updated_at FROM lms_quarantine WHERE platform = 'stepik'"
                )
                assert dict(mid_stepik) == dict(before_stepik)

                # 2. Apply (dry_run=false) from Moodle HTML form only touches Moodle row
                apply_resp = await client.post(
                    '/admin/lms/quarantine/recover',
                    data={
                        'csrf_token': csrf,
                        'platform': 'moodle',
                        'dry_run': 'false',
                        'limit': '50',
                        'return_to': '/admin/moodle?tab=quarantine',
                    },
                )
                assert apply_resp.status_code == 303
                assert '/admin/moodle?tab=quarantine' in apply_resp.headers['location']

                after_stepik = await pool.fetchrow(
                    "SELECT id, status, recovery_error, updated_at FROM lms_quarantine WHERE platform = 'stepik'"
                )
                after_moodle = await pool.fetchrow(
                    "SELECT id, status, recovery_error, updated_at FROM lms_quarantine WHERE platform = 'moodle'"
                )
                assert dict(after_stepik) == dict(before_stepik)
                assert after_moodle['recovery_error'] is not None

                # 3. Symmetrically, Stepik dry-run + apply does not modify Moodle row again
                moodle_snapshot = dict(after_moodle)
                stepik_dry = await client.post(
                    '/api/admin/lms/quarantine/recover',
                    json={'platform': 'stepik', 'dry_run': True, 'limit': 50},
                    headers={'X-CSRF-Token': csrf},
                )
                assert stepik_dry.status_code == 200
                assert [r['id'] for r in stepik_dry.json()['results']] == [before_stepik['id']]

                stepik_apply = await client.post(
                    '/api/admin/lms/quarantine/recover',
                    json={'platform': 'stepik', 'dry_run': False, 'limit': 50},
                    headers={'X-CSRF-Token': csrf},
                )
                assert stepik_apply.status_code == 200
                assert [r['id'] for r in stepik_apply.json()['results']] == [before_stepik['id']]

                moodle_after_stepik = await pool.fetchrow(
                    "SELECT id, status, recovery_error, updated_at FROM lms_quarantine WHERE platform = 'moodle'"
                )
                assert dict(moodle_after_stepik) == moodle_snapshot
        finally:
            await pool.execute(f'DROP SCHEMA {schema} CASCADE')


@pytest.mark.skipif(not os.getenv('LMS_TEST_DSN'), reason='requires LMS_TEST_DSN')
@pytest.mark.asyncio
async def test_p1_2_concurrent_delete_preserves_shared_media_and_fk_400(monkeypatch):
    invalidate_announcements_cache()
    schema = 'test_p1_2_' + uuid4().hex
    async with asyncpg.create_pool(
        os.environ['LMS_TEST_DSN'],
        min_size=2,
        max_size=4,
        server_settings={'search_path': schema},
    ) as pool:
        monkeypatch.setattr(database, 'pool', pool)
        await pool.execute(f'CREATE SCHEMA {schema}')
        try:
            await database._init_schema()
            transport = httpx.ASGITransport(app=create_app(app_env='development'))
            async with httpx.AsyncClient(transport=transport, base_url='http://test') as client:
                cookie = create_admin_cookie_value()
                csrf = load_admin_session(SimpleNamespace(cookies={ADMIN_COOKIE: cookie}))['csrf']
                client.cookies.set(ADMIN_COOKIE, cookie)
                headers = {'X-CSRF-Token': csrf}

                # Non-existent imageId fails cleanly with 400 (ForeignKeyViolationError)
                missing_id = 'a' * 32
                bad_create = await client.post(
                    '/api/admin/announcements',
                    json={'title': 'Missing media', 'imageId': missing_id},
                    headers=headers,
                )
                assert bad_create.status_code == 400

                # Upload media M and create announcement A referencing M
                up = await client.post(
                    '/api/admin/announcements/media',
                    files={'file': ('shared.png', PNG_BYTES, 'image/png')},
                    headers=headers,
                )
                assert up.status_code == 201
                media_id = up.json()['id']

                ann_a = (await client.post(
                    '/api/admin/announcements',
                    json={'title': 'Announcement A', 'imageId': media_id},
                    headers=headers,
                )).json()

                # PUT with unknown imageId also returns 400
                bad_put = await client.put(
                    f"/api/admin/announcements/{ann_a['id']}",
                    json={'title': 'Announcement A', 'imageId': missing_id},
                    headers=headers,
                )
                assert bad_put.status_code == 400

                # Reproduce READ COMMITTED two-connection race:
                # Conn X inserts announcement C referencing M (uncommitted),
                # while API deletes A on another connection and commits, then X commits.
                async with pool.acquire() as conn_x:
                    tx = conn_x.transaction()
                    await tx.start()
                    try:
                        c_id = await conn_x.fetchval(
                            """
                            INSERT INTO extension_announcements (title, body, severity, image_id)
                            VALUES ('Announcement C', '', 'info', $1)
                            RETURNING id
                            """,
                            media_id,
                        )
                        del_resp = await client.delete(
                            f"/api/admin/announcements/{ann_a['id']}",
                            headers=headers,
                        )
                        assert del_resp.status_code == 200
                        await tx.commit()
                    except BaseException:
                        await tx.rollback()
                        raise

                c_image_id = await pool.fetchval(
                    'SELECT image_id FROM extension_announcements WHERE id = $1',
                    c_id,
                )
                assert c_image_id == media_id
                assert (await client.get(f'/api/v3/announcements/media/{media_id}')).status_code == 200
        finally:
            invalidate_announcements_cache()
            await pool.execute(f'DROP SCHEMA {schema} CASCADE')


@pytest.mark.skipif(not os.getenv('LMS_TEST_DSN'), reason='requires LMS_TEST_DSN')
@pytest.mark.asyncio
async def test_p1_3_streaming_upload_aborts_early_before_full_5mb_body(monkeypatch):
    invalidate_announcements_cache()
    schema = 'test_p1_3_' + uuid4().hex
    async with asyncpg.create_pool(
        os.environ['LMS_TEST_DSN'],
        min_size=1,
        max_size=2,
        server_settings={'search_path': schema},
    ) as pool:
        monkeypatch.setattr(database, 'pool', pool)
        await pool.execute(f'CREATE SCHEMA {schema}')
        try:
            await database._init_schema()
            app = create_app(app_env='development')
            cookie = create_admin_cookie_value()
            csrf = load_admin_session(SimpleNamespace(cookies={ADMIN_COOKIE: cookie}))['csrf']

            # 1. Real ASGI streaming test: 5 MiB body in 64 KiB chunks (no Content-Length)
            boundary = b'----MoodushBoundaryTest'
            prefix = (
                b'--' + boundary + b'\r\n'
                b'Content-Disposition: form-data; name="file"; filename="huge.png"\r\n'
                b'Content-Type: image/png\r\n\r\n' + PNG_BYTES
            )
            chunk_size = 65_536
            total_chunks = 80  # 80 * 64 KiB = 5 MiB
            bytes_yielded = 0
            chunk_index = -1

            async def receive():
                nonlocal bytes_yielded, chunk_index
                chunk_index += 1
                if chunk_index == 0:
                    bytes_yielded += len(prefix)
                    return {'type': 'http.request', 'body': prefix, 'more_body': True}
                if chunk_index <= total_chunks:
                    data = b'\x00' * chunk_size
                    bytes_yielded += len(data)
                    return {'type': 'http.request', 'body': data, 'more_body': True}
                suffix = b'\r\n--' + boundary + b'--\r\n'
                bytes_yielded += len(suffix)
                return {'type': 'http.request', 'body': suffix, 'more_body': False}

            sent: list[dict] = []

            async def send(message):
                sent.append(message)

            scope = {
                'type': 'http',
                'asgi': {'version': '3.0'},
                'http_version': '1.1',
                'method': 'POST',
                'scheme': 'http',
                'path': '/api/admin/announcements/media',
                'raw_path': b'/api/admin/announcements/media',
                'query_string': b'',
                'headers': [
                    (b'host', b'test'),
                    (b'content-type', b'multipart/form-data; boundary=' + boundary),
                    (b'cookie', f'{ADMIN_COOKIE}={cookie}'.encode()),
                    (b'x-csrf-token', csrf.encode()),
                ],
                'client': ('127.0.0.1', 50000),
                'server': ('test', 80),
            }
            await app(scope, receive, send)
            start_msg = next(m for m in sent if m['type'] == 'http.response.start')
            assert start_msg['status'] == 413
            assert bytes_yielded <= 2 * 1024 * 1024, f'Expected early abort <= 2 MiB, read {bytes_yielded} bytes'

            # 2. Valid 1.2 MiB PNG (> Starlette default 1 MiB max_part_size) succeeds
            transport = httpx.ASGITransport(app=app)
            async with httpx.AsyncClient(transport=transport, base_url='http://test') as client:
                client.cookies.set(ADMIN_COOKIE, cookie)
                big_valid_png = PNG_BYTES + (b'\x00' * (1_200_000 - len(PNG_BYTES)))
                ok = await client.post(
                    '/api/admin/announcements/media',
                    files={'file': ('valid_1_2mb.png', big_valid_png, 'image/png')},
                    headers={'X-CSRF-Token': csrf},
                )
                assert ok.status_code == 201
                assert ok.json()['sizeBytes'] == len(big_valid_png)
        finally:
            invalidate_announcements_cache()
            await pool.execute(f'DROP SCHEMA {schema} CASCADE')


@pytest.mark.skipif(not os.getenv('LMS_TEST_DSN'), reason='requires LMS_TEST_DSN')
@pytest.mark.asyncio
async def test_p2_1_unified_utc_windows_and_honest_hit_rate_and_conflicts(monkeypatch):
    schema = 'test_p2_1_' + uuid4().hex
    async with asyncpg.create_pool(
        os.environ['LMS_TEST_DSN'],
        min_size=1,
        max_size=2,
        server_settings={'search_path': schema},
    ) as pool:
        monkeypatch.setattr(database, 'pool', pool)
        await pool.execute(f'CREATE SCHEMA {schema}')
        try:
            await database._init_schema()
            await pool.execute(
                """
                INSERT INTO openedu_v2_query_metrics_daily(metric_date, course_id, question_type, queries_total, verified_hits, fallback_hits, misses)
                VALUES
                  ((NOW() AT TIME ZONE 'UTC')::date - 1, 'c1', 'single_choice', 20, 10, 4, 6),
                  ((NOW() AT TIME ZONE 'UTC')::date, 'c1', 'single_choice', 10, 5, 2, 3);

                INSERT INTO lms_questions(platform, site_host, course_key, test_key, question_key, qtype, body)
                VALUES
                  ('moodle', 'm.edu', 'c1', 't1', 'q1', 'multichoice', '{"segments":["Q1"]}'),
                  ('moodle', 'm.edu', 'c1', 't1', 'q2', 'multichoice', '{"segments":["Q2"]}'),
                  ('stepik', 'stepik.org', 's1', 'l1', 'sq1', 'choice', '{"segments":["SQ1"]}');

                -- q1 has conflicts=0 even with verified>0 and incorrect>0 -> NOT counted as conflict
                -- q2 has conflicts=2 -> counted as conflict (aligned with admin_lms_queries filter)
                INSERT INTO lms_answers(qid, answer_key, response, verified, incorrect, conflicts)
                VALUES
                  (1, 'a1', '"A"', 3, 1, 0),
                  (2, 'a2', '"B"', 4, 2, 2);

                INSERT INTO lms_query_exposures(event_id, platform, site_host, course_key, test_key, question_key, qtype, actor_hash, eligible, verified_hit, created_at)
                VALUES
                  (gen_random_uuid(), 'moodle', 'm.edu', 'c1', 't1', 'q1', 'multichoice', 'a', TRUE, TRUE, (date_trunc('day', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') - INTERVAL '1 minute'),
                  (gen_random_uuid(), 'moodle', 'm.edu', 'c1', 't1', 'q2', 'multichoice', 'a', TRUE, FALSE, (date_trunc('day', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') - INTERVAL '2 minutes'),
                  (gen_random_uuid(), 'stepik', 'stepik.org', 's1', 'l1', 'sq1', 'choice', 'b', TRUE, TRUE, (date_trunc('day', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') - INTERVAL '1 minute');
                """
            )
            ov = await admin_metrics.get_overview_dashboard(pool)
            series = ov['daily_series']
            assert len(series) == 7

            # Today (UTC) and 7-day (UTC) numbers match daily_series identically for all 3 platforms
            for plat in ('openedu', 'moodle', 'stepik'):
                pm = ov['platforms_by_key'][plat]
                assert pm['queries_24h'] == series[-1][f'{plat}_queries'], plat
                assert pm['queries_7d'] == sum(d[f'{plat}_queries'] for d in series), plat

            # Yesterday's 23:59 UTC LMS exposures are NOT in today (UTC)
            assert ov['platforms_by_key']['moodle']['queries_24h'] == 0
            assert ov['platforms_by_key']['moodle']['queries_7d'] == 2
            assert ov['platforms_by_key']['stepik']['queries_24h'] == 0
            assert ov['platforms_by_key']['stepik']['queries_7d'] == 1

            # OpenEdu pure verified hit rate vs fallback coverage
            oe = ov['platforms_by_key']['openedu']
            assert oe['hit_rate_24h'] == 50.0
            assert oe['coverage_rate_24h'] == 70.0
            assert oe['hit_rate_7d'] == 50.0
            assert oe['coverage_rate_7d'] == 70.0

            # LMS contradictions_open matches conflicts > 0 strictly
            assert ov['platforms_by_key']['moodle']['contradictions_open'] == 1
            moodle_contra = await admin_metrics.list_lms_contradictions('moodle', pool=pool)
            assert moodle_contra['total'] == 1
            assert len(moodle_contra['rows']) == 1
        finally:
            await pool.execute(f'DROP SCHEMA {schema} CASCADE')


@pytest.mark.skipif(not os.getenv('LMS_TEST_DSN'), reason='requires LMS_TEST_DSN')
@pytest.mark.asyncio
async def test_p2_2_cache_generation_prevents_stale_overwrite(monkeypatch):
    invalidate_announcements_cache()
    schema = 'test_p2_2_' + uuid4().hex
    async with asyncpg.create_pool(
        os.environ['LMS_TEST_DSN'],
        min_size=2,
        max_size=4,
        server_settings={'search_path': schema},
    ) as pool:
        monkeypatch.setattr(database, 'pool', pool)
        await pool.execute(f'CREATE SCHEMA {schema}')
        try:
            await database._init_schema()
            await pool.execute(
                "INSERT INTO extension_announcements(title, priority) VALUES ('old_timer', 100)"
            )

            fetch_done = asyncio.Event()
            release_fetch = asyncio.Event()

            class DelayedPool:
                def __init__(self, real_pool):
                    self._real = real_pool
                    self._delay_once = True

                def acquire(self, timeout=None):
                    outer = self

                    class _Ctx:
                        async def __aenter__(self):
                            self._ctx = outer._real.acquire(timeout=timeout)
                            self._conn = await self._ctx.__aenter__()
                            if outer._delay_once:
                                outer._delay_once = False
                                orig_fetch = self._conn.fetch

                                class _DelayedConn:
                                    async def fetch(self, *args, **kwargs):
                                        res = await orig_fetch(*args, **kwargs)
                                        fetch_done.set()
                                        await release_fetch.wait()
                                        return res

                                return _DelayedConn()
                            return self._conn

                        async def __aexit__(self, *exc):
                            return await self._ctx.__aexit__(*exc)

                    return _Ctx()

            wrapped = DelayedPool(pool)
            # Start slow read (captures generation 1, fetches old_timer, then pauses before caching)
            slow_task = asyncio.create_task(ann_mod._load_active_announcements(wrapped))
            await fetch_done.wait()

            # Concurrent write + invalidation bumps generation to 2
            await pool.execute(
                "INSERT INTO extension_announcements(title, priority) VALUES ('newest_high', 9999)"
            )
            invalidate_announcements_cache()

            # Release slow read — it must NOT overwrite cache with stale snapshot
            release_fetch.set()
            stale_res = await slow_task
            assert stale_res[0]['title'] == 'old_timer'

            # Next read MUST see newest_high (cache was not poisoned)
            fresh_res = await ann_mod._load_active_announcements(wrapped)
            assert fresh_res[0]['title'] == 'newest_high'
        finally:
            invalidate_announcements_cache()
            await pool.execute(f'DROP SCHEMA {schema} CASCADE')


@pytest.mark.skipif(not os.getenv('LMS_TEST_DSN'), reason='requires LMS_TEST_DSN')
@pytest.mark.asyncio
async def test_p2_3_fast_post_and_put_changes_updated_at_with_millis(monkeypatch):
    invalidate_announcements_cache()
    schema = 'test_p2_3_' + uuid4().hex
    async with asyncpg.create_pool(
        os.environ['LMS_TEST_DSN'],
        min_size=1,
        max_size=2,
        server_settings={'search_path': schema},
    ) as pool:
        monkeypatch.setattr(database, 'pool', pool)
        await pool.execute(f'CREATE SCHEMA {schema}')
        try:
            await database._init_schema()
            transport = httpx.ASGITransport(app=create_app(app_env='development'))
            async with httpx.AsyncClient(transport=transport, base_url='http://test') as client:
                cookie = create_admin_cookie_value()
                csrf = load_admin_session(SimpleNamespace(cookies={ADMIN_COOKIE: cookie}))['csrf']
                client.cookies.set(ADMIN_COOKIE, cookie)
                headers = {'X-CSRF-Token': csrf}

                created = (await client.post(
                    '/api/admin/announcements',
                    json={'title': 'First title'},
                    headers=headers,
                )).json()
                updated = (await client.put(
                    f"/api/admin/announcements/{created['id']}",
                    json={'title': 'Second title'},
                    headers=headers,
                )).json()

                ms_re = re.compile(r'^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$')
                assert ms_re.fullmatch(created['updatedAt'])
                assert ms_re.fullmatch(updated['updatedAt'])
                assert updated['updatedAt'] != created['updatedAt']

                pub = (await client.get('/api/v3/announcements')).json()['announcements'][0]
                assert pub['updatedAt'] == updated['updatedAt']
        finally:
            invalidate_announcements_cache()
            await pool.execute(f'DROP SCHEMA {schema} CASCADE')


@pytest.mark.skipif(not os.getenv('LMS_TEST_DSN'), reason='requires LMS_TEST_DSN')
@pytest.mark.asyncio
async def test_p2_5_undefined_table_returns_503(monkeypatch):
    invalidate_announcements_cache()
    schema = 'test_p2_5_' + uuid4().hex
    async with asyncpg.create_pool(
        os.environ['LMS_TEST_DSN'],
        min_size=1,
        max_size=2,
        server_settings={'search_path': schema},
    ) as pool:
        monkeypatch.setattr(database, 'pool', pool)
        await pool.execute(f'CREATE SCHEMA {schema}')
        try:
            # Do NOT call database._init_schema(): tables do not exist yet
            transport = httpx.ASGITransport(app=create_app(app_env='development'))
            async with httpx.AsyncClient(transport=transport, base_url='http://test') as client:
                r_list = await client.get('/api/v3/announcements')
                assert r_list.status_code == 503
                r_media = await client.get('/api/v3/announcements/media/' + 'a' * 32)
                assert r_media.status_code == 503
        finally:
            invalidate_announcements_cache()
            await pool.execute(f'DROP SCHEMA {schema} CASCADE')


@pytest.mark.skipif(not os.getenv('LMS_TEST_DSN'), reason='requires LMS_TEST_DSN')
@pytest.mark.asyncio
async def test_p2_6_platform_tabs_pagination_over_50_rows(monkeypatch):
    schema = 'test_p2_6_' + uuid4().hex
    async with asyncpg.create_pool(
        os.environ['LMS_TEST_DSN'],
        min_size=1,
        max_size=2,
        server_settings={'search_path': schema},
    ) as pool:
        monkeypatch.setattr(database, 'pool', pool)
        await pool.execute(f'CREATE SCHEMA {schema}')
        try:
            await database._init_schema()
            await pool.execute(
                """
                INSERT INTO lms_unknown_tasks(platform, site_host, course_key, test_key, qtype, reason, structure_hash, hits, status, sample)
                SELECT 'moodle', 'exam1.urfu.ru', 'c1', 't1', 'match', 'parse_empty', 'uh-' || i, 1, 'new', '{}'
                FROM generate_series(1, 52) AS i;

                INSERT INTO lms_quarantine(platform, site_host, course_key, test_key, qtype, reason, status, fingerprint, actor_hash, attempt_ref, payload)
                SELECT 'moodle', 'exam1.urfu.ru', 'c1', 't1', 'match', 'noise', 'new', 'qfp-' || i, 'a', 'r-' || i, '{}'
                FROM generate_series(1, 52) AS i;

                INSERT INTO lms_questions(platform, site_host, course_key, test_key, question_key, qtype, body)
                SELECT 'moodle', 'exam1.urfu.ru', 'c1', 't1', 'cq-' || i, 'multichoice', jsonb_build_object('segments', jsonb_build_array('Conflict Q ' || i))
                FROM generate_series(1, 52) AS i;

                INSERT INTO lms_answers(qid, answer_key, response, verified, incorrect, conflicts)
                SELECT id, 'a1', '"Ans"', 2, 1, 1 FROM lms_questions WHERE platform = 'moodle';
                """
            )
            # Verify real total (52) on contradictions query
            contra_p1 = await admin_metrics.list_lms_contradictions('moodle', page=1, size=50, pool=pool)
            contra_p2 = await admin_metrics.list_lms_contradictions('moodle', page=2, size=50, pool=pool)
            assert contra_p1['total'] == 52 and len(contra_p1['rows']) == 50
            assert contra_p2['total'] == 52 and len(contra_p2['rows']) == 2

            transport = httpx.ASGITransport(app=create_app(app_env='development'))
            async with httpx.AsyncClient(
                transport=transport,
                base_url='http://test',
                headers={'Accept': 'text/html'},
            ) as client:
                client.cookies.set(ADMIN_COOKIE, create_admin_cookie_value())
                for tab_name in ('unknown', 'quarantine', 'contradictions'):
                    p1 = (await client.get(f'/admin/moodle?tab={tab_name}')).text
                    assert 'Страница 1 из 2' in p1, tab_name
                    assert f'tab={tab_name}' in p1 and 'page=2' in p1, tab_name
                    p2 = (await client.get(f'/admin/moodle?tab={tab_name}&page=2')).text
                    assert 'Страница 2 из 2' in p2, tab_name
                    assert 'page=1' in p2, tab_name
        finally:
            await pool.execute(f'DROP SCHEMA {schema} CASCADE')


@pytest.mark.skipif(not os.getenv('LMS_TEST_DSN'), reason='requires LMS_TEST_DSN')
@pytest.mark.asyncio
async def test_r3_p1_1_quarantine_recovery_blocked_for_recovered_and_discarded(monkeypatch):
    schema = 'test_r3_p1_1_' + uuid4().hex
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
            # Insert a valid recoverable Moodle multichoice row and a Stepik row (both status='new')
            # with zero recovered/discarded rows so filtered views are empty.
            await pool.execute(
                """
                INSERT INTO lms_quarantine(
                    platform, site_host, course_key, test_key, qtype, reason, status,
                    fingerprint, actor_hash, attempt_ref, payload
                )
                VALUES
                (
                    'moodle', 'exam1.urfu.ru', 'c1', 't1', 'multichoice', 'noise', 'new',
                    'fp-moodle-valid', 'actor-m', 'ref-m',
                    '{"rawStem":"Choose A","rawOptions":["A","B"],"selectedRaw":"A","rightAnswerRaw":"A","slots":[],"multi":false,"profile":"1.0","fieldSchema":[["radio",["A","B"]]],"slot":"s1","revision":1}'::jsonb
                ),
                (
                    'stepik', 'stepik.org', 'c2', 't2', 'choice', 'noise', 'new',
                    'fp-stepik-valid', 'actor-s', 'ref-s',
                    '{"rawStem":"Pick 1","rawOptions":["1","2"],"selectedRaw":"1","rightAnswerRaw":"1","slots":[],"multi":false,"profile":"1.0","bankId":"b1","variant":"v1","slot":"s1","revision":1}'::jsonb
                );
                """
            )

            async def snapshot():
                return (
                    [dict(r) for r in await pool.fetch('SELECT id, platform, status, recovery_error, updated_at FROM lms_quarantine ORDER BY id')],
                    await pool.fetchval('SELECT COUNT(*) FROM lms_questions'),
                    await pool.fetchval('SELECT COUNT(*) FROM lms_attempts'),
                    await pool.fetchval('SELECT COUNT(*) FROM lms_answers'),
                )

            before = await snapshot()
            transport = httpx.ASGITransport(app=create_app(app_env='development'))
            async with httpx.AsyncClient(
                transport=transport,
                base_url='http://test',
                follow_redirects=False,
            ) as client:
                cookie = create_admin_cookie_value()
                csrf = load_admin_session(SimpleNamespace(cookies={ADMIN_COOKIE: cookie}))['csrf']
                client.cookies.set(ADMIN_COOKIE, cookie)

                for plat in ('moodle', 'stepik'):
                    # status=new renders form with hidden status=new
                    new_page = await client.get(f'/admin/{plat}?tab=quarantine&status=new')
                    assert new_page.status_code == 200
                    assert 'action="/admin/lms/quarantine/recover"' in new_page.text
                    assert '<input type="hidden" name="status" value="new">' in new_page.text

                    for blocked_status in ('discarded', 'recovered'):
                        # 1. HTML page hides recovery form completely
                        page = await client.get(f'/admin/{plat}?tab=quarantine&status={blocked_status}')
                        assert page.status_code == 200
                        assert 'action="/admin/lms/quarantine/recover"' not in page.text
                        assert 'Восстановление доступно только для записей со статусом «Новые»' in page.text

                        # 2. Direct HTML POST with blocked status is rejected before recover()
                        html_post = await client.post(
                            '/admin/lms/quarantine/recover',
                            data={
                                'csrf_token': csrf,
                                'platform': plat,
                                'status': blocked_status,
                                'dry_run': 'false',
                                'limit': '50',
                                'return_to': f'/admin/{plat}?tab=quarantine&status={blocked_status}',
                            },
                        )
                        assert html_post.status_code == 303
                        assert 'op_notice=' in html_post.headers['location']
                        assert await snapshot() == before

                        # 3. Direct JSON POST with blocked status returns 400 and changes nothing
                        api_post = await client.post(
                            '/api/admin/lms/quarantine/recover',
                            json={'platform': plat, 'status': blocked_status, 'dry_run': False, 'limit': 50},
                            headers={'X-CSRF-Token': csrf},
                        )
                        assert api_post.status_code == 400
                        assert await snapshot() == before
        finally:
            await pool.execute(f'DROP SCHEMA {schema} CASCADE')


@pytest.mark.skipif(not os.getenv('LMS_TEST_DSN'), reason='requires LMS_TEST_DSN')
@pytest.mark.asyncio
async def test_r3_p2_1_and_p2_2_honest_zero_today_and_empty_page_total(monkeypatch):
    schema = 'test_r3_p2_' + uuid4().hex
    async with asyncpg.create_pool(
        os.environ['LMS_TEST_DSN'],
        min_size=1,
        max_size=2,
        server_settings={'search_path': schema},
    ) as pool:
        monkeypatch.setattr(database, 'pool', pool)
        await pool.execute(f'CREATE SCHEMA {schema}')
        try:
            await database._init_schema()
            await pool.execute(
                """
                INSERT INTO openedu_v2_query_metrics_daily(metric_date, course_id, question_type, queries_total, verified_hits, fallback_hits, misses)
                VALUES ((NOW() AT TIME ZONE 'UTC')::date - 1, 'c1', 'single_choice', 20, 10, 4, 6);

                INSERT INTO openedu_v2_attempts(test_key, completed, fingerprint, created_at)
                VALUES ('t1', TRUE, 'fp-yest', (date_trunc('day', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') - INTERVAL '1 minute');

                INSERT INTO lms_questions(platform, site_host, course_key, test_key, question_key, qtype, body)
                SELECT 'moodle', 'exam1.urfu.ru', 'c1', 't1', 'cq-' || i, 'multichoice', jsonb_build_object('segments', jsonb_build_array('Conflict Q ' || i))
                FROM generate_series(1, 52) AS i;

                INSERT INTO lms_answers(qid, answer_key, response, verified, incorrect, conflicts)
                SELECT id, 'a1', '"Ans"', 2, 1, 1 FROM lms_questions WHERE platform = 'moodle';

                INSERT INTO lms_quarantine(platform, site_host, course_key, test_key, qtype, reason, status, fingerprint, actor_hash, attempt_ref, payload)
                SELECT 'moodle', 'exam1.urfu.ru', 'c1', 't1', 'match', 'noise', 'new', 'qfp-' || i, 'a', 'r-' || i, '{}'
                FROM generate_series(1, 52) AS i;
                """
            )

            # P2-2: page=3 beyond OFFSET still returns real total=52
            contra_p3 = await admin_metrics.list_lms_contradictions('moodle', page=3, size=50, pool=pool)
            assert contra_p3['total'] == 52 and contra_p3['rows'] == []
            quar_p3 = await admin_metrics.list_lms_quarantine_for_platform('moodle', page=3, size=50, pool=pool)
            assert quar_p3['total'] == 52 and quar_p3['rows'] == []

            transport = httpx.ASGITransport(app=create_app(app_env='development'))
            async with httpx.AsyncClient(
                transport=transport,
                base_url='http://test',
                headers={'Accept': 'text/html'},
            ) as client:
                client.cookies.set(ADMIN_COOKIE, create_admin_cookie_value())

                # P2-1: zero today traffic does NOT label 7-day Hit Rate as today's Hit Rate
                ov_html = (await client.get('/admin')).text
                assert 'Попытки OpenEdu сегодня (UTC): 0' in ov_html
                assert 'Попытки OpenEdu за 24 ч' not in ov_html
                assert 'За 7д: 50,0%' in ov_html
                assert 'Hit Rate 50,0%' not in ov_html

                # P2-2: page=3 shows Back link to page=2 and real page count
                p3_html = (await client.get('/admin/moodle?tab=contradictions&page=3')).text
                assert 'Страница 3 из 2' in p3_html
                assert 'tab=contradictions&amp;page=2">Назад</a>' in p3_html
        finally:
            await pool.execute(f'DROP SCHEMA {schema} CASCADE')


@pytest.mark.skipif(not os.getenv('LMS_TEST_DSN'), reason='requires LMS_TEST_DSN')
@pytest.mark.asyncio
async def test_r4_lms_questions_and_unknown_empty_page_total(monkeypatch):
    schema = 'test_r4_p2_' + uuid4().hex
    async with asyncpg.create_pool(
        os.environ['LMS_TEST_DSN'],
        min_size=1,
        max_size=2,
        server_settings={'search_path': schema},
    ) as pool:
        monkeypatch.setattr(database, 'pool', pool)
        await pool.execute(f'CREATE SCHEMA {schema}')
        try:
            await database._init_schema()
            await pool.execute(
                """
                INSERT INTO lms_questions(platform, site_host, course_key, test_key, question_key, qtype, body)
                SELECT p, CASE WHEN p = 'moodle' THEN 'exam1.urfu.ru' ELSE 'stepik.org' END,
                       'c1', 't1', p || '-q-' || i, 'multichoice',
                       jsonb_build_object('segments', jsonb_build_array('Prompt ' || i))
                FROM (VALUES ('moodle'), ('stepik')) AS pl(p)
                CROSS JOIN generate_series(1, 52) AS i;

                INSERT INTO lms_unknown_tasks(platform, site_host, course_key, test_key, qtype, reason, structure_hash, hits, status, sample)
                SELECT p, CASE WHEN p = 'moodle' THEN 'exam1.urfu.ru' ELSE 'stepik.org' END,
                       'c1', 't1', 'match', 'parse_empty', p || '-uh-' || i, 1, 'new', '{}'
                FROM (VALUES ('moodle'), ('stepik')) AS pl(p)
                CROSS JOIN generate_series(1, 52) AS i;
                """
            )
            transport = httpx.ASGITransport(app=create_app(app_env='development'))
            async with httpx.AsyncClient(
                transport=transport,
                base_url='http://test',
                headers={'Accept': 'text/html'},
            ) as client:
                client.cookies.set(ADMIN_COOKIE, create_admin_cookie_value())
                for plat in ('moodle', 'stepik'):
                    for tab_name in ('questions', 'unknown'):
                        p3 = (await client.get(f'/admin/{plat}?tab={tab_name}&page=3')).text
                        assert 'Страница 3 из 2' in p3, (plat, tab_name)
                        assert re.search(rf'href="/admin/{plat}\?tab={tab_name}(?:&amp;[^"]*)?&amp;page=2">Назад</a>', p3), (plat, tab_name)
        finally:
            await pool.execute(f'DROP SCHEMA {schema} CASCADE')
