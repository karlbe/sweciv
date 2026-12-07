"""citizens.json: the citizen mix of each city for the City View's rows of small figures (SCB registers).

Every number comes from the SCB interim (data/interim/scb.json); a metro's row is the sum of its member kommuner
(cities.json `counties`), a single-kommun city's row is that kommun's. Rows:

* workforce  employees by occupation, SSYK 2012 major groups, counted where they WORK (SCB publishes occupation by
             residence only for län and riket). Unknown occupation is left out of the total.
* age        residents by age group (0-17, 18-34, 35-64, 65+), 31 December; `mean` = mean age (population-weighted
             over member kommuner, which is the exact mean of the combined population).
* commute    employed residents who work in their home kommun vs in another kommun (BAS; Kolada N02278).
             `inbound` = people who live elsewhere and work here (not a category of the row).
* education  residents 25-64 by highest level of education (SUN 2020); unknown left out of the total.
* nativity   residents born in Sweden vs born abroad.

Figures are computed here with largest-remainder rounding, so each row's figures add up exactly; the frontend only
draws. `specialists` lists categories whose share is far above or below the national share. All rows are register
counts (no sampling), so every row is `reliable`.
"""

from __future__ import annotations

import json
import math
from pathlib import Path

from ..core.paths import WEB_DATA
from ..core.store import load_interim, write_web

REQUIRES = ["scb", "cities.json"]
PRODUCES = ["citizens.json"]

FIGURES = {"workforce": 20, "age": 10, "commute": 10, "education": 10, "nativity": 10}
SPECIALIST_HIGH = 1.5
SPECIALIST_LOW = 0.67
MIN_SHARE = 0.01
MAX_HIGH = 4
MAX_LOW = 2


def _g(key, label, label_sv, icon, lines, **extra):
    return {"key": key, "label": label, "label_sv": label_sv, "icon": icon, "lines": lines, **extra}


# The categories of each row, in display order. `src` = the SCB key(s) summed; `icon` = the citizen figure drawn
# (render/art/people.js kind ids; the City View maps any it does not know to its own figure).
GROUPS = {
    "workforce": [
        _g("managers", "Managers", "Chefer", "c-executive", "SSYK 2012 major group 1", src=["1"]),
        _g("professionals", "Professionals (university-level)", "Specialister (högskoleyrken)", "c-scholar",
           "SSYK 2012 major group 2", src=["2"]),
        _g("associates", "Technicians & associate professionals", "Tekniker och handläggare", "c-engineer",
           "SSYK 2012 major group 3", src=["3"]),
        _g("clerks", "Administration & customer service", "Administration och kundtjänst", "c-clerk",
           "SSYK 2012 major group 4", src=["4"]),
        _g("service_care", "Service, care & sales", "Service, omsorg och försäljning", "c-healer",
           "SSYK 2012 major group 5", src=["5"]),
        _g("agriculture", "Farming, forestry & fishing", "Jord, skog och fiske", "c-farmer",
           "SSYK 2012 major group 6", src=["6"]),
        _g("crafts", "Building & manufacturing crafts", "Bygg och tillverkning", "c-builder",
           "SSYK 2012 major group 7", src=["7"]),
        _g("operators", "Machine operators & transport", "Maskinförare och transport", "c-maker",
           "SSYK 2012 major group 8", src=["8"]),
        _g("elementary", "Elementary occupations", "Kortare utbildning", "c-service",
           "SSYK 2012 major group 9 (cleaners, kitchen and restaurant assistants, labourers)", src=["9"]),
        _g("military", "Armed forces", "Militärer", "c-soldier", "SSYK 2012 major group 0", src=["0"]),
    ],
    "age": [
        _g("child", "Children (0-17)", "Barn (0–17)", "c-child", "Age 0-17", src=["0-17"]),
        _g("young", "Young adults (18-34)", "Unga vuxna (18–34)", "c-young", "Age 18-34", src=["18-34"]),
        _g("midlife", "Middle-aged (35-64)", "Medelålders (35–64)", "c-midlife", "Age 35-64", src=["35-64"]),
        _g("elder", "65 and older", "65 år och äldre", "c-elder", "Age 65+", src=["65+"]),
    ],
    "commute": [
        _g("local", "Work in their home kommun", "Arbetar i hemkommunen", "c-walk",
           "Employed residents minus out-commuters (BAS)", src=["live_work"]),
        _g("outbound", "Commute to another kommun", "Pendlar till en annan kommun", "c-car",
           "Out-commuters across the kommun border (BAS, Kolada N02278)", src=["out"]),
    ],
    "education": [
        _g("forgymnasial", "Compulsory school only", "Förgymnasial", "c-edu0", "SUN 2020: förgymnasial",
           src=["forgymnasial"]),
        _g("gymnasial", "Upper secondary", "Gymnasial", "c-edu1", "SUN 2020: gymnasial", src=["gymnasial"]),
        _g("eftergymnasial_lt3", "Post-secondary, under 3 years", "Eftergymnasial, kortare än 3 år", "c-edu2",
           "SUN 2020: eftergymnasial < 3 år", src=["eftergymnasial_lt3"]),
        _g("eftergymnasial_ge3", "Post-secondary, 3 years or more", "Eftergymnasial, 3 år eller mer", "c-edu3",
           "SUN 2020: eftergymnasial >= 3 år", src=["eftergymnasial_ge3"]),
        _g("forskarutbildning", "Doctoral studies", "Forskarutbildning", "c-edu4", "SUN 2020: forskarutbildning",
           src=["forskarutbildning"]),
    ],
    "nativity": [
        _g("born_in_sweden", "Born in Sweden", "Födda i Sverige", "c-local", "Inrikes födda (TAB6572)",
           src=["born_in_sweden"]),
        _g("foreign_born", "Born abroad", "Utrikes födda", "c-immigrant", "Utrikes födda (TAB6572)",
           src=["foreign_born"]),
    ],
}

ROW_LABELS = {
    "workforce": "Employees by occupation (SSYK 2012), counted where they work",
    "age": "Residents by age, 31 December",
    "commute": "Employed residents: work in the home kommun or in another kommun",
    "education": "Residents 25-64 by highest level of education (SUN 2020)",
    "nativity": "Residents born in Sweden or abroad",
}
ROW_LABELS_SV = {
    "workforce": "Anställda efter yrke (SSYK 2012), räknade där de arbetar",
    "age": "Invånare efter ålder, 31 december",
    "commute": "Förvärvsarbetande invånare: arbetar i hemkommunen eller i en annan kommun",
    "education": "Invånare 25–64 år efter högsta utbildningsnivå (SUN 2020)",
    "nativity": "Invånare födda i Sverige eller utrikes",
}


def largest_remainder(values: dict[str, float], n: int) -> dict[str, int]:
    """Integer counts summing exactly to n, proportional to `values` (Hamilton's method).

    Ties in the remainders go to the larger value, then to the earlier key, so the result is deterministic.
    Negative values count as 0. All-zero input → all zeros.
    """
    keys = list(values)
    vals = [max(0.0, float(values[k] or 0)) for k in keys]
    total = sum(vals)
    if total <= 0 or n <= 0:
        return {k: 0 for k in keys}
    quotas = [v * n / total for v in vals]
    base = [math.floor(q) for q in quotas]
    left = n - sum(base)
    order = sorted(range(len(keys)), key=lambda i: (-(quotas[i] - base[i]), -vals[i], i))
    for i in order[:left]:
        base[i] += 1
    return dict(zip(keys, base))


# --- raw sums --------------------------------------------------------------------------------------------------------


def _source(reg: dict, name: str) -> dict | None:
    """The dict a row's categories are read from, for one region (None when SCB has none)."""
    if name == "workforce":
        occ = reg.get("occupation_work")
        return (occ or {}).get("by_ssyk")
    if name == "age":
        return reg.get("age")
    if name == "commute":
        return reg.get("commute")
    if name == "education":
        return reg.get("education")
    if name == "nativity":
        b, f = reg.get("born_in_sweden"), reg.get("foreign_born")
        return None if b is None or f is None else {"born_in_sweden": b, "foreign_born": f}
    raise KeyError(name)


def _counts(regs: list[dict], name: str) -> dict[str, float] | None:
    """Category counts summed over regions; None when any region lacks the data (a partial sum would mislead)."""
    out = {g["key"]: 0.0 for g in GROUPS[name]}
    for reg in regs:
        src = _source(reg, name)
        if not src:
            return None
        for g in GROUPS[name]:
            vals = [src.get(s) for s in g["src"]]
            if any(v is None for v in vals):
                return None
            out[g["key"]] += sum(vals)
    return out


def row(regs: list[dict], name: str) -> dict | None:
    counts = _counts(regs, name)
    if counts is None:
        return None
    counts = {k: round(v) for k, v in counts.items()}
    total = sum(counts.values())
    if total <= 0:
        return None
    out = {"total": total, "counts": counts, "shares": {k: round(v / total, 3) for k, v in counts.items()},
           "figures": largest_remainder(counts, FIGURES[name])}
    if name == "age":
        pops = [(r.get("population"), r.get("mean_age")) for r in regs]
        if all(p and m is not None for p, m in pops):
            out["mean"] = round(sum(p * m for p, m in pops) / sum(p for p, _ in pops), 1)
        else:
            out["mean"] = None
    elif name == "education":
        out["higher_ed"] = round((counts["eftergymnasial_ge3"] + counts["forskarutbildning"]) / total, 4)
    elif name == "nativity":
        out["foreign_born"] = round(counts["foreign_born"] / total, 4)
    elif name == "commute":
        ins = [(r.get("commute") or {}).get("in") for r in regs]
        out["inbound"] = sum(ins) if all(v is not None for v in ins) else None
        out["out_share"] = round(counts["outbound"] / total, 4)
    elif name == "workforce":
        unk = [((r.get("occupation_work") or {}).get("by_ssyk") or {}).get("unknown") for r in regs]
        out["unknown"] = sum(unk) if all(v is not None for v in unk) else None
    return out


def specialists(r: dict, nat: dict) -> list[dict]:
    hi, lo = [], []
    for name in GROUPS:
        a, b = r.get(name), nat.get(name)
        if not a or not b:
            continue
        for k, n in a["counts"].items():
            s, ns = n / a["total"], b["counts"][k] / b["total"]
            if not ns or (s < MIN_SHARE and ns < MIN_SHARE):
                continue
            ratio = s / ns
            item = {"row": name, "key": k, "share": round(s, 3), "national": round(ns, 3), "ratio": round(ratio, 2)}
            if ratio >= SPECIALIST_HIGH:
                hi.append(item)
            elif ratio <= SPECIALIST_LOW:
                lo.append(item)
    hi.sort(key=lambda x: -x["ratio"])
    lo.sort(key=lambda x: x["ratio"])
    return hi[:MAX_HIGH] + lo[:MAX_LOW]


def full_row(regs: list[dict], nat: dict | None) -> dict | None:
    parts = {name: row(regs, name) for name in GROUPS}
    if all(v is None for v in parts.values()):
        return None
    parts["specialists"] = specialists(parts, nat) if nat is not None else []
    parts["reliable"] = True
    return parts


def build() -> None:
    scb = load_interim("scb")
    regions = scb["regions"]
    years = scb.get("years", {})
    cities = json.loads((WEB_DATA / "cities.json").read_text(encoding="utf-8"))
    kommuner = [r for code, r in regions.items() if r.get("level") == "kommun"]

    # National row: riket for everything SCB publishes for riket; commute (kommuner only) as the sum of all kommuner.
    nat_reg = dict(regions["00"])
    national = {name: row([nat_reg], name) for name in GROUPS if name != "commute"}
    national["commute"] = row(kommuner, "commute")
    national = {name: national[name] for name in GROUPS}
    national["specialists"] = []

    out = {}
    for c in cities:
        codes = c.get("counties") or ([c["id"]] if c["id"] in regions else [])
        regs = [regions[k] for k in codes if k in regions]
        out[c["id"]] = full_row(regs, national) if regs and len(regs) == len(codes) else None

    groups = {name: [{k: v for k, v in g.items() if k != "src"} for g in gs] for name, gs in GROUPS.items()}
    yrs = {"workforce": years.get("occupation_work"), "age": years.get("age"), "commute": years.get("commute"),
           "education": years.get("education"), "nativity": years.get("birth")}
    year = max(v for v in yrs.values() if isinstance(v, int))
    doc = {
        "version": 1,
        "vintage": f"SCB registers {min(v for v in yrs.values() if isinstance(v, int))}-{year}",
        "vintage_sv": f"SCB:s register {min(v for v in yrs.values() if isinstance(v, int))}–{year}",
        "year": year,
        "years": yrs,
        "sources": ["scb"],
        "figures": dict(FIGURES),
        "rows": dict(ROW_LABELS),
        "rows_sv": dict(ROW_LABELS_SV),
        "groups": groups,
        "rule": {
            "specialist_high": SPECIALIST_HIGH, "specialist_low": SPECIALIST_LOW, "min_share": MIN_SHARE,
            "max_high": MAX_HIGH, "max_low": MAX_LOW,
            "text": f"Figures are rounded with the largest-remainder method so each row adds up exactly. A "
                    f"specialist is a category whose share is at least {SPECIALIST_HIGH:g}× or at most "
                    f"{SPECIALIST_LOW:g}× the national share (categories under {MIN_SHARE:.0%} both here and "
                    f"nationally are skipped); up to {MAX_HIGH} over- and {MAX_LOW} under-represented are listed. "
                    f"A metro is the sum of its kommuner. Occupations count employees where they work; commuting "
                    f"counts employed residents, and for a metro 'another kommun' can be one inside the metro.",
            "text_sv": f"Figurerna avrundas med största-rest-metoden så att varje rad går jämnt ut. En specialist är "
                       f"en kategori vars andel är minst {SPECIALIST_HIGH:g} gånger eller högst "
                       f"{SPECIALIST_LOW:g} gånger andelen i riket (kategorier under {MIN_SHARE:.0%} både här och i "
                       f"riket hoppas över); högst {MAX_HIGH} över- och {MAX_LOW} underrepresenterade visas. Ett "
                       f"storstadsområde är summan av sina kommuner. Yrken räknar anställda där de arbetar; "
                       f"pendling räknar förvärvsarbetande invånare, och för ett storstadsområde kan 'en annan "
                       f"kommun' ligga inom området.",
        },
        "national": national,
        "cities": out,
    }
    write_web("citizens.json", doc)


# ---------------------------------------------------------------------------------------------- check


def _check_row(cid: str, r: dict, bad) -> None:
    for name in GROUPS:
        if name not in r:
            bad(f"{cid}: missing row {name!r}")
            continue
        v = r[name]
        if v is None:
            continue
        keys = [g["key"] for g in GROUPS[name]]
        if list(v.get("counts", {})) != keys or list(v.get("shares", {})) != keys:
            bad(f"{cid}: {name} categories differ from groups")
            continue
        if any(x is None or x < 0 for x in v["counts"].values()):
            bad(f"{cid}: {name} has negative or null counts")
        if sum(v["counts"].values()) != v["total"]:
            bad(f"{cid}: {name} counts sum {sum(v['counts'].values())} != total {v['total']}")
        f = v.get("figures") or {}
        if list(f) != keys or sum(f.values()) != FIGURES[name]:
            bad(f"{cid}: {name} figures must cover every category and sum to {FIGURES[name]}")


def check(web_dir: Path) -> list[tuple[str, str]]:
    web_dir = Path(web_dir)
    p = web_dir / "citizens.json"
    if not p.exists():
        return [("NOTE", "citizens.json: missing (optional, skipped)")]
    out: list[tuple[str, str]] = []
    bad = lambda m: out.append(("FAIL", f"citizens.json: {m}"))  # noqa: E731
    try:
        doc = json.loads(p.read_text(encoding="utf-8"))
    except ValueError as exc:
        return [("FAIL", f"citizens.json: invalid JSON ({exc})")]
    if not isinstance(doc, dict):
        return [("FAIL", "citizens.json: top level is not an object")]
    for k in ("version", "vintage", "year", "sources", "figures", "groups", "national", "cities"):
        if k not in doc:
            bad(f"missing key {k!r}")
    if out:
        return out
    if doc["figures"] != FIGURES:
        bad(f"figures {doc['figures']} != {FIGURES}")
    for name, gs in GROUPS.items():
        got = [g.get("key") for g in doc["groups"].get(name, [])]
        if got != [g["key"] for g in gs]:
            bad(f"groups.{name} keys {got} differ from the builder")
    if isinstance(doc["national"], dict):
        _check_row("national", doc["national"], bad)
    else:
        bad("national row missing")
    cities = doc["cities"] if isinstance(doc["cities"], dict) else {}
    cp = web_dir / "cities.json"
    if cp.exists():
        try:
            ids = {c.get("id") for c in json.loads(cp.read_text(encoding="utf-8")) if isinstance(c, dict)}
        except (ValueError, TypeError, AttributeError):
            ids = None
        if ids is not None and ids != set(cities):
            bad(f"ids differ from cities.json ({len(ids - set(cities))} missing, {len(set(cities) - ids)} extra)")
    n_null = 0
    row_null = {name: 0 for name in GROUPS}
    for cid, r in cities.items():
        if r is None:
            n_null += 1
            continue
        _check_row(cid, r, bad)
        for name in GROUPS:
            if r.get(name) is None:
                row_null[name] += 1
    if any(lv == "FAIL" for lv, _ in out):
        return out[:50]
    out.append(("PASS", f"citizens.json: {len(cities)} cities, {n_null} with no row"))
    out.append(("NOTE", "citizens.json: rows missing per category: " + ", ".join(f"{k} {v}" for k, v in row_null.items())))
    return out
