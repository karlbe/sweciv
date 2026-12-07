"""Lake names: the named Natural Earth lakes in Sweden, placed on their own lake hexes.

Each lake gets a label position (the lake hex nearest the middle of its lake hexes, so a bent lake like Mälaren is
labelled on water), its area (from the outline, in the equal-area map projection) and an angle for long lakes (the
main axis of its hexes, so Vättern's name runs along the lake). Only lakes that cover at least one lake hex and lie
mostly in Sweden are kept.
"""

from __future__ import annotations

import math

from ..core.geo import MapProjection, Shape
from ..core.hexgrid import HexGrid
from ..core.store import load_interim, write_web

REQUIRES = ["_world", "natural_earth", "smhi_lakes", "geonames"]
PRODUCES = ["lakes.json"]

LAKE = 3  # world water code: LAND, OCEAN, COAST, LAKE = range(4) in world.py


def ring_area(ring) -> float:
    return abs(sum(x1 * y2 - x2 * y1 for (x1, y1), (x2, y2) in zip(ring, ring[1:] + ring[:1]))) / 2


def build() -> None:
    world = load_interim("_world")
    lakes = load_interim("natural_earth")["lakes"]
    facts = load_interim("smhi_lakes")["lakes"]  # SMHI figures for the seven large lakes, by name
    proj = MapProjection(**world["projection"])
    grid = HexGrid(**world["grid"])
    water, owner = world["water"], world["owner"]  # owner >= 0: a Swedish län; water 0: land

    def shape(rings):
        return Shape([[proj(lon, lat) for lon, lat in r] for r in rings])

    lake_cells = [i for i in range(grid.size) if water[i] == LAKE]
    centres = {i: grid.center(*grid.col_row(i)) for i in lake_cells}

    out, foreign, small = [], 0, 0
    for lk in lakes:
        name = lk.get("name")
        if not name or not lk.get("rings"):
            continue
        sh = shape(lk["rings"])
        x0, y0, x1, y1 = sh.bbox
        cells = [i for i in lake_cells
                 if x0 <= centres[i][0] <= x1 and y0 <= centres[i][1] <= y1 and sh.contains(*centres[i])]
        if not cells:
            small += 1
            continue
        # Swedish when most of its shore (land hexes next to its lake hexes) is Swedish land. Kommun outlines
        # leave out the big lakes, so the lake hexes themselves cannot be located in a kommun.
        cs = set(cells)
        shore = {j for i in cells for j in grid.neighbours(i) if j not in cs and water[j] == 0}
        if not shore or sum(owner[j] >= 0 for j in shore) * 2 < len(shore):
            foreign += 1
            continue
        mx = sum(centres[i][0] for i in cells) / len(cells)
        my = sum(centres[i][1] for i in cells) / len(cells)
        at = min(cells, key=lambda i: math.dist(centres[i], (mx, my)))
        # Main axis of the lake hexes (principal component), for long lakes only.
        angle = 0.0
        if len(cells) >= 3:
            sxx = sum((centres[i][0] - mx) ** 2 for i in cells)
            syy = sum((centres[i][1] - my) ** 2 for i in cells)
            sxy = sum((centres[i][0] - mx) * (centres[i][1] - my) for i in cells)
            tr, det = sxx + syy, sxx * syy - sxy * sxy
            l1 = tr / 2 + math.sqrt(max(0.0, tr * tr / 4 - det))
            l2 = tr - l1
            if l2 <= 0 or l1 / l2 > 5.0:  # clearly long and thin (Vättern), not just big (Vänern)
                a = math.degrees(0.5 * math.atan2(2 * sxy, sxx - syy))
                if a > 90:
                    a -= 180
                if a < -90:
                    a += 180
                angle = round(max(-70.0, min(70.0, a)), 1)  # keep the text readable
        area = sum(ring_area(r) for r in sh.rings[:1])
        # Fallback label spots when the middle is covered by a city plate: the next lake hexes out from the middle.
        alt = sorted((i for i in cells if i != at), key=lambda i: math.dist(centres[i], (mx, my)))[:4]
        rec = {"name": name, "x": round(centres[at][0], 1), "y": round(centres[at][1], 1), "cell": at,
               "alt": alt, "cells": sorted(cells), "area_km2": round(area), "hexes": len(cells), "angle": angle}
        if name in facts:
            rec["smhi"] = facts[name]  # area_km2 here is SMHI's mean area; the top-level one is from the outline
        out.append(rec)

    # Swedish lake hexes that no Natural Earth lake names (Skagern, Glan, Foxen): each takes the GeoNames lake whose point
    # lies nearest its centre. There is no outline, so the area is the hex's, and the tooltip leaves it out.
    named = {i for l in out for i in l["cells"]}
    hex_km2 = 3 * math.sqrt(3) / 2 * grid.radius ** 2
    near = {}
    for g in load_interim("geonames").get("lakes", []):
        x, y = proj(g["lon"], g["lat"])
        i = grid.cell_at(x, y)
        if i in centres and i not in named:
            d = math.dist((x, y), centres[i])
            if i not in near or d < near[i][0]:
                near[i] = (d, g["name"])
    extra = 0
    for i, (_, name) in sorted(near.items()):
        shore = [j for j in grid.neighbours(i) if water[j] == 0]
        if not shore or sum(owner[j] >= 0 for j in shore) * 2 < len(shore):
            continue
        out.append({"name": name, "x": round(centres[i][0], 1), "y": round(centres[i][1], 1), "cell": i, "alt": [],
                    "cells": [i], "area_km2": round(hex_km2), "hexes": 1, "angle": 0.0, "source": "geonames"})
        extra += 1
    print(f"    {extra} more lake hexes named from GeoNames: " +
          ", ".join(l["name"] for l in out if l.get("source") == "geonames"))

    out.sort(key=lambda l: -l["area_km2"])
    print(f"    {len(out)} named lakes in Sweden ({foreign} mostly abroad, {small} smaller than a hex skipped); "
          f"SMHI facts for {sum('smhi' in l for l in out)} of {len(facts)}")
    print("    " + ", ".join(f"{l['name']} {l['area_km2']} km²" for l in out[:8]) + " …")
    write_web("lakes.json", {
        "version": 1,
        "source": "natural_earth",
        "rule": {
            "text": "Named Natural Earth 1:10m lakes that cover at least one lake hex and lie mostly in Sweden. "
                    "Area from the lake outline; the seven large lakes also carry SMHI's figures (smhi). Swedish lake hexes "
                    "Natural Earth leaves unnamed take the nearest GeoNames lake (source: geonames, no area).",
            "text_sv": "Namngivna sjöar ur Natural Earth 1:10m som täcker minst en sjöruta och mest ligger i Sverige. "
                       "Arean är beräknad från sjöns kontur; de sju stora sjöarna har även SMHI:s uppgifter (smhi). Sjörutor som Natural Earth inte namnger får namnet på närmaste GeoNames-sjö (source: geonames, utan area).",
        },
        "lakes": out,
    })
