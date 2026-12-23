# Peru seismic dashboard changes

## 2026-12-23 — Dashboard and refresh rollout

The [live dashboard](https://ifc-chalaco.github.io/peru-seismic-dashboard/) and downstream consumers still use the same 17-column curated CSV.

- [#326](https://github.com/IFC-Chalaco/peru-seismic-dashboard/pull/326) — Added validated feed publication, retries, stale-feed recovery and separate timestamps for the last IGP check, latest earthquake, CSV generation and browser verification.
- [#409](https://github.com/IFC-Chalaco/peru-seismic-dashboard/pull/409) — Redesigned the dashboard, aligned charts and restored historical depth readings.
- [#410](https://github.com/IFC-Chalaco/peru-seismic-dashboard/pull/410) — Added peak magnitudes, M5+ counts, the five strongest events, median depth, depth bands and activity by local hour in Peru. Select a peak or table coordinate to locate the event on the map.
- [#411](https://github.com/IFC-Chalaco/peru-seismic-dashboard/pull/411) — Activated an independent five-minute Apps Script timer alongside GitHub cron. Reduced the automatic duplicate guard from seven to three minutes. The dashboard now checks both Pages and `main` to handle publication delays.

### Map verification

Two live report codes had shared the same event. The [IGP annual records](https://ultimosismo.igp.gob.pe/api/ultimo-sismo/ajaxb/2026) distinguished them. Filtering to July 22, 2026 (Eastern time) and opening the map popups confirmed the correction:

| Report | Location | Latitude | Longitude | Magnitude |
| --- | --- | ---: | ---: | ---: |
| 2026-488 | Offshore southwest of Samanco | -9.76 | -79.27 | 4.5 |
| 2026-489 | Near Calacoa | -16.75 | -70.69 | 3.4 |

All 27,610 coordinate pairs in the [checked snapshot](https://github.com/IFC-Chalaco/peru-seismic-dashboard/tree/c210af660055d9709b4d829ae727d34e1bc69210/docs/data) matched their GeoJSON features after accounting for GeoJSON's longitude-first order. This checks consistency between exports, not independent geophysical accuracy.

### Automatic refresh verification

The following times are UTC on December 23, 2026. The installer run and the first tick skipped during cooldown are excluded.

| GitHub dispatch | Published IGP heartbeat | Time since previous heartbeat |
| --- | --- | --- |
| [19:55:59](https://github.com/IFC-Chalaco/peru-seismic-dashboard/actions/runs/51424529150) | 19:56:22 | — |
| [20:00:59](https://github.com/IFC-Chalaco/peru-seismic-dashboard/actions/runs/51425510091) | 20:01:38 | 5 min 16 s |
| [20:06:00](https://github.com/IFC-Chalaco/peru-seismic-dashboard/actions/runs/51426503783) | 20:06:35 | 4 min 57 s |
| [20:10:59](https://github.com/IFC-Chalaco/peru-seismic-dashboard/actions/runs/51427497060) | 20:11:25 | 4 min 50 s |

All four runs published 27,610 rows. The open dashboard automatically advanced from 2:56:22 PM to 3:01:38 PM Eastern. A new heartbeat means IGP was checked, not that a new earthquake occurred. See [verification and token renewal](automation/README.md).
