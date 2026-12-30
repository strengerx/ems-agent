# EMS Agent (V2)

[Operations guide](docs/OPERATIONS.md) ? [EMS server](https://github.com/strengerx/ems-server) ? [EMS client](https://github.com/strengerx/ems-client)

**Release status: lab only.** [Stack audit and rollout conditions](https://github.com/strengerx/ems-agent/blob/main/docs/FINAL-STACK-AUDIT.md)

[Documentation index](docs/README.md) | [Audit](docs/AUDIT.md) | [Implementation plan](docs/IMPLEMENTATION-PLAN.md) | [Phase 13 installer and recovery](docs/phases/PHASE-13.md) | [Phase 14 fleet lab](docs/phases/PHASE-14.md)

Windows lab agent for machine health and optional foreground app observation.
**Activity is off by default.** An interactive participant, valid local policy
and fresh server authorization are required. See [Phase 09](docs/phases/PHASE-09.md)
for the notice, controls, policy example and server changes. Do not use
foreground observations as attendance or proof of work.

**Release status: HOLD.** See the [dated release review](docs/releases/2026-12-28-2.0.0.md) and [Phase 15 qualification procedure](docs/phases/PHASE-15.md). A successful local evidence check does not authorize rollout.

## Restart without retyping a policy ID

After joining in **Activity privacy**, wait one heartbeat, open the EMS Windows tray icon and choose **Join and remember on this device**. This is optional and limited to that agreement. The terminal alternative is **remember**. See [Windows deployment and participation](docs/phases/PHASE-34.md).

## Regression checks

See [Phase 10](docs/phases/PHASE-10.md) for the Windows clean-install and lifecycle gate
(`npm run test:windows`) and the portable subset (`npm run test:portable`).
The Windows gate checks that omitted records stay pending. See [Phase 05](docs/phases/PHASE-05.md)
for the signed MongoDB staging exercise (`npm run test:staging:local`). It runs separately from CI.

## Operator diagnostics

Use `node index.js --status` to read the private health snapshot without
opening SQLite, or `node index.js --diagnostics <absolute-new-file.json>`
to create a redacted local support report. See the [operator runbook](docs/phases/PHASE-12.md)
for exit codes, alert thresholds, escalation and privacy limits.

## Performance lab

Run `npm run perf` on the pinned Windows installation for a short paced
baseline, an accelerated 72-hour SQLite workload and a fixed loopback ramp.
The separate `npm run perf:soak` uses wall-clock pacing for three days.
Neither command contacts EMS or measures staging capacity. See the
[Phase 11 report](docs/phases/PHASE-11.md) for assumptions, budgets and limitations.

## Quick start (isolated Windows lab only)

`npm run dev` uses the project-local Node 24.24.0 watcher without changing system Node.
Run `.\scripts\windows.ps1 install` first if dependencies are missing or built for another Node version.
If a legacy database or nonempty WAL is present, the watcher announces **isolated dev**:
each restart uses a fresh temporary database, ignores checkout credentials and disables
enrollment and bulk delivery. An enrollment-pending warning is expected in that mode.
Normal startup still requires legacy storage reconciliation.

Use Windows x64 and Node 24.24.0 with matching native dependencies. For a new lab only, use the
loopback example and synthetic credentials. Never overwrite a provisioned
environment or point a test at an existing agent database. See the
[Phase 01 security notes](docs/phases/PHASE-01.md) before upgrading: legacy credentials
require repair and the old HTTP defaults now require explicit lab opt-in.

```powershell
.\scripts\windows.ps1 install
.\scripts\windows.ps1 test
.\scripts\windows.ps1 build
```

The wrapper provisions a project-local Node/npm toolchain if needed. It does
not change the system Node version. With the pinned Node already selected,
standard npm commands work too. See [Phase 04](docs/phases/PHASE-04.md) for clean install,
configuration and preflight. A detected legacy database blocks startup until
reconciled. Do not delete it or bypass the check. See the [offline recovery drill](docs/phases/PHASE-06.md)
for verified snapshots, empty-directory restores and credential review.

## Project structure

```
index.js                     entry point
src/
  app.js                      device bootstrap + worker orchestration + graceful shutdown
  config/index.js             centralized, validated env config
  constants/                  shared enums (RegistrationStatus, SyncStatus)
  database/sqlite.js          SQLite schema + connection lifecycle
  repositories/                data access only (device, activity)
  collectors/                  raw data collection (active window, system metrics)
  services/                    business logic + outbound HTTP (device registration/heartbeat, activity sync)
  workers/                     the three interval loops that tie collectors+services+repositories together
  utils/                       logger, http client (retry/backoff), worker runner, misc helpers
scripts/build.js              esbuild bundling for deployment
tests/                        node:test scaffold
```

## What the agent does

1. **Device bootstrap** — on startup, ensures a local device record exists
   (generating a UUID if needed) and registers it with the server using
   `E_TOKEN` only for a new, pending device. New credentials are bound to
   the enrolling Windows user. Blocked devices do not automatically re-enroll.
2. **Activity collector** (every 2s) checks the agent's own Windows session
   before and after foreground sampling. Only an enrolled, unlocked, active
   session with current participation and authorization can record an allowed app name. See [Phase 02](docs/phases/PHASE-02.md).
   Each confirmed sample checkpoints the [activity timeline](docs/phases/PHASE-03.md).
3. **Heartbeat** (every 10s) reports machine health independently of session
   availability. It carries no foreground or idle data. Participating clients request a short-lived grant.
4. **Activity sync** is disabled by default. It requires a [version 1 receipt server](docs/phases/PHASE-05.md).
   Only isolated fixtures should opt in. [Storage protection](docs/phases/PHASE-08.md)
   pauses collection at the row, byte or free-space threshold. Heartbeats
   report the reason and queue depth even when bulk delivery is off.

## Changes from V1

**Removed dead code** that existed in the original but was never used:
- `src/startup/bootstrap-clone.js` and `src/queue/event.queue.js` — earlier
  drafts of `bootstrap.js`/`activity.service.js`, not imported anywhere.
- An empty, never-implemented `src/api/` directory.
- 7 collector files (`cpu`/`disk`/`memory`/`network`/`processes`/`time`/
  `system.info`/`system.exporter`) that were fully built but never wired in —
  the heartbeat instead duplicated a smaller, slightly different version of
  the same logic inline. These are now consolidated into
  `src/collectors/system-metrics.collector.js`, which both device
  registration and heartbeats use, so there's exactly one implementation.
- Unused `node-cron` dependency.

**Bug fixes:**
- `response?.data?.data._id` would throw if `data.data` was ever undefined
  (only the first `?.` was optional-chained). Fixed to `data?.data?._id`.
- Startup recovers open pending rows at their last confirmed observation.
  Missing or invalid checkpoints receive zero credit and are held for review.
  Clock changes and gaps over four seconds break continuity.
- Activity sync payloads sent a `syncStatus` field that was hardcoded to
  "unsynced" on every request, including ones that just succeeded —
  meaningless data now removed from the payload.
- `npm run build` pointed at a `build.js` that didn't exist. `scripts/build.js`
  now does a real esbuild bundle of the app code (native deps like
  `better-sqlite3` stay external and ship via `node_modules`, same as before).

**Resilience:**
- Registration and sync retry with
  exponential backoff on network errors, 429s, and 5xx responses
  (`src/utils/http-client.js`). Heartbeat uses one attempt per worker cycle; failure cancels activity authorization.
- [Worker supervision](docs/phases/PHASE-07.md) limits each data root to one active agent,
  cancels network retries and gives graceful shutdown a 15-second deadline.
- Config is centralized and validated at startup (`src/config/index.js`)
  instead of being read ad hoc via `process.env.X` in five different files;
  a missing `E_TOKEN` now logs a clear warning immediately rather than
  failing silently later on the first registration attempt.
- Logger is environment-aware: pretty-printed in development, plain JSON in
  production (previously always pretty-printed, which is awkward for log
  aggregation in prod).

## Environment variables

See `.env.example`. All variables the code reads:

| Variable | Purpose | Default |
|---|---|---|
| `NODE_ENV` | `development`, `test` or `production` | `development` |
| `EMS_ENV_FILE` | Absolute configuration file path supplied by the process | installation-local `.env` |
| `EMS_DATA_DIR` | Absolute private data directory outside the installation | `%LOCALAPPDATA%\EMS Agent\V2` |
| `LOG_DIR` | Log directory under the data root | `logs` |
| `LOG_MAX_SIZE_MB` | Production log rotation threshold | 10 |
| `LOG_RETENTION_DAYS` | Maximum log age in days and retained rotation count, plus active file | 14 |
| `EMS_EXPECTED_VERSION` | Optional approved numeric release version for drift alerts | unset |
| `LOG_LEVEL` | pino log level | `info` (prod) / `debug` (dev) |
| `E_TOKEN` | bootstrap token for initial registration only | — |
| `EMS_ALLOWED_ORIGINS` | Comma-separated exact HTTPS origins, e.g. `https://ems.example.org` | empty |
| `EMS_ALLOW_LAB_HTTP` | Allow loopback HTTP in development/test only | false (true in lab example) |
| `DEVICE_REGISTER_URL` | registration endpoint | `http://localhost:3000/api/devices/register` |
| `DEVICE_HEARTBEAT_URL` | heartbeat endpoint | `http://localhost:3000/api/devices/heartbeat` |
| `DEVICE_ACTIVITY_SYNC_URL` | activity bulk-sync endpoint | `http://localhost:3000/api/activities/bulk` |
| `EMS_BULK_ENABLED` | Enable activity delivery for isolated tests only | false |
| `EMS_QUEUE_MAX_BYTES` | Estimated pending and quarantined activity budget | 8388608 |
| `ACTIVITY_SEGMENT_MS` | Maximum foreground segment length in ms (1,000 to 2,147,483,647) | 900000 |
| `AGENT_VERSION` | reported to server | `package.json` version |

## Scripts

- `npm run dev` — run with Node watch mode
- `npm start` — run once
- `npm run build` — bundle to `dist/` with esbuild
- `npm test` — run the test suite
- `node index.js --check` — validate configuration, storage access and native dependencies without starting workers
