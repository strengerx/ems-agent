# Phase 08 - Offline storage limits and disk pressure

**Deployment change:** bulk activity delivery is off by default. Existing installations without EMS_BULK_ENABLED=true will queue locally instead of sending. Keep it off outside synthetic tests: an incomplete server receipt can still acknowledge the wrong rows. Heartbeats and registration are independent; disabling bulk does not disable heartbeat activity fields. This is not a privacy switch.

## Policy and operator response

The [capacity guard](../../src/database/capacity.js) checks the agent data volume and the local activity queue. It includes the open activity and all pending and quarantined activities. The separate system snapshot cache is not an outbound activity queue. Retained synced data, logs, gaps, WAL and backups affect physical space, not the logical queue limit.

| Signal | Pause if any condition holds | Resume only when all conditions hold |
|---|---|---|
| Pending plus held | At least 10,000 rows | Below 8,000 |
| Estimated queue bytes | At limit, or insertion would exceed it | Below 80% of limit |
| Available data-volume space | Below 256 MiB or measurement unavailable | At least 384 MiB and a successful check |
| Storage write failure or rejected insert | Stop and retry later | At least 30 seconds before retry in the running process |

The queue ceiling defaults to 8 MiB (EMS_QUEUE_MAX_BYTES=8388608, integer bytes, minimum 1024). It is not a cap on the physical database. Counters are rebuilt at startup and maintained transactionally on the agent's single writer. Each proposed segment is checked inside the timeline transaction. A failed insert rolls back the entire transition. A pause schedules a durable resume check if SQLite is writable; on a full volume the in-memory stop still applies. Restart cannot guarantee persistence of a marker that could not be written.

1. Check the storage section of a signed heartbeat, collector status and local pause/resume logs. Look for rows, bytes, disk, unavailable, write-error or recovery. The heartbeat includes pending/held counts, estimated bytes, age of the oldest pending row, database, WAL, backup and log file sizes, free space and delivery mode. No stored titles, file paths or credentials are included in the storage fields.
2. While paused the [collector](../../src/workers/activity-collector.worker.js) clears live state and stops reading the foreground. It finishes the current interval at the last confirmed checkpoint. If that write fails, the previously committed checkpoint remains for retry or startup recovery. On a fresh observation the missing span is recorded as pressure rather than work. An enabled sync worker can still drain completed pending rows; quarantined rows need explicit review.
3. Restore free space through approved storage operations. Do not delete pending data, SQLite sidecars or incident backups to clear an alarm. For queue pressure, reconcile held records and delivery with the issuer. A disabled queue cannot drain itself. Confirm the lower thresholds and a fresh observation before declaring recovery.

[Maintenance](../../src/database/maintenance.js) yields between 256-row ranges, retains interrupted deadlines, and skips scheduled work during pressure. Backup verification streams file content. Routine checkpoints are passive; analyze is limited and online vacuum is deferred for enrolled agents or databases above 16 MiB. The 16 MiB SQLite journal reuse setting is not a hard WAL cap. Pinned readers, an unavailable volume and growth of the historical database still need operational monitoring.

## Local evidence - 28 December 2026

Synthetic SQLite fixtures with 10,000 rows, UUID and time indexes, a 36-byte device ID and an 18-byte app name grew by approximately 489, 710 and 1,564 bytes per row for 80-, 256- and 1,024-byte titles. The estimator charges 448 bytes plus UTF-8 lengths of device ID, app, title and quarantine reason. At 256 title bytes this is 758 bytes per row, so 10,000 fit under 8 MiB. Large records hit the byte limit earlier. These measurements are lab sizing, not a fleet guarantee.

- [Accelerated tests](../../tests/capacity.test.js) simulated 24 hours at two-second polling with one change per 30 seconds: 43,201 observations, 2,881 rows including the final boundary, and 86,400 credited seconds. At one switch every two seconds the 10,000-row limit was reached after 19,998 seconds (5 h 33 min 18 s). Simulated delivery of 2,001 rows allowed capture to resume without deleting any rows.
- Tests exercised UTF-8 oversize rejection, quarantine, exact disk thresholds, failed free-space measurement, restart with a latched pause, WAL growth, bounded retention and rollback after a real SQLITE_FULL using a disposable database page quota. [Worker tests](../../tests/enrollment.test.js) verified that foreground reads stop, the previous row closes, resume produces a gap, disabled sync makes no request and an enabled mock drain works during a pause.
- No workstation disk was filled. An actual full isolated Windows volume, power loss, prolonged pinned readers, production heartbeat compatibility, live network reconnect and signed server receipt reconciliation remain outside this local evidence. The synthetic day is not a 24-hour wall-clock soak. Rollout remains on hold.

The [clean-install baseline](../../output/phase00/ems-phase00-egJQe1/baseline.json) passed 64/64 tests, the Windows build and both startup checks. The production dependency audit reported zero findings. Eight of nine probes passed. The baseline explicitly enabled delivery against loopback to preserve the Phase 05 regression test; it exited 1 because one omitted row was marked synced.
