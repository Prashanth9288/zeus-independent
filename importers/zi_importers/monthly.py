"""The monthly change check (A-5.10, PIPE-7): run every brand's importer and flag what changed.

    python -m zi_importers.monthly [--configs configs] [--saved <folder with one folder of saved pages per brand>]

Each brand is an ordinary import run, so nothing is written to a watch: the runs wait for approval and the import preview
shows them. The month's flags (new, discontinued, changed specs) are also written to ``data/monthly/<YYYY-MM>.json``.
Exit codes: 0 done, 1 a brand failed or was refused, 3 a brand showed a bot or human check.
"""

from __future__ import annotations

import argparse
import json
import sys
from collections.abc import Callable
from pathlib import Path

from zi_importers import config, runner
from zi_importers.common.blocks import EXIT_BLOCKED
from zi_importers.common.payload_client import PayloadClient, PayloadError

__all__ = ["SPEC_FIELDS", "check", "main"]

SPEC_FIELDS = {"caseMaterial", "caseDiameterMm", "caseDiameterText", "caseText", "thicknessMm", "dialColour", "strap",
               "movement", "calibre", "powerReserveH", "waterResistanceM", "complications", "limitedTo", "editionType",
               "productionStatus", "yearDiscontinued"}
_MADE_UP = (".example.com", ".example.net", ".example.org")


def _flags(diff: dict) -> dict:
    changed = []
    for update in diff.get("update", []):
        specs = {name: value for name, value in update["changes"].items() if name in SPEC_FIELDS}
        if specs:
            changed.append({"handle": update["handle"], "specs": specs})
    return {"new": diff.get("create", []), "discontinued": diff.get("missing", []), "changed": changed,
            "conflicts": [item["handle"] for item in diff.get("conflicts", [])]}


def check(configs_dir: str | Path, *, client: PayloadClient, runs_dir: str | Path, reports_dir: str | Path,
          now: Callable[[], str] = runner.clock, saved: str | Path | None = None) -> tuple[dict, int]:
    """One run for each brand's settings file; a brand that fails does not stop the others."""
    started = now()
    brands: list[dict] = []
    for path in sorted(Path(configs_dir).glob("*.toml")):
        if path.name == "market.toml":
            continue
        name = path.stem
        try:
            brand = config.load_config(path)
            name = brand.brand
            if not saved and brand.hosts and all(host.endswith(_MADE_UP) for host in brand.hosts):
                continue  # the made-up sample brand
            folder = Path(saved) / brand.brand if saved else None
            outcome = runner.run(brand, client=client, runs_dir=runs_dir, now=now, saved=folder)
            entry = {"brand": name, "status": outcome.status, "run_id": outcome.run_id, "message": outcome.message,
                     **_flags(outcome.diff or {})}
        except Exception as error:  # whatever went wrong here, the other brands and the report still get their turn
            entry = {"brand": name, "status": "failed", "run_id": None, "message": f"{type(error).__name__}: {error}",
                     **_flags({})}
        brands.append(entry)

    report = {"month": started[:7], "checked_at": started, "brands": brands,
              "needs_owner_data": [item["brand"] for item in brands if item["status"] == "blocked"]}
    target = Path(reports_dir) / f"{started[:7]}.json"
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    statuses = {item["status"] for item in brands}
    return report, EXIT_BLOCKED if "blocked" in statuses else 1 if statuses & {"failed", "refused"} else 0


def main(argv: list[str] | None = None, *, client: PayloadClient | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m zi_importers.monthly", description=__doc__.split("\n")[0])
    parser.add_argument("--configs", default="configs")
    parser.add_argument("--runs", default="data/runs")
    parser.add_argument("--reports", default="data/monthly")
    parser.add_argument("--saved", help="read saved pages from <folder>/<brand> instead of the web")
    args = parser.parse_args(argv)
    try:
        report, code = check(args.configs, client=client or PayloadClient.from_env(), runs_dir=args.runs,
                             reports_dir=args.reports, saved=args.saved)
    except (OSError, ValueError, PayloadError) as error:
        print(f"stopped: {error}", file=sys.stderr)
        return 1
    for item in report["brands"]:
        print(f"{item['brand']}: {item['status']}, {len(item['new'])} new, {len(item['discontinued'])} discontinued, "
              f"{len(item['changed'])} changed")
    return code


if __name__ == "__main__":
    sys.exit(main())
