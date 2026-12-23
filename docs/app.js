const DATA_URL = "./data/earthquakes_live_curated.csv";
const META_URL = "./data/dashboard_meta.json";
// A five-minute cadence can outpace Pages builds. Only the production site
// should consult main directly; keep forks and local previews self-contained.
const REPO_DATA = "https://raw.githubusercontent.com/IFC-Chalaco/peru-seismic-dashboard/main/docs/data/";
const CURATED_HEADER = "objectid,code,event_ts_et,event_date_et,event_time_et,event_ts_utc,lat,lon,magnitud,prof,profundidad,intensidad,departamento,referencia,ultimo,reporte,ingested_at_utc";
const PERU_VIEW = {
  center: [-9.19, -75.02],
  zoom: 5,
};
const LIVE_MONITOR_INTERVAL_MS = 60 * 1000;
const TOAST_DISMISS_MS = 9000;
const SOUND_STORAGE_KEY = "igp-seismic-sound-enabled";
const MAP_LIMIT = 2500;
const SCATTER_LIMIT = 1800;
const TABLE_LIMIT = 12;
const MAG_BANDS = [
  { label: "Very Light", maxExclusive: 3.0, color: "#1f9d72", rag: "Green" },
  { label: "Minor", maxExclusive: 4.0, color: "#55b97f", rag: "Green" },
  { label: "Light", maxExclusive: 5.0, color: "#a8c75a", rag: "Green" },
  { label: "Moderate", maxExclusive: 6.0, color: "#f2b535", rag: "Amber" },
  { label: "Strong", maxExclusive: 7.0, color: "#f47a20", rag: "Amber" },
  { label: "Major", maxExclusive: 8.0, color: "#eb4b3c", rag: "Red" },
  { label: "Big", maxExclusive: 9.0, color: "#ff6079", rag: "Red" },
  { label: "Extreme", maxExclusive: Infinity, color: "#ff94bc", rag: "Red" },
];
const DEPARTMENT_GRID_SIZE = 1;
const DEPTH_BINS = [
  { label: "0-30 km", min: 0, max: 30 },
  { label: "30-70 km", min: 30, max: 70 },
  { label: "70-150 km", min: 70, max: 150 },
  { label: "150-300 km", min: 150, max: 300 },
  { label: "300+ km", min: 300, max: Infinity },
];
const LIMA_HOUR = new Intl.DateTimeFormat("en-GB", {
  timeZone: "America/Lima", hour: "2-digit", hourCycle: "h23",
});

const state = {
  allRows: [],
  scopedRows: [],
  filteredRows: [],
  meta: null,
  map: null,
  markerLayer: null,
  renderer: null,
  activeRange: "ytd",
  tooltip: null,
  checkedAt: null,
  checkFailed: false,
  liveCheckInFlight: false,
  soundEnabled: false,
  audioContext: null,
};

const elements = {};

document.addEventListener("DOMContentLoaded", () => {
  cacheElements();
  initMap();
  let resizeFrame;
  const resize = new ResizeObserver(() => {
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(() => {
      if (state.meta) renderCharts();
    });
  });
  resize.observe(elements["occurrence-chart"]);
  resize.observe(elements["scatter-chart"]);
  resize.observe(elements["depth-heatmap-chart"]);
  bindEvents();
  loadDashboard();
});

function cacheElements() {
  const ids = [
    "feed-status",
    "feed-age",
    "last-run",
    "generated-at",
    "latest-quake",
    "last-checked",
    "check-feed",
    "feed-warning",
    "coverage-text",
    "row-count",
    "filter-summary",
    "start-date",
    "end-date",
    "department-select",
    "apply-filters",
    "reset-filters",
    "download-filtered",
    "summary-year-count",
    "summary-year-count-note",
    "summary-year-max",
    "summary-year-max-note",
    "summary-year-depth",
    "summary-year-depth-note",
    "summary-today-count",
    "summary-today-count-note",
    "summary-today-max",
    "summary-today-max-note",
    "band-chart",
    "band-note",
    "occurrence-chart",
    "occurrence-note",
    "scope-name",
    "month-chart",
    "month-note",
    "year-chart",
    "year-note",
    "scatter-chart",
    "scatter-note",
    "scatter-legend",
    "depth-heatmap-chart",
    "depth-heatmap-note",
    "regions",
    "region-note",
    "map-note",
    "peak-chart",
    "peak-count",
    "peak-note",
    "strongest-note",
    "strongest-events",
    "depth-note",
    "median-depth",
    "depth-bars",
    "hour-chart",
    "hour-note",
    "table-count",
    "recent-events-body",
    "error-banner",
    "chart-tooltip",
    "sound-toggle",
    "toast-host",
  ];

  ids.forEach((id) => {
    elements[id] = document.getElementById(id);
  });
  elements.quickRangeButtons = Array.from(document.querySelectorAll("[data-range]"));
}

function initMap() {
  if (typeof L === "undefined") {
    elements["map-note"].textContent = "Map unavailable. The mapping library did not load.";
    return;
  }

  state.renderer = L.canvas({ padding: 0.35 });
  state.map = L.map("map", {
    zoomControl: false,
    preferCanvas: true,
    renderer: state.renderer,
    scrollWheelZoom: false,
  }).setView(PERU_VIEW.center, PERU_VIEW.zoom);

  L.control.zoom({ position: "topright" }).addTo(state.map);

  const tiles = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    maxZoom: 19,
  });
  tiles.on("tileerror", () => { document.getElementById("tile-warning").hidden = false; });
  tiles.on("loading", () => { document.getElementById("tile-warning").hidden = true; });
  tiles.addTo(state.map);

  state.markerLayer = L.layerGroup().addTo(state.map);
}

function bindEvents() {
  elements.quickRangeButtons.forEach((button) => {
    button.addEventListener("click", () => {
      state.activeRange = button.dataset.range || "ytd";
      syncQuickRangeButtons();
      applyQuickRange();
      applyFilters();
    });
  });

  elements["apply-filters"].addEventListener("click", () => {
    state.activeRange = "";
    syncQuickRangeButtons();
    applyFilters();
  });

  elements["reset-filters"].addEventListener("click", () => {
    state.activeRange = "ytd";
    syncQuickRangeButtons();
    elements["department-select"].value = "";
    applyQuickRange();
    applyFilters();
  });

  document.getElementById("fit-map").addEventListener("click", renderMap);
  elements["download-filtered"].addEventListener("click", downloadFilteredCsv);
  elements["sound-toggle"].addEventListener("click", toggleSoundAlerts);
}

function loadDashboard() {
  state.soundEnabled = loadSoundPreference();
  syncSoundToggle();
  elements["check-feed"].addEventListener("click", checkForLiveUpdates);
  window.addEventListener("online", checkForLiveUpdates);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) checkForLiveUpdates();
  });
  window.setInterval(checkForLiveUpdates, LIVE_MONITOR_INTERVAL_MS);
  checkForLiveUpdates();
}

async function checkForLiveUpdates() {
  if (state.liveCheckInFlight) return;
  state.liveCheckInFlight = true;
  elements["check-feed"].disabled = true;
  elements["check-feed"].textContent = "Checking…";
  renderFreshness();

  try {
    const previous = state.allRows[0];
    const { meta, rows } = await loadSnapshot();
    if (rows !== state.allRows) {
      ingestPublishedData(rows, meta, { preserveFilters: Boolean(previous) });
    } else {
      state.meta = meta;
    }
    state.checkedAt = Date.now();
    state.checkFailed = false;

    const latest = state.allRows[0];
    if (previous && latest.eventMs > previous.eventMs &&
        (latest.code || latest.objectid) !== (previous.code || previous.objectid)) {
      showLiveToast(latest);
      playAlertTone(latest);
    }
  } catch (error) {
    state.checkFailed = true;
    console.warn("Feed check failed", error);
  } finally {
    state.liveCheckInFlight = false;
    elements["check-feed"].disabled = false;
    elements["check-feed"].textContent = "Check now";
    renderFreshness();
  }
}

async function fetchPublished(url, timeout = 30000) {
  const response = await fetch(`${url}?v=${Date.now()}`, {
    cache: "no-store",
    signal: AbortSignal.timeout(timeout),
  });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response;
}

async function loadSnapshot() {
  if (!globalThis.location?.href?.startsWith("https://ifc-chalaco.github.io/peru-seismic-dashboard/")) {
    return readSnapshot(await (await fetchPublished(META_URL)).json(), DATA_URL);
  }

  // Compare the small manifests first. Never combine a CSV from one origin
  // with the other's metadata, and never roll a verified tab backwards.
  const candidates = await Promise.allSettled([META_URL, REPO_DATA + "dashboard_meta.json"].map(
    async url => {
      const meta = await (await fetchPublished(url, 8000)).json();
      if (!meta?.csv_sha256 || !(parseUtc(meta.last_run_utc) <= parseUtc(meta.generated_at_utc))) {
        throw new Error("Missing checksum or invalid heartbeat.");
      }
      return { url, meta, generated: parseUtc(meta.generated_at_utc) };
    }
  ));
  const snapshots = candidates.filter(c => c.status === "fulfilled")
    .map(c => c.value).sort((a, b) => b.generated - a.generated);
  for (const { url, meta } of snapshots) {
    try {
      return await readSnapshot(meta, url === META_URL ? DATA_URL : REPO_DATA + "earthquakes_live_curated.csv");
    } catch (error) {
      console.warn("Snapshot rejected", url, error);
    }
  }
  throw new Error("No verified dashboard snapshot available.");
}

async function readSnapshot(meta, dataUrl) {
  const generated = parseUtc(meta.generated_at_utc);
  if (!Number.isFinite(generated) || generated > Date.now() + 60000 ||
      generated < parseUtc(state.meta?.generated_at_utc) ||
      !Number.isInteger(meta.row_count) || meta.row_count < 1) {
    throw new Error("Invalid or older dashboard metadata.");
  }

  // A Pages rollout can briefly serve metadata and CSV from different commits.
  // Legacy snapshots are readable, but never certify a live heartbeat.
  const legacy = !("csv_sha256" in meta) && !("last_run_utc" in meta);
  if ((legacy && state.meta?.csv_sha256) || (!legacy && !/^[0-9a-f]{64}$/.test(meta.csv_sha256))) {
    throw new Error("Missing or invalid CSV checksum.");
  }
  const unchanged = legacy
    ? meta.generated_at_utc === state.meta?.generated_at_utc
    : meta.csv_sha256 === state.meta?.csv_sha256;
  let rows = state.allRows;
  if (!unchanged) {
    const bytes = await (await fetchPublished(dataUrl)).arrayBuffer();
    if (!legacy) {
      const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
      const hex = Array.from(hash, value => value.toString(16).padStart(2, "0")).join("");
      if (hex !== meta.csv_sha256) throw new Error("CSV and metadata are out of sync.");
    }
    const result = Papa.parse(new TextDecoder().decode(bytes), { header: true, skipEmptyLines: true });
    if (result.errors.length || result.meta.fields.join(",") !== CURATED_HEADER) {
      throw new Error("Invalid curated CSV.");
    }
    rows = result.data.map(parseRow).filter(Boolean).sort((a, b) => b.eventMs - a.eventMs);
  }
  if (rows.length !== meta.row_count || rows[0].event_ts_utc !== meta.latest_event?.event_ts_utc) {
    throw new Error("Published row count or latest event does not match.");
  }
  return { rows, meta };
}

function ingestPublishedData(rows, meta, options = {}) {
  const preserveFilters = Boolean(options.preserveFilters);
  const previousFilters = preserveFilters
    ? {
        startDate: elements["start-date"].value,
        endDate: elements["end-date"].value,
        department: elements["department-select"].value,
      }
    : null;

  state.allRows = enrichMissingDepartments(rows);
  state.meta = meta;

  hydrateMeta();
  populateFilterOptions(previousFilters?.department || "");
  syncQuickRangeButtons();

  if (state.activeRange) {
    applyQuickRange();
  } else if (preserveFilters && previousFilters) {
    elements["start-date"].value = clampIsoDate(previousFilters.startDate || elements["start-date"].min, elements["start-date"].min, elements["start-date"].max);
    elements["end-date"].value = clampIsoDate(previousFilters.endDate || elements["end-date"].max, elements["end-date"].min, elements["end-date"].max);
  } else {
    applyQuickRange();
  }

  applyFilters();
}

function parseRow(raw) {
  if (!raw || !raw.event_ts_utc) {
    return null;
  }

  const eventDateEt = String(raw.event_date_et || "").trim();
  const eventTimeEt = String(raw.event_time_et || "").trim();
  const eventTsEt = String(raw.event_ts_et || "").trim();
  const eventTsUtc = String(raw.event_ts_utc || "").trim();
  const eventMs = Number.isFinite(Date.parse(eventTsEt))
    ? Date.parse(eventTsEt)
    : Date.parse(eventTsUtc);

  if (!Number.isFinite(eventMs) || !eventDateEt) {
    return null;
  }

  const magnitud = parseNumber(raw.magnitud);
  // The historical catalog uses profundidad for kilometers; recent reports use it for a label.
  const reportedDepth = parseNumber(raw.prof);
  const alternateDepth = parseNumber(raw.profundidad);
  const prof = Number.isFinite(reportedDepth) ? reportedDepth : alternateDepth;
  const band = magnitudeBand(magnitud);
  const departmentKey = canonicalDepartment(raw.departamento) || inferDepartmentFromReference(raw.referencia);

  return {
    source: raw,
    objectid: String(raw.objectid || ""),
    code: String(raw.code || "").trim(),
    event_ts_et: eventTsEt,
    event_date_et: eventDateEt,
    event_time_et: eventTimeEt,
    event_ts_utc: eventTsUtc,
    lat: parseNumber(raw.lat),
    lon: parseNumber(raw.lon),
    magnitud,
    prof,
    profundidad: Number.isFinite(alternateDepth) ? "" : String(raw.profundidad || "").trim(),
    intensidad: String(raw.intensidad || "").trim(),
    departamento: formatDepartmentLabel(departmentKey),
    departamento_key: departmentKey,
    referencia: String(raw.referencia || "").trim(),
    ultimo: Number(raw.ultimo || 0),
    reporte: Number(raw.reporte || 0),
    ingested_at_utc: String(raw.ingested_at_utc || "").trim(),
    magnitudeBand: band.label,
    ragRating: band.rag,
    bandColor: band.color,
    eventMs,
    peruHour: +LIMA_HOUR.format(eventMs),
  };
}

function hydrateMeta() {
  const minDate = state.meta?.min_event_date_et || state.allRows.at(-1)?.event_date_et || "";
  const maxDate = state.meta?.max_event_date_et || state.allRows[0]?.event_date_et || "";
  elements["coverage-text"].textContent = minDate && maxDate ? `${minDate} to ${maxDate}` : "Coverage unavailable";
  elements["row-count"].textContent = formatNumber(state.allRows.length);

  elements["start-date"].min = minDate;
  elements["start-date"].max = maxDate;
  elements["end-date"].min = minDate;
  elements["end-date"].max = maxDate;
}

function populateFilterOptions(selectedDepartment = "") {
  const departments =
    state.meta?.departments?.map(canonicalDepartment).map(formatDepartmentLabel).filter(Boolean) ||
    Array.from(new Set(state.allRows.map((row) => row.departamento).filter(Boolean)));

  const unique = Array.from(new Set(departments)).sort((left, right) => left.localeCompare(right));
  const select = elements["department-select"];
  select.innerHTML = '<option value="">All departments</option>';

  unique.forEach((department) => {
    const option = document.createElement("option");
    option.value = department;
    option.textContent = department;
    select.appendChild(option);
  });

  select.value = unique.includes(selectedDepartment) ? selectedDepartment : "";
}

function applyQuickRange() {
  const minDate = elements["start-date"].min;
  const maxDate = elements["end-date"].max;
  if (!minDate || !maxDate) {
    return;
  }

  let startDate = minDate;
  let endDate = maxDate;

  if (state.activeRange === "all") {
    startDate = minDate;
  } else if (state.activeRange === "ytd") {
    startDate = `${maxDate.slice(0, 4)}-01-01`;
    if (startDate < minDate) {
      startDate = minDate;
    }
  } else {
    const days = Number(state.activeRange || 30);
    if (Number.isFinite(days) && days > 0) {
      startDate = shiftIsoDate(maxDate, -(days - 1));
      if (startDate < minDate) {
        startDate = minDate;
      }
    }
  }

  elements["start-date"].value = startDate;
  elements["end-date"].value = endDate;
}

function applyFilters() {
  clearError();

  if (!state.meta) return;
  const from = elements["start-date"];
  const to = elements["end-date"];
  let startDate = clampIsoDate(from.value || from.min, from.min, from.max);
  let endDate = clampIsoDate(to.value || to.max, to.min, to.max);

  if (startDate && endDate && startDate > endDate) {
    [startDate, endDate] = [endDate, startDate];
  }
  from.value = startDate;
  to.value = endDate;
  state.range = { startDate, endDate };
  const department = elements["department-select"].value;

  state.scopedRows = state.allRows.filter((row) => {
    if (department && row.departamento !== department) {
      return false;
    }
    return true;
  });

  state.filteredRows = state.scopedRows.filter((row) => {
    if (startDate && row.event_date_et < startDate) {
      return false;
    }
    if (endDate && row.event_date_et > endDate) {
      return false;
    }
    return true;
  });

  updateFilterSummary(startDate, endDate, department);
  renderSummaryCards(state.scopedRows);
  renderSparks(state.scopedRows);
  renderMagnitudeBands(state.filteredRows);
  state.analytics = summarizeActivity(state.filteredRows, startDate, endDate);
  renderActivityDetails(state.analytics);
  renderCharts();
  renderRegions(state.filteredRows);
  renderMap();
  renderRecentEvents();
}

function renderCharts() {
  const { startDate, endDate } = state.range;
  renderOccurrenceSeries(state.filteredRows, startDate, endDate);
  renderMonthYearSeries(state.scopedRows);
  renderScatterPlot(state.filteredRows);
  drawActivityBars(elements["peak-chart"], state.analytics.peaks, true);
  drawActivityBars(elements["hour-chart"], state.analytics.hours, false);
}

function renderSummaryCards(rows) {
  const todayEt = currentEtDate();
  const currentYear = todayEt.slice(0, 4);
  const yearRows = rows.filter((row) => row.event_date_et.startsWith(`${currentYear}-`));
  const todayRows = rows.filter((row) => row.event_date_et === todayEt);
  const yearMax = strongestRow(yearRows);
  const todayMax = strongestRow(todayRows);
  const avgYearDepth = average(yearRows.map(row => row.prof));

  elements["summary-year-count"].textContent = formatNumber(yearRows.length);
  elements["summary-year-count-note"].textContent = `${currentYear} · Monthly counts`;
  elements["summary-year-max"].textContent = yearMax ? `M ${yearMax.magnitud.toFixed(1)}` : yearRows.length ? "No data" : "No events";
  elements["summary-year-max-note"].textContent = yearMax
    ? `${yearMax.departamento || "Unknown"} · ${shortDateLabel(yearMax.event_date_et)}`
    : yearRows.length ? "No known magnitudes" : `No ${currentYear} event in scope`;
  elements["summary-year-depth"].textContent = avgYearDepth === null ? "No data" : `${avgYearDepth.toFixed(1)} km`;
  elements["summary-year-depth-note"].textContent = avgYearDepth === null ? "No depth records this year" : `${currentYear} · Monthly means`;
  const uncertain = feedStatus(state.meta, state.checkFailed).status !== "Current";
  const noEvents = uncertain ? "Unconfirmed" : "No events";
  elements["summary-today-count"].textContent = uncertain && !todayRows.length ? "—" : formatNumber(todayRows.length);
  elements["summary-today-count-note"].textContent = uncertain ? "Data may be incomplete" : `Date: ${formatTemporalLabel(todayEt)}`;
  elements["summary-today-max"].textContent = todayMax ? `M ${todayMax.magnitud.toFixed(1)}` : todayRows.length ? "No data" : noEvents;
  elements["summary-today-max-note"].textContent = todayMax ? `${todayMax.departamento || "Unknown"} · ${todayMax.event_time_et.slice(0, 5)}` : formatTemporalLabel(todayEt);
}

function renderMagnitudeBands(rows) {
  const quantities = new Map();
  for (const row of rows) quantities.set(row.magnitudeBand, (quantities.get(row.magnitudeBand) || 0) + 1);
  const bands = [...MAG_BANDS];
  if (quantities.has("Unknown")) bands.push(magnitudeBand(NaN));
  elements["band-note"].textContent = rows.length ? "Count and share of selected events" : "No events in this range";
  elements["band-chart"].innerHTML = !rows.length ? "" : bands.map(band => {
    const n = quantities.get(band.label) || 0;
    const share = 100 * n / rows.length;
    return `<div class="band-row">
      <span class="band-name"><i style="background:${band.color}"></i>${band.label}</span>
      <div class="bar"><span style="width:${share}%;background:${band.color}"></span></div>
      <strong>${formatNumber(n)}</strong>
      <span class="band-share">${n && share < 0.1 ? "&lt;0.1" : share.toFixed(1)}%</span>
    </div>`;
  }).join("");
}

function renderRegions(rows) {
  const counts = new Map();
  for (const row of rows) {
    const region = row.departamento || "Unknown";
    counts.set(region, (counts.get(region) || 0) + 1);
  }
  const ranked = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 12);
  const inferred = rows.filter(row => row.departamento_key && !row.source.departamento?.trim()).length;
  const note = inferred ? ` · ${formatNumber(inferred)} region labels inferred` : "";
  elements["region-note"].textContent = rows.length
    ? `${ranked.length} of ${counts.size} regions · ${eventCount(rows.length)}${note}`
    : "No regions in the selected range";
  elements.regions.innerHTML = ranked.map(([name, count]) =>
    `<div class="region-row"><span>${escapeHtml(name)}</span>
      <div class="bar"><span style="width:${100 * count / ranked[0][1]}%"></span></div>
      <strong>${formatNumber(count)}</strong></div>`).join("");
}

function renderOccurrenceSeries(rows, startDate, endDate) {
  // Include the prior six days, even when they sit outside the visible window.
  const first = shiftIsoDate(startDate, -6);
  const history = buildDailyBuckets(state.scopedRows, first, endDate);
  const daily = history.slice(6);
  const rolling = buildRollingAverageSeries(history, 7).slice(6);
  for (let i = 0; i < daily.length; i++) {
    if (history[i].label >= elements["start-date"].min) daily[i].mean = rolling[i].value;
  }
  elements["occurrence-note"].textContent = eventCount(rows.length);
  drawLineChart(elements["occurrence-chart"], daily, "#78acff");
}

function renderMonthYearSeries(rows) {
  const months = buildRollingMonthBuckets(rows, 24);
  const years = buildYearBuckets(rows);
  drawLineChart(elements["month-chart"], months, "#69e0c2");
  drawLineChart(elements["year-chart"], years, "#78acff");
  elements["month-note"].textContent = months.length
    ? `24 months through ${formatTemporalLabel(months.at(-1).label)} · Last month may be partial` : "No monthly history";
  elements["year-note"].textContent = years.length
    ? `${years[0].label} – ${years.at(-1).label} · Last year may be partial` : "No yearly history";
}

function renderScatterPlot(rows) {
  const valid = rows.filter(row => Number.isFinite(row.magnitud) && Number.isFinite(row.prof) && row.prof >= 0);
  const points = sampleRows(valid, SCATTER_LIMIT);
  const labels = new Set(points.map(row => row.magnitudeBand));
  elements["scatter-legend"].innerHTML = MAG_BANDS.filter(b => labels.has(b.label))
    .map(b => `<span><i style="background:${b.color}"></i>${b.label}</span>`).join("");
  elements["scatter-note"].textContent = valid.length > points.length
    ? `${formatNumber(points.length)} of ${eventCount(valid.length)} sampled`
    : `${eventCount(valid.length)} with known magnitude and depth`;
  drawScatterPlot(elements["scatter-chart"], points);
  drawDepthHeatmap(elements["depth-heatmap-chart"], buildDepthMagnitudeHeatmap(valid));
}

function renderSparks(rows) {
  const today = currentEtDate();
  const year = today.slice(0, 4);
  const latest = state.meta?.generated_at_et || "";
  const last = latest.startsWith(year) ? Math.min(+today.slice(5, 7), +latest.slice(5, 7)) : 0;
  const monthly = Array.from({ length: last }, () => []);
  for (const row of rows) {
    if (row.event_date_et.startsWith(year)) monthly[+row.event_date_et.slice(5, 7) - 1]?.push(row);
  }
  const values = {
    count: monthly.map(month => month.length),
    max: monthly.map(month => strongestRow(month)?.magnitud ?? null),
    depth: monthly.map(month => average(month.map(row => row.prof))),
  };
  for (const [key, series] of Object.entries(values)) {
    const svg = document.getElementById("spark-" + key);
    clearSvg(svg);
    if (!series.length) continue;
    const max = Math.max(...series.filter(Number.isFinite), 1);
    const x = i => series.length === 1 ? 120 : 240 * i / (series.length - 1);
    const y = v => 41 - v / max * 36;
    const fill = gradient(svg, "currentColor");
    svg.appendChild(svgNode("title", {}, series.map((v, i) =>
      `${shortMonthLabel(year + "-" + (i + 1))}: ${Number.isFinite(v) ? +v.toFixed(1) : "—"}`).join(" · ")));
    let segment = [];
    series.forEach((v, i) => {
      if (!Number.isFinite(v)) return;
      segment.push([x(i), y(v)]);
      if (Number.isFinite(series[i + 1])) return;
      if (segment.length === 1) {
        svg.appendChild(svgNode("circle", { cx: x(i), cy: y(v), r: 2, fill: "currentColor" }));
      } else {
        plotArea(svg, segment, 44, "currentColor", fill);
      }
      segment = [];
    });
  }
}

function summarizeActivity(rows, startDate, endDate) {
  const span = (Date.parse(endDate) - Date.parse(startDate)) / 86400000 + 1;
  const unit = span <= 31 ? "Day" : span <= 150 ? "Week" : span <= 900 ? "Month" : "Year";
  const peaks = [];
  for (let day = startDate; day <= endDate;) {
    const next = unit === "Day" ? shiftIsoDate(day, 1) : unit === "Week" ? shiftIsoDate(day, 7)
      : unit === "Month" ? shiftMonth(day.slice(0, 7) + "-01", 1) : (+day.slice(0, 4) + 1) + "-01-01";
    const end = next > endDate ? endDate : shiftIsoDate(next, -1);
    const label = unit === "Month" ? shortMonthLabel(day.slice(0, 7)) :
      unit === "Year" ? day.slice(0, 4) : shortDateLabel(day);
    peaks.push({ label, start: day, end, value: null, event: null, count: 0 });
    day = next;
  }
  const hours = Array.from({ length: 24 }, (_, i) => ({
    label: String(i).padStart(2, "0"), value: 0,
  }));
  const depths = [];
  const depthCounts = DEPTH_BINS.map(() => 0);
  const ranked = [];
  // The verified snapshot is newest first. Walk the time buckets just once.
  let index = peaks.length - 1;
  for (const row of rows) {
    while (index > 0 && row.event_date_et < peaks[index].start) index--;
    const peak = peaks[index];
    peak.count++;
    if (Number.isFinite(row.magnitud)) {
      ranked.push(row);
      if (!peak.event || row.magnitud > peak.value) {
        peak.event = row;
        peak.value = row.magnitud;
      }
    }
    if (Number.isFinite(row.prof) && row.prof >= 0) {
      depths.push(row.prof);
      depthCounts[DEPTH_BINS.findIndex(bin => row.prof < bin.max)]++;
    }
    if (Number.isInteger(row.peruHour) && hours[row.peruHour]) hours[row.peruHour].value++;
  }
  depths.sort((a, b) => a - b);
  ranked.sort((a, b) => b.magnitud - a.magnitud || b.eventMs - a.eventMs);
  const mid = Math.floor(depths.length / 2);
  const median = !depths.length ? null : depths.length % 2 ? depths[mid] : (depths[mid - 1] + depths[mid]) / 2;
  return {
    unit, peaks, hours, depthCounts, median, depthTotal: depths.length, total: rows.length,
    magnitudeTotal: ranked.length, aboveFive: ranked.filter(row => row.magnitud >= 5).length,
    strongest: ranked.slice(0, 5),
  };
}

function renderActivityDetails(data) {
  const { total, depthTotal, median, magnitudeTotal } = data;
  const unitLabel = { Day: "Daily", Week: "7-day", Month: "Monthly", Year: "Annual" }[data.unit];
  elements["peak-count"].textContent = magnitudeTotal ? `${formatNumber(data.aboveFive)} at M5+` : "";
  elements["peak-note"].textContent = magnitudeTotal
    ? `${unitLabel} peaks · ${formatNumber(magnitudeTotal)} known magnitude${magnitudeTotal === 1 ? "" : "s"} · Gaps have no recorded magnitude`
    : "No known magnitudes in this selection";
  elements["strongest-note"].textContent = !magnitudeTotal ? "No events with a known magnitude"
    : state.map ? "Select an earthquake to locate its epicenter" : "Map unavailable";
  const list = elements["strongest-events"];
  list.replaceChildren();
  data.strongest.forEach(row => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "event-link";
    button.innerHTML = `<b>M ${row.magnitud.toFixed(1)}</b><span>${escapeHtml(displayRegion(row))}
      <small>${formatTemporalLabel(row.event_date_et)} · ${escapeHtml(row.event_time_et)} ET</small></span>`;
    button.disabled = !state.map || !validEpicenter(row);
    if (!button.disabled) {
      button.insertAdjacentHTML("beforeend", '<span aria-hidden="true">↗</span>');
      button.onclick = () => locateEvent(row);
    }
    list.appendChild(button);
  });
  elements["median-depth"].textContent = median === null ? "" : `Median ${+median.toFixed(1)} km`;
  elements["depth-note"].textContent = depthTotal
    ? `Share of ${eventCount(depthTotal)} with known depth` : "No known depths in this selection";
  elements["depth-bars"].innerHTML = !depthTotal ? "" : DEPTH_BINS.map((bin, i) => {
    const n = data.depthCounts[i];
    const share = n * 100 / depthTotal;
    const label = Number.isFinite(bin.max) ? `${bin.min}–&lt;${bin.max} km` : bin.label;
    return `<div class="band-row">
      <span>${label}</span><div class="bar"><span style="width:${share}%"></span></div>
      <strong>${formatNumber(n)}</strong>
      <span class="band-share">${n && share < .1 ? "&lt;0.1" : share.toFixed(1)}%</span>
    </div>`;
  }).join("");
  elements["hour-note"].textContent = total
    ? `${eventCount(total)} · Lima time (24 h) · Selected dates in ET` : "No events in this selection";
}

function drawActivityBars(svg, series, isPeak) {
  const box = frame(svg, 38, 31);
  const max = Math.max(0, ...series.map(p => p.value ?? 0));
  if (isPeak ? !series.some(p => p.event) : !max) {
    svg.appendChild(emptyText(svg, isPeak ? "No magnitude data" : "No recorded events"));
    return;
  }
  const steps = isPeak ? 4 : Math.min(max, 4);
  const upper = isPeak ? Math.max(8, Math.ceil(max / 4) * 4) : Math.ceil(max / steps) * steps;
  const y = drawGrid(svg, box, upper, steps);
  const width = box.right - box.left;
  const step = width / series.length;
  const barWidth = Math.min(42, step * .7);
  const indices = buildTickIndices(series.length, Math.max(2, Math.floor(width / (isPeak ? 77 : 38))));
  series.forEach((p, i) => {
    const cx = box.left + (i + .5) * step;
    if (indices.includes(i)) {
      const anchor = step >= (isPeak ? 52 : 20) ? "middle"
        : i === 0 ? "start" : i === series.length - 1 ? "end" : "middle";
      tick(svg, cx, box.h - 6, p.label, anchor);
    }
    const title = !isPeak ? p.label + ":00 – " + p.label + ":59 · Peru"
      : p.start === p.end ? formatTemporalLabel(p.start)
      : formatTemporalLabel(p.start) + " – " + formatTemporalLabel(p.end);
    const n = isPeak ? p.count : p.value;
    const count = eventCount(n);
    const description = !isPeak ? count : p.event
      ? `Peak M ${p.value.toFixed(1)} · ${count} · ${escapeHtml(displayRegion(p.event))}`
      : n ? "Magnitude unavailable" : "No events";
    const clickable = isPeak && state.map && p.event && validEpicenter(p.event);
    const mark = svgNode("g", {
      role: clickable ? "button" : "img", tabindex: 0,
      "aria-label": title + ": " + description + (clickable ? ". Show on map" : ""),
      class: "activity-mark",
    });
    mark.appendChild(svgNode("rect", {
      x: box.left + step * i, y: box.top, width: step, height: box.bottom - box.top,
      fill: "transparent", class: "bar-target",
    }));
    if (p.value !== null) {
      const top = y(p.value);
      mark.appendChild(svgNode("rect", {
        x: cx - barWidth / 2, y: top, width: barWidth, height: box.bottom - top,
        rx: Math.min(3, barWidth / 4), fill: isPeak ? "#ffba77" : "#84adff",
      }));
    }
    const show = event => showTooltip(event, tooltipMarkup(title, description));
    attachTooltip(mark, show);
    mark.onfocus = () => {
      const rect = svg.getBoundingClientRect();
      show({ clientX: rect.left + cx, clientY: rect.top + y(p.value || 0) });
    };
    if (clickable) {
      mark.onclick = () => locateEvent(p.event);
      mark.onkeydown = event => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          locateEvent(p.event);
        }
      };
    }
    svg.appendChild(mark);
  });
}

// Broad Peru catalog envelope, including offshore and neighboring-country reports.
// Do not swap axes, clamp to a border or substitute an inferred department center.
function validEpicenter({ lat, lon }) {
  return Number.isFinite(lat) && Number.isFinite(lon) &&
    lat >= -30 && lat <= 5 && lon >= -90 && lon <= -60;
}

function displayRegion(row) {
  if (!row.departamento) return "Unknown";
  return row.source.departamento?.trim() ? row.departamento : row.departamento + " (inferred)";
}

function coordinateLabel(row) {
  return validEpicenter(row) ? `${row.lat}°, ${row.lon}°` : "Unavailable";
}

function locateEvent(row) {
  if (!state.map || !validEpicenter(row)) return;
  hideTooltip();
  const position = [row.lat, row.lon];
  state.map.setView(position, 8, { animate: false });
  if (state.focusMarker) state.markerLayer.removeLayer(state.focusMarker);
  state.focusMarker = L.circleMarker(position, {
    renderer: state.renderer, radius: 10, color: "#ffffff",
    weight: 2, fillColor: row.bandColor, fillOpacity: .95,
  }).addTo(state.markerLayer);
  state.focusMarker.bindPopup(buildPopupMarkup(row), { maxWidth: 265 }).openPopup();
  const map = document.getElementById("map");
  map.focus({ preventScroll: true });
  map.scrollIntoView({ block: "center" });
}

function renderMap() {
  if (!state.map || !state.markerLayer) {
    return;
  }

  state.map.invalidateSize();
  state.map.closePopup();
  state.markerLayer.clearLayers();
  state.focusMarker = null;
  const mappableRows = state.filteredRows.filter(validEpicenter);
  const omitted = state.filteredRows.length - mappableRows.length;

  if (!mappableRows.length) {
    elements["map-note"].textContent = omitted
      ? `No usable coordinates for ${eventCount(omitted)}` : "No events match the current filter.";
    state.map.setView(PERU_VIEW.center, PERU_VIEW.zoom);
    return;
  }

  const displayRows = mappableRows.slice(0, MAP_LIMIT);
  const bounds = [];

  displayRows.slice().reverse().forEach((row) => {
    const marker = L.circleMarker([row.lat, row.lon], {
      renderer: state.renderer,
      radius: markerRadius(row.magnitud),
      weight: 0.8,
      color: "#17313e",
      fillColor: row.bandColor,
      fillOpacity: 0.78,
    });
    marker.bindPopup(buildPopupMarkup(row), { maxWidth: 265 });
    marker.addTo(state.markerLayer);
    bounds.push([row.lat, row.lon]);
  });

  if (bounds.length > 1) {
    state.map.fitBounds(bounds, { padding: [16, 16], maxZoom: 9 });
  } else {
    state.map.setView(bounds[0], 7);
  }

  elements["map-note"].textContent =
    displayRows.length < mappableRows.length
      ? `Showing the most recent ${formatNumber(displayRows.length)} mapped events out of ${formatNumber(mappableRows.length)} valid coordinates.`
      : mappableRows.length === 1 ? "1 mapped event matches the current filter."
      : `${formatNumber(mappableRows.length)} mapped events match the current filter.`;
  if (omitted) elements["map-note"].textContent += ` ${formatNumber(omitted)} missing or outside the catalog area.`;
}

function renderRecentEvents() {
  const tbody = elements["recent-events-body"];
  tbody.innerHTML = "";

  if (!state.filteredRows.length) {
    tbody.innerHTML = '<tr><td colspan="8">No events match the current filter.</td></tr>';
    elements["table-count"].textContent = "0 rows";
    return;
  }

  const rows = state.filteredRows.slice(0, TABLE_LIMIT);
  rows.forEach((row) => {
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td><span class="code-pill">${escapeHtml(row.code || "Unknown")}</span></td>
      <td>${escapeHtml(row.event_date_et)}<br /><span class="muted-text">${escapeHtml(row.event_time_et || "--")} ET</span></td>
      <td>${Number.isFinite(row.magnitud) ? `M ${row.magnitud.toFixed(1)}` : "--"}</td>
      <td>${Number.isFinite(row.prof) ? `${row.prof} km` : "--"}</td>
      <td><span class="band-inline"><span class="band-inline-dot" style="background:${row.bandColor}"></span>${escapeHtml(row.magnitudeBand)}</span></td>
      <td>${escapeHtml(displayRegion(row))}</td>
      <td class="coordinates">${coordinateLabel(row)}</td>
      <td>${escapeHtml(row.referencia || "--")}</td>
    `;
    if (state.map && validEpicenter(row)) {
      const location = document.createElement("button");
      location.type = "button";
      location.textContent = coordinateLabel(row);
      location.setAttribute("aria-label", `Show ${row.code || row.event_ts_utc} on map: ${coordinateLabel(row)}`);
      location.onclick = () => locateEvent(row);
      tr.querySelector(".coordinates").replaceChildren(location);
    }
    tbody.appendChild(tr);
  });

  elements["table-count"].textContent = `Showing ${eventCount(rows.length)} · Most recent first`;
}

function updateFilterSummary(startDate, endDate, department) {
  const scope = department || "All departments";
  elements["scope-name"].textContent = scope;
  elements["filter-summary"].textContent = `${formatTemporalLabel(startDate)} – ${formatTemporalLabel(endDate)} · ${scope}`;
}

function loadSoundPreference() {
  try {
    return window.localStorage.getItem(SOUND_STORAGE_KEY) === "true";
  } catch (error) {
    console.warn("Could not load sound preference", error);
    return false;
  }
}

function persistSoundPreference() {
  try {
    window.localStorage.setItem(SOUND_STORAGE_KEY, String(state.soundEnabled));
  } catch (error) {
    console.warn("Could not persist sound preference", error);
  }
}

function syncSoundToggle() {
  const button = elements["sound-toggle"];
  if (!button) {
    return;
  }
  button.setAttribute("aria-pressed", String(state.soundEnabled));
  button.textContent = state.soundEnabled ? "Alert sound on" : "Alert sound off";
}

function toggleSoundAlerts() {
  state.soundEnabled = !state.soundEnabled;
  persistSoundPreference();
  syncSoundToggle();

  if (state.soundEnabled) {
    ensureAudioContext();
    playAlertTone({
      ragRating: "Green",
      bandColor: "#55b97f",
    }, { preview: true });
  }
}

function syncQuickRangeButtons() {
  elements.quickRangeButtons.forEach((button) => {
    button.classList.toggle("active", button.dataset.range === state.activeRange);
    button.setAttribute("aria-pressed", String(button.dataset.range === state.activeRange));
  });
}

function downloadFilteredCsv() {
  if (!state.filteredRows.length) {
    showError("There are no filtered rows to download.");
    return;
  }

  // Keep the original fields, not inferred regions or display-only depth conversions.
  const csv = Papa.unparse(state.filteredRows.map(row => row.source), { columns: CURATED_HEADER.split(",") });

  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "peru_seismic_filtered.csv";
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function magnitudeBand(magnitude) {
  if (!Number.isFinite(magnitude)) {
    return { label: "Unknown", color: "#7c8b95", rag: "Unknown" };
  }

  for (const band of MAG_BANDS) {
    if (magnitude < band.maxExclusive) {
      return band;
    }
  }
  return MAG_BANDS[MAG_BANDS.length - 1];
}

function buildPopupMarkup(row) {
  return `
    <div class="map-popup">
      <strong>${escapeHtml(row.code || "Historical event")} · ${Number.isFinite(row.magnitud) ? `M ${row.magnitud.toFixed(1)}` : "Magnitude unavailable"}</strong>
      <div>${escapeHtml(row.referencia || displayRegion(row))}</div>
      <div class="map-coords">Lat, lon: ${coordinateLabel(row)}</div>
      <div class="meta-line">${escapeHtml(row.event_date_et)} ${escapeHtml(row.event_time_et || "--")} ET</div>
      <div class="meta-line">${escapeHtml(row.magnitudeBand)} · ${escapeHtml(row.ragRating)} · Depth ${Number.isFinite(row.prof) ? `${row.prof} km` : "--"}</div>
    </div>
  `;
}

function buildDailyBuckets(rows, startDate, endDate) {
  const counts = new Map();
  rows.forEach((row) => {
    counts.set(row.event_date_et, (counts.get(row.event_date_et) || 0) + 1);
  });

  const output = [];
  if (!startDate || !endDate) return output;
  let cursor = startDate;
  while (cursor <= endDate) {
    output.push({
      label: cursor,
      value: counts.get(cursor) || 0,
    });
    cursor = shiftIsoDate(cursor, 1);
  }
  return output;
}

function buildRollingMonthBuckets(rows, monthWindow) {
  if (!rows.length) {
    return [];
  }

  const counts = new Map();
  rows.forEach((row) => {
    const key = row.event_date_et.slice(0, 7);
    counts.set(key, (counts.get(key) || 0) + 1);
  });

  const maxMonth = rows[0].event_date_et.slice(0, 7);
  let cursor = `${maxMonth}-01`;
  for (let step = 1; step < monthWindow; step += 1) {
    cursor = shiftMonth(cursor, -1);
  }

  const output = [];
  for (let step = 0; step < monthWindow; step += 1) {
    const key = cursor.slice(0, 7);
    output.push({
      label: key,
      shortLabel: shortMonthLabel(key),
      value: counts.get(key) || 0,
    });
    cursor = shiftMonth(cursor, 1);
  }
  return output;
}

function buildRollingAverageSeries(series, windowSize) {
  if (!series.length) {
    return [];
  }
  return series.map((point, index) => {
    const start = Math.max(0, index - windowSize + 1);
    const window = series.slice(start, index + 1);
    const average = window.reduce((sum, item) => sum + item.value, 0) / window.length;
    return {
      ...point,
      value: average,
    };
  });
}

function buildDepthMagnitudeHeatmap(rows) {
  const depthBins = DEPTH_BINS;
  const magnitudeBins = MAG_BANDS;

  const cells = depthBins.map((depthBin) =>
    magnitudeBins.map((magnitudeBin) => ({
      depthLabel: depthBin.label,
      magnitudeLabel: magnitudeBin.label,
      count: 0,
    }))
  );

  rows.forEach((row) => {
    const depthIndex = depthBins.findIndex((bin) => row.prof >= bin.min && row.prof < bin.max);
    const magnitudeIndex = MAG_BANDS.findIndex((band) => row.magnitud < band.maxExclusive);
    if (depthIndex === -1 || magnitudeIndex === -1) {
      return;
    }
    cells[depthIndex][magnitudeIndex].count += 1;
  });

  const totalCount = rows.length;
  cells.forEach((row) => {
    const rowTotal = row.reduce((sum, cell) => sum + cell.count, 0);
    row.forEach((cell) => {
      cell.rowTotal = rowTotal;
      cell.rowShare = rowTotal ? cell.count / rowTotal : 0;
      cell.totalShare = totalCount ? cell.count / totalCount : 0;
    });
  });
  return { depthBins, magnitudeBins, cells, totalCount };
}

function buildYearBuckets(rows) {
  if (!rows.length) {
    return [];
  }

  const counts = new Map();
  rows.forEach((row) => {
    const key = row.event_date_et.slice(0, 4);
    counts.set(key, (counts.get(key) || 0) + 1);
  });

  const minYear = Number(rows.at(-1).event_date_et.slice(0, 4));
  const maxYear = Number(rows[0].event_date_et.slice(0, 4));
  const output = [];
  for (let year = minYear; year <= maxYear; year += 1) {
    const key = String(year);
    output.push({
      label: key,
      shortLabel: key,
      value: counts.get(key) || 0,
    });
  }
  return output;
}

function gradient(svg, color) {
  const id = svg.id + "-fill";
  const grad = svgNode("linearGradient", { id, x1: 0, y1: 0, x2: 0, y2: 1 });
  for (const [offset, alpha] of [[0, .39], [1, .02]]) {
    grad.appendChild(svgNode("stop", { offset, "stop-color": color, "stop-opacity": alpha }));
  }
  svg.appendChild(grad);
  return "url(#" + id + ")";
}

function plotArea(svg, points, bottom, color, fill) {
  const line = points.join(" ");
  svg.appendChild(svgNode("polygon", { points: `${points[0][0]},${bottom} ${line} ${points.at(-1)[0]},${bottom}`, fill }));
  svg.appendChild(svgNode("polyline", {
    points: line, fill: "none", stroke: color, "stroke-width": 2, "stroke-linejoin": "round",
    "vector-effect": "non-scaling-stroke",
  }));
}

function frame(svg, left, bottom) {
  clearSvg(svg);
  const w = Math.max(200, svg.clientWidth);
  const h = svg.clientHeight || 260;
  svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
  return { w, h, left, right: w - 16, top: 16, bottom: h - bottom };
}

function tick(svg, x, y, text, anchor = "middle") {
  svg.appendChild(svgNode("text", { x, y, class: "axis-text", "text-anchor": anchor }, String(text)));
}

function drawGrid(svg, box, max, steps) {
  const y = value => box.bottom - (box.bottom - box.top) * value / max;
  for (let i = 0; i <= steps; i++) {
    const value = max * i / steps;
    svg.appendChild(svgNode("line", {
      x1: box.left, x2: box.right, y1: y(value), y2: y(value), class: "grid-line",
    }));
    tick(svg, box.left - 9, y(value) + 4, formatNumber(value), "end");
  }
  return y;
}

function drawLineChart(svg, series, color) {
  const box = frame(svg, 42, 30);
  if (!series.length) {
    svg.appendChild(emptyText(svg, "No events available"));
    return;
  }
  const max = Math.max(1, ...series.map(p => Math.max(p.value, p.mean || 0)));
  const steps = Math.min(4, Math.ceil(max));
  const upper = Math.ceil(max / steps) * steps;
  const y = drawGrid(svg, box, upper, steps);
  const width = box.right - box.left;
  const x = index => box.left + width * (series.length > 1 ? index / (series.length - 1) : .5);
  const points = series.map((p, i) => [x(i), y(p.value)]);
  plotArea(svg, points, box.bottom, color, gradient(svg, color));
  if (series.length <= 32) {
    for (const [cx, cy] of points) svg.appendChild(svgNode("circle", { cx, cy, fill: color, r: 3 }));
  }
  const means = series.flatMap((p, i) => Number.isFinite(p.mean) ? [[x(i), y(p.mean)]] : []);
  if (means.length === 1) {
    svg.appendChild(svgNode("circle", { cx: means[0][0], cy: means[0][1], r: 3, fill: "#ffba77" }));
  } else if (means.length) {
    svg.appendChild(svgNode("polyline", { points: means.join(" "), stroke: "#ffba77",
      "stroke-width": 2.4, "stroke-linejoin": "round", fill: "none" }));
  }
  const longSpan = series.length > 365;
  const ticks = buildTickIndices(series.length, Math.min(10, Math.floor(width / (longSpan ? 106 : 78))));
  for (const i of ticks) {
    const p = series[i];
    const label = p.shortLabel || (longSpan ? formatTemporalLabel(p.label) : shortDateLabel(p.label));
    const anchor = series.length === 1 ? "middle" : i === 0 ? "start" : i === series.length - 1 ? "end" : "middle";
    tick(svg, x(i), box.h - 6, label, anchor);
  }
  // One pointer target per chart, including the 60+ year daily series.
  const guide = svgNode("line", { y1: box.top, y2: box.bottom, stroke: "#cedffd", opacity: 0 });
  const dot = svgNode("circle", { r: 4.5, fill: color, stroke: "white", opacity: 0 });
  const hit = svgNode("rect", {
    x: box.left, y: 0, width, height: box.bottom + 6, fill: "transparent",
    class: "chart-hit-area", tabindex: 0, role: "slider", "aria-label": svg.getAttribute("aria-label"),
    "aria-valuemin": 0, "aria-valuemax": series.length - 1,
  });
  svg.append(guide, dot, hit);
  let index = series.length - 1;
  const describe = i => {
    const p = series[i];
    const mean = Number.isFinite(p.mean) ? ` · 7-day mean: ${p.mean.toFixed(2)}` : "";
    const details = `${formatNumber(p.value)} event${p.value === 1 ? "" : "s"}${mean}`;
    const date = formatTemporalLabel(p.label);
    hit.setAttribute("aria-valuenow", i);
    hit.setAttribute("aria-valuetext", date + ": " + details);
    return tooltipMarkup(date, details);
  };
  describe(index);
  function select(i) {
    index = Math.max(0, Math.min(series.length - 1, i));
    const [cx, cy] = points[index];
    guide.setAttribute("x1", cx);
    guide.setAttribute("x2", cx);
    dot.setAttribute("cx", cx);
    dot.setAttribute("cy", cy);
    for (const item of [guide, dot]) item.setAttribute("opacity", 1);
    const rect = svg.getBoundingClientRect();
    showTooltip({ clientX: rect.left + cx, clientY: rect.top + cy }, describe(index));
  }
  function clear() {
    for (const item of [guide, dot]) item.setAttribute("opacity", 0);
    hideTooltip();
  }
  hit.onpointermove = hit.onpointerdown = event => {
    const ratio = (event.clientX - hit.getBoundingClientRect().left) / width;
    select(Math.round(ratio * (series.length - 1)));
  };
  hit.onfocus = () => select(index);
  hit.onkeydown = event => {
    if (event.key === "Escape") return clear();
    const next = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: series.length - 1 };
    if (Object.hasOwn(next, event.key)) {
      event.preventDefault();
      select(next[event.key]);
    }
  };
  hit.onpointerleave = hit.onblur = clear;
}

function drawScatterPlot(svg, rows) {
  const box = frame(svg, 38, 48);
  if (!rows.length) {
    svg.appendChild(emptyText(svg, "No depth and magnitude pairs"));
    return;
  }
  const steps = box.w < 400 ? 3 : 5;
  const maxDepth = Math.max(steps * 10, niceCeiling(Math.max(...rows.map(row => row.prof)), steps * 10));
  const maxMagnitude = Math.max(4, Math.ceil(Math.max(...rows.map(row => row.magnitud))));
  const x = depth => box.left + (box.right - box.left) * depth / maxDepth;
  const y = drawGrid(svg, box, maxMagnitude, maxMagnitude);
  for (let i = 0; i <= steps; i++) {
    const depth = maxDepth * i / steps;
    tick(svg, x(depth), box.bottom + 18, depth);
    svg.appendChild(svgNode("line", {
      x1: x(depth), x2: x(depth), y1: box.top, y2: box.bottom, class: "grid-line",
    }));
  }
  tick(svg, (box.left + box.right) / 2, box.h - 4, "Depth (km)");
  for (const row of rows) {
    const point = svgNode("circle", {
      cx: x(row.prof), cy: y(row.magnitud), r: 3.5, fill: row.bandColor,
      "fill-opacity": .72, stroke: "#14203a", "stroke-width": .6, class: "scatter-point",
    });
    const title = `${escapeHtml(row.code || "Historical event")} · M ${row.magnitud.toFixed(1)} · ${row.prof} km`;
    attachTooltip(point, event => showTooltip(event, tooltipMarkup(title,
      `${formatTemporalLabel(row.event_date_et)} · ${escapeHtml(row.departamento || "Unknown")}`)));
    svg.appendChild(point);
  }
}

function drawDepthHeatmap(target, heatmap) {
  target.replaceChildren();
  const vertical = target.clientWidth < 550;
  const { depthBins, magnitudeBins, cells, totalCount } = heatmap;
  elements["depth-heatmap-note"].textContent = totalCount
    ? `Share within each depth band · ${eventCount(totalCount)}` : "No known depths and magnitudes";
  if (!totalCount) return;
  const grid = document.createElement("div");
  grid.className = "heat-grid";
  grid.style.gridTemplateColumns = vertical ? "76px repeat(5,minmax(0,1fr))" : "76px repeat(8,1fr)";
  function label(text, side = false) {
    const el = document.createElement("span");
    el.textContent = text;
    if (side) el.className = "depth";
    grid.appendChild(el);
  }
  label(vertical ? "Depth (km)" : "Depth");
  const columns = vertical ? depthBins : magnitudeBins;
  const lines = vertical ? magnitudeBins : depthBins;
  for (const col of columns) label(vertical ? col.label.replace(" km", "") : col.label);
  lines.forEach((line, i) => {
    label(line.label, true);
    columns.forEach((col, j) => {
      const cell = vertical ? cells[j][i] : cells[i][j];
      const el = document.createElement("div");
      el.className = "heat-cell";
      const pct = cell.rowShare * 100;
      el.textContent = !cell.rowTotal ? "—" : pct && pct < 1 ? "<1%" : Math.round(pct) + "%";
      if (cell.count) {
        el.style.background = `rgba(111,166,255,${.12 + cell.rowShare * .88})`;
        if (pct > 55) el.style.color = "#081327";
      }
      const title = cell.magnitudeLabel + " · " + cell.depthLabel;
      const details = cell.rowTotal
        ? `${formatNumber(cell.count)} of ${formatNumber(cell.rowTotal)} events (${pct.toFixed(1)}%)` : "No events at this depth";
      el.tabIndex = 0;
      el.setAttribute("aria-label", title + ": " + details);
      const show = event => showTooltip(event, tooltipMarkup(title, details));
      attachTooltip(el, show);
      el.onfocus = () => {
        const bounds = el.getBoundingClientRect();
        show({ clientX: bounds.left, clientY: bounds.top });
      };
      grid.appendChild(el);
    });
  });
  target.appendChild(grid);
}

function showLiveToast(row) {
  if (!row || !elements["toast-host"]) {
    return;
  }

  const host = elements["toast-host"];
  const toast = document.createElement("article");
  const ragClass = toastRagClass(row.ragRating);
  const magnitudeText = Number.isFinite(row.magnitud) ? `M ${row.magnitud.toFixed(1)}` : "Magnitude pending";
  const departmentText = row.departamento || inferDepartmentFromReference(row.referencia) || "Location pending";
  const timestampText = row.event_date_et
    ? `${formatTemporalLabel(row.event_date_et)}${row.event_time_et ? ` · ${row.event_time_et} ET` : ""}`
    : "Eastern Time pending";
  const depthText = Number.isFinite(row.prof)
    ? `Depth ${row.prof} km${row.profundidad ? ` · ${row.profundidad}` : ""}`
    : row.profundidad || "Depth pending";
  const referenceText = row.referencia || "Reference text unavailable from the source feed.";
  const soundText = state.soundEnabled ? "Sound is on for future live events." : "Sound is off. Use the toggle to enable an alert tone.";

  toast.className = `live-toast ${ragClass}`;
  toast.style.setProperty("--toast-accent", row.bandColor || "#6f8391");
  toast.innerHTML = `
    <button class="toast-close" type="button" aria-label="Dismiss live event alert">×</button>
    <div class="toast-head">
      <div>
        <p class="toast-kicker">New earthquake detected</p>
        <p class="toast-title">${escapeHtml(row.code || "Latest event")} · ${escapeHtml(row.magnitudeBand || "Unknown band")}</p>
      </div>
      <span class="toast-rag">${escapeHtml(row.ragRating || "Unknown")}</span>
    </div>
    <div class="toast-meta">
      <p class="toast-primary">${escapeHtml(magnitudeText)} · ${escapeHtml(departmentText)}</p>
      <p class="toast-secondary">${escapeHtml(timestampText)} · ${escapeHtml(depthText)}</p>
      <p class="toast-reference">${escapeHtml(referenceText)}</p>
      <div class="toast-sound">${escapeHtml(soundText)}</div>
    </div>
  `;

  const dismiss = () => dismissToast(toast);
  toast.querySelector(".toast-close")?.addEventListener("click", dismiss);
  host.prepend(toast);
  window.setTimeout(dismiss, TOAST_DISMISS_MS);
}

function dismissToast(toast) {
  if (!toast || toast.classList.contains("is-hiding")) {
    return;
  }
  toast.classList.add("is-hiding");
  window.setTimeout(() => toast.remove(), 180);
}

function toastRagClass(ragRating) {
  const normalized = String(ragRating || "unknown").toLowerCase();
  if (normalized === "green" || normalized === "amber" || normalized === "red") {
    return `toast-${normalized}`;
  }
  return "toast-unknown";
}

function ensureAudioContext() {
  if (state.audioContext) {
    return state.audioContext;
  }
  const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextCtor) {
    return null;
  }
  state.audioContext = new AudioContextCtor();
  return state.audioContext;
}

function playAlertTone(row, options = {}) {
  if (!state.soundEnabled && !options.preview) {
    return;
  }
  const audioContext = ensureAudioContext();
  if (!audioContext) {
    return;
  }

  const rag = String(row?.ragRating || "green").toLowerCase();
  const sequence = rag === "red"
    ? [880, 740, 880]
    : rag === "amber"
      ? [760, 920]
      : [660];

  if (audioContext.state === "suspended") {
    audioContext.resume().catch(() => {});
  }

  let startTime = audioContext.currentTime + 0.02;
  sequence.forEach((frequency, index) => {
    const oscillator = audioContext.createOscillator();
    const gain = audioContext.createGain();
    oscillator.type = rag === "red" ? "sawtooth" : "sine";
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.exponentialRampToValueAtTime(index === 0 ? 0.055 : 0.045, startTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.18);
    oscillator.connect(gain);
    gain.connect(audioContext.destination);
    oscillator.start(startTime);
    oscillator.stop(startTime + 0.2);
    startTime += rag === "red" ? 0.14 : 0.17;
  });
}

function currentEtDate() {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const parts = formatter.formatToParts(new Date());
  const year = parts.find((part) => part.type === "year")?.value || "0000";
  const month = parts.find((part) => part.type === "month")?.value || "01";
  const day = parts.find((part) => part.type === "day")?.value || "01";
  return `${year}-${month}-${day}`;
}

function strongestRow(rows) {
  return rows.reduce((best, row) => {
    if (!Number.isFinite(row.magnitud)) {
      return best;
    }
    if (!best || row.magnitud > best.magnitud) {
      return row;
    }
    return best;
  }, null);
}

function sampleRows(rows, limit) {
  if (rows.length <= limit) return rows;
  // Reserve the axis extremes so that switching to a sample cannot hide a major or deep event.
  const indices = new Set();
  for (const key of ["prof", "magnitud"]) {
    let min = 0, max = 0;
    rows.forEach((row, i) => {
      if (row[key] < rows[min][key]) min = i;
      if (row[key] > rows[max][key]) max = i;
    });
    indices.add(min);
    indices.add(max);
  }
  for (let i = 0; indices.size < limit; i++) {
    indices.add(Math.floor(i * rows.length / limit));
  }
  return Array.from(indices).slice(0, limit).map(i => rows[i]);
}

function enrichMissingDepartments(rows) {
  const grid = buildDepartmentGrid(rows);
  return rows.map((row) => {
    if (row.departamento_key) {
      return row;
    }
    const inferredKey = inferDepartmentFromGrid(row.lat, row.lon, grid);
    if (!inferredKey) {
      return row;
    }
    return {
      ...row,
      departamento_key: inferredKey,
      departamento: formatDepartmentLabel(inferredKey),
    };
  });
}

function canonicalDepartment(value) {
  if (value === null || value === undefined) {
    return "";
  }
  let normalized = String(value)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();

  if (!normalized) {
    return "";
  }

  const aliases = {
    "AMAZONA": "AMAZONAS",
    "APURIMAC": "APURIMAC",
    "ATALAYA": "UCAYALI",
    "ATICO": "AREQUIPA",
    "CALLAO REGION": "CALLAO",
    "HUANUCO": "HUANUCO",
    "JUNIN": "JUNIN",
    "LA LIBERTDAD": "LA LIBERTAD",
    "MARCONA": "ICA",
    "PROVINCIA CONSTITUCIONAL DEL CALLAO": "CALLAO",
    "NO DE LA PROVINCIA CONSTITUCIONAL DEL CALLAO": "CALLAO",
    "SAN MARTIN": "SAN MARTIN",
  };

  if (normalized.includes("PROVINCIA CONSTITUCIONAL DEL CALLAO")) {
    normalized = "CALLAO";
  }

  return aliases[normalized] || normalized;
}

function inferDepartmentFromReference(reference) {
  if (!reference) {
    return "";
  }
  const rawReference = String(reference).trim();
  const tail = rawReference.split(/\s-\s|-/).pop();
  const inferred = canonicalDepartment(tail);
  return inferred && inferred.split(" ").length <= 4 ? inferred : "";
}

function buildDepartmentGrid(rows) {
  const grid = new Map();
  rows.forEach((row) => {
    if (!row.departamento_key || !validEpicenter(row)) {
      return;
    }
    const key = departmentCellKey(row.lat, row.lon);
    if (!grid.has(key)) {
      grid.set(key, new Map());
    }
    const cell = grid.get(key);
    cell.set(row.departamento_key, (cell.get(row.departamento_key) || 0) + 1);
  });
  return grid;
}

function inferDepartmentFromGrid(lat, lon, grid) {
  if (!validEpicenter({ lat, lon }) || !grid.size) {
    return "";
  }

  const latIndex = Math.round(lat / DEPARTMENT_GRID_SIZE);
  const lonIndex = Math.round(lon / DEPARTMENT_GRID_SIZE);

  for (let radius = 0; radius <= 4; radius += 1) {
    const scores = new Map();
    for (let latStep = -radius; latStep <= radius; latStep += 1) {
      for (let lonStep = -radius; lonStep <= radius; lonStep += 1) {
        const cell = grid.get(`${latIndex + latStep}:${lonIndex + lonStep}`);
        if (!cell) {
          continue;
        }
        const weight = 1 / (1 + Math.abs(latStep) + Math.abs(lonStep));
        cell.forEach((count, departmentKey) => {
          scores.set(departmentKey, (scores.get(departmentKey) || 0) + count * weight);
        });
      }
    }

    if (scores.size) {
      return Array.from(scores.entries()).sort((left, right) => right[1] - left[1])[0][0];
    }
  }

  return "";
}

function departmentCellKey(lat, lon) {
  return `${Math.round(lat / DEPARTMENT_GRID_SIZE)}:${Math.round(lon / DEPARTMENT_GRID_SIZE)}`;
}

function formatDepartmentLabel(value) {
  if (!value) {
    return "";
  }
  if (value === "OCEANO") {
    return "Oceano";
  }
  return value
    .toLowerCase()
    .split(" ")
    .map((part) => {
      if (part === "de" || part === "del" || part === "la") {
        return part;
      }
      return part.charAt(0).toUpperCase() + part.slice(1);
    })
    .join(" ");
}

function parseNumber(value) {
  if (value == null || !String(value).trim()) return NaN;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : NaN;
}

function average(values) {
  const filtered = values.filter((value) => Number.isFinite(value));
  if (!filtered.length) {
    return null;
  }
  return filtered.reduce((sum, value) => sum + value, 0) / filtered.length;
}

function niceCeiling(value, step) {
  if (!Number.isFinite(value) || value <= 0) {
    return step;
  }
  return Math.ceil(value / step) * step;
}

function markerRadius(magnitude) {
  if (!Number.isFinite(magnitude)) {
    return 4;
  }
  return Math.max(3, Math.min(12, 1 + (magnitude - 2) * 1.6));
}

function shortDateLabel(isoDate) {
  const [year, month, day] = isoDate.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

function shortMonthLabel(isoMonth) {
  const [year, month] = isoMonth.split("-").map(Number);
  const label = new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString("en-US", {
    month: "short",
    year: "2-digit",
    timeZone: "UTC",
  });
  return label.replace(" ", " '");
}

function shiftIsoDate(isoDate, deltaDays) {
  const [year, month, day] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(year, month - 1, day));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

function clampIsoDate(value, minDate, maxDate) {
  if (!value) {
    return minDate || maxDate || "";
  }
  if (minDate && value < minDate) {
    return minDate;
  }
  if (maxDate && value > maxDate) {
    return maxDate;
  }
  return value;
}

function shiftMonth(isoDate, deltaMonths) {
  const [year, month] = isoDate.slice(0, 7).split("-").map(Number);
  const dt = new Date(Date.UTC(year, month - 1, 1));
  dt.setUTCMonth(dt.getUTCMonth() + deltaMonths);
  return dt.toISOString().slice(0, 10);
}

function buildTickIndices(length, maxTicks) {
  if (!length) {
    return [];
  }
  if (length === 1) {
    return [0];
  }
  const tickCount = Math.min(length, Math.max(2, maxTicks || 8));
  const indices = new Set([0, length - 1]);
  for (let index = 1; index < tickCount - 1; index += 1) {
    indices.add(Math.round((index * (length - 1)) / (tickCount - 1)));
  }
  return Array.from(indices).sort((left, right) => left - right);
}

function parseUtc(value) {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(value)) return NaN;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(ms).toISOString() === value.replace("Z", ".000Z") ? ms : NaN;
}

function feedStatus(meta, failed, now = Date.now()) {
  const heartbeat = parseUtc(meta?.last_run_utc);
  const valid = heartbeat <= now && heartbeat <= parseUtc(meta?.generated_at_utc);
  const minutes = valid ? Math.floor((now - heartbeat) / 60000) : null;
  let status;
  if (valid && meta.csv_sha256 && minutes >= 15) status = "Critical";
  else if (valid && meta.csv_sha256 && minutes >= 10) status = "Warning";
  else if (failed) status = "Check failed";
  else if (!meta) status = "Checking";
  else if (!valid || !meta.csv_sha256) status = "Unknown";
  else if (!Array.isArray(meta.degraded_sources) || meta.degraded_sources.length) status = "Partial";
  else status = "Current";
  return { status, minutes };
}

function formatFeedTime(ms) {
  if (!Number.isFinite(ms)) return "Unavailable";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York", month: "short", day: "numeric", year: "numeric",
    hour: "numeric", minute: "2-digit", second: "2-digit",
  }).format(ms).replace(/, (\d+:)/, "\n$1");
}

function renderFreshness() {
  const { status, minutes } = feedStatus(state.meta, state.checkFailed);
  const badge = elements["feed-status"];
  badge.dataset.status = status;
  badge.textContent = status;
  elements["feed-age"].textContent = minutes === null ? "" :
    minutes < 1 ? "Just now" : minutes < 60 ? `${minutes} min ago` :
    `${Math.floor(minutes / 60)} hr ${minutes % 60} min ago`;
  elements["last-run"].textContent = formatFeedTime(parseUtc(state.meta?.last_run_utc));
  elements["generated-at"].textContent = formatFeedTime(parseUtc(state.meta?.generated_at_utc));
  elements["latest-quake"].textContent = formatFeedTime(state.allRows[0]?.eventMs);
  elements["last-checked"].textContent = formatFeedTime(state.checkedAt);

  const warning = elements["feed-warning"];
  warning.hidden = status === "Current" || status === "Checking";
  if (state.checkFailed) {
    warning.textContent = state.meta
      ? "Could not verify the update. Showing the last good snapshot."
      : "Could not load a verified snapshot. Retrying every minute.";
  } else if (status === "Unknown") {
    warning.textContent = "No verified live check. Recent counts may be incomplete.";
  } else {
    warning.textContent = "Recent earthquakes may be missing from the map and counts.";
  }
  if (state.allRows.length) renderSummaryCards(state.scopedRows);
}

function eventCount(n) {
  return `${formatNumber(n)} event${n === 1 ? "" : "s"}`;
}

function formatNumber(value) {
  return new Intl.NumberFormat("en-US").format(value || 0);
}

function formatTemporalLabel(value) {
  if (!value) {
    return "--";
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [year, month, day] = value.split("-").map(Number);
    return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      timeZone: "UTC",
    });
  }
  if (/^\d{4}-\d{2}$/.test(value)) {
    const [year, month] = value.split("-").map(Number);
    return new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString("en-US", {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    });
  }
  if (/^\d{4}$/.test(value)) {
    return value;
  }
  return value;
}

function tooltipMarkup(title, body) {
  return `<strong>${title}</strong><div class="tooltip-meta">${body}</div>`;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function showError(message) {
  elements["error-banner"].hidden = false;
  elements["error-banner"].textContent = message;
}

function clearError() {
  elements["error-banner"].hidden = true;
  elements["error-banner"].textContent = "";
}

function clearSvg(svg) {
  while (svg.firstChild) {
    svg.removeChild(svg.firstChild);
  }
}

function attachTooltip(node, handler) {
  node.addEventListener("mouseenter", handler);
  node.addEventListener("mousemove", handler);
  node.addEventListener("mouseleave", hideTooltip);
  node.addEventListener("blur", hideTooltip);
  node.addEventListener("keydown", event => { if (event.key === "Escape") hideTooltip(); });
}

function ensureTooltip() {
  if (state.tooltip) {
    return state.tooltip;
  }
  state.tooltip = elements["chart-tooltip"] || document.getElementById("chart-tooltip");
  if (!state.tooltip) {
    state.tooltip = document.createElement("div");
    state.tooltip.id = "chart-tooltip";
    state.tooltip.className = "chart-tooltip";
    state.tooltip.hidden = true;
    document.body.appendChild(state.tooltip);
  }
  return state.tooltip;
}

function showTooltip(event, html) {
  const tooltip = ensureTooltip();
  tooltip.innerHTML = html;
  tooltip.hidden = false;
  moveTooltip(event);
}

function moveTooltip(event) {
  const tooltip = ensureTooltip();
  const offset = 18;
  const width = tooltip.offsetWidth || 220;
  const height = tooltip.offsetHeight || 80;
  const left = Math.min(window.innerWidth - width - 16, event.clientX + offset);
  const top = Math.min(window.innerHeight - height - 16, event.clientY + offset);
  tooltip.style.left = `${Math.max(12, left)}px`;
  tooltip.style.top = `${Math.max(12, top)}px`;
}

function hideTooltip() {
  const tooltip = ensureTooltip();
  tooltip.hidden = true;
}

function svgNode(tag, attrs, textContent = "") {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  Object.entries(attrs || {}).forEach(([key, value]) => {
    node.setAttribute(key, String(value));
  });
  if (textContent) {
    node.textContent = textContent;
  }
  return node;
}

function emptyText(svg, message) {
  const viewBox = svg.getAttribute("viewBox").split(" ").map(Number);
  return svgNode("text", {
    x: viewBox[2] / 2,
    y: viewBox[3] / 2,
    class: "chart-empty-text",
    "text-anchor": "middle",
  }, message);
}
