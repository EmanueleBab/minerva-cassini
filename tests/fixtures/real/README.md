# Real-data test fixtures

Verbatim copies or excerpts of official / public files retrieved on 2026-11-28 by
`scripts/fetch-data.ts`. They are test inputs; the application reads its data from `data/`.

| File | Source | Retrieved (UTC) | Notes / licence |
|---|---|---|---|
| `gsc-almanac-2026-11-27.xml` (+ `.meta.json`) | https://www.gsc-europa.eu/sites/default/files/sites/all/files/2026-11-27.xml | 2026-11-28 | Verbatim. © European GNSS Service Centre; reproduced with acknowledgement of the source. |
| `constellation-information-table.html` | First `<table>` of https://www.gsc-europa.eu/system-service-status/constellation-information | 2026-11-28 | Excerpt (table only). © GSC. |
| `constellation-status.json` (+ `.meta.json`) | Produced from the table above by `server/data/gscStatus.ts` | 2026-11-28 | Machine transcription, no manual edits. |
| `nagu/NAGU_*.txt` | https://www.gsc-europa.eu/sites/default/files/NOTICE_ADVISORY_TO_GALILEO_USERS_NAGU_<n>.txt | 2026-11-28 | Verbatim, 9 of the 71 notices retrieved. © GSC. |
| `TORI00ITA_R_20263310000_first20epochs.crx` | https://igs.bkg.bund.de/root_ftp/EUREF/obs/2026/331/TORI00ITA_R_20263310000_01D_30S_MO.crx.gz | 2026-11-28 | Header + first 20 epochs (00:00:00–00:09:30 GPS), cut at an epoch boundary. EUREF Permanent Network data, CC BY 4.0; station operated by Politecnico di Torino / SPIN3 GNSS. |
| `TORI00ITA_first20epochs.expected.json` | Galileo satellite lists of the same 20 epochs, read from an independently decompressed plain RINEX copy of the same daily file (header `gfzrnx-2.1.12 FILE PROCESSING`) found on the development machine | 2026-11-28 | Cross-check reference for the in-house CRX decoder. Over the full day, all 2 880 epochs agree (0 differences). |
| `celestrak-oneweb-subset.json` | https://celestrak.org/NORAD/elements/gp.php?GROUP=oneweb&FORMAT=json | 2026-11-28T18:15:19Z | 4 of 651 element sets (3 in the operational shell, 1 below it). CelesTrak GP data, free use with attribution. |
| `era5-UT-TURIN-2026-11-21_22.csv` (+ `.meta.json`) | CDS retrieve API, dataset `reanalysis-era5-single-levels-timeseries`, total precipitation at 45.0703/7.6869 | 2026-11-28 | Verbatim (48 hourly rows). Generated using Copernicus Climate Change Service information. |
| `era5-cloud-UT-TURIN.grib` | CDS retrieve API, dataset `reanalysis-era5-single-levels`, `total_column_cloud_liquid_water` + `2m_temperature`, 2026-11-21/22 hourly, area 45.5/7.25/44.75/8.0 (GRIB edition 1), CDS job 5fdcdaf3-8fa8-463b-a307-9cdec6201fca | 2026-11-29 | Verbatim (96 messages, 13 440 B, SHA-256 91514a20…276e). Generated using Copernicus Climate Change Service information. |
| `era5-t2m-UT-TURIN.csv` | CDS retrieve API, dataset `reanalysis-era5-single-levels-timeseries`, `2m_temperature` at 45.0703/7.6869, 2026-11-21/22, CDS job 98bdb175-77dd-47b5-b6ae-164bc70d4dcc | 2026-11-29 | Verbatim (48 rows). Independent product used to cross-check the GRIB1 decoder (same grid point 45.0/7.75). Generated using Copernicus Climate Change Service information. |
| `catalogue/S6A_20261121_COPERNICUS_catalogue_20261129.csv` (+ `.sha256`, `.meta.json`) | CDSE CSV Catalogue API, `https://api.csv.dataspace.copernicus.eu/odata/v1/Csvs(47058c8d-4cdc-4786-8267-703e31729774)/$value` (anonymous) | 2026-11-29 | Verbatim (67 543 B, 129 product rows of Sentinel-6A for 2026-11-21). `.sha256` holds the publisher's `sha256_hash` c2d624ee…f5aa, equal to the digest of the bytes. Copernicus data, free and open access. |
