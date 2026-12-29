"""A-5.9: the importer guide stays true. Every settings file it shows loads, and every command it shows exists."""

from __future__ import annotations

import importlib.util
import re
import tomllib
from pathlib import Path

import pytest

from zi_importers import config, sources

IMPORTERS = Path(__file__).resolve().parents[2]
PAGES = [IMPORTERS / "README.md", *sorted((IMPORTERS / "docs").glob("*.md"))]
EXAMPLES = [
    (page.name, number, block)
    for page in PAGES if page.is_file()
    for number, block in enumerate(re.findall(r"^```toml\n(.*?)^```", page.read_text(encoding="utf-8"), re.M | re.S), start=1)
]


def test_the_guide_is_there() -> None:
    assert (IMPORTERS / "README.md").is_file() and (IMPORTERS / "docs" / "add-a-brand.md").is_file()


@pytest.mark.parametrize(("page", "number", "block"), EXAMPLES, ids=[f"{p}-{n}" for p, n, _ in EXAMPLES])
def test_every_settings_example_loads(tmp_path: Path, page: str, number: int, block: str) -> None:
    path = tmp_path / "brand.toml"
    path.write_text(block, encoding="utf-8")
    config.load_config(path)  # raises ConfigError with the reason when the guide is wrong


def test_there_is_one_example_for_every_kind_of_source() -> None:
    shown = {re.search(r'^kind = "(\w+)"', block, re.M).group(1) for _, _, block in EXAMPLES}
    assert shown == set(sources.KINDS)


def test_no_settings_file_uses_the_internet_archive() -> None:
    """The owner's decision of 29 Dec 2026: team/evidence/A/2026-12-29_owner-answers.md."""
    files = sorted((IMPORTERS / "configs").rglob("*.toml"))
    assert files
    assert [f.name for f in files if tomllib.loads(f.read_text(encoding="utf-8")).get("kind") == "wayback"] == []


def test_every_command_in_the_guide_names_a_module_that_exists() -> None:
    text = "".join(page.read_text(encoding="utf-8") for page in PAGES if page.is_file())
    modules = set(re.findall(r"python -m (zi_importers[\w.]+)", text))
    assert "zi_importers.runner" in modules
    assert [m for m in modules if importlib.util.find_spec(m) is None] == []
