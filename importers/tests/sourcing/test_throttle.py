"""A-1.2: requests to one site are spaced out and capped per day, proved with a fake clock."""

import json
from datetime import UTC, datetime

import pytest

from zi_importers.common.throttle import DailyLimitReached, Throttle

SITE = "www.brand-one.com"
OTHER = "other-brand.com"


def test_requests_to_one_site_are_spaced_out(clock):
    throttle = Throttle(clock=clock, spacing_seconds=10, daily_limit=100)
    throttle.wait(SITE)
    assert clock.sleeps == []
    clock.advance(3)
    throttle.wait(SITE)
    assert clock.sleeps == [7]
    throttle.wait(OTHER)
    assert clock.sleeps == [7], "another site has its own spacing"


def test_a_longer_crawl_delay_from_robots_wins(clock):
    throttle = Throttle(clock=clock, spacing_seconds=10, daily_limit=100)
    throttle.wait(SITE, min_spacing=30)
    throttle.wait(SITE, min_spacing=30)
    assert clock.sleeps == [30]


def test_the_daily_limit_per_site_stops_further_requests(clock):
    throttle = Throttle(clock=clock, spacing_seconds=0, daily_limit=3)
    for _ in range(3):
        throttle.wait(SITE)
    with pytest.raises(DailyLimitReached):
        throttle.wait(SITE)
    throttle.wait(OTHER)
    assert throttle.used_today(SITE) == 3
    assert throttle.used_today(OTHER) == 1


def test_the_daily_limit_resets_on_the_next_utc_day(clock):
    clock.set(datetime(2026, 12, 14, 23, 59, 50, tzinfo=UTC))
    throttle = Throttle(clock=clock, spacing_seconds=0, daily_limit=1)
    throttle.wait(SITE)
    with pytest.raises(DailyLimitReached):
        throttle.wait(SITE)
    clock.advance(20)
    throttle.wait(SITE)
    assert throttle.used_today(SITE) == 1


def test_counts_and_spacing_survive_a_restart(clock, tmp_path):
    state = tmp_path / "throttle.json"
    Throttle(clock=clock, spacing_seconds=10, daily_limit=2, state_path=state).wait(SITE)
    clock.advance(1)
    second_run = Throttle(clock=clock, spacing_seconds=10, daily_limit=2, state_path=state)
    second_run.wait(SITE)
    assert clock.sleeps == [9]
    with pytest.raises(DailyLimitReached):
        second_run.wait(SITE)


def test_settings_must_be_sensible(clock):
    for spacing, limit in ((-1, 10), (10, 0), (10, -5)):
        with pytest.raises(ValueError):
            Throttle(clock=clock, spacing_seconds=spacing, daily_limit=limit)


def test_the_state_file_says_what_each_site_was_allowed(clock, tmp_path):
    state = tmp_path / "throttle.json"
    Throttle(clock=clock, daily_limit=60, state_path=state).wait("a.example.com")
    Throttle(clock=clock, daily_limit=200, state_path=state).wait("b.example.com")
    assert json.loads(state.read_text(encoding="utf-8"))["limits"] == {"a.example.com": 60, "b.example.com": 200}
