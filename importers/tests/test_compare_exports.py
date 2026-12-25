"""A-3.1: what changed between the first export and the fresh one, and the list of files handed to Person B. Made-up
folders; nothing is read from a store."""

from __future__ import annotations

import csv
import hashlib
import json
from pathlib import Path

from zi_importers.migrate import compare_exports


def jsonl(path: Path, rows: list[dict]) -> None:
    path.write_text("".join(json.dumps(row) + "\n" for row in rows), encoding="utf-8")


def export(root: Path, name: str, brands: list[dict], records: list[dict], exceptions: int = 0) -> tuple[Path, Path]:
    raw, cleaned = root / f"export-{name}", root / f"cleaned-{name}"
    (raw / "metaobjects").mkdir(parents=True)
    cleaned.mkdir()
    (raw / "manifest.json").write_text(json.dumps({"export_date": name, "images": len(records)}), encoding="utf-8")
    (raw / "metaobjects" / "zi_brand.jsonl").write_text("{}\n", encoding="utf-8")
    jsonl(cleaned / "brands.jsonl", brands)
    jsonl(cleaned / "records.jsonl", records)
    (cleaned / "exceptions.csv").write_text("kind,handle\n" + "gap,x\n" * exceptions, encoding="utf-8")
    return raw, cleaned


def watch(handle: str, **values) -> dict:
    return {"handle": handle, "brand": "made-up", "title": handle, "case_material": "Steel", **values}


def run(tmp_path: Path, old: tuple[Path, Path], new: tuple[Path, Path], out: str = "handover") -> int:
    return compare_exports.main(["--old-export", str(old[0]), "--old", str(old[1]),
                                 "--new-export", str(new[0]), "--new", str(new[1]), "--out", str(tmp_path / out)])


def two(tmp_path: Path) -> tuple[tuple[Path, Path], tuple[Path, Path]]:
    brand = {"handle": "made-up", "name": "Made Up"}
    old = export(tmp_path, "2026-12-01", [brand], [watch("a"), watch("b"), watch("c")], exceptions=1)
    new = export(tmp_path, "2026-12-20", [{**brand, "name": "Made Up House"}],
                 [watch("a"), watch("b", case_material="Gold", reference="R1"), watch("d")], exceptions=3)
    return old, new


def test_it_counts_and_names_every_difference(tmp_path, capsys):
    old, new = two(tmp_path)
    assert run(tmp_path, old, new) == 0
    with (tmp_path / "handover" / "differences.csv").open(encoding="utf-8", newline="") as file:
        rows = [(r["kind"], r["handle"], r["change"], r["field"], r["old"], r["new"]) for r in csv.DictReader(file)]
    assert rows == [
        ("brand", "made-up", "changed", "name", "Made Up", "Made Up House"),
        ("watch", "b", "changed", "case_material", "Steel", "Gold"),
        ("watch", "b", "changed", "reference", "", "R1"),
        ("watch", "c", "removed", "", "", ""),
        ("watch", "d", "added", "", "", ""),
    ]
    summary = (tmp_path / "handover" / "summary.md").read_text(encoding="utf-8")
    assert "| watches | 3 | 3 | 1 | 1 | 1 |" in summary
    assert "| brands | 1 | 1 | 0 | 0 | 1 |" in summary
    assert "| exception rows | 1 | 3 |" in summary
    assert "| images | 3 | 3 |" in summary
    # The summary is what goes into the evidence file: counts only, none of the catalogue's words.
    assert "Made Up House" not in summary and "Gold" not in summary
    assert "watches 3 -> 3" in capsys.readouterr().out


def test_it_lists_every_file_handed_over_with_its_sha_256(tmp_path):
    old, new = two(tmp_path)
    assert run(tmp_path, old, new) == 0
    lines = (tmp_path / "handover" / "sha256.txt").read_text(encoding="utf-8").splitlines()
    assert [line.split("  ")[1] for line in lines] == [
        "export/manifest.json", "export/metaobjects/zi_brand.jsonl",
        "cleaned/brands.jsonl", "cleaned/exceptions.csv", "cleaned/records.jsonl"]
    assert lines[2].split("  ")[0] == hashlib.sha256((new[1] / "brands.jsonl").read_bytes()).hexdigest()
    assert "5 files" in (tmp_path / "handover" / "summary.md").read_text(encoding="utf-8")


def test_it_stops_and_writes_nothing_on_a_folder_that_is_not_complete(tmp_path, capsys):
    old, new = two(tmp_path)
    (new[1] / "records.jsonl").unlink()
    assert run(tmp_path, old, new) == 1
    assert not (tmp_path / "handover").exists()
    assert "records.jsonl" in capsys.readouterr().err


def test_it_never_writes_over_an_earlier_report(tmp_path):
    old, new = two(tmp_path)
    assert run(tmp_path, old, new) == 0
    before = (tmp_path / "handover" / "summary.md").read_bytes()
    assert run(tmp_path, new, old) == 1
    assert (tmp_path / "handover" / "summary.md").read_bytes() == before
