// City View "Districts": the city's real industry specialisation (districts.json, SCB jobs by workplace) as
// strategy-game districts.
//
//   cityDistricts(ddata, mil, id) → [district]   the city's districts, strongest first, each with what the dock and
//                                                the map plaques need ({id, name, short, color, icon, lq, emp, …})
//   badgeOf(ddata, id) → {label, text, color, icon, district} | null | undefined   the city-type badge
//   districtsHtml(m, ddata) → HTML               the section body
//   badgeHtml(m, ddata) → HTML                   the header badge
// (`mil` is accepted for compatibility and ignored: Sweden has no military.json; the Garrison comes from
// districts.json itself.)
import { esc, int } from "../../format.js";
import { t, loc } from "../../i18n.js";
import { compact, fixed, pct, times } from "./fmt.js";
import { icon } from "../../ui/icon.js";
import { hasIcon } from "../../icons.js";

// Icons the district catalog names (d-*) are not drawn yet; until they are, a near icon from the set stands in,
// and canvas plaques without any icon get the emoji.
const FALLBACK = {
  campus: ["y-science", "🎓"], commercial_hub: ["i-finance", "💰"], industrial_zone: ["i-manufacturing", "🏭"],
  harbor: ["i-transportation", "⚓"], theater_square: ["i-arts", "🎭"], entertainment_complex: ["i-accommodation", "🎡"],
  aerodrome: ["i-transportation", "✈️"], government_plaza: ["i-public_admin", "🏛"], encampment: [null, "⛺"],
  aqueduct: ["i-utilities", "💧"], farmland: ["i-agriculture", "🌾"],
};

const catCache = new WeakMap();
function catalog(ddata) {
  let m = catCache.get(ddata);
  if (!m) catCache.set(ddata, (m = new Map((ddata?.catalog || []).map((c) => [c.id, c]))));
  return m;
}

export function iconFor(id, cat) {
  if (cat?.icon && hasIcon(cat.icon)) return cat.icon;
  const f = FALLBACK[id]?.[0];
  return f && hasIcon(f) ? f : null;
}

const subName = (ddata, c, sub) => (sub ? (loc(c, "sub") || c.sub)?.[sub] || loc(ddata.industries?.[sub], "title") || sub : null);
const groupTitle = (ddata, code) => loc(ddata?.industries?.[code], "title") || code;

/** The city's districts (strongest first). */
export function cityDistricts(ddata, mil, id) {
  const cat = catalog(ddata);
  const row = ddata?.cities?.[id] || null;
  return (row?.districts || []).map((d) => {
    const c = cat.get(d.id) || {};
    const spec = d.via === "specialty" && d.sub;
    const sn = subName(ddata, c, d.sub);
    return {
      ...d, name: loc(c, "name") || d.id, color: c.color || "#5a6a7a", icon: iconFor(d.id, c), emoji: FALLBACK[d.id]?.[1] || "◆",
      cat: c, subName: sn,
      // The map plaque: a speciality-qualified district is labelled by that speciality (its own LQ is the reason).
      short: spec ? sn : loc(c, "short") || loc(c, "name") || d.id,
      mapLq: spec ? d.sub_lq : d.via === "capital" ? null : d.lq,
    };
  });
}

/** The city-type badge; undefined while districts.json is loading, null when there is none. */
export function badgeOf(ddata, id) {
  if (!ddata) return ddata; // undefined (loading) or null (missing)
  const row = ddata.cities?.[id];
  if (!row) return null;
  if (!row.badge) return { label: t("Diversified"), text: t("No district passes the rule: no industry group stands out."), color: "#6a7484", icon: null, district: null };
  const c = catalog(ddata).get(row.badge.district) || {};
  return {
    ...row.badge, label: loc(row.badge, "label"), text: loc(row.badge, "text"),
    color: c.color || "#6a7484", icon: iconFor(row.badge.district, c), emoji: FALLBACK[row.badge.district]?.[1],
  };
}

export function badgeHtml(m, ddata) {
  const b = badgeOf(ddata, m.city.id);
  if (!b) return "";
  return `<span class="cv-type${b.district ? "" : " plain"}" style="--tc:${esc(b.color)}" title="${esc(t("City type: {text}", { text: b.text || b.label }))} (SCB ${esc(String(ddata.year || ""))})">
    <span class="cv-type-ic">${icon(b.icon, b.emoji || "◆", { size: 13 })}</span>${esc(b.label)}</span>`;
}

function lqTag(lq, tip) {
  if (lq == null) return "";
  const cls = lq >= 1.25 ? "hi" : lq <= 0.75 ? "lo" : "mid";
  return `<span class="cv-lq ${cls}" title="${esc(tip || t("Location quotient: {x} the national share of jobs", { x: times(lq, 2) }))}">${times(lq)}</span>`;
}

function districtCard(d, ddata) {
  const c = d.cat || {};
  const ssyk = d.basis === "ssyk";
  const facts = [];
  if (d.emp != null) {
    facts.push(`<div><span>${esc(ssyk ? t("Employees") : t("Jobs"))}</span><b>${compact(d.emp)}</b><small>${d.share != null ? esc(t("{p} of the city", { p: pct(d.share, 1) })) : ""}</small></div>`);
  }
  if (d.strength != null && d.via !== "capital") {
    facts.push(`<div title="${esc(t("Jobs above the national norm: jobs − jobs ÷ LQ (how districts are ranked)"))}"><span>${esc(t("Above norm"))}</span><b>${compact(Math.max(0, d.strength))}</b><small>${esc(t("jobs"))}</small></div>`);
  }
  if (d.lq != null) {
    facts.push(`<div><span>${esc(t("vs Sweden"))}</span><b>${times(d.lq, 2)}</b><small>${esc(t("location quotient"))}</small></div>`);
  }
  let spec = "";
  if (d.sub && d.subName) {
    spec = `<p class="cv-dc-sub">${esc(d.via === "specialty" ? t("Qualifies through") : t("Strongest part"))}: <b>${esc(d.subName)}</b> ${lqTag(d.sub_lq)}${
      d.sub_emp != null ? ` <small>${compact(d.sub_emp)} ${esc(t("jobs"))}</small>` : ""}${
      d.via === "specialty" && d.lq != null ? `<br><small>${esc(t("The district's industries as a whole are {x} the national share; this part alone passes the rule.", { x: times(d.lq, 2) }))}</small>` : ""}</p>`;
  }
  const capital = d.via === "capital" ? `<p class="cv-dc-sub">${esc(t("The seat of the Riksdag and the government: the capital always has a Government plaza, whatever its share of jobs."))}</p>` : "";
  const caveat = loc(c, "caveat") ? `<p class="cv-dc-cav">${esc(loc(c, "caveat"))}</p>` : "";
  const desc = loc(c, "description") || "";
  return `<div class="cv-dc" style="--dc:${esc(d.color)}" title="${esc(desc)}">
    <div class="cv-dc-h"><span class="cv-dc-hex">${icon(d.icon, d.emoji, { size: 18 })}</span>
      <div class="cv-dc-t"><b>${esc(d.name)}</b><small>${esc(desc)}</small></div>
      ${d.lq != null ? lqTag(d.lq, t("Location quotient: the city's share of jobs in these industries is {x} the national share.", { x: times(d.lq, 2) })) : ""}</div>
    ${facts.length ? `<div class="cv-dc-f">${facts.join("")}</div>` : ""}
    ${spec}${capital}${caveat}
  </div>`;
}

function topTable(row, ddata) {
  const top = row?.top || [];
  if (!top.length) return "";
  const max = Math.max(...top.map((x) => x.lq || 0), 1);
  return `<h4 class="cv-h4">${esc(t("Most specialised industries"))} <span class="muted">${esc(t("by location quotient"))}</span></h4>
  <div class="cv-top cv-top3" role="table" aria-label="${esc(t("Most specialised industries"))}">
    <div class="cv-top-r cv-top-hd" role="row"><span role="columnheader">${esc(t("Industry"))}</span><span role="columnheader">${esc(t("Jobs"))}</span><span role="columnheader">${esc(t("% of jobs"))}</span><span role="columnheader">${esc(t("×SE"))}</span></div>
    ${top.map((x) => {
      const title = groupTitle(ddata, x.sni);
      return `<div class="cv-top-r" role="row" title="${esc(title)} (SNI ${esc(x.sni)})">
        <span role="cell" class="cv-top-n">${esc(title)}<i style="width:${((Math.log(1 + (x.lq || 0)) / Math.log(1 + max)) * 100).toFixed(1)}%"></i></span>
        <span role="cell">${compact(x.emp)}</span>
        <span role="cell">${x.share != null ? pct(x.share, 1) : "–"}</span>
        <span role="cell"><b>${x.lq != null ? fixed(x.lq, 1) : "–"}</b></span></div>`;
    }).join("")}
  </div>`;
}

/** The Districts section body. ddata: districts.json (undefined while loading, null when missing). */
export function districtsHtml(m, ddata) {
  if (ddata === undefined) return `<p class="muted cv-note">${esc(t("Loading districts…"))}</p>`;
  if (!ddata) return `<p class="muted cv-note">${esc(t("District data is not available."))}</p>`;
  const id = m.city.id;
  const row = ddata.cities?.[id] || null;
  const list = cityDistricts(ddata, null, id);
  const b = badgeOf(ddata, id);
  let lead;
  if (!row) {
    lead = `<p class="cv-lead">${esc(t("SCB publishes no employment by workplace for {name}, so it has no districts.", { name: m.city.name }))}</p>`;
  } else {
    const n = row.counties?.[1] || 1;
    const jobs = n > 1 ? t("{n} jobs in its {k} kommuner, counted where the work is done.", { n: int(row.emp), k: n })
      : t("{n} jobs in the kommun, counted where the work is done.", { n: int(row.emp) });
    lead = `<p class="cv-lead">${b?.district ? `<b class="cv-type-l" style="--tc:${esc(b.color)}">${esc(b.label)}</b> · ${esc(b.text || "")}. ` : ""}${esc(jobs)}</p>`;
  }
  const cards = list.length
    ? `<div class="cv-dcs">${list.map((d) => districtCard(d, ddata)).join("")}</div>`
    : row ? `<p class="muted cv-note">${esc(t("No district passes the rule here: the city's jobs are spread like Sweden's."))}</p>` : "";
  return `${lead}
    ${cards}
    ${topTable(row, ddata)}
    <div class="cv-schematic">
      <p><b>◆ ${esc(t("On the map"))}</b> ${esc(t("each district stands as a plaque on a hex near the city. The positions are schematic: they show what the city specialises in, not where the jobs are."))}</p>
    </div>
    <details class="cv-more cv-rule"><summary>${esc(t("How districts are chosen"))}</summary>
      <p>${esc(loc(ddata.rule, "text") || "")}</p>
      <p>${esc(t("SCB counts employed people 15–74 where they work (the register-based labour market statistics, BAS), by industry groups of SNI 2007. Some groups are only published together (B+C, D+E, M+N, R–U)."))}</p>
    </details>
    <p class="cv-note">${esc(loc(ddata, "vintage") || "SCB")}. ${esc(t("×N = location quotient (the city's share of jobs ÷ Sweden's share)."))}</p>`;
}
