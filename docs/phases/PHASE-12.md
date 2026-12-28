# Phase 12 - Local operator status and incident runbook

**Lab only. Rollout remains on hold.** Alerts are local codes in a private snapshot and the agent log, not a fleet pager. An offline process cannot page anyone. An external monitor must query status, check the lifecycle and timestamp, and route incidents. No new HTTP reporting or remote support channel was added.

## First response

Use the pinned Windows x64 runtime from the installation directory and the same account, data root and configuration as the agent. For an authorized lab installation:

```powershell
node .\index.js --status
$code = $LASTEXITCODE
# Optional: create one report in an existing, access-controlled case directory.
node .\index.js --diagnostics 'C:\EMS-Support\case-0001.json'
```

- Status writes JSON to stdout. Exit 0 means no active alert codes; **check lifecycle separately** because an orderly stop is not an alert. Exit 2 means one or more alerts including stale or missing evidence. Exit 1 means a command or startup error; verify installation, settings and permissions. Diagnostic export exits 0 on creation, 1 on error. It requires a new absolute JSON filename; it does not overwrite or transmit a file.
- [Entry point](../../index.js) runs configuration, legacy-path and ACL checks. These may create a missing private directory. Neither diagnostic command starts workers, takes the agent lock, runs SQLite migrations or opens the database. If preflight fails, capture its safe failure category; do not change the data directory to get a green result.
- [Monitor](../../src/ops/monitor.js) replaces one private `operator-status.json` at startup, every 10 seconds and after worker shutdown. A failed write can leave the previous file in place. A missing, malformed, oversized or linked snapshot is unavailable. A running snapshot older than 30 seconds or dated in the future is stale. A stopped snapshot is historical. All absolute times are UTC Unix milliseconds, durations are milliseconds and sizes are bytes. Null means unknown or not observed during this process, never zero. Event timestamps and worker counters reset on restart.
- [Status and export](../../src/ops/status.js) project only documented measurements and fixed states on write and read. The local policy revision must be a public identifier; do not encode names or secrets. Export substitutes a revision hash. It includes operational timing and queue counts, so restrict access even though it contains no device ID, event UUIDs, activity content, environment dump, raw logs, DB, credentials, paths, request bodies or response text. Use an approved private destination and case retention process. Do not attach the data directory or an unreviewed console transcript.

## Reading the signals

| Signal | Interpretation |
|---|---|
| lifecycle, agentVersion, reportedVersion | Running, stopped, migration/startup failure or unknown. Compare package version with reported version and optional EMS_EXPECTED_VERSION (numeric major.minor.patch). The CLI defaults to its own package version as comparison. |
| participation, policyRevision, collection | A declined, paused, off-hours or review-only participant is not a collector failure. No eligible observation can mean idle, locked, excluded or otherwise unknown. It says nothing about work or attendance. |
| lastObservationAt | Latest successfully committed eligible sample, not a current app or proof that observation continues. |
| lastHeartbeatAt / lastAuthorizedHeartbeatAt | Successful application heartbeat versus an explicit valid activity grant. A health reply alone never authorizes collection. No grant is expected during a planned pause. |
| delivery, eligibleSince | Disabled, blocked, no eligible batch or pending. The timer covers closed pending rows in the current scope, not all historical rows. A storage pause may still allow delivery. |
| lastAcceptedUploadAt / unverifiedReceipt | The preview response reported the exact submitted set of UUIDs without conflicting status. HTTP 200 alone is insufficient. Ambiguous responses latch a warning for this process. Neither the timestamp nor local sync flags prove durable acceptance. The known Phase 05 bug may still mark omitted rows synced. |
| storage | Pending and held (quarantine) counts, combined queue rows, estimated queue bytes, byte limit, oldest pending age, database, WAL, logs, backups and free disk. Pending includes open and unscoped rows; oldest age is not proof of a delivery stall. |
| workers | Registration, collector, heartbeat, sync, retention and WAL states. failureCount is consecutive failed tasks; failures is cumulative this run. Individual HTTP retries are not separate task failures. |

## Alert routing and recovery

The first responder verifies timestamps and scope, saves a redacted report and follows the applicable row. If multiple alerts appear, recover storage and enrollment before diagnosing transport. Confirm recovery on two fresh snapshots. The owners below are functional roles; assign named on-call contacts before a pilot.

| Alert / trigger | First responder and action | Escalation and clearance |
|---|---|---|
| status-unavailable, status-stale, startup-failed or unexpected stop | Endpoint operations: verify process lifecycle, account, data root, clock, free space and preflight. Do not start a second writer. | Endpoint engineering: resolve access or startup failure. Require advancing running snapshots. |
| heartbeat-stale: registered but no successful application heartbeat for over 60 s since startup or last success | Network operations: check approved service availability, DNS, proxy, TLS chain and endpoint clock. Compare enrollment and heartbeat failures. Never disable certificate checks. | EMS API owner: verify service health and response shape. Require a new health timestamp; check participant authorization separately. |
| delivery-stalled: fresh heartbeat and continuously eligible batch without a complete reported receipt for 120 s | Integration support: check delivery mode, eligibility, queue age, sync failures and throttling. Preserve the queue. | Delivery API owner: reconcile UUIDs through an approved server-side investigation. Require verifiable progress, not just declining local counts. |
| receipt-unverified: incomplete or ambiguous batch reply | Integration support: stop further bulk testing, retain evidence and document the interval. Never mark rows manually or treat an empty queue as recovery. | API and data integrity owners: reconcile durable outcomes and resolve [Phase 05](../IMPLEMENTATION-PLAN.md). A restart clears the local latch, not the incident. |
| disk-pause, storage-pause, storage-unavailable | Endpoint operations: check free space, queue rows/bytes, reason and volume access. Follow [pressure recovery](PHASE-08.md). Never remove DB sidecars, pending data or incident backups. | Storage owner: restore at least 384 MiB free, fewer than 8,000 queued rows and less than 80% byte utilization. Verify pause cleared and metrics available. |
| enrollment-failed: repair, revocation or three consecutive registration failures; enrollment-pending: stopped without credentials | Provisioning support: distinguish missing bootstrap, outage and blocked enrollment. Verify the enrolling account. Do not request tokens in a support ticket. | Identity/security owner: validate issuer records and use [authorized repair](PHASE-01.md). Do not override a revocation. Verify registered state and successful heartbeat if approved. |
| migration-failed | Endpoint operations: stop upgrade attempts, preserve the original DB, WAL, backups and ACLs. Check version compatibility and available migration space. | Database owner: use the [offline recovery procedure](PHASE-06.md), verify integrity, identity and queue counts before restart. Never lower schema version by hand. |
| version-drift | Release operations: compare the running package, declared version and approved release ring. Verify artifact digest. | Release engineering: correct misconfiguration or deploy the approved package. Do not mask drift by relabeling an old build. |
| worker-failing: three consecutive failed tasks | Endpoint operations: identify the worker and correlate with storage, authorization and network status. | Worker component owner: inspect a synthetic reproduction. Verify consecutive failures reset and the appropriate worker resumes or completes. |

## Logging and local evidence

Production rotation uses [Pino](../../src/utils/logger.js) with daily rollover and a default 10 MiB threshold. [Retention](../../src/ops/retention.js) sweeps at startup and hourly, using modification age, rotation count and aggregate size across restarts. Defaults: 14 days, 14 rotations plus the active file, nominal 150 MiB. The newest active rotation may exceed the threshold until rollover; this is not a hard filesystem quota. Only regular single-link files matching the agent rotation pattern are eligible. A failed sweep emits a fixed warning. Developer stdout and external log sinks need separate retention.

- [Failure injection](../../tests/operations.test.js): stale snapshots and heartbeat, healthy heartbeat with stalled delivery, planned pause, disk pressure, enrollment failure, version drift, migration failure, invalid and partial receipts, tampered snapshots, export canaries and rotation cleanup.
- [Worker tests](../../tests/enrollment.test.js): live application timestamps with synthetic foreground and mocked requests, plus existing pressure, revocation, cancellation and log-redaction checks.
- [Bundled CLI tests](../../tests/recovery.test.js): status while another process owns the lock, status during the running agent, controlled shutdown, exported canary scan and a deliberately newer disposable schema that must report migration failure. No live workstation database is used.
- Outstanding: independently witnessed operator drill, fleet routing and timing, staging response contract, retention approval and named on-call contacts. No release sign-off is implied.

**28 December 2026:** The [Windows clean-install report](../../output/phase00/ems-phase00-DfF0Oa/baseline.json) recorded 83/83 tests passing, no skips, a successful build and relocated lifecycle checks, and zero production dependency audit findings. The portable subset passed 23/23 locally on Windows. Eleven of twelve probes passed. The new partial-receipt diagnostic correctly withheld the acceptance timestamp, but the separate Phase 05 probe still detected one omitted row marked synced. The gate exited 1; keep bulk disabled.
