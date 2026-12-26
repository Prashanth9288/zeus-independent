"""A-1.10: the Payload client. ``find`` returns every match (not Payload's first 10), the system user signs in by API key,
and a failure never prints that key. Every test runs against ``FakePayload``, a transport that answers from memory: no
socket is opened and no real database is reachable from here."""

import email.message
import io
import json
import urllib.error

import pytest

from fake_payload import DEFAULT_LIMIT, Drop, FakePayload, Reply, parse_query
from zi_importers.common.payload_client import (
    MissingCredentials,
    PayloadAuthError,
    PayloadClient,
    PayloadError,
    PayloadRequest,
    PayloadResponse,
    urllib_transport,
)

URL = "http://127.0.0.1:3000"
KEY = "k3y-secret-value-0123456789"


@pytest.fixture
def fake() -> FakePayload:
    return FakePayload(api_key=KEY)


@pytest.fixture
def sleeps() -> list[float]:
    return []


def make(fake: FakePayload, sleeps: list[float], **options) -> PayloadClient:
    return PayloadClient(URL, KEY, transport=fake, sleep=sleeps.append, **options)


def watches(count: int, **extra) -> list[dict]:
    return [{"sourceHandle": f"watch-{n}", "title": f"Watch {n}", **extra} for n in range(1, count + 1)]


# --- the double itself: if it stopped reproducing Payload's page size, the tests below would prove nothing ------------


def test_the_double_returns_only_ten_documents_without_a_limit(fake: FakePayload) -> None:
    fake.seed("watches", watches(25))
    body = json.loads(fake(PayloadRequest("GET", f"{URL}/api/watches", {"Authorization": f"users API-Key {KEY}"}, None, 5)).body)
    assert DEFAULT_LIMIT == 10
    assert len(body["docs"]) == 10 and body["hasNextPage"] is True and body["totalDocs"] == 25


def test_the_double_refuses_a_wrong_key(fake: FakePayload) -> None:
    reply = fake(PayloadRequest("GET", f"{URL}/api/watches", {"Authorization": "users API-Key nope"}, None, 5))
    assert reply.status == 401


# --- construction -------------------------------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("given", "kept"),
    [
        ("http://localhost:3000", "http://localhost:3000"),
        ("http://127.0.0.1:3000/", "http://127.0.0.1:3000"),
        ("http://[::1]:3000", "http://[::1]:3000"),
        ("https://admin.example.com", "https://admin.example.com"),
        ("https://admin.example.com/", "https://admin.example.com"),
        ("HTTPS://Admin.Example.com", "https://admin.example.com"),
    ],
)
def test_it_accepts_a_local_address_or_an_https_address(given: str, kept: str, fake: FakePayload) -> None:
    assert PayloadClient(given, KEY, transport=fake).base_url == kept


@pytest.mark.parametrize(
    "bad",
    [
        "http://admin.example.com",  # plain http to another computer would send the key in the clear
        "http://localhost.example.com",
        "http://127.0.0.1.example.com",
        "ftp://localhost",
        "admin.example.com",
        "//admin.example.com",
        "https://",
        "https://user:pw@admin.example.com",
        "https://admin.example.com/api",
        "https://admin.example.com?x=1",
        "https://admin.example.com#frag",
        "https://admin.example.com:notaport",
        "https://admin.example.com:99999",
        "https://admin example.com",
        "",
        None,
        3000,
    ],
)
def test_it_refuses_an_address_that_could_leak_the_key(bad: object, fake: FakePayload) -> None:
    with pytest.raises(PayloadError) as excinfo:
        PayloadClient(bad, KEY, transport=fake)  # type: ignore[arg-type]
    assert "pw@" not in str(excinfo.value)  # a refused address is never repeated: it may hold a password


@pytest.mark.parametrize("bad", ["", " ", "has space", "line\nbreak", "tab\tkey", "carriage\rreturn", "k" * 5000, None, 12345])
def test_it_refuses_a_key_that_is_empty_or_could_inject_a_header(bad: object, fake: FakePayload) -> None:
    with pytest.raises(PayloadError):
        PayloadClient(URL, bad, transport=fake)  # type: ignore[arg-type]


@pytest.mark.parametrize("bad", ["", "Users", "us ers", "../users", "users/1", "users?x", "1users"])
def test_it_refuses_a_strange_user_collection(bad: str, fake: FakePayload) -> None:
    if bad == "Users":
        PayloadClient(URL, KEY, user_collection=bad, transport=fake)  # capital letters are fine in a slug
        return
    with pytest.raises(PayloadError):
        PayloadClient(URL, KEY, user_collection=bad, transport=fake)


def test_the_key_is_never_in_its_text_forms(fake: FakePayload) -> None:
    client = PayloadClient(URL, KEY, transport=fake)
    assert KEY not in repr(client) and KEY not in str(client)
    assert "hidden" in repr(client)


# --- find: every match --------------------------------------------------------------------------------------------------


def test_find_sends_the_key_as_the_system_user_and_asks_for_a_big_page(fake: FakePayload, sleeps: list[float]) -> None:
    fake.seed("watches", watches(3))
    docs = make(fake, sleeps).find("watches")
    assert [d["sourceHandle"] for d in docs] == ["watch-1", "watch-2", "watch-3"]
    (request,) = fake.requests
    assert request.method == "GET" and request.body is None
    assert request.headers["Authorization"] == f"users API-Key {KEY}"
    assert request.headers["Accept"] == "application/json"
    query = parse_query(request.url.split("?", 1)[1])
    assert query["limit"] == "100" and query["page"] == "1" and query["depth"] == "0"
    assert request.url.startswith(f"{URL}/api/watches?")


def test_find_returns_every_match_not_the_first_ten(fake: FakePayload, sleeps: list[float]) -> None:
    fake.seed("watches", watches(250))
    docs = make(fake, sleeps).find("watches")
    assert len(docs) == 250
    assert [d["sourceHandle"] for d in docs] == [f"watch-{n}" for n in range(1, 251)]
    assert len(fake.requests) == 3  # 100 + 100 + 50
    assert [parse_query(r.url.split("?", 1)[1])["page"] for r in fake.requests] == ["1", "2", "3"]


def test_find_follows_the_pages_even_when_a_small_limit_is_all_the_server_gives(fake: FakePayload, sleeps: list[float]) -> None:
    fake.seed("watches", watches(35))
    # The server honours limit=100 here, but a client that trusted "the first reply is everything" would stop at page 1.
    docs = make(fake, sleeps, page_size=10).find("watches")
    assert len(docs) == 35 and len(fake.requests) == 4


def test_find_returns_an_empty_list_when_nothing_matches(fake: FakePayload, sleeps: list[float]) -> None:
    fake.seed("watches", watches(3))
    assert make(fake, sleeps).find("watches", {"sourceHandle": {"equals": "nobody"}}) == []


def test_find_never_returns_the_same_list_object_twice(fake: FakePayload, sleeps: list[float]) -> None:
    fake.seed("watches", watches(2))
    client = make(fake, sleeps)
    first = client.find("watches")
    first.clear()
    assert len(client.find("watches")) == 2


@pytest.mark.parametrize(
    ("where", "expected"),
    [
        ({"sourceHandle": {"equals": "watch-2"}}, ["watch-2"]),
        ({"sourceHandle": {"not_equals": "watch-2"}}, ["watch-1", "watch-3", "watch-4"]),
        ({"sourceHandle": {"in": ["watch-1", "watch-4"]}}, ["watch-1", "watch-4"]),
        ({"sourceHandle": {"not_in": ["watch-1", "watch-4"]}}, ["watch-2", "watch-3"]),
        ({"and": [{"brand": {"equals": 7}}, {"status": {"equals": "draft"}}]}, ["watch-1"]),
        ({"or": [{"sourceHandle": {"equals": "watch-1"}}, {"sourceHandle": {"equals": "watch-3"}}]}, ["watch-1", "watch-3"]),
        ({"holds.reason": {"equals": "price"}}, ["watch-3"]),
        ({"note": {"exists": False}}, ["watch-1", "watch-2", "watch-4"]),
        ({"note": {"exists": True}}, ["watch-3"]),
        ({"flag": {"equals": True}}, ["watch-4"]),
    ],
)
def test_find_filters_on_the_server_and_the_double_agrees(where: dict, expected: list[str], fake: FakePayload, sleeps: list[float]) -> None:
    fake.seed(
        "watches",
        [
            {"sourceHandle": "watch-1", "brand": 7, "status": "draft"},
            {"sourceHandle": "watch-2", "brand": 7, "status": "active"},
            {"sourceHandle": "watch-3", "brand": 8, "status": "draft", "note": "x", "holds": {"reason": "price"}},
            {"sourceHandle": "watch-4", "brand": 8, "status": "active", "flag": True},
        ],
    )
    assert [d["sourceHandle"] for d in make(fake, sleeps).find("watches", where)] == expected


def test_find_writes_the_where_clause_in_the_form_payload_reads(fake: FakePayload, sleeps: list[float]) -> None:
    make(fake, sleeps).find("watches", {"sourceHandle": {"equals": "omega-x"}})
    assert "where[sourceHandle][equals]=omega-x" in fake.requests[0].url
    make(fake, sleeps).find("watches", {"and": [{"a": {"equals": 1}}, {"b": {"in": ["x", "y"]}}]})
    assert "where[and][0][a][equals]=1" in fake.requests[1].url
    assert "where[and][1][b][in]=x,y" in fake.requests[1].url


@pytest.mark.parametrize("value", ["a b", "a&b=c", "100%", "x[0]=y", "Café", "naïve ✓", "a+b", "#hash", "line\nbreak", "q?x=1"])
def test_a_value_with_special_characters_arrives_whole(value: str, fake: FakePayload, sleeps: list[float]) -> None:
    fake.seed("watches", [{"sourceHandle": value}, {"sourceHandle": "other"}])
    docs = make(fake, sleeps).find("watches", {"sourceHandle": {"equals": value}})
    assert [d["sourceHandle"] for d in docs] == [value]
    assert "&b=c" not in fake.requests[0].url  # the ampersand inside a value is escaped, so it cannot start a new parameter


def test_find_passes_sort_and_depth(fake: FakePayload, sleeps: list[float]) -> None:
    fake.seed("watches", [{"sourceHandle": "a"}, {"sourceHandle": "c"}, {"sourceHandle": "b"}])
    docs = make(fake, sleeps).find("watches", sort="-sourceHandle", depth=1)
    assert [d["sourceHandle"] for d in docs] == ["c", "b", "a"]
    query = parse_query(fake.requests[0].url.split("?", 1)[1])
    assert query["sort"] == "-sourceHandle" and query["depth"] == "1"


@pytest.mark.parametrize("bad", [{"": {"equals": 1}}, {"a b": {"equals": 1}}, {"a[b]": {"equals": 1}}, {"a": {"equals=1&x": 1}}, {"a": {"equals": [1, [2]]}}])
def test_find_refuses_a_where_clause_that_could_change_the_query(bad: dict, fake: FakePayload, sleeps: list[float]) -> None:
    with pytest.raises(PayloadError):
        make(fake, sleeps).find("watches", bad)
    assert fake.requests == []


@pytest.mark.parametrize("sort", ["a b", "a&b", "-", "", "x[0]"])
def test_find_refuses_a_sort_that_could_change_the_query(sort: str, fake: FakePayload, sleeps: list[float]) -> None:
    with pytest.raises(PayloadError):
        make(fake, sleeps).find("watches", sort=sort)


@pytest.mark.parametrize("collection", ["", "../users", "users/1", "a b", "x?y=1", "x#y", "1abc", "a\nb", "a.b", None, 5])
def test_every_call_refuses_a_collection_name_that_is_not_a_plain_slug(collection: object, fake: FakePayload, sleeps: list[float]) -> None:
    client = make(fake, sleeps)
    for call in (lambda: client.find(collection), lambda: client.create(collection, {}), lambda: client.update(collection, 1, {})):  # type: ignore[arg-type]
        with pytest.raises(PayloadError):
            call()
    assert fake.requests == []


# --- find: replies that are not what Payload sends -----------------------------------------------------------------------


def page(docs: list, **extra) -> Reply:
    return Reply(200, {"docs": docs, "totalDocs": len(docs), "hasNextPage": False, **extra})


def test_a_read_that_does_not_add_up_is_an_error_not_a_short_list(fake: FakePayload, sleeps: list[float]) -> None:
    fake.script = [Reply(200, {"docs": [{"id": 1}], "totalDocs": 5, "hasNextPage": False})]
    with pytest.raises(PayloadError, match="incomplete"):
        make(fake, sleeps).find("watches")


def test_a_next_page_that_is_empty_stops_the_loop_with_an_error(fake: FakePayload, sleeps: list[float]) -> None:
    fake.script = [Reply(200, {"docs": [], "totalDocs": 3, "hasNextPage": True})]
    with pytest.raises(PayloadError):
        make(fake, sleeps).find("watches")
    assert len(fake.requests) == 1


def test_a_listing_that_never_ends_is_an_error(fake: FakePayload, sleeps: list[float]) -> None:
    fake.seed("watches", watches(250))
    with pytest.raises(PayloadError, match="pages"):
        make(fake, sleeps, page_size=10, max_pages=3).find("watches")
    assert len(fake.requests) == 3


@pytest.mark.parametrize(
    "reply",
    [
        Reply(200, None, raw=b"<html>Bad gateway</html>"),
        Reply(200, None, raw=b""),
        Reply(200, []),
        Reply(200, {}),
        Reply(200, {"docs": "x", "hasNextPage": False}),
        Reply(200, {"docs": [1, 2], "hasNextPage": False}),
        Reply(200, {"docs": [], "hasNextPage": "no"}),
        Reply(200, {"docs": []}),
    ],
)
def test_a_reply_that_is_not_a_listing_is_an_error_that_does_not_echo_it(reply: Reply, fake: FakePayload, sleeps: list[float]) -> None:
    fake.script = [reply]
    with pytest.raises(PayloadError) as excinfo:
        make(fake, sleeps).find("watches")
    assert "Bad gateway" not in str(excinfo.value)


def test_a_reply_that_is_too_large_is_refused(fake: FakePayload, sleeps: list[float]) -> None:
    fake.script = [Reply(200, None, raw=b"x" * 100)]
    with pytest.raises(PayloadError):
        make(fake, sleeps, max_body=50).find("watches")


# --- signing in -----------------------------------------------------------------------------------------------------------


@pytest.mark.parametrize("status", [401, 403])
def test_a_refused_key_is_an_auth_error_and_is_not_retried(status: int, fake: FakePayload, sleeps: list[float]) -> None:
    fake.script = [Reply(status, {"errors": [{"message": "You are not allowed to perform this action."}]})]
    with pytest.raises(PayloadAuthError) as excinfo:
        make(fake, sleeps).find("watches")
    assert len(fake.requests) == 1 and sleeps == []
    assert KEY not in str(excinfo.value)
    assert excinfo.value.status == status


def test_a_wrong_key_is_an_auth_error(fake: FakePayload, sleeps: list[float]) -> None:
    client = PayloadClient(URL, "some-other-key-value", transport=fake, sleep=sleeps.append)
    with pytest.raises(PayloadAuthError):
        client.find("watches")


def test_the_key_is_removed_from_anything_a_server_says(fake: FakePayload, sleeps: list[float]) -> None:
    fake.script = [Reply(400, {"errors": [{"message": f"bad header users API-Key {KEY}"}]})]
    with pytest.raises(PayloadError) as excinfo:
        make(fake, sleeps).create("watches", {})
    assert KEY not in str(excinfo.value) and all(KEY not in m for m in excinfo.value.errors)


def test_the_user_collection_name_is_part_of_the_header(sleeps: list[float]) -> None:
    other = FakePayload(api_key=KEY, user_collection="staff")
    client = PayloadClient(URL, KEY, user_collection="staff", transport=other, sleep=sleeps.append)
    other.seed("watches", watches(1))
    assert len(client.find("watches")) == 1
    assert other.requests[0].headers["Authorization"] == f"staff API-Key {KEY}"


# --- retries ------------------------------------------------------------------------------------------------------------


def test_a_read_is_retried_after_a_busy_answer_and_waits_first(fake: FakePayload, sleeps: list[float]) -> None:
    fake.seed("watches", watches(2))
    fake.script = [Reply(503, {"errors": [{"message": "busy"}]})]
    assert len(make(fake, sleeps).find("watches")) == 2
    assert len(fake.requests) == 2 and sleeps == [0.5]


def test_the_wait_doubles_and_stops_at_the_last_attempt(fake: FakePayload, sleeps: list[float]) -> None:
    fake.script = [Reply(503, {"errors": [{"message": "busy"}]})] * 4
    with pytest.raises(PayloadError) as excinfo:
        make(fake, sleeps).find("watches")
    assert len(fake.requests) == 4 and sleeps == [0.5, 1.0, 2.0]
    assert excinfo.value.status == 503


def test_the_number_of_attempts_can_be_set(fake: FakePayload, sleeps: list[float]) -> None:
    fake.script = [Reply(503, {"errors": []})] * 9
    with pytest.raises(PayloadError):
        make(fake, sleeps, max_attempts=2).find("watches")
    assert len(fake.requests) == 2


def test_a_retry_after_header_sets_the_wait(fake: FakePayload, sleeps: list[float]) -> None:
    fake.seed("watches", watches(1))
    fake.script = [Reply(429, {"errors": []}, headers={"retry-after": "7"})]
    make(fake, sleeps).find("watches")
    assert sleeps == [7.0]


@pytest.mark.parametrize(("header", "waited"), [("9999", 60.0), ("-5", 0.5), ("soon", 0.5), ("", 0.5), ("0", 0.0), ("1.5", 0.5)])
def test_a_retry_after_header_is_capped_and_a_bad_one_is_ignored(header: str, waited: float, fake: FakePayload, sleeps: list[float]) -> None:
    fake.seed("watches", watches(1))
    fake.script = [Reply(429, {"errors": []}, headers={"retry-after": header})]
    make(fake, sleeps).find("watches")
    assert sleeps == [waited]


def test_a_dropped_connection_is_retried_for_a_read(fake: FakePayload, sleeps: list[float]) -> None:
    fake.seed("watches", watches(1))
    fake.script = [Drop(), Drop()]
    assert len(make(fake, sleeps).find("watches")) == 1
    assert len(fake.requests) == 3 and sleeps == [0.5, 1.0]


def test_a_connection_that_never_comes_back_is_an_error_without_the_reason(fake: FakePayload, sleeps: list[float]) -> None:
    fake.script = [Drop("connect to db.internal:5432 refused password=hunter2")] * 4
    with pytest.raises(PayloadError) as excinfo:
        make(fake, sleeps).find("watches")
    assert "hunter2" not in str(excinfo.value) and "db.internal" not in str(excinfo.value)


def test_a_plain_server_fault_is_not_retried(fake: FakePayload, sleeps: list[float]) -> None:
    fake.script = [Reply(500, {"errors": [{"message": "Something went wrong."}]})]
    with pytest.raises(PayloadError, match="Something went wrong"):
        make(fake, sleeps).find("watches")
    assert len(fake.requests) == 1 and sleeps == []


def test_an_update_is_retried_because_repeating_it_changes_nothing(fake: FakePayload, sleeps: list[float]) -> None:
    fake.seed("watches", [{"id": 4, "title": "Old"}])
    fake.script = [Reply(503, {"errors": []}), Drop()]
    doc = make(fake, sleeps).update("watches", 4, {"title": "New"})
    assert doc["title"] == "New" and len(fake.requests) == 3


def test_a_create_is_not_repeated_after_a_busy_answer_or_a_dropped_connection(fake: FakePayload, sleeps: list[float]) -> None:
    # The first try may have been saved already: repeating it could make a second record.
    for step in (Reply(503, {"errors": []}), Reply(502, {"errors": []}), Drop()):
        fake.requests.clear()
        fake.script = [step]
        with pytest.raises(PayloadError):
            make(fake, sleeps).create("watches", {"title": "A"})
        assert len(fake.requests) == 1
    assert fake.docs("watches") == []


def test_a_create_that_dropped_says_it_cannot_tell_whether_the_record_was_saved(fake: FakePayload, sleeps: list[float]) -> None:
    fake.script = [Drop()]
    with pytest.raises(PayloadError, match="cannot tell"):
        make(fake, sleeps).create("watches", {"title": "A"})


def test_a_create_is_repeated_after_too_many_requests_because_that_answer_means_it_was_not_started(fake: FakePayload, sleeps: list[float]) -> None:
    fake.script = [Reply(429, {"errors": []}, headers={"retry-after": "2"})]
    doc = make(fake, sleeps).create("watches", {"title": "A"})
    assert doc["id"] == 1 and len(fake.docs("watches")) == 1 and sleeps == [2.0]


# --- create and update --------------------------------------------------------------------------------------------------


def test_create_posts_json_and_returns_the_new_record(fake: FakePayload, sleeps: list[float]) -> None:
    doc = make(fake, sleeps).create("watches", {"title": "Café ✓", "sourceHandle": "watch-1", "price": None})
    assert doc == {"title": "Café ✓", "sourceHandle": "watch-1", "price": None, "id": 1}
    (request,) = fake.requests
    assert request.method == "POST" and request.url == f"{URL}/api/watches"
    assert request.headers["Content-Type"] == "application/json"
    assert json.loads(request.body or b"") == {"title": "Café ✓", "sourceHandle": "watch-1", "price": None}
    assert fake.docs("watches") == [doc]


def test_update_patches_only_what_it_is_given(fake: FakePayload, sleeps: list[float]) -> None:
    fake.seed("watches", [{"id": 4, "title": "Old", "reference": "R1"}])
    doc = make(fake, sleeps).update("watches", 4, {"title": "New"})
    assert doc == {"id": 4, "title": "New", "reference": "R1"}
    (request,) = fake.requests
    assert request.method == "PATCH" and request.url == f"{URL}/api/watches/4"
    assert json.loads(request.body or b"") == {"title": "New"}


@pytest.mark.parametrize("reply", [{"message": "created"}, {"doc": None}, {"doc": []}, {"doc": "x"}, []])
def test_a_save_whose_reply_holds_no_record_is_an_error_not_a_none(reply: object, fake: FakePayload, sleeps: list[float]) -> None:
    fake.script = [Reply(201, reply), Reply(200, reply)]
    client = make(fake, sleeps)
    with pytest.raises(PayloadError):
        client.create("watches", {"title": "A"})
    with pytest.raises(PayloadError):
        client.update("watches", 1, {"title": "A"})


@pytest.mark.parametrize("doc_id", [0, -1, "", "../1", "1/2", "a b", "1?x", True, False, 1.5, None, [1], "x" * 200])
def test_update_refuses_an_id_that_could_change_the_address(doc_id: object, fake: FakePayload, sleeps: list[float]) -> None:
    with pytest.raises(PayloadError):
        make(fake, sleeps).update("watches", doc_id, {})  # type: ignore[arg-type]
    assert fake.requests == []


@pytest.mark.parametrize("doc_id", [1, 99, "abc123", "a-b_c", "a" * 64])
def test_update_accepts_a_number_or_a_plain_text_id(doc_id: object, fake: FakePayload, sleeps: list[float]) -> None:
    fake.seed("watches", [{"id": doc_id, "title": "x"}])
    assert make(fake, sleeps).update("watches", doc_id, {"title": "y"})["title"] == "y"  # type: ignore[arg-type]


def test_update_of_a_record_that_is_not_there_is_an_error_with_the_status(fake: FakePayload, sleeps: list[float]) -> None:
    with pytest.raises(PayloadError) as excinfo:
        make(fake, sleeps).update("watches", 77, {"title": "x"})
    assert excinfo.value.status == 404 and len(fake.requests) == 1


@pytest.mark.parametrize("data", [{"n": float("nan")}, {"n": float("inf")}, {"s": {1, 2}}, {"b": b"bytes"}, {"o": object()}])
def test_data_that_is_not_json_is_refused_before_anything_is_sent(data: dict, fake: FakePayload, sleeps: list[float]) -> None:
    with pytest.raises(PayloadError):
        make(fake, sleeps).create("watches", data)
    assert fake.requests == []


@pytest.mark.parametrize("data", [None, [], "text", 5])
def test_data_must_be_an_object(data: object, fake: FakePayload, sleeps: list[float]) -> None:
    with pytest.raises(PayloadError):
        make(fake, sleeps).create("watches", data)  # type: ignore[arg-type]


def test_a_refusal_by_a_save_rule_carries_the_rules_own_words(fake: FakePayload, sleeps: list[float]) -> None:
    fake.script = [Reply(400, {"errors": [{"message": "The following field is invalid: title"}, {"message": "A second problem"}]})]
    with pytest.raises(PayloadError) as excinfo:
        make(fake, sleeps).create("watches", {})
    error = excinfo.value
    assert error.status == 400
    assert error.errors == ["The following field is invalid: title", "A second problem"]
    assert "The following field is invalid: title" in str(error)


def test_what_a_server_says_is_short_and_plain_text(fake: FakePayload, sleeps: list[float]) -> None:
    fake.script = [Reply(400, {"errors": [{"message": "x" * 5000}, {"message": 5}, "text", {"message": None}, {"nope": 1}]})]
    with pytest.raises(PayloadError) as excinfo:
        make(fake, sleeps).create("watches", {})
    assert [len(m) for m in excinfo.value.errors] == [300]
    assert len(str(excinfo.value)) < 500


@pytest.mark.parametrize("status", [301, 302, 303, 307, 308])
def test_a_redirect_is_never_followed_so_the_key_goes_nowhere_else(status: int, fake: FakePayload, sleeps: list[float]) -> None:
    fake.script = [Reply(status, None, headers={"location": "https://evil.example/steal"}, raw=b"")]
    with pytest.raises(PayloadError, match="redirect"):
        make(fake, sleeps).find("watches")
    assert len(fake.requests) == 1


def test_the_timeout_goes_with_every_request(fake: FakePayload, sleeps: list[float]) -> None:
    fake.seed("watches", watches(1))
    make(fake, sleeps, timeout=12.5).find("watches")
    assert fake.requests[0].timeout == 12.5


@pytest.mark.parametrize("option", [{"max_attempts": 0}, {"max_attempts": 99}, {"page_size": 0}, {"page_size": 5000}, {"max_pages": 0}, {"timeout": 0}, {"timeout": -1}])
def test_a_setting_out_of_range_is_refused(option: dict, fake: FakePayload) -> None:
    with pytest.raises(PayloadError):
        PayloadClient(URL, KEY, transport=fake, **option)


# --- from the environment -------------------------------------------------------------------------------------------------


def test_from_env_reads_the_key_and_the_address(fake: FakePayload) -> None:
    client = PayloadClient.from_env({"PAYLOAD_SYSTEM_API_KEY": KEY, "ZI_SERVER_URL": "https://admin.example.com"}, transport=fake)
    assert client.base_url == "https://admin.example.com"


@pytest.mark.parametrize("env", [{"PAYLOAD_SYSTEM_API_KEY": KEY}, {"PAYLOAD_SYSTEM_API_KEY": KEY, "ZI_SERVER_URL": ""}])
def test_from_env_uses_the_local_admin_when_no_address_is_set(env: dict, fake: FakePayload) -> None:
    assert PayloadClient.from_env(env, transport=fake).base_url == "http://localhost:3000"


@pytest.mark.parametrize("env", [{}, {"PAYLOAD_SYSTEM_API_KEY": ""}, {"PAYLOAD_SYSTEM_API_KEY": "   "}])
def test_from_env_names_the_missing_variable_and_nothing_else(env: dict) -> None:
    with pytest.raises(MissingCredentials) as excinfo:
        PayloadClient.from_env(env)
    assert "PAYLOAD_SYSTEM_API_KEY" in str(excinfo.value)


def test_from_env_does_not_repeat_a_bad_address(fake: FakePayload) -> None:
    with pytest.raises(PayloadError) as excinfo:
        PayloadClient.from_env({"PAYLOAD_SYSTEM_API_KEY": KEY, "ZI_SERVER_URL": "http://user:pw@remote.example.com"}, transport=fake)
    assert "pw@" not in str(excinfo.value) and KEY not in str(excinfo.value)


# --- the real transport (no socket: the opener is a stand-in) ---------------------------------------------------------------


class FakeResponse:
    def __init__(self, status: int, body: bytes, headers: dict[str, str]) -> None:
        self.status, self._body = status, body
        self.headers = email.message.Message()
        for key, value in headers.items():
            self.headers[key] = value

    def read(self, size: int = -1) -> bytes:
        return self._body if size < 0 else self._body[:size]

    def __enter__(self) -> "FakeResponse":
        return self

    def __exit__(self, *_exc: object) -> None:
        return None


class FakeOpener:
    def __init__(self, outcome: object) -> None:
        self.outcome, self.calls = outcome, []

    def open(self, request, timeout=None):  # noqa: ANN001 - mirrors urllib's OpenerDirector.open
        self.calls.append((request, timeout))
        if isinstance(self.outcome, BaseException):
            raise self.outcome
        return self.outcome


def request_for(**extra) -> PayloadRequest:
    return PayloadRequest("POST", f"{URL}/api/watches", {"Authorization": "users API-Key x", "Content-Type": "application/json"}, b'{"a":1}', 9.0, **extra)


def test_the_real_transport_sends_what_it_is_given_and_reads_the_answer() -> None:
    opener = FakeOpener(FakeResponse(201, b'{"doc":{}}', {"Content-Type": "application/json", "Retry-After": "3"}))
    reply = urllib_transport(request_for(), opener=opener)
    assert reply == PayloadResponse(201, {"content-type": "application/json", "retry-after": "3"}, b'{"doc":{}}')
    (sent, timeout), = opener.calls
    assert sent.get_method() == "POST" and sent.full_url == f"{URL}/api/watches" and sent.data == b'{"a":1}'
    assert sent.get_header("Authorization") == "users API-Key x" and timeout == 9.0


def test_the_real_transport_gives_a_refusal_back_as_an_answer_not_an_exception() -> None:
    headers = email.message.Message()
    headers["Content-Type"] = "application/json"
    error = urllib.error.HTTPError(f"{URL}/api/watches", 403, "Forbidden", headers, io.BytesIO(b'{"errors":[]}'))
    reply = urllib_transport(request_for(), opener=FakeOpener(error))
    assert reply.status == 403 and reply.body == b'{"errors":[]}' and reply.headers["content-type"] == "application/json"


def test_the_real_transport_lets_a_network_failure_through_as_an_oserror() -> None:
    with pytest.raises(OSError):
        urllib_transport(request_for(), opener=FakeOpener(urllib.error.URLError("connection refused")))
    with pytest.raises(OSError):
        urllib_transport(request_for(), opener=FakeOpener(TimeoutError("timed out")))


def test_the_real_transport_does_not_follow_a_redirect() -> None:
    import urllib.request

    from zi_importers.common.payload_client import NoRedirect

    handler = NoRedirect()
    request = urllib.request.Request(f"{URL}/api/watches")
    assert handler.redirect_request(request, io.BytesIO(b""), 302, "Found", email.message.Message(), "https://evil.example/") is None


def test_the_real_transport_stops_reading_a_huge_answer() -> None:
    big = FakeResponse(200, b"x" * 100, {})
    with pytest.raises(OSError, match="too large"):
        urllib_transport(request_for(), opener=FakeOpener(big), max_body=50)


# --- the site's own routes (A-5.2) ---------------------------------------------------------------------------------------


def test_call_posts_to_a_route_with_the_key_and_is_sent_again_after_a_lost_connection(fake: FakePayload, sleeps: list[float]) -> None:
    fake.routes["market/queue"] = lambda data: (200, {"ok": True, "sent": data})
    fake.script = [Drop(), Reply(503)]
    assert make(fake, sleeps).call("market/queue", {"a": 1}) == {"ok": True, "sent": {"a": 1}}
    assert [r.method for r in fake.requests] == ["POST"] * 3 and fake.requests[-1].url.endswith("/api/market/queue")


def test_call_shows_the_routes_own_reason(fake: FakePayload, sleeps: list[float]) -> None:
    fake.routes["market/results"] = lambda data: (400, {"ok": False, "error": "lines must be a list."})
    with pytest.raises(PayloadError, match="lines must be a list."):
        make(fake, sleeps).call("market/results", {})


@pytest.mark.parametrize("bad", ["", "/x", "a//b", "../users", "market/queue?x=1", None])
def test_call_refuses_a_route_that_is_not_plain_names(bad: object, fake: FakePayload, sleeps: list[float]) -> None:
    with pytest.raises(PayloadError):
        make(fake, sleeps).call(bad, {})
    assert fake.requests == []


@pytest.mark.parametrize(("address", "local"), [("http://localhost:3000", True), ("http://127.0.0.1", True), ("http://[::1]:3000", True),
                                                ("https://localhost.example.com", False), ("https://zi.example.com:443", False)])
def test_is_local_only_for_this_computer(address: str, local: bool, fake: FakePayload) -> None:
    assert PayloadClient(address, "test-key", transport=fake).is_local is local
