"""A-1.11: each brand's link bases and photo credit from the exported theme file, held against the saved brand pages.

The real file has not been seen: these are the shapes a Liquid theme commonly uses. Every brand, address and page is made up.
"""

from __future__ import annotations

import json

import pytest

from zi_importers.migrate import brand_bases, normalize
from zi_importers.migrate.brand_bases import Base

CDN = "https://cdn.shopify.com/s/files/1/0000/0001/files/"
HANDLES = ["sample-atelier", "sample-atelier-two", "sample-forge"]

PAIRS = f"{{% assign zi_bases = 'sample-atelier|{CDN}atelier-|Photo: Sample Atelier,sample-forge|https://forge.example.com/sample-atelier/' %}}"
CASES = f"""{{%- comment -%}} old: {{% when 'sample-forge' %}} https://old.example.com/ {{%- endcomment -%}}
{{%- assign zi_under_retail = 'sample-forge,sample-atelier-two' | split: ',' -%}}
{{%- case brand -%}}
  {{%- when 'sample-atelier' -%}}{{%- assign zi_img_base = "{CDN}atelier-" -%}}{{%- assign zi_link_base = "https://atelier.example.com/watches/" -%}}
     {{%- assign zi_credit = "Photo: Sample Atelier" -%}}
  {{%- when 'sample-atelier-two', 'sample-forge' -%}}{{%- assign zi_img_base = "{CDN}both-" -%}}
{{%- endcase -%}}"""
MAPPING = json.dumps({"sample-atelier": {"img": CDN + "atelier-", "url": "https://atelier.example.com/", "credit": "Photo: Sample Atelier"}})


def test_pairs_in_one_text():
    found, unclear = brand_bases.read_bases(PAIRS, HANDLES)
    assert unclear == {} and found == {
        "sample-atelier": Base(photos=CDN + "atelier-", links=CDN + "atelier-", credit="Photo: Sample Atelier"),
        # The other brand's name inside an address is not that brand.
        "sample-forge": Base(photos="https://forge.example.com/sample-atelier/", links="https://forge.example.com/sample-atelier/")}


def test_a_case_block_with_its_own_photo_address_shared_lines_and_a_comment():
    found, unclear = brand_bases.read_bases(CASES, HANDLES)
    assert unclear == {}
    assert found["sample-atelier"] == Base(CDN + "atelier-", "https://atelier.example.com/watches/", "Photo: Sample Atelier")
    # A photo address never makes a source link.
    assert found["sample-atelier-two"] == found["sample-forge"] == Base(CDN + "both-", "")


def test_a_json_mapping():
    found, _ = brand_bases.read_bases(MAPPING, HANDLES)
    assert found == {"sample-atelier": Base(CDN + "atelier-", "https://atelier.example.com/", "Photo: Sample Atelier")}


def test_two_addresses_for_one_thing_are_not_guessed_between():
    text = "{% when 'sample-forge' %}{% assign a = 'https://one.example.com/' %}{% assign b = 'https://two.example.com/' %}"
    found, unclear = brand_bases.read_bases(text, HANDLES)
    assert found == {} and unclear == {"sample-forge": ["https://one.example.com/", "https://two.example.com/"]}


@pytest.mark.parametrize(("base", "given", "whole"), [
    ("https://a.example.com/x/", "/w-1.jpg", "https://a.example.com/x/w-1.jpg"),
    ("https://a.example.com/x-", "w-1.jpg", "https://a.example.com/x-w-1.jpg"),
    ("https://a.example.com/x/", "https://b.example.com/w.jpg", "https://b.example.com/w.jpg"),
    ("https://a.example.com/x/", "//b.example.com/w.jpg", "//b.example.com/w.jpg"),
    ("https://a.example.com", "w.jpg", "https://a.example.com/w.jpg"),
    ("https://a.example.com/x/", "../../w.jpg", "../../w.jpg"),
    ("https://a.example.com/x/", "javascript:alert(1)", "javascript:alert(1)"),
    ("", "w.jpg", "w.jpg"),
])
def test_only_a_short_link_is_completed(base, given, whole):
    assert brand_bases.join(base, given) == whole


# --- with an export folder -----------------------------------------------------------------------------------------------


@pytest.fixture
def export(tmp_path):
    root = tmp_path / "export"
    (root / "theme" / "snippets").mkdir(parents=True)
    (root / "theme" / "sections").mkdir()
    (root / "metaobjects").mkdir()
    (root / "manifest.json").write_text(json.dumps({"brand_bases_file": "sections/zi-brand.liquid"}), encoding="utf-8")
    (root / "theme" / "sections" / "zi-brand.liquid").write_text(CASES, encoding="utf-8")
    for handle in HANDLES:
        watch = {"handle": f"{handle}-1", "name": "Sample", "ref": "S-1", "source_url": "s-1.html", "images": ["one.jpg", {"url": "two.jpg", "credit": "Own credit"}]}
        (root / "theme" / "snippets" / f"zi-data-{handle}.liquid").write_text(f"<script>var d = {json.dumps([watch])}</script>", encoding="utf-8")
    brands = [{"id": f"gid://{h}", "handle": h, "fields": [{"key": "name", "value": h}]} for h in HANDLES]
    (root / "metaobjects" / "zi_brand.jsonl").write_text("".join(json.dumps(b) + "\n" for b in brands), encoding="utf-8")
    return root


def pages(tmp_path, **texts):
    folder = tmp_path / "pages"
    folder.mkdir()
    for name, text in texts.items():
        (folder / f"{name}.html").write_text(text, encoding="utf-8")
    return folder


def by_handle(result):
    return {record["handle"]: record for record in result.records}


def rows_of(result, field):
    return [(row["brand"], row["reason"]) for row in result.rows if row["field"] == field]


def test_the_short_links_of_a_theme_file_are_completed_and_credited(export):
    records = by_handle(normalize.normalise_export(export))
    one = records["sample-atelier-1"]
    assert [(photo["url"], photo.get("credit")) for photo in one["images"]] == [
        (CDN + "atelier-one.jpg", "Photo: Sample Atelier"), (CDN + "atelier-two.jpg", "Own credit")]
    assert one["source_url"] == "https://atelier.example.com/watches/s-1.html"
    # A credit is never made up.
    assert "credit" not in records["sample-forge-1"]["images"][0]


def test_without_a_base_a_short_link_is_listed_not_guessed(export):
    (export / "theme" / "sections" / "zi-brand.liquid").write_text("nothing here", encoding="utf-8")
    result = normalize.normalise_export(export)
    assert all(record["images"] == [] and "source_url" not in record for record in result.records)
    assert [brand for brand, _ in rows_of(result, "link_base")] == sorted(HANDLES)


def test_a_saved_page_proves_the_base_or_stops_it(export, tmp_path):
    folder = pages(tmp_path, **{
        "001_sample-atelier": f'<img src="{CDN[6:]}atelier-one.jpg?v=12&amp;width=800"><a href="https://atelier.example.com/watches/s-1.html">',
        "002_sample-atelier-two": '<img src="https://cdn.shopify.com/s/files/1/0000/0001/files/other-one.jpg">'})
    result = normalize.normalise_export(export, pages=folder)
    records = by_handle(result)
    assert len(records["sample-atelier-1"]["images"]) == 2
    assert records["sample-atelier-two-1"]["images"] == []
    assert rows_of(result, "link_base") == [
        ("sample-atelier-two", "none of the photo links it makes is on the brand's saved page, so it is not used"),
        ("sample-forge", "no saved page to check it against; used unchecked")]


def test_the_photo_and_the_page_address_are_each_proved_on_their_own(export, tmp_path):
    folder = pages(tmp_path, **{"sample-atelier": f'<img src="{CDN}atelier-one.jpg">'})
    result = normalize.normalise_export(export, pages=folder)
    one = by_handle(result)["sample-atelier-1"]
    assert len(one["images"]) == 2 and "source_url" not in one
    assert rows_of(result, "link_base")[0] == (
        "sample-atelier", "none of the page links it makes is on the brand's saved page, so it is not used")


def test_a_page_belongs_to_the_longest_name_in_its_file_name(tmp_path):
    folder = pages(tmp_path, **{"zeus_sample-atelier-two_v2": "two", "sample-atelier": "one", "unknown": "x"})
    assert brand_bases.read_pages(folder, HANDLES) == {"sample-atelier-two": "two", "sample-atelier": "one"}


def test_whole_links_need_no_base_and_no_row(export):
    (export / "theme" / "sections" / "zi-brand.liquid").write_text("", encoding="utf-8")
    for handle in HANDLES:
        watch = {"handle": f"{handle}-1", "name": "S", "images": [CDN + "a.jpg"], "source_url": "https://a.example.com/1"}
        (export / "theme" / "snippets" / f"zi-data-{handle}.liquid").write_text(json.dumps([watch]), encoding="utf-8")
    result = normalize.normalise_export(export)
    assert rows_of(result, "link_base") == [] and all(len(record["images"]) == 1 for record in result.records)


def test_a_folder_of_pages_that_is_not_there_is_an_error(export, tmp_path, capsys):
    argv = ["--export", str(export), "--out", str(tmp_path / "out"), "--pages", str(tmp_path / "nowhere")]
    assert normalize.main(argv) == 1 and "nowhere" in capsys.readouterr().err and not (tmp_path / "out").exists()


def test_the_command_prints_what_was_found(export, tmp_path, capsys):
    assert brand_bases.main(["--export", str(export)]) == 0
    out = capsys.readouterr().out
    assert "sample-atelier" in out and "Photo: Sample Atelier" in out and "3 of 3 brands" in out
