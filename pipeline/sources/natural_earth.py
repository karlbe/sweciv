from ..core.geo import bbox_intersects, geojson_lines, geojson_rings, load_geojson
from ..core.source import Source, SourceInfo

# Pinned to a release tag so the content (and sha256) cannot change under the same URL.
TAG = "v5.1.2"
BASE = f"https://raw.githubusercontent.com/nvkelso/natural-earth-vector/{TAG}/geojson"
BBOX = (0.0, 52.5, 35.0, 71.5)  # lon/lat window around Sweden and the map margin


class NaturalEarth(Source):
    info = SourceInfo(
        id="natural_earth",
        title="Natural Earth 1:10m (countries, lakes, rivers)",
        publisher="Natural Earth",
        homepage="https://www.naturalearthdata.com/",
        license="Public domain",
        description="Neighbouring countries (Norway, Finland, Denmark and the Baltic shore; shown fogged), large lakes and major rivers, with the Europe supplements. "
        f"Files are pinned to the natural-earth-vector release {TAG}.",
        used_for=["Foreign land (Norway, Finland, Denmark...)", "Lakes outside Sweden", "Rivers"],
    )

    FILES = ["ne_50m_admin_0_countries", "ne_10m_lakes", "ne_10m_lakes_europe", "ne_10m_rivers_lake_centerlines", "ne_10m_rivers_europe"]

    def _path(self, name):
        return f"{TAG}/{name}.geojson"

    def fetch(self, force=False):
        for name in self.FILES:
            self.download(f"{BASE}/{name}.geojson", self._path(name), force=force)

    def _features(self, name):
        return load_geojson(self.raw_dir / self._path(name))

    def process(self):
        # Every other country with land in the window (Norway, Finland, Denmark, the Baltic states...),
        # keeping only its rings there, so foreign coasts inside the map are land rather than sea.
        countries = []
        for f in self._features("ne_50m_admin_0_countries"):
            if f["properties"].get("ADM0_A3") == "SWE":
                continue
            rings = [r for r in geojson_rings(f["geometry"]) if bbox_intersects(r, BBOX)]
            if rings:
                countries.append({"name": f["properties"]["ADMIN"], "rings": rings})
        lakes = []
        for name in ("ne_10m_lakes", "ne_10m_lakes_europe"):
            for f in self._features(name):
                rings = geojson_rings(f["geometry"])
                if rings and bbox_intersects(rings[0], BBOX):
                    lakes.append({"name": f["properties"].get("name"), "rings": rings})
        rivers = []
        for name in ("ne_10m_rivers_lake_centerlines", "ne_10m_rivers_europe"):
            for f in self._features(name):
                p = f["properties"]
                for line in geojson_lines(f["geometry"]):
                    if bbox_intersects(line, BBOX):
                        rivers.append(
                            {"name": p.get("name"), "rank": p.get("scalerank", 10), "featurecla": p.get("featurecla"), "line": line}
                        )
        return {
            "vintage": f"Natural Earth {TAG} (1:10m)",
            "_files": [self._path(n) for n in self.FILES],
            "countries": countries,
            "lakes": lakes,
            "rivers": rivers,
        }


class NaturalEarthRoads(Source):
    """Natural Earth 1:10m roads and railroads (tile improvements). A separate source from the 1:50m set so the
    map's land and water (which the `world` builder reads) do not depend on these two ~45 MB files."""

    info = SourceInfo(
        id="natural_earth_roads",
        title="Natural Earth 1:10m roads and railroads",
        publisher="Natural Earth",
        homepage="https://www.naturalearthdata.com/",
        license="Public domain",
        description="European routes (E-roads), national roads and main railroads, as 1:10m line work. "
        "Shown as map art (roads and rail between hex centres), not as statistics: the road alignment dates from "
        "Natural Earth's older releases, carries no traffic or owner data, and the rail layer holds only the main lines. "
        f"Files are pinned to the natural-earth-vector release {TAG}.",
        used_for=["E-roads and major roads on the map", "Railroads on the map"],
    )

    FILES = ["ne_10m_roads", "ne_10m_railroads"]

    def _path(self, name):
        return f"{TAG}/{name}.geojson"

    def fetch(self, force=False):
        for name in self.FILES:
            self.download(f"{BASE}/{name}.geojson", self._path(name), force=force)

    def process(self):
        roads, rail, types = [], [], {}
        for f in load_geojson(self.raw_dir / self._path("ne_10m_roads")):
            p = f["properties"]
            # European roads carry no country code (sov_a3 is empty): keep Europe in the map window; the builder
            # clips to Swedish land.
            if p.get("continent") != "Europe" or p.get("featurecla") == "Ferry":
                continue
            types[p.get("type")] = types.get(p.get("type"), 0) + 1
            if p.get("type") == "Ferry Route":
                continue
            lines = [ln for ln in geojson_lines(f["geometry"]) if bbox_intersects(ln, BBOX)]
            if not lines:
                continue
            roads.append({
                "level": p.get("level") or None,          # Interstate | Federal | State | None
                "type": p.get("type") or None,            # Major Highway, Secondary Highway, Beltway, ...
                "name": (str(p.get("name")).strip() or None) if p.get("name") not in (None, "") else None,
                "label": (str(p.get("label")).strip() or None) if p.get("label") not in (None, "") else None,  # "E4"
                "expressway": 1 if p.get("expressway") == 1 else 0,
                "scalerank": p.get("scalerank"),
                "lines": [[(round(x, 4), round(y, 4)) for x, y in ln] for ln in lines],
            })
        for f in load_geojson(self.raw_dir / self._path("ne_10m_railroads")):
            p = f["properties"]
            # No country field: the bbox keeps Norwegian and Finnish lines too; the builder clips to Swedish land.
            lines = [ln for ln in geojson_lines(f["geometry"]) if bbox_intersects(ln, BBOX)]
            if lines:
                rail.append({"scalerank": p.get("scalerank"), "category": p.get("category"),
                             "lines": [[(round(x, 4), round(y, 4)) for x, y in ln] for ln in lines]})
        print(f"    {len(roads)} European road features in the map window ({types}), {len(rail)} rail features")
        return {
            "vintage": f"Natural Earth {TAG} (1:10m)",
            "_files": [self._path(n) for n in self.FILES],
            "roads": roads,
            "rail": rail,
        }
