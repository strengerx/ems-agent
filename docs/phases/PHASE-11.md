# Phase 11 - Capacity and performance

**HOLD. No supported fleet ceiling has been established.** A single Windows host can demonstrate local queue behavior and expose scheduling risks. It cannot certify the receiving service, battery life, or a production rollout. Bulk delivery remains disabled by default; the [partial-receipt defect](PHASE-10.md) still blocks qualification.

## Reproduction and scope

With the pinned Node runtime and locked native dependencies, run `npm run perf` or `.\scripts\windows.ps1 performance`. The [runner](../../scripts/phase11/run.mjs) writes a new JSON report under `output/phase11` with input hashes, machine class, targets, measurements and checks. A nonzero exit or incomplete report is not a pass. No endpoint settings, agent DB, window APIs, employee data, credentials or remote destinations are needed.

- [Storage fixture](../../scripts/phase11/storage.mjs): private temporary SQLite databases, production migrations, WAL, queue counters, admission checks and timeline. The short paced run samples at two-second intervals, first with no activity for 10 seconds, then alternating synthetic apps for 30 seconds. It includes periodic queue health checks. It does not measure the full agent, Windows foreground calls, TLS, or system inventory collection.
- **Accelerated workload:** 129,600 two-second slots over 72 logical hours. Bulk is unavailable but authorization is assumed healthy for the first six hours, with a switch every sample. After that, switch every 30 seconds and acknowledge up to 100 completed rows per 31-second opportunity on the next sample tick. Hour 24 to 25 is an authorization outage: do not collect or drain. The fixture counts suppressed slots separately. Recovery ends at the first empty closed-row queue after service returns. After the last sample the open row is closed and a final flush reconciles IDs; this flush is not included in recovery speed.
- **Receipt boundary:** a local SQLite transaction models an ideal durable receiver, not the agent's sync worker. Peak queue, queue age, RSS and database plus WAL are sampled each logical minute and at pressure onset. The last RSS measurement is included. These are sampled high points, not hard maxima. CPU is process time divided by elapsed time, relative to one core. Replay runs as fast as possible, so its CPU percentage and memory growth per logical day are not normal-use figures.
- [Loopback fixture](../../scripts/phase11/loopback.mjs): one Node process hosts both client and in-memory receiver on IPv4 loopback only. Each stage sends 128 health calls and 128 batches of 100 synthetic events. Ramp from 1 to 8 to 32 concurrent clients. Fault stages synchronize the first round for 32 clients: 40 ms added latency, 502 proxy-like response, 429 throttle, 503 outage, or reply loss after acceptance. Retry the same IDs once after 20 ms. Latency includes response read and retry. The synthetic timing is deliberately not production backoff. Percentiles use nearest ranks. No real proxy, server persistence, HMAC, network impairment or capacity ceiling is implied.
- **Real-time variant:** `npm run perf:soak` or `.\scripts\windows.ps1 soak` paces the storage replay for 72 wall-clock hours and writes hourly progress. A late slot of at least two seconds is counted as missed rather than backfilled. Keep the lab awake. This is separate from the required full-agent staging soak; neither is claimed by an accelerated run.

## Proposed budgets, not approved limits

Before staging, agree on these starting points with endpoint, QA and service owners. Record the hardware, power profile, baseline workloads and server topology. Treat missing data as unqualified, not zero.

| Metric | Proposed threshold | Local coverage |
|---|---:|---|
| Idle / active CPU | 1% / 3% of one core | Short paced storage process only |
| RSS / post-warmup growth | 160 MiB / 10 MiB per real day | Sampled storage RSS only; long-term slope open |
| Extra battery use | 1 percentage point per hour | Paired laptop runs required |
| Database + WAL | 64 MiB for this workload | Sampled; logs, snapshots and backups separate |
| Observation processing | p99 at most 100 ms | Storage and timeline only |
| Heartbeat / bulk round-trip | p95 at most 500 / 1,500 ms | Staging required, not assessed by loopback |
| Backlog recovery | Under 75 minutes from 10,000 rows | Local drill and separate 25/minute forecast |
| Data integrity | Zero unexplained misses or duplicate durable records | Fixture reconciliation, not production receipts |

## Forecast and bottlenecks

[Forecast logic](../../scripts/phase11/model.mjs) assumes successful, short requests and uniform added jitter. The [worker](../../src/utils/worker.js) subtracts task duration before adding jitter. The [heartbeat](../../src/workers/heartbeat.worker.js) and [bulk](../../src/workers/activity-sync.worker.js) workers use 0-2 seconds, not the 0-5 seconds in the original planning example. The [regression suite](../../tests/performance.test.js) flags schedule changes.

| Scenario, 10,000 devices | Heartbeats/s | Bulk calls/s if backlogged | Rows/min per device |
|---|---:|---:|---:|
| Original model: 12.5 s / 32.5 s | 800 | 307.7 | 184.6 |
| Current means: 11 s / 31 s | 909.1 | 322.6 | 193.5 |
| Current defaults, bulk off | 909.1 | 0 | 0 |

- Steady-state RPS is devices divided by mean interval. Current full batches would offer about 32,258 rows/s fleet-wide. These are demand estimates, not measured throughput. With one second of startup spread, 10,000 already-enrolled devices restarting together could attempt their first heartbeat within the same second. Bulk needs participation and authorization first; it is not automatically another 10,000 startup calls.
- Continuous drain minutes = backlog / (successful rows per minute - new rows per minute). At 25 arrivals/minute, the original estimate is 62.65 minutes. With current timing the discrete model clears in 59.42 minutes, or 139.5 minutes if only every second opportunity succeeds. One in eight is insufficient. The projection permits arrivals beyond the cap to expose demand; the actual collector pauses at 10,000 and resumes below 8,000 with byte and disk conditions satisfied. This is why the local pressure drill has a different recovery time.
- Operational priority: fix receipts before tuning batch size. Measure synchronized startup and capped backoff waves before changing jitter. Greater spacing lowers request load but can worsen recovery and authorization expiry; retest all three together.

## Staging and hardware gates

1. After Phases 05 and 12, record an approved staging target, synthetic tenant, rate limits, stop contact, server build, signed client digest and monitoring coverage. Never point this loopback tool at staging. Use an authorized staging driver with the actual protocol and independent durable UUID ledger.
2. Compare agent-off, idle, normal switching and high churn on representative low-spec desktops and laptops. Repeat under AC and battery with fixed screen brightness, network and workload. Measure whole-agent CPU, memory slope, writes, energy and end-to-end observation delays.
3. Ramp 10, 100, 500, 1,000, 5,000, then 10,000 clients only within authorization. Hold each step until queues and percentiles stabilize. Compare staggered starts with simultaneous restart; repeat with slow links, proxy errors, throttling, service outage, post-commit reply loss and simultaneous reconnect. Stop escalation for integrity errors, resource breaches or a non-draining recovered queue.
4. Soak the highest passing tier for 72 real hours. Record p50/p95/p99 separately by endpoint and fault, oldest queue age, arrival and accepted rates, pending/held counts, unique durable UUIDs, retries, missed slots by cause, memory slope and server saturation. Reconcile every submitted UUID with the receiver. Reduce the tier and rerun on failure. Only a witnessed passing tier with agreed headroom can support a fleet ceiling.

## Windows lab evidence - 28 December 2026

[Recorded run and per-input digests](../../output/phase11/run-lgQPIq/results.json): Windows x64, Node 24.24.0, eight logical CPUs, approximately 7 GiB OS-visible memory. All ten local checks passed. The run took about 103 seconds including the paced baseline. It was not a three-day soak.

- **Paced:** idle 0.32% and active 0.31% of one core, active RSS 45.88 MiB, 15/15 rows. With so few samples the active p99 of 13.56 ms is the maximum; timer resolution and startup noise preclude inferring a CPU difference.
- **Replay:** 126,686 observations, 1,114 pressure-suppressed slots and 1,800 unauthorized slots account for 129,600 opportunities. Storage p50/p95/p99 was 0.244/0.673/1.263 ms, with one tail reaching 241.873 ms. Investigate outliers on slower disks even though p99 passed. Process CPU reached 75.04% of one core averaged over the 60.95-second fast replay. Sampled RSS reached 73.88 MiB, up 27.79 MiB including in-memory test bookkeeping. This cannot establish daily growth.
- **Queue:** 10,000 rows, 5,580,000 estimated queue bytes, 12.01 MiB sampled database plus WAL, six hours maximum sampled age. Collection paused at 05:33:20 logical time and resumed at 06:10:28. The closed backlog cleared 51.8 logical minutes after bulk service returned. Final reconciliation: 17,780 unique rows, zero missing, duplicate or pending rows, SQLite integrity OK.
- **Loopback:** 102,400 unique IDs received; all 3,200 repeated submissions corresponded to deliberately lost replies, with no additional duplicates or missing IDs. In-memory deduplication is not proof of server durability. The 32-client clean stage had higher heartbeat p95 than the injected slow stage; short stages, connection reuse and the shared event loop make this unsuitable for extrapolating production latency.

| Clients / first-round condition | Health p95 ms | Bulk p50 ms | Bulk p95 ms | Bulk p99 ms |
|---|---:|---:|---:|---:|
| 1 / clean | 0.96 | 0.61 | 2.13 | 3.67 |
| 8 / clean | 47.97 | 5.09 | 8.13 | 9.00 |
| 32 / clean | 119.93 | 15.81 | 25.27 | 26.15 |
| 32 / delayed | 60.61 | 15.34 | 65.09 | 66.40 |
| 32 / 502 | 18.49 | 16.14 | 69.99 | 71.13 |
| 32 / 429 | 36.46 | 32.80 | 63.00 | 65.14 |
| 32 / 503 | 21.28 | 20.27 | 75.23 | 76.37 |
| 32 / lost reply | 13.69 | 15.66 | 219.05 | 219.70 |
