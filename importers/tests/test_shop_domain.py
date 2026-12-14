"""A-1.1: the shop-domain check. SHOPIFY_SHOP must be exactly <name>.myshopify.com before anything is sent, so a typo, a
custom domain or a look-alike host can never receive the reader's credentials."""

import pytest

from zi_importers.common.shopify_reader import BadShopDomain, shop_domain


def test_accepts_an_exact_myshopify_domain():
    for value in ("zeus-kicks.myshopify.com", "a1.myshopify.com", "x.myshopify.com"):
        assert shop_domain(value) == value


def test_rejects_a_scheme_path_port_or_surrounding_whitespace_without_echoing_the_value():
    for value in (
        "https://zeus-kicks.myshopify.com",
        "zeus-kicks.myshopify.com/",
        "zeus-kicks.myshopify.com/admin",
        "zeus-kicks.myshopify.com:443",
        " zeus-kicks.myshopify.com",
        "zeus-kicks.myshopify.com\n",
    ):
        with pytest.raises(BadShopDomain) as caught:
            shop_domain(value)
        # The value may be a secret pasted into the wrong setting: the message must never repeat it.
        assert value.strip() not in str(caught.value)


def test_rejects_custom_and_look_alike_domains():
    for value in (
        "zeuskicks.com",
        "zeus-kicks.myshopify.com.evil.example",
        "evil.example/zeus-kicks.myshopify.com",
        "zeus-kicks.myshopify.co",
        "zeus-kicks.myshopify.com.",
        "myshopify.com",
        ".myshopify.com",
        "a.b.myshopify.com",
        "user@zeus-kicks.myshopify.com",
    ):
        with pytest.raises(BadShopDomain):
            shop_domain(value)


def test_rejects_uppercase_bad_names_and_non_text():
    for value in (
        "Zeus-Kicks.myshopify.com",
        "-zeus.myshopify.com",
        "zeus-.myshopify.com",
        "zeus_kicks.myshopify.com",
        "z" * 64 + ".myshopify.com",
        "",
        None,
        b"zeus-kicks.myshopify.com",
    ):
        with pytest.raises(BadShopDomain):
            shop_domain(value)
