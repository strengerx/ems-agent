# Phase 18 - Dashboard operational readiness

2026-12-29 | Verified locally in Edge | [Production HOLD](PHASE-15.md)

Companion versions: [API](https://github.com/strengerx/ems-server/blob/main/README.md) 8f4c5f8 and
[dashboard](https://github.com/strengerx/ems-client/blob/main/README.md) efa047c. Use the same agent
checkout as this report for the [browser suite](../../scripts/phase18/browser.mjs).

## What operators can do

- **Overview:** Inspect counts for the whole fleet, not just the displayed page.
  Follow cards to online, offline, unassigned and rolling 24-hour activity views.
  The timestamp identifies the last server snapshot. Lists refresh every 30
  seconds while visible. Live in the header refers to Socket.IO connectivity;
  Polling means the dashboard is relying on HTTP refresh.
- **Devices:** Search by identifier, hostname, username or IP when reported.
  Check last seen, CPU and memory, paused delivery, held rows, pending depth and
  oldest pending age. Missing readings are unknown, not zero. Offline queue
  values are historical snapshots. A queue warning means a pause, held rows or
  unavailable metrics on an online device; empty does not prove delivery.
- **Enrollment:** An administrator generates a single-use token, transfers it
  privately and assigns the registered endpoint to an active employee. Clearing
  the displayed token does not revoke it. Unassigning invalidates the activity
  grant. Assignment alone does not replace policy and local participation.
- **Activity history:** Follow a device link or filter by exact application,
  device ID and local dates. The end date includes that full day. The API uses
  UTC start-inclusive, end-exclusive bounds and stable order for equal times.
- **Roles:** Admins manage enrollment, employee accounts and assignment.
  Managers can view fleet and activity data. Server authorization is enforced
  independently of navigation. Session changes clear query and device caches.

## Reproduce the local checks

Use Windows x64, Node 24.24.0, MongoDB 8, Microsoft Edge and the three sibling
checkouts with dependencies installed from their respective lockfiles. The
dashboard now includes playwright-core as a development dependency. From the
agent run `npm run test:dashboard`. To override the MongoDB executable, append
`-- "C:/path/to/mongod.exe"`. No credentials or persistent database are needed.

The runner exercises the [Phase 17 integration](PHASE-17.md) first. It uses a
temporary database and agent data directory, a production Vite build configured
for loopback, exact local HTTP and socket origins, and headless Edge. It checks
56 devices, 23 events and three synthetic accounts. It does not deploy anything.

Passed: real login, global counts, literal search beyond page one, time bounds,
masked enrollment token, live heartbeat and queue changes, paged history,
employee search, assignment and removal, manager routing and API write denial,
inactive employee rejection, and mobile viewport overflow check. Dashboard lint
and TypeScript passed; route splitting reduced the largest minified JavaScript
chunk from 503.78 kB to 376.38 kB. API tests: 21 passed. Agent tests: 90 passed.

## Remaining qualification

Use explicit production origins and HTTPS. Rehearse the [database upgrade](https://github.com/strengerx/ems-server/blob/main/README.md)
on a backup before any existing-site deployment. Check hosted browser sessions,
fleet-scale load, time-zone policy, signed builds and rollback separately.
This test used a disposable local server, not the production service.
