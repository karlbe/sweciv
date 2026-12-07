"""SMHI fact pages for Sweden's seven large lakes: area, depth, volume and mean water level.

SMHI publishes these figures as web pages ("Fakta om Vänern" etc.), not as a data file, so the figures below are
transcribed from the pages. fetch() downloads each page and process() checks that every transcribed figure still
appears on its page (in SMHI's Swedish number format), so a typo, or a page that SMHI has revised, fails loudly
instead of reaching the map.
"""

from __future__ import annotations

import html
import re

from ..core.source import Source, SourceInfo

BASE = "https://www.smhi.se/kunskapsbanken/hydrologi/de-stora-sjoarna/"

# name: (page slug, mean area km², max depth m, mean depth m, volume km³, mean water level m a.s.l.,
#        height system, water-level period, catchment km²). As printed by SMHI (decimal point instead of comma).
LAKES = {
    "Vänern": ("fakta-om-vanern", 5450, 106, 27, 153, 44.33, "RH1900", "1939–2025", 46830),
    "Vättern": ("fakta-om-vattern", 1886, 120, 40, 73.5, 88.51, "RH1900", "1959–2025", 6376),
    "Mälaren": ("fakta-om-malaren", 1073, 66, 12.8, 14.3, 0.86, "RH2000", "1968–2025", 22600),
    "Hjälmaren": ("fakta-om-hjalmaren", 464, 22, 6, 3.0, 21.83, "RH1900", "1988–2025", 3806),
    "Storsjön": ("fakta-om-storsjon", 458, 74, 17.3, 8.0, 292.31, "RH1900", "1940–2025", 12064),
    "Siljan": ("fakta-om-siljan", 293, 134, 27.8, 8.1, 161.18, "RH1900", "1964–2024", 11967),
    "Torneträsk": ("fakta-om-tornetrask", 331, 168, 51.8, 17.1, 341.32, "RH1900", "1918–2025", 3348),
}
FIELDS = ["area_km2", "max_depth_m", "mean_depth_m", "volume_km3", "level_m", "height_system", "level_period",
          "catchment_km2"]


def _sv(v) -> str:
    """A figure as SMHI prints it, with spaces removed: 73.5 -> '73,5', 46830 -> '46830'."""
    return str(v).replace(".", ",")


class SmhiLakes(Source):
    info = SourceInfo(
        id="smhi_lakes",
        title="Fakta om de stora sjöarna (Vänern, Vättern, Mälaren, Hjälmaren, Storsjön, Siljan, Torneträsk)",
        publisher="SMHI (Swedish Meteorological and Hydrological Institute)",
        homepage="https://www.smhi.se/kunskapsbanken/hydrologi/de-stora-sjoarna",
        license="CC BY 4.0 SE (SMHI open data)",
        description="SMHI's fact pages for the seven large lakes: mean area (computed from Lantmäteriet maps), "
        "maximum and mean depth, volume, mean water level and catchment area. Transcribed from the pages; every "
        "figure is checked against the downloaded page when the data is built.",
        used_for=["Lake fact boxes (area, depth, volume, water level)"],
    )

    def fetch(self, force=False):
        for slug, *_ in LAKES.values():
            self.download(BASE + slug, f"{slug}.html", force=force)

    def process(self):
        lakes, missing = {}, []
        for name, (slug, *vals) in LAKES.items():
            raw = (self.raw_dir / f"{slug}.html").read_text(encoding="utf-8", errors="replace")
            text = html.unescape(re.sub(r"<[^>]+>", " ", raw))
            flat = re.sub(r"[\s   ]+", "", text)  # "46 830" -> "46830"
            rec = dict(zip(FIELDS, vals))
            for key in ("area_km2", "max_depth_m", "mean_depth_m", "volume_km3", "level_m", "catchment_km2"):
                if _sv(rec[key]) not in flat:
                    missing.append(f"{name} {key}={_sv(rec[key])}")
            rec["url"] = BASE + slug
            lakes[name] = rec
        if missing:
            raise SystemExit("smhi_lakes: figures not found on SMHI's pages (revised?): " + ", ".join(missing))
        print(f"    {len(lakes)} lakes, every figure found on its SMHI page")
        return {"vintage": "SMHI 2026", "_files": [f"{v[0]}.html" for v in LAKES.values()], "lakes": lakes}
