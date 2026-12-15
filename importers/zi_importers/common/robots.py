"""robots.txt and crawl delays, read the way RFC 9309 says (PRD PIPE-2, rule R11).

The standard library's ``urllib.robotparser`` is not used: it applies the first matching line, while RFC 9309 applies
the longest matching rule (and Allow wins a tie), so it can allow what a site disallows. This module follows the RFC:

- the group whose user-agent names our product token (any case, any version) applies; otherwise the ``*`` group;
  otherwise everything is allowed;
- ``*`` matches any run of characters and ``$`` anchors the end; the path and query are matched together;
- ``/robots.txt`` itself is always allowed;
- an answer of 400 to 499 means no rules, except 401, 403 and 429, which disallow everything (the fetcher stops the
  run before it gets here); 500 to 599 or no answer means complete disallow;
- ``Crawl-delay`` (not in the RFC but widely used) is honoured: the largest value of the applying groups.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from urllib.parse import urlsplit

__all__ = ["BOT_TOKEN", "RobotsDisallowed", "RobotsPolicy", "parse_robots", "robots_policy"]

BOT_TOKEN = "ZeusIndependentBot"

# RFC 9309 asks crawlers to parse at least 500 KiB; anything after that is ignored.
_MAX_ROBOTS_BYTES = 500 * 1024


class RobotsDisallowed(Exception):
    """robots.txt does not allow this address. Nothing was sent."""

    def __init__(self, url: str):
        super().__init__(f"robots.txt disallows {url}")
        self.url = url


@dataclass(frozen=True)
class RobotsPolicy:
    rules: tuple[tuple[bool, str], ...] = ()  # (allow, pattern)
    crawl_delay: float | None = None
    sitemaps: tuple[str, ...] = ()
    disallow_all: bool = False

    def can_fetch(self, url_or_path: str) -> bool:
        """True if ``url_or_path`` (a full address or a path with its query) may be fetched."""
        target = _path_and_query(url_or_path)
        if target == "/robots.txt":
            return True
        if self.disallow_all:
            return False
        best_length, allowed = -1, True
        for allow, pattern in self.rules:
            if _matches(pattern, target):
                length = len(pattern)
                if length > best_length or (length == best_length and allow):
                    best_length, allowed = length, allow
        return allowed


ALLOW_ALL = RobotsPolicy()
DISALLOW_ALL = RobotsPolicy(disallow_all=True)


def robots_policy(status: int, body: bytes, token: str = BOT_TOKEN) -> RobotsPolicy:
    """The policy for a robots.txt answer with this HTTP status and body (after redirects were followed)."""
    if 200 <= status < 300:
        return parse_robots(body[:_MAX_ROBOTS_BYTES].decode("utf-8", errors="replace"), token)
    if status in (401, 403, 429):
        return DISALLOW_ALL
    if 400 <= status < 500:
        return ALLOW_ALL
    return DISALLOW_ALL


def parse_robots(text: str, token: str = BOT_TOKEN) -> RobotsPolicy:
    """Parse robots.txt text and return the policy for the crawler whose product token is ``token``."""
    token = _product_token(token)
    groups: list[tuple[list[str], list[tuple[bool, str]], list[float]]] = []
    sitemaps: list[str] = []
    agents: list[str] | None = None
    in_rules = False

    for raw_line in text.lstrip("﻿").splitlines():
        line = raw_line.split("#", 1)[0].strip()
        if ":" not in line:
            continue
        key, value = (part.strip() for part in line.split(":", 1))
        key = key.lower()
        if key == "sitemap":
            if value:
                sitemaps.append(value)
        elif key == "user-agent":
            if agents is None or in_rules:
                agents, in_rules = [], False
                groups.append((agents, [], []))
            agents.append(_product_token(value))
        elif agents is not None and key in ("allow", "disallow"):
            in_rules = True
            if value:  # an empty Disallow means "nothing is disallowed"
                groups[-1][1].append((key == "allow", value))
        elif agents is not None and key == "crawl-delay":
            in_rules = True
            try:
                delay = float(value)
            except ValueError:
                continue
            if delay >= 0:
                groups[-1][2].append(delay)

    chosen = [group for group in groups if token in group[0]] or [group for group in groups if "*" in group[0]]
    rules = tuple(rule for group in chosen for rule in group[1])
    delays = [delay for group in chosen for delay in group[2]]
    return RobotsPolicy(rules=rules, crawl_delay=max(delays) if delays else None, sitemaps=tuple(sitemaps))


def _product_token(value: str) -> str:
    """``ZeusIndependentBot/0.1 (+https://...)`` -> ``zeusindependentbot``; ``*`` stays ``*``."""
    return re.split(r"[/\s]", value.strip(), maxsplit=1)[0].lower()


def _path_and_query(url_or_path: str) -> str:
    if url_or_path.startswith("/"):
        return url_or_path
    parts = urlsplit(url_or_path)
    path = parts.path or "/"
    return f"{path}?{parts.query}" if parts.query else path


def _matches(pattern: str, target: str) -> bool:
    anchored = pattern.endswith("$")
    body = pattern[:-1] if anchored else pattern
    regex = ".*".join(re.escape(piece) for piece in body.split("*"))
    return re.match(regex + ("$" if anchored else ""), target) is not None
