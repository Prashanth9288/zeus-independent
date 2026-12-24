"""A-1.6 (the part that is fully specified): the hold text and the exceptions.csv writer.

page_claims, quotes_a_price and claim_rows are NOT here and not tested: the guide only names them, their input is the
saved Shopify samples of Plan v2 Task 12, and nothing on this machine says what a page, a claim or a price quote looks
like. See team/evidence/A/ for what is waiting on the owner.
"""

from __future__ import annotations

import csv
from pathlib import Path

import pytest

from zi_importers.migrate import claims

REPO = Path(__file__).resolve().parents[2]
ROW = {
    "kind": "badge",
    "brand": "Sample Brand",
    "handle": "sample-brand",
    "field": "description",
    "value": "Best seller",
    "reason": "a badge is a claim",
    "wording": "Our best seller",
    "watch_count": 3,
}


# --- the hold text (contract C5) ---------------------------------------------------------------------------------


def test_the_hold_text_is_exactly_the_words_of_the_guide():
    assert claims.HOLD_TEXT == "description quotes a price not yet checked"


def test_the_typescript_rule_tests_use_the_same_words():
    # TypeScript has no constant yet (B-1.3 writes it); its tests hold the words, so a change on one side is noticed.
    assert claims.HOLD_TEXT in (REPO / "tests" / "unit" / "rules" / "content.test.ts").read_text(encoding="utf-8")


def test_the_words_of_contract_c5_match_when_the_contract_exists():
    contract = REPO / "team" / "contracts" / "data-model.md"
    if not contract.exists():
        pytest.skip("team/contracts/data-model.md is written by B-1.3 and is not in this checkout yet")
    assert claims.HOLD_TEXT in contract.read_text(encoding="utf-8")


# --- the columns (contract C2) -----------------------------------------------------------------------------------


def test_the_columns_are_exactly_those_of_contract_c2_in_that_order():
    assert claims.EXCEPTION_COLUMNS == ("kind", "brand", "handle", "field", "value", "reason", "wording", "watch_count")


def test_the_contract_file_names_the_same_columns_when_it_exists():
    contract = REPO / "team" / "contracts" / "shopify-copy.md"
    if not contract.exists():
        pytest.skip("team/contracts/shopify-copy.md is not written yet")
    assert ", ".join(claims.EXCEPTION_COLUMNS) in contract.read_text(encoding="utf-8")


# --- write_exceptions --------------------------------------------------------------------------------------------


def read_back(path: Path) -> list[list[str]]:
    with path.open(encoding="utf-8", newline="") as handle:
        return list(csv.reader(handle))


def test_it_writes_the_header_first_and_one_line_per_row(tmp_path):
    target = tmp_path / "exceptions.csv"
    claims.write_exceptions(target, [ROW, {**ROW, "kind": "percentage", "watch_count": 0}])
    lines = read_back(target)
    assert lines[0] == list(claims.EXCEPTION_COLUMNS)
    assert lines[1] == ["badge", "Sample Brand", "sample-brand", "description", "Best seller", "a badge is a claim", "Our best seller", "3"]
    assert lines[2][0] == "percentage" and lines[2][-1] == "0"
    assert len(lines) == 3


def test_no_rows_still_writes_the_header(tmp_path):
    target = tmp_path / "exceptions.csv"
    claims.write_exceptions(target, [])
    assert read_back(target) == [list(claims.EXCEPTION_COLUMNS)]


def test_rows_are_written_in_the_order_given(tmp_path):
    target = tmp_path / "exceptions.csv"
    claims.write_exceptions(target, [{**ROW, "handle": "b"}, {**ROW, "handle": "a"}])
    assert [line[2] for line in read_back(target)[1:]] == ["b", "a"]


def test_a_missing_value_is_an_empty_cell(tmp_path):
    target = tmp_path / "exceptions.csv"
    claims.write_exceptions(target, [{**ROW, "brand": None, "wording": None, "watch_count": None}])
    line = read_back(target)[1]
    assert (line[1], line[6], line[7]) == ("", "", "")


def test_commas_quotes_and_line_breaks_in_a_cell_survive_the_round_trip(tmp_path):
    target = tmp_path / "exceptions.csv"
    awkward = 'He said, "20% off"\nand left'
    claims.write_exceptions(target, [{**ROW, "wording": awkward}])
    assert read_back(target)[1][6] == awkward


def test_text_that_is_not_ascii_is_kept_as_utf8_without_a_byte_order_mark(tmp_path):
    target = tmp_path / "exceptions.csv"
    word = "caf" + chr(0xE9) + " " + chr(0x4E2D)
    claims.write_exceptions(target, [{**ROW, "brand": word}])
    raw = target.read_bytes()
    assert not raw.startswith(b"\xef\xbb\xbf")
    assert word.encode("utf-8") in raw
    assert read_back(target)[1][1] == word


def test_a_cell_that_starts_like_a_spreadsheet_formula_is_written_unchanged(tmp_path):
    # The file is data for Person B's reader, so a value is never rewritten. A person opening it in a spreadsheet should
    # use the import dialog (text columns); this is recorded as a risk in the evidence file.
    target = tmp_path / "exceptions.csv"
    claims.write_exceptions(target, [{**ROW, "wording": "=1+1"}])
    assert read_back(target)[1][6] == "=1+1"


@pytest.mark.parametrize("missing", claims.EXCEPTION_COLUMNS)
def test_a_row_without_one_of_the_columns_is_refused(tmp_path, missing):
    row = {key: value for key, value in ROW.items() if key != missing}
    with pytest.raises(ValueError, match=missing):
        claims.write_exceptions(tmp_path / "exceptions.csv", [row])
    assert not (tmp_path / "exceptions.csv").exists()


def test_a_row_with_a_column_the_contract_does_not_have_is_refused(tmp_path):
    with pytest.raises(ValueError, match="status"):
        claims.write_exceptions(tmp_path / "exceptions.csv", [{**ROW, "status": "active"}])
    assert not (tmp_path / "exceptions.csv").exists()


@pytest.mark.parametrize("bad", [["a"], {"a": 1}, b"x", 7, 2.5, True, object()])
def test_a_text_cell_that_is_not_text_is_refused_and_never_turned_into_text_quietly(tmp_path, bad):
    with pytest.raises(ValueError, match="wording"):
        claims.write_exceptions(tmp_path / "exceptions.csv", [{**ROW, "wording": bad}])


@pytest.mark.parametrize("bad", ["3", -1, 2.5, True, [], {}])
def test_the_watch_count_must_be_a_whole_number_not_below_zero(tmp_path, bad):
    with pytest.raises(ValueError, match="watch_count"):
        claims.write_exceptions(tmp_path / "exceptions.csv", [{**ROW, "watch_count": bad}])


def test_a_failed_write_leaves_no_half_finished_file_and_keeps_an_earlier_one(tmp_path):
    target = tmp_path / "exceptions.csv"
    claims.write_exceptions(target, [ROW])
    before = target.read_bytes()
    with pytest.raises(ValueError):
        claims.write_exceptions(target, [ROW, {**ROW, "kind": ["not text"]}])
    assert target.read_bytes() == before
    assert sorted(p.name for p in tmp_path.iterdir()) == ["exceptions.csv"]


def test_the_file_ends_with_one_line_break_and_uses_plain_line_breaks(tmp_path):
    target = tmp_path / "exceptions.csv"
    claims.write_exceptions(target, [ROW])
    raw = target.read_bytes()
    assert raw.endswith(b"\n") and not raw.endswith(b"\n\n")
    assert b"\r" not in raw


def test_an_existing_file_is_replaced_whole(tmp_path):
    target = tmp_path / "exceptions.csv"
    claims.write_exceptions(target, [ROW, ROW, ROW])
    claims.write_exceptions(target, [ROW])
    assert len(read_back(target)) == 2


def test_it_accepts_a_path_given_as_text(tmp_path):
    target = tmp_path / "exceptions.csv"
    claims.write_exceptions(str(target), [ROW])
    assert target.exists()


def test_output_goes_where_asked_and_nowhere_else(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    out = tmp_path / "out"
    out.mkdir()
    claims.write_exceptions(out / "exceptions.csv", [ROW])
    assert [p.name for p in tmp_path.iterdir()] == ["out"]
    assert [p.name for p in out.iterdir()] == ["exceptions.csv"]
