"""B-1.13 (plan v2 Task 14, step 1): the per-brand reconcile table and the validation checks.

    uv run --directory importers --env-file ../.env python -m zi_importers.migrate.reconcile \\
        --export <from-A>/export/<date> --normalised <from-A>/cleaned/<date> --sha256 <from-A>/sha256.txt \\
        --snapshot <zi_brand_watch_totals_2026-12-07.csv> [--reasons reasons.csv] [--out data/reports/reconcile.md]

Person B's file inside Person A's importers project. It reads Person A's modules and changes none of them.

- ``--sha256`` is checked first. It is the list Person A's compare_exports hands over (A-1.11): ``export/<path>`` for
  every file of the export folder and ``cleaned/<name>`` for the three normalised files. Every one of those files must
  be on it with the right hash, or nothing else is read (exit 2). The checked files are copied to a temporary folder as
  they are hashed, and only the copy is read afterwards.
- A brand is matched by its Shopify handle (``sourceHandle``), then by its handle, as the loader matches it, so a brand
  the owner renamed stays one row. A brand copied but not loaded, a brand in the database only, and watches the export
  lists without a brand (row ``(no brand)``) are differences.
- The tier is shown as a column only ("whether the tier matches"); after a clean load it reads "not set in the
  database", because only the owner sets the tier.
- The export counts and the claims come from Person A's export folder (A-1.9: ``manifest.json``, ``metaobjects/``,
  ``theme/``) and normalised files (A-1.11: ``brands.jsonl``, ``records.jsonl``, ``exceptions.csv``). The export is also
  normalised again here by Person A's own ``normalise_export``, so "every claim in today's export is in exceptions.csv"
  and "the D6 omissions equal the export" are compared with what the export itself gives. The saved brand pages, which alone
  show the badges and percentages, are read from ``pages/`` inside the export folder, so their hashes are checked too.
- The snapshot counts come from ``zi_brand_watch_totals_2026-12-07.csv`` (``brand_handle``,
  ``total_watches_on_brand_page``), read only.
- The database is read through the importer's system user (``PAYLOAD_SYSTEM_API_KEY``, ``ZI_SERVER_URL``) with
  ``PayloadClient.find`` only: brands, watches and facts. Nothing is ever written. On the real database this is a
  real-database step (AP-6), run by Person B with the owner present, after B-1.12.
- ``--reasons`` is a CSV file (``brand,reason``) a person writes for differences the files cannot explain, for example
  a watch removed on Shopify since 7 December.

It prints one row per brand: the 7 December snapshot count, the export count, how many were copied, the database count,
how many were live on Shopify in the export and in the database, the tier against the exported brand record, and every
difference with its reason. Then the checks. Exit 0 when every check passes and every difference has a reason; 1 when
not; 2 when an input is wrong (nothing is then read from the database).
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import os
import re
import sys
import tempfile
import unicodedata
from collections import Counter
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, TextIO

from zi_importers.common.payload_client import (
    MissingCredentials,
    PayloadClient,
    PayloadError,
)
from zi_importers.migrate import claims, normalize

__all__ = ["CHECKS", "BadInput", "Database", "Inputs", "Report", "checked_copy", "main", "read_database", "read_inputs",
           "reconcile", "render"]

EXPECTED = "expected about 123 brands and 4,769 watches, 11 badges and 1 percentage claim listed"
EXPECTED_BADGES, EXPECTED_PERCENTAGES = 11, 1
NORMALISED_FILES = ("brands.jsonl", "records.jsonl", "exceptions.csv")
# The values left out because they had no source (D6), as normalize.py lists them.
D6_FIELDS = ("estimate", "estimate_sources", "retail_price", "value_history", "price_point")
NO_REASON = "NO REASON"
NO_BRAND = "(no brand)"  # watches the export lists without a brand it holds
SHOWN = 20  # handles named in one cell or check before "and N more"

CHECKS = (
    "Everything is a draft",
    "No badge is on",
    "No percentage is on",
    "Every price-quote watch has its hold",
    "Every claim in the export is in exceptions.csv",
    "Value omissions (D6) equal the export",
    "Every exported fact was loaded or listed",
    "Every record has a sourceHandle and a shopifyVisibility",
)


class BadInput(Exception):
    """An input file is missing, wrong or not on the SHA-256 list. Nothing is read from the database."""


# --- reading the files -------------------------------------------------------------------------------------------------


def _plain_name(name: str) -> bool:
    """A name on the SHA-256 list is a plain relative path: checked as text, before any file is touched."""
    text = name.replace("\\", "/")
    parts = text.split("/")
    return bool(text) and not text.startswith("/") and ":" not in text and ".." not in parts and "" not in parts


def _key_of(relative: str) -> str:
    return os.path.normcase(relative.replace("\\", "/"))


def _digest(path: Path) -> tuple[str, bytes]:
    data = path.read_bytes()
    return hashlib.sha256(data).hexdigest(), data


def checked_copy(list_file: Path, export: Path, normalised: Path, dest: Path) -> tuple[Path, Path]:
    """Copy every file reconcile reads into ``dest``, each checked against the SHA-256 list as it is copied.

    The list is the one Person A's compare_exports hands over (A-1.11): ``<sha-256>  export/<path>`` for every file of
    the export folder and ``<sha-256>  cleaned/<name>`` for the three normalised files, so ``export/`` means
    ``--export`` and ``cleaned/`` means ``--normalised`` wherever the list sits. Its names are checked as text first (no
    drive, no network path, no ``..``) and only the files reconcile needs are opened. Everything afterwards reads the
    copy, so a file changed or added after the check is never read. Returns the copied export and normalised folders.
    """
    try:
        lines = list_file.read_text(encoding="utf-8").splitlines()
    except (OSError, UnicodeDecodeError) as error:
        raise BadInput(f"the SHA-256 list {list_file.name} cannot be read") from error
    listed: dict[str, str] = {}
    for number, line in enumerate(lines, start=1):
        if not line.strip():
            continue
        digest, sep, name = line.partition("  ")
        name = name.lstrip("*")
        digest = digest.lower()
        if not sep or len(digest) != 64 or any(c not in "0123456789abcdef" for c in digest) or not name:
            raise BadInput(f"line {number} of the SHA-256 list is not '<sha-256>  <file>'")
        top = name.replace("\\", "/").split("/", 1)[0]
        if not _plain_name(name) or top not in ("export", "cleaned") or "/" not in name.replace("\\", "/"):
            raise BadInput(f"line {number} of the SHA-256 list names a file outside export/ and cleaned/")
        if listed.setdefault(_key_of(name), digest) != digest:
            raise BadInput(f"line {number} of the SHA-256 list gives a second hash for {_plain_text(name)}")

    export_root = export.resolve()
    wanted: list[tuple[str, Path, Path]] = []
    for path in sorted(export_root.rglob("*")):
        relative = path.relative_to(export_root).as_posix()
        if path.is_symlink():
            raise BadInput(f"export/{relative} is a link; the export must hold plain files only")
        if path.is_file():
            wanted.append((f"export/{relative}", path, dest / "export" / relative))
    wanted += [(f"cleaned/{name}", normalised / name, dest / "cleaned" / name) for name in NORMALISED_FILES]

    problems: list[str] = []
    for name, source, target in wanted:
        if source.is_symlink() or not source.is_file():
            problems.append(f"{name} is not there")
            continue
        digest = listed.get(_key_of(name))
        if digest is None:
            problems.append(f"{name} is not on the SHA-256 list")
            continue
        found, data = _digest(source)
        if found != digest:
            problems.append(f"{name} does not match its SHA-256")
            continue
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
    if problems:
        raise BadInput("; ".join(_plain_text(p) for p in problems))
    return dest / "export", dest / "cleaned"


def _jsonl(path: Path) -> list[dict]:
    try:
        rows = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]
    except (OSError, UnicodeDecodeError) as error:
        raise BadInput(f"{path.name} cannot be read as UTF-8 text") from error
    except (ValueError, RecursionError) as error:
        raise BadInput(f"{path.name} holds a line that is not JSON") from error
    if not all(isinstance(row, dict) for row in rows):
        raise BadInput(f"{path.name} holds a line that is not a record")
    return rows


def _csv(path: Path, needed: Sequence[str]) -> list[dict[str, str]]:
    try:
        with path.open(encoding="utf-8-sig", newline="") as handle:
            reader = csv.DictReader(handle)
            rows = list(reader)
            columns = reader.fieldnames or []
    except (OSError, UnicodeDecodeError, csv.Error) as error:
        raise BadInput(f"{path.name} cannot be read as a UTF-8 CSV file") from error
    missing = [name for name in needed if name not in columns]
    if missing:
        raise BadInput(f"{path.name} has no column {', '.join(missing)}")
    return rows


def _count(text: str | None) -> int | None:
    text = (text or "").strip()
    if not text:
        return None
    try:
        return int(text)
    except ValueError as error:
        raise BadInput(f"'{text}' is not a whole number") from error


@dataclass
class Inputs:
    export_date: str
    brands: list[dict]  # brands.jsonl
    records: list[dict]  # records.jsonl
    exceptions: list[dict[str, str]]  # exceptions.csv
    today: list[dict]  # the rows Person A's normaliser gives for the same export now
    has_pages: bool  # the export holds the saved brand pages
    snapshot: dict[str, int | None]
    exported_facts: int
    manifest_facts: int | None
    reasons: dict[str, str] = field(default_factory=dict)


def _snapshot(rows: Sequence[Mapping[str, str]]) -> dict[str, int | None]:
    counts: dict[str, int | None] = {}
    for row in rows:
        handle = (row.get("brand_handle") or "").strip()
        if not handle:
            continue
        if handle in counts:
            raise BadInput(f"the 7 Dec snapshot names {_plain_text(handle)} twice")
        counts[handle] = _count(row["total_watches_on_brand_page"])
    return counts


def _bases_file(manifest: Mapping[str, Any], export: Path) -> None:
    """Person A's normaliser reads ``theme/<brand_bases_file>``: it must be a plain name inside the checked export."""
    name = manifest.get("brand_bases_file")
    if name is None:
        return
    if not isinstance(name, str) or not _plain_name(name):
        raise BadInput("manifest.json names a brand_bases_file outside the export folder")
    path = export / "theme" / name
    if not path.resolve().is_relative_to(export.resolve()):
        raise BadInput("manifest.json names a brand_bases_file outside the export folder")


def read_inputs(export: Path, normalised: Path, snapshot: Path, *, sha256: Path, work: Path,
                reasons: Path | None = None) -> Inputs:
    """Check and copy the handed-over files into ``work``, then read only the copy (and the snapshot and reasons)."""
    if not (export / "manifest.json").is_file():
        raise BadInput(f"{export.name} has no manifest.json: not an export folder")
    export, normalised = checked_copy(sha256, export, normalised, work)
    try:
        manifest = json.loads((export / "manifest.json").read_text(encoding="utf-8"))
    except (ValueError, UnicodeDecodeError, RecursionError) as error:
        raise BadInput("manifest.json is not JSON") from error
    if not isinstance(manifest, dict):
        raise BadInput("manifest.json is not a JSON object")
    export_date = manifest.get("export_date")
    if not isinstance(export_date, str) or re.fullmatch(r"\d{4}-\d{2}-\d{2}", export_date) is None:
        raise BadInput("manifest.json has no export_date of the form YYYY-MM-DD")
    _bases_file(manifest, export)
    pages = export / "pages"
    try:
        today = normalize.normalise_export(export, pages=pages if pages.is_dir() else None).rows
    except (OSError, ValueError, RecursionError) as error:
        raise BadInput("the export cannot be normalised again") from error
    facts_file = export / "metaobjects" / f"{normalize_fact_type()}.jsonl"
    exported_facts = len(_jsonl(facts_file)) if facts_file.is_file() else 0
    facts_entry = manifest.get("brand_facts")
    manifest_facts = facts_entry.get("count") if isinstance(facts_entry, dict) else None
    snapshot_rows = _csv(snapshot, ("brand_handle", "total_watches_on_brand_page"))
    found_reasons = {}
    if reasons is not None:
        for row in _csv(reasons, ("brand", "reason")):
            if (row.get("brand") or "").strip() and (row.get("reason") or "").strip():
                found_reasons[row["brand"].strip()] = row["reason"].strip()
    exceptions = _csv(normalised / "exceptions.csv", claims.EXCEPTION_COLUMNS)
    for row in exceptions:
        _count(row["watch_count"])  # a bad count is a wrong input now, not a crash after the database read
    return Inputs(
        export_date=export_date,
        brands=[b for b in _jsonl(normalised / "brands.jsonl") if isinstance(b.get("handle"), str)],
        records=_jsonl(normalised / "records.jsonl"),
        exceptions=exceptions,
        today=today,
        has_pages=pages.is_dir(),
        snapshot=_snapshot(snapshot_rows),
        exported_facts=exported_facts,
        manifest_facts=manifest_facts if isinstance(manifest_facts, int) else None,
        reasons=found_reasons,
    )


def normalize_fact_type() -> str:
    """The metaobject type of the brand facts (Person A's export, contract C2 section 5)."""
    from zi_importers.migrate import export as export_module

    return export_module.FACT_TYPE


# --- reading the database ------------------------------------------------------------------------------------------------


@dataclass
class Database:
    brands: list[dict]
    watches: list[dict]
    facts: list[dict]


def read_database(client: PayloadClient) -> Database:
    """Brands, watches and facts, through ``find`` only (the client has no delete; reconcile never creates or updates)."""
    return Database(brands=client.find("brands"), watches=client.find("watches"), facts=client.find("facts"))


# --- the table and the checks ------------------------------------------------------------------------------------------


def _id(value: Any) -> Any:
    return value.get("id") if isinstance(value, Mapping) else value


def _names(items: Sequence[str]) -> str:
    items = sorted(items)
    shown = ", ".join(items[:SHOWN])
    return shown + (f" and {len(items) - SHOWN} more" if len(items) > SHOWN else "")


@dataclass
class BrandRow:
    brand: str
    snapshot: int | None
    export: int
    copied: int
    database: int
    live_export: int
    live_database: int
    tier: str
    explained: list[str] = field(default_factory=list)
    unexplained: list[str] = field(default_factory=list)
    reason: str | None = None

    @property
    def has_no_reason(self) -> bool:
        return bool(self.unexplained) and not self.reason


@dataclass
class Check:
    name: str
    passed: bool
    detail: str


@dataclass
class Report:
    export_date: str
    rows: list[BrandRow]
    checks: list[Check]
    totals: dict[str, int]

    @property
    def no_reason(self) -> int:
        return sum(len(row.unexplained) for row in self.rows if row.has_no_reason)

    @property
    def ok(self) -> bool:
        return all(check.passed for check in self.checks) and self.no_reason == 0


def _key(row: Mapping[str, Any]) -> tuple:
    return tuple((row.get(name) or "") for name in ("kind", "brand", "handle", "field", "wording"))


def reconcile(inputs: Inputs, db: Database) -> Report:
    # A brand is found by its Shopify handle (sourceHandle), then by its handle, as the loader finds it (load.py).
    brand_handle = {_id(b): _brand_key(b) for b in db.brands}
    db_watches: dict[str, list[dict]] = {}
    for watch in db.watches:
        db_watches.setdefault(brand_handle.get(_id(watch.get("brand")), "?"), []).append(watch)
    copied: dict[str, list[dict]] = {}
    for record in inputs.records:
        copied.setdefault(str(record.get("brand") or NO_BRAND), []).append(record)

    # Watches the export holds that were not copied, per brand, with Person A's own reason.
    not_copied: dict[str, Counter] = {}
    for row in inputs.exceptions:
        brand = row.get("brand") or NO_BRAND
        if row["kind"] == "excluded_brand":
            not_copied.setdefault(brand, Counter())["of an excluded brand (never imported)"] += _count(row["watch_count"]) or 0
        elif row["kind"] in ("rejected_watch", "duplicate"):
            not_copied.setdefault(brand, Counter())[f"{row['kind'].replace('_', ' ')}: {row['reason']}"] += 1

    export_tier = {row["brand"]: row["value"] for row in inputs.exceptions
                   if row["kind"] == "owner_field" and row["field"] == "tier" and row.get("brand")}
    db_brand = {_brand_key(b): b for b in db.brands}
    copied_brands = {_brand_key(b) for b in inputs.brands}

    handles = sorted({*inputs.snapshot, *copied, *not_copied, *db_watches, *db_brand, *copied_brands} - {""})
    rows: list[BrandRow] = []
    for handle in handles:
        records, watches = copied.get(handle, []), db_watches.get(handle, [])
        skipped = not_copied.get(handle, Counter())
        exported = len(records) + sum(skipped.values())
        source = {str(r.get("source_handle") or r.get("handle")) for r in records}
        loaded = {str(w.get("sourceHandle") or w.get("handle")) for w in watches}
        row = BrandRow(
            brand=handle,
            snapshot=inputs.snapshot.get(handle),
            export=exported,
            copied=len(records),
            database=len(watches),
            live_export=sum(1 for r in records if r.get("shopify_visibility") == "live"),
            live_database=sum(1 for w in watches if w.get("shopifyVisibility") == "live"),
            tier=_tier(export_tier.get(handle), db_brand.get(handle, {}).get("tier")),
            reason=inputs.reasons.get(handle),
        )
        row.explained = [f"{count} {why}" for why, count in sorted(skipped.items()) if count]
        if handle == NO_BRAND:
            row.unexplained.append("watches whose brand the export does not name")
        if handle in copied_brands and handle not in db_brand:
            row.unexplained.append("brand not loaded")
        if handle in db_brand and handle not in copied_brands:
            row.unexplained.append("brand in the database, not in the export")
        if row.snapshot is None and exported:
            row.unexplained.append(f"not in the 7 Dec snapshot, {exported} in the export")
        elif row.snapshot is not None and row.snapshot != exported:
            row.unexplained.append(f"7 Dec snapshot {row.snapshot}, export {exported}")
        if source - loaded:
            row.unexplained.append(f"not loaded: {_names(list(source - loaded))}")
        if loaded - source:
            row.unexplained.append(f"in the database, not in the export: {_names(list(loaded - source))}")
        if row.live_export != row.live_database and not (source ^ loaded):
            row.unexplained.append(f"live on Shopify: export {row.live_export}, database {row.live_database}")
        rows.append(row)

    checks = [
        _all_draft(db), _no_badge(db), _no_percentage(db), _holds(inputs, db), _claims_listed(inputs),
        _d6(inputs), _facts(inputs, db, brand_handle), _sources(db),
    ]
    listed_claims = Counter(row["field"] for row in inputs.exceptions if row["kind"] == "claim")
    totals = {
        "brands_copied": len(inputs.brands),
        "brands_database": len(db.brands),
        "badges": listed_claims[claims.RETAIL_BADGE],
        "percentages": listed_claims[claims.PERCENT_BELOW],
    }
    return Report(export_date=inputs.export_date, rows=rows, checks=checks, totals=totals)


def _brand_key(brand: Mapping[str, Any]) -> str:
    return str(brand.get("sourceHandle") or brand.get("handle") or "")


def _tier(exported: str | None, stored: Any) -> str:
    stored = str(stored).strip() if stored not in (None, "") else None
    if not exported:
        return "no tier in the export" if stored is None else f"set in the database only ({stored})"
    if stored is None:
        return f"not set in the database (export: {exported})"
    return f"matches ({stored})" if stored == exported else f"differs (export: {exported}, database: {stored})"


def _check(name: str, problems: list[str], passed_detail: str) -> Check:
    if not problems:
        return Check(name, True, passed_detail)
    shown = "; ".join(problems[:SHOWN]) + (f"; and {len(problems) - SHOWN} more" if len(problems) > SHOWN else "")
    return Check(name, False, shown)


def _all_draft(db: Database) -> Check:
    problems = [f"brand {b.get('handle')} is {b.get('status')}" for b in db.brands if b.get("status") != "draft"]
    problems += [f"watch {w.get('handle')} is {w.get('status')}" for w in db.watches if w.get("status") != "draft"]
    return _check(CHECKS[0], problems, f"{len(db.brands)} brands and {len(db.watches)} watches, all drafts")


def _no_badge(db: Database) -> Check:
    on = [f"brand {b.get('handle')} has its badge on" for b in db.brands if b.get("underRetail") is True]
    return _check(CHECKS[1], on, "no brand has under retail on")


def _no_percentage(db: Database) -> Check:
    on = [f"watch {w.get('handle')} has its percentage on" for w in db.watches
          if isinstance(w.get("percentClaim"), Mapping) and w["percentClaim"].get("verified") is True]
    return _check(CHECKS[2], on, "no watch has a percentage on")


def _holds(inputs: Inputs, db: Database) -> Check:
    """Every copied record that carries the price hold has it in the database; every other price quote is not copied."""
    by_source = {str(w.get("sourceHandle") or w.get("handle")): w for w in db.watches}
    problems, held = [], 0
    with_hold = set()
    for record in inputs.records:
        if claims.HOLD_TEXT not in (record.get("hold_reasons") or []):
            continue
        handle = str(record.get("handle"))
        with_hold.add((str(record.get("brand")), handle))
        watch = by_source.get(str(record.get("source_handle") or handle))
        if watch is None:
            problems.append(f"{handle} is not in the database")
        elif claims.HOLD_TEXT not in (watch.get("holdReasons") or []):
            problems.append(f"{handle} has no hold")
        else:
            held += 1
    # A price quote with no held record must belong to a watch that was never loaded (duplicate, rejected, excluded).
    never = {(row.get("brand"), row.get("handle")) for row in inputs.exceptions if row["kind"] in ("duplicate", "rejected_watch")}
    excluded = {row.get("brand") for row in inputs.exceptions if row["kind"] == "excluded_brand"}
    not_copied = 0
    for row in inputs.exceptions:
        if row["kind"] != "claim" or row["field"] != claims.PRICE_IN_TEXT or not row.get("handle"):
            continue
        key = (row.get("brand"), row.get("handle"))
        if key in with_hold:
            continue
        if key in never or row.get("brand") in excluded:
            not_copied += 1
        else:
            problems.append(f"{row['handle']} quotes a price, but its copied record has no hold")
    return _check(CHECKS[3], problems, f"{held} held" + (f", {not_copied} not copied" if not_copied else ""))


def _claims_listed(inputs: Inputs) -> Check:
    listed = {_key(row) for row in inputs.exceptions}
    today = [row for row in inputs.today if row["kind"] == "claim"]
    missing = [f"{row['kind']} {row.get('handle') or row.get('brand')} {row.get('field')}" for row in today
               if _key(row) not in listed]
    if not inputs.has_pages and any(row["field"] in (claims.RETAIL_BADGE, claims.PERCENT_BELOW) for row in inputs.exceptions):
        missing.append("badges or percentages of saved pages are listed, but the export has no pages/ folder to check them")
    return _check(CHECKS[4], missing, f"{len(today)} found in the export, all listed")


def _d6(inputs: Inputs) -> Check:
    listed = Counter(row["field"] for row in inputs.exceptions if row["kind"] == "dropped_value" and row["field"] in D6_FIELDS)
    today = Counter(row["field"] for row in inputs.today if row["kind"] == "dropped_value" and row["field"] in D6_FIELDS)
    problems = [f"{name}: listed {listed[name]}, export {today[name]}" for name in D6_FIELDS if listed[name] != today[name]]
    return _check(CHECKS[5], problems, ", ".join(f"{name} {today[name]}" for name in D6_FIELDS))


def _facts(inputs: Inputs, db: Database, brand_handle: Mapping[Any, str]) -> Check:
    stored = {(brand_handle.get(_id(f.get("brand"))), str(f.get("statement"))) for f in db.facts if f.get("brand") is not None}
    copied = [(_brand_key(b), str(f.get("statement"))) for b in inputs.brands for f in b.get("facts") or []
              if isinstance(f, Mapping)]
    listed = sum(1 for row in inputs.exceptions if row["field"] == "facts")
    problems = [f"not loaded: {brand}: {statement}" for brand, statement in copied if (brand, statement) not in stored]
    if inputs.exported_facts > len(copied) + listed:
        problems.append(f"{inputs.exported_facts - len(copied) - listed} exported facts are neither loaded nor listed")
    if inputs.manifest_facts is not None and inputs.manifest_facts != inputs.exported_facts:
        problems.append(f"manifest.json counts {inputs.manifest_facts} facts, the export file holds {inputs.exported_facts}")
    loaded = len(copied) - sum(1 for p in problems if p.startswith("not loaded"))
    return _check(CHECKS[6], problems, f"exported {inputs.exported_facts}: loaded {loaded}, listed {listed}")


def _sources(db: Database) -> Check:
    problems = []
    for kind, docs in (("brand", db.brands), ("watch", db.watches)):
        for doc in docs:
            for name in ("sourceHandle", "shopifyVisibility"):
                if doc.get(name) in (None, ""):
                    problems.append(f"{kind} {doc.get('handle')} has no {name}")
    return _check(CHECKS[7], problems, "every brand and watch has both")


# --- the report ----------------------------------------------------------------------------------------------------------


def _plain_text(value: object) -> str:
    """One line with no control or format character (no terminal codes, no right-to-left override)."""
    text = "".join(" " if unicodedata.category(c) in ("Cc", "Cf") else c for c in str(value))
    return " ".join(text.split())


def _cell(value: object) -> str:
    """One table cell: plain text, and no character Markdown would read as a column, a link or HTML."""
    return "".join(f"\\{c}" if c in "\\|`*_[]<>#" else c for c in _plain_text(value))


def _num(value: int | None) -> str:
    return "-" if value is None else str(value)


def _reason(row: BrandRow) -> str:
    parts = [*row.explained, *row.unexplained]
    if row.unexplained:
        parts.append(f"reason: {row.reason}" if row.reason else NO_REASON)
    return "; ".join(parts) or "none"


def render(report: Report) -> str:
    lines = [
        f"# Reconcile table (B-1.13), export of {_cell(report.export_date)}",
        "",
        "Nothing was written: the database was read through the importer's account (find only).",
        "",
        "| Brand | 7 Dec snapshot | Export | Copied | Database | Live (export) | Live (database) | Tier | Difference and reason |",
        "|---|---|---|---|---|---|---|---|---|",
    ]
    for row in report.rows:
        lines.append("| " + " | ".join(_cell(v) for v in (
            row.brand, _num(row.snapshot), row.export, row.copied, row.database, row.live_export, row.live_database,
            row.tier, _reason(row))) + " |")
    snapshot_total = sum(row.snapshot or 0 for row in report.rows)
    lines.append("| Total | " + " | ".join(str(v) for v in (
        snapshot_total, sum(r.export for r in report.rows), sum(r.copied for r in report.rows),
        sum(r.database for r in report.rows), sum(r.live_export for r in report.rows),
        sum(r.live_database for r in report.rows))) + " |  |  |")
    t = report.totals
    lines += [
        "",
        (f"Brands: {t['brands_copied']} copied, {t['brands_database']} in the database. "
         f"Badges listed: {t['badges']} (expected about {EXPECTED_BADGES}). "
         f"Percentage claims listed: {t['percentages']} (expected about {EXPECTED_PERCENTAGES}). ({EXPECTED}.)"),
        "",
        "| Check | Result | Detail |",
        "|---|---|---|",
    ]
    lines += [f"| {c.name} | {'PASS' if c.passed else 'FAIL'} | {_cell(c.detail)} |" for c in report.checks]
    lines.append("")
    if report.no_reason:
        lines.append(f"{report.no_reason} differences have no reason: write one per brand in the --reasons file.")
    else:
        lines.append("Every difference has a reason.")
    return "\n".join(lines) + "\n"


# --- the command ---------------------------------------------------------------------------------------------------------


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="python -m zi_importers.migrate.reconcile", description="The per-brand reconcile table and its checks (B-1.13).")
    parser.add_argument("--export", required=True, type=Path, help="the export folder (A-1.9)")
    parser.add_argument("--normalised", required=True, type=Path, help="the folder of the three normalised files (A-1.11)")
    parser.add_argument("--sha256", required=True, type=Path, help="the SHA-256 list that came with them")
    parser.add_argument("--snapshot", required=True, type=Path, help="zi_brand_watch_totals_2026-12-07.csv")
    parser.add_argument("--reasons", type=Path, help="CSV brand,reason for differences the files cannot explain")
    parser.add_argument("--out", type=Path, help="also save the report to this new file")
    return parser


def main(argv: list[str] | None = None, *, client: PayloadClient | None = None, out: TextIO | None = None) -> int:
    out = out or sys.stdout
    args = _parser().parse_args(argv)
    with tempfile.TemporaryDirectory(prefix="zi-reconcile-") as work:
        try:
            if args.out is not None and (args.out.is_symlink() or args.out.exists()):
                raise BadInput(f"{args.out.name} is already there; a report is never overwritten")
            inputs = read_inputs(args.export, args.normalised, args.snapshot, sha256=args.sha256, work=Path(work),
                                 reasons=args.reasons)
            client = client or PayloadClient.from_env()
        except BadInput as error:
            print(f"refused: {_plain_text(error)}", file=out)
            return 2
        except MissingCredentials as error:  # names the variable, never a value
            print(f"refused: {_plain_text(error)}", file=out)
            return 2
        except PayloadError as error:
            print(f"refused: the importer settings were not accepted ({type(error).__name__})", file=out)
            return 2
        try:
            db = read_database(client)
        except PayloadError as error:
            # Only the status: a server's own message can name a host.
            print(f"stopped: the database could not be read (HTTP {error.status or 'no answer'})", file=out)
            return 2
        report = reconcile(inputs, db)
    text = render(report)
    print(text, end="", file=out)
    if args.out is not None:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        with args.out.open("x", encoding="utf-8", newline="\n") as handle:
            handle.write(text)
    return 0 if report.ok else 1


if __name__ == "__main__":
    sys.exit(main())
