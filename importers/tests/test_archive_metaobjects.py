"""A-4.2: taking the old metaobjects off after the final export. The store is made up; nothing is sent anywhere."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from zi_importers.common.shopify_reader import HttpResponse, ShopifyError
from zi_importers.migrate import archive_metaobjects as archive

TYPES = ("zi_brand", "zi_watch", "zi_fact", "zi_price_point")
ENV = {
    "SHOPIFY_SHOP": "made-up-live.myshopify.com", "SHOPIFY_DEV_SHOP": "made-up-dev.myshopify.com",
    "SHOPIFY_DEV_WRITE_TOKEN": "dev-token-made-up", "SHOPIFY_LIVE_WRITE_TOKEN": "live-token-made-up",
}


class Store:
    def __init__(self) -> None:
        self.records = {kind: [{"id": f"gid://{kind}/{n}", "handle": f"{kind}-{n}", "status": "ACTIVE"} for n in (1, 2)]
                        for kind in TYPES}
        self.writes: list[tuple[str, str]] = []
        self.hosts: list[str] = []
        self.fail: list[str] = []

    def __call__(self, method, url, headers, body) -> HttpResponse:
        self.hosts.append(url.split("/")[2])
        sent = json.loads(body)
        answer = lambda data: HttpResponse(200, {}, json.dumps(data).encode())  # noqa: E731
        if "mutation" in sent["query"]:
            if self.fail:
                return answer({"errors": [{"message": f"refused, token {headers['X-Shopify-Access-Token']}",
                                           "extensions": {"code": self.fail.pop(0)}}]})
            rid = sent["variables"]["id"]
            status = sent["variables"]["metaobject"]["capabilities"]["publishable"]["status"]
            next(r for rows in self.records.values() for r in rows if r["id"] == rid)["status"] = status
            self.writes.append((rid, status))
            return answer({"data": {"metaobjectUpdate": {"metaobject": {"id": rid}, "userErrors": []}}})
        nodes = [{"id": r["id"], "handle": r["handle"],
                  "capabilities": {"publishable": None if r["status"] is None else {"status": r["status"]}}}
                 for r in self.records[sent["variables"]["type"]]]
        return answer({"data": {"metaobjects": {"nodes": nodes, "pageInfo": {"hasNextPage": False, "endCursor": None}}}})


def export(tmp_path: Path, store: Store, *, missing: tuple[str, ...] = ()) -> Path:
    folder = tmp_path / "export"
    (folder / "metaobjects").mkdir(parents=True, exist_ok=True)
    counts = {}
    for kind in TYPES:
        if kind in missing:
            continue
        rows = [{"id": r["id"], "handle": r["handle"], "type": kind} for r in store.records[kind]]
        (folder / "metaobjects" / f"{kind}.jsonl").write_text("".join(json.dumps(r) + "\n" for r in rows), encoding="utf-8")
        counts[kind] = len(rows)
    manifest = {"export_date": "2026-12-23", "metaobject_types": counts, "expected_types_missing": list(missing)}
    (folder / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    return folder


def run(tmp_path: Path, store: Store, *argv: str, env: dict | None = None) -> tuple[int, str]:
    said: list[str] = []
    code = archive.main(list(argv), environ=ENV if env is None else env, transport=store, say=said.append, sleep=lambda _: None)
    return code, "\n".join(said)


def apply_args(tmp_path: Path, folder: Path, *more: str) -> list[str]:
    return ["--export", str(folder), "--record", str(tmp_path / "record.jsonl"), "--apply", *more]


def test_a_dry_run_lists_every_record_and_asks_nothing(tmp_path: Path) -> None:
    store = Store()
    code, said = run(tmp_path, store, "--export", str(export(tmp_path, store)), env={})
    assert code == 0 and store.hosts == []
    for kind in TYPES:
        assert f"{kind}-1" in said and f"{kind}-2" in said
    assert "8 records" in said


def test_apply_unpublishes_every_record_and_deletes_nothing(tmp_path: Path) -> None:
    store = Store()
    code, said = run(tmp_path, store, *apply_args(tmp_path, export(tmp_path, store)))
    assert code == 0, said
    assert {status for _, status in store.writes} == {"DRAFT"} and len(store.writes) == 8
    assert set(store.hosts) == {ENV["SHOPIFY_DEV_SHOP"]}  # the live store only with --live
    assert "token-made-up" not in said + (tmp_path / "record.jsonl").read_text(encoding="utf-8")

    again_code, _ = run(tmp_path, store, *apply_args(tmp_path, tmp_path / "export"))
    assert again_code == 0 and len(store.writes) == 8


def test_live_is_used_only_when_asked(tmp_path: Path) -> None:
    store = Store()
    run(tmp_path, store, *apply_args(tmp_path, export(tmp_path, store), "--live"))
    assert set(store.hosts) == {ENV["SHOPIFY_SHOP"]}


def test_undo_publishes_exactly_what_was_taken_off(tmp_path: Path) -> None:
    store = Store()
    store.records["zi_fact"][0]["status"] = "DRAFT"  # already off before we came: undo must leave it off
    run(tmp_path, store, *apply_args(tmp_path, export(tmp_path, store)))
    store.writes.clear()
    record = str(tmp_path / "record.jsonl")

    dry_code, dry = run(tmp_path, store, "--undo", record)
    assert dry_code == 0 and store.writes == [] and "7 records" in dry

    code, _ = run(tmp_path, store, "--undo", record, "--apply")
    assert code == 0 and len(store.writes) == 7 and {s for _, s in store.writes} == {"ACTIVE"}
    assert store.records["zi_fact"][0]["status"] == "DRAFT"
    assert run(tmp_path, store, "--undo", record, "--apply")[0] == 0 and len(store.writes) == 7


def test_nothing_is_changed_when_the_record_cannot_be_written(tmp_path: Path) -> None:
    store = Store()
    folder = export(tmp_path, store)
    (tmp_path / "record.jsonl").mkdir()  # a folder where the file should be
    code, _ = run(tmp_path, store, *apply_args(tmp_path, folder))
    assert code == 2 and store.writes == []


def test_undo_knows_a_record_whose_answer_was_lost(tmp_path: Path) -> None:
    # Issue 95, point 2: the store can carry out a change whose answer never arrives.
    store = Store()
    folder = export(tmp_path, store)
    lost: list[str] = []

    def losing(method, url, headers, body) -> HttpResponse:
        answer = store(method, url, headers, body)
        if "mutation" in json.loads(body)["query"] and not lost:
            lost.append(json.loads(body)["variables"]["id"])
            raise ShopifyError("the made-up answer never came")
        return answer

    code, _ = run(tmp_path, losing, *apply_args(tmp_path, folder))  # type: ignore[arg-type]
    assert code == 1 and len(store.writes) == 8
    assert run(tmp_path, store, *apply_args(tmp_path, folder))[0] == 0 and len(store.writes) == 8
    store.writes.clear()
    assert run(tmp_path, store, "--undo", str(tmp_path / "record.jsonl"), "--apply")[0] == 0
    assert (lost[0], "ACTIVE") in store.writes and len(store.writes) == 8


def test_undo_leaves_alone_a_record_shopify_refused_to_take_off(tmp_path: Path) -> None:
    store = Store()
    folder = export(tmp_path, store)
    store.fail = ["ACCESS_DENIED"]
    assert run(tmp_path, store, *apply_args(tmp_path, folder))[0] == 1 and len(store.writes) == 7
    store.writes.clear()
    assert run(tmp_path, store, "--undo", str(tmp_path / "record.jsonl"), "--apply")[0] == 0 and len(store.writes) == 7


def test_a_record_the_export_does_not_hold_stops_everything(tmp_path: Path) -> None:
    store = Store()
    folder = export(tmp_path, store)
    store.records["zi_watch"].append({"id": "gid://zi_watch/9", "handle": "newer", "status": "ACTIVE"})
    code, said = run(tmp_path, store, *apply_args(tmp_path, folder))
    assert code == 1 and store.writes == [] and "newer" in said


@pytest.mark.parametrize("damage", ["missing type", "short file"])
def test_an_incomplete_export_is_refused(tmp_path: Path, damage: str) -> None:
    store = Store()
    folder = export(tmp_path, store, missing=("zi_fact",) if damage == "missing type" else ())
    if damage == "short file":
        (folder / "metaobjects" / "zi_watch.jsonl").write_text("", encoding="utf-8")
    code, _ = run(tmp_path, store, *apply_args(tmp_path, folder))
    assert code == 2 and store.hosts == []


def test_a_type_that_cannot_be_unpublished_is_reported(tmp_path: Path) -> None:
    store = Store()
    for row in store.records["zi_price_point"]:
        row["status"] = None
    code, said = run(tmp_path, store, *apply_args(tmp_path, export(tmp_path, store)))
    assert code == 1 and len(store.writes) == 6
    assert "cannot be unpublished" in said and "zi_price_point-1" in said


def test_it_gives_up_after_three_failures_and_never_shows_the_token(tmp_path: Path) -> None:
    store = Store()
    folder = export(tmp_path, store)
    store.fail = ["ACCESS_DENIED"] * 5
    code, said = run(tmp_path, store, *apply_args(tmp_path, folder))
    assert code == 1 and len(store.fail) == 2 and store.writes == []
    assert "token-made-up" not in said


def test_a_throttled_answer_is_tried_again(tmp_path: Path) -> None:
    store = Store()
    folder = export(tmp_path, store)
    store.fail = ["THROTTLED"]
    assert run(tmp_path, store, *apply_args(tmp_path, folder))[0] == 0 and len(store.writes) == 8


@pytest.mark.parametrize(
    "change", [{"SHOPIFY_DEV_SHOP": ENV["SHOPIFY_SHOP"]}, {"SHOPIFY_DEV_WRITE_TOKEN": ""}, {"SHOPIFY_SHOP": ""},
               {"SHOPIFY_DEV_SHOP": "example.com"},
               # Issue 95, point 1: written this way, the live name never equals the dev name.
               {"SHOPIFY_SHOP": f"https://{ENV['SHOPIFY_DEV_SHOP']}"}, {"SHOPIFY_SHOP": "Made-Up-Dev.myshopify.com"}],
)
def test_the_store_must_be_named_properly(tmp_path: Path, change: dict) -> None:
    store = Store()
    code, _ = run(tmp_path, store, *apply_args(tmp_path, export(tmp_path, store)), env={**ENV, **change})
    assert code == 2 and store.hosts == []
