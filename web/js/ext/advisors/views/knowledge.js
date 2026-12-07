// Knowledge advisor: higher education, the Science yield and (when wonders.json lists them) the universities.
import { esc, fin, ratio, colorScale, robustDomain, RAMPS } from "../core/util.js";
import { money, pct, int, count3, fmtShort, times } from "../core/fmt.js";
import { barList, histogram, rampLegend } from "../core/charts.js";
import { createTable } from "../core/table.js";
import { createScatter } from "../core/scatter.js";
import { section, tiles, segmented, mapPicker, frameBtn, sourcesHtml, topBy } from "../core/view.js";
import { rowsHighlight } from "../core/data.js";
import { scienceLens } from "../core/lenses.js";
import { focusPoint } from "../core/frame.js";
import { t, loc } from "../../../i18n.js";

const CITY_MIN = 30000;

export async function mount(ctx) {
  const { app, data, el, link } = ctx;
  const n = data.nat;
  const nation = app.data.nation;
  const { states, metros, counties } = data.levels;
  const sci = nation.yields?.find((y) => y.key === "science");
  const natSci = n.yields?.science;
  const natShare = ratio(natSci, n.employed);
  // Universities, if the optional wonders.json has any (tolerant of its absence or a different shape).
  const won = app.data.wonders || (await app.loadData?.("wonders").catch(() => null)) || null;
  const unis = (Array.isArray(won?.wonders) ? won.wonders : []).filter((w) => w && (w.kind === "university" || /universit/.test(w.rule || "")) && fin(w.x) && fin(w.y));

  el.insertAdjacentHTML("beforeend", tiles([
    { label: t("Higher education"), value: pct(n.higher_education), sub: t("of residents 25–64, 3+ years") },
    { label: t("Science workers"), value: count3(natSci), sub: t("{share} of the employed", { share: pct(natShare) }), color: sci?.color },
    ...(unis.length ? [{ label: t("Universities"), value: int(unis.length), sub: t("on the map") }] : []),
  ]));

  // --- the map: higher education by default, or the Science yield's share by city --------------------------------
  const mapRow = document.createElement("div");
  mapRow.className = "adv-sec adv-mapsec";
  el.appendChild(mapRow);
  const picker = mapPicker(ctx, mapRow, {
    value: "higher_ed",
    options: [
      { value: "higher_ed", label: t("Higher education"), lens: () => "higher_ed" },
      { value: "science", label: t("Science jobs"), lens: () => scienceLens(data) },
      { value: "terrain", label: t("Terrain"), lens: () => null },
    ],
  });

  // --- higher education by area ---------------------------------------------------------------------------------
  const hBody = section(el, { title: t("Where the graduates live"), note: esc(t("Residents 25–64 with at least three years of post-secondary education.")) });
  const hHost = document.createElement("div");
  let hLevel = "states";
  segmented(hBody, { label: t("Areas"), value: hLevel, options: [{ value: "states", label: t("Län") }, { value: "metros", label: t("Cities") }, ...(counties ? [{ value: "counties", label: t("Kommuner") }] : [])], onChange: (v) => { hLevel = v; drawH(); } });
  hBody.appendChild(hHost);
  function drawH() {
    hHost.innerHTML = "";
    const l = data.levels[hLevel];
    const key = hLevel === "counties" ? "higher_ed" : "higher_education";
    const min = hLevel === "metros" ? CITY_MIN : 0;
    const list = hLevel === "states" ? topBy(l.rows, (r) => r.v[key], { n: 21 }) : [...topBy(l.rows, (r) => r.v[key], { n: 8, min }), ...topBy(l.rows, (r) => r.v[key], { n: 5, min, asc: true }).reverse()];
    const max = Math.max(...list.map((x) => x.v));
    barList(hHost, {
      rows: list.map((x) => ({ key: x.r.key, label: x.r.name, sub: hLevel === "states" ? "" : x.r.sub, value: x.v, text: pct(x.v), tone: x.v > n.higher_education * 1.03 ? "good" : x.v < n.higher_education * 0.97 ? "bad" : null, row: x.r })),
      max, compact: hLevel === "states", ariaLabel: t("Higher education"),
      onHover: (r) => link.hover(r ? rowsHighlight(l, [r.row]) : null),
      onClick: (r) => l.focus(r.row),
    });
    if (hLevel !== "states") hHost.insertAdjacentHTML("beforeend", `<p class="adv-note">${esc(t("The eight highest, then the five lowest."))}${hLevel === "metros" ? " " + esc(t("Cities of {n}+ residents.", { n: count3(min) })) : ""}</p>`);
  }
  drawH();

  // --- science yield --------------------------------------------------------------------------------------------
  const sBody = section(el, { title: t("The Science yield"), note: esc(`${t("Workers in information & communication and in professional, scientific, administrative & support services, counted where they live.")} ${t("Cities of {n}+ residents for the share ranking.", { n: count3(CITY_MIN) })}`) });
  const sHost = document.createElement("div");
  let mode = "share";
  segmented(sBody, { label: t("Rank by"), value: mode, options: [{ value: "share", label: t("Share of jobs") }, { value: "abs", label: t("Most workers") }], onChange: (v) => { mode = v; drawSci(); } });
  const sMap = document.createElement("button");
  sMap.type = "button";
  sMap.className = "adv-mini";
  sMap.textContent = t("Colour the map by science jobs");
  sMap.addEventListener("click", () => picker.set("science"));
  sBody.querySelector(".adv-seg")?.after(sMap);
  sBody.appendChild(sHost);
  const share = (r) => ratio(r.v.y_science, r.v.employed);
  function drawSci() {
    sHost.innerHTML = "";
    const list = mode === "abs" ? topBy(metros.rows, (r) => r.v.y_science, { n: 12 }) : topBy(metros.rows, share, { n: 12, min: CITY_MIN });
    barList(sHost, {
      rank: true, ariaLabel: t("Science leaders"),
      rows: list.map((x) => ({ key: x.r.key, label: x.r.name, sub: mode === "abs" ? pct(share(x.r)) : t("{x} Sweden", { x: times(share(x.r) / natShare, 2) }), value: x.v, text: mode === "abs" ? count3(x.v) : pct(x.v), color: sci?.color, row: x.r })),
      onHover: (r) => link.hover(r ? rowsHighlight(metros, [r.row]) : null),
      onClick: (r) => metros.focus(r.row),
    });
  }
  drawSci();

  // --- universities (optional) ----------------------------------------------------------------------------------
  if (unis.length) {
    const uBody = section(el, { title: t("Universities"), note: esc(t("Hover a university to find it on the map; click to fly there.")) });
    const bubbles = ctx.bubbles("unis", { rMax: 14, minR: 5, alpha: 0.75, tip: (b) => `<b>${esc(b.w.name)}</b>` });
    const val = (w) => w.metrics?.students ?? w.metrics?.enrollment ?? null;
    const items = unis.map((w, i) => ({ key: w.id || String(i), x: w.x, y: w.y, value: val(w) || 1, color: "#4a86d6", w }));
    bubbles.set(items);
    barList(uBody, {
      rank: true, ariaLabel: t("Universities"),
      rows: [...items].sort((a, b) => (val(b.w) ?? 0) - (val(a.w) ?? 0) || (a.w.rank ?? 0) - (b.w.rank ?? 0)).map((it) => ({ key: it.key, label: loc(it.w, "short") || loc(it.w, "name"), sub: data.lanName(it.w.state), value: val(it.w) ?? 1, text: fin(val(it.w)) ? t("{n} students", { n: count3(val(it.w)) }) : "", color: "#4a86d6", it })),
      onHover: (r) => { bubbles.setHot(r ? r.key : null); link.hover(r ? { cells: new Set(r.it.w.cell != null ? [r.it.w.cell] : []), label: r.label } : null); },
      onClick: (r) => focusPoint(app, r.it.x, r.it.y, Math.min(app.cam.maxScale, Math.max(app.cam.scale, (app.cam.fitScale || 1) * 3))),
    });
  }

  if (!counties) {
    el.insertAdjacentHTML("beforeend", sourcesHtml(data, ["scb"], []));
    return {};
  }

  // --- education vs income --------------------------------------------------------------------------------------
  const dBody = section(el, { title: t("Education and income"), note: esc(t("Share of residents 25–64 with higher education against median income; colour = density. Drag to select; hover the map to find a place.")) });
  const dCtl = document.createElement("div");
  dCtl.className = "adv-row";
  dBody.appendChild(dCtl);
  let level = "counties";
  segmented(dCtl, { label: t("Places"), value: level, options: [{ value: "counties", label: t("Kommuner") }, { value: "metros", label: t("Cities") }], onChange: (v) => { level = v; drawDeg(); } });
  const lv = () => data.levels[level];
  const inc = (r) => (level === "counties" ? r.v.income : r.v.median_income);
  const edu = (r) => (level === "counties" ? r.v.higher_ed : r.v.higher_education);
  const dDom = robustDomain(counties.rows.map((r) => r.v.density), 0.02, true) || [1, 2000];
  const dColor = colorScale({ type: "seq", domain: dDom, log: true, ramp: RAMPS.seq });
  const scatter = createScatter(dBody, {
    height: 300, points: [],
    x: { label: t("Higher education"), fmt: (v) => fmtShort("pct", v) },
    y: { label: t("Median income"), fmt: money },
    size: { label: t("Population"), fmt: count3, max: 14, min: 1.4 },
    color: (c) => dColor(c), colorLabel: t("Density"), colorFmt: (v) => `${fmtShort("float", v)} /km²`,
    onHover: (p) => link.hover(p ? rowsHighlight(lv(), [p.row]) : null),
    onClick: (p) => lv().focus(p.row),
    onBrush: (set) => {
      const sel = set ? lv().rows.filter((r) => set.has(r.key)) : [];
      link.base(sel.length ? rowsHighlight(lv(), sel, { dim: true }) : null, { frame: sel.length > 1 });
      selInfo.innerHTML = sel.length ? `${esc(t("{n} selected · {pop} residents", { n: int(sel.length), pop: count3(sel.reduce((a, r) => a + (r.v.population || 0), 0)) }))} ${frameBtn()}<button type="button" class="adv-mini" data-clear>${esc(t("Clear"))}</button>` : "";
    },
  });
  dBody.insertAdjacentHTML("beforeend", rampLegend({ ramp: RAMPS.seq, domain: dDom, log: true, fmt: (v) => fmtShort("float", v), label: t("Residents per km²") }));
  const selInfo = document.createElement("div");
  selInfo.className = "adv-brushinfo";
  dBody.appendChild(selInfo);
  const clearSel = () => { scatter.setSelected(null); link.base(null); selInfo.innerHTML = ""; };
  selInfo.addEventListener("click", (e) => { if (e.target.closest("[data-clear]")) clearSel(); });
  function drawDeg() {
    clearSel();
    const rows = lv().rows;
    scatter.update({
      points: rows.map((r) => ({ key: r.key, x: edu(r), y: inc(r), s: r.v.population, c: r.v.density, label: r.name, sub: r.sub, row: r })),
      labels: topBy(rows, (r) => r.v.population, { n: 6 }).map((x) => x.r.key),
    });
  }
  drawDeg();

  // --- distribution ---------------------------------------------------------------------------------------------
  const bBody = section(el, { title: t("Every kommun"), note: esc(t("Kommuner by their share of residents with higher education. Hover a bar to outline those kommuner.")) });
  const bHost = document.createElement("div");
  bBody.appendChild(bHost);
  const eHist = histogram(bHost, {
    values: counties.rows.map((r) => ({ key: r.key, v: r.v.higher_ed })), bins: 28, domain: [0.1, 0.65], height: 120,
    fmt: (v) => fmtShort("pct", v), unitLabel: t("kommuner"), label: t("Histogram of higher education by kommun"),
    colorOf: (_, tt) => colorScale({ type: "seq", domain: [0, 1], ramp: RAMPS.seq })(tt),
    markers: fin(n.higher_education) ? [{ v: n.higher_education, label: t("Sweden {v}", { v: pct(n.higher_education) }) }] : [],
    onHover: (bin) => link.hover(bin ? rowsHighlight(counties, bin.keys.map((k) => counties.byKey.get(k)), { dim: true }) : null),
  });
  const et = createTable(bBody, {
    caption: t("Higher education by kommun"), rank: true, maxHeight: 240, search: t("Search kommuner"),
    rows: counties.rows.filter((r) => fin(r.v.higher_ed)),
    columns: [
      { key: "name", label: t("Kommun"), align: "l", value: (r) => r.name, html: (r) => `${esc(r.name)} <span class="sub">${esc(r.sub)}</span>` },
      { key: "population", label: t("Residents"), value: (r) => r.v.population, text: (r) => count3(r.v.population) },
      { key: "higher_ed", label: t("Higher ed."), value: (r) => r.v.higher_ed, text: (r) => pct(r.v.higher_ed), bar: { max: 0.7, color: "rgba(74,134,214,.4)" } },
      { key: "income", label: t("Income"), value: (r) => r.v.income, text: (r) => money(r.v.income) },
    ],
    sort: { key: "higher_ed", dir: "desc" },
    onHover: (r) => link.hover(r ? rowsHighlight(counties, [r]) : null),
    onClick: (r) => counties.focus(r),
  });
  ctx.cleanup(() => et.destroy());

  el.insertAdjacentHTML("beforeend", sourcesHtml(data, ["scb", ...(won?.sources || [])], [
    esc(t("Science workers are counted where they live and cover whole industries (SCB publishes professional, scientific and administrative services together), so a consultancy's receptionist counts and a hospital's researcher does not.")),
    esc(t("Higher education means at least three years of post-secondary study; shorter programmes are not counted.")),
    ...(unis.length ? [] : [esc(t("University data are not built yet, so universities are not shown."))]),
    ...(data.countiesOffMap ? [esc(t("{n} of the smallest kommuner are smaller than one hex, so selecting them outlines nothing on the map.", { n: int(data.countiesOffMap) }))] : []),
  ]));

  return {
    onMapHover(h) {
      const r = h.cell >= 0 ? lv().rowAtCell(h.cell) : null;
      scatter.setHot(r ? r.key : null);
      const c = h.cell >= 0 ? counties.rowAtCell(h.cell) : null;
      eHist.setHot(c ? eHist.binOf(c.v.higher_ed)?.i ?? null : null);
    },
    onEscape() {
      if (scatter.selected) { clearSel(); return true; }
      return false;
    },
  };
}
