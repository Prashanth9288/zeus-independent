"""A-1.4: the Shopify Admin GraphQL reader, tested with mocked HTTP only (see conftest.py: the network is shut)."""

import json
import logging
from urllib.parse import parse_qs

import pytest

from fake_shopify import API_VERSION, CLIENT_ID, CLIENT_SECRET, SHOP, TOKEN, FakeClock, FakeShopify, graphql_ok
from zi_importers.common.shopify_reader import (
    BadShopDomain,
    HttpResponse,
    MissingCredentials,
    ShopifyAuthError,
    ShopifyError,
    ShopifyReader,
    WriteBlocked,
    _NoRedirect,
    urllib_transport,
)

QUERY = "query ZiMetaobjects($type: String!, $cursor: String) { metaobjects(type: $type, first: 2, after: $cursor) { nodes { handle } pageInfo { hasNextPage endCursor } } }"


def make(fake: FakeShopify | None = None, **options):
    fake = fake or FakeShopify()
    clock = FakeClock()
    sleeps: list[float] = []
    reader = ShopifyReader(
        SHOP, CLIENT_ID, CLIENT_SECRET, transport=fake.transport, sleep=sleeps.append, clock=clock, **options
    )
    return reader, fake, clock, sleeps


def throttled() -> HttpResponse:
    body = {"errors": [{"message": "Throttled", "extensions": {"code": "THROTTLED"}}]}
    return HttpResponse(200, {"Content-Type": "application/json"}, json.dumps(body).encode())


# --- before anything is sent -------------------------------------------------------------------------------------


def test_the_shop_name_is_checked_before_anything_is_sent():
    fake = FakeShopify()
    for bad in ("https://sample-atelier.myshopify.com", "sample-atelier.example.com", "", None, "A.myshopify.com"):
        with pytest.raises(BadShopDomain):
            ShopifyReader(bad, CLIENT_ID, CLIENT_SECRET, transport=fake.transport)
    assert fake.requests == []


def test_missing_credentials_are_refused_without_repeating_any_value():
    for client_id, secret in (("", CLIENT_SECRET), (CLIENT_ID, ""), (None, CLIENT_SECRET), (CLIENT_ID, None)):
        with pytest.raises(MissingCredentials):
            ShopifyReader(SHOP, client_id, secret)
    with pytest.raises(MissingCredentials) as caught:
        ShopifyReader.from_env({"SHOPIFY_SHOP": SHOP, "SHOPIFY_CLIENT_ID": CLIENT_ID})
    message = str(caught.value)
    assert "SHOPIFY_CLIENT_SECRET" in message
    assert CLIENT_ID not in message and SHOP not in message


def test_from_env_names_every_missing_setting_and_checks_the_shop():
    with pytest.raises(MissingCredentials) as caught:
        ShopifyReader.from_env({})
    for name in ("SHOPIFY_SHOP", "SHOPIFY_CLIENT_ID", "SHOPIFY_CLIENT_SECRET"):
        assert name in str(caught.value)
    with pytest.raises(BadShopDomain):
        ShopifyReader.from_env({"SHOPIFY_SHOP": "not-a-shop.example.com", "SHOPIFY_CLIENT_ID": "a", "SHOPIFY_CLIENT_SECRET": "b"})


def test_the_api_version_must_look_like_a_dated_version():
    for bad in ("latest", "2026", "2026-1", "26-10", "2026-10-01", "", None):
        with pytest.raises(ValueError):
            ShopifyReader(SHOP, CLIENT_ID, CLIENT_SECRET, api_version=bad)
    assert ShopifyReader(SHOP, CLIENT_ID, CLIENT_SECRET, api_version="2026-07").api_version == "2026-07"


def test_a_write_is_blocked_before_any_request_even_the_token_request():
    reader, fake, _, _ = make()
    for document in (
        'mutation { productDelete(input: {id: "gid://shopify/Product/1"}) { deletedProductId } }',
        "subscription { x }",
        "query A { shop { name } } mutation B { x }",
        "",
    ):
        with pytest.raises(WriteBlocked):
            reader.graphql(document)
    with pytest.raises(WriteBlocked):
        list(reader.paginate("mutation { x }", ("x",)))
    assert fake.requests == []


# --- what is sent ------------------------------------------------------------------------------------------------


def test_the_token_request_and_the_query_have_the_documented_shape():
    reader, fake, _, _ = make()
    data = reader.graphql(QUERY, {"type": "zi_watch", "cursor": None})
    assert len(data["metaobjects"]["nodes"]) == 2

    token_request, query_request = fake.requests
    assert token_request.method == "POST"
    assert token_request.url == f"https://{SHOP}/admin/oauth/access_token"
    assert token_request.headers["Content-Type"] == "application/x-www-form-urlencoded"
    assert parse_qs(token_request.body.decode()) == {
        "grant_type": ["client_credentials"],
        "client_id": [CLIENT_ID],
        "client_secret": [CLIENT_SECRET],
    }
    assert TOKEN not in repr(token_request)

    assert query_request.method == "POST"
    assert query_request.url == f"https://{SHOP}/admin/api/{API_VERSION}/graphql.json"
    assert query_request.headers["X-Shopify-Access-Token"] == TOKEN
    assert query_request.headers["Content-Type"] == "application/json"
    assert query_request.query == QUERY
    assert query_request.variables == {"type": "zi_watch", "cursor": None}
    # The secret travels in the token request's body only: never in a URL, a header or a query.
    assert CLIENT_SECRET not in query_request.url + repr(query_request.headers) + query_request.body.decode()
    assert CLIENT_SECRET not in token_request.url + repr(token_request.headers)


def test_the_api_version_seen_is_remembered_from_the_response():
    reader, _, _, _ = make(FakeShopify(api_version="2026-07"), api_version="2026-07")
    assert reader.last_api_version is None
    reader.graphql(QUERY, {"type": "zi_watch", "cursor": None})
    assert reader.last_api_version == "2026-07"


# --- the token ---------------------------------------------------------------------------------------------------


def test_the_token_is_reused_until_just_before_it_expires_and_then_fetched_again():
    reader, fake, clock, _ = make()
    reader.graphql(QUERY, {"type": "zi_watch", "cursor": None})
    clock.advance(86000)  # still inside the 24 hours, and outside the five-minute margin
    reader.graphql(QUERY, {"type": "zi_watch", "cursor": None})
    assert len(fake.of_kind("token")) == 1
    clock.advance(200)  # now inside the margin: fetch a new one before the old one dies mid-run
    reader.graphql(QUERY, {"type": "zi_watch", "cursor": None})
    assert len(fake.of_kind("token")) == 2


def test_a_rejected_token_is_replaced_once_and_the_query_tried_again():
    reader, fake, _, _ = make()
    fake.script("graphql", HttpResponse(401, {}, b'{"errors":"[API] Invalid API key or access token"}'))
    assert reader.graphql(QUERY, {"type": "zi_watch", "cursor": None})["metaobjects"]["nodes"]
    assert len(fake.of_kind("token")) == 2


def test_two_rejections_in_a_row_stop_with_an_auth_error():
    reader, fake, _, _ = make()
    rejection = HttpResponse(401, {}, b'{"errors":"[API] Invalid API key or access token"}')
    fake.script("graphql", rejection, rejection)
    with pytest.raises(ShopifyAuthError) as caught:
        reader.graphql(QUERY, {"type": "zi_watch", "cursor": None})
    assert "401" in str(caught.value)
    assert TOKEN not in str(caught.value) and CLIENT_SECRET not in str(caught.value)


def test_a_refused_token_request_says_why_without_the_secret():
    reader, fake, _, _ = make()
    body = {"error": "shop_not_permitted", "error_description": "Client credentials cannot be performed on this shop."}
    fake.script("token", HttpResponse(400, {}, json.dumps(body).encode()))
    with pytest.raises(ShopifyAuthError) as caught:
        reader.graphql(QUERY, {"type": "zi_watch", "cursor": None})
    assert "shop_not_permitted" in str(caught.value)
    assert "Client credentials cannot be performed on this shop." in str(caught.value)
    assert CLIENT_SECRET not in str(caught.value)
    assert len(fake.of_kind("graphql")) == 0


def test_a_wrong_secret_is_refused_by_the_store_and_reported_without_it():
    fake = FakeShopify()
    reader = ShopifyReader(SHOP, CLIENT_ID, "WRONG-SECRET-xyz", transport=fake.transport, sleep=lambda _s: None)
    with pytest.raises(ShopifyAuthError) as caught:
        reader.graphql(QUERY, {"type": "zi_watch", "cursor": None})
    assert "invalid_client" in str(caught.value)
    assert "WRONG-SECRET-xyz" not in str(caught.value)


@pytest.mark.parametrize(
    "body",
    [b"", b"<html>nope</html>", b"[]", b'{"scope":"read_themes","expires_in":86399}', b'{"access_token":"","expires_in":86399}',
     b'{"access_token":"x","expires_in":"soon"}', b'{"access_token":"x","expires_in":0}'],
)
def test_a_token_answer_that_is_not_usable_is_an_auth_error(body):
    reader, fake, _, _ = make()
    fake.script("token", HttpResponse(200, {}, body))
    with pytest.raises(ShopifyAuthError):
        reader.graphql(QUERY, {"type": "zi_watch", "cursor": None})


# --- throttling, retries and errors ------------------------------------------------------------------------------


def test_a_throttled_answer_waits_and_tries_again():
    reader, fake, _, sleeps = make()
    fake.script("graphql", throttled(), throttled())
    assert reader.graphql(QUERY, {"type": "zi_watch", "cursor": None})["metaobjects"]["nodes"]
    assert sleeps == [1, 2]
    assert len(fake.of_kind("graphql")) == 3


def test_a_429_waits_as_long_as_retry_after_says():
    reader, fake, _, sleeps = make()
    fake.script("graphql", HttpResponse(429, {"Retry-After": "7"}, b""))
    reader.graphql(QUERY, {"type": "zi_watch", "cursor": None})
    assert sleeps == [7.0]


def test_a_retry_after_that_is_not_a_small_number_is_ignored():
    reader, fake, _, sleeps = make()
    fake.script("graphql", HttpResponse(429, {"Retry-After": "Wed, 21 Oct 2026 07:28:00 GMT"}, b""))
    fake.script("graphql", HttpResponse(429, {"Retry-After": "999999"}, b""))
    reader.graphql(QUERY, {"type": "zi_watch", "cursor": None})
    assert sleeps == [1, 2]


def test_server_errors_are_retried_and_then_given_up_on():
    reader, fake, _, sleeps = make(max_attempts=3)
    fake.script("graphql", *[HttpResponse(503, {}, b"unavailable")] * 3)
    with pytest.raises(ShopifyError) as caught:
        reader.graphql(QUERY, {"type": "zi_watch", "cursor": None})
    assert "503" in str(caught.value)
    assert len(fake.of_kind("graphql")) == 3
    assert sleeps == [1, 2]


def test_persistent_throttling_is_given_up_on_too():
    reader, fake, _, _ = make(max_attempts=2)
    fake.script("graphql", throttled(), throttled())
    with pytest.raises(ShopifyError) as caught:
        reader.graphql(QUERY, {"type": "zi_watch", "cursor": None})
    assert "throttl" in str(caught.value).lower()


def test_other_http_statuses_stop_at_once():
    reader, fake, _, sleeps = make()
    fake.script("graphql", HttpResponse(404, {}, b"not found"))
    with pytest.raises(ShopifyError) as caught:
        reader.graphql(QUERY, {"type": "zi_watch", "cursor": None})
    assert "404" in str(caught.value)
    assert sleeps == [] and len(fake.of_kind("graphql")) == 1


def test_a_redirect_is_never_followed_because_it_would_carry_the_token_elsewhere():
    assert _NoRedirect().redirect_request(None, None, 302, "Found", {}, "https://elsewhere.example/") is None
    reader, fake, _, _ = make()
    fake.script("graphql", HttpResponse(302, {"Location": "https://elsewhere.example/"}, b""))
    with pytest.raises(ShopifyError) as caught:
        reader.graphql(QUERY, {"type": "zi_watch", "cursor": None})
    assert "302" in str(caught.value)
    assert len(fake.of_kind("graphql")) == 1


def test_graphql_errors_are_reported_with_shopifys_words_but_never_with_a_secret():
    reader, fake, _, _ = make()
    message = f"Field 'nope' doesn't exist on type 'Shop' (debug: {TOKEN} {CLIENT_SECRET})"
    body = {"errors": [{"message": message}]}
    fake.script("graphql", HttpResponse(200, {}, json.dumps(body).encode()))
    with pytest.raises(ShopifyError) as caught:
        reader.graphql(QUERY, {"type": "zi_watch", "cursor": None})
    assert "Field 'nope' doesn't exist on type 'Shop'" in str(caught.value)
    assert TOKEN not in str(caught.value) and CLIENT_SECRET not in str(caught.value)


@pytest.mark.parametrize("body", [b"", b"<html>maintenance</html>", b"[1, 2]", b'{"nothing": true}', b'{"data": null}'])
def test_an_answer_that_is_not_a_graphql_answer_is_an_error(body):
    reader, fake, _, _ = make()
    fake.script("graphql", HttpResponse(200, {}, body))
    with pytest.raises(ShopifyError):
        reader.graphql(QUERY, {"type": "zi_watch", "cursor": None})


def test_the_network_going_wrong_is_reported_as_a_shopify_error_naming_only_the_kind_of_failure():
    # conftest.py shuts the network, so the real transport fails here exactly as it would with no connection.
    with pytest.raises(ShopifyError) as caught:
        urllib_transport("POST", f"https://{SHOP}/admin/oauth/access_token", {"Content-Type": "x"}, b"a=b")
    assert "network error" in str(caught.value)
    assert SHOP not in str(caught.value)


# --- paging ------------------------------------------------------------------------------------------------------


def test_paginate_walks_every_page_and_stops_when_there_is_no_next_page():
    reader, fake, _, _ = make(FakeShopify(page_size=2))
    handles = [n["handle"] for n in reader.paginate(QUERY, ("metaobjects",), {"type": "zi_brand"})]
    assert handles == ["sample-atelier", "sample-forge", "sample-works"]
    assert [r.variables["cursor"] for r in fake.of_kind("graphql")] == [None, "c2"]
    assert all(r.variables["type"] == "zi_brand" for r in fake.of_kind("graphql"))


def test_paginate_gives_the_same_answer_whatever_the_page_size():
    for size in (1, 2, 3, 100):
        reader, _, _, _ = make(FakeShopify(page_size=size))
        assert len(list(reader.paginate(QUERY, ("metaobjects",), {"type": "zi_watch"}))) == 3


def test_an_empty_list_is_an_empty_result_not_an_error():
    reader, _, _, _ = make()
    assert list(reader.paginate(QUERY, ("metaobjects",), {"type": "zi_nothing"})) == []


@pytest.mark.parametrize(
    "data",
    [
        {"metaobjects": None},
        {"metaobjects": {"nodes": "x", "pageInfo": {"hasNextPage": False, "endCursor": None}}},
        {"metaobjects": {"nodes": [], "pageInfo": None}},
        {"metaobjects": {"nodes": []}},
        {"other": {}},
    ],
)
def test_a_connection_that_is_not_shaped_like_one_is_an_error(data):
    reader, fake, _, _ = make()
    fake.script("graphql", graphql_ok(data))
    with pytest.raises(ShopifyError):
        list(reader.paginate(QUERY, ("metaobjects",), {"type": "zi_watch"}))


def test_a_next_page_with_no_cursor_is_an_error_not_an_endless_loop():
    reader, fake, _, _ = make()
    page = {"metaobjects": {"nodes": [{"handle": "a"}], "pageInfo": {"hasNextPage": True, "endCursor": None}}}
    fake.script("graphql", graphql_ok(page))
    with pytest.raises(ShopifyError):
        list(reader.paginate(QUERY, ("metaobjects",), {"type": "zi_watch"}))


def test_a_list_that_never_ends_is_stopped():
    reader, fake, _, _ = make()
    page = {"metaobjects": {"nodes": [{"handle": "a"}], "pageInfo": {"hasNextPage": True, "endCursor": "c1"}}}
    fake.script("graphql", *[graphql_ok(page)] * 5)
    with pytest.raises(ShopifyError):
        list(reader.paginate(QUERY, ("metaobjects",), {"type": "zi_watch"}, max_pages=3))


# --- secrets -----------------------------------------------------------------------------------------------------


def test_no_secret_reaches_a_log_line_a_message_a_repr_or_the_screen(caplog, capsys):
    caplog.set_level(logging.DEBUG)
    reader, fake, _, _ = make()
    seen: list[str] = [repr(reader), str(reader)]

    reader.graphql(QUERY, {"type": "zi_watch", "cursor": None})
    fake.script("graphql", HttpResponse(401, {}, b'{"errors":"nope"}'), HttpResponse(401, {}, b'{"errors":"nope"}'))
    for failure in (
        lambda: reader.graphql(QUERY, {"type": "zi_watch", "cursor": None}),
        lambda: reader.graphql("mutation { x }"),
        lambda: ShopifyReader(SHOP, CLIENT_ID, "WRONG", transport=fake.transport).graphql(QUERY, {"type": "x", "cursor": None}),
    ):
        with pytest.raises(Exception) as caught:
            failure()
        seen.append(str(caught.value))
        seen.append(repr(caught.value))

    everything = "\n".join(seen) + caplog.text + "".join(capsys.readouterr())
    assert caplog.records, "the reader logs what it does; a test that sees no log line proves nothing"
    for secret in (TOKEN, CLIENT_SECRET, "WRONG"):
        assert secret not in everything
    # The client id is not secret, but there is no reason to log it either.
    assert CLIENT_ID not in caplog.text


def test_the_reader_never_logs_a_query_body_or_a_response_body(caplog):
    caplog.set_level(logging.DEBUG)
    reader, _, _, _ = make()
    reader.graphql(QUERY, {"type": "zi_watch", "cursor": None})
    assert "metaobjects(type" not in caplog.text
    assert "sample-atelier-ref-1" not in caplog.text
