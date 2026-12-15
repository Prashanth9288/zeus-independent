"""A-1.2: robots.txt is read as RFC 9309 says and what it disallows is never fetched (rule R11)."""

from zi_importers.common.robots import parse_robots, robots_policy

BOT = "ZeusIndependentBot"

ROBOTS = """
# Sample robots.txt written for the tests
User-agent: *
Disallow: /checkout
Disallow: /private
Allow: /private/press
Crawl-delay: 2

User-agent: ZeusIndependentBot
User-agent: OtherBot
Allow: /
Disallow: /account
Disallow: /*.pdf$
Disallow: /search?*sort=
Crawl-delay: 7.5

Sitemap: https://www.brand-one.com/sitemap.xml
"""


def test_our_own_group_is_used_and_its_disallow_is_obeyed():
    policy = parse_robots(ROBOTS, BOT)
    assert not policy.can_fetch("https://www.brand-one.com/account/orders")
    # Only the * group disallows /checkout; a group that names us replaces the * group entirely.
    assert policy.can_fetch("https://www.brand-one.com/checkout")
    assert policy.crawl_delay == 7.5
    assert policy.sitemaps == ("https://www.brand-one.com/sitemap.xml",)


def test_the_star_group_applies_when_no_group_names_us():
    policy = parse_robots(ROBOTS, "SomeOtherCrawler")
    assert not policy.can_fetch("/checkout")
    assert not policy.can_fetch("/private/list")
    assert policy.can_fetch("/private/press/2026")
    assert policy.crawl_delay == 2


def test_the_longest_rule_wins_and_allow_wins_a_tie():
    policy = parse_robots("User-agent: *\nAllow: /\nDisallow: /watches/archive\nAllow: /page\nDisallow: /page\n", BOT)
    # Python's own urllib.robotparser takes the first matching line and would allow this; RFC 9309 does not.
    assert not policy.can_fetch("/watches/archive/1")
    assert policy.can_fetch("/watches/new")
    assert policy.can_fetch("/page")


def test_wildcards_and_the_end_anchor():
    policy = parse_robots(ROBOTS, BOT)
    assert not policy.can_fetch("/files/manual.pdf")
    assert policy.can_fetch("/files/manual.pdf?download=1")
    assert not policy.can_fetch("/search?q=tourbillon&sort=price")
    assert policy.can_fetch("/search?q=tourbillon")


def test_the_product_token_matches_without_case_or_version():
    policy = parse_robots("User-agent: zeusindependentbot/2.0\nDisallow: /\n\nUser-agent: *\nAllow: /\n", BOT)
    assert not policy.can_fetch("/anything")


def test_an_empty_disallow_allows_everything_and_robots_txt_is_always_allowed():
    assert parse_robots("User-agent: *\nDisallow:\n", BOT).can_fetch("/x")
    closed = parse_robots("User-agent: *\nDisallow: /\n", BOT)
    assert not closed.can_fetch("/x")
    assert closed.can_fetch("/robots.txt")


def test_the_answer_for_robots_txt_follows_rfc_9309():
    for status in (404, 410):
        assert robots_policy(status, b"", BOT).can_fetch("/x"), status
    # Unreachable means complete disallow; 401, 403 and 429 also disallow (the fetcher stops the run before this).
    for status in (500, 503, 401, 403, 429):
        assert not robots_policy(status, b"", BOT).can_fetch("/x"), status
    assert not robots_policy(200, b"\xef\xbb\xbfUser-agent: *\nDisallow: /\n", BOT).can_fetch("/x")
    assert robots_policy(200, b"", BOT).can_fetch("/x")
