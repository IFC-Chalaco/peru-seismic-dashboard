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
