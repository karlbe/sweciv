// The city screen: a docked dashboard (a bottom sheet on phones) with the header (and its city-type badge),
// Citizens (figure rows from citizens.json), Districts (districts.json), Economy, Workforce, Election, Resources and
// Compare. Plain HTML strings + inline SVG charts; render(el, model, handlers) fills `el`. The citizens and
// districts files load on demand (h.loadData) and fill their sections when they arrive.
import { dollars as kronor, esc, int } from "../../format.js";
import { t, loc } from "../../i18n.js";
import { compact, fixed, money, pct, popShort, pp, signedPct, times, yieldValue } from "./fmt.js";
import { icon, glyph } from "../../ui/icon.js";
import { css } from "../../color.js";
import { isCapital } from "../../world.js";
import { sparkline, meter, bar } from "./charts.js";
import { popSeries, rankCount, resourceValue, LAND } from "./model.js";
import { citizensHtml, mountCitizens } from "./citizens.js";
import { badgeHtml, cityDistricts, districtsHtml } from "./districts.js";

const TABS = [
  ["citizens", "Citizens", "pop"],
  ["districts", "Districts", "l-developed"],
  ["economy", "Economy", "y-gold"],
  ["workforce", "Workforce", "y-production"],
  ["election", "Election", "g-people"],
  ["resources", "Resources", "resources"],
  ["compare", "Compare", "layers"],
];

// Riksdag parties: colour and English name (Swedish names in sv.js).
export const PARTIES = [
  ["S", "#e8112d", "Social Democrats"],
  ["M", "#52bdec", "Moderates"],
  ["SD", "#dddd00", "Sweden Democrats"],
  ["C", "#009933", "Centre Party"],
  ["V", "#af0000", "Left Party"],
  ["KD", "#231977", "Christian Democrats"],
  ["L", "#6ab2e7", "Liberals"],
  ["MP", "#83cf39", "Green Party"],
];

/** Dark or light text for a party colour (relative luminance). */
function inkOn(hex) {
  const n = parseInt(hex.slice(1), 16);
  const lin = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const L = 0.2126 * lin(n >> 16) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  return L > 0.3 ? "#14110a" : "#fff";
}

const isMetro = (c) => (c.counties || []).length > 1;
const rankCache = new WeakMap();
function countOf(cities, key) {
  let m = rankCache.get(cities);
  if (!m) rankCache.set(cities, (m = new Map()));
  if (!m.has(key)) m.set(key, rankCount(cities, key));
  return m.get(key);
}

function rankBadge(rank, of, label, tip) {
  if (rank == null) return "";
  const tier = rank <= 10 ? "gold" : rank <= 50 ? "silver" : "bronze";
  return `<div class="cv-rank ${tier}" title="${esc(tip || t("{label}: #{rank} of {of} cities (1 = highest)", { label, rank, of }))}">
    <span class="cv-medal">#${rank}</span><span class="cv-rank-l">${esc(label)}</span></div>`;
}

function lqBadge(lq) {
  if (lq == null) return "";
  const tip = t("Location quotient: this share is {x} Sweden's share", { x: times(lq, 2) });
  const cls = lq >= 1.25 ? "hi" : lq <= 0.75 ? "lo" : "mid";
  return `<span class="cv-lq ${cls}" title="${esc(tip)}">${times(lq)}</span>`;
}

function medallion(id, fallback, bg, size = 18) {
  return `<span class="cv-med" style="--bg:${esc(bg)}">${icon(id, fallback, { size })}</span>`;
}

const natLabel = (fmt, v) => (v == null ? "" : `${esc(t("Sweden"))} ${esc(fmt(v))}`);

// --- header --------------------------------------------------------------------------------------------------------
function header(m) {
  const c = m.city, n = m.nation.nation;
  const cities = m.cityList;
  const col = css(m.stateRGB);
  const chips = m.states.map((s) => (s.index >= 0
    ? `<button class="chip" data-state="${s.index}" title="${esc(t("Open {name}", { name: s.name }))}">${esc(s.abbr)}</button>`
    : `<span class="chip">${esc(s.abbr)}</span>`)).join("");
  const g = Number.isFinite(c.growth) ? c.growth : null;
  const yrs = Array.isArray(c.growth_years) ? c.growth_years : null;
  const gTip = `${t("Population change")}${yrs ? ` ${yrs[0]}–${yrs[1]}` : ""} (SCB). ${t("Sweden")}: ${signedPct(n.growth)}`;
  const growth = g == null ? "" : `<span class="cv-growth ${g >= 0 ? "good" : "bad"}" title="${esc(gTip)}">${g >= 0 ? "▲" : "▼"} ${pct(Math.abs(g))}${yrs ? ` <small>${esc(t("since {y}", { y: yrs[0] }))}</small>` : ""}</span>`;
  const perCap = c.gdp != null && c.population ? c.gdp / c.population : null;
  const r = c.ranks || {};
  const N = (k) => countOf(cities, k);
  const kind = isMetro(c) ? t("Metropolitan area") : t("Kommun");
  return `
  <div class="sheet-grip cv-grip" aria-hidden="true"></div>
  <header class="cv-head" style="--sc:${col}">
    <div class="cv-ribbon" aria-hidden="true"></div>
    <button class="icon-btn cv-close" data-close aria-label="${esc(t("Close the City View (Esc)"))}" title="${esc(t("Back to the map (Esc)"))}">${icon("close", "✕", { size: 13 })}</button>
    <div class="cv-kind">${esc(t("City View"))} · ${esc(kind)}</div>
    <div class="cv-title">
      <div class="cv-crest" aria-hidden="true"><span>${esc(popShort(c.population))}</span></div>
      <div class="cv-tt">
        <h2 class="cv-name" tabindex="-1">${isCapital(c) ? `<span class="cv-cap" title="${esc(t("National capital"))}">★</span> ` : ""}${esc(c.name)}</h2>
        <div class="cv-full">${esc(c.full || "")}</div>
        <div class="cv-typeslot" data-ctype></div>
        ${chips ? `<div class="chips">${chips}</div>` : ""}
      </div>
    </div>
    <div class="cv-headline">
      <div class="cv-big"><span class="lbl">${icon("pop", "👥", { size: 13 })} ${esc(t("Population"))}</span><b>${int(c.population)}</b>${growth}</div>
      <div class="cv-big"><span class="lbl">${icon("y-gold", "💰", { size: 13 })} ${esc(t("GDP"))}${c.gdp_year ? ` ${c.gdp_year}` : ""}</span><b>${money(c.gdp)}</b>${
        perCap != null ? `<span class="cv-sub">${esc(t("{v} per resident", { v: money(perCap) }))}</span>` : ""}</div>
    </div>
    <div class="cv-ranks" aria-label="${esc(t("Ranks among {n} cities", { n: cities.length }))}">
      ${rankBadge(r.population, N("population"), t("Population"))}
      ${rankBadge(r.gdp, N("gdp"), t("GDP"))}
      ${rankBadge(r.gdp_per_capita, N("gdp_per_capita"), t("GDP / resident"))}
      ${rankBadge(r.growth, N("growth"), t("Growth"), r.growth != null ? t("Growth: #{rank} of {of} (1 = fastest growing)", { rank: r.growth, of: N("growth") }) : "")}
    </div>
  </header>
  <nav class="cv-tabs" aria-label="${esc(t("City View sections"))}">
    ${TABS.map(([id, label, ic]) => `<button type="button" data-tab="${id}">${icon(ic, "•", { size: 14 })}<span>${esc(t(label))}</span></button>`).join("")}
  </nav>`;
}

// --- citizens ------------------------------------------------------------------------------------------------------
function citizens(m) {
  const c = m.city, n = m.nation.nation;
  const series = popSeries(c);
  const ch = series.length >= 2 ? series.at(-1).value / series[0].value - 1 : null;
  // sub: the small line beside the value; by default the national value, left out when there is none.
  const row = (ic, fb, label, v, nv, fmt, better, max, sub = natLabel(fmt, nv), tick = nv, tip = "") => `
    <div class="cv-stat"${tip ? ` title="${esc(tip)}"` : ""}>
      <div class="cv-stat-top"><span class="sl">${icon(ic, fb, { size: 14 })}${esc(label)}</span>
        <span class="sv"><b>${v == null ? "–" : esc(fmt(v))}</b>${sub ? `<small>${sub}</small>` : ""}</span></div>
      ${meter(v, tick, max ?? Math.max(v || 0, nv || 0) * 1.35, better)}
    </div>`;
  // Employed residents: no national figure to set beside a count, so the share of residents (and Sweden's share).
  const empShare = c.employed != null && c.population > 0 ? c.employed / c.population : null;
  const natEmpShare = n.employed != null && n.population > 0 ? n.employed / n.population : null;
  const empSub = empShare == null ? ""
    : esc(`${t("{p} of residents", { p: pct(empShare) })}${natEmpShare != null ? ` · ${t("Sweden")} ${pct(natEmpShare)}` : ""}`);
  const multi = m.tiles.length > 1;
  const tilesNote = multi
    ? t("On the map each hex of the city shows ≈ residents (population density × hex area, an estimate) and its main land use (share of the hex's land).")
      + (m.residentsSum > 0 ? ` ${t("Together the {n} hexes hold about {p} people by that estimate.", { n: m.tiles.length, p: compact(m.residentsSum) })}` : "")
    : t("This city fits inside one map hex (about {a} km²), shown with its city.", { a: compact(m.hexArea) });
  const kommuner = (c.counties || []).length;
  return `
  <section class="cv-sec" id="cv-citizens" data-sec="citizens" aria-labelledby="cv-h-citizens">
    <h3 id="cv-h-citizens">${icon("pop", "👥", { size: 15 })}${esc(t("Citizens"))}</h3>
    <div class="cv-citizens" data-citizens>${citizensHtml(m, undefined)}</div>
    <h4 class="cv-h4">${esc(t("Population"))}</h4>
    <div class="cv-card">
      <div class="cv-card-h"><span>${esc(t("Population"))} ${series.length ? `${series[0].year}–${series.at(-1).year}` : ""}</span>${
        ch != null ? `<span class="${ch >= 0 ? "good" : "bad"}">${signedPct(ch)}</span>` : ""}</div>
      ${sparkline(series, { fmt: (v) => popShort(v), title: t("Population of {name} by year", { name: c.name }) })}
      <p class="cv-note">${esc(t("SCB, population on 31 December, today's kommun borders."))}</p>
    </div>
    <div class="cv-stats">
      ${row("pop", "👥", t("Employed residents"), c.employed, null, int, null, c.population, empSub, natEmpShare != null ? natEmpShare * c.population : null,
        t("Employed residents 16–74 (förvärvsarbetande, SCB BAS)"))}
      ${row("unemployment", "😐", t("Unemployment"), c.unemployment, n.unemployment, (x) => pct(x), "low", null, undefined, undefined,
        t("Registered unemployed or in a programme, share of residents 20–64 (SCB BAS)"))}
      ${row("l-income", "💵", t("Median income"), c.median_income, n.median_income, kronor, "high", null, undefined, undefined,
        t("Median earned income per year, residents 20–64 (sammanräknad förvärvsinkomst)"))}
      ${row("l-income", "💵", t("Disposable income"), c.median_disp_income, n.median_disp_income, kronor, "high", null, undefined, undefined,
        t("Median disposable income per consumption unit and year"))}
      ${row("l-home", "🏠", t("House price"), c.home_value, n.home_value, kronor, null, null, undefined, undefined,
        t("Mean purchase price of a detached house for permanent living (SCB)"))}
      ${row("l-homeownership", "🔑", t("Owner-occupied"), c.homeownership, n.homeownership, (x) => pct(x, 0), null, 1, undefined, undefined,
        t("Residents in a home they own or in a bostadsrätt"))}
    </div>
    <div class="cv-legend-tiles">${tileLegend(m)}<p>${esc(tilesNote)}</p></div>
    ${kommuner > 1 ? `<h4 class="cv-h4">${esc(t("Member kommuner"))} <span class="muted">(${kommuner})</span></h4>
    <div class="cv-counties" data-counties><p class="muted cv-note">${esc(t("Loading kommuner…"))}</p></div>` : ""}
  </section>`;
}

function tileLegend(m) {
  const counts = new Map();
  for (const x of m.tiles) if (x.land) counts.set(x.land.key, (counts.get(x.land.key) || 0) + 1);
  return `<div class="cv-tl">${LAND.filter((g) => counts.has(g.key)).map((g) =>
    `<span class="cv-tl-i"><i style="background:${esc(m.landColor(g.key))}"></i>${esc(t(g.label))} <small>${counts.get(g.key)}</small></span>`).join("")}</div>`;
}

export function countiesTable(m, data) {
  const c = m.city;
  const none = `<p class="muted cv-note">${esc(t("The kommun table is not available."))}</p>`;
  if (!data || !Array.isArray(data.rows)) return none;
  const col = Object.fromEntries(data.columns.map((k, j) => [k, j]));
  const want = new Set(c.counties || []);
  const rows = data.rows.filter((r) => want.has(r[col.geoid])).sort((a, b) => (b[col.population] || 0) - (a[col.population] || 0));
  if (!rows.length) return none;
  const maxPop = rows[0][col.population] || 1;
  const show = rows.slice(0, 8);
  return `<div class="cv-ctable" role="table" aria-label="${esc(t("Member kommuner"))}">
    <div class="cv-cr cv-cr-h" role="row"><span role="columnheader">${esc(t("Kommun"))}</span><span role="columnheader">${esc(t("Residents"))}</span><span role="columnheader">/km²</span><span role="columnheader">${esc(t("Income"))}</span></div>
    ${show.map((r) => `<div class="cv-cr" role="row">
      <span role="cell" class="cv-cn">${esc(r[col.name])} <small>${esc(r[col.state])}</small>${bar(r[col.population] / maxPop, "var(--sc, #c9a45c)")}</span>
      <span role="cell">${compact(r[col.population])}</span><span role="cell">${r[col.density] != null ? int(r[col.density]) : "–"}</span>
      <span role="cell">${money(r[col.income])}</span></div>`).join("")}
    ${rows.length > show.length ? `<p class="muted cv-note">${esc(t("and {n} more.", { n: rows.length - show.length }))}</p>` : ""}
    <p class="cv-note">${esc(t("{v}. Income = median earned income, 20–64.", { v: loc(data, "vintage") || "SCB" }))}</p>
  </div>`;
}

// --- districts -----------------------------------------------------------------------------------------------------
function districts() {
  return `
  <section class="cv-sec" id="cv-districts" data-sec="districts" aria-labelledby="cv-h-districts">
    <h3 id="cv-h-districts">${icon("l-developed", "🏙", { size: 15 })}${esc(t("Districts"))}</h3>
    <div data-districts>${districtsHtml(null, undefined)}</div>
  </section>`;
}

// --- economy -------------------------------------------------------------------------------------------------------
function economy(m) {
  const c = m.city, nat = m.nation, n = nat.nation;
  const r = c.ranks || {};
  const cities = m.cityList;
  const perCap = c.gdp != null && c.population ? c.gdp / c.population : null;
  const natPerCap = n.gdp && n.population ? n.gdp / n.population : null;
  const yields = (nat.yields || []).map((y) => {
    const v = c.yields?.[y.key];
    const rk = r[y.key];
    const lbl = loc(y, "label");
    return `<div class="cv-yield" style="--yc:${esc(y.color)}" title="${esc(`${lbl}: ${loc(y, "description") || ""}`)}">
      <div class="ico">${glyph(y, 20)}</div><div class="val">${yieldValue(y, v)}</div>
      <div class="lbl">${esc(y.key === "gold" ? t("GDP") : lbl)}</div>
      ${rk != null ? `<div class="rk">#${rk} <small>${esc(t("of {n}", { n: countOf(cities, y.key) }))}</small></div>` : ""}</div>`;
  }).join("");
  return `
  <section class="cv-sec" id="cv-economy" data-sec="economy" aria-labelledby="cv-h-economy">
    <h3 id="cv-h-economy">${icon("y-gold", "💰", { size: 15 })}${esc(t("Economy"))}</h3>
    <div class="cv-gdp">
      <div><span class="lbl">${esc(t("GDP"))}${c.gdp_year ? ` (${c.gdp_year})` : ""}</span><b>${money(c.gdp)}</b>${r.gdp != null ? `<small>#${r.gdp} ${esc(t("of {n}", { n: countOf(cities, "gdp") }))}</small>` : ""}</div>
      <div><span class="lbl">${esc(t("GDP per resident"))}</span><b>${money(perCap)}</b>${
        natPerCap ? `<small class="${perCap >= natPerCap ? "good" : "bad"}">${esc(t("Sweden"))} ${money(natPerCap)}</small>` : ""}</div>
      <div><span class="lbl">${esc(t("Share of Sweden's GDP"))}</span><b>${c.gdp != null && n.gdp ? pct(c.gdp / n.gdp, 2) : "–"}</b><small>${esc(t("{p} of residents", { p: pct(c.population / n.population, 2) }))}</small></div>
    </div>
    <h4 class="cv-h4">${esc(t("Yields"))} <span class="muted">${esc(t("rank among cities"))}</span></h4>
    <div class="cv-yields">${yields}</div>
    <p class="cv-note">${esc(t("GDP is SCB's gross regional product (BRP), current prices, counted where the work is done; a metro adds up its kommuner. Per resident, it is high where many commute in."))}${
      nat.gdp_vintage ? ` ${esc(loc(nat, "gdp_vintage"))}.` : ""}</p>
  </section>`;
}

// --- workforce -----------------------------------------------------------------------------------------------------
function workforce(m) {
  const c = m.city;
  const cards = m.inds.map((d) => {
    const spec = d.lq != null && d.lq >= 1.25;
    const tip = t("{label}: {n} employed residents ({p}; Sweden {np})", { label: d.label, n: int(d.jobs), p: pct(d.share), np: pct(d.natShare) });
    return `<div class="cv-bld${spec ? " spec" : ""}" title="${esc(tip)}">
      ${medallion(d.icon, "•", d.color, 17)}
      <div class="cv-bld-t"><span class="cv-bld-n">${esc(d.short)}</span>
        <span class="cv-bld-v">${compact(d.jobs)} <small>${pct(d.share, 1)}</small></span></div>
      ${lqBadge(d.lq)}
    </div>`;
  }).join("");
  const work = Number.isFinite(c.employed_work) ? ` ${t("The city itself has {n} jobs (counted at the workplace).", { n: int(c.employed_work) })}` : "";
  return `
  <section class="cv-sec" id="cv-workforce" data-sec="workforce" aria-labelledby="cv-h-workforce">
    <h3 id="cv-h-workforce">${icon("y-production", "⚙️", { size: 15 })}${esc(t("Workforce"))}</h3>
    <p class="cv-lead">${esc(t("The industries of the city's {n} employed residents.", { n: int(c.employed) }))}${esc(work)} <span class="cv-lq hi">×N</span> ${esc(t("compares an industry's share with its share in Sweden."))}</p>
    <div class="cv-blds">${cards || `<p class="muted cv-note">${esc(t("No industry data."))}</p>`}</div>
    <p class="cv-note">${esc(t("SCB BAS {y}: employed people 16–74 by industry (SNI 2007), counted where they live. The districts count jobs where the work is done: see Districts.", { y: m.nation.years?.employment || m.nation.year || "" }))}</p>
  </section>`;
}

// --- election ------------------------------------------------------------------------------------------------------
function election(m) {
  const c = m.city, n = m.nation.nation;
  const e = c.election || {}, ne = n.election || {};
  const now = e["2026"], before = e["2022"], natNow = ne["2026"];
  let body;
  if (!now) {
    body = `<p class="muted cv-note">${esc(t("No election results for this city."))}</p>`;
  } else {
    const rows = PARTIES.map(([k, color, name]) => ({ k, color, name: t(name), v: now[k], prev: before?.[k], nat: natNow?.[k] }))
      .filter((p) => p.v != null).sort((a, b) => b.v - a.v);
    const max = Math.max(...rows.map((p) => Math.max(p.v, p.nat || 0)), 0.05);
    const lead = rows[0];
    const html = rows.map((p) => {
      const d = p.prev != null ? p.v - p.prev : null;
      const tip = t("{name}: {p} of the votes in 2026 ({prev} in 2022); Sweden {nat}", {
        name: p.name, p: pct(p.v, 1), prev: p.prev != null ? pct(p.prev, 1) : "–", nat: p.nat != null ? pct(p.nat, 1) : "–" });
      return `<div class="cv-party" title="${esc(tip)}">
        <span class="cv-pty" style="--pc:${p.color};--pt:${inkOn(p.color)}">${esc(p.k)}</span>
        <span class="cv-pty-n">${esc(p.name)}</span>
        <span class="cv-pty-v"><b>${pct(p.v, 1)}</b>${d != null ? `<small class="${Math.abs(d) < 0.0005 ? "" : d > 0 ? "up" : "down"}">${pp(d)}</small>` : ""}</span>
        ${bar(p.v / max, p.color, p.nat != null ? p.nat / max : null)}
      </div>`;
    }).join("");
    const other = now.other != null ? `<p class="cv-note">${esc(t("Other parties: {p}.", { p: pct(now.other, 1) }))}</p>` : "";
    const to = now.turnout, toPrev = before?.turnout, toNat = natNow?.turnout;
    const turnout = to != null
      ? `<div class="cv-turnout"><span>${esc(t("Turnout"))}</span><b>${pct(to, 1)}</b>${toPrev != null ? `<small>${pp(to - toPrev)} ${esc(t("since 2022"))}</small>` : ""}${toNat != null ? `<small>${esc(t("Sweden"))} ${pct(toNat, 1)}</small>` : ""}</div>`
      : "";
    body = `<p class="cv-lead">${esc(t("Largest party: {name} with {p}.", { name: lead.name, p: pct(lead.v, 1) }))}${
      now.valid_votes != null ? ` ${esc(t("{n} valid votes.", { n: int(now.valid_votes) }))}` : ""}</p>
      ${turnout}
      <div class="cv-parties">${html}</div>
      ${other}`;
  }
  return `
  <section class="cv-sec" id="cv-election" data-sec="election" aria-labelledby="cv-h-election">
    <h3 id="cv-h-election">${icon("g-people", "🗳", { size: 15 })}${esc(t("Riksdag election 2026"))}</h3>
    ${body}
    <p class="cv-note">${esc(t("Shares of valid votes in the Riksdag elections (SCB). The change is in percentage points since 2022; the tick marks the share in Sweden as a whole."))}${
      isMetro(c) ? ` ${esc(t("A metro adds up its kommuner."))}` : ""}</p>
  </section>`;
}

// --- resources -----------------------------------------------------------------------------------------------------
function resources(m) {
  const list = m.sites.map((s, k) => {
    const ty = s.type;
    const val = resourceValue(s.item, ty, compact);
    const nm = s.item.name;
    return `<button type="button" class="cv-site" data-site="${k}" title="${esc(t("Fly to {name}", { name: nm }))}">
      <span class="cv-med" style="--bg:${esc(ty?.color || "#3a4a5e")}">${glyph(ty, 16)}</span>
      <span class="cv-site-t"><b>${esc(nm)}</b><small>${esc(loc(ty, "name") || s.item.type)}${s.item.state ? ` · ${esc(s.item.state)}` : ""}</small>
        ${s.item.detail ? `<small class="cv-site-d">${esc(loc(s.item, "detail"))}</small>` : ""}</span>
      <span class="cv-site-v">${esc(val)}<i aria-hidden="true">›</i></span>
    </button>`;
  }).join("");
  const mw = m.sites.filter((s) => s.type?.unit === "MW").reduce((a, s) => a + (s.item.value || 0), 0);
  const cap = mw ? ` · ${t("{v} of mapped generating capacity", { v: mw >= 1000 ? `${fixed(mw / 1000, 1)} GW` : `${Math.round(mw)} MW` })}` : "";
  const summary = m.sites.length
    ? `<p class="cv-lead">${esc(m.sites.length === 1 ? t("1 mapped site") : t("{n} mapped sites", { n: m.sites.length }))}${esc(cap)}. ${esc(t("Click one to fly there."))}</p>`
    : `<p class="muted cv-note">${esc(t("No mapped resource sites here. Only large sites are mapped (each type has a size threshold)."))}</p>`;
  return `
  <section class="cv-sec" id="cv-resources" data-sec="resources" aria-labelledby="cv-h-resources">
    <h3 id="cv-h-resources">${icon("resources", "⛏️", { size: 15 })}${esc(t("Resources"))}</h3>
    ${summary}
    <div class="cv-sites">${list}</div>
    ${m.sites.length ? `<p class="cv-note">${esc(t("Sites whose hex lies in the city's kommuner. Mapped sites only, not the full capacity."))}</p>` : ""}
  </section>`;
}

// --- compare -------------------------------------------------------------------------------------------------------
const COMPARE = {
  size: [
    ["Population", (c) => c.population, (v) => popShort(v)],
    ["GDP / resident", (c) => (c.gdp != null && c.population ? c.gdp / c.population : null), money],
    ["Income", (c) => c.median_income, money],
    ["Growth", (c) => (Number.isFinite(c.growth) ? c.growth : null), (v) => signedPct(v)],
  ],
  people: [
    ["House price", (c) => c.home_value, money],
    ["Jobless", (c) => c.unemployment, (v) => pct(v)],
    ["Higher ed.", (c) => c.higher_education, (v) => pct(v, 0)],
    ["Born abroad", (c) => c.foreign_born, (v) => pct(v, 0)],
  ],
};

export function compareTable(m, set = "size") {
  const rows = [m.city, ...m.peers];
  const cols = COMPARE[set] || COMPARE.size;
  const max = cols.map(([, f]) => Math.max(...rows.map((c) => Math.abs(f(c) ?? 0))) || 1);
  return `<div class="cv-cmp" role="table" aria-label="${esc(t("{name} and its peers", { name: m.city.name }))}">
    <div class="cv-cmp-r cv-cmp-h" role="row"><span role="columnheader">${esc(t("City"))}</span>${cols.map(([l]) => `<span role="columnheader">${esc(t(l))}</span>`).join("")}</div>
    ${rows.map((c, k) => `<div class="cv-cmp-r${k === 0 ? " me" : ""}" role="row">
      <span role="cell">${k === 0 ? `<b class="cv-cmp-n">${esc(c.name)}</b>` : `<button type="button" class="cv-cmp-n" data-peer="${esc(c.id)}" title="${esc(t("Open {name} in the City View", { name: c.full || c.name }))}">${esc(c.name)}</button>`}<small>${esc((c.states || []).join("–"))}</small></span>
      ${cols.map(([, f, fmt], j) => {
        const v = f(c);
        const col = v != null && v < 0 ? "#f08a6a" : k === 0 ? "#ecd08e" : "#8fa6bd";
        return `<span role="cell"><em>${v == null ? "–" : esc(fmt(v))}</em>${bar(v == null ? 0 : Math.abs(v) / max[j], col)}</span>`;
      }).join("")}
    </div>`).join("")}
  </div>`;
}

function compare(m) {
  return `
  <section class="cv-sec" id="cv-compare" data-sec="compare" aria-labelledby="cv-h-compare">
    <h3 id="cv-h-compare">${icon("layers", "⚖️", { size: 15 })}${esc(t("Compare"))}</h3>
    <p class="cv-lead">${esc(t("The {n} cities closest in population. Click one to open it.", { n: m.peers.length }))}</p>
    <div class="cv-seg" role="group" aria-label="${esc(t("Metrics"))}">
      <button type="button" data-set="size" aria-pressed="true">${esc(t("Size & wealth"))}</button>
      <button type="button" data-set="people" aria-pressed="false">${esc(t("Homes & people"))}</button>
    </div>
    <div data-compare>${compareTable(m, "size")}</div>
  </section>`;
}

function footer(m) {
  const nat = m.nation;
  return `<div class="cv-foot">${esc(t("Sources: SCB (population, employment, income, education, house prices, regional GDP and election results; {v}); power stations from the WRI Global Power Plant Database and curated mines and nuclear plants. Ranks are among all {n} cities on the map.", {
    v: nat.vintage || "SCB", n: m.cityList.length }))}
    <a href="#" data-pedia>${esc(t("Almanac"))} ›</a></div>`;
}

/**
 * Scrolls the dock to a section (its tab id, e.g. "districts"). Citizens and districts arrive later and change the
 * heights above, so the section is re-aligned as they do, for up to 4 s or until the user scrolls themselves.
 */
export function goToSection(el, id) {
  const sec = el?.querySelector(`[data-sec="${id}"]`);
  if (!sec) return false;
  const align = () => {
    const nav = el.querySelector(".cv-tabs");
    el.scrollTop = Math.max(0, sec.offsetTop - (nav?.offsetHeight || 0) - 4);
    el.onscroll?.(); // the tab spy (a scroll event is not always sent for a programmatic jump)
  };
  align();
  let ro = null;
  const stop = () => {
    ro?.disconnect();
    ro = null;
    for (const ev of ["wheel", "touchstart", "keydown", "pointerdown"]) el.removeEventListener(ev, stop);
  };
  for (const ev of ["wheel", "touchstart", "keydown", "pointerdown"]) el.addEventListener(ev, stop, { passive: true });
  if (typeof ResizeObserver === "function") {
    ro = new ResizeObserver(() => { if (sec.isConnected) align(); else stop(); });
    for (const c of el.children) ro.observe(c);
  }
  setTimeout(stop, 4000);
  return true;
}

/**
 * Fill the dock. handlers: {onClose, onState(idx), onPeer(id), onSite(site), onSiteHover(site|null), onPedia,
 * loadCounties() → Promise<counties.json|null>, loadData(name) → Promise<data|null>, onDistricts(list)} (the
 * city's districts once districts.json is in, for the map plaques).
 */
export function render(el, m, h) {
  el.classList.add("cv-dock");
  el.style.setProperty("--sc", css(m.stateRGB));
  el.innerHTML = header(m) + citizens(m) + districts() + economy(m) + workforce(m) + election(m) + resources(m) + compare(m) + footer(m);
  el.scrollTop = 0;

  el.querySelector("[data-close]").onclick = () => h.onClose();
  el.querySelectorAll("[data-state]").forEach((b) => (b.onclick = () => h.onState(+b.dataset.state)));
  el.querySelector("[data-pedia]").onclick = (e) => { e.preventDefault(); h.onPedia(); };

  // Sites: hover lights the hex on the map, click flies there.
  el.querySelectorAll("[data-site]").forEach((b) => {
    const s = m.sites[+b.dataset.site];
    b.onclick = () => h.onSite(s);
    b.onmouseenter = b.onfocus = () => h.onSiteHover(s);
    b.onmouseleave = b.onblur = () => h.onSiteHover(null);
  });

  // Compare: metric sets and peer links (delegated, the table is re-rendered).
  const cmp = el.querySelector("[data-compare]");
  el.querySelectorAll("[data-set]").forEach((b) => (b.onclick = () => {
    el.querySelectorAll("[data-set]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    cmp.innerHTML = compareTable(m, b.dataset.set);
  }));
  cmp.addEventListener("click", (e) => {
    const b = e.target.closest("[data-peer]");
    if (b) h.onPeer(b.dataset.peer);
  });

  // Tabs scroll to their section; the active tab follows the scroll position.
  const nav = el.querySelector(".cv-tabs");
  const tabs = [...el.querySelectorAll("[data-tab]")];
  const secs = tabs.map((x) => el.querySelector(`[data-sec="${x.dataset.tab}"]`));
  tabs.forEach((x, k) => (x.onclick = () => {
    const top = secs[k].offsetTop - nav.offsetHeight - 4;
    el.scrollTo({ top, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }));
  const spy = () => {
    const y = el.scrollTop + nav.offsetHeight + 24;
    let k = 0;
    secs.forEach((s, j) => { if (s.offsetTop <= y) k = j; });
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 4) k = secs.length - 1;
    tabs.forEach((x, j) => x.classList.toggle("on", j === k));
  };
  el.onscroll = spy;
  spy();

  // Citizens and districts arrive with their files (each loaded once, on demand).
  const czHost = el.querySelector("[data-citizens]");
  Promise.resolve(h.loadData?.("citizens")).then((data) => {
    if (!czHost.isConnected) return;
    czHost.innerHTML = citizensHtml(m, data ?? null);
    mountCitizens(czHost, m, data);
  }, () => { if (czHost.isConnected) czHost.innerHTML = citizensHtml(m, null); });
  const dHost = el.querySelector("[data-districts]");
  const typeSlot = el.querySelector("[data-ctype]");
  Promise.resolve(h.loadData?.("districts")).then((dd) => {
    if (!dHost.isConnected) return;
    dHost.innerHTML = districtsHtml(m, dd ?? null);
    typeSlot.innerHTML = badgeHtml(m, dd ?? null);
    h.onDistricts?.(dd ? cityDistricts(dd, null, m.city.id) : []);
  }, () => { if (dHost.isConnected) dHost.innerHTML = districtsHtml(m, null); });

  // Member kommuner arrive with counties.json (loaded once, on demand).
  const host = el.querySelector("[data-counties]");
  if (host) {
    Promise.resolve(h.loadCounties()).then((data) => {
      if (host.isConnected) host.innerHTML = countiesTable(m, data);
    }, () => { if (host.isConnected) host.innerHTML = `<p class="muted cv-note">${esc(t("The kommun table is not available."))}</p>`; });
  }
}
