"""districts.json: real industry specialisation as strategy-game districts, per city and per kommun (SCB).

Jobs are SCB's employed persons 15-74 counted where they WORK (BAS, dagbefolkning), by SNI 2007 section groups as
SCB publishes them per kommun (A, B+C, D+E, F, G, H, I, J, K, L, M+N, O, P, Q, R+S+T+U, US = unknown). A metro's
jobs are the sum of its member kommuner (cities.json `counties`).

Location quotient (LQ) = (the city's jobs in the district's groups ÷ the city's jobs in all groups) ÷ (the same
ratio for Sweden, region 00). The Encampment is the exception: SCB has no defence industry group (defence is inside
O, public administration), so it uses employees in SSYK 2012 major group 0 (armed forces occupations), counted where
they work, as a share of all employees with a known occupation.

The rule (published in the file as `rule`):
* A district appears when its LQ is at least MIN_LQ and it has at least MIN_JOBS jobs or MIN_SHARE of the city's
  jobs ("broad"), or when one of its listed specialities (`sub`, a single SNI group of a multi-group district) has
  an LQ of at least SPECIALTY_LQ with at least MIN_JOBS jobs or MIN_SHARE of the city's jobs ("specialty").
* Districts are ranked by strength = jobs above the national norm (emp - emp / LQ), the larger of the district's
  and its qualifying speciality's; up to MAX_PER_CITY.
* The city type `badge` is the strongest district's, unless another listed district has LQ >= BADGE_LQ and
  >= BADGE_SHARE of the city's jobs (then the strongest such one). Its label is the speciality's nickname when one
  has LQ >= SPECIALTY_LQ, else the district's. A Government plaza in the national capital is labelled
  'Capital city'. No district → no badge (diversified).
"""

from __future__ import annotations

import json
from pathlib import Path

from ..core.paths import WEB_DATA
from ..core.store import load_interim, write_web

REQUIRES = ["scb", "cities.json"]
PRODUCES = ["districts.json"]

MIN_LQ = 1.25
MIN_JOBS = 1000
MIN_SHARE = 0.02
SPECIALTY_LQ = 1.25
MAX_PER_CITY = 4
TOP_GROUPS = 6
BADGE_LQ = 5.0
BADGE_SHARE = 0.03

SNI_TITLES = {  # SCB's section groups, plain titles (en, sv)
    "A": ("Agriculture, forestry & fishing", "Jord- och skogsbruk, fiske"),
    "B+C": ("Mining & manufacturing", "Gruvor och tillverkning"),
    "D+E": ("Energy, water & waste", "Energi, vatten och avfall"),
    "F": ("Construction", "Byggverksamhet"),
    "G": ("Trade & motor-vehicle repair", "Handel"),
    "H": ("Transport & storage", "Transport och magasinering"),
    "I": ("Hotels & restaurants", "Hotell och restauranger"),
    "J": ("Information & communication", "Information och kommunikation"),
    "K": ("Finance & insurance", "Finans och försäkring"),
    "L": ("Real estate", "Fastigheter"),
    "M+N": ("Professional, research & support services", "Företagstjänster och forskning"),
    "O": ("Public administration & defence", "Offentlig förvaltning och försvar"),
    "P": ("Education", "Utbildning"),
    "Q": ("Health & social care", "Vård och omsorg"),
    "R+S+T+U": ("Culture, recreation & other services", "Kultur, fritid och andra tjänster"),
}
SSYK0 = "SSYK0"
SSYK0_TITLE = ("Armed forces occupations (SSYK 0)", "Militära yrken (SSYK 0)")


def _d(id, name, name_sv, short, short_sv, color, groups, sub, badge, labels, description, description_sv,
       caveat=None, caveat_sv=None):
    return {
        "id": id, "name": name, "name_sv": name_sv, "short": short, "short_sv": short_sv,
        "icon": "d-" + id.replace("_", "-"), "color": color, "sni": groups,
        "sub": {k: v[0] for k, v in sub.items()}, "sub_sv": {k: v[1] for k, v in sub.items()},
        "badge": {"id": badge[0], "label": badge[1], "label_sv": badge[2],
                  "labels": {k: v[0] for k, v in labels.items()}, "labels_sv": {k: v[1] for k, v in labels.items()}},
        "description": description, "description_sv": description_sv, "caveat": caveat, "caveat_sv": caveat_sv,
    }


CATALOG = [
    _d("campus", "Campus", "Campus", "Campus", "Campus", "#4a7bd0", ["J", "M+N", "P"],
       {"J": ("IT & media", "IT och media"), "M+N": ("Business & research services", "Företagstjänster"),
        "P": ("Education", "Utbildning")},
       ("scientific", "Knowledge kommun", "Kunskapskommun"),
       {"J": ("Tech kommun", "Teknikkommun"), "M+N": ("Knowledge kommun", "Kunskapskommun"), "P": ("Education kommun", "Utbildningskommun")},
       "Knowledge work: IT and media (J), professional, scientific and business support services (M+N) and "
       "education (P).",
       "Kunskapsarbete: IT och media (J), företagstjänster, forskning och stödtjänster (M+N) samt utbildning (P).",
       "SCB publishes M (professional and research) and N (support services such as staffing and cleaning) only "
       "together.",
       "SCB redovisar M (konsulter och forskning) och N (stödtjänster som bemanning och städ) bara tillsammans."),
    _d("commercial_hub", "Commercial hub", "Finanskvarter", "Finance", "Finans", "#d0a23a", ["K"], {},
       ("commercial", "Finance kommun", "Finanskommun"), {},
       "Finance and insurance: banks, insurers, fund managers.",
       "Finans och försäkring: banker, försäkringsbolag, fondförvaltare."),
    _d("industrial_zone", "Industrial zone", "Industriområde", "Industry", "Industri", "#c2643a", ["B+C"], {},
       ("industrial", "Factory kommun", "Industrikommun"), {},
       "Mining and manufacturing: mines, mills, factories and workshops.",
       "Gruvor och tillverkning: gruvor, bruk, fabriker och verkstäder."),
    _d("harbor", "Transport hub", "Transportnav", "Transport", "Transport", "#2f8fb0", ["H"], {},
       ("maritime", "Transport hub", "Transportkommun"), {},
       "Transport and storage: ports, shipping, airports, railways, haulage and warehouses.",
       "Transport och magasinering: hamnar, sjöfart, flygplatser, järnväg, åkerier och lager.",
       "SCB publishes all transport as one group, so ports, airports and depots are not told apart.",
       "SCB redovisar all transport som en grupp, så hamnar, flygplatser och lager skiljs inte åt."),
    _d("theater_square", "Theater square", "Kulturkvarter", "Culture", "Kultur", "#a15bc4", ["R+S+T+U"], {},
       ("cultural", "Arts kommun", "Kulturkommun"), {},
       "Culture, recreation and other services: theatres, museums, sports, organisations and personal services.",
       "Kultur, fritid och andra tjänster: teatrar, museer, idrott, organisationer och personliga tjänster.",
       "SCB publishes R, S, T and U only together, so it includes hairdressers, churches and trade unions.",
       "SCB redovisar R, S, T och U bara tillsammans, så frisörer, trossamfund och fackförbund ingår."),
    _d("entertainment_complex", "Entertainment complex", "Turism och nöje", "Tourism", "Turism", "#d0508a", ["I"], {},
       ("entertainment", "Resort kommun", "Turistkommun"), {},
       "Hotels, restaurants and holiday accommodation.",
       "Hotell, restauranger och annat boende för besökare."),
    _d("government_plaza", "Government plaza", "Myndighetskvarter", "Government", "Myndigheter", "#8a9a5b", ["O"], {},
       ("governmental", "Government kommun", "Myndighetskommun"), {},
       "Public administration and defence: government agencies, courts, police, kommun and region offices, the "
       "armed forces.",
       "Offentlig förvaltning och försvar: myndigheter, domstolar, polis, kommun- och regionförvaltning, "
       "Försvarsmakten.",
       "Schools and hospitals are not public administration (they count in Campus and in health care).",
       "Skolor och sjukhus räknas inte som förvaltning (de ingår i Campus och i vård och omsorg)."),
    _d("encampment", "Encampment", "Garnison", "Garrison", "Garnison", "#8a4a3a", [SSYK0], {},
       ("militaristic", "Military kommun", "Garnisonskommun"), {},
       "Armed forces: employees in military occupations (SSYK 2012 major group 0), counted where they work.",
       "Försvarsmakten: anställda i militära yrken (SSYK 2012 yrkesområde 0), räknade där de arbetar.",
       "Measured by occupation, not by industry: a share of employees with a known occupation.",
       "Mäts efter yrke, inte bransch: andel av de anställda med känt yrke."),
    _d("aqueduct", "Aqueduct & dam", "Kraftverk och vatten", "Utilities", "Energi", "#3aa0a0", ["D+E"], {},
       ("utility", "Utility kommun", "Energikommun"), {},
       "Energy, water and waste: power stations, grids, district heating, waterworks and recycling.",
       "Energi, vatten och avfall: kraftverk, elnät, fjärrvärme, vattenverk och återvinning."),
    _d("farmland", "Farms & forests", "Jord och skog", "Farms", "Jord och skog", "#6c9a3a", ["A"], {},
       ("agrarian", "Rural kommun", "Landsbygdskommun"), {},
       "Agriculture, forestry and fishing.",
       "Jordbruk, skogsbruk och fiske.",
       "Counts the employed, so part-time farmers whose main job is elsewhere are missing.",
       "Räknar förvärvsarbetande, så deltidslantbrukare med annat huvudjobb saknas."),
]
BY_ID = {d["id"]: d for d in CATALOG}

RULE_TEXT = (
    f"A district appears when the jobs in its industries have a location quotient (the city's share of jobs in them "
    f"divided by Sweden's share) of at least {MIN_LQ:g} and number at least {MIN_JOBS:,} or {MIN_SHARE:.0%} of the "
    f"city's jobs, or when one of its listed specialities alone has a quotient of at least {SPECIALTY_LQ:g} with as "
    f"many jobs. Districts are ranked by how many jobs they have above the national norm (jobs minus jobs divided "
    f"by the quotient); up to {MAX_PER_CITY} per city. Jobs are counted where people work (SCB, employed 15-74 by "
    f"workplace, SNI 2007 groups); a metro adds up its kommuner. The Garrison uses employees in military "
    f"occupations instead. The city type is named after the strongest district, or after a listed district with a "
    f"quotient of at least {BADGE_LQ:g} and at least {BADGE_SHARE:.0%} of the city's jobs when there is one; "
    f"the national capital (Stockholm, seat of the Riksdag and the government) always has a Government plaza and "
    f"the city type 'Capital city'."
)
RULE_TEXT_SV = (
    f"Ett distrikt visas när jobben i dess branscher har en lokaliseringskvot (stadens andel av jobben i dem delat "
    f"med rikets andel) på minst {str(MIN_LQ).replace('.', ',')} och är minst {format(MIN_JOBS, ',').replace(',', ' ')}"
    f" eller {MIN_SHARE * 100:.0f} % av stadens jobb, eller när en av dess specialiteter ensam har en kvot på minst "
    f"{str(SPECIALTY_LQ).replace('.', ',')} med lika många jobb. Distrikten rangordnas efter hur många jobb de har "
    f"utöver det normala för riket (jobb minus jobb delat med kvoten); högst {MAX_PER_CITY} per stad. Jobben räknas "
    f"där de utförs (SCB, förvärvsarbetande 15–74 år efter arbetsställe, SNI 2007-grupper); ett storstadsområde är "
    f"summan av sina kommuner. Garnisonen mäts i stället med anställda i militära yrken. Stadstypen får namn efter "
    f"det starkaste distriktet, eller efter ett distrikt med en kvot på minst {BADGE_LQ:g} och minst "
    f"{BADGE_SHARE * 100:.0f} % av "
    f"stadens jobb om det finns ett; huvudstaden (Stockholm, där riksdag och regering sitter) har alltid ett "
    f"myndighetskvarter och stadstypen 'Huvudstad'."
)


# --- metrics ---------------------------------------------------------------------------------------------------------


def _jobs(regs: list[dict]) -> dict | None:
    """Jobs by workplace per SNI group (+ SSYK0 and its own total), summed over regions; None if any is missing."""
    out = {"total": 0, "groups": {k: 0 for k in SNI_TITLES}, SSYK0: 0, "occ_total": 0}
    occ_ok = True
    for r in regs:
        ew = r.get("employed_work")
        if not ew or not ew.get("total"):
            return None
        out["total"] += ew["total"]
        for k in SNI_TITLES:
            out["groups"][k] += ew["by_sni"].get(k) or 0
        occ = (r.get("occupation_work") or {}).get("by_ssyk")
        if occ:
            out[SSYK0] += occ.get("0") or 0
            out["occ_total"] += sum(v for k, v in occ.items() if k != "unknown" and v)
        else:
            occ_ok = False
    if not occ_ok:
        out[SSYK0] = None
    return out


def _emp_total(j: dict, groups: list[str]) -> tuple[float | None, float]:
    """(jobs in the groups, the total they are a share of)."""
    if groups == [SSYK0]:
        return j[SSYK0], j["occ_total"]
    return sum(j["groups"][g] for g in groups), j["total"]


def _lq(j: dict, nat: dict, groups: list[str]) -> tuple[float | None, int | None, float | None]:
    emp, tot = _emp_total(j, groups)
    nemp, ntot = _emp_total(nat, groups)
    if emp is None or not tot or not nemp or not ntot:
        return None, None, None
    share = emp / tot
    return share / (nemp / ntot), round(emp), share


def _passes(lq, emp, share) -> bool:
    return lq is not None and lq >= MIN_LQ and (emp >= MIN_JOBS or share >= MIN_SHARE)


def districts_for(j: dict, nat: dict, capital: bool = False) -> list[dict]:
    out = []
    for d in CATALOG:
        lq, emp, share = _lq(j, nat, d["sni"])
        if lq is None:
            continue
        broad = _passes(lq, emp, share)
        best_sub = None
        for s in d["sub"]:
            slq, semp, sshare = _lq(j, nat, [s])
            if slq is None or slq <= 1:
                continue
            cand = {"sub": s, "sub_lq": round(slq, 2), "sub_emp": semp, "sub_share": sshare,
                    "qualifies": slq >= SPECIALTY_LQ and (semp >= MIN_JOBS or sshare >= MIN_SHARE)}
            if best_sub is None or (cand["qualifies"], semp - semp / slq) > (best_sub["qualifies"], best_sub["sub_emp"] - best_sub["sub_emp"] / best_sub["sub_lq"]):
                best_sub = cand
        via = "broad" if broad else "specialty" if best_sub and best_sub["qualifies"] else None
        if not via:
            continue
        strength = emp - emp / lq if lq > 0 else 0
        if best_sub and best_sub["qualifies"]:
            strength = max(strength, best_sub["sub_emp"] - best_sub["sub_emp"] / best_sub["sub_lq"])
        out.append({
            "id": d["id"], "lq": round(lq, 2), "emp": emp, "share": round(share, 4),
            "sub": best_sub["sub"] if best_sub else None, "sub_lq": best_sub["sub_lq"] if best_sub else None,
            "sub_emp": best_sub["sub_emp"] if best_sub else None, "via": via, "strength": round(strength),
            "basis": "ssyk" if d["sni"] == [SSYK0] else "sni",
        })
    out.sort(key=lambda x: -x["strength"])
    out = out[:MAX_PER_CITY]
    if capital and not any(d["id"] == "government_plaza" for d in out):
        # The seat of the Riksdag and the government: always a Government plaza, whatever its quotient.
        lq, emp, share = _lq(j, nat, BY_ID["government_plaza"]["sni"])
        if lq is not None:
            out = out[:MAX_PER_CITY - 1] + [{
                "id": "government_plaza", "lq": round(lq, 2), "emp": emp, "share": round(share, 4), "sub": None,
                "sub_lq": None, "sub_emp": None, "via": "capital", "strength": round(max(0, emp - emp / lq)),
                "basis": "sni"}]
    return out


def badge_for(ds: list[dict], capital: bool) -> dict | None:
    if not ds:
        return None
    pick = ds[0]
    extreme = [d for d in ds if d["lq"] >= BADGE_LQ and d["share"] >= BADGE_SHARE]
    if extreme:
        pick = extreme[0]
    if capital and any(d["id"] == "government_plaza" for d in ds):
        pick = next(d for d in ds if d["id"] == "government_plaza")
    c = BY_ID[pick["id"]]
    b = c["badge"]
    sub = pick.get("sub") if pick.get("sub_lq") and pick["sub_lq"] >= SPECIALTY_LQ else None
    label, label_sv = b["label"], b["label_sv"]
    if sub and sub in b["labels"]:
        label, label_sv = b["labels"][sub], b["labels_sv"][sub]
    if capital and pick["id"] == "government_plaza":
        label, label_sv = "Capital city", "Huvudstad"
    out = {"id": b["id"], "label": label, "label_sv": label_sv, "district": pick["id"], "basis": pick["basis"]}
    if capital and pick["id"] == "government_plaza":
        out["text"] = "Seat of the Riksdag, the government and most central agencies"
        out["text_sv"] = "Säte för riksdagen, regeringen och de flesta centrala myndigheterna"
        return out
    what_lq = pick["sub_lq"] if sub else pick["lq"]
    if sub:
        what = SNI_TITLES[sub]
    elif c["sni"] == [SSYK0]:
        what = SSYK0_TITLE
    elif len(c["sni"]) == 1:
        what = SNI_TITLES[c["sni"][0]]
    else:
        what = (c["name"], c["name_sv"])
    out["text"] = f"{what[0]}: {what_lq:.1f}× the national share of jobs"
    out["text_sv"] = f"{what[1]}: {_sv(what_lq, 1)} gånger rikets andel av jobben"
    return out


def _sv(x: float, d: int = 2) -> str:
    """A number the Swedish way: decimal comma."""
    return f"{x:.{d}f}".replace(".", ",")


def top_for(j: dict, nat: dict) -> list[dict]:
    rows = []
    for g in SNI_TITLES:
        lq, emp, share = _lq(j, nat, [g])
        if lq is None or emp <= 0:
            continue
        rows.append({"sni": g, "emp": emp, "share": round(share, 4), "lq": round(lq, 2)})
    rows.sort(key=lambda r: -r["lq"])
    return rows[:TOP_GROUPS]


def build() -> None:
    scb = load_interim("scb")
    regions = scb["regions"]
    years = scb.get("years", {})
    cities = json.loads((WEB_DATA / "cities.json").read_text(encoding="utf-8"))
    nat = _jobs([regions["00"]])
    if nat is None:
        raise ValueError("scb interim has no employed_work for riket (00)")

    out_cities = {}
    for c in cities:
        codes = c.get("counties") or [c["id"]]
        regs = [regions[k] for k in codes if k in regions]
        j = _jobs(regs) if regs and len(regs) == len(codes) else None
        if j is None:
            out_cities[c["id"]] = None
            continue
        ds = districts_for(j, nat, bool(c.get("capital")))
        out_cities[c["id"]] = {
            "emp": j["total"], "avg_pay": None, "counties": [len(regs), len(codes)],
            "top": top_for(j, nat), "districts": ds, "badge": badge_for(ds, bool(c.get("capital"))),
        }

    out_kommuner = {}
    for code, r in sorted(regions.items()):
        if r.get("level") != "kommun":
            continue
        j = _jobs([r])
        if j is None:
            continue
        out_kommuner[code] = {"emp": j["total"], "districts": [[d["id"], d["lq"], d["emp"]] for d in districts_for(j, nat)]}

    industries = {g: {"title": t[0], "title_sv": t[1], "nat_emp": nat["groups"][g]} for g, t in SNI_TITLES.items()}
    industries[SSYK0] = {"title": SSYK0_TITLE[0], "title_sv": SSYK0_TITLE[1], "nat_emp": nat[SSYK0]}
    year = years.get("employment")
    doc = {
        "version": 1,
        "vintage": f"SCB BAS {year}, employed by workplace (SNI 2007); occupations {years.get('occupation_work')}",
        "vintage_sv": f"SCB BAS {year}, förvärvsarbetande efter arbetsställe (SNI 2007); yrken {years.get('occupation_work')}",
        "year": year,
        "sources": ["scb"],
        "rule": {
            "min_lq": MIN_LQ, "min_jobs": MIN_JOBS, "min_share": MIN_SHARE, "specialty_lq": SPECIALTY_LQ,
            "max_per_city": MAX_PER_CITY, "badge_lq": BADGE_LQ, "badge_share": BADGE_SHARE,
            "text": RULE_TEXT, "text_sv": RULE_TEXT_SV,
        },
        "catalog": CATALOG,
        "industries": industries,
        "national": {"emp": nat["total"], "avg_pay": None},
        "cities": out_cities,
        "counties": out_kommuner,
    }
    write_web("districts.json", doc)


# ---------------------------------------------------------------------------------------------- check


def check(web_dir: Path) -> list[tuple[str, str]]:
    p = Path(web_dir) / "districts.json"
    if not p.exists():
        return [("NOTE", "districts.json: missing (optional, skipped)")]
    try:
        doc = json.loads(p.read_text(encoding="utf-8"))
    except ValueError as exc:
        return [("FAIL", f"districts.json: invalid JSON ({exc})")]
    out: list[tuple[str, str]] = []
    for k in ("version", "rule", "catalog", "national", "cities", "counties"):
        if k not in doc:
            out.append(("FAIL", f"districts.json: missing key {k!r}"))
    if out:
        return out
    ids = {c["id"] for c in doc["catalog"]}
    n_badge = 0
    for cid, r in doc["cities"].items():
        if r is None:
            continue
        if len(r["districts"]) > MAX_PER_CITY:
            out.append(("FAIL", f"districts.json: {cid} has more than {MAX_PER_CITY} districts"))
        for d in r["districts"]:
            if d["id"] not in ids:
                out.append(("FAIL", f"districts.json: {cid} unknown district {d['id']}"))
        b = r.get("badge")
        if b:
            n_badge += 1
            if b["district"] not in {d["id"] for d in r["districts"]}:
                out.append(("FAIL", f"districts.json: {cid} badge district not among its districts"))
    if any(lv == "FAIL" for lv, _ in out):
        return out[:50]
    out.append(("PASS", f"districts.json: {len(doc['cities'])} cities ({n_badge} with a city type), "
                        f"{len(doc['counties'])} kommuner"))
    return out
