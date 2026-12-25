"""Spacing between requests and a daily limit, per site (PRD PIPE-2, rule R11).

``Throttle.wait(host)`` is called before every request. It sleeps until the site's spacing has passed since the last
request to it (the larger of the configured spacing and the site's robots.txt crawl delay), and raises
``DailyLimitReached`` once the site has had its daily number of requests. Days are UTC days. With ``state_path`` the
counts and the time of the last request survive from one run to the next, so two runs on one day share the limit. The limit
each site was given is written too, for the quota alert (A-5.7).
The clock is injected, so the tests prove all of this without waiting.
"""

from __future__ import annotations

import json
import os
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Protocol

__all__ = ["Clock", "DailyLimitReached", "SystemClock", "Throttle"]


class Clock(Protocol):
    def now(self) -> float: ...

    def sleep(self, seconds: float) -> None: ...


class SystemClock:
    def now(self) -> float:
        return time.time()

    def sleep(self, seconds: float) -> None:
        time.sleep(seconds)


class DailyLimitReached(Exception):
    """The site has had today's number of requests. Nothing was sent."""

    def __init__(self, host: str, limit: int):
        super().__init__(f"the daily limit of {limit} requests to {host} is used up")
        self.host = host
        self.limit = limit


class Throttle:
    def __init__(
        self,
        *,
        clock: Clock | None = None,
        spacing_seconds: float = 10.0,
        daily_limit: int = 500,
        state_path: str | os.PathLike[str] | None = None,
    ):
        if spacing_seconds < 0:
            raise ValueError("spacing_seconds may not be negative")
        if daily_limit < 1:
            raise ValueError("daily_limit must be at least 1")
        self.clock: Clock = clock or SystemClock()
        self.spacing_seconds = float(spacing_seconds)
        self.daily_limit = int(daily_limit)
        self._state_path = Path(state_path) if state_path is not None else None
        self._day = ""
        self._counts: dict[str, int] = {}
        self._last: dict[str, float] = {}
        self._limits: dict[str, int] = {}
        self._load()

    def wait(self, host: str, *, min_spacing: float = 0.0) -> None:
        """Sleep until a request to ``host`` is allowed and count it; raise ``DailyLimitReached`` if none is left."""
        self._roll_day()
        if self._counts.get(host, 0) >= self.daily_limit:
            raise DailyLimitReached(host, self.daily_limit)
        spacing = max(self.spacing_seconds, float(min_spacing or 0.0))
        last = self._last.get(host)
        if last is not None:
            delay = last + spacing - self.clock.now()
            if delay > 0:
                self.clock.sleep(delay)
            self._roll_day()
        self._counts[host] = self._counts.get(host, 0) + 1
        self._last[host] = self.clock.now()
        self._limits[host] = self.daily_limit
        self._save()

    def used_today(self, host: str) -> int:
        self._roll_day()
        return self._counts.get(host, 0)

    def _today(self) -> str:
        return datetime.fromtimestamp(self.clock.now(), UTC).date().isoformat()

    def _roll_day(self) -> None:
        today = self._today()
        if today != self._day:
            self._day, self._counts = today, {}

    def _load(self) -> None:
        self._day = self._today()
        if self._state_path is None or not self._state_path.exists():
            return
        state = json.loads(self._state_path.read_text(encoding="utf-8"))
        self._last = {str(host): float(at) for host, at in state.get("last", {}).items()}
        self._limits = {str(host): int(limit) for host, limit in state.get("limits", {}).items()}
        if state.get("day") == self._day:
            self._counts = {str(host): int(count) for host, count in state.get("counts", {}).items()}

    def _save(self) -> None:
        if self._state_path is None:
            return
        self._state_path.parent.mkdir(parents=True, exist_ok=True)
        temporary = self._state_path.with_name(self._state_path.name + ".tmp")
        state = {"day": self._day, "counts": self._counts, "last": self._last, "limits": self._limits}
        temporary.write_text(json.dumps(state), encoding="utf-8")
        os.replace(temporary, self._state_path)
