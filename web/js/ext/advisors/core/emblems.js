// Original advisor emblems: a gilded medallion with a simple glyph, drawn as inline SVG (no external art).
import { esc } from "./util.js";

const GLYPHS = {
  // lightning bolt over a small derrick-like base
  energy: `<path d="M35.5 12 20 35h10.5L27 52l17-25H33z" fill="#fff4d2" stroke="#2a1d08" stroke-width="1.6" stroke-linejoin="round"/>`,
  // a classical bank: pediment, four columns, plinth
  economy: `<path d="M32 13 13 23v3h38v-3z" fill="#fff4d2" stroke="#2a1d08" stroke-width="1.4" stroke-linejoin="round"/>
    <path d="M17 29h5v15h-5zM25.5 29h5v15h-5zM33.5 29h5v15h-5zM42 29h5v15h-5z" fill="#fff4d2" stroke="#2a1d08" stroke-width="1.2"/>
    <path d="M14 46h36v5H14z" fill="#fff4d2" stroke="#2a1d08" stroke-width="1.4"/>`,
  // two figures, one in front
  people: `<circle cx="24" cy="23" r="6.5" fill="#e9dcb7" stroke="#2a1d08" stroke-width="1.3"/>
    <path d="M12 47c0-8 5-13 12-13s12 5 12 13z" fill="#e9dcb7" stroke="#2a1d08" stroke-width="1.3"/>
    <circle cx="38" cy="26" r="7.5" fill="#fff4d2" stroke="#2a1d08" stroke-width="1.4"/>
    <path d="M24 52c0-9 6-15 14-15s14 6 14 15z" fill="#fff4d2" stroke="#2a1d08" stroke-width="1.4"/>`,
  // a house holding a coin
  prosperity: `<path d="M32 13 12 31h6v19h28V31h6z" fill="#fff4d2" stroke="#2a1d08" stroke-width="1.5" stroke-linejoin="round"/>
    <circle cx="32" cy="38" r="7.5" fill="#e0b54c" stroke="#2a1d08" stroke-width="1.4"/>
    <path d="M32 33.5v9M29.6 35.6h3.6a1.6 1.6 0 0 1 0 3.2h-2.4a1.6 1.6 0 0 0 0 3.2h3.6" fill="none" stroke="#2a1d08" stroke-width="1.2" stroke-linecap="round"/>`,
  // open book with a star above
  knowledge: `<path d="M32 26c-5-4-12-5-19-4v24c7-1 14 0 19 4 5-4 12-5 19-4V22c-7-1-14 0-19 4z" fill="#fff4d2" stroke="#2a1d08" stroke-width="1.5" stroke-linejoin="round"/>
    <path d="M32 26v24" stroke="#2a1d08" stroke-width="1.3"/>
    <path d="M17 29c4-.4 8 .2 11 2M17 34c4-.4 8 .2 11 2M47 29c-4-.4-8 .2-11 2M47 34c-4-.4-8 .2-11 2" stroke="#8a6a2c" stroke-width="1" fill="none"/>
    <path d="m32 9 1.9 4 4.3.4-3.3 2.8 1 4.2-3.9-2.3-3.9 2.3 1-4.2-3.3-2.8 4.3-.4z" fill="#ffe08a" stroke="#2a1d08" stroke-width=".9"/>`,
  // mountains, sun and furrowed fields
  land: `<circle cx="43" cy="20" r="5" fill="#ffe08a" stroke="#2a1d08" stroke-width="1.2"/>
    <path d="M10 40 24 20l8 11 5-6 15 15z" fill="#fff4d2" stroke="#2a1d08" stroke-width="1.5" stroke-linejoin="round"/>
    <path d="m24 20-3.5 5 2.3-.6 1.4 1.8 1.6-2.2z" fill="#dfe8ef"/>
    <path d="M10 42h42c-2 6-8 10-21 10S12 48 10 42z" fill="#b9c96a" stroke="#2a1d08" stroke-width="1.4"/>
    <path d="M16 45c5 1.5 25 1.5 32 0M19 48.5c5 1 21 1 26 0" stroke="#5b6b22" stroke-width="1" fill="none"/>`,
  // compass rose
  explorer: `<circle cx="32" cy="32" r="16" fill="none" stroke="#fff4d2" stroke-width="1.6" stroke-dasharray="2 3"/>
    <path d="M32 11 36 28 53 32 36 36 32 53 28 36 11 32 28 28z" fill="#fff4d2" stroke="#2a1d08" stroke-width="1.4" stroke-linejoin="round"/>
    <path d="M32 11 36 28 32 32zM53 32 36 36 32 32zM32 53 28 36 32 32zM11 32 28 28 32 32z" fill="#c9a45c"/>
    <circle cx="32" cy="32" r="2.6" fill="#2a1d08"/>`,
  // a ballot box with a folded ballot going in, and a small crown (the Riksdag)
  politics: `<path d="M15 30h34v20H15z" fill="#fff4d2" stroke="#2a1d08" stroke-width="1.6" stroke-linejoin="round"/>
    <path d="M15 30l4-6h26l4 6" fill="#d9c79a" stroke="#2a1d08" stroke-width="1.4" stroke-linejoin="round"/>
    <path d="M25 27.5h14" stroke="#2a1d08" stroke-width="2.4" stroke-linecap="round"/>
    <path d="M27 13h11l-1.5 15h-8z" fill="#ffffff" stroke="#2a1d08" stroke-width="1.3" stroke-linejoin="round"/>
    <path d="M29.5 18h6M29.5 21.5h5" stroke="#8a6a2c" stroke-width="1.1" stroke-linecap="round"/>
    <path d="M24 44.5h16" stroke="#b4872f" stroke-width="2" stroke-linecap="round"/>
    <path d="m26 36 2 3 2-3 2 3 2-3 2 3 2-3v4H26z" fill="#e0b54c" stroke="#2a1d08" stroke-width=".9" stroke-linejoin="round"/>`,
};

/** The medallion SVG for an advisor ({id, color}). */
export function emblem(adv, size = 48, title = "") {
  const g = GLYPHS[adv.id] || GLYPHS.explorer;
  const gid = `advg-${adv.id}-${size}`;
  const a11y = title ? `role="img" aria-label="${esc(title)}"` : `aria-hidden="true" focusable="false"`;
  return `<svg class="adv-emblem" ${a11y} width="${size}" height="${size}" viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <radialGradient id="${gid}-d" cx="40%" cy="35%" r="70%"><stop offset="0" stop-color="${esc(adv.color)}" stop-opacity="1"/><stop offset="1" stop-color="${esc(adv.dark || "#12202c")}"/></radialGradient>
      <linearGradient id="${gid}-r" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f6dc8a"/><stop offset=".5" stop-color="#b4872f"/><stop offset="1" stop-color="#6e5020"/></linearGradient>
    </defs>
    <circle cx="32" cy="32" r="31" fill="#120d06"/>
    <circle cx="32" cy="32" r="29.5" fill="url(#${gid}-r)"/>
    <circle cx="32" cy="32" r="25.5" fill="url(#${gid}-d)" stroke="#2a1d08" stroke-width="1.2"/>
    <path d="M14 22a22 22 0 0 1 36 0" fill="none" stroke="rgba(255,240,200,.18)" stroke-width="3" stroke-linecap="round"/>
    ${g}
  </svg>`;
}
