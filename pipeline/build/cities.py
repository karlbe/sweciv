"""Cities: Sweden's three metropolitan areas plus every other kommun, placed at their main town.

A city is either one of SCB's storstadsområden (Stockholm = Stockholms län, Storgöteborg, Stormalmö: groups of
kommuner, `metro: true`) or a single kommun, named after its largest town (GeoNames). Every figure is SCB's for
the kommun, or the sum of its kommuner for a metro. Each city keeps its town's true position (x, y) and gets one
land cell for its banner (nudged up to 2 rings away when a bigger city already holds it). Contract field names stay
as in docs/DATA_CONTRACTS.md: `counties` are kommun codes, `states` län letters.
"""

from __future__ import annotations

import math

from ..core.geo import MapProjection
from ..core.hexgrid import HexGrid
from ..core.store import load_interim, load_interim_payload, write_web
from .growth import Growth
from .yields import GDP_INDUSTRIES, INDUSTRY_LINES, INDUSTRY_SV, YIELDS, combine, economy

REQUIRES = ["_world", "scb", "geonames", "se_boundaries"]
PRODUCES = ["cities.json", "nation.json"]

# SCB's storstadsområden (metropolitan areas), as defined since 2005.
METROS = {
    "M01": ("Stockholm", "Storstockholm (Stockholms län)", None),  # None = every kommun of län 01
    "M14": ("Göteborg", "Storgöteborg", ["1384", "1401", "1402", "1407", "1415", "1419", "1440", "1441", "1462",
                                         "1480", "1481", "1482", "1489"]),
    "M12": ("Malmö", "Stormalmö", ["1230", "1231", "1233", "1261", "1262", "1263", "1264", "1267", "1280", "1281",
                                   "1285", "1287"]),
}
METRO_SEAT = {"M01": "0180", "M14": "1480", "M12": "1280"}
# False: every kommun is its own place, metro kommuner included (Solna, Sundbyberg, Härryda each get a banner).
# True: each metro above is merged into one place at its seat kommun.
MERGE_METROS = False
CAPITAL = "M01" if MERGE_METROS else "0180"
METRO_MIN_POP = 50000  # a single kommun this big counts as `metro` (bigger banner tier), the rest are towns
EXONYMS = {"Gothenburg": "Göteborg"}  # GeoNames' primary names for a few places are English


def ring_search(grid: HexGrid, start: int, max_rings: int):
    seen = {start}
    frontier = [start]
    yield 0, start
    for ring in range(1, max_rings + 1):
        nxt = []
        for c in frontier:
            for n in grid.neighbours(c):
                if n not in seen:
                    seen.add(n)
                    nxt.append(n)
                    yield ring, n
        frontier = nxt


def nearest_cell(grid, ok, cell, x, y, max_rings=12):
    best = None
    for ring, c in ring_search(grid, max(cell, 0), max_rings):
        if not ok(c):
            continue
        cx, cy = grid.center(*grid.col_row(c))
        d = math.hypot(cx - x, cy - y)
        if best is None or d < best[0]:
            best = (d, c)
    return best[1] if best else -1


PEERS = 5
RANK_KEYS = ["population", "gdp", "gdp_per_capita", "growth"] + [y["key"] for y in YIELDS]


def add_ranks(cities: list[dict]) -> None:
    def value(c, key):
        if key == "gdp_per_capita":
            return c["gdp"] / c["population"] if c.get("gdp") is not None and c.get("population") else None
        if key in ("population", "gdp", "growth"):
            return c.get(key)
        return c["yields"].get(key)

    for c in cities:
        c["ranks"] = {}
    for key in RANK_KEYS:
        have = [c for c in cities if value(c, key) is not None]
        have.sort(key=lambda c: -value(c, key))
        for r, c in enumerate(have, 1):
            c["ranks"][key] = r
        for c in cities:
            c["ranks"].setdefault(key, None)
    for i, c in enumerate(cities):
        lp = math.log(c["population"])
        near = sorted((abs(math.log(o["population"]) - lp), j) for j, o in enumerate(cities) if j != i)
        c["peers"] = [cities[j]["id"] for _, j in near[:PEERS]]


def main_town(places: list[dict], kommun: str, kname: str) -> dict | None:
    """The kommun's seat (GeoNames PPLA/PPLA2/PPLC) if it has one, else its largest place."""
    mine = [p for p in places if p["admin2"] == kommun]
    if not mine:
        return None
    seats = [p for p in mine if p["code"] in ("PPLC", "PPLA", "PPLA2")]
    named = [p for p in mine if p["name"] == kname]
    pool = seats or named or mine
    return max(pool, key=lambda p: p["pop"])


def build() -> None:
    world = load_interim("_world")
    scb_payload = load_interim_payload("scb")
    scb = scb_payload["data"]
    regions, names = scb["regions"], scb["names"]
    places = load_interim("geonames")["places"]
    lan_abbr = {s["code"]: s["abbr"] for s in load_interim("se_boundaries")["lan"]}
    proj = MapProjection(**world["projection"])
    grid = HexGrid(**world["grid"])
    owner, county = world["owner"], world["county"]
    kommun_codes = world["counties"]
    kommun_index = {g: i for i, g in enumerate(kommun_codes)}
    years = scb["years"]
    end = years["population"]
    growth = Growth(end)

    groups: dict[str, tuple[str, str, list[str], str]] = {}  # id → (name, full, kommuner, seat kommun)
    in_metro = set()
    for mid, (name, full, members) in (METROS if MERGE_METROS else {}).items():
        members = members or [k for k in kommun_codes if k.startswith("01")]
        groups[mid] = (name, full, sorted(members), METRO_SEAT[mid])
        in_metro.update(members)
    for k in kommun_codes:
        if k in in_metro:
            continue
        groups[k] = (None, f"{names[k]} kommun", [k], k)

    cities, no_town = [], []
    for cid, (name, full, members, seat) in groups.items():
        town = main_town(places, seat, names[seat])
        if town is None:
            no_town.append(names[seat])
        tname = EXONYMS.get(town["name"], town["name"]) if town else names[seat]
        if name is None:
            name = names[seat]  # a banner is a kommun (Mark), placed at its main town (Kinna)
        if town:
            x, y = proj(town["lon"], town["lat"])
        else:  # centroid of the kommun's cells
            cells = [i for i, c in enumerate(county) if c == kommun_index[seat]]
            pts = [grid.center(*grid.col_row(i)) for i in cells]
            x, y = sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts)
        rec = combine([regions[m] for m in members])
        econ = economy(rec, years.get("gdp_kommun"))
        lans = sorted({m[:2] for m in members})
        cities.append({
            "id": cid,
            "name": name,
            "full": full if cid in METROS else (f"{full} ({tname})" if tname != names[seat] else full),
            "states": [lan_abbr[l] for l in lans],
            "metro": cid in METROS or (econ["population"] or 0) >= METRO_MIN_POP,
            "capital": cid == CAPITAL,
            "x": round(x, 1),
            "y": round(y, 1),
            "cell": grid.cell_at(x, y),
            **econ,
            "growth": growth.of(rec.get("pop_series")),
            "growth_years": growth.years,
            "counties": members,
            "pop_series": {y_: v for y_, v in (rec.get("pop_series") or {}).items() if int(y_) >= 2015} or None,
        })
    cities.sort(key=lambda c: -c["population"])

    # Banner cells: on Swedish land in one of the city's own kommuner where possible; one city per cell.
    taken: set[int] = set()
    moved, shared = [], []
    for c in cities:
        own = {kommun_index[m] for m in c["counties"]}
        cell = c["cell"]
        if cell < 0 or owner[cell] < 0 or county[cell] not in own:
            alt = nearest_cell(grid, lambda q: owner[q] >= 0 and county[q] in own, cell, c["x"], c["y"])
            cell = alt if alt >= 0 else nearest_cell(grid, lambda q: owner[q] >= 0, cell, c["x"], c["y"])
        if cell in taken:
            alt = nearest_cell(grid, lambda q: owner[q] >= 0 and q not in taken and county[q] in own, cell,
                               c["x"], c["y"], max_rings=3)
            if alt < 0:
                shared.append(c["name"])
            else:
                cell = alt
                moved.append(c["name"])
        taken.add(cell)
        c["cell"] = cell

    # Footprint: the cells of the city's kommuner (a cell's kommun is the one under most of its samples).
    for c in cities:
        own = {kommun_index[m] for m in c["counties"]}
        cells = {i for i, k in enumerate(county) if k in own and owner[i] >= 0}
        c["footprint"] = sorted(cells | {c["cell"]})
    add_ranks(cities)
    print(f"    {len(cities)} cities ({sum(c['metro'] for c in cities)} metro tier)")
    for label, items in (("without a GeoNames town", no_town), ("moved to a free neighbouring cell", moved),
                         ("still sharing a cell", shared)):
        if items:
            print(f"    {len(items)} {label}: {', '.join(items[:10])}{' …' if len(items) > 10 else ''}")

    nation = economy(regions["00"], years.get("gdp"))
    nation["growth"] = growth.of(regions["00"].get("pop_series"))
    nation["growth_years"] = growth.years
    write_web("cities.json", cities)
    write_web(
        "nation.json",
        {
            "vintage": f"SCB {end}",
            "year": end,
            "gdp_vintage": f"SCB regional accounts (BRP), {years.get('gdp')}",
            "country": "Sweden",
            "currency": "SEK",
            "nation": nation,
            "yields": YIELDS,
            "industries": {k: label for k, (_, label) in INDUSTRY_LINES.items()},
            "industries_sv": INDUSTRY_SV,
            "gdp_industries": GDP_INDUSTRIES,
            "years": years,
        },
    )
