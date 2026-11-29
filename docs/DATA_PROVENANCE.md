# European space data provenance and dependency test

**Acquisition status (2026-11-28):** eight sources are imported from official/public distributions —
`npm run fetch-data` (GSC almanac, status, NAGU, EPN TORI00ITA, CelesTrak GP, Copernicus DEM) and
`npm run fetch-era5` (Copernicus C3S ERA5, with the project owner's CDS account). Every file has a
`<file>.meta.json` sidecar recording the source URL, retrieval time, SHA-256, size and licence. Only the
CDSE catalogue-integrity file is still not fetched. Nothing has been fabricated: missing sources are
reported *Missing*, and the models that need them fall back to clearly labelled *Synthetic* inputs or
report *Unknown*.

`data/` is not committed (size and licences); the fetch scripts rebuild it. The CDS API key is read from
`~/.cdsapirc` or `CDSAPI_KEY` and is never stored in the repository or `data/`. Small verbatim excerpts
used by the tests are in `tests/fixtures/real/` (see its README).

## Scenario epoch and temporal compatibility

`DEFAULT_EPOCH_ISO = 2026-11-22T09:00:00Z` (600 s run). ERA5 publication lags real time by about six days:
on 2026-11-28 the CDS time-series dataset had data up to 2026-11-22 and none for 23–27 November
(`MultiAdaptorNoDataError`, probed). The epoch was therefore moved from 2026-11-27 to the latest day ERA5
covers, at its wettest hour for Turin/GW-A, and the date-specific datasets were re-fetched for that day:

| Dataset | Time coverage | Compatible with the epoch because |
|---|---|---|
| ERA5 time series | hourly 2026-11-21T00Z → 2026-11-22T23Z | sample "10:00" covers 09–10 UTC: Turin 0.97 mm/h, GW-A 1.23 mm/h, GW-B 0 |
| GSC almanac | issueDate 2026-11-17T09:59:59Z (file `2026-11-17.xml`), t0a 207 600 s, WNa 1 | latest issue ≤ epoch (5 days) |
| GSC constellation status | snapshot retrieved 2026-11-28T18:23Z | 6 days after the epoch, within the ±7-day validity; an outage documented by a NAGU that began after the epoch is not projected back (tested) |
| NAGU notices | 71 notices up to 2026052 (E09 unavailable since 2026-11-17T14:01Z) | windows evaluated at each simulation time |
| EPN TORI00ITA | 2026-11-21T23:59:42Z → 2026-11-22T23:59:12Z UTC, 30 s (day 326) | covers the whole run (±30 s matching) |
| CelesTrak GP (OneWeb) | element epochs 2026-11-26T22:36Z → 2026-11-28T14:00Z | CelesTrak serves current elements only; they are 4–6 days after the epoch, so the import limit is ±7 days (SGP4 back-propagation; km-level error) |
| Copernicus DEM | static | — |

The synthetic communication constellations are defined Earth-fixed (RAAN shifted by the GMST difference
from their 2026-11-20 design epoch), so moving the epoch did not redesign the exercise geometry.

## Dataset table

| Source | File(s) in `data/` | Retrieved (UTC) | Fields consumed | Consuming algorithm | State → decision → outcome | Test |
|---|---|---|---|---|---|---|
| Copernicus C3S ERA5 hourly time series, `2m_temperature` + `2m_dewpoint_temperature`, via the CDS retrieve API | `copernicus/era5-surface-{UT-TURIN,GW-A,GW-B}.csv` (48 hourly samples each) | 2026-11-29 | valid_time, t2m, d2m | mean → P.453 N_wet → P.618 scintillation | scintillation margin → MODCOD/eligibility | `scintillation.test` |
| Copernicus C3S ERA5 hourly single levels (`reanalysis-era5-single-levels`, GRIB edition 1) via the CDS retrieve API | `copernicus/era5-cloud-{UT-TURIN,GW-A,GW-B}.grib` (96 messages each: tclw + 2t, 4×4 0.25° grid) | 2026-11-29T04:29Z | tclw (2t only to cross-check the decoder) | nearest grid point → ITU-R P.840 cloud attenuation | cloud attenuation → MODCOD/eligibility | `cloud.test` (decoder = time-series CSV within 0.00024 K) |
| Copernicus C3S ERA5 hourly time series (`reanalysis-era5-single-levels-timeseries`) via the CDS retrieve API | `copernicus/era5-{UT-TURIN,GW-A,GW-B}.csv` (48 hourly samples each, nearest 0.25° grid point) | 2026-11-28T22:45Z | valid_time, tp | tp → mean rate → P.838-3 × P.618 slant path | rain attenuation → MODCOD/eligibility → capacity/delay/availability | `realData.test` › ERA5; engine on real data |
| GSC Galileo almanac — [gsc-europa.eu/gsc-products/almanac](https://www.gsc-europa.eu/gsc-products/almanac), file `2026-11-17.xml` | `galileo/almanac.xml` (28 SV) | 2026-11-28T22:43Z | SVID, aSqRoot, ecc, deltai, omega0, omegaDot, w, m0, t0a, wna, statusE1B | Galileo OS SIS ICD almanac propagation | Galileo positions → expected visibility → GNSS timing availability → timing uncertainty / sync eligibility | `realData.test` › GSC almanac (fixture: 2026-11-27 issue) |
| GSC constellation information — [page](https://www.gsc-europa.eu/system-service-status/constellation-information) | `galileo/constellation-status.json` (32 rows, machine-transcribed by `server/data/gscStatus.ts`) + raw HTML snapshot | 2026-11-28T18:23Z | SV ID, satellite name, status | eligibility filter | eligible satellites → timing → `requiredOfficialSatelliteStatus` | `realData.test` › status |
| GSC NAGU — official text files | `galileo/nagu/NAGU_*.txt` (71) | 2026-11-28T18:23–18:24Z | type, number, referenced-to, start/end, satellite, SV ID | `server/data/nagu.ts` | unavailability windows → eligibility → anomaly classification | `realData.test` › NAGU |
| EUREF Permanent Network TORI00ITA — [BKG EUREF archive](https://igs.bkg.bund.de/root_ftp/EUREF/obs/2026/326/) | `receiver/TORI00ITA_R_20263260000_01D_30S_MO.crx.gz` (Compact RINEX 3, 2 880 epochs) | 2026-11-28T22:43Z | epoch time/flag, Galileo satellite list | in-house CRX 3 decoder; matched an independent decompression on 2 880/2 880 epochs (day 331 file) | observed satellites → GNSS reference availability | `realData.test` › TORI00ITA |
| CelesTrak GP, group `oneweb` | `orbital/celestrak-oneweb.json` (651 OMM; 648 in the 1 100–1 300 km shell) | 2026-11-28T18:15:19Z | OMM mean elements | SGP4/SDP4 (satellite.js 7.2.0) | geometry of the *Real LEO geometry* configuration | `sgp4.test`, `realData.test` |
| Copernicus DEM GLO-30 Public — COG tiles on the [AWS Open Data registry](https://registry.opendata.aws/copernicus-dem/) (no account) | `copernicus/dem-{UT-TURIN,GW-A,GW-B}.xyz` (1″→6″ block maximum) | 2026-11-28T18:25Z | height (EGM2008) | terrain horizon mask; station heights | terrain obstruction → link eligibility → availability | `realData.test` › DEM |
| Protomaps basemap build 20261127 (OpenStreetMap, ODbL) | `basemap/{z}/{x}/{y}.mvt` (1 780 tiles, 80 MB) | 2026-11-28T18:42Z | vector geometry | MapLibre rendering only | — | `demo:ui` (zero external requests) |
| CDSE CSV Catalogue API `/Csvs(…)/$value` + `sha256_hash` (anonymous; `npm run fetch-catalogue`) | `copernicus/catalogue/S6A_20261121_COPERNICUS_catalogue_20261129.csv` (67 543 B, 129 rows) + `.sha256` + `.meta.json` | 2026-11-29 | file bytes, `sha256_hash` | SHA-256 at ingestion → chunked protected transfer (SVC-BULK) → destination reassembly and digest check | SVC-BULK payload; *Copernicus catalogue delivered intact* requirement | `fileTransfer.test` (real file), `datasets.test` |

## Real rain versus the synthetic stress cell

The real ERA5 rain at the epoch is light (≈ 1 mm/h): 0.3–1.5 dB of Ka-band attenuation, minor MODCOD
steps, no link loss. With it the Reference's protected-control service **passes**, whereas under the
former synthetic 50–55 mm/h cell it failed. The synthetic cell is kept as an explicitly labelled
assessment configuration, *Synthetic heavy-rain stress test*, which reproduces those failures. It is a
stress scenario, not an observation.

## World-scale scenario sites (Pitch mode)

| Site | Coordinates used (decimal °) | Height used | Source (retrieved 2026-11-29) |
|---|---|---|---|
| ESOC Darmstadt | 49.87111, 8.62278 | 0 m (not published) | https://en.wikipedia.org/wiki/European_Space_Operations_Centre |
| GSOC Oberpfaffenhofen | 48.087453, 11.281474 | 0 m (not published) | https://en.wikipedia.org/wiki/German_Space_Operations_Center |
| Fucino Space Centre | 41.979, 13.6007 | 0 m (not published) | https://en.wikipedia.org/wiki/Fucino_Space_Centre |
| Redu Station | 50.001889, 5.146656 | 387 m | https://en.wikipedia.org/wiki/Redu_Station |
| Cebreros Station | 40.4528, −4.3676 | 794 m | https://en.wikipedia.org/wiki/Cebreros_Station |
| Kiruna Station | 67.857128, 20.964325 | 0 m (not published) | https://en.wikipedia.org/wiki/Kiruna_Station |
| SvalSat | 78.2297722, 15.4077861 | 0 m (only a 400–500 m range is published) | https://en.wikipedia.org/wiki/SvalSat |
| Santa Maria Station | 36.99725, −25.1357222 | 0 m (not published) | https://en.wikipedia.org/wiki/Santa_Maria_Island_Station |
| Kourou Station | 5.251, −52.805 | 0 m (not published) | https://en.wikipedia.org/wiki/ESTRACK |
| Malargüe Station | −35.776, −69.3982 | 1 550 m | https://en.wikipedia.org/wiki/Malarg%C3%BCe_Station |
| New Norcia Station | −31.0482, 116.191 | 252 m | https://en.wikipedia.org/wiki/New_Norcia_Station |

Heights feed the elevation-angle geometry only (a few hundred metres change elevation by < 0.01° at LEO range);
every node adds a fictional 10 m mast. The roles, equipment and links of these sites in the scenario are fictional.

## Remaining gap

* **CDSE catalogue integrity:** resolved 2026-11-29 — a genuine Sentinel-6A catalogue (content date 2026-11-21) is fetched anonymously; its digest covers the catalogue file only, not the products it lists. Earlier note: the CSV Catalogue API was not attempted; the integrity workflow remained
  tested on a fixture only.

## Licences and attribution

ERA5: generated using Copernicus Climate Change Service information (Licence to use Copernicus Products).
GSC content: © European GNSS Service Centre, reproduced with acknowledgement of the source. EPN data:
CC BY 4.0 (station TORI operated by Politecnico di Torino / SPIN3 GNSS). CelesTrak GP data: free use with
attribution. Copernicus DEM: © DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018 provided
under COPERNICUS by the European Union and ESA. Map data © OpenStreetMap contributors (ODbL), tiles by
Protomaps. No request is made to tile.openstreetmap.org, so the OSMF tile usage policy is respected.

## Ablation

The Assess mode and `npm run assess` re-run the reference without each source and report what changes
(`evaluateDataSourceContributions`), down to individual requirements. Report of 2026-11-29:

| Removed | Effect |
|---|---|
| ERA5 precipitation (3 sites) | no outcome change (the real rain is light at this epoch) |
| Galileo almanac geometry | sync deliveries 538 → 0; timing requirement Failed → Unknown |
| GSC constellation status | "Official Galileo status evidence" Passed → Unknown |
| GSC NAGU notices | no outcome change (E09 exclusion does not move any verdict) |
| EPN TORI00ITA observations | no outcome change (synthetic suppression yields the same count) |
| Copernicus DEM | telemetry terrain evidence Passed → Unknown, telemetry contract Passed → Unknown |

CelesTrak GP is not ablated (it is not used by the reference); its effect is the *Real LEO geometry*
configuration.
