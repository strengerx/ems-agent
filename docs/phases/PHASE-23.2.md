# Phase 23.2 — Windows tray and employee activity privacy

Extends [Phase 23.1](PHASE-23.1.md). Local validation only; [rollout remains on hold](PHASE-15.md).

## Start and participate

1. Start the updated API and dashboard. In **Devices**, open the employee assignment dialog. Enter an optional recognizable device name and save. A name-only change leaves the employee assignment and consent unchanged. This is a server label, not a Windows rename. The Windows name stays on the local machine; compare the device ID if the names differ.
2. Start the agent in the employee's Windows desktop session. Windows PowerShell, .NET WinForms and the Windows notification area are required for the tray. Check hidden icons if necessary. No Windows service, scheduled task or automatic login is installed.
3. On the employee account, open **Activity privacy**. Read the current policy and choose whether to join for that device. The activation checklist updates while the page is visible.
4. Click the EMS tray icon and review the allowed apps, exclusions, schedule, expiration, sharing and retention notice. **Join on this device** confirms the displayed policy for this session. No UUID entry is needed. The two decisions are independent. An unlocked interactive session and a fresh API grant are required.
5. Hover over the icon for the latest state. An information icon indicates authorization, not necessarily a recorded interval. The warning icon indicates a local pause. Right-click to pause or open the review for Resume or Decline. Closing the review returns to the tray. Stopping the agent ends the session.
6. The startup checkbox offers automatic review when a policy arrives versus opening it manually. The prompt preference is independent of [Phase 34 remembered participation](PHASE-34.md). Neither choice consents on the employee's behalf. The terminal remains available as a fallback.

## Visibility and troubleshooting

- **My activity history** lists the signed-in employee's delivered intervals only, 25 at a time, newest receipts first. It is not attendance. Local pending intervals are absent until acknowledged. The API derives the employee from authentication and rejects arbitrary employee filters.
- No policy: check assignment and publication. Waiting: check both decisions, heartbeat, Asia/Kolkata policy hours and expiry. No eligible app: check the allowlist and exclusions. Delivery off: check EMS_BULK_ENABLED and restart the agent. Missing tray: check Windows notification settings and PowerShell availability; restart the agent after resolving a tray failure.
- A replacement policy invalidates old decisions. The agent shows a Windows notification when it receives the change; Windows notification settings may suppress it. The open privacy page also displays an alert. Locked and stale join requests cannot authorize collection.
- Only executable basenames are observed. Window titles can contain messages, URLs, client names and document details, so neither the collector nor the personal-history projection includes them.

## Validation

Run agent and API tests with npm test, the agent build with npm run build under the pinned runtime, dashboard lint/build, and node scripts/phase18/run.mjs for the isolated MongoDB/SQLite/Edge flow. The [tray tests](../../tests/tray.test.js) run WinForms with a hidden test icon, send a synthetic policy through the real pipe and check the Join event. Manually verify taskbar placement, notification visibility and scaling on each supported Windows desktop before rollout.
