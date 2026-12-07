"""Tile improvements: E-roads, other major roads and railways, rasterised onto hex links.

Lines are never shipped as polylines. Each Natural Earth 1:10m line is sampled every SAMPLE_KM along its length,
each sample is mapped to its hex, repeats in a row are dropped, a cell whose neighbours on the line already touch is
dropped (the line only clipped its corner; this keeps a road along a row boundary from zigzagging), and every step
between two cells becomes a link between neighbouring cells (a step that skips cells is filled with a hex line walk).
The browser draws a link as a road or rail segment from hex centre to hex centre.

Filtering keeps the map readable: every European route (E-road, Natural Earth level "E"); other roads at scale rank
<= MAJOR_MAX_SCALERANK (the riksvägar Natural Earth shows at country scale); rail at scale rank <= RAIL_MAX_SCALERANK
(tier 0 "main line" at <= RAIL_MAIN_SCALERANK). A link keeps its best class. Links need a Swedish land end and no
foreign land end, and rail samples inside Norway, Finland or Denmark are dropped (the rail layer has no country field).

Ports and airports are not built for Sweden yet (empty lists), so the Map menu shows no switch for them.
"""

from __future__ import annotations

import json
import math
from collections import Counter, defaultdict
from pathlib import Path

from ..core.geo import MapProjection, Shape, ShapeIndex
from ..core.hexgrid import HexGrid
from ..core.store import load_interim, load_interim_payload, write_web

REQUIRES = ["_world", "natural_earth_roads", "natural_earth"]
PRODUCES = ["infrastructure.json"]

SAMPLE_KM = 2.0  # hexes are 5.6 km: sample finer than the US build's 4 km
MAJOR_MAX_SCALERANK = 6
HIGHWAY_MAX_SCALERANK = 8  # plus Major/Secondary Highway features up to this rank
HIGHWAY_TYPES = ("Major Highway", "Secondary Highway")
RAIL_MAX_SCALERANK = 8
RAIL_MAIN_SCALERANK = 6
WATER, FOREIGN = -1, -2
NO_RAIL_KOMMUNER = {"0840", "0885"}  # Öland: its railways closed in the 1960s; Natural Earth still draws them
MAX_WATER_GAP = 2  # hexes: a longer jump over water is a ferry or a sampling gap, not drawn
ROAD_CLASSES = [{"id": "e_road", "name": "European route (E-road)", "name_sv": "Europaväg"},
                {"id": "major", "name": "Major road", "name_sv": "Större väg"}]
RAIL_TIERS = [{"id": "main", "name": "Main line", "name_sv": "Stambana"},
              {"id": "secondary", "name": "Secondary line", "name_sv": "Övrig järnväg"}]

RULES = {
    "roads": "Natural Earth 1:10m roads in Sweden, sampled every 2 km and snapped to hex-centre links. Class 0: every "
             f"European route (E-road). Class 1: other roads at Natural Earth scale rank {MAJOR_MAX_SCALERANK} or less, "
             f"and Major/Secondary Highway features up to rank {HIGHWAY_MAX_SCALERANK} (the main national roads), where no E-road already joins the same two hexes. Map art: the alignment is "
             "generalised and older than today's network.",
    "rail": f"Natural Earth 1:10m railways at scale rank {RAIL_MAX_SCALERANK} or less, sampled every 2 km and snapped "
            f"to hex-centre links; tier 0 (main line) is scale rank {RAIL_MAIN_SCALERANK} or less. Lines in Norway, "
            "Finland and Denmark are clipped, as are the closed Öland lines and any link over water. Natural Earth holds the main lines only and no owner or traffic data.",
}
RULES_SV = {
    "roads": "Natural Earths vägar 1:10m i Sverige, samplade varannan kilometer och lagda som länkar mellan "
             "hexrutornas mitt. Klass 0: alla europavägar. Klass 1: övriga vägar med skalrang "
             f"{MAJOR_MAX_SCALERANK} eller lägre, "
             f"samt större vägar (Major/Secondary Highway) upp till skalrang {HIGHWAY_MAX_SCALERANK} (de viktigaste riksvägarna) där ingen europaväg redan går mellan "
             "samma två rutor. Kartbild: sträckningen är förenklad och äldre än dagens vägnät.",
    "rail": f"Natural Earths järnvägar 1:10m med skalrang {RAIL_MAX_SCALERANK} eller lägre, lagda som länkar mellan "
            f"rutornas mitt; nivå 0 (stambana) är skalrang {RAIL_MAIN_SCALERANK} eller lägre. Sträckor i Norge, "
            "Finland och Danmark klipps bort. Natural Earth har bara huvudlinjerna och inga uppgifter om ägare eller "
            "trafik.",
}


# ------------------------------------------------------------------ hex helpers


def _axial(grid: HexGrid, cell: int) -> tuple[int, int]:
    col, row = grid.col_row(cell)
    return col - (row - (row & 1)) // 2, row


def _from_axial(grid: HexGrid, q: int, r: int) -> int:
    col = q + (r - (r & 1)) // 2
    if 0 <= col < grid.cols and 0 <= r < grid.rows:
        return grid.index(col, r)
    return -1


def hex_distance(grid: HexGrid, a: int, b: int) -> int:
    (q1, r1), (q2, r2) = _axial(grid, a), _axial(grid, b)
    return (abs(q1 - q2) + abs(r1 - r2) + abs((q1 + r1) - (q2 + r2))) // 2


def hex_walk(grid: HexGrid, a: int, b: int) -> list[int]:
    """Cells on the hex line from a to b, both included (cube lerp with a tiny nudge to break ties)."""
    n = hex_distance(grid, a, b)
    if n <= 1:
        return [a, b] if a != b else [a]
    (q1, r1), (q2, r2) = _axial(grid, a), _axial(grid, b)
    out = []
    for i in range(n + 1):
        t = i / n
        x = q1 + (q2 - q1) * t + 1e-6
        z = r1 + (r2 - r1) * t + 1e-6
        y = -x - z
        rx, ry, rz = round(x), round(y), round(z)
        dx, dy, dz = abs(rx - x), abs(ry - y), abs(rz - z)
        if dx > dy and dx > dz:
            rx = -ry - rz
        elif dy <= dz:
            rz = -rx - ry
        c = _from_axial(grid, rx, rz)
        if c >= 0 and (not out or out[-1] != c):
            out.append(c)
    return out


def sample_cells(grid: HexGrid, pts: list[tuple[float, float]], keep=None, snap=None) -> list[list[int]]:
    """Runs of distinct consecutive cells along a projected line, sampled every SAMPLE_KM. `keep(x, y)` False
    breaks the run (the sample is dropped). `snap(cell, x, y)` moves a sample off water onto the nearest land
    neighbour (-1 skips it); a jump of more than MAX_WATER_GAP hexes between kept samples breaks the run, so only
    short crossings (bridges) are drawn over water."""
    runs, run = [], []

    def add(x, y):
        nonlocal run
        if keep is not None and not keep(x, y):
            if len(run) > 1:
                runs.append(run)
            run = []
            return
        c = grid.cell_at(x, y)
        if c < 0:
            return
        if snap is not None:
            c = snap(c, x, y)
            if c < 0:
                return
            if run and hex_distance(grid, run[-1], c) > MAX_WATER_GAP:
                if len(run) > 1:
                    runs.append(run)
                run = []
        if not run or run[-1] != c:
            run.append(c)

    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        steps = max(1, math.ceil(math.hypot(x1 - x0, y1 - y0) / SAMPLE_KM))
        for i in range(steps):
            t = i / steps
            add(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t)
    if pts:
        add(*pts[-1])
    if len(run) > 1:
        runs.append(run)
    return runs


def straighten(grid: HexGrid, run: list[int]) -> list[int]:
    """Drop detour cells: where the cells before and after a cell are neighbours themselves, the line only clipped
    that cell's corner. Without this, a road running along a row boundary zigzags between two rows."""
    out = []
    for c in run:
        while len(out) >= 2 and c in grid.neighbours(out[-2]):
            out.pop()
        if not out or out[-1] != c:
            out.append(c)
    return out


def links_of(grid: HexGrid, run: list[int]) -> list[tuple[int, int]]:
    out = []
    run = straighten(grid, [c for path in ([run[0]], *(hex_walk(grid, a, b)[1:] for a, b in zip(run, run[1:])))
                            for c in path])
    for a, b in zip(run, run[1:]):
        path = hex_walk(grid, a, b)
        for u, v in zip(path, path[1:]):
            if u != v:
                out.append((u, v) if u < v else (v, u))
    return out


# ------------------------------------------------------------------ roads and rail


def _route_name(f: dict) -> str | None:
    """'E4' for European routes; the Natural Earth label or name for other roads, if any."""
    label, name = f.get("label"), f.get("name")
    if f.get("level") == "E":
        if label:
            return label
        return f"E{name}" if name else None
    return label or name or None


def _route_key(name: str) -> tuple:
    digits = "".join(ch for ch in name if ch.isdigit())
    return (len(digits) or 9, int(digits) if digits else 999, name)


def build_roads(grid, proj, owner, ne, keep, snap):
    cls_of = defaultdict(lambda: 9)
    names = defaultdict(Counter)
    for f in ne["roads"]:
        e_road = f.get("level") == "E"
        sr = f["scalerank"] if f["scalerank"] is not None else 99
        if not (e_road or sr <= MAJOR_MAX_SCALERANK
                or (sr <= HIGHWAY_MAX_SCALERANK and f.get("type") in HIGHWAY_TYPES)):
            continue
        cls = 0 if e_road else 1
        name = _route_name(f)
        for line in f["lines"]:
            pts = [proj(lon, lat) for lon, lat in line]
            for run in sample_cells(grid, pts, keep, snap):
                for a, b in links_of(grid, run):
                    if owner[a] < 0 and owner[b] < 0:
                        continue  # no Swedish land end
                    if owner[a] == FOREIGN or owner[b] == FOREIGN:
                        continue
                    if cls < cls_of[(a, b)]:
                        cls_of[(a, b)] = cls
                        names[(a, b)].clear()
                    if cls == cls_of[(a, b)] and name:
                        names[(a, b)][name] += 1
    roads = []
    for (a, b), cls in sorted(cls_of.items()):
        nm = min(names[(a, b)], key=_route_key) if names[(a, b)] else None
        roads.append([a, b, cls, nm])
    return roads


def build_rail(grid, proj, owner, ne, keep, snap, no_rail):
    tier_of = {}
    for f in ne["rail"]:
        sr = f["scalerank"] if f["scalerank"] is not None else 99
        if sr > RAIL_MAX_SCALERANK:
            continue
        tier = 0 if sr <= RAIL_MAIN_SCALERANK else 1
        for line in f["lines"]:
            pts = [proj(lon, lat) for lon, lat in line]
            for run in sample_cells(grid, pts, keep, snap):
                for a, b in links_of(grid, run):
                    if owner[a] < 0 or owner[b] < 0 or a in no_rail or b in no_rail:
                        continue  # rail only between Swedish land hexes: no train ferries or bridges to islands
                    tier_of[(a, b)] = min(tier, tier_of.get((a, b), 9))
    return [[a, b, t] for (a, b), t in sorted(tier_of.items())]


# ------------------------------------------------------------------ build


def build() -> None:
    world = load_interim("_world")
    grid, proj, owner = HexGrid(**world["grid"]), MapProjection(**world["projection"]), world["owner"]
    ne = load_interim("natural_earth_roads")
    foreign = load_interim("natural_earth")["countries"]
    foreign_idx = ShapeIndex([Shape([[proj(lon, lat) for lon, lat in r] for r in c["rings"]]) for c in foreign],
                             cell_km=100)

    def keep(x, y):  # drop samples on foreign land (Norway, Finland, Denmark)
        return foreign_idx.locate(x, y) < 0

    def snap(c, x, y):  # a sample in a water hex moves to the nearest Swedish land neighbour, if any
        if owner[c] != WATER:
            return c
        best, bd = -1, float("inf")
        for n in grid.neighbours(c):
            if owner[n] >= 0:
                nx, ny = grid.center(*grid.col_row(n))
                d = (nx - x) ** 2 + (ny - y) ** 2
                if d < bd:
                    best, bd = n, d
        return best

    roads = build_roads(grid, proj, owner, ne, keep, snap)
    kommun_ids = world["counties"]
    no_rail = {i for i, k in enumerate(world["county"]) if k >= 0 and kommun_ids[k] in NO_RAIL_KOMMUNER}
    rail = build_rail(grid, proj, owner, ne, keep, snap, no_rail)

    ne_vintage = load_interim_payload("natural_earth_roads")["vintage"]
    doc = {
        "version": 1,
        "vintage": {"roads": ne_vintage, "rail": ne_vintage},
        "sources": ["natural_earth_roads"],
        "rules": RULES,
        "rules_sv": RULES_SV,
        "road_classes": ROAD_CLASSES,
        "rail_tiers": RAIL_TIERS,
        "hubs": {},
        "roads": roads,
        "rail": rail,
        "ports": [],
        "airports": [],
    }
    write_web("infrastructure.json", doc)
    road_cells = {c for a, b, *_ in roads for c in (a, b) if owner[c] >= 0}
    rail_cells = {c for a, b, _ in rail for c in (a, b) if owner[c] >= 0}
    land = sum(1 for o in owner if o >= 0)
    n0 = sum(1 for r in roads if r[2] == 0)
    named = Counter(r[3] for r in roads if r[2] == 0 and r[3])
    print(f"    roads: {n0} E-road + {len(roads) - n0} major links on {len(road_cells)} of {land} land hexes; "
          f"rail: {len(rail)} links on {len(rail_cells)} hexes")
    print("    E-roads: " + ", ".join(f"{k} ({v})" for k, v in sorted(named.items(), key=lambda kv: _route_key(kv[0]))))


# ------------------------------------------------------------------ check


def check(web_dir: Path) -> list[tuple[str, str]]:
    path = Path(web_dir) / "infrastructure.json"
    if not path.exists():
        return [("NOTE", "infrastructure.json not built (optional; run: build infrastructure --deps)")]
    doc = json.loads(path.read_text(encoding="utf-8"))
    wpath = Path(web_dir) / "world.json"
    world = json.loads(wpath.read_text(encoding="utf-8")) if wpath.exists() else None
    if not world or "grid" not in world:
        return [("NOTE", "infrastructure.json: world.json unavailable, link checks skipped")]
    g = world["grid"]
    grid = HexGrid(g["radius"], g["cols"], g["rows"])
    owner = world.get("owner") or []
    n = grid.size
    out = []
    for key, ncls in (("roads", len(doc["road_classes"])), ("rail", len(doc["rail_tiers"]))):
        links = doc[key]
        bad = [l for l in links if not (isinstance(l, list) and len(l) >= 3 and 0 <= l[0] < l[1] < n
                                         and l[1] in grid.neighbours(l[0]) and 0 <= l[2] < ncls
                                         and (owner[l[0]] >= 0 or owner[l[1]] >= 0))]
        pairs = [tuple(l[:2]) for l in links]
        dup = len(pairs) - len(set(pairs))
        if bad or dup:
            out.append(("FAIL", f"infrastructure.json {key}: {len(bad)} bad links (e.g. {bad[:2]}), {dup} duplicates"))
        else:
            out.append(("PASS", f"infrastructure.json {key}: {len(links)} neighbour links"))
    return out
