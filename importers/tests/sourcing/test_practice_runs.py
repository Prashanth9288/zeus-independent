"""A-5.9: what the first cold try of the importer guide found. Saved pages are for trials, and two messages misled."""

from __future__ import annotations

from pathlib import Path

import pytest
from fake_payload import FakePayload

from zi_importers import config, runner
from zi_importers.common.payload_client import MissingCredentials, PayloadClient

SITE = Path(__file__).resolve().parent / "samples" / "site"
SAMPLE = Path(__file__).resolve().parents[2] / "configs" / "sample-atelier.toml"
BASE = "https://www.sample-atelier.example.com"
NOW = "2026-12-24T10:00:00.000Z"


def server(*, source=True):
    fake = FakePayload()
    fake.seed("brands", [{"id": 7, "handle": "sample-atelier", "sourceHandle": "sample-atelier"}])
    if source:
        fake.seed("sources", [{"id": 3, "name": "Sample Atelier site", "url": BASE, "dailyLimit": 100}])
    return fake


def client(fake, address):
    return PayloadClient(address, "test-key", transport=fake, sleep=lambda _: None)


def try_out(fake, tmp_path, address):
    return runner.run(config.load_config(SAMPLE), client=client(fake, address), saved=SITE,
                      runs_dir=tmp_path / "runs", now=lambda: NOW)


@pytest.mark.parametrize("address", ["https://admin.example.com", "https://zeus-independent.example.net"])
def test_saved_pages_are_never_written_to_an_admin_on_another_computer(tmp_path, address):
    fake = server()
    outcome = try_out(fake, tmp_path, address)
    assert (outcome.status, outcome.exit_code) == ("refused", 1)
    assert "saved pages" in outcome.message and "this computer" in outcome.message
    assert fake.docs("import-runs") == [] and outcome.requested == []


@pytest.mark.parametrize("address", ["http://localhost:3000", "http://127.0.0.1:3017", "http://[::1]:3000"])
def test_saved_pages_still_run_against_an_admin_on_this_computer(tmp_path, address):
    assert try_out(server(), tmp_path, address).status == "pending_approval"


def test_a_refused_run_has_no_number_to_print(tmp_path, capsys):
    code = runner.main(["--config", str(SAMPLE), "--saved", str(SITE), "--runs", str(tmp_path / "runs")],
                       client=client(server(source=False), "http://localhost:3000"))
    printed = capsys.readouterr().out
    assert code == 1
    assert printed.startswith("run refused\n") and "None" not in printed


def test_the_missing_key_message_says_how_the_file_is_read():
    with pytest.raises(MissingCredentials) as stopped:
        PayloadClient.from_env({})
    assert "--env-file ../.env" in str(stopped.value)


# --- what the guide tells a reader to type -------------------------------------------------------------------------

DOCS = Path(__file__).resolve().parents[2] / "docs"
GUIDE = (DOCS / "add-a-brand.md").read_text(encoding="utf-8")


def test_every_command_that_needs_the_key_says_where_it_is_read_from():
    pages = "".join(page.read_text(encoding="utf-8") for page in sorted(DOCS.glob("*.md")))
    commands = [line for line in pages.splitlines()
                if line.startswith("uv run") and ("zi_importers.runner" in line or "zi_importers.monthly" in line)]
    assert commands
    assert [line for line in commands if "--env-file ../.env" not in line] == []


def test_the_guide_says_what_the_sample_run_needs_in_the_admin():
    assert "`sample-atelier`" in GUIDE and "`Sample Atelier site`" in GUIDE
    assert BASE in GUIDE.split("## 3.")[1].split("## 4.")[0]


def test_the_guide_names_every_field_a_settings_file_may_fill():
    assert [name for name in sorted(config._FIELDS) if f"`{name}`" not in GUIDE] == []
