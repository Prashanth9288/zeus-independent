"""A-1.6: the two link rules every importer uses, and the parity test that keeps them equal to the TypeScript rules.

The shared example files (contract C6) are tests/vectors/web-link.json (B-1.2) and tests/vectors/image-link.json (A-1.5).
The TypeScript tests read the same files, so a change to one rule that is not made to the other fails a test on one side.
These tests never touch the network: the image rule only judges the text it is given.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from zi_importers.common.links import image_link_problem, is_usable_image, is_valid_shop_prefix, is_web_link

VECTORS = Path(__file__).resolve().parents[2] / "tests" / "vectors"
GOOD_URL = "https://cdn.shopify.com/s/files/1/0001/a.jpg"


def load(name: str) -> list[dict]:
    # utf-8 on purpose: the examples hold non-ASCII text, and Windows would otherwise read them as cp1252.
    return json.loads((VECTORS / name).read_text(encoding="utf-8"))["cases"]


WEB = load("web-link.json")
IMAGE = load("image-link.json")


# --- the parity test: both example files, read by Python ---------------------------------------------------------


def test_the_example_files_are_found_and_hold_both_answers():
    assert len(WEB) >= 20 and len(IMAGE) >= 40
    assert {c["isWebLink"] for c in WEB} == {True, False}
    assert {c["usable"] for c in IMAGE} == {True, False}


@pytest.mark.parametrize("case", WEB, ids=lambda c: repr(c["url"]))
def test_web_link_examples_shared_with_typescript(case):
    assert is_web_link(case["url"]) is case["isWebLink"], case["why"]


@pytest.mark.parametrize("case", IMAGE, ids=lambda c: f"{c['url']!r} {c['status']!r} {c['contentType']!r}")
def test_image_link_examples_shared_with_typescript(case):
    assert is_usable_image(case["url"], case["status"], case["contentType"]) is case["usable"], case["why"]
    assert (image_link_problem(case["url"], case["status"], case["contentType"]) is None) is case["usable"]


# --- web links: what the TypeScript test checks outside the shared file ------------------------------------------


@pytest.mark.parametrize(
    "link",
    [
        "http://0x7f.1/a",
        "http://127.1/a",
        "http://[::ffff:127.0.0.1]/a",
        "https://ZEUSKICKS.COM/a",
        "https://www.zeuskicks.com./a",
        "https://WA.ME/1",
        "https://chat.whatsapp.com/abc",
        "https://localhost./a",
    ],
)
def test_forms_a_web_address_parser_would_rewrite_are_refused(link):
    assert is_web_link(link) is False


@pytest.mark.parametrize("link", [None, 42, 4.5, True, b"https://example.com/a", ["https://example.com/a"], {}])
def test_a_link_that_is_not_text_is_not_a_source(link):
    assert is_web_link(link) is False


# Python is deliberately stricter than the TypeScript rule in the places below. A source link is a thing a person opens
# and checks, so refusing a doubtful one costs a look; accepting one that a parser would read differently is a hole.
@pytest.mark.parametrize(
    "link",
    [
        "https://exa mple.com/a",
        "https://example.com/a b",
        " https://example.com/a",
        "https://example.com/a\n",
        "https://exa\tmple.com/a",
        "https://example.com/\x00a",
        "https://example.com:99999/a",
        "https://example.com:80x/a",
        "https://example.com:/a:1",
        "https://exa%6dple.com/a",
        "https://.example.com/a",
        "https://example..com/a",
        "https://-.com/a",
        "https://1.2.3.4/a",
        "https://example.com\u2028/a",
        "https://caf\u00e9.example.com/a",
        "https://example.com\uff0e/a",
    ],
)
def test_a_doubtful_link_is_refused(link):
    assert is_web_link(link) is False


@pytest.mark.parametrize(
    "link",
    [
        "https://example.com:8443/a",
        "https://xn--caf-dma.example.com/a",
        "https://shop_1.example.com/a",
        "https://example.com/caf\u00e9",
        "https://example.com/a%20b?q=1&r=2#top",
        "HtTpS://EXAMPLE.COM/a",
    ],
)
def test_ordinary_links_are_still_accepted(link):
    assert is_web_link(link) is True


def test_a_look_alike_letter_in_the_scheme_is_not_the_letter():
    # Under a case-insensitive unicode match the long s (U+017F) would pass for the s of https.
    assert is_web_link("http\u017f://example.com/a") is False
    assert is_web_link("https://example.com/a") is True


# --- image links: what the TypeScript test checks outside the shared file ----------------------------------------

HIDDEN_CODE_POINTS = [
    0x0000, 0x007F, 0x0085, 0x00A0, 0x1680, 0x2002, 0x200B, 0x200E, 0x2028, 0x2029, 0x202F, 0x2062, 0x3000, 0xFEFF, 0xD800,
]


def test_the_good_link_is_good():
    assert image_link_problem(GOOD_URL, 200, "image/jpeg") is None
    assert is_usable_image(GOOD_URL, 200, "image/jpeg") is True


@pytest.mark.parametrize("url", [None, 42, {}, [], True, b"https://cdn.shopify.com/a.jpg"])
def test_an_image_link_that_is_not_text_is_refused(url):
    assert isinstance(image_link_problem(url, 200, "image/jpeg"), str)


@pytest.mark.parametrize("status", [None, "200", 200.5, float("nan"), 0, -1, 2000, True, {}])
def test_a_status_that_is_not_exactly_200_is_refused(status):
    assert isinstance(image_link_problem(GOOD_URL, status, "image/jpeg"), str)


def test_a_status_of_200_written_as_a_float_is_the_same_number_as_in_javascript():
    # JavaScript has one kind of number, so 200.0 is 200 there; the vectors cannot hold the difference.
    assert image_link_problem(GOOD_URL, 200.0, "image/jpeg") is None


@pytest.mark.parametrize("content_type", [None, 7, {}, [], True, b"image/png"])
def test_a_content_type_that_is_not_text_is_refused(content_type):
    assert isinstance(image_link_problem(GOOD_URL, 200, content_type), str)


def test_a_look_alike_letter_does_not_stand_in_for_a_letter():
    long_s, kelvin = chr(0x017F), chr(0x212A)
    assert isinstance(image_link_problem(f"https://cdn.{long_s}hopify.com/a.jpg", 200, "image/jpeg"), str)
    assert isinstance(image_link_problem(f"{kelvin}ttps://cdn.shopify.com/a.jpg", 200, "image/jpeg"), str)
    assert isinstance(image_link_problem(GOOD_URL, 200, f"image/{kelvin}eg"), str)
    assert isinstance(image_link_problem(GOOD_URL, 200, f"image/{long_s}vg+xml"), str)


@pytest.mark.parametrize("code_point", HIDDEN_CODE_POINTS)
def test_a_hidden_character_anywhere_in_the_link_is_refused(code_point):
    hidden = chr(code_point)
    for link in (
        f"https://cdn.shopify.com/a{hidden}b.jpg",
        f"{hidden}https://cdn.shopify.com/a.jpg",
        f"https://cdn.shopify.com/a.jpg{hidden}",
        f"https://cdn.shopify.com{hidden}/a.jpg",
    ):
        assert isinstance(image_link_problem(link, 200, "image/jpeg"), str)


@pytest.mark.parametrize("code_point", HIDDEN_CODE_POINTS)
def test_a_hidden_character_in_the_content_type_is_refused(code_point):
    hidden = chr(code_point)
    assert isinstance(image_link_problem(GOOD_URL, 200, f"image/png{hidden}"), str)
    assert isinstance(image_link_problem(GOOD_URL, 200, f"{hidden}image/png"), str)


def test_only_a_space_or_a_tab_may_surround_the_content_type_and_a_line_break_may_not_end_it():
    # Python's own strip() and $ would both let these through; the rule must not copy them.
    assert image_link_problem(GOOD_URL, 200, " \timage/png \t") is None
    assert image_link_problem(GOOD_URL, 200, "image/png; charset=binary") is None
    assert isinstance(image_link_problem(GOOD_URL, 200, "image/png\n"), str)
    assert isinstance(image_link_problem(GOOD_URL, 200, "\nimage/png"), str)
    assert isinstance(image_link_problem(GOOD_URL, 200, chr(0x00A0) + "image/png"), str)


def test_the_messages_never_repeat_the_link_and_the_three_reasons_differ():
    refused = image_link_problem("https://evil.example/secret-token-123.jpg", 200, "image/jpeg")
    assert "secret-token-123" not in refused and "evil.example" not in refused
    address = image_link_problem("http://cdn.shopify.com/a.jpg", 200, "image/jpeg")
    status = image_link_problem(GOOD_URL, 500, "image/jpeg")
    kind = image_link_problem(GOOD_URL, 200, "text/html")
    assert len({address, status, kind}) == 3


def test_the_address_is_checked_first_then_the_answer_then_the_type():
    assert "https" in image_link_problem("http://x.example/a", 404, "text/html")
    assert "200" in image_link_problem(GOOD_URL, 404, "text/html")


def test_the_messages_are_the_ones_the_typescript_rule_gives():
    # Same words on both sides, so an admin screen and an importer report say the same thing about the same link.
    ts = (Path(__file__).resolve().parents[2] / "src" / "domain" / "rules" / "image-link.ts").read_text(encoding="utf-8")
    for message in (
        image_link_problem(None, 200, "image/jpeg"),
        image_link_problem("a b", 200, "image/jpeg"),
        image_link_problem("http://cdn.shopify.com/a.jpg", 200, "image/jpeg"),
        image_link_problem("https://other.example/a.jpg", 200, "image/jpeg"),
        image_link_problem(GOOD_URL, 404, "image/jpeg"),
        image_link_problem(GOOD_URL, 200, None),
        image_link_problem(GOOD_URL, 200, "text/html"),
    ):
        assert message is not None and message in ts, message


# --- the shop folder (A-2.6): the step taken when ZI_SHOP_FILES_PREFIX is known ----------------------------------

OWN_FOLDER = "/s/files/1/0001/2345/6789/"


def load_all(name: str) -> dict:
    return json.loads((VECTORS / name).read_text(encoding="utf-8"))


SHOP_CASES = load_all("image-link.json")["shopCases"]
SHOP_PREFIXES = load_all("image-link.json")["shopPrefixes"]


def test_the_shop_examples_hold_both_answers():
    assert {c["usable"] for c in SHOP_CASES} == {True, False}
    assert {c["valid"] for c in SHOP_PREFIXES} == {True, False}


@pytest.mark.parametrize("case", SHOP_CASES, ids=lambda c: c["why"])
def test_shop_folder_examples_shared_with_typescript(case):
    url, prefix = case["url"], case["shopPrefix"]
    assert is_usable_image(url, 200, "image/jpeg", prefix) is case["usable"], case["why"]
    assert (image_link_problem(url, 200, "image/jpeg", prefix) is None) is case["usable"]


@pytest.mark.parametrize("case", SHOP_PREFIXES, ids=lambda c: repr(c["value"]))
def test_shop_folder_settings_shared_with_typescript(case):
    assert is_valid_shop_prefix(case["value"]) is case["valid"]


@pytest.mark.parametrize("value", [None, 42, b"/s/files/1/0001/2345/6789/", ["/s/files/1/0001/2345/6789/"]])
def test_a_setting_that_is_not_text_is_not_a_folder(value):
    assert is_valid_shop_prefix(value) is False


def test_the_folder_is_judged_after_the_address_and_before_the_answer():
    other = "https://cdn.shopify.com/s/files/1/0001/2345/9999/files/secret-name.jpg"
    refused = image_link_problem(other, 404, "text/html", OWN_FOLDER)
    assert "shop" in refused
    assert "secret-name" not in refused and "9999" not in refused and "6789" not in refused
    assert "https" in image_link_problem("http://cdn.shopify.com/a.jpg", 200, "image/jpeg", OWN_FOLDER)
    own = f"https://cdn.shopify.com{OWN_FOLDER}files/a.jpg"
    assert "200" in image_link_problem(own, 404, "image/jpeg", OWN_FOLDER)
    assert "image" in image_link_problem(own, 200, "text/html", OWN_FOLDER)


def test_the_shop_folder_messages_are_the_ones_the_typescript_rule_gives():
    source = Path(__file__).resolve().parents[2] / "src" / "domain" / "rules" / "image-link.ts"
    ts = source.read_text(encoding="utf-8").replace("\\'", "'")  # the file writes shop\'s inside its quotes
    own = f"https://cdn.shopify.com{OWN_FOLDER}"
    messages = [
        image_link_problem(f"{own}files/a.jpg", 200, "image/jpeg", ""),
        image_link_problem("https://cdn.shopify.com/a.jpg", 200, "image/jpeg", OWN_FOLDER),
        image_link_problem(f"{own}%2e%2e/a.jpg", 200, "image/jpeg", OWN_FOLDER),
    ]
    assert len(set(messages)) == 3
    for message in messages:
        assert message is not None and message in ts, message
