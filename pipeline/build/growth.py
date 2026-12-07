"""Population growth from SCB's yearly population (31 December), one consistent series per region.

Helper module (no build()): used by cities.py and states.py.

growth = population(end) / population(BASELINE_YEAR) - 1, over growth_years = [BASELINE_YEAR, end], where `end`
is the newest year SCB has published. Regions are today's kommuner and län (SCB back-casts its series to the
current borders), and a metro's series is the sum of its kommuner, so every area is compared like for like.
"""

from __future__ import annotations

MAX_GROWTH = 0.25
BASELINE_YEAR = 2020


def rate(latest: float | None, earlier: float | None) -> float | None:
    if not latest or not earlier:
        return None
    g = latest / earlier - 1
    return round(g, 4) if abs(g) <= MAX_GROWTH else None


class Growth:
    def __init__(self, end_year: int):
        self.years = [BASELINE_YEAR, end_year]

    def of(self, series: dict | None) -> float | None:
        if not series:
            return None
        return rate(series.get(str(self.years[1])), series.get(str(self.years[0])))
