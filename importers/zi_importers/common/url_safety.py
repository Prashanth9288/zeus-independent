"""Only public https addresses are ever fetched (PRD PIPE-2, rule R11).

``check_url`` looks at the address as written: https only, a real public host name (never an IP number, ``localhost``
or an internal name), no user name or password, no port but 443, no tricky characters. ``check_addresses`` looks at
what the name resolves to: every address must be public. The fetcher calls both, the second one at connect time, so a
public-looking name that points at a private network is refused too.
"""

from __future__ import annotations

import ipaddress
import re
from collections.abc import Iterable
from urllib.parse import urlsplit

__all__ = ["UnsafeUrl", "check_addresses", "check_url", "host_of", "is_public_address"]


class UnsafeUrl(ValueError):
    """An address the importers may not fetch. Nothing was sent."""


_LABEL = re.compile(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?")
_TOP_LEVEL = re.compile(r"[a-z]{2,63}|xn--[a-z0-9-]{1,59}")

# Names that never point at the public internet (RFC 6761, RFC 6762, RFC 8375 and common private suffixes).
_PRIVATE_SUFFIXES = (
    "localhost",
    "local",
    "internal",
    "intranet",
    "lan",
    "home",
    "corp",
    "private",
    "home.arpa",
    "arpa",
    "test",
    "example",
    "invalid",
    "onion",
)


def check_url(url: object) -> str:
    """Return ``url`` unchanged if it is a public https address; raise ``UnsafeUrl`` otherwise."""
    if not isinstance(url, str) or not url:
        raise UnsafeUrl("the address must be text")
    if any(ch.isspace() or ord(ch) < 0x20 or ord(ch) == 0x7F or ch == "\\" for ch in url):
        raise UnsafeUrl("the address holds a space, a control character or a backslash")
    parts = urlsplit(url)
    if parts.scheme != "https":
        raise UnsafeUrl("only https addresses may be fetched")
    if "@" in parts.netloc:
        raise UnsafeUrl("the address may not carry a user name or password")
    try:
        port = parts.port
    except ValueError as error:
        raise UnsafeUrl("the address has an invalid port") from error
    if port not in (None, 443):
        raise UnsafeUrl("only the standard https port 443 may be used")
    _check_host_name(parts.hostname or "")
    return url


def host_of(url: str) -> str:
    """The lower-case host name of an address that ``check_url`` accepted."""
    return urlsplit(check_url(url)).hostname or ""


def check_addresses(host: str, addresses: Iterable[str]) -> None:
    """Raise ``UnsafeUrl`` unless ``host`` resolved to at least one address and every one of them is public."""
    found = list(addresses)
    if not found:
        raise UnsafeUrl(f"{host} did not resolve to any address")
    for address in found:
        if not is_public_address(address):
            raise UnsafeUrl(f"{host} resolves to a private or reserved address")


def is_public_address(address: str) -> bool:
    """True only for a globally routable unicast address (not private, loopback, link-local, shared or reserved)."""
    try:
        ip = ipaddress.ip_address(address)
    except ValueError:
        return False
    if isinstance(ip, ipaddress.IPv6Address):
        embedded = ip.ipv4_mapped or ip.sixtofour or (ip.teredo[1] if ip.teredo else None)
        if embedded is not None and not is_public_address(str(embedded)):
            return False
    return ip.is_global and not ip.is_multicast


def _check_host_name(host: str) -> None:
    if not host:
        raise UnsafeUrl("the address has no host name")
    if not host.isascii():
        raise UnsafeUrl("the host name must be plain ASCII (use its xn-- form)")
    try:
        ipaddress.ip_address(host)
    except ValueError:
        pass
    else:
        raise UnsafeUrl("an IP number may not be fetched; use the site's public name")
    labels = host.split(".")
    if len(labels) < 2 or not all(_LABEL.fullmatch(label) for label in labels):
        raise UnsafeUrl("the host name is not a public domain name")
    if not _TOP_LEVEL.fullmatch(labels[-1]):
        # Rejects numeric spellings of IP numbers such as 2130706433, 0x7f000001, 0x7f.0.0.1 and 127.1.
        raise UnsafeUrl("the host name does not end in a real top-level domain")
    for suffix in _PRIVATE_SUFFIXES:
        if host == suffix or host.endswith("." + suffix):
            raise UnsafeUrl("the host name is a local or internal name")
