// Politics advisor: the Riksdag elections of 2022 and 2026 — the national result, what changed, the blocs, the
// largest party by kommun (linked to the largest_party lens), party strength by län and city, strongholds, turnout.
import { esc, fin, colorScale, RAMPS } from "../core/util.js";
import { pct, int, count3, fmtShort, signedPts } from "../core/fmt.js";
import { barList, shareBar, stackedBars, histogram, swatchLegend } from "../core/charts.js";
import { createTable } from "../core/table.js";
import { section, tiles, segmented, selectBox, mapPicker, sourcesHtml, topBy, frameBtn } from "../core/view.js";
import { rowsHighlight, PARTIES, PARTY, OTHER_PARTY, TIDO, partyName, partyColor } from "../core/data.js";
import { countyLens } from "../core/lenses.js";
import { t } from "../../../i18n.js";

const CITY_MIN = 30000;
const PARTY_LENS = { S: "party_s", M: "party_m", SD: "party_sd" };

// A ramp from near-black through the party colour to a pale tint (for parties without a lens of their own).
function partyRamp(hex) {
  const c = parseInt(hex.slice(1), 16), rgb = [c >> 16, (c >> 8) & 255, c & 255];
  const mix = (to, k) => `#${rgb.map((v, i) => Math.round(v + (to[i] - v) * k).toString(16).padStart(2, "0")).join("")}`;
  const dark = [16, 13, 10], light = [252, 248, 236];
  return [mix(dark, 0.85), mix(dark, 0.6), mix(dark, 0.3), hex, mix(light, 0.45), mix(light, 0.85)];
}

export function mount(ctx) {
  const { app, data, el, link, params } = ctx;
  const n = data.nat;
  const { states, metros, counties } = data.levels;
  const E = n.election || {};
  const e26 = E["2026"] || {}, e22 = E["2022"] || {};
  if (!fin(e26.S)) {
    el.innerHTML = `<p class="adv-empty pad">${esc(t("No election results in the data yet."))}</p>`;
    return {};
  }
  const elec = (r, year) => (r.level === "states" ? app.data.states?.[r.ref] : r.level === "metros" ? r.ref : null)?.election?.[year] || null;
  const tido = (e) => (TIDO.every((k) => fin(e?.[k])) ? TIDO.reduce((s, k) => s + e[k], 0) : null);
  const opp = (e) => (["V", "S", "MP", "C"].every((k) => fin(e?.[k])) ? ["V", "S", "MP", "C"].reduce((s, k) => s + e[k], 0) : null);
  const label = (k) => `${partyName(k)} (${k})`;
  const winner26 = PARTIES.reduce((b, p) => ((e26[p.key] ?? -1) > (e26[b.key] ?? -1) ? p : b));

  el.insertAdjacentHTML("beforeend", tiles([
    { label: t("Largest party 2026"), value: `${winner26.key} ${pct(e26[winner26.key])}`, sub: partyName(winner26.key), color: winner26.color },
    { label: t("Turnout 2026"), value: pct(e26.turnout), sub: fin(e22.turnout) ? t("{d} since 2022", { d: signedPts(e26.turnout - e22.turnout) }) : "" },
    { label: t("Tidö parties"), value: pct(tido(e26)), sub: t("2022: {v}", { v: pct(tido(e22)) }) },
  ]));

  // --- the map: the largest party by kommun, a chosen party's share, or turnout ---------------------------------
  let party = params.party && PARTY.has(params.party) ? params.party : "S";
  const partyLens = (k) => PARTY_LENS[k] || countyLens(data, `party_${k}`, {
    name: label(k), group: "politics", format: "pct", ramp: partyRamp(partyColor(k)), emoji: "🗳️", icon: "l-party",
    unit: t("share of votes, 2026"), description: t("Vote share of {party} in the 2026 Riksdag election, per kommun.", { party: label(k) }), source: "scb",
  });
  const mapRow = document.createElement("div");
  mapRow.className = "adv-sec adv-mapsec";
  el.appendChild(mapRow);
  const picker = mapPicker(ctx, mapRow, {
    value: "largest",
    options: [
      { value: "largest", label: t("Largest party"), lens: () => "largest_party" },
      { value: "party", label: t("Chosen party"), lens: () => partyLens(party) },
      { value: "turnout", label: t("Turnout"), lens: () => "turnout" },
      { value: "terrain", label: t("Terrain"), lens: () => null },
    ],
  });
  mapRow.insertAdjacentHTML("beforeend", swatchLegend(PARTIES.map((p) => ({ label: p.key, color: p.color }))));

  // --- national result ------------------------------------------------------------------------------------------
  let year = "2026";
  const rBody = section(el, { title: t("The national result"), kicker: t("Riksdag election"), note: esc(t("Share of the valid votes. Parties need 4% for seats. Hover a party to outline the kommuner where it is strongest; click it to colour the map by its vote share.")) });
  segmented(rBody, { label: t("Election"), value: year, options: [{ value: "2026", label: "2026" }, { value: "2022", label: "2022" }], onChange: (v) => { year = v; drawResult(); } });
  const rHost = document.createElement("div");
  rBody.appendChild(rHost);
  const strongest = (k, nTop = 30) => (counties ? topBy(counties.rows, (r) => r.v[`party_${k}`], { n: nTop }).map((x) => x.r) : []);
  const partyHover = (p) => {
    if (!p || !PARTY.has(p.key)) return link.hover(null);
    const rows = strongest(p.key);
    link.hover(rows.length ? { ...rowsHighlight(counties, rows, { dim: true }), label: t("{party}: its 30 strongest kommuner", { party: p.key }) } : null);
  };
  const pickParty = (k) => {
    if (!PARTY.has(k)) return;
    party = k;
    picker.set("party");
    partySel.set(k);
    drawStrength();
    drawStrongholds();
  };
  let resultBars = null;
  function drawResult() {
    rHost.innerHTML = "";
    const e = E[year] || {};
    const parts = [...PARTIES, OTHER_PARTY].map((p) => ({ key: p.key, label: p.key === "other" ? t(OTHER_PARTY.name) : p.key, value: e[p.key], color: p.color, text: pct(e[p.key]) }));
    shareBar(rHost, { parts, legend: false, onHover: partyHover, onClick: (p) => pickParty(p.key) });
    const rows = [...PARTIES].filter((p) => fin(e[p.key])).sort((a, b) => e[b.key] - e[a.key]).map((p) => ({
      key: p.key, label: label(p.key), value: e[p.key], text: pct(e[p.key]), color: p.color,
      sub: year === "2026" && fin(e22[p.key]) ? signedPts(e26[p.key] - e22[p.key]) : "",
      tone: e[p.key] < 0.04 ? "bad" : null,
    }));
    resultBars = barList(rHost, { rows, max: Math.max(...rows.map((r) => r.value)), selected: party, ariaLabel: t("Vote share by party"), onHover: partyHover, onClick: (r) => pickParty(r.key) });
    rHost.insertAdjacentHTML("beforeend", `<p class="adv-note">${esc(t("Turnout {v} · {votes} valid votes · other parties {o}", { v: pct(e.turnout), votes: count3(e.valid_votes), o: pct(e.other) }))}</p>`);
  }
  drawResult();

  // --- what changed ---------------------------------------------------------------------------------------------
  const cBody = section(el, { title: t("What changed since 2022"), note: esc(t("Change in each party's national vote share, in percentage points. Hover a party to outline the five län where it gained the most.")) });
  const swings = PARTIES.filter((p) => fin(e26[p.key]) && fin(e22[p.key])).map((p) => ({ key: p.key, label: label(p.key), value: e26[p.key] - e22[p.key], text: signedPts(e26[p.key] - e22[p.key]), color: p.color, tone: e26[p.key] >= e22[p.key] ? "good" : "bad" })).sort((a, b) => b.value - a.value);
  barList(cBody, {
    rows: swings, diverging: true, ariaLabel: t("Change in vote share"),
    onHover: (r) => {
      if (!r) return link.hover(null);
      const top = topBy(states.rows, (s) => s.v[`swing_${r.key}`], { n: 5 }).map((x) => x.r);
      link.hover({ ...rowsHighlight(states, top, { dim: true }), label: t("{party}: largest gains", { party: r.key }) });
    },
    onClick: (r) => pickParty(r.key),
  });

  // --- blocs ----------------------------------------------------------------------------------------------------
  const bBody = section(el, { title: t("The blocs"), note: esc(t("Parties from left to right. M, KD, L and SD made up the government side under the Tidö agreement (2022–2026); S, V, MP and C were in opposition.")) });
  stackedBars(bBody, {
    rows: ["2022", "2026"].map((y) => ({ key: y, label: y, parts: Object.fromEntries(PARTIES.map((p) => [p.key, E[y]?.[p.key]])), text: pct(tido(E[y]), 1) })),
    keys: PARTIES.map((p) => ({ key: p.key, label: label(p.key), color: p.color })), max: 1, fmt: (v) => pct(v),
    ariaLabel: t("The blocs"),
    onHover: (x) => partyHover(x?.part ? { key: x.part } : null),
    onClick: (x) => x.part && pickParty(x.part),
  });
  bBody.insertAdjacentHTML("beforeend", `<p class="adv-note">${esc(t("Right: the Tidö parties' share. The opposition (S, V, MP, C) had {a} in 2022 and {b} in 2026.", { a: pct(opp(e22), 1), b: pct(opp(e26), 1) }))}</p>`);

  // --- largest party by area ------------------------------------------------------------------------------------
  const wBody = section(el, { title: t("Who came first where"), note: esc(t("How many areas each party won (the most votes) in 2026, and how many people live in them. Hover a party to outline its areas; the map shows the largest party in every kommun.")) });
  let wLevel = counties ? "counties" : "states";
  segmented(wBody, { label: t("Areas"), value: wLevel, options: [...(counties ? [{ value: "counties", label: t("Kommuner") }] : []), { value: "states", label: t("Län") }, { value: "metros", label: t("Cities") }], onChange: (v) => { wLevel = v; drawWins(); } });
  const wHost = document.createElement("div");
  wBody.appendChild(wHost);
  let winsPinned = null;
  const winRows = (k) => data.levels[wLevel].rows.filter((r) => r.v.largest_party === k);
  function drawWins() {
    wHost.innerHTML = "";
    const lv = data.levels[wLevel];
    const rows = PARTIES.map((p) => {
      const won = winRows(p.key);
      return { key: p.key, label: label(p.key), value: won.length, text: int(won.length), sub: won.length ? t("{n} residents", { n: count3(won.reduce((a, r) => a + (r.v.population || 0), 0)) }) : "", color: p.color };
    }).filter((r) => r.value > 0).sort((a, b) => b.value - a.value);
    barList(wHost, {
      rows, ariaLabel: t("Areas won by party"),
      onHover: (r) => link.hover(r ? { ...rowsHighlight(lv, winRows(r.key), { dim: true }), label: r.label } : null),
      onClick: (r) => {
        winsPinned = winsPinned === r.key ? null : r.key;
        link.base(winsPinned ? rowsHighlight(lv, winRows(winsPinned), { dim: true, label: label(winsPinned) }) : null, { frame: !!winsPinned });
        if (!winsPinned) picker.set("largest");
      },
    });
  }
  drawWins();

  // --- party strength by län and city ---------------------------------------------------------------------------
  const sBody = section(el, { title: t("Party strength"), note: esc(t("Each area's vote by party, sorted by the chosen party's share. Cities of {n}+ residents. Hover a row to outline it; click to open it.", { n: count3(CITY_MIN) })) });
  const sCtl = document.createElement("div");
  sCtl.className = "adv-row";
  sBody.appendChild(sCtl);
  const partySel = selectBox(sCtl, { label: t("Party"), value: party, options: PARTIES.map((p) => ({ value: p.key, label: label(p.key) })), onChange: (v) => pickParty(v) });
  let sLevel = "states", sYear = "2026";
  segmented(sCtl, { label: t("Areas"), value: sLevel, options: [{ value: "states", label: t("Län") }, { value: "metros", label: t("Cities") }], onChange: (v) => { sLevel = v; drawStrength(); } });
  segmented(sCtl, { label: t("Election"), value: sYear, options: [{ value: "2026", label: "2026" }, { value: "2022", label: "2022" }], onChange: (v) => { sYear = v; drawStrength(); } });
  const sHost = document.createElement("div");
  sBody.appendChild(sHost);
  let strength = null;
  function drawStrength() {
    sHost.innerHTML = "";
    const lv = data.levels[sLevel];
    const rows = lv.rows.filter((r) => sLevel === "states" || (r.v.population || 0) >= CITY_MIN)
      .map((r) => ({ r, e: elec(r, sYear) })).filter((x) => fin(x.e?.[party]))
      .sort((a, b) => b.e[party] - a.e[party]);
    strength = stackedBars(sHost, {
      rows: rows.map(({ r, e }) => ({ key: r.key, label: r.name, parts: Object.fromEntries([...PARTIES, OTHER_PARTY].map((p) => [p.key, e[p.key]])), text: `${party} ${pct(e[party])}`, row: r })),
      keys: [...PARTIES, OTHER_PARTY].map((p) => ({ key: p.key, label: p.key === "other" ? t(OTHER_PARTY.name) : label(p.key), color: p.color })),
      normalize: true, fmt: (v) => pct(v), ariaLabel: t("Party strength"),
      onHover: (x) => link.hover(x?.row ? rowsHighlight(lv, [x.row.row]) : null),
      onClick: (x) => x.row && lv.focus(x.row.row),
    });
  }
  drawStrength();

  // --- strongholds ----------------------------------------------------------------------------------------------
  let stTable = null;
  if (counties) {
    const hBody = section(el, { title: t("Strongholds"), note: esc(t("The chosen party's vote share in every kommun, 2026 (choose the party above). Hover a row to find the kommun on the map.")) });
    stTable = createTable(hBody, {
      caption: t("Vote share by kommun"), rank: true, maxHeight: 260, rows: counties.rows, search: t("Search kommuner"),
      columns: [], sort: { key: "share", dir: "desc" },
      onHover: (r) => link.hover(r ? rowsHighlight(counties, [r]) : null),
      onClick: (r) => counties.focus(r),
    });
    ctx.cleanup(() => stTable.destroy());
  }
  function drawStrongholds() {
    if (!stTable) return;
    stTable.setColumns([
      { key: "name", label: t("Kommun"), align: "l", value: (r) => r.name, html: (r) => `${esc(r.name)} <span class="sub">${esc(r.sub)}</span>` },
      { key: "share", label: party, title: label(party), value: (r) => r.v[`party_${party}`], text: (r) => pct(r.v[`party_${party}`]), bar: { max: Math.max(0.01, ...counties.rows.map((r) => r.v[`party_${party}`] || 0)), color: partyColor(party) + "88" } },
      { key: "largest", label: t("Largest"), align: "l", width: "minmax(0,.6fr)", value: (r) => r.v.largest_party, html: (r) => (r.v.largest_party ? `<span class="dot" style="background:${partyColor(r.v.largest_party)}"></span>${esc(r.v.largest_party)}` : "–") },
      { key: "turnout", label: t("Turnout"), value: (r) => r.v.turnout, text: (r) => pct(r.v.turnout) },
    ], { key: "share", dir: "desc" });
  }
  drawStrongholds();

  // --- turnout --------------------------------------------------------------------------------------------------
  const tBody = section(el, { title: t("Who voted"), note: esc(t("Turnout: votes cast ÷ people entitled to vote. Hover a bar to outline those kommuner.")) });
  let tHist = null;
  if (counties) {
    const th = document.createElement("div");
    tBody.appendChild(th);
    tHist = histogram(th, {
      values: counties.rows.map((r) => ({ key: r.key, v: r.v.turnout })), bins: 26, domain: [0.72, 0.92], height: 120,
      fmt: (v) => fmtShort("pct", v), unitLabel: t("kommuner"), label: t("Histogram of turnout by kommun, 2026"),
      colorOf: (_, tt) => colorScale({ type: "seq", domain: [0, 1], ramp: RAMPS.seq })(tt),
      markers: [{ v: e26.turnout, label: t("Sweden {v}", { v: pct(e26.turnout) }) }],
      onHover: (bin) => link.hover(bin ? rowsHighlight(counties, bin.keys.map((k) => counties.byKey.get(k)), { dim: true }) : null),
    });
  }
  tBody.insertAdjacentHTML("beforeend", `<h4 class="adv-h4">${esc(t("Turnout by län"))}</h4>`);
  const tt = createTable(tBody, {
    caption: t("Turnout by län"), rank: true, maxHeight: 260, rows: states.rows,
    columns: [
      { key: "name", label: t("Län"), align: "l", value: (r) => r.name, text: (r) => r.name },
      { key: "t22", label: "2022", value: (r) => r.v.turnout_2022, text: (r) => pct(r.v.turnout_2022) },
      { key: "t26", label: "2026", value: (r) => r.v.turnout, text: (r) => pct(r.v.turnout), bar: { max: 1, color: "rgba(74,134,214,.35)" } },
      { key: "d", label: t("Change"), value: (r) => (fin(r.v.turnout) && fin(r.v.turnout_2022) ? r.v.turnout - r.v.turnout_2022 : null), text: (r) => (fin(r.v.turnout) && fin(r.v.turnout_2022) ? signedPts(r.v.turnout - r.v.turnout_2022) : "–") },
    ],
    sort: { key: "t26", dir: "desc" },
    onHover: (r) => link.hover(r ? rowsHighlight(states, [r]) : null),
    onClick: (r) => states.focus(r),
  });
  ctx.cleanup(() => tt.destroy());
  const tlb = document.createElement("button");
  tlb.type = "button";
  tlb.className = "adv-mini";
  tlb.textContent = t("Colour the map by turnout");
  tlb.addEventListener("click", () => picker.set("turnout"));
  tBody.appendChild(tlb);

  el.insertAdjacentHTML("beforeend", sourcesHtml(data, ["scb"], [
    esc(t("Results are the final counts for the Riksdag (Valmyndigheten, via SCB): shares of the valid votes cast in each area, wherever the voter was registered.")),
    esc(t("Kommun figures are for 2026 only; the 2022 comparison is available for the country, the län and the cities.")),
    ...(metros.rows.some((r) => data.isMetro(r.ref) && r.ref.election?.["2026"] && r.ref.election["2026"].turnout == null)
      ? [esc(t("The metropolitan areas' turnout is a population-weighted mean of their kommuner (≈), as the data carry no electorate for them."))] : []),
    esc(t("Blocs follow the 2022–2026 parliament; parties are counted separately on the ballot.")),
  ]));

  return {
    onMapHover(h) {
      const r = h.cell >= 0 ? data.levels[sLevel].rowAtCell(h.cell) : null;
      strength?.setHot(r ? r.key : null);
      if (counties) {
        const c = h.cell >= 0 ? counties.rowAtCell(h.cell) : null;
        tHist?.setHot(c ? tHist.binOf(c.v.turnout)?.i ?? null : null);
        stTable?.setHot(c ? c.key : null);
      }
      resultBars?.setHot(null);
    },
    onEscape() {
      if (winsPinned) { winsPinned = null; link.base(null); return true; }
      return false;
    },
  };
}
