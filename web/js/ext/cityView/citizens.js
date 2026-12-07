// City View "Citizens" rows: the city's people as rows of small figures (citizens.json, SCB registers).
//
//   citizensHtml(m, data) → HTML      the rows (placeholders for the figure canvases)
//   mountCitizens(host, m, data)       paints the figures and wires the hover / focus read-out
//
// Each row: N figures (from the file: workforce 20, the others 10, rounded there with the largest-remainder method),
// a caption ("each figure ≈ 28K employees"), a read-out line that a hovered or focused figure fills ("1 in 4
// employees in Göteborg works in a university-level profession (Sweden: 1 in 4)"), and a thin national bar for
// comparison. A row SCB has no data for is said so, never drawn as zeros.
import { esc, int } from "../../format.js";
import { t, loc } from "../../i18n.js";
import { compact, fixed, pct, times } from "./fmt.js";
import { CATEGORY_COLOR, figureCanvas, loadPainter } from "./figures.js";

// noun: [one, many] for "1 in 7 employees in X …".
const ROWS = [
  { id: "workforce", title: "Workforce", sub: "employees by occupation, where they work", noun: ["employee", "employees"] },
  { id: "age", title: "Generations", sub: "residents by age", noun: ["resident", "residents"] },
  { id: "commute", title: "Commuting", sub: "where employed residents work", noun: ["employed resident", "employed residents"] },
  { id: "education", title: "Education", sub: "residents 25–64, highest level", noun: ["resident 25–64", "residents 25–64"] },
  { id: "nativity", title: "Origins", sub: "where residents were born", noun: ["resident", "residents"] },
];

// [singular verb phrase, plural verb phrase] per category, for "1 in 7 employees in X is …" / "7 in 10 … are …".
// The Swedish dictionary maps both to one phrase (Swedish verbs do not change with number).
const PHRASE = {
  workforce: {
    managers: ["is a manager", "are managers"],
    professionals: ["works in a university-level profession", "work in university-level professions"],
    associates: ["is a technician or associate professional", "are technicians or associate professionals"],
    clerks: ["works in administration or customer service", "work in administration or customer service"],
    service_care: ["works in service, care or sales", "work in service, care or sales"],
    agriculture: ["works in farming, forestry or fishing", "work in farming, forestry or fishing"],
    crafts: ["works in a building or manufacturing craft", "work in building or manufacturing crafts"],
    operators: ["operates machines or drives for a living", "operate machines or drive for a living"],
    elementary: ["works in a job that needs little training", "work in jobs that need little training"],
    military: ["serves in the armed forces", "serve in the armed forces"],
  },
  age: {
    child: ["is a child (0–17)", "are children (0–17)"],
    young: ["is a young adult (18–34)", "are young adults (18–34)"],
    midlife: ["is middle-aged (35–64)", "are middle-aged (35–64)"],
    elder: ["is 65 or older", "are 65 or older"],
  },
  commute: {
    local: ["works in their home kommun", "work in their home kommun"],
    outbound: ["commutes to another kommun", "commute to another kommun"],
  },
  education: {
    forgymnasial: ["has only compulsory school", "have only compulsory school"],
    gymnasial: ["finished upper secondary school", "finished upper secondary school"],
    eftergymnasial_lt3: ["has under 3 years of post-secondary education", "have under 3 years of post-secondary education"],
    eftergymnasial_ge3: ["has 3 or more years of post-secondary education", "have 3 or more years of post-secondary education"],
    forskarutbildning: ["has doctoral studies", "have doctoral studies"],
  },
  nativity: {
    born_in_sweden: ["was born in Sweden", "were born in Sweden"],
    foreign_born: ["was born abroad", "were born abroad"],
  },
};

// Short legend labels (the file's labels are long).
const SHORT = {
  workforce: {
    managers: "Managers", professionals: "Professionals", associates: "Technicians", clerks: "Office", service_care: "Service & care",
    agriculture: "Farm & forest", crafts: "Crafts", operators: "Operators", elementary: "Elementary", military: "Armed forces",
  },
  age: { child: "0–17", young: "18–34", midlife: "35–64", elder: "65+" },
  commute: { local: "Home kommun", outbound: "Other kommun" },
  education: {
    forgymnasial: "Compulsory", gymnasial: "Upper sec.", eftergymnasial_lt3: "Post-sec. <3 yrs",
    eftergymnasial_ge3: "Post-sec. 3+ yrs", forskarutbildning: "Doctoral",
  },
  nativity: { born_in_sweden: "Born in Sweden", foreign_born: "Born abroad" },
};
const short = (row, k) => t(SHORT[row]?.[k] || k);

/** Largest-remainder rounding of counts into n figures (the pipeline's method, for rows without figures). */
export function largestRemainder(counts, keys, n) {
  const tot = keys.reduce((a, k) => a + (counts[k] || 0), 0);
  if (!(tot > 0)) return null;
  const raw = keys.map((k) => ((counts[k] || 0) / tot) * n);
  const out = raw.map(Math.floor);
  let left = n - out.reduce((a, v) => a + v, 0);
  const order = raw.map((v, j) => [v - Math.floor(v), j]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let k = 0; k < left; k++) out[order[k][1]]++;
  return Object.fromEntries(keys.map((k, j) => [k, out[j]]));
}

/** "1 in 7", "3 in 10", "fewer than 1 in 1,000". */
export function oneIn(share) {
  if (share == null || !Number.isFinite(share)) return null;
  if (share <= 0) return { text: t("none"), plural: true };
  if (share < 0.001) return { text: t("fewer than 1 in {n}", { n: int(1000) }), plural: false };
  if (share >= 0.3) {
    const k = Math.round(share * 10);
    return k >= 10 ? { text: t("nearly all"), plural: true } : { text: t("{k} in 10", { k }), plural: k !== 1 };
  }
  const n = Math.round(1 / share);
  return { text: t("1 in {n}", { n: int(n) }), plural: false };
}

function sentence(rowId, key, share, natShare, cityName, noun) {
  const a = oneIn(share);
  if (!a) return "";
  const ph = PHRASE[rowId]?.[key] || ["is in this group", "are in this group"];
  const nat = oneIn(natShare);
  const lead = a.text.charAt(0).toUpperCase() + a.text.slice(1);
  const s = t("{lead} {noun} in {city} {phrase}", { lead, noun: t(noun[1]), city: cityName, phrase: t(a.plural ? ph[1] : ph[0]) });
  return nat ? `${s} ${t("(Sweden: {x})", { x: nat.text })}` : s;
}

function rowModel(rowDef, row, nat, groups, figuresN) {
  const keys = (groups[rowDef.id] || []).map((g) => g.key);
  const n = figuresN[rowDef.id] ?? 10;
  const figs = row.figures || largestRemainder(row.counts || {}, keys, n);
  return { keys, n, figs };
}

// Specialists by row/key from the file (ratios from unrounded shares).
function specMap(city) {
  const m = new Map();
  for (const s of city?.specialists || []) m.set(`${s.row}|${s.key}`, s);
  return m;
}

/** The Citizens rows. data = citizens.json (or null / undefined while loading). */
export function citizensHtml(m, data) {
  const c = m.city;
  if (data === undefined) return `<p class="muted cv-note">${esc(t("Loading the citizen mix…"))}</p>`;
  if (!data || !data.cities) return `<p class="muted cv-note">${esc(t("The citizen mix is not available."))}</p>`;
  const row0 = data.cities[c.id];
  if (!row0) return `<p class="muted cv-note">${esc(t("SCB has no citizen figures for {name}.", { name: c.name }))}</p>`;
  const nat = data.national || {};
  const groups = data.groups || {};
  const specs = specMap(row0);
  const label = Object.fromEntries(Object.entries(groups).map(([r, gs]) => [r, Object.fromEntries(gs.map((g) => [g.key, loc(g, "label") || g.key]))]));

  // Headline: mean age, higher education, born abroad, and the "great person" call-out (the strongest specialist).
  const mean = row0.age?.mean, natMean = nat.age?.mean;
  const he = row0.education?.higher_ed, natHe = nat.education?.higher_ed;
  const fb = row0.nativity?.foreign_born, natFb = nat.nativity?.foreign_born;
  const chip = (v, nv, fmt, lbl, tip) => (v == null ? "" : `<div class="cv-cz-chip" title="${esc(tip)}"><b>${fmt(v)}</b><span>${esc(lbl)}</span>${nv != null ? `<small>${esc(t("Sweden"))} ${fmt(nv)}</small>` : ""}</div>`);
  const top = (row0.specialists || []).find((s) => s.ratio >= (data.rule?.specialist_high ?? 1.5));
  const topRow = ROWS.find((r) => r.id === top?.row);
  const great = top && topRow ? `<div class="cv-great" style="--fc:${esc(CATEGORY_COLOR[top.row]?.[top.key] || "#c9a45c")}">
      <span class="cv-great-fig" data-great="${esc(top.row)}|${esc(top.key)}" aria-hidden="true"></span>
      <div><small>${esc(t("Standout citizens"))}</small><b>${esc(label[top.row]?.[top.key] || top.key)}</b>
      <span>${esc(t("{share} of {noun} here, {nat} in Sweden: {ratio} the national share.", {
        share: pct(top.share, 1), noun: t(topRow.noun[1]), nat: pct(top.national, 1), ratio: times(top.ratio) }))}</span></div></div>` : "";

  const rows = ROWS.map((rd) => {
    const row = row0[rd.id];
    const head = `<div class="cv-cz-h"><b>${esc(t(rd.title))}</b><span>${esc(t(rd.sub))}</span></div>`;
    if (!row) {
      return `<div class="cv-cz-row missing" data-row="${rd.id}">${head}
        <p class="muted cv-note">${esc(t("SCB publishes no figures for this row here."))}</p></div>`;
    }
    const { keys, n, figs } = rowModel(rd, row, nat[rd.id], groups, data.figures || {});
    if (!figs) return `<div class="cv-cz-row missing" data-row="${rd.id}">${head}<p class="muted cv-note">${esc(t("No counts for this row."))}</p></div>`;
    const per = row.total / n;
    const cells = [];
    for (const k of keys) {
      for (let j = 0; j < (figs[k] || 0); j++) {
        const sp = specs.get(`${rd.id}|${k}`);
        const mark = sp ? (sp.ratio >= 1 ? "up" : "down") : "";
        // One tab stop per category (its first figure), not one per figure.
        cells.push(`<span class="cv-fig${mark ? ` ${mark}` : ""}" tabindex="${j ? -1 : 0}" role="img" data-k="${esc(k)}" aria-label="${esc(label[rd.id]?.[k] || k)}"></span>`);
      }
    }
    // Legend: every category, with its share, the national share and a chevron for specialists. Categories that
    // round to no figure are still listed (greyed), so nothing silently disappears.
    const legend = keys.map((k) => {
      const sh = row.shares?.[k], ns = nat[rd.id]?.shares?.[k];
      const sp = specs.get(`${rd.id}|${k}`);
      const chev = sp ? `<em class="${sp.ratio >= 1 ? "up" : "down"}" title="${esc(t("{ratio} the national share", { ratio: times(sp.ratio) }))}">${sp.ratio >= 1 ? "▲" : "▼"}</em>` : "";
      const tip = `${label[rd.id]?.[k] || k}: ${sh != null ? pct(sh, 1) : "–"}${ns != null ? ` (${t("Sweden")} ${pct(ns, 1)})` : ""}${figs[k] ? "" : `. ${t("Rounds to no figure.")}`}`;
      return `<span class="cv-cz-k${figs[k] ? "" : " zero"}" data-k="${esc(k)}" title="${esc(tip)}"><i style="background:${esc(CATEGORY_COLOR[rd.id]?.[k] || "#888")}"></i>${esc(short(rd.id, k))} <small>${sh != null ? pct(sh, 0) : "–"}</small>${chev}</span>`;
    }).join("");
    // National comparison bar (shares), aligned with the figures' order.
    const natBar = nat[rd.id]?.shares ? `<div class="cv-cz-us" title="${esc(t("Sweden's mix, same order"))}"><span>${esc(t("SE"))}</span><div>${keys.map((k) => {
      const s = nat[rd.id].shares[k] || 0;
      return s > 0 ? `<i style="flex:${s};background:${esc(CATEGORY_COLOR[rd.id]?.[k] || "#888")}" title="${esc(`${short(rd.id, k)}: ${pct(s, 1)} ${t("in Sweden")}`)}"></i>` : "";
    }).join("")}</div></div>` : "";
    let cap = t("Each figure ≈ {per} {noun} · {total} in all", { per: compact(per), noun: t(rd.noun[1]), total: compact(row.total) });
    if (rd.id === "age" && mean != null) cap += ` · ${t("mean age {a}", { a: fixed(mean, 1) })}${natMean != null ? ` (${t("Sweden")} ${fixed(natMean, 1)})` : ""}`;
    if (rd.id === "commute" && row.inbound != null) cap += ` · ${t("{n} commute in", { n: compact(row.inbound) })}`;
    const aria = `${t(rd.title)}: ${keys.filter((k) => figs[k]).map((k) => `${figs[k]} ${t("of")} ${n} ${short(rd.id, k)}`).join(", ")}`;
    return `<div class="cv-cz-row" data-row="${rd.id}" style="--n:${n}">${head}
      <div class="cv-figs" role="group" aria-label="${esc(aria)}">${cells.join("")}</div>
      ${natBar}
      <div class="cv-cz-out" aria-live="polite" data-default="${esc(cap)}">${esc(cap)}</div>
      <div class="cv-cz-legend">${legend}</div>
    </div>`;
  }).join("");

  const metroNote = (c.counties || []).length > 1 ? ` ${t("A metro is the sum of its kommuner; for commuting, 'another kommun' can be one inside the metro.")}` : "";
  return `
    <div class="cv-cz-top">
      ${chip(mean, natMean, (v) => fixed(v, 1), t("mean age"), t("Mean age of residents (SCB)"))}
      ${chip(he, natHe, (v) => pct(v, 0), t("higher education"), t("Residents 25–64 with at least 3 years of post-secondary education (SCB, SUN 2020)"))}
      ${chip(fb, natFb, (v) => pct(v, 0), t("born abroad"), t("Residents born outside Sweden (SCB)"))}
    </div>
    ${great}
    <div class="cv-cz">${rows}</div>
    <p class="cv-note">${esc(loc(data, "vintage") || "SCB")}. ${esc(t("Occupations (SSYK 2012) count employees where they work; the other rows count residents. Figures are rounded (largest remainder) so each row adds up; hover or tap a figure for its share. ▲▼ = at least 1.5× or at most 0.67× Sweden's share."))}${esc(metroNote)}</p>`;
}

/** Paint the figure canvases and wire the read-outs. */
export function mountCitizens(host, m, data) {
  if (!host || !data?.cities?.[m.city.id]) return;
  const row0 = data.cities[m.city.id];
  const nat = data.national || {};
  const dpr = Math.min(3, Math.max(1, Math.round((devicePixelRatio || 1) * 2) / 2));
  const paintOne = (el, rid, k) => {
    const src = figureCanvas(rid, k, 36, dpr);
    const cv = document.createElement("canvas");
    cv.width = src.width;
    cv.height = src.height;
    cv.getContext("2d").drawImage(src, 0, 0);
    el.replaceChildren(cv);
  };
  const paintAll = () => {
    host.querySelectorAll(".cv-cz-row[data-row]").forEach((rowEl) => {
      const rid = rowEl.dataset.row;
      rowEl.querySelectorAll(".cv-fig").forEach((el) => paintOne(el, rid, el.dataset.k));
    });
    const g = host.querySelector("[data-great]");
    if (g) {
      const [rid, k] = g.dataset.great.split("|");
      paintOne(g, rid, k);
    }
  };
  paintAll();
  // Once the citizen painter (render/art/people.js) loads, repaint the figures.
  loadPainter().then(() => { if (host.isConnected) paintAll(); });

  host.querySelectorAll(".cv-cz-row[data-row]").forEach((rowEl) => {
    const rid = rowEl.dataset.row;
    const rd = ROWS.find((r) => r.id === rid);
    const row = row0[rid];
    const out = rowEl.querySelector(".cv-cz-out");
    if (!row || !out) return;
    const show = (k) => {
      rowEl.querySelectorAll("[data-k]").forEach((el) => el.classList.toggle("lit", el.dataset.k === k));
      rowEl.classList.toggle("focus", !!k);
      if (!k) {
        out.textContent = out.dataset.default;
        out.classList.remove("on");
        return;
      }
      const sh = row.shares?.[k], ns = nat[rid]?.shares?.[k];
      const bits = [`${sh != null ? pct(sh, 1) : "–"} ${t("here")}`];
      if (ns != null) bits.push(`${pct(ns, 1)} ${t("in Sweden")}`);
      if (row.counts?.[k] != null) bits.push(`≈${compact(row.counts[k])} ${t(rd.noun[1])}`);
      out.innerHTML = `${esc(sentence(rid, k, sh, ns, m.city.name, rd.noun))}<small>${esc(bits.join(" · "))}</small>`;
      out.classList.add("on");
    };
    let pinned = null;
    rowEl.addEventListener("pointerover", (e) => {
      const el = e.target.closest("[data-k]");
      if (el && rowEl.contains(el)) show(el.dataset.k);
    });
    rowEl.addEventListener("pointerleave", () => show(pinned));
    rowEl.addEventListener("focusin", (e) => {
      const el = e.target.closest("[data-k]");
      if (el) show(el.dataset.k);
    });
    rowEl.addEventListener("focusout", () => show(pinned));
    // A tap pins the category (phones have no hover); another tap on it lets go.
    rowEl.addEventListener("click", (e) => {
      const el = e.target.closest("[data-k]");
      if (!el) return;
      pinned = pinned === el.dataset.k ? null : el.dataset.k;
      show(pinned);
    });
  });
}
