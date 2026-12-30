# Phase 16 - Unified stack stabilization and Git management

2026-12-29 | Local engineering baseline verified | Production: HOLD

Open [EMS-Stack.code-workspace](../../EMS-Stack.code-workspace) with all three
checkouts side by side. Select the intended repository in VS Code Source Control
before staging. The parent is not a repository; there are no submodules. Each
component owns its source, lockfile, checks and independent main branch.

| Component | History | Local verification on Windows x64, Node 24.24.0 |
| --- | --- | --- |
| [Agent](../../README.md) | Existing history retained; pre-phase HEAD ddb9a88 | Phase 15 verifier passed 8/8 evidence checks for f0be250, not a regression run on the working tree. Seven pre-existing source edits excluded. |
| [API](https://github.com/strengerx/ems-server/blob/main/README.md) | Initial 0389091, stabilized 64f2fe4 | Clean install: 21 tests passed in 3 suites using mocks. Native Rolldown binding restored locally from lockfile install; Rolldown and bcrypt load. |
| [Dashboard](https://github.com/strengerx/ems-client/blob/main/README.md) | Initial eabed49, checks 529961a | Clean install: lint and production build passed. A minified chunk exceeds 500 kB. No browser integration suite run. |

The API no longer logs registration bodies. The signature test now distinguishes
the signed path and query from the absolute request URL; authentication is unchanged.
Both new repositories include environment examples and Windows CI workflows.
Hosted CI has not run. No remotes are configured and nothing was pushed.

## Working across repositories

From the agent checkout, inspect each worktree independently:

```powershell
git status --short --branch
git -C '../EMS V2' status --short --branch
git -C '../EMS-CLIENT-RF' status --short --branch
```

Keep credentials, local data, dependencies and build output out of commits.
For a coordinated change, branch and review separately in each affected repository,
then record the three tested commit IDs together. In clean API and dashboard
checkouts run `npm ci --ignore-scripts` independently, then `npm test` for the API
and `npm run lint` followed by `npm run build` for the dashboard.

## Phase 17 handoff

Agree on registration, heartbeat and activity receipt formats between agent and
normal API. Test enrollment, heartbeat visibility, retry without duplicate records
and acknowledgement before local queue removal against a staging database.
Confirm the resulting state in the dashboard. The lab adapter and isolated checks
do not establish this compatibility or lift the [Phase 15 hold](PHASE-15.md).
