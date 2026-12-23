const fs = require('node:fs');

const MINUTE = 60_000;
const RECOVER = 20;
const ALERT = 30;
const COOLDOWN = 10;
const LABEL = 'seismic-monitoring';
const TITLE = '[Alert] IGP seismic feed heartbeat stale';
const WORKFLOW = 'igp-seismic-refresh.yml';

function readHeartbeat(now, readFile) {
  const { last_run_utc: stamp } = JSON.parse(readFile('seismic_bi_stream/data/state.json', 'utf8'));
  const ms = Date.parse(stamp);
  // Reject normalized dates (e.g. February 31), missing offsets and future times.
  if (!Number.isFinite(ms) || ms > now ||
      new Date(ms).toISOString() !== String(stamp).replace(/(\d{2}:\d{2}:\d{2})Z$/, '$1.000Z')) {
    throw new Error('Invalid or future last_run_utc in state.json');
  }
  return { stamp, age: (now - ms) / MINUTE };
}

async function recover(github, repo, now) {
  const workflow = { ...repo, workflow_id: WORKFLOW };
  const { data } = await github.rest.actions.listWorkflowRuns({
    ...workflow, branch: 'main', per_page: 100,
  });
  // Include both scheduled and manually dispatched attempts, even failed ones.
  const recent = data.workflow_runs.find(run =>
    run.status !== 'completed' || now - Date.parse(run.created_at) < COOLDOWN * MINUTE
  );
  if (recent) return `Skipped (active or recent run [${recent.id}](${recent.html_url}))`;
  await github.rest.actions.createWorkflowDispatch({ ...workflow, ref: 'main', inputs: { timer: 'true' } });
  return 'Refresh requested';
}

async function manageAlert(github, repo, shouldAlert, fresh, body) {
  const issues = github.rest.issues;
  const open = await github.paginate(issues.listForRepo, {
    ...repo, labels: LABEL, state: 'open', per_page: 100,
  });
  const alert = open.find(issue => !issue.pull_request && issue.title === TITLE);
  if (alert && fresh) {
    const target = { ...repo, issue_number: alert.number };
    await issues.createComment({ ...target, body: 'Heartbeat recovered.\n\n' + body });
    await issues.update({ ...target, state: 'closed' });
    return `Closed #${alert.number}`;
  }
  if (alert) return `Already open (#${alert.number})`;
  if (!shouldAlert) return 'None';
  try {
    await issues.getLabel({ ...repo, name: LABEL });
  } catch (error) {
    if (error.status !== 404) throw error;
    await issues.createLabel({ ...repo, name: LABEL, color: 'b60205' });
  }
  const { data } = await issues.create({ ...repo, title: TITLE, body, labels: [LABEL] });
  return `Opened #${data.number}`;
}

module.exports = async function monitor({ github, context, core }, now = Date.now(), readFile = fs.readFileSync) {
  const repo = context.repo;
  const base = `${context.serverUrl}/${repo.owner}/${repo.repo}/actions`;
  // A successful refresh can close its alert, never trigger another refresh.
  const closeOnly = context.eventName === 'workflow_run';
  let heartbeat = 'Missing or invalid';
  let age = Infinity;
  try {
    const result = readHeartbeat(now, readFile);
    age = result.age;
    heartbeat = `${result.stamp} (${age.toFixed(1)} minutes old)`;
  } catch (error) {
    core.setFailed(`Cannot verify heartbeat: ${error.message}`);
  }

  let recovery = closeOnly ? 'Recovery check only' : 'Not needed';
  if (!closeOnly && age >= RECOVER) {
    try {
      recovery = await recover(github, repo, now);
    } catch (error) {
      // A dispatch failure must not prevent alert creation.
      recovery = 'Failed (see watchdog log)';
      core.setFailed(`Recovery failed: ${error.message}`);
    }
    core.warning(`Heartbeat: ${heartbeat}. ${recovery}`);
  }

  const body = [
    `- Last successful ingest: ${heartbeat}`,
    `- Checked: ${new Date(now).toISOString()}`,
    `- Recovery at ${RECOVER} min, alert at ${ALERT} min, cooldown ${COOLDOWN} min`,
    `- Recovery: ${recovery}`,
    `- [Refresh IGP Seismic Feed](${base}/workflows/${WORKFLOW}) · [Watchdog run](${base}/runs/${context.runId})`,
  ].join('\n');
  let issue = 'Failed (see watchdog log)';
  try {
    issue = await manageAlert(github, repo, !closeOnly && age >= ALERT, age < ALERT, body);
  } finally {
    await core.summary.addHeading('IGP feed heartbeat').addRaw(`${body}\n- Alert: ${issue}\n`).write();
  }
};
