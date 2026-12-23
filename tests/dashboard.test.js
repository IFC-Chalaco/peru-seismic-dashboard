const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { createHash, webcrypto } = require("node:crypto");
const vm = require("node:vm");

const code = readFileSync("docs/app.js", "utf8");
const header = readFileSync("docs/data/earthquakes_live_curated.csv", "utf8").split(/\r?\n/, 1)[0];
const event = { code: "2026-876", event_ts_utc: "2026-12-22T01:05:08Z", event_date_et: "2026-12-21" };
const hash = text => createHash("sha256").update(text).digest("hex");
const stamp = "2026-12-22T16:13:27Z";
const base = {
  generated_at_utc: stamp, last_run_utc: stamp, csv_sha256: hash("3.6"),
  degraded_sources: [], latest_event: event, row_count: 1,
};

function dashboard() {
  const elements = {};
  const app = vm.createContext({
    document: {
      addEventListener() {}, querySelectorAll: () => [],
      getElementById: id => elements[id] = { dataset: {} },
    },
    console: { warn() {} }, AbortSignal, TextDecoder, crypto: webcrypto,
    // Use a single magnitude as the body. Browser checks cover real PapaParse.
    Papa: { parse: text => ({
      errors: [], meta: { fields: header.split(",") }, data: [{ ...event, magnitud: text }],
    }) },
    data: "3.6", metadata: base, downloads: 0,
    fetch: async (url, options) => {
      assert.equal(options.cache, "no-store");
      if (url.includes(".json?")) return new Response(JSON.stringify(app.metadata));
      app.downloads++;
      return new Response(app.data);
    },
  });
  vm.runInContext(code + "\ncacheElements(); this.state = state;", app);
  app.ingestPublishedData = (rows, meta) => Object.assign(app.state, { allRows: rows, scopedRows: rows, meta });
  app.ui = elements;
  return app;
}

test("freshness uses the heartbeat even if there has been no recent quake", () => {
  const { feedStatus } = dashboard();
  const now = Date.parse(stamp);
  for (const [age, expected] of [[0, "Current"], [29.99, "Current"], [30, "Delayed"],
    [60, "Stale"], [120, "Critical"]]) {
    assert.equal(feedStatus(base, false, now + age * 60000).status, expected);
  }
  for (const last_run_utc of [null, "2026-02-31T00:00:00Z", "bad", "2026-12-22T16:13:28Z"]) {
    assert.equal(feedStatus({ ...base, last_run_utc }, false, now).status, "Unknown");
  }
  assert.equal(feedStatus({ ...base, degraded_sources: ["reportes"] }, false, now).status, "Partial");
  assert.equal(feedStatus(base, true, now).status, "Check failed");
});

test("unchanged CSV is reused; a correction with the same event code is reloaded silently", async () => {
  const app = dashboard();
  app.showLiveToast = () => assert.fail("unexpected toast");
  await app.checkForLiveUpdates();
  const later = "2026-12-22T16:23:27Z";
  app.metadata = { ...base, last_run_utc: later, generated_at_utc: later };
  await app.checkForLiveUpdates();
  assert.equal(app.downloads, 1);
  assert.equal(app.state.meta.last_run_utc, later);
  app.data = "3.9";
  app.metadata = { ...app.metadata, csv_sha256: hash(app.data) };
  await app.checkForLiveUpdates();
  assert.equal(app.downloads, 2);
  assert.equal(app.state.allRows[0].magnitud, 3.9);
  assert.equal(app.state.checkFailed, false);
});

test("incomplete rollouts and stale responses preserve the previous verified data and recover", async () => {
  const app = dashboard();
  await app.checkForLiveUpdates();
  const { meta, checkedAt, allRows } = app.state;
  assert.equal(allRows.length, 1);
  for (const invalid of [{ csv_sha256: hash("4.0") }, { row_count: 2 }, { latest_event: null },
    { generated_at_utc: "2025-01-01T00:00:00Z" }, { csv_sha256: null }]) {
    app.metadata = { ...base, ...invalid };
    await app.checkForLiveUpdates();
    assert.equal(app.ui["feed-status"].textContent, "Check failed");
    assert.equal(app.state.allRows, allRows);
    assert.equal(app.state.meta, meta);
    assert.equal(app.state.checkedAt, checkedAt);
  }
  app.metadata = base;
  await app.checkForLiveUpdates();
  assert.equal(app.state.checkFailed, false);
});

test("initial network failure retries, legacy data never shows a live heartbeat", async () => {
  const app = dashboard();
  const fetch = app.fetch;
  app.fetch = async () => new Response("", { status: 503 });
  await app.checkForLiveUpdates();
  assert.equal(app.state.checkedAt, null);
  assert.equal(app.ui["feed-status"].textContent, "Check failed");
  app.fetch = fetch;
  app.metadata = { generated_at_utc: stamp, row_count: 1, latest_event: event };
  await app.checkForLiveUpdates();
  assert.equal(app.ui["feed-status"].textContent, "Unknown");
  assert.equal(app.ui["last-run"].textContent, "Unavailable");
  assert.equal(app.state.allRows.length, 1);
});

test("daily series includes empty days and uses six prior days in the same department", () => {
  const app = dashboard();
  const counts = [5, 1, 2, 1, 1, 2, 3, 0, 2, 2, 1, 3, 1];
  const rows = counts.flatMap((n, i) =>
    Array.from({ length: n }, () => ({ event_date_et: "2026-12-" + (10 + i) })));
  app.state.scopedRows = rows;
  app.ui["start-date"].min = "2026-12-10";
  let points;
  app.drawLineChart = (_, series) => { points = series; };
  app.renderOccurrenceSeries(rows.slice(12), "2026-12-16", "2026-12-22");
  assert.deepEqual(Array.from(points, p => p.value), counts.slice(6));
  assert.equal(points[0].mean, 15 / 7);
  assert.equal(points.at(-1).mean, 12 / 7);
  assert.equal(app.ui["occurrence-note"].textContent, "12 events");
  app.renderOccurrenceSeries(rows, "2026-12-10", "2026-12-22");
  assert.equal(points[5].mean, undefined);
  assert.equal(points[6].mean, 15 / 7);
});

test("missing readings stay out of depth averages and band shares; zero is valid", () => {
  const app = dashboard();
  const rows = [["", "4"], ["0", "3.5"], ["12", "4.2"], ["30", "4.3"], ["15", null]].map(
    ([prof, magnitud]) => app.parseRow({ ...event, prof, magnitud }));
  assert.equal(app.average(rows.map(row => row.prof)), 14.25);
  assert.equal(rows.at(-1).magnitudeBand, "Unknown");
  let matrix;
  app.drawScatterPlot = (_, points) => assert.equal(points.length, 3);
  app.drawDepthHeatmap = (_, data) => { matrix = data; };
  app.renderScatterPlot(rows);
  assert.equal(matrix.totalCount, 3);
  assert.equal(matrix.cells[0][1].rowShare, 0.5);
  assert.equal(matrix.cells[0][2].rowShare, 0.5);
  assert.equal(matrix.cells[1][2].rowShare, 1);
  assert.equal(matrix.cells[2][2].rowShare, 0);
});

test("large scatter samples retain extremes and deep outliers are plotted at their actual depths", () => {
  const app = dashboard();
  const rows = Array.from({ length: 2200 }, () => ({ prof: 25, magnitud: 4 }));
  rows[111].prof = 600;
  rows[2198].prof = 684;
  rows[2199].magnitud = 7.2;
  const sample = app.sampleRows(rows, 1800);
  assert.equal(new Set(sample).size, 1800);
  assert.ok(sample.includes(rows[2198]));
  assert.ok(sample.includes(rows[2199]));
  const points = [];
  app.svgNode = (tag, attrs) => ({ tag, attrs });
  app.attachTooltip = () => {};
  app.drawScatterPlot({
    clientWidth: 600, clientHeight: 280, setAttribute() {},
    appendChild(node) { if (node.tag === "circle") points.push(node.attrs.cx); },
  }, rows);
  assert.ok(points[111] < points[2198]);
  assert.ok(points[2198] < 600);
});

test("historical depth falls back to numeric profundidad; filtered CSV preserves source fields", () => {
  const app = dashboard();
  const old = { ...event, magnitud: "3.7", prof: "", profundidad: "743" };
  const recent = { ...event, magnitud: "4.1", prof: "0", profundidad: "Superficial" };
  app.state.filteredRows = [old, recent].map(app.parseRow);
  assert.equal(app.state.filteredRows[0].prof, 743);
  assert.equal(app.state.filteredRows[1].prof, 0);
  assert.equal(app.parseRow({ ...recent, profundidad: "12" }).prof, 0);
  assert.ok(Number.isNaN(app.parseRow({ ...recent, prof: "" }).prof));
  let csv;
  app.Papa.unparse = (data, options) => { csv = { data, ...options }; return ""; };
  app.Blob = Blob;
  app.URL = { createObjectURL() {}, revokeObjectURL() {} };
  app.document.createElement = () => ({ click() {}, remove() {} });
  app.document.body = { appendChild() {} };
  app.downloadFilteredCsv();
  assert.equal(csv.columns.join(","), header);
  assert.equal(csv.columns.length, 17);
  assert.deepEqual(csv.data, [old, recent]);
});
