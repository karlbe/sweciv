"""Towns: places that are not a city's own town, shown as small labels when zoomed in.

A city is one kommun (or a metro of kommuner) placed at its main town, so a kommun's other towns never got a label:
Färjestaden (Mörbylånga kommun), Norrtälje and Södertälje (inside Storstockholm), and so on. This adds every
GeoNames place of at least MIN_POP people that is not a city's town, on a land cell of its own kommun, at most one
per cell and never next to a city's cell or a bigger town's (so suburbs of a city stay folded into it).
"""

from __future__ import annotations

import json

from ..core.geo import MapProjection
from ..core.hexgrid import HexGrid
from ..core.paths import WEB_DATA
from ..core.store import load_interim, write_web
from .cities import EXONYMS, nearest_cell

REQUIRES = ["_world", "geonames", "cities.json"]
PRODUCES = ["towns.json"]

MIN_POP = 3000


def build() -> None:
    world = load_interim("_world")
    places = load_interim("geonames")["places"]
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

    print(f"    {len(towns)} towns of {MIN_POP:,}+ people; skipped: "
          + ", ".join(f"{n} {why}" for why, n in skipped.items()))
    write_web("towns.json", {
        "version": 1,
        "source": "geonames",
        "rule": {
            "text": f"GeoNames places of at least {MIN_POP:,} people that are not a city's own town, on a land hex "
                    "of their kommun, never next to a city's hex or a bigger town's.",
            "text_sv": f"GeoNames-orter med minst {MIN_POP:,} invånare som inte är en stads egen ort, på en landruta "
                       "i den egna kommunen, aldrig intill en stads eller en större orts ruta.".replace(",", " "),
        },
        "towns": towns,
    })
