// Optional standalone Apps Script. See automation/README.md before enabling.
function checkIgpHeartbeat() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) {
    console.log('Another heartbeat check is running.');
    return;
  }

  try {
    const props = PropertiesService.getScriptProperties();
    const token = (props.getProperty('IGP_GITHUB_TOKEN') || '').trim();
    if (!token) throw new Error('Set IGP_GITHUB_TOKEN in Script Properties.');

    const repo = 'IFC-Chalaco/peru-seismic-dashboard';
    const now = Date.now();
    const response = UrlFetchApp.fetch(
      `https://raw.githubusercontent.com/${repo}/main/seismic_bi_stream/data/state.json?t=${now}`,
      { timeoutSeconds: 20, muteHttpExceptions: true }
    );
    const status = response.getResponseCode();
    if (status !== 200 && status !== 404) {
      throw new Error(`Cannot read GitHub heartbeat (HTTP ${status}).`);
    }

    const heartbeat = status === 200 ? parseIgpHeartbeat_(response.getContentText()) : NaN;
    const age = now - heartbeat;
    if (age >= 0 && age < 20 * 60000) {
      console.log(`Heartbeat age: ${Math.floor(age / 60000)} minutes.`);
      return;
    }
    console.warn(age >= 0 ? `Heartbeat age: ${Math.floor(age / 60000)} minutes.`
      : 'Heartbeat missing, invalid or in the future.');

    // Tolerate minor timing drift on a 10-minute trigger.
    const elapsed = now - Number(props.getProperty('IGP_LAST_DISPATCH_MS'));
    if (elapsed >= 0 && elapsed < 9 * 60000) {
      console.log('A recent dispatch is still in cooldown.');
      return;
    }

    // GitHub rechecks main and owns all decisions about refreshes and issues.
    const dispatch = UrlFetchApp.fetch(
      `https://api.github.com/repos/${repo}/actions/workflows/igp-seismic-stale-alert.yml/dispatches`,
      {
        method: 'post',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2026-03-10',
        },
        contentType: 'application/json',
        payload: JSON.stringify({ ref: 'main' }),
        followRedirects: false,
        timeoutSeconds: 20,
        muteHttpExceptions: true,
      }
    );
    const code = dispatch.getResponseCode();
    if (code !== 200 && code !== 204) {
      throw new Error(`GitHub refused the heartbeat check (HTTP ${code}).`);
    }
    props.setProperty('IGP_LAST_DISPATCH_MS', String(Date.now()));
    console.log('GitHub accepted the heartbeat check.');
  } finally {
    lock.releaseLock();
  }
}

function parseIgpHeartbeat_(text) {
  let state;
  try {
    state = JSON.parse(text);
  } catch {
    return NaN;
  }
  const raw = state && state.last_run_utc;
  if (typeof raw !== 'string') return NaN;
  const ms = Date.parse(raw);
  // Match the ingestor's UTC format and reject normalized invalid dates.
  const canonical = raw.replace(/(\d{2}:\d{2}:\d{2})Z$/, '$1.000Z');
  if (!Number.isFinite(ms) || new Date(ms).toISOString() !== canonical) return NaN;
  return ms;
}
