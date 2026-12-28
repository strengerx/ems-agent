# EMS Agent V2 — Windows endpoint readiness review

28 December 2026 · v2.0.0 · Decision: **lab use only; no fleet rollout or employee time decisions yet.**

The agent has useful offline collection and device-health infrastructure. Its most important risks are not missing dashboard features: a working endpoint can report the wrong time, disclose credentials in routine diagnostics, or appear registered while unable to send data. A successful build does not produce a reliably relocatable installation.

## Evidence and limits

Reviewed the entry point, collectors, state, workers, services, repositories, SQLite lifecycle, configuration, logging, build, documentation and tests. Used Windows, the installed dependencies, a temporary Node 24 runtime, disposable databases and a mocked registration response. No production database contents or real credentials were needed. The packaged startup probe used default localhost settings. No live EMS backend contract, server RBAC, organizational policy, deployed installer, field performance or legal compliance was verified. This is not a penetration test.

| Check | Result |
|---|---|
| Existing tests, Node 26.14.0 | 6/11 passed. All five failures were native SQLite loading errors: installed ABI 137 vs required 147, not five assertion failures. |
| Same suite, Node 24.24.0 | 11/11 passed with the same installed dependencies. This does not establish clean-install compatibility. |
| Build and relocation | Build passed. With dependencies resolvable but no unrelated ancestor manifest, startup failed resolving ../../package.json. In a different fixture with an ancestor manifest, the DB appeared two levels above the bundle. |
| Windows idle probe | The current binding returned success but left dwTime at zero; an in/out binding populated it. Reported idle seconds matched uptime within three seconds. |
| Synthetic registration | A dummy enrollment token survived in the local system_info JSON. The separate issued device token is also explicitly logged by source. |
| Recovery | A row opened 12 hours earlier and left unclosed became 43,200 seconds on startup recovery. A fresh migration backup opened without application tables. The fresh database lacked a unique activity UUID index. |
| Worker lifecycle | A worker awaiting its own stop still reported running after 150 ms. The promise dependency in the runner explains why it cannot finish. |
| Production dependency audit | npm audit --omit=dev reported 14 affected package entries: 1 critical, 11 high, 2 moderate. Critical: transitive tar. Direct high entries: active-win, axios, systeminformation. Counts include dependency chains, not 14 proven reachable attacks. |

## What to keep

- **Local-first queue.** Collection does not wait for server registration. Completed rows are batched; normal retention targets synced rows only. Stable UUIDs make safe retry possible if the server deduplicates them.
- **Separated responsibilities.** The worker runner serializes each loop, interruptible waits support shutdown, and repositories reuse prepared statements. These are good seams for testing with injected clocks, storage and transport.
- **Operational basics.** WAL, periodic housekeeping, rotating production logs, connection pooling, request timeouts, jittered request retries and reduced retry pressure offline are sensible foundations.
- **Partial health reporting.** Independent metric probes can return missing values without discarding the entire heartbeat. Keep unknown distinct from zero. Preserve DPAPI protection for the device secret and signed requests while fixing the surrounding storage and lifecycle.

## P0 — before a pilot with real users

### 1. Remove credentials and private activity from diagnostics

[Registration](../src/workers/registration.worker.js#L52) logs the issued token before protection. [Device persistence](../src/services/device.service.js#L67) removes legacy display fields but retains enrollmentToken. [Window logging](../src/workers/activity-collector.worker.js#L53) includes full titles, paths and process IDs at info level. [Logging](../src/utils/logger.js) has no redaction. A support bundle could therefore expose credentials and private document names. This is a confirmed data flow, not evidence of unauthorized access.

Use an explicit inventory allowlist, remove raw registration and sync response logging, redact sensitive keys centrally and log counts/error codes rather than window data. If already deployed, restrict access, identify affected logs, database copies and backups, rotate affected credentials and remove retained secrets under the organization's incident and retention rules. Verify with synthetic canaries across success, failure, rotation, backup and support export. Review machine-scoped DPAPI together with account and directory permissions; it is not user isolation.

### 2. Ship a relocatable, repeatable Windows installation

[Build](../scripts/build.js) flattens source directories but [config](../src/config/index.js#L7) and [SQLite](../src/database/sqlite.js#L8) still traverse source-relative parents. Besides startup failure, the wrong directory can be shared across installations. [Backup pruning](../src/database/maintenance.js) removes **every** old regular file in its target folder, so a misplaced backup path is a deletion risk. No unrelated file deletion was tested or observed.

Embed the package version at build time; resolve configuration explicitly; use a dedicated, access-controlled writable data directory independent of cwd and the executable. Restrict pruning to owned backup names. Pin a supported runtime and architecture, ship a lockfile or verified native artifacts, and align the Node >=18 declaration with actual dependencies (installed better-sqlite3 excludes 18). Verify clean install, non-admin launch from another cwd, upgrade preserving identity and queue, second-instance rejection, rollback and uninstall. A sibling file in the backup folder must survive pruning.

### 3. Fix idle detection and stop counting unobserved time

[Idle collector](../src/collectors/idle.collector.js) needs an in/out Win32 structure and wrap-safe unsigned tick arithmetic. DLL initialization also happens outside the fallback. [Activity capture](../src/workers/activity-collector.worker.js) ignores missing observations and keeps the previous activity live. [Recovery](../src/repositories/activity.repository.js#L45) uses restart time as the end. Idle is sent separately, not used to segment persisted rows. A locked desktop, overnight crash or sleeping laptop can look like one uninterrupted session.

Define observed foreground, idle, locked, suspended and unknown separately. Checkpoint last observation, cap the credible tail, clear stale live state and start a new interval on resume. Keep unknown gaps visible rather than allocating them to an app. Test input after five minutes, tick rollover, lock/unlock, sleep, crash, clock changes, remote sessions and unavailable foreground APIs. Foreground presence is **not** proof of work, attendance or productivity, even after these fixes.

### 4. Make enrollment and transport fail safely

[Validation](../src/config/index.js) checks only nonempty URLs and warns about absent enrollment credentials. Local HTTP defaults are useful for development, but remote HTTP is also accepted. Request signatures do not provide confidentiality. [Registration](../src/workers/registration.worker.js) accepts missing ID/token fields, and [DPAPI conversion](../src/services/dpapi.service.js) converts null to empty text. The registered flag can then suppress recovery. A missing-device fallback also calls CommonJS require in ESM.

Require approved HTTPS origins in production, validate redirects and response schemas, and persist registered state only with a usable ID and protected nonempty credential. Distinguish pending, enrolled, expired, revoked and repair-required states. Never automatically bypass revocation. Replace fallback require calls with ESM imports. Test malformed success, denied enrollment, lost response, revoked device and unreadable secret. Permit already-enrolled operation without retaining a bootstrap token.

### 5. Establish the delivery contract

[Sync worker](../src/workers/activity-sync.worker.js#L37) marks every selected row synced after a resolved HTTP call. If the backend returns partial acceptance or an application error in a 2xx body, unaccepted rows become eligible for deletion. Conversely a permanently rejected first batch can block all newer events. Whether these responses occur depends on the server. The client creates [auth headers](../src/services/auth.service.js) once and [reuses them across retries](../src/utils/http-client.js); confirm retry behavior with the server's replay policy.

Require explicit atomic acceptance or per-UUID outcomes. Mark only confirmed records; treat confirmed duplicates as accepted. Separate transient failures from quarantined invalid records and provide audited retry. Keep event IDs stable across attempts. Test a committed batch with a dropped response, partial success, validation failure, 413, 429 and prolonged outage. Reconcile local and server UUID sets, not just row counts.

## P1 — reliability and fleet operations

| Finding | Real-world effect and action |
|---|---|
| [Migrations](../src/database/migrations.js#L79) skip index creation when uuid already exists; fresh schema already has the column. No migration adds secret to an older device table lacking it. | Enforce invariants independent of column creation. Test fresh and historical DBs through actual startup, including missing secret and interrupted index creation. A legacy device without credentials needs explicit repair. |
| [Backup](../src/database/migrations.js#L19) copies the main file only, after WAL writes; legacy relocation also copies only the main file. | Use SQLite's consistent backup facility, verify integrity, expected tables and row counts, and rehearse restore with committed WAL-only rows. A readable empty file is not a recovery plan. |
| [Registration](../src/workers/registration.worker.js#L40) awaits its own [stop](../src/utils/worker.js); [shutdown](../src/app.js) omits registration. | Return a stop signal to the runner, track all workers and bound shutdown. The cycle strands that task, not the entire process. Test shutdown mid-enrollment and after success. |
| Workers catch failures and return a delay, so runner failure counters reset. Repeated worker failures generally reuse twice the base interval. | Track actual outcomes, consecutive failures, last successful send and next attempt. Use capped progressive backoff, Retry-After and randomized startup; current jitter only follows the first run. |
| [Activity state](../src/state/activity.state.js) compares app/title only; persisted rows also compare path/PID. Closing and inserting are separate writes. | Use a shared identity rule and transactional transition. Test same-title relaunch and disk-full between writes. Periodically finalize long open intervals so history is not invisible until focus changes. |
| Start uses ISO UTC, end uses SQLite CURRENT_TIMESTAMP with a space. Retention compares end text to ISO text. Floating-day durations are truncated. | Normalize to integer UTC time, serialize one documented format and test exact cutoff boundaries. A later time on the cutoff date can sort before an earlier ISO cutoff. |
| No queue size budget, single-instance guard or durable maintenance schedule. Synchronous VACUUM can block sampling. | Alert on free space, backlog age and bytes. Define an explicit low-disk policy without silent deletion. Persist maintenance timestamps and measure pause duration; frequent restarts can postpone weekly work indefinitely. |
| Environment numbers are not range checked. Log retention days maps to a file count. [Ignore rules](../.gitignore) omit migration backups. | Reject invalid intervals and negative retention before opening storage. Distinguish age from count. Exclude backups from source and release artifacts. Update stale worker counts and timings in the README. |
| Dependency audit findings and untested package compatibility. | Triage runtime vs install-time exposure, update direct dependencies in a test branch, review active-win alternatives if needed, rebuild native dependencies and rerun audit plus Windows smoke tests. Do not use a blind forced upgrade. |

## Product and operational priorities

1. **Privacy controls first.** Default to app-only reporting where sufficient. Make titles and executable paths opt-in by approved policy, with exclusions applied before logging, storage, heartbeat and sync. Provide a visible collection notice, user view of collected fields, policy-defined pause/off-hours handling and a correction process. Define retention for endpoint, server, backups and exports. Review applicable employment/privacy requirements before rollout.
2. **A trustworthy health screen.** Show last observation, last accepted sync, oldest pending age, queue depth, free space, collector errors, version, policy revision and reason for degraded status. Separate “online” from “collecting” and “delivering.” Add a redacted diagnostic command, not a raw DB export.
3. **Managed deployment.** Provide signed installation and updates, staged release rings, rollback and managed configuration. Test collection in the interactive user's session rather than assuming a Windows service in Session 0 can see the desktop. Define shared workstation, RDP and fast-user-switch behavior; keep machine inventory distinct from session attribution.
4. **Fleet controls.** Add credential rotation, authorized decommissioning, version compliance, server-side role restrictions and access audit trails. Confirm which already exist on the backend before building them.
5. **Useful reporting.** Show coverage, unknown time and sampling limitations alongside app trends. Defer productivity rankings and more invasive capture. They do not correct missing observations and increase the consequences of misclassification.

## Capacity and rollout checks

The configured 2-second poll plus 0–5 seconds of jitter averages about **4.5 seconds** for fast tasks. Short switches can disappear. A fast heartbeat averages 12.5 seconds: **about 800 requests/second for 10,000 online devices**, before retries or startup bursts. A full queue drains at about **185 rows/minute** (100 per 32.5 seconds), before new arrivals or failures. These are planning estimates, not measured throughput. Keep sampling predictable, jitter network sends and collect expensive disk/network metrics less frequently if profiling warrants it.

**Release sequence:** fix P0 and dependency exposure first; run synthetic integration and recovery tests; then conduct a disclosed, limited pilot across representative Windows devices. Before expanding, measure CPU, memory, battery, disk growth, sampling gaps, request rates and reconnect drain over a workweek. Include VPN loss, proxy environments, reboot, laptop sleep, an invalid event, low disk and rollback. Require no secret canaries in outputs, no credited outage time, reconciled accepted IDs, successful restore and visible degraded-state alerts. Stop expansion on any credential disclosure, unexplained lost events or systematic time inflation.

The current suite is a useful start but [config tests](../tests/config.test.js) exercise byte formatting, [retention tests](../tests/retention-and-network.test.js) repeat SQL rather than exercising the production sweep, and [migration tests](../tests/migrations.test.js) start from a legacy fixture. Add CI coverage for real initialization, packaged startup and the scenarios above. Preserve a small end-to-end Windows test with a mock EMS server as the release gate.
