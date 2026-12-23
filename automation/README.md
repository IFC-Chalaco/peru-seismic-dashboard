# Optional independent IGP heartbeat check

Use this if both GitHub schedules run late. A standalone Google Apps Script checks the public heartbeat on `main` every 10 minutes. When the last successful ingestion is at least 20 minutes old, missing or invalid, the script requests the GitHub stale-alert workflow. That workflow rechecks the repository and decides whether to refresh or alert. The script never reads or writes your spreadsheet. Both services can experience delays.

## Setup

1. Wait until the updated `igp-seismic-stale-alert.yml` is on `main`. Create a **private standalone project** at [Apps Script](https://script.google.com/home) and paste [igp-watchdog.gs](igp-watchdog.gs) into its editor. Keep your Sheets refresher separate.
2. Create an expiring [fine-grained GitHub token](https://github.com/settings/personal-access-tokens/new) restricted to `IFC-Chalaco/peru-seismic-dashboard` with **Actions → Read and write**. Only the default Metadata read permission is otherwise needed. This grants access to other Actions operations in the repository too.
3. Store the token in **Project Settings → Script Properties** as `IGP_GITHUB_TOKEN`. Keep it out of code and logs. Anyone who can edit the script could access it. Rotate before expiration.
4. Save and run `checkIgpHeartbeat` once. Authorize the external request, then check **Executions**. A healthy feed needs no GitHub dispatch, so the token is only exercised when recovery is needed.
5. Add one trigger for `checkIgpHeartbeat` under **Triggers → Add Trigger → Time-driven → Minutes timer → Every 10 minutes**.

The script skips overlapping runs and waits nine minutes after an accepted dispatch before requesting another. Check **Executions** for network or authorization failures and [GitHub Actions](https://github.com/IFC-Chalaco/peru-seismic-dashboard/actions/workflows/igp-seismic-stale-alert.yml) for the result of each request. To stop, delete this trigger, revoke the token and remove the script property.

References: [GitHub workflow dispatch](https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event), [Apps Script properties](https://developers.google.com/apps-script/guides/properties) and [time-driven triggers](https://developers.google.com/apps-script/guides/triggers/installable#time-driven_triggers).
