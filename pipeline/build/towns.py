"""Towns: the kommuner inside a metro, shown as small name labels when zoomed in.

A metro (Storstockholm, Storgöteborg, Stormalmö) shows one city banner for all its kommuner, so the main town of each
of its other kommuner (Öckerö, Lidingö, Partille, Lomma...) gets a name label. Only kommuner are labelled: towns
that are not a kommun's main town (Färjestaden, Rimbo, Åre...) are left out.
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


def build() -> None:
    world = load_interim("_world")
    places = load_interim("geonames")["places"]
    names = load_interim("scb")["names"]  # kommun code -> name
    cities = json.loads((WEB_DATA / "cities.json").read_text(encoding="utf-8"))
    proj = MapProjection(**world["projection"])
    grid = HexGrid(**world["grid"])
    owner, county = world["owner"], world["county"]
    kommun_index = {g: i for i, g in enumerate(world["counties"])}
    city_names = {c["name"] for c in cities}
    city_cells = {c["cell"] for c in cities}

    # The main town of every kommun inside a metro, whatever its size and even next to the metro's own cell. The
    # metro's seat kommun is already the city.
    towns, used = [], set()
    for c in cities:
        if len(c["counties"]) < 2:
            continue
        for k in c["counties"]:
            p = main_town(places, k, names.get(k, ""))
            if p is None:
                continue
            town = EXONYMS.get(p["name"], p["name"])
            if town == c["name"] or town in city_names:
                continue
            name = names.get(k) or town  # the label is the kommun (Härryda), placed at its main town (Mölnlycke)
            x, y = proj(p["lon"], p["lat"])
            own = kommun_index.get(k)
            free = lambda q: owner[q] >= 0 and county[q] == own and q not in city_cells and q not in used
            cell = grid.cell_at(x, y)
            if cell < 0 or not free(cell):
                cell = nearest_cell(grid, free, cell, x, y, max_rings=2)
            if cell < 0:
                continue
            used.add(cell)
            towns.append({"name": name, "town": town, "kommun": k, "x": round(x, 1), "y": round(y, 1), "cell": cell,
                          "population": p["pop"], "seat": True})

    print(f"    {len(towns)} main towns of metro kommuner")
    write_web("towns.json", {
        "version": 1,
        "source": "geonames",
        "rule": {
            "text": "Every kommun inside a metro (seat: true), named as the kommun (name) and placed at its main town "
                    "(town), on a land hex of the kommun. Other towns are not labelled.",
            "text_sv": "Varje kommun inom ett storstadsområde (seat: true), med kommunens namn (name) och placerad vid "
                       "huvudorten (town), på en landruta i kommunen. Andra orter visas inte.",
        },
        "towns": towns,
    })
