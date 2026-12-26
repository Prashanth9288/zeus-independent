"""The importers' way into Payload (A-1.10): read and write records through the running app, as the system user.

Everything the loader and the Phase 5 importers (A-5.1 onward) do to the catalogue goes through this one class, so its
rules are written down once:

- **``find`` returns every match.** Payload answers a list request with 10 documents unless told otherwise, and a client
  that takes the first answer as the whole answer silently loses watches. ``find`` asks for pages of 100 and follows
  ``hasNextPage`` to the end, and it raises an error, rather than return a short list, when what it collected does not add
  up to the total Payload reported.
- **The system user signs in by API key** (``PAYLOAD_SYSTEM_API_KEY``, the importer's "system" account), sent as
  ``Authorization: <user collection> API-Key <key>``. The key is never printed, never in an error message, and never sent
  over plain ``http`` to another computer: the address must be ``https``, or a local one.
- **Redirects are never followed**, so the key cannot be passed on to another address.
- **Retries only where repeating is harmless.** A read or an update (a PATCH that sets the same values) is retried after a
  busy answer (429, 502, 503, 504) or a dropped connection, waiting 0.5, 1, 2 seconds (or what ``Retry-After`` says, at most
  60). A *create* is repeated only after 429, which means it was not started: after any other failure the first try may
  have been saved, and a second one could make a duplicate, so the error says it cannot tell and the next run of the loader
  (which looks records up by ``sourceHandle`` first) sorts it out.
- **Nothing is deleted.** The class has no delete.

The loader's planning functions (content_hash, update_data, build_writes, build_plan) and apply/read-back join this module's
sibling ``migrate/load.py`` once the normalised record shape (plan v2 Task 12) and the watch table (B-1.3) are fixed.
"""

from __future__ import annotations

import json
import re
import time
import urllib.error
import urllib.request
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from typing import Any
from urllib.parse import quote, urlsplit

__all__ = [
    "MissingCredentials",
    "NoRedirect",
    "PayloadAuthError",
    "PayloadClient",
    "PayloadError",
    "PayloadRequest",
    "PayloadResponse",
    "urllib_transport",
]

API_KEY_VARIABLE = "PAYLOAD_SYSTEM_API_KEY"
SERVER_URL_VARIABLE = "ZI_SERVER_URL"
LOCAL_ADMIN = "http://localhost:3000"

DEFAULT_PAGE_SIZE = 100
MAX_PAGE_SIZE = 1000
DEFAULT_MAX_PAGES = 1000
DEFAULT_MAX_ATTEMPTS = 4
MAX_ATTEMPTS = 10
DEFAULT_TIMEOUT = 30.0
DEFAULT_MAX_BODY = 32 * 1024 * 1024
BASE_DELAY = 0.5
MAX_DELAY = 8.0
MAX_RETRY_AFTER = 60.0
MAX_MESSAGE = 300

_RETRY_STATUSES = frozenset({429, 502, 503, 504})
_LOCAL_HOSTS = frozenset({"localhost", "127.0.0.1", "[::1]"})
_SLUG = re.compile(r"[A-Za-z][A-Za-z0-9_-]{0,63}")
_ID = re.compile(r"[A-Za-z0-9_-]{1,64}")
_FIELD = re.compile(r"[A-Za-z_][A-Za-z0-9_.-]{0,63}")
_SORT = re.compile(r"-?[A-Za-z_][A-Za-z0-9_.-]{0,63}")
_KEY = re.compile(r"[\x21-\x7e]{1,512}")  # visible ASCII, no space: nothing that could end a header line
_RETRY_AFTER = re.compile(r"[0-9]{1,6}")


class PayloadError(Exception):
    """Something went wrong talking to Payload. ``status`` is the HTTP status if there was one; ``errors`` holds the
    messages Payload gave (short, plain text, with the key removed)."""

    def __init__(self, message: str, status: int | None = None, errors: list[str] | None = None) -> None:
        super().__init__(message)
        self.status = status
        self.errors = errors or []


class PayloadAuthError(PayloadError):
    """The key was refused (401 or 403). Not retried."""


class MissingCredentials(PayloadError):
    """A variable the importer needs is not set. The message names the variable and never a value."""


@dataclass(frozen=True)
class PayloadRequest:
    method: str
    url: str
    headers: Mapping[str, str]
    body: bytes | None
    timeout: float


@dataclass(frozen=True)
class PayloadResponse:
    status: int
    headers: Mapping[str, str]  # names in lower case
    body: bytes


Transport = Callable[[PayloadRequest], PayloadResponse]


class NoRedirect(urllib.request.HTTPRedirectHandler):
    """Refuses to follow a redirect: the answer is handed back as it is, and the client turns it into an error."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):  # noqa: ANN001 - urllib's signature
        return None


_OPENER = urllib.request.build_opener(NoRedirect)


def urllib_transport(request: PayloadRequest, *, opener: Any = None, max_body: int = DEFAULT_MAX_BODY) -> PayloadResponse:
    """The real transport. A refusal from the server (4xx, 5xx, an unfollowed 3xx) comes back as a response; a network
    failure or a timeout raises ``OSError``."""
    sent = urllib.request.Request(request.url, data=request.body, headers=dict(request.headers), method=request.method)
    try:
        with (opener or _OPENER).open(sent, timeout=request.timeout) as reply:
            return _read(reply.status, reply.headers, reply, max_body)
    except urllib.error.HTTPError as error:
        with error:
            return _read(error.code, error.headers, error, max_body)


def _read(status: int, headers: Any, stream: Any, max_body: int) -> PayloadResponse:
    body = stream.read(max_body + 1)
    if len(body) > max_body:
        raise OSError("the reply is too large")
    return PayloadResponse(status, {key.lower(): value for key, value in headers.items()}, body)


def _check_base_url(value: object) -> str:
    # The refused value is never repeated: an address can carry a password (https://user:pw@host).
    bad = PayloadError(
        "The Payload address must be https://<host> (or http:// for this computer only: localhost, 127.0.0.1 or [::1]), "
        "with no login, path, query or fragment; the refused value is not shown"
    )
    if not isinstance(value, str) or value == "":
        raise bad
    try:
        parts = urlsplit(value)
        scheme, host = parts.scheme.lower(), (parts.hostname or "").lower()
        port = parts.port
    except ValueError:
        raise bad from None
    if parts.username is not None or parts.password is not None or parts.query or parts.fragment or parts.path not in ("", "/"):
        raise bad
    if not host or any(ch.isspace() for ch in value):
        raise bad
    shown_host = f"[{host}]" if ":" in host else host
    local = shown_host in _LOCAL_HOSTS
    if scheme != "https" and not (scheme == "http" and local):
        raise bad
    return f"{scheme}://{shown_host}" + (f":{port}" if port is not None else "")


def _check_slug(value: object, what: str) -> str:
    if not isinstance(value, str) or _SLUG.fullmatch(value) is None:
        raise PayloadError(f"{what} must be a plain name (letters, digits, - and _), and the refused value is not shown")
    return value


def _check_id(value: object) -> str:
    if isinstance(value, bool) or not isinstance(value, (int, str)):
        raise PayloadError("a record id must be a whole number from 1 up or plain text")
    if isinstance(value, int):
        if value < 1:
            raise PayloadError("a record id must be a whole number from 1 up or plain text")
        return str(value)
    if _ID.fullmatch(value) is None:
        raise PayloadError("a record id must be a whole number from 1 up or plain text")
    return value


def _scalar(value: object) -> str:
    if value is True:
        return "true"
    if value is False:
        return "false"
    if value is None or isinstance(value, (list, dict, bytes, set, tuple)):
        raise PayloadError("a where clause may hold only text, numbers and true or false")
    return str(value)


def _flatten(prefix: str, node: object, out: list[tuple[str, str]]) -> None:
    """``{"and": [{"a": {"equals": 1}}]}`` -> ``where[and][0][a][equals]=1``. Lists of plain values (the ``in`` operator)
    become one comma-separated value."""
    if isinstance(node, Mapping):
        for key, value in node.items():
            if not isinstance(key, str) or _FIELD.fullmatch(key) is None:
                raise PayloadError("a where clause may only name fields made of letters, digits, _, - and .")
            _flatten(f"{prefix}[{key}]", value, out)
    elif isinstance(node, list):
        if node and all(isinstance(item, Mapping) for item in node):
            for index, item in enumerate(node):
                _flatten(f"{prefix}[{index}]", item, out)
        else:
            out.append((prefix, ",".join(_scalar(item) for item in node)))
    else:
        out.append((prefix, _scalar(node)))


def _query(pairs: list[tuple[str, str]]) -> str:
    # The structural brackets stay as they are; every other special character, in a name or a value, is escaped.
    return "&".join(f"{quote(name, safe='[]')}={quote(value, safe=',')}" for name, value in pairs)


def _retry_delay(attempt: int, headers: Mapping[str, str]) -> float:
    given = headers.get("retry-after", "")
    if _RETRY_AFTER.fullmatch(given):
        return min(float(given), MAX_RETRY_AFTER)
    return min(BASE_DELAY * 2 ** (attempt - 1), MAX_DELAY)


class PayloadClient:
    """Read and write Payload records as the importer's system user. See the module text for the rules."""

    def __init__(
        self,
        base_url: str,
        api_key: str,
        *,
        user_collection: str = "users",
        transport: Transport | None = None,
        sleep: Callable[[float], None] = time.sleep,
        max_attempts: int = DEFAULT_MAX_ATTEMPTS,
        page_size: int = DEFAULT_PAGE_SIZE,
        max_pages: int = DEFAULT_MAX_PAGES,
        timeout: float = DEFAULT_TIMEOUT,
        max_body: int = DEFAULT_MAX_BODY,
    ) -> None:
        self.base_url = _check_base_url(base_url)
        if not isinstance(api_key, str) or _KEY.fullmatch(api_key) is None:
            raise PayloadError("The Payload API key is missing or is not plain visible text; the value is not shown")
        self._key = api_key
        self._user_collection = _check_slug(user_collection, "the user collection")
        if not 1 <= max_attempts <= MAX_ATTEMPTS:
            raise PayloadError(f"max_attempts must be from 1 to {MAX_ATTEMPTS}")
        if not 1 <= page_size <= MAX_PAGE_SIZE:
            raise PayloadError(f"page_size must be from 1 to {MAX_PAGE_SIZE}")
        if max_pages < 1:
            raise PayloadError("max_pages must be at least 1")
        if not timeout > 0:
            raise PayloadError("timeout must be more than 0 seconds")
        self._transport = transport or (lambda request: urllib_transport(request, max_body=max_body))
        self._sleep = sleep
        self._max_attempts = max_attempts
        self._page_size = page_size
        self._max_pages = max_pages
        self._timeout = timeout
        self._max_body = max_body

    @classmethod
    def from_env(cls, env: Mapping[str, str] | None = None, **options: Any) -> PayloadClient:
        """The key from PAYLOAD_SYSTEM_API_KEY and the address from ZI_SERVER_URL (the local admin if that is empty)."""
        import os

        env = os.environ if env is None else env
        key = (env.get(API_KEY_VARIABLE) or "").strip()
        if not key:
            raise MissingCredentials(f"{API_KEY_VARIABLE} is not set. Set it in the environment, or put it in your .env and "
                                     "run with: uv run --directory importers --env-file ../.env ... (never printed)")
        return cls((env.get(SERVER_URL_VARIABLE) or "").strip() or LOCAL_ADMIN, key, **options)

    @property
    def is_local(self) -> bool:
        """True when the site runs on this computer."""
        return re.sub(r":[0-9]+$", "", self.base_url.split("://", 1)[1]) in _LOCAL_HOSTS

    def __repr__(self) -> str:
        return f"PayloadClient(base_url={self.base_url!r}, api_key=<hidden>)"

    # --- the three things the importers do ---------------------------------------------------------------------------

    def find(
        self,
        collection: str,
        where: Mapping[str, Any] | None = None,
        *,
        sort: str | None = None,
        depth: int = 0,
    ) -> list[dict]:
        """Every record of ``collection`` that matches ``where`` (all of them when it is empty), in the order asked for."""
        name = _check_slug(collection, "the collection")
        pairs: list[tuple[str, str]] = []
        if where:
            _flatten("where", where, pairs)
        if sort is not None:
            if not isinstance(sort, str) or _SORT.fullmatch(sort) is None:
                raise PayloadError("sort must name one field, with a leading - for descending")
            pairs.append(("sort", sort))
        pairs.append(("depth", str(int(depth))))

        found: list[dict] = []
        total: int | None = None
        for number in range(1, self._max_pages + 1):
            query = _query([*pairs, ("limit", str(self._page_size)), ("page", str(number))])
            reply = self._json(self._send("GET", f"/api/{name}?{query}", None, retry=True), "a listing")
            docs, more = reply.get("docs"), reply.get("hasNextPage")
            if not isinstance(docs, list) or not all(isinstance(doc, dict) for doc in docs) or not isinstance(more, bool):
                raise PayloadError("Payload's reply is not a listing of records")
            found.extend(docs)
            if isinstance(reply.get("totalDocs"), int) and not isinstance(reply.get("totalDocs"), bool):
                total = reply["totalDocs"]
            if not more:
                if total is not None and total != len(found):
                    raise PayloadError(f"The read is incomplete: {len(found)} records collected, Payload reported {total}")
                return found
            if not docs:
                raise PayloadError("Payload says there is a next page but the page is empty")
        raise PayloadError(f"The listing runs over {self._max_pages} pages; it was stopped")

    def create(self, collection: str, data: Mapping[str, Any]) -> dict:
        """Make one record. Not repeated after a failure that may have saved it (see the module text)."""
        name = _check_slug(collection, "the collection")
        reply = self._json(self._send("POST", f"/api/{name}", self._encode(data), retry=False), "a created record")
        return self._doc(reply)

    def update(self, collection: str, doc_id: int | str, data: Mapping[str, Any]) -> dict:
        """Set the given fields of one record and leave the others as they are."""
        name = _check_slug(collection, "the collection")
        record = _check_id(doc_id)
        reply = self._json(self._send("PATCH", f"/api/{name}/{record}", self._encode(data), retry=True), "an updated record")
        return self._doc(reply)

    def call(self, action: str, data: Mapping[str, Any]) -> dict:
        """POST to one of the site's own routes, such as ``market/queue``. Only for a route where the same request twice
        does no harm: like a read, it is sent again after a busy answer or a lost connection."""
        path = "/".join(_check_slug(part, "the action") for part in (action.split("/") if isinstance(action, str) else [action]))
        return self._json(self._send("POST", f"/api/{path}", self._encode(data), retry=True), "an answer")

    # --- the one request ---------------------------------------------------------------------------------------------

    @staticmethod
    def _encode(data: object) -> bytes:
        if not isinstance(data, Mapping):
            raise PayloadError("the data to save must be an object")
        try:
            return json.dumps(dict(data), ensure_ascii=False, allow_nan=False).encode("utf-8")
        except (TypeError, ValueError):
            raise PayloadError("the data to save holds a value that is not valid JSON") from None

    def _scrub(self, text: str) -> str:
        return text.replace(self._key, "***")

    def _messages(self, response: PayloadResponse) -> list[str]:
        """The messages Payload gave for a refusal: short, plain text, with the key removed. Nothing else is echoed."""
        try:
            body = json.loads(response.body)
        except ValueError:
            return []
        items = body.get("errors") if isinstance(body, dict) else None
        if isinstance(body, dict) and isinstance(body.get("error"), str):  # the site's own routes
            items = [{"message": body["error"]}]
        if not isinstance(items, list):
            return []
        out: list[str] = []
        for item in items:
            message = item.get("message") if isinstance(item, dict) else None
            if isinstance(message, str) and message.strip():
                out.append(self._scrub(message.strip())[:MAX_MESSAGE])
        return out

    def _send(self, method: str, path: str, body: bytes | None, *, retry: bool) -> PayloadResponse:
        headers = {
            "Authorization": f"{self._user_collection} API-Key {self._key}",
            "Accept": "application/json",
            "User-Agent": "zi-importers",
        }
        if body is not None:
            headers["Content-Type"] = "application/json"
        request = PayloadRequest(method, self.base_url + path, headers, body, self._timeout)

        for attempt in range(1, self._max_attempts + 1):
            last = attempt == self._max_attempts
            try:
                response = self._transport(request)
            except OSError:
                # The reason can hold an address or a password, so it is not passed on.
                if not retry or last:
                    if retry:
                        raise PayloadError("Could not reach Payload (the connection failed); the reason is not shown") from None
                    raise PayloadError(
                        "The connection failed, and Payload may or may not have saved the record: cannot tell. "
                        "Run the loader again; it looks records up before it creates them"
                    ) from None
                self._sleep(_retry_delay(attempt, {}))
                continue

            status = response.status
            if 300 <= status < 400:
                raise PayloadError("Payload answered with a redirect, which is never followed", status)
            if status < 300:
                return response
            if status in (401, 403):
                raise PayloadAuthError("Payload refused the importer's API key", status, self._messages(response))
            # A busy answer is repeated for a read or an update; for a create only 429 ("not started") is.
            if (status in _RETRY_STATUSES) and (retry or status == 429) and not last:
                self._sleep(_retry_delay(attempt, response.headers))
                continue
            errors = self._messages(response)
            detail = f": {errors[0]}" if errors else ""
            raise PayloadError(f"Payload answered {status}{detail}", status, errors)
        raise PayloadError("Payload could not be reached")  # unreachable: the loop returns or raises on its last turn

    def _json(self, response: PayloadResponse, what: str) -> dict:
        if len(response.body) > self._max_body:
            raise PayloadError("Payload's reply is too large")
        try:
            body = json.loads(response.body)
        except ValueError:
            raise PayloadError(f"Payload's reply is not {what} (it is not JSON)") from None
        if not isinstance(body, dict):
            raise PayloadError(f"Payload's reply is not {what}")
        return body

    @staticmethod
    def _doc(reply: dict) -> dict:
        doc = reply.get("doc")
        if not isinstance(doc, dict):
            raise PayloadError("Payload's reply holds no record")
        return doc
