# 🌎 IGP Seismic Data Pipeline
### Historical + Live Unified Seismic Feed
### Pipeline Automatizado de Datos Sísmicos Históricos + En Vivo

[![Refresh IGP Seismic Feed](https://github.com/IFC-Chalaco/peru-seismic-dashboard/actions/workflows/igp-seismic-refresh.yml/badge.svg?branch=main)](https://github.com/IFC-Chalaco/peru-seismic-dashboard/actions/workflows/igp-seismic-refresh.yml)
![Data Coverage](https://img.shields.io/badge/coverage-1960--2026-blue)
![Data Source](https://img.shields.io/badge/source-IGP%20Official-green)
![License](https://img.shields.io/badge/license-MIT-lightgrey)

---

# 🇺🇸 English

## 📌 Overview

This project implements a cloud-automated seismic data pipeline that continuously ingests public earthquake data from official IGP (Instituto Geofisico del Peru) sources and publishes analysis-ready outputs for BI, GIS, and web delivery.

The pipeline combines:

- 📚 Official historical catalog (`1960-2020` slice from the government XLSX source)
- 🗂 Annual report feed from `ultimosismo.igp.gob.pe` (`2020-current year`)
- ⚡ Live ArcGIS REST seismic feed for the latest events

into one curated dataset spanning historical and current seismic activity.

Google Apps Script requests a refresh every five minutes. GitHub Actions ingests, validates and publishes the feed, with GitHub cron as a backup. No local machine or open spreadsheet is required. See the [rollout record](CHANGELOG.md) and [scheduler maintenance guide](automation/README.md).

---

## 📊 Interactive Dashboard

### Live GitHub Pages Dashboard

🔗 [https://ifc-chalaco.github.io/peru-seismic-dashboard/](https://ifc-chalaco.github.io/peru-seismic-dashboard/)

This repository now uses a native HTML dashboard as the primary public-facing experience.

### Why move away from Tableau Public?

Tableau Public was useful for prototyping and visual design, but it was not a good fit for near-live publishing in this project.

Main reasons:

- Tableau Public relies on extract refresh behavior rather than a true live web feed.
- When Google Sheets was used as an intermediary, refresh timing added another delay layer.
- The GitHub Actions pipeline refreshes the seismic feed much more frequently than Tableau Public can reliably reflect.
- A native HTML dashboard on GitHub Pages can read the published CSV and metadata files directly, so the website updates with the same automated pipeline that produces the datasets.

In short: the HTML dashboard removes unnecessary refresh bottlenecks and keeps the public site closer to the live feed.

### Legacy Tableau Public Reference

Tableau Public remains as an earlier presentation artifact:

🔗 [https://public.tableau.com/views/ReportesSismicosPeru/Dashboard1](https://public.tableau.com/views/ReportesSismicosPeru/Dashboard1)

It is no longer the primary delivery layer for the live public dashboard.

---

## 🧱 HTML Dashboard Structure

The GitHub Pages site is published from the `/docs` folder.

### Core files

- `docs/index.html`
  - Page structure and dashboard layout
- `docs/app.js`
  - Client-side data loading, filtering, calculations, chart rendering, map rendering, and hover interactions
- `docs/styles.css`
  - Liquid-glass visual styling, layout system, responsiveness, and chart presentation
- `docs/data/earthquakes_live_curated.csv`
  - Curated dataset consumed by the website
- `docs/data/dashboard_meta.json`
  - Lightweight metadata used for coverage dates, row counts, and site sync display

### Purpose of the dashboard sections

- The status strip separates the IGP check, CSV generation, latest earthquake and browser verification times (ET). See the freshness thresholds below.
- The overview shows this year's event count, peak magnitude and mean depth with monthly trends, plus today's count and peak. These cards follow the department selection, independently of the date range.
- Use `7D`, `30D`, `90D`, `YTD`, `All history` or inclusive ET dates to filter the activity chart, magnitude distribution, regional ranking, map, depth analysis, recent events and CSV download.
- Daily counts include zero-event dates. The trailing mean uses seven calendar days for the chosen department, including days before the selected start. It is omitted until a full week of archive coverage is available.
- The map shows up to 2,500 recent geocoded events on OpenStreetMap. **Fit events** restores the extent. Bars rank up to 12 regions by event count.
- Select a peak bar, one of the five strongest events or a recent event's coordinates to inspect the reported latitude and longitude, including older records outside the map limit. The map excludes missing coordinates and points outside its regional coverage (30°S–5°N, 90°W–60°W) and reports the omitted count. Inferred region labels never reposition markers.
- Peak magnitudes use daily bins up to 31 days, seven-day intervals from the start through 150 days, calendar months through 900 days and calendar years thereafter. Only selected dates contribute. Empty periods remain gaps; equal peaks use the most recent event. M5+ includes magnitudes ≥5.
- The depth distribution and median include known nonnegative depths. Each boundary belongs to the deeper bin. Hourly counts convert each instant to America/Lima after the date and department filters.
- During export, if multiple live codes have the same time, coordinates and magnitude, one confirmed by its annual record and another with a distinct published annual time and location, the latter uses its annual record. The original reports remain in the raw export. Preview limits are applied after reconciliation.
- The scatterplot uses up to 1,800 events with known depth and magnitude, retaining the extremes. The heatmap uses **all** valid pairs; percentages are within each depth band, even when the layout switches axes on narrow screens.
- Historical trends show 24 months through the department's latest event and yearly counts over its history. The last period may be incomplete.

### Interaction model

The production dashboard uses the newest verified snapshot from GitHub Pages or the repository. Inspect a time series with a pointer or focus it and use the arrow keys, Home and End. Select a map marker for event details.

---

## 🏗 Architecture

### High-Level Flow

```text
  Historical XLSX (1960-2023) ─────┐
                                   │
  IGP Reportes Feed (2020-current) ├──> Python ingestion + normalization
                                   │
  Live ArcGIS REST feed ───────────┘
                                   │
                                   ▼
                         SQLite working store
                                   │
                                   ▼
                  Curated / full / GeoJSON export layer
                                   │
                  ┌────────────────┼─────────────────┐
                  ▼                ▼                 ▼
         Raw GitHub exports   GitHub Pages data   BI / GIS consumers
                               (`/docs/data`)     (Power BI, Tableau,
                                                   custom apps)
```

### Web delivery flow

```text
Apps Script timer or GitHub cron -> GitHub Actions
   -> check the latest validated heartbeat on main
   -> ingest, regenerate and validate exports when due
   -> publish exports and docs/data to main
   -> GitHub Pages deploys the dashboard and its copy of the data

Open dashboard -> compare Pages and main metadata every minute
   -> verify the newest available snapshot or retain the last good one
```

---

## 🔄 What the Pipeline Does

- Incrementally pulls new seismic events from the live feed (`objectid` based)
- Backfills historical records from official catalog files
- Ingests annual report data from the IGP report site
- Merges overlapping historical, annual, and live sources
- Normalizes timestamps into:
  - `event_ts_utc`
  - `event_ts_et`
  - `event_date_et`
  - `event_time_et`
- Filters invalid timestamps and incomplete rows from the curated feed
- Canonicalizes event codes for de-duplication across sources
- Detects schema changes and preserves raw source payloads
- Regenerates curated, full, GeoJSON, and website-facing outputs
- Runs automatically in the cloud on a schedule

---

## 📂 Data Sources

### Live REST Feed

[https://ide.igp.gob.pe/arcgis/rest/services/monitoreocensis/SismosReportados/MapServer/0](https://ide.igp.gob.pe/arcgis/rest/services/monitoreocensis/SismosReportados/MapServer/0)

### Annual Report Feed

[https://ultimosismo.igp.gob.pe/api/ultimo-sismo/ajaxb](https://ultimosismo.igp.gob.pe/api/ultimo-sismo/ajaxb)

### Historical Catalog (Official Government Data)

[https://www.datosabiertos.gob.pe/sites/default/files/Catalogo1960_2023.xlsx](https://www.datosabiertos.gob.pe/sites/default/files/Catalogo1960_2023.xlsx)

---

## 📦 Outputs

### ✅ Curated CSV (Recommended)

Analytics-ready dataset for BI tools and custom apps:

[https://raw.githubusercontent.com/IFC-Chalaco/peru-seismic-dashboard/main/seismic_bi_stream/exports/earthquakes_live_curated.csv](https://raw.githubusercontent.com/IFC-Chalaco/peru-seismic-dashboard/main/seismic_bi_stream/exports/earthquakes_live_curated.csv)

### 📄 Full CSV

Includes additional raw source columns:

[https://raw.githubusercontent.com/IFC-Chalaco/peru-seismic-dashboard/main/seismic_bi_stream/exports/earthquakes_live.csv](https://raw.githubusercontent.com/IFC-Chalaco/peru-seismic-dashboard/main/seismic_bi_stream/exports/earthquakes_live.csv)

### 🗺 GeoJSON

Geospatial-ready feed:

[https://raw.githubusercontent.com/IFC-Chalaco/peru-seismic-dashboard/main/seismic_bi_stream/exports/earthquakes_live.geojson](https://raw.githubusercontent.com/IFC-Chalaco/peru-seismic-dashboard/main/seismic_bi_stream/exports/earthquakes_live.geojson)

The GeoJSON properties include filter-friendly date fields such as:

- `event_date_utc`, `event_time_utc`
- `event_date_local`, `event_time_local`
- `event_date_et`, `event_time_et`
- `event_utc_date_key`, `event_local_date_key`, `event_et_date_key`

### 🌐 Website Data

These are the files consumed directly by the HTML dashboard:

- `docs/data/earthquakes_live_curated.csv`
- `docs/data/dashboard_meta.json`

---

## 🧠 Data Model (Curated Feed)

| Column | Description |
|--------|-------------|
| objectid | Event identifier from source or normalized synthetic identifier |
| code | Canonical event code used for de-duplication |
| lat | Latitude |
| lon | Longitude |
| magnitud | Earthquake magnitude |
| prof | Depth in kilometers when reported |
| profundidad | Depth classification on recent reports; numeric depth in km in historical records when prof is empty |
| intensidad | Reported intensity description |
| departamento | Department / region label |
| referencia | Textual geographic reference |
| event_ts_utc | UTC timestamp |
| event_ts_et | Eastern Time timestamp |
| event_date_et | ET date for filtering and charting |
| event_time_et | ET time for operational display |
| ingested_at_utc | Pipeline ingestion timestamp |

The curated feed excludes:

- null timestamps
- invalid datetime records
- duplicate cross-source events where canonical code matching is possible

---

## 🤖 Automation & Monitoring

### GitHub Actions Workflows

- `.github/workflows/igp-seismic-refresh.yml`
- `.github/workflows/igp-seismic-stale-alert.yml`

### Automated capabilities

- scheduled ingestion and export regeneration
- website data refresh under `/docs/data`
- heartbeat monitoring for stale feed detection
- automatic GitHub issue creation for stale pipeline alerts
- idempotent historical ingestion behavior
- serialized refresh runs to avoid overlapping workflow push conflicts
- compatibility with ephemeral CI runners

### How to read feed freshness

The dashboard checks for a published snapshot every minute while open. **Check now** rechecks the publication; it does not start an ingestion. The production site compares Pages with the public data on `main` and uses the newest verified snapshot, even if a [Pages build is delayed](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits). Forks and local previews use only their own data. Dates and times use Eastern Time unless explicitly marked as Peru time.

- **Last IGP check** is the live query heartbeat (`last_run_utc`). A quiet day can still be current. **Latest earthquake** is the time of the newest event in the complete dataset, independent of filters.
- **CSV generated** is when the snapshot was built. **Browser last verified** is the last successful snapshot check in this tab. Neither resets the age of the IGP check.
- **Current** is under 10 minutes for healthy sources, **Warning** starts at 10 minutes and **Critical** at 15. Missing or invalid live timestamps show **Unknown**. A failed check keeps the last good snapshot visible with a warning. An unverified zero today is not presented as proof of no earthquakes.

The 17-column curated CSV is unchanged. The dashboard's filtered download uses the same column order; magnitude bands and ratings remain display-only. The heartbeat, source status and CSV SHA-256 live in `docs/data/dashboard_meta.json`. If the files disagree during deployment, the next check retries automatically.

### Recovery and troubleshooting

1. The [refresh](https://github.com/IFC-Chalaco/peru-seismic-dashboard/actions/workflows/igp-seismic-refresh.yml) requests a run every five minutes, offset from the hour. Both timers and automated recovery skip a validated snapshot under three minutes old. Ingestion gets up to three isolated attempts, each capped at three minutes. A source error, over 10% row loss, or an invalid heartbeat, schema or checksum blocks publication. Review the summary for the previous gap, attempts, row count and push outcome. Trigger **Run workflow** on `main` with **Automatic timer** unchecked to force a rebuild.
2. The [monitor](https://github.com/IFC-Chalaco/peru-seismic-dashboard/actions/workflows/igp-seismic-stale-alert.yml) requests a check every five minutes and after refresh completions. At 10 minutes it opens a warning issue; at 15 it escalates that issue to critical with a comment. Missing or invalid state is critical immediately on detection. A heartbeat under 10 minutes closes the issue. Scheduled and manual checks also request recovery from 10 minutes unless a refresh is active or started in the past ten minutes. Completion checks never dispatch. Alerts fire on observation, not at exact wall-clock deadlines.
3. [GitHub can delay or drop scheduled events](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule), including the monitor itself. The [independent Apps Script scheduler](automation/README.md) was activated on December 23, 2026. Check its execution log before reinstalling. Five minutes is the request interval, not a publication guarantee. Compare successive heartbeat timestamps to measure actual refreshes.

Run the offline tests with Python 3.12 and Node 22: `python -m unittest discover -s tests -v` and `node --test tests/*.test.js`.

---

## 🔐 Security & Data Integrity

- no credentials stored in the repository
- no personal data ingested or published
- SQLite working database is not published
- only derived public datasets are committed
- schema-aware ingestion and export validation
- raw source payloads preserved for traceability where needed
- `SECURITY.md` documents the repository's security posture and vulnerability reporting guidance
- `.github/dependabot.yml` tracks GitHub Actions dependency updates automatically

---

## ▶️ Run Locally (Optional)

```bash
python3 seismic_bi_stream/igp_seismic_stream.py
```

Continuous loop mode:

```bash
python3 seismic_bi_stream/igp_seismic_stream.py --loop --interval-seconds 120
```

Production refreshes are handled by GitHub Actions.

---

# 🇪🇸 Español

## 📌 Descripción General

Este proyecto implementa un pipeline automatizado en la nube para consumir datos sísmicos públicos del IGP y publicar salidas listas para analisis, visualizacion web, BI y GIS.

Integra:

- 📚 Catalogo historico oficial (`1960-2020` desde el archivo XLSX gubernamental)
- 🗂 Feed anual de reportes de `ultimosismo.igp.gob.pe` (`2020-anio actual`)
- ⚡ Feed en vivo ArcGIS REST para los eventos mas recientes

Google Apps Script solicita una actualización cada cinco minutos. GitHub Actions procesa, valida y publica los datos. La programación de GitHub sirve de respaldo. No hace falta mantener encendida una computadora ni abrir la hoja de cálculo. Consulte el [registro de cambios](CHANGELOG.md) y la [guía de mantenimiento](automation/README.md).

---

## 📊 Dashboard interactivo

### Dashboard principal en GitHub Pages

🔗 [https://ifc-chalaco.github.io/peru-seismic-dashboard/](https://ifc-chalaco.github.io/peru-seismic-dashboard/)

### Por que dejar Tableau Public como dashboard principal?

Tableau Public fue util para prototipar visualizaciones, pero no era la mejor opcion para un dashboard publico con expectativa de refresco cercano al tiempo real.

Razones principales:

- Tableau Public trabaja con extracciones y no con una fuente web verdaderamente en vivo.
- Google Sheets como capa intermedia agregaba mas retraso al refresco.
- El pipeline en GitHub Actions actualiza los datos con mas frecuencia que Tableau Public puede reflejar de forma consistente.
- El dashboard HTML en GitHub Pages consume directamente los archivos publicados por el pipeline, eliminando cuellos de botella innecesarios.

Por eso, el dashboard HTML es ahora la capa principal de publicacion.

### Referencia historica en Tableau Public

🔗 [https://public.tableau.com/views/ReportesSismicosPeru/Dashboard1](https://public.tableau.com/views/ReportesSismicosPeru/Dashboard1)

---

## 🧱 Estructura del dashboard HTML

Archivos principales:

- `docs/index.html`: estructura de la pagina y layout del dashboard
- `docs/app.js`: carga de datos, filtros, calculos, graficos, mapa e interacciones
- `docs/styles.css`: estilo visual tipo liquid-glass, layout responsivo y presentacion
- `docs/data/earthquakes_live_curated.csv`: dataset curado consumido por el sitio
- `docs/data/dashboard_meta.json`: metadata ligera para conteos, cobertura y sincronizacion

Secciones principales del sitio:

- Estado de la consulta al IGP, generación del CSV, último sismo y verificación del navegador en hora del este (ET).
- Indicadores del año y del día, tendencias mensuales y anuales según el departamento, independientemente del rango de fechas.
- Filtros por fechas y departamento para la actividad diaria, magnitudes, regiones, mapa, profundidades, tabla de eventos recientes y descarga del CSV.
- Promedio móvil de siete días completos, incluidos los días previos al rango y aquellos sin eventos. Use las flechas del teclado para consultar la serie.
- Mapa de OpenStreetMap con hasta 2.500 epicentros recientes y clasificación de las 12 regiones con más eventos.
- El mapa usa latitud y longitud de la fuente. Las regiones inferidas no cambian el epicentro. Seleccione un máximo, uno de los cinco sismos más fuertes o las coordenadas de un evento para ubicarlo.
- Los filtros se aplican a la magnitud máxima por período, el conteo de sismos de magnitud ≥5, la distribución y mediana de profundidad y los eventos por hora local de Perú. Las fechas de selección siguen en hora del este.
- Diagrama de dispersión de hasta 1.800 eventos, incluidos los extremos. El mapa de calor calcula porcentajes por banda de profundidad con todos los pares válidos.

Cada minuto, el panel en producción compara los metadatos de GitHub Pages y de la rama `main`. Usa la publicación verificada más reciente y aplica los filtros en el navegador. Si no puede verificar la actualización, conserva los últimos datos válidos y muestra una advertencia.

---

## 🏗 Arquitectura

El sistema:

- integra datos historicos, anuales y en vivo
- normaliza timestamps
- deduplica eventos entre fuentes cuando es posible
- publica CSV, GeoJSON y archivos para la web
- se ejecuta automaticamente en la nube

---

## 📦 Archivos generados

- CSV curado
- CSV completo
- GeoJSON
- Archivos web en `docs/data/`
- Metadata de estado y cobertura

El panel **Feed freshness** muestra el tiempo desde la última consulta exitosa a IGP, no desde el último sismo. A los 10 minutos muestra una advertencia y a los 15 una alerta crítica. **Check now** solo verifica la publicación. El archivo CSV conserva sus 17 columnas.

El monitor solicita una revisión cada cinco minutos. A los 10 minutos abre una advertencia e intenta recuperar el flujo; a los 15 eleva la misma incidencia a crítica. El [temporizador independiente de Apps Script](automation/README.md) solicita una actualización cada cinco minutos sin acceso a la hoja de cálculo. Ambas tareas automáticas evitan repetir una publicación válida de menos de tres minutos. Los tiempos reales pueden variar.

---

## 🔐 Seguridad

- no contiene credenciales
- no almacena datos personales
- solo publica datos derivados de fuentes oficiales publicas
- compatible con ejecucion CI/CD en entornos efimeros
- `SECURITY.md` documenta la postura de seguridad y el canal recomendado para reportar vulnerabilidades
- `.github/dependabot.yml` monitorea automaticamente actualizaciones de dependencias de GitHub Actions
