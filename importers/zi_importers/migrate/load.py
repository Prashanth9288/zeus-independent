"""The watch loader (A-1.10): what loading ``records.jsonl`` would change, then doing it.

    python -m zi_importers.migrate.load --records data/normalised/<date>/records.jsonl           (dry run)
    python -m zi_importers.migrate.load --records ... --apply

It signs in as the importer's system user (PAYLOAD_SYSTEM_API_KEY, ZI_SERVER_URL) and writes through PayloadClient.
The rules (guide A-1.10):

- A dry run unless ``--apply`` is given.
- A watch is found by its Shopify handle. ``importHash`` is the hash of what the last import left there, so a later edit
  by a person shows: a watch edited here, or one typed in by hand, is a conflict and is not written.
- Only the owner can change a hold on a watch that exists, so a record that carries a hold and another description than the
  stored one is a conflict. A hold the owner cleared never comes back, and stops no other change.
  A hold the stored watch does not have is listed for the owner on every run.
- A watch missing from the file is reported and never deleted. Nothing is ever deleted.
- ``importedAt`` is filled in last, when the watch and all its rows are there. A watch with ``importHash`` and without it is
  half loaded, and the next run finishes it.
- Market notes, value history and price points are only added. Photos are added when a watch is created or a half-loaded
  one is finished; on a loaded watch a new or different photo is listed and never written. A row that differs is left alone.
- A collection is found by its name, then by its address (the brand's handle and the name as a slug), so two spellings
  of one name never ask for the same address twice. One that cannot be made fails its own watches only.
- After writing, each watch is read back: a value the server did not keep is reported, a hold and the source fields too.

A new watch is a draft: ``status`` is never sent.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
import unicodedata
from collections.abc import Collection, Iterable, Mapping
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path
from typing import Any

from zi_importers.common.payload_client import PayloadAuthError, PayloadClient, PayloadError

__all__ = ["ApplyReport", "Existing", "Plan", "Write", "apply", "build_plan", "build_writes", "content_hash",
           "id_of", "load_existing", "main", "slug", "update_data"]

# records.jsonl key -> field of the watches table: the values a later import may update.
_CONTENT = {
    "title": "title", "subtitle": "subtitle", "reference": "reference", "edition_type": "editionType",
    "production_status": "productionStatus", "audience": "audience", "last_checked": "lastChecked",
    "case_material": "caseMaterial", "case_diameter_mm": "caseDiameterMm", "case_diameter_text": "caseDiameterText",
    "case_text": "caseText", "thickness_mm": "thicknessMm", "dial_colour": "dialColour", "strap": "strap",
    "movement": "movement", "calibre": "calibre", "power_reserve_h": "powerReserveH",
    "water_resistance_m": "waterResistanceM", "complications": "complications", "limited_to": "limitedTo",
    "year_introduced": "yearIntroduced", "year_discontinued": "yearDiscontinued", "year_text": "yearText",
    "description": "description", "retail_price_usd": "retailPriceUsd", "retail_price_original": "retailPriceOriginal",
    "retail_currency": "retailCurrency", "retail_price_as_of_text": "retailPriceAsOfText",
    "retail_source_url": "retailSourceUrl", "source_url": "sourceUrl",
}
# Set when the watch is created and never changed by an import (the server lets only the owner change most of them).
_ONCE = {"handle": "handle", "source_handle": "sourceHandle", "shopify_visibility": "shopifyVisibility",
         "shopify_source": "shopifySource", "hold_reasons": "holdReasons"}
_HASHED = (*_CONTENT.values(), "brand", "watchCollection")
# The server fills these in by itself, so a stored default means the same as no value.
_DEFAULTS = {"editionType": "unknown", "productionStatus": "not_confirmed", "audience": "unspecified"}
_DATES = ("lastChecked", "date")

# Related rows: table -> the fields that identify one row of a watch.
_ROW_KEYS = {"images": ("url",), "market-notes": ("date", "basis"), "value-history": ("year",),
             "price-points": ("kind", "date", "sourceUrl", "amountUsd")}


def _plain(name: str, value: Any) -> Any:
    """One value in the form both sides are compared in; None for "nothing there"."""
    if isinstance(value, Mapping) and "id" in value:
        value = value["id"]
    if value is None or value == "" or value == [] or value == _DEFAULTS.get(name, object()):
        return None
    if isinstance(value, float) and value.is_integer():
        return int(value)
    if isinstance(value, str) and name in _DATES:
        return value[:10]
    if isinstance(value, list):
        return [_plain(name, item) for item in value]
    return value


def content_hash(doc: Mapping[str, Any]) -> str:
    """The hash of the values an import writes and may update, from a table record or from the data about to be sent."""
    values = {name: plain for name in _HASHED if (plain := _plain(name, doc.get(name))) is not None}
    return hashlib.sha256(json.dumps(values, sort_keys=True, ensure_ascii=False).encode("utf-8")).hexdigest()


def update_data(data: Mapping[str, Any], doc: Mapping[str, Any]) -> dict[str, Any]:
    """The content fields of ``data`` that differ from the record. A value the import no longer has is not cleared."""
    return {name: data[name] for name in _HASHED
            if name in data and _plain(name, data[name]) != _plain(name, doc.get(name))}


def _not_kept(data: Mapping[str, Any], doc: Mapping[str, Any]) -> list[str]:
    """The fields sent that the stored record does not hold. Payload drops a field the account may not set in silence."""
    return sorted(name for name in (*_HASHED, *_ONCE.values())
                  if name in data and _plain(name, data[name]) != _plain(name, doc.get(name)))


def _photo(item: Mapping[str, Any], position: int) -> dict:
    row = {"url": item["url"], "permission": item.get("permission", "not_cleared"), "position": position}
    for key, name in (("alt", "alt"), ("credit", "credit"), ("source_url", "sourceUrl"), ("fill_frame", "fillFrame")):
        if item.get(key):
            row[name] = item[key]
    return row


def _renamed(item: Mapping[str, Any], names: Mapping[str, str]) -> dict:
    return {names[key]: value for key, value in item.items() if key in names and value is not None}


def build_writes(record: Mapping[str, Any], *, brand: Any, collection: Any = None) -> tuple[dict, dict[str, list[dict]]]:
    """The data of one watch and its related rows (which get the watch's id when they are written)."""
    data = {name: record[key] for key, name in {**_ONCE, **_CONTENT}.items()
            if record.get(key) not in (None, "", [])}
    data["brand"] = brand
    if collection is not None:
        data["watchCollection"] = collection
    note = {"low_usd": "lowUsd", "high_usd": "highUsd", "date": "date", "basis": "basis", "sources": "sources",
            "data_points": "dataPoints", "position": "position", "scope": "scope"}
    estimate = record.get("estimate")
    point = {"kind": "kind", "amount_usd": "amountUsd", "date": "date", "source_url": "sourceUrl"}
    history = {"year": "year", "usd": "usd", "source": "source"}
    children = {
        "images": [_photo(item, position) for position, item in enumerate(record.get("images") or [])],
        "market-notes": [_renamed(estimate, note)] if estimate else [],
        "value-history": [_renamed(item, history) for item in record.get("value_history") or []],
        "price-points": [_renamed(item, point) for item in record.get("price_points") or []],
    }
    return data, children


@dataclass
class Write:
    """One watch to create or update, with the related rows it still needs."""

    handle: str
    data: dict
    children: dict[str, list[dict]]
    brand: Any
    id: Any = None
    collection: tuple[Any, str] | None = None  # (brand id, address) of a collection still to be made
    changes: dict = field(default_factory=dict)  # field -> {"from", "to"} of an update
    finish: str | None = None  # the day to write as importedAt once every row is there; None on a watch already loaded


@dataclass
class Plan:
    collections: list[dict] = field(default_factory=list)
    create: list[Write] = field(default_factory=list)
    update: list[Write] = field(default_factory=list)
    complete: list[Write] = field(default_factory=list)  # nothing to change, but rows are missing or it was half loaded
    conflicts: list[dict] = field(default_factory=list)
    unchanged: list[str] = field(default_factory=list)
    missing: list[str] = field(default_factory=list)
    rows_differ: list[dict] = field(default_factory=list)
    rejected: list[dict] = field(default_factory=list)
    # Watches whose record carries a hold that the stored watch does not have: cleared by the owner, or found only now.
    holds: list[str] = field(default_factory=list)
    # Record handle -> the handle of the watch already here that it was matched with, where the two differ; None when it is
    # not certain which watch it is. Not part of the difference a person approves.
    belongs_to: dict[str, str | None] = field(default_factory=dict)

    def diff(self) -> dict:
        """The shape an import run stores (contract importers.md)."""
        return {
            "create": [write.handle for write in self.create],
            "update": [{"handle": write.handle, "fields": sorted(write.changes), "changes": write.changes}
                       for write in self.update],
            "conflicts": self.conflicts,
            "unchanged": self.unchanged,
            "missing": self.missing,
            "rows_differ": self.rows_differ,
        }


@dataclass
class Existing:
    brands: list[dict]
    watches: list[dict]
    collections: list[dict]
    rows: dict[str, list[dict]]


def load_existing(client: PayloadClient) -> Existing:
    """Everything already there that the plan has to be compared with."""
    return Existing(
        brands=client.find("brands"),
        watches=client.find("watches"),
        collections=client.find("watch-collections"),
        rows={table: client.find(table) for table in _ROW_KEYS},
    )


def id_of(value: Any) -> Any:
    return value["id"] if isinstance(value, Mapping) else value


def _key(table: str, row: Mapping[str, Any]) -> tuple:
    return tuple(_plain(name, row.get(name)) for name in _ROW_KEYS[table])


def _reference(value: Any) -> str:
    return re.sub(r"[^A-Z0-9]", "", str(value or "").upper())


def slug(name: str) -> str:
    plain = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode("ascii").lower()
    return re.sub(r"[^a-z0-9]+", "-", plain).strip("-")


def _differs(row: Mapping[str, Any], old: Mapping[str, Any]) -> bool:
    """Whether a stored row says something else. A photo's permission is the owner's: only a take-down is news."""
    return any(_plain(name, value) != _plain(name, old.get(name)) for name, value in row.items()
               if name != "permission" or value == "removed_on_request")


def _new_rows(watch_id: Any, handle: str, children: Mapping[str, list[dict]], have: Mapping[tuple, list[dict]],
              plan: Plan, *, loaded: bool) -> dict[str, list[dict]]:
    """The related rows still to add; a row that is there but differs, or a new photo of a loaded watch, is only listed."""
    wanted: dict[str, list[dict]] = {}
    for table, rows in children.items():
        there = {_key(table, row): row for row in have.get((table, watch_id), [])}
        missing, different = [], 0
        for row in rows:
            old = there.get(_key(table, row))
            if old is None:
                missing.append(row)
            elif _differs(row, old):
                different += 1
        only_listed = loaded and table == "images"
        if missing and not only_listed:
            wanted[table] = missing
        if different or (missing and only_listed):
            plan.rows_differ.append({"handle": handle, "collection": table, "missing": len(missing), "different": different})
    return wanted


def build_plan(records: Iterable[Mapping[str, Any]], existing: Existing, *, run_id: str, today: str,
               match_reference: bool = False, elsewhere: Collection[str] = ()) -> Plan:
    """What loading the records would change. Reads nothing and writes nothing.

    ``match_reference`` is for sources other than the Shopify copy: a record with no source handle that matches no watch
    by handle is matched by brand and reference, so a watch already here is not made twice. Such a run does not
    call a watch missing when it is already marked discontinued, or when its last import (``importRunId``) is one of
    ``elsewhere``, the runs of other sources: it may never have been on this one.
    """
    plan = Plan()
    brands: dict[str, dict] = {}
    for doc in existing.brands:
        brands.setdefault(str(doc.get("handle")), doc)
    brands.update({str(doc["sourceHandle"]): doc for doc in existing.brands if doc.get("sourceHandle")})
    by_source = {doc["sourceHandle"]: doc for doc in existing.watches if doc.get("sourceHandle")}
    by_handle = {doc.get("handle"): doc for doc in existing.watches}
    by_name = {(id_of(doc.get("brand")), str(doc.get("name")).casefold()): doc["id"] for doc in existing.collections}
    by_address = {(id_of(doc.get("brand")), doc.get("handle")): doc["id"] for doc in existing.collections}
    by_reference: dict[tuple, list[dict]] = {}
    for doc in existing.watches:
        if _reference(doc.get("reference")):
            by_reference.setdefault((id_of(doc.get("brand")), _reference(doc.get("reference"))), []).append(doc)
    matched: set[Any] = set()
    rows: dict[tuple, list[dict]] = {}
    for table, docs in existing.rows.items():
        for doc in docs:
            rows.setdefault((table, id_of(doc.get("watch"))), []).append(doc)

    seen: set[str] = set()
    planned: dict[tuple, dict] = {}
    covered: set[Any] = set()
    for record in records:
        handle, title = str(record.get("handle") or ""), record.get("title")
        source = str(record.get("source_handle") or handle)
        reject = lambda reason, name=handle: plan.rejected.append({"handle": name, "reason": reason})  # noqa: E731
        if not handle or not title or not record.get("brand"):
            reject("a record needs a handle, a title and a brand")
            continue
        if source in seen:
            reject("the file holds this watch twice")
            continue
        seen.add(source)
        brand = brands.get(str(record["brand"]))
        if brand is None:
            reject("its brand is not loaded")
            continue
        covered.add(brand["id"])

        name = str(record.get("collection") or "").strip()
        ending = slug(name)
        key = (brand["id"], f"{brand.get('sourceHandle') or brand.get('handle')}-{ending}")
        collection = (by_name.get((brand["id"], name.casefold())) or by_address.get(key)) if name else None
        if name and collection is None and not ending:
            reject("its collection name has no letter or digit for an address")
            continue
        data, children = build_writes(record, brand=brand["id"], collection=collection)
        write = Write(handle=handle, data=data, children=children, brand=brand["id"])
        if name and collection is None:
            planned.setdefault(key, {"brand": brand["id"], "name": name, "handle": key[1]})
            write.collection = key

        doc = by_source.get(source) or by_handle.get(handle)
        if doc is None and match_reference and not record.get("source_handle"):
            same = by_reference.get((brand["id"], _reference(record.get("reference"))), [])
            if len(same) > 1:
                matched.update(item["id"] for item in same)
                plan.belongs_to[handle] = None
                plan.conflicts.append({"handle": handle, "reason": "more than one watch has this reference", "fields": []})
                continue
            doc = same[0] if same else None
        if doc is None:
            data["importHash"] = None  # filled in once the collection has its id
            data["importRunId"], write.finish = run_id, today
            plan.create.append(write)
            continue
        write.id = doc["id"]
        matched.add(doc["id"])
        if id_of(doc.get("brand")) != brand["id"] or (
                record.get("source_handle") and doc.get("sourceHandle") and doc["sourceHandle"] != source):
            plan.conflicts.append({"handle": handle, "reason": "the handle belongs to another record", "fields": []})
            plan.belongs_to[handle] = None
            continue
        if doc.get("handle") != handle:
            plan.belongs_to[handle] = doc.get("handle")
        changes = update_data(data, doc)
        if write.collection:
            changes["watchCollection"] = None
        if "description" not in changes and set(data.get("holdReasons") or []) - set(doc.get("holdReasons") or []):
            plan.holds.append(handle)
        if data.get("holdReasons") and "description" in changes:
            reason = "the record carries a hold and another description; only the owner can set a hold here"
        elif changes and (not doc.get("importHash") or content_hash(doc) != doc["importHash"]):
            reason = "edited here since the last import" if doc.get("importHash") else "typed in by hand"
        else:
            reason = ""
        if reason:
            conflict = {"handle": handle, "reason": reason, "fields": sorted(changes)}
            if doc.get("handle") != handle:
                conflict["existing"] = doc.get("handle")
            plan.conflicts.append(conflict)
            continue
        loaded = bool(doc.get("importedAt")) or not doc.get("importHash")
        write.finish = None if loaded else today
        write.children = _new_rows(doc["id"], handle, children, rows, plan, loaded=loaded)
        if changes:
            write.changes = {name: {"from": _plain(name, doc.get(name)),
                                    "to": planned[key]["name"] if name == "watchCollection" and write.collection
                                    else _plain(name, value)} for name, value in changes.items()}
            write.data = {**changes, "importRunId": run_id, "importHash": content_hash({**doc, **changes})}
            if loaded:
                write.data["importedAt"] = today
            plan.update.append(write)
        else:
            plan.unchanged.append(handle)
            if write.children or write.finish:
                plan.complete.append(write)

    wanted = {write.collection for write in (*plan.create, *plan.update) if write.collection}
    plan.collections = [item for key, item in planned.items() if key in wanted]
    plan.missing = sorted(doc.get("sourceHandle") or doc.get("handle") for doc in existing.watches
                          if doc.get("importHash") and (match_reference or doc.get("sourceHandle"))
                          and doc["id"] not in matched and doc.get("sourceHandle") not in seen
                          and id_of(doc.get("brand")) in covered
                          and not (match_reference and (doc.get("productionStatus") == "discontinued"
                                                        or doc.get("importRunId") in elsewhere)))
    return plan


@dataclass
class ApplyReport:
    created: list[str] = field(default_factory=list)
    updated: list[str] = field(default_factory=list)
    rows_created: int = 0
    failed: list[dict] = field(default_factory=list)
    mismatched: list[dict] = field(default_factory=list)


def apply(client: PayloadClient, plan: Plan) -> ApplyReport:
    """Write the plan. A watch or collection that fails is reported and the rest go on; a refused key stops everything."""
    report = ApplyReport()
    made: dict[tuple, Any] = {}
    not_made: dict[tuple, str] = {}
    for item in plan.collections:
        key = (item["brand"], item["handle"])
        try:
            made[key] = client.create("watch-collections", item)["id"]
        except PayloadAuthError:
            raise
        except PayloadError as error:
            not_made[key] = f"its collection was not made: {error}"

    written: list[tuple[str, Any, dict]] = []
    for kind, write in [*(("create", w) for w in plan.create), *(("update", w) for w in plan.update),
                        *(("complete", w) for w in plan.complete)]:
        try:
            data = dict(write.data)
            if write.collection in not_made:
                raise PayloadError(not_made[write.collection])
            if write.collection:
                data["watchCollection"] = made[write.collection]
            if kind == "create":
                data["importHash"] = content_hash(data)
                write.id = client.create("watches", data)["id"]
                report.created.append(write.handle)
                written.append((write.handle, write.id, data))
            elif kind == "update":
                if write.collection:
                    stored = client.find("watches", {"id": {"equals": write.id}})[0]
                    data["importHash"] = content_hash({**stored, **data})
                client.update("watches", write.id, data)
                report.updated.append(write.handle)
                written.append((write.handle, write.id, data))
            for table, rows in write.children.items():
                for row in rows:
                    extra = {"brand": write.brand} if table == "images" else {}
                    client.create(table, {**row, **extra, "watch": write.id})
                    report.rows_created += 1
            if write.finish:
                client.update("watches", write.id, {"importedAt": write.finish})
        except PayloadAuthError:
            raise
        except PayloadError as error:
            report.failed.append({"handle": write.handle, "reason": str(error)})

    if written:
        stored = {doc["id"]: doc for doc in client.find("watches")}
        for handle, watch_id, data in written:
            lost = _not_kept(data, stored.get(watch_id, {}))
            if lost:
                report.mismatched.append({"handle": handle, "fields": lost})
    return report


def _lines(plan: Plan, report: ApplyReport | None) -> list[str]:
    extra = sum(len(rows) for write in (*plan.create, *plan.update, *plan.complete) for rows in write.children.values())
    lines = ["Applied." if report else "Dry run: nothing was written. Add --apply to write."]
    lines.append(f"Watches: {len(plan.create)} to create, {len(plan.update)} to update, {len(plan.unchanged)} unchanged, "
                 f"{len(plan.conflicts)} conflicts, {len(plan.missing)} missing, {len(plan.rejected)} rejected")
    lines.append(f"Related rows to add: {extra}; rows that differ and are left alone: {len(plan.rows_differ)}")
    if any(write.children.get("images") for write in (*plan.create, *plan.update, *plan.complete)):
        lines.append("Each new photo is not_cleared until the owner clears it in the admin")
    lines.extend(f"  conflict {c['handle']}: {c['reason']} ({', '.join(c['fields'])})" for c in plan.conflicts)
    lines.extend(f"  hold to look at: {handle}: its description quotes a price and it has no hold here. The owner cleared it, "
                 "or it is found only now" for handle in plan.holds)
    lines.extend(f"  missing from the file: {handle}" for handle in plan.missing)
    lines.extend(f"  rejected {r['handle']}: {r['reason']}" for r in plan.rejected)
    if report:
        lines.append(f"Written: {len(report.created)} created, {len(report.updated)} updated, {report.rows_created} rows")
        lines.extend(f"  failed {f['handle']}: {f['reason']}" for f in report.failed)
        lines.extend(f"  not kept by the server {m['handle']}: {', '.join(m['fields'])}" for m in report.mismatched)
    return lines


def main(argv: list[str] | None = None, *, client: PayloadClient | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m zi_importers.migrate.load", description=__doc__.split("\n")[0])
    parser.add_argument("--records", required=True, help="records.jsonl from the normaliser")
    parser.add_argument("--apply", action="store_true", help="write; without it nothing is written")
    args = parser.parse_args(argv)
    try:
        text = Path(args.records).read_text(encoding="utf-8")
        records = [json.loads(line) for line in text.splitlines() if line.strip()]
        client = client or PayloadClient.from_env()
        today = date.today().isoformat()
        plan = build_plan(records, load_existing(client), run_id=f"load-{today}", today=today)
        report = apply(client, plan) if args.apply else None
    except (OSError, ValueError, PayloadError) as error:
        print(f"stopped: {error}", file=sys.stderr)
        return 1
    print("\n".join(_lines(plan, report)))
    return 1 if plan.rejected or (report and (report.failed or report.mismatched)) else 0


if __name__ == "__main__":
    sys.exit(main())
