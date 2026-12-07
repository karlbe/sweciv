// Number formatting for the advisor kit, built on web/js/format.js and the current language (i18n.js).
// Formats follow lenses.json / counties.json: int | sek | pct (0..1 fraction) | float | years | km2 | text,
// plus a few of our own: money (compact kronor), signed (signed %), lq (×1.23), mw, count, ratio (×4.2).
// Swedish: decimal comma, sv-SE grouping (narrow spaces), "tkr / mnkr / mdkr" for kronor, "tn / mn / md" for counts.
import { compact, int, pct, fixed } from "../../../format.js";
import { isSv, LOCALE } from "../../../i18n.js";
import { fin } from "./util.js";

export { compact, int, pct, fixed };

const NB = " "; // narrow no-break space
const dec = (s) => (isSv ? String(s).replace(".", ",") : String(s));
const PCT = isSv ? NB + "%" : "%";
const MINUS = "−";

/** Kronor, compact: 441 tkr, 6,96 mnkr, 2 128 mdkr (Swedish); 441K kr, 6.96M kr, 2.13T kr (English). */
export function money(v) {
  if (!fin(v)) return "–";
  const a = Math.abs(v);
  if (isSv) {
    if (a >= 1e9) return `${a >= 1e11 ? int(v / 1e9) : dec((v / 1e9).toFixed(a >= 1e10 ? 1 : 2))}${NB}mdkr`;
    if (a >= 1e6) return `${dec((v / 1e6).toFixed(a >= 1e8 ? 0 : a >= 1e7 ? 1 : 2))}${NB}mnkr`;
    if (a >= 1e4) return `${int(v / 1e3)}${NB}tkr`;
    return `${int(v)}${NB}kr`;
  }
  return `${compact(v)} kr`;
}
/** Kronor in full: 441 200 kr. */
export const dollars = (v) => (fin(v) ? `${int(v)}${NB}kr` : "–");
export const sekFull = dollars;

export const signedPct = (g, d = 1) => (fin(g) ? `${g >= 0 ? "+" : MINUS}${dec(Math.abs(g * 100).toFixed(d))}${PCT}` : "–");
/** Percentage points: +1,2 p.e. / +1.2 pts */
export const signedPts = (g, d = 1) => (fin(g) ? `${g >= 0 ? "+" : MINUS}${dec(Math.abs(g * 100).toFixed(d))}${isSv ? NB + "p.e." : " pts"}` : "–");
/** A number with grouping in the current language. */
export const num = (v, d = 0) => (fin(v) ? Number(v).toLocaleString(LOCALE, { minimumFractionDigits: d, maximumFractionDigits: d }) : "–");

const SFX = isSv ? { K: NB + "tn", M: NB + "mn", B: NB + "md", T: NB + "bn" } : { K: "K", M: "M", B: "B", T: "T" };
// Counts to three significant figures (1,12 mn vs 1,11 mn rather than 1,1 mn twice).
export function count3(n) {
  if (!fin(n)) return "–";
  const a = Math.abs(n);
  const sig = (d, unit) => dec(String(+(n / d).toFixed(a / d >= 100 ? 0 : a / d >= 10 ? 1 : 2))) + unit;
  if (a >= 1e12) return sig(1e12, SFX.T);
  if (a >= 1e9) return sig(1e9, SFX.B);
  if (a >= 1e6) return sig(1e6, SFX.M);
  if (a >= 1e4) return sig(1e3, SFX.K);
  return int(n);
}

export const mw = (v) => (fin(v) ? (Math.abs(v) >= 10000 ? `${dec((v / 1000).toFixed(v >= 1e5 ? 0 : 1))}${NB}GW` : `${int(v)}${NB}MW`) : "–");
export const times = (v, d = 1) => (fin(v) ? `×${dec(v.toFixed(d))}` : "–");
export const years = (v) => (fin(v) ? `${dec(v.toFixed(1))}${isSv ? NB + "år" : " yrs"}` : "–");

/** Full-ish text for a value in a given format (tables, tooltips). */
export function fmtValue(format, v, unit) {
  if (format === "text") return v == null || v === "" ? "–" : String(v);
  if (!fin(v)) return "–";
  switch (format) {
    case "int": case "count": return Math.abs(v) >= 1e6 ? count3(v) : int(v);
    case "sek": case "usd": return Math.abs(v) >= 1e6 ? money(v) : dollars(v);
    case "money": return money(v);
    case "pct": return pct(v);
    case "signed": return signedPct(v);
    case "pts": return signedPts(v);
    case "lq": return times(v, 2);
    case "ratio": return times(v, 1);
    case "years": return years(v);
    case "km2": return `${int(v)}${NB}km²`;
    case "mw": return mw(v);
    case "float": return Math.abs(v) >= 100 ? int(v) : Math.abs(v) >= 10 ? fixed(v, 1) : fixed(v, 2);
    default:
      if (unit === "MW") return mw(v);
      return Math.abs(v) >= 1e4 ? count3(v) : Math.abs(v) >= 100 ? int(v) : fixed(v, 2);
  }
}

/** Compact text for a table cell, so numbers fit narrow columns: 441 tkr, 9,4 mn, +2,1 %, 12,3 %, 4 210 km². */
export function fmtCell(format, v, unit) {
  if (format === "text") return v == null || v === "" ? "–" : String(v);
  if (!fin(v)) return "–";
  const a = Math.abs(v);
  switch (format) {
    case "int": case "count": return a >= 1e4 ? count3(v) : int(v);
    case "sek": case "usd": case "money": return money(v);
    case "km2": return a >= 1e5 ? `${count3(v)}${NB}km²` : `${int(v)}${NB}km²`;
    case "float": return a >= 1e4 ? count3(v) : fmtValue(format, v, unit);
    default: return fmtValue(format, v, unit);
  }
}

/** Short text for axis ticks and chips. */
export function fmtShort(format, v) {
  if (!fin(v)) return "–";
  switch (format) {
    case "sek": case "usd": case "money": return money(v);
    case "pct": return `${dec(+(v * 100).toFixed(Math.abs(v) < 0.1 && v !== 0 ? 1 : 0))}${PCT}`;
    case "signed": case "pts": return `${v > 0 ? "+" : v < 0 ? MINUS : ""}${dec(+Math.abs(v * 100).toFixed(1))}${format === "pts" ? (isSv ? NB + "p.e." : " pts") : PCT}`;
    case "lq": case "ratio": return `×${dec(+v.toFixed(1))}`;
    case "mw": return mw(v);
    case "years": return String(+v.toFixed(0));
    default: return Math.abs(v) >= 1000 ? compact(v) : dec(+v.toPrecision(3));
  }
}

/** Parse "1,5 mn", "250k", "12 %", "80 tkr", "-3%" into a number in the field's units (pct → fraction). */
export function parseNum(text, format) {
  if (text == null) return null;
  let s = String(text).trim().toLowerCase().replace(/^−/, "-").replace(/kr$/, "").replace(/[\s  ]/g, "");
  // Swedish: comma is the decimal mark; English: comma groups thousands.
  s = isSv ? s.replace(",", ".") : s.replace(/,/g, "");
  if (!s) return null;
  let isPct = false;
  if (s.endsWith("%")) { isPct = true; s = s.slice(0, -1); }
  const m = /^(-?\d*\.?\d+)(k|t|tn|m|mn|b|md|bn)?$/.exec(s);
  if (!m) return null;
  const mult = (isSv
    ? { "": 1, k: 1e3, t: 1e3, tn: 1e3, m: 1e6, mn: 1e6, b: 1e9, md: 1e9, bn: 1e12 }
    : { "": 1, k: 1e3, t: 1e12, tn: 1e3, m: 1e6, mn: 1e6, b: 1e9, md: 1e9, bn: 1e9 })[m[2] || ""];
  let v = parseFloat(m[1]) * mult;
  if ((format === "pct" || format === "signed") && (isPct || Math.abs(v) > 1)) v /= 100;
  return v;
}
