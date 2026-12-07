"""Small, dependency-free geometry helpers.

Everything on the map lives in "map km": an Albers equal-area projection fitted to
Sweden (standard parallels 57.5 and 66.5 N, central meridian 16.5 E), shifted so the top-left of the map is (0, 0) and y points *down*
(like screen coordinates). Both the hex grid and the browser use this space.
"""

from __future__ import annotations

import json
import math
import xml.etree.ElementTree as ET
from collections import defaultdict
from dataclasses import dataclass
from typing import IO, Iterable, Iterator

R_EARTH_KM = 6371.0088


class Albers:
    """Albers equal-area conic, parameters fitted to Sweden."""

    def __init__(self, lat1=57.5, lat2=66.5, lat0=62.0, lon0=16.5):
        p1, p2, p0 = map(math.radians, (lat1, lat2, lat0))
        self.lon0 = math.radians(lon0)
        self.n = (math.sin(p1) + math.sin(p2)) / 2
        self.c = math.cos(p1) ** 2 + 2 * self.n * math.sin(p1)
        self.rho0 = R_EARTH_KM * math.sqrt(self.c - 2 * self.n * math.sin(p0)) / self.n

    def __call__(self, lon: float, lat: float) -> tuple[float, float]:
        rho = R_EARTH_KM * math.sqrt(self.c - 2 * self.n * math.sin(math.radians(lat))) / self.n
        theta = self.n * (math.radians(lon) - self.lon0)
        return rho * math.sin(theta), self.rho0 - rho * math.cos(theta)

    def inverse(self, x: float, y: float) -> tuple[float, float]:
        """Albers km → (lon, lat)."""
        dy = self.rho0 - y
        rho = math.hypot(x, dy)
        theta = math.atan2(x, dy)
        s = (self.c - (rho * self.n / R_EARTH_KM) ** 2) / (2 * self.n)
        return math.degrees(self.lon0 + theta / self.n), math.degrees(math.asin(max(-1.0, min(1.0, s))))


class AlbersEllipsoid:
    """Ellipsoidal Albers equal-area (Snyder 1987, eqs. 14-3..14-6), output in metres.

    Defaults are EPSG:5070 (NAD83 / Conus Albers): GRS80, lat0 23, lon0 -96,
    standard parallels 29.5 and 45.5. Used to look up rasters such as NLCD.
    """

    def __init__(self, lat1=29.5, lat2=45.5, lat0=23.0, lon0=-96.0, a=6378137.0, inv_f=298.257222101):
        f = 1 / inv_f
        self.a = a
        self.e2 = f * (2 - f)
        self.e = math.sqrt(self.e2)
        self.lon0 = math.radians(lon0)
        p1, p2, p0 = map(math.radians, (lat1, lat2, lat0))
        m1, m2 = self._m(p1), self._m(p2)
        q1, q2, q0 = self._q(p1), self._q(p2), self._q(p0)
        self.n = (m1 * m1 - m2 * m2) / (q2 - q1)
        self.c = m1 * m1 + self.n * q1
        self.rho0 = a * math.sqrt(self.c - self.n * q0) / self.n

    def _m(self, phi: float) -> float:
        s = math.sin(phi)
        return math.cos(phi) / math.sqrt(1 - self.e2 * s * s)

    def _q(self, phi: float) -> float:
        s, e = math.sin(phi), self.e
        return (1 - self.e2) * (s / (1 - self.e2 * s * s) - math.log((1 - e * s) / (1 + e * s)) / (2 * e))

    def __call__(self, lon: float, lat: float) -> tuple[float, float]:
        rho = self.a * math.sqrt(self.c - self.n * self._q(math.radians(lat))) / self.n
        theta = self.n * (math.radians(lon) - self.lon0)
        return rho * math.sin(theta), self.rho0 - rho * math.cos(theta)


class TransverseMercator:
    """Gauss-Krueger transverse mercator on GRS80, output in metres (E, N).

    Defaults are SWEREF 99 TM (EPSG:3006), the grid of Swedish national data such as NMD land cover.
    Formulas after Lantmateriet, "Gauss conformal projection (Transverse Mercator)", Krueger's series.
    """

    def __init__(self, lon0=15.0, k0=0.9996, fn=0.0, fe=500000.0, a=6378137.0, inv_f=298.257222101):
        f = 1 / inv_f
        self.lon0, self.k0, self.fn, self.fe = math.radians(lon0), k0, fn, fe
        e2 = f * (2 - f)
        n = f / (2 - f)
        self.ahat = a / (1 + n) * (1 + n * n / 4 + n ** 4 / 64)
        self.A = e2
        self.B = (5 * e2 * e2 - e2 ** 3) / 6
        self.C = (104 * e2 ** 3 - 45 * e2 ** 4) / 120
        self.D = 1237 * e2 ** 4 / 1260
        self.b = (n / 2 - 2 * n * n / 3 + 5 * n ** 3 / 16 + 41 * n ** 4 / 180,
                  13 * n * n / 48 - 3 * n ** 3 / 5 + 557 * n ** 4 / 1440,
                  61 * n ** 3 / 240 - 103 * n ** 4 / 140,
                  49561 * n ** 4 / 161280)

    def __call__(self, lon: float, lat: float) -> tuple[float, float]:
        phi, lam = math.radians(lat), math.radians(lon)
        s2 = math.sin(phi) ** 2
        conf = phi - math.sin(phi) * math.cos(phi) * (self.A + self.B * s2 + self.C * s2 * s2 + self.D * s2 ** 3)
        dl = lam - self.lon0
        xi = math.atan(math.tan(conf) / math.cos(dl))
        eta = math.atanh(math.cos(conf) * math.sin(dl))
        x, y = xi, eta
        for j, bj in enumerate(self.b, start=1):
            x += bj * math.sin(2 * j * xi) * math.cosh(2 * j * eta)
            y += bj * math.cos(2 * j * xi) * math.sinh(2 * j * eta)
        return self.k0 * self.ahat * y + self.fe, self.k0 * self.ahat * x + self.fn

    def inverse(self, e: float, n: float) -> tuple[float, float]:
        """(E, N) metres → (lon, lat) degrees."""
        if not hasattr(self, "_d"):
            f = 1 / 298.257222101
            m = f / (2 - f)
            e2 = f * (2 - f)
            self._d = (m / 2 - 2 * m * m / 3 + 37 * m ** 3 / 96 - m ** 4 / 360,
                       m * m / 48 + m ** 3 / 15 - 437 * m ** 4 / 1440,
                       17 * m ** 3 / 480 - 37 * m ** 4 / 840,
                       4397 * m ** 4 / 161280)
            self._As = e2 + e2 ** 2 + e2 ** 3 + e2 ** 4
            self._Bs = -(7 * e2 ** 2 + 17 * e2 ** 3 + 30 * e2 ** 4) / 6
            self._Cs = (224 * e2 ** 3 + 889 * e2 ** 4) / 120
            self._Ds = -(4279 * e2 ** 4) / 1260
        xi = (n - self.fn) / (self.k0 * self.ahat)
        eta = (e - self.fe) / (self.k0 * self.ahat)
        xp, yp = xi, eta
        for j, dj in enumerate(self._d, start=1):
            xp -= dj * math.sin(2 * j * xi) * math.cosh(2 * j * eta)
            yp -= dj * math.cos(2 * j * xi) * math.sinh(2 * j * eta)
        conf = math.asin(math.sin(xp) / math.cosh(yp))
        dl = math.atan(math.sinh(yp) / math.cos(xp))
        s2 = math.sin(conf) ** 2
        phi = conf + math.sin(conf) * math.cos(conf) * (self._As + self._Bs * s2 + self._Cs * s2 * s2 + self._Ds * s2 ** 3)
        return math.degrees(self.lon0 + dl), math.degrees(phi)


def read_shapefile_polygons(shp: bytes) -> list[list[list[tuple[float, float]]]]:
    """Rings of every record of an ESRI polygon shapefile (type 5), in file order. Stdlib only."""
    import struct

    out, p = [], 100
    while p < len(shp):
        _, clen = struct.unpack(">2i", shp[p:p + 8])
        body = shp[p + 8:p + 8 + clen * 2]
        p += 8 + clen * 2
        stype = struct.unpack("<i", body[:4])[0]
        if stype == 0:
            out.append([])
            continue
        if stype not in (5, 15, 25):
            raise ValueError(f"shape type {stype} is not a polygon")
        nparts, npts = struct.unpack("<2i", body[36:44])
        parts = list(struct.unpack(f"<{nparts}i", body[44:44 + 4 * nparts])) + [npts]
        base = 44 + 4 * nparts
        pts = [struct.unpack("<2d", body[base + 16 * k:base + 16 * k + 16]) for k in range(npts)]
        out.append([pts[parts[k]:parts[k + 1]] for k in range(nparts)])
    return out


def read_dbf(dbf: bytes, encoding: str = "latin-1") -> list[dict]:
    """Records of a dBASE III table as dicts of stripped strings."""
    import struct

    nrec, hlen, rlen = struct.unpack("<IHH", dbf[4:12])
    fields, p = [], 32
    while dbf[p] != 0x0D:
        name = dbf[p:p + 11].split(b"\0")[0].decode("ascii")
        fields.append((name, dbf[p + 16]))
        p += 32
    rows = []
    for r in range(nrec):
        rec = dbf[hlen + r * rlen: hlen + (r + 1) * rlen]
        pos, row = 1, {}
        for name, ln in fields:
            row[name] = rec[pos:pos + ln].decode(encoding).strip()
            pos += ln
        rows.append(row)
    return rows


@dataclass
class MapProjection:
    """lon/lat → map km (origin top-left, y down)."""

    min_x: float
    max_y: float
    margin: float

    def __post_init__(self):
        self._albers = Albers()

    def __call__(self, lon: float, lat: float) -> tuple[float, float]:
        x, y = self._albers(lon, lat)
        return x - self.min_x + self.margin, self.max_y - y + self.margin

    def inverse(self, x: float, y: float) -> tuple[float, float]:
        """map km → (lon, lat)."""
        return self._albers.inverse(x + self.min_x - self.margin, self.max_y + self.margin - y)

    def to_dict(self) -> dict:
        return {"min_x": self.min_x, "max_y": self.max_y, "margin": self.margin}


def ring_contains(ring: list[tuple[float, float]], x: float, y: float) -> bool:
    inside = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i]
        xj, yj = ring[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


class Shape:
    """A (multi)polygon as a bag of rings; even-odd rule handles holes."""

    def __init__(self, rings: Iterable[list[tuple[float, float]]]):
        self.rings = [r for r in rings if len(r) >= 3]
        xs = [p[0] for r in self.rings for p in r] or [0]
        ys = [p[1] for r in self.rings for p in r] or [0]
        self.bbox = (min(xs), min(ys), max(xs), max(ys))

    def contains(self, x: float, y: float) -> bool:
        x0, y0, x1, y1 = self.bbox
        if x < x0 or x > x1 or y < y0 or y > y1:
            return False
        inside = False
        for r in self.rings:
            if ring_contains(r, x, y):
                inside = not inside
        return inside


class ShapeIndex:
    """Bucket shapes by coarse grid square so point lookups only test a few shapes."""

    def __init__(self, shapes: list[Shape], cell_km: float = 100.0):
        self.shapes = shapes
        self.cell = cell_km
        self.buckets: dict[tuple[int, int], list[int]] = defaultdict(list)
        for k, s in enumerate(shapes):
            x0, y0, x1, y1 = s.bbox
            for gx in range(int(x0 // cell_km), int(x1 // cell_km) + 1):
                for gy in range(int(y0 // cell_km), int(y1 // cell_km) + 1):
                    self.buckets[(gx, gy)].append(k)

    def locate(self, x: float, y: float) -> int:
        for k in self.buckets.get((int(x // self.cell), int(y // self.cell)), ()):
            if self.shapes[k].contains(x, y):
                return k
        return -1


# --- file formats -----------------------------------------------------------

KML_NS = "{http://www.opengis.net/kml/2.2}"


def read_kml_placemarks(fileobj: IO[bytes]) -> Iterator[tuple[dict, list[list[tuple[float, float]]]]]:
    """Yield (properties, rings) for each Placemark in a Census cartographic KML."""
    for _, el in ET.iterparse(fileobj):
        if el.tag != KML_NS + "Placemark":
            continue
        props = {sd.get("name"): (sd.text or "") for sd in el.iter(KML_NS + "SimpleData")}
        rings = []
        for coords in el.iter(KML_NS + "coordinates"):
            pts = []
            for tok in (coords.text or "").split():
                lon, lat = tok.split(",")[:2]
                pts.append((round(float(lon), 5), round(float(lat), 5)))
            rings.append(pts)
        yield props, rings
        el.clear()


def geojson_rings(geom: dict) -> list[list[tuple[float, float]]]:
    t, c = geom["type"], geom["coordinates"]
    polys = [c] if t == "Polygon" else c if t == "MultiPolygon" else []
    return [[(round(x, 5), round(y, 5)) for x, y, *_ in ring] for poly in polys for ring in poly]


def geojson_lines(geom: dict) -> list[list[tuple[float, float]]]:
    t, c = geom["type"], geom["coordinates"]
    lines = [c] if t == "LineString" else c if t == "MultiLineString" else []
    return [[(round(x, 5), round(y, 5)) for x, y, *_ in line] for line in lines]


def load_geojson(path) -> list[dict]:
    with open(path, encoding="utf-8") as f:
        return json.load(f)["features"]


def bbox_intersects(points: Iterable[tuple[float, float]], bbox: tuple[float, float, float, float]) -> bool:
    x0, y0, x1, y1 = bbox
    return any(x0 <= x <= x1 and y0 <= y <= y1 for x, y in points)
