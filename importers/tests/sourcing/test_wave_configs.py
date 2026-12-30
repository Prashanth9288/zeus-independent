"""A-6.2 to A-6.5 and A-6.9: every brand settings file is checked before a wave is run, and the sheet sent to a brand
that blocks automatic reading loads without an exception. Nothing here goes online."""

from __future__ import annotations

import csv
import io
import re
from pathlib import Path

from zi_importers import config, runner, wave_check
from zi_importers.sources import csv_import

IMPORTERS = Path(__file__).resolve().parents[2]


def settings(folder: Path, name: str, brand: str, extra: str = "", kind: str = "html_pages") -> Path:
    where = 'file = "supplied.csv"' if kind == "csv" else f'start_urls = ["https://www.{brand}.example.com/watches"]'
    fields = "" if kind == "csv" else '\n[fields]\ntitle = "h1"\nreference = ".ref"\n'
    path = folder / name
    path.write_text(f'brand = "{brand}"\nsource = "{brand} site"\nkind = "{kind}"\n{where}\n{fields}{extra}', encoding="utf-8")
    return path


def test_the_committed_settings_files_have_no_problem():
    assert wave_check.problems(IMPORTERS / "configs") == []


def test_a_broken_or_misnamed_file_is_named(tmp_path):
    settings(tmp_path, "wrong-name.toml", "made-up-one")
    (tmp_path / "broken.toml").write_text('brand = "rolex"\n', encoding="utf-8")
    (tmp_path / "market.toml").write_text("cap = 40\n", encoding="utf-8")  # the collector's, not a brand's
    found = wave_check.problems(tmp_path)
    assert len(found) == 2
    assert found[0].startswith("broken.toml:") and "never imported" in found[0]
    assert found[1].startswith("wrong-name.toml:") and "made-up-one.toml" in found[1]


def test_one_brand_may_have_a_second_file_for_a_second_source_but_not_two_for_one(tmp_path):
    settings(tmp_path, "made-up-one.toml", "made-up-one")
    settings(tmp_path, "made-up-one.again.toml", "made-up-one")
    assert [line.split(":")[0] for line in wave_check.problems(tmp_path)] == ["made-up-one.toml"]
    (tmp_path / "made-up-one.again.toml").write_text(
        (tmp_path / "made-up-one.toml").read_text(encoding="utf-8").replace("made-up-one site", "made-up-one archive"),
        encoding="utf-8")
    assert wave_check.problems(tmp_path) == []


def test_a_brand_whose_site_may_not_be_read_only_takes_a_file(tmp_path):
    for brand in ("girard-perregaux", "ulysse-nardin", "habring2", "vianney-halter", "j-n-shapiro",
                  "chopard", "franck-muller", "anton-suhanov"):
        settings(tmp_path, f"{brand}.toml", brand)
    found = wave_check.problems(tmp_path)
    assert len(found) == 8 and all("load a file" in line for line in found)
    for path in tmp_path.glob("*.toml"):
        settings(tmp_path, path.name, path.stem, kind="csv")
    assert wave_check.problems(tmp_path) == []


def test_no_photos_are_listed_for_the_brand_whose_photo_addresses_refuse(tmp_path):
    settings(tmp_path, "parmigiani-fleurier.toml", "parmigiani-fleurier", extra='\n[photos]\nselector = "img@src"\n')
    found = wave_check.problems(tmp_path)
    assert len(found) == 1 and "403" in found[0]


def test_the_command_says_so_and_fails_on_a_problem(tmp_path, capsys):
    settings(tmp_path, "made-up-one.toml", "made-up-one")
    assert wave_check.main([str(tmp_path)]) == 0
    settings(tmp_path, "habring2.toml", "habring2")
    assert wave_check.main([str(tmp_path)]) == 1
    assert "habring2.toml" in capsys.readouterr().out


def test_the_sheet_for_a_supplied_file_loads_as_it_is_written(tmp_path):
    template = (IMPORTERS / "docs" / "supplied-file-template.csv").read_text(encoding="utf-8")
    guide = (IMPORTERS / "docs" / "supplied-files.md").read_text(encoding="utf-8")
    example = re.search(r"```csv\n(.*?)```", guide, re.S).group(1)
    assert next(csv.reader(io.StringIO(example))) == next(csv.reader(io.StringIO(template)))
    (tmp_path / "supplied.csv").write_text(example, encoding="utf-8")
    brand = config.load_config(settings(tmp_path, "made-up-one.toml", "made-up-one", kind="csv"))

    records, rows, photos = runner.build_records(brand, csv_import.collect(brand, None))

    assert rows == [] and photos == []
    assert [(r["reference"], r["production_status"], r["edition_type"], r["audience"]) for r in records] == [
        ("MU-001", "in_production", "regular", "men"), ("MU-002", "discontinued", "limited", "ladies")]
    assert str(records[0]["case_diameter_mm"]) in {"39.5", "39.50"}
