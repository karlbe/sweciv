"""The map itself: hex grid, land/water, relief, land cover, län, kommuner, rivers.

Also saves interim "_world" (grid + projection + per-cell län/kommun/water/cover)
so the other builders can drop their data onto the same hexes.

Naming: the data contracts (docs/DATA_CONTRACTS.md) keep the original field names, so a "state" is a
län (county, 21) and a "county" is a kommun (municipality, 290). `fips` is the 2-digit län code, `abbr` the
län letter (AB, C, ... BD), `geoid` the 4-digit kommun code.
"""

from __future__ import annotations

import math
from collections import Counter

from ..core.geo import MapProjection, Shape, ShapeIndex, TransverseMercator
from ..core.hexgrid import SQRT3, HexGrid
from ..core.store import load_interim, save_interim, write_web

REQUIRES = ["se_boundaries", "scb", "natural_earth", "etopo", "nmd"]
PRODUCES = ["_world", "world.json"]

HEX_RADIUS_KM = 5.6
MARGIN_KM = 220.0

# Cell owner codes (besides län index >= 0)
WATER, FOREIGN = -1, -2

# --- tables (written to world.json so the frontend and Almanac read one definition) ---------

LAND, OCEAN, COAST, LAKE = range(4)
COAST_DEPTH_M = -60  # the Baltic is shallow: "open sea" starts where the mean depth passes 60 m
WATER_TABLE = [
    {"id": LAND, "name": "Land", "rule": "More than half of the hex is land: NMD land pixels inside Sweden, Natural Earth country outlines outside it."},
    {"id": OCEAN, "name": "Sea", "color": "#1b4266", "rule": "Sea deeper than 60 m and not next to land."},
    {"id": COAST, "name": "Coastal sea", "color": "#2d6d97", "rule": "Sea next to a land hex, or shallower than 60 m (ETOPO1 mean)."},
    {"id": LAKE, "name": "Lake", "color": "#3a80b0", "rule": "Water hex where NMD lake pixels (61, lakes and rivers) outnumber sea pixels (62); outside Sweden, Natural Earth 1:10m lakes."},
]

WATER_NOTE = (
    "Inside Sweden, land and water come from NMD 2018 sampled every 500 m (about 500 samples per hex): a hex is land "
    "when more than half of its samples are land. Outside NMD's coverage (Norway, Finland, the open sea) seven points "
    "per hex are tested against Natural Earth outlines instead. Narrow lakes and fjords that cover less than half a "
    "hex are land, and the big rivers are drawn through them."
)

FLAT, HILLS, MOUNTAINS, PEAKS = range(4)
LAND_MIN_ALT_M = -100
# Island kommuner (Öland: Borgholm, Mörbylånga; Gotland) must stay islands on the map: where one of their hexes
# touches a mainland hex across a narrow strait (Kalmarsund is 4-5 km wide at Kalmar), the hex with less land
# becomes sea.
ISLAND_KOMMUNER = {"0885", "0840", "0980"}
# Öland is often narrower than a hex, so most of its hexes are under half land and the island came out as a
# one-hex string missing both ends. A hex whose land is all island-kommun land is land from this share up.
ISLAND_MIN_LAND = 0.2
RELIEF_TABLE = [
    {"id": FLAT, "name": "Flat", "rule": "Elevation standard deviation inside the hex under 30 m."},
    {"id": HILLS, "name": "Hills", "rule": "Elevation standard deviation ≥ 30 m, or mean elevation ≥ 500 m."},
    {"id": MOUNTAINS, "name": "Mountains", "rule": "Elevation standard deviation ≥ 110 m, or mean elevation ≥ 750 m, or highest point ≥ 1,100 m."},
    {"id": PEAKS, "name": "Peaks", "rule": "Mean elevation ≥ 1,000 m or highest point ≥ 1,600 m (the high fjäll: Kebnekaise, Sarek, Helags)."},
]
RELIEF_NOTE = (
    "From ETOPO1 samples (about 1.5 × 3.7 km apart, 16-26 per hex) with altitude ≥ -100 m, so bays and sea floor "
    "don't count. Scandinavia's mountains are old and rounded, so the thresholds are lower than for younger ranges. "
    "Water hexes are always flat."
)

URBAN_MIN_PCT = 25
# NMD 2018 classes (basskikt).
NMD_CONIFER = (111, 112, 113, 118, 121, 122, 123, 128)  # 118/128 clear-cuts ("temporarily not forest"), replanted
NMD_MIXED = (114, 124)
NMD_BROADLEAF = (115, 116, 117, 125, 126, 127)
NMD_FOREST = NMD_CONIFER + NMD_MIXED + NMD_BROADLEAF
NMD_DEVELOPED = (51, 52, 53)
NMD_OPEN_VEG = 42  # other open land with vegetation: pasture and meadow in the lowlands, heath on the fjäll
NMD_BARE = 41
NMD_CROP = 3
NMD_WETLAND = 2
NMD_LAKE, NMD_SEA = 61, 62

# id, key, name, colour, NMD codes, rule. Ids are fixed by docs/DATA_CONTRACTS.md.
COVER = [
    (1, "forest_deciduous", "Broadleaf forest", "#4f7a35", list(NMD_BROADLEAF), "Forest is the largest group and broadleaf (birch, aspen, oak, beech; NMD 115-117, 125-127) the largest forest type. Includes the mountain birch woods below the bare fjäll."),
    (2, "forest_evergreen", "Conifer forest", "#2f5a3a", list(NMD_CONIFER), "Forest is the largest group and conifer (pine, spruce; NMD 111-113, 121-123, plus clear-cuts 118/128) the largest forest type."),
    (3, "forest_mixed", "Mixed forest", "#43703f", list(NMD_MIXED), "Forest is the largest group and mixed forest (NMD 114, 124) the largest forest type."),
    (4, "scrub", "Heath", "#c9b07a", [NMD_OPEN_VEG], "Open vegetated land (NMD 42) above the tree line (mean height above 1,100 m − 70 m per degree north of 61° N) is the largest group: fjäll heath."),
    (5, "grassland", "Grassland", "#a9b35a", [], "Not used for Sweden (open grassland is pasture or heath)."),
    (6, "pasture", "Pasture & meadow", "#8fb04e", [NMD_OPEN_VEG], "Open vegetated land (NMD 42) below the tree line is the largest group: pasture, meadow, lawns."),
    (7, "cropland", "Farmland", "#c2b84e", [NMD_CROP], "Arable land (NMD 3) is the largest group."),
    (8, "wetland", "Mire", "#4f8a6e", [NMD_WETLAND], "Open wetland (NMD 2: bogs and fens) is the largest group."),
    (9, "urban", "Urban", "#8a8378", list(NMD_DEVELOPED), f"Built-up land, roads and rail (NMD 51+52+53) is ≥ {URBAN_MIN_PCT}% of the hex's land, whatever else is there."),
    (10, "barren", "Bare rock", "#bfae95", [NMD_BARE], "Open land without vegetation (NMD 41: bare rock, boulder fields, sand) is the largest group."),
    (11, "ice", "Ice & snow", "#e8eef2", [NMD_BARE], "Bare land (NMD 41) is the largest group and the hex's highest point is above 1,700 m (glaciers of Kebnekaise and Sarek)."),
]
COVER_NOTE = (
    "From NMD 2018 sampled on a 500 m lattice inside each hex (about 500 points). Lakes, sea and no-data points are "
    "ignored; shares are of the remaining land points, rounded to whole percent, and the urban threshold is applied to "
    "the rounded developed share. Forest on wetland counts as forest. NMD covers only Sweden, so foreign hexes "
    "(Norway, Finland, Denmark...) have cover 0 (none)."
)
FOREST_ID = {"broadleaf": 1, "conifer": 2, "mixed": 3}
URBAN_ID, SCRUB_ID, PASTURE_ID, CROP_ID, WET_ID, BARE_ID, ICE_ID = 9, 4, 6, 7, 8, 10, 11
PCT_KEYS = ("forest", "crop", "pasture", "grass", "shrub", "wetland", "developed")


def short_lan(name: str) -> str:
    """'Norrbottens län' -> 'Norrbotten', 'Skåne län' -> 'Skåne', 'Västra Götalands län' -> 'Västra Götaland'."""
    base = name.removesuffix(" län")
    return base[:-1] if name.endswith("s län") else base


def treeline_m(lat: float) -> float:
    """A rough Scandinavian tree line: ~1,100 m at 61° N falling to ~550 m at 69° N."""
    return 1100 - 70 * (lat - 61)


def classify_relief(mean: float, std: float, top: float) -> int:
    if mean >= 1000 or top >= 1600:
        return PEAKS
    if std >= 110 or mean >= 750 or top >= 1100:
        return MOUNTAINS
    if std >= 30 or mean >= 500:
        return HILLS
    return FLAT


def is_valley_floor(samples: list) -> bool:
    """True when the lower 60% of a hex's land samples is flat lowland (within 25 m, under 300 m)."""
    if len(samples) < 6:
        return False
    v = sorted(samples)
    lo = v[: max(3, int(len(v) * 0.6))]
    return lo[-1] < 300 and lo[-1] - lo[0] < 25


def simplify(points: list[tuple[float, float]], min_km: float) -> list[tuple[float, float]]:
    out = [points[0]]
    for p in points[1:-1]:
        if math.dist(p, out[-1]) >= min_km:
            out.append(p)
    out.append(points[-1])
    return out


def clip_segment(p, q, w, h):
    """Liang–Barsky: the part of segment p→q inside [0,w]×[0,h], or None."""
    (x0, y0), (x1, y1) = p, q
    dx, dy = x1 - x0, y1 - y0
    t0, t1 = 0.0, 1.0
    for pk, qk in ((-dx, x0), (dx, w - x0), (-dy, y0), (dy, h - y0)):
        if pk == 0:
            if qk < 0:
                return None
            continue
        t = qk / pk
        if pk < 0:
            t0 = max(t0, t)
        else:
            t1 = min(t1, t)
        if t0 > t1:
            return None
    return (x0 + t0 * dx, y0 + t0 * dy), (x0 + t1 * dx, y0 + t1 * dy)


def clip_polyline(pts, w, h) -> list[list[tuple[float, float]]]:
    """Split a polyline into the pieces that lie inside the map rectangle."""
    pieces, cur = [], []
    for p, q in zip(pts, pts[1:]):
        seg = clip_segment(p, q, w, h)
        if seg is None:
            if len(cur) >= 2:
                pieces.append(cur)
            cur = []
            continue
        a, b = seg
        if cur and math.dist(cur[-1], a) < 1e-9:
            cur.append(b)
        else:
            if len(cur) >= 2:
                pieces.append(cur)
            cur = [a, b]
        if b != q:  # left the map inside this segment
            pieces.append(cur)
            cur = []
    if len(cur) >= 2:
        pieces.append(cur)
    return pieces


def land_runs(pts, is_land, step: float = 1.0) -> list[list[tuple[float, float]]]:
    """Split a projected polyline (densified every `step` km) into the runs whose points satisfy is_land."""
    runs, cur = [], []
    for k, (p, q) in enumerate(zip(pts, pts[1:])):
        n = max(1, math.ceil(math.dist(p, q) / step))
        for j in range(0 if k == 0 else 1, n + 1):
            t = j / n
            pt = (p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1]))
            if is_land(pt):
                cur.append(pt)
            else:
                if len(cur) >= 2:
                    runs.append(cur)
                cur = []
    if len(cur) >= 2:
        runs.append(cur)
    return runs


def join_lines(lines: list[list[tuple[float, float]]], tol: float = 0.5) -> list[list[tuple[float, float]]]:
    """Greedily join polylines whose ends meet (within `tol` km), reversing pieces as needed."""
    lines = [list(l) for l in lines]
    joined = True
    while joined:
        joined = False
        for a in range(len(lines)):
            for b in range(len(lines)):
                if a == b or not lines[a] or not lines[b]:
                    continue
                la, lb = lines[a], lines[b]
                for la2, lb2 in ((la, lb), (la, lb[::-1]), (la[::-1], lb), (la[::-1], lb[::-1])):
                    if math.dist(la2[-1], lb2[0]) <= tol:
                        lines[a] = la2 + lb2[1:]
                        lines[b] = []
                        joined = True
                        break
        lines = [l for l in lines if l]
    return lines


def hex_lattice(radius: float, step: float) -> list[tuple[float, float]]:
    """Offsets of a square lattice (spacing `step`) that fall inside a pointy-top hex."""
    half_w = SQRT3 / 2 * radius
    n = int(radius // step) + 1
    out = []
    for iy in range(-n, n + 1):
        for ix in range(-n, n + 1):
            x, y = (ix + 0.5) * step, (iy + 0.5) * step
            if abs(x) <= half_w and abs(y) <= radius - abs(x) / SQRT3:
                out.append((x, y))
    return out


def majority(values: list, centre) -> object:
    """Most common value; ties go to `centre` if it is among the tied, else to the first seen."""
    counts = Counter(values)
    top = max(counts.values())
    tied = [v for v in counts if counts[v] == top]
    return centre if centre in tied else tied[0]


def build() -> None:
    bounds = load_interim("se_boundaries")
    try:
        scb = load_interim("scb")
    except FileNotFoundError:
        scb = {"names": {}}
    ne = load_interim("natural_earth")
    etopo = load_interim("etopo")
    nmd = load_interim("nmd")

    names = scb["names"]
    lans = sorted(bounds["lan"], key=lambda s: s["code"])
    lan_index = {s["code"]: k for k, s in enumerate(lans)}
    kommuner = sorted(bounds["kommuner"], key=lambda c: c["code"])
    kommun_lan = [lan_index[k["lan"]] for k in kommuner]

    # Projection: fit Sweden with a margin.
    probe = MapProjection(0, 0, 0)
    xs, ys = [], []
    for k in kommuner:
        for ring in k["rings"]:
            for lon, lat in ring:
                x, y = probe._albers(lon, lat)
                xs.append(x)
                ys.append(y)
    proj = MapProjection(min(xs), max(ys), MARGIN_KM)
    width = max(xs) - min(xs) + 2 * MARGIN_KM
    height = max(ys) - min(ys) + 2 * MARGIN_KM
    grid = HexGrid.covering(width, height, HEX_RADIUS_KM)
    print(f"    grid {grid.cols}×{grid.rows} = {grid.size} hexes of {HEX_RADIUS_KM:g} km")

    def shape(rings):
        return Shape([[proj(lon, lat) for lon, lat in r] for r in rings])

    kommun_idx = ShapeIndex([shape(k["rings"]) for k in kommuner], cell_km=30)
    foreign_idx = ShapeIndex([shape(c["rings"]) for c in ne["countries"]], cell_km=60)
    lake_idx = ShapeIndex([shape(l["rings"]) for l in ne["lakes"]], cell_km=60)

    # --- NMD lookup ---------------------------------------------------------------------------------
    tm = TransverseMercator()
    nrows, legend = nmd["rows"], {ch: int(code) for ch, code in nmd["legend"].items()}
    nx0, ndx, ny0, ndy, ncols = nmd["x0"], nmd["dx"], nmd["y0"], nmd["dy"], nmd["cols"]

    def nmd_at(x, y):
        lon, lat = proj.inverse(x, y)
        e, n = tm(lon, lat)
        c, r = round((e - nx0) / ndx), round((n - ny0) / ndy)
        if 0 <= c < ncols and 0 <= r < len(nrows):
            return legend.get(nrows[r][c])  # None = outside NMD
        return None

    # --- elevation statistics per hex (land samples and all samples) -----------------------------
    stats_all = [[0, 0.0, 0.0] for _ in range(grid.size)]
    stats_land = [[0, 0.0, 0.0] for _ in range(grid.size)]
    samples_land = [[] for _ in range(grid.size)]
    below_sea = [0] * grid.size
    below_sum = [0.0] * grid.size
    for lat, lon, alt in zip(etopo["lat"], etopo["lon"], etopo["alt"]):
        i = grid.cell_at(*proj(lon, lat))
        if i < 0:
            continue
        if alt < 0:
            below_sea[i] += 1
            below_sum[i] += alt
        for st in (stats_all[i], stats_land[i]) if alt >= LAND_MIN_ALT_M else (stats_all[i],):
            st[0] += 1
            st[1] += alt
            st[2] += alt * alt
        if alt >= LAND_MIN_ALT_M:
            samples_land[i].append(alt)

    def mean_std(st):
        n, s1, s2 = st
        if not n:
            return None, None
        m = s1 / n
        return m, math.sqrt(max(0.0, s2 / n - m * m))

    # --- land/water and NMD land cover per hex ------------------------------------------------------
    offsets = [(0.0, 0.0)] + [
        (0.6 * HEX_RADIUS_KM * math.cos(math.radians(60 * k - 30)), 0.6 * HEX_RADIUS_KM * math.sin(math.radians(60 * k - 30)))
        for k in range(6)
    ]
    lattice = hex_lattice(HEX_RADIUS_KM, 0.5)
    owner = [WATER] * grid.size
    water = [OCEAN] * grid.size
    nmd_counts: list[Counter | None] = [None] * grid.size
    land_frac = [0.0] * grid.size
    partial: dict[int, Counter] = {}  # under half land, but enough for an island hex (ISLAND_MIN_LAND)
    for i in range(grid.size):
        cx, cy = grid.center(*grid.col_row(i))
        probe7 = [nmd_at(cx + dx, cy + dy) for dx, dy in offsets]
        if all(v is None for v in probe7):
            counts = Counter({None: len(lattice)})  # far from Sweden: skip the full lattice
        else:
            counts = Counter(nmd_at(cx + ox, cy + oy) for ox, oy in lattice)
        n_all = sum(counts.values())
        n_out = counts.pop(None, 0)
        se_land = sum(n for code, n in counts.items() if code not in (NMD_LAKE, NMD_SEA))
        lake, sea = counts.get(NMD_LAKE, 0), counts.get(NMD_SEA, 0)
        f_land = f_lake = f_sea = 0.0
        if n_out:
            # Outside NMD: classify the hex's seven points with Natural Earth.
            kinds = []
            for dx, dy in offsets:
                x, y = cx + dx, cy + dy
                if nmd_at(x, y) is not None:
                    continue
                if lake_idx.locate(x, y) >= 0:
                    kinds.append("lake")
                elif foreign_idx.locate(x, y) >= 0:
                    kinds.append("foreign")
                elif kommun_idx.locate(x, y) >= 0:
                    kinds.append("se")
                else:
                    kinds.append("sea")
            if not kinds:
                kinds = ["sea"]
            kc = Counter(kinds)
            f_land = n_out * (kc["foreign"] + kc["se"]) / len(kinds)
            f_foreign = n_out * kc["foreign"] / len(kinds)
            f_lake = n_out * kc["lake"] / len(kinds)
            f_sea = n_out * kc["sea"] / len(kinds)
        else:
            f_foreign = 0.0
        land_total = se_land + f_land
        land_frac[i] = land_total / max(1, n_all)
        if land_total * 2 > n_all:
            water[i] = LAND
            owner[i] = FOREIGN if f_foreign > se_land + (f_land - f_foreign) else 0  # län decided below
            if owner[i] >= 0:
                nmd_counts[i] = counts
        else:
            water[i] = LAKE if lake + f_lake > sea + f_sea else OCEAN
            if land_frac[i] >= ISLAND_MIN_LAND and se_land > 0 and not f_land:
                partial[i] = counts

    # Island kommuner keep their partly-land hexes (ISLAND_MIN_LAND): only where every sampled land point
    # (every 4th lattice point that NMD calls land) lies in an island kommun.
    island_idx = {j for j, k in enumerate(kommuner) if k["code"] in ISLAND_KOMMUNER}
    grown = 0
    for i, counts in partial.items():
        cx, cy = grid.center(*grid.col_row(i))
        ks = set()
        for ox, oy in lattice[::4]:
            v = nmd_at(cx + ox, cy + oy)
            if v is None or v in (NMD_LAKE, NMD_SEA):
                continue
            ks.add(kommun_idx.locate(cx + ox, cy + oy))
        ks.discard(-1)
        if ks and ks <= island_idx:
            water[i] = LAND
            owner[i] = 0
            nmd_counts[i] = counts
            grown += 1
    print(f"    {grown} partly-land island hexes kept as land (Öland, Gotland)")

    # --- kommun and län for Swedish land cells -------------------------------------------------------
    county = [-1] * grid.size
    county_samples: list[list[int]] = [[] for _ in range(grid.size)]
    centroids = []
    for k in kommuner:
        pts = [proj(lon, lat) for r in k["rings"][:1] for lon, lat in r]
        centroids.append((sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts)))
    nearest_used = 0
    for i in range(grid.size):
        if owner[i] < 0:
            continue
        cx, cy = grid.center(*grid.col_row(i))
        smp = [kommun_idx.locate(cx + dx, cy + dy) for dx, dy in offsets]
        if max(smp) < 0:
            # Generalised outlines miss some islands and coastal hexes: take the nearest kommun with a sample
            # point within 3 hex radii, else the nearest centroid.
            best = None
            for rr in (1.0, 2.0, 3.0):
                cand = Counter()
                for k in range(12):
                    a = math.radians(30 * k)
                    j = kommun_idx.locate(cx + rr * HEX_RADIUS_KM * math.cos(a), cy + rr * HEX_RADIUS_KM * math.sin(a))
                    if j >= 0:
                        cand[j] += 1
                if cand:
                    best = cand.most_common(1)[0][0]
                    break
            if best is None:
                best = min(range(len(kommuner)), key=lambda j: math.dist(centroids[j], (cx, cy)))
            smp[0] = best
            nearest_used += 1
        county_samples[i] = smp
        valid = [k for k in smp if k >= 0]
        county[i] = smp[0] if smp[0] >= 0 else Counter(valid).most_common(1)[0][0]
        owner[i] = kommun_lan[county[i]]
    print(f"    {nearest_used} Swedish land hexes took the nearest kommun (outline gaps)")

    # Kommuner that own no hex: give each the hex nearest its centroid, so every kommun shows up on the map, close
    # to where it is (small island and inner-city kommuner: Solna, Sundbyberg, Lidingö...). Distance alone decides;
    # preferring a hex with one of the kommun's samples in it sent some 20-35 km off. A hex is only taken from a
    # kommun that keeps at least one other.
    for _ in range(3):
        n_owned = Counter(county)
        for j in range(len(kommuner)):
            if n_owned[j]:
                continue
            cand = [i for i in range(grid.size) if owner[i] >= 0 and n_owned[county[i]] >= 2]
            if not cand:
                continue
            i = min(cand, key=lambda i: math.dist(grid.center(*grid.col_row(i)), centroids[j]))
            n_owned[county[i]] -= 1
            n_owned[j] += 1
            county[i] = j
            owner[i] = kommun_lan[j]
            if j not in county_samples[i]:
                county_samples[i][0] = j
    # Keep islands apart from the mainland (see ISLAND_KOMMUNER).
    island = {j for j, k in enumerate(kommuner) if k["code"] in ISLAND_KOMMUNER}
    is_island = lambda i: county[i] in island
    cut = 0
    while True:
        n_owned = Counter(county)
        pairs = [(i, j) for i in range(grid.size) if owner[i] >= 0 and is_island(i)
                 for j in grid.neighbours(i) if owner[j] >= 0 and not is_island(j)]
        if not pairs:
            break
        i, j = pairs[0]
        # Drop the hex with less land, unless that would leave its kommun without a hex.
        drop = i if land_frac[i] < land_frac[j] else j
        if n_owned[county[drop]] <= 1:
            drop = j if drop == i else i
        water[drop] = OCEAN
        owner[drop] = WATER
        county[drop] = -1
        county_samples[drop] = []
        nmd_counts[drop] = None
        cut += 1
    print(f"    {cut} hexes turned to sea to keep Öland and Gotland islands")

    # ...and each island in one piece: a detached tip (Ölands norra udde, Hoburgen, Fårö) is joined to the main
    # part of its island by the shortest run of sea hexes that touches no mainland hex.
    from collections import deque

    def components(cells):
        seen, out = set(), []
        for c in cells:
            if c in seen:
                continue
            comp, q = [], deque([c])
            seen.add(c)
            while q:
                a = q.popleft()
                comp.append(a)
                for b in grid.neighbours(a):
                    if b in cells and b not in seen:
                        seen.add(b)
                        q.append(b)
            out.append(comp)
        return sorted(out, key=len, reverse=True)

    def touches_mainland(i):
        return any(owner[j] >= 0 and not is_island(j) for j in grid.neighbours(i))

    filled = 0
    for group in ({"0885", "0840"}, {"0980"}):
        ks = {j for j, k in enumerate(kommuner) if k["code"] in group}
        while True:
            comps = components({i for i in range(grid.size) if owner[i] >= 0 and county[i] in ks})
            if len(comps) < 2:
                break
            main, part = set(comps[0]), comps[1]
            # BFS from the detached part through sea hexes to the main part.
            prev = {c: None for c in part}
            q = deque(part)
            hit = None
            while q and hit is None:
                a = q.popleft()
                for b in grid.neighbours(a):
                    if b in prev:
                        continue
                    if b in main:
                        prev[b] = a
                        hit = b
                        break
                    if water[b] != LAND and owner[b] == WATER and not touches_mainland(b):
                        prev[b] = a
                        q.append(b)
            if hit is None:
                print(f"    could not join a detached part of {sorted(group)}")
                break
            a = prev[hit]
            while a is not None and a not in part:
                water[a] = LAND
                county[a] = county[part[0]]
                nmd_counts[a] = nmd_counts[part[0]]
                owner[a] = kommun_lan[county[a]]
                county_samples[a] = [county[a]] * 7
                filled += 1
                a = prev[a]
    print(f"    {filled} sea hexes turned to land to keep each island in one piece")

    missing = [kommuner[j]["code"] for j in range(len(kommuner)) if j not in set(county)]
    print(f"    {len(set(county)) - 1} of {len(kommuner)} kommuner own a hex; without one: {missing}")

    # --- elevation, water depth classes and relief -------------------------------------------------
    elev = [0] * grid.size
    relief = [FLAT] * grid.size
    elev_max = [0] * grid.size
    for i in range(grid.size):
        if water[i] == LAND:
            m, sd = mean_std(stats_land[i])
            if m is None:
                m, sd = mean_std(stats_all[i])
                m = None if m is None else max(m, 0.0)
            if m is None:
                continue
            elev[i] = round(m)
            top = max(samples_land[i]) if samples_land[i] else m
            relief[i] = classify_relief(max(m, 0.0), sd, top)
            if relief[i] in (HILLS, MOUNTAINS) and m < 500 and is_valley_floor(samples_land[i]):
                relief[i] -= 1
            if samples_land[i]:
                elev_max[i] = max(0, round(top))
        else:
            m, _ = mean_std(stats_all[i])
            if m is None:
                elev[i] = -100
            elif water[i] != LAKE and below_sea[i]:
                elev[i] = round(below_sum[i] / below_sea[i])
            else:
                elev[i] = min(round(m), 0)
            if water[i] == OCEAN:
                near_land = any(water[j] == LAND for j in grid.neighbours(i))
                water[i] = COAST if near_land or elev[i] > COAST_DEPTH_M else OCEAN
    print("    relief:", dict(Counter(relief[i] for i in range(grid.size) if owner[i] >= 0)))

    # --- land cover from NMD --------------------------------------------------------------------
    cover = [0] * grid.size
    pct = {k: [0] * grid.size for k in PCT_KEYS}
    for i in range(grid.size):
        counts = nmd_counts[i]
        if owner[i] < 0 or counts is None:
            continue
        lat = proj.inverse(*grid.center(*grid.col_row(i)))[1]
        alpine = elev[i] > treeline_m(lat)
        g = Counter()
        for code, n in counts.items():
            if code in NMD_CONIFER:
                g["conifer"] += n
            elif code in NMD_MIXED:
                g["mixed"] += n
            elif code in NMD_BROADLEAF:
                g["broadleaf"] += n
            elif code in NMD_DEVELOPED:
                g["developed"] += n
            elif code == NMD_CROP:
                g["crop"] += n
            elif code == NMD_WETLAND:
                g["wetland"] += n
            elif code == NMD_BARE:
                g["bare"] += n
            elif code == NMD_OPEN_VEG:
                g["shrub" if alpine else "pasture"] += n
        land = sum(g.values())
        if not land:
            continue
        forest = g["conifer"] + g["mixed"] + g["broadleaf"]
        shares = {"forest": forest, "crop": g["crop"], "pasture": g["pasture"], "grass": 0, "shrub": g["shrub"],
                  "wetland": g["wetland"], "developed": g["developed"]}
        for k, n in shares.items():
            pct[k][i] = round(100 * n / land)
        if pct["developed"][i] >= URBAN_MIN_PCT:
            cover[i] = URBAN_ID
            continue
        groups = {"forest": forest, "shrub": g["shrub"], "pasture": g["pasture"], "crop": g["crop"],
                  "wetland": g["wetland"], "bare": g["bare"]}
        best = max(groups, key=lambda k: groups[k])
        if groups[best] == 0:
            continue
        if best == "forest":
            cover[i] = FOREST_ID[max(("conifer", "mixed", "broadleaf"), key=lambda k: g[k])]
        elif best == "bare":
            cover[i] = ICE_ID if elev_max[i] >= 1700 else BARE_ID
        else:
            cover[i] = {"shrub": SCRUB_ID, "pasture": PASTURE_ID, "crop": CROP_ID, "wetland": WET_ID}[best]
    print("    cover:", dict(sorted(Counter(cover[i] for i in range(grid.size) if owner[i] >= 0).items())))

    # --- rivers ----------------------------------------------------------------------------------
    def on_land(pt):
        c = grid.cell_at(*pt)
        return c >= 0 and water[c] == LAND

    by_river: dict[tuple, list] = {}
    for r in ne["rivers"]:
        if r["rank"] > 10 or not r["name"]:
            continue
        line = [proj(lon, lat) for lon, lat in r["line"]]
        if (r.get("featurecla") or "").startswith("Lake Centerline"):
            parts = [run for p in clip_polyline(line, width, height) for run in land_runs(p, on_land)]
        else:
            parts = clip_polyline(line, width, height)
        by_river.setdefault((r["name"], r["rank"]), []).extend(parts)
    rivers = []
    for (name, rank), parts in by_river.items():
        for piece in join_lines(parts):
            if sum(math.dist(a, b) for a, b in zip(piece, piece[1:])) < 1.0:
                continue
            pts = simplify(piece, 2.0)
            if len(pts) >= 2:
                rivers.append({"name": name, "rank": rank, "pts": [round(v, 1) for p in pts for v in p]})

    cover_table = [{"id": 0, "key": "none", "name": "None", "rule": "Water, foreign land, or no NMD land samples."}] + [
        {"id": cid, "key": key, "name": name, "color": color, "nmd": codes, "rule": rule}
        for cid, key, name, color, codes, rule in COVER
    ]
    sv_names = {"none": "Ingen", "forest_deciduous": "Lövskog", "forest_evergreen": "Barrskog", "forest_mixed": "Blandskog",
                "scrub": "Fjällhed", "grassland": "Gräsmark", "pasture": "Bete och äng", "cropland": "Åkermark",
                "wetland": "Myr", "urban": "Tätort", "barren": "Kalfjäll", "ice": "Is och snö"}
    for c in cover_table:
        c["name_sv"] = sv_names[c["key"]]
    for row, sv in zip(RELIEF_TABLE, ("Slätt", "Kullar", "Berg", "Högfjäll")):
        row["name_sv"] = sv
    for row, sv in zip(WATER_TABLE, ("Land", "Hav", "Kusthav", "Sjö")):
        row["name_sv"] = sv
    tables = {
        "water": WATER_TABLE,
        "relief": RELIEF_TABLE,
        "cover": cover_table,
        "notes": {"water": WATER_NOTE, "relief": RELIEF_NOTE, "cover": COVER_NOTE},
    }
    states_out = [{"fips": s["code"], "abbr": s["abbr"], "name": short_lan(names.get(s["code"], s["name"])),
                   "full": names.get(s["code"], s["name"])} for s in lans]
    counties_out = [{"geoid": k["code"], "name": names.get(k["code"], k["code"])} for k in kommuner]
    write_web(
        "world.json",
        {
            "version": 2,
            "grid": grid.to_dict(),
            "width": round(width, 1),
            "height": round(height, 1),
            "margin": MARGIN_KM,
            "owner": owner,
            "county": county,
            "elev": elev,
            "elev_max": elev_max,
            "water": water,
            "relief": relief,
            "cover": cover,
            "pct": pct,
            "tables": tables,
            "states": states_out,
            "counties": counties_out,
            "rivers": rivers,
        },
    )
    save_interim(
        "_world",
        {
            "grid": grid.to_dict(),
            "projection": proj.to_dict(),
            "owner": owner,
            "county": county,
            "county_samples": county_samples,
            "states": [s["code"] for s in lans],
            "counties": [k["code"] for k in kommuner],
            "water": water,
            "cover": cover,
            "pct": pct,
        },
    )
