"""A-5.4: the list of photos to copy, made from a run's files. All data is made up."""

from __future__ import annotations

import json

import pytest
from fake_payload import FakePayload

from zi_importers.common.payload_client import PayloadClient
from zi_importers.sources import photo_copy


def run_folder(tmp_path, photos, brand="sample-atelier"):
    folder = tmp_path / "runs" / "4"
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "result.json").write_text(json.dumps({"brand": brand}), encoding="utf-8")
    records = [{"handle": "sample-atelier-sa-1", "title": "Sample One", "reference": "SA-1"}]
    (folder / "records.jsonl").write_text("".join(json.dumps(r) + "\n" for r in records), encoding="utf-8")
    (folder / "photos.jsonl").write_text("".join(json.dumps(p) + "\n" for p in photos), encoding="utf-8")
    return folder


def photo(n, **more):
    return {"handle": "sample-atelier-sa-1", "url": f"https://img.example.com/{n}.jpg", "credit": "Sample Atelier",
            "source_url": "https://example.com/1", "permission": "not_cleared", "position": n, **more}


def listed(tmp_path):
    path = tmp_path / "photos" / "sample-atelier.jsonl"
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()]


def test_the_list_holds_what_the_copy_command_needs(tmp_path):
    assert photo_copy.main(["--run", str(run_folder(tmp_path, [photo(0)])), "--out", str(tmp_path / "photos")]) == 0
    assert listed(tmp_path) == [{"handle": "sample-atelier-sa-1", "url": "https://img.example.com/0.jpg",
                                 "alt": "Sample One, reference SA-1", "credit": "Sample Atelier",
                                 "pageUrl": "https://example.com/1", "permission": "not_cleared", "position": 0}]


def test_a_second_run_adds_new_photos_and_keeps_what_a_person_changed(tmp_path):
    out = str(tmp_path / "photos")
    photo_copy.main(["--run", str(run_folder(tmp_path, [photo(0)])), "--out", out])
    path = tmp_path / "photos" / "sample-atelier.jsonl"
    path.write_text(path.read_text(encoding="utf-8").replace("not_cleared", "cleared"), encoding="utf-8")
    photo_copy.main(["--run", str(run_folder(tmp_path, [photo(0), photo(1)])), "--out", out])
    assert [line["permission"] for line in listed(tmp_path)] == ["cleared", "not_cleared"]


@pytest.mark.parametrize("bad", [{"credit": ""}, {"url": "http://img.example.com/x.jpg"}, {"source_url": ""}])
def test_a_photo_without_a_credit_a_source_or_an_https_address_is_left_out(tmp_path, capsys, bad):
    photo_copy.main(["--run", str(run_folder(tmp_path, [photo(0, **bad)])), "--out", str(tmp_path / "photos")])
    assert listed(tmp_path) == [] and "left out 1" in capsys.readouterr().out


def test_a_photo_that_two_watches_share_is_listed_for_both(tmp_path):
    # Issue 95, point 16: the second watch comes in a later run, when the address is already in the list.
    out = str(tmp_path / "photos")
    folder = run_folder(tmp_path, [photo(0)])
    photo_copy.main(["--run", str(folder), "--out", out])
    with (folder / "records.jsonl").open("a", encoding="utf-8") as handle:
        handle.write(json.dumps({"handle": "sample-atelier-sa-2", "title": "Sample Two"}) + "\n")
    with (folder / "photos.jsonl").open("a", encoding="utf-8") as handle:
        handle.write(json.dumps(photo(0, handle="sample-atelier-sa-2")) + "\n")
    photo_copy.main(["--run", str(folder), "--out", out])
    photo_copy.main(["--run", str(folder), "--out", out])
    assert [line["handle"] for line in listed(tmp_path)] == ["sample-atelier-sa-1", "sample-atelier-sa-2"]


def test_a_folder_that_is_not_a_run_is_refused(tmp_path, capsys):
    assert photo_copy.main(["--run", str(tmp_path), "--out", str(tmp_path / "photos")]) == 1
    assert "stopped" in capsys.readouterr().err


def copied_file(tmp_path, *lines):
    path = tmp_path / "sample-atelier.copied.jsonl"
    path.write_text("".join(json.dumps(line) + "\n" for line in lines), encoding="utf-8")
    return path


LIVE_FILES = "https://cdn.shopify.com/s/files/1/0001/2345/6789/files/"
DEV_FILES = "https://cdn.shopify.com/s/files/1/0009/8765/4321/files/"
COPY = {"handle": "sample-atelier-sa-1", "url": f"{LIVE_FILES}a.jpg", "alt": "Sample One",
        "credit": "Sample Atelier", "sourceUrl": "https://img.example.com/0.jpg", "permission": "cleared", "position": 0,
        "shop": "made-up-live.myshopify.com"}


def catalogue(*, photos=(f"{LIVE_FILES}logo.jpg",)):
    """One watch, and photos of another watch that show which store this database belongs to."""
    fake = FakePayload()
    fake.seed("watches", [{"id": 5, "handle": "sample-atelier-sa-1", "brand": 7}])
    fake.seed("images", [{"watch": 99, "brand": 7, "url": url} for url in photos])
    return fake


def added(fake):
    return [row for row in fake.docs("images") if row["watch"] != 99]


def record(fake, path, *extra, shop=COPY["shop"]):
    client = PayloadClient("http://localhost:3000", "test-key", transport=fake, sleep=lambda _: None)
    return photo_copy.main(["--record", str(path), *(["--shop", shop] if shop else []), *extra], client=client)


def test_recording_is_a_dry_run_unless_apply(tmp_path, capsys):
    fake = catalogue()
    assert record(fake, copied_file(tmp_path, COPY)) == 0
    assert added(fake) == [] and "would add 1" in capsys.readouterr().out


def test_each_copied_photo_becomes_one_row_of_its_watch(tmp_path):
    fake = catalogue()
    path = copied_file(tmp_path, COPY, {**COPY, "handle": "no-such-watch", "sourceUrl": "https://img.example.com/9.jpg"})
    assert record(fake, path, "--apply") == 1  # one watch is not in the catalogue
    assert record(fake, path, "--apply") == 1
    (row,) = added(fake)
    assert {key: row[key] for key in ("watch", "brand", "url", "sourceUrl", "permission", "credit")} == {
        "watch": 5, "brand": 7, "url": COPY["url"], "sourceUrl": COPY["sourceUrl"], "permission": "cleared",
        "credit": "Sample Atelier"}


def test_recording_says_that_new_photos_wait_for_the_owner(tmp_path, capsys):
    """The table keeps not_cleared for every photo the importer's account adds (issue 120)."""
    fake = catalogue()
    path = copied_file(tmp_path, COPY)
    record(fake, path, "--apply")
    assert "not_cleared until the owner clears" in capsys.readouterr().out
    record(fake, path, "--apply")
    assert "not_cleared" not in capsys.readouterr().out


def test_a_copy_in_another_store_is_never_recorded(tmp_path, capsys):
    # Issue 95, point 3: copies in the dev store and in the live store are written to the same file.
    fake = catalogue()
    dev = {**COPY, "shop": "made-up-dev.myshopify.com", "sourceUrl": "https://img.example.com/1.jpg"}
    unnamed = {key: value for key, value in COPY.items() if key != "shop"}
    assert record(fake, copied_file(tmp_path, dev, COPY, unnamed), "--apply") == 0
    assert [row["sourceUrl"] for row in added(fake)] == [COPY["sourceUrl"]]
    assert "left out 2" in capsys.readouterr().out


def test_a_file_with_nothing_from_the_named_store_is_an_error(tmp_path, capsys):
    fake = catalogue()
    assert record(fake, copied_file(tmp_path, COPY), "--apply", shop="made-up-dev.myshopify.com") == 1
    assert added(fake) == [] and "made-up-live.myshopify.com" in capsys.readouterr().err


@pytest.mark.parametrize("shop", [None, "https://made-up-live.myshopify.com", "Made-Up-Live.myshopify.com"])
def test_recording_needs_the_store_written_plainly(tmp_path, shop):
    fake = catalogue()
    assert record(fake, copied_file(tmp_path, COPY), "--apply", shop=shop) == 1
    assert added(fake) == []


# Issue 142, point B: --shop says whose copies are recorded, but the database is chosen by a setting on the computer.


@pytest.mark.parametrize("photos", [[], [f"{DEV_FILES}logo.jpg"]])
@pytest.mark.parametrize("extra", [[], ["--apply"]])
def test_a_database_without_a_photo_of_that_store_is_not_written(tmp_path, capsys, photos, extra):
    fake = catalogue(photos=photos)
    assert record(fake, copied_file(tmp_path, COPY), *extra) == 1
    said = capsys.readouterr().err
    assert added(fake) == [] and "http://localhost:3000" in said and COPY["shop"] in said


def test_the_first_copies_of_a_store_need_the_person_to_say_so(tmp_path):
    fake = catalogue(photos=[])
    assert record(fake, copied_file(tmp_path, COPY), "--apply", "--first-from-this-store") == 0
    assert [row["url"] for row in added(fake)] == [COPY["url"]]


@pytest.mark.parametrize("url", [f"{DEV_FILES}b.jpg", "https://cdn.shopify.com/s/files/1/b.jpg", "https://example.com/b.jpg"])
def test_copies_that_do_not_lie_in_one_store_are_not_recorded(tmp_path, capsys, url):
    fake = catalogue()
    path = copied_file(tmp_path, COPY, {**COPY, "url": url, "sourceUrl": "https://img.example.com/1.jpg"})
    assert record(fake, path, "--apply", "--first-from-this-store") == 1
    assert added(fake) == [] and "one store" in capsys.readouterr().err


def test_a_photo_is_listed_under_the_watch_the_run_matched(tmp_path):
    # Issue 95, point 4: the watch keeps the name it had, so that is the name the copy has to carry.
    folder = run_folder(tmp_path, [photo(0, handle="old-shopify-name", record="sample-atelier-sa-1")])
    photo_copy.main(["--run", str(folder), "--out", str(tmp_path / "photos")])
    (line,) = listed(tmp_path)
    assert (line["handle"], line["alt"]) == ("old-shopify-name", "Sample One, reference SA-1")
