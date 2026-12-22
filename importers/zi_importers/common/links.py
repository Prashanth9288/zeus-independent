"""The two link rules every importer uses (A-1.6): ``is_web_link`` and ``is_usable_image``.

They are the Python twins of two TypeScript rules and are checked against the same example files (contract C6):

- ``is_web_link``     <-> src/domain/rules/web-link.ts   (B-1.2),  tests/vectors/web-link.json
- ``image_link_problem`` / ``is_usable_image`` <-> src/domain/rules/image-link.ts (A-1.5), tests/vectors/image-link.json
- ``is_valid_shop_prefix`` <-> ``isValidShopPrefix`` in the same file (A-2.6), the same example file

``importers/tests/test_links.py`` reads both example files, so a change to one side that is not made to the other fails
a test. Neither function fetches anything: they judge text only. Standard library only.

Both rules read the link by hand and not with ``urllib.parse``: parsers disagree about backslashes, login parts, ports,
tabs and line breaks (urlsplit silently deletes tabs and line breaks, a JavaScript URL does too, and neither says so),
and an importer must never act on a host it read differently from the site that serves the link.

Traps this file avoids on purpose, each pinned by a test:
- Case folding is ASCII only (``_ascii_lower``). ``str.lower()`` and ``re.IGNORECASE`` fold the long s and the Kelvin
  sign to ``s`` and ``k``, so a look-alike letter would pass for a real one.
- ``str.strip()`` removes every kind of space (no-break space, ideographic space, line separators). The content type
  is trimmed of spaces and tabs only (``strip(" \\t")``), as HTTP allows.
- Python's ``$`` matches before a final line break. Every pattern is applied with ``fullmatch``.

Python is deliberately a little stricter than TypeScript for web links (see ``is_web_link``): a source link is something
a person opens and checks, so refusing a doubtful one costs a look and accepting a misread one is a hole.
"""

from __future__ import annotations

import re

__all__ = ["image_link_problem", "is_usable_image", "is_valid_shop_prefix", "is_web_link"]

# --- web links ---------------------------------------------------------------------------------------------------

# Names that are never a source someone can check: this computer, a WhatsApp chat, or our own shop.
_REFUSED_DOMAINS = ("localhost", "wa.me", "whatsapp.com", "zeuskicks.com")

_ASCII_UPPER_TO_LOWER = {code: code + 32 for code in range(ord("A"), ord("Z") + 1)}


def _ascii_lower(value: str) -> str:
    """Lower-cases the ASCII letters A to Z and leaves every other character alone."""
    return value.translate(_ASCII_UPPER_TO_LOWER)


def _is_visible_ascii(value: str) -> bool:
    """True when every character is a visible ASCII character (``!`` to ``~``, no space) and none is a backslash."""
    return all(0x21 <= ord(ch) <= 0x7E and ch != "\\" for ch in value)


_HOST_LABEL = re.compile(r"[A-Za-z0-9_-]+")
# The last label of a real host name is never all digits or 0x followed by hex digits: a WHATWG parser reads such a host
# as an IPv4 address in disguise (127.1, 0x7f.1, 2130706433).
_NUMERIC_LABEL = re.compile(r"(?:[0-9]+|0[xX][0-9a-fA-F]*)")
_PORT = re.compile(r"[0-9]{1,5}")


def is_web_link(value: object) -> bool:
    """A full web address that someone can open and check. D6: no link, no value.

    Refused: anything that is not text; a link that does not start with http:// or https:// (capitals allowed); any link
    with a space, a control or invisible character, a backslash or a percent sign in the host part; a user name or
    password (``@``); IP addresses (also the short, octal and hex forms); IPv6; localhost; a host name with no dot, an
    empty label or a trailing dot; a host that is not plain ASCII (write an internationalised name in its ``xn--`` form);
    a port that is not 1 to 65535; WhatsApp links and our own zeuskicks.com.
    A link that passes is only well formed; whether it proves anything is for a person to check.
    """
    if not isinstance(value, str) or value == "":
        return False
    head = _ascii_lower(value[:8])
    if head.startswith("https://"):
        rest = value[8:]
    elif head.startswith("http://"):
        rest = value[7:]
    else:
        return False
    # The host part (up to the first slash, question mark or hash) must be plain visible ASCII. The rest of the link (path,
    # query, fragment) may hold an accented letter that a person pasted, but no space, backslash, control or invisible
    # character, which some parsers delete silently and so read a different link than the one a person sees.
    end = re.search(r"[/?#]", rest)
    authority = rest if end is None else rest[: end.start()]
    tail = "" if end is None else rest[end.start() :]
    if not all(_is_shown_character(ch) for ch in tail):
        return False
    if authority == "" or not _is_visible_ascii(authority) or "@" in authority or "%" in authority:
        return False
    if authority.startswith("["):
        return False  # an IPv6 address
    host, colon, port = authority.partition(":")
    if colon and (_PORT.fullmatch(port) is None or not 1 <= int(port) <= 65535):
        return False
    host = _ascii_lower(host)
    if "." not in host or host.endswith("."):
        return False
    labels = host.split(".")
    if any(_HOST_LABEL.fullmatch(label) is None for label in labels) or any(
        label.startswith("-") or label.endswith("-") for label in labels
    ):
        return False
    if _NUMERIC_LABEL.fullmatch(labels[-1]) is not None:
        return False
    return not any(host == domain or host.endswith("." + domain) for domain in _REFUSED_DOMAINS)


def _is_shown_character(ch: str) -> bool:
    """False for a character that shows nothing, breaks a line or is a space: the ASCII controls, the space and the
    backslash, the C1 controls and the no-break space, every Unicode space and zero-width or directional mark, the line
    and paragraph separators, the byte-order mark, and a lone surrogate. Everything else (letters of any script) is shown."""
    code = ord(ch)
    if code <= 0x20 or code == 0x7F or ch == "\\" or 0x80 <= code <= 0xA0 or 0xD800 <= code <= 0xDFFF:
        return False
    return not (
        0x2000 <= code <= 0x200F  # spaces, zero-width characters, left-to-right and right-to-left marks
        or 0x2028 <= code <= 0x202F  # line and paragraph separators, embedding controls, narrow no-break space
        or 0x205F <= code <= 0x206F  # medium mathematical space, invisible operators
        or code in (0x1680, 0x3000, 0xFEFF)  # ogham space mark, ideographic space, byte-order mark
    )


# --- image links -------------------------------------------------------------------------------------------------

_REQUIRED_SCHEME = "https://"
_REQUIRED_HOST = "cdn.shopify.com"
# One image type: "image/" and then a token (the characters RFC 9110 allows in a media subtype, minus the quote and
# bracket characters). Tested after the type is lower-cased, with fullmatch.
_IMAGE_MEDIA_TYPE = re.compile(r"image/[a-z0-9][a-z0-9!#$&^_.+-]*")
# A-2.6: one shop's own folder on cdn.shopify.com, such as /s/files/1/0001/2345/6789/ (a slash at both ends, and at
# least three groups of digits after "files", so it names one shop and not a whole family of them). Used with fullmatch.
_SHOP_PREFIX = re.compile(r"/s/files/[0-9]+(?:/[0-9]+){2,4}/")
# A dot, a slash or a backslash written as a percent code. The letters are spelled out: no IGNORECASE in this file.
_HIDDEN_STEP = re.compile(r"%2[eEfF]|%5[cC]")


def is_valid_shop_prefix(value: object) -> bool:
    """True when the value is the folder of one shop on cdn.shopify.com (the setting ZI_SHOP_FILES_PREFIX)."""
    return isinstance(value, str) and _SHOP_PREFIX.fullmatch(value) is not None


def _shop_folder_problem(location: str, shop_prefix: str) -> str | None:
    """What is wrong with where a link points inside cdn.shopify.com. ``location`` is everything after the host.

    Only the path counts (the query and the hash are cut off, so the folder cannot hide in them); it must start with the
    shop's folder and name a file in it, and it must not climb out with a dot segment or a percent code.
    """
    if not is_valid_shop_prefix(shop_prefix):
        return "The setting for this shop's photo folder is not valid, so no photo link can be accepted."
    path = re.split(r"[?#]", location, maxsplit=1)[0]
    if not path.startswith(shop_prefix) or len(path) == len(shop_prefix):
        return "The photo link must be a file in this shop's own Shopify Files."
    if _HIDDEN_STEP.search(path) or any(part in (".", "..") for part in path.split("/")):
        return "The photo link has a path that is not plain, so it cannot be checked against this shop's folder."
    return None


def image_link_problem(url: object, status: object, content_type: object, shop_prefix: str | None = None) -> str | None:
    """What is wrong with a photo link, or None if it is usable. Same steps and same words as ``imageLinkProblem``.

    A photo link is usable only if it is an https address on cdn.shopify.com, Shopify answered it with status exactly 200,
    and the answer's content type is an image. Checked in that order. The messages never repeat the link.
    With ``shop_prefix`` (this shop's folder, ZI_SHOP_FILES_PREFIX) the file must also be inside that folder, judged
    after the address and before the answer; without it any shop's file on cdn.shopify.com is accepted.
    """
    if not isinstance(url, str) or url == "":
        return "The photo link is missing."
    if not _is_visible_ascii(url):
        return "The photo link has a space, a backslash or a character outside plain ASCII in it."
    if not _ascii_lower(url).startswith(_REQUIRED_SCHEME):
        return "The photo link must start with https://."

    # The host part is whatever sits between https:// and the first slash, question mark or hash. It must be exactly
    # cdn.shopify.com: this refuses a login part (before an @), a port, a trailing dot, another site and a look-alike.
    rest = url[len(_REQUIRED_SCHEME) :]
    end = re.search(r"[/?#]", rest)
    host = rest if end is None else rest[: end.start()]
    if _ascii_lower(host) != _REQUIRED_HOST:
        return "The photo link must be an address on cdn.shopify.com (Shopify Files)."

    if shop_prefix is not None:
        problem = _shop_folder_problem("" if end is None else rest[end.start() :], shop_prefix)
        if problem is not None:
            return problem

    # True == 1 and 200.0 == 200 in Python; a bool is not a status, and 200.0 is the same number as 200 in JavaScript.
    if isinstance(status, bool) or not isinstance(status, (int, float)) or status != 200:
        return "Shopify did not answer the photo link with 200 (OK), so the photo cannot be used."

    if not isinstance(content_type, str):
        return "Shopify did not say what kind of file the photo link is; it must be an image."
    # The type is what comes before a semicolon; HTTP allows spaces and tabs around it, and nothing else.
    media_type = _ascii_lower(content_type.split(";", 1)[0].strip(" \t"))
    if _IMAGE_MEDIA_TYPE.fullmatch(media_type) is None:
        return "The photo link is not an image: its content type must be image/something."

    return None


def is_usable_image(url: object, status: object, content_type: object, shop_prefix: str | None = None) -> bool:
    """True when ``image_link_problem`` finds nothing wrong."""
    return image_link_problem(url, status, content_type, shop_prefix) is None
