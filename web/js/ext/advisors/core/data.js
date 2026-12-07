// The advisors' data model: three "levels" (län, cities, kommuner) of rows with typed fields, plus the links
// between rows and the hex map (row → highlight, cell → row). Built once from app.data (counties.json optional).
//
//   level = {id, label, noun, rows: [row], fields: [field], field(key), value(row, key),
//            highlight(rows, opts) → app.state.highlight, rowAtCell(cell) → row | null, focus(row), byKey: Map}
//   row   = {key, name, sub, level, ref, v: {fieldKey: value}}
//   field = {key, label, format, unit, higher_is, source, description, lens?, group, derived?}
//
// Data-file names: a "state" is a län (states.json), a "city" is a metro (M01 Stockholm, M14 Göteborg, M12 Malmö) or
// a single kommun (cities.json), a "county" is a kommun (counties.json).
import { fin, ratio } from "./util.js";
import { frameBox } from "./frame.js";
import { t, loc } from "../../../i18n.js";

// Riksdag parties, left to right, with their customary colours.
export const PARTIES = [
  { key: "V", name: "Left Party", color: "#af0000" },
  { key: "S", name: "Social Democrats", color: "#e8112d" },
  { key: "MP", name: "Green Party", color: "#83cf39" },
  { key: "C", name: "Centre Party", color: "#009933" },
  { key: "L", name: "Liberals", color: "#6ab2e7" },
  { key: "KD", name: "Christian Democrats", color: "#231977" },
  { key: "M", name: "Moderates", color: "#52bdec" },
  { key: "SD", name: "Sweden Democrats", color: "#dddd00" },
];
export const PARTY = new Map(PARTIES.map((p) => [p.key, p]));
export const OTHER_PARTY = { key: "other", name: "Other parties", color: "#8b8070" };
export const partyName = (k) => t((PARTY.get(k) || OTHER_PARTY).name);
export const partyColor = (k) => (PARTY.get(k) || OTHER_PARTY).color;
/** The parties behind the 2022–2026 government (the Tidö agreement). */
export const TIDO = ["M", "KD", "L", "SD"];
export const ELECTIONS = ["2022", "2026"];
// Party columns that have a map lens of their own (lenses.json).
const PARTY_LENS = { S: "party_s", M: "party_m", SD: "party_sd" };

// counties.json (kommun) column → lenses.json lens.
const COUNTY_LENS = {
  density: "density", growth: "growth", age: "age", elderly: "elderly", foreign_born: "foreign_born", income: "income",
  disp_income: "disp_income", home: "home", unemployment: "unemployment", gdp_per_capita: "gdp_per_capita",
  higher_ed: "higher_ed", homeownership: "homeownership", out_commute: "out_commute", turnout: "turnout",
  largest_party: "largest_party", party_S: "party_s", party_M: "party_m", party_SD: "party_sd",
  forest: "forest", crop: "farmland", developed: "developed",
};
// Kommun shares rolled up to län and cities as population-weighted means. Shares of all residents roll up exactly;
// the others (shares of the employed, of voters) only approximately.
const ROLLUP_POP = ["elderly", "rental", "out_commute", "turnout"];
const APPROX = new Set(["out_commute", "turnout"]);
// Kommun land-cover shares rolled up to cities by land area.
const ROLLUP_LAND = ["forest", "crop", "developed"];

// Short industry names (nation.json `industries` holds SCB's long ones) for charts and table headers.
const IND_SHORT = {
  agriculture: "Farming, forestry & fishing", manufacturing: "Mining & manufacturing", utilities: "Energy, water & waste",
  construction: "Construction", retail: "Trade", transportation: "Transport", accommodation: "Hotels & restaurants",
  information: "Information & communication", finance: "Finance & insurance", real_estate: "Real estate",
  professional: "Business services", public_admin: "Public administration", education: "Education",
  health: "Health & social care", arts: "Culture & other services",
};
export const industryLabel = (k, nation) => t(IND_SHORT[k] || nation?.industries?.[k] || k);

// world.json land-cover shares as Sweden uses them (grass is always 0 here: open grassland is pasture or heath).
export const LAND_KEYS = ["forest", "crop", "pasture", "shrub", "wetland", "developed"];
export const LAND_LABEL = {
  forest: t("Forest"), crop: t("Farmland"), pasture: t("Pasture & meadow"), shrub: t("Fjäll heath"), wetland: t("Mire"), developed: t("Built-up"),
};
export const LAND_COLOR = {
  forest: "#3f7a3a", crop: "#d2c457", pasture: "#93b852", shrub: "#c9a874", wetland: "#4f9a86", developed: "#9a8f9e",
};

export function buildData(app) {
  const { cities = [], states = [], nation = {}, counties, resources, sources = [] } = app.data;
  const w = app.w;
  const grid = w.grid;
  const owner = w.raw.owner;
  const countyOf = w.raw.county || [];
  const n = grid.size;

  // --- cell indexes ---------------------------------------------------------------------------------------------
  const stateCells = new Map();
  const countyCells = new Map();
  for (let i = 0; i < n; i++) {
    const o = owner[i];
    if (!(o >= 0)) continue;
    if (!stateCells.has(o)) stateCells.set(o, []);
    stateCells.get(o).push(i);
    const c = countyOf[i];
    if (c >= 0) {
      if (!countyCells.has(c)) countyCells.set(c, []);
      countyCells.get(c).push(i);
    }
  }
  // cell → city: footprints, smaller cities first so a bigger one's majority wins; then every city's own cell.
  const cellMetro = new Map();
  for (let k = cities.length - 1; k >= 0; k--) for (const cell of cities[k].footprint || []) cellMetro.set(cell, cities[k]);
  for (const c of cities) if (c.cell != null) cellMetro.set(c.cell, c);

  const srcTitle = new Map(sources.map((s) => [s.id, s]));
  const nat = nation.nation || {};
  const vintage = nation.vintage || "SCB";
  const countyVintage = counties?.vintage || vintage;
  const yrs = nation.years || {};
  const stateByAbbr = new Map((Array.isArray(states) ? states : []).map((s) => [s.abbr, s]));
  const lanName = (abbr) => stateByAbbr.get(abbr)?.name || abbr || "";
  const industries = nation.industries || {};

  // --- fields ---------------------------------------------------------------------------------------------------
  const F = (key, label, format, o = {}) => ({ key, label, format, unit: o.unit || null, higher_is: o.higher_is || "neutral", source: o.source || "", description: o.description || "", lens: o.lens || null, group: o.group || t("Economy"), derived: !!o.derived });
  const G = { name: t("Name"), people: t("People"), econ: t("Economy"), pros: t("Prosperity"), know: t("Knowledge"), life: t("Daily life"), land: t("Land"), pol: t("Politics"), swing: t("Politics: change since 2022"), yields: t("Yields"), jobs: t("Jobs by industry"), energy: t("Energy") };
  const yr = (k) => (yrs[k] ? ` (${yrs[k]})` : "");
  const econFields = () => [
    F("population", t("Population"), "int", { unit: t("residents"), source: "scb", group: G.people, description: t("Residents on 31 December{yr} (SCB).", { yr: yr("population") }), lens: "density" }),
    F("growth", t("Growth"), "signed", { unit: t("population change"), source: "scb", group: G.people, description: t("Population change {years} (SCB).", { years: (nat.growth_years || []).join("–") }), lens: "growth" }),
    F("density", t("Density"), "float", { unit: t("residents / km²"), source: "scb", group: G.people, description: t("Residents ÷ land area."), lens: "density", derived: true }),
    F("mean_age", t("Mean age"), "years", { unit: t("years"), source: "scb", group: G.people, description: t("Mean age of residents{yr} (SCB).", { yr: yr("age") }), lens: "age" }),
    F("foreign_born", t("Born abroad"), "pct", { unit: t("share of residents"), source: "scb", group: G.people, description: t("Residents born outside Sweden (SCB)."), lens: "foreign_born" }),
    F("gdp", t("GDP"), "money", { unit: t("SEK per year"), source: "scb", description: t("Gross regional product{yr} in current kronor, counted where the work is done (SCB regional accounts).", { yr: yr("gdp") }) }),
    F("gdp_pc", t("GDP per resident"), "sek", { unit: t("SEK per resident"), higher_is: "good", source: "scb", description: t("GDP ÷ residents. GDP is counted where the work is done, so commuter hubs score high."), lens: "gdp_per_capita", derived: true }),
    F("median_income", t("Median income"), "sek", { unit: t("SEK / year"), higher_is: "good", source: "scb", group: G.pros, description: t("Median earned income of residents 20–64{yr} (SCB).", { yr: yr("income") }), lens: "income" }),
    F("median_disp_income", t("Disposable income"), "sek", { unit: t("SEK / year"), higher_is: "good", source: "scb", group: G.pros, description: t("Median disposable income per consumption unit{yr} (SCB): after taxes and transfers, adjusted for household size.", { yr: yr("disp_income") }), lens: "disp_income" }),
    F("home_value", t("House price"), "sek", { unit: t("SEK"), source: "scb", group: G.pros, description: t("Mean purchase price of a permanent detached house{yr} (SCB).", { yr: yr("house_price") }), lens: "home" }),
    F("affordability", t("House price ÷ income"), "ratio", { unit: t("years of income"), higher_is: "bad", group: G.pros, description: t("Mean house price ÷ median earned income: how many years of a typical income a house costs."), derived: true }),
    F("unemployment", t("Unemployment"), "pct", { unit: t("share of 20–64"), higher_is: "bad", source: "scb", group: G.pros, description: t("Registered unemployed or in a labour-market programme, share of residents 20–64 (SCB BAS)."), lens: "unemployment" }),
    F("homeownership", t("Owner-occupied"), "pct", { unit: t("share of residents"), source: "scb", group: G.pros, description: t("Residents in an owned home or a tenant-owned flat (bostadsrätt)."), lens: "homeownership" }),
    F("employed", t("Employed residents"), "int", { unit: t("people 16–74"), source: "scb", description: t("Employed people who live here (SCB BAS){yr}.", { yr: yr("employment") }) }),
    F("employed_work", t("Jobs"), "int", { unit: t("people working here"), source: "scb", description: t("Employed people who work here, wherever they live (SCB BAS, day population).") }),
    F("job_ratio", t("Jobs per employed resident"), "ratio", { unit: t("jobs ÷ employed residents"), source: "scb", group: G.life, description: t("Above ×1 the place draws commuters in; below ×1 its residents commute out."), derived: true }),
    F("higher_education", t("Higher education"), "pct", { unit: t("share of 25–64"), higher_is: "good", source: "scb", group: G.know, description: t("Residents 25–64 with at least three years of post-secondary education (SCB)."), lens: "higher_ed" }),
    F("land_km2", t("Land area"), "km2", { unit: "km²", source: "scb", group: G.land }),
    ...(nation.yields || []).filter((y) => y.unit !== "sek").map((y) => F(`y_${y.key}`, t("{yield} workers", { yield: t(y.label) }), "int", { unit: t("workers"), source: "scb", group: G.yields, description: loc(y, "description") })),
    ...Object.keys(industries).map((k) => F(`job_${k}`, industryLabel(k, nation), "pct", { unit: t("share of employed residents"), source: "scb", group: G.jobs, description: t("Employed residents working in {industry}, share of all employed residents (SCB BAS, SNI 2007).", { industry: industryLabel(k, nation).toLowerCase() }), derived: true })),
    F("turnout", t("Turnout"), "pct", { unit: t("share of voters, 2026"), higher_is: "good", source: "scb", group: G.pol, description: t("Turnout in the 2026 Riksdag election."), lens: "turnout" }),
    F("turnout_2022", t("Turnout 2022"), "pct", { unit: t("share of voters, 2022"), higher_is: "good", source: "scb", group: G.pol, description: t("Turnout in the 2022 Riksdag election.") }),
    F("largest_party", t("Largest party"), "text", { source: "scb", group: G.pol, description: t("Party with the most votes in 2026."), lens: "largest_party" }),
    F("bloc_tido", t("Tidö parties"), "pct", { unit: t("share of votes, 2026"), source: "scb", group: G.pol, description: t("M + KD + L + SD, the parties behind the 2022–2026 government (the Tidö agreement), share of the votes in 2026."), derived: true }),
    ...PARTIES.map((p) => F(`party_${p.key}`, `${partyName(p.key)} (${p.key})`, "pct", { unit: t("share of votes, 2026"), source: "scb", group: G.pol, description: t("Vote share in the 2026 Riksdag election."), lens: PARTY_LENS[p.key] || null })),
    ...PARTIES.map((p) => F(`swing_${p.key}`, `${p.key} ${t("change")}`, "pts", { unit: t("percentage points, 2022 → 2026"), source: "scb", group: G.swing, description: t("Change in {party}'s vote share from 2022 to 2026, in percentage points.", { party: partyName(p.key) }), derived: true })),
  ];
  const countyField = (k) => counties?.fields?.find((x) => x.key === k);
  const rollFields = (keys) => keys.map((k) => {
    const f = countyField(k);
    if (!f) return null;
    const approx = APPROX.has(k);
    return F(k, loc(f, "label") + (approx ? " ≈" : ""), f.format, {
      unit: loc(f, "unit"), higher_is: f.higher_is, source: f.source || "scb", group: groupOf(k), lens: COUNTY_LENS[k],
      description: `${loc(f, "description") || ""} ${approx ? t("Rolled up from the kommuner as a population-weighted mean (an approximation, not the area's own figure).") : t("Rolled up from the kommuner.")}`.trim(),
      derived: true,
    });
  }).filter(Boolean);

  // --- roll-ups from kommuner ------------------------------------------------------------------------------------
  const roll = { states: new Map(), metros: new Map() };
  const cRows = [];
  let col = {};
  if (counties) {
    col = Object.fromEntries(counties.columns.map((k, j) => [k, j]));
    counties.rows.forEach((r, i) => cRows.push({ r, i }));
    const add = (map, key, r) => {
      if (key == null) return;
      let a = map.get(key);
      if (!a) map.set(key, (a = { pop: 0, land: 0, s: {}, wt: {} }));
      const pop = r[col.population], land = r[col.land_km2];
      if (fin(pop)) a.pop += pop;
      if (fin(land)) a.land += land;
      const acc = (k, wgt) => {
        const v = col[k] != null ? r[col[k]] : null;
        if (fin(v) && fin(wgt) && wgt > 0) { a.s[k] = (a.s[k] || 0) + v * wgt; a.wt[k] = (a.wt[k] || 0) + wgt; }
      };
      for (const k of ROLLUP_POP) acc(k, pop);
      for (const k of ROLLUP_LAND) acc(k, land);
    };
    for (const { r } of cRows) {
      add(roll.states, r[col.state], r);
      add(roll.metros, r[col.cbsa], r);
    }
  }
  const rolled = (map, key) => {
    const a = map.get(key);
    const out = {};
    if (!a) return out;
    for (const k of [...ROLLUP_POP, ...ROLLUP_LAND]) out[k] = a.wt[k] ? a.s[k] / a.wt[k] : null;
    return out;
  };

  const share = (o, k) => ratio(o.jobs?.[k], o.employed);
  const econValues = (o) => {
    const e = o.election || {}, e26 = e["2026"] || {}, e22 = e["2022"] || {};
    const parties = PARTIES.filter((p) => fin(e26[p.key]));
    const top = parties.length ? parties.reduce((b, p) => (e26[p.key] > e26[b.key] ? p : b)) : null;
    const tido = TIDO.every((k) => fin(e26[k])) ? TIDO.reduce((s, k) => s + e26[k], 0) : null;
    return {
      population: o.population ?? null,
      growth: o.growth ?? null,
      density: ratio(o.population, o.land_km2),
      mean_age: o.mean_age ?? null,
      foreign_born: o.foreign_born ?? null,
      gdp: o.gdp ?? o.yields?.gold ?? null,
      gdp_pc: ratio(o.gdp ?? o.yields?.gold, o.population),
      median_income: o.median_income ?? null,
      median_disp_income: o.median_disp_income ?? null,
      home_value: o.home_value ?? null,
      affordability: ratio(o.home_value, o.median_income),
      unemployment: o.unemployment ?? null,
      homeownership: o.homeownership ?? null,
      employed: o.employed ?? null,
      employed_work: o.employed_work ?? null,
      job_ratio: ratio(o.employed_work, o.employed),
      higher_education: o.higher_education ?? null,
      land_km2: o.land_km2 ?? null,
      ...Object.fromEntries((nation.yields || []).filter((y) => y.unit !== "sek").map((y) => [`y_${y.key}`, o.yields?.[y.key] ?? null])),
      ...Object.fromEntries(Object.keys(industries).map((k) => [`job_${k}`, share(o, k)])),
      turnout: e26.turnout ?? null,
      turnout_2022: e22.turnout ?? null,
      largest_party: top ? top.key : null,
      bloc_tido: tido,
      ...Object.fromEntries(PARTIES.map((p) => [`party_${p.key}`, e26[p.key] ?? null])),
      ...Object.fromEntries(PARTIES.map((p) => [`swing_${p.key}`, fin(e26[p.key]) && fin(e22[p.key]) ? e26[p.key] - e22[p.key] : null])),
    };
  };
  // Rolled-up values only fill what the area's own data leaves blank (e.g. a metro's turnout).
  const merge = (own, rol) => {
    const out = { ...own };
    for (const [k, v] of Object.entries(rol)) if (out[k] == null) out[k] = v;
    return out;
  };

  // --- resources by place ---------------------------------------------------------------------------------------
  const items = resources?.items || [];
  const typeById = new Map((resources?.types || []).map((ty) => [ty.id, ty]));
  const mwByCity = new Map();
  const cityOfKommun = new Map();
  if (counties) for (const { r } of cRows) cityOfKommun.set(r[col.geoid], r[col.cbsa]);
  items.forEach((it) => {
    if (typeById.get(it.type)?.unit !== "MW" || !fin(it.value) || !it.cbsa) return;
    // An item's cbsa is its kommun's city id (the kommun code, or the metro it belongs to).
    const id = cityOfKommun.get(it.cbsa) || it.cbsa;
    mwByCity.set(id, (mwByCity.get(id) || 0) + it.value);
  });

  // --- län ------------------------------------------------------------------------------------------------------
  const stateRows = (Array.isArray(states) ? states : []).map((s, idx) => ({
    key: s.abbr, name: s.name, full: loc(s, "full") || s.name, sub: s.abbr, level: "states", ref: idx,
    v: {
      name: s.name, abbr: s.abbr, ...merge(econValues(s), rolled(roll.states, s.abbr)),
      ...Object.fromEntries(LAND_KEYS.map((k) => [`land_${k}`, s.land?.[k] ?? null])),
      energy_mw: s.energy ? s.energy.total : null,
    },
  }));
  const landFields = LAND_KEYS.map((k) => F(`land_${k}`, LAND_LABEL[k], "pct", {
    unit: t("share of land"), source: "nmd", group: G.land,
    description: t("Share of the land that is {cover} (Nationella marktäckedata, mean over the area's hexes).", { cover: LAND_LABEL[k].toLowerCase() }),
    lens: k === "forest" ? "forest" : k === "crop" ? "farmland" : k === "developed" ? "developed" : k === "wetland" ? "wetland" : null,
  }));
  const energyField = F("energy_mw", t("Mapped power"), "mw", { unit: t("MW of mapped sites"), source: "gppd", group: G.energy, description: t("Capacity of the power sites mapped as resources (nuclear plants, large hydro stations and wind farms above their size thresholds): not the total generating capacity.") });
  const states_ = makeLevel({
    id: "states", label: t("Counties (län)"), noun: t("län"),
    rows: stateRows,
    fields: [F("name", t("Län"), "text", { group: G.name }), F("abbr", t("Letter"), "text", { group: G.name, description: t("The län letter (AB = Stockholm … BD = Norrbotten).") }), ...econFields(), ...rollFields(ROLLUP_POP), ...landFields, energyField],
    highlight: (rows) => ({ states: new Set(rows.map((r) => r.ref)) }),
    rowAtCell: (cell) => (owner[cell] >= 0 ? stateRows[owner[cell]] || null : null),
    focus: (row) => app.selectState(row.ref, { fly: true }),
    cellsOf: (row) => stateCells.get(row.ref) || [],
  });

  // --- cities ---------------------------------------------------------------------------------------------------
  const isMetro = (c) => /^M\d/.test(c.id);
  const metroRows = cities.map((c) => ({
    key: c.id, name: c.name, full: loc(c, "full") || c.name, sub: (c.states || []).map(lanName).join("–"), level: "metros", ref: c,
    v: {
      name: c.name, states: (c.states || []).map(lanName).join("–"),
      kind: isMetro(c) ? t("Metropolitan area") : t("Kommun"),
      kommuner: (c.counties || []).length || null,
      ...merge(econValues(c), rolled(roll.metros, c.id)),
      ...Object.fromEntries(ROLLUP_LAND.map((k) => [`land_${k}`, rolled(roll.metros, c.id)[k] ?? null])),
      energy_mw: mwByCity.get(c.id) ?? 0,
    },
  }));
  const metroByCity = new Map(metroRows.map((r) => [r.ref, r]));
  const metros = makeLevel({
    id: "metros", label: t("Cities"), noun: t("city"),
    rows: metroRows,
    fields: [
      F("name", t("City"), "text", { group: G.name }), F("states", t("Län"), "text", { group: G.name }),
      F("kind", t("Type"), "text", { group: G.name, description: t("A metropolitan area (Stockholm, Göteborg, Malmö: groups of kommuner) or a single kommun.") }),
      F("kommuner", t("Kommuner"), "int", { group: G.name, description: t("How many kommuner the city is made of.") }),
      ...econFields(), ...rollFields(ROLLUP_POP),
      ...landFields.filter((f) => ROLLUP_LAND.includes(f.key.slice(5))).map((f) => ({ ...f, derived: true, description: t("Share of the land that is {cover}: the city's kommuner, weighted by land area.", { cover: f.label.toLowerCase() }) })),
      energyField,
    ],
    highlight: (rows, o = {}) => {
      const cells = new Set();
      for (const r of rows) for (const c of r.ref.footprint || [r.ref.cell]) cells.add(c);
      return { cells, cities: rows.length <= (o.ringMax ?? 30) ? new Set(rows.map((r) => r.key)) : undefined };
    },
    rowAtCell: (cell) => { const c = cellMetro.get(cell); return c ? metroByCity.get(c) : null; },
    focus: (row) => app.selectCity(row.ref, { fly: true }),
    cellsOf: (row) => row.ref.footprint || [row.ref.cell],
  });

  // --- kommuner -------------------------------------------------------------------------------------------------
  let counties_ = null;
  if (counties) {
    const cols = counties.columns;
    const cityById = new Map(cities.map((c) => [c.id, c]));
    const countyRows = cRows.map(({ r, i }) => {
      const v = {};
      cols.forEach((k, j) => (v[k] = r[j]));
      v.lan = lanName(v.state);
      const city = v.cbsa ? cityById.get(v.cbsa) : null;
      v.metro = city && isMetro(city) ? city.name : null;
      return { key: v.geoid, name: v.name, full: v.name, sub: v.lan, level: "counties", ref: i, v };
    });
    // counties.json rows follow world.json counties; map by geoid anyway in case they ever diverge.
    const worldIdx = new Map((w.raw.counties || []).map((c, k) => [c.geoid, k]));
    for (const row of countyRows) row.ref = worldIdx.get(row.key) ?? row.ref;
    const rowByWorld = new Map(countyRows.map((r) => [r.ref, r]));
    // Kommuner smaller than a hex own no cell: counties.json `cell` stands in.
    const cellsOfRow = (r) => countyCells.get(r.ref) || (Number.isInteger(r.v.cell) ? [r.v.cell] : []);
    const fields = counties.fields.filter((f) => !["cbsa", "geoid", "cell", "state"].includes(f.key)).map((f) => ({
      ...F(f.key, loc(f, "label"), f.format, { unit: loc(f, "unit"), higher_is: f.higher_is, source: f.source, description: loc(f, "description"), lens: COUNTY_LENS[f.key], group: groupOf(f.key) }),
    }));
    fields.splice(1, 0,
      F("lan", t("Län"), "text", { group: G.name }),
      F("metro", t("Metropolitan area"), "text", { group: G.name, description: t("Storstockholm, Storgöteborg or Stormalmö, when the kommun belongs to one.") }));
    counties_ = makeLevel({
      id: "counties", label: t("Kommuner"), noun: t("kommun"),
      rows: countyRows, fields,
      highlight: (rows) => {
        const cells = new Set();
        for (const r of rows) for (const c of cellsOfRow(r)) cells.add(c);
        return { cells };
      },
      rowAtCell: (cell) => (countyOf[cell] >= 0 ? rowByWorld.get(countyOf[cell]) || null : null),
      focus: (row) => {
        const city = row.v.cbsa ? cityById.get(row.v.cbsa) : null;
        // A single-kommun city: open its city panel (it is the kommun).
        if (city && !isMetro(city)) return app.selectCity(city, { fly: true });
        let cells = cellsOfRow(row);
        if (!cells.length) return app.selectState(row.v.state, { fly: true });
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const c of cells) {
          const x = grid.cx(c), y = grid.cy(c);
          x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
        }
        const R = grid.R * 6;
        frameBox(app, { x0: x0 - R, y0: y0 - R, x1: x1 + R, y1: y1 + R }, { pad: 24, maxScale: 2.4 });
      },
      cellsOf: (row) => cellsOfRow(row),
    });
  }

  const countiesOffMap = counties_ ? counties_.rows.filter((r) => !counties_.cellsOf(r).length).length : 0;
  return {
    app, nation, nat, vintage, countyVintage, countiesOffMap, lanName,
    levels: { states: states_, metros, counties: counties_ },
    stateCells, countyCells, cellMetro, metroByCity, isMetro,
    items, typeById,
    source: (id) => srcTitle.get(id) || null,
  };
}

function groupOf(k) {
  if (["population", "density", "age", "elderly", "foreign_born", "growth"].includes(k)) return t("People");
  if (["income", "disp_income", "home", "unemployment", "homeownership", "rental"].includes(k)) return t("Prosperity");
  if (["gdp_per_capita"].includes(k)) return t("Economy");
  if (["higher_ed"].includes(k)) return t("Knowledge");
  if (["out_commute"].includes(k)) return t("Daily life");
  if (["forest", "crop", "pasture", "developed", "land_km2"].includes(k)) return t("Land");
  if (k === "turnout" || k === "largest_party" || k.startsWith("party_")) return t("Politics");
  if (["name", "state", "lan", "metro"].includes(k)) return t("Name");
  return t("Other");
}

function makeLevel(def) {
  const fieldByKey = new Map(def.fields.map((f) => [f.key, f]));
  const byKey = new Map(def.rows.map((r) => [r.key, r]));
  return {
    ...def,
    byKey,
    field: (k) => fieldByKey.get(k) || null,
    value: (row, k) => row.v[k] ?? null,
    numericFields: () => def.fields.filter((f) => f.format !== "text"),
    /** Add fields after the fact (optional files that load on demand); a key already present is skipped. */
    addFields(list) {
      for (const f of list) {
        if (fieldByKey.has(f.key)) continue;
        def.fields.push(f);
        fieldByKey.set(f.key, f);
      }
    },
  };
}

/** The highlight for a set of rows of one level, with defaults (gold outline, other land dimmed when asked). */
export function rowsHighlight(level, rows, opts = {}) {
  if (!level || !rows || !rows.length) return null;
  const one = rows.length === 1 ? rows[0] : null;
  const label = opts.label ?? (one ? (one.level === "states" ? one.full || one.name : one.level === "counties" ? `${one.name}${one.sub ? `, ${one.sub}` : ""}` : one.full || one.name) : "");
  return { ...level.highlight(rows, opts), dimOthers: !!opts.dim, color: opts.color, label };
}
