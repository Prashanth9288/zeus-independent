"""A-1.6: claims and the three normalisers. Every brand, watch and value here is made up.

The layout of the export folder is A-1.4's (team/contracts/shopify-copy.md section 5). The field names here are the PRD's
(7.2, 7.3); the names the real store uses are in test_store_names.py. Any other name must show up in exceptions.csv.
"""

from __future__ import annotations

import csv
import json

import pytest

from zi_importers.migrate import claims, normalize

CDN = "https://cdn.shopify.com/s/files/1/0000/0001/files/"


def node(handle, fields, gid=None):
    return {
        "id": gid or f"gid://shopify/Metaobject/{handle}",
        "handle": handle,
        "fields": [{"key": k, "value": v if isinstance(v, str) else json.dumps(v)} for k, v in fields.items()],
    }


def watch(handle="sample-atelier-ref-1", **fields):
    base = {"title": "Sample Chronograph", "reference": "SA-1", "brand": "sample-atelier"}
    base.update(fields)
    return node(handle, base)


def metaobject(handle="sample-atelier-ref-1", **fields):
    record, rows = normalize.normalize_metaobject(watch(handle, **fields), brands={"sample-atelier": "sample-atelier"})
    return record, rows


def kinds(rows):
    return sorted({row["kind"] for row in rows})


@pytest.mark.parametrize(("words", "state", "listed"), [
    ("Public, credited", "public_credited", False), ("Public image, credited", "public_credited", False),
    ("public_credited", "public_credited", False), ("Cleared.", "cleared", False), ("", "not_cleared", False),
    ("ask the brand", "not_cleared", True)])
def test_a_photo_permission_is_read_whatever_its_punctuation_and_unknown_words_are_listed(words, state, listed):
    record, rows = metaobject(images=[{"url": CDN + "a.jpg", "permission": words}])
    assert record["images"][0]["permission"] == state
    assert [row["value"] for row in rows if row["field"] == "images"] == ([words] if listed else [])


def test_photos_no_page_may_show_are_counted_for_each_brand():
    """Rule R9: a photo shows only with a permission, a credit and a source link. None of these is made up here."""
    whole = {"url": CDN + "a.jpg", "permission": "Cleared", "credit": "Sample", "source_url": "https://example.com/p"}
    items = [{"handle": "one", "name": "One", "images": [CDN + "a.jpg", CDN + "b.jpg"]},
             {"handle": "two", "name": "Two", "images": [{**whole, "source_url": ""}]},
             {"handle": "three", "name": "Three", "images": [whole, {**whole, "permission": "Not cleared", "credit": ""}]}]
    _, rows = normalize.normalize_snippet(json.dumps(items), "sample-atelier")
    merged = [(row["field"], row["watch_count"], row["handle"]) for row in normalize._merged(rows) if row["kind"] == "hidden_photo"]
    assert merged == [("credit", 1, None), ("permission", 1, None), ("source_url", 2, None)]


# --- claims and prices -------------------------------------------------------------------------------------------------


@pytest.mark.parametrize(
    "text",
    ["It costs $4,200 new.", "About CHF 12,500.", "Listed at 12,500 CHF.", "Rs. 3,50,000 only.", "Around ₹3.5 lakh.",
     "The retail price of 8,000 was never changed.", "Priced at 12000 when new.", "€9 500 at launch.", "MSRP 4500.",
     "Yours for 12,500 €.", "12 500 £ at auction.", "12\u00a0500 €", "Fr. 12'500", "SFr 12'500", "12'500.- CHF",
     "12,500 Swiss francs", "Asking 45k.", "Priced at 45k.", "RRP 9,000."],
)
def test_a_quoted_price_is_found(text):
    assert claims.quotes_a_price(text) is True


@pytest.mark.parametrize(
    "text",
    ["Reference 5711 in steel.", "Water resistant to 300 m.", "Founded in 1839.", "A 42 mm case.",
     "Limited to 500 pieces.", "Beats at 28,800 vph with 70 hours in reserve.", "100% hand finished.", "", None,
     "An 18k rose gold case.", "Price on request for the 18k gold version.", "The asking price is on request."],
)
def test_an_ordinary_description_quotes_no_price(text):
    assert claims.quotes_a_price(text) is False


def test_claims_are_found_with_their_wording():
    found = claims.page_claims("Now 30% off, well below retail. We are an authorised dealer and it is in stock.")
    assert sorted(kind for kind, _ in found) == ["availability", "dealer", "percentage", "under_retail"]
    assert any("30% off" in wording for _, wording in found)
    assert claims.page_claims("A 100% hand-finished dial with 40% more reserve.") == []


def test_claim_rows_have_exactly_the_contract_columns():
    rows = claims.claim_rows("sample-atelier", "w1", "description", "Yours for $900, 10% under retail.")
    assert [sorted(row) for row in rows] == [sorted(claims.EXCEPTION_COLUMNS)] * len(rows)
    assert kinds(rows) == ["claim"]
    assert [row["reason"] for row in rows if row["field"] == "price_in_text"] == [claims.HOLD_TEXT]


# --- metaobject watches ------------------------------------------------------------------------------------------------


def test_a_metaobject_watch_becomes_a_snake_case_record_with_real_types():
    record, rows = metaobject(
        case_material="Steel", case_diameter_mm="40.5", power_reserve_h="70", year_introduced="2019",
        edition_type="Limited", production_status="In production", audience="Ladies", limited_to="50",
        complications=["Date", "Chronograph"], source_url="https://example.com/sa-1",
    )
    assert rows == []
    assert record == {
        "handle": "sample-atelier-ref-1", "source_handle": "sample-atelier-ref-1", "brand": "sample-atelier",
        "title": "Sample Chronograph", "reference": "SA-1", "case_material": "Steel", "case_diameter_mm": 40.5,
        "power_reserve_h": 70, "year_introduced": 2019, "edition_type": "limited", "production_status": "in_production",
        "audience": "ladies", "limited_to": 50, "complications": "Date, Chronograph",
        "source_url": "https://example.com/sa-1", "shopify_source": "metaobject", "shopify_visibility": "unknown",
        "hold_reasons": [], "images": [], "value_history": [], "price_points": [],
    }


def test_a_description_that_quotes_a_price_holds_the_watch():
    record, rows = metaobject(description="Sold new at CHF 9,000.")
    assert record["hold_reasons"] == [claims.HOLD_TEXT]
    assert record["description"] == "Sold new at CHF 9,000."
    assert [(row["kind"], row["field"]) for row in rows] == [("claim", "price_in_text")]


def test_a_text_with_a_claim_is_left_out_and_listed():
    record, rows = metaobject(description="30% under retail.", subtitle="In stock")
    assert "description" not in record and "subtitle" not in record
    assert kinds(rows) == ["claim"]


def test_status_badge_and_percentage_fields_never_reach_the_output():
    record, rows = metaobject(status="active", under_retail="true", percent="12", badge="Under retail", discount="5")
    text = json.dumps(record)
    for word in ("status\"", "under_retail", "percent\"", "badge", "discount"):
        assert word not in text
    assert record["shopify_visibility"] == "live"
    assert sorted(row["field"] for row in rows if row["kind"] == "claim") == ["badge", "discount", "percent", "under_retail"]


def test_a_value_without_its_source_link_is_dropped_and_listed():
    record, rows = metaobject(
        retail_price_usd="9000", source_url="not a link",
        estimate_low_usd="7000", estimate_high_usd="8000", estimate_date="2026-11-01", estimate_basis="Auction results",
        value_history={"2024": 7000},
    )
    for gone in ("retail_price_usd", "source_url", "estimate", "retail_source_url"):
        assert gone not in record
    assert record["value_history"] == []
    assert sorted(row["field"] for row in rows) == ["estimate", "retail_price", "source_url", "value_history"]


def test_a_sourced_estimate_history_and_price_point_are_kept():
    record, rows = metaobject(
        retail_price_usd="9000", retail_source_url="https://example.com/list",
        estimate_low_usd="7000", estimate_high_usd="8000.50", estimate_date="2026-11-01T00:00:00Z",
        estimate_basis="Dealer listings", estimate_sources=["https://example.com/a", "junk"],
        estimate_data_points="3", market_position="Below retail", note_scope="this reference",
        value_history={"2025": 7500, "2024": 7000}, value_history_source="https://example.com/history",
    )
    assert [(row["kind"], row["field"]) for row in rows] == [("dropped_value", "estimate_sources"), ("claim", "retail_position_label")]
    assert record["retail_price_usd"] == 9000
    assert record["estimate"] == {
        "low_usd": 7000, "high_usd": 8000.5, "date": "2026-11-01", "basis": "dealer_listings",
        "sources": ["https://example.com/a"], "data_points": 3, "position": "below", "scope": "reference",
    }
    assert record["value_history"] == [
        {"year": 2024, "usd": 7000, "source": "https://example.com/history"},
        {"year": 2025, "usd": 7500, "source": "https://example.com/history"},
    ]


def test_a_photo_is_fail_closed_and_must_be_a_shopify_file():
    record, rows = metaobject(images=[
        CDN + "a.jpg",
        {"url": CDN + "b.jpg", "alt": "Front", "credit": "Sample", "source_url": "https://example.com/p",
         "permission": "Public image credited"},
        "https://example.com/c.jpg",
    ])
    assert record["images"] == [
        {"url": CDN + "a.jpg", "permission": "not_cleared"},
        {"url": CDN + "b.jpg", "alt": "Front", "credit": "Sample", "source_url": "https://example.com/p",
         "permission": "public_credited"},
    ]
    assert [(row["kind"], row["field"]) for row in rows] == [
        ("dropped_value", "images"), ("hidden_photo", "credit"), ("hidden_photo", "permission"), ("hidden_photo", "source_url")]


def test_an_unknown_field_is_listed_not_lost():
    _, rows = metaobject(bezel="Ceramic")
    assert [(row["kind"], row["field"], row["watch_count"]) for row in rows] == [("unknown_field", "bezel", 1)]


@pytest.mark.parametrize("fields", [{"title": "", "reference": ""}, {"brand": "nobody"}])
def test_a_watch_that_cannot_be_named_or_placed_is_rejected(fields):
    record, rows = metaobject(**fields)
    assert record is None
    assert kinds(rows) == ["rejected_watch"]


def test_a_watch_with_no_title_is_named_by_its_reference():
    record, _ = metaobject(title="")
    assert record["title"] == "SA-1"


def test_a_price_point_is_attached_to_its_watch_or_listed(tmp_path):
    root = export(tmp_path)
    good = {"watch": "sample-atelier-ref-1", "kind": "auction", "amount": "700", "currency": "USD", "date": "2026-10-01",
            "source_url": "https://example.com/a"}
    points = [node("p1", good), node("p2", {**good, "currency": "CHF"}), node("p3", {**good, "watch": "nobody"})]
    (root / "metaobjects" / "zi_price_point.jsonl").write_text(
        "".join(json.dumps(row) + "\n" for row in points), encoding="utf-8"
    )
    result = normalize.normalise_export(root)
    assert result.records[0]["price_points"] == [
        {"kind": "auction", "amount_usd": 700, "date": "2026-10-01", "source_url": "https://example.com/a"}
    ]
    assert sorted(row["handle"] for row in result.rows if row["field"] == "price_point") == ["p2", "p3"]


# --- theme-file watches ------------------------------------------------------------------------------------------------

SNIPPET = """{%% comment %%}made-up data{%% endcomment %%}
{%% assign zi_brand = 'sample-forge' %%}
<script type="application/json">%s</script>
"""


def test_theme_file_watches_are_read_with_camel_case_names():
    data = [{"handle": "sample-forge-1", "name": "Field", "ref": "SF-1", "caseDiameterMm": 38, "retailPriceUSD": 100,
             "retailSourceUrl": "https://example.com/r"}]
    records, rows = normalize.normalize_snippet(SNIPPET % json.dumps(data), "sample-forge")
    assert rows == []
    assert records[0]["title"] == "Field" and records[0]["reference"] == "SF-1"
    assert records[0]["case_diameter_mm"] == 38 and records[0]["retail_price_usd"] == 100
    assert records[0]["shopify_source"] == "theme_file" and records[0]["brand"] == "sample-forge"


def test_a_theme_file_with_no_readable_data_is_listed():
    records, rows = normalize.normalize_snippet("{% assign zi_brand = 'sample-forge' %}", "sample-forge")
    assert records == []
    assert [(row["kind"], row["brand"]) for row in rows] == [("unreadable_file", "sample-forge")]


def test_a_theme_file_watch_without_a_usable_handle_is_rejected():
    records, rows = normalize.normalize_snippet(SNIPPET % json.dumps([{"name": "No handle"}]), "sample-forge")
    assert records == []
    assert kinds(rows) == ["rejected_watch"]


# --- brands and facts --------------------------------------------------------------------------------------------------


def test_a_brand_takes_only_catalogue_fields_under_camel_case_names():
    brand, rows = normalize.normalize_brand(
        node("sample-atelier", {"name": "Sample Atelier", "country": "Switzerland", "why_collectible": "Made up.",
                                "tier": "Atelier", "status": "active", "ads_excluded": "true",
                                "in_store_collection": "123"}),
        facts=[node("f1", {"brand": "sample-atelier", "label": "Founded", "value": "1900",
                           "source_url": "https://example.com/f"}),
               node("f2", {"brand": "sample-atelier", "label": "Workshop", "value": "Made-up town"})],
    )
    assert brand == {
        "handle": "sample-atelier", "name": "Sample Atelier", "sourceHandle": "sample-atelier",
        "shopifyVisibility": "live", "shopifySource": "metaobject", "country": "Switzerland",
        "whyCollectible": "Made up.", "inStoreCollectionId": "123", "tier": "Atelier",
        "facts": [{"statement": "Founded: 1900", "sourceUrl": "https://example.com/f"}],
    }
    assert sorted((row["kind"], row["field"]) for row in rows) == [
        ("dropped_value", "facts"), ("owner_field", "ads_excluded"), ("owner_field", "tier")
    ]


def test_patek_and_audemars_lose_the_in_store_collection_and_are_listed():
    brand, rows = normalize.normalize_brand(
        node("patek-philippe", {"name": "Patek Philippe", "in_store_collection": "9"}), facts=[]
    )
    assert "inStoreCollectionId" not in brand
    assert [(row["kind"], row["field"]) for row in rows] == [("dropped_value", "in_store_collection")]


# --- the whole export --------------------------------------------------------------------------------------------------


def export(tmp_path, *, snippet_watches=None):
    root = tmp_path / "export"
    (root / "metaobjects").mkdir(parents=True)
    (root / "theme" / "snippets").mkdir(parents=True)
    brands = [node("sample-atelier", {"name": "Sample Atelier", "status": "active"}, gid="gid://shopify/Metaobject/1"),
              node("sample-forge", {"name": "Sample Forge", "status": "draft"}),
              node("graham", {"name": "Graham"})]
    watches = [watch(brand="gid://shopify/Metaobject/1"), watch("graham-1", brand="graham")]
    for name, rows in (("zi_brand", brands), ("zi_watch", watches), ("zi_fact", [])):
        (root / "metaobjects" / f"{name}.jsonl").write_text(
            "".join(json.dumps(row) + "\n" for row in rows), encoding="utf-8"
        )
    data = snippet_watches if snippet_watches is not None else [
        {"handle": "sample-forge-1", "name": "Field"}, {"handle": "sample-atelier-ref-1", "name": "Copy"}
    ]
    (root / "theme" / "snippets" / "zi-data-sample-forge.liquid").write_text(SNIPPET % json.dumps(data), encoding="utf-8")
    (root / "theme" / "snippets" / "zi-data-unknown-house.liquid").write_text(
        SNIPPET % json.dumps([{"handle": "uh-1", "name": "Orphan"}]), encoding="utf-8"
    )
    (root / "manifest.json").write_text(json.dumps({"export_date": "2026-12-01"}), encoding="utf-8")
    return root


def test_the_whole_export_is_normalised(tmp_path):
    out = tmp_path / "out"
    assert normalize.main(["--export", str(export(tmp_path)), "--out", str(out)]) == 0

    brands = [json.loads(line) for line in (out / "brands.jsonl").read_text(encoding="utf-8").splitlines()]
    records = [json.loads(line) for line in (out / "records.jsonl").read_text(encoding="utf-8").splitlines()]
    with (out / "exceptions.csv").open(encoding="utf-8", newline="") as handle:
        rows = list(csv.DictReader(handle))

    assert [b["handle"] for b in brands] == ["sample-atelier", "sample-forge"]
    assert [(r["brand"], r["handle"], r["shopify_source"], r["shopify_visibility"]) for r in records] == [
        ("sample-atelier", "sample-atelier-ref-1", "metaobject", "live"),
        ("sample-forge", "sample-forge-1", "theme_file", "hidden"),
    ]
    found = {(row["kind"], row["brand"], row["watch_count"]) for row in rows}
    assert ("excluded_brand", "graham", "1") in found
    assert ("duplicate", "sample-forge", "1") in found
    assert ("rejected_watch", "unknown-house", "1") in found


def test_the_same_export_gives_the_same_bytes(tmp_path):
    root = export(tmp_path)
    for name in ("one", "two"):
        assert normalize.main(["--export", str(root), "--out", str(tmp_path / name)]) == 0
    for file in ("brands.jsonl", "records.jsonl", "exceptions.csv"):
        assert (tmp_path / "one" / file).read_bytes() == (tmp_path / "two" / file).read_bytes()


def test_a_folder_that_is_not_an_export_is_refused(tmp_path, capsys):
    assert normalize.main(["--export", str(tmp_path), "--out", str(tmp_path / "out")]) == 1
    assert "manifest.json" in capsys.readouterr().err
    assert not (tmp_path / "out").exists()


# --- formatted text ----------------------------------------------------------------------------------------------------


def rich(*blocks):
    return {"type": "root", "children": list(blocks)}


def paragraph(*words, kind="paragraph"):
    return {"type": kind, "children": [{"type": "text", "value": word} for word in words]}


def test_a_formatted_description_is_copied_as_plain_words():
    text = rich(paragraph("A steel ", "chronograph."),
                {"type": "list", "children": [paragraph("Hand wound.", kind="list-item")]})
    record, rows = metaobject(description=text)
    assert record["description"] == "A steel chronograph.\nHand wound."
    assert rows == []


def test_a_formatted_description_that_quotes_a_price_holds_the_watch():
    record, rows = metaobject(description=rich(paragraph("Sold new at CHF 9,000.")))
    assert record["hold_reasons"] == [claims.HOLD_TEXT]
    assert [(row["kind"], row["field"]) for row in rows] == [("claim", "price_in_text")]


@pytest.mark.parametrize("name", ["description", "edition_type", "source_url"])
def test_a_value_that_holds_no_words_is_listed_not_lost(name):
    record, rows = metaobject(**{name: {"surprise": "shape"}})
    assert name not in record
    assert [(row["kind"], row["field"]) for row in rows] == [("dropped_value", name)]


def test_a_true_or_false_where_words_belong_is_listed():
    data = [{"handle": "sample-forge-1", "name": "Field", "description": True}]
    records, rows = normalize.normalize_snippet(SNIPPET % json.dumps(data), "sample-forge")
    assert "description" not in records[0]
    assert [(row["kind"], row["field"]) for row in rows] == [("dropped_value", "description")]


def test_a_brand_keeps_formatted_text_and_lists_other_shapes():
    brand, rows = normalize.normalize_brand(
        node("sample-atelier", {"name": "Sample Atelier", "story": rich(paragraph("Made up.")),
                                "country": {"code": "CH"}}), facts=[]
    )
    assert brand["story"] == "Made up."
    assert [(row["kind"], row["field"]) for row in rows] == [("dropped_value", "country")]


# --- theme files that are partly broken --------------------------------------------------------------------------------


GOOD_LIST = json.dumps([{"handle": "sample-forge-1", "name": "Field"}])


def unreadable(rows):
    return [row for row in rows if row["kind"] == "unreadable_file"]


def test_a_broken_list_is_listed_with_its_line_and_the_good_one_is_still_read():
    text = SNIPPET % GOOD_LIST + SNIPPET % '[{"handle": "sample-forge-2", "name": "Dress",}]'
    records, rows = normalize.normalize_snippet(text, "sample-forge")
    assert [record["handle"] for record in records] == ["sample-forge-1"]
    line = text[: text.index("sample-forge-2")].count("\n") + 1
    assert [(row["brand"], row["value"]) for row in unreadable(rows)] == [("sample-forge", f"line {line}")]


def test_the_inside_of_a_broken_list_is_never_read_as_watches():
    broken = '[{"handle": "sample-forge-1", "name": "A ] bracket", "images": [{"url": "x"}]},]'
    records, rows = normalize.normalize_snippet(SNIPPET % broken, "sample-forge")
    assert records == []
    assert [row["kind"] for row in rows] == ["unreadable_file"]


def test_a_list_that_never_closes_does_not_hide_the_next_script():
    text = SNIPPET % '[{"handle": "sample-forge-2"}' + SNIPPET % GOOD_LIST
    records, rows = normalize.normalize_snippet(text, "sample-forge")
    assert [record["handle"] for record in records] == ["sample-forge-1"]
    assert len(unreadable(rows)) == 1


def test_an_entry_that_is_not_a_watch_does_not_lose_the_watches_beside_it():
    text = SNIPPET % json.dumps([{"handle": "sample-forge-1", "name": "Field"}, None])
    records, rows = normalize.normalize_snippet(text, "sample-forge")
    assert [record["handle"] for record in records] == ["sample-forge-1"]
    assert len(unreadable(rows)) == 1


# --- facts and price points that could be lost -------------------------------------------------------------------------


def with_nodes(root, kind, nodes):
    (root / "metaobjects" / f"{kind}.jsonl").write_text("".join(json.dumps(row) + "\n" for row in nodes), encoding="utf-8")
    return root


def test_every_fact_that_no_brand_used_is_listed(tmp_path):
    fact = {"label": "Founded", "value": "1900", "source_url": "https://example.com/f"}
    facts = [node("used", {**fact, "brand": "gid://shopify/Metaobject/1"}),
             node("unknown-brand", {**fact, "brand": "gid://shopify/Metaobject/999"}),
             node("no-brand", fact),
             node("excluded-brand", {**fact, "brand": "graham"})]
    result = normalize.normalise_export(with_nodes(export(tmp_path), "zi_fact", facts))
    assert [len(brand["facts"]) for brand in result.brands] == [1, 0]
    lost = {row["handle"]: (row["kind"], row["brand"], row["value"]) for row in result.rows if row["field"] == "facts"}
    assert lost == {
        "unknown-brand": ("dropped_value", None, "gid://shopify/Metaobject/999"),
        "no-brand": ("dropped_value", None, None),
        "excluded-brand": ("dropped_value", "graham", "graham"),
    }


def test_a_price_point_finds_its_watch_by_the_id_a_real_export_uses(tmp_path):
    watch_id = "gid://shopify/Metaobject/77"
    watches = [node("sample-atelier-ref-1", {"title": "Sample Chronograph", "brand": "sample-atelier"}, gid=watch_id)]
    good = {"watch": watch_id, "kind": "auction", "amount_usd": "700", "date": "2026-10-01",
            "source_url": "https://example.com/a"}
    root = with_nodes(export(tmp_path), "zi_watch", watches)
    with_nodes(root, "zi_price_point", [node("p1", good), node("p2", {**good, "date": "soon"})])
    result = normalize.normalise_export(root)
    record = next(record for record in result.records if record["handle"] == "sample-atelier-ref-1")
    assert [point["amount_usd"] for point in record["price_points"]] == [700]
    assert [(row["handle"], row["brand"]) for row in result.rows if row["field"] == "price_point"] == [
        ("p2", "sample-atelier")
    ]


# --- under-retail wording and the store's own flags --------------------------------------------------------------------


@pytest.mark.parametrize("text", ["Offered below RRP.", "Yours for less than retail.", "Well under the list price."])
def test_under_retail_wording_is_found(text):
    assert [kind for kind, _ in claims.page_claims(text)] == ["under_retail"]


@pytest.mark.parametrize("flag", ["excluded", "ads_excluded"])
def test_a_flag_the_store_sets_on_a_brand_is_listed(flag):
    brand, rows = normalize.normalize_brand(node("sample-atelier", {"name": "Sample Atelier", flag: "true"}), facts=[])
    assert brand is not None
    assert [(row["kind"], row["brand"], row["field"], row["value"]) for row in rows] == [
        ("owner_field", "sample-atelier", flag, "true")
    ]


def test_a_store_flag_that_is_off_is_not_listed():
    fields = {"name": "Sample Atelier", "excluded": "false", "ads_excluded": "false"}
    _, rows = normalize.normalize_brand(node("sample-atelier", fields), facts=[])
    assert rows == []


# --- a stray quote in a broken list ------------------------------------------------------------------------------------


ODD_QUOTE = '[{"handle":"sample-forge-2","name":"A 12" dial"}]'


@pytest.mark.parametrize(
    "text",
    [
        "<script>%s</script>\n<script>%s</script>\n" % (ODD_QUOTE, GOOD_LIST),
        "<script>%s</script>\n<p>made up</p>\n<script>%s</script>\n" % (ODD_QUOTE, GOOD_LIST),
        "<SCRIPT>%s</SCRIPT>\n<script>%s</script>\n" % (ODD_QUOTE, GOOD_LIST),
        '<script>[{"name":"x\\</script>\n<script>%s</script>\n' % GOOD_LIST,
        "%s\n%s\n" % (ODD_QUOTE, GOOD_LIST),
    ],
    ids=["next-script", "a-line-between", "capitals", "backslash-before-the-end-tag", "no-script-tags"],
)
def test_a_stray_quote_in_a_broken_list_does_not_hide_the_next_one(text):
    records, rows = normalize.normalize_snippet(text, "sample-forge")
    assert [record["handle"] for record in records] == ["sample-forge-1"]
    assert [row["kind"] for row in rows] == ["unreadable_file"]
