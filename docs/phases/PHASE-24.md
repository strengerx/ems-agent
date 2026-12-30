# Phase 24 — Device presence and live activity diagnostics

Local verification only. [Release decision](PHASE-15.md) remains unchanged.

## What the indicators mean

- **Dashboard: Live** means this browser has a Socket.IO connection to the API. Polling means REST is the fallback. Neither indicates an online employee. Reconnect refreshes the device list, overview and restricted status snapshots.
- **Presence** comes from the device's server-received heartbeat, not the browser connection. The default heartbeat is 10 seconds. The configured server cutoff is returned to the dashboard (120 seconds locally). A stored online flag alone is insufficient: the offline sweep runs separately and cannot run while the API is stopped. A new heartbeat writes status even when a sweep ran concurrently.
- **Live activity** is an authorized sample, not an activity log or screen stream. During the policy window, check the assignment, both participation decisions, live sharing, delivery switch, storage and eligible foreground app. A sample expires after at most 30 seconds, so an online device may legitimately have no live app. The status response never extends visibility beyond the sample or authorization deadline.
- **Delivery** concerns completed intervals. The local queue and bulk acknowledgement are independent of device presence. Past deliveries remain in history after a session ends.

## Troubleshooting

Open Devices and look at the last heartbeat (hover or tap for exact organization time) and the reason in Live activity. Presence and restricted activity status refresh every five seconds on the visible page. Fleet overview totals and filter membership use separate 30-second REST snapshots. Refresh to reconcile now.

On status failure the dashboard hides the app and reports Unknown instead of guessing offline. It retries automatically. Metrics and queue values may be from the previous report. Check API connectivity before troubleshooting employee settings. If a heartbeat timed out, check the running agent, enrollment and API first. If outside hours, check the published Asia/Kolkata schedule; do not republish merely to refresh.

## Verification

Run API tests and dashboard lint/build, then run node scripts/phase18/run.mjs from the agent repo with the pinned runtime. The disposable integration scenario checks a deliberately stale online flag, REST reconciliation after Socket.IO loss, visibility suppression during status-service failure, automatic recovery, signed activity receipts, consent withdrawal and policy disable. This does not change real assignments or consent.
