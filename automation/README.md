# Independent five-minute IGP scheduler

A private standalone Google Apps Script requests the [refresh workflow](https://github.com/IFC-Chalaco/peru-seismic-dashboard/actions/workflows/igp-seismic-refresh.yml) on `main` every five minutes. Google's clock is independent of GitHub cron; ingestion and publication still rely on GitHub Actions and IGP. This is a target, not a guarantee of delivery within five minutes. GitHub cron and the separate stale-alert monitor stay enabled as backups.

Production was [activated and verified on December 23, 2026](../CHANGELOG.md). Use the existing standalone project for maintenance. Do not create another timer for a token change.

## Renew the scheduler token

1. Set a private reminder at least a week before the token expires. Create a replacement with the repository and permissions listed in step 3 below. Keep the old token valid during the change if possible.
2. In the standalone scheduler, open **Project Settings → Script Properties**. Replace the value of `IGP_GITHUB_TOKEN` and save. Do not edit `IGP_LAST_DISPATCH_MS` or the spreadsheet refresher. The script reads the token on each tick; no reinstall or redeployment is needed.
3. Wait for an automatic execution. Match its accepted run ID to GitHub Actions and confirm a new published heartbeat as described below. A cooldown skip alone does not test the new token.
4. After verification, revoke the old dedicated token and update the private reminder for the next expiration. If authorization fails, check the replacement's repository scope and Actions permission. Restore the previous token only if it is still valid and uncompromised.

## Install or upgrade once

1. Confirm the workflow on `main` exposes the **Automatic timer** checkbox under **Run workflow**. Until then GitHub may reject the new input (HTTP 422).
2. Use the existing **private standalone** watchdog project or create one at [Apps Script](https://script.google.com/home). Replace the watchdog code with [igp-watchdog.gs](igp-watchdog.gs) and save. Do not add it to the spreadsheet refresher. No advanced services or Sheets access are needed.
3. In **Project Settings → Script Properties**, set `IGP_GITHUB_TOKEN` to an expiring [fine-grained GitHub token](https://github.com/settings/personal-access-tokens/new) for **only IFC-Chalaco/peru-seismic-dashboard**, with **Actions → Read and write** and default Metadata read. This also permits other Actions operations on this repo. Never put tokens in source, logs or chat. Anyone with script edit access could read this property. Rotate before expiration.
4. Select **installIgpScheduler**, run it once and authorize the script. This checks for an active run, requests a guarded refresh when eligible, and installs one five-minute clock trigger. It replaces only this user's older `checkIgpHeartbeat` clock triggers in the same project. Use one account and project; do not add a second trigger manually. An active run or cooldown can defer the first dispatch to the next tick.

## Verify operation

- In **Triggers**, verify one time-driven `checkIgpHeartbeat`. In **Executions**, find at least two automatic invocations about five minutes apart. Logs include the accepted GitHub run ID when available, or the reason a tick was skipped.
- Follow the [workflow runs](https://github.com/IFC-Chalaco/peru-seismic-dashboard/actions/workflows/igp-seismic-refresh.yml) on `main`. Compare successive **Validated heartbeat (UTC)** times and **Publication** results. A successful skip is not a new ingest. Compare [repository metadata](https://raw.githubusercontent.com/IFC-Chalaco/peru-seismic-dashboard/main/docs/data/dashboard_meta.json) → `last_run_utc` with **Last IGP check** on the [live dashboard](https://ifc-chalaco.github.io/peru-seismic-dashboard/) (Eastern time). Earthquakes themselves may be hours apart.
- The script skips concurrent checks, active or queued refreshes, and dispatches accepted within three minutes. It retries a server error on the read once, but never blindly retries an ambiguous POST. The next tick checks Actions again. A failed request is visible in Executions and does not set a cooldown. Check token expiry, repository access, rate limits and workflow inputs for HTTP errors.
- The workflow serializes all triggers. Both timers and automatic recovery recheck the latest validated snapshot; only a heartbeat **under three minutes** old can suppress ingestion. Manual dispatch with the checkbox clear still forces a rebuild. At 10 minutes the GitHub monitor opens a warning and scheduled checks can request recovery. At 15 minutes it escalates the same issue to critical; below 10 minutes it closes the issue. GitHub scheduling delays can delay notification.

To stop the independent timer, delete its trigger, revoke its dedicated token and remove the property. This does not change GitHub cron or the spreadsheet refresher.

References: [Apps Script clock triggers](https://developers.google.com/apps-script/reference/script/clock-trigger-builder#everyMinutes(Integer)), [script properties](https://developers.google.com/apps-script/guides/properties), [GitHub workflow dispatch](https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event).
