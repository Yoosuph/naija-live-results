# Ward and polling unit geo data

`build_ward_pu_geo.py` builds three things from open sources:

| Output | What it holds |
| --- | --- |
| `frontend/public/geo/wards/<state>/<lga>.geojson` | Ward polygons for one LGA, simplified, loaded only when that LGA page opens |
| `frontend/public/geo/pus/<state>/<lga>.json` | Every INEC polling unit in the LGA, with a checked location where one exists |
| `backend/app/data/inec-wards.json` | INEC's 8,809 registration areas (wards) keyed by app state and LGA slug |

## Sources and licences

| Source | Used for | Licence |
| --- | --- | --- |
| [GRID3 NGA Operational Wards v4.0](https://data.humdata.org/dataset/grid3-nga-operational-wards-v4-0), CIESIN, Columbia University, 2026 | Ward polygons | CC BY-SA 4.0. The derived files in `frontend/public/geo/wards/` are shared under the same licence |
| [nigeria-inec-geo](https://github.com/saidiadegoke/nigeria-inec-geo) (INEC CVR portal snapshot, Aug 2026) | Official ward and polling unit names and codes | Public INEC administrative data; code MIT |
| [mykeels/inec-polling-units](https://github.com/mykeels/inec-polling-units) (INEC PU locator, 2022) | Polling unit coordinates | MIT |

Citation: Center for Integrated Earth System Information (CIESIN), Columbia University 2026. GRID3 NGA - Operational Wards v4.0. New York: Columbia University.

## How matching works

* GRID3 operational wards are not INEC registration areas, so each INEC ward is matched one to one to a GRID3 polygon inside the same LGA by normalised name (Roman numerals, alternate names, score at least 0.8). Unmatched polygons keep their GRID3 name and have no `slug`. See `build-report.json` for counts.
* PU coordinates come from INEC's locator and are noisy. A location is kept only if it falls inside its ward polygon (`loc: "ward"`) or its LGA (`loc: "lga"`, about 1 km tolerance). Everything else is dropped, so many PUs have no location and the UI must say so.

## Rebuild

1. Download the GRID3 GeoPackage from HDX, filter to polygons and simplify:
   ```bash
   ogr2ogr -f GeoJSON -lco RFC7946=YES -lco COORDINATE_PRECISION=6 -dialect sqlite \
     -sql "SELECT state,statecode,lga,ward,ward_alt_names, CastToMultiPolygon(Shape) AS geom FROM GRID3_NGA_operational_wards_v4_0 WHERE Shape IS NOT NULL AND ST_GeometryType(Shape) LIKE '%POLYGON%'" \
     -nln wards wards-full.geojson grid3_nga_operational_wards_v4_0.gpkg
   npx mapshaper -i wards-full.geojson -simplify 2% weighted keep-shapes -o precision=0.0001 format=geojson wards-ms.geojson
   ```
   Keep the polygon layer (`wards-ms1.geojson`).
2. Put `wards-ms1.geojson`, `inec-lgas.json`, `inec-wards.json`, `inec-pus.csv` (nigeria-inec-geo `data/polling-units.csv`) and `pu-locations.csv` (mykeels `polling-units.csv`) in one folder.
3. `python3 scripts/geo/build_ward_pu_geo.py <folder>` (needs shapely 2).
