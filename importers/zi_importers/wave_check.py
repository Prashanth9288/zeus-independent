"""Checks every brand settings file before a wave is run (A-6.2 to A-6.5, A-6.9).

    uv run --directory importers python -m zi_importers.wave_check [folder]

Each file must load, be named for its brand, and keep off what a brand has refused. It reads files and goes nowhere.
"""

from __future__ import annotations

import sys
from pathlib import Path

from zi_importers import config

__all__ = ["main", "problems"]

# The brands whose sites block automatic reading (A-6.9): never work round a block, load a file they or the owner send.
# Compared with the handle's hyphens taken out, so "j-n-shapiro" and "jn-shapiro" are both caught.
_BLOCKED = ("girardperregaux", "ulyssenardin", "habring", "vianneyhalter", "jnshapiro")
_PHOTOS_REFUSED = ("parmigiani",)  # its photo addresses answer 403
_NOT_A_BRAND = {"market.toml"}
_FOLDER = Path(__file__).resolve().parents[1] / "configs"


def problems(folder: str | Path) -> list[str]:
    found: list[str] = []
    sources: dict[tuple[str, str], str] = {}
    for path in sorted(Path(folder).glob("*.toml")):
        if path.name in _NOT_A_BRAND:
            continue
        try:
            brand = config.load_config(path)
        except config.ConfigError as error:
            found.append(f"{path.name}: {error}")
            continue
        plain = brand.brand.replace("-", "")
        if path.name.split(".")[0] != brand.brand:
            found.append(f"{path.name}: name it {brand.brand}.toml (or {brand.brand}.<what>.toml for a second source)")
        if plain.startswith(_BLOCKED) and brand.kind != "csv":
            found.append(f'{path.name}: this brand blocks automatic reading; load a file it sends (kind = "csv")')
        if plain.startswith(_PHOTOS_REFUSED) and brand.photos.get("selector"):
            found.append(f"{path.name}: this brand's photo addresses answer 403; leave [photos] out")
        first = sources.setdefault((brand.brand, brand.source), path.name)
        if first != path.name:
            found.append(f"{path.name}: the same brand and source as {first}")
    return found


def main(argv: list[str] | None = None) -> int:
    arguments = sys.argv[1:] if argv is None else argv
    folder = Path(arguments[0]) if arguments else _FOLDER
    found = problems(folder)
    for line in found:
        print(line)
    print(f"{len(found)} problem(s) in {folder}" if found else f"no problem in {folder}")
    return 1 if found else 0


if __name__ == "__main__":
    sys.exit(main())
