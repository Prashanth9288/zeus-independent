"""A-1.4: the access check. One cheap read-only call; it prints the shop name, the permissions the app was granted and the
API version, and nothing else (no token, no secret, no other data). Mocked HTTP only."""

import io
import json
import logging

from fake_shopify import API_VERSION, CLIENT_ID, CLIENT_SECRET, SHOP, TOKEN, FakeShopify, load_store
from zi_importers.common.shopify_reader import HttpResponse, assert_read_only
from zi_importers.migrate import check_access

ENV = {"SHOPIFY_SHOP": SHOP, "SHOPIFY_CLIENT_ID": CLIENT_ID, "SHOPIFY_CLIENT_SECRET": CLIENT_SECRET}


def run(fake: FakeShopify, environ=None):
    out, err = io.StringIO(), io.StringIO()
    code = check_access.main([], environ=ENV if environ is None else environ, transport=fake.transport, stdout=out, stderr=err)
    return code, out.getvalue(), err.getvalue()


def test_it_prints_the_shop_name_the_permissions_and_the_api_version_and_nothing_else():
    code, out, err = run(FakeShopify())
    assert code == 0
    assert out.splitlines() == [
        "shop: Sample Atelier Store",
        f"api_version: {API_VERSION}",
        "permissions: read_files, read_metaobjects, read_themes",
    ]
    assert err == ""


def test_it_makes_the_one_cheapest_call_and_it_is_a_read():
    fake = FakeShopify()
    run(fake)
    assert [r.kind for r in fake.requests] == ["token", "graphql"]
    assert_read_only(fake.of_kind("graphql")[0].query)
    assert fake.of_kind("graphql")[0].query.lstrip().startswith("query ")


def test_the_api_version_printed_is_the_one_the_store_says_it_served():
    # Shopify can serve another version than the one asked for and says which in the X-Shopify-API-Version header;
    # that is the version worth printing, because it is the one the export will really get.
    code, out, _ = run(FakeShopify(answer_version="2026-07"))
    assert code == 0
    assert "api_version: 2026-07" in out.splitlines()
    assert f"api_version: {API_VERSION}" not in out.splitlines()


def test_no_token_and_no_secret_is_printed_or_logged(caplog):
    caplog.set_level(logging.DEBUG)
    _, out, err = run(FakeShopify())
    for secret in (TOKEN, CLIENT_SECRET, CLIENT_ID):
        assert secret not in out + err + caplog.text


def test_a_write_permission_is_shown_and_the_exit_code_says_stop():
    store = load_store()
    store["scopes"] = ["read_themes", "write_themes", "read_files"]
    code, out, err = run(FakeShopify(store))
    assert code == 2
    assert "permissions: read_files, read_themes, write_themes" in out.splitlines()
    assert "WRITE PERMISSION" in err
    assert "write_themes" in err
    assert "tell the owner" in err.lower()


def test_a_refused_token_request_prints_the_exact_message_and_stops():
    fake = FakeShopify()
    body = {"error": "shop_not_permitted", "error_description": "Client credentials cannot be performed on this shop."}
    fake.script("token", HttpResponse(400, {}, json.dumps(body).encode()))
    code, out, err = run(fake)
    assert code == 1
    assert out == ""
    assert "shop_not_permitted" in err and "Client credentials cannot be performed on this shop." in err
    assert CLIENT_SECRET not in err + out


def test_a_wrong_secret_is_refused_without_repeating_it():
    code, out, err = run(FakeShopify(), environ={**ENV, "SHOPIFY_CLIENT_SECRET": "WRONG-SECRET-xyz"})
    assert code == 1
    assert "invalid_client" in err
    assert "WRONG-SECRET-xyz" not in out + err


def test_missing_settings_are_named_and_nothing_is_sent():
    fake = FakeShopify()
    code, out, err = run(fake, environ={"SHOPIFY_SHOP": SHOP})
    assert code == 1
    assert out == ""
    assert "SHOPIFY_CLIENT_ID" in err and "SHOPIFY_CLIENT_SECRET" in err
    assert fake.requests == []


def test_a_shop_that_is_not_a_myshopify_name_is_refused_without_repeating_it_and_nothing_is_sent():
    fake = FakeShopify()
    code, out, err = run(fake, environ={**ENV, "SHOPIFY_SHOP": "https://evil.example/steal"})
    assert code == 1
    assert "evil.example" not in out + err
    assert fake.requests == []


def test_a_store_answer_without_a_shop_name_or_permissions_is_reported_not_guessed():
    fake = FakeShopify()
    fake.script("token", HttpResponse(200, {}, json.dumps({"access_token": TOKEN, "scope": "read_themes", "expires_in": 86399}).encode()))
    fake.script("graphql", HttpResponse(200, {}, json.dumps({"data": {"shop": None, "currentAppInstallation": None}}).encode()))
    code, out, err = run(fake)
    assert code == 1
    assert out == ""
    assert "shop" in err.lower()
