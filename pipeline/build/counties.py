"""counties.json: one row per kommun (the contracts call them counties), column-oriented.

Values are the same kommun figures the lenses spread over hexes (lenses.kommun_metrics), plus land shares from the
hex map, the kommun's city (cities.json id) and a representative hex.
"""

from __future__ import annotations

import json
import math
from collections import Counter

from ..core.hexgrid import HexGrid
from ..core.paths import WEB_DATA
from ..core.store import load_interim, load_interim_payload, write_web
from .lenses import ELECTION_YEAR, PARTIES, kommun_metrics

REQUIRES = ["_world", "scb", "cities.json", "lenses.json"]
PRODUCES = ["counties.json"]


def F(key, label, fmt, unit, higher_is="neutral", source="scb", description="", label_sv=None, unit_sv=None,
      description_sv=None):
    f = {"key": key, "label": label, "format": fmt, "unit": unit, "higher_is": higher_is, "source": source,
         "description": description}
    if label_sv:
        f["label_sv"] = label_sv
    if unit_sv:
        f["unit_sv"] = unit_sv
    if description_sv:
        f["description_sv"] = description_sv
    return f


FIELDS = [
    F("geoid", "Kommun code", "text", "", label_sv="Kommunkod"),
    F("name", "Kommun", "text", "", label_sv="Kommun"),
    F("state", "Län", "text", "", label_sv="Län", description="Län letter (AB = Stockholm ... BD = Norrbotten)."),
    F("population", "Population", "int", "people", description="Residents on 31 December (SCB).",
      label_sv="Folkmängd", unit_sv="invånare", description_sv="Folkmängd 31 december (SCB)."),
    F("land_km2", "Land area", "km2", "km²", description="Land area (SCB).", label_sv="Landareal"),
    F("density", "Density", "float", "people / km²", description="Residents per km² of land.",
      label_sv="Täthet", unit_sv="invånare / km²", description_sv="Invånare per km² land."),
    F("growth", "Growth", "pct", "change since 2020", description="Population change since 31 December 2020.",
      label_sv="Tillväxt", unit_sv="förändring sedan 2020", description_sv="Befolkningsförändring sedan 31 december 2020."),
    F("age", "Mean age", "years", "years", description="Mean age of residents.", label_sv="Medelålder", unit_sv="år"),
    F("elderly", "Over 65", "pct", "share of residents", description="Residents aged 65 or older.",
      label_sv="Över 65", unit_sv="andel av invånarna", description_sv="Invånare 65 år eller äldre."),
    F("foreign_born", "Born abroad", "pct", "share of residents", description="Residents born outside Sweden.",
      label_sv="Utrikes födda", unit_sv="andel av invånarna", description_sv="Invånare födda utanför Sverige."),
    F("income", "Median income", "sek", "SEK / year", "good",
      description="Median earned income (sammanräknad förvärvsinkomst), residents 20-64.",
      label_sv="Medianinkomst", unit_sv="kr / år", description_sv="Median av sammanräknad förvärvsinkomst, 20-64 år."),
    F("disp_income", "Disposable income", "sek", "SEK / year", "good",
      description="Median disposable income per consumption unit.",
      label_sv="Disponibel inkomst", unit_sv="kr / år", description_sv="Median disponibel inkomst per konsumtionsenhet."),
    F("home", "House price", "sek", "SEK", description="Mean purchase price of a permanent detached house.",
      label_sv="Villapris", unit_sv="kr", description_sv="Genomsnittligt köpepris för permanentsmåhus."),
    F("unemployment", "Unemployment", "pct", "share of 20-64", "bad",
      description="Registered unemployed or in a programme, share of residents 20-64 (SCB BAS).",
      label_sv="Arbetslöshet", unit_sv="andel av 20-64 år",
      description_sv="Inskrivna arbetslösa eller i program, andel av invånare 20-64 år (SCB BAS)."),
    F("gdp_per_capita", "GDP per resident", "sek", "SEK", "good",
      description="Gross regional product per resident (counted where the work is done).",
      label_sv="BRP per invånare", unit_sv="kr", description_sv="Bruttoregionprodukt per invånare (räknas där arbetet utförs)."),
    F("higher_ed", "Higher education", "pct", "share of 25-64", "good",
      description="Residents 25-64 with at least three years of post-secondary education.",
      label_sv="Högre utbildning", unit_sv="andel av 25-64 år",
      description_sv="Invånare 25-64 år med minst treårig eftergymnasial utbildning."),
    F("homeownership", "Owner-occupied", "pct", "share of residents",
      description="Residents in an owned home or bostadsrätt.", label_sv="Ägt boende", unit_sv="andel av invånarna",
      description_sv="Invånare i äganderätt eller bostadsrätt."),
    F("rental", "Renting", "pct", "share of residents", description="Residents in a rental (hyresrätt).",
      label_sv="Hyresrätt", unit_sv="andel av invånarna", description_sv="Invånare som bor i hyresrätt."),
    F("out_commute", "Out-commuting", "pct", "share of employed",
      description="Employed residents working in another kommun.", label_sv="Utpendling",
      unit_sv="andel av förvärvsarbetande", description_sv="Förvärvsarbetande invånare som arbetar i en annan kommun."),
    F("turnout", "Turnout", "pct", f"share of voters, {ELECTION_YEAR}", "good",
      description=f"Turnout in the {ELECTION_YEAR} Riksdag election.", label_sv="Valdeltagande",
      unit_sv=f"andel röstberättigade, {ELECTION_YEAR}", description_sv=f"Valdeltagande i riksdagsvalet {ELECTION_YEAR}."),
    *[F(f"party_{p['id']}", p["name"], "pct", f"share of votes, {ELECTION_YEAR}",
        description=f"Vote share in the {ELECTION_YEAR} Riksdag election.", label_sv=p["name_sv"],
        unit_sv=f"andel av rösterna, {ELECTION_YEAR}", description_sv=f"Röstandel i riksdagsvalet {ELECTION_YEAR}.")
      for p in PARTIES],
    F("largest_party", "Largest party", "text", "", description=f"Party with the most votes, {ELECTION_YEAR}.",
      label_sv="Största parti", description_sv=f"Partiet med flest röster, {ELECTION_YEAR}."),
    F("forest", "Forest", "pct", "share of land", source="nmd", label_sv="Skog", unit_sv="andel av marken"),
    F("crop", "Farmland", "pct", "share of land", source="nmd", label_sv="Åkermark", unit_sv="andel av marken"),
    F("developed", "Built-up", "pct", "share of land", source="nmd", label_sv="Bebyggd mark", unit_sv="andel av marken"),
    F("cbsa", "Map kommun", "text", "", description="The cities.json id of the kommun's place on the map (its metropolitan "
      "area, or itself).", label_sv="Kartans kommun", description_sv="Id i cities.json för kommunens plats på kartan "
      "(dess storstadsområde, eller kommunen själv)."),
    F("cell", "Hex", "int", "", description="A representative hex of the kommun.", label_sv="Hex"),
]


def build() -> None:
    world = load_interim("_world")
    payload = load_interim_payload("scb")
    scb = payload["data"]
    lan_abbr = {s["code"]: s["abbr"] for s in load_interim("se_boundaries")["lan"]}
    cities = json.loads((WEB_DATA / "cities.json").read_text(encoding="utf-8"))
    city_of = {k: c["id"] for c in cities for k in c["counties"]}
    grid = HexGrid(**world["grid"])
    owner, county, pct, samples = world["owner"], world["county"], world["pct"], world["county_samples"]

    # Land shares: mean of hex shares over the kommun's sample points.
    acc = {k: Counter() for k in ("forest", "crop", "developed")}
    hits = Counter()
    for i, s in enumerate(samples):
        if owner[i] < 0 or not world["cover"][i]:
            continue
        for k in s:
            if k < 0:
                continue
            hits[k] += 1
            for key in acc:
                acc[key][k] += pct[key][i]

    rows = []
    for k, code in enumerate(world["counties"]):
        m = kommun_metrics(scb["regions"][code])
        cells = [i for i, c in enumerate(county) if c == k]
        if cells:
            cx = sum(grid.center(*grid.col_row(i))[0] for i in cells) / len(cells)
            cy = sum(grid.center(*grid.col_row(i))[1] for i in cells) / len(cells)
            cell = min(cells, key=lambda i: math.dist(grid.center(*grid.col_row(i)), (cx, cy)))
        else:
            cell = None
        row = {
            "geoid": code, "name": scb["names"][code], "state": lan_abbr[code[:2]],
            **{f["key"]: m.get(f["key"]) for f in FIELDS if f["key"] in m},
            "forest": round(acc["forest"][k] / hits[k] / 100, 3) if hits[k] else None,
            "crop": round(acc["crop"][k] / hits[k] / 100, 3) if hits[k] else None,
            "developed": round(acc["developed"][k] / hits[k] / 100, 3) if hits[k] else None,
            "cbsa": city_of.get(code), "cell": cell,
        }
        rows.append([row.get(f["key"]) for f in FIELDS])
    write_web("counties.json", {"vintage": payload["vintage"], "fields": FIELDS,
                                "columns": [f["key"] for f in FIELDS], "rows": rows})
    print(f"    {len(rows)} kommuner × {len(FIELDS)} columns")
