"""Shared set-up for the fetcher and importer tests: no test may touch the network, and time is a fake clock."""

from __future__ import annotations

import socket
from datetime import UTC, datetime
from pathlib import Path

import pytest

SAMPLES = Path(__file__).parent / "samples"


@pytest.fixture(autouse=True)
def no_network(monkeypatch):
    """Fail any test that tries to resolve a name or open a connection."""

    def refuse(*args, **kwargs):
        raise AssertionError("a test tried to use the network")

    monkeypatch.setattr(socket, "create_connection", refuse)
    monkeypatch.setattr(socket, "getaddrinfo", refuse)
    monkeypatch.setattr(socket.socket, "connect", refuse)


class FakeClock:
    """A clock the tests move by hand. ``sleep`` records how long the code asked to wait and moves time forward."""

    def __init__(self, start: datetime):
        self.t = start.timestamp()
        self.sleeps: list[float] = []

    def now(self) -> float:
        return self.t

    def sleep(self, seconds: float) -> None:
        self.sleeps.append(round(seconds, 6))
        self.t += seconds

    def advance(self, seconds: float) -> None:
        self.t += seconds

    def set(self, moment: datetime) -> None:
        self.t = moment.timestamp()


@pytest.fixture
def clock() -> FakeClock:
    return FakeClock(datetime(2026, 12, 14, 9, 0, 0, tzinfo=UTC))


@pytest.fixture
def samples() -> Path:
    return SAMPLES
