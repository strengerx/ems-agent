# Phase 03 - Observed activity time and crash recovery

**Local implementation, not production approval.** All exercises used synthetic activity in disposable databases. The workspace database and provisioned credentials were not migrated.

## What the timeline counts

The [collector](../../src/workers/activity-collector.worker.js) passes only valid enrolled foreground observations to the [timeline](../../src/repositories/timeline.js). Each successful sample commits the last observation, including when the foreground is unchanged. The first sample alone is worth zero elapsed time. Consecutive observations no more than four seconds apart are treated as continuous unless a session boundary or clock discontinuity intervenes. On a switch, the interval up to that poll belongs to the previous window. This is a sampling estimate, not proof of work or a precise input history.

The timeline rounds absolute monotonic readings to milliseconds before subtraction. UTC starts and ends use ISO timestamps with milliseconds. The API duration stays in seconds with up to three fractional digits. A single identity comparison uses app, title, path and PID. Only app and title are stored; path and PID remain transient. The live start derives from the committed segment, not a second comparison.

A transaction closes the old row and opens the next, each segment owning one stable UUID. Unchanged foreground is split at exact boundaries, including a boundary between two polls. Set ACTIVITY_SEGMENT_MS to an integer from 1000 to 2147483647; the default is 900000 (15 minutes). A closed segment is eligible for the next sync; an open row is not.

## Discontinuities and storage

- A missed span over 4000 ms at the default poll rate, a backwards clock or a wall/monotonic delta mismatch over 250 ms breaks continuity. The previous row ends at its last checkpoint. On rollback, collection waits until UTC catches up to the last credited end instead of generating overlapping dates. A fresh sample is required after suspension, lock or unavailable foreground.
- The local activity_gaps table separates restart, clock and unobserved intervals from credited activity. It has no window metadata or delivery path. Missed milliseconds use the larger nonnegative wall span or monotonic interval when available; on a clock adjustment this is an uncertainty estimate, not measured productive time. A session interruption records the gap at the next valid sample. It is not a complete ledger of offline or idle time. Gap records expire with the activity retention window.
- Startup only processes open pending rows. It closes at the checkpoint, never at startup. A missing, reversed or invalid checkpoint closes at the start with zero duration and quarantine reason unconfirmed-checkpoint. A future checkpoint after rollback must match the persisted duration. Recovery is atomic and repeatable. This does not repair or rewrite previously delivered durations.
- [Schema version 2](../../src/database/migrations.js) creates the gap table and lookup index after a verified snapshot. Existing v1 tables do not require a rewrite: SQLite numeric affinity retains fractional seconds. The [recovery procedure](PHASE-06.md) applies; older builds must not open a newer database. Protect original copies.

## Local checks - 28 December 2026

[Timeline tests](../../tests/timeline.test.js) simulate a 12-hour restart interval. With no checkpoint the credited duration is 0; with 20 seconds confirmed it is 20 seconds, not 43,200. The remaining 43,180 seconds are unknown. Repeating recovery changes zero rows. A separate process committed observations into WAL and was force-terminated without shutdown. Recovery retained 20 seconds and SQLite integrity passed.

Other fixtures cover 175 ms switches across UTC midnight, rollback during a replacement insert, an exact 4000 ms interval versus 4001 ms, session interruption, forward and backward steps, restart during a setback, segment splits and v1 migration. A separate accelerated WAL run with the old INTEGER duration declaration accounted for 3,600,123 ms across five distinct segments, none longer than 900 seconds.

The four-second threshold is a lab default, not fleet calibration. Validate timing under load and real suspend/resume, confirm fractional-second support with the server, and measure checkpoint write pressure during [Phase 08](../IMPLEMENTATION-PLAN.md).

The [clean-install baseline](../../output/phase00/ems-phase00-pgXS2Q/baseline.json) passed 55/55 tests, the build, both startup preflights and eight of nine probes. Production dependency audit: zero findings. Recovery probes recorded 0 unobserved seconds, 20 confirmed seconds and 0 changes on rerun. The harness exited 1 because one omitted row was still marked synced. That Phase 05 delivery defect remains a release blocker.
