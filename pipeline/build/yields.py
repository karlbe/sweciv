"""The game-concept → real-data mapping, in one place.

Each yield is defined once here and exported to the browser, so the UI and the Almanac always describe
exactly what was computed. Gold is GDP (SCB regional accounts, BRP); the other yields count employed
people (förvärvsarbetande 16-74, SCB BAS) by industry group (SNI 2007), where they live.
"""

from __future__ import annotations

# key → (SCB SNI 2007 group code, label). SCB publishes some sections only combined (B+C, M+N ...).
INDUSTRY_LINES = {
    "agriculture": ("A", "Agriculture, forestry & fishing"),
    "manufacturing": ("B+C", "Mining & manufacturing"),
    "utilities": ("D+E", "Energy, water & waste"),
    "construction": ("F", "Construction"),
    "retail": ("G", "Trade & motor-vehicle repair"),
    "transportation": ("H", "Transport & storage"),
    "accommodation": ("I", "Hotels & restaurants"),
    "information": ("J", "Information & communication"),
    "finance": ("K", "Finance & insurance"),
    "real_estate": ("L", "Real estate"),
    "professional": ("M+N", "Professional, scientific, administrative & support services"),
    "public_admin": ("O", "Public administration & defence"),
    "education": ("P", "Education"),
    "health": ("Q", "Health & social work"),
    "arts": ("R+S+T+U", "Arts, recreation & other services"),
}
GDP_INDUSTRIES: dict[str, str] = {}

INDUSTRY_SV = {
    "agriculture": "Jordbruk, skogsbruk och fiske",
    "manufacturing": "Tillverkning och utvinning",
    "utilities": "Energi, vatten och avfall",
    "construction": "Byggverksamhet",
    "retail": "Handel",
    "transportation": "Transport och magasinering",
    "accommodation": "Hotell och restauranger",
    "information": "Information och kommunikation",
    "finance": "Finans och försäkring",
    "real_estate": "Fastighetsverksamhet",
    "professional": "Företagstjänster (juridik, teknik, vetenskap, uthyrning, stöd)",
    "public_admin": "Offentlig förvaltning och försvar",
    "education": "Utbildning",
    "health": "Vård och omsorg",
    "arts": "Kultur, fritid och övriga tjänster",
}
SOURCE_NOTE_SV = "förvärvsarbetande 16-74 år per näringsgren, räknade där de bor (SCB BAS, SNI 2007)"

SOURCE_NOTE = "employed people 16-74 by industry, counted where they live (SCB BAS, förvärvsarbetande, SNI 2007)"

YIELDS = [
    {"key": "food", "icon": "y-food", "emoji": "🌾", "label": "Food", "color": "#7fbf3f", "unit": "workers",
     "industries": ["agriculture"],
     "description": f"Workers in agriculture, forestry & fishing: {SOURCE_NOTE}.",
     "label_sv": "Mat", "description_sv": f"Sysselsatta inom jordbruk, skogsbruk och fiske: {SOURCE_NOTE_SV}."},
    {"key": "production", "icon": "y-production", "emoji": "⚙️", "label": "Production", "color": "#d9823b",
     "unit": "workers", "industries": ["manufacturing", "construction"],
     "description": f"Workers in mining, manufacturing and construction: {SOURCE_NOTE}.",
     "label_sv": "Produktion", "description_sv": f"Sysselsatta inom gruvor, tillverkning och byggverksamhet: {SOURCE_NOTE_SV}."},
    {"key": "gold", "icon": "y-gold", "emoji": "💰", "label": "Gold", "color": "#f2c94c", "unit": "sek",
     "industries": [],
     "description": "Gross regional product (BRP) per year in current kronor, counted where the work is done "
     "(SCB regional accounts). A metro's figure is the sum of its kommuner.",
     "label_sv": "Guld", "description_sv": "Bruttoregionprodukt (BRP) per år i löpande priser, räknad där arbetet utförs "
     "(SCB:s regionalräkenskaper). Ett storstadsområdes värde är summan av dess kommuner."},
    {"key": "science", "icon": "y-science", "emoji": "🔬", "label": "Science", "color": "#4fa3e0",
     "unit": "workers", "industries": ["information", "professional"],
     "description": f"Workers in information & communication and in professional, scientific, administrative & "
     f"support services (SCB publishes M and N only together): {SOURCE_NOTE}.",
     "label_sv": "Vetenskap", "description_sv": f"Sysselsatta inom information och kommunikation samt företagstjänster "
     f"(juridik, ekonomi, vetenskap, teknik, uthyrning och stödtjänster; SCB redovisar M och N tillsammans): {SOURCE_NOTE_SV}."},
    {"key": "culture", "icon": "y-culture", "emoji": "🎭", "label": "Culture", "color": "#b07ce0",
     "unit": "workers", "industries": ["arts"],
     "description": f"Workers in arts, entertainment & recreation and other services (SNI R-U, published "
     f"together): {SOURCE_NOTE}.",
     "label_sv": "Kultur", "description_sv": f"Sysselsatta inom kultur, nöje och fritid samt övriga tjänster (SNI R-U, "
     f"redovisas tillsammans): {SOURCE_NOTE_SV}."},
]


def _sum(vals):
    return None if any(v is None for v in vals) else sum(vals)


def combine(recs: list[dict]) -> dict:
    """Sum SCB region records (kommuner of a metro). Counts add; null in any part makes the sum null.
    Medians and averages are population-weighted means (marked approximate by the caller)."""
    if len(recs) == 1:
        return recs[0]
    out: dict = {}

    def add(path):
        vals = []
        for r in recs:
            v = r
            for k in path:
                v = v.get(k) if isinstance(v, dict) else None
            vals.append(v)
        return _sum(vals)

    out["population"] = add(["population"])
    years = set.intersection(*(set((r.get("pop_series") or {}).keys()) for r in recs))
    out["pop_series"] = {y: _sum([r["pop_series"][y] for r in recs]) for y in sorted(years)} or None
    out["land_km2"] = add(["land_km2"])
    for grp in ("age", "education", "tenure", "commute"):
        keys = set().union(*((r.get(grp) or {}).keys() for r in recs))
        out[grp] = {k: add([grp, k]) for k in keys} if all(r.get(grp) for r in recs) else None
    for k in ("born_in_sweden", "foreign_born", "gdp", "unemployed_20_64", "pop_20_64", "employed_20_64",
              "house_sales"):
        out[k] = add([k])
    for grp in ("employed_res", "employed_work", "occupation_work"):
        if all(r.get(grp) for r in recs):
            sub = "by_sni" if grp != "occupation_work" else "by_ssyk"
            codes = set().union(*(r[grp][sub].keys() for r in recs))
            out[grp] = {"total": add([grp, "total"]), sub: {c: add([grp, sub, c]) for c in codes}}
        else:
            out[grp] = None
    pops = [r.get("population") or 0 for r in recs]

    def wmean(k):
        vals = [(r.get(k), p) for r, p in zip(recs, pops)]
        if any(v is None for v, _ in vals):
            return None
        return sum(v * p for v, p in vals) / sum(pops)

    for k in ("median_income", "mean_income", "median_disp_income_cu", "mean_age"):
        v = wmean(k)
        out[k] = round(v, 1 if k == "mean_age" else -2) if v is not None else None
    sales = [(r.get("house_price"), r.get("house_sales")) for r in recs]
    if all(p is not None and s for p, s in sales):
        out["house_price"] = round(sum(p * s for p, s in sales) / sum(s for _, s in sales), -3)
    else:
        out["house_price"] = None
    out["unemployment"] = (round(out["unemployed_20_64"] / out["pop_20_64"], 4)
                           if out.get("unemployed_20_64") is not None and out.get("pop_20_64") else None)
    el = {}
    for yr in ("2022", "2026"):
        parts = [((r.get("election") or {}).get(yr), r) for r in recs]
        if all(p and p.get("valid_votes") for p, _ in parts):
            tot = sum(p["valid_votes"] for p, _ in parts)
            keys = [k for k in parts[0][0] if k not in ("valid_votes", "turnout")]
            el[yr] = {k: round(sum(p[k] * p["valid_votes"] for p, _ in parts) / tot, 5) for k in keys}
            el[yr]["valid_votes"] = tot
            el[yr]["turnout"] = None  # eligible voters are not in the interim; turnout is per kommun only
    out["election"] = el or None
    return out


def economy(rec: dict, gdp_year: int | None) -> dict:
    """Yields + economic profile for one SCB region record (kommun, metro sum, län or riket)."""
    emp = rec.get("employed_res") or {}
    by = emp.get("by_sni") or {}
    jobs = {key: by.get(code) for key, (code, _) in INDUSTRY_LINES.items()}
    yields = {}
    for y in YIELDS:
        if y["key"] == "gold":
            yields["gold"] = rec.get("gdp")
        else:
            yields[y["key"]] = _sum([jobs[k] for k in y["industries"]]) if emp else None
    pop = rec.get("population")
    fb = rec.get("foreign_born")
    edu = rec.get("education") or None
    higher = None
    if edu:
        known = sum(v for k, v in edu.items() if k != "unknown" and v is not None)
        hi = (edu.get("eftergymnasial_ge3") or 0) + (edu.get("forskarutbildning") or 0)
        higher = round(hi / known, 4) if known else None
    ten = rec.get("tenure") or None
    owner_share = None
    if ten and all(ten.get(k) is not None for k in ("aganderatt", "bostadsratt", "hyresratt")):
        t = ten["aganderatt"] + ten["bostadsratt"] + ten["hyresratt"]
        owner_share = round((ten["aganderatt"] + ten["bostadsratt"]) / t, 4) if t else None
    return {
        "population": pop,
        "yields": yields,
        "jobs": jobs,
        "employed": emp.get("total"),
        "employed_work": (rec.get("employed_work") or {}).get("total"),
        "median_income": rec.get("median_income"),
        "median_disp_income": rec.get("median_disp_income_cu"),
        "median_rent": None,
        "home_value": rec.get("house_price"),
        "unemployment": rec.get("unemployment"),
        "rent_burden": None,
        "mean_age": rec.get("mean_age"),
        "foreign_born": round(fb / pop, 4) if fb is not None and pop else None,
        "higher_education": higher,
        "homeownership": owner_share,
        "land_km2": rec.get("land_km2"),
        "gdp": rec.get("gdp"),
        "gdp_year": gdp_year,
        "gdp_by_industry": None,
        "gdp_undisclosed": None,
        "gdp_estimated": None,
        "election": rec.get("election"),
    }
