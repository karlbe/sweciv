"""Nationella Marktäckedata (NMD) 2018, the Swedish national land-cover map, sampled via the agency's WMS.

NMD is a 10 m raster in SWEREF 99 TM. Naturvårdsverket's GeoServer renders it with a fixed colour map (one exact
colour per class, published as the layer legend), so a nearest-neighbour PNG at 500 m pixels decodes back to class
codes: every pixel is one 10 m NMD pixel picked on a 500 m lattice, an unbiased sample of the classes around it.
"""

from __future__ import annotations

import json
import struct
import zlib

from ..core.source import Source, SourceInfo

LAYER = "lc-nmd:LC.LandCoverRaster.Bas.2018"  # the 2023 v2 layer still has gaps in the mountains
WMS = "https://geodata.naturvardsverket.se/geoserver/ows"
PIXEL_M = 500
TILE_PX = 1000
E0, N1 = 208000, 7672000  # top-left corner of the sampled window (SWEREF 99 TM metres)
TILES_E, TILES_N = 2, 4  # 1000 km × 2000 km: the whole layer extent (E 208-921 km, N 6091-7671 km)
LEGEND_FILE = "legend_nmd2018.json"

# NMD class code -> one character in the interim raster. "." = no data (outside Sweden).
CHARS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"


def _url_tile(tx: int, ty: int) -> str:
    e0 = E0 + tx * TILE_PX * PIXEL_M
    n1 = N1 - ty * TILE_PX * PIXEL_M
    bbox = f"{e0},{n1 - TILE_PX * PIXEL_M},{e0 + TILE_PX * PIXEL_M},{n1}"
    return (
        f"{WMS}?service=WMS&version=1.1.1&request=GetMap&layers={LAYER}&styles=&srs=EPSG:3006"
        f"&bbox={bbox}&width={TILE_PX}&height={TILE_PX}&format=image/png&format_options=antialiasing:off"
    )


def decode_png(data: bytes) -> tuple[int, int, list[str], bytes]:
    """8-bit palette PNG -> (width, height, palette as RRGGBB hex, index bytes row-major). Stdlib only."""
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError("not a PNG")
    p, idat, pal = 8, [], []
    w = h = 0
    while p < len(data):
        n, t = struct.unpack(">I4s", data[p:p + 8])
        chunk = data[p + 8:p + 8 + n]
        if t == b"IHDR":
            w, h, depth, ctype, _, _, interlace = struct.unpack(">IIBBBBB", chunk)
            if depth != 8 or ctype != 3 or interlace:
                raise ValueError(f"unsupported PNG: depth {depth}, colour type {ctype}, interlace {interlace}")
        elif t == b"PLTE":
            pal = [chunk[i:i + 3].hex().upper() for i in range(0, n, 3)]
        elif t == b"IDAT":
            idat.append(chunk)
        p += 12 + n
    raw = zlib.decompress(b"".join(idat))
    out = bytearray(w * h)
    prev = bytearray(w)
    stride = w + 1
    for r in range(h):
        f = raw[r * stride]
        line = bytearray(raw[r * stride + 1:(r + 1) * stride])
        if f == 1:
            for i in range(1, w):
                line[i] = (line[i] + line[i - 1]) & 255
        elif f == 2:
            line = bytearray((a + b) & 255 for a, b in zip(line, prev))
        elif f == 3:
            for i in range(w):
                left = line[i - 1] if i else 0
                line[i] = (line[i] + ((left + prev[i]) >> 1)) & 255
        elif f == 4:
            for i in range(w):
                a = line[i - 1] if i else 0
                b, c = prev[i], prev[i - 1] if i else 0
                pa, pb, pc = abs(b - c), abs(a - c), abs(a + b - 2 * c)
                pr = a if pa <= pb and pa <= pc else b if pb <= pc else c
                line[i] = (line[i] + pr) & 255
        out[r * w:(r + 1) * w] = line
        prev = line
    return w, h, pal, bytes(out)


class Nmd(Source):
    info = SourceInfo(
        id="nmd",
        title="Nationella Marktäckedata (NMD) 2018, basskikt",
        publisher="Naturvårdsverket (Swedish Environmental Protection Agency)",
        homepage="https://www.naturvardsverket.se/verktyg-och-tjanster/kartor-och-karttjanster/nationella-marktackedata/",
        license="CC0 (open data)",
        description="The national land-cover map of Sweden (10 m pixels, satellite imagery and airborne laser data), "
        "read through the agency's WMS as 500 m nearest-neighbour samples in SWEREF 99 TM and decoded back to class "
        "codes with the published legend. Each hex's biome (conifer, mixed or broadleaf forest, farmland, heath, mire, "
        "bare mountain, built-up land) and its land-cover shares come from about 500 samples inside it. Lakes and sea "
        "come from the same raster.",
        used_for=["Hex land cover (biomes)", "Forest / farmland / built-up shares", "Lakes and coastline"],
    )

    def fetch(self, force=False):
        self.download(
            f"{WMS}?service=WMS&version=1.3.0&request=GetLegendGraphic&format=application/json&layer={LAYER}",
            LEGEND_FILE, force=force,
        )
        for ty in range(TILES_N):
            for tx in range(TILES_E):
                self.download(_url_tile(tx, ty), f"tile2018_{PIXEL_M}m_{tx}_{ty}.png", force=force, expect_binary=True)

    def process(self):
        legend = json.loads((self.raw_dir / LEGEND_FILE).read_text(encoding="utf-8"))
        entries = legend["Legend"][0]["rules"][0]["symbolizers"][0]["Raster"]["colormap"]["entries"]
        classes, by_colour = {}, {}
        for e in entries:
            code = int(e["quantity"])
            classes[code] = e["label"].split(" ", 1)[1] if " " in e["label"] else e["label"]
            by_colour.setdefault(e["color"].lstrip("#").upper(), code)  # 200 and 224 share a colour: both open mire
        codes = sorted(classes)
        char_of = {c: CHARS[k] for k, c in enumerate(codes)}
        W, H = TILES_E * TILE_PX, TILES_N * TILE_PX
        rows = [[] for _ in range(H)]
        files, unknown = [LEGEND_FILE], {}
        for ty in range(TILES_N):
            for tx in range(TILES_E):
                rel = f"tile2018_{PIXEL_M}m_{tx}_{ty}.png"
                files.append(rel)
                w, h, pal, px = decode_png((self.raw_dir / rel).read_bytes())
                if (w, h) != (TILE_PX, TILE_PX):
                    raise ValueError(f"{rel}: unexpected size {w}x{h}")
                lut = []
                for col in pal:
                    code = by_colour.get(col)
                    if code is None and col not in ("FFFFFF", "000000"):
                        unknown[col] = unknown.get(col, 0) + 1
                    lut.append(char_of[code] if code is not None else ".")
                for r in range(h):
                    rows[ty * TILE_PX + r].append("".join(lut[b] for b in px[r * w:(r + 1) * w]))
        rows = ["".join(r) for r in rows]
        if unknown:
            print(f"    warning: palette colours not in the legend, treated as no data: {unknown}")
        counts = {}
        for r in rows:
            for ch in set(r):
                counts[ch] = counts.get(ch, 0) + r.count(ch)
        print(f"    {W}x{H} samples; {counts.get('.', 0) / (W * H):.0%} outside NMD")
        return {
            "vintage": "NMD 2018 basskikt, sampled every 500 m",
            "_files": files,
            "crs": "EPSG:3006",
            # Pixel CENTRE of column 0 / row 0 and the pixel size, in metres (rows go south).
            "x0": E0 + PIXEL_M / 2, "dx": PIXEL_M,
            "y0": N1 - PIXEL_M / 2, "dy": -PIXEL_M,
            "cols": W, "rows_n": H,
            "legend": {char_of[c]: c for c in codes},
            "classes": {str(c): classes[c] for c in codes},
            "rows": rows,
        }
