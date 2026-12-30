# Phase 25 — Real-time operations dashboard

Local integration scope. [Phase 15 rollout remains on hold](PHASE-15.md).

## Operator workflow

1. In **Employees**, an administrator can create a department and use the selector on an employee row to assign or clear membership. Existing accounts have no department until assigned. Device enrollment and privacy decisions are unchanged.
2. In **Dashboard**, choose a department. All departments includes devices without an employee. Department views use the assigned employee's current department. The filter is a reporting control, not an access boundary.
3. Choose All devices, Online, Offline, Authorized, Sync warnings or Unassigned. Counts cover the entire selected department, not just the six visible cards. Offline includes disabled and never-seen devices. Authorization requires a fresh matching grant, policy, active assignment and sample. It does not mean an application is visible.
4. Cards use local category icons (browser, editor, chat, spreadsheet, document or generic app). No executable icon, screenshot or title is fetched. Click **Connections** for the previous 24 hours of online, offline and unknown intervals, or **Logs** for device activity. Unknown gaps are not inferred disconnections.
5. Select an employee on a card or timeline to focus the chart and history. **All employees** clears that focus. The device status buttons affect cards, not historical totals. Full reports and the device directory open their own filters.

## Data semantics

- Admins and managers only. Restricted status requests provide live names; names are never included in the fleet summary or heartbeat broadcast. During a status failure the live name disappears. See [Phase 24](PHASE-24.md).
- Fleet totals and live status poll every five seconds on the visible page. Reconnection invalidates fleet snapshots. Activity history and department options refresh every 30 seconds; Refresh requests both immediately.
- The rolling 24-hour chart shows the six largest application totals. Percentages use **all** approved application time. Only receipt-backed intervals count; intervals are clipped to the window. Attribution uses the employee on the receipt, not today's device owner. Department grouping follows current membership, not a historical department snapshot. Simultaneous device time may overlap; these figures are neither attendance nor productivity scores. Times display in Asia/Kolkata.
- Sync warnings count online devices with storage pause, unavailable queue metrics, held rows, an incompletely confirmed batch or oldest pending age of at least five minutes. Offline cards retain their last report. A pending row alone is not a failure. Check the storage hint, receipts, network and policy window before retrying. A confirmed batch clears the receipt warning. Receipt evidence is process-local and optional for older agents; restarting clears it.
- Deploy the API before the dashboard and agent. The new heartbeat fields are optional; the former strict API schema cannot accept them. Existing records need no migration.

## Reproduce

Run API tests, client lint/build and agent tests. On the pinned Windows runtime, run node scripts/phase18/run.mjs with MongoDB and Edge available. Disposable fixtures cover full-fleet totals, department creation and assignment, employee denial, manager access, authorization changes, a failed then confirmed receipt, usage attribution, timeline filtering, a narrow viewport and connection history. Production fleet sizing and multi-host qualification remain separate work.
