import { css } from "../color.js";
import { esc } from "../format.js";
import { isCapital } from "../world.js";
import { yieldGrid, amenities, industries, gdpRow, popLine, growthSpan, showPanel, hidePanel, election, electionTitle } from "./infoPanel.js";
import { t } from "../i18n.js";

/**
 * ctx: {w, nation, onClose, onPedia, onState(stateIndex)}
 */
export function openCityPanel(city, ctx) {
  const { w, nation } = ctx;
  const n = nation.nation;
  const owner = city.cell != null ? w.raw.owner[city.cell] : -1;
  const col = css(w.stateColor[owner] || [190, 190, 190]);

  // The city's states as links to their state panels.
  const states = (city.states || [])
    .map((abbr) => ({ abbr, i: w.raw.states.findIndex((s) => s.abbr === abbr) }))
    .map(({ abbr, i }) => (i >= 0 && ctx.onState
      ? `<button class="chip" data-state="${i}" title="${esc(t("Open {name}", { name: w.raw.states[i].full || w.raw.states[i].name }))}">${esc(w.raw.states[i].name)}</button>`
      : `<span class="chip">${esc(abbr)}</span>`))
    .join("");

  const growth = growthSpan(city, n);

  // The three storstadsområden are groups of kommuner; every other "city" on the map is one kommun.
  const nk = (city.counties || []).length;
  showPanel({
    kind: "city",
    kindName: nk > 1 ? t("Metropolitan area") : t("City"),
    stripe: col,
    title: city.name,
    titleHtml: `${isCapital(city) ? `<span class="cap" title="${esc(t("National capital"))}">★</span> ` : ""}${esc(city.name)}`,
    sub: `${esc(city.full || "")}${nk > 1 ? ` · ${esc(t("{n} kommuner", { n: nk }))}` : ""}${states ? `<div class="chips">${states}</div>` : ""}`,
    headExtra: popLine(city, growth),
    sections: [
      { title: t("Yields"), html: `<div class="yield-grid">${yieldGrid(nation, city.yields)}</div>` },
      { title: t("Living & Housing"), html: amenities(city, n) + gdpRow(city) },
      city.election && { title: esc(electionTitle(city)), html: election(city, n) },
      { title: t("Districts · where people work"), html: industries(city, nation) },
    ],
    foot: `${t("Source")}: ${esc(nation.vintage)}${nation.gdp_vintage ? `; ${t("GDP")}: ${esc(nation.gdp_vintage)}` : ""}.
      ${esc(t("Green ×N = this industry's share of jobs is N× the Swedish share."))}`,
    onClose: ctx.onClose,
    onPedia: ctx.onPedia,
    wire(panel) {
      panel.querySelectorAll("[data-state]").forEach((b) => (b.onclick = () => ctx.onState(+b.dataset.state)));
    },
  });
}

export const closeCityPanel = hidePanel;
