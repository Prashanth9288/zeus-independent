"""A small CSS-selector matcher over html.parser, so the importers need no library.

A selector is descendant parts separated by spaces; a part is a tag and any of ``.class``, ``#id``, ``[attr]`` or
``[attr="value"]``. A trailing ``@name`` reads that attribute instead of the text. Nothing else is supported.

Many brands mark their facts with words only. ``label: Water resistance | Water depth`` finds a fact by the label printed on the
page: a line ``Water resistance: 50 m``, or an element that holds just the label with the value in the element after it.
"""

from __future__ import annotations

import re
from collections.abc import Iterator
from dataclasses import dataclass, field
from html.parser import HTMLParser

__all__ = ["Node", "compile_selector", "label_names", "labelled", "parse", "select", "values"]

_VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"}
_HIDDEN = {"script", "style", "template", "noscript"}
# A tag that ends an open sibling when the page leaves its end tag out: tag -> (closes, not past).
_IMPLIED = {"li": ({"li"}, {"ul", "ol"}), "dt": ({"dt", "dd"}, {"dl"}), "dd": ({"dt", "dd"}, {"dl"}),
            "tr": ({"tr"}, {"table"}), "td": ({"td", "th"}, {"tr", "table"}), "th": ({"td", "th"}, {"tr", "table"}),
            "p": ({"p"}, {"div", "article", "section", "body"}), "option": ({"option"}, {"select"})}
_BLOCK = {"address", "article", "aside", "blockquote", "body", "br", "dd", "details", "div", "dl", "dt", "figcaption", "figure",
          "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "li", "main", "nav", "ol", "p", "pre",
          "section", "summary", "table", "tbody", "td", "th", "thead", "tr", "ul"}
_LABEL = "label:"
_TOKEN = re.compile(r"(?:\[[^\]]*\]|[^\s\[])+")
_PART = re.compile(r"""(?P<tag>[a-zA-Z][\w-]*|\*)?(?P<rest>(?:[#.][\w-]+|\[[\w:-]+(?:=(?:"[^"]*"|'[^']*'|[\w-]+))?\])*)""")
_PIECE = re.compile(r"""([#.])([\w-]+)|\[([\w:-]+)(?:=(?:"([^"]*)"|'([^']*)'|([\w-]+)))?\]""")


@dataclass(eq=False)
class Node:
    tag: str
    attrs: dict
    parent: Node | None = None
    children: list = field(default_factory=list)

    def walk(self) -> Iterator[Node]:
        for child in self.children:
            if isinstance(child, Node):
                yield child
                yield from child.walk()

    def lines(self) -> list[str]:
        """The text as a reader sees it: a line break or a block starts a new line. Empty lines are left out."""
        lines: list[list[str]] = [[]]
        stack: list = [self]
        while stack:
            item = stack.pop()
            if item is None:
                lines.append([])
            elif isinstance(item, str):
                lines[-1].append(item)
            elif item.tag not in _HIDDEN:
                edge = [None] if item.tag in _BLOCK else []
                stack.extend([*edge, *reversed(item.children), *edge])
        texts = (" ".join("".join(line).split()) for line in lines)
        return [text for text in texts if text]

    def text(self) -> str:
        return " ".join(self.lines())


class _Builder(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.root = Node("", {})
        self.open = [self.root]

    def handle_starttag(self, tag, attrs):
        closes, barrier = _IMPLIED.get(tag, (set(), set()))
        for depth in range(len(self.open) - 1, 0, -1):
            if self.open[depth].tag in barrier:
                break
            if self.open[depth].tag in closes:
                del self.open[depth:]
                break
        node = Node(tag, {name: value or "" for name, value in attrs}, self.open[-1])
        self.open[-1].children.append(node)
        if tag not in _VOID and len(self.open) < 500:
            self.open.append(node)

    def handle_endtag(self, tag):
        for depth in range(len(self.open) - 1, 0, -1):
            if self.open[depth].tag == tag:
                del self.open[depth:]
                return

    def handle_data(self, data):
        self.open[-1].children.append(data)


def parse(html: str) -> Node:
    builder = _Builder()
    builder.feed(html)
    builder.close()
    return builder.root


def compile_selector(selector: str) -> tuple[list[tuple], str | None]:
    """The parts of a selector and the attribute it reads. Raises ValueError for anything not supported."""
    body, _, attribute = selector.partition("@")
    tokens = _TOKEN.findall(body)
    parts = []
    for token in tokens:
        found = _PART.fullmatch(token)
        if not found:
            raise ValueError(f"selector not supported: {selector!r}")
        tests = []
        for mark, name, attr, double, single, bare in _PIECE.findall(found["rest"]):
            wanted = double or single or bare
            tests.append((mark or "[", name or attr, wanted or None))
        parts.append((None if found["tag"] in (None, "*") else found["tag"].lower(), tests))
    if not parts or (attribute and not re.fullmatch(r"[\w:-]+", attribute)) or selector.endswith("@"):
        raise ValueError(f"selector not supported: {selector!r}")
    return parts, attribute or None


def _fits(node: Node, part: tuple) -> bool:
    tag, tests = part
    if tag and node.tag != tag:
        return False
    for mark, name, wanted in tests:
        if mark == "." and name not in node.attrs.get("class", "").split():
            return False
        if mark == "#" and node.attrs.get("id") != name:
            return False
        if mark == "[" and (name not in node.attrs or (wanted is not None and node.attrs[name] != wanted)):
            return False
    return True


def select(root: Node, selector: str) -> list[Node]:
    """The matching elements, in page order."""
    parts, _ = compile_selector(selector)
    found = []
    for node in root.walk():
        if not _fits(node, parts[-1]):
            continue
        above, left = node.parent, len(parts) - 2
        while above is not None and left >= 0:
            if _fits(above, parts[left]):
                left -= 1
            above = above.parent
        if left < 0:
            found.append(node)
    return found


def values(root: Node, selector: str) -> list[str]:
    """The text (or attribute) of every match; empty values are left out."""
    attribute = compile_selector(selector)[1]
    read = (node.attrs.get(attribute, "") if attribute else node.text() for node in select(root, selector))
    return [value.strip() for value in read if value and value.strip()]


def label_names(setting: str) -> list[str] | None:
    """The labels a ``label:`` setting names, or None when the setting is a selector."""
    if not setting.startswith(_LABEL):
        return None
    names = [_plain(name) for name in setting[len(_LABEL):].split("|")]
    if not all(names):
        raise ValueError(f"a label is empty: {setting!r}")
    return names


def _plain(label: str) -> str:
    """"Water-Resistance :" and "Water resistance" are one label; so are two that differ in a zero-width space."""
    return " ".join(re.sub("[-\u200b\u2060\ufeff]", " ", label).casefold().split()).removesuffix(":").rstrip()


def labelled(root: Node, names: list[str]) -> list[str]:
    """Every value the page gives for one of these labels, lines first."""
    found = []
    for line in root.lines():
        label, colon, value = line.partition(":")
        if colon and value.strip() and _plain(label) in names:
            found.append(value.strip())
    for parent in (root, *root.walk()):
        elements = [child for child in parent.children if isinstance(child, Node) and child.tag not in _HIDDEN]
        for element, beside in zip(elements, elements[1:], strict=False):
            label = element.text()
            if _plain(label) not in names:
                continue
            if label.endswith(":") and element.tag not in _BLOCK and beside.tag not in _BLOCK:
                continue  # "<b>Case:</b> <i>Steel</i>" is one line, read above
            if beside.text():
                found.append(beside.text())
    return found
