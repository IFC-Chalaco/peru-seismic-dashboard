const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const source = readFileSync(join(__dirname, '../automation/igp-watchdog.gs'), 'utf8');
const now = Date.parse('2026-12-22T16:00:00Z');
const url = 'https://api.github.com/repos/IFC-Chalaco/peru-seismic-dashboard/actions/workflows/igp-seismic-refresh.yml';

function watchdog({ runs = [], readStatus = [200], postStatus = 200, busy = false, quota = false } = {}) {
  const calls = [];
  const props = new Map([['IGP_GITHUB_TOKEN', 'mock']]);
  const lock = {
    held: false,
    tryLock() { return this.held = !busy; },
    waitLock() { this.held = true; },
    releaseLock() { this.held = false; },
  };
  const triggers = [];
  function trigger(name, event = 'CLOCK', interval = 10) {
    const t = { getHandlerFunction: () => name, getEventType: () => event, interval };
    triggers.push(t);
    return t;
  }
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
    ScriptApp: {
      EventType: { CLOCK: 'CLOCK' },
      getProjectTriggers: () => triggers.slice(),
      newTrigger: name => ({ timeBased: () => ({ everyMinutes: interval => ({
        create() {
          if (quota) throw new Error('quota');
          trigger(name, 'CLOCK', interval);
        },
      }) }) }),
      deleteTrigger: t => triggers.splice(triggers.indexOf(t), 1),
    },
    Utilities: { sleep: ms => assert.equal(ms, 1000) },
    UrlFetchApp: {
      fetch(url, options) {
        calls.push({ url, ...options });
        const post = options.method === 'post';
        const status = post ? postStatus : readStatus.shift();
        return {
          getResponseCode: () => status,
          getContentText: () => post ? (status === 204 ? '' : '{"workflow_run_id":23}')
            : JSON.stringify({ workflow_runs: runs }),
        };
      },
    },
  };
  vm.runInNewContext(source, ctx);
  return { run: ctx.checkIgpHeartbeat, install: ctx.installIgpScheduler, calls, props, lock, trigger, triggers };
}

test('install replaces only our own clock triggers and leaves one five-minute timer', () => {
  const w = watchdog();
  const other = w.trigger('refreshIGPSeismic');
  const notClock = w.trigger('checkIgpHeartbeat', 'ON_OPEN');
  w.trigger('checkIgpHeartbeat');
  w.trigger('checkIgpHeartbeat');
  w.install();
  w.install();
  assert.deepEqual(w.triggers.slice(0, 2), [other, notClock]);
  assert.equal(w.triggers.length, 3);
  assert.equal(w.triggers[2].getHandlerFunction(), 'checkIgpHeartbeat');
  assert.equal(w.triggers[2].interval, 5);
  assert.equal(w.lock.held, false);
});

test('installation failure preserves the previous trigger', () => {
  for (const options of [{ quota: true }, { postStatus: 422 }]) {
    const w = watchdog(options);
    const old = w.trigger('checkIgpHeartbeat');
    assert.throws(w.install, /quota|422/);
    assert.deepEqual(w.triggers, [old]);
    assert.equal(w.lock.held, false);
  }
});

test('dispatch only a guarded refresh on main, throttle duplicates and permit the next tick', () => {
  for (const postStatus of [200, 204]) {
    const w = watchdog({ postStatus, readStatus: [200, 200], runs: [{ status: 'completed' }] });
    w.run();
    assert.equal(w.calls[0].url, url + '/runs?branch=main&per_page=10');
    const post = w.calls[1];
    assert.equal(post.url, url + '/dispatches');
    assert.equal(post.method, 'post');
    assert.equal(post.headers.Authorization, 'Bearer mock');
    assert.equal(post.followRedirects, false);
    assert.deepEqual(JSON.parse(post.payload), { ref: 'main', inputs: { timer: 'true' } });
    assert.equal(w.props.get('IGP_LAST_DISPATCH_MS'), String(now));
    w.run();
    assert.equal(w.calls.length, 2);
    w.props.set('IGP_LAST_DISPATCH_MS', String(now - 5 * 60000));
    w.run();
    assert.equal(w.calls.length, 4);
  }
});

test('overlapping timers and queued, waiting or running refreshes suppress dispatch', () => {
  const busy = watchdog({ busy: true });
  busy.run();
  assert.equal(busy.calls.length, 0);
  for (const status of ['queued', 'in_progress', 'pending', 'waiting']) {
    const w = watchdog({ runs: [{ status: 'completed' }, { status }] });
    w.run();
    assert.equal(w.calls.length, 1);
    assert.equal(w.props.has('IGP_LAST_DISPATCH_MS'), false);
  }
});

test('retry transient reads once; never replay an ambiguous dispatch', () => {
  const w = watchdog({ readStatus: [503, 200] });
  w.run();
  assert.equal(w.calls.length, 3);
  for (const [options, error, count] of [
    [{ runs: null }, /Unexpected/, 1], [{ readStatus: [503, 502] }, /HTTP 502/, 2],
    [{ readStatus: [403] }, /HTTP 403/, 1], [{ postStatus: 401 }, /HTTP 401/, 2],
    [{ postStatus: 503 }, /HTTP 503/, 2],
  ]) {
    const bad = watchdog(options);
    assert.throws(bad.run, error);
    assert.equal(bad.lock.held, false);
    assert.equal(bad.calls.length, count);
    assert.equal(bad.props.has('IGP_LAST_DISPATCH_MS'), false);
  }
  const missing = watchdog();
  missing.props.clear();
  assert.throws(missing.run, /IGP_GITHUB_TOKEN/);
  assert.equal(missing.calls.length, 0);
  assert.equal(missing.lock.held, false);
});
