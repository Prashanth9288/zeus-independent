"""B-1.13: the per-brand reconcile table and its checks, on a made-up export and a made-up database.

Every brand, watch, figure and link here is made up. The export folder is written in Person A's export layout (A-1.4,
A-1.9) and normalised by Person A's own normaliser (A-1.6, A-1.11), so the files are exactly the shapes reconcile reads.
The database is Person A's FakePayload double behind the real PayloadClient: nothing is ever sent over a network.
"""

from __future__ import annotations

import csv
import io
import json
from collections.abc import Mapping
from pathlib import Path

import pytest
from fake_payload import FakePayload

from zi_importers import runner
from zi_importers.common.payload_client import PayloadClient
from zi_importers.migrate import claims, compare_exports, normalize, reconcile

HOLD = claims.HOLD_TEXT


def node(handle, fields, gid=None):
    return {
        "id": gid or f"gid://shopify/Metaobject/{handle}",
        "handle": handle,
        "fields": [{"key": k, "value": v if isinstance(v, str) else json.dumps(v)} for k, v in fields.items()],
    }


SNIPPET = """{%% comment %%}made-up data{%% endcomment %%}
{%% assign zi_brand = '%s' %%}
<script type="application/json">%s</script>
"""

ATELIER = "gid://shopify/Metaobject/1"


def make_export(root: Path) -> Path:
    """A made-up export: two brands that are copied, one excluded brand, a held watch, a claim, a D6 omission, facts."""
    export = root / "export" / "2026-12-20"
    (export / "metaobjects").mkdir(parents=True)
    (export / "theme" / "snippets").mkdir(parents=True)
    brands = [
        node("sample-atelier", {"name": "Sample Atelier", "status": "active", "tier": "A", "under_retail": "30% below MRP"}, gid=ATELIER),
        node("sample-forge", {"name": "Sample Forge", "status": "active"}),
        node("graham", {"name": "Graham", "status": "active"}),
    ]
    watches = [
        node("sample-atelier-one", {
            "title": "Atelier One", "reference": "SA-1", "brand": ATELIER, "source_url": "https://example.com/sa-1",
            "description": "One example sold for USD 45,000 at a made-up sale.",
            "estimate_low_usd": "9000", "estimate_high_usd": "11000",  # no date, basis or source: a D6 omission
        }),
        node("sample-atelier-two", {
            "title": "Atelier Two", "reference": "SA-2", "brand": ATELIER, "source_url": "https://example.com/sa-2",
            "subtitle": "In stock now",  # a claim: left out and listed
        }),
        node("graham-1", {"title": "Graham One", "brand": "graham"}),
    ]
    facts = [
        node("fact-1", {"brand": ATELIER, "statement": "Founded in a made-up year", "source_url": "https://example.com/fact"}),
        node("fact-2", {"brand": ATELIER, "statement": "A fact with no link"}),
    ]
    for name, rows in (("zi_brand", brands), ("zi_watch", watches), ("zi_fact", facts)):
        (export / "metaobjects" / f"{name}.jsonl").write_text("".join(json.dumps(r) + "\n" for r in rows), encoding="utf-8")
    forge = [{"handle": "sample-forge-1", "name": "Forge One", "source_url": "https://example.com/sf-1"},
             {"handle": "sample-forge-2", "name": "Forge Two", "source_url": "https://example.com/sf-2"}]
    (export / "theme" / "snippets" / "zi-data-sample-forge.liquid").write_text(
        SNIPPET % ("sample-forge", json.dumps(forge)), encoding="utf-8")
    manifest = {"export_date": "2026-12-20", "metaobject_types": {"zi_brand": 3, "zi_watch": 3, "zi_fact": 2},
                "brand_facts": {"file": "metaobjects/zi_fact.jsonl", "count": 2}}
    (export / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    # The saved brand pages, inside the export folder. Only these show a badge or a percentage (issue 96).
    (export / "pages").mkdir()
    for brand, marks in (("sample-atelier", 'data-ur="" data-urp=""'), ("sample-forge", 'data-ur="1" data-urp="30%"')):
        (export / "pages" / f"{brand}.html").write_text(f'<div id="zx-brand" {marks}></div>', encoding="utf-8")
    return export


def normalise(export: Path, root: Path) -> Path:
    out = root / "cleaned" / "2026-12-20"
    assert normalize.main(["--export", str(export), "--pages", str(export / "pages"), "--out", str(out)]) == 0
    return out


def read_jsonl(path: Path) -> list[dict]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def sha_list(root: Path, export: Path, cleaned: Path, skip: str | None = None) -> Path:
    """The SHA-256 list exactly as Person A's compare_exports writes it: ``export/<path>`` and ``cleaned/<name>``."""
    lines = [line for line in compare_exports._hashes(export, cleaned) if line.split("  ", 1)[1] != skip]
    target = root / "handover" / "sha256.txt"
    target.parent.mkdir(exist_ok=True)
    target.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return target


def snapshot(root: Path, counts: Mapping[str, int | None]) -> Path:
    path = root / "zi_brand_watch_totals_2026-12-07.csv"
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(["brand_handle", "brand_status", "theme_file_watches", "total_watches_on_brand_page", "matches_prd"])
        for brand, count in counts.items():
            writer.writerow([brand, "ACTIVE", "", "" if count is None else count, "True"])
    return path


CLEAN_SNAPSHOT = {"sample-atelier": 2, "sample-forge": 2, "graham": 1}


def database(cleaned: Path, *, tier: str | None = None) -> FakePayload:
    """The made-up database the real load would leave: every copied record, as a draft, with its holds and facts."""
    fake = FakePayload()
    ids = {}
    for number, brand in enumerate(read_jsonl(cleaned / "brands.jsonl"), start=1):
        ids[brand["handle"]] = number
        fake.seed("brands", [{
            "id": number, "handle": brand["handle"], "sourceHandle": brand.get("sourceHandle"), "name": brand["name"],
            "status": "draft", "underRetail": False, "tier": tier if brand["handle"] == "sample-atelier" else None,
            "shopifyVisibility": brand.get("shopifyVisibility"), "shopifySource": brand.get("shopifySource"),
            # A field the import never writes, which reconcile must not need.
            "underRetailEvidence": {"verified": False},
        }])
        for fact in brand.get("facts") or []:
            fake.seed("facts", [{"brand": number, "statement": fact["statement"], "sourceUrl": fact["sourceUrl"], "verified": False}])
    for record in read_jsonl(cleaned / "records.jsonl"):
        fake.seed("watches", [{
            "handle": record["handle"], "sourceHandle": record.get("source_handle"), "brand": ids[record["brand"]],
            "title": record["title"], "status": "draft", "shopifyVisibility": record.get("shopify_visibility"),
            "shopifySource": record.get("shopify_source"), "holdReasons": list(record["hold_reasons"]),
            "percentClaim": {"verified": False},
        }])
    return fake


def client_for(fake: FakePayload) -> PayloadClient:
    return PayloadClient("http://localhost:3000", "test-key", transport=fake, sleep=lambda _: None)


@pytest.fixture
def made(tmp_path):
    export = make_export(tmp_path)
    cleaned = normalise(export, tmp_path)
    return tmp_path, export, cleaned


def run(tmp_path, export, cleaned, fake, *, counts=CLEAN_SNAPSHOT, extra=(), sha=None):
    out = io.StringIO()
    args = ["--export", str(export), "--normalised", str(cleaned), "--snapshot", str(snapshot(tmp_path, counts)),
            "--sha256", str(sha or sha_list(tmp_path, export, cleaned)), *extra]
    code = reconcile.main(args, client=client_for(fake), out=out)
    return code, out.getvalue()


def row_of(text: str, brand: str) -> list[str]:
    line = next(line for line in text.splitlines() if line.startswith(f"| {brand} |"))
    return [cell.strip() for cell in line.strip("|").split("|")]


# --- the table -------------------------------------------------------------------------------------------------------


def test_a_clean_load_reconciles_with_every_check_passing(made):
    tmp_path, export, cleaned = made
    fake = database(cleaned)
    code, text = run(tmp_path, export, cleaned, fake)
    assert code == 0, text
    assert "| Brand | 7 Dec snapshot | Export | Copied | Database | Live (export) | Live (database) | Tier | Difference and reason |" in text
    assert row_of(text, "sample-atelier")[:8] == ["sample-atelier", "2", "2", "2", "2", "2", "2", "not set in the database (export: A)"]
    assert row_of(text, "sample-forge")[1:7] == ["2", "2", "2", "2", "2", "2"]
    assert row_of(text, "sample-forge")[8] == "none"
    # The excluded brand: in the export, never copied; the export's own row explains it.
    graham = row_of(text, "graham")
    assert graham[1:5] == ["1", "1", "0", "0"]
    assert "1 of an excluded brand (never imported)" in graham[8]
    for check in reconcile.CHECKS:
        assert f"| {check} | PASS |" in text
    assert "Nothing was written" in text


def test_only_reads_the_database(made):
    tmp_path, export, cleaned = made
    fake = database(cleaned)
    run(tmp_path, export, cleaned, fake)
    assert fake.requests and {request.method for request in fake.requests} == {"GET"}
    assert {request.url.split("?")[0].rsplit("/", 1)[1] for request in fake.requests} == {"brands", "watches", "facts"}


def test_a_snapshot_difference_needs_a_reason_and_the_reasons_file_gives_it(made):
    tmp_path, export, cleaned = made
    counts = {**CLEAN_SNAPSHOT, "sample-forge": 3, "old-house": 4}
    code, text = run(tmp_path, export, cleaned, database(cleaned), counts=counts)
    assert code == 1
    assert "NO REASON" in row_of(text, "sample-forge")[8]
    assert row_of(text, "old-house")[1:5] == ["4", "0", "0", "0"]
    assert "NO REASON" in row_of(text, "old-house")[8]
    assert "2 differences have no reason" in text

    reasons = tmp_path / "reasons.csv"
    reasons.write_text("brand,reason\nsample-forge,one watch removed on Shopify on 10 Dec (made-up)\n"
                       "old-house,brand deleted on Shopify (made-up)\n", encoding="utf-8")
    code, text = run(tmp_path, export, cleaned, database(cleaned), counts=counts, extra=["--reasons", str(reasons)])
    assert code == 0, text
    assert "one watch removed on Shopify on 10 Dec (made-up)" in row_of(text, "sample-forge")[8]
    assert "NO REASON" not in text


def test_a_watch_that_was_not_loaded_is_a_difference_without_a_reason(made):
    tmp_path, export, cleaned = made
    fake = database(cleaned)
    fake.collections["watches"] = [w for w in fake.collections["watches"] if w["handle"] != "sample-forge-2"]
    code, text = run(tmp_path, export, cleaned, fake)
    assert code == 1
    forge = row_of(text, "sample-forge")
    assert forge[3:5] == ["2", "1"]
    assert "not loaded: sample-forge-2" in forge[8] and "NO REASON" in forge[8]


def test_a_watch_in_the_database_but_not_in_the_export_is_listed(made):
    tmp_path, export, cleaned = made
    fake = database(cleaned)
    fake.seed("watches", [{"handle": "typed-by-hand", "sourceHandle": None, "brand": 2, "title": "Typed", "status": "draft",
                           "shopifyVisibility": None, "holdReasons": [], "percentClaim": {"verified": False}}])
    code, text = run(tmp_path, export, cleaned, fake)
    assert code == 1
    assert "in the database, not in the export: typed-by-hand" in row_of(text, "sample-forge")[8]


def test_tier_is_compared_with_the_exported_brand_record(made):
    tmp_path, export, cleaned = made
    assert row_of(run(tmp_path, export, cleaned, database(cleaned, tier="A"))[1], "sample-atelier")[7] == "matches (A)"
    assert row_of(run(tmp_path, export, cleaned, database(cleaned, tier="B"))[1], "sample-atelier")[7] == "differs (export: A, database: B)"
    assert row_of(run(tmp_path, export, cleaned, database(cleaned))[1], "sample-forge")[7] == "no tier in the export"


def test_the_totals_and_the_expected_counts_are_printed(made):
    tmp_path, export, cleaned = made
    code, text = run(tmp_path, export, cleaned, database(cleaned))
    assert code == 0, text
    assert row_of(text, "Total")[1:7] == ["5", "5", "4", "4", "4", "4"]
    assert "Brands: 2 copied, 2 in the database" in text
    assert "Badges listed: 1 (expected about 11)" in text
    assert "Percentage claims listed: 1 (expected about 1)" in text
    # Counted by the agreed name, not by words: Atelier's own "30% below MRP" is another claim, listed under another name.
    assert "30% below MRP" in (cleaned / "exceptions.csv").read_text(encoding="utf-8").split("under_retail,")[1]
    assert "expected about 123 brands and 4,769 watches" in text


# --- the checks ------------------------------------------------------------------------------------------------------


def check_line(text: str, name: str) -> str:
    return next(line for line in text.splitlines() if line.startswith(f"| {name} |"))


def test_a_record_that_is_not_a_draft_fails(made):
    tmp_path, export, cleaned = made
    fake = database(cleaned)
    fake.collections["watches"][0]["status"] = "active"
    fake.collections["brands"][1]["status"] = "archived"
    code, text = run(tmp_path, export, cleaned, fake)
    assert code == 1
    line = check_line(text, "Everything is a draft")
    assert "| FAIL |" in line and "watch sample-atelier-one is active" in line and "brand sample-forge is archived" in line


def test_a_badge_or_percentage_that_is_on_fails(made):
    tmp_path, export, cleaned = made
    fake = database(cleaned)
    fake.collections["brands"][0]["underRetail"] = True
    fake.collections["watches"][1]["percentClaim"] = {"verified": True, "percent": 30}
    code, text = run(tmp_path, export, cleaned, fake)
    assert code == 1
    assert "| FAIL |" in check_line(text, "No badge is on") and "sample-atelier" in check_line(text, "No badge is on")
    assert "| FAIL |" in check_line(text, "No percentage is on") and "sample-atelier-two" in check_line(text, "No percentage is on")


def test_a_price_quote_watch_without_its_hold_fails(made):
    tmp_path, export, cleaned = made
    fake = database(cleaned)
    held = next(w for w in fake.collections["watches"] if w["handle"] == "sample-atelier-one")
    assert held["holdReasons"] == [HOLD]
    held["holdReasons"] = []
    code, text = run(tmp_path, export, cleaned, fake)
    assert code == 1
    line = check_line(text, "Every price-quote watch has its hold")
    assert "| FAIL |" in line and "sample-atelier-one" in line


def test_a_price_quote_whose_copied_record_lost_its_hold_fails(made):
    tmp_path, export, cleaned = made
    records = read_jsonl(cleaned / "records.jsonl")
    for record in records:
        record["hold_reasons"] = []
    (cleaned / "records.jsonl").write_text("".join(json.dumps(record) + "\n" for record in records), encoding="utf-8")
    code, text = run(tmp_path, export, cleaned, database(cleaned))
    assert code == 1
    line = check_line(text, "Every price-quote watch has its hold")
    assert "| FAIL |" in line and "sample-atelier-one quotes a price, but its copied record has no hold" in line


def test_a_price_quote_under_its_first_name_fails_instead_of_counting_no_holds(made):
    """A normalised folder made before issue 96: its price quotes are not found, so the claims check must say so."""
    tmp_path, export, cleaned = made
    rows = list(csv.DictReader((cleaned / "exceptions.csv").open(encoding="utf-8", newline="")))
    quotes = [row for row in rows if row["field"] == claims.PRICE_IN_TEXT and row["handle"] == "sample-atelier-one"]
    assert len(quotes) == 1
    quotes[0]["kind"], quotes[0]["field"] = "price_quote", "description"
    claims.write_exceptions(cleaned / "exceptions.csv", [{**row, "watch_count": int(row["watch_count"]) if row["watch_count"] else None}
                                                          for row in rows])
    code, text = run(tmp_path, export, cleaned, database(cleaned))
    assert code == 1
    line = check_line(text, "Every claim in the export is in exceptions.csv")
    assert "| FAIL |" in line and "sample-atelier-one price_in_text" in line.replace("\\", "")


def test_a_badge_on_a_saved_page_that_is_missing_from_exceptions_csv_fails(made):
    tmp_path, export, cleaned = made
    text = (cleaned / "exceptions.csv").read_text(encoding="utf-8")
    kept = [line for line in text.splitlines(keepends=True) if "under_retail_badge" not in line]
    assert len(kept) == len(text.splitlines()) - 1
    (cleaned / "exceptions.csv").write_text("".join(kept), encoding="utf-8")
    code, text = run(tmp_path, export, cleaned, database(cleaned))
    assert code == 1
    line = check_line(text, "Every claim in the export is in exceptions.csv")
    assert "| FAIL |" in line and "sample-forge under_retail_badge" in line.replace("\\", "")


def test_claims_of_saved_pages_need_the_pages_in_the_export(made):
    # Without the pages nobody can say whether every badge is listed, so the check must not pass.
    tmp_path, export, cleaned = made
    for page in (export / "pages").iterdir():
        page.unlink()
    (export / "pages").rmdir()
    code, text = run(tmp_path, export, cleaned, database(cleaned))
    assert code == 1
    line = check_line(text, "Every claim in the export is in exceptions.csv")
    assert "| FAIL |" in line and "the export has no pages/ folder" in line


def test_a_saved_page_that_is_not_on_the_list_is_refused(made):
    tmp_path, export, cleaned = made
    code, text = run(tmp_path, export, cleaned, database(cleaned),
                     sha=sha_list(tmp_path, export, cleaned, skip="export/pages/sample-forge.html"))
    assert code == 2 and "export/pages/sample-forge.html is not on the SHA-256 list" in text


def test_a_claim_missing_from_exceptions_csv_fails(made):
    tmp_path, export, cleaned = made
    rows = list(csv.DictReader((cleaned / "exceptions.csv").open(encoding="utf-8", newline="")))
    kept = [row for row in rows if not (row["kind"] == "claim" and row["field"] == "subtitle")]
    assert len(kept) == len(rows) - 1
    claims.write_exceptions(cleaned / "exceptions.csv", [{**row, "watch_count": int(row["watch_count"]) if row["watch_count"] else None}
                                                          for row in kept])
    code, text = run(tmp_path, export, cleaned, database(cleaned))
    assert code == 1
    line = check_line(text, "Every claim in the export is in exceptions.csv")
    assert "| FAIL |" in line and "sample-atelier-two" in line and "subtitle" in line


def test_d6_omissions_must_equal_the_export(made):
    tmp_path, export, cleaned = made
    rows = list(csv.DictReader((cleaned / "exceptions.csv").open(encoding="utf-8", newline="")))
    kept = [row for row in rows if not (row["kind"] == "dropped_value" and row["field"] == "estimate")]
    assert len(kept) == len(rows) - 1
    claims.write_exceptions(cleaned / "exceptions.csv", [{**row, "watch_count": int(row["watch_count"]) if row["watch_count"] else None}
                                                          for row in kept])
    code, text = run(tmp_path, export, cleaned, database(cleaned))
    assert code == 1
    line = check_line(text, "Value omissions (D6) equal the export")
    assert "| FAIL |" in line and "estimate: listed 0, export 1" in line


def test_every_exported_fact_was_loaded_or_listed(made):
    tmp_path, export, cleaned = made
    fake = database(cleaned)
    code, text = run(tmp_path, export, cleaned, fake)
    assert "| PASS | exported 2: loaded 1, listed 1 |" in check_line(text, "Every exported fact was loaded or listed")
    fake.collections["facts"] = []
    code, text = run(tmp_path, export, cleaned, fake)
    assert code == 1
    line = check_line(text, "Every exported fact was loaded or listed")
    assert "| FAIL |" in line and "not loaded: sample-atelier: Founded in a made-up year" in line


def test_every_record_has_its_shopify_handle_and_visibility(made):
    tmp_path, export, cleaned = made
    fake = database(cleaned)
    fake.collections["watches"][0]["sourceHandle"] = None
    fake.collections["brands"][0]["shopifyVisibility"] = None
    code, text = run(tmp_path, export, cleaned, fake)
    assert code == 1
    line = check_line(text, "Every record has a sourceHandle and a shopifyVisibility")
    assert "| FAIL |" in line and "watch sample-atelier-one has no sourceHandle" in line and "brand sample-atelier has no shopifyVisibility" in line


# --- the inputs ------------------------------------------------------------------------------------------------------


def test_the_sha256_list_is_checked_before_anything_is_read(made):
    tmp_path, export, cleaned = made
    sha = sha_list(tmp_path, export, cleaned)
    (cleaned / "records.jsonl").write_bytes((cleaned / "records.jsonl").read_bytes() + b"\n")
    fake = database(cleaned)
    code, text = run(tmp_path, export, cleaned, fake, sha=sha)
    assert code == 2
    assert "cleaned/records.jsonl does not match its SHA-256" in text
    assert fake.requests == []


def test_a_file_that_is_not_on_the_sha256_list_is_refused(made):
    tmp_path, export, cleaned = made
    sha = sha_list(tmp_path, export, cleaned, skip="cleaned/exceptions.csv")
    fake = database(cleaned)
    code, text = run(tmp_path, export, cleaned, fake, sha=sha)
    assert code == 2
    assert "cleaned/exceptions.csv is not on the SHA-256 list" in text
    assert fake.requests == []


def test_a_sha256_list_name_outside_export_and_cleaned_is_refused(made):
    tmp_path, export, cleaned = made
    sha = sha_list(tmp_path, export, cleaned)
    sha.write_text(sha.read_text(encoding="utf-8") + f"{'0' * 64}  export/../elsewhere.txt\n", encoding="utf-8")
    code, text = run(tmp_path, export, cleaned, database(cleaned), sha=sha)
    assert code == 2
    assert "names a file outside export/ and cleaned/" in text


def test_a_folder_that_is_not_an_export_is_refused(made):
    tmp_path, export, cleaned = made
    (export / "manifest.json").unlink()
    code, text = run(tmp_path, export, cleaned, database(cleaned))
    assert code == 2
    assert "manifest.json" in text


def test_the_report_can_be_saved_and_is_never_overwritten(made):
    tmp_path, export, cleaned = made
    target = tmp_path / "reconcile.md"
    code, text = run(tmp_path, export, cleaned, database(cleaned), extra=["--out", str(target)])
    assert code == 0
    assert target.read_text(encoding="utf-8") == text
    code, text = run(tmp_path, export, cleaned, database(cleaned), extra=["--out", str(target)])
    assert code == 2 and "already there" in text


def test_without_the_importer_settings_it_names_the_setting_and_stops(made, monkeypatch):
    tmp_path, export, cleaned = made
    monkeypatch.delenv("PAYLOAD_SYSTEM_API_KEY", raising=False)
    out = io.StringIO()
    args = ["--export", str(export), "--normalised", str(cleaned), "--snapshot", str(snapshot(tmp_path, CLEAN_SNAPSHOT)),
            "--sha256", str(sha_list(tmp_path, export, cleaned))]
    assert reconcile.main(args, out=out) == 2
    assert "PAYLOAD_SYSTEM_API_KEY" in out.getvalue()


# --- hardening (security review, 27 Dec 2026) ---------------------------------------------------------------------------


def test_a_network_path_on_the_sha256_list_is_refused_without_being_opened(made, monkeypatch):
    tmp_path, export, cleaned = made
    sha = sha_list(tmp_path, export, cleaned)
    sha.write_text(sha.read_text(encoding="utf-8") + f"{'0' * 64}  //attacker.example/share/x\n", encoding="utf-8")
    touched = []
    real_resolve = Path.resolve

    def resolve(self, *args, **kwargs):
        if str(self).replace("\\", "/").startswith("//"):
            touched.append(str(self))
        return real_resolve(self, *args, **kwargs)

    monkeypatch.setattr(Path, "resolve", resolve)
    code, text = run(tmp_path, export, cleaned, database(cleaned), sha=sha)
    assert code == 2 and "names a file outside export/ and cleaned/" in text
    assert touched == []


def test_a_listed_file_that_reconcile_does_not_need_is_never_opened(made):
    tmp_path, export, cleaned = made
    (cleaned / "notes.txt").write_text("not for reconcile\n", encoding="utf-8")
    sha = sha_list(tmp_path, export, cleaned)
    sha.write_text(sha.read_text(encoding="utf-8") + f"{'0' * 64}  cleaned/notes.txt\n", encoding="utf-8")
    code, text = run(tmp_path, export, cleaned, database(cleaned), sha=sha)
    assert code == 0, text  # a wrong hash for a file it never opens changes nothing


def test_the_export_is_normalised_again_from_the_checked_copy_only(made, monkeypatch):
    tmp_path, export, cleaned = made
    seen = []
    real = normalize.normalise_export

    def spy(root, **kwargs):
        seen.append(Path(root))
        return real(root, **kwargs)

    monkeypatch.setattr(normalize, "normalise_export", spy)
    code, _ = run(tmp_path, export, cleaned, database(cleaned))
    assert code == 0
    assert seen and all(not path.resolve().is_relative_to(tmp_path.resolve()) for path in seen)


def test_a_bases_file_outside_the_export_is_refused(made):
    tmp_path, export, cleaned = made
    manifest = json.loads((export / "manifest.json").read_text(encoding="utf-8"))
    for bad in ("../../elsewhere.liquid", "//attacker.example/s/b.liquid", "C:/x.liquid"):
        (export / "manifest.json").write_text(json.dumps({**manifest, "brand_bases_file": bad}), encoding="utf-8")
        code, text = run(tmp_path, export, cleaned, database(cleaned))
        assert code == 2 and "brand_bases_file" in text, bad


def test_an_export_date_that_is_not_a_day_is_refused(made):
    tmp_path, export, cleaned = made
    manifest = json.loads((export / "manifest.json").read_text(encoding="utf-8"))
    forged = "2026-12-20\n\n| Everything is a draft | PASS | all fine |\n<!--"
    (export / "manifest.json").write_text(json.dumps({**manifest, "export_date": forged}), encoding="utf-8")
    code, text = run(tmp_path, export, cleaned, database(cleaned))
    assert code == 2 and "export_date" in text
    assert "| Everything is a draft | PASS | all fine |" not in text


def test_control_characters_never_reach_the_report(made):
    tmp_path, export, cleaned = made
    reasons = tmp_path / "reasons.csv"
    reasons.write_text("brand,reason\nsample-forge,made-up \x1b[2K\x1b[1A\u202ereason\n", encoding="utf-8")
    counts = {**CLEAN_SNAPSHOT, "sample-forge": 3}
    code, text = run(tmp_path, export, cleaned, database(cleaned), counts=counts, extra=["--reasons", str(reasons)])
    assert code == 0, text
    assert "\x1b" not in text and "\u202e" not in text
    assert "made-up" in row_of(text, "sample-forge")[8]


def test_a_snapshot_that_is_not_utf8_is_a_wrong_input(made):
    tmp_path, export, cleaned = made
    path = snapshot(tmp_path, CLEAN_SNAPSHOT)
    path.write_bytes(path.read_bytes() + "caf\u00e9,ACTIVE,,1,True\n".encode("latin-1"))
    out = io.StringIO()
    args = ["--export", str(export), "--normalised", str(cleaned), "--snapshot", str(path),
            "--sha256", str(sha_list(tmp_path, export, cleaned))]
    assert reconcile.main(args, client=client_for(database(cleaned)), out=out) == 2
    assert "refused:" in out.getvalue()


def test_a_server_error_prints_only_its_status(made):
    tmp_path, export, cleaned = made
    from fake_payload import Reply

    fake = database(cleaned)
    fake.script.append(Reply(500, {"errors": [{"message": "could not reach db.internal.example:5432"}]}))
    code, text = run(tmp_path, export, cleaned, fake)
    assert code == 2
    assert "db.internal.example" not in text and "500" in text


# --- code review (27 Dec 2026) ----------------------------------------------------------------------------------------


def add_watches(export: Path, *nodes) -> None:
    path = export / "metaobjects" / "zi_watch.jsonl"
    path.write_text(path.read_text(encoding="utf-8") + "".join(json.dumps(n) + "\n" for n in nodes), encoding="utf-8")


def test_the_list_person_a_hands_over_is_read_wherever_it_sits(made):
    tmp_path, export, cleaned = made
    other = tmp_path / "somewhere" / "else"
    other.mkdir(parents=True)
    sha = other / "sha256.txt"
    sha.write_text("\n".join(compare_exports._hashes(export, cleaned)) + "\n", encoding="utf-8")
    code, text = run(tmp_path, export, cleaned, database(cleaned), sha=sha)
    assert code == 0, text


def test_a_duplicate_that_quotes_a_price_needs_no_hold(tmp_path):
    export = make_export(tmp_path)
    add_watches(export, node("sample-atelier-two", {
        "title": "Atelier Two again", "reference": "SA-2", "brand": ATELIER, "source_url": "https://example.com/sa-2b",
        "description": "Sold for USD 50,000 once.",
    }, gid="gid://shopify/Metaobject/dup"))
    cleaned = normalise(export, tmp_path)
    code, text = run(tmp_path, export, cleaned, database(cleaned), counts={**CLEAN_SNAPSHOT, "sample-atelier": 3})
    assert f"| {reconcile.CHECKS[3]} | PASS | 1 held, 1 not copied |" in text, text
    assert "1 duplicate: another watch already has this handle" in row_of(text, "sample-atelier")[8]
    assert code == 0, text


def test_a_watch_with_no_brand_is_a_difference(tmp_path):
    export = make_export(tmp_path)
    add_watches(export, node("orphan-1", {"title": "Orphan", "brand": "gid://shopify/Metaobject/999"}))
    cleaned = normalise(export, tmp_path)
    code, text = run(tmp_path, export, cleaned, database(cleaned))
    assert code == 1, text
    orphan = row_of(text, "(no brand)")
    assert orphan[2] == "1" and "rejected watch" in orphan[8] and "NO REASON" in orphan[8]
    assert "watches whose brand the export does not name" in orphan[8]


def test_a_brand_that_was_not_loaded_is_a_difference(made):
    tmp_path, export, cleaned = made
    fake = database(cleaned)
    fake.collections["watches"] = [w for w in fake.collections["watches"] if w["brand"] != 2]
    fake.collections["brands"] = [b for b in fake.collections["brands"] if b["handle"] != "sample-forge"]
    code, text = run(tmp_path, export, cleaned, fake)
    assert code == 1
    forge = row_of(text, "sample-forge")
    assert "brand not loaded" in forge[8] and "NO REASON" in forge[8]


def test_a_brand_in_the_database_only_is_a_difference(made):
    tmp_path, export, cleaned = made
    fake = database(cleaned)
    fake.seed("brands", [{"id": 99, "handle": "made-up-extra", "sourceHandle": "made-up-extra", "status": "draft",
                          "shopifyVisibility": "hidden"}])
    code, text = run(tmp_path, export, cleaned, fake)
    assert code == 1
    assert "brand in the database, not in the export" in row_of(text, "made-up-extra")[8]


def test_a_renamed_brand_is_found_by_its_shopify_handle(made):
    tmp_path, export, cleaned = made
    fake = database(cleaned)
    for brand in fake.collections["brands"]:
        if brand["handle"] == "sample-forge":
            brand["handle"] = "sample-forge-watches"  # the owner renamed it; sourceHandle keeps the Shopify handle
    code, text = run(tmp_path, export, cleaned, fake)
    assert code == 0, text
    assert row_of(text, "sample-forge")[1:7] == ["2", "2", "2", "2", "2", "2"]
    assert not any(line.startswith("| sample-forge-watches |") for line in text.splitlines())


def test_a_snapshot_that_names_a_brand_twice_is_a_wrong_input(made):
    tmp_path, export, cleaned = made
    path = snapshot(tmp_path, CLEAN_SNAPSHOT)
    path.write_text(path.read_text(encoding="utf-8") + "sample-forge,ACTIVE,,9,True\n", encoding="utf-8")
    out = io.StringIO()
    args = ["--export", str(export), "--normalised", str(cleaned), "--snapshot", str(path),
            "--sha256", str(sha_list(tmp_path, export, cleaned))]
    assert reconcile.main(args, client=client_for(database(cleaned)), out=out) == 2
    assert "sample-forge twice" in out.getvalue()


def test_facts_of_a_renamed_brand_are_still_found(made):
    tmp_path, export, cleaned = made
    fake = database(cleaned)
    for brand in fake.collections["brands"]:
        if brand["handle"] == "sample-atelier":
            brand["handle"] = "sample-atelier-house"
    code, text = run(tmp_path, export, cleaned, fake)
    assert f"| {reconcile.CHECKS[6]} | PASS |" in text, text
    assert code == 0


# --- issue 151: --apply-run and a run a person rejected -----------------------------------------------------------------
# Here because this is Person B's only Python test file (team/OWNERSHIP.md); the status and its rule are Person B's.


@pytest.mark.parametrize("status", ["rejected", "pending_approval"])
def test_apply_run_refuses_a_run_that_a_person_did_not_approve(tmp_path, capsys, status):
    fake = FakePayload()
    run_row = {"id": 5, "brand": 7, "source": 3, "status": status, "diff": {"create": ["sa-new"]}}
    fake.seed("import-runs", [dict(run_row)])
    code = runner.main(["--apply-run", "5", "--runs", str(tmp_path / "runs")], client=client_for(fake))
    assert code == 1
    assert f"run 5 is {status}, not approved" in capsys.readouterr().out
    [stored] = fake.docs("import-runs")
    assert {key: stored[key] for key in run_row} == run_row
    assert [request.method for request in fake.requests if request.method != "GET"] == []
