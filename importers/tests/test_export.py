"""A-1.4: the export runner. It reads the live store through the reader and writes data/export/<date>/ ; here the store is
a made-up sample behind mocked HTTP, and the "data" folder is a temporary one."""

import io
import json
import logging
from pathlib import Path

import pytest

from fake_shopify import CLIENT_ID, CLIENT_SECRET, SHOP, TOKEN, FakeShopify, load_store
from zi_importers.common.shopify_reader import HttpResponse, ShopifyError, ShopifyReader, assert_read_only
from zi_importers.migrate import export

DAY = "2026-12-15"
ENV = {"SHOPIFY_SHOP": SHOP, "SHOPIFY_CLIENT_ID": CLIENT_ID, "SHOPIFY_CLIENT_SECRET": CLIENT_SECRET}


def reader_for(fake: FakeShopify) -> ShopifyReader:
    return ShopifyReader(SHOP, CLIENT_ID, CLIENT_SECRET, transport=fake.transport, sleep=lambda _s: None)


def run(tmp_path: Path, fake: FakeShopify | None = None, **options) -> tuple[export.ExportResult, FakeShopify]:
    fake = fake or FakeShopify()
    return export.run_export(reader_for(fake), tmp_path / "export", DAY, **options), fake


def tree(folder: Path) -> dict[str, bytes]:
    return {p.relative_to(folder).as_posix(): p.read_bytes() for p in sorted(folder.rglob("*")) if p.is_file()}


# --- what is written ---------------------------------------------------------------------------------------------


def test_it_writes_the_documented_folder(tmp_path):
    result, _ = run(tmp_path)
    folder = tmp_path / "export" / DAY
    assert result.folder == folder
    assert sorted(tree(folder)) == [
        "images.json",
        "manifest.json",
        "metaobjects/zi_brand.jsonl",
        "metaobjects/zi_fact.jsonl",
        "metaobjects/zi_price_point.jsonl",
        "metaobjects/zi_watch.jsonl",
        "theme/sections/zi-brand.liquid",
        "theme/snippets/zi-data-sample-atelier.liquid",
        "theme/snippets/zi-data-sample-forge.liquid",
        "theme/snippets/zi-data-sample-works.liquid",
    ]


def test_theme_files_are_written_byte_for_byte_and_only_the_wanted_ones(tmp_path):
    store = load_store()
    store["theme_files"]["snippets/zi-data-sample-forge.liquid"] = "{% assign a = 1 %}\r\n{% assign b = 'é' %}\r\n"
    run(tmp_path, FakeShopify(store))
    folder = tmp_path / "export" / DAY / "theme"
    assert (folder / "snippets" / "zi-data-sample-forge.liquid").read_bytes() == "{% assign a = 1 %}\r\n{% assign b = 'é' %}\r\n".encode()
    assert (folder / "sections" / "zi-brand.liquid").read_text(encoding="utf-8") == store["theme_files"]["sections/zi-brand.liquid"]
    for unwanted in ("snippets/other.liquid", "layout/theme.liquid", "sections/zi-watch.liquid"):
        assert not (folder / unwanted).exists()


def test_every_zi_metaobject_type_is_written_one_record_per_line_and_other_types_are_left_alone(tmp_path):
    run(tmp_path)
    folder = tmp_path / "export" / DAY / "metaobjects"
    store = load_store()
    assert not (folder / "designer.jsonl").exists()
    for kind, records in store["metaobjects"].items():
        lines = (folder / f"{kind}.jsonl").read_text(encoding="utf-8").splitlines()
        assert [json.loads(line) for line in lines] == sorted(records, key=lambda r: (r["handle"], r["id"]))
    watch = json.loads((folder / "zi_watch.jsonl").read_text(encoding="utf-8").splitlines()[0])
    assert {f["key"] for f in watch["fields"]} == {"title", "reference", "brand"}


def test_every_record_is_asked_whether_it_is_published():
    """Issue 96, part 2: without the question every record would arrive as "unknown"."""
    assert "capabilities { publishable { status } }" in export.METAOBJECTS


def test_the_brand_fact_records_are_the_zi_fact_metaobjects_and_the_manifest_says_where(tmp_path):
    run(tmp_path)
    manifest = json.loads((tmp_path / "export" / DAY / "manifest.json").read_text(encoding="utf-8"))
    assert manifest["brand_facts"] == {"file": "metaobjects/zi_fact.jsonl", "count": 2}


def test_images_json_lists_the_image_files_and_drops_the_files_that_are_not_images(tmp_path):
    run(tmp_path)
    images = json.loads((tmp_path / "export" / DAY / "images.json").read_text(encoding="utf-8"))
    assert [i["id"] for i in images] == [
        "gid://shopify/MediaImage/101",
        "gid://shopify/MediaImage/102",
        "gid://shopify/MediaImage/103",
    ]
    assert images[0]["image"] == {"url": "https://cdn.shopify.com/s/files/1/0000/0001/files/sample-chrono-1.jpg", "width": 1200, "height": 900}
    assert images[1]["alt"] is None


def test_the_manifest_holds_the_counts_and_no_secret(tmp_path):
    result, _ = run(tmp_path)
    text = (tmp_path / "export" / DAY / "manifest.json").read_text(encoding="utf-8")
    manifest = json.loads(text)
    assert manifest == {
        "export_date": DAY,
        "api_version": "2026-10",
        "theme": {"id": "gid://shopify/OnlineStoreTheme/1001", "name": "Sample live theme", "role": "MAIN"},
        "theme_data_files": 3,
        "brand_bases_file": "sections/zi-brand.liquid",
        "metaobject_types": {"zi_brand": 3, "zi_fact": 2, "zi_price_point": 1, "zi_watch": 3},
        "brand_facts": {"file": "metaobjects/zi_fact.jsonl", "count": 2},
        "images": 3,
        "expected_types_missing": [],
        "skipped_types": [],
    }
    assert result.counts == {
        "theme_data_files": 3,
        "metaobject_types": {"zi_brand": 3, "zi_fact": 2, "zi_price_point": 1, "zi_watch": 3},
        "brand_facts": 2,
        "images": 3,
    }
    for secret in (TOKEN, CLIENT_SECRET, CLIENT_ID, SHOP):
        assert secret not in text


def test_the_page_size_never_changes_the_result(tmp_path):
    outputs = []
    for size in (1, 2, 100):
        folder = tmp_path / f"size{size}"
        export.run_export(reader_for(FakeShopify(page_size=size)), folder, DAY)
        outputs.append(tree(folder / DAY))
    assert outputs[0] == outputs[1] == outputs[2]


def test_a_missing_expected_type_is_reported_in_the_manifest_not_hidden(tmp_path):
    store = load_store()
    store["metaobject_definitions"] = [d for d in store["metaobject_definitions"] if d["type"] != "zi_price_point"]
    run(tmp_path, FakeShopify(store))
    manifest = json.loads((tmp_path / "export" / DAY / "manifest.json").read_text(encoding="utf-8"))
    assert manifest["expected_types_missing"] == ["zi_price_point"]
    assert "zi_price_point" not in manifest["metaobject_types"]


def test_a_zi_type_the_guide_does_not_list_is_still_exported_and_a_badly_named_one_is_skipped(tmp_path):
    store = load_store()
    store["metaobject_definitions"] += [{"type": "zi_extra", "name": "ZI extra"}, {"type": "zi_../evil", "name": "bad"}, {"type": "zi_UPPER", "name": "bad"}]
    store["metaobjects"]["zi_extra"] = [{"id": "gid://shopify/Metaobject/90", "handle": "x", "type": "zi_extra", "updatedAt": "2026-12-05T00:00:00Z", "fields": []}]
    run(tmp_path, FakeShopify(store))
    folder = tmp_path / "export" / DAY
    manifest = json.loads((folder / "manifest.json").read_text(encoding="utf-8"))
    assert manifest["metaobject_types"]["zi_extra"] == 1
    assert (folder / "metaobjects" / "zi_extra.jsonl").exists()
    assert manifest["skipped_types"] == ["zi_../evil", "zi_UPPER"]
    assert sorted(p.name for p in (folder / "metaobjects").iterdir()) == [
        "zi_brand.jsonl", "zi_extra.jsonl", "zi_fact.jsonl", "zi_price_point.jsonl", "zi_watch.jsonl",
    ]


# --- what is sent ------------------------------------------------------------------------------------------------


def test_every_request_is_a_read_to_the_one_shop_and_nothing_else(tmp_path):
    _, fake = run(tmp_path)
    kinds = {r.kind for r in fake.requests}
    assert kinds == {"token", "graphql"}
    assert len(fake.of_kind("token")) == 1
    assert all(r.url.startswith(f"https://{SHOP}/") and r.method == "POST" for r in fake.requests)
    queries = [r.query for r in fake.of_kind("graphql")]
    assert queries
    for query in queries:
        assert_read_only(query)
        assert query.lstrip().startswith("query ")
        assert "mutation" not in query.lower()


def test_every_query_is_named_so_a_log_or_a_test_can_tell_them_apart(tmp_path):
    _, fake = run(tmp_path)
    names = {r.query.split("(")[0].split("{")[0].split()[1] for r in fake.of_kind("graphql")}
    assert names == {"ZiLiveTheme", "ZiThemeFilenames", "ZiThemeFiles", "ZiMetaobjectTypes", "ZiMetaobjects", "ZiImages"}


def test_only_the_live_theme_is_read(tmp_path):
    _, fake = run(tmp_path)
    theme = fake.of_kind("graphql")[0]
    assert "roles" in theme.query and "MAIN" in theme.query
    asked = [r.variables.get("id") for r in fake.of_kind("graphql") if "id" in r.variables]
    assert asked and set(asked) == {"gid://shopify/OnlineStoreTheme/1001"}


def test_theme_files_are_asked_for_in_small_batches_by_exact_name(tmp_path):
    store = load_store()
    for number in range(45):
        store["theme_files"][f"snippets/zi-data-sample-{number:02d}.liquid"] = f"{{% assign n = {number} %}}\n"
    result, fake = run(tmp_path, FakeShopify(store, page_size=100))
    assert result.counts["theme_data_files"] == 48
    batches = [r.variables["names"] for r in fake.of_kind("graphql") if "names" in r.variables]
    assert len(batches) == 3 and all(len(b) <= export.THEME_FILE_BATCH for b in batches)
    assert all(n.startswith("snippets/zi-data-") or n == "sections/zi-brand.liquid" for b in batches for n in b)


# --- refusals, before and during ---------------------------------------------------------------------------------


def test_an_existing_export_folder_is_never_overwritten_and_nothing_is_sent(tmp_path):
    (tmp_path / "export" / DAY).mkdir(parents=True)
    (tmp_path / "export" / DAY / "keep.txt").write_text("earlier export", encoding="utf-8")
    fake = FakeShopify()
    with pytest.raises(export.ExportError) as caught:
        export.run_export(reader_for(fake), tmp_path / "export", DAY)
    assert "already exists" in str(caught.value)
    assert fake.requests == []
    assert (tmp_path / "export" / DAY / "keep.txt").read_text(encoding="utf-8") == "earlier export"


@pytest.mark.parametrize("day", ["", "today", "2026-12-1", "20261215", "2026-12-15/../x", "../2026-12-15", "2026-12-15\n"])
def test_the_date_must_be_a_plain_calendar_day(tmp_path, day):
    fake = FakeShopify()
    with pytest.raises(export.ExportError):
        export.run_export(reader_for(fake), tmp_path / "export", day)
    assert fake.requests == [] and not (tmp_path / "export").exists()


@pytest.mark.parametrize(
    "name",
    [
        "../../etc/passwd", "/sections/zi-brand.liquid", "sections\\zi-brand.liquid", "sections/", "sections/a/b.liquid",
        "", "zi-brand.liquid", "sections/zi-brand.liquid\n", "sections/..", "sections/.hidden", "sections/a..b.liquid",
        "other/zi-brand.liquid", " sections/zi-brand.liquid", "sections/zi brand.liquid", None,
    ],
)
def test_the_bases_file_name_must_be_one_plain_theme_file_name(tmp_path, name):
    fake = FakeShopify()
    with pytest.raises(export.ExportError):
        export.run_export(reader_for(fake), tmp_path / "export", DAY, bases_file=name)
    assert fake.requests == []


def test_the_bases_file_may_be_any_plain_text_file_of_the_theme_for_example_a_template(tmp_path):
    store = load_store()
    store["theme_files"]["templates/page.zi-brand.json"] = '{"sections": {}}\n'
    run(tmp_path, FakeShopify(store), bases_file="templates/page.zi-brand.json")
    written = tmp_path / "export" / DAY / "theme" / "templates" / "page.zi-brand.json"
    assert written.read_text(encoding="utf-8") == '{"sections": {}}\n'


def test_a_missing_bases_file_stops_the_run_and_leaves_nothing_behind(tmp_path):
    store = load_store()
    del store["theme_files"]["sections/zi-brand.liquid"]
    with pytest.raises(export.ExportError) as caught:
        run(tmp_path, FakeShopify(store))
    assert "sections/zi-brand.liquid" in str(caught.value)
    assert "--bases-file" in str(caught.value)
    assert not (tmp_path / "export" / DAY).exists()
    assert not any((tmp_path / "export").glob("*.partial"))


def test_another_bases_file_can_be_named(tmp_path):
    run(tmp_path, bases_file="sections/zi-watch.liquid")
    assert (tmp_path / "export" / DAY / "theme" / "sections" / "zi-watch.liquid").exists()
    manifest = json.loads((tmp_path / "export" / DAY / "manifest.json").read_text(encoding="utf-8"))
    assert manifest["brand_bases_file"] == "sections/zi-watch.liquid"


def test_a_theme_file_that_is_not_text_stops_the_run(tmp_path):
    fake = FakeShopify()
    store = fake.store
    store["theme_files"]["snippets/zi-data-sample-forge.liquid"] = None  # the fake answers a body with no text content
    with pytest.raises(export.ExportError) as caught:
        export.run_export(reader_for(fake), tmp_path / "export", DAY)
    assert "zi-data-sample-forge" in str(caught.value)
    assert not (tmp_path / "export" / DAY).exists()


def test_no_live_theme_stops_the_run(tmp_path):
    fake = FakeShopify()
    fake.script("graphql", HttpResponse(200, {}, json.dumps({"data": {"themes": {"nodes": []}}}).encode()))
    with pytest.raises(export.ExportError) as caught:
        export.run_export(reader_for(fake), tmp_path / "export", DAY)
    assert "live theme" in str(caught.value)


def test_a_failure_halfway_leaves_no_folder_that_looks_finished(tmp_path):
    fake = FakeShopify()

    def store_goes_away_at_the_metaobjects(method, url, headers, body):
        # The theme is read first, then the metaobjects, then the images: the store fails from the metaobjects on.
        if b"ZiMetaobjectTypes" in (body or b""):
            return HttpResponse(500, {}, b"boom")
        return fake.transport(method, url, headers, body)

    reader = ShopifyReader(SHOP, CLIENT_ID, CLIENT_SECRET, transport=store_goes_away_at_the_metaobjects, sleep=lambda _s: None, max_attempts=2)
    with pytest.raises(ShopifyError):
        export.run_export(reader, tmp_path / "export", DAY)
    assert {r.query.split()[1].split("(")[0] for r in fake.of_kind("graphql")} >= {"ZiLiveTheme", "ZiThemeFiles"}
    assert not (tmp_path / "export" / DAY).exists()
    assert not any((tmp_path / "export").glob("*.partial"))


def test_a_stale_partial_folder_from_an_earlier_crash_is_cleared(tmp_path):
    stale = tmp_path / "export" / f"{DAY}.partial"
    stale.mkdir(parents=True)
    (stale / "old.txt").write_text("left by a crash", encoding="utf-8")
    run(tmp_path)
    assert not stale.exists()
    assert (tmp_path / "export" / DAY / "manifest.json").exists()


# --- secrets -----------------------------------------------------------------------------------------------------


def test_no_secret_is_written_to_disk_or_logged_or_printed(tmp_path, caplog, capsys):
    caplog.set_level(logging.DEBUG)
    run(tmp_path)
    for path, content in tree(tmp_path).items():
        for secret in (TOKEN, CLIENT_SECRET):
            assert secret.encode() not in content, path
    assert caplog.records
    assert TOKEN not in caplog.text and CLIENT_SECRET not in caplog.text and CLIENT_ID not in caplog.text
    assert TOKEN not in "".join(capsys.readouterr())


# --- the command line --------------------------------------------------------------------------------------------


def cli(tmp_path: Path, argv: list[str], fake: FakeShopify | None = None, environ=None):
    fake = fake or FakeShopify()
    out, err = io.StringIO(), io.StringIO()
    code = export.main(
        ["--out", str(tmp_path / "export"), *argv],
        environ=ENV if environ is None else environ,
        transport=fake.transport,
        stdout=out,
        stderr=err,
        today=lambda: DAY,
    )
    return code, out.getvalue(), err.getvalue(), fake


def test_the_command_writes_the_folder_for_today_and_prints_the_counts(tmp_path):
    code, out, err, _ = cli(tmp_path, [])
    assert code == 0 and err == ""
    assert (tmp_path / "export" / DAY / "manifest.json").exists()
    lines = out.splitlines()
    assert lines[0].startswith("export written to ") and lines[0].endswith(DAY)
    assert lines[1:] == [
        "theme data files: 3",
        "brand bases file: sections/zi-brand.liquid",
        "metaobjects: zi_brand=3, zi_fact=2, zi_price_point=1, zi_watch=3",
        "brand fact records: 2",
        "images: 3",
    ]
    for secret in (TOKEN, CLIENT_SECRET):
        assert secret not in out + err


def test_the_command_takes_a_date_and_a_bases_file(tmp_path):
    code, _, _, _ = cli(tmp_path, ["--date", "2026-12-16", "--bases-file", "sections/zi-watch.liquid"])
    assert code == 0
    assert (tmp_path / "export" / "2026-12-16" / "theme" / "sections" / "zi-watch.liquid").exists()


@pytest.mark.parametrize("date", ["../x", "tomorrow", "2026-13-45", "2026-02-30"])
def test_a_bad_date_on_the_command_line_is_refused_before_anything_is_sent(tmp_path, date, capsys):
    fake = FakeShopify()
    with pytest.raises(SystemExit) as caught:
        cli(tmp_path, ["--date", date], fake)
    assert caught.value.code == 2
    assert fake.requests == []


def test_a_refused_store_is_an_exit_code_1_with_the_exact_message_and_no_secret(tmp_path):
    fake = FakeShopify()
    body = {"error": "shop_not_permitted", "error_description": "Client credentials cannot be performed on this shop."}
    fake.script("token", HttpResponse(400, {}, json.dumps(body).encode()))
    code, out, err, _ = cli(tmp_path, [], fake)
    assert code == 1 and out == ""
    assert "shop_not_permitted" in err and "Client credentials cannot be performed on this shop." in err
    assert CLIENT_SECRET not in err
    assert not (tmp_path / "export" / DAY).exists()


def test_missing_settings_are_an_exit_code_1_naming_them_and_nothing_is_sent(tmp_path):
    code, out, err, fake = cli(tmp_path, [], environ={})
    assert code == 1 and out == ""
    assert "SHOPIFY_SHOP" in err and "SHOPIFY_CLIENT_ID" in err and "SHOPIFY_CLIENT_SECRET" in err
    assert fake.requests == []


def test_an_export_error_is_an_exit_code_1_with_its_message(tmp_path):
    (tmp_path / "export" / DAY).mkdir(parents=True)
    code, out, err, fake = cli(tmp_path, [])
    assert code == 1 and "already exists" in err and fake.requests == []


def test_the_default_output_folder_is_the_git_ignored_data_folder_next_to_importers():
    assert export.DEFAULT_OUT == Path("..") / "data" / "export"


