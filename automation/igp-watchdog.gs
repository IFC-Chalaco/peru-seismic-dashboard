// Standalone Apps Script. See automation/README.md; do not put tokens in this file.
const IGP_ACTIONS = 'https://api.github.com/repos/IFC-Chalaco/peru-seismic-dashboard/actions/workflows/';
const IGP_REFRESH = 'igp-seismic-refresh.yml';
const IGP_MINUTE = 60000;

function installIgpScheduler() {
  // Run a guarded check before changing an existing trigger.
  const lock = LockService.getScriptLock();
  lock.waitLock(5000);
  try {
    const props = PropertiesService.getScriptProperties();
    const token = igpToken_(props);
    const previous = ScriptApp.getProjectTriggers().filter(trigger =>
      trigger.getHandlerFunction() === 'checkIgpHeartbeat' &&
      trigger.getEventType() === ScriptApp.EventType.CLOCK);
    tickIgp_(props, token);
    // Create first: a quota failure shouldn't delete a functioning timer.
    ScriptApp.newTrigger('checkIgpHeartbeat').timeBased().everyMinutes(5).create();
    previous.forEach(trigger => ScriptApp.deleteTrigger(trigger));
    console.log('Installed one five-minute IGP timer for this account.');
  } finally {
    lock.releaseLock();
  }
}

function igpToken_(props) {
  const token = (props.getProperty('IGP_GITHUB_TOKEN') || '').trim();
  if (!token) throw new Error('Set IGP_GITHUB_TOKEN in Script Properties.');
  return token;
}

function checkIgpHeartbeat() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) {
    console.log('Another heartbeat check is running.');
    return;
  }
  try {
    const props = PropertiesService.getScriptProperties();
    tickIgp_(props, igpToken_(props));
  } finally {
    lock.releaseLock();
  }
}

function tickIgp_(props, token) {
  const elapsed = Date.now() - Number(props.getProperty('IGP_LAST_DISPATCH_MS'));
  if (elapsed >= 0 && elapsed < 3 * IGP_MINUTE) {
    console.log('Skipped: recent dispatch.');
    return;
  }
  const response = igpRequest_(IGP_REFRESH + '/runs?branch=main&per_page=10', token);
  const runs = JSON.parse(response.getContentText()).workflow_runs;
  if (!Array.isArray(runs)) throw new Error('Unexpected GitHub workflow run list.');
  const active = runs.find(run => run.status !== 'completed');
  if (active) {
    console.log('Skipped: refresh ' + active.id + ' is ' + active.status);
    return;
  }

  // GitHub serializes with its own cron, checks out main, and validates the heartbeat,
  // schema and mirrors there. Do not let a cached public state.json suppress recovery.
  const accepted = igpRequest_(IGP_REFRESH + '/dispatches', token,
    { ref: 'main', inputs: { timer: 'true' } });
  props.setProperty('IGP_LAST_DISPATCH_MS', String(Date.now()));
  const run = JSON.parse(accepted.getContentText() || '{}');
  console.log('GitHub accepted IGP timer. Run: ' + (run.workflow_run_id || 'see Actions'));
}

function igpRequest_(path, token, payload) {
  const options = {
    headers: {
      Authorization: 'Bearer ' + token,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2026-03-10',
    },
    followRedirects: false,
    timeoutSeconds: 20,
    muteHttpExceptions: true,
  };
  if (payload) {
    options.method = 'post';
    options.contentType = 'application/json';
    options.payload = JSON.stringify(payload);
  }
  for (let attempt = 1; attempt <= 2; attempt++) {
    const response = UrlFetchApp.fetch(IGP_ACTIONS + path, options);
    const status = response.getResponseCode();
    if (status === 200 || (payload && status === 204)) return response;
    // A POST may have succeeded even when its response was lost. Never replay it.
    if (!payload && status >= 500 && attempt === 1) {
      Utilities.sleep(1000);
      continue;
    }
    throw new Error('GitHub ' + path + ' returned HTTP ' + status + '. Check Actions and token access.');
  }
}
