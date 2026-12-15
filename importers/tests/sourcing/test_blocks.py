"""A-1.2: a bot check, a human check, 401, 403 or 429 is recognised so the run can stop (never work round it)."""

from zi_importers.common.blocks import EXIT_BLOCKED, Blocked, detect_block, needs_owner_data


def test_refusal_status_codes_are_blocks():
    assert detect_block(403, {}, b"") == "http_403"
    assert detect_block(429, {}, b"") == "http_429"
    assert detect_block(401, {}, b"") == "http_401"
    for status in (200, 301, 404, 500):
        assert detect_block(status, {}, b"<html><p>ordinary page</p></html>") is None, status


def test_a_saved_browser_check_page_is_a_bot_check_whatever_its_status(samples):
    body = (samples / "bot_check_cloudflare.html").read_bytes()
    assert detect_block(503, {}, body) == "bot_check:cloudflare"
    assert detect_block(200, {}, body) == "bot_check:cloudflare"
    assert detect_block(200, {"cf-mitigated": "challenge"}, b"") == "bot_check:cloudflare"


def test_vendor_check_pages_are_bot_checks():
    assert detect_block(200, {}, b'<div id="px-captcha"></div>') == "bot_check:perimeterx"
    assert detect_block(403, {}, b'<script src="https://geo.captcha-delivery.com/c.js"></script>') == "http_403"
    assert detect_block(200, {}, b'<script src="https://geo.captcha-delivery.com/c.js"></script>') == "bot_check:datadome"
    assert detect_block(200, {}, b'<iframe src="/_Incapsula_Resource?x=1"></iframe>') == "bot_check:imperva"


def test_a_saved_human_check_page_is_a_human_check(samples):
    assert detect_block(200, {}, (samples / "human_check.html").read_bytes()) == "human_check"


def test_an_ordinary_page_with_a_newsletter_captcha_is_not_a_block(samples):
    assert detect_block(200, {}, (samples / "brand_page_with_newsletter.html").read_bytes()) is None


def test_a_blocked_brand_gets_a_needs_owner_data_result():
    blocked = Blocked("https://www.brand-one.com/watches", "http_403")
    assert needs_owner_data("brand-one", blocked, detected_at="2026-12-14T09:00:00Z") == {
        "brand": "brand-one",
        "status": "blocked",
        "needs_owner_data": True,
        "reason": "http_403",
        "url": "https://www.brand-one.com/watches",
        "detected_at": "2026-12-14T09:00:00Z",
    }
    assert "http_403" in str(blocked)
    assert EXIT_BLOCKED == 3
