"""Pages saved on disk in place of the web, for trials and tests. ``pages.json`` maps each address to a file."""

from __future__ import annotations

import json
from collections.abc import Mapping
from pathlib import Path

from zi_importers.common.http import RawResponse

__all__ = ["InstantClock", "SavedPages"]


class SavedPages:
    """A fetcher transport. An address that is not listed, or whose file is gone, answers 404."""

    def __init__(self, folder: str | Path):
        self.folder = Path(folder)
        self.pages = json.loads((self.folder / "pages.json").read_text(encoding="utf-8"))

    def __call__(self, url: str, headers: Mapping[str, str], timeout: float, max_bytes: int) -> RawResponse:
        name = self.pages.get(url)
        path = self.folder / name if name else None
        if path is None or not path.is_file():
            return RawResponse(404, {}, b"")
        kind = {".txt": "text/plain", ".json": "application/json", ".csv": "text/csv"}.get(path.suffix, "text/html")
        return RawResponse(200, {"content-type": kind}, path.read_bytes())


class InstantClock:
    """No waiting: nothing is being asked of anyone."""

    def __init__(self) -> None:
        self.at = 0.0

    def now(self) -> float:
        return self.at

    def sleep(self, seconds: float) -> None:
        self.at += seconds
