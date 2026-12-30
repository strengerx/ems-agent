# Phase 23.1 — Activity delivery and employee choice

Local integration verified with API 92d4e98 and dashboard f9a2760. [Phase 15 rollout remains on HOLD](PHASE-15.md). This is not production authorization or evidence of employee participation.

## Activate on a test device

1. Start MongoDB, the updated API and dashboard, then run the Windows agent in an unlocked interactive terminal. Set EMS_BULK_ENABLED=true in the local agent environment before startup. This workspace has it enabled; other installations default to off. Check the terminal for “bulk: enabled”. Unattended sessions cannot join.
2. Assign the enrolled device to an active employee. As admin open **Activity privacy → Configure activity policy**. Specify exact executable basenames, exclusions, days, start/end and future Asia/Kolkata expiry (sent as UTC). End 00:00 means end of day. Device and API both evaluate hours in Asia/Kolkata, independent of the Windows and server timezones. Exclusions win. Enable **Share allowed live app names with admins and managers** only if needed. Select **Publish policy**.
3. On the assigned account, review the policy and device. Participation is optional and independent of attendance. To participate, check consent, choose **Join policy**, then review the terminal notice and enter the displayed `join <revision>` command. Repeat terminal consent after restart. Each replacement policy requires fresh consent at both gates.
4. Use an allowed application during policy hours. Under **Devices → Live activity** an admin or manager can see the approved basename after authorization and a fresh observation. Device health uses Socket.IO; restricted activity status polls every five seconds. Live visibility is a sample, not a screen stream. Activity history follows interval closure and batch acknowledgement, not each heartbeat.

## Diagnose and stop

- **Collection** describes the latest observation, local participation or storage pause. No eligible app is not proof of inactivity.
- **Authorization** requires current assignment, active account, policy, hours, consent and a short-lived grant. If waiting, check terminal status and the next heartbeat.
- **Delivery** reports the switch and queue eligibility separately. Ready does not mean a row was delivered. Check completed intervals and receipts. Held rows cannot silently transfer to a different scope.
- **Pause participation** or **Decline** clears the server grant. The next status request suppresses the app. The agent learns of withdrawal on heartbeat or grant expiry (at most 30 seconds); use local pause for an immediate local stop. Past receipts remain. Admin **Disable policy** stops new authorization organization-wide, overriding legacy settings. Restart with EMS_BULK_ENABLED=false to disable local delivery independently.
- Live names are not sent on general device broadcasts. The API checks sample freshness at read time; MongoDB TTL cleanup is asynchronous. Neither screen contents nor window titles are part of the activity record.

## Reproduce verification

Run agent and API tests with `npm test` in each repository, dashboard `npm run lint` and `npm run build`, then `node scripts/phase18/run.mjs` from the agent with the pinned Node runtime, local MongoDB and Edge. The [monitoring scenario](../../scripts/phase23-1/monitoring.mjs) uses disposable accounts and a synthetic foreground observation, not a real employee desktop.

The scenario publishes in Edge, checks both consent gates, rejects an excluded executable, verifies the live basename, finalizes a SQLite interval, submits a signed batch, applies its receipt and checks the stored MongoDB employee, duration and title omission. It verifies dashboard history, denial after pause, decline and policy disable. Native Windows foreground capture on a real workstation remains a separate acceptance check.
