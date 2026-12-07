"""Statistics Sweden (SCB) regional statistics for every kommun, län and the nation.

Everything comes from SCB's Statistikdatabasen through the PxWeb API v2 (GET requests:
`/tables/<id>/data?valueCodes[<dim>]=...`, json-stat2), plus Kolada (v3) for the commuting
counts that SCB itself only publishes per kommun up to 2021 (Kolada republishes SCB's BAS
figures). Each request asks only for the codes it needs; `top(1)` picks the newest period, so
the year of every figure is read back from the response and recorded in "years".

Regions: "00" riket, "01".."25" the 21 län, "0114".."2584" the 290 kommuner.
"""

from __future__ import annotations

import json
import time
from pathlib import Path
from urllib.parse import quote

from ..core.source import Source, SourceInfo

API = "https://api.scb.se/OV0104/v2beta/api/v2/"
KOLADA = "https://api.kolada.se/v3/"
ALL_REGIONS = "*"  # tables whose region list is exactly riket + län + kommuner
ADMIN_REGIONS = "??,????"  # tables that also list DeSO/RegSO areas: 2- and 4-character codes only


def _codes(*xs) -> str:
    return ",".join(str(x) for x in xs)


SINGLE_AGES_0_100 = _codes(*range(100), "100+1")  # TAB5557: 0..99 and 100+

# key: (table id, {dimension: value codes}, what it is). The raw file is <key>.json.
REQUESTS: dict[str, tuple[str, dict[str, str], str]] = {
    "population": ("TAB628", {"Region": ALL_REGIONS, "Kon": "1+2", "ContentsCode": "BE0101U2,BE0101U3",
                              "Tid": "from(2000)"}, "Population 31 Dec and land area"),
    "age": ("TAB5557", {"Region": ALL_REGIONS, "Civilstand": "SC", "Alder": SINGLE_AGES_0_100, "Kon": "TotSa",
                        "ContentsCode": "000007ME", "Tid": "top(1)"}, "Population by single year of age"),
    "mean_age": ("TAB637", {"Region": ALL_REGIONS, "Kon": "1+2", "ContentsCode": "BE0101G9", "Tid": "top(1)"},
                 "Mean age (medelålder)"),
    "birth": ("TAB6572", {"Region": ADMIN_REGIONS, "Fodelseregion": "sv,tot", "Kon": "1+2",
                          "ContentsCode": "000007Y5", "Tid": "top(1)"}, "Population born in Sweden / abroad"),
    "employment": ("TAB3204", {"Region": ALL_REGIONS, "Kon": "1+2", "SNI2007": "*", "Fodelseregion": "tot",
                               "ContentsCode": "000002XH,000002XI", "Tid": "top(1)"},
                   "Employed 15-74 (BAS) by industry, by residence and by workplace"),
    "unemployment": ("TAB3200", {"Region": ALL_REGIONS, "Kon": "1+2", "Alder": "20-64", "Fodelseregion": "tot",
                                 "ContentsCode": "000002NT,000002NM,000002NL,000002NU,000002NN", "Tid": "top(1)"},
                     "Labour-market status 20-64 (BAS)"),
    "occupation_work": ("TAB4434", {"Region": ALL_REGIONS, "Yrke2012": "*", "Kon": "*", "ContentsCode": "000006XX",
                                    "Tid": "top(1)"}, "Employees by occupation (SSYK 2012), by workplace"),
    "occupation_res": ("TAB4441", {"Region": ALL_REGIONS, "Yrke2012": "*", "Alder": "*", "Kon": "*",
                                   "ContentsCode": "000006Y0", "Tid": "top(1)"},
                       "Employees by occupation (SSYK 2012), by residence (län and riket only)"),
    "income": ("TAB3554", {"Region": ALL_REGIONS, "Kon": "1+2", "Alder": "20-64", "Inkomstklass": "TOT",
                           "ContentsCode": "HE0110J7,HE0110J8,HE0110J9", "Tid": "top(1)"},
               "Total earned income (sammanräknad förvärvsinkomst) 20-64"),
    "disp_income": ("TAB1121", {"Region": ALL_REGIONS, "InkomstTyp": "DispInkInkl", "ContentsCode": "000006R7",
                                "Tid": "top(1)"}, "Median disposable income per consumption unit"),
    "education_m": ("TAB3981", {"Region": ALL_REGIONS, "Alder": _codes(*range(25, 65)), "UtbildningsNiva": "*",
                                "Kon": "1", "ContentsCode": "UF0506A1", "Tid": "top(1)"},
                    "Population 25-64 by highest education level (men)"),
    "education_f": ("TAB3981", {"Region": ALL_REGIONS, "Alder": _codes(*range(25, 65)), "UtbildningsNiva": "*",
                                "Kon": "2", "ContentsCode": "UF0506A1", "Tid": "top(1)"},
                    "Population 25-64 by highest education level (women)"),
    "tenure": ("TAB6253", {"Region": ADMIN_REGIONS, "Upplatelseform": "*", "ContentsCode": "000007DQ",
                           "Tid": "top(1)"}, "Persons by tenure of their dwelling"),
    "house_price": ("TAB1169", {"Region": ALL_REGIONS, "Fastighetstyp": "220", "ContentsCode": "BO0501C1,BO0501C2",
                                "Tid": "top(1)"}, "Sold one- or two-dwelling houses for permanent living"),
    "gdp_lan": ("TAB3138", {"Region": "*", "ContentsCode": "NR0105AH", "Tid": "top(1)"},
                "Gross regional product, län (ENS2010)"),
    "gdp_kommun": ("TAB3143", {"Region": "*", "ContentsCode": "NR0105AW", "Tid": "top(1)"},
                   "Gross regional product, kommun (ENS2010)"),
    "election": ("TAB2706", {"Region": "*", "Partimm": "*", "ContentsCode": "ME0104B6", "Tid": "2022,top(1)"},
                 "Riksdag election results by kommun"),
}

KOLADA_COMMUTE = {"in": "N02277", "out": "N02278"}  # BAS in-/out-commuters across the kommun border

SNI_LABELS_EN = {
    "A": "Agriculture, forestry and fishing", "B+C": "Mining and manufacturing", "D+E": "Energy, water and waste",
    "F": "Construction", "G": "Trade and motor-vehicle repair", "H": "Transport and storage",
    "I": "Hotels and restaurants", "J": "Information and communication", "K": "Finance and insurance",
    "L": "Real estate", "M+N": "Professional, scientific, administrative and support services",
    "O": "Public administration and defence", "P": "Education", "Q": "Health and social work",
    "R+S+T+U": "Arts, recreation and other services", "US": "Unknown",
}
SSYK1_LABELS = {  # SSYK 2012 major groups (yrkesområden)
    "0": "Yrken med krav på militär utbildning", "1": "Chefsyrken",
    "2": "Yrken med krav på fördjupad högskolekompetens", "3": "Yrken med krav på högskolekompetens eller motsvarande",
    "4": "Yrken inom administration och kundtjänst", "5": "Service-, omsorgs- och försäljningsyrken",
    "6": "Yrken inom lantbruk, trädgård, skogsbruk och fiske", "7": "Yrken inom byggverksamhet och tillverkning",
    "8": "Yrken inom maskinell tillverkning och transport m.m.", "9": "Yrken med krav på kortare utbildning eller introduktion",
    "unknown": "Okänt yrke",
}
EDUCATION = {  # our key: (SUN levels of TAB3981, label)
    "forgymnasial": (("1", "2"), "Förgymnasial utbildning"),
    "gymnasial": (("3", "4"), "Gymnasial utbildning"),
    "eftergymnasial_lt3": (("5",), "Eftergymnasial utbildning, mindre än 3 år"),
    "eftergymnasial_ge3": (("6",), "Eftergymnasial utbildning, 3 år eller mer"),
    "forskarutbildning": (("7",), "Forskarutbildning"),
    "unknown": (("US",), "Uppgift saknas"),
}
TENURE = {"aganderatt": "ÄG/ANDEL", "bostadsratt": "BOSTADSRÄTT", "hyresratt": "HYRESRÄTT", "okand": "ÖVRIGT"}
PARTIES = {"M": "M", "C": "C", "L": "FP", "KD": "KD", "S": "S", "V": "V", "MP": "MP", "SD": "SD", "other": "ÖVRIGA"}
AGE_GROUPS = {"0-17": (0, 17), "18-34": (18, 34), "35-64": (35, 64), "65+": (65, 200)}


def _url(table: str, sel: dict[str, str]) -> str:
    q = "".join(f"&valueCodes[{d}]={quote(v, safe=',*?()')}" for d, v in sel.items())
    return f"{API}tables/{table}/data?lang=sv&outputFormat=json-stat2{q}"


class JStat:
    """A json-stat2 dataset: get(Region="0180", Tid="2025", ...) → value (None if missing)."""

    def __init__(self, path: Path):
        d = json.loads(path.read_text(encoding="utf-8"))
        self.ids, self.size, self.value = d["id"], d["size"], d["value"]
        self.dims = {k: d["dimension"][k]["category"] for k in self.ids}
        self.index = {k: c["index"] for k, c in self.dims.items()}
        self.label = d.get("label", "")
        self.updated = d.get("updated")
        if isinstance(self.value, dict):  # sparse form
            self.value = [self.value.get(str(i)) for i in range(_prod(self.size))]

    def codes(self, dim: str) -> list[str]:
        idx = self.index[dim]
        return sorted(idx, key=idx.get) if isinstance(idx, dict) else list(idx)

    def names(self, dim: str) -> dict[str, str]:
        return self.dims[dim].get("label", {})

    def year(self) -> int:
        return int(max(self.codes("Tid")))

    def get(self, **sel):
        pos = 0
        for dim, n in zip(self.ids, self.size):
            if dim in sel:
                i = self.index[dim][sel[dim]] if isinstance(self.index[dim], dict) else self.index[dim].index(sel[dim])
            elif n == 1:
                i = 0
            else:
                raise KeyError(f"{dim} not given")
            pos = pos * n + i
        return self.value[pos]


def _prod(xs):
    p = 1
    for x in xs:
        p *= x
    return p


def _num(v):
    return None if v is None else (int(v) if float(v).is_integer() else float(v))


def _sum(vals):
    vals = list(vals)
    return None if not vals or any(v is None for v in vals) else _num(sum(vals))


class Scb(Source):
    info = SourceInfo(
        id="scb",
        title="Statistikdatabasen: regional statistics for kommuner, län and riket",
        publisher="Statistics Sweden (SCB)",
        homepage="https://www.statistikdatabasen.scb.se/",
        license="CC0 / free to use (SCB open data)",
        description="Population (31 Dec) and its history, land area, age, country of birth, employment by industry "
        "(by residence and by workplace) and labour-market status from the BAS register, occupations (SSYK 2012), "
        "earned and disposable income, education, housing tenure, house prices, gross regional product and Riksdag "
        "election results for all 290 kommuner, 21 län and Sweden, from SCB's PxWeb API. Commuting counts are SCB's "
        "BAS figures as republished by Kolada (RKA).",
        used_for=["Population and growth", "Age and origin of citizens", "Jobs by industry and occupation",
                  "Income and unemployment", "Education", "Housing", "Regional GDP", "Commuting", "Elections"],
    )

    # ---------------------------------------------------------------- fetch

    def _get(self, url: str, rel: str, force: bool) -> Path:
        cached = (self.raw_dir / rel).exists() and not force
        p = self.download(url, rel, force=force)
        if not cached:
            time.sleep(0.5)  # SCB allows 30 calls per 10 s
        return p

    def fetch(self, force=False):
        for key, (table, sel, _) in REQUESTS.items():
            self._get(_url(table, sel), f"{key}.json", force)
            self._get(f"{API}tables/{table}?lang=sv", f"meta/{table}.json", force)
        # Kolada: the newest year published for the commuting KPIs, then their values for the 290 kommuner.
        meta = self._get(f"{KOLADA}kpi/{','.join(KOLADA_COMMUTE.values())}", "kolada_commute_kpi.json", force)
        year = min(int(k["publ_period"]) for k in json.loads(meta.read_text(encoding="utf-8"))["values"])
        for n, chunk in enumerate(self._kolada_chunks()):  # Kolada takes at most 25 municipalities per call
            self._get(f"{KOLADA}data/kpi/{','.join(KOLADA_COMMUTE.values())}/municipality/{','.join(chunk)}"
                      f"/year/{year}", f"kolada/commute_{n:02d}.json", force)

    def _kolada_chunks(self) -> list[list[str]]:
        kommuner = [c for c in JStat(self.raw_dir / "population.json").codes("Region") if len(c) == 4]
        return [kommuner[i:i + 25] for i in range(0, len(kommuner), 25)]

    # ---------------------------------------------------------------- process

    def process(self):
        raw = {key: JStat(self.raw_dir / f"{key}.json") for key in REQUESTS}
        pop = raw["population"]
        names = {c: n for c, n in pop.names("Region").items()}
        codes = pop.codes("Region")
        kommuner = [c for c in codes if len(c) == 4]
        lan = [c for c in codes if len(c) == 2 and c != "00"]
        assert len(kommuner) == 290, f"expected 290 kommuner, got {len(kommuner)}"
        assert len(lan) == 21, f"expected 21 län, got {len(lan)}"
        assert "00" in codes
        regions = {c: {"level": "riket" if c == "00" else "lan" if len(c) == 2 else "kommun",
                       "lan": c[:2] if len(c) == 4 else None} for c in codes}
        years: dict[str, object] = {}

        def put(key, fn):
            for c in codes:
                regions[c][key] = fn(c)

        # population, series, land area
        tid = pop.codes("Tid")
        py = max(t for t in tid if pop.get(Region="00", ContentsCode="BE0101U2", Tid=t) is not None)
        years["population"] = int(py)
        put("population", lambda c: _num(pop.get(Region=c, ContentsCode="BE0101U2", Tid=py)))
        put("pop_series", lambda c: {t: _num(pop.get(Region=c, ContentsCode="BE0101U2", Tid=t)) for t in tid
                                     if pop.get(Region=c, ContentsCode="BE0101U2", Tid=t) is not None})
        put("land_km2", lambda c: _num(pop.get(Region=c, ContentsCode="BE0101U3", Tid=py)))
        years["land_km2"] = int(py)

        # age
        a = raw["age"]
        years["age"] = a.year()
        age_codes = a.codes("Alder")

        def age(c):
            out = {}
            for g, (lo, hi) in AGE_GROUPS.items():
                out[g] = _sum(a.get(Region=c, Alder=k) for k in age_codes if lo <= (100 if k == "100+1" else int(k)) <= hi)
            return out

        put("age", age)
        m = raw["mean_age"]
        years["mean_age"] = m.year()
        put("mean_age", lambda c: _num(m.get(Region=c)))

        # country of birth (region codes there are "0180" etc. among DeSO/RegSO codes we filtered out)
        b = raw["birth"]
        years["birth"] = b.year()

        def birth(c, which):
            tot, sv = b.get(Region=c, Fodelseregion="tot"), b.get(Region=c, Fodelseregion="sv")
            if tot is None or sv is None:
                return None
            return int(sv) if which == "sv" else int(tot - sv)

        put("born_in_sweden", lambda c: birth(c, "sv"))
        put("foreign_born", lambda c: birth(c, "ut"))

        # employment by industry (BAS, 15-74), by residence and by workplace
        e = raw["employment"]
        years["employment"] = e.year()
        sni = [k for k in e.codes("SNI2007") if k != "A-U+US"]

        def emp(c, cc):
            return {"total": _num(e.get(Region=c, SNI2007="A-U+US", ContentsCode=cc)),
                    "by_sni": {k: _num(e.get(Region=c, SNI2007=k, ContentsCode=cc)) for k in sni}}

        put("employed_res", lambda c: emp(c, "000002XI"))
        put("employed_work", lambda c: emp(c, "000002XH"))

        # unemployment (BAS, 20-64)
        u = raw["unemployment"]
        years["unemployment"] = u.year()

        def unemp(c):
            n, tot = u.get(Region=c, ContentsCode="000002NM"), u.get(Region=c, ContentsCode="000002NU")
            rate = u.get(Region=c, ContentsCode="000002NN")
            return {"unemployment": None if n is None or not tot else round(n / tot, 5),
                    "unemployment_lf": None if rate is None else round(rate / 100, 5),
                    "unemployed_20_64": _num(n), "pop_20_64": _num(tot),
                    "employed_20_64": _num(u.get(Region=c, ContentsCode="000002NT"))}

        for c in codes:
            regions[c].update(unemp(c))

        # occupations, SSYK 2012 major groups (3-digit codes summed by first digit; "0002" = unknown)
        def ssyk1(ds, c, extra_dims):
            if c not in ds.index["Region"]:
                return None
            out = {k: 0 for k in SSYK1_LABELS}
            combos = [{}]
            for d in extra_dims:
                combos = [{**x, d: v} for x in combos for v in ds.codes(d)]
            for y in ds.codes("Yrke2012"):
                g = "unknown" if len(y) != 3 else y[0]
                for x in combos:
                    v = ds.get(Region=c, Yrke2012=y, **x)
                    if v is not None:
                        out[g] += int(v)
            return {"total": sum(out.values()), "by_ssyk": out}

        ow, orr = raw["occupation_work"], raw["occupation_res"]
        years["occupation_work"], years["occupation_res"] = ow.year(), orr.year()
        put("occupation_work", lambda c: ssyk1(ow, c, ["Kon"]))
        put("occupation_res", lambda c: ssyk1(orr, c, ["Alder", "Kon"]) if len(c) == 2 else None)

        # income
        i = raw["income"]
        years["income"] = i.year()

        def tkr(v):
            return None if v is None else int(round(v * 1000))

        put("median_income", lambda c: tkr(i.get(Region=c, ContentsCode="HE0110J8")))
        put("mean_income", lambda c: tkr(i.get(Region=c, ContentsCode="HE0110J7")))
        di = raw["disp_income"]
        years["disp_income"] = di.year()
        put("median_disp_income_cu", lambda c: tkr(di.get(Region=c)))

        # education 25-64
        em, ef = raw["education_m"], raw["education_f"]
        years["education"] = em.year()
        ages = em.codes("Alder")

        def edu(c):
            return {k: _sum(ds.get(Region=c, Alder=ag, UtbildningsNiva=lv)
                            for ds in (em, ef) for ag in ages for lv in levels)
                    for k, (levels, _) in EDUCATION.items()}

        put("education", edu)

        # tenure (persons)
        t = raw["tenure"]
        years["tenure"] = t.year()
        put("tenure", lambda c: {k: _num(t.get(Region=c, Upplatelseform=v)) for k, v in TENURE.items()})

        # house prices
        h = raw["house_price"]
        years["house_price"] = h.year()
        put("house_price", lambda c: tkr(h.get(Region=c, ContentsCode="BO0501C2")))
        put("house_sales", lambda c: _num(h.get(Region=c, ContentsCode="BO0501C1")))

        # GDP (mnkr → SEK): län and riket from TAB3138, kommuner from TAB3143
        gl, gk = raw["gdp_lan"], raw["gdp_kommun"]
        years["gdp"] = gl.year()
        years["gdp_kommun"] = gk.year()

        def gdp(c):
            ds = gk if len(c) == 4 else gl
            v = ds.get(Region=c) if c in ds.index["Region"] else None
            return None if v is None else int(round(v * 1e6))

        put("gdp", gdp)

        # commuting (Kolada, BAS): kommuner only
        kol_files = [f"kolada/commute_{n:02d}.json" for n in range(len(self._kolada_chunks()))]
        kol = [r for f in kol_files for r in json.loads((self.raw_dir / f).read_text(encoding="utf-8"))["values"]]
        kcount = {(r["kpi"], r["municipality"]): next((v["value"] for v in r["values"] if v["gender"] == "T"), None)
                  for r in kol}
        years["commute"] = max(r["period"] for r in kol)
        for c in codes:
            if len(c) != 4:
                regions[c]["commute"] = None
                continue
            cin, cout = kcount.get((KOLADA_COMMUTE["in"], c)), kcount.get((KOLADA_COMMUTE["out"], c))
            res = regions[c]["employed_res"]["total"] if years["commute"] == years["employment"] else None
            regions[c]["commute"] = {"in": _num(cin), "out": _num(cout),
                                     "live_work": None if res is None or cout is None else _num(res - cout)}

        # elections: kommuner from the table, län = sum of their kommuner, riket = VR00
        el = raw["election"]
        el_years = el.codes("Tid")
        years["election"] = [int(y) for y in el_years]

        def votes(rc, y):
            return {p: el.get(Region=rc, Partimm=p, Tid=y) for p in el.codes("Partimm")}

        def shares(v):
            if any(x is None for x in v.values()):
                return None
            valid = sum(v[p] for p in PARTIES.values())
            cast = valid + v["OGILTIGA"]
            return {**{k: round(v[p] / valid, 5) for k, p in PARTIES.items()},
                    "turnout": round(cast / (cast + v["VALSKOLKARE"]), 5), "valid_votes": int(valid)}

        for c in codes:
            regions[c]["election"] = {}
        for y in el_years:
            for c in kommuner:
                regions[c]["election"][y] = shares(votes(c, y))
            for l in lan:
                vs = [votes(c, y) for c in kommuner if c[:2] == l]
                regions[l]["election"][y] = shares({p: _sum(v[p] for v in vs) for p in el.codes("Partimm")})
            regions["00"]["election"][y] = shares(votes("VR00", y))

        # ---------------------------------------------------------------- tables, summary
        tables = {}
        for key, (table, sel, what) in REQUESTS.items():
            meta_p = self.raw_dir / f"meta/{table}.json"
            title = json.loads(meta_p.read_text(encoding="utf-8")).get("label") if meta_p.exists() else raw[key].label
            tables[key] = {"id": table, "title": title, "what": what, "year": raw[key].year(),
                           "updated": raw[key].updated,
                           "url": f"https://www.statistikdatabasen.scb.se/pxweb/sv/ssd/START/{table}/"}
        tables["commute"] = {"id": ",".join(KOLADA_COMMUTE.values()), "title": "Kolada: Inpendling, antal; "
                             "Utpendling, antal (källa SCB, BAS)", "year": years["commute"],
                             "url": "https://www.kolada.se/"}

        fields = {"population": "population", "land_km2": "land_km2", "age": "age", "mean_age": "mean_age",
                  "foreign_born": "birth", "employed_res": "employment", "employed_work": "employment",
                  "occupation_work": "occupation_work", "occupation_res": "occupation_res",
                  "unemployment": "unemployment", "median_income": "income", "median_disp_income_cu": "disp_income",
                  "education": "education", "tenure": "tenure", "house_price": "house_price", "gdp": "gdp",
                  "commute": "commute", "election": "election"}

        def complete(v):  # no null anywhere inside
            if isinstance(v, dict):
                return bool(v) and all(complete(x) for x in v.values())
            return v is not None

        print("    coverage (complete values: kommuner / län / riket):")
        for f, yk in fields.items():
            cnt = [sum(complete(regions[c].get(f)) for c in grp) for grp in (kommuner, lan, ["00"])]
            print(f"      {f:22s} {cnt[0]:3d}/290  {cnt[1]:2d}/21  {cnt[2]}/1   year {years[yk]}")

        y_min = min(v if isinstance(v, int) else min(v) for v in years.values())
        y_max = max(v if isinstance(v, int) else max(v) for v in years.values())
        return {
            "vintage": f"SCB {y_min}-{y_max}",
            "_files": [f"{k}.json" for k in REQUESTS] + kol_files,
            "years": years,
            "tables": tables,
            "labels": {
                "sni": {k: {"sv": e.names("SNI2007").get(k), "en": SNI_LABELS_EN.get(k)} for k in sni},
                "ssyk": SSYK1_LABELS,
                "education": {k: lab for k, (_, lab) in EDUCATION.items()},
                "tenure": {"aganderatt": "Äganderätt", "bostadsratt": "Bostadsrätt", "hyresratt": "Hyresrätt",
                           "okand": "Uppgift saknas"},
                "parties": {"M": "Moderaterna", "C": "Centerpartiet", "L": "Liberalerna", "KD": "Kristdemokraterna",
                            "S": "Socialdemokraterna", "V": "Vänsterpartiet", "MP": "Miljöpartiet",
                            "SD": "Sverigedemokraterna", "other": "Övriga partier"},
            },
            "definitions": {
                "population": "Folkmängd 31 December (TAB628); pop_series from 2000.",
                "age": "Population by age on 31 December, summed from single years of age.",
                "mean_age": "Medelålder, total population.",
                "foreign_born": "Population born abroad = total - born in Sweden (TAB6572).",
                "employed_res": "Förvärvsarbetande/sysselsatta 15-74 år by residence (nattbefolkning), BAS annual "
                                "register (November), by SNI 2007 section groups as SCB groups them.",
                "employed_work": "Same, by workplace (dagbefolkning).",
                "occupation_work": "Employees (anställda, not the self-employed) by workplace, SSYK 2012 major group "
                                   "(3-digit groups summed); every level.",
                "occupation_res": "Employees by residence, SSYK 2012 major group; län and riket only (SCB does not "
                                  "publish occupation by residence per kommun).",
                "unemployment": "Arbetslösa 20-64 år / all residents 20-64 år, BAS annual register: persons not "
                                "employed and registered with Arbetsförmedlingen as openly unemployed or in a "
                                "programme with activity support. unemployment_lf = arbetslösa / arbetskraften.",
                "median_income": "Median sammanräknad förvärvsinkomst, 20-64 år, persons resident the whole year, "
                                 "SEK (current prices).",
                "median_disp_income_cu": "Median disposable income per consumption unit incl. capital gains, all "
                                         "persons, SEK (SCB 'fasta priser', in prices of the newest year).",
                "education": "Population 25-64 by highest level of education (SUN 2020).",
                "tenure": "Persons by tenure of their dwelling (folkbokförda i bostad).",
                "house_price": "Mean purchase price, sold småhus for permanent living (not tomträtt; fritidshus "
                               "excluded), SEK; house_sales = number of sales. Null where SCB suppresses it.",
                "gdp": "BRP, current prices, SEK. Län and riket: TAB3138; kommuner: TAB3143 (kommun BRP).",
                "commute": "BAS in-commuters and out-commuters across the kommun border (Kolada N02277/N02278); "
                           "live_work = employed_res total - out. Kommuner only.",
                "election": "Riksdag election: shares of valid votes; turnout = (valid + invalid) / eligible. "
                            "Län = sum of their kommuner; riket = whole country (VR00).",
            },
            "regions": regions,
            "names": names,
        }
