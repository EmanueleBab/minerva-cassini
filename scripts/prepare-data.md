# Preparing the official datasets

Automated (no accounts needed): `npm run fetch-data` and `npm run fetch-basemap` (see the scripts'
headers). They write into `data/` with `<file>.meta.json` sidecars (source URL, retrieval time, SHA-256,
licence). Restart the server afterwards; the *Data sources* panel shows what was imported.

| # | Dataset | How | Output |
|---|---|---|---|
| 1 | GSC Galileo almanac | `fetch-data`: latest XML issued ≤ the scenario epoch from https://www.gsc-europa.eu/gsc-products/almanac | `data/galileo/almanac.xml` |
| 2 | GSC constellation status | `fetch-data`: page snapshot → JSON via `server/data/gscStatus.ts` | `data/galileo/constellation-status.json` (+ raw HTML) |
| 3 | NAGU | `fetch-data`: official `.txt` notices (all of the epoch year + those linked from the status page) | `data/galileo/nagu/NAGU_*.txt` |
| 4 | EPN TORI00ITA | `fetch-data`: daily Compact RINEX 3 from the BKG EUREF archive for the epoch's day (no Hatanaka tool needed — decoded in-house) | `data/receiver/TORI00ITA_R_*.crx.gz` |
| 5 | CelesTrak GP (OneWeb, OMM JSON) | `fetch-data`; re-downloads at most every 2 h (CelesTrak policy) unless `--force` | `data/orbital/celestrak-oneweb.json` |
| 6 | Copernicus DEM GLO-30 | `fetch-data`: COG windows from the public AWS Open Data bucket `copernicus-dem-30m` | `data/copernicus/dem-<NODE>.xyz` |
| 7 | OSM-derived basemap | `fetch-basemap`: Protomaps build via HTTP range reads (never tile.openstreetmap.org) | `data/basemap/` |

With a Copernicus CDS account:

* **ERA5** — `npm run fetch-era5 -- --from=2026-11-21 --to=2026-11-22` (`scripts/fetch-era5.ts`). Reads the
  API key from `CDSAPI_KEY` or `~/.cdsapirc` (`key: <token>`); the account owner must first accept the
  dataset licence on the CDS website. Requests `reanalysis-era5-single-levels-timeseries`, total
  precipitation, CSV, one job per radio site → `data/copernicus/era5-<NODE>.csv` + `.meta.json`. ERA5 lags
  real time by ~6 days; a date not yet published fails with `MultiAdaptorNoDataError`.

Manual:
* **CDSE catalogue integrity** — CSV Catalogue API (https://api.csv.dataspace.copernicus.eu/odata/v1):
  one catalogue file and its published SHA-256 → `data/copernicus/catalogue/<file>` and `<file>.sha256`.

Changing the scenario epoch (`DEFAULT_EPOCH_ISO` in `server/scenarios/defaultScenario.ts`) requires
re-running `fetch-data` so the almanac, TORI00ITA day and status snapshot match it. Then run
`npm run assess -- --out report.md` and check the ablation table.
