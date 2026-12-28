# Phase 07 - Worker supervision and shutdown

**Local Windows lab only.** No production rollout or live migration. Use the [isolated installation](PHASE-04.md) and [recovery procedure](PHASE-06.md).

## Startup and ownership

The [entry point](../../index.js) validates private storage and obtains an [exclusive Windows file handle](../../src/config/instance.js) before importing the application, migrating SQLite or running snapshot/restore. A competing process targeting that root fails before opening the database. The preflight-only check does not reserve the root. The handle protects this destination, not another installation supplied as an external snapshot source: stop the source writer first.

The empty marker is expected after exit. Never use its presence or a PID to decide that an agent is running. Windows releases the handle on termination, including a crash. If a launch fails, check the other process, directory ACL and marker type before retrying; do not delete or replace the marker to force entry.

## Worker contract

The [runner](../../src/utils/worker.js) passes an AbortSignal to each task. A task finishes permanently by returning a stop result. External stop cancels scheduling and joins the same completion promise. The runner also prevents a legacy task from awaiting itself. Registration participates in the same shutdown as collection, heartbeat, sync and both maintenance workers.

Network workers spread their first attempts over one second. Consecutive handled and thrown failures increase the counter. Network backoff starts at twice the normal interval with up to two seconds of jitter and caps at 120 seconds. A successful run resets the counter. Repair and revocation stop retries and remain distinguishable from normal completion. Worker status exposes state, run time, duration, consecutive failures and scheduled delay.

## Shutdown and recovery

On SIGINT, SIGBREAK or a delivered SIGTERM, the [shutdown coordinator](../../src/utils/shutdown.js) starts one 15-second deadline shared by all callers. It interrupts worker sleeps, HTTP requests and retry delays. After all workers settle, it releases HTTP agents, closes SQLite and waits for the logger flush callback. A graceful collector stop records the last observed timestamp, not the time spent waiting for shutdown. Crash recovery and continuous checkpoints remain Phase 03 work.

- Exit 0: orderly shutdown.
- Exit 1: startup refusal or a shutdown step failed. Check service diagnostics before restarting.
- Exit 2: deadline expired. A fixed diagnostic goes to stderr and the process exits without closing the database under a live writer. Preserve the WAL and verify recovery before resuming.

The deadline starts when JavaScript receives the signal. It cannot preempt a synchronous native call or turn an OS force-kill into graceful shutdown. Capture stderr in the supervisor. Cancellation does not prove the remote endpoint rejected a request. Reconcile ambiguous enrollment and batch results with the issuer; do not treat local cancellation as a receipt. Server idempotency remains Phase 05 work.

## Local verification - 28 December 2026

- [Worker and enrollment tests](../../tests/enrollment.test.js) held real loopback HTTP responses open during enrollment and signed sync. Stop interrupted both without storing an enrollment response or acknowledging the queued activity. A 30-second retry sleep was cancelled after one POST. Synthetic collection verified the final timestamp at shutdown.
- A failed worker did not prevent another writer from finishing before close and flush. A child process with an unresolved writer exercised the forced exit path using an injected 50 ms test deadline, not a 15-second soak. Worker tests also cover handled and thrown failures, capped delays, recovery, self-stop and revocation.
- The [bundled recovery drill](../../tests/recovery.test.js) refused competing startup and restore without creating a database or backup. Forced termination of the lock holder allowed restore and an offline restart without removing the marker.
- A separate relocated bundle ran twice with production file logging, no bootstrap credential and socket connections blocked. Repeated in-process SIGINT and SIGBREAK notifications produced exactly two database-close records and two completed-shutdown records across the two launches. Native Windows service-stop delivery and hard power-loss behavior still require independent validation.
- The [baseline sync probe](../../scripts/phase00/probes.mjs) now waits for the client attempt to settle, not merely for mock receipt creation. Otherwise cancellation can interrupt the reply before the delivery assertions run. Both the acknowledged and omitted row checks remain in place.

The [clean-install baseline](../../output/phase00/ems-phase00-Pv59ju/baseline.json) passed 39/39 tests, built successfully, passed relocated preflight and reported zero production dependency findings. The self-stop probe now passes. The baseline still exits 1 because idle differs from native, 43,200 unobserved seconds were attributed to activity, and one omitted row was marked delivered. Rollout remains on hold. Next in [milestone order](../IMPLEMENTATION-PLAN.md): Phase 02, Windows idle and session detection.
