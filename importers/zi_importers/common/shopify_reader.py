"""Read-only access to the Shopify Admin GraphQL API.

A-1.1 builds the two guards that run before anything is sent; A-1.4 adds the reader itself to this module:

- ``shop_domain`` accepts SHOPIFY_SHOP only when it is exactly ``<name>.myshopify.com``, so a typo, a custom domain or a
  look-alike host never receives the reader's credentials.
- ``assert_read_only`` accepts a GraphQL document only when every definition in it is a query operation or a fragment.
  Phase 1 makes zero Shopify writes (decision D10): a mutation, a subscription or anything it cannot read is refused.
- ``ShopifyReader`` (A-1.4) sends only documents that passed ``assert_read_only``, only to the one shop that passed
  ``shop_domain``, with an access token it gets by the client credentials grant (valid 24 hours), keeps in memory only,
  and never logs, prints or puts in a message. Standard library only.

The read-only check follows the GraphQL lexical rules (strings, block strings, comments and the ignored characters) so
that the word ``mutation`` inside a string or a comment is harmless, and a mutation hidden behind a comment, a byte-order
mark or a first query is still found. It is deliberately strict: anything it does not understand is refused.
"""

from __future__ import annotations

import json
import logging
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Callable, Iterator, Mapping
from dataclasses import dataclass
from typing import Any

__all__ = [
    "API_VERSION",
    "BadShopDomain",
    "HttpResponse",
    "MissingCredentials",
    "ShopifyAuthError",
    "ShopifyError",
    "ShopifyReader",
    "Transport",
    "WriteBlocked",
    "assert_read_only",
    "shop_domain",
    "urllib_transport",
]

# The Admin API version the reader asks for. Shopify releases one every quarter (01, 04, 07, 10) and keeps each for about
# a year; shopify.dev showed 2026-10 as the current stable version on 15 December 2026. Change it here, in one place.
API_VERSION = "2026-10"

# A token lasts 24 hours (expires_in is 86399). It is replaced this long before it ends, so it never dies mid-request.
TOKEN_REFRESH_MARGIN_SECONDS = 300

log = logging.getLogger("zi_importers.shopify")


class WriteBlocked(Exception):
    """A GraphQL document that is not a pure read query. Nothing was sent."""


class BadShopDomain(ValueError):
    """SHOPIFY_SHOP is not exactly ``<name>.myshopify.com``. The message never repeats the refused value."""


# A Shopify shop name: lowercase letters, digits and hyphens, at most 63 characters, no hyphen at either end.
_SHOP_DOMAIN = re.compile(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.myshopify\.com")

# The only definitions a read may contain. "{" (the query shorthand) is handled separately.
_READ_DEFINITIONS = frozenset({"query", "fragment"})

# GraphQL "Ignored" tokens outside comments: white space, line terminators, commas and the byte-order mark.
_IGNORED = frozenset(" \t\r\n,﻿")
_NAME_START = frozenset("_ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz")
_NAME_CHARS = _NAME_START | frozenset("0123456789")


def shop_domain(value: object) -> str:
    """Return ``value`` if it is exactly ``<name>.myshopify.com``; raise ``BadShopDomain`` otherwise."""
    if not isinstance(value, str) or _SHOP_DOMAIN.fullmatch(value) is None:
        raise BadShopDomain(
            "SHOPIFY_SHOP must be exactly <name>.myshopify.com (lowercase letters, digits and hyphens, "
            "no scheme, path, port or spaces); the refused value is not shown"
        )
    return value


def assert_read_only(document: object) -> str:
    """Return ``document`` unchanged if it holds only query operations and fragments; raise ``WriteBlocked`` otherwise."""
    if not isinstance(document, str):
        raise WriteBlocked("the GraphQL document must be text")

    definitions = 0  # top-level definitions seen
    depth = 0  # brace depth of the current definition's selection set
    in_header = False  # between "query"/"fragment" and the opening brace of its selection set
    parens = 0  # open parentheses in the header (variables, directive arguments)
    header_braces = 0  # braces inside those parentheses (input-object default values)

    i, end = 0, len(document)
    while i < end:
        ch = document[i]

        if ch in _IGNORED:
            i += 1
            continue
        if ch == "#":
            while i < end and document[i] not in "\r\n":
                i += 1
            continue
        if ch == '"':
            if depth == 0 and not in_header:
                raise WriteBlocked("malformed GraphQL document: a string outside any definition")
            i = _skip_string(document, i)
            continue

        if depth == 0 and not in_header:
            # The first token of a top-level definition decides whether it is a read.
            if ch == "{":
                definitions += 1
                depth = 1
                i += 1
                continue
            if ch in _NAME_START:
                start = i
                while i < end and document[i] in _NAME_CHARS:
                    i += 1
                word = document[start:i]
                if word not in _READ_DEFINITIONS:
                    raise WriteBlocked(f"only query operations and fragments may be sent to Shopify, not '{word[:30]}'")
                definitions += 1
                in_header = True
                continue
            raise WriteBlocked("malformed GraphQL document: unexpected character outside any definition")

        if in_header:
            if ch == "(":
                parens += 1
            elif ch == ")":
                if parens == 0:
                    raise WriteBlocked("malformed GraphQL document: unbalanced parentheses")
                parens -= 1
            elif ch == "{":
                if parens:
                    header_braces += 1
                else:
                    in_header = False
                    depth = 1
            elif ch == "}":
                if not (parens and header_braces):
                    raise WriteBlocked("malformed GraphQL document: unbalanced braces")
                header_braces -= 1
            i += 1
            continue

        # Inside a selection set: only the braces matter; field names are reads whatever they are called.
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
        i += 1

    if definitions == 0:
        raise WriteBlocked("the GraphQL document holds no query")
    if depth or in_header:
        raise WriteBlocked("malformed GraphQL document: it ends inside a definition")
    return document


def _skip_string(document: str, start: int) -> int:
    """Return the index just after the string or block string that opens at ``start``."""
    end = len(document)
    if document.startswith('"""', start):
        i = start + 3
        while i < end:
            if document.startswith('\\"""', i):
                i += 4
            elif document.startswith('"""', i):
                return i + 3
            else:
                i += 1
        raise WriteBlocked("malformed GraphQL document: an unterminated block string")

    i = start + 1
    while i < end:
        ch = document[i]
        if ch == "\\":
            i += 2
        elif ch == '"':
            return i + 1
        elif ch in "\r\n":
            break  # a plain GraphQL string may not span lines
        else:
            i += 1
    raise WriteBlocked("malformed GraphQL document: an unterminated string")


# --- the reader (A-1.4) ------------------------------------------------------------------------------------------


class ShopifyError(Exception):
    """A request to Shopify failed. The message never holds a token, a client secret or a response body."""


class ShopifyAuthError(ShopifyError):
    """Shopify refused the credentials or the access token."""


class MissingCredentials(ValueError):
    """A SHOPIFY_* setting is missing or empty. The message names the settings, never a value."""


@dataclass(frozen=True)
class HttpResponse:
    status: int
    headers: Mapping[str, str]
    body: bytes


# (method, url, headers, body) -> response. Tests pass a fake; the default is ``urllib_transport``.
Transport = Callable[[str, str, Mapping[str, str], bytes | None], HttpResponse]


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """Never follow a redirect: urllib would resend the access token header to wherever it points."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def urllib_transport(method: str, url: str, headers: Mapping[str, str], body: bytes | None, *, timeout: float = 30.0) -> HttpResponse:
    """The real network call: standard library only, no redirects, an HTTP error status returned and not raised."""
    request = urllib.request.Request(url, data=body, headers=dict(headers), method=method)
    opener = urllib.request.build_opener(_NoRedirect)
    try:
        with opener.open(request, timeout=timeout) as response:
            return HttpResponse(response.status, dict(response.headers.items()), response.read())
    except urllib.error.HTTPError as error:
        return HttpResponse(error.code, dict(error.headers.items()), error.read())
    except (urllib.error.URLError, TimeoutError, OSError) as error:
        # Only the kind of failure: the reason text can hold the host name, and nothing here needs it.
        raise ShopifyError(f"network error: {type(error).__name__}") from None


_API_VERSION = re.compile(r"\d{4}-(?:01|04|07|10)")
_RETRY_AFTER = re.compile(r"\d{1,3}")
_MAX_RETRY_AFTER_SECONDS = 120
_MAX_DETAIL = 300


def _header(headers: Mapping[str, str], name: str) -> str | None:
    wanted = name.lower()
    for key, value in headers.items():
        if isinstance(key, str) and key.lower() == wanted and isinstance(value, str):
            return value
    return None


def _backoff(attempt: int) -> float:
    return float(min(2 ** (attempt - 1), 30))


def _retry_after(response: HttpResponse) -> float | None:
    value = _header(response.headers, "Retry-After")
    if value is None or _RETRY_AFTER.fullmatch(value) is None:
        return None
    seconds = int(value)
    return float(seconds) if 0 < seconds <= _MAX_RETRY_AFTER_SECONDS else None


class ShopifyReader:
    """Sends read-only GraphQL queries to one shop and returns the ``data`` of the answer.

    ``shop`` is checked by ``shop_domain`` and every query by ``assert_read_only`` before anything at all is sent, the
    token request included. ``transport``, ``sleep`` and ``clock`` are there so tests run offline and instantly.
    """

    def __init__(
        self,
        shop: str,
        client_id: str,
        client_secret: str,
        *,
        api_version: str = API_VERSION,
        transport: Transport | None = None,
        sleep: Callable[[float], object] = time.sleep,
        clock: Callable[[], float] = time.monotonic,
        max_attempts: int = 4,
    ) -> None:
        self._shop = shop_domain(shop)
        if not isinstance(client_id, str) or client_id == "" or not isinstance(client_secret, str) or client_secret == "":
            raise MissingCredentials("the Shopify client id and client secret must both be set")
        if not isinstance(api_version, str) or _API_VERSION.fullmatch(api_version) is None:
            raise ValueError("api_version must be a dated Shopify version such as 2026-10")
        if not isinstance(max_attempts, int) or max_attempts < 1:
            raise ValueError("max_attempts must be at least 1")
        self._client_id = client_id
        self._client_secret = client_secret
        self._api_version = api_version
        self._transport: Transport = transport or urllib_transport
        self._sleep = sleep
        self._clock = clock
        self._max_attempts = max_attempts
        self._token: str | None = None
        self._token_expires_at = 0.0
        # The version Shopify says it served (the X-Shopify-API-Version header of the last good answer).
        self.last_api_version: str | None = None

    @classmethod
    def from_env(cls, environ: Mapping[str, str], **options: Any) -> ShopifyReader:
        """Build a reader from SHOPIFY_SHOP, SHOPIFY_CLIENT_ID and SHOPIFY_CLIENT_SECRET (names only are ever shown)."""
        names = ("SHOPIFY_SHOP", "SHOPIFY_CLIENT_ID", "SHOPIFY_CLIENT_SECRET")
        missing = [name for name in names if not isinstance(environ.get(name), str) or environ[name] == ""]
        if missing:
            raise MissingCredentials(f"these settings are missing or empty: {', '.join(missing)} (see .env.example)")
        return cls(environ["SHOPIFY_SHOP"], environ["SHOPIFY_CLIENT_ID"], environ["SHOPIFY_CLIENT_SECRET"], **options)

    @property
    def shop(self) -> str:
        return self._shop

    @property
    def api_version(self) -> str:
        return self._api_version

    def __repr__(self) -> str:
        return f"ShopifyReader(shop={self._shop!r}, api_version={self._api_version!r})"

    __str__ = __repr__

    # -- one query ------------------------------------------------------------------------------------------------

    def graphql(self, query: str, variables: Mapping[str, Any] | None = None) -> dict[str, Any]:
        """Run one read-only query and return the answer's ``data``. Raises ``WriteBlocked`` before sending anything."""
        assert_read_only(query)
        payload = json.dumps({"query": query, "variables": dict(variables or {})}).encode("utf-8")
        url = self._url(f"/admin/api/{self._api_version}/graphql.json")
        attempt = 0
        refreshed = False
        while True:
            attempt += 1
            token = self._access_token()
            log.debug("sending a read query (%d bytes), attempt %d of %d", len(payload), attempt, self._max_attempts)
            response = self._send(
                "POST",
                url,
                {"Content-Type": "application/json", "Accept": "application/json", "X-Shopify-Access-Token": token},
                payload,
            )
            if response.status == 401 and not refreshed:
                # The token may have been revoked or may have expired early: ask for a new one, once.
                refreshed = True
                attempt -= 1
                self._token = None
                log.info("the access token was rejected; asking for a new one")
                continue
            if response.status == 401:
                raise ShopifyAuthError(self._failure("the query", response))

            retry_reason = self._retry_reason(response)
            if retry_reason is None:
                if response.status != 200:
                    raise ShopifyError(self._failure("the query", response))
                return self._data(response)
            if attempt >= self._max_attempts:
                raise ShopifyError(self._failure("the query", response, reason=retry_reason, attempts=attempt))
            delay = _retry_after(response) or _backoff(attempt)
            log.warning("%s; trying again in %g seconds (attempt %d of %d)", retry_reason, delay, attempt, self._max_attempts)
            self._sleep(delay)

    def paginate(
        self,
        query: str,
        connection: tuple[str, ...],
        variables: Mapping[str, Any] | None = None,
        *,
        max_pages: int = 1000,
    ) -> Iterator[Any]:
        """Yield every node of a paged list. The query declares ``$cursor: String`` and uses ``after: $cursor``;
        ``connection`` is the path to the list in ``data``, and the list holds ``nodes`` and ``pageInfo``."""
        cursor: str | None = None
        where = ".".join(connection)
        for _ in range(max_pages):
            data: Any = self.graphql(query, {**dict(variables or {}), "cursor": cursor})
            node = data
            for key in connection:
                node = node.get(key) if isinstance(node, dict) else None
            if not isinstance(node, dict):
                raise ShopifyError(f"the answer holds no list at {where}")
            nodes, info = node.get("nodes"), node.get("pageInfo")
            if not isinstance(nodes, list) or not isinstance(info, dict):
                raise ShopifyError(f"the list at {where} has no nodes or no pageInfo")
            yield from nodes
            if info.get("hasNextPage") is not True:
                return
            cursor = info.get("endCursor")
            if not isinstance(cursor, str) or cursor == "":
                raise ShopifyError(f"the list at {where} has a next page but gives no cursor")
        raise ShopifyError(f"the list at {where} has more than {max_pages} pages; stopped")

    # -- the token ------------------------------------------------------------------------------------------------

    def _access_token(self) -> str:
        """The token in memory while it is good; otherwise a new one by the client credentials grant."""
        if self._token is not None and self._clock() < self._token_expires_at:
            return self._token
        form = urllib.parse.urlencode(
            {"grant_type": "client_credentials", "client_id": self._client_id, "client_secret": self._client_secret}
        ).encode("ascii")
        response = self._send(
            "POST",
            self._url("/admin/oauth/access_token"),
            {"Content-Type": "application/x-www-form-urlencoded", "Accept": "application/json"},
            form,
        )
        if response.status != 200:
            raise ShopifyAuthError(self._failure("the token request", response))
        answer = self._json(response, ShopifyAuthError, "the token answer")
        token, expires_in = answer.get("access_token"), answer.get("expires_in")
        if (
            not isinstance(token, str)
            or token == ""
            or isinstance(expires_in, bool)
            or not isinstance(expires_in, int)
            or expires_in <= 0
        ):
            raise ShopifyAuthError("the token answer was not usable (no access_token, or no positive expires_in)")
        self._token = token
        self._token_expires_at = self._clock() + max(expires_in - TOKEN_REFRESH_MARGIN_SECONDS, 0)
        log.info("an access token was obtained; it is valid for %d seconds", expires_in)
        return token

    # -- helpers --------------------------------------------------------------------------------------------------

    def _url(self, path: str) -> str:
        return f"https://{self._shop}{path}"

    def _send(self, method: str, url: str, headers: Mapping[str, str], body: bytes | None) -> HttpResponse:
        if not url.startswith(f"https://{self._shop}/"):
            raise ShopifyError("a request for another host was refused")
        response = self._transport(method, url, headers, body)
        if not isinstance(response, HttpResponse):
            raise ShopifyError("the transport did not return a response")
        return response

    def _retry_reason(self, response: HttpResponse) -> str | None:
        """Why this answer is worth trying again, or None: throttled, too many requests, or a Shopify server error."""
        if response.status == 429:
            return "Shopify is limiting the request rate"
        if 500 <= response.status <= 599:
            return f"Shopify had a server error (HTTP {response.status})"
        if response.status == 200 and self._is_throttled(response):
            return "Shopify kept throttling the query"
        return None

    def _is_throttled(self, response: HttpResponse) -> bool:
        try:
            body = json.loads(response.body.decode("utf-8"))
        except (UnicodeDecodeError, ValueError):
            return False
        errors = body.get("errors") if isinstance(body, dict) else None
        if not isinstance(errors, list) or not errors:
            return False
        return all(
            isinstance(e, dict) and isinstance(e.get("extensions"), dict) and e["extensions"].get("code") == "THROTTLED"
            for e in errors
        )

    def _data(self, response: HttpResponse) -> dict[str, Any]:
        answer = self._json(response, ShopifyError, "the answer")
        if answer.get("errors"):
            raise ShopifyError("the query failed: " + (self._detail(answer) or "Shopify gave no reason"))
        data = answer.get("data")
        if not isinstance(data, dict):
            raise ShopifyError("the answer held no data")
        version = _header(response.headers, "X-Shopify-API-Version")
        if version:
            self.last_api_version = version
        return data

    def _json(self, response: HttpResponse, error: type[ShopifyError], what: str) -> dict[str, Any]:
        try:
            answer = json.loads(response.body.decode("utf-8"))
        except (UnicodeDecodeError, ValueError):
            raise error(f"{what} was not JSON") from None
        if not isinstance(answer, dict):
            raise error(f"{what} was not a JSON object")
        return answer

    def _failure(self, what: str, response: HttpResponse, *, reason: str | None = None, attempts: int | None = None) -> str:
        if reason is not None:
            text = f"{what} failed after {attempts} attempts: {reason}"
        elif 300 <= response.status < 400:
            text = f"{what} failed: Shopify answered with a redirect (HTTP {response.status}), which is never followed"
        else:
            text = f"{what} failed: HTTP {response.status}"
        try:
            answer = json.loads(response.body.decode("utf-8"))
        except (UnicodeDecodeError, ValueError):
            return text
        detail = self._detail(answer) if isinstance(answer, dict) else ""
        return f"{text} ({detail})" if detail else text

    def _detail(self, answer: Mapping[str, Any]) -> str:
        """Shopify's own words for what went wrong (an OAuth error, or GraphQL errors), cleaned and shortened."""
        parts: list[str] = []
        error, description = answer.get("error"), answer.get("error_description")
        if isinstance(error, str):
            parts.append(error)
        if isinstance(description, str):
            parts.append(description)
        errors = answer.get("errors")
        if isinstance(errors, str):
            parts.append(errors)
        elif isinstance(errors, list):
            parts.extend(e["message"] for e in errors if isinstance(e, dict) and isinstance(e.get("message"), str))
        return self._scrub(": ".join(parts) if (error and description) else "; ".join(parts))

    def _scrub(self, text: str) -> str:
        """Remove any secret before the text can reach a message, then cut it short (in that order, so a secret cut in
        half by the limit cannot leave its first half behind)."""
        for secret in (self._token, self._client_secret, self._client_id):
            if secret:
                text = text.replace(secret, "[redacted]")
        text = re.sub(r"[\x00-\x1f\x7f]+", " ", text).strip()
        return text[:_MAX_DETAIL]
