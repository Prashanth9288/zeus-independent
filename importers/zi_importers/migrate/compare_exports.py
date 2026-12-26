"""What changed between the first export and the fresh one (A-3.1), and the files handed to Person B.

    uv run --directory importers python -m zi_importers.migrate.compare_exports \\
        --old-export data/export/<first> --old data/normalised/<first> \\
        --new-export data/export/<fresh> --new data/normalised/<fresh> --out data/handover/<fresh>

It reads files and nothing else. In ``--out`` (which must be new or empty; ``data/`` is git-ignored) it writes:

    summary.md        counts only: this is what goes into the evidence file
    differences.csv   every brand and watch added, removed or changed, field by field, with both values
    sha256.txt        every file of the fresh export and the three normalised files, with its SHA-256

Exit code: 0 written (differences or not); 1 stopped, nothing written (the message says why).
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import sys
from pathlib import Path

__all__ = ["main"]

_CLEANED = ("brands.jsonl", "exceptions.csv", "records.jsonl")
_COLUMNS = ("kind", "handle", "change", "field", "old", "new")


class _Stop(Exception):
    pass


def _read(export: Path, cleaned: Path) -> dict:
    for path in (export / "manifest.json", *(cleaned / name for name in _CLEANED)):
        if not path.is_file():
            raise _Stop(f"{path.name} is missing in {path.parent}")
    try:
        manifest = json.loads((export / "manifest.json").read_text(encoding="utf-8"))
        tables = {}
        for kind, name in (("brand", "brands.jsonl"), ("watch", "records.jsonl")):
            lines = (cleaned / name).read_text(encoding="utf-8").splitlines()
            tables[kind] = {row["handle"]: row for row in (json.loads(line) for line in lines if line.strip())}
        with (cleaned / "exceptions.csv").open(encoding="utf-8", newline="") as file:
            exceptions = sum(1 for _ in csv.DictReader(file))
    except (ValueError, KeyError, TypeError) as error:
        raise _Stop(f"a file of {cleaned} or its export cannot be read: {type(error).__name__}") from None
    return {**tables, "images": manifest.get("images"), "exceptions": exceptions}


def _shown(value: object) -> str:
    if value is None:
        return ""
    return value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, sort_keys=True)


def _differences(kind: str, old: dict, new: dict) -> list[tuple[str, ...]]:
    rows: list[tuple[str, ...]] = []
    for handle in sorted(set(old) | set(new)):
        if handle not in new:
            rows.append((kind, handle, "removed", "", "", ""))
        elif handle not in old:
            rows.append((kind, handle, "added", "", "", ""))
        else:
            before, after = old[handle], new[handle]
            for field in sorted(set(before) | set(after)):
                if before.get(field) != after.get(field):
                    rows.append((kind, handle, "changed", field, _shown(before.get(field)), _shown(after.get(field))))
    return rows


def _summary(old: dict, new: dict, rows: list[tuple[str, ...]], files: int) -> str:
    def line(kind: str, label: str) -> str:
        of = lambda change: len({row[1] for row in rows if row[0] == kind and row[2] == change})
        return f"| {label} | {len(old[kind])} | {len(new[kind])} | {of('added')} | {of('removed')} | {of('changed')} |"

    return "\n".join([
        "# Fresh export against the first one",
        "",
        "| What | First | Fresh | Added | Removed | Changed |",
        "|---|---|---|---|---|---|",
        line("brand", "brands"),
        line("watch", "watches"),
        "",
        "| What | First | Fresh |",
        "|---|---|---|",
        f"| exception rows | {old['exceptions']} | {new['exceptions']} |",
        f"| images | {old['images']} | {new['images']} |",
        "",
        f"Handed over: {files} files, each with its SHA-256 in sha256.txt. Every difference is in differences.csv.",
        "",
    ])


def _hashes(export: Path, cleaned: Path) -> list[str]:
    inside = sorted(path for path in export.rglob("*") if path.is_file())
    named = [(f"export/{path.relative_to(export).as_posix()}", path) for path in inside]
    named += [(f"cleaned/{name}", cleaned / name) for name in _CLEANED]
    return [f"{hashlib.sha256(path.read_bytes()).hexdigest()}  {name}" for name, path in named]


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m zi_importers.migrate.compare_exports",
                                     description=__doc__.split("\n")[0])
    for name in ("--old-export", "--old", "--new-export", "--new", "--out"):
        parser.add_argument(name, required=True, type=Path)
    args = parser.parse_args(argv)
    try:
        if args.out.exists() and any(args.out.iterdir()):
            raise _Stop(f"{args.out} is not empty: an earlier report is never written over")
        old, new = _read(args.old_export, args.old), _read(args.new_export, args.new)
        rows = [*_differences("brand", old["brand"], new["brand"]), *_differences("watch", old["watch"], new["watch"])]
        hashes = _hashes(args.new_export, args.new)
        args.out.mkdir(parents=True, exist_ok=True)
        with (args.out / "differences.csv").open("w", encoding="utf-8", newline="") as file:
            writer = csv.writer(file, lineterminator="\n")
            writer.writerow(_COLUMNS)
            writer.writerows(rows)
        (args.out / "sha256.txt").write_bytes(("\n".join(hashes) + "\n").encode("utf-8"))
        (args.out / "summary.md").write_bytes(_summary(old, new, rows, len(hashes)).encode("utf-8"))
    except (_Stop, OSError) as error:
        print(f"nothing was written: {error}", file=sys.stderr)
        return 1
    print(f"brands {len(old['brand'])} -> {len(new['brand'])}, watches {len(old['watch'])} -> {len(new['watch'])}, "
          f"{len(rows)} differences; written to {args.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
