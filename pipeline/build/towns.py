"""Towns: places that are not a city's own town, shown as small labels when zoomed in.

A city is one kommun (or a metro of kommuner) placed at its main town, so a kommun's other towns never got a label:
Färjestaden (Mörbylånga kommun), Norrtälje and Södertälje (inside Storstockholm), and so on. This adds every
GeoNames place of at least MIN_POP people that is not a city's town, on a land cell of its own kommun, at most one
per hex slot and never within SUBURB_KM of the town of a city its kommun belongs to (so suburbs of a city stay folded into it).
Each town gets a slot inside its hex: 0 the centre, 1..6 towards corner 0..5 (web/js/hex.js corner order: corner k at
60k - 30 degrees, y down), whichever is nearest its real position; a hex holds at most one town per slot and a city's
hex keeps its centre for the city. FORCE lists small places that are always shown.
Before those, the main town of every kommun inside a metro (Öckerö, Lidingö, Partille, Lomma...) is always
labelled, since the metro shows only one city banner for all its kommuner.
"""

from __future__ import annotations

import json
import math

from ..core.geo import MapProjection
from ..core.hexgrid import HexGrid
from ..core.paths import WEB_DATA
from ..core.store import load_interim, write_web
from .cities import EXONYMS, main_town, nearest_cell

REQUIRES = ["_world", "geonames", "scb", "cities.json"]
PRODUCES = ["towns.json"]

MIN_POP = 1000
SUBURB_KM = 9.0  # places this close to a city's own town are part of it
CENTRE_FRAC = 0.4  # within this fraction of the hex radius of the centre: the centre slot
FORCE = {"Rävlanda"}


def slot_order(grid: HexGrid, cell: int, x: float, y: float) -> list[int]:
    """The 7 slots of a hex, nearest the point (x, y) first: 0 centre, 1..6 towards corners 0..5."""
    cx, cy = grid.center(*grid.col_row(cell))
    R = grid.radius
    pos = [(cx, cy)] + [(cx + 0.55 * R * math.cos(math.radians(60 * k - 30)),
                         cy + 0.55 * R * math.sin(math.radians(60 * k - 30))) for k in range(6)]
    d = [math.hypot(px - x, py - y) for px, py in pos]
    if math.hypot(x - cx, y - cy) <= CENTRE_FRAC * R:
        d[0] = -1  # near the centre: the centre slot first
    return sorted(range(7), key=lambda k: d[k])


def build() -> None:
    world = load_interim("_world")
    places = load_interim("geonames")["places"]
    names = load_interim("scb")["names"]  # kommun code -> name
    cities = json.loads((WEB_DATA / "cities.json").read_text(encoding="utf-8"))
    proj = MapProjection(**world["projection"])
    grid = HexGrid(**world["grid"])
    owner, county = world["owner"], world["county"]
    kommun_index = {g: i for i, g in enumerate(world["counties"])}

    near_city: set[int] = set()
    city_names = set()
    for c in cities:
        near_city.add(c["cell"])
        near_city.update(grid.neighbours(c["cell"]))
        city_names.add(c["name"])

    towns = []
    city_cells = {c["cell"] for c in cities}
    city_pts = [(c["x"], c["y"], set(c["counties"])) for c in cities]
    taken = {c: {0} for c in city_cells}  # cell -> slots in use; a city's hex keeps its centre

    def free_slot(cell, x, y):
        for k in slot_order(grid, cell, x, y):
            if k not in taken.get(cell, ()):
                return k
        return -1

    def place(name, kommun, x, y, cell, pop, seat=False):
        slot = free_slot(cell, x, y)
        taken.setdefault(cell, set()).add(slot)
        t = {"name": name, "kommun": kommun, "x": round(x, 1), "y": round(y, 1), "cell": cell, "slot": slot,
             "population": pop}
        if seat:
            t["seat"] = True
        if name in FORCE:
            t["force"] = True
        return t

    # 1. Every kommun inside a metro (Storstockholm, Storgöteborg, Stormalmö) has its main town labelled, whatever
    # its size and even next to the metro's own cell: Öckerö, Lidingö, Partille, Lomma... The metro's seat kommun
    # is already the city.
    seats = 0
    for c in cities:
        if len(c["counties"]) < 2:
            continue
        for k in c["counties"]:
            p = main_town(places, k, names.get(k, ""))
            if p is None:
                continue
            name = EXONYMS.get(p["name"], p["name"])
            if name == c["name"] or name in city_names:
                continue
            x, y = proj(p["lon"], p["lat"])
            own = kommun_index.get(k)
            free = lambda q: owner[q] >= 0 and county[q] == own and free_slot(q, x, y) >= 0
            cell = grid.cell_at(x, y)
            if cell < 0 or not free(cell):
                cell = nearest_cell(grid, free, cell, x, y, max_rings=2)
            if cell < 0:
                continue
            seats += 1
            towns.append(place(name, k, x, y, cell, p["pop"], seat=True))
    city_names |= {t["name"] for t in towns}

    # 2. Other towns of MIN_POP+ people, away from cities and bigger towns.
    skipped = {"city town": 0, "no own land": 0, "suburb of a city": 0, "hex full": 0}
    forced = 0
    for p in sorted((p for p in places if p["pop"] >= MIN_POP or p["name"] in FORCE), key=lambda p: -p["pop"]):
        name = EXONYMS.get(p["name"], p["name"])
        if name in city_names:
            skipped["city town"] += 1
            continue
        x, y = proj(p["lon"], p["lat"])
        own = kommun_index.get(p["admin2"])
        cell = grid.cell_at(x, y)
        ok = lambda q: owner[q] >= 0 and (own is None or county[q] == own)
        if cell < 0 or not ok(cell):
            cell = nearest_cell(grid, ok, cell, x, y, max_rings=1)
        if cell < 0:
            skipped["no own land"] += 1
            continue
        force = name in FORCE
        if not force and any(p["admin2"] in ks and math.hypot(x - cx, y - cy) < SUBURB_KM for cx, cy, ks in city_pts):
            skipped["suburb of a city"] += 1
            continue
        if free_slot(cell, x, y) < 0:
            skipped["hex full"] += 1
            continue
        forced += force
        towns.append(place(name, p["admin2"], x, y, cell, p["pop"]))

    print(f"    {len(towns)} towns ({seats} main towns of metro kommuner, {forced} forced, the rest {MIN_POP:,}+ "
          "people); skipped: "
          + ", ".join(f"{n} {why}" for why, n in skipped.items()))
    write_web("towns.json", {
        "version": 1,
        "source": "geonames",
        "rule": {
            "text": "The main town of every kommun inside a metro (seat: true), then GeoNames places of at least "
                    f"{MIN_POP:,} people that are not a city's own town, on a land hex of their kommun, not within "
                    f"{SUBURB_KM:g} km of the town of a city its kommun belongs to. Each sits in one of 7 slots of its hex (centre or towards a "
                    "corner), the one nearest its real position; one town per slot.",
            "text_sv": "Huvudorten i varje kommun inom ett storstadsområde (seat: true), sedan GeoNames-orter med minst "
                       f"{MIN_POP:,} invånare som inte är en stads egen ort, på en landruta i den egna kommunen, inte inom "
                       f"{SUBURB_KM:g} km från orten för den stad dess kommun hör till. Varje ort ligger i en av rutans 7 platser (mitten eller mot "
                       "ett hörn), den närmast dess verkliga läge; en ort per plats.".replace("1,000", "1 000"),
        },
        "towns": towns,
    })
