# EMS Agent V2 — phased production-readiness plan

**Decision: HOLD organizational rollout.** Start with synthetic data in an isolated Windows lab. The first deliverable is a reproducible baseline and a credential-safe build, not an installer for employees.

**Baseline:** 28 December 2026 · Windows endpoint v2.0.0 · [Phase 00 local evidence](phases/PHASE-00.md) recorded; independent lab qualification remains open. [Phase 01 endpoint changes](phases/PHASE-01.md) implemented; issuer and independent checks pending. [Phase 04](phases/PHASE-04.md) implemented and verified locally; independent VM checks pending. [Phase 06](phases/PHASE-06.md) implemented in the local lab. [Phase 07](phases/PHASE-07.md) implemented locally. [Phase 02](phases/PHASE-02.md) implemented locally; live transition qualification pending. [Phase 03](phases/PHASE-03.md) implemented locally. [Phase 08](phases/PHASE-08.md) implemented locally; physical-volume qualification pending. [Phase 09](phases/PHASE-09.md) endpoint controls implemented locally; owner approval and cross-system verification pending. [Phase 10](phases/PHASE-10.md) automation implemented; hosted, staging and signed-candidate evidence pending. [Phase 11](phases/PHASE-11.md) local benchmarks and forecast implemented; staging and real-time qualification pending. [Phase 12](phases/PHASE-12.md) local diagnostics and incident runbooks implemented; independent drills and fleet routing pending. [Phase 13](phases/PHASE-13.md) lab packaging implemented; enterprise signing and independent recovery qualification pending. [Phase 14](phases/PHASE-14.md) verified in a synthetic lab only; shared staging blocked. [Phase 05](phases/PHASE-05.md) passed local MongoDB integration. [Phase 15](phases/PHASE-15.md) qualification started; [release decision: HOLD](releases/2026-12-28-2.0.0.md).

## How to execute the plan

Use the [workspace audit](AUDIT.md) for reproduced Windows failures, independent audit (EMS-V2-Audit.md, external review input) for Preview 1's phase numbering and proposed fixes, and release checklist (PRODUCTION_READINESS.md, external review input) for the decision record. The latter two references are local to the review machine. Record their versions in the release record.

The workspace passed 11 tests under Node 24.24.0. Five failed under Node 26 with a mismatched SQLite binary. Preview 1 reported 27 passing Linux tests and zero production dependency findings on a different lockfile. **Do not transfer those results to this checkout.** If the preview source becomes available, compare it phase by phase and run the same acceptance tests. Otherwise implement against the current source; its absence need not delay work.

Phase numbers match the independent audit, **not** a strictly serial schedule. Start the server contract and privacy decisions immediately. Do not wait for Phase 14 to assign a backend owner.

| Milestone | Work in execution order | What it allows |
|---|---|---|
| M0 — baseline | 00; start design for 05, 09 and 14 | Reproduce failures without production data |
| M1 — safe lab build | 01 and 04, then 06 and 07 | Install, migrate, stop and restore in a disposable lab |
| M2 — trustworthy observation | 02 → 03; 08 and 09 in parallel once storage is stable | Scripted Windows session tests only |
| M3 — verified delivery | 05 and 14 integration; 10 throughout; 12 before 11 | End-to-end staging and performance qualification |
| M4 — release candidate | 11 and 13; repeat 10 on the signed build | Independent review for a limited pilot |
| M5 — controlled rollout | 15, one ring at a time | Expand only after each ring passes |

**Ownership:** One accountable lead per phase below; assign actual names and backups in Phase 00. Endpoint = Windows agent engineering; API = EMS server team; QA = independent test lead; Ops = release and fleet operations. Estimates are initial **person-days**, not calendar commitments. They assume access to Windows test machines and an existing modifiable EMS server. Re-estimate after Phase 00 and contract review. External approvals, certificate procurement, a new backend and pilot observation time are excluded.

## Phase 00 · Establish a reproducible baseline

**Lead:** QA · **Depends on:** none · **Estimate:** 1–2 days

- [x] Record the source snapshot digest, lockfile digest, OS build, architecture, Node ABI and dependency versions. Preserve the original separately; exclude environment files, databases, backup files, logs and captured output from shareable archives.
- [ ] Create a disposable standard-user VM, a second Windows identity, a temporary data root and a mock EMS server. Deny test traffic to real EMS endpoints. Use synthetic window labels and credentials.
- [x] Run clean install, tests, production dependency audit and build. Launch the relocated bundle from another working directory. Record baseline failures separately from environment failures.
- [x] Turn the audit probes into failing regression cases: credential persistence, idle equals uptime, 12-hour crash gap, missing unique index, empty backup, self-stop and partial acknowledgement.

**Exit evidence:** A second engineer can reproduce the baseline from the recorded snapshot. Inventory the actual server endpoints, Windows versions, deployment account, proxy requirements, fleet size and designated owners. Mark missing integration access as a dependency, not a pass.

## Phase 01 · Contain credential exposure and secure enrollment

**Lead:** Security · **Depends on:** 00 for code verification; exposure response starts immediately · **Estimate:** 3–5 days

**Change:** [registration worker](../src/workers/registration.worker.js), [device service](../src/services/device.service.js), [DPAPI](../src/services/dpapi.service.js), [logging](../src/utils/logger.js), [HTTP](../src/utils/http-client.js).

- [ ] If any prior build ran with real credentials, identify affected devices and copies, restrict access, preserve required incident evidence and coordinate revocation/reissue with the issuer. Track affected and remediated counts without storing tokens in tickets.
- [x] Remove token, raw response, title, executable path and request-body logging in the agent. Allowlist inventory fields instead of subtracting fields from the enrollment request. Test redaction on nested errors and rotated logs.
- [x] Require approved HTTPS destinations in production; reject unauthorized redirects, malformed URLs and invalid certificates. Allow explicit loopback HTTP only in lab mode.
- [x] Validate nonempty server ID and issued secret, protect and verify the secret under the intended Windows identity, then commit enrollment atomically. Define pending, enrolled, repair-required and revoked states. Never silently re-enroll a revoked device.
- [x] Design migration of legacy machine-scoped secrets and plaintext inventory with Phase 06. Verify the replacement before retiring the old credential. Do not assume changing the DPAPI default migrates existing records.

**Exit evidence:** Synthetic secrets absent from new inventory, logs and exports; same-user DPAPI round trip succeeds and another user cannot read a new user-scoped blob. Invalid enrollment responses never set registered. Verify expired, denied, revoked and offline behavior; record any real incident remediation separately.

## Phase 02 · Correct Windows idle and session detection

**Lead:** Endpoint · **Depends on:** 00, 04 for packaged tests · **Estimate:** 4–7 days

**Change:** [idle collector](../src/collectors/idle.collector.js), [activity collector worker](../src/workers/activity-collector.worker.js), [heartbeat collector](../src/collectors/heartbeat.collector.js).

- [x] Declare the Win32 input structure as in/out, use unsigned tick differences and reject implausible values. Move native initialization into a guarded path. Return unknown on failure, never active by default.
- [x] Remove the five-second sampling jitter from the two-second local poll. Retain independent network jitter. Record actual elapsed time and missed samples.
- [x] Model active, idle, locked, disconnected, suspended and unknown. Process Windows session and power notifications, clear stale foreground state and require a fresh observation on resume. Separate interactive-session capture from machine health.
- [x] Define behavior for fast user switching, RDP reconnect and multiple sessions. Do not attribute a second user's activity to the first user.

**Local evidence:** [Session checks, trace procedure and remaining VM gates](phases/PHASE-02.md).

**Exit evidence:** Timestamped scripted traces covering real input, the five-minute threshold, tick wrap, lock/unlock, sleep, session change, RDP and unavailable APIs. No locked or disconnected interval is classified as active. Reconcile live state with the stored timeline in Phase 03.

## Phase 03 · Account for observed time, not downtime

**Lead:** Endpoint · **Depends on:** 02, 06 · **Estimate:** 4–6 days

**Change:** [activity repository](../src/repositories/activity.repository.js), [live state](../src/state/activity.state.js), [startup](../src/app.js).

- [x] Persist a last-confirmed observation checkpoint. Use monotonic elapsed time during a run and UTC timestamps for exchange. Use one precision and one identity rule for live and stored state. Keep process identifiers local and transient.
- [x] Close and open intervals in one transaction. Break continuity on a backward clock jump or a gap longer than the proposed four seconds at default sampling. Record the missing span as unknown, not idle or work. Tune the threshold against traces.
- [x] On restart, close at the last durable observation, never restart time. Give a legacy open row without a checkpoint zero confirmed duration and flag uncertainty. Do not silently rewrite previously reported history.
- [x] Split long sessions at a configurable boundary so an unchanged foreground app does not hide hours of pending history. Avoid overlap, negative durations and cumulative whole-second truncation.

**Local evidence:** [Timeline tests and remaining gates](phases/PHASE-03.md).

**Exit evidence:** After a simulated 12-hour outage, recover 0 seconds without a checkpoint and 20 seconds with a 20-second checkpoint. A second recovery changes nothing. Force-terminate the process, test short switches, midnight, clock changes and resume; quantify missed time separately from credited time.

## Phase 04 · Make builds portable and reproducible

**Lead:** Endpoint · **Depends on:** 00 · **Estimate:** 3–5 days

**Change:** [build](../scripts/build.js), [manifest](../package.json), [configuration](../src/config/index.js), [SQLite startup](../src/database/sqlite.js), [ignore rules](../.gitignore).

- [x] Pin the qualified Node 24 runtime and native architecture in development, build and CI. Align engine declarations and build target. Test a clean installation without borrowing previously compiled binaries.
- [x] Evaluate Preview 1's get-windows replacement and dependency updates on Windows. Verify loading and foreground API behavior before adoption. Review the scoped tar major-version override separately; prefer a compatible upstream dependency. Audit the final production lockfile and assess build-only dependencies separately.
- [x] Embed version metadata or resolve it relative to the actual artifact. Include a matching lockfile. Separate immutable program files from a per-identity writable data root with restricted permissions; reject ambiguous relative overrides.
- [x] Validate numeric ranges and configuration before DB initialization. Detect legacy paths explicitly; if more than one populated DB exists, stop for reconciliation rather than silently choosing or overwriting one.

**Exit evidence:** On a clean VM with no ancestor manifest, source and bundle report the intended version, resolve the same configured data root and launch from another directory. Verify standard-user access, native module loading, lockfile reproducibility and a reviewed dependency report. No release archive contains private runtime data.

## Phase 05 · Verify delivery and retry semantics with the server

**Lead:** API · **Depends on:** contract design from 00; integration after 01, 03, 06 and 14's test endpoint · **Estimate:** 5–9 days

**Change:** [sync worker](../src/workers/activity-sync.worker.js), [sync service](../src/services/activity-sync.service.js), [request signing](../src/services/auth.service.js).

- [ ] Agree on a versioned contract for authenticated device identity, batch correlation, UUIDs, timestamp units, size limits and accepted, duplicate, rejected and omitted events. Specify how identical retries differ from conflicting content under the same UUID.
- [x] Keep bulk delivery disabled in the lab until the contract is verified. Keep heartbeat health independent; a successful heartbeat is not an activity receipt. Make disabled delivery visible to the operator and enforce Phase 08 limits.
- [x] Mark only explicitly confirmed, in-batch UUIDs as delivered in one transaction. Retain omitted rows. Reject malformed, wrong-device and wrong-batch receipts. The server must acknowledge only durable writes.
- [x] Preserve event IDs across attempts; align request freshness with server replay rules. Honor retry delays, split oversized batches, quarantine permanent validation errors and provide authorized replay without blocking later records.

**Local evidence:** [Receipt v1, fault matrix and MongoDB reconciliation](phases/PHASE-05.md). Endpoint and isolated staging verified; server-owner agreement, shared deployment and independent sign-off remain open.

**Exit evidence:** Test 100 sent, 97 accepted, 1 confirmed identical duplicate, 1 rejected and 1 omitted: exactly 98 delivered, 1 quarantined and 1 pending. Repeat after timeout following commit, invalid receipt, 401/403, 413, 429 and 5xx. Reconcile both UUID sets against a matching staging server. Mocks alone do not clear this gate.

## Phase 06 · Protect SQLite migrations and recovery

**Lead:** Endpoint · **Depends on:** 04 and Phase 01's credential model · **Estimate:** 4–6 days

**Change:** [schema initialization](../src/database/sqlite.js), [migrations](../src/database/migrations.js), [maintenance](../src/database/maintenance.js).

- [x] Before the first change to an existing DB, create a restricted SQLite-consistent snapshot that includes committed WAL records. Check free space, integrity, expected tables, counts and UUID sets. Block migration if the required snapshot fails. A post-cleanup snapshot is not an original rollback image.
- [x] Treat pre-cleanup snapshots as sensitive incident material. Remove forbidden legacy inventory fields from active data, validate queued records against current policy, and define restricted retention and disposal of old copies.
- [x] Add versioned migrations for missing device secrets, activity checkpoints, queue states and consistent timestamps. Enforce UUID uniqueness on fresh and upgraded DBs even when the column exists. Report duplicate conflicts without deleting records.
- [x] Restrict pruning to owned backup names in the intended directory. Test retention at exact UTC cutoffs with production repository functions. Persist maintenance schedules across restarts.

**Local evidence:** [Recovery drill and remaining gates](phases/PHASE-06.md).

**Exit evidence:** Restore into an empty directory and start the compatible build offline. Compare identity, pending IDs, counts and integrity with the source. Test WAL-only commits, duplicate IDs, missing columns, corruption, interrupted migration, insufficient disk and a neighboring unrelated file. Show idempotent rerun and no unauthorized uploads after restore.

## Phase 07 · Supervise workers and bound shutdown

**Lead:** Endpoint · **Depends on:** 04 · **Estimate:** 2–4 days

- [x] Replace self-awaited stop with a runner completion result. Include registration in [application shutdown](../src/app.js). Replace fallback CommonJS calls with ESM imports.
- [x] Acquire a single-instance guard for the intended data root before migration or recovery. Test abnormal termination and restart; do not rely on a stale PID file alone.
- [x] Propagate cancellation to network requests and retry sleeps. Stop scheduling, finish safe writes, checkpoint observed activity, close storage and flush logs under a defined deadline.
- [x] Fix [runner status](../src/utils/worker.js) so a handled failure does not reset counters. Use capped progressive retry delays, randomized network startup and a distinct terminal state for revoked credentials.

**Local evidence:** [Shutdown tests and limitations](phases/PHASE-07.md).

**Exit evidence:** Duplicate launch cannot mutate the DB. Registration settles without deadlock. Termination during enrollment, sync and sleep respects the proposed 15-second budget or records a controlled timeout; no write occurs after DB close. Restart recovers safely.

## Phase 08 · Bound offline storage and handle disk pressure

**Lead:** Endpoint · **Depends on:** 03, 06, 07 · **Estimate:** 3–5 days

- [x] Track rows, oldest pending age, queue bytes, DB/WAL size, backups, logs and free space on the actual data volume. Include quarantine in the budget.
- [x] Start with Preview 1's lab thresholds: pause at 10,000 unsynced records **or** below 256 MiB free. Resume only below 8,000 **and** at least 384 MiB free, with the byte budget also satisfied. Set the byte ceiling from measured row sizes and required outage coverage.
- [x] Close the current interval and show why collection paused. Continue safe health reporting and queue drain when possible. Do not silently delete pending data or backfill paused time as activity.
- [x] Suppress expensive maintenance under pressure. Handle write failures between capacity checks. Keep maintenance from blocking foreground sampling for extended periods.

**Local evidence:** [Storage limits, measured outage coverage and remaining lab gates](phases/PHASE-08.md).

**Exit evidence:** Exercise thresholds in both directions, prolonged server outage, disabled bulk, large rows, full test volume, WAL growth and reconnect. Verify hysteresis, visible gaps, no pending-row loss and eventual recovery. Document measured offline hours, not just a record limit.

## Phase 09 · Enforce privacy and user controls

**Lead:** Product/privacy owner · **Depends on:** policy design from 00; enforcement before real-user collection · **Estimate:** 4–7 days

- [ ] Approve the purpose, permitted fields, audience, working hours, exclusions, retention, employee access, correction process and deletion behavior. Review the actual deployment context with the responsible privacy owner. Do not treat a prompt alone as approval for monitoring.
- [x] Use app-only reporting by default. Apply one policy before live state, local persistence, heartbeat, bulk upload and diagnostics. Suppress titles, paths and PIDs from reporting. Recheck historical queued events against policy before delivery.
- [x] Provide a visible status, collection notice, decline path, permitted pause or break controls and an explanation of unavailable or unknown periods. Test first launch, policy changes and shared devices.
- [x] Decide explicitly whether offline capture is permitted. For the preview lab, require affirmative participation and successful authorized heartbeat before capture; define authorization expiry and stop on revocation. Do not infer indefinite permission from one prior heartbeat.

**Local evidence:** [Preview controls, test results and open approvals](phases/PHASE-09.md). Synthetic endpoint tests only; no organizational approval or server-side erasure is implied.

**Exit evidence:** Decline, exclusion, off-hours, policy expiry and revoked access produce no new prohibited activity in DB, network payloads or logs. Verify a synthetic access/correction/deletion request across endpoint, server and backups. Reports distinguish foreground observation from work or attendance.

## Phase 10 · Automate regression and integration tests

**Lead:** QA · **Depends on:** starts at 00; repeated at every milestone · **Estimate:** 4–7 days for shared infrastructure

- [x] Add Windows CI with clean locked install, test, build, relocated startup and clean shutdown. Retain Linux checks for portable logic, not as evidence of Windows behavior.
- [x] Replace duplicated retention SQL tests with production-path tests and add actual [config validation tests](../tests/config.test.js). Exercise fresh and legacy startup rather than migration helpers alone.
- [x] Add controllable clocks, mock HTTP responses, disposable SQLite fixtures and synthetic foreground samples. Keep real Windows and staging-server suites separately labeled.
- [ ] Publish sanitized results tied to the artifact digest, including failures and skipped cases. Re-run critical journeys on the exact signed candidate after packaging.

**Local evidence:** [Regression map, gate semantics and release checks](phases/PHASE-10.md). CI uploads sanitized per-case results, but staging and signed-candidate execution remain open.

**Exit evidence:** Each P0 finding has a named regression test or witnessed manual procedure, with a before/after result. No required Windows, recovery or staging case is skipped. Passing test count alone is not the release criterion.

## Phase 11 · Qualify capacity and performance

**Lead:** QA/performance · **Depends on:** 05, 08, 10, 12 and staging · **Estimate:** 3–5 days plus soak

- [ ] Agree on CPU, memory, battery, disk, sample latency, server latency and backlog recovery budgets before testing. Measure an idle baseline and representative low-spec and laptop workloads.
- [x] Model heartbeat and upload traffic separately. At 10,000 devices and mean 12.5-second heartbeat spacing, expect about 800 requests/s. A 100-row batch every 32.5 seconds gives about 185 rows/minute per backlogged device before retries and new arrivals. These are estimates, not demonstrated capacity. The current two-second jitter gives 11 s and 31 s mean spacing; see the [revised forecast](phases/PHASE-11.md).
- [ ] Use synthetic clients against authorized staging. Ramp from small groups to target concurrency; include simultaneous reboot, slow links, proxy failures, throttling, outage and synchronized reconnect. Track p50/p95/p99, queue age, duplicates, memory growth and missing observations.
- [ ] Run a proposed 72-hour soak. Compare queue drain against incoming rate. For example, 10,000 pending rows at 185 delivered/minute and 25 arriving/minute take about 63 minutes to clear under ideal conditions.

**Local evidence:** [Performance lab, synthetic replay and remaining qualification](phases/PHASE-11.md). The lab does not establish a supported fleet size or replace a witnessed 72-hour soak.

**Exit evidence:** Publish measured limits, test topology and supported fleet ceiling. No unexplained missing IDs, persistent backlog growth after recovery or resource-budget breaches. Reduce rollout size or change scheduling and rerun on failure.

## Phase 12 · Make failures visible to operators

**Lead:** Ops · **Depends on:** 01, 07, 08 · **Estimate:** 3–5 days

- [x] Expose last observation, last authorized heartbeat, last accepted upload, oldest pending age, queue size, quarantine count, disk headroom, worker failures, agent version and policy revision. Keep collection and delivery states separate.
- [x] Provide a redacted local status command and diagnostic export. Exclude credentials, raw DBs, activity content and arbitrary server responses. Bound logs by age and size.
- [x] Create alerts and runbooks for stale heartbeat, stalled delivery despite healthy heartbeat, disk pause, repeated enrollment failure, migration failure and version drift. Identify first responder and escalation owner.

**Local evidence:** [Operator workflow and fault injection](phases/PHASE-12.md). Receipt reporting is not proof of server durability.

**Exit evidence:** Inject each failure. An operator can identify the affected component, distinguish planned pause from fault and follow a recovery procedure without seeing private activity. Scan exported diagnostics with canary values.

## Phase 13 · Package, sign, upgrade and roll back

**Lead:** Ops · **Depends on:** 04, 06, 07, 09, 10 · **Estimate:** 5–8 days

- [x] Define supported Windows editions and architectures, interactive user/session model, least-privilege file permissions and enterprise proxy behavior. Verify that a service running outside the interactive desktop is not the sole source of foreground observations.
- [ ] Build a signed installer with verified publisher, version, digest and dependency inventory. Separate configuration and data from binaries. Reject invalid update signatures and unauthorized downgrade attempts.
- [x] Test clean install, repair, upgrade with pending records, interrupted update, rollback and uninstall. Document which data is retained or securely removed and who authorizes removal.
- [x] Maintain a known-good **compatible** recovery build. If none exists, use stop-and-preserve rather than reverting to the audited insecure version. Never open a newer schema with an unqualified older binary.

**Local evidence:** [Signed lab package, lifecycle and recovery runbook](phases/PHASE-13.md). No verified recovery binary or production publisher is available.

**Exit evidence:** Independent clean-machine install and rollback preserve authorized identity and queued UUIDs, verify signatures and permissions and leave no duplicate processes. Reconcile post-snapshot writes before any restore. Repeat the Phase 10 smoke suite.

## Phase 14 · Complete server and fleet controls

**Lead:** API/product · **Depends on:** discovery from 00; staging endpoint precedes 05 integration · **Estimate:** 6–12 days if existing APIs can be extended

- [x] Inventory what already exists. Assign owners for enrollment, authorization, durable receipt storage, revocation, policy distribution, fleet status, audit logs and employee data requests. Document endpoint and server version compatibility.
- [ ] Deliver a staging tenant and test identities early. Enforce device and organization isolation, least-privilege roles, explicit credential rotation and decommissioning. Audit policy changes, record access and exports.
- [x] Build a fleet view showing online, collecting, delayed, paused, revoked and repair-required states. Show coverage and unknown time rather than a productivity score. Limit support access to operational metadata.
- [ ] Verify policy revision, expiry, rollback and deletion propagation. Reconcile activity IDs across client and server using synthetic data.

**Local evidence:** [Inventory, role ownership and synthetic fleet drill](phases/PHASE-14.md). Checked items describe local work only. Staging tenant, issuer, server-side enforcement and endpoint deletion propagation remain unverified.

**Exit evidence:** Negative access tests deny cross-device and cross-organization operations. Revocation stops new authorized submissions. An operator can trace a policy change and decommission a test device. If the server is unavailable, mark integration blocked; endpoint-only work may continue in the lab.

## Phase 15 · Independent review, pilot and rollout

**Lead:** Release manager · **Depends on:** 01–14 applicable gates · **Estimate:** 2–4 days coordination plus observation

**Current record:** [28 December 2026 - 2.0.0 lab candidate](releases/2026-12-28-2.0.0.md). [Review and stop procedure](phases/PHASE-15.md). No pilot or deployment approved.

Create a dated release record from the readiness checklist. Name the decision maker, on-call backup, candidate digest, deployment window, monitoring links, compatible recovery path and rollback authority. Mark unrelated checklist items not applicable with a reason. Store sensitive evidence separately.

| Proposed ring | Scope | Minimum observation | Promotion evidence |
|---|---|---|---|
| Lab | Synthetic identities and representative Windows VMs | Full regression and 72-hour soak | All mandatory tests, restore and rollback passed |
| Pilot | 5–10 informed participants across representative roles/devices | One working week | Reconciled data, privacy controls, resource budgets and support feedback reviewed |
| Canary | 5% of eligible devices, excluding pilot duplicates | 48 hours including a working day | No stop conditions; health and delivery within agreed budgets |
| Expansion | 25%, then 50% | 48 hours per step | Repeat review; no unexplained drift by OS, location or session type |
| General | Remaining eligible devices | Daily review during first week | Named operational owner accepts handoff and incident runbook |

Adjust ring sizes to fleet size and risk; do not expand automatically when time elapses. A pilot is not permission to use activity records for employment decisions.

**Stop immediately** for new credential exposure, unauthorized collection, cross-user attribution, credited lock/sleep/outage time, unexplained event loss, unsafe migration, failed rollback or an agreed critical resource threshold breach.

**Response:** Freeze promotion. Disable affected collection or delivery as appropriate, preserve the queue and restricted evidence, notify the designated incident owner, and contain credential exposure if relevant. Use the tested recovery build or stop safely. Reconcile local/server UUIDs and policy state. Reproduce the failure, add a regression test and repeat the affected ring before resuming.

## Phase 16 - Unified stack stabilization and individual Git repositories

[Stack baseline](phases/PHASE-16.md). The three components have separate histories, lockfiles
and verification commands. This engineering baseline does not supersede the Phase 15 HOLD.
Next: agree shared registration, heartbeat and receipt contracts and test them on the normal API.

## Phase 17 - Unified API contract and integration

[Normal API integration](phases/PHASE-17.md) covers enrollment, signed presence, short-lived activity grants, durable receipts and dashboard synchronization. Local integration is distinct from rollout qualification.

## Phase 18 - Dashboard operational readiness

[Dashboard verification](phases/PHASE-18.md) covers fleet totals, device assignment, health, activity search and production-build browser testing. The deployment hold remains in effect.

## Phase 19 - Security and access control

[Security controls and recovery](phases/PHASE-19.md) covers session invalidation, administrative events, replay prevention, privacy enforcement and device credential replacement. Production rollout remains on hold.

## Phase 20 - Performance and scalability

[Local load results and transport decision](phases/PHASE-20.md) cover queue indexes, bulk receipts, Socket.IO and REST reconciliation. Shared-IP capacity and extended staging remain open.

## Phase 21 - Enterprise fleet reliability

[Shared office and two-node results](phases/PHASE-21.md) cover device budgets, cross-process Socket.IO and retry behavior. Multi-host qualification remains open.

## Phase 22 - Reporting and analytics

[Report definitions and verification](phases/PHASE-22.md) cover observed app time, UTC grouping, access controls and exports. Idle and offline history remain unavailable.

## Phase 23 - Attendance and work sessions

[Attendance and shift setup](phases/PHASE-23.md) covers explicit self-service sessions, monthly exceptions, device connectivity and bundled typography. No attendance is inferred from app or heartbeat gaps.

## Phase 23.1 - Activity privacy and delivery

[Managed policy and consent](phases/PHASE-23.1.md) covers opt-in delivery, restricted live app visibility and SQLite-to-dashboard verification.

## Phase 23.2 - Employee agent experience

[Windows tray and employee activity privacy](phases/PHASE-23.2.md) adds local graphical review, startup prompts, device names, personal history and activation guidance.

## Phase 24 - Device presence and live activity diagnostics

[Heartbeat and visibility checks](phases/PHASE-24.md) distinguish dashboard transport, device presence, authorization, freshness and delivery.

## Phase 25 - Real-time operations dashboard

[Operations dashboard](phases/PHASE-25.md) covers department assignment, scoped live cards and counts, receipt diagnostics and 24-hour usage timelines.

## Phase 26 - Employee profiles and advanced analytics

[Profiles and analytics](phases/PHASE-26.md) compare recorded attendance, categorized app time and device health with department filters and employee exports.

## Phase 27 - Notifications, alerts and incident management

[Notification center](phases/PHASE-27.md) tracks device, synchronization, resource and policy incidents with configurable thresholds, acknowledgment, recovery and filtered history.

## Phase 28 - Productivity and application intelligence

[Productivity and My insights](phases/PHASE-28.md) compare confirmed app time by classification with separately recorded attendance, declared idle pauses and per-shift targets. Includes department overrides and scoped summary exports.

## Phase 29 - Organization and workforce management

[Workforce and My workplace](phases/PHASE-29.md) cover department and team assignments, manager access, onboarding, shifts, holidays, leave, offboarding and device assignment history.

## Phase 30 - Advanced reporting and business intelligence

[Executive reporting](phases/PHASE-30.md) compares department utilization, attendance and application time, with private saved configurations, scheduled snapshots and role-restricted exports.

## Phase 31 - Settings, administration and system control

[Settings and system control](phases/PHASE-31.md) centralize display and agent preferences, notification delivery, retention, encrypted recovery copies, health and revision rollback.

## Phase 32 - Dashboard design and interaction

[Dashboard modernization](phases/PHASE-32.md) unifies navigation, themes, role-aware search, tables, chart exploration and action feedback.

## Phase 33 - Enterprise security and access control

[Account security](phases/PHASE-33.md) adds authenticator enrollment, access restrictions, delegated security grants, dual approval and session oversight.

## Phase 34 - Agent deployment and fleet management

[Windows deployment and fleet](phases/PHASE-34.md) covers per-user MSI packaging, signed cached updates, rings, retirement and an optional remembered agreement. Production signing and Windows rollout qualification remain open.

## Decision record and first work package

For each phase maintain: **status** (planned / active / blocked / verified), **owner**, **candidate digest**, **test environment**, **expected vs actual result**, **restricted evidence link**, **remaining risk**, **reviewer** and **date**. A report about another build is not verification.

- **HOLD:** Any unresolved P0, missing required evidence, unreviewed scope, unmet binding obligation, failed critical journey, unsafe recovery or unapproved P1 exception.
- **CONDITIONAL:** All mandatory gates pass; each remaining P1 has a named approver, mitigation, expiry, monitoring and retest date.
- **GO for the next ring only:** All applicable gates pass and the release authority records the decision. No score overrides a blocker.

**First work package:** QA records the baseline and reproduces failures; Security inventories prior exposure and defines canary tests; Endpoint removes sensitive logging and fixes artifact paths; API provides sample receipts and staging ownership; Product records the permitted data fields and offline policy. Review these five outputs before estimating a pilot date.
