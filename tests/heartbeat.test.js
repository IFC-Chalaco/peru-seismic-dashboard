const { test } = require('node:test');
const assert = require('node:assert/strict');
const monitor = require('../.github/scripts/heartbeat.js');

const now = Date.parse('2026-12-22T16:30:00Z');
const ago = minutes => new Date(now - minutes * 60_000).toISOString().replace('.000Z', 'Z');

async function check({ age = 35, state = JSON.stringify({ last_run_utc: ago(age) }),
    event = 'schedule', open = false, runs = [], denied = false } = {}) {
  const context = { repo: { owner: 'test', repo: 'test' }, eventName: event, serverUrl: 'https://github.com', runId: 1 };
  const calls = [];
  const failures = [];
  const core = {
    setFailed(message) { failures.push(message); },
    warning() {},
    summary: {
      addHeading() { return this; },
      addRaw(text) { this.text = text; return this; },
      write() { calls.push('summary'); },
    },
  };
  const github = {
    paginate: async () => open ? [{ number: 312, title: `[${open === true ? 'Critical' : open}] IGP seismic feed heartbeat stale` }] : [],
    rest: {
      actions: {
        listWorkflowRuns(query) {
          assert.equal(query.branch, 'main');
          assert.equal(query.event, undefined);
          calls.push('list');
          return { data: { workflow_runs: runs } };
        },
        createWorkflowDispatch(target) {
          assert.equal(target.ref, 'main');
          assert.equal(target.workflow_id, 'igp-seismic-refresh.yml');
          assert.deepEqual(target.inputs, { timer: 'true' });
          calls.push('dispatch');
          if (denied) throw new Error('403');
        },
      },
      issues: {
        getLabel() {},
        create({ title }) { calls.push(title.split(' ')[0]); return { data: { number: 312 } }; },
        createComment() { calls.push('comment'); },
        update({ state, title }) { calls.push(state || title.split(' ')[0]); },
      },
    },
  };
  await monitor({ github, context, core }, now, () => state);
  return { calls, failures, summary: core.summary.text };
}

test('warns at 10 and escalates once at 15 on the existing issue', async () => {
  assert.deepEqual((await check({ age: 9.99 })).calls, ['summary']);
  assert.deepEqual((await check({ age: 10 })).calls, ['list', 'dispatch', '[Warning]', 'summary']);
  assert.deepEqual((await check({ age: 14.99, open: 'Warning' })).calls, ['list', 'dispatch', 'summary']);
  for (const open of ['Warning', 'Alert']) {
    assert.deepEqual((await check({ age: 15, open })).calls, ['list', 'dispatch', '[Critical]', 'comment', 'summary']);
  }
  assert.deepEqual((await check({ open: true })).calls, ['list', 'dispatch', 'summary']);
});

test('dispatch is suppressed for active runs and during a 10-minute cooldown', async () => {
  for (const status of ['queued', 'in_progress', 'waiting', 'pending', 'completed']) {
    const runs = [{ status, created_at: ago(status === 'completed' ? 9 : 40), event: 'workflow_dispatch' }];
    const result = await check({ runs, event: 'workflow_dispatch' });
    assert.deepEqual(result.calls, ['list', '[Critical]', 'summary']);
    assert.match(result.summary, /Skipped/);
  }
  const runs = [{ status: 'completed', created_at: ago(10) }];
  assert.deepEqual((await check({ runs })).calls, ['list', 'dispatch', '[Critical]', 'summary']);
});

test('workflow completion can close a fresh alert but can alert but never dispatches', async () => {
  const event = 'workflow_run';
  assert.deepEqual((await check({ event, age: 1, open: true })).calls, ['comment', 'closed', 'summary']);
  assert.deepEqual((await check({ event })).calls, ['[Critical]', 'summary']);
  assert.deepEqual((await check({ event, age: 10, open: 'Warning' })).calls, ['summary']);
  assert.deepEqual((await check({ event, open: true })).calls, ['summary']);
});

test('invalid, missing, or future heartbeat fails visibly and never resolves the alert', async () => {
  for (const state of ['{', '{}', '{"last_run_utc":"2026-02-31T00:00:00Z"}', JSON.stringify({ last_run_utc: ago(-1) })]) {
    const result = await check({ state, open: true });
    assert.equal(result.failures.length, 1);
    assert.deepEqual(result.calls, ['list', 'dispatch', 'summary']);
    assert.match(result.summary, /Missing or invalid/);
  }
});

test('failed dispatch still raises a stale alert and reports the failure', async () => {
  const result = await check({ denied: true });
  assert.deepEqual(result.calls, ['list', 'dispatch', '[Critical]', 'summary']);
  assert.match(result.failures[0], /403/);
  assert.match(result.summary, /Recovery: Failed/);
});
