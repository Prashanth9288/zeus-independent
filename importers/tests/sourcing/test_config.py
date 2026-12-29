"""A-5.1: the per-brand settings file. Every brand and address here is made up."""

from __future__ import annotations

from pathlib import Path

import pytest

from zi_importers import config
from zi_importers.sources import selectors

SAMPLE = Path(__file__).resolve().parents[2] / "configs" / "sample-atelier.toml"

BASE = """
brand = "sample-atelier"
source = "Sample Atelier site"
kind = "html_pages"
start_urls = ["https://www.sample-atelier.example.com/watches"]
[fields]
title = "h1"
"""


def load(tmp_path, text):
    path = tmp_path / "brand.toml"
    path.write_text(text, encoding="utf-8")
    return config.load_config(path)


def test_the_sample_settings_load():
    brand = config.load_config(SAMPLE)
    assert (brand.brand, brand.kind, brand.spacing_seconds, brand.max_pages) == ("sample-atelier", "html_pages", 10, 50)
    assert brand.hosts == ("www.sample-atelier.example.com",)
    assert brand.fields["reference"] == ".ref" and brand.constants["retail_currency"] == "CHF"


def test_defaults_are_polite(tmp_path):
    brand = load(tmp_path, BASE)
    assert brand.spacing_seconds == 10 and brand.daily_limit == 200 and brand.max_pages == 100
    assert brand.max_bytes == 5 * 1024 * 1024


@pytest.mark.parametrize(
    ("change", "message"),
    [
        (('"sample-atelier"', '"oris"'), "excluded"),
        (('"sample-atelier"', '"Sample Atelier"'), "handle"),
        (('"html_pages"', '"guesswork"'), "kind"),
        (("https://www.sample-atelier.example.com/watches", "http://www.sample-atelier.example.com/watches"), "https"),
        (("https://www.sample-atelier.example.com/watches", "https://127.0.0.1/watches"), "address"),
        (("https://www.sample-atelier.example.com/watches", "https://localhost/watches"), "address"),
        (('title = "h1"', 'title = "h1"\ndescription = ".blurb"'), "never copied"),
        (('title = "h1"', 'title = "h1"\nunder_retail = ".badge"'), "under_retail"),
        (('title = "h1"', 'title = "h1"\nretail_price_original = ".p"'), "retail_currency"),
        (('title = "h1"', 'title = "div > h1"'), "selector"),
        (('title = "h1"', 'title = "h1"\ncase_material = "label: Case | "'), "label"),
        (('title = "h1"', 'title = "h1"\n[photos]\nselector = "label: Photo"'), "selector"),
        (('kind = "html_pages"', 'kind = "html_pages"\nspacing_seconds = 1'), "spacing"),
        (('kind = "html_pages"', 'kind = "html_pages"\nmax_bytes = 999999999'), "max_bytes"),
        (('title = "h1"', 'title = "h1"\n[photos]\nselector = "img@src"\npermission = "cleared"'), "permission"),
        (('brand = "sample-atelier"', 'brand = "sample-atelier"\nignore_robots = true'), "ignore_robots"),
    ],
)
def test_unsafe_settings_are_refused(tmp_path, change, message):
    with pytest.raises(config.ConfigError, match=message):
        load(tmp_path, BASE.replace(*change))


def test_a_file_that_is_not_toml_is_refused(tmp_path):
    with pytest.raises(config.ConfigError):
        load(tmp_path, "brand = ")


# --- selectors ---------------------------------------------------------------------------------------------------------

HTML = """<div id="main" class="a b"><h1 class="name">  Sample
 <span>One</span></h1><script>ignored()</script><ul><li data-k="x"><a href="/p/1">p</a></li><li><a href="/p/2">q</a></li></ul>
<br><img src="/i.jpg"></div>"""


@pytest.mark.parametrize(
    ("selector", "expected"),
    [
        ("h1", ["Sample One"]),
        (".name", ["Sample One"]),
        ("div#main.a.b h1.name", ["Sample One"]),
        ("li a@href", ["/p/1", "/p/2"]),
        ('li[data-k="x"] a@href', ["/p/1"]),
        ("li[data-k] a", ["p"]),
        ("img@src", ["/i.jpg"]),
        ("ul .name", []),
        ("p", []),
    ],
)
def test_selectors(selector, expected):
    assert selectors.values(selectors.parse(HTML), selector) == expected


def test_a_line_break_or_a_block_separates_words():
    assert selectors.values(selectors.parse("<p>Ice<br>blue</p><div><div>5</div><div>ATM</div></div>"), "p") == ["Ice blue"]
    assert selectors.values(selectors.parse("<div id=x><div>5</div><div>ATM</div></div>"), "#x") == ["5 ATM"]
    assert selectors.values(selectors.parse("<p>4<b>1</b> mm</p>"), "p") == ["41 mm"]


def test_unclosed_tags_do_not_break_the_page():
    tree = selectors.parse("<ul><li>one<li>two</ul><p class=x>after")
    assert selectors.values(tree, "p.x") == ["after"]
    assert len(selectors.values(tree, "li")) == 2
