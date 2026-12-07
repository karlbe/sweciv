// Economy advisor: jobs by industry, GDP by län, city GDP on the map, leaders, specialisation and growth vs output.
import { esc, fin, ratio, colorScale, robustDomain, RAMPS } from "../core/util.js";
import { money, pct, int, signedPct, count3, fmtShort, times } from "../core/fmt.js";
import { barList, rampLegend, sizeLegend } from "../core/charts.js";
import { createTable } from "../core/table.js";
import { createScatter } from "../core/scatter.js";
import { section, tiles, segmented, selectBox, sourcesHtml, frameBtn } from "../core/view.js";
import { rowsHighlight, industryLabel } from "../core/data.js";
import { icon } from "../../../ui/icon.js";
import { hasIcon } from "../../../icons.js";
import { t } from "../../../i18n.js";

export const CITY_MIN = 30000;
const indIcon = (k) => (hasIcon(`i-${k}`) ? icon(`i-${k}`, "•", { size: 14 }) : "");

export function mount(ctx) {
  const { app, data, el, link, params } = ctx;
  const nation = app.data.nation;
  const n = nation.nation || {};
  const { states, metros } = data.levels;
  const rows = metros.rows;
  const jobInd = Object.keys(nation.industries || {});
  const indName = (k) => industryLabel(k, nation);
  const natShare = (k) => ratio(n.jobs?.[k], n.employed);
  const topInd = jobInd.map((k) => [k, n.jobs?.[k]]).filter(([, v]) => fin(v)).sort((a, b) => b[1] - a[1])[0];

  // --- headline -------------------------------------------------------------------------------------------------
  el.insertAdjacentHTML("beforeend", tiles([
    { label: t("GDP {year}", { year: n.gdp_year || "" }), value: money(n.gdp), sub: t("current kronor") },
    { label: t("Per resident"), value: money(ratio(n.gdp, n.population)), sub: t("GDP ÷ residents") },
    { label: t("Largest industry"), value: topInd ? indName(topInd[0]) : "–", sub: topInd ? t("{share} of the employed", { share: pct(topInd[1] / n.employed) }) : "" },
  ]));

  // --- jobs by industry -----------------------------------------------------------------------------------------
  const indBody = section(el, { title: t("Jobs by industry"), kicker: t("Sweden"), note: esc(t("Employed residents by industry (where they live). Hover an industry to light up the five län where it is the largest share of jobs; click it to rank the cities that specialise in it.")) });
  const indRows = jobInd.filter((k) => fin(n.jobs?.[k])).sort((a, b) => n.jobs[b] - n.jobs[a]).map((k) => ({
    key: k, label: indName(k), value: n.jobs[k], text: count3(n.jobs[k]), sub: pct(natShare(k)), icon: indIcon(k),
  }));
  const indBars = barList(indBody, {
    rows: indRows, ariaLabel: t("Jobs by industry"),
    onHover: (r) => {
      if (!r) return link.hover(null);
      const top = states.rows.map((s) => ({ s, v: s.v[`job_${r.key}`] })).filter((x) => fin(x.v)).sort((a, b) => b.v - a.v).slice(0, 5);
      link.hover({ ...rowsHighlight(states, top.map((x) => x.s), { dim: true }), label: r.label });
    },
    onClick: (r) => { setIndustry(r.key); specBody.scrollIntoView({ behavior: "smooth", block: "start" }); },
  });

  // --- GDP by län -----------------------------------------------------------------------------------------------
  const lBodyL = section(el, { title: t("GDP by län"), note: esc(t("Gross regional product, counted where the work is done. The bar is the län's GDP; the figure beside it is GDP per resident.")) });
  const lanList = [...states.rows].filter((r) => fin(r.v.gdp)).sort((a, b) => b.v.gdp - a.v.gdp);
  barList(lBodyL, {
    rows: lanList.map((r) => ({ key: r.key, label: r.name, sub: t("{v} per resident", { v: money(r.v.gdp_pc) }), value: r.v.gdp, text: money(r.v.gdp), color: "#c9a43a", row: r })),
    compact: true, ariaLabel: t("GDP by län"),
    onHover: (r) => link.hover(r ? rowsHighlight(states, [r.row]) : null),
    onClick: (r) => states.focus(r.row),
  });

  // --- map: city GDP circles ------------------------------------------------------------------------------------
  const mapBody = section(el, { title: t("City economies on the map"), note: esc(t("Each circle is a city (a metropolitan area or a kommun): its area is the city's GDP, its colour GDP per resident. Hover a circle for numbers; click to open the city.")) });
  const ppDomain = robustDomain(rows.filter((r) => r.v.population >= 10000).map((r) => r.v.gdp_pc), 0.03, true) || [300000, 900000];
  const ppColor = colorScale({ type: "seq", domain: ppDomain, ramp: RAMPS.gold });
  const gMax = Math.max(...rows.map((r) => r.v.gdp || 0));
  const bubbles = ctx.bubbles("gdp", {
    rMax: 34, minR: 1.5, alpha: 0.6,
    tip: (b) => `<b>${esc(b.row.full)}</b> <span class="sub">${esc(b.row.sub)}</span><br>${esc(t("GDP"))} <b>${money(b.row.v.gdp)}</b> · ${esc(t("per resident"))} <b>${money(b.row.v.gdp_pc)}</b><br>${esc(t("{n} residents", { n: count3(b.row.v.population) }))}`,
    onHover: (b) => { table.setHot(b ? b.key : null); scatter.setHot(b ? b.key : null); link.hover(b ? rowsHighlight(metros, [b.row]) : null); },
    onClick: (b) => app.selectCity(b.row.ref),
  });
  const bubbleItems = rows.filter((r) => fin(r.v.gdp) && r.ref.cell != null).map((r) => ({ key: r.key, x: app.w.grid.cx(r.ref.cell), y: app.w.grid.cy(r.ref.cell), value: r.v.gdp, color: ppColor(r.v.gdp_pc), row: r }));
  bubbles.set(bubbleItems, { vMax: gMax });
  const showBubbles = document.createElement("label");
  showBubbles.className = "adv-check";
  showBubbles.innerHTML = `<input type="checkbox" checked> ${esc(t("Show GDP circles"))}`;
  showBubbles.querySelector("input").addEventListener("change", (e) => bubbles.set(e.target.checked ? bubbleItems : [], { vMax: gMax }));
  mapBody.appendChild(showBubbles);
  mapBody.insertAdjacentHTML("beforeend", rampLegend({ ramp: RAMPS.gold, domain: ppDomain, fmt: money, label: t("GDP per resident") })
    + sizeLegend([1e11, 1e12].filter((v) => v <= gMax), (v) => 34 * Math.sqrt(v / gMax), money, t("Circle area = GDP (at the home zoom)")));

  // --- leaders --------------------------------------------------------------------------------------------------
  const lBody = section(el, { title: t("Leading cities"), note: esc(t("Per-resident and growth rankings only count cities of {n}+ residents (a small kommun with one big plant or mine swings wildly).", { n: count3(CITY_MIN) })) });
  const big = rows.filter((r) => (r.v.population || 0) >= CITY_MIN);
  segmented(lBody, {
    label: t("Rank by"), value: "gdp",
    options: [{ value: "gdp", label: t("Largest GDP") }, { value: "gdp_pc", label: t("GDP per resident") }, { value: "growth", label: t("Fastest growing") }, { value: "job_ratio", label: t("Job hubs") }],
    onChange: (v) => { table.setRows(v === "gdp" ? rows : big); table.setColumns(cols, { key: v, dir: "desc" }); },
  });
  const cols = [
    { key: "name", label: t("City"), align: "l", value: (r) => r.name, html: (r) => `${esc(r.name)} <span class="sub">${esc(r.sub)}</span>` },
    { key: "gdp", label: t("GDP"), value: (r) => r.v.gdp, text: (r) => money(r.v.gdp), bar: { max: gMax, color: "rgba(224,181,76,.35)" } },
    { key: "gdp_pc", label: t("Per resident"), value: (r) => r.v.gdp_pc, text: (r) => money(r.v.gdp_pc) },
    { key: "growth", label: t("Growth"), value: (r) => r.v.growth, text: (r) => signedPct(r.v.growth) },
    { key: "job_ratio", label: t("Jobs ÷ employed"), title: t("Jobs in the city ÷ its employed residents: above ×1 it draws commuters in."), value: (r) => r.v.job_ratio, text: (r) => times(r.v.job_ratio, 2), hideBelow: 420 },
  ];
  const table = createTable(lBody, {
    caption: t("Cities by GDP"), columns: cols, rows, sort: { key: "gdp", dir: "desc" }, rank: true, maxHeight: 280,
    search: t("Search cities"),
    onHover: (r) => { link.hover(r ? rowsHighlight(metros, [r]) : null); bubbles.setHot(r ? r.key : null); scatter.setHot(r ? r.key : null); },
    onClick: (r) => app.selectCity(r.ref),
  });

  // --- specialisation -------------------------------------------------------------------------------------------
  const specBody = section(el, { title: t("Who specialises in what"), note: esc(t("Location quotient: the share of a city's employed residents in the industry ÷ the national share. ×2 means twice as concentrated as the country. Cities of {n}+ residents; the 15 most specialised are outlined on the map.", { n: count3(CITY_MIN) })) });
  let industry = params.industry && jobInd.includes(params.industry) ? params.industry : "manufacturing";
  const indSel = selectBox(specBody, {
    label: t("Industry"), value: industry,
    options: jobInd.map((k) => ({ value: k, label: indName(k) })),
    onChange: (v) => setIndustry(v),
  });
  const specInfo = document.createElement("p");
  specInfo.className = "adv-note";
  specBody.appendChild(specInfo);
  const lq = (r, k = industry) => ratio(r.v[`job_${k}`], natShare(k));
  const specCols = (maxLq) => [
    { key: "name", label: t("City"), align: "l", value: (r) => r.name, html: (r) => `${esc(r.name)} <span class="sub">${esc(r.sub)}</span>` },
    { key: "share", label: t("Share of jobs"), value: (r) => r.v[`job_${industry}`], text: (r) => pct(r.v[`job_${industry}`]) },
    { key: "lq", label: "LQ", title: t("Location quotient"), value: (r) => lq(r), text: (r) => times(lq(r), 2), bar: { max: maxLq, color: "rgba(74,134,214,.45)" } },
    { key: "workers", label: t("Workers"), value: (r) => r.ref.jobs?.[industry], text: (r) => count3(r.ref.jobs?.[industry]) },
  ];
  const specTable = createTable(specBody, {
    caption: t("Most specialised cities"), rank: true, maxHeight: 260, rows: [], columns: specCols(1),
    sort: { key: "lq", dir: "desc" },
    onHover: (r) => { link.hover(r ? rowsHighlight(metros, [r]) : null); scatter.setHot(r ? r.key : null); bubbles.setHot(r ? r.key : null); },
    onClick: (r) => app.selectCity(r.ref),
  });

  // --- scatter --------------------------------------------------------------------------------------------------
  const scBody = section(el, { title: t("Growth vs output"), note: esc(t("Each dot is a city: GDP per resident across, population growth up, size = population. Drag a rectangle to select cities and outline them on the map.")) });
  const scCtl = document.createElement("div");
  scCtl.className = "adv-row";
  scBody.appendChild(scCtl);
  let colorBy = "lq", allCities = false;
  selectBox(scCtl, {
    label: t("Colour"), value: colorBy,
    options: [{ value: "lq", label: t("Specialisation (chosen industry)") }, { value: "unemployment", label: t("Unemployment") }, { value: "median_income", label: t("Median income") }, { value: "none", label: t("None") }],
    onChange: (v) => { colorBy = v; drawScatter(); },
  });
  segmented(scCtl, { label: t("Cities"), value: "big", options: [{ value: "big", label: `${count3(CITY_MIN)}+` }, { value: "all", label: t("All") }], onChange: (v) => { allCities = v === "all"; drawScatter(); } });
  const legendEl = document.createElement("div");
  const scatter = createScatter(scBody, {
    points: [], height: 300,
    x: { label: t("GDP per resident"), fmt: (v) => money(v), log: true },
    y: { label: t("Population growth"), fmt: (v) => fmtShort("signed", v) },
    size: { label: t("Population"), fmt: count3, max: 15, min: 2 },
    refY: [{ v: n.growth ?? 0, label: t("Sweden {v}", { v: signedPct(n.growth) }) }],
    onHover: (p) => { link.hover(p ? rowsHighlight(metros, [p.row]) : null); bubbles.setHot(p ? p.key : null); table.setHot(p ? p.key : null, false); },
    onClick: (p) => app.selectCity(p.row.ref),
    onBrush: (set) => {
      const sel = set ? rows.filter((r) => set.has(r.key)) : [];
      link.base(sel.length ? rowsHighlight(metros, sel, { dim: true }) : specHighlight(), { frame: sel.length > 1 });
      bubbles.setSelected(set);
      brushInfo.innerHTML = sel.length ? brushSummary(sel) : "";
    },
  });
  scBody.appendChild(legendEl);
  const brushInfo = document.createElement("div");
  brushInfo.className = "adv-brushinfo";
  scBody.appendChild(brushInfo);
  function brushSummary(sel) {
    const pop = sel.reduce((a, r) => a + (r.v.population || 0), 0);
    const gdp = sel.reduce((a, r) => a + (r.v.gdp || 0), 0);
    return `${esc(t("{n} cities selected · {pop} residents · {gdp} GDP ({share} of Sweden)", { n: int(sel.length), pop: count3(pop), gdp: money(gdp), share: pct(gdp / n.gdp) }))} ${frameBtn()}<button type="button" class="adv-mini" data-clear>${esc(t("Clear"))}</button>`;
  }
  brushInfo.addEventListener("click", (e) => { if (e.target.closest("[data-clear]")) { scatter.setSelected(null); link.base(specHighlight()); bubbles.setSelected(null); brushInfo.innerHTML = ""; } });

  function drawScatter() {
    const list = rows.filter((r) => allCities || (r.v.population || 0) >= CITY_MIN);
    const cv = (r) => (colorBy === "lq" ? lq(r) : colorBy === "none" ? null : r.v[colorBy]);
    let color = null, legend = "";
    if (colorBy !== "none") {
      const dom = robustDomain(list.map(cv), 0.03, colorBy === "lq") || [0, 1];
      const spec = colorBy === "lq" ? { type: "seq", domain: [Math.max(0.2, dom[0]), Math.max(1.5, dom[1])], log: true, ramp: RAMPS.seq } : { type: "seq", domain: dom, ramp: colorBy === "unemployment" ? RAMPS.heat : RAMPS.gold };
      const cs = colorScale(spec);
      color = (c) => cs(c);
      const f = colorBy === "lq" ? (v) => times(v, 1) : colorBy === "unemployment" ? (v) => pct(v) : money;
      legend = rampLegend({ ramp: spec.ramp, domain: spec.domain, fmt: f, log: spec.log, label: colorBy === "lq" ? t("Specialisation in {industry}", { industry: indName(industry).toLowerCase() }) : colorBy === "unemployment" ? t("Unemployment") : t("Median income") });
    }
    const labels = [...list].sort((a, b) => (b.v.population || 0) - (a.v.population || 0)).slice(0, 8).map((r) => r.key);
    scatter.update({
      points: list.filter((r) => fin(r.v.gdp_pc) && fin(r.v.growth)).map((r) => ({ key: r.key, x: r.v.gdp_pc, y: r.v.growth, s: r.v.population, c: cv(r), label: r.name, sub: r.sub, row: r })),
      color, labels, colorLabel: colorBy === "none" ? null : colorBy === "lq" ? "LQ" : colorBy === "unemployment" ? t("Unemployment") : t("Median income"),
      colorFmt: colorBy === "lq" ? (v) => times(+v, 2) : colorBy === "unemployment" ? pct : money,
    });
    legendEl.innerHTML = legend;
  }

  let specTop = [];
  const specHighlight = () => (specTop.length ? rowsHighlight(metros, specTop, { ringMax: 15 }) : null);
  function setIndustry(k) {
    industry = k;
    indSel.set(k);
    const list = big.filter((r) => fin(lq(r))).sort((a, b) => lq(b) - lq(a));
    specTop = list.slice(0, 15);
    const maxLq = Math.max(1, ...list.slice(0, 40).map((r) => lq(r)));
    specTable.setColumns(specCols(maxLq), { key: "lq", dir: "desc" });
    specTable.setRows(list);
    specInfo.innerHTML = esc(t("Sweden: {share} of employed residents ({n} people) work in {industry}.", { share: pct(natShare(k)), n: count3(n.jobs?.[k]), industry: indName(k).toLowerCase() }));
    if (!scatter.selected) link.base(specHighlight());
    indBars.setSelected(k);
    drawScatter();
  }
  setIndustry(industry);

  el.insertAdjacentHTML("beforeend", sourcesHtml(data, ["scb"], [
    esc(t("GDP (gross regional product) is counted where the work is done; jobs by industry and specialisation are counted where workers live, so a commuter suburb's workers count in their own kommun.")),
    esc(t("GDP is {gdp} while population is {pop}: per-resident figures divide numbers a year apart.", { gdp: nation.gdp_vintage || "SCB", pop: data.vintage })),
    esc(t("A metropolitan area's GDP and jobs are the sums of its kommuner. GDP by industry is not published for kommuner, so it is not shown.")),
  ]));

  return {
    onMapHover(h) {
      const r = h.cell >= 0 ? metros.rowAtCell(h.cell) : null;
      scatter.setHot(r ? r.key : null);
      specTable.setHot(r ? r.key : null);
    },
    onEscape() {
      if (scatter.selected) { scatter.setSelected(null); link.base(specHighlight()); bubbles.setSelected(null); brushInfo.innerHTML = ""; return true; }
      return false;
    },
  };
}
