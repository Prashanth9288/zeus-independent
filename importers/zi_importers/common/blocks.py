"""Recognise a block so the run can STOP (PRD PIPE-2, rule R11, hard stop 1: never work round it).

A block is an answer of 401, 403 or 429, or a page that is a bot check or a human check whatever its status (some are
served with 200). The fetcher raises ``Blocked`` on the first one and refuses every later request of the run; the
runner turns it into a ``needs_owner_data`` result for the brand and the collector exits with ``EXIT_BLOCKED`` (3).
Nothing here retries, waits and tries again, changes identity or solves anything.

The page markers are specific on purpose: an ordinary page with a newsletter reCAPTCHA or a site-wide bot-management
script is not a block (see the saved sample ``brand_page_with_newsletter.html``).
"""

from __future__ import annotations

from collections.abc import Mapping

__all__ = ["EXIT_BLOCKED", "Blocked", "detect_block", "needs_owner_data"]

EXIT_BLOCKED = 3

_REFUSAL_STATUSES = (401, 403, 429)

# (reason, lower-case marker). The first match wins; vendor markers come before the generic human-check phrases.
_PAGE_MARKERS: tuple[tuple[str, str], ...] = (
    ("bot_check:cloudflare", "<title>just a moment...</title>"),
    ("bot_check:cloudflare", "window._cf_chl_opt"),
    ("bot_check:cloudflare", "attention required! | cloudflare"),
    ("bot_check:perimeterx", "px-captcha"),
    ("bot_check:datadome", "captcha-delivery.com"),
    ("bot_check:imperva", "_incapsula_resource"),
    ("bot_check:imperva", "pardon our interruption"),
    ("human_check", "verify you are a human"),
    ("human_check", "verify you are human"),
    ("human_check", "unusual traffic from your computer"),
    ("human_check", "are you a robot"),
)

# Markers are looked for in the start of the page only; a check page is small.
_SCAN_BYTES = 64 * 1024


class Blocked(Exception):
    """The site refused us or showed a bot or human check. The run stops; the brand needs owner-supplied data."""

    def __init__(self, url: str, reason: str):
        super().__init__(f"blocked ({reason}) at {url}: the run stops and the brand needs owner-supplied data")
        self.url = url
        self.reason = reason


def detect_block(status: int, headers: Mapping[str, str], body: bytes) -> str | None:
    """Return the block reason (``http_403``, ``bot_check:<vendor>``, ``human_check``...) or None for no block."""
    if status in _REFUSAL_STATUSES:
        return f"http_{status}"
    lowered = {name.lower(): value for name, value in headers.items()}
    if lowered.get("cf-mitigated", "").strip().lower() == "challenge":
        return "bot_check:cloudflare"
    page = body[:_SCAN_BYTES].decode("latin-1").lower()
    for reason, marker in _PAGE_MARKERS:
        if marker in page:
            return reason
    return None


def needs_owner_data(brand: str, blocked: Blocked, *, detected_at: str) -> dict[str, object]:
    """The result line a run writes for a brand that was blocked: its ImportRuns status is ``blocked``."""
    return {
        "brand": brand,
        "status": "blocked",
        "needs_owner_data": True,
        "reason": blocked.reason,
        "url": blocked.url,
        "detected_at": detected_at,
    }
