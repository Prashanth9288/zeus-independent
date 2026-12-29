"""The Shopify export runner (A-1.4): ``python -m zi_importers.migrate.export``.

It reads the live store, through the read-only reader, and writes ``data/export/<date>/`` ( ``data/`` is git-ignored ):

    theme/snippets/zi-data-*.liquid      every ZI data snippet of the live theme (role MAIN)
    theme/<bases file>                   the file that holds each brand's link bases and the under-retail list
    metaobjects/<type>.jsonl             every ZI metaobject type (types that start with zi_), one record per line
    images.json                          every image file of the store
    manifest.json                        the date, the API version Shopify served, and the counts

It writes nothing to the store (decision D10): every query goes through ``assert_read_only``. Everything is read first
and written after, into ``<date>.partial``, which is renamed to ``<date>`` only when it is complete, so a run that fails
leaves no folder that looks finished. An existing ``<date>`` folder is never overwritten.

Assumptions the guide does not settle (check them against the real store at A-1.9 and report any difference):
  - the file with the link bases and the under-retail list is ``sections/zi-brand.liquid`` (BRAND_BASES_FILE). The guide
    only calls it "the file with each brand's link bases"; ``--bases-file`` names another one.
  - "the brand fact records" are the ``zi_fact`` metaobjects; the manifest says where they are.
  - ZI metaobject types are found by their ``zi_`` prefix, not from a fixed list; the four the guide names are checked.

Exit code: 0 done; 1 stopped (the message says why); 2 a write was blocked (a bug, never expected).
"""

from __future__ import annotations

import argparse
import datetime
import json
import os
import re
import shutil
import sys
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any, TextIO

from zi_importers.common.shopify_reader import (
    BadShopDomain,
    MissingCredentials,
    ShopifyError,
    ShopifyReader,
    Transport,
    WriteBlocked,
)

# Run from the importers/ folder (uv run --directory importers ...), so the repo's git-ignored data/ is one level up.
DEFAULT_OUT = Path("..") / "data" / "export"
BRAND_BASES_FILE = "sections/zi-brand.liquid"
EXPECTED_ZI_TYPES = ("zi_brand", "zi_watch", "zi_fact", "zi_price_point")
FACT_TYPE = "zi_fact"
# How many theme files are asked for, by exact name, in one query.
THEME_FILE_BATCH = 20

_DAY = re.compile(r"\d{4}-\d{2}-\d{2}")
_DATA_SNIPPET = re.compile(r"snippets/zi-data-[A-Za-z0-9._-]+\.liquid")
# One file of one theme folder: no path climbing, no hidden file, no "..".
THEME_FILE = re.compile(r"(?:sections|snippets|templates|layout|config|assets|locales)/[A-Za-z0-9][A-Za-z0-9._-]*")
_ZI_TYPE = re.compile(r"zi_[a-z0-9_]+")

LIVE_THEME = "query ZiLiveTheme { themes(first: 1, roles: [MAIN]) { nodes { id name role } } }"

THEME_FILENAMES = """query ZiThemeFilenames($id: ID!, $cursor: String) {
  theme(id: $id) {
    files(first: 250, after: $cursor) {
      nodes { filename }
      pageInfo { hasNextPage endCursor }
    }
  }
}"""

THEME_FILES = """query ZiThemeFiles($id: ID!, $names: [String!]!, $cursor: String) {
  theme(id: $id) {
    files(filenames: $names, first: 50, after: $cursor) {
      nodes {
        filename
        body { __typename ... on OnlineStoreThemeFileBodyText { content } }
      }
      pageInfo { hasNextPage endCursor }
    }
  }
}"""

METAOBJECT_TYPES = """query ZiMetaobjectTypes($cursor: String) {
  metaobjectDefinitions(first: 100, after: $cursor) {
    nodes { type name }
    pageInfo { hasNextPage endCursor }
  }
}"""

METAOBJECTS = """query ZiMetaobjects($type: String!, $cursor: String) {
  metaobjects(type: $type, first: 100, after: $cursor) {
    nodes { id handle type updatedAt capabilities { publishable { status } } fields { key value type } }
    pageInfo { hasNextPage endCursor }
  }
}"""

IMAGES = """query ZiImages($cursor: String) {
  files(first: 100, query: "media_type:IMAGE", after: $cursor) {
    nodes { ... on MediaImage { id alt createdAt image { url width height } } }
    pageInfo { hasNextPage endCursor }
  }
}"""


class ExportError(Exception):
    """The export cannot go on. Nothing that looks finished is left on disk."""


@dataclass(frozen=True)
class ExportResult:
    folder: Path
    counts: dict[str, Any]
    manifest: dict[str, Any]


def run_export(
    reader: ShopifyReader, out_root: Path, day: str, *, bases_file: str = BRAND_BASES_FILE
) -> ExportResult:
    """Read the live store and write ``out_root/<day>/``. See the module text for what is written."""
    if not isinstance(day, str) or _DAY.fullmatch(day) is None or not _is_calendar_day(day):
        raise ExportError("the date must be a calendar day written YYYY-MM-DD")
    if not isinstance(bases_file, str) or THEME_FILE.fullmatch(bases_file) is None or ".." in bases_file:
        raise ExportError("the bases file must be one plain file of the theme, such as sections/zi-brand.liquid")
    out_root = Path(out_root)
    final = out_root / day
    if final.exists():
        raise ExportError(f"{final} already exists; it is never overwritten (move it away, or pass another --date)")

    theme = find_live_theme(reader)
    names = list_theme_filenames(reader, theme["id"])
    data_names = sorted(n for n in names if _DATA_SNIPPET.fullmatch(n))
    if bases_file not in names:
        raise ExportError(
            f"the live theme has no file named {bases_file}; name the file that holds each brand's link bases "
            "with --bases-file"
        )
    theme_files = fetch_theme_files(reader, theme["id"], list(dict.fromkeys([*data_names, bases_file])))

    types, skipped = list_zi_types(reader)
    records = {kind: fetch_metaobjects(reader, kind) for kind in types}
    images = fetch_images(reader)

    facts = records.get(FACT_TYPE, [])
    counts: dict[str, Any] = {
        "theme_data_files": len(data_names),
        "metaobject_types": {kind: len(records[kind]) for kind in types},
        "brand_facts": len(facts),
        "images": len(images),
    }
    manifest: dict[str, Any] = {
        "export_date": day,
        "api_version": reader.last_api_version or reader.api_version,
        "theme": theme,
        "theme_data_files": counts["theme_data_files"],
        "brand_bases_file": bases_file,
        "metaobject_types": counts["metaobject_types"],
        "brand_facts": {"file": f"metaobjects/{FACT_TYPE}.jsonl", "count": len(facts)},
        "images": len(images),
        "expected_types_missing": [kind for kind in EXPECTED_ZI_TYPES if kind not in types],
        "skipped_types": skipped,
    }
    _write(out_root, day, theme_files, records, images, manifest)
    return ExportResult(final, counts, manifest)


def _is_calendar_day(value: str) -> bool:
    try:
        datetime.date.fromisoformat(value)
    except ValueError:
        return False
    return True


# --- reading -----------------------------------------------------------------------------------------------------


def find_live_theme(reader: ShopifyReader) -> dict[str, Any]:
    """The live (role MAIN) theme: its id, name and role."""
    themes = reader.graphql(LIVE_THEME).get("themes")
    nodes = themes.get("nodes") if isinstance(themes, dict) else None
    first = nodes[0] if isinstance(nodes, list) and nodes else None
    if not isinstance(first, dict) or not isinstance(first.get("id"), str):
        raise ExportError("the store has no live theme (role MAIN) that this app can read (is read_themes granted?)")
    return {"id": first["id"], "name": first.get("name"), "role": first.get("role")}


def list_theme_filenames(reader: ShopifyReader, theme_id: str) -> list[str]:
    nodes = reader.paginate(THEME_FILENAMES, ("theme", "files"), {"id": theme_id})
    return sorted({n["filename"] for n in nodes if isinstance(n, dict) and isinstance(n.get("filename"), str)})


def fetch_theme_files(reader: ShopifyReader, theme_id: str, names: Sequence[str]) -> dict[str, str]:
    """The text of each named theme file. A file that comes back without text is an error, not an empty file."""
    found: dict[str, str] = {}
    for start in range(0, len(names), THEME_FILE_BATCH):
        batch = list(names[start : start + THEME_FILE_BATCH])
        for node in reader.paginate(THEME_FILES, ("theme", "files"), {"id": theme_id, "names": batch}):
            filename = node.get("filename") if isinstance(node, dict) else None
            body = node.get("body") if isinstance(node, dict) else None
            content = body.get("content") if isinstance(body, dict) else None
            if filename not in batch:
                raise ExportError("the store sent back a theme file that was not asked for")
            if not isinstance(content, str):
                raise ExportError(f"the theme file {filename} came back without text content (is read_themes granted?)")
            found[filename] = content
    missing = [name for name in names if name not in found]
    if missing:
        raise ExportError(f"the store did not send back the theme file {missing[0]}")
    return found


def list_zi_types(reader: ShopifyReader) -> tuple[list[str], list[str]]:
    """(the ZI metaobject types to export, the zi_ types skipped because their name is not plain lowercase)."""
    types: set[str] = set()
    skipped: set[str] = set()
    for node in reader.paginate(METAOBJECT_TYPES, ("metaobjectDefinitions",)):
        kind = node.get("type") if isinstance(node, dict) else None
        if isinstance(kind, str) and kind.startswith("zi_"):
            (types if _ZI_TYPE.fullmatch(kind) else skipped).add(kind)
    return sorted(types), sorted(skipped)


def fetch_metaobjects(reader: ShopifyReader, kind: str) -> list[dict[str, Any]]:
    nodes = [n for n in reader.paginate(METAOBJECTS, ("metaobjects",), {"type": kind}) if isinstance(n, dict)]
    return sorted(nodes, key=lambda n: (str(n.get("handle") or ""), str(n.get("id") or "")))


def fetch_images(reader: ShopifyReader) -> list[dict[str, Any]]:
    """Every image file. Files that are not images come back as empty objects (no id) and are dropped."""
    nodes = [n for n in reader.paginate(IMAGES, ("files",)) if isinstance(n, dict) and isinstance(n.get("id"), str)]
    return sorted(nodes, key=lambda n: n["id"])


# --- writing -----------------------------------------------------------------------------------------------------


def _write(
    out_root: Path,
    day: str,
    theme_files: Mapping[str, str],
    records: Mapping[str, Sequence[Mapping[str, Any]]],
    images: Sequence[Mapping[str, Any]],
    manifest: Mapping[str, Any],
) -> None:
    final = out_root / day
    partial = out_root / f"{day}.partial"
    try:
        if partial.exists():
            shutil.rmtree(partial)  # left by an earlier run that crashed: ours, and never complete
        theme_dir = partial / "theme"
        for name, content in theme_files.items():
            target = theme_dir / name
            if not target.resolve().is_relative_to(theme_dir.resolve()):
                raise ExportError("a theme file name would write outside the export folder")
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(content.encode("utf-8"))  # bytes: no newline translation, the file is kept as it was
        meta_dir = partial / "metaobjects"
        meta_dir.mkdir(parents=True, exist_ok=True)
        for kind, nodes in records.items():
            lines = "".join(json.dumps(node, ensure_ascii=False) + "\n" for node in nodes)
            (meta_dir / f"{kind}.jsonl").write_bytes(lines.encode("utf-8"))
        (partial / "images.json").write_bytes((json.dumps(list(images), ensure_ascii=False, indent=2) + "\n").encode("utf-8"))
        (partial / "manifest.json").write_bytes((json.dumps(manifest, ensure_ascii=False, indent=2) + "\n").encode("utf-8"))
        os.replace(partial, final)
    except OSError as error:
        raise ExportError(f"could not write the export folder: {error.strerror or type(error).__name__}") from None
    finally:
        if partial.exists():
            shutil.rmtree(partial, ignore_errors=True)


# --- the command -------------------------------------------------------------------------------------------------


def _day_argument(value: str) -> str:
    if _DAY.fullmatch(value) is None or not _is_calendar_day(value):
        raise argparse.ArgumentTypeError("the date must be a calendar day written YYYY-MM-DD")
    return value


def main(
    argv: Sequence[str] | None = None,
    *,
    environ: Mapping[str, str] | None = None,
    transport: Transport | None = None,
    stdout: TextIO | None = None,
    stderr: TextIO | None = None,
    today: Callable[[], str] | None = None,
) -> int:
    out = stdout if stdout is not None else sys.stdout
    err = stderr if stderr is not None else sys.stderr
    env = os.environ if environ is None else environ
    parser = argparse.ArgumentParser(
        prog="python -m zi_importers.migrate.export",
        description="Read the live Shopify store (read-only) and write data/export/<date>/.",
    )
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT, help="the folder that holds one folder per date")
    parser.add_argument("--date", type=_day_argument, default=None, help="YYYY-MM-DD; today if not given")
    parser.add_argument("--bases-file", default=BRAND_BASES_FILE, help="the theme file with each brand's link bases")
    args = parser.parse_args(argv)
    day = args.date or (today or (lambda: datetime.date.today().isoformat()))()

    try:
        reader = ShopifyReader.from_env(env, transport=transport)
        result = run_export(reader, args.out, day, bases_file=args.bases_file)
    except WriteBlocked as error:  # a bug: the export only ever sends reads
        print(f"export stopped: {error}", file=err)
        return 2
    except (MissingCredentials, BadShopDomain, ShopifyError, ExportError) as error:
        print(f"export stopped: {error}", file=err)
        return 1

    types = result.counts["metaobject_types"]
    print(f"export written to {result.folder}", file=out)
    print(f"theme data files: {result.counts['theme_data_files']}", file=out)
    print(f"brand bases file: {result.manifest['brand_bases_file']}", file=out)
    print("metaobjects: " + ", ".join(f"{kind}={count}" for kind, count in types.items()), file=out)
    print(f"brand fact records: {result.counts['brand_facts']}", file=out)
    print(f"images: {result.counts['images']}", file=out)
    missing = result.manifest["expected_types_missing"]
    if missing:
        print(f"warning: expected metaobject types not found: {', '.join(missing)}", file=err)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
