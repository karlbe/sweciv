import { isSv, LOCALE } from "./i18n.js";

// Swedish: decimal comma, and the short scale words tn (tusen), mn (miljoner), md (miljarder), bn (biljoner).
const NB = " "; // narrow no-break space between number and suffix
const SUFFIX = isSv ? { K: NB + "tn", M: NB + "mn", B: NB + "md", T: NB + "bn" } : { K: "K", M: "M", B: "B", T: "T" };
const dec = (s) => (isSv ? s.replace(".", ",") : s);

export function compact(n) {
  if (n == null || Number.isNaN(n)) return "–";
  const a = Math.abs(n);
  if (a >= 1e12) return dec((n / 1e12).toFixed(a >= 1e13 ? 1 : 2)) + SUFFIX.T;
  if (a >= 1e9) return dec((n / 1e9).toFixed(a >= 1e11 ? 0 : 1)) + SUFFIX.B;
  if (a >= 1e6) return dec((n / 1e6).toFixed(a >= 1e8 ? 0 : 1)) + SUFFIX.M;
  if (a >= 1e3) return dec((n / 1e3).toFixed(a >= 1e5 ? 0 : 1).replace(/\.0$/, "")) + SUFFIX.K;
  return String(Math.round(n));
}

/** A number with a fixed number of decimals in the current language (decimal comma in Swedish). */
export const fixed = (n, d = 1) => (n == null || Number.isNaN(n) ? "–" : dec(Number(n).toFixed(d)));

export const money = (n) => (n == null ? "–" : compact(n) + " kr");
export const dollars = (n) => (n == null ? "–" : Math.round(n).toLocaleString(LOCALE) + " kr");
export const int = (n) => (n == null ? "–" : Math.round(n).toLocaleString(LOCALE));
export const pct = (x, d = 1) => (x == null ? "–" : dec((x * 100).toFixed(d)) + (isSv ? NB + "%" : "%"));

export function yieldValue(y, v) {
  return y.unit === "sek" ? money(v) : compact(v);
}

export function popShort(n) {
  if (n >= 1e7) return Math.round(n / 1e6) + SUFFIX.M;
  if (n >= 1e6) return dec((n / 1e6).toFixed(1)) + SUFFIX.M;
  return Math.round(n / 1e3) + SUFFIX.K;
}

export const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
