# sweciv: Sweden as a strategy game, built from open data

**Play: [sweciv.kalpdal.eu](https://sweciv.kalpdal.eu/)**

![Sweden drawn as a 4X strategy map: painted hex terrain, rivers, län names and city banners](web/og-image.png)

A visualizer (not a game) that draws the **real** Sweden like a turn-based strategy map. Hex terrain comes from
national land-cover and elevation data. Cities carry yield banners built from regional GDP and job counts. Lenses
colour every kommun by income, age, house prices, education, election results and more. A City View and a council
of Advisors let you dig into the numbers, and every figure traces back to a public source listed in the in-app
**Almanac**.

The interface is in Swedish by default. Switch to English with the **EN** button or by adding `#lang=en` to the URL.

It is a static site: plain ES modules and Canvas 2D, with no framework, no npm and no build step. The data is built
by a small Python pipeline that uses only the standard library, from public downloads that need no API keys.

## What's in it

- **The map.** Sweden cut into hexes with a 7 km radius (a 92 × 189 grid), each assigned to the kommun and län that covers most of it.
  Painted terrain: forest, farmland, mountain heath, wetland, built-up land, lakes and coast, with relief and
  hill-shading. Öland and Gotland are kept as whole islands, separate from the mainland. All art is drawn in code.
- **Cities and towns.** All 290 kommuner, with the three metropolitan areas (Stockholm, Göteborg and Malmö) merged
  into one city each. Zoomed in, smaller labels name the main town of every kommun inside a metro and other towns
  of 3,000+ people, such as Färjestaden.
- **Lakes.** The big lakes are named on the map; hover Vänern, Vättern, Mälaren, Hjälmaren, Storsjön, Siljan or
  Torneträsk for SMHI's area, depth, volume and water level.
- **Yields.** The top bar and the city banners show Food, Production, Gold (GDP), Science and Culture. Gold is
  regional GDP. The others are job counts by industry, from SCB. Click a yield for a report with leaderboards.
- **Roads and railways.** The E-roads, main national roads and rail lines from Natural Earth, as map art. Turn
  them on and off in the Map menu.
- **Resources.** Hydroelectric stations and wind farms from the Global Power Plant Database.
- **Lenses.** 22 of them: population, growth, age, share over 65, born abroad, income, disposable income, house
  prices, unemployment, GDP per resident, higher education, home ownership, out-commuting, turnout, largest party,
  party strength, and forest, farmland, built-up and wetland cover. The legend is a histogram you can brush.
- **Elections.** Riksdag results for 2022 and 2026 per kommun, län and city: party shares, swing and turnout.
- **City View.** Click a city to see:
  - its **citizens** as rows of little figures by occupation, age, commute, education and origin;
  - its **districts**, from real industry specialisation (location quotients against the national average), with a
    city-type badge such as "Tech city", "College town" or "Garrison town";
  - its economy, workforce by industry, election result and resource sites, with comparisons to similar cities.
- **Advisors.** Docked dashboards for Economy, Prosperity & Housing, Energy & Resources, People, Knowledge, Land and
  Politics, each linked both ways with the map. The **Explorer** turns any column for län, cities or kommuner into a
  table and a scatter plot.
- **Sharing and navigation.** Every view has a link (the URL hash holds it), and you can download a share image.
  Search with `/`; press `?` for keyboard help. Works on phones.

## Quick start

You need Python 3.11 or later; nothing else needs installing. ([uv](https://docs.astral.sh/uv/) works too:
prefix the commands with `uv run`.)

```bash
python -m pipeline serve        # http://127.0.0.1:8765
```

The built data (`web/data/`, about 4 MB) is in the repository, so that is all it takes to run it. `web/` is a
self-contained static site that you can upload to any static host. The live site is Cloudflare Pages serving
`web/` straight from this repository, with no build command.

To rebuild the data from the original publishers:

```bash
python -m pipeline all          # download (cached) → process → build web/data/*.json → check
```

The first run downloads about 70 MB into `data/raw/` (not in the repository). Later runs reuse the cache.

To make a deploy package (the site without the dev pages, plus a source zip):

```bash
python -m pipeline package      # → sweciv.zip and dist/sweciv/
```

The social-card tags in the package point at `https://sweciv.kalpdal.eu`. Set `SWECIV_URL` to use another address.

## How it works

```
pipeline/
  core/       shared plumbing: cached downloads with a provenance manifest, the Source base class,
              projection, hex grid, JSON IO
  sources/    one module per data source: fetch() raw files, process() → data/interim/<id>.json
  build/      builders that put the sources onto the hex map → web/data/*.json
  check.py    validates web/data and prints a data-quality report
web/
  js/         main.js (app shell), camera, hex grid, render/ (map layers, banners, tile art),
              ui/ (panels, lenses, Almanac, minimap), app/ (app API, search, sharing, URL state),
              ext/ (extensions: City View, Advisors, map layers), i18n.js + sv*.js (Swedish strings)
  data/       the generated JSON the browser loads
  dev/        art gallery and trailer maker (development tools)
```

The flow is always **source → interim → builder → web/data**:

- **Sources** know nothing about hexes or the UI. Each one turns a publisher's files into tidy JSON.
- **Builders** put that data onto the hex grid (an Albers equal-area projection). They declare what they need and
  produce, and run in dependency order.
- **`catalog`** writes `sources.json` from the source registry and the download manifests (URL, checksum, size and
  date of every file). That is the Almanac's bibliography.
- **`check`** validates the result; any failure exits with status 1.

### Commands

```bash
python -m pipeline list                 # sources and builders (in build order)
python -m pipeline fetch [source …]     # download raw files (cached; --force re-downloads)
python -m pipeline process [source …]   # raw → data/interim/<source>.json
python -m pipeline build [builder …]    # interim → web/data
python -m pipeline check                # validate web/data
python -m pipeline all [--offline]      # fetch + process + build + check
python -m pipeline serve [--port 8765]  # serve web/
python -m pipeline package              # sweciv.zip: the site to upload
python rebuild.py [builder …]           # run the builders directly, in order
```

### Translations

Strings are written in English in the code and wrapped in `t("…")`. The Swedish text lives in `web/js/sv.js`,
`web/js/sv_reports.js` and each extension's own `sv.js`. Data files carry Swedish names as `<field>_sv` twins.

## Data sources

All are open and none needs an API key. The Almanac lists the exact files, URLs, checksums and caveats.

| Source | Publisher | Used for |
|---|---|---|
| Statistikdatabasen (regional statistics) | Statistics Sweden (SCB) | Population, growth, age, origin, jobs by industry and occupation, income, unemployment, education, housing, regional GDP, commuting, elections |
| Digitala gränser: kommuner | SCB (boundaries from Lantmäteriet) | Kommun and län of every hex |
| Nationella Marktäckedata (NMD) 2018 | Naturvårdsverket | Land cover, lakes and coastline |
| ETOPO1 global relief model | NOAA NCEI | Relief, hill-shading, sea depth |
| GeoNames gazetteer: Sweden | GeoNames | City and town positions and names |
| Global Power Plant Database v1.3 | World Resources Institute | Hydroelectric stations, wind farms |
| Natural Earth 1:10m | Natural Earth | Neighbouring countries, lakes and lake names, rivers, roads, railways |
| Fakta om de stora sjöarna | SMHI | Area, depth, volume and water level of the seven large lakes |

### Reading the map honestly

The map is drawn to be fun, but the numbers are real:

- **Yields are names given to real figures.** Gold is GDP. Food, Production, Science and Culture are job counts
  by industry.
- **Positions are schematic.** Each hex covers about 130 km². District plaques show what a city specialises in, not
  where in the city those jobs are.
- **Missing data stays missing:** it is null, never 0.
- **SCB's industry groups are coarse.** Mining shows up under manufacturing, so Kiruna is an "Industrial town".

## Status

- Ports, airports and landmarks are not built for Sweden yet. The map-layer code is in place: a switch in the Map
  menu appears as soon as its data (ports or airports in `infrastructure.json`, `military.json`, `wonders.json` or
  `trade.json`) exists.
- `tests/` and `docs/DATA_CONTRACTS.md` still describe the original US data and need updating.

## Credits and licence

Based on [usaciv](https://karpathy.ai/usaciv) by Andrej Karpathy, the same map of the United States. Adapted for
Sweden by Karl Bernstål with Claude.

The code is MIT-licensed (see [LICENSE](LICENSE)). The licence covers the code, not the data. SCB and
Naturvårdsverket data are open (CC0); GeoNames and the Global Power Plant Database are CC BY 4.0; SMHI's lake
figures are CC BY 4.0 SE (source: SMHI); ETOPO1 and Natural Earth are public domain.

The look is inspired by turn-based 4X strategy games, but every glyph, icon and texture is original and drawn in
code. This project is not affiliated with or endorsed by any game publisher.
