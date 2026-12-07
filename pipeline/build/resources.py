"""resources.json: power stations and mines as strategy-game resources.

Hydro and wind come from the WRI Global Power Plant Database. Nuclear plants and mines are a short curated list
(Sweden has three nuclear sites and about a dozen large metal mines); their positions are the sites' published
locations, rounded, and nuclear capacities are the operators' net figures for the reactors in service, rounded.
"""

from __future__ import annotations

from collections import defaultdict

from ..core.geo import MapProjection
from ..core.hexgrid import HexGrid
from ..core.store import load_interim, write_web
from .cities import nearest_cell

REQUIRES = ["_world", "gppd", "cities.json"]
PRODUCES = ["resources.json"]

HYDRO_MIN_MW = 150
WIND_MIN_MW = 100

TYPES = [
    {"id": "nuclear", "name": "Nuclear plant", "category": "energy", "emoji": "☢️", "icon": "r-nuclear",
     "color": "#e8d44d", "unit": "MW", "source": "curated",
     "description": "Every nuclear power plant with a reactor in service (Forsmark, Ringhals, Oskarshamn). Value is "
     "the net capacity of the operating reactors, rounded, from the operators (Vattenfall, OKG)."},
    {"id": "hydro", "name": "Hydroelectric station", "category": "energy", "emoji": "💧", "icon": "r-hydro",
     "color": "#3fa7d6", "unit": "MW", "source": "gppd",
     "description": f"Hydro stations of at least {HYDRO_MIN_MW} MW in the Global Power Plant Database (WRI, 2021). "
     "Most sit on the Lule, Ume, Ångerman, Indal and Dal rivers."},
    {"id": "wind", "name": "Wind farm", "category": "energy", "emoji": "🌬️", "icon": "r-wind", "color": "#9fd8cb",
     "unit": "MW", "source": "gppd",
     "description": f"Wind farms of at least {WIND_MIN_MW} MW listed in the Global Power Plant Database (WRI, 2021). "
     "Sweden's wind fleet has grown a lot since, so many newer farms are missing."},
    {"id": "iron", "name": "Iron mine", "category": "mineral", "emoji": "⛏️", "icon": "r-iron", "color": "#8a4b2a",
     "unit": "site", "source": "curated", "description": "Active iron-ore mines (LKAB), curated."},
    {"id": "copper", "name": "Copper mine", "category": "mineral", "emoji": "⛏️", "icon": "r-copper",
     "color": "#b87333", "unit": "site", "source": "curated",
     "description": "Active mines whose main product is copper, curated."},
    {"id": "gold", "name": "Gold mine", "category": "mineral", "emoji": "⛏️", "icon": "r-gold", "color": "#d4af37",
     "unit": "site", "source": "curated", "description": "Active mines whose main product is gold, curated."},
    {"id": "lead_zinc", "name": "Zinc-lead-silver mine", "category": "mineral", "emoji": "⛏️", "icon": "r-lead_zinc",
     "color": "#7d8a99", "unit": "site", "source": "curated",
     "description": "Active zinc, lead and silver mines, curated."},
]

NUCLEAR = [  # name, lat, lon, net MW of reactors in service (rounded), detail
    ("Forsmark", 60.403, 18.166, 3300, "3 reactors (F1-F3), Vattenfall"),
    ("Ringhals", 57.258, 12.110, 2200, "2 reactors in service (R3, R4; R1-R2 closed 2019-20), Vattenfall"),
    ("Oskarshamn", 57.416, 16.673, 1400, "1 reactor in service (O3; O1-O2 closed 2017), OKG"),
]
MINES = [  # type, name, lat, lon, detail
    ("iron", "Kiirunavaara", 67.83, 20.18, "LKAB, the world's largest underground iron-ore mine"),
    ("iron", "Malmberget", 67.18, 20.68, "LKAB, Gällivare"),
    ("iron", "Svappavaara", 67.64, 21.06, "LKAB, Leveäniemi and Gruvberget"),
    ("copper", "Aitik", 67.07, 20.95, "Boliden, open-pit copper with gold and silver"),
    ("lead_zinc", "Garpenberg", 60.31, 16.20, "Boliden, zinc, lead and silver"),
    ("lead_zinc", "Zinkgruvan", 58.82, 15.10, "Zinkgruvan Mining, zinc and lead"),
    ("lead_zinc", "Kristineberg", 65.07, 18.58, "Boliden Area, zinc and copper"),
    ("lead_zinc", "Renström", 64.93, 20.08, "Boliden Area, zinc, lead and silver"),
    ("gold", "Kankberg", 64.92, 20.26, "Boliden Area, gold and tellurium"),
    ("gold", "Björkdal", 64.94, 20.59, "Mandalay Resources"),
]


TYPES_SV = {
    "nuclear": ("Kärnkraftverk", "Alla kärnkraftverk med en reaktor i drift (Forsmark, Ringhals, Oskarshamn). Värdet är "
                "nettoeffekten för reaktorerna i drift, avrundad, enligt ägarna (Vattenfall, OKG)."),
    "hydro": ("Vattenkraftverk", f"Vattenkraftverk på minst {HYDRO_MIN_MW} MW i Global Power Plant Database (WRI, 2021). "
              "De flesta ligger i Lule-, Ume-, Ångerman-, Indals- och Dalälven."),
    "wind": ("Vindkraftpark", f"Vindkraftparker på minst {WIND_MIN_MW} MW i Global Power Plant Database (WRI, 2021). "
             "Vindkraften har byggts ut kraftigt sedan dess, så många nyare parker saknas."),
    "iron": ("Järnmalmsgruva", "Aktiva järnmalmsgruvor (LKAB), urval."),
    "copper": ("Koppargruva", "Aktiva gruvor där koppar är huvudprodukten, urval."),
    "gold": ("Guldgruva", "Aktiva gruvor där guld är huvudprodukten, urval."),
    "lead_zinc": ("Zink-, bly- och silvergruva", "Aktiva zink-, bly- och silvergruvor, urval."),
}
for _t in TYPES:
    _t["name_sv"], _t["description_sv"] = TYPES_SV[_t["id"]]


def build() -> None:
    world = load_interim("_world")
    gppd = load_interim("gppd")
    proj = MapProjection(**world["projection"])
    grid = HexGrid(**world["grid"])
    owner, county = world["owner"], world["county"]
    lan_codes = world["states"]
    from ..core.store import load_interim as _li
    abbr = {s["code"]: s["abbr"] for s in _li("se_boundaries")["lan"]}
    import json
    from ..core.paths import WEB_DATA
    cities = json.loads((WEB_DATA / "cities.json").read_text(encoding="utf-8"))
    city_of_kommun = {k: c["id"] for c in cities for k in c["counties"]}

    items = []

    def add(t, name, lat, lon, value, detail):
        x, y = proj(lon, lat)
        cell = grid.cell_at(x, y)
        if cell < 0 or owner[cell] < 0:
            cell = nearest_cell(grid, lambda q: owner[q] >= 0, cell, x, y, max_rings=3)
        if cell < 0:
            return
        kommun = world["counties"][county[cell]] if county[cell] >= 0 else None
        items.append({"type": t, "name": name, "x": round(x, 1), "y": round(y, 1), "cell": cell, "value": value,
                      "detail": detail, "state": abbr[lan_codes[owner[cell]]],
                      "cbsa": city_of_kommun.get(kommun)})

    for name, lat, lon, mw, detail in NUCLEAR:
        add("nuclear", name, lat, lon, mw, detail)
    for p in gppd["plants"]:
        if p["fuel"] == "Hydro" and p["mw"] >= HYDRO_MIN_MW:
            add("hydro", p["name"], p["lat"], p["lon"], round(p["mw"]), f"{round(p['mw'])} MW" + (f", {p['owner']}" if p["owner"] else ""))
        elif p["fuel"] == "Wind" and p["mw"] >= WIND_MIN_MW:
            add("wind", p["name"], p["lat"], p["lon"], round(p["mw"]), f"{round(p['mw'])} MW" + (f", {p['owner']}" if p["owner"] else ""))
    for t, name, lat, lon, detail in MINES:
        add(t, name, lat, lon, None, detail)

    national = {}
    states: dict = defaultdict(dict)
    for t in TYPES:
        its = [i for i in items if i["type"] == t["id"]]
        vals = [i["value"] for i in its if i["value"] is not None]
        national[t["id"]] = {"count": len(its), "value": sum(vals) if vals else None, "unit": t["unit"]}
        for i in its:
            s = states[i["state"]].setdefault(t["id"], {"count": 0, "value": None, "unit": t["unit"]})
            s["count"] += 1
            if i["value"] is not None:
                s["value"] = (s["value"] or 0) + i["value"]
    print(f"    {len(items)} resource sites: " + ", ".join(f"{k} {v['count']}" for k, v in national.items()))
    write_web("resources.json", {
        "types": TYPES, "items": items,
        "summary": {"note": "Totals of the mapped sites only: each type has a size threshold (see its description), "
                            "so these are not a län's or the country's full capacity.",
                    "note_sv": "Summor för de utmärkta platserna: varje typ har en storleksgräns (se beskrivningen), så "
                               "det är inte länets eller landets hela kapacitet.",
                    "national": national, "states": dict(states)},
    })
