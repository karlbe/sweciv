"""Swedish kommun (municipality) outlines from SCB; län (county) membership comes from the kommun code."""

from __future__ import annotations

import io
import zipfile

from ..core.geo import TransverseMercator, read_dbf, read_shapefile_polygons
from ..core.source import Source, SourceInfo

URL = "https://www.scb.se/contentassets/3443fea3fa6640f7a57ea15d9a372d33/shape_svenska_260225.zip"
FILE = "shape_svenska_260225.zip"
INNER = "Kommun_Sweref99TM.zip"

# Official län codes, letters and names (SCB regional division). The letter is the traditional länsbokstav.
LAN = {
    "01": ("AB", "Stockholms län"), "03": ("C", "Uppsala län"), "04": ("D", "Södermanlands län"),
    "05": ("E", "Östergötlands län"), "06": ("F", "Jönköpings län"), "07": ("G", "Kronobergs län"),
    "08": ("H", "Kalmar län"), "09": ("I", "Gotlands län"), "10": ("K", "Blekinge län"),
    "12": ("M", "Skåne län"), "13": ("N", "Hallands län"), "14": ("O", "Västra Götalands län"),
    "17": ("S", "Värmlands län"), "18": ("T", "Örebro län"), "19": ("U", "Västmanlands län"),
    "20": ("W", "Dalarnas län"), "21": ("X", "Gävleborgs län"), "22": ("Y", "Västernorrlands län"),
    "23": ("Z", "Jämtlands län"), "24": ("AC", "Västerbottens län"), "25": ("BD", "Norrbottens län"),
}


class SeBoundaries(Source):
    info = SourceInfo(
        id="se_boundaries",
        title="Digitala gränser: kommuner (SWEREF 99 TM)",
        publisher="Statistics Sweden (SCB)",
        homepage="https://www.scb.se/hitta-statistik/regional-statistik-och-kartor/regionala-indelningar/digitala-granser/",
        license="Open data (SCB; boundaries from Lantmäteriet)",
        description="Generalised outlines of Sweden's 290 kommuner (municipalities). A hex belongs to the kommun "
        "under most of its sample points; län (counties) are groups of kommuner by the first two digits of the "
        "kommun code. Land and water come from NMD, not from these outlines.",
        used_for=["Kommun and län of every hex"],
    )

    def fetch(self, force=False):
        self.download(URL, FILE, force=force, expect_binary=True)

    def process(self):
        outer = zipfile.ZipFile(self.raw_dir / FILE)
        inner = zipfile.ZipFile(io.BytesIO(outer.read(INNER)))
        shp = inner.read(next(n for n in inner.namelist() if n.endswith(".shp")))
        dbf = inner.read(next(n for n in inner.namelist() if n.endswith(".dbf")))
        tm = TransverseMercator()
        kommuner = []
        for rec, rings in zip(read_dbf(dbf), read_shapefile_polygons(shp)):
            code = rec["KnKod"].zfill(4)
            ll = [[tuple(round(v, 5) for v in tm.inverse(e, n)) for e, n in r] for r in rings]
            kommuner.append({"code": code, "lan": code[:2], "name": rec["KnNamn"], "rings": ll})
        kommuner.sort(key=lambda k: k["code"])
        if len(kommuner) != 290:
            raise ValueError(f"expected 290 kommuner, got {len(kommuner)}")
        missing = {k["lan"] for k in kommuner} - set(LAN)
        if missing:
            raise ValueError(f"unknown län codes {missing}")
        print(f"    {len(kommuner)} kommuner in {len({k['lan'] for k in kommuner})} län, "
              f"{sum(len(r) for k in kommuner for r in k['rings'])} vertices")
        return {
            "vintage": "SCB digitala gränser 2026-02-25",
            "_files": [FILE],
            "lan": [{"code": c, "abbr": a, "name": n} for c, (a, n) in LAN.items()],
            "kommuner": kommuner,
        }
