// The Almanac: what every number means and exactly where it comes from.
// Prose pages are written in both languages (sv/en below); short labels go through t().
import { resolveTables } from "../terrain.js";
import { esc, int } from "../format.js";
import { parseHex, luminance } from "../color.js";
import { icon, glyph } from "./icon.js";
import { t, isSv, LOCALE } from "../i18n.js";

const COVER_ICON = { forest_deciduous: "l-forest", forest_evergreen: "l-forest", forest_mixed: "l-forest", cropland: "l-farmland", pasture: "l-farmland", urban: "l-developed" };
// Glyph colour that reads on a resource medallion (dark on light faces such as nuclear yellow or silver).
const inkOn = (hex) => {
  try { return /^#[0-9a-f]{6}$/i.test(hex || "") && luminance(parseHex(hex)) > 0.4 ? "#1c1710" : "#f8f0d8"; } catch { return "#f8f0d8"; }
};
const CATEGORY = { energy: "Energy", mineral: "Minerals", agri: "Agriculture" };
const tr = (sv, en) => (isSv ? sv : en);
const num = (x) => (typeof x === "number" ? x.toLocaleString(LOCALE) : esc(x));

export function initPedia(data) {
  const modal = document.getElementById("pedia");
  const card = modal.querySelector(".modal-card");
  const nav = document.getElementById("pedia-nav");
  const body = document.getElementById("pedia-body");
  const srcName = (id) => data.sources?.find((s) => s.id === id)?.title || id || "";
  let restoreFocus = null;

  const h2 = (ic, fb, text) => `<h2>${icon(ic, fb, { size: 24 })}<span>${esc(text)}</span></h2>`;
  const g = data.world.grid;
  const nLan = data.world.states?.length || 21;

  const pages = {
    "About this map": () => `
      ${h2("pedia", "📖", t("About this map"))}
      ${tr(`<p>Det här är det riktiga Sverige, ritat som ett strategispel. Inget är påhittat: varje ruta, kommun och siffra
      kommer från öppna data, listade under <i>Källor</i>.</p>
      <h4>Hur kartan är byggd</h4>
      <p>Sverige projiceras (Albers ytriktig) och delas i ${g.cols}×${g.rows} hexagoner, var och en ${num(g.radius * 2)} km
      från hörn till hörn. Varje hexagon hör till den kommun och det län som täcker mest av den. Land och vatten samt marktäcke
      kommer från Nationella marktäckedata (NMD), höjder och terräng från ETOPO1.</p>
      <p>Kartans <b>orter med banderoll är kommuner</b>, inte städer: varje kommun visas vid sin centralort, med
      centralortens namn, men siffrorna gäller hela kommunen, landsbygden inräknad. De tre storstadsområdena slås ihop:
      Storstockholm (hela Stockholms län), Storgöteborg och Stormalmö. Orter med bara ett namn är andra tätorter
      i kommunen, utan egen statistik.</p>
      <h4>Styrning</h4>
      <p>Dra eller piltangenter / WASD för att panorera · scrolla, +/– eller dubbelklicka för att zooma · klicka på en kommun
      eller ett län för att öppna det · / eller Ctrl K för att söka · L byter lins · R visar eller döljer resurser ·
      ? visar alla kortkommandon · Esc stänger.</p>
      <p>Adressfältet innehåller alltid en länk till det du tittar på (lins, val och vy); använd <i>Dela</i> för att kopiera
      den eller ladda ner en bild.</p>
      <h4>Om projektet</h4>
      <p>Bygger på <a href="https://karpathy.ai/usaciv" target="_blank" rel="noopener">usaciv</a> av Andrej Karpathy, samma karta över USA (MIT-licens). Omarbetad för Sverige av Karl Bernstål med Claude.</p>
      <p>Källkod: <a href="https://github.com/karlbe/sweciv" target="_blank" rel="noopener">github.com/karlbe/sweciv</a></p>`,
      `<p>This is the real Sweden, drawn like a strategy game. Nothing is invented: every tile, kommun and number comes
      from public data, listed under <i>Sources</i>.</p>
      <h4>How it's built</h4>
      <p>Sweden is projected (Albers equal-area) and cut into ${g.cols}×${g.rows} hexes, each ${num(g.radius * 2)} km corner to
      corner. Each hex belongs to the kommun (municipality) and län (county) that covers most of it. Land, water and land
      cover come from the National Land Cover Database (NMD), elevation and relief from ETOPO1.</p>
      <p>The places with banners are <b>kommuner</b> (municipalities), not cities: each is shown at its main town and
      under its name, but its numbers cover the whole kommun, countryside included. The three metropolitan areas are
      merged: Greater Stockholm (all of Stockholm län), Greater Gothenburg and Greater Malmö. Places with only a name are
      other towns of the kommun, with no numbers of their own.</p>
      <h4>Controls</h4>
      <p>Drag or arrow keys / WASD to pan · scroll, +/– or double-click to zoom · click a kommun or a län to open it ·
      / or Ctrl K to search · L to cycle lenses · R to show or hide resources · ? for all shortcuts · Esc to close.</p>
      <p>The address bar always holds a link to what you're looking at (lens, selection and view); use <i>Share</i> to copy it
      or to download a picture.</p>
      <h4>About the project</h4>
      <p>Based on <a href="https://karpathy.ai/usaciv" target="_blank" rel="noopener">usaciv</a> by Andrej Karpathy, the same map of the United States (MIT licence). Adapted for Sweden by Karl Bernstål with Claude.</p>
      <p>Source code: <a href="https://github.com/karlbe/sweciv" target="_blank" rel="noopener">github.com/karlbe/sweciv</a></p>`)}`,
    Yields: () => `
      ${h2("y-production", "⚙️", t("Yields"))}
      ${tr(`<p>Civilization-spelens avkastning översatt till verkliga mått. Jobbaserade värden räknar <i>boende</i> som arbetar
      i en bransch (där de bor, inte där de jobbar). <b>Guld är BRP</b>: produktion per år, räknad där arbetet utförs.</p>`,
      `<p>Civilization's yields mapped onto real measures. Job-based yields count <i>residents</i> employed in an industry
      (where workers live, not where they work). <b>Gold is GDP</b>: output per year, counted where the work is done.</p>`)}
      <table>${data.nation.yields.map((y) => `<tr><td class="ic" style="color:${esc(y.color)}">${glyph(y, 26)}</td><td><b style="color:${esc(y.color)}">${esc(y.label)}${y.key === "gold" ? ` (${t("GDP")})` : ""}</b><br>${esc(y.description)}</td></tr>`).join("")}</table>
      <h4>${t("Living & Housing")}</h4>
      ${tr(`<p>Arbetslöshet = öppet arbetslösa och sökande i program med aktivitetsstöd, 20–64 år, som andel av
      arbetskraften (SCB). Medianinkomst = sammanräknad förvärvsinkomst för personer 20 år och äldre. Disponibel inkomst
      gäller per konsumtionsenhet. Huspris = genomsnittligt köpeskilling för småhus. Äger sitt boende = andel som bor i
      äganderätt eller bostadsrätt.</p>`,
      `<p>Unemployment = openly unemployed plus job seekers in programmes, aged 20–64, as a share of the labour force (SCB).
      Median income = total earned income of people aged 20 and over. Disposable income is per consumption unit.
      House price = average purchase price of one- and two-dwelling houses. Own their home = share living in owner-occupied
      houses or tenant-owned flats (bostadsrätt).</p>`)}
      <h4>${t("Riksdag election {y}", { y: "" }).trim()}</h4>
      ${tr(`<p>Partiernas andel av de giltiga rösterna i riksdagsvalet, med förändringen sedan förra valet (Valmyndigheten via SCB).</p>`,
      `<p>Each party's share of valid votes in the Riksdag election, with the change since the previous election (Election Authority via SCB).</p>`)}`,
    States: () => `
      ${h2("terrain", "🗺️", t("Län"))}
      ${tr(`<p>Klicka på en landruta utan kommunbanderoll för att öppna dess län. Ett läns siffror är länets egna summor och medianer från
      samma tabeller som kommunerna (${esc(data.nation.vintage)}${data.nation.gdp_vintage ? `; BRP från ${esc(data.nation.gdp_vintage)}` : ""}),
      inte summan av kommunerna på kartan, så allt räknas med.</p>
      <p><b>Rangordningen</b> ("#3 av ${nLan}") jämför Sveriges ${nLan} län; 1 är störst.</p>`,
      `<p>Click any land hex without a kommun banner to open its län. A län's numbers are the län totals and medians from the same
      tables as the kommuner (${esc(data.nation.vintage)}${data.nation.gdp_vintage ? `; GDP from ${esc(data.nation.gdp_vintage)}` : ""}),
      not the sum of the kommuner on the map, so everything counts.</p>
      <p><b>Ranks</b> ("#3 of ${nLan}") compare Sweden's ${nLan} län (counties); 1 is the largest.</p>`)}
      ${data.states ? "" : `<p class="muted">${t("Län statistics are not in this data build (states.json is missing).")}</p>`}`,
    Terrain: () => {
      const tb = data.w?.tables || resolveTables(data.world.tables);
      const hasCover = Array.isArray(data.world.cover);
      const row = (x) => `<tr><td class="nm">${x.color ? `<span class="swatch" style="background:${esc(x.color)}"></span>` : ""}${
        COVER_ICON[x.key] ? icon(COVER_ICON[x.key], "", { size: 15 }) + " " : ""}<b>${esc(x.name)}</b></td><td>${esc(x.rule || "")}</td></tr>`;
      return `
      ${h2("terrain", "🗺️", t("Terrain"))}
      ${tr(`<p>Varje hexagon får medelvärdet av ETOPO1-höjderna inom den. Reliefen kommer från medelhöjd och ojämnhet
      (standardavvikelse); skuggningen från höjdskillnader mot grannrutorna, belyst från nordväst.</p>`,
      `<p>Each hex averages the ETOPO1 elevation samples inside it. Relief comes from the mean elevation and roughness
      (standard deviation) of those samples; shading comes from elevation differences with neighbouring hexes, lit from the
      north-west.</p>`)}
      <h4>${icon("l-forest", "🌲", { size: 16 })} ${t("Land cover")}</h4>
      ${hasCover
        ? `${tr(`<p>Grundfärgen är hexagonens största marktäckegrupp enligt NMD (500 m-rutor). Små symboler visar blandningen:
           träden skalar med skogsandelen, och åkrar, vass, buskar och grästuvor markerar jordbruksmark, våtmark, buskmark och gräsmark.</p>`,
           `<p>The base colour of each hex is its dominant land-cover group from NMD (500 m cells). Small symbols show the mix:
           trees scale with the forest share, and fields, reeds, shrubs and grass tufts mark farmland, wetland, scrub and grassland.</p>`)}
           <table>${tb.cover.filter((x) => x.id > 0).map(row).join("")}</table>`
        : `<p class="muted">${t("This data build has no land-cover layer yet; land is coloured by elevation.")}</p>`}
      <h4>${t("Relief")}</h4>
      <table>${tb.relief.map(row).join("")}</table>
      <h4>${icon("r-hydro", "💧", { size: 16 })} ${t("Water")}</h4>
      <table>${tb.water.filter((x) => x.id > 0).map(row).join("")}</table>
      <p>${tr("Öland och Gotland hålls åtskilda från fastlandet av minst en vattenruta, även där sundet är smalare än en hexagon.",
        "Öland and Gotland are kept apart from the mainland by at least one water hex, even where the strait is narrower than a hex.")}</p>
      <h4>${t("Beyond the borders")}</h4>
      <p class="muted">${tr("Grannländerna (Norge, Finland, Danmark, Tyskland, Polen och Baltikum) ritas under ett lätt dis: de visas som sammanhang och är inte kartlagda i detalj.",
        "Neighbouring countries (Norway, Finland, Denmark, Germany, Poland and the Baltic states) are drawn under a light fog: shown for context, not mapped in detail.")}</p>`;
    },
    Lenses: () => `
      ${h2("layers", "▤", t("Lenses"))}
      ${tr(`<p>Linser färgar om kartan efter ett mått, byggt från kommundata (${esc(data.lenses.vintage)}). Varje hexagon
      provtas i 7 punkter; en kommun som täcker några av dem antas täcka den andelen av hexagonen. Befolkningen fördelas
      efter bebyggd mark. Inkomster och huspriser vägs efter befolkning.</p>
      <p>Teckenförklaringen visar hur många hexagoner som har varje värde. Hovra eller dra på den för att bara visa det intervallet.</p>`,
      `<p>Lenses recolour the map by one measure, built from kommun data (${esc(data.lenses.vintage)}). Each hex is sampled
      at 7 points; a kommun covering some of them is assumed to cover that share of the hex. Population is spread by
      built-up land. Income and house prices are weighted by population.</p>
      <p>The legend shows how many hexes fall at each value. Hover or drag on it to show only that range on the map.</p>`)}
      ${(data.lenses.groups || [{ id: null, name: "" }]).map((gr) => {
        const ls = data.lenses.lenses.filter((l) => !gr.id || l.group === gr.id);
        if (!ls.length) return "";
        return `${gr.name ? `<h3 class="grp">${icon(`g-${gr.id}`, "", { size: 16 })} ${esc(gr.name)}</h3>` : ""}${ls.map((l) => `
          <div class="lens-entry"><div class="le-ic">${glyph(l, 26)}</div><div>
          <h4>${esc(l.name)}</h4><p>${esc(l.description)}<br>
          <i class="le-ramp" style="background:linear-gradient(90deg, ${(l.ramp || []).map(esc).join(",")})"></i>
          <span class="muted">${t("Scale")}: ${esc(t(l.scale))}, ${num(l.domain[0])}–${num(l.domain[1])} ${esc(l.unit)}${
            l.higher_is === "good" ? ` · ${t("higher is better")}` : l.higher_is === "bad" ? ` · ${t("higher is worse")}` : ""}${l.source ? " · " + esc(srcName(l.source)) : ""}</span></p></div></div>`).join("")}`;
      }).join("")}`,
    Resources: () => {
      const r = data.resources;
      if (!r?.types?.length) return `${h2("resources", "⛏️", t("Resources"))}<p class="muted">${t("This data build has no resources layer.")}</p>`;
      const count = new Map();
      for (const it of r.items || []) count.set(it.type, (count.get(it.type) || 0) + 1);
      const cats = [...new Set(r.types.map((ty) => ty.category || "other"))];
      return `
      ${h2("resources", "⛏️", t("Resources"))}
      ${tr(`<p>Resurser markerar landets största kraftverk och gruvor på rutorna där de ligger. Bara betydande anläggningar
      visas: varje typs gräns står i beskrivningen. Utzoomat visar en hexagon sin viktigaste resurs; zooma in för att se fler.
      Tryck <b>R</b> för att visa eller dölja dem.</p>`,
      `<p>Resources mark the country's biggest power plants and mines on the tiles where they are. Only meaningful sites
      are shown: each type's threshold is in its description. When zoomed out, a hex shows its highest-ranked resource;
      zoom in to see more. Press <b>R</b> to show or hide them.</p>`)}
      ${cats.map((c) => `<h4>${esc(t(CATEGORY[c] || c))}</h4><table class="res-table">
        <tr><th></th><th>${t("Type")}</th><th>${t("What counts")}</th><th>${t("Sites")}</th></tr>
        ${r.types.filter((ty) => (ty.category || "other") === c).map((ty) => `<tr>
          <td class="ic"><span class="res-ic" style="background:${esc(ty.color || "#24384f")};color:${inkOn(ty.color)}">${glyph(ty, 20)}</span></td>
          <td class="nm"><b>${esc(ty.name)}</b>${ty.unit ? `<br><span class="muted">${t("value in")} ${esc(ty.unit)}</span>` : ""}</td>
          <td>${esc(ty.description || "")}<br><span class="muted">${t("Source")}: ${esc(srcName(ty.source))}</span></td>
          <td class="num">${count.get(ty.id) || 0}</td></tr>`).join("")}</table>`).join("")}`;
    },
    Sources: () => `
      ${h2("pedia", "📖", t("Sources"))}
      ${data.sources.map((s) => `
        <h4>${esc(s.title)}</h4>
        <p>${esc(s.description)}<br>
        <span class="muted">${esc(s.publisher)} · ${esc(s.license)}${s.vintage ? " · " + esc(s.vintage) : ""} ·
        <a href="${esc(s.homepage)}" target="_blank" rel="noopener">${t("homepage")}</a></span></p>
        <table>${(s.files || []).map((f) => `<tr><td><code>${esc(f.url)}</code></td><td class="muted" style="white-space:nowrap">${esc((f.retrieved || "").slice(0, 10))}<br>${((f.bytes || 0) / 1e6).toLocaleString(LOCALE, { maximumFractionDigits: 1 })} MB</td></tr>`).join("")}</table>`).join("")}`,
  };

  const show = (name) => {
    if (!pages[name]) name = "About this map";
    body.innerHTML = pages[name]();
    body.scrollTop = 0;
    nav.querySelectorAll("button").forEach((b) => {
      const on = b.dataset.page === name;
      b.classList.toggle("active", on);
      b.setAttribute("aria-current", on ? "page" : "false");
    });
  };
  // Page ids stay English (other modules open pages by id); the buttons show the translated name.
  const pageName = (p) => (p === "States" ? t("Län") : t(p));
  nav.innerHTML = `<div class="hd">${t("Almanac")}</div>` + Object.keys(pages).map((p) => `<button data-page="${esc(p)}">${esc(pageName(p))}</button>`).join("");
  nav.onclick = (e) => {
    const b = e.target.closest("button[data-page]");
    if (b) show(b.dataset.page);
  };
  const close = () => {
    if (modal.hidden) return;
    modal.hidden = true;
    if (restoreFocus && document.contains(restoreFocus)) restoreFocus.focus();
    restoreFocus = null;
  };
  modal.onclick = (e) => {
    if (e.target === modal || e.target.closest("[data-close]")) close();
  };
  // Keep Tab inside the dialog.
  modal.addEventListener("keydown", (e) => {
    if (e.key !== "Tab") return;
    const f = [...card.querySelectorAll("button, a[href], [tabindex]:not([tabindex='-1'])")].filter((x) => x.offsetParent);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });

  return {
    open(page = "About this map") {
      if (modal.hidden) restoreFocus = document.activeElement;
      show(page);
      modal.hidden = false;
      (nav.querySelector("button.active") || card.querySelector("[data-close]"))?.focus();
    },
    close,
    get isOpen() {
      return !modal.hidden;
    },
  };
}
