"""Towns: places that are not a city's own town, shown as small labels when zoomed in.

A city is one kommun (or a metro of kommuner) placed at its main town, so a kommun's other towns never got a label:
Färjestaden (Mörbylånga kommun), Norrtälje and Södertälje (inside Storstockholm), and so on. This adds every
GeoNames place of at least MIN_POP people that is not a city's town, on a land cell of its own kommun, at most one
per cell and never next to a city's cell or a bigger town's (so suburbs of a city stay folded into it).
Before those, the main town of every kommun inside a metro (Öckerö, Lidingö, Partille, Lomma...) is always
labelled, since the metro shows only one city banner for all its kommuner.
"""

from __future__ import annotations

import json

from ..core.geo import MapProjection
from ..core.hexgrid import HexGrid
from ..core.paths import WEB_DATA
from ..core.store import load_interim, write_web
from .cities import EXONYMS, main_town, nearest_cell

REQUIRES = ["_world", "geonames", "scb", "cities.json"]
PRODUCES = ["towns.json"]

MIN_POP = 3000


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

    towns, used = [], set()
    city_cells = {c["cell"] for c in cities}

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
            free = lambda q: owner[q] >= 0 and county[q] == own and q not in city_cells and q not in used
            cell = grid.cell_at(x, y)
            if cell < 0 or not free(cell):
                cell = nearest_cell(grid, free, cell, x, y, max_rings=2)
            if cell < 0:
                continue
            used.add(cell)
            seats += 1
            towns.append({"name": name, "kommun": k, "x": round(x, 1), "y": round(y, 1), "cell": cell,
                          "population": p["pop"], "seat": True})
    for t in list(towns):
        used.update(grid.neighbours(t["cell"]))
    city_names |= {t["name"] for t in towns}

    # 2. Other towns of MIN_POP+ people, away from cities and bigger towns.
    skipped = {"city town": 0, "no own land": 0, "next to a city or bigger town": 0}
    for p in sorted((p for p in places if p["pop"] >= MIN_POP), key=lambda p: -p["pop"]):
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
        if cell in near_city or cell in used:
            skipped["next to a city or bigger town"] += 1
            continue
        used.add(cell)
        used.update(grid.neighbours(cell))
        towns.append({"name": name, "kommun": p["admin2"], "x": round(x, 1), "y": round(y, 1), "cell": cell,
                      "population": p["pop"]})

    print(f"    {len(towns)} towns ({seats} main towns of metro kommuner, the rest {MIN_POP:,}+ people); skipped: "
          + ", ".join(f"{n} {why}" for why, n in skipped.items()))
    write_web("towns.json", {
        "version": 1,
        "source": "geonames",
        "rule": {
            "text": "The main town of every kommun inside a metro (seat: true), then GeoNames places of at least "
                    f"{MIN_POP:,} people that are not a city's own town, on a land hex of their kommun, never next to "
                    "a city's hex or a bigger town's.",
            "text_sv": "Huvudorten i varje kommun inom ett storstadsområde (seat: true), sedan GeoNames-orter med minst "
                       f"{MIN_POP:,} invånare som inte är en stads egen ort, på en landruta i den egna kommunen, aldrig "
                       "intill en stads eller en större orts ruta.".replace("3,000", "3 000"),
        },
        "towns": towns,
    })
