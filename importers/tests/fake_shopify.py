"""A-1.4 test double: a fake Shopify store that sits behind the reader's ``transport`` argument.

It answers the two kinds of request the reader makes (the token request and a GraphQL query) from the synthetic sample
in ``fixtures/sample_store.json``, pages every list the way Shopify does (``nodes`` and ``pageInfo``), and checks on its
own side what a real store would: the client credentials, the access token header, and that every document that reaches
the wire is a read. A write that reached it fails the test at once.
"""

import json
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs

from zi_importers.common.shopify_reader import HttpResponse, assert_read_only

FIXTURES = Path(__file__).parent / "fixtures"
SHOP = "sample-atelier.myshopify.com"
CLIENT_ID = "test-client-id-0001"
CLIENT_SECRET = "TEST-CLIENT-SECRET-aaaa1111"
TOKEN = "TEST-ACCESS-TOKEN-bbbb2222"
API_VERSION = "2026-10"


def load_store() -> dict[str, Any]:
    return json.loads((FIXTURES / "sample_store.json").read_text(encoding="utf-8"))


class FakeClock:
    """A clock the test moves by hand, so a 24-hour token can expire in a test that takes a millisecond."""

    def __init__(self, start: float = 1000.0) -> None:
        self.now = start

    def __call__(self) -> float:
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += seconds


@dataclass
class Sent:
    method: str
    url: str
    headers: dict[str, str]
    body: bytes

    @property
    def kind(self) -> str:
        return "token" if self.url.endswith("/admin/oauth/access_token") else "graphql"

    @property
    def payload(self) -> dict[str, Any]:
        return json.loads(self.body.decode("utf-8"))

    @property
    def query(self) -> str:
        return self.payload["query"]

    @property
    def variables(self) -> dict[str, Any]:
        return self.payload.get("variables") or {}


def graphql_ok(data: dict[str, Any]) -> HttpResponse:
    return HttpResponse(200, {"Content-Type": "application/json"}, json.dumps({"data": data}).encode())


class FakeShopify:
    def __init__(
        self,
        store: dict[str, Any] | None = None,
        *,
        page_size: int = 2,
        shop: str = SHOP,
        api_version: str = API_VERSION,
        answer_version: str | None = None,
    ) -> None:
        self.store = store if store is not None else load_store()
        self.page_size = page_size
        self.shop = shop
        self.api_version = api_version  # the version the URL must carry
        self.answer_version = answer_version or api_version  # the version the response header says was served
        self.requests: list[Sent] = []
        self._scripts: dict[str, list[HttpResponse]] = {"token": [], "graphql": []}

    def script(self, kind: str, *responses: HttpResponse) -> None:
        """Answer the next requests of this kind with these responses, in order, before the normal answers resume."""
        self._scripts[kind].extend(responses)

    def of_kind(self, kind: str) -> list[Sent]:
        return [r for r in self.requests if r.kind == kind]

    # The transport the reader is given.
    def transport(self, method: str, url: str, headers: dict[str, str], body: bytes | None) -> HttpResponse:
        sent = Sent(method, url, dict(headers), body or b"")
        self.requests.append(sent)
        assert url.startswith(f"https://{self.shop}/"), "a request left for another host"
        assert method == "POST"
        scripted = self._scripts[sent.kind]
        if scripted:
            return scripted.pop(0)
        return self._token(sent) if sent.kind == "token" else self._graphql(sent)

    def _token(self, sent: Sent) -> HttpResponse:
        assert sent.url == f"https://{self.shop}/admin/oauth/access_token"
        assert sent.headers.get("Content-Type") == "application/x-www-form-urlencoded"
        form = parse_qs(sent.body.decode("utf-8"), strict_parsing=True)
        assert set(form) == {"grant_type", "client_id", "client_secret"}
        assert form["grant_type"] == ["client_credentials"]
        if form["client_id"] != [CLIENT_ID] or form["client_secret"] != [CLIENT_SECRET]:
            body = {"error": "invalid_client", "error_description": "Client authentication failed"}
            return HttpResponse(400, {"Content-Type": "application/json"}, json.dumps(body).encode())
        token = {"access_token": TOKEN, "scope": ",".join(self.store["scopes"]), "expires_in": 86399}
        return HttpResponse(200, {"Content-Type": "application/json"}, json.dumps(token).encode())

    def _graphql(self, sent: Sent) -> HttpResponse:
        assert sent.url == f"https://{self.shop}/admin/api/{self.api_version}/graphql.json", sent.url
        headers = {k.lower(): v for k, v in sent.headers.items()}
        if headers.get("x-shopify-access-token") != TOKEN:
            return HttpResponse(401, {}, b'{"errors":"[API] Invalid API key or access token"}')
        query = sent.query
        assert_read_only(query)  # a write that reached the wire is a bug in the code under test
        found = re.search(r"\bquery\s+([A-Za-z_]\w*)", query)
        assert found, "every query the importers send is named, so the fake can answer it"
        data = self._data(found.group(1), sent.variables)
        headers_out = {"Content-Type": "application/json", "X-Shopify-API-Version": self.answer_version}
        return HttpResponse(200, headers_out, json.dumps({"data": data}).encode())

    def _page(self, items: list[Any], variables: dict[str, Any]) -> dict[str, Any]:
        after = variables.get("cursor")
        start = 0 if after is None else int(str(after)[1:])
        stop = start + self.page_size
        return {
            "nodes": items[start:stop],
            "pageInfo": {"hasNextPage": stop < len(items), "endCursor": f"c{stop}"},
        }

    def _data(self, name: str, v: dict[str, Any]) -> dict[str, Any]:
        s = self.store
        if name == "ZiCheckAccess":
            return {
                "shop": {"name": s["shop_name"]},
                "currentAppInstallation": {"accessScopes": [{"handle": h} for h in s["scopes"]]},
            }
        if name == "ZiLiveTheme":
            return {"themes": {"nodes": [s["theme"]]}}
        if name == "ZiThemeFilenames":
            nodes = [{"filename": n} for n in sorted(s["theme_files"])]
            return {"theme": {"files": self._page(nodes, v)}}
        if name == "ZiThemeFiles":
            if v.get("id") != s["theme"]["id"]:
                return {"theme": None}
            nodes = [
                {"filename": n, "body": {"__typename": "OnlineStoreThemeFileBodyText", "content": s["theme_files"][n]}}
                for n in v["names"]
                if n in s["theme_files"]
            ]
            return {"theme": {"files": self._page(nodes, v)}}
        if name == "ZiMetaobjectTypes":
            nodes = [{"type": d["type"], "name": d["name"]} for d in s["metaobject_definitions"]]
            return {"metaobjectDefinitions": self._page(nodes, v)}
        if name == "ZiMetaobjects":
            return {"metaobjects": self._page(list(s["metaobjects"].get(v["type"], [])), v)}
        if name == "ZiImages":
            return {"files": self._page(list(s["images"]), v)}
        raise AssertionError(f"the fake store has no answer for the query named {name}")
