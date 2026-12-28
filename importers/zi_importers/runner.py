"""The importer runner (A-5.1, PIPE-1 and PIPE-2): collect one brand, compare, record the run, apply once approved.

    python -m zi_importers.runner --config configs/<brand>.toml [--saved <folder of saved pages>]
    python -m zi_importers.runner --apply-run <import run id>

A run never writes a watch. It stores what would change on an ``import-runs`` row: nothing to change closes it as
``applied``; anything else waits as ``pending_approval`` until a person sets it to ``approved``, and only then does
``--apply-run`` write it. A bot or human check ends the run as ``blocked`` with exit code 3 (the brand then needs data
from the owner). Exit codes: 0 finished, 1 failed or refused, 2 wrong usage, 3 stopped at a check.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
import traceback
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from zi_importers import config, sources
from zi_importers.common.blocks import EXIT_BLOCKED, Blocked, needs_owner_data
from zi_importers.common.http import FetchError, HttpClientTransport, PoliteFetcher
from zi_importers.common.payload_client import PayloadClient, PayloadError
from zi_importers.common.robots import RobotsDisallowed
from zi_importers.common.throttle import DailyLimitReached, SystemClock, Throttle
from zi_importers.migrate import claims, load, normalize
from zi_importers.saved_pages import InstantClock, SavedPages

__all__ = ["Outcome", "apply_run", "build_records", "clock", "main", "run"]

_WAITING = ("create", "update", "conflicts", "missing", "rows_differ")
_FAILURES = (FetchError, RobotsDisallowed, DailyLimitReached, PayloadError, OSError, ValueError)
_THIS_COMPUTER = ("localhost", "127.0.0.1", "::1")


@dataclass
class Outcome:
    status: str  # an ImportRuns status, or "refused" when no run was started
    exit_code: int
    run_id: Any = None
    folder: Path | None = None
    diff: dict | None = None
    requested: list[str] = field(default_factory=list)
    message: str = ""


def clock() -> str:
    return datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%S.000Z")


def _refused(message: str, run_id: Any = None) -> Outcome:
    return Outcome("refused", 1, run_id=run_id, message=message)


def build_records(brand: config.BrandConfig, collected) -> tuple[list[dict], list[dict], list[dict]]:
    """Records in the shape of records.jsonl, the exception rows, and the photo addresses found.

    A watch that gives no record makes ``collected`` incomplete: it was not read, so it may be one we already have.
    """
    records: dict[str, dict] = {}
    rows: list[dict] = []
    photos: dict[str, list[dict]] = {}
    for item in collected.items:
        data = dict(item.data)
        if item.url:
            data.setdefault("source_url", item.url)
            if "retail_price_original" in data:
                data.setdefault("retail_source_url", item.url)
        name = str(data.get("reference") or data.get("title") or "")
        handle = f"{brand.brand}-{load.slug(name)}" if load.slug(name) else ""
        record, found = normalize.normalize_item(data, handle=handle, brand=brand.brand)
        rows.extend(found)
        rows.extend(claims.exception_row("dropped_value", brand.brand, handle, name, "the page gives different values for this",
                                         value=value) for name, value in item.differing.items())
        if record is None:
            collected.complete = False
            continue
        if handle in records:
            reason = f"two pages give the same watch; the second is {item.url}"
            rows.append(claims.exception_row("duplicate", brand.brand, handle, None, reason))
            continue
        records[handle] = record
        credit = brand.photos.get("credit", "") if item.credit is None else item.credit
        photos[handle] = [
            {"handle": handle, "url": url, "credit": credit, "source_url": item.url, "permission": item.permission,
             "position": position}
            for position, url in enumerate(item.photos)
        ]
    for url, reason in collected.problems:
        rows.append(claims.exception_row("unreadable_page", brand.brand, None, None, reason, value=url, watch_count=None))
    rows.extend(collected.rows)
    ordered = sorted(records)
    return [records[h] for h in ordered], rows, [photo for h in ordered for photo in photos[h]]


def _plan(client: PayloadClient, records: list[dict], run_id: Any, now: str, complete: bool, *, brand_id: Any,
          source_id: Any) -> load.Plan:
    elsewhere = {f"run-{row['id']}" for row in client.find("import-runs", {"brand": {"equals": brand_id}})
                 if load.id_of(row.get("source")) != source_id}
    plan = load.build_plan(records, load.load_existing(client), run_id=f"run-{run_id}", today=now[:10],
                           match_reference=True, elsewhere=elsewhere)
    if not complete or plan.rejected:
        plan.missing = []  # something was not read, so nothing can be called gone
    return plan


def _placed(photos: list[dict], plan: load.Plan) -> list[dict]:
    """The photos under the handle their watch has in the database; ``record`` is then the handle in records.jsonl.

    A photo without one sure watch is left out: once copied to Shopify it could be put nowhere. Its watch is a conflict in
    the difference, and the next run lists the photo when that is settled.
    """
    placed = []
    for photo in photos:
        watch = plan.belongs_to.get(photo["handle"], photo["handle"])
        if watch is not None:
            placed.append(photo if watch == photo["handle"] else {**photo, "handle": watch, "record": photo["handle"]})
    return placed


class _Recording:
    def __init__(self, transport) -> None:
        self.transport, self.requested = transport, []

    def __call__(self, url, headers, timeout, max_bytes):
        self.requested.append(url)
        return self.transport(url, headers, timeout, max_bytes)


def run(brand: config.BrandConfig, *, client: PayloadClient, runs_dir: str | Path, now: Callable[[], str] = clock,
        saved: str | Path | None = None) -> Outcome:
    # Saved pages are for a trial: what comes out of them must not reach the real admin and be approved by mistake.
    if saved and urlsplit(client.base_url).hostname not in _THIS_COMPUTER:
        return _refused("saved pages are for a trial: a run made from them is written only to an admin on this computer")
    listed = client.find("sources", {"name": {"equals": brand.source}})
    hosts = sources.KINDS[brand.kind].source_hosts(brand)
    if len(listed) != 1 or (hosts and urlsplit(str(listed[0].get("url"))).hostname not in hosts):
        return _refused(f"{brand.source!r} is not a listed source for this site; the owner or an editor adds it")
    brands = (client.find("brands", {"sourceHandle": {"equals": brand.brand}})
              or client.find("brands", {"handle": {"equals": brand.brand}}))
    if not brands:
        return _refused(f"the brand {brand.brand} is not loaded")
    allowed = listed[0].get("dailyLimit")
    daily = brand.daily_limit if allowed is None else min(brand.daily_limit, int(allowed))
    if daily < 1:
        return _refused(f"{brand.source!r} allows no requests")

    transport = _Recording(SavedPages(saved) if saved else HttpClientTransport())
    throttle = Throttle(clock=InstantClock() if saved else SystemClock(), spacing_seconds=brand.spacing_seconds,
                        daily_limit=daily, state_path=None if saved else Path(runs_dir).parent / "throttle.json")
    fetcher = PoliteFetcher(throttle=throttle, transport=transport, max_bytes=brand.max_bytes)

    started = now()
    run_id = client.create("import-runs", {"brand": brands[0]["id"], "source": listed[0]["id"], "startedAt": started,
                                           "status": "running"})["id"]
    folder = Path(runs_dir) / str(run_id)
    result: dict[str, Any] = {"brand": brand.brand, "source": brand.source, "run_id": run_id}
    diff, code, message = None, 0, ""
    try:
        folder.mkdir(parents=True, exist_ok=True)
        collected = sources.KINDS[brand.kind].collect(brand, fetcher.fetch)
        records, rows, photos = build_records(brand, collected)
        if not records and sources.KINDS[brand.kind].NEEDS == "urls":
            claims.write_exceptions(folder / "exceptions.csv", rows)
            raise ValueError("no usable watch was found: the site may have changed, or the settings file does not match it")
        plan = _plan(client, records, run_id, started, collected.complete, brand_id=brands[0]["id"],
                     source_id=listed[0]["id"])
        diff = plan.diff()
        rows += [claims.exception_row("rejected_watch", brand.brand, r["handle"], None, r["reason"])
                 for r in plan.rejected]
        normalize.write_jsonl(folder / "records.jsonl", records)
        normalize.write_jsonl(folder / "photos.jsonl", _placed(photos, plan))
        claims.write_exceptions(folder / "exceptions.csv", rows)
        if records and len(plan.rejected) == len(records):
            raise ValueError("no usable watch was found: the loader refused every record (exceptions.csv says why)")
        result["complete"] = collected.complete and not plan.rejected
        result["records_sha256"] = hashlib.sha256((folder / "records.jsonl").read_bytes()).hexdigest()
        status = "pending_approval" if plan.complete or any(diff[key] for key in _WAITING) else "applied"
    except Blocked as blocked:
        status, code, message = "blocked", EXIT_BLOCKED, str(blocked)
        result.update(needs_owner_data(brand.brand, blocked, detected_at=now()))
    except _FAILURES as error:
        status, code, message = "failed", 1, str(error)
        result["error"] = message
    except Exception as error:  # a mistake in the code: the row must not stay on "running", which nobody would see end
        traceback.print_exc()
        status, code, message = "failed", 1, f"unexpected {type(error).__name__}: {error}"
        result["error"] = message

    finished = now()
    result.update(status=status, finished_at=finished)
    try:
        (folder / "result.json").write_text(json.dumps(result, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    except OSError as error:  # without this file the run could never be applied
        if code == 0:
            status, code, message = "failed", 1, str(error)
    changes = {"status": status, "finishedAt": finished}
    if diff is not None:
        changes["diff"] = diff
    client.update("import-runs", run_id, changes)
    return Outcome(status, code, run_id=run_id, folder=folder, diff=diff, requested=transport.requested, message=message)


def apply_run(run_id: Any, *, client: PayloadClient, runs_dir: str | Path, now: Callable[[], str] = clock) -> Outcome:
    """Write an approved run, if the records and the difference are still the ones that were approved."""
    found = client.find("import-runs", {"id": {"equals": run_id}})
    if len(found) != 1:
        return _refused(f"there is no import run {run_id}", run_id)
    row = found[0]
    if row.get("status") != "approved":
        return _refused(f"run {run_id} is {row.get('status')}, not approved", run_id)
    folder = Path(runs_dir) / str(row["id"])
    try:
        result = json.loads((folder / "result.json").read_text(encoding="utf-8"))
        content = (folder / "records.jsonl").read_bytes()
    except (OSError, ValueError):
        return _refused(f"the files of run {run_id} are not on this computer", run_id)
    if hashlib.sha256(content).hexdigest() != result.get("records_sha256"):
        return _refused("the records file changed after the run; run the importer again", run_id)

    records = [json.loads(line) for line in content.decode("utf-8").splitlines() if line.strip()]
    plan = _plan(client, records, row["id"], now(), bool(result.get("complete")), brand_id=load.id_of(row.get("brand")),
                 source_id=load.id_of(row.get("source")))
    diff = plan.diff()
    if diff != row.get("diff"):
        client.update("import-runs", row["id"], {"status": "pending_approval", "diff": diff})
        return Outcome("pending_approval", 1, run_id=row["id"], folder=folder, diff=diff,
                       message="the data changed since the approval; look at the new difference")
    report = load.apply(client, plan)
    status = "failed" if report.failed or report.mismatched else "applied"
    client.update("import-runs", row["id"], {"status": status, "finishedAt": now()})
    message = "; ".join(f"{item['handle']}: {item.get('reason') or item.get('fields')}"
                        for item in (*report.failed, *report.mismatched))
    return Outcome(status, 0 if status == "applied" else 1, run_id=row["id"], folder=folder, diff=diff, message=message)


def main(argv: list[str] | None = None, *, client: PayloadClient | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m zi_importers.runner", description=__doc__.split("\n")[0])
    what = parser.add_mutually_exclusive_group(required=True)
    what.add_argument("--config", help="one brand's settings file")
    what.add_argument("--apply-run", help="write an import run that a person has approved")
    parser.add_argument("--saved", help="read saved pages from this folder instead of the web")
    parser.add_argument("--runs", default="data/runs", help="where run files are kept")
    args = parser.parse_args(argv)
    try:
        brand = config.load_config(args.config) if args.config else None
        client = client or PayloadClient.from_env()
        if brand:
            outcome = run(brand, client=client, saved=args.saved, runs_dir=args.runs)
        else:
            outcome = apply_run(args.apply_run, client=client, runs_dir=args.runs)
    except (OSError, ValueError, PayloadError) as error:
        print(f"stopped: {error}", file=sys.stderr)
        return 1
    counts = ", ".join(f"{len(value)} {key}" for key, value in (outcome.diff or {}).items())
    number = "run " if outcome.run_id is None else f"run {outcome.run_id}: "
    print(number + outcome.status + (f" ({counts})" if counts else ""))
    if outcome.message:
        print(outcome.message)
    return outcome.exit_code


if __name__ == "__main__":
    sys.exit(main())
