"""A-1.2: the polite fetcher every importer uses (PRD PIPE-2, rule R11). Every test runs on a fake web and a fake
clock; conftest.py fails any test that touches the network."""

import gzip
import io
import socket

import pytest

from zi_importers.common.blocks import Blocked
from zi_importers.common.http import (
    DEFAULT_USER_AGENT,
    FetchError,
    PoliteFetcher,
    RawResponse,
    ResponseTooLarge,
    SafeHTTPSConnection,
    read_capped,
)
from zi_importers.common.robots import RobotsDisallowed
from zi_importers.common.throttle import Throttle
from zi_importers.common.url_safety import UnsafeUrl

SITE = "https://www.brand-one.com"
CDN = "https://cdn.brand-one.com"
OK = RawResponse(200, {"content-type": "text/html"}, b"<html><p>watches</p></html>")


class FakeWeb:
    """Answers from a dictionary of address -> response; anything else is a 404. Records every request."""

    def __init__(self, pages=None):
        self.pages = dict(pages or {})
        self.requests: list[tuple[str, dict]] = []

    def __call__(self, url, headers, timeout, max_bytes):
        self.requests.append((url, dict(headers)))
        return self.pages.get(url, RawResponse(404, {}, b""))

    @property
    def urls(self):
        return [url for url, _ in self.requests]


def fetcher(clock, web, **options):
    return PoliteFetcher(throttle=Throttle(clock=clock, spacing_seconds=10, daily_limit=100), transport=web, **options)


def test_a_page_is_fetched_with_an_honest_user_agent_and_no_credentials(clock):
    web = FakeWeb({f"{SITE}/watches": OK})
    page = fetcher(clock, web).fetch(f"{SITE}/watches")
    assert (page.status, page.body, page.url, page.from_cache) == (200, OK.body, f"{SITE}/watches", False)
    assert web.urls == [f"{SITE}/robots.txt", f"{SITE}/watches"]
    headers = web.requests[1][1]
    assert headers["User-Agent"] == DEFAULT_USER_AGENT
    assert DEFAULT_USER_AGENT.startswith("ZeusIndependentBot/")
    assert not {name.lower() for name in headers} & {"cookie", "authorization", "proxy-authorization", "referer"}


def test_robots_disallow_is_obeyed_before_any_page_request(clock):
    web = FakeWeb({f"{SITE}/robots.txt": RawResponse(200, {}, b"User-agent: *\nDisallow: /private\n")})
    with pytest.raises(RobotsDisallowed):
        fetcher(clock, web).fetch(f"{SITE}/private/list")
    assert web.urls == [f"{SITE}/robots.txt"]


def test_the_robots_crawl_delay_spaces_the_requests(clock):
    web = FakeWeb({f"{SITE}/robots.txt": RawResponse(200, {}, b"User-agent: *\nCrawl-delay: 30\n"), f"{SITE}/a": OK, f"{SITE}/b": OK})
    polite = fetcher(clock, web)
    polite.fetch(f"{SITE}/a")
    polite.fetch(f"{SITE}/b")
    assert clock.sleeps == [30, 30]


def test_a_bot_check_stops_the_whole_run(clock, samples):
    challenge = RawResponse(503, {}, (samples / "bot_check_cloudflare.html").read_bytes())
    web = FakeWeb({f"{SITE}/watches": challenge, "https://other-brand.com/x": OK})
    polite = fetcher(clock, web)
    with pytest.raises(Blocked) as caught:
        polite.fetch(f"{SITE}/watches")
    assert caught.value.reason == "bot_check:cloudflare"
    sent = len(web.requests)
    with pytest.raises(Blocked):
        polite.fetch("https://other-brand.com/x")
    assert len(web.requests) == sent, "nothing more may be sent once the run has stopped"


def test_a_403_or_429_stops_the_run_and_is_never_retried(clock):
    for status in (403, 429):
        web = FakeWeb({f"{SITE}/watches": RawResponse(status, {"retry-after": "1"}, b"")})
        with pytest.raises(Blocked) as caught:
            fetcher(clock, web).fetch(f"{SITE}/watches")
        assert caught.value.reason == f"http_{status}"
        assert web.urls.count(f"{SITE}/watches") == 1


def test_a_blocked_robots_txt_stops_the_run(clock):
    web = FakeWeb({f"{SITE}/robots.txt": RawResponse(403, {}, b""), f"{SITE}/watches": OK})
    with pytest.raises(Blocked):
        fetcher(clock, web).fetch(f"{SITE}/watches")
    assert web.urls == [f"{SITE}/robots.txt"]


def test_private_and_non_https_addresses_are_refused_without_a_request(clock):
    web = FakeWeb()
    polite = fetcher(clock, web)
    for url in ("https://127.0.0.1/", "http://www.brand-one.com/", "https://localhost/x", "https://db.internal/"):
        with pytest.raises(UnsafeUrl):
            polite.fetch(url)
    assert web.requests == []


def test_a_redirect_to_a_private_or_plain_http_address_is_refused(clock):
    for location in (
        "http://www.brand-one.com/watches",
        "https://localhost/admin",
        "https://10.0.0.8/",
        "https://169.254.169.254/latest/meta-data",
    ):
        web = FakeWeb({f"{SITE}/old": RawResponse(301, {"location": location}, b"")})
        with pytest.raises(UnsafeUrl):
            fetcher(clock, web).fetch(f"{SITE}/old")
        assert web.urls == [f"{SITE}/robots.txt", f"{SITE}/old"], location


def test_a_redirect_is_checked_against_the_robots_txt_of_where_it_goes(clock):
    web = FakeWeb(
        {
            f"{SITE}/old": RawResponse(302, {"location": f"{CDN}/new"}, b""),
            f"{CDN}/robots.txt": RawResponse(200, {}, b"User-agent: *\nDisallow: /new\n"),
        }
    )
    with pytest.raises(RobotsDisallowed):
        fetcher(clock, web).fetch(f"{SITE}/old")
    assert web.urls == [f"{SITE}/robots.txt", f"{SITE}/old", f"{CDN}/robots.txt"]


def test_a_relative_redirect_is_followed_on_the_same_site(clock):
    web = FakeWeb({f"{SITE}/old": RawResponse(308, {"location": "/new?x=1"}, b""), f"{SITE}/new?x=1": OK})
    page = fetcher(clock, web).fetch(f"{SITE}/old")
    assert page.url == f"{SITE}/new?x=1"
    assert web.urls == [f"{SITE}/robots.txt", f"{SITE}/old", f"{SITE}/new?x=1"]


def test_too_many_redirects_is_an_error(clock):
    web = FakeWeb(
        {
            f"{SITE}/a": RawResponse(302, {"location": f"{SITE}/b"}, b""),
            f"{SITE}/b": RawResponse(302, {"location": f"{SITE}/a"}, b""),
        }
    )
    with pytest.raises(FetchError):
        fetcher(clock, web, max_redirects=3).fetch(f"{SITE}/a")
    assert len(web.urls) == 1 + 4


def test_a_response_over_the_size_cap_is_refused(clock):
    web = FakeWeb({f"{SITE}/big": RawResponse(200, {}, b"x" * 2000)})
    with pytest.raises(ResponseTooLarge):
        fetcher(clock, web, max_bytes=1000).fetch(f"{SITE}/big")
    assert read_capped(io.BytesIO(b"x" * 1000), 1000) == b"x" * 1000
    with pytest.raises(ResponseTooLarge):
        read_capped(io.BytesIO(b"x" * 1001), 1000)


# Some sites send a packed answer although the request says "identity"; the Internet Archive does it with every old copy that
# was stored packed.


def packed(text: bytes) -> RawResponse:
    return RawResponse(200, {"content-type": "text/html"}, gzip.compress(text))


def test_a_packed_answer_is_unpacked(clock):
    web = FakeWeb({f"{SITE}/watches": packed(OK.body)})
    assert fetcher(clock, web).fetch(f"{SITE}/watches").body == OK.body


def test_an_answer_packed_in_several_parts_is_read_to_its_end(clock):
    # gzip allows several packed parts one after another, and zeros after the last one.
    body = gzip.compress(b"<p>one</p>") + gzip.compress(b"<p>two</p>") + bytes(16)
    web = FakeWeb({f"{SITE}/watches": RawResponse(200, {}, body)})
    assert fetcher(clock, web).fetch(f"{SITE}/watches").body == b"<p>one</p><p>two</p>"


def test_the_size_cap_counts_every_part_of_a_packed_answer(clock):
    web = FakeWeb({f"{SITE}/watches": RawResponse(200, {}, gzip.compress(b"x" * 600) * 2)})
    with pytest.raises(ResponseTooLarge):
        fetcher(clock, web, max_bytes=1000).fetch(f"{SITE}/watches")


@pytest.mark.parametrize("rest", [b"more", gzip.compress(b"two")[:-9], gzip.compress(b"") * 200], ids=["not packed", "cut off", "too many"])
def test_a_packed_answer_with_something_wrong_after_its_first_part_is_an_error(clock, rest):
    web = FakeWeb({f"{SITE}/watches": RawResponse(200, {}, gzip.compress(b"one") + rest)})
    with pytest.raises(FetchError, match="packed"):
        fetcher(clock, web).fetch(f"{SITE}/watches")


def test_a_packed_bot_check_stops_the_run(clock):
    web = FakeWeb({f"{SITE}/watches": packed(b"<title>Just a moment...</title><div id='cf-challenge'></div>")})
    with pytest.raises(Blocked):
        fetcher(clock, web).fetch(f"{SITE}/watches")


def test_a_packed_robots_txt_is_obeyed(clock):
    web = FakeWeb({f"{SITE}/robots.txt": packed(b"User-agent: *\nDisallow: /\n"), f"{SITE}/watches": OK})
    with pytest.raises(RobotsDisallowed):
        fetcher(clock, web).fetch(f"{SITE}/watches")


def test_an_answer_that_unpacks_over_the_size_cap_is_refused(clock):
    web = FakeWeb({f"{SITE}/watches": packed(b"x" * 100_000)})
    with pytest.raises(ResponseTooLarge):
        fetcher(clock, web, max_bytes=1024).fetch(f"{SITE}/watches")


@pytest.mark.parametrize("body", [gzip.compress(OK.body)[:-12], b"\x1f\x8bnot packed at all"], ids=["cut off", "broken"])
def test_a_damaged_packed_answer_is_an_error_not_a_page(clock, body):
    with pytest.raises(FetchError, match="packed"):
        fetcher(clock, FakeWeb({f"{SITE}/watches": RawResponse(200, {}, body)})).fetch(f"{SITE}/watches")


def test_a_refusal_with_a_damaged_packed_body_still_stops_the_run(clock):
    web = FakeWeb({f"{SITE}/watches": RawResponse(429, {}, b"\x1f\x8bnot packed at all")})
    with pytest.raises(Blocked):
        fetcher(clock, web).fetch(f"{SITE}/watches")


ARCHIVE = "https://web.archive.org"


@pytest.mark.parametrize(("robots", "asked"), [
    (RawResponse(200, {}, b"User-agent: *\nDisallow: /old/\n"), False),
    (RawResponse(500, {}, b""), False),
    (RawResponse(200, {}, b"User-agent: *\nDisallow: /admin/\n"), True),
    (RawResponse(404, {}, b""), True),
], ids=["closed", "no answer", "open", "no rules"])
def test_a_copy_is_read_only_when_the_site_it_was_made_of_allows_the_page(clock, robots, asked):
    web = FakeWeb({f"{SITE}/robots.txt": robots, f"{ARCHIVE}/copy": OK})
    ask = fetcher(clock, web)
    if asked:
        assert ask.fetch(f"{ARCHIVE}/copy", copy_of=f"{SITE}/old/one").body == OK.body
    else:
        with pytest.raises(RobotsDisallowed) as refused:
            ask.fetch(f"{ARCHIVE}/copy", copy_of=f"{SITE}/old/one")
        assert refused.value.url == f"{SITE}/old/one"
        assert f"{ARCHIVE}/copy" not in web.urls and f"{ARCHIVE}/robots.txt" not in web.urls


def test_pages_are_cached_and_a_cached_page_needs_no_request(clock, tmp_path):
    web = FakeWeb({f"{SITE}/watches": OK})
    first = fetcher(clock, web, cache_dir=tmp_path, cache_max_age=3600).fetch(f"{SITE}/watches")
    sent = len(web.requests)
    clock.advance(60)
    next_run = fetcher(clock, web, cache_dir=tmp_path, cache_max_age=3600)
    again = next_run.fetch(f"{SITE}/watches")
    assert again.from_cache and again.body == first.body and again.url == first.url
    assert len(web.requests) == sent
    clock.advance(3600)
    assert not next_run.fetch(f"{SITE}/watches").from_cache


def test_other_http_errors_are_reported_and_not_retried(clock):
    for status in (404, 500):
        web = FakeWeb({f"{SITE}/x": RawResponse(status, {}, b"")})
        with pytest.raises(FetchError):
            fetcher(clock, web).fetch(f"{SITE}/x")
        assert web.urls.count(f"{SITE}/x") == 1


def test_the_real_transport_connects_only_to_a_checked_public_address(monkeypatch):
    def private_resolver(host, port, *args, **kwargs):
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("10.0.0.7", port))]

    with pytest.raises(UnsafeUrl):
        SafeHTTPSConnection("www.brand-one.com", 443, timeout=5, resolver=private_resolver).connect()

    def public_resolver(host, port, *args, **kwargs):
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.215.14", port))]

    targets = []
    monkeypatch.setattr(socket, "create_connection", lambda address, *args, **kwargs: targets.append(address) or "sock")
    connection = SafeHTTPSConnection("www.brand-one.com", 443, timeout=5, resolver=public_resolver)
    assert connection._create_connection(("www.brand-one.com", 443), 5, None) == "sock"
    assert targets == [("93.184.215.14", 443)], "the socket goes to the address that was checked, not a new lookup"
