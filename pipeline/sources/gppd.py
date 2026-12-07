"""WRI Global Power Plant Database: Swedish hydro and wind plants."""

from __future__ import annotations

import csv

from ..core.source import Source, SourceInfo

URL = ("https://raw.githubusercontent.com/wri/global-power-plant-database/master/output_database/"
       "global_power_plant_database.csv")
FILE = "global_power_plant_database.csv"


class Gppd(Source):
    info = SourceInfo(
        id="gppd",
        title="Global Power Plant Database v1.3",
        publisher="World Resources Institute (WRI)",
        homepage="https://datasets.wri.org/dataset/globalpowerplantdatabase",
        license="CC BY 4.0",
        description="Power plants with capacity, fuel and coordinates (last updated 2021). Used for Sweden's large "
        "hydro stations and wind farms. Its nuclear and fossil entries are out of date (closed reactors and plants "
        "are still listed), so nuclear plants on the map are curated separately.",
        used_for=["Hydroelectric stations", "Wind farms"],
    )

    def fetch(self, force=False):
        self.download(URL, FILE, force=force)

    def process(self):
        plants = []
        with open(self.raw_dir / FILE, encoding="utf-8", newline="") as f:
            for r in csv.DictReader(f):
                if r["country"] != "SWE":
                    continue
                plants.append({"name": r["name"].strip("​ ").strip(), "mw": float(r["capacity_mw"]),
                               "lat": float(r["latitude"]), "lon": float(r["longitude"]), "fuel": r["primary_fuel"],
                               "owner": r.get("owner") or None, "year": r.get("commissioning_year") or None})
        print(f"    {len(plants)} Swedish plants")
        return {"vintage": "GPPD v1.3 (2021)", "_files": [FILE], "plants": plants}
