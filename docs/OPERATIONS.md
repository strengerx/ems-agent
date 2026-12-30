# Windows agent operations

The agent runs in an interactive Windows x64 user session. It reports device health independently of optional application observation. A silent package install does not authorize collection.

## First run in an isolated lab

1. Use the [Windows quick start](../README.md#quick-start-isolated-windows-lab-only) to install the pinned runtime and native modules. Keep an existing configuration and SQLite files intact.
2. Start the API, then use the dashboard to issue a short-lived enrollment token. Follow the [enrollment guide](phases/PHASE-01.md) and keep credentials out of Git and support tickets.
3. Confirm the heartbeat, assign the device, and publish the intended scope. The employee first reviews Activity privacy in the dashboard, then reviews it in the Windows tray.
4. Choose **Join and remember on this device** for restart continuity or **Join on this device** for this session only. A fresh authorization, the same agreement and an interactive session are still required.
5. Verify a permitted application appears for an authorized viewer, a closed interval reaches history, and pause stops observation. Online alone is not proof of participation.

## Troubleshooting and maintenance

- Run `node index.js --status` to inspect health. If enrollment is pending, check the selected environment and whether development startup entered isolated mode.
- If history lags, check pending and held records and the last confirmed receipt. Do not delete SQLite to resolve an authorization or delivery issue.
- Before updating, run `npm run docs:check` and the Windows tests. Follow the [deployment guide](phases/PHASE-34.md) for staging, verification, installation and retirement. Uninstall retains data.
- **Release hold:** do not deploy unsigned packages. Verify the rollback target independently; Stop can change the previous release. See the [stack audit](FINAL-STACK-AUDIT.md).

Update this guide when startup, consent, delivery or installer behavior changes. Keep dated lab evidence separate from release authorization.
