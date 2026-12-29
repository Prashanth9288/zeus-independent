"""A-1.9, issue 96: the names the real store uses. Every brand, watch, address and value here is made up."""

from __future__ import annotations

import json

import pytest

from zi_importers.migrate import normalize
from zi_importers.migrate.claims import HOLD_TEXT

CDN = "https://cdn.shopify.com/s/files/1/0000/0001/files/"
FORGE = "https://forge.example.com/watches/"


def node(handle, fields, *, status="ACTIVE", gid=None, **more):
    pairs = [{"key": key, "value": value if isinstance(value, str) else json.dumps(value)} for key, value in fields.items()]
    return {"id": gid or f"gid://shopify/Metaobject/{handle}", "handle": handle, "fields": pairs,
            "capabilities": {"publishable": {"status": status} if status else None}, **more}


def theme(item, *, brand="sample-forge", **options):
    text = f'<script type="application/json" id="zi-data">{json.dumps([item])}</script>'
    (record,), rows = normalize.normalize_snippet(text, brand, **options)
    return record, rows


def metaobject(files=None, *, status="ACTIVE", **fields):
    data = {"title": "Sample Chronograph", "brand": "sample-atelier", **fields}
    return normalize.normalize_metaobject(node("sa-1", data, status=status), brands={"sample-atelier": "sample-atelier"}, files=files)


def listed(rows, kind=None):
    return [(row["field"], row["value"], row["wording"], row["watch_count"]) for row in rows if kind in (None, row["kind"])]


# --- theme files --------------------------------------------------------------------------------------------------------


def test_the_short_keys_of_a_theme_file_become_the_record_keys():
    record, rows = theme({
        "h": "sf-1", "t": "Field", "r": "SF-1", "c": "Field Line", "e": "Limited edition", "ps": "In production 2026", "au": "Men",
        "m": "Steel", "dc": "Blue", "st": "Leather", "mv": "Automatic", "cx": "Date", "n": 50, "cs": "A made-up watch.",
        "of": FORGE + "sf-1", "d": 39.5, "y": 2021, "lo": 900, "hi": 1100, "ed": "2026-11-20", "eb": "Dealer asking prices",
        "es": ["https://example.com/a", "https://example.com/b"], "dp": 4, "mp": "Around retail",
    })
    assert listed(rows, "unknown_field") == [] and listed(rows, "dropped_value") == []
    assert {key: record[key] for key in record if key not in ("hold_reasons", "images", "value_history", "price_points")} == {
        "handle": "sf-1", "source_handle": "sf-1", "brand": "sample-forge", "title": "Field", "reference": "SF-1",
        "collection": "Field Line", "edition_type": "limited", "production_status": "in_production", "audience": "men",
        "case_material": "Steel", "dial_colour": "Blue", "strap": "Leather", "movement": "Automatic", "complications": "Date",
        "limited_to": 50, "description": "A made-up watch.", "source_url": FORGE + "sf-1", "case_diameter_mm": 39.5,
        "year_introduced": 2021, "shopify_source": "theme_file", "shopify_visibility": "unknown",
        "estimate": {"low_usd": 900, "high_usd": 1100, "date": "2026-11-20", "basis": "dealer_listings", "data_points": 4,
                     "sources": ["https://example.com/a", "https://example.com/b"], "position": "around"},
    }


@pytest.mark.parametrize(("key", "value", "name", "stored"), [
    ("d", "41", "case_diameter_mm", 41), ("d", "41 x 47.2", "case_diameter_text", "41 x 47.2"),
    ("y", "2004", "year_introduced", 2004), ("y", "2001 to 2005", "year_text", "2001 to 2005"),
    ("y", 1998, "year_introduced", 1998), ("y", "c. 1998", "year_text", "c. 1998"),
])
def test_a_size_or_year_that_is_not_one_number_is_kept_as_text(key, value, name, stored):
    record, rows = theme({"h": "sf-1", "t": "Field", key: value})
    assert record[name] == stored and rows == []
    assert len({"case_diameter_mm", "case_diameter_text", "year_introduced", "year_text"} & set(record)) == 1


def test_a_retail_price_of_a_theme_file_has_no_source_so_it_is_left_out_and_listed():
    record, rows = theme({"h": "sf-1", "t": "Field", "rp": 5000, "ra": "November 2026"})
    assert "retail_price_usd" not in record and [row["field"] for row in rows] == ["retail_price"]


def test_the_photo_of_a_theme_file_keeps_whether_it_fills_its_frame():
    for value, fills in ((1, True), (True, True), (0, False), (False, False)):
        record, _ = theme({"h": "sf-1", "t": "Field", "iu": CDN + "a.jpg", "wd": value})
        assert [photo.get("fill_frame", False) for photo in record["images"]] == [fills]


def test_a_field_whose_place_is_taken_is_listed_not_lost():
    record, rows = theme({"h": "sf-1", "title": "Field", "t": "Other name"})
    assert record["title"] == "Field" and listed(rows) == [("t", None, None, 1)]


# --- the choices the store writes ---------------------------------------------------------------------------------------


@pytest.mark.parametrize(("name", "said", "stored"), [
    ("edition_type", "Current collection", "regular"), ("edition_type", "Limited edition", "limited"),
    ("edition_type", "Unique piece", "unique"), ("production_status", "In production 2026", "in_production"),
    ("production_status", "In production 2027", "in_production"),
])
def test_the_store_words_for_a_choice_are_known(name, said, stored):
    record, rows = metaobject(**{name: said})
    assert record[name] == stored and rows == []


@pytest.mark.parametrize(("said", "stored"), [("Dealer asking prices", "dealer_listings"),
                                              ("Dealer and market listings", "dealer_listings"), ("Mixed sources", "mixed")])
def test_the_store_words_for_an_estimate_basis_are_known(said, stored):
    record, _ = metaobject(estimate_low_usd="1", estimate_date="2026-11-01", estimate_basis=said,
                           estimate_sources="https://example.com/a\nhttps://example.com/b")
    assert record["estimate"]["basis"] == stored
    assert record["estimate"]["sources"] == ["https://example.com/a", "https://example.com/b"]


# --- metaobjects --------------------------------------------------------------------------------------------------------


def test_the_watch_fields_of_the_store_become_the_record_keys():
    record, rows = metaobject(official_url="https://example.com/sa-1", summary="Sample Line\nThird version", case="A steel case.",
                              year="2001 to 2005", last_checked="2026-12-01")
    assert rows == []
    assert (record["source_url"], record["collection"], record["subtitle"], record["description"]) == (
        "https://example.com/sa-1", "Sample Line", "Third version", "A steel case.")
    assert record["year_text"] == "2001 to 2005" and record["last_checked"] == "2026-12-01"
    assert "case_text" not in record and "year_introduced" not in record


def test_a_summary_of_one_line_is_the_collection_and_a_third_line_is_listed():
    assert metaobject(summary="Sample Line")[0]["collection"] == "Sample Line"
    record, rows = metaobject(summary="Sample Line\nThird version\nMore words")
    assert record["subtitle"] == "Third version" and listed(rows) == [("summary", None, None, 1)]


def test_the_date_of_a_retail_price_is_copied_with_a_sourced_price():
    record, _ = metaobject(retail_price_usd="9000", retail_source_url="https://example.com/list", retail_price_as_of="December 2026")
    assert record["retail_price_as_of_text"] == "December 2026"


def test_a_photo_id_is_looked_up_and_takes_the_credit_permission_and_source_of_its_watch():
    files = {"gid://shopify/MediaImage/1": {"url": CDN + "a.jpg?v=17", "alt": "sa-1"},
             "gid://shopify/MediaImage/2": {"url": CDN + "b.jpg?v=17", "alt": "The dial"}}
    record, rows = metaobject(files, images=list(files) + ["gid://shopify/MediaImage/3"], image_credit="Photo: Sample Atelier",
                              image_permission="Public image credited", image_source_url="https://example.com/sa-1")
    shared = {"permission": "public_credited", "credit": "Photo: Sample Atelier", "source_url": "https://example.com/sa-1"}
    # The store used the watch's handle as the alternative text; that says nothing to a reader, so it is not copied.
    assert record["images"] == [{"url": CDN + "a.jpg?v=17", **shared}, {"url": CDN + "b.jpg?v=17", "alt": "The dial", **shared}]
    assert [(row["field"], row["reason"]) for row in rows] == [("images", "this photo is not in images.json")]
    assert rows[0]["value"] == "gid://shopify/MediaImage/3"


def test_the_brand_fields_of_the_store_become_the_loader_keys():
    brand, rows = normalize.normalize_brand(node("sample-atelier", {
        "name": "Sample Atelier", "summary": "A made-up story.", "production": "About 100 a year.", "tier": "Atelier", "facts": [],
        "link_verified": "true", "content_status": "Checked", "last_checked": "2026-12-01"}), facts=[])
    assert (brand["story"], brand["productionNote"], brand["tier"]) == ("A made-up story.", "About 100 a year.", "Atelier")
    # The reconcile step reads the exported tier from this row.
    assert [(row["kind"], row["field"], row["value"]) for row in rows] == [("owner_field", "tier", "Atelier")]


# --- published or not ---------------------------------------------------------------------------------------------------


@pytest.mark.parametrize(("status", "seen"), [("ACTIVE", "live"), ("DRAFT", "hidden"), ("OTHER", "unknown"), (None, "unknown")])
def test_the_published_status_of_the_store_sets_only_the_visibility(status, seen):
    record, _ = metaobject(status=status)
    brand, _ = normalize.normalize_brand(node("sample-atelier", {"name": "Sample Atelier"}, status=status), facts=[])
    assert record["shopify_visibility"] == brand["shopifyVisibility"] == seen
    assert "status" not in record and "status" not in brand


# --- the four claims ----------------------------------------------------------------------------------------------------


def test_a_price_in_a_description_and_a_retail_label_are_claims_with_fixed_names():
    record, rows = theme({"h": "sf-1", "t": "Field", "cs": "Sold new at CHF 9,000.", "mp": "Below retail"})
    assert record["hold_reasons"] == [HOLD_TEXT] and record["description"] == "Sold new at CHF 9,000."
    assert sorted(listed(rows, "claim")) == [("price_in_text", None, "CHF 9,000", 1), ("retail_position_label", "Below retail", "Below retail", 1)]
    assert len(rows) == 2


def test_a_price_in_another_text_is_left_out_and_listed_under_its_own_field():
    record, rows = metaobject(subtitle="CHF 9,000 when new")
    assert "subtitle" not in record
    assert [(row["kind"], row["field"], row["wording"]) for row in rows] == [("dropped_value", "subtitle", "CHF 9,000")]


# --- a whole export with saved pages ------------------------------------------------------------------------------------


def page(*, watches="", brand="", start=FORGE, photos=CDN + "forge-", credit="Photo: Sample Forge"):
    marks = f'data-src="{start}" data-img="{photos}" data-credit="{credit}"'
    widget = '<script data-src="https://widget.example.com/late.js"></script>'  # loaded late by something else on the page
    return f'<!doctype html>{widget}<div id="zx-brand" {brand}></div><script type="application/json" {marks}>{watches}</script>'


@pytest.fixture
def export(tmp_path):
    root = tmp_path / "export"
    for folder in ("metaobjects", "theme/snippets", "theme/sections"):
        (root / folder).mkdir(parents=True)
    (root / "manifest.json").write_text(json.dumps({"export_date": "2026-12-01"}), encoding="utf-8")
    (root / "theme/sections/zi-brand.liquid").write_text("nothing about links", encoding="utf-8")
    (root / "images.json").write_text(json.dumps([
        {"id": "gid://shopify/MediaImage/1", "alt": "", "image": {"url": CDN + "a.jpg?v=1", "width": 1, "height": 1}}]), encoding="utf-8")
    write(root, "zi_brand", [node("sample-atelier", {"name": "Sample Atelier", "facts": ["gid://f/1", "gid://f/9"]}),
                             node("sample-forge", {"name": "Sample Forge"}, status="DRAFT")])
    write(root, "zi_watch", [node("sa-1", {"title": "One", "brand": "gid://shopify/Metaobject/sample-atelier",
                                           "images": ["gid://shopify/MediaImage/1"]})])
    write(root, "zi_fact", [node("f1", {"statement": "Founded in a made-up year", "source_url": "https://example.com/f"}, gid="gid://f/1")])
    watches = [{"h": "sf-1", "t": "Field", "of": "sf-1.html", "iu": "one.jpg"}, {"h": "sf-2", "t": "Old", "ps": "Discontinued"},
               {"h": "sf-3", "t": "Only one", "e": "Unique piece"}, {"h": "sf-4", "t": "Dive"}]
    (root / "theme/snippets/zi-data-sample-forge.liquid").write_text(json.dumps(watches), encoding="utf-8")
    return root


def write(root, kind, nodes):
    (root / "metaobjects" / f"{kind}.jsonl").write_text("".join(json.dumps(item) + "\n" for item in nodes), encoding="utf-8")


def with_pages(export, tmp_path, **pages):
    folder = tmp_path / "pages"
    folder.mkdir()
    for name, text in pages.items():
        (folder / f"{name}.html").write_text(text, encoding="utf-8")
    result = normalize.normalise_export(export, pages=folder)
    return {record["handle"]: record for record in result.records}, result


def test_the_whole_export_uses_the_store_names(export):
    result = normalize.normalise_export(export)
    records = {record["handle"]: record for record in result.records}
    assert records["sa-1"]["images"] == [{"url": CDN + "a.jpg?v=1", "permission": "not_cleared"}]
    assert (records["sa-1"]["shopify_visibility"], records["sf-1"]["shopify_visibility"]) == ("live", "hidden")
    assert [[fact["statement"] for fact in brand["facts"]] for brand in result.brands] == [["Founded in a made-up year"], []]
    assert [(row["brand"], row["value"]) for row in result.rows if row["field"] == "facts_list"] == [("sample-atelier", "gid://f/9")]
    assert not [row for row in result.rows if row["field"] == "facts"]


def test_the_page_of_a_brand_says_how_its_short_links_start(export, tmp_path):
    """The cards are drawn in the browser, so no whole link is on the page: its own marks are the proof."""
    records, result = with_pages(export, tmp_path, **{"sample-forge": page()})
    assert records["sf-1"]["source_url"] == FORGE + "sf-1.html"
    assert [(photo["url"], photo["credit"]) for photo in records["sf-1"]["images"]] == [(CDN + "forge-one.jpg", "Photo: Sample Forge")]
    assert not [row for row in result.rows if row["field"] == "link_base"]


def test_the_marks_in_the_theme_file_itself_are_used_and_liquid_words_are_not(export):
    path = export / "theme/snippets/zi-data-sample-forge.liquid"
    path.write_text(page(watches=path.read_text(encoding="utf-8"), photos="{{ base }}", credit=""), encoding="utf-8")
    record = next(r for r in normalize.normalise_export(export).records if r["handle"] == "sf-1")
    assert record["source_url"] == FORGE + "sf-1.html" and record["images"] == []


def test_two_different_starts_on_the_pages_of_one_brand_are_not_guessed_between(export, tmp_path):
    records, result = with_pages(export, tmp_path, **{"sample-forge": page(), "sample-forge-old": page(start="https://old.example.com/")})
    assert "source_url" not in records["sf-1"]
    assert [row["brand"] for row in result.rows if row["field"] == "link_base"] == ["sample-forge"]


def test_the_badge_and_the_percentage_of_a_brand_page_are_listed_with_the_watches_that_showed_them(export, tmp_path):
    _, result = with_pages(export, tmp_path, **{"sample-forge": page(brand='data-ur="1" data-urp="30%"'),
                                                "sample-atelier": '<div id="zx-brand" data-ur="" data-urp=""></div>'})
    # Every watch of the brand but the discontinued one and the unique one.
    assert [(row["brand"], row["handle"], *listed([row])[0]) for row in result.rows if row["kind"] == "claim"] == [
        ("sample-forge", None, "percent_below_retail", "30", "30% below MRP", 2),
        ("sample-forge", None, "under_retail_badge", None, "Under retail", 2)]


@pytest.mark.parametrize("name", ["../../elsewhere.liquid", "C:/x.liquid", "//host/share/b.liquid", "sections/../../x.liquid", 7])
def test_a_bases_file_outside_the_theme_folder_is_refused(export, tmp_path, name, capsys):
    """Issue 115: the name comes from the export's own manifest."""
    (export / "manifest.json").write_text(json.dumps({"brand_bases_file": name}), encoding="utf-8")
    with pytest.raises(ValueError, match="brand_bases_file"):
        normalize.normalise_export(export)
    assert normalize.main(["--export", str(export), "--out", str(tmp_path / "out")]) == 1
    assert "brand_bases_file" in capsys.readouterr().err and not (tmp_path / "out").exists()
