"""Integration & unit tests for announcements channel, unified admin metrics, and redesigned /admin* pages."""
from __future__ import annotations

import os
import re
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from uuid import uuid4

import asyncpg
import httpx
import pytest
from app import admin_metrics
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
    for bad in ('javascript:alert(1)', 'data:text/html,<script>', 'vbscript:msgbox(1)', 'ftp://example.com', 'https://', '/relative'):
        with pytest.raises(ValueError):
            validate_cta_url(bad)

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
  (101, 'tok-u1', 'alice', 'Alice', TRUE, '3.5.2', NOW() - INTERVAL '2 hours', NOW() - INTERVAL '10 minutes'),
  (102, 'tok-u2', 'bob', 'Bob', TRUE, '3.5.1', NOW() - INTERVAL '3 days', NOW() - INTERVAL '2 days'),
  (103, 'tok-u3', 'charlie', 'Charlie', FALSE, '3.4.0', NOW() - INTERVAL '15 days', NOW() - INTERVAL '10 days');

INSERT INTO user_install_devices(user_id, install_id, last_ext_version, last_seen_at)
VALUES
  (1, 'inst_aaaaaaaaaaaaaaaa1', '3.5.2', NOW() - INTERVAL '1 hour'),
  (1, 'inst_bbbbbbbbbbbbbbbb2', '3.5.2', NOW() - INTERVAL '2 hours'),
  (2, 'inst_cccccccccccccccc3', '3.5.1', NOW() - INTERVAL '1 day');

INSERT INTO user_daily_activity(activity_date, user_id, queries_count, attempts_count)
VALUES
  (CURRENT_DATE, 1, 25, 3),
  (CURRENT_DATE - 1, 1, 12, 1),
  (CURRENT_DATE - 1, 2, 8, 1);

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
VALUES ('oe-t1', 1, TRUE, 'fp-oe-1', NOW() - INTERVAL '2 hours');
INSERT INTO openedu_v2_query_metrics_daily(metric_date, course_id, question_type, queries_total, verified_hits, fallback_hits, misses)
VALUES
  (CURRENT_DATE, 'urfu+PY+2026', 'single_choice', 20, 15, 1, 4),
  (CURRENT_DATE - 2, 'urfu+PY+2026', 'multiple_choice', 10, 5, 0, 5);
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
  (1, 'actor-1', 'ref-1', 'fp-m1', 'review', 'correct', NOW() - INTERVAL '3 hours'),
  (3, 'actor-2', 'ref-2', 'fp-s1', 'review', 'correct', NOW() - INTERVAL '4 hours');

INSERT INTO lms_query_exposures(event_id, platform, site_host, course_key, test_key, question_key, qtype, actor_hash, eligible, verified_hit, created_at)
VALUES
  (gen_random_uuid(), 'moodle', 'exam1.urfu.ru', 'c-math', 't1', 'mq1', 'multichoice', 'actor-1', TRUE, TRUE, NOW() - INTERVAL '2 hours'),
  (gen_random_uuid(), 'moodle', 'exam1.urfu.ru', 'c-math', 't1', 'mq2', 'shortanswer', 'actor-1', TRUE, FALSE, NOW() - INTERVAL '3 hours'),
  (gen_random_uuid(), 'stepik', 'stepik.org', 'course-99', 'lesson-1', 'sq1', 'choice', 'actor-2', TRUE, TRUE, NOW() - INTERVAL '1 hour');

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

                # Re-enable and clear image via PUT -> orphaned media gets cleaned up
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
                assert (await client.get(png_meta['imagePath'])).status_code == 404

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
            assert openedu_m['hit_rate_24h'] == 80.0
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
                assert 'Активность за 7 дней' in ov_html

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
