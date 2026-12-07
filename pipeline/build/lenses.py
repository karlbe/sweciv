"""lenses.json: per-hex colourings from kommun statistics (SCB) and land cover (NMD).

Every kommun figure is spread to hexes with population weights: a hex's people are its kommuner's populations,
split over each kommun's hexes in proportion to built-up land (NMD) plus a small floor, so towns stand out inside
big rural kommuner. A hex value is the population-weighted mean of the kommuner sampled in it.
The kommun formulas live in `kommun_metrics` so counties.json shows the identical numbers.
"""

from __future__ import annotations

import math
from collections import Counter

from ..core.hexgrid import HexGrid
from ..core.store import load_interim, load_interim_payload, write_web

REQUIRES = ["_world", "scb"]
PRODUCES = ["lenses.json"]

GROUPS = [
    {"id": "people", "name": "People", "name_sv": "Befolkning"},
    {"id": "prosperity", "name": "Prosperity", "name_sv": "Välstånd"},
    {"id": "knowledge", "name": "Knowledge", "name_sv": "Kunskap"},
    {"id": "life", "name": "Daily life", "name_sv": "Vardag"},
    {"id": "politics", "name": "Politics", "name_sv": "Politik"},
    {"id": "land", "name": "Land", "name_sv": "Mark"},
]

PARTIES = [
    {"id": "S", "name": "Social Democrats (S)", "name_sv": "Socialdemokraterna (S)", "color": "#e8112d"},
    {"id": "M", "name": "Moderates (M)", "name_sv": "Moderaterna (M)", "color": "#52bdec"},
    {"id": "SD", "name": "Sweden Democrats (SD)", "name_sv": "Sverigedemokraterna (SD)", "color": "#dddd00"},
    {"id": "C", "name": "Centre Party (C)", "name_sv": "Centerpartiet (C)", "color": "#009933"},
    {"id": "V", "name": "Left Party (V)", "name_sv": "Vänsterpartiet (V)", "color": "#af0000"},
    {"id": "KD", "name": "Christian Democrats (KD)", "name_sv": "Kristdemokraterna (KD)", "color": "#231977"},
    {"id": "L", "name": "Liberals (L)", "name_sv": "Liberalerna (L)", "color": "#6ab2e7"},
    {"id": "MP", "name": "Green Party (MP)", "name_sv": "Miljöpartiet (MP)", "color": "#83cf39"},
]
ELECTION_YEAR = "2026"


def _share(a, b):
    return round(a / b, 4) if a is not None and b else None


def kommun_metrics(rec: dict) -> dict:
    """The per-kommun figures behind the lenses (and counties.json columns)."""
    pop = rec.get("population")
    series = rec.get("pop_series") or {}
    edu = rec.get("education") or {}
    known = sum(v for k, v in edu.items() if k != "unknown" and v is not None) if edu else 0
    higher = ((edu.get("eftergymnasial_ge3") or 0) + (edu.get("forskarutbildning") or 0)) if edu else None
    ten = rec.get("tenure") or {}
    t_ok = all(ten.get(k) is not None for k in ("aganderatt", "bostadsratt", "hyresratt"))
    t_sum = (ten["aganderatt"] + ten["bostadsratt"] + ten["hyresratt"]) if t_ok else None
    age = rec.get("age") or {}
    com = rec.get("commute") or {}
    emp = (rec.get("employed_res") or {}).get("total")
    el = (rec.get("election") or {}).get(ELECTION_YEAR) or {}
    end = max(series) if series else None
    return {
        "population": pop,
        "land_km2": rec.get("land_km2"),
        "density": round(pop / rec["land_km2"], 1) if pop and rec.get("land_km2") else None,
        "growth": round(series[end] / series["2020"] - 1, 4) if end and series.get("2020") else None,
        "age": rec.get("mean_age"),
        "elderly": _share(age.get("65+"), pop),
        "foreign_born": _share(rec.get("foreign_born"), pop),
        "income": rec.get("median_income"),
        "disp_income": rec.get("median_disp_income_cu"),
        "home": rec.get("house_price"),
        "unemployment": rec.get("unemployment"),
        "gdp_per_capita": round(rec["gdp"] / pop) if rec.get("gdp") and pop else None,
        "higher_ed": _share(higher, known) if edu else None,
        "homeownership": _share((ten["aganderatt"] + ten["bostadsratt"]) if t_ok else None, t_sum),
        "rental": _share(ten.get("hyresratt") if t_ok else None, t_sum),
        "out_commute": _share(com.get("out"), emp),
        "turnout": el.get("turnout"),
        **{f"party_{p['id']}": el.get(p["id"]) for p in PARTIES},
        "largest_party": max((p["id"] for p in PARTIES if el.get(p["id"]) is not None), key=lambda k: el[k], default=None),
    }


SEQ = ["#14213d", "#1f4e79", "#2a7ab0", "#4fa3c7", "#9fd3c7", "#f1f7c9"]
WARM = ["#1d0f2e", "#4b1d5c", "#8c2f6b", "#d1495b", "#f28f3b", "#fde8a0"]
GREEN = ["#0f1f12", "#1f3d22", "#2f6b37", "#5a9b4c", "#a6cf6c", "#f0f7c0"]
DIVERGE = ["#7a1f3d", "#c45a6a", "#f0d0c0", "#c9e4d6", "#4fa38a", "#0f5c4a"]

KOMMUN_LENSES = [
    # id, group, name, icon, emoji, unit, format, scale, ramp, higher_is, description, note
    ("growth", "people", "Growth", "l-growth", "📈", "change", "pct", "linear", DIVERGE, "neutral",
     "Population change from 31 December 2020 to the newest year, per kommun (SCB).", None),
    ("age", "people", "Age", "l-age", "🎂", "years", "years", "linear", SEQ, "neutral",
     "Mean age of residents (SCB, medelålder).", None),
    ("elderly", "people", "Over 65", "l-elderly", "👵", "share of residents", "pct", "linear", WARM, "neutral",
     "Residents aged 65 or older (SCB).", None),
    ("foreign_born", "people", "Born abroad", "l-immigrants", "🌍", "share of residents", "pct", "linear", SEQ,
     "neutral", "Residents born outside Sweden (SCB, utrikes födda).", None),
    ("income", "prosperity", "Income", "l-income", "💵", "SEK / year", "sek", "linear", GREEN, "good",
     "Median earned income (sammanräknad förvärvsinkomst) of residents aged 20-64 (SCB).", None),
    ("disp_income", "prosperity", "Disposable income", "l-disp-income", "👛", "SEK / year", "sek", "linear",
     GREEN, "good", "Median disposable income per consumption unit, all ages (SCB): household income after taxes "
     "and transfers, adjusted for household size.", None),
    ("home", "prosperity", "House prices", "l-home", "🏠", "SEK", "sek", "log", WARM, "neutral",
     "Mean purchase price of a permanent detached house (småhus) sold in the kommun (SCB).",
     "Few sales in small kommuner make their price noisy."),
    ("unemployment", "prosperity", "Unemployment", "l-unemployment", "📉", "share of 20-64", "pct", "linear", WARM,
     "bad", "Residents aged 20-64 registered as unemployed or in a labour-market programme, as a share of all "
     "residents 20-64 (SCB BAS).", None),
    ("gdp_per_capita", "prosperity", "GDP per resident", "l-gdp", "💰", "SEK", "sek", "log", GREEN, "good",
     "Gross regional product per resident (SCB regional accounts). GDP is counted where the work is done, so "
     "commuter hubs score high and dormitory suburbs low.", "GDP is counted at workplaces, residents where they live."),
    ("higher_ed", "knowledge", "Higher education", "l-degrees", "🎓", "share of 25-64", "pct", "linear", SEQ, "good",
     "Residents aged 25-64 with at least three years of post-secondary education (SCB).", None),
    ("homeownership", "life", "Owner-occupied", "l-homeownership", "🔑", "share of residents", "pct", "linear",
     SEQ, "neutral", "Residents living in an owned home or a bostadsrätt (tenant-owned flat), as opposed to a "
     "rental (SCB).", None),
    ("out_commute", "life", "Out-commuting", "l-commute", "🚆", "share of employed", "pct", "linear", WARM,
     "neutral", "Employed residents who work in another kommun (SCB BAS via Kolada).", None),
    ("turnout", "politics", "Turnout", "l-turnout", "🗳️", f"share of voters, {ELECTION_YEAR}", "pct", "linear", SEQ,
     "good", f"Turnout in the {ELECTION_YEAR} Riksdag election (Valmyndigheten via SCB).", None),
]

LAND_LENSES = {
    "forest": (["forest"], {"name": "Forest", "icon": "l-forest", "emoji": "🌲",
               "ramp": ["#0b1f0f", "#14401c", "#1f6b2b", "#3a9443", "#7fc07a", "#d5efcd"],
               "description": "Share of the hex's land covered by forest, including clear-cuts (NMD 111-128)."}),
    "farmland": (["crop", "pasture"], {"name": "Farmland", "icon": "l-farmland", "emoji": "🚜",
                 "ramp": ["#141d05", "#2f4510", "#557019", "#84a02a", "#b8cf55", "#eef7b8"],
                 "description": "Share of the hex's land that is arable land or lowland pasture and meadow (NMD 3 + 42 below the tree line)."}),
    "developed": (["developed"], {"name": "Built-up", "icon": "l-developed", "emoji": "🏙️",
                  "ramp": ["#121218", "#2c2c3c", "#4b4b66", "#727294", "#a3a3c2", "#e2e2f0"],
                  "description": "Share of the hex's land with buildings, other built-up land, roads or rail (NMD 51-53)."}),
    "wetland": (["wetland"], {"name": "Mires", "icon": "l-wetland", "emoji": "🪷",
                "ramp": ["#10131f", "#2a2f4f", "#4b4f80", "#7d6fa8", "#b9a0d0", "#efe2f7"],
                "description": "Share of the hex's land that is open mire, bog or fen (NMD 2)."}),
}


# Swedish twins of each lens's texts: id → (name, unit, description, note). {year} is the election year.
SV = {
    "density": ("Befolkning", "invånare / km²", "Invånare per km². Varje kommuns folkmängd (SCB) fördelas över dess hexagoner i proportion till bebyggd mark (NMD), så att tätorter syns även i stora glesbygdskommuner.", None),
    "growth": ("Tillväxt", "förändring", "Befolkningsförändring från 31 december 2020 till senaste året, per kommun (SCB). Skalan är låst på ±6 % så att grönt betyder växande och rött krympande.", None),
    "age": ("Ålder", "år", "Invånarnas medelålder (SCB).", None),
    "elderly": ("Över 65", "andel av invånarna", "Invånare som är 65 år eller äldre (SCB).", None),
    "foreign_born": ("Utrikes födda", "andel av invånarna", "Invånare födda utanför Sverige (SCB).", None),
    "income": ("Inkomst", "kr / år", "Median av sammanräknad förvärvsinkomst för invånare 20-64 år (SCB).", None),
    "disp_income": ("Disponibel inkomst", "kr / år", "Median disponibel inkomst per konsumtionsenhet, alla åldrar (SCB): hushållets inkomst efter skatter och transfereringar, justerad för hushållets storlek.", None),
    "home": ("Villapriser", "kr", "Genomsnittligt köpepris för permanentsmåhus sålda i kommunen (SCB).", "Få försäljningar i små kommuner gör priset osäkert."),
    "unemployment": ("Arbetslöshet", "andel av 20-64 år", "Invånare 20-64 år som är inskrivna som arbetslösa eller i program hos Arbetsförmedlingen, som andel av alla invånare 20-64 år (SCB BAS).", None),
    "gdp_per_capita": ("BRP per invånare", "kr", "Bruttoregionprodukt per invånare (SCB:s regionalräkenskaper). BRP räknas där arbetet utförs, så pendlingsnav hamnar högt och förortskommuner lågt.", "BRP räknas på arbetsplatsen, invånarna där de bor."),
    "higher_ed": ("Högre utbildning", "andel av 25-64 år", "Invånare 25-64 år med minst treårig eftergymnasial utbildning (SCB).", None),
    "homeownership": ("Ägt boende", "andel av invånarna", "Invånare som bor i äganderätt eller bostadsrätt, i stället för hyresrätt (SCB).", None),
    "out_commute": ("Utpendling", "andel av förvärvsarbetande", "Förvärvsarbetande invånare som arbetar i en annan kommun (SCB BAS via Kolada).", None),
    "turnout": ("Valdeltagande", "andel röstberättigade, {year}", "Valdeltagande i riksdagsvalet {year} (Valmyndigheten via SCB).", None),
    "largest_party": ("Största parti", "parti", "Partiet med flest röster i riksdagsvalet {year}, per kommun (en hexagon som delas av flera kommuner får den befolkningsvägda rösten).", None),
    "party_s": (None, "andel av rösterna, {year}", "Socialdemokraternas röstandel i riksdagsvalet {year}, per kommun.", None),
    "party_m": (None, "andel av rösterna, {year}", "Moderaternas röstandel i riksdagsvalet {year}, per kommun.", None),
    "party_sd": (None, "andel av rösterna, {year}", "Sverigedemokraternas röstandel i riksdagsvalet {year}, per kommun.", None),
    "forest": ("Skog", "andel av marken", "Andel av hexagonens mark som är skog, inklusive kalhyggen (NMD 111-128).", None),
    "farmland": ("Jordbruksmark", "andel av marken", "Andel av hexagonens mark som är åker eller bete och äng nedanför trädgränsen (NMD 3 + 42).", None),
    "developed": ("Bebyggt", "andel av marken", "Andel av hexagonens mark med byggnader, annan anlagd mark, vägar eller järnväg (NMD 51-53).", None),
    "wetland": ("Myrar", "andel av marken", "Andel av hexagonens mark som är öppen myr, mosse eller kärr (NMD 2).", None),
}
DOMAIN_NOTE_SV = " Färgerna spänner över 2:a–98:e percentilen av hexagonerna; värden utanför ritas med ändfärgerna."


def add_swedish(lens: dict) -> None:
    name, unit, desc, note = SV.get(lens["id"], (None, None, None, None))
    fill = lambda s: s.replace("{year}", ELECTION_YEAR) if s else s
    if name:
        lens["name_sv"] = name
    if unit:
        lens["unit_sv"] = fill(unit)
    if desc:
        lens["description_sv"] = fill(desc) + (DOMAIN_NOTE_SV if lens["description"].endswith(DOMAIN_NOTE) else "")
    if note:
        lens["note_sv"] = note


def nice(v: float, up: bool) -> float:
    if v == 0:
        return 0
    mag = 10 ** (math.floor(math.log10(abs(v))) - 1)
    return round((math.ceil if up else math.floor)(v / mag) * mag, 10)


def percentile_domain(values: list, log: bool) -> list[float] | None:
    vals = sorted(v for v in values if v is not None and (v > 0 or not log))
    if not vals:
        return None
    lo, hi = vals[int(0.02 * (len(vals) - 1))], vals[int(0.98 * (len(vals) - 1))]
    lo, hi = nice(lo, False), nice(hi, True)
    return [lo, hi] if hi > lo else [lo, nice(vals[-1], True)]


DOMAIN_NOTE = " Colours span the 2nd–98th percentile of hexes; values beyond are drawn at the end colours."


def hex_weights(world: dict, pops: list) -> tuple[list, list]:
    """Per hex: [(kommun index, people)] and total people. A kommun's population is split over the hex samples
    that hit it, each sample weighted by 1 + its hex's built-up percentage."""
    samples, owner = world["county_samples"], world["owner"]
    dev = world["pct"]["developed"]
    wsum: Counter = Counter()
    for i, s in enumerate(samples):
        if owner[i] < 0:
            continue
        for k in s:
            if k >= 0:
                wsum[k] += 1 + dev[i]
    weights, people = [[] for _ in samples], [None] * len(samples)
    for i, s in enumerate(samples):
        if owner[i] < 0 or not s:
            continue
        parts = Counter()
        for k in s:
            if k >= 0 and pops[k]:
                parts[k] += pops[k] * (1 + dev[i]) / wsum[k]
        weights[i] = list(parts.items())
        people[i] = sum(parts.values()) if parts else None
    return weights, people


def spread(weights, vals: list, digits: int) -> list:
    out = [None] * len(weights)
    for i, parts in enumerate(weights):
        vs = [(vals[k], p) for k, p in parts if vals[k] is not None]
        w = sum(p for _, p in vs)
        if w:
            out[i] = round(sum(v * p for v, p in vs) / w, digits)
    return out


def build() -> None:
    world = load_interim("_world")
    payload = load_interim_payload("scb")
    scb = payload["data"]
    grid = HexGrid(**world["grid"])
    owner = world["owner"]
    metrics = [kommun_metrics(scb["regions"][g]) for g in world["counties"]]
    pops = [m["population"] for m in metrics]
    weights, people = hex_weights(world, pops)
    hex_area = 1.5 * math.sqrt(3) * grid.radius ** 2
    total = sum(p for p in people if p)
    print(f"    population on hexes {total:,.0f} of {sum(p for p in pops if p):,.0f}")

    density = [round(p / hex_area, 2) if p else (0 if owner[i] >= 0 else None) for i, p in enumerate(people)]
    lenses = [{
        "id": "density", "group": "people", "name": "Population", "icon": "l-people", "emoji": "👥",
        "unit": "people / km²", "format": "int", "scale": "log",
        "ramp": ["#1b1035", "#4b2377", "#9a3b8a", "#e0645e", "#f9b24a", "#fff3a8"], "higher_is": "neutral",
        "source": "scb",
        "description": "Residents per km². Each kommun's population (SCB) is spread over its hexes in proportion "
        "to their built-up land (NMD), so towns stand out inside large rural kommuner.",
        "values": density,
    }]
    for lid, group, name, icon, emoji, unit, fmt, scale, ramp, hi, desc, note in KOMMUN_LENSES:
        vals = [m[lid] for m in metrics]
        digits = 4 if fmt == "pct" else 1 if fmt in ("years", "float") else 0
        lens = {"id": lid, "group": group, "name": name, "icon": icon, "emoji": emoji, "unit": unit,
                "format": fmt, "scale": scale, "ramp": ramp, "higher_is": hi, "source": "scb",
                "description": desc, "values": spread(weights, vals, digits)}
        if note:
            lens["note"] = note
        if lid == "growth":
            lens["domain"] = [-0.06, 0.06]
            lens["description"] += " The scale is fixed at ±6% so that green means growing and red shrinking."
        lenses.append(lens)

    # Election: largest party (categorical) and the three biggest parties' shares.
    cat_ids = [p["id"] for p in PARTIES]
    party_votes = []
    for i, parts in enumerate(weights):
        tally = Counter()
        for k, p in parts:
            for pid in cat_ids:
                v = metrics[k][f"party_{pid}"]
                if v is not None:
                    tally[pid] += v * p
        party_votes.append(cat_ids.index(tally.most_common(1)[0][0]) if tally else None)
    lenses.append({
        "id": "largest_party", "group": "politics", "name": "Largest party", "icon": "l-party", "emoji": "🏛️",
        "unit": "party", "format": "category", "scale": "linear", "domain": [0, len(PARTIES) - 1],
        "categories": [{"id": p["id"], "name": p["name"], "name_sv": p["name_sv"], "color": p["color"]} for p in PARTIES],
        "ramp": [p["color"] for p in PARTIES], "higher_is": "neutral", "source": "scb",
        "description": f"The party with the most votes in the {ELECTION_YEAR} Riksdag election, per kommun "
        "(a hex mixing kommuner takes the population-weighted vote).",
        "values": party_votes,
    })
    for pid, ramp in (("S", ["#1a0a0c", "#4a1018", "#8a1524", "#d11f35", "#f2788a", "#fde0e4"]),
                      ("M", ["#08141c", "#0e2d44", "#155a85", "#2b8fcf", "#7cc6f0", "#dff3fd"]),
                      ("SD", ["#141405", "#35350a", "#6b6b10", "#adad18", "#e3e34a", "#fbfbc8"])):
        p = next(x for x in PARTIES if x["id"] == pid)
        lenses.append({
            "id": f"party_{pid.lower()}", "group": "politics", "name": p["name"].split(" (")[0],
            "name_sv": p["name_sv"].split(" (")[0],
            "icon": f"l-party-{pid.lower()}", "emoji": "🗳️", "unit": f"share of votes, {ELECTION_YEAR}",
            "format": "pct", "scale": "linear", "ramp": ramp, "higher_is": "neutral", "source": "scb",
            "description": f"Vote share of the {p['name']} in the {ELECTION_YEAR} Riksdag election, per kommun.",
            "values": spread(weights, [m[f"party_{pid}"] for m in metrics], 4),
        })

    pct, cover = world["pct"], world["cover"]
    for lid, (keys, meta) in LAND_LENSES.items():
        values = [round(sum(pct[k][i] for k in keys) / 100, 2) if owner[i] >= 0 and cover[i] else None
                  for i in range(grid.size)]
        lenses.append({"id": lid, "group": "land", **meta, "unit": "share of land", "format": "pct",
                       "scale": "linear", "higher_is": "neutral", "source": "nmd", "values": values})

    for lens in lenses:
        if "domain" in lens:
            continue
        lens["domain"] = percentile_domain(lens["values"], lens["scale"] == "log")
        lens["description"] += DOMAIN_NOTE
    for lens in lenses:
        add_swedish(lens)
    groups = [g for g in GROUPS if any(l["group"] == g["id"] for l in lenses)]
    write_web("lenses.json", {"vintage": payload["vintage"], "groups": groups, "lenses": lenses})
