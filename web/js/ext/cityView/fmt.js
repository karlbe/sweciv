// Number formatting for the City View: format.js's helpers (language-aware: decimal comma and tn/mn/md in Swedish)
// with a roll-over fix, so a value that rounds up to the next unit reads "1.0M" / "1,0 mn" rather than "1000K".
import { compact as baseCompact, popShort as basePopShort, fixed, pct } from "../../format.js";
import { isSv } from "../../i18n.js";

/** Rounds n up to the next unit when its compact form would print 1000 of the current one. */
function rollover(n, fmt) {
  if (n == null || Number.isNaN(n)) return fmt(n);
  const a = Math.abs(n);
  for (const u of [1e3, 1e6, 1e9]) {
    if (a >= 999.5 * u && a < 1000 * u) return fmt(Math.sign(n) * 1000 * u);
  }
  return fmt(n);
}

export const compact = (n) => rollover(n, baseCompact);
export const money = (n) => (n == null ? "–" : compact(n) + " kr");
export const yieldValue = (y, v) => (y.unit === "sek" ? money(v) : compact(v));
export const popShort = (n) => rollover(n, basePopShort);
export { fixed, pct };

const NB = " ";
/** A signed percentage: "+4.2%" / "−1,3 %" (null → "–"). */
export const signedPct = (g, d = 1) => (g == null ? "–" : `${g >= 0 ? "+" : "−"}${pct(Math.abs(g), d)}`);
/** Percentage points: "+1.2 pp" / "+1,2 p.e." */
export const pp = (x, d = 1) => (x == null ? "–" : `${x >= 0 ? "+" : "−"}${fixed(Math.abs(x * 100), d)}${NB}${isSv ? "p.e." : "pp"}`);
/** A multiple: "×1.3" / "×1,3". */
export const times = (x, d = 1) => (x == null ? "" : `×${fixed(x, d)}`);
