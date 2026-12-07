// Energy & Resources advisor: the mapped power sites (nuclear, hydro, wind) and mines.
import { esc, fin } from "../core/util.js";
import { mw, int } from "../core/fmt.js";
import { barList, shareBar, stackedBars, sizeLegend } from "../core/charts.js";
import { createTable } from "../core/table.js";
import { section, tiles, chips, sourcesHtml } from "../core/view.js";
import { frameBox, focusPoint } from "../core/frame.js";
import { glyph } from "../../../ui/icon.js";
import { t, loc } from "../../../i18n.js";

const GROUPS = [
  { id: "thermal", label: t("Nuclear"), types: ["nuclear"] },
  { id: "water", label: t("Hydro"), types: ["hydro", "pumped_storage"] },
  { id: "renew", label: t("Wind & solar"), types: ["wind", "solar", "battery"] },
  { id: "mines", label: t("Mines"), types: ["iron", "copper", "gold", "lead_zinc", "silver", "uranium", "rare_earths"] },
];

export function mount(ctx) {
  const { app, data, el, link } = ctx;
  const res = app.data.resources;
  if (!res) {
    el.innerHTML = `<p class="adv-empty pad">${esc(t("resources.json is not built, so there is nothing to show here."))}</p>`;
    return {};
  }
  const types = res.types;
  const typeById = new Map(types.map((ty) => [ty.id, ty]));
  const tName = (id) => { const ty = typeById.get(id); return ty ? loc(ty, "name") === ty.name ? t(ty.name) : loc(ty, "name") : id; };
  const tDesc = (ty) => (loc(ty, "description") === ty.description ? t(ty.description) : loc(ty, "description"));
  const items = res.items.map((it, i) => ({ ...it, idx: i, key: String(i) }));
  const nat = res.summary?.national || {};
  const isMW = (ty) => typeById.get(ty)?.unit === "MW";
  const mwTypes = types.filter((ty) => ty.unit === "MW");
  const states = app.data.states || [];
  const stateIdx = new Map(states.map((s, i) => [s.abbr, i]));
  const lan = (abbr) => data.lanName(abbr);
  // Draw groups in GROUPS order, plus any type the groups do not list.
  const listed = new Set(GROUPS.flatMap((g) => g.types));
  const groups = GROUPS.map((g) => ({ ...g, types: g.types.filter((ty) => typeById.has(ty)) })).filter((g) => g.types.length);
  const extra = types.filter((ty) => !listed.has(ty.id)).map((ty) => ty.id);
  if (extra.length) groups.push({ id: "other", label: t("Other"), types: extra });

  const st = { on: new Set(types.map((ty) => ty.id)), min: 0, state: null };
  ctx.setShowResources(true);

  // --- headline -------------------------------------------------------------------------------------------------
  const totalMW = mwTypes.reduce((a, ty) => a + (nat[ty.id]?.value || 0), 0);
  const sites = mwTypes.reduce((a, ty) => a + (nat[ty.id]?.count || 0), 0);
  const mines = groups.find((g) => g.id === "mines")?.types.reduce((a, ty) => a + (nat[ty]?.count || 0), 0) || 0;
  const top = el.appendChild(document.createElement("div"));
  top.innerHTML = tiles([
    { label: t("Mapped power"), value: mw(totalMW), sub: t("{n} sites", { n: int(sites) }) },
    { label: t("Nuclear"), value: mw(nat.nuclear?.value), sub: t("{n} plants", { n: int(nat.nuclear?.count || 0) }), color: typeById.get("nuclear")?.color },
    { label: t("Mines"), value: int(mines), sub: t("active, curated") },
  ]) + `<p class="adv-callout">${esc(t("Totals of the mapped sites only: each type has a size threshold (see its description), so these are not a län's or the country's full capacity."))}</p>`;

  // --- national mix ---------------------------------------------------------------------------------------------
  const mixBody = section(el, { title: t("The power on the map"), kicker: t("Mapped sites above thresholds"), note: t("Capacity of the power sites on the map, by type. Small plants and most wind farms are not mapped, so this is <b>not</b> the country's total generating capacity: it shows where the large sites are and what they run on.") });
  const mixParts = mwTypes.map((ty) => ({ key: ty.id, label: tName(ty.id), value: nat[ty.id]?.value || 0, color: ty.color, text: mw(nat[ty.id]?.value), icon: glyph(ty, 14) })).sort((a, b) => b.value - a.value);
  const mixHover = (p) => {
    if (!p) { link.hover(null); bubbles.setSelected(null); return; }
    const set = new Set(visible().filter((it) => it.type === p.key).map((it) => it.idx));
    link.hover({ resources: set, dimOthers: true, label: p.label });
    bubbles.setSelected(new Set(visible().filter((it) => it.type === p.key).map((it) => it.key)));
  };
  const solo = (typeId) => {
    const only = st.on.size === 1 && st.on.has(typeId);
    st.on = only ? new Set(types.map((ty) => ty.id)) : new Set([typeId]);
    typeChips.set(st.on);
    apply();
  };
  shareBar(mixBody, { parts: mixParts, legend: false, onHover: mixHover, onClick: (p) => solo(p.key) });
  const mixBars = barList(mixBody, {
    rows: mixParts.map((p) => ({ ...p, sub: t("{n} sites", { n: int(nat[p.key]?.count || 0) }) })),
    onHover: mixHover, onClick: (p) => solo(p.key), ariaLabel: t("Mapped capacity by type"),
  });

  // --- filters --------------------------------------------------------------------------------------------------
  const fBody = section(el, { title: t("Filter the map"), note: esc(t("Toggle types (Alt-click to show only one). The map draws each power site as a circle sized by its capacity.")) });
  const typeChips = chips(fBody, {
    label: t("Resource types"),
    items: groups.flatMap((g) => g.types.map((id) => {
      const ty = typeById.get(id);
      return { key: id, label: tName(id), color: ty.color, icon: glyph(ty, 13), count: nat[id]?.count ?? null };
    })),
    onChange: (on) => { st.on = on; apply(); },
  });
  const quick = document.createElement("div");
  quick.className = "adv-row";
  quick.innerHTML = groups.map((g) => `<button type="button" class="adv-mini" data-g="${g.id}">${esc(g.label)}</button>`).join("") +
    `<button type="button" class="adv-mini" data-g="all">${esc(t("All"))}</button><button type="button" class="adv-mini" data-g="none">${esc(t("None"))}</button>`;
  fBody.appendChild(quick);
  quick.addEventListener("click", (e) => {
    const g = e.target.closest("[data-g]")?.dataset.g;
    if (!g) return;
    st.on = g === "all" ? new Set(types.map((ty) => ty.id)) : g === "none" ? new Set() : new Set(groups.find((x) => x.id === g).types);
    typeChips.set(st.on);
    apply();
  });
  const slider = document.createElement("div");
  slider.className = "adv-slider";
  slider.innerHTML = `<label><span>${esc(t("Minimum size"))}</span><input type="range" min="0" max="3000" step="100" value="0" aria-label="${esc(t("Minimum power-site capacity in MW"))}"><b>${esc(t("Any size"))}</b></label>
    <p class="adv-note adv-min-note" hidden>${esc(t("Mines are hidden while a minimum is set: they are not measured in MW."))}</p>`;
  fBody.appendChild(slider);
  const range = slider.querySelector("input");
  range.addEventListener("input", () => {
    st.min = +range.value;
    slider.querySelector("b").textContent = st.min ? `≥ ${mw(st.min)}` : t("Any size");
    slider.querySelector(".adv-min-note").hidden = !st.min;
    apply();
  });
  const stateChip = document.createElement("div");
  stateChip.className = "adv-row adv-filterbar";
  fBody.appendChild(stateChip);
  stateChip.addEventListener("click", (e) => { if (e.target.closest("[data-clear-state]")) setState(null); });
  const legendBox = document.createElement("div");
  fBody.appendChild(legendBox);

  // --- sites ----------------------------------------------------------------------------------------------------
  const tBody = section(el, { title: t("Sites"), note: esc(t("Every mapped site that passes the filters. Hover to find it on the map; click to fly there.")) });
  const sizeSort = (r) => (isMW(r.type) && fin(r.value) ? r.value : null);
  const table = createTable(tBody, {
    caption: t("Mapped resource sites"),
    search: t("Search sites, län, operators"),
    searchText: (r) => `${r.name} ${lan(r.state)} ${r.detail || ""} ${tName(r.type)}`,
    rank: true,
    columns: [
      { key: "name", label: t("Site"), align: "l", width: "minmax(0,1.5fr)", value: (r) => r.name, html: (r) => `<span class="ic">${glyph(typeById.get(r.type), 13)}</span>${esc(r.name)}`, tip: (r) => [r.name, r.detail].filter(Boolean).join(" · ") },
      { key: "type", label: t("Type"), align: "l", width: "minmax(0,1fr)", value: (r) => tName(r.type), text: (r) => tName(r.type) },
      { key: "state", label: t("Län"), align: "l", width: "minmax(0,.9fr)", value: (r) => lan(r.state), text: (r) => lan(r.state) || "–", hideBelow: 380 },
      { key: "value", label: t("Size"), width: "minmax(0,.8fr)", value: sizeSort, text: (r) => (isMW(r.type) && fin(r.value) ? mw(r.value) : "–"), title: t("Sort by capacity (MW; mines sort last)") },
    ],
    rows: [],
    sort: { key: "value", dir: "desc" },
    maxHeight: 300,
    onHover: (r) => {
      link.hover(r ? { resources: new Set([r.idx]), dimOthers: true, label: r.name } : null);
      bubbles.setHot(r ? r.key : null);
    },
    onClick: (r) => flyTo(r),
  });
  function flyTo(r) {
    focusPoint(app, r.x, r.y, Math.min(app.cam.maxScale, Math.max(app.cam.scale, (app.cam.fitScale || 1) * 3.2)));
  }

  // --- per län --------------------------------------------------------------------------------------------------
  const sBody = section(el, { title: t("Power by län"), note: esc(t("Mapped capacity per län, by type. Click a län to filter everything to it; click it again to clear.")) });
  const stateRows = states
    .map((s, i) => ({ key: s.abbr, label: s.name, idx: i, parts: s.energy?.by_type || {}, total: s.energy?.total || 0, text: mw(s.energy?.total) }))
    .filter((r) => r.total > 0)
    .sort((a, b) => b.total - a.total);
  const stacks = stackedBars(sBody, {
    rows: stateRows, keys: mwTypes.map((ty) => ({ key: ty.id, label: tName(ty.id), color: ty.color })), fmt: (v) => mw(v),
    ariaLabel: t("Mapped power capacity by län"),
    onHover: (x) => {
      if (!x) return link.hover(null);
      const sIdx = x.row.idx;
      const set = x.part ? new Set(items.filter((it) => it.state === x.row.key && it.type === x.part).map((it) => it.idx)) : undefined;
      link.hover({ states: new Set([sIdx]), resources: set, dimOthers: true, label: x.part ? `${x.row.label}: ${tName(x.part)}` : x.row.label });
    },
    onClick: (x) => setState(st.state === x.row.key ? null : x.row.key, true),
  });
  const noPower = states.filter((s) => !(s.energy?.total > 0)).map((s) => s.name);
  if (noPower.length) sBody.insertAdjacentHTML("beforeend", `<p class="adv-note">${esc(t("No mapped power site"))}: ${esc(noPower.join(", "))}.</p>`);

  // --- explainer ------------------------------------------------------------------------------------------------
  const eBody = section(el, { title: t("What the symbols mean"), note: esc(t("Each resource type, the threshold a site must pass to be mapped, and where the data comes from.")) });
  eBody.innerHTML = groups.map((g) => `<h4 class="adv-h4">${esc(g.label)}</h4>${g.types.map((id) => {
    const ty = typeById.get(id);
    const s = nat[id] || {};
    const src = data.source(ty.source);
    const total = fin(s.value) && ty.unit === "MW" ? mw(s.value) : "";
    const unit = ty.unit === "MW" ? t("measured in MW") : t("sites, not sized");
    return `<div class="adv-explain" style="--cc:${esc(ty.color)}"><span class="ic">${glyph(ty, 22)}</span><div>
      <b>${esc(tName(id))}</b> <span class="sub">${esc(t("{n} mapped", { n: int(s.count || 0) }))}${total ? ` · ${esc(total)}` : ""} · ${esc(unit)}</span>
      <p>${esc(tDesc(ty))}</p><span class="src">${esc(t("Source"))}: ${esc(src ? `${loc(src, "title")} (${src.vintage || src.publisher})` : ty.source === "curated" ? t("curated by this project") : ty.source)}</span></div></div>`;
  }).join("")}`).join("");

  el.insertAdjacentHTML("beforeend", sourcesHtml(data, ["gppd", ...new Set(types.map((ty) => ty.source))], [
    t("Only sites above each type's threshold are mapped (hydro stations of 150 MW or more, wind farms of 100 MW or more in a 2021 database), so totals are <b>not</b> län or national capacity. Sweden's wind fleet has grown far beyond the farms shown."),
    esc(t("Capacity is net capacity (MW), not how much electricity a site produces: a wind farm generates far less in a year than a nuclear plant of the same size.")),
    esc(t("Nuclear plants and mines are curated by hand from the operators' own figures; mines are marked as sites, without a size.")),
  ]));

  // --- map ------------------------------------------------------------------------------------------------------
  const bubbles = ctx.bubbles("sites", {
    rMax: 24,
    tip: (b) => {
      const it = b.it;
      return `<b>${esc(it.name)}</b><br>${esc(tName(it.type))} · <b>${esc(mw(it.value))}</b>${it.state ? ` · ${esc(lan(it.state))}` : ""}${it.detail ? `<br><span class="sub">${esc(it.detail)}</span>` : ""}`;
    },
    onHover: (b) => table.setHot(b ? b.key : null),
    onClick: (b) => { table.setHot(b.key); flyTo(b.it); },
  });

  function visible() {
    return items.filter((it) => st.on.has(it.type) && (!st.min || (isMW(it.type) && fin(it.value) && it.value >= st.min)) && (!st.state || it.state === st.state));
  }

  function setState(abbr, fly = false) {
    st.state = abbr;
    stacks.setSelected(abbr);
    apply();
    if (abbr && fly) {
      const b = app.highlightBounds({ states: new Set([stateIdx.get(abbr)]) });
      if (b) frameBox(app, b, { pad: 30, maxScale: 2.6 });
    }
  }

  function apply() {
    const typesOn = st.min ? new Set([...st.on].filter(isMW)) : st.on;
    const all = typesOn.size === types.length && !st.min;
    ctx.setResourceFilter(all ? null : { types: new Set(typesOn), minValue: st.min || undefined });
    const vis = visible();
    table.setRows(vis);
    const mwVis = vis.filter((it) => isMW(it.type) && fin(it.value));
    const vMax = Math.max(1, ...items.filter((it) => isMW(it.type) && fin(it.value)).map((it) => it.value));
    bubbles.set(mwVis.map((it) => ({ key: it.key, x: it.x, y: it.y, value: it.value, color: typeById.get(it.type).color, it })), { vMax });
    const sIdx = st.state ? stateIdx.get(st.state) : null;
    link.base({ dimOthers: true, states: sIdx != null ? new Set([sIdx]) : undefined });
    stateChip.innerHTML = st.state
      ? `<span class="adv-fchip">${esc(t("Län"))}: <b>${esc(states[sIdx]?.name || st.state)}</b> · ${esc(t("{n} sites", { n: int(vis.length) }))}<button type="button" data-clear-state aria-label="${esc(t("Clear the län filter"))}">✕</button></span>`
      : "";
    const r = (v) => 24 * Math.sqrt(v / vMax);
    legendBox.innerHTML = sizeLegend([250, 1000, 3000].filter((v) => v <= vMax * 1.2), r, (v) => mw(v), t("Circle area = capacity"));
    mixBars.setSelected(st.on.size === 1 ? [...st.on][0] : null);
  }
  apply();

  return {
    onMapHover(h) {
      if (h.resource) {
        const it = items[res.items.indexOf(h.resource)];
        if (it) table.setHot(it.key);
      }
    },
    onEscape() {
      if (st.state) { setState(null); return true; }
      return false;
    },
    destroy() {},
  };
}
