"""The Shopify access check (A-1.4): ``python -m zi_importers.migrate.check_access``.

It makes the one cheapest read-only call (the shop's name and the app's granted permissions, in one query) and prints
exactly three lines: the shop name, the permissions the app was granted, and the API version Shopify served. It prints
no token, no secret and no other data. Run it first, before the export (A-1.9), and stop if it shows any write
permission (Phase 1 makes zero Shopify writes, decision D10) or is refused.

Exit code: 0 all good; 1 refused or not set up (the message says why); 2 a write permission was granted.
"""

from __future__ import annotations

import os
import re
import sys
from collections.abc import Mapping, Sequence
from typing import Any, TextIO

from zi_importers.common.shopify_reader import (
    BadShopDomain,
    MissingCredentials,
    ShopifyError,
    ShopifyReader,
    Transport,
    WriteBlocked,
)

# Named, so a log or a test can tell it from the export's queries. Read by assert_read_only inside the reader.
QUERY = "query ZiCheckAccess { shop { name } currentAppInstallation { accessScopes { handle } } }"

_CONTROL = re.compile(r"[\x00-\x1f\x7f]+")


def _clean(text: str) -> str:
    """Text from Shopify, made safe to print on one line."""
    return _CONTROL.sub(" ", text).strip()


def main(
    argv: Sequence[str] | None = None,
    *,
    environ: Mapping[str, str] | None = None,
    transport: Transport | None = None,
    stdout: TextIO | None = None,
    stderr: TextIO | None = None,
) -> int:
    out = stdout if stdout is not None else sys.stdout
    err = stderr if stderr is not None else sys.stderr
    env = os.environ if environ is None else environ
    if argv:
        print("the access check takes no arguments", file=err)
        return 1

    try:
        reader = ShopifyReader.from_env(env, transport=transport)
        data = reader.graphql(QUERY)
    except WriteBlocked as error:  # a bug in this file: never expected
        print(f"access check stopped: {error}", file=err)
        return 2
    except (MissingCredentials, BadShopDomain, ShopifyError) as error:
        print(f"access check stopped: {error}", file=err)
        return 1

    name, handles = _read_answer(data)
    if name is None or handles is None:
        print("access check stopped: the answer did not hold the shop name and the granted permissions", file=err)
        return 1

    handles = sorted(set(handles))
    print(f"shop: {name}", file=out)
    print(f"api_version: {reader.last_api_version or reader.api_version}", file=out)
    print(f"permissions: {', '.join(handles)}", file=out)

    writes = [handle for handle in handles if handle.startswith("write_")]
    if writes:
        print(
            f"WRITE PERMISSION GRANTED: {', '.join(writes)}. Phase 1 makes zero Shopify writes (decision D10): "
            "stop, do not run the export, and tell the owner this exact message.",
            file=err,
        )
        return 2
    return 0


def _read_answer(data: Mapping[str, Any]) -> tuple[str | None, list[str] | None]:
    shop = data.get("shop")
    name = shop.get("name") if isinstance(shop, dict) else None
    install = data.get("currentAppInstallation")
    scopes = install.get("accessScopes") if isinstance(install, dict) else None
    if not isinstance(name, str) or not isinstance(scopes, list):
        return None, None
    handles = [s.get("handle") for s in scopes if isinstance(s, dict)]
    if not all(isinstance(h, str) for h in handles):
        return None, None
    return _clean(name), [_clean(h) for h in handles if isinstance(h, str)]


if __name__ == "__main__":
    raise SystemExit(main())
