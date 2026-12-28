"""A-4.2 (plan P4-03): take the old ZI metaobjects off, after keeping a final export. A Shopify WRITE (AP-33).

    python -m zi_importers.migrate.archive_metaobjects --export data/export/<date>                  (dry run: lists, asks nothing)
    python -m zi_importers.migrate.archive_metaobjects --export data/export/<date> --apply [--live]
    python -m zi_importers.migrate.archive_metaobjects --undo <record file> [--apply] [--live]

"Archive" means unpublish (set to draft). Nothing is ever deleted. The export must hold all four types and every record
the store has; otherwise nothing is changed, and a new export is made first. It writes to the dev store unless ``--live``.

The write token is its own setting (SHOPIFY_DEV_WRITE_TOKEN or SHOPIFY_LIVE_WRITE_TOKEN), made by the owner for this
step and revoked afterwards. The read-only reader is not used and cannot send a write.

Exit: 0 done; 1 something was not taken off; 2 the input or the settings are wrong.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
from collections.abc import Callable, Mapping, Sequence
from pathlib import Path
from typing import Any

from zi_importers.common.shopify_reader import (API_VERSION, BadShopDomain, ShopifyError, Transport, shop_domain,
                                                urllib_transport)

TYPES = ("zi_brand", "zi_watch", "zi_fact", "zi_price_point")
MAX_FAILURES_IN_A_ROW = 3
MAX_THROTTLED_TRIES = 5

_LIST = """query ZiArchiveList($type: String!, $cursor: String) {
  metaobjects(type: $type, first: 100, after: $cursor) {
    nodes { id handle capabilities { publishable { status } } }
    pageInfo { hasNextPage endCursor }
  }
}"""
_SET_STATUS = """mutation ZiArchiveStatus($id: ID!, $metaobject: MetaobjectUpdateInput!) {
  metaobjectUpdate(id: $id, metaobject: $metaobject) { metaobject { id } userErrors { field message } }
}"""


class BadInput(Exception):
    pass


def read_export(folder: Path) -> dict[str, list[dict]]:
    """The records of the four types, checked against the export's own counts."""
    try:
        manifest = json.loads((folder / "manifest.json").read_text(encoding="utf-8"))
        records = {}
        for kind in TYPES:
            expected = manifest["metaobject_types"].get(kind)
            if expected is None:
                raise BadInput(f"the export holds no {kind}: make a complete export first")
            lines = (folder / "metaobjects" / f"{kind}.jsonl").read_text(encoding="utf-8").splitlines()
            records[kind] = [json.loads(line) for line in lines if line.strip()]
            if len(records[kind]) != expected:
                raise BadInput(f"the export's {kind} file holds {len(records[kind])} records, its manifest says {expected}")
    except (OSError, ValueError, KeyError, AttributeError) as error:
        raise BadInput(f"the export in {folder} cannot be read") from error
    return records


class Admin:
    """The one place that may write: queries the four types and sets a record's published status. Nothing else."""

    def __init__(self, shop: str, token: str, transport: Transport, sleep: Callable[[float], object]) -> None:
        self._url = f"https://{shop}/admin/api/{API_VERSION}/graphql.json"
        self._token = token
        self._transport = transport
        self._sleep = sleep

    def _clean(self, text: str) -> str:
        return text.replace(self._token, "[hidden]")[:300]

    def _send(self, query: str, variables: Mapping[str, Any]) -> dict:
        headers = {"Content-Type": "application/json", "Accept": "application/json", "X-Shopify-Access-Token": self._token}
        body = json.dumps({"query": query, "variables": variables}).encode("utf-8")
        for attempt in range(1, MAX_THROTTLED_TRIES + 1):
            response = self._transport("POST", self._url, headers, body)
            try:
                answer = json.loads(response.body) if response.status == 200 else {}
            except ValueError as error:
                raise ShopifyError("Shopify's answer was not understood") from error
            errors = answer.get("errors") or []
            # A throttled request was not carried out, so asking again cannot do anything twice.
            if response.status == 429 or any(e.get("extensions", {}).get("code") == "THROTTLED" for e in errors):
                self._sleep(2.0 * attempt)
                continue
            if response.status != 200:
                raise ShopifyError(f"Shopify answered with status {response.status}")
            if errors:
                raise ShopifyError(self._clean("Shopify reported: " + "; ".join(str(e.get("message")) for e in errors)))
            return answer.get("data") or {}
        raise ShopifyError("Shopify kept asking us to slow down")

    def records(self, kind: str) -> list[dict]:
        found: list[dict] = []
        cursor = None
        for _ in range(1000):
            page = self._send(_LIST, {"type": kind, "cursor": cursor}).get("metaobjects")
            if not isinstance(page, dict) or not isinstance(page.get("nodes"), list):
                raise ShopifyError(f"Shopify's answer held no {kind}")
            found += page["nodes"]
            if not page["pageInfo"]["hasNextPage"]:
                return found
            cursor = page["pageInfo"]["endCursor"]
        raise ShopifyError(f"the list of {kind} did not end")

    def set_status(self, record_id: str, status: str) -> None:
        variables = {"id": record_id, "metaobject": {"capabilities": {"publishable": {"status": status}}}}
        payload = self._send(_SET_STATUS, variables).get("metaobjectUpdate") or {}
        refused = payload.get("userErrors")
        if refused:
            raise ShopifyError(self._clean("Shopify refused: " + "; ".join(str(e.get("message")) for e in refused)))


def resolve_shop(environ: Mapping[str, str], live: bool) -> tuple[str, str]:
    """(shop, token). The live store is named even for a dev run, so that it can be told apart."""
    get = lambda name: (environ.get(name) or "").strip()  # noqa: E731
    live_shop = get("SHOPIFY_SHOP")
    shop_name = "SHOPIFY_SHOP" if live else "SHOPIFY_DEV_SHOP"
    shop = get(shop_name)
    token_name = "SHOPIFY_LIVE_WRITE_TOKEN" if live else "SHOPIFY_DEV_WRITE_TOKEN"
    if not live_shop or not shop:
        raise BadInput("SHOPIFY_SHOP and SHOPIFY_DEV_SHOP name the live and the dev store; both are needed")
    # Both are checked on every run: a live name written another way (https://, a capital letter) would never equal the dev
    # name, and the check below would pass although both are the same shop.
    for name in ("SHOPIFY_SHOP", shop_name):
        try:
            shop_domain(get(name))
        except BadShopDomain as error:
            raise BadInput(f"{name} must be exactly <name>.myshopify.com, in lower case") from error
    if not live and shop == live_shop:
        raise BadInput("SHOPIFY_DEV_SHOP names the live store. The live store is changed only with --live")
    if not get(token_name):
        raise BadInput(f"{token_name} is not set")
    return shop, get(token_name)


def read_record(path: Path) -> list[dict]:
    if not path.exists():
        return []
    try:
        return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]
    except (OSError, ValueError) as error:
        raise BadInput(f"{path.name} cannot be read") from error


def still_off(steps: list[dict], shop: str) -> dict[str, dict]:
    """The records this script took off, or tried to, in ``shop`` and has not put back."""
    off: dict[str, dict] = {}
    for step in steps:
        if step.get("shop") != shop:
            continue
        if step.get("action") == "off":
            off[step["id"]] = step
        else:
            off.pop(step["id"], None)
    return off


def _each(work: list[dict], act: Callable[[dict], None], say: Callable[[str], None]) -> tuple[int, int]:
    """(done, failed). Gives up after three failures in a row."""
    done = failed = in_a_row = 0
    for item in work:
        try:
            act(item)
            done, in_a_row = done + 1, 0
        except ShopifyError as error:
            failed, in_a_row = failed + 1, in_a_row + 1
            say(f"{item['handle']}: {error}")
        if in_a_row == MAX_FAILURES_IN_A_ROW:
            say("Stopped after three failures in a row.")
            break
    return done, failed


def _can_note(path: Path) -> None:
    """Before any change: a change that cannot be noted could never be undone."""
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.open("a", encoding="utf-8").close()
    except OSError as error:
        raise BadInput(f"{path.name} cannot be written, so nothing was changed") from error


def _note(path: Path, step: dict) -> None:
    with path.open("a", encoding="utf-8") as file:
        file.write(json.dumps(step, ensure_ascii=False) + "\n")


def _archive(args, environ, transport, sleep, say) -> int:
    exported = read_export(args.export)
    if not args.apply:
        for kind, rows in exported.items():
            say(f"{kind}: {len(rows)}")
            for row in rows:
                say(f"  {row.get('handle')}")
        say(f"dry run: {sum(map(len, exported.values()))} records would be unpublished; nothing was asked. Add --apply.")
        return 0

    shop, token = resolve_shop(environ, args.live)
    admin = Admin(shop, token, transport, sleep)
    known = {row.get("id") for rows in exported.values() for row in rows}
    stored = {kind: admin.records(kind) for kind in TYPES}
    unknown = [r["handle"] for rows in stored.values() for r in rows if r["id"] not in known]
    if unknown:
        say(f"The store holds {len(unknown)} records the export does not: {', '.join(unknown[:10])}. "
            "Nothing was changed; make a new export first.")
        return 1

    work, fixed, already = [], [], 0
    for kind, rows in stored.items():
        for row in rows:
            status = ((row.get("capabilities") or {}).get("publishable") or {}).get("status")
            if status is None:
                fixed.append(row["handle"])
            elif status == "DRAFT":
                already += 1
            else:
                work.append({"id": row["id"], "handle": row["handle"], "type": kind})
    record = args.record or Path("data/archive") / f"{shop}.jsonl"
    _can_note(record)

    def take_off(item: dict) -> None:
        # Noted first: Shopify can carry the change out while its answer is lost, and --undo must know about it.
        _note(record, {"shop": shop, "action": "off", **item})
        admin.set_status(item["id"], "DRAFT")

    done, failed = _each(work, take_off, say)
    for handle in fixed:
        say(f"{handle}: cannot be unpublished (its type is not publishable)")
    say(f"unpublished {done}, already off {already}, cannot be unpublished {len(fixed)}, failed {failed}. Record: {record}")
    return 1 if failed or fixed or done < len(work) else 0


def _undo(args, environ, transport, sleep, say) -> int:
    if not args.undo.exists():
        raise BadInput(f"{args.undo.name} is not there")
    shop, token = resolve_shop(environ, args.live)
    off = list(still_off(read_record(args.undo), shop).values())
    if not args.apply:
        for item in off:
            say(f"would publish {item['handle']} again, if it is off")
        say(f"dry run: {len(off)} records. Add --apply to publish them again.")
        return 0
    _can_note(args.undo)
    admin = Admin(shop, token, transport, sleep)
    # A record that is on now was never taken off, or a person put it back: either way there is nothing to undo.
    on = {row["id"] for kind in {item["type"] for item in off} for row in admin.records(kind)
          if ((row.get("capabilities") or {}).get("publishable") or {}).get("status") == "ACTIVE"}
    off = [item for item in off if item["id"] not in on]

    def put_back(item: dict) -> None:
        admin.set_status(item["id"], "ACTIVE")
        _note(args.undo, {**item, "action": "back"})

    done, failed = _each(off, put_back, say)
    say(f"published again {done}, failed {failed}")
    return 1 if failed or done < len(off) else 0


def main(
    argv: Sequence[str] | None = None,
    *,
    environ: Mapping[str, str] | None = None,
    transport: Transport | None = None,
    say: Callable[[str], None] = print,
    sleep: Callable[[float], object] = time.sleep,
) -> int:
    parser = argparse.ArgumentParser(prog="archive_metaobjects", description="Unpublish the old ZI metaobjects.")
    what = parser.add_mutually_exclusive_group(required=True)
    what.add_argument("--export", type=Path, help="the final export folder")
    what.add_argument("--undo", type=Path, help="a record file: publish again what it took off")
    parser.add_argument("--record", type=Path, help="where each change is noted (default data/archive/<shop>.jsonl)")
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--live", action="store_true")
    args = parser.parse_args(argv)
    env = os.environ if environ is None else environ
    try:
        run = _undo if args.undo else _archive
        return run(args, env, transport or urllib_transport, sleep, say)
    except BadInput as error:
        say(f"Refused: {error}")
        return 2
    except ShopifyError as error:
        say(f"Stopped: {error}")
        return 1


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
