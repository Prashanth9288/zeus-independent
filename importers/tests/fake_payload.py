"""A test double for Payload's REST API (A-1.10). It is a *transport*: the client under test builds real requests and
this answers them from memory, so the URL, the headers, the query string and the JSON body are all really exercised and no
socket is ever opened. Phase 5's importers (A-5.1 onward) use the same double.

It reproduces the behaviours that bite:

- A list request without ``limit`` returns **10** documents, as Payload does. A client that forgets to ask for more, or to
  follow ``hasNextPage``, loses watches without any error.
- The ``where`` query string is read by this file's own parser (``parse_query``), not by the client's encoder, so an
  encoding mistake in the client shows up as a wrong answer here.
- Anything without the right ``Authorization`` header gets 401.

``script`` lets a test queue an answer (a status, or a dropped connection) for the next requests before the real logic runs.
"""

from __future__ import annotations

import json
import re
from collections.abc import Callable
from dataclasses import dataclass, field
from urllib.parse import unquote, urlsplit

from zi_importers.common.payload_client import PayloadRequest, PayloadResponse

DEFAULT_LIMIT = 10  # Payload's own default page size


@dataclass
class Drop:
    """Scripted: the connection fails before any answer (the client sees an OSError)."""

    message: str = "connection reset"


@dataclass
class Reply:
    """Scripted: answer with this status, headers and body instead of the real logic."""

    status: int
    body: object = None
    headers: dict[str, str] = field(default_factory=dict)
    raw: bytes | None = None


def parse_query(query: str) -> dict:
    """``a[b][0][c]=v&limit=5`` -> ``{"a": {"b": [{"c": "v"}]}, "limit": "5"}``. Lists are made from numeric keys."""
    root: dict = {}
    for pair in filter(None, query.split("&")):
        raw_key, _, raw_value = pair.partition("=")
        key, value = unquote(raw_key), unquote(raw_value)
        parts = [p for p in re.split(r"\[|\]", key) if p != ""]
        node = root
        for part in parts[:-1]:
            node = node.setdefault(part, {})
        node[parts[-1]] = value
    return _listify(root)


def _listify(node):
    if isinstance(node, dict):
        node = {k: _listify(v) for k, v in node.items()}
        if node and all(k.isdigit() for k in node):
            return [node[k] for k in sorted(node, key=int)]
    return node


def _text(value: object) -> str:
    if value is True:
        return "true"
    if value is False:
        return "false"
    return "" if value is None else str(value)


def _get(doc: dict, path: str):
    node: object = doc
    for part in path.split("."):
        if not isinstance(node, dict) or part not in node:
            return None, False
        node = node[part]
    return node, True


def _matches(doc: dict, where: dict) -> bool:
    for key, condition in where.items():
        if key == "and":
            if not all(_matches(doc, part) for part in condition):
                return False
        elif key == "or":
            if not any(_matches(doc, part) for part in condition):
                return False
        else:
            value, present = _get(doc, key)
            for operator, wanted in condition.items():
                if operator == "equals" and not (present and _text(value) == wanted):
                    return False
                if operator == "not_equals" and present and _text(value) == wanted:
                    return False
                if operator == "in" and not (present and _text(value) in wanted.split(",")):
                    return False
                if operator == "not_in" and present and _text(value) in wanted.split(","):
                    return False
                if operator == "exists" and (present and value not in (None, "")) != (wanted == "true"):
                    return False
                if operator == "contains" and not (present and wanted.lower() in _text(value).lower()):
                    return False
                if operator not in {"equals", "not_equals", "in", "not_in", "exists", "contains"}:
                    raise AssertionError(f"the fake does not know the operator {operator!r}")
    return True


class FakePayload:
    """Use as ``PayloadClient(url, key, transport=fake)``. ``fake.requests`` lists every request it was given."""

    def __init__(self, api_key: str = "test-key", user_collection: str = "users") -> None:
        self.api_key = api_key
        self.user_collection = user_collection
        self.collections: dict[str, list[dict]] = {}
        self.requests: list[PayloadRequest] = []
        self.script: list[Drop | Reply] = []
        self._next_id: dict[str, int] = {}
        # The site's own routes ("market/queue"): the sent object in, (status, answer) out.
        self.routes: dict[str, Callable[[dict], tuple[int, object]]] = {}

    # --- seeding and reading back ---------------------------------------------------------------------------------

    def seed(self, collection: str, docs: list[dict]) -> None:
        rows = self.collections.setdefault(collection, [])
        for doc in docs:
            doc = dict(doc)
            if "id" not in doc:
                doc["id"] = self._take_id(collection)
            elif isinstance(doc["id"], int):
                self._next_id[collection] = max(self._next_id.get(collection, 1), doc["id"] + 1)
            rows.append(doc)

    def docs(self, collection: str) -> list[dict]:
        return [dict(d) for d in self.collections.get(collection, [])]

    def _take_id(self, collection: str) -> int:
        number = self._next_id.get(collection, 1)
        self._next_id[collection] = number + 1
        return number

    # --- the transport --------------------------------------------------------------------------------------------

    def __call__(self, request: PayloadRequest) -> PayloadResponse:
        self.requests.append(request)
        if self.script:
            step = self.script.pop(0)
            if isinstance(step, Drop):
                raise OSError(step.message)
            raw = step.raw if step.raw is not None else json.dumps(step.body).encode("utf-8")
            return PayloadResponse(step.status, dict(step.headers), raw)

        if request.headers.get("Authorization") != f"{self.user_collection} API-Key {self.api_key}":
            return self._json(401, {"errors": [{"message": "You are not allowed to perform this action."}]})

        split = urlsplit(request.url)
        route = self.routes.get(split.path.removeprefix("/api/"))
        if route is not None and request.method == "POST":
            return self._json(*route(json.loads(request.body or b"{}")))
        match = re.fullmatch(r"/api/([A-Za-z][A-Za-z0-9_-]*)(?:/([A-Za-z0-9_-]+))?", split.path)
        if not match:
            return self._json(404, {"errors": [{"message": "Not Found"}]})
        collection, doc_id = match.group(1), match.group(2)
        rows = self.collections.setdefault(collection, [])

        if request.method == "GET" and doc_id is None:
            return self._list(rows, parse_query(split.query))
        if request.method == "POST" and doc_id is None:
            data = json.loads(request.body or b"{}")
            doc = {**data, "id": self._take_id(collection)}
            rows.append(doc)
            return self._json(201, {"doc": doc, "message": "created"})
        if request.method == "PATCH" and doc_id is not None:
            for row in rows:
                if str(row["id"]) == doc_id:
                    row.update(json.loads(request.body or b"{}"))
                    return self._json(200, {"doc": dict(row), "message": "updated"})
            return self._json(404, {"errors": [{"message": "Not Found"}]})
        return self._json(405, {"errors": [{"message": "Method Not Allowed"}]})

    def _list(self, rows: list[dict], query: dict) -> PayloadResponse:
        found = [dict(r) for r in rows if _matches(r, query.get("where", {}))]
        sort = query.get("sort")
        if sort:
            found.sort(key=lambda d: _text(d.get(sort.lstrip("-"))), reverse=sort.startswith("-"))
        limit = int(query.get("limit", DEFAULT_LIMIT))
        page = int(query.get("page", 1))
        total_pages = max(1, -(-len(found) // limit)) if limit else 1
        start = (page - 1) * limit
        docs = found[start : start + limit]
        return self._json(
            200,
            {
                "docs": docs,
                "totalDocs": len(found),
                "limit": limit,
                "totalPages": total_pages,
                "page": page,
                "hasPrevPage": page > 1,
                "hasNextPage": page < total_pages,
                "prevPage": page - 1 if page > 1 else None,
                "nextPage": page + 1 if page < total_pages else None,
            },
        )

    @staticmethod
    def _json(status: int, body: object) -> PayloadResponse:
        return PayloadResponse(status, {"content-type": "application/json"}, json.dumps(body).encode("utf-8"))


Seed = Callable[[str, list[dict]], None]
