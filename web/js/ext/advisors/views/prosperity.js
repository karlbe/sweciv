// Prosperity & Housing advisor: income vs house prices, disposable income, unemployment and tenure.
import { esc, fin, colorScale, RAMPS } from "../core/util.js";
import { money, dollars, pct, int, count3, fmtShort, times } from "../core/fmt.js";
import { barList, histogram, rampLegend } from "../core/charts.js";
import { createTable } from "../core/table.js";
import { createScatter } from "../core/scatter.js";
import { section, tiles, segmented, lensButton, sourcesHtml, topBy, frameBtn } from "../core/view.js";
import { rowsHighlight } from "../core/data.js";
import { t } from "../../../i18n.js";

const CITY_MIN = 30000;

export function mount(ctx) {
  const { app, data, el, link } = ctx;
  const n = data.nat;
  const { states, metros, counties } = data.levels;

  el.insertAdjacentHTML("beforeend", tiles([
    { label: t("Median income"), value: money(n.median_income), sub: t("earned, ages 20–64") },
    { label: t("House price"), value: money(n.home_value), sub: t("{x} median income", { x: times(n.home_value / n.median_income, 1) }) },
    { label: t("Unemployment"), value: pct(n.unemployment), sub: t("of residents 20–64") },
  ]));

  // --- income vs house price ------------------------------------------------------------------------------------
  const aBody = section(el, { title: t("What a house costs"), note: esc(t("Mean price of a detached house against median income. The dashed lines mark 5, 10 and 15 years of income: above them, houses are harder to afford. Drag a rectangle to select places; hover the map to find one here.")) });
  const aCtl = document.createElement("div");
  aCtl.className = "adv-row";
  aBody.appendChild(aCtl);
  let level = counties ? "counties" : "metros";
  segmented(aCtl, { label: t("Places"), value: level, options: [...(counties ? [{ value: "counties", label: t("Kommuner") }] : []), { value: "metros", label: t("Cities") }, { value: "states", label: t("Län") }], onChange: (v) => { level = v; drawAfford(); } });
  for (const [id, label] of [["income", t("Income lens")], ["home", t("House price lens")]]) {
    const b = lensButton(app, id, label);
    if (b) aCtl.appendChild(b);
  }
  const ratioDomain = [3, 16];
  const ratioColor = colorScale({ type: "seq", domain: ratioDomain, ramp: RAMPS.heat });
  const lv = () => data.levels[level];
  const inc = (r) => (level === "counties" ? r.v.income : r.v.median_income);
  const home = (r) => (level === "counties" ? r.v.home : r.v.home_value);
  const ratioOf = (r) => (fin(home(r)) && fin(inc(r)) && inc(r) > 0 ? home(r) / inc(r) : null);
  const scatter = createScatter(aBody, {
    height: 310, points: [],
    x: { label: t("Median income"), fmt: money },
    y: { label: t("House price"), fmt: money, log: true },
    size: { label: t("Population"), fmt: count3, max: 14, min: 1.4 },
    refLines: [{ k: 5, label: "5×" }, { k: 10, label: "10×" }, { k: 15, label: "15×" }],
    color: (c) => ratioColor(c), colorLabel: t("House price ÷ income"), colorFmt: (v) => times(+v, 1),
    onHover: (p) => { link.hover(p ? rowsHighlight(lv(), [p.row]) : null); affTable.setHot(p ? p.key : null, false); },
    onClick: (p) => lv().focus(p.row),
    onBrush: (set) => {
      const sel = set ? lv().rows.filter((r) => set.has(r.key)) : [];
      link.base(sel.length ? rowsHighlight(lv(), sel, { dim: true }) : null, { frame: sel.length > 1 });
      affTable.setSelected(set);
      selInfo.innerHTML = sel.length ? `${esc(t("{n} selected · {pop} residents", { n: int(sel.length), pop: count3(sel.reduce((a, r) => a + (r.v.population || 0), 0)) }))} ${frameBtn()}<button type="button" class="adv-mini" data-clear>${esc(t("Clear"))}</button>` : "";
    },
  });
  aBody.insertAdjacentHTML("beforeend", rampLegend({ ramp: RAMPS.heat, domain: ratioDomain, fmt: (v) => `×${v}`, label: t("House price ÷ income") }));
  const selInfo = document.createElement("div");
  selInfo.className = "adv-brushinfo";
  aBody.appendChild(selInfo);
  const clearSel = () => { scatter.setSelected(null); affTable.setSelected(null); link.base(null); selInfo.innerHTML = ""; };
  selInfo.addEventListener("click", (e) => { if (e.target.closest("[data-clear]")) clearSel(); });
  aBody.insertAdjacentHTML("beforeend", `<h4 class="adv-h4">${esc(t("Affordability table"))}</h4>`);
  const affTable = createTable(aBody, {
    caption: t("House price to income"), rank: true, maxHeight: 260, rows: [], search: t("Search places"),
    columns: [
      { key: "name", label: t("Place"), align: "l", value: (r) => r.name, html: (r) => `${esc(r.name)}${r.level === "states" ? "" : ` <span class="sub">${esc(r.sub)}</span>`}` },
      { key: "inc", label: t("Income"), value: inc, text: (r) => money(inc(r)) },
      { key: "home", label: t("House"), value: home, text: (r) => money(home(r)) },
      { key: "ratio", label: t("Ratio"), value: (r) => ratioOf(r), html: (r) => fin(ratioOf(r)) ? `<span class="dot" style="background:${ratioColor(ratioOf(r))}"></span>${times(ratioOf(r), 1)}` : "–" },
    ],
    sort: { key: "ratio", dir: "desc" },
    onHover: (r) => { link.hover(r ? rowsHighlight(lv(), [r]) : null); scatter.setHot(r ? r.key : null); },
    onClick: (r) => lv().focus(r),
  });
  function drawAfford() {
    clearSel();
    const rows = lv().rows.filter((r) => fin(ratioOf(r)));
    scatter.update({
      points: rows.map((r) => ({ key: r.key, x: inc(r), y: home(r), s: r.v.population, c: ratioOf(r), label: r.name, sub: r.sub, row: r })),
      labels: topBy(rows, (r) => r.v.population, { n: 6 }).map((x) => x.r.key),
    });
    affTable.setRows(rows);
  }
  drawAfford();

  // --- disposable income ----------------------------------------------------------------------------------------
  const dBody = section(el, { title: t("Richest and poorest"), note: esc(t("Median disposable income per consumption unit: what a household has left after taxes and transfers, adjusted for its size. Cities of {n}+ residents.", { n: count3(CITY_MIN) })) });
  const dHost = document.createElement("div");
  let dLevel = counties ? "counties" : "metros";
  segmented(dBody, { label: t("Areas"), value: dLevel, options: [...(counties ? [{ value: "counties", label: t("Kommuner") }] : []), { value: "metros", label: t("Cities") }, { value: "states", label: t("Län") }], onChange: (v) => { dLevel = v; drawDisp(); } });
  dBody.appendChild(dHost);
  function drawDisp() {
    dHost.innerHTML = "";
    const l = data.levels[dLevel];
    const key = dLevel === "counties" ? "disp_income" : "median_disp_income";
    const min = dLevel === "metros" ? CITY_MIN : 0;
    const hi = topBy(l.rows, (r) => r.v[key], { n: 8, min });
    const lo = topBy(l.rows, (r) => r.v[key], { n: 8, min, asc: true });
    const max = Math.max(...hi.map((x) => x.v));
    const nat = n.median_disp_income;
    const mk = (list) => list.map((x) => ({ key: x.r.key, label: x.r.name, sub: dLevel === "states" ? "" : x.r.sub, value: x.v, text: dollars(x.v), tone: fin(nat) ? (x.v > nat * 1.03 ? "good" : x.v < nat * 0.97 ? "bad" : null) : null, row: x.r }));
    const o = { max, onHover: (r) => link.hover(r ? rowsHighlight(l, [r.row]) : null), onClick: (r) => l.focus(r.row) };
    dHost.insertAdjacentHTML("beforeend", `<h4 class="adv-h4">${esc(t("Highest"))}</h4>`);
    barList(dHost, { ...o, rows: mk(hi) });
    dHost.insertAdjacentHTML("beforeend", `<h4 class="adv-h4">${esc(t("Lowest"))}</h4>`);
    barList(dHost, { ...o, rows: mk(lo) });
    const lb = lensButton(app, "disp_income", t("Disposable income lens"));
    if (lb) dHost.appendChild(lb);
  }
  drawDisp();

  // --- unemployment ---------------------------------------------------------------------------------------------
  let uHist = null;
  const uBody = section(el, { title: t("Unemployment"), note: esc(t("Residents 20–64 registered as unemployed or in a labour-market programme (SCB BAS).")) });
  const uCtl = document.createElement("div");
  uCtl.className = "adv-row";
  uBody.appendChild(uCtl);
  const ulb = lensButton(app, "unemployment", t("Unemployment lens"));
  if (ulb) uCtl.appendChild(ulb);
  if (counties) {
    const uHost = document.createElement("div");
    uBody.appendChild(uHost);
    uHist = histogram(uHost, {
      values: counties.rows.map((r) => ({ key: r.key, v: r.v.unemployment, w: r.v.population })), bins: 28, domain: [0, 0.1], height: 120,
      fmt: (v) => fmtShort("pct", v), unitLabel: t("kommuner"), label: t("Histogram of kommun unemployment"),
      colorOf: (_, tt) => colorScale({ type: "seq", domain: [0, 1], ramp: RAMPS.heat })(tt),
      markers: fin(n.unemployment) ? [{ v: n.unemployment, label: t("Sweden {v}", { v: pct(n.unemployment) }) }] : [],
      onHover: (bin) => link.hover(bin ? rowsHighlight(counties, bin.keys.map((k) => counties.byKey.get(k)), { dim: true }) : null),
    });
  }
  const uHost2 = document.createElement("div");
  let uLevel = "states";
  segmented(uBody, { label: t("Areas"), value: uLevel, options: [{ value: "states", label: t("Län") }, { value: "metros", label: t("Cities") }, ...(counties ? [{ value: "counties", label: t("Kommuner") }] : [])], onChange: (v) => { uLevel = v; drawU(); } });
  uBody.appendChild(uHost2);
  function drawU() {
    uHost2.innerHTML = "";
    const l = data.levels[uLevel];
    const min = uLevel === "metros" ? CITY_MIN : 0;
    const high = topBy(l.rows, (r) => r.v.unemployment, { n: 8, min });
    const low = topBy(l.rows, (r) => r.v.unemployment, { n: 8, min, asc: true });
    const max = Math.max(...high.map((x) => x.v));
    const mk = (list) => list.map((x) => ({ key: x.r.key, label: x.r.name, sub: uLevel === "states" ? "" : x.r.sub, value: x.v, text: pct(x.v), tone: x.v > n.unemployment * 1.03 ? "bad" : x.v < n.unemployment * 0.97 ? "good" : null, row: x.r }));
    const o = { max, onHover: (r) => link.hover(r ? rowsHighlight(l, [r.row]) : null), onClick: (r) => l.focus(r.row) };
    uHost2.insertAdjacentHTML("beforeend", `<h4 class="adv-h4">${esc(t("Highest"))}</h4>`);
    barList(uHost2, { ...o, rows: mk(high) });
    uHost2.insertAdjacentHTML("beforeend", `<h4 class="adv-h4">${esc(t("Lowest"))}</h4>`);
    barList(uHost2, { ...o, rows: mk(low) });
  }
  drawU();

  // --- owning and renting ---------------------------------------------------------------------------------------
  if (counties) {
    const oBody = section(el, { title: t("Owning and renting"), note: esc(t("Share of residents in a rental flat (hyresrätt) rather than an owned house or a tenant-owned flat (bostadsrätt), by kommun.")) });
    const ob = lensButton(app, "homeownership", t("Owner-occupied lens"));
    if (ob) oBody.appendChild(ob);
    const rt = createTable(oBody, {
      caption: t("Renting by kommun"), rank: true, maxHeight: 240, rows: counties.rows.filter((r) => fin(r.v.rental)), search: t("Search kommuner"),
      columns: [
        { key: "name", label: t("Kommun"), align: "l", value: (r) => r.name, html: (r) => `${esc(r.name)} <span class="sub">${esc(r.sub)}</span>` },
        { key: "population", label: t("Residents"), value: (r) => r.v.population, text: (r) => count3(r.v.population) },
        { key: "rental", label: t("Renting"), value: (r) => r.v.rental, text: (r) => pct(r.v.rental), bar: { max: 0.6, color: "rgba(63,156,130,.4)" } },
        { key: "home", label: t("House"), value: (r) => r.v.home, text: (r) => money(r.v.home) },
      ],
      sort: { key: "rental", dir: "desc" },
      onHover: (r) => link.hover(r ? rowsHighlight(counties, [r]) : null),
      onClick: (r) => counties.focus(r),
    });
    ctx.cleanup(() => rt.destroy());
  }

  el.insertAdjacentHTML("beforeend", sourcesHtml(data, ["scb"], [
    esc(t("Median income is earned income (sammanräknad förvärvsinkomst) of residents 20–64; disposable income is per consumption unit for all ages. They answer different questions.")),
    esc(t("House prices are mean purchase prices of permanent detached houses sold in the year; flats (bostadsrätter) are not included, and small kommuner with few sales are noisy.")),
    esc(t("Unemployment counts people registered with Arbetsförmedlingen as a share of all residents 20–64, not of the labour force, so it runs lower than the Labour Force Survey rate.")),
    ...(data.countiesOffMap ? [esc(t("{n} of the smallest kommuner are smaller than one hex, so selecting them outlines nothing on the map.", { n: int(data.countiesOffMap) }))] : []),
  ]));

  return {
    onMapHover(h) {
      const r = h.cell >= 0 ? lv().rowAtCell(h.cell) : null;
      scatter.setHot(r ? r.key : null);
      affTable.setHot(r ? r.key : null);
      if (uHist && counties) {
        const c = h.cell >= 0 ? counties.rowAtCell(h.cell) : null;
        uHist.setHot(c ? uHist.binOf(c.v.unemployment)?.i ?? null : null);
      }
    },
    onEscape() {
      if (scatter.selected) { clearSel(); return true; }
      return false;
    },
  };
}
