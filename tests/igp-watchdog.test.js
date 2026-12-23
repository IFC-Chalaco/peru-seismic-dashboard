const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const source = readFileSync(join(__dirname, '../automation/igp-watchdog.gs'), 'utf8');
const now = Date.parse('2026-12-22T16:00:00Z');
const stale = '{"last_run_utc":"2026-12-22T15:40:00Z"}';

function watchdog({ body = stale, readStatus = 200, postStatus = 200, busy = false } = {}) {
  const calls = [];
  const props = new Map([['IGP_GITHUB_TOKEN', 'mock']]);
  const lock = {
    held: false,
    tryLock() { return this.held = !busy; },
    releaseLock() { this.held = false; },
  };
  const ctx = {
    Date: class extends Date { static now() { return now; } },
    console: { log() {}, warn() {} },
    LockService: { getScriptLock: () => lock },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: key => props.get(key) ?? null,
        setProperty: (key, value) => props.set(key, value),
      }),
    },
    UrlFetchApp: {
      fetch(url, options) {
        calls.push({ url, ...options });
        return {
          getResponseCode: () => options.method === 'post' ? postStatus : readStatus,
          getContentText: () => body,
        };
      },
    },
  };
  vm.runInNewContext(source, ctx);
  return { run: ctx.checkIgpHeartbeat, calls, props, lock };
}

test('a fresh heartbeat needs only a public GET, regardless of earthquake age', () => {
  const w = watchdog({ body: '{"last_run_utc":"2026-12-22T15:40:01.000Z"}' });
  w.run();
  assert.equal(w.calls.length, 1);
  assert.equal(w.calls[0].url,
    `https://raw.githubusercontent.com/IFC-Chalaco/peru-seismic-dashboard/main/seismic_bi_stream/data/state.json?t=${now}`);
  assert.equal(w.calls[0].headers, undefined);
  assert.equal(w.lock.held, false);
});

test('at 20 minutes dispatch only the stale check on main and throttle duplicates', () => {
  const w = watchdog();
  w.run();
  const post = w.calls[1];
  assert.equal(post.url,
    'https://api.github.com/repos/IFC-Chalaco/peru-seismic-dashboard/actions/workflows/igp-seismic-stale-alert.yml/dispatches');
  assert.equal(post.method, 'post');
  assert.equal(post.headers.Authorization, 'Bearer mock');
  assert.equal(post.followRedirects, false);
  assert.deepEqual(JSON.parse(post.payload), { ref: 'main' });
  w.run();
  assert.equal(w.calls.filter(c => c.method === 'post').length, 1);
  w.props.set('IGP_LAST_DISPATCH_MS', String(now - 9 * 60000));
  w.run();
  assert.equal(w.calls.filter(c => c.method === 'post').length, 2);
});

test('missing, malformed or future heartbeats trigger a GitHub recheck', () => {
  for (const options of [
    { readStatus: 404 }, { body: 'not JSON' }, { body: '{}' },
    { body: '{"last_run_utc":"2026-12-22T16:03:00Z"}' },
    { body: '{"last_run_utc":"bad"}' },
  ]) {
    const w = watchdog({ ...options, postStatus: 204 });
    w.run();
    assert.equal(w.calls[1].method, 'post');
    assert.equal(w.props.get('IGP_LAST_DISPATCH_MS'), String(now));
  }
});

test('overlapping runs skip all requests', () => {
  const w = watchdog({ busy: true });
  w.run();
  assert.equal(w.calls.length, 0);
});

test('failures surface, release the lock, and never set a cooldown', () => {
  const missing = watchdog();
  missing.props.clear();
  assert.throws(missing.run, /IGP_GITHUB_TOKEN/);
  assert.equal(missing.calls.length, 0);
  assert.equal(missing.lock.held, false);
  for (const [options, error, count] of [
    [{ readStatus: 503 }, /HTTP 503/, 1], [{ postStatus: 401 }, /HTTP 401/, 2],
  ]) {
    const w = watchdog(options);
    assert.throws(w.run, error);
    assert.equal(w.lock.held, false);
    assert.equal(w.calls.length, count);
    assert.equal(w.props.has('IGP_LAST_DISPATCH_MS'), false);
  }
});
