# Ward and polling unit geo data

`build_ward_pu_geo_v2.py` (current; `build_ward_pu_geo.py` holds shared helpers and the first version) builds these from open sources:

| Output | What it holds |
| --- | --- |
| `frontend/public/geo/wards/<state>/<lga>.geojson` | Ward polygons for one LGA, simplified, loaded only when that LGA page opens |
| `frontend/public/geo/pus/<state>/<lga>.json` | Every INEC polling unit in the LGA, with a checked location where one exists |
| `backend/app/data/inec-wards.json` | INEC's 8,809 registration areas (wards) keyed by app state and LGA slug, with how each was matched to a polygon |
| `frontend/public/geo/pus/coverage.json` | Location coverage by tier, national and per state |

## Sources and licences

| Source | Used for | Licence |
| --- | --- | --- |
| [GRID3 NGA Operational Wards v4.0](https://data.humdata.org/dataset/grid3-nga-operational-wards-v4-0), CIESIN, Columbia University, 2026 | Ward polygons | CC BY-SA 4.0. The derived files in `frontend/public/geo/wards/` are shared under the same licence |
| [nigeria-inec-geo](https://github.com/saidiadegoke/nigeria-inec-geo) (INEC CVR portal snapshot, Aug 2026) | Official ward and polling unit names and codes | Public INEC administrative data; code MIT |
| [mykeels/inec-polling-units](https://github.com/mykeels/inec-polling-units) (INEC PU locator, 2022) | Polling unit coordinates | MIT |
| [Nigeria education facilities](https://data.humdata.org/dataset/nigeria-education-facilities) (GRID3, NMIS and partners via HDX) | Place-name estimates (schools) | CC BY 4.0 |
| [GRID3 NGA Health Facilities v3.0](https://data.humdata.org/dataset/grid3-nga-health-facilities-v3-0) | Place-name estimates (health facilities) | CC BY 4.0 |
| OpenStreetMap Nigeria extract (openstreetmap.fr, Dec 2026) | Place-name estimates (places, schools, markets, worship, town halls) | ODbL 1.0, © OpenStreetMap contributors |

Citation: Center for Integrated Earth System Information (CIESIN), Columbia University 2026. GRID3 NGA - Operational Wards v4.0. New York: Columbia University.

## How matching works

* GRID3 operational wards are not INEC registration areas, so each INEC ward is matched one to one to a GRID3 polygon inside the same LGA by normalised name (Roman numerals, alternate names, score at least 0.8). Unmatched polygons keep their GRID3 name and have no `slug`. See `build-report.json` for counts.
* Ward matching runs in four passes: names (with Roman numerals and GRID3 alternate names), then where the unit's verified locations fall (a polygon goes to the INEC ward holding most of the verified units inside it, so one ward can own several polygons), then relaxed names, then elimination when exactly one ward and one polygon are left in an LGA.
* Every polling unit gets a position and a `tier`:
  * `verified`: INEC locator coordinate inside its LGA (or within about 1 km of the boundary, because the boundary sources differ).
  * `corrected`: an INEC coordinate that lands inside its LGA only after fixing swapped lat/lon, a sign or a shifted decimal point.
  * `place`: estimated from a named place inside the unit's ward (school, health facility, OSM place) that shares a distinctive word with the unit's name or location, or from a sibling unit at the same INEC location text. `src` says which.
  * `ward`: estimated, a fixed spread position inside the ward polygon.
  * `lga`: estimated, inside the part of the LGA no matched ward covers.
* INEC coordinates far outside their LGA (usually a geocoder picking a same-named place elsewhere) are discarded, and the unit falls through to the estimate tiers. `build-report.json` counts them by distance.

## Rebuild

1. Download the GRID3 GeoPackage from HDX, filter to polygons and simplify:
   ```bash
   ogr2ogr -f GeoJSON -lco RFC7946=YES -lco COORDINATE_PRECISION=6 -dialect sqlite \
     -sql "SELECT state,statecode,lga,ward,ward_alt_names, CastToMultiPolygon(Shape) AS geom FROM GRID3_NGA_operational_wards_v4_0 WHERE Shape IS NOT NULL AND ST_GeometryType(Shape) LIKE '%POLYGON%'" \
     -nln wards wards-full.geojson grid3_nga_operational_wards_v4_0.gpkg
   npx mapshaper -i wards-full.geojson -simplify 2% weighted keep-shapes -o precision=0.0001 format=geojson wards-ms.geojson
   ```
   Keep the polygon layer (`wards-ms1.geojson`).
2. Export `schools.csv` (name, lon, lat) from the education shapefile, `health.csv` (name, lon, lat) from the health facilities GeoPackage and `osm-places.csv` from the OSM extract (see the commands in the PR notes), then put `wards-full.geojson`, `wards-ms1.geojson`, `inec-lgas.json`, `inec-wards.json`, `inec-pus.csv` (nigeria-inec-geo `data/polling-units.csv`) and `pu-locations.csv` (mykeels `polling-units.csv`) in one folder.
3. `python3 scripts/geo/build_ward_pu_geo_v2.py <folder>` (needs shapely 2, takes about 10 minutes). Export wards with `CAST(ROWID AS INTEGER) AS gid` so full and simplified features join.
