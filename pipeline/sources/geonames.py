"""GeoNames populated places in Sweden: names and positions of towns, used to place city banners."""

from __future__ import annotations

import io
import zipfile

from ..core.source import Source, SourceInfo

URL = "https://download.geonames.org/export/dump/SE.zip"
FILE = "SE.zip"


class GeoNames(Source):
    info = SourceInfo(
        id="geonames",
        title="GeoNames gazetteer: Sweden",
        publisher="GeoNames",
        homepage="https://www.geonames.org/",
        license="CC BY 4.0 (GeoNames)",
        description="Populated places in Sweden with coordinates. Each city banner sits on the largest place of its "
        "kommun (by GeoNames population) and takes its name; populations shown on the map come from SCB, not GeoNames.",
        used_for=["City banner positions and names", "Names of the lakes Natural Earth leaves unnamed"],
    )

    def fetch(self, force=False):
        self.download(URL, FILE, force=force, expect_binary=True)

    def process(self):
        z = zipfile.ZipFile(self.raw_dir / FILE)
        places, lakes = [], []
        with z.open("SE.txt") as f:
            for line in io.TextIOWrapper(f, encoding="utf-8"):
                p = line.rstrip("\n").split("\t")
                if p[7] == "LK":  # lakes: names for the few lake hexes Natural Earth leaves unnamed
                    lakes.append({"name": p[1], "lat": float(p[4]), "lon": float(p[5])})
                    continue
                if p[6] != "P":
                    continue
                pop = int(p[14] or 0)
                if pop < 200 and p[7] not in ("PPLA", "PPLA2", "PPLC"):
                    continue
                places.append({"name": p[1], "lat": float(p[4]), "lon": float(p[5]), "code": p[7],
                               "pop": pop, "admin2": p[11]})
        print(f"    {len(places)} populated places, {len(lakes)} lakes")
        return {"vintage": "GeoNames SE dump", "_files": [FILE], "places": places, "lakes": lakes}
