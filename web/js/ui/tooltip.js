import { esc, int, popShort, compact, fixed } from "../format.js";
import { formatLensValue } from "./lenses.js";
import { glyph } from "./icon.js";
import { FOREIGN } from "../world.js";
import { t } from "../i18n.js";

const el = () => document.getElementById("tooltip");

const nameOf = (table, id) => table.find((r) => r.id === id)?.name;

/** A named lake (lakes.json): its name, then SMHI's figures for the seven large lakes, else the outline's area. */
function lakeLines(lake) {
  const f = lake.smhi;
  const num = (v) => (Number.isInteger(v) ? int(v) : fixed(v, 1));
  const out = [`<b>${esc(lake.name)}</b> <span class="muted">· ${t("lake")}</span>`];
  if (lake.source === "geonames") return out; // named from GeoNames: no outline, so no area
  if (!f) {
    out.push(`${t("Area")} ≈ ${int(lake.area_km2)} km² <span class="muted">(${t("from the outline")})</span>`);
    return out;
  }
  out.push(`${t("Area")} <b>${int(f.area_km2)} km²</b> · ${t("volume")} <b>${num(f.volume_km3)} km³</b>`);
  out.push(`${t("Deepest")} <b>${int(f.max_depth_m)} m</b> · ${t("mean depth")} <b>${num(f.mean_depth_m)} m</b>`);
  out.push(`${t("Water level")} <b>${fixed(f.level_m, 2)} m</b> ${t("above sea level")} <span class="muted">(${esc(f.height_system)}, ${esc(f.level_period)})</span>`);
  out.push(`${t("Catchment")} ${int(f.catchment_km2)} km²`);
  out.push(`<span class="muted">${t("Source")}: SMHI</span>`);
  return out;
}

export function showCellTooltip(mx, my, w, i, lens, showResources = true) {
  const raw = w.raw;
  const lines = [];
  const city = w.cityByCell.get(i);
  if (city) lines.push(`<b>${esc(city.name)}</b> <span class="muted">· ${popShort(city.population)} ${t("people")}</span>`);

  const wt = w.water[i];
  const lake = wt ? w.lakeByCell?.get(i) : null;
  if (lake) {
    lines.push(...lakeLines(lake));
  } else if (wt) {
    const depth = raw.elev[i] < 0 ? ` <span class="muted">· ${int(-raw.elev[i])} ${t("m deep")}</span>` : "";
    lines.push(`<b>${esc(nameOf(w.tables.water, wt) || t("Water"))}</b>${depth}`);
  } else {
    const cover = w.cover[i] > 0 ? nameOf(w.tables.cover, w.cover[i]) : null;
    const relief = w.relief[i] > 0 ? nameOf(w.tables.relief, w.relief[i]) : null;
    const terrain = [cover, relief].filter(Boolean).join(" · ") || (relief ?? t("Land"));
    lines.push(`<b>${esc(terrain)}</b> <span class="muted">· ${int(raw.elev[i])} m</span>`);
  }
  const o = raw.owner[i];
  if (o >= 0) {
    const county = raw.county[i] >= 0 ? raw.counties[raw.county[i]].name + ", " : "";
    lines.push(`${esc(county)}${esc(raw.states[o].name)}`);
    if (lens) lines.push(`${glyph(lens, 13)} ${esc(lens.name)}: <b>${formatLensValue(lens, lens.values[i])}</b>`);
  } else if (o === FOREIGN) {
    lines.push(`<span class="muted">${t("Beyond the borders (not mapped)")}</span>`);
  }
  const res = showResources && w.resources?.byCell.get(i);
  if (res) {
    for (const it of res.slice(0, 4)) {
      const ty = w.resources.typeById.get(it.type);
      const num = it.value == null ? "" : Math.abs(it.value) < 1e6 ? int(it.value) : compact(it.value);
      const val = num ? ` · ${num}${ty.unit ? " " + esc(ty.unit) : ""}` : "";
      const kind = it.name && it.name !== ty.name ? ` <span class="muted">· ${esc(ty.name)}${val}</span>` : `<span class="muted">${val}</span>`;
      lines.push(`<span style="color:${esc(ty.color || "#efe4c6")}">${glyph(ty, 13)}</span> ${esc(it.name || ty.name)}${kind}`);
    }
    if (res.length > 4) lines.push(`<span class="muted">${t("+{n} more", { n: res.length - 4 })}</span>`);
  }
  if (city) lines.push(`<span class="muted">${t("Click to open the city")}</span>`);
  else if (o >= 0) lines.push(`<span class="muted">${esc(t("Click to open {name}", { name: raw.states[o].name }))}</span>`);
  show(mx, my, lines.join("<br>"));
}

/**
 * A tooltip with ready-made content: a string is HTML (escape any data yourself with format.js esc), {text} is
 * plain text. Used for registered static layers' tooltip(item).
 */
export function showHtmlTooltip(mx, my, content) {
  if (content == null || content === "") return hideTooltip();
  const html = typeof content === "string" ? content : esc(content.text ?? "");
  show(mx, my, html);
}

export function showCityTooltip(mx, my, city) {
  show(mx, my, `<b>${esc(city.full)}</b><br><span class="muted">${t("Click to open the city")}</span>`);
}

function show(mx, my, html) {
  const tip = el();
  tip.innerHTML = html;
  tip.hidden = false;
  const r = tip.getBoundingClientRect();
  tip.style.left = Math.max(4, Math.min(window.innerWidth - r.width - 8, mx + 16)) + "px";
  tip.style.top = Math.max(4, Math.min(window.innerHeight - r.height - 8, my + 16)) + "px";
}

export function hideTooltip() {
  el().hidden = true;
}
