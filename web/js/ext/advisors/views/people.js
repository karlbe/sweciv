// People advisor: population, growth, density, age and immigration.
import { esc, fin, colorScale, robustDomain, RAMPS } from "../core/util.js";
import { pct, int, signedPct, count3, fmtShort, fmtValue, years } from "../core/fmt.js";
import { barList, histogram, rampLegend } from "../core/charts.js";
import { createScatter } from "../core/scatter.js";
import { section, tiles, segmented, mapPicker, frameBtn, sourcesHtml, topBy } from "../core/view.js";
import { rowsHighlight } from "../core/data.js";
import { growthLens } from "../core/lenses.js";
import { t } from "../../../i18n.js";

export function mount(ctx) {
  const { data, el, link } = ctx;
  const n = data.nat;
  const { states, metros, counties } = data.levels;
  const yrs = (n.growth_years || []).join("–");

  el.insertAdjacentHTML("beforeend", tiles([
    { label: t("Residents"), value: count3(n.population), sub: data.vintage },
    { label: t("Growth {years}", { years: yrs }), value: signedPct(n.growth, 1), sub: "SCB" },
    { label: t("Born abroad"), value: pct(n.foreign_born), sub: t("mean age {v}", { v: years(n.mean_age) }) },
  ]));

  // --- the map: growth by default, so the map tells the same story as the first chart ---------------------------
  let gLevel = counties ? "counties" : "states";
  const mapRow = document.createElement("div");
  mapRow.className = "adv-sec adv-mapsec";
  el.appendChild(mapRow);
  const lensOpt = (value, label, id) => ({ value, label, lens: () => id });
  const picker = mapPicker(ctx, mapRow, {
    value: "growth",
    options: [
      { value: "growth", label: t("Growth"), lens: () => (gLevel === "states" ? growthLens(data) : "growth") },
      lensOpt("density", t("Density"), "density"), lensOpt("age", t("Age"), "age"), lensOpt("elderly", t("Over 65"), "elderly"),
      lensOpt("foreign_born", t("Born abroad"), "foreign_born"),
      { value: "terrain", label: t("Terrain"), lens: () => null },
    ],
  });

  // --- growth ---------------------------------------------------------------------------------------------------
  const gBody = section(el, { title: t("Who is growing, who is shrinking"), note: esc(t("Population change {years} (SCB, 31 December each year).", { years: yrs })) });
  const gHost = document.createElement("div");
  segmented(gBody, {
    label: t("Areas"), value: gLevel,
    options: [...(counties ? [{ value: "counties", label: t("Kommuner") }] : []), { value: "metros", label: t("Cities") }, { value: "states", label: t("Län") }],
    onChange: (v) => { gLevel = v; drawGrowth(); if (picker.value === "growth") picker.refresh(); },
  });
  gBody.appendChild(gHost);
  function drawGrowth() {
    gHost.innerHTML = "";
    const lv = data.levels[gLevel];
    const min = gLevel === "metros" ? 20000 : 0;
    const fast = topBy(lv.rows, (r) => r.v.growth, { n: 8, min });
    const slow = topBy(lv.rows, (r) => r.v.growth, { n: 8, min, asc: true });
    const max = Math.max(...[...fast, ...slow].map((x) => Math.abs(x.v)));
    const mk = (list) => list.map((x) => ({ key: x.r.key, label: x.r.name, sub: gLevel === "states" ? "" : x.r.sub, value: x.v, text: signedPct(x.v), tone: x.v >= 0 ? "good" : "bad", row: x.r }));
    const opts = {
      diverging: true, max,
      onHover: (r) => link.hover(r ? rowsHighlight(lv, [r.row]) : null),
      onClick: (r) => lv.focus(r.row),
    };
    gHost.insertAdjacentHTML("beforeend", `<h4 class="adv-h4">${esc(t("Fastest growing"))}</h4>`);
    barList(gHost, { ...opts, rows: mk(fast), ariaLabel: t("Fastest growing") });
    gHost.insertAdjacentHTML("beforeend", `<h4 class="adv-h4">${esc(slow.every((x) => x.v < 0) ? t("Shrinking") : t("Slowest growing"))}</h4>`);
    barList(gHost, { ...opts, rows: mk(slow), ariaLabel: t("Slowest growing") });
    if (gLevel === "metros") gHost.insertAdjacentHTML("beforeend", `<p class="adv-note">${esc(t("Cities of {n}+ residents.", { n: count3(min) }))}</p>`);
  }
  drawGrowth();

  if (!counties) {
    el.insertAdjacentHTML("beforeend", `<p class="adv-empty pad">${esc(t("counties.json is not built, so the kommun charts are missing."))}</p>`);
    el.insertAdjacentHTML("beforeend", sourcesHtml(data, ["scb"], []));
    return {};
  }

  // --- density --------------------------------------------------------------------------------------------------
  const dBody = section(el, { title: t("How crowded"), note: esc(t("Kommuner by residents per km² (log scale). Switch to people to weight each kommun by its population: most Swedes live in the dense tail. Hover a bar to see those kommuner; click to keep them outlined.")) });
  const dCtl = document.createElement("div");
  dCtl.className = "adv-row";
  dBody.appendChild(dCtl);
  let weighted = false, pinnedBin = null;
  segmented(dCtl, { label: t("Count"), value: "counties", options: [{ value: "counties", label: t("Kommuner") }, { value: "people", label: t("People") }], onChange: (v) => { weighted = v === "people"; drawHist(); } });
  const dLens = document.createElement("button");
  dLens.type = "button";
  dLens.className = "adv-mini";
  dLens.textContent = t("Colour the map by density");
  dLens.addEventListener("click", () => picker.set("density"));
  dCtl.appendChild(dLens);
  const histHost = document.createElement("div");
  dBody.appendChild(histHost);
  const binInfo = document.createElement("div");
  binInfo.className = "adv-brushinfo";
  dBody.appendChild(binInfo);
  let hist = null;
  const natDensity = counties.rows.reduce((a, r) => a + (r.v.population || 0), 0) / counties.rows.reduce((a, r) => a + (r.v.land_km2 || 0), 0);
  const cByKey = counties.byKey;
  function drawHist() {
    histHost.innerHTML = "";
    hist = histogram(histHost, {
      values: counties.rows.map((r) => ({ key: r.key, v: r.v.density, w: r.v.population })), log: true, bins: 28, domain: [0.15, 6000], weighted, height: 130,
      fmt: (v) => fmtShort("float", v), unitLabel: t("kommuner"), weightFmt: (w) => t("{n} residents", { n: count3(w) }),
      label: t("Histogram of kommun population density"),
      colorOf: (_, tt) => colorScale({ type: "seq", domain: [0, 1], ramp: RAMPS.heat })(tt),
      markers: [{ v: natDensity, label: t("Sweden") }],
      onHover: (bin) => link.hover(bin ? rowsHighlight(counties, bin.keys.map((k) => cByKey.get(k)), { dim: true }) : null),
      onClick: (bin) => {
        pinnedBin = pinnedBin === bin.i ? null : bin.i;
        const rows = pinnedBin != null ? bin.keys.map((k) => cByKey.get(k)) : [];
        link.base(rows.length ? rowsHighlight(counties, rows, { dim: true }) : null, { frame: rows.length > 1 });
        binInfo.innerHTML = rows.length ? `${esc(t("{n} kommuner of {a}–{b} residents/km² · {pop} residents", { n: int(rows.length), a: fmtShort("float", bin.x0), b: fmtShort("float", bin.x1), pop: count3(rows.reduce((a, r) => a + (r.v.population || 0), 0)) }))} ${frameBtn()}<button type="button" class="adv-mini" data-clear>${esc(t("Clear"))}</button>` : "";
      },
    });
  }
  binInfo.addEventListener("click", (e) => { if (e.target.closest("[data-clear]")) { pinnedBin = null; link.base(null); binInfo.innerHTML = ""; } });
  drawHist();

  // --- age and foreign-born -------------------------------------------------------------------------------------
  const aBody = section(el, { title: t("Age and immigration"), note: esc(t("Each dot is a kommun: mean age across, share born abroad up, size = population, colour = density. Drag a rectangle to select kommuner; they light up on the map. Hover the map to find a kommun here.")) });
  const aCtl = document.createElement("div");
  aCtl.className = "adv-row";
  aBody.appendChild(aCtl);
  aCtl.innerHTML = `<span class="adv-note">${esc(t("Colour the map by"))}</span><button type="button" class="adv-mini" data-map="age">${esc(t("mean age"))}</button><button type="button" class="adv-mini" data-map="elderly">${esc(t("over 65"))}</button><button type="button" class="adv-mini" data-map="foreign_born">${esc(t("born abroad"))}</button>`;
  aCtl.addEventListener("click", (e) => { const v = e.target.closest("[data-map]")?.dataset.map; if (v) picker.set(v); });
  const dDom = robustDomain(counties.rows.map((r) => r.v.density), 0.02, true) || [1, 2000];
  const dColor = colorScale({ type: "seq", domain: dDom, log: true, ramp: RAMPS.heat });
  const big = topBy(counties.rows, (r) => r.v.population, { n: 6 }).map((x) => x.r.key);
  const scatter = createScatter(aBody, {
    height: 310,
    points: counties.rows.map((r) => ({ key: r.key, x: r.v.age, y: r.v.foreign_born, s: r.v.population, c: r.v.density, label: r.name, sub: r.sub, row: r })),
    x: { label: t("Mean age"), fmt: (v) => String(+v.toFixed(0)) },
    y: { label: t("Born abroad"), fmt: (v) => fmtShort("pct", v) },
    size: { label: t("Population"), fmt: count3, max: 14, min: 1.4 },
    color: (c) => dColor(c), colorLabel: t("Density"), colorFmt: (v) => `${fmtValue("float", v)} /km²`,
    labels: big,
    refX: fin(n.mean_age) ? [{ v: n.mean_age, label: t("Sweden") }] : [],
    refY: fin(n.foreign_born) ? [{ v: n.foreign_born, label: "" }] : [],
    onHover: (p) => link.hover(p ? rowsHighlight(counties, [p.row]) : null),
    onClick: (p) => counties.focus(p.row),
    onBrush: (set) => {
      const sel = set ? counties.rows.filter((r) => set.has(r.key)) : [];
      link.base(sel.length ? rowsHighlight(counties, sel, { dim: true }) : null, { frame: sel.length > 1 });
      selInfo.innerHTML = sel.length ? selSummary(sel) : "";
    },
  });
  aBody.insertAdjacentHTML("beforeend", rampLegend({ ramp: RAMPS.heat, domain: dDom, log: true, fmt: (v) => fmtShort("float", v), label: t("Residents per km²") }));
  const selInfo = document.createElement("div");
  selInfo.className = "adv-brushinfo";
  aBody.appendChild(selInfo);
  function selSummary(sel) {
    const pop = sel.reduce((a, r) => a + (r.v.population || 0), 0);
    const top = [...sel].sort((a, b) => (b.v.population || 0) - (a.v.population || 0)).slice(0, 5);
    return `${esc(t("{n} kommuner · {pop} residents ({share} of Sweden)", { n: int(sel.length), pop: count3(pop), share: pct(pop / n.population) }))}<br><span class="sub">${esc(t("Largest"))}: ${top.map((r) => esc(r.name)).join(" · ")}</span> ${frameBtn()}<button type="button" class="adv-mini" data-clear>${esc(t("Clear"))}</button>`;
  }
  selInfo.addEventListener("click", (e) => { if (e.target.closest("[data-clear]")) { scatter.setSelected(null); link.base(null); selInfo.innerHTML = ""; } });

  // --- oldest and youngest --------------------------------------------------------------------------------------
  const oBody = section(el, { title: t("Oldest and youngest"), note: esc(t("Share of residents aged 65 or older, by kommun.")) });
  const old = topBy(counties.rows, (r) => r.v.elderly, { n: 6 });
  const young = topBy(counties.rows, (r) => r.v.elderly, { n: 6, asc: true });
  const oMax = Math.max(...old.map((x) => x.v));
  const oRows = (list) => list.map((x) => ({ key: x.r.key, label: x.r.name, sub: t("mean age {v}", { v: years(x.r.v.age) }), value: x.v, text: pct(x.v), color: "#c46a4f", row: x.r }));
  const oOpts = { max: oMax, onHover: (r) => link.hover(r ? rowsHighlight(counties, [r.row]) : null), onClick: (r) => counties.focus(r.row) };
  oBody.insertAdjacentHTML("beforeend", `<h4 class="adv-h4">${esc(t("Most residents over 65"))}</h4>`);
  barList(oBody, { ...oOpts, rows: oRows(old) });
  oBody.insertAdjacentHTML("beforeend", `<h4 class="adv-h4">${esc(t("Fewest residents over 65"))}</h4>`);
  barList(oBody, { ...oOpts, rows: oRows(young) });

  el.insertAdjacentHTML("beforeend", sourcesHtml(data, ["scb"], [
    esc(t("Growth compares the population on 31 December {a} with the newest year, on today's kommun borders.", { a: (n.growth_years || [])[0] || "2020" })),
    esc(t("Born abroad counts everyone born outside Sweden, including people with Swedish parents.")),
    esc(t("Län and city mean ages are SCB's own figures; a group of kommuner's mean age is not the plain average of theirs.")),
    ...(data.countiesOffMap ? [esc(t("{n} of the smallest kommuner are smaller than one hex, so selecting them outlines nothing on the map.", { n: int(data.countiesOffMap) }))] : []),
  ]));

  return {
    onMapHover(h) {
      const r = h.cell >= 0 ? counties.rowAtCell(h.cell) : null;
      scatter.setHot(r ? r.key : null);
      hist?.setHot(r ? hist.binOf(r.v.density)?.i ?? null : null);
    },
    onEscape() {
      if (scatter.selected || pinnedBin != null) {
        scatter.setSelected(null); pinnedBin = null; link.base(null); selInfo.innerHTML = ""; binInfo.innerHTML = "";
        return true;
      }
      return false;
    },
  };
}
