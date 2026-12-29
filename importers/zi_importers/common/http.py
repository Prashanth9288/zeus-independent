"""The polite fetcher every importer uses (PRD PIPE-2, rule R11). Python standard library only.

``PoliteFetcher.fetch(url)`` does, in this order, for the address and for every redirect it follows:

1. refuse at once if an earlier request of this run was blocked (``Blocked``): the run has stopped;
2. accept only a public https address (``url_safety.check_url``);
3. answer from the page cache if a fresh copy is there (no request, nothing counted);
4. read the site's robots.txt once per run and refuse what it disallows (``RobotsDisallowed``);
5. wait for the site's spacing and count the request against its daily limit (``Throttle``);
6. send one GET that names us honestly in its User-Agent and carries no cookie, credential or referrer, through no
   proxy, to an address whose DNS answer was checked to be public (``SafeHTTPSConnection``), and read at most
   ``max_bytes`` of the answer, packed or not (``ResponseTooLarge``);
7. stop the run on a 401, 403, 429, bot check or human check (``Blocked``); follow a redirect only to an address that
   passes 2 and 4 again; report any other non-200 answer as ``FetchError``. Nothing is ever retried.

The transport is injected, so the tests run on a fake web; the real one is ``HttpClientTransport``.
"""

from __future__ import annotations

import hashlib
import http.client
import json
import os
import socket
import ssl
import zlib
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Protocol
from urllib.parse import urljoin, urlsplit

from zi_importers.common.blocks import Blocked, detect_block
from zi_importers.common.robots import BOT_TOKEN, RobotsDisallowed, RobotsPolicy, robots_policy
from zi_importers.common.throttle import Throttle
from zi_importers.common.url_safety import check_addresses, check_url

__all__ = [
    "DEFAULT_ACCEPT",
    "DEFAULT_USER_AGENT",
    "FetchError",
    "HttpClientTransport",
    "Page",
    "PoliteFetcher",
    "RawResponse",
    "ResponseTooLarge",
    "SafeHTTPSConnection",
    "read_capped",
]

DEFAULT_USER_AGENT = f"{BOT_TOKEN}/0.1 (+https://zeuskicks.com)"
DEFAULT_ACCEPT = "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8"
_REDIRECTS = (301, 302, 303, 307, 308)
_CHUNK = 64 * 1024
_GZIP = b"\x1f\x8b"
_MAX_PARTS = 100  # packed parts in one answer; more than that is no page


class FetchError(Exception):
    """The request failed or the site answered with an error. It is not retried."""


class ResponseTooLarge(FetchError):
    """The answer was bigger than the fetcher's cap; it was not read further."""


@dataclass(frozen=True)
class RawResponse:
    status: int
    headers: Mapping[str, str]
    body: bytes


@dataclass(frozen=True)
class Page:
    url: str  # the final address, after redirects
    status: int
    headers: Mapping[str, str] = field(repr=False)
    body: bytes = field(repr=False)
    fetched_at: float
    from_cache: bool


class Transport(Protocol):
    def __call__(self, url: str, headers: Mapping[str, str], timeout: float, max_bytes: int) -> RawResponse: ...


class PoliteFetcher:
    def __init__(
        self,
        *,
        throttle: Throttle,
        transport: Transport | None = None,
        user_agent: str = DEFAULT_USER_AGENT,
        cache_dir: str | os.PathLike[str] | None = None,
        cache_max_age: float = 24 * 3600,
        max_bytes: int = 5 * 1024 * 1024,
        timeout: float = 30.0,
        max_redirects: int = 5,
    ):
        self._throttle = throttle
        self._clock = throttle.clock
        self._transport: Transport = transport or HttpClientTransport()
        self._user_agent = user_agent
        self._cache_dir = Path(cache_dir) if cache_dir is not None else None
        self._cache_max_age = float(cache_max_age)
        self._max_bytes = int(max_bytes)
        self._timeout = float(timeout)
        self._max_redirects = int(max_redirects)
        self._robots: dict[str, RobotsPolicy] = {}
        self.stopped: Blocked | None = None

    def fetch(self, url: str, *, accept: str = DEFAULT_ACCEPT, copy_of: str | None = None) -> Page:
        """Fetch one page politely; see the module description for every refusal it can raise.

        ``copy_of`` is the page an archive's address is a copy of. The site that page is on must allow it too: a copy is
        no way around its robots.txt.
        """
        self._refuse_if_stopped()
        requested = check_url(url)
        if copy_of is not None:
            original = check_url(copy_of)
            if not self._robots_for(original).can_fetch(original):
                raise RobotsDisallowed(original)
        cached = self._cache_get(requested)
        if cached is not None:
            return cached

        current = requested
        for _ in range(self._max_redirects + 1):
            policy = self._robots_for(current)
            if not policy.can_fetch(current):
                raise RobotsDisallowed(current)
            raw = self._send(current, accept, crawl_delay=policy.crawl_delay)
            if raw.status in _REDIRECTS:
                location = raw.headers.get("location")
                if not location:
                    raise FetchError(f"HTTP {raw.status} without a Location from {current}")
                current = check_url(urljoin(current, location))
                continue
            if raw.status != 200:
                raise FetchError(f"HTTP {raw.status} from {current}")
            page = Page(current, raw.status, dict(raw.headers), raw.body, self._clock.now(), False)
            self._cache_put(requested, page)
            return page
        raise FetchError(f"more than {self._max_redirects} redirects from {requested}")

    def _robots_for(self, url: str) -> RobotsPolicy:
        parts = urlsplit(url)
        origin = f"https://{parts.netloc}"
        if origin not in self._robots:
            self._robots[origin] = self._read_robots(origin)
        return self._robots[origin]

    def _read_robots(self, origin: str) -> RobotsPolicy:
        current = f"{origin}/robots.txt"
        for _ in range(self._max_redirects + 1):
            raw = self._send(current, "text/plain", crawl_delay=None)
            if raw.status in _REDIRECTS and raw.headers.get("location"):
                current = check_url(urljoin(current, raw.headers["location"]))
                continue
            return robots_policy(raw.status, raw.body, BOT_TOKEN)
        return robots_policy(500, b"", BOT_TOKEN)  # too many redirects: treat as unreachable, i.e. disallow all

    def _send(self, url: str, accept: str, *, crawl_delay: float | None) -> RawResponse:
        """One request: spacing and daily limit first, then the transport, then the block check."""
        self._refuse_if_stopped()
        host = urlsplit(url).hostname or ""
        self._throttle.wait(host, min_spacing=crawl_delay or 0.0)
        headers = {"User-Agent": self._user_agent, "Accept": accept, "Accept-Encoding": "identity"}
        raw = self._transport(url, headers, self._timeout, self._max_bytes)
        if len(raw.body) > self._max_bytes:
            raise ResponseTooLarge(f"the answer from {url} is over {self._max_bytes} bytes")
        raw = RawResponse(raw.status, {name.lower(): value for name, value in raw.headers.items()}, raw.body)
        reason = detect_block(raw.status, raw.headers, raw.body)
        if reason is None and raw.body.startswith(_GZIP):
            raw = RawResponse(raw.status, raw.headers, _unpacked(raw.body, self._max_bytes, url))
            reason = detect_block(raw.status, raw.headers, raw.body)
        if reason is not None:
            self.stopped = Blocked(url, reason)
            raise self.stopped
        return raw

    def _refuse_if_stopped(self) -> None:
        if self.stopped is not None:
            raise Blocked(self.stopped.url, self.stopped.reason)

    def _cache_files(self, url: str) -> tuple[Path, Path] | None:
        if self._cache_dir is None:
            return None
        key = hashlib.sha256(url.encode("utf-8")).hexdigest()
        return self._cache_dir / f"{key}.json", self._cache_dir / f"{key}.body"

    def _cache_get(self, url: str) -> Page | None:
        files = self._cache_files(url)
        if files is None or not files[0].exists() or not files[1].exists():
            return None
        meta: dict[str, Any] = json.loads(files[0].read_text(encoding="utf-8"))
        if meta.get("requested") != url or self._clock.now() - float(meta["fetched_at"]) > self._cache_max_age:
            return None
        return Page(meta["url"], int(meta["status"]), meta["headers"], files[1].read_bytes(), float(meta["fetched_at"]), True)

    def _cache_put(self, url: str, page: Page) -> None:
        files = self._cache_files(url)
        if files is None:
            return
        files[0].parent.mkdir(parents=True, exist_ok=True)
        meta = {"requested": url, "url": page.url, "status": page.status, "headers": dict(page.headers), "fetched_at": page.fetched_at}
        _write_atomically(files[1], page.body)
        _write_atomically(files[0], json.dumps(meta).encode("utf-8"))


class SafeHTTPSConnection(http.client.HTTPSConnection):
    """An HTTPS connection that resolves the host itself, refuses any non-public answer, and connects to exactly the
    address it checked (so the DNS answer cannot change between the check and the connection). TLS still verifies the
    certificate against the host name."""

    def __init__(self, host: str, port: int = 443, *, timeout: float = 30.0, resolver: Callable[..., Any] | None = None):
        super().__init__(host, port, timeout=timeout, context=ssl.create_default_context())
        self._resolver = resolver
        self._create_connection = self._connect_to_checked_address

    def _connect_to_checked_address(self, address, timeout=None, source_address=None):
        host, port = address
        resolver = self._resolver or socket.getaddrinfo
        answers = resolver(host, port, type=socket.SOCK_STREAM)
        addresses = [answer[4][0] for answer in answers]
        check_addresses(host, addresses)
        last_error: OSError | None = None
        for checked in addresses:
            try:
                return socket.create_connection((checked, port), timeout, source_address)
            except OSError as error:
                last_error = error
        raise last_error or OSError(f"could not connect to {host}")


class HttpClientTransport:
    """The real transport: one GET over ``SafeHTTPSConnection``, no proxy, no cookies, no automatic redirects."""

    def __init__(self, *, resolver: Callable[..., Any] | None = None):
        self._resolver = resolver

    def __call__(self, url: str, headers: Mapping[str, str], timeout: float, max_bytes: int) -> RawResponse:
        parts = urlsplit(check_url(url))
        path = (parts.path or "/") + (f"?{parts.query}" if parts.query else "")
        connection = SafeHTTPSConnection(parts.hostname or "", parts.port or 443, timeout=timeout, resolver=self._resolver)
        try:
            connection.request("GET", path, headers=dict(headers))
            response = connection.getresponse()
            length = response.getheader("Content-Length")
            if length and length.strip().isdigit() and int(length) > max_bytes:
                raise ResponseTooLarge(f"the answer from {url} announces {length} bytes, over {max_bytes}")
            body = read_capped(response, max_bytes)
            received: dict[str, str] = {}
            for name, value in response.getheaders():
                key = name.lower()
                received[key] = f"{received[key]}, {value}" if key in received else value
            return RawResponse(response.status, received, body)
        except (OSError, http.client.HTTPException) as error:
            raise FetchError(f"could not fetch {url}: {type(error).__name__}") from error
        finally:
            connection.close()


def read_capped(stream: Any, max_bytes: int) -> bytes:
    """Read ``stream`` to its end, refusing to hold more than ``max_bytes``."""
    chunks: list[bytes] = []
    total = 0
    while True:
        chunk = stream.read(min(_CHUNK, max_bytes - total + 1))
        if not chunk:
            return b"".join(chunks)
        total += len(chunk)
        if total > max_bytes:
            raise ResponseTooLarge(f"the answer is over {max_bytes} bytes")
        chunks.append(chunk)


def _unpacked(body: bytes, max_bytes: int, url: str) -> bytes:
    """The text of a gzip answer. Some sites send one although the request asks for ``identity``, and ``.xml.gz`` is one.

    One answer may be several packed parts one after another, with zeros after the last one.
    """
    texts: list[bytes] = []
    room = max_bytes
    for _ in range(_MAX_PARTS):
        unpacker = zlib.decompressobj(wbits=31)
        try:
            text = unpacker.decompress(body, room + 1)
        except zlib.error as error:
            raise FetchError(f"the packed answer from {url} is damaged") from error
        if len(text) > room:
            raise ResponseTooLarge(f"the answer from {url} unpacks to over {max_bytes} bytes")
        if not unpacker.eof:
            raise FetchError(f"the packed answer from {url} is cut off")
        texts.append(text)
        room -= len(text)
        body = unpacker.unused_data.lstrip(b"\0")
        if not body:
            return b"".join(texts)
    raise FetchError(f"the packed answer from {url} has over {_MAX_PARTS} parts")


def _write_atomically(path: Path, data: bytes) -> None:
    temporary = path.with_name(path.name + ".tmp")
    temporary.write_bytes(data)
    os.replace(temporary, path)
