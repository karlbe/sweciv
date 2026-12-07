// Language: Swedish (default) or English. The UI is written in English; `t(en)` returns the Swedish text when the
// language is Swedish and a translation is registered, else the English text itself (so a missing entry is never
// blank). Modules register their own Swedish strings with addStrings({en: sv}) so the dictionaries stay next to the
// code that uses them. Data files carry Swedish twins of their labels as `<key>_sv`; read them with loc(obj, key).
//
// Switching language reloads the page (every panel, legend and cached map label is built from these strings once).

const STORE = "sweciv.lang";
const LANGS = ["sv", "en"];

function initialLang() {
  try {
    const m = /(?:^|[#&?])lang=(sv|en)\b/.exec(location.hash + "&" + location.search);
    if (m) {
      localStorage.setItem(STORE, m[1]); // a shared link's language sticks for the session
      return m[1];
    }
    const s = localStorage.getItem(STORE);
    if (LANGS.includes(s)) return s;
  } catch { /* private mode: fall through */ }
  return "sv";
}

export const LANG = initialLang();
export const isSv = LANG === "sv";
/** BCP 47 locale for number and date formatting. */
export const LOCALE = isSv ? "sv-SE" : "en-GB";
document.documentElement.lang = LANG;

const SV = Object.create(null);
const EN = Object.create(null); // English wording that differs from the source text (en.js)

/** Register Swedish translations: {"English text": "Svensk text"}. Later entries win. */
export function addStrings(dict) {
  Object.assign(SV, dict);
}

/** Register English rewordings of source strings: {"source text": "English text"} (used when the language is English). */
export function addEnglish(dict) {
  Object.assign(EN, dict);
}

/** Translate an English UI string; `{name}` placeholders are filled from `vars`. */
export function t(en, vars) {
  let s = isSv ? (SV[en] != null ? SV[en] : en) : EN[en] != null ? EN[en] : en;
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] != null ? String(vars[k]) : m));
  return s;
}

/** obj[key + "_sv"] in Swedish when present, else obj[key] (data-file labels). */
export function loc(obj, key) {
  if (!obj) return undefined;
  if (isSv && obj[key + "_sv"] != null) return obj[key + "_sv"];
  return obj[key];
}

/** In Swedish, copy every `<key>_sv` field over `<key>` throughout a loaded data file (in place), so code that
 *  reads `lens.name` or `nation.industries` shows Swedish without knowing about translations. Returns `data`. */
export function localizeData(data) {
  if (!isSv) return data;
  const walk = (o, depth) => {
    if (!o || typeof o !== "object" || depth > 8) return;
    if (Array.isArray(o)) {
      if (o.length && typeof o[0] !== "object") return; // number/string arrays (cell values): nothing to do
      for (const v of o) walk(v, depth + 1);
      return;
    }
    for (const k of Object.keys(o)) {
      if (k.endsWith("_sv") && o[k] != null) o[k.slice(0, -3)] = o[k];
      else walk(o[k], depth + 1);
    }
  };
  walk(data, 0);
  return data;
}

/** Switch language (persisted) and reload, keeping the current view in the hash. */
export function setLang(lang) {
  if (!LANGS.includes(lang) || lang === LANG) return;
  try { localStorage.setItem(STORE, lang); } catch { /* ignore */ }
  const h = location.hash.replace(/(^#|&)lang=(sv|en)/, "").replace(/^#&/, "#");
  location.hash = h;
  location.reload();
}

/** Translate the static text of index.html: elements with data-i18n (text), data-i18n-title, data-i18n-label
 *  (aria-label) and data-i18n-placeholder hold the English source. */
export function translateDom(root = document) {
  if (!isSv) return;
  for (const el of root.querySelectorAll("[data-i18n]")) el.textContent = t(el.getAttribute("data-i18n"));
  for (const [attr, target] of [["data-i18n-title", "title"], ["data-i18n-label", "aria-label"], ["data-i18n-placeholder", "placeholder"]]) {
    for (const el of root.querySelectorAll(`[${attr}]`)) el.setAttribute(target, t(el.getAttribute(attr)));
  }
}
