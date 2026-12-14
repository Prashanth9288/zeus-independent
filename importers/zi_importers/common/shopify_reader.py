"""Read-only access to the Shopify Admin GraphQL API.

A-1.1 builds the two guards that run before anything is sent; A-1.4 adds the reader itself to this module:

- ``shop_domain`` accepts SHOPIFY_SHOP only when it is exactly ``<name>.myshopify.com``, so a typo, a custom domain or a
  look-alike host never receives the reader's credentials.
- ``assert_read_only`` accepts a GraphQL document only when every definition in it is a query operation or a fragment.
  Phase 1 makes zero Shopify writes (decision D10): a mutation, a subscription or anything it cannot read is refused.

The read-only check follows the GraphQL lexical rules (strings, block strings, comments and the ignored characters) so
that the word ``mutation`` inside a string or a comment is harmless, and a mutation hidden behind a comment, a byte-order
mark or a first query is still found. It is deliberately strict: anything it does not understand is refused.
"""

from __future__ import annotations

import re

__all__ = ["BadShopDomain", "WriteBlocked", "assert_read_only", "shop_domain"]


class WriteBlocked(Exception):
    """A GraphQL document that is not a pure read query. Nothing was sent."""


class BadShopDomain(ValueError):
    """SHOPIFY_SHOP is not exactly ``<name>.myshopify.com``. The message never repeats the refused value."""


# A Shopify shop name: lowercase letters, digits and hyphens, at most 63 characters, no hyphen at either end.
_SHOP_DOMAIN = re.compile(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.myshopify\.com")

# The only definitions a read may contain. "{" (the query shorthand) is handled separately.
_READ_DEFINITIONS = frozenset({"query", "fragment"})

# GraphQL "Ignored" tokens outside comments: white space, line terminators, commas and the byte-order mark.
_IGNORED = frozenset(" \t\r\n,﻿")
_NAME_START = frozenset("_ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz")
_NAME_CHARS = _NAME_START | frozenset("0123456789")


def shop_domain(value: object) -> str:
    """Return ``value`` if it is exactly ``<name>.myshopify.com``; raise ``BadShopDomain`` otherwise."""
    if not isinstance(value, str) or _SHOP_DOMAIN.fullmatch(value) is None:
        raise BadShopDomain(
            "SHOPIFY_SHOP must be exactly <name>.myshopify.com (lowercase letters, digits and hyphens, "
            "no scheme, path, port or spaces); the refused value is not shown"
        )
    return value


def assert_read_only(document: object) -> str:
    """Return ``document`` unchanged if it holds only query operations and fragments; raise ``WriteBlocked`` otherwise."""
    if not isinstance(document, str):
        raise WriteBlocked("the GraphQL document must be text")

    definitions = 0  # top-level definitions seen
    depth = 0  # brace depth of the current definition's selection set
    in_header = False  # between "query"/"fragment" and the opening brace of its selection set
    parens = 0  # open parentheses in the header (variables, directive arguments)
    header_braces = 0  # braces inside those parentheses (input-object default values)

    i, end = 0, len(document)
    while i < end:
        ch = document[i]

        if ch in _IGNORED:
            i += 1
            continue
        if ch == "#":
            while i < end and document[i] not in "\r\n":
                i += 1
            continue
        if ch == '"':
            if depth == 0 and not in_header:
                raise WriteBlocked("malformed GraphQL document: a string outside any definition")
            i = _skip_string(document, i)
            continue

        if depth == 0 and not in_header:
            # The first token of a top-level definition decides whether it is a read.
            if ch == "{":
                definitions += 1
                depth = 1
                i += 1
                continue
            if ch in _NAME_START:
                start = i
                while i < end and document[i] in _NAME_CHARS:
                    i += 1
                word = document[start:i]
                if word not in _READ_DEFINITIONS:
                    raise WriteBlocked(f"only query operations and fragments may be sent to Shopify, not '{word[:30]}'")
                definitions += 1
                in_header = True
                continue
            raise WriteBlocked("malformed GraphQL document: unexpected character outside any definition")

        if in_header:
            if ch == "(":
                parens += 1
            elif ch == ")":
                if parens == 0:
                    raise WriteBlocked("malformed GraphQL document: unbalanced parentheses")
                parens -= 1
            elif ch == "{":
                if parens:
                    header_braces += 1
                else:
                    in_header = False
                    depth = 1
            elif ch == "}":
                if not (parens and header_braces):
                    raise WriteBlocked("malformed GraphQL document: unbalanced braces")
                header_braces -= 1
            i += 1
            continue

        # Inside a selection set: only the braces matter; field names are reads whatever they are called.
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
        i += 1

    if definitions == 0:
        raise WriteBlocked("the GraphQL document holds no query")
    if depth or in_header:
        raise WriteBlocked("malformed GraphQL document: it ends inside a definition")
    return document


def _skip_string(document: str, start: int) -> int:
    """Return the index just after the string or block string that opens at ``start``."""
    end = len(document)
    if document.startswith('"""', start):
        i = start + 3
        while i < end:
            if document.startswith('\\"""', i):
                i += 4
            elif document.startswith('"""', i):
                return i + 3
            else:
                i += 1
        raise WriteBlocked("malformed GraphQL document: an unterminated block string")

    i = start + 1
    while i < end:
        ch = document[i]
        if ch == "\\":
            i += 2
        elif ch == '"':
            return i + 1
        elif ch in "\r\n":
            break  # a plain GraphQL string may not span lines
        else:
            i += 1
    raise WriteBlocked("malformed GraphQL document: an unterminated string")
