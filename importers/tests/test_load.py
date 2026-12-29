"""A-1.10: the watch loader against the FakePayload double. Every brand, watch and value is made up."""

from __future__ import annotations

import json

import pytest
from fake_payload import FakePayload, Reply

from zi_importers.common.payload_client import PayloadAuthError, PayloadClient
from zi_importers.migrate import load
from zi_importers.migrate.claims import HOLD_TEXT

CDN = "https://cdn.shopify.com/s/files/1/0000/0001/files/"
DEFAULTS = {"editionType": "unknown", "productionStatus": "not_confirmed", "audience": "unspecified", "status": "draft"}


class PayloadLike(FakePayload):
    """Also does what the real tables do on create: fill the default values and hand dates back with a time."""

    def __init__(self, *, drop=(), fail_once=None):
        super().__init__()
        self.drop, self.fail_once = drop, fail_once

    def __call__(self, request):
        if request.method == "POST" and self.fail_once and f"/api/{self.fail_once}" in request.url:
            self.fail_once = None
            self.requests.append(request)
            return self._json(500, {"errors": [{"message": "Something went wrong."}]})
        answer = super().__call__(request)
        if request.method == "POST" and answer.status == 201:
            doc = self.collections[request.url.rsplit("/", 1)[1]][-1]
            for name in self.drop:
                doc.pop(name, None)
            if request.url.endswith("/watches"):
                for name, value in DEFAULTS.items():
                    doc.setdefault(name, value)
                for name in ("importedAt", "lastChecked"):
                    if doc.get(name):
                        doc[name] = f"{doc[name][:10]}T00:00:00.000Z"
        return answer


def server(**options):
    fake = PayloadLike(**options)
    fake.seed("brands", [{"id": 7, "handle": "sample-atelier", "sourceHandle": "sample-atelier"}])
    return fake


def client(fake):
    return PayloadClient("http://localhost:3000", "test-key", transport=fake, sleep=lambda _: None)


def record(handle="sa-1", **more):
    base = {
        "handle": handle, "source_handle": handle, "brand": "sample-atelier", "title": "Sample One",
        "reference": "SA-1", "collection": "Sample Line", "case_diameter_mm": 40, "description": "Made up.",
        "source_url": "https://example.com/sa-1", "shopify_source": "metaobject", "shopify_visibility": "live",
        "hold_reasons": [], "images": [{"url": CDN + "a.jpg", "permission": "not_cleared"}],
        "estimate": {"low_usd": 100, "high_usd": 200, "date": "2026-11-01", "basis": "mixed",
                     "sources": ["https://example.com/e"]},
        "value_history": [{"year": 2025, "usd": 150, "source": "https://example.com/h"}], "price_points": [],
    }
    base.update(more)
    return base


def run(fake, records, *, apply=True):
    api = client(fake)
    plan = load.build_plan(records, load.load_existing(api), run_id="run-1", today="2026-12-23")
    return plan, load.apply(api, plan) if apply else None


def writes(fake):
    return [(r.method, r.url.split("/api/")[1].split("?")[0]) for r in fake.requests if r.method != "GET"]


def the_watch(fake):
    (doc,) = fake.docs("watches")
    return doc


# --- the pure parts ----------------------------------------------------------------------------------------------------


def test_the_hash_does_not_depend_on_order_number_type_date_form_or_empty_values():
    one = {"title": "A", "caseDiameterMm": 40, "lastChecked": "2026-12-01", "subtitle": ""}
    two = {"lastChecked": "2026-12-01T00:00:00.000Z", "caseDiameterMm": 40.0, "title": "A", "strap": None,
           "audience": "unspecified"}
    assert load.content_hash(one) == load.content_hash(two)


def test_the_hash_follows_content_and_ignores_state():
    base = {"title": "A", "brand": 7}
    assert load.content_hash(base) == load.content_hash({**base, "status": "active", "handle": "x", "modelKey": "k"})
    assert load.content_hash(base) != load.content_hash({**base, "title": "B"})
    assert load.content_hash(base) == load.content_hash({"title": "A", "brand": {"id": 7, "name": "Sample"}})


def test_update_data_holds_only_what_differs_and_never_a_state_field():
    doc = {"title": "A", "reference": "R", "caseDiameterMm": 40, "handle": "old", "holdReasons": [], "status": "active"}
    new = {"title": "A", "reference": "R2", "handle": "new", "sourceHandle": "s", "holdReasons": ["x"],
           "shopifyVisibility": "live", "shopifySource": "metaobject"}
    assert load.update_data(new, doc) == {"reference": "R2"}


def test_build_writes_uses_the_table_names_and_splits_off_the_related_rows():
    data, children = load.build_writes(record(), brand=7, collection=3)
    assert data["sourceHandle"] == "sa-1" and data["brand"] == 7 and data["watchCollection"] == 3
    assert data["caseDiameterMm"] == 40 and data["sourceUrl"] == "https://example.com/sa-1"
    assert "status" not in data and "images" not in data and "estimate" not in data
    assert children["images"] == [{"url": CDN + "a.jpg", "permission": "not_cleared", "position": 0}]
    assert children["market-notes"][0]["lowUsd"] == 100
    assert children["value-history"] == [{"year": 2025, "usd": 150, "source": "https://example.com/h"}]


# --- planning and applying ---------------------------------------------------------------------------------------------


def test_a_dry_run_writes_nothing():
    fake = server()
    plan, _ = run(fake, [record()], apply=False)
    assert [w.handle for w in plan.create] == ["sa-1"]
    assert writes(fake) == []


def test_apply_creates_the_collection_the_draft_watch_and_its_rows():
    fake = server()
    _, report = run(fake, [record(), record("sa-2", images=[], estimate=None, value_history=[])])
    assert report.created == ["sa-1", "sa-2"] and not report.failed and not report.mismatched
    assert [c["handle"] for c in fake.docs("watch-collections")] == ["sample-atelier-sample-line"]
    first = fake.docs("watches")[0]
    assert first["status"] == "draft" and first["importRunId"] == "run-1"
    assert first["importHash"] == load.content_hash(first)
    sent = json.loads(next(r.body for r in fake.requests if r.method == "POST" and r.url.endswith("/watches")))
    assert "status" not in sent
    assert [len(fake.docs(name)) for name in ("images", "market-notes", "value-history")] == [1, 1, 1]
    assert fake.docs("images")[0]["brand"] == 7


def test_a_second_run_changes_nothing():
    fake = server()
    run(fake, [record()])
    fake.requests.clear()
    plan, _ = run(fake, [record()])
    assert plan.unchanged == ["sa-1"] and not plan.create and not plan.update and not plan.conflicts
    assert writes(fake) == []


def test_a_change_in_the_source_updates_that_field_and_the_hash():
    fake = server()
    run(fake, [record()])
    fake.requests.clear()
    plan, report = run(fake, [record(reference="SA-1B")])
    assert report.updated == ["sa-1"]
    assert set(plan.update[0].data) == {"reference", "importHash", "importRunId", "importedAt"}
    assert the_watch(fake)["importHash"] == load.content_hash(the_watch(fake))


def test_a_staff_edit_is_a_conflict_and_is_left_alone():
    fake = server()
    run(fake, [record()])
    fake.collections["watches"][0]["title"] = "Edited by a person"
    fake.requests.clear()
    plan, _ = run(fake, [record(reference="SA-1B")])
    assert [(c["handle"], c["reason"]) for c in plan.conflicts] == [("sa-1", "edited here since the last import")]
    assert sorted(plan.conflicts[0]["fields"]) == ["reference", "title"]
    assert writes(fake) == []


def test_a_watch_made_by_hand_is_never_overwritten():
    fake = server()
    fake.seed("watches", [{"handle": "sa-1", "brand": 7, "title": "Typed in"}])
    plan, _ = run(fake, [record()])
    assert [c["handle"] for c in plan.conflicts] == ["sa-1"]
    assert writes(fake) == []
    assert the_watch(fake)["title"] == "Typed in"


def test_a_held_description_that_differs_from_the_stored_one_is_a_conflict():
    fake = server()
    run(fake, [record()])
    fake.requests.clear()
    plan, _ = run(fake, [record(description="Now CHF 900.", hold_reasons=[HOLD_TEXT])])
    assert not plan.update and [c["handle"] for c in plan.conflicts] == ["sa-1"]
    assert "hold" in plan.conflicts[0]["reason"]
    assert writes(fake) == []


def test_a_hold_the_owner_cleared_does_not_come_back_and_stops_no_other_change():
    """Issue 96, part 5."""
    fake = server()
    held = {"description": "CHF 900.", "hold_reasons": [HOLD_TEXT]}
    run(fake, [record(**held)])
    fake.collections["watches"][0]["holdReasons"] = []
    plan, _ = run(fake, [record(**held)])
    assert plan.unchanged == ["sa-1"] and not plan.conflicts
    _, report = run(fake, [record(**held, reference="SA-1B")])
    assert report.updated == ["sa-1"] and not report.mismatched
    assert the_watch(fake)["reference"] == "SA-1B" and the_watch(fake)["holdReasons"] == []


def test_a_hold_that_is_missing_here_is_listed_for_the_owner_and_not_set():
    """The owner cleared it, or it is found only now: the loader cannot tell, so the owner looks."""
    fake = server()
    run(fake, [record(description="CHF 900.")])
    fake.requests.clear()
    held = {"description": "CHF 900.", "hold_reasons": [HOLD_TEXT]}
    plan, _ = run(fake, [record(**held)])
    assert plan.holds == ["sa-1"] and plan.unchanged == ["sa-1"] and writes(fake) == []
    assert any("hold to look at: sa-1" in line for line in load._lines(plan, None))
    assert "holds" not in plan.diff()  # the shape the import preview reads (importers.md, section 2)
    fake.collections["watches"][0]["title"] = "Edited by a person"
    plan, _ = run(fake, [record(**held)])
    assert plan.holds == ["sa-1"] and len(plan.conflicts) == 1


def test_a_hold_that_is_set_here_or_already_a_conflict_is_not_listed_again():
    fake = server()
    held = {"description": "CHF 900.", "hold_reasons": [HOLD_TEXT]}
    assert run(fake, [record(**held)])[0].holds == []
    assert run(fake, [record(**held)])[0].holds == []
    fake.collections["watches"][0]["holdReasons"] = []
    plan, _ = run(fake, [record(description="Now CHF 950.", hold_reasons=[HOLD_TEXT])])
    assert plan.holds == [] and "hold" in plan.conflicts[0]["reason"]


def test_a_held_watch_is_created_with_its_hold():
    fake = server()
    run(fake, [record(description="CHF 900.", hold_reasons=[HOLD_TEXT])])
    assert the_watch(fake)["holdReasons"] == [HOLD_TEXT]


def test_missing_watches_are_reported_and_never_deleted():
    fake = server()
    run(fake, [record(), record("sa-2")])
    fake.seed("brands", [{"id": 9, "handle": "other", "sourceHandle": "other"}])
    fake.seed("watches", [{"handle": "o-1", "sourceHandle": "o-1", "brand": 9, "importHash": "x"},
                          {"handle": "hand", "brand": 7}])
    plan, _ = run(fake, [record()])
    assert plan.missing == ["sa-2"]
    assert len(fake.docs("watches")) == 4
    assert all(method != "DELETE" for method, _ in writes(fake))


def test_a_watch_whose_brand_is_not_loaded_is_rejected():
    fake = server()
    plan, _ = run(fake, [record(brand="nobody")])
    assert [(r["handle"], r["reason"]) for r in plan.rejected] == [("sa-1", "its brand is not loaded")]
    assert writes(fake) == []


@pytest.mark.parametrize("bad", [{"handle": ""}, {"title": ""}, {"brand": ""}])
def test_a_record_without_a_handle_name_or_brand_is_rejected(bad):
    plan, _ = run(server(), [record(**bad)])
    assert len(plan.rejected) == 1 and not plan.create


def test_the_same_record_twice_is_rejected_once():
    plan, _ = run(server(), [record(), record()])
    assert len(plan.create) == 1 and [r["reason"] for r in plan.rejected] == ["the file holds this watch twice"]


def test_a_handle_used_by_another_shopify_record_is_a_conflict():
    fake = server()
    fake.seed("watches", [{"handle": "sa-1", "sourceHandle": "something-else", "brand": 7, "title": "Other"}])
    plan, _ = run(fake, [record()])
    assert [c["reason"] for c in plan.conflicts] == ["the handle belongs to another record"]


def test_a_half_loaded_watch_is_finished_by_the_next_run():
    fake = server(fail_once="market-notes")
    _, report = run(fake, [record()])
    assert [f["handle"] for f in report.failed] == ["sa-1"]
    assert len(fake.docs("watches")) == 1 and fake.docs("market-notes") == []
    fake.requests.clear()
    plan, report = run(fake, [record()])
    assert plan.unchanged == ["sa-1"]
    assert [len(fake.docs(name)) for name in ("watches", "images", "market-notes", "value-history")] == [1, 1, 1, 1]
    assert ("POST", "watches") not in writes(fake)


def test_the_day_of_the_import_is_filled_in_last():
    """It is what tells a loaded watch from a half-loaded one."""
    fake = server()
    run(fake, [record()])
    assert writes(fake)[-1] == ("PATCH", "watches/1") and the_watch(fake)["importedAt"].startswith("2026-12-23")
    sent = json.loads(next(r.body for r in fake.requests if r.method == "POST" and r.url.endswith("/watches")))
    assert "importedAt" not in sent and sent["importHash"]
    broken = server(fail_once="value-history")
    run(broken, [record()])
    assert not the_watch(broken).get("importedAt")
    run(broken, [record()])
    assert the_watch(broken)["importedAt"]


def test_a_half_loaded_watch_with_every_row_is_still_finished():
    fake = server()
    run(fake, [record()])
    fake.collections["watches"][0]["importedAt"] = None
    plan, _ = run(fake, [record()])
    assert plan.unchanged == ["sa-1"] and the_watch(fake)["importedAt"] == "2026-12-23"


def test_a_half_loaded_watch_whose_source_changed_is_finished_with_the_new_values():
    fake = server(fail_once="images")
    run(fake, [record()])
    plan, report = run(fake, [record(reference="SA-1B")])
    assert report.updated == ["sa-1"] and not plan.conflicts and not plan.rows_differ
    assert the_watch(fake)["reference"] == "SA-1B" and the_watch(fake)["importedAt"]
    assert [len(fake.docs(name)) for name in ("images", "market-notes", "value-history")] == [1, 1, 1]


def test_a_staff_edit_on_a_half_loaded_watch_is_a_conflict():
    fake = server(fail_once="images")
    run(fake, [record()])
    fake.collections["watches"][0]["title"] = "Edited by a person"
    fake.requests.clear()
    plan, _ = run(fake, [record()])
    assert [c["reason"] for c in plan.conflicts] == ["edited here since the last import"]
    assert writes(fake) == [] and fake.docs("images") == []


@pytest.mark.parametrize("table, name", [("market-notes", "highUsd"), ("value-history", "usd")])
def test_a_related_row_that_differs_is_listed_and_not_changed(table, name):
    """A price point has no such case: all its columns together tell it from another."""
    fake = server()
    run(fake, [record()])
    fake.collections[table][0][name] = 999
    fake.requests.clear()
    plan, _ = run(fake, [record()])
    assert plan.rows_differ == [{"handle": "sa-1", "collection": table, "missing": 0, "different": 1}]
    assert writes(fake) == [] and fake.docs(table)[0][name] == 999


def test_a_new_photo_of_a_loaded_watch_is_listed_and_never_written():
    fake = server()
    run(fake, [record()])
    fake.requests.clear()
    new = [{"url": CDN + "a.jpg", "permission": "not_cleared", "credit": "Now with a credit"}, {"url": CDN + "b.jpg"}]
    later = {"low_usd": 120, "date": "2026-12-01", "basis": "mixed", "sources": ["https://example.com/e2"]}
    plan, _ = run(fake, [record(images=new, estimate=later)])
    assert plan.rows_differ == [{"handle": "sa-1", "collection": "images", "missing": 1, "different": 1}]
    # A later market note is still added.
    assert writes(fake) == [("POST", "market-notes")]


def test_the_permission_of_a_stored_photo_is_the_owners_and_only_a_take_down_is_listed():
    """The server keeps not_cleared for whatever the importer says (issue 120), and the owner decides from there."""
    def differs(stored, said):
        fake = server()
        run(fake, [record()])
        fake.collections["images"][0]["permission"] = stored
        return bool(run(fake, [record(images=[{"url": CDN + "a.jpg", "permission": said}])])[0].rows_differ)

    assert not differs("not_cleared", "public_credited") and not differs("cleared", "not_cleared")
    assert differs("cleared", "removed_on_request") and not differs("removed_on_request", "removed_on_request")


def test_whether_a_photo_fills_its_frame_is_copied():
    fake = server()
    run(fake, [record(images=[{"url": CDN + "a.jpg", "fill_frame": True}, {"url": CDN + "b.jpg"}])])
    assert [photo.get("fillFrame", False) for photo in fake.docs("images")] == [True, False]


def test_a_value_the_server_silently_drops_is_reported_by_the_read_back():
    fake = server(drop=("retailSourceUrl", "reference"))
    _, report = run(fake, [record()])
    assert report.mismatched == [{"handle": "sa-1", "fields": ["reference"]}]


def test_a_lost_hold_or_source_field_is_reported_by_the_read_back():
    """Payload drops a field the account may not set, and gives no error."""
    fake = server(drop=("holdReasons", "sourceHandle"))
    _, report = run(fake, [record(description="CHF 900.", hold_reasons=[HOLD_TEXT])])
    assert report.mismatched == [{"handle": "sa-1", "fields": ["holdReasons", "sourceHandle"]}]


def test_collection_names_that_share_an_address_are_one_collection():
    fake = server()
    plan, report = run(fake, [record(collection="Day-Date"), record("sa-2", collection="Day Date")])
    assert [c["handle"] for c in plan.collections] == ["sample-atelier-day-date"]
    assert report.created == ["sa-1", "sa-2"]
    assert {doc["watchCollection"] for doc in fake.docs("watches")} == {fake.docs("watch-collections")[0]["id"]}


def test_a_renamed_collection_is_found_by_its_address():
    fake = server()
    fake.seed("watch-collections", [{"id": 5, "brand": 7, "name": "The Sample Line", "handle": "sample-atelier-sample-line"}])
    plan, _ = run(fake, [record()])
    assert plan.collections == [] and the_watch(fake)["watchCollection"] == 5


def test_a_collection_name_that_gives_no_address_rejects_its_watch():
    plan, _ = run(server(), [record(collection="\u6642\u8a08")])
    assert [r["reason"] for r in plan.rejected] == ["its collection name has no letter or digit for an address"]


def test_a_collection_that_cannot_be_made_fails_its_watches_and_not_the_rest():
    fake = server(fail_once="watch-collections")
    _, report = run(fake, [record(), record("sa-2", collection="")])
    assert [f["handle"] for f in report.failed] == ["sa-1"]
    assert report.created == ["sa-2"]


def test_a_refused_key_stops_the_run():
    fake = server()
    fake.script = [Reply(401, {"errors": [{"message": "no"}]})]
    with pytest.raises(PayloadAuthError):
        run(fake, [record()])
    assert fake.docs("watches") == []


def test_the_difference_has_the_shape_the_import_runs_use():
    plan, _ = run(server(), [record()], apply=False)
    diff = plan.diff()
    assert sorted(diff) == ["conflicts", "create", "missing", "rows_differ", "unchanged", "update"]
    assert diff["create"] == ["sa-1"]
    json.dumps(diff)


# --- the command -------------------------------------------------------------------------------------------------------


def records_file(tmp_path, *records):
    path = tmp_path / "records.jsonl"
    path.write_text("".join(json.dumps(r) + "\n" for r in records), encoding="utf-8")
    return str(path)


def test_the_command_is_a_dry_run_unless_apply_is_given(tmp_path, capsys):
    fake = server()
    path = records_file(tmp_path, record())
    assert load.main(["--records", path], client=client(fake)) == 0
    assert "nothing was written" in capsys.readouterr().out and writes(fake) == []
    assert load.main(["--records", path, "--apply"], client=client(fake)) == 0
    assert len(fake.docs("watches")) == 1
    assert "not_cleared until the owner clears" in capsys.readouterr().out


def test_the_command_fails_when_something_was_rejected(tmp_path, capsys):
    path = records_file(tmp_path, record(brand="nobody"))
    assert load.main(["--records", path], client=client(server())) == 1
    assert "its brand is not loaded" in capsys.readouterr().out


def test_without_the_key_the_command_names_the_variable_only(tmp_path, capsys, monkeypatch):
    monkeypatch.delenv("PAYLOAD_SYSTEM_API_KEY", raising=False)
    assert load.main(["--records", records_file(tmp_path, record())]) == 1
    assert "PAYLOAD_SYSTEM_API_KEY" in capsys.readouterr().err
