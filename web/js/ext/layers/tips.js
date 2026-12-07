// Hover tooltips for the map-art layers (HTML strings; every data value is escaped). Each says where the number comes
// from and the caveat that matters for it (freight values are model estimates; bases have no published headcount; the
// trade arc is a drawing aid; curated landmarks are an editorial pick).
import { esc, compact, fixed, int, money, pct } from "../../format.js";
import { t, isSv } from "../../i18n.js";
import { FORT_KINDS, fortKind, WONDER_KINDS } from "../../render/art/sites.js";
import { MODE_STYLE } from "../../render/art/improvements.js";

const muted = (s) => `<span class="muted">${s}</span>`;
const num = (n) => (n == null || !Number.isFinite(n) ? "–" : compact(n));
const sign = (x) => (x > 0 ? "+" : x < 0 ? "−" : "±");
const PCT = isSv ? " %" : "%";

const HUB_NAME = { L: "Large hub", M: "Medium hub", S: "Small hub", N: "Nonhub primary airport" };
const PORT_TYPE = { coastal: "Coastal port", great_lakes: "Lake port", inland: "River port" };

export const tips = {
  port(p, m) {
    const yr = p.year ?? "";
    const lines = [
      `<b>${esc(p.name)}</b> ${muted(`${esc(t(PORT_TYPE[p.type] || "Port"))}, ${esc(p.state || "")}`)}`,
      t("#{rank} by tonnage · <b>{tons}</b> tons ({year})", { rank: esc(p.rank), tons: num(p.tons), year: esc(yr) }),
    ];
    if (p.foreign != null || p.domestic != null) lines.push(t("Foreign {a} · domestic {b}", { a: num(p.foreign), b: num(p.domestic) }));
    if (p.imports != null || p.exports != null) lines.push(t("Imports {a} · exports {b}", { a: num(p.imports), b: num(p.exports) }));
    lines.push(muted(esc(t("Principal ports by tonnage; placed at the port area's centre (long river ports are approximate)."))));
    return lines.join("<br>");
  },
  airport(a) {
    const lines = [`<b>${esc(a.id)} · ${esc(a.name)}</b> ${muted(esc([a.city, a.state].filter(Boolean).join(", ")))}`];
    lines.push(esc(a.hub ? t(HUB_NAME[a.hub] || a.hub) : t("All-cargo airport (not a primary passenger airport)")));
    if (a.enplanements != null) {
      let ch = "";
      if (a.enplanements_prev > 0) {
        const r = a.enplanements / a.enplanements_prev - 1;
        ch = " " + t("({c} on {y})", { c: `${sign(r)}${fixed(Math.abs(r * 100), 1)}${PCT}`, y: a.year - 1 });
      }
      lines.push(t("<b>{n}</b> boardings in {y}", { n: num(a.enplanements), y: esc(a.year) }) + ch);
    }
    if (a.cargo_lbs != null) lines.push(t("All-cargo landed weight {n} lb", { n: num(a.cargo_lbs) }));
    lines.push(muted(esc(t("Passenger boardings and all-cargo data for the year."))));
    return lines.join("<br>");
  },
  fort(f, m) {
    const comp = m.data.military?.components?.find((c) => c.id === f.component);
    const name = comp?.name || FORT_KINDS[fortKind(f.component)]?.name || t("Defence site");
    const tier = { major: t("Major installation"), base: t("Base"), site: t("Site") }[f.tier] || "";
    const status = { act: "", semi: ` · ${t("semi-active")}`, care: ` · ${t("caretaker status")}` }[f.status] ?? "";
    const lines = [
      `<b>${esc(f.name)}</b> ${muted(esc(f.state || ""))}`,
      `${esc(name)}${f.joint ? ` · ${esc(t("joint base"))}` : ""} · ${esc(tier)}${esc(status)}`,
    ];
    if (f.area_km2 != null) lines.push(t("Boundary {n} km²", { n: int(f.area_km2) }));
    lines.push(muted(esc(t("Sized by boundary area: no per-base headcount is published."))));
    return lines.join("<br>");
  },
  range(r, m) {
    const comp = m.data.military?.components?.find((c) => c.id === r.component);
    return [
      `<b>${esc(r.name)}</b> ${muted(esc(r.state || ""))}`,
      `${esc(t("Restricted ground"))} · ${esc(comp?.name || "")} · ${int(r.area_km2)} km²`,
      muted(esc(t("One of the largest military areas, drawn on the hexes it covers."))),
    ].join("<br>");
  },
  wonder(x, m) {
    const k = WONDER_KINDS[x.kind]?.name || t("Wonder");
    const rule = m.data.wonders?.rules?.find((r) => r.id === x.rule);
    const mt = x.metrics || {};
    const lines = [`<b>${esc(x.name)}</b> ${muted(esc([x.state].filter(Boolean).join("")))}`];
    if (x.kind === "university") {
      lines.push(`${esc(k)} · ${esc(t("#{rank} by research spending", { rank: x.rank }))}`);
      if (mt.rd_usd != null) {
        const fed = mt.federal_usd != null ? `, ${t("{p} public funding", { p: pct(mt.federal_usd / mt.rd_usd, 0) })}` : "";
        lines.push(`${esc(t("R&D {v} ({y})", { v: money(mt.rd_usd), y: mt.year }))}${esc(fed)}`);
      }
      if (mt.enrollment != null) lines.push(esc(t("{n} students ({y})", { n: int(mt.enrollment), y: mt.enrollment_year })));
    } else if (x.curated) {
      lines.push(`${esc(k)} · ${esc(t("hand-picked (curated, not ranked by data)"))}`);
      if (mt.visits != null) lines.push(esc(t("{n} visits ({y})", { n: num(mt.visits), y: mt.year })));
      if (mt.designated) lines.push(esc(t("Protected landmark since {y}", { y: mt.designated })));
    } else {
      const among = mt.unit_type ? ` ${t(mt.unit_type === "National Park" ? "among national parks" : "among other protected areas")}` : "";
      lines.push(`${esc(k)} · ${esc(t("#{rank} by visits", { rank: x.rank }))}${esc(among)}`);
      if (mt.visits != null) {
        lines.push(`${t("<b>{n}</b> visits ({y})", { n: num(mt.visits), y: esc(mt.year) })}${mt.visits_of ? ` ${muted(`(${esc(mt.visits_of)})`)}` : ""}`);
      }
      if (mt.area_km2 != null) lines.push(`${int(mt.area_km2)} km²`);
    }
    if (rule?.text) lines.push(muted(esc(rule.text)));
    return lines.join("<br>");
  },
  route(rt, m) {
    const r = rt.route;
    const td = m.data.trade || {};
    const a = rt.a?.short || rt.a?.name || r.a, b = rt.b?.short || rt.b?.name || r.b;
    const modes = Object.entries(r.modes || {}).filter(([, v]) => v >= 0.05).sort((p, q) => q[1] - p[1])
      .map(([k, v]) => `${esc(MODE_STYLE[k]?.label || k)} ${Math.round(v * 100)}${PCT}`).join(" · ");
    const com = td.commodities?.[r.top_commodity];
    const lines = [
      `<b>${esc(a)} ⇄ ${esc(b)}</b> ${muted(esc(t("trade route #{rank}", { rank: r.rank })))}`,
      t("<b>{v}</b> of freight a year, {tons} tons ({y} estimate)", { v: money(r.value_musd * 1e6), tons: num(r.tons_k * 1e3), y: esc(td.year ?? "") }),
    ];
    if (modes) lines.push(modes);
    if (com) lines.push(esc(t("Top commodity: {c}", { c: com })));
    lines.push(muted(esc(t("Both directions summed. Drawn as an arc between each zone's largest city: the data records where freight starts and ends, not its route."))));
    return lines.join("<br>");
  },
};
