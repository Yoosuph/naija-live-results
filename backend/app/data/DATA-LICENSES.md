# Data sources and licences (backend/app/data)

| File | Source | Licence |
| --- | --- | --- |
| `admin-units.json` | geoBoundaries gbOpen NGA (GRID3) | CC BY 4.0 |
| `inec-wards.json` | INEC register via [nigeria-inec-geo](https://github.com/saidiadegoke/nigeria-inec-geo), matched to GRID3 wards | Public INEC data; scripts MIT; GRID3 CC BY-SA 4.0 |
| `constituency_counts.json` | INEC distribution of senatorial districts, federal and state constituencies | Public INEC data |
| `delimitation-federal.csv`, `delimitation-federal-report.json` | [Emeka-Onwuepe/Polling_Units_in_Nigeria](https://github.com/Emeka-Onwuepe/Polling_Units_in_Nigeria), commit `4e1b9d78175e63014ce08aa39d746e51e0cd99b9` (scraped from INEC IReV) | **No licence stated; used with Yusuf's approval, pending confirmation** |
| `delimitation-state-assembly.csv` | Seat names from INEC's 2027 final list of State House of Assembly candidates; whole-LGA seats matched by name. Ward splits for Babura/Kanya, Gwaram/Fagam and Kafin Hausa/Balangu from [ournigeria.ng](https://ournigeria.ng/constituencies/state_jigawa_fagam) (Babura/Kanya names swapped; see the file's notes). Aujara (restored by court order for 2027) is left out until its wards are published. | Public INEC data; ward lists are facts |
| `geoip/dbip-country-lite.mmdb.gz`, `geoip/dbip-city-lite-ng.csv.gz` | IP geolocation by [DB-IP](https://db-ip.com) | CC BY 4.0 |
| `frontend/public/parties/*.png` | Party logos from INEC's register of political parties ([inecnigeria.org](https://www.inecnigeria.org/political-parties/)), trimmed and resized to 96 px | Trademarks of the parties; shown only to identify each party beside its votes |

Rebuild the federal delimitation with:

```
python scripts/delimitation/build_federal_delimitation.py path/to/Nigeria_polling_units.csv
python3 scripts/delimitation/build_district_geo.py
```
