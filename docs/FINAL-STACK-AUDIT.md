# EMS stack — final audit, features and operating flow

**30 December 2026 · Phase 34 working trees · Decision: HOLD production and employee pilot.** Continue isolated testing with synthetic records. The three applications work together in the local lab. The largest remaining risks are installing and recovering a release, recovering data, and controlling privileged access to employee information. Adding another dashboard is lower priority.

## 1. What was reviewed

| Component | Local branch baseline | Working-tree entries before audit | Responsibility |
|---|---|---:|---|
| [EMS-A V2](../README.md) | main / d366689 | 58 | Windows x64 user-session agent, tray, local queue, installer |
| [EMS V2](https://github.com/strengerx/ems-server/blob/main/package.json) | main / 92d4e98 | 72 | Express 5, Mongoose/MongoDB, REST, Socket.IO, background jobs |
| [EMS-CLIENT-RF](https://github.com/strengerx/ems-client/blob/main/package.json) | main / f9a2760 | 61 | React, TypeScript, Vite dashboard and employee self-service |

Counts include untracked files, not just modified files. These commits alone do **not** reproduce what passed. Findings refer to the files on disk, not an assertion about a deployed environment. Sibling source links follow main; use the release revisions for historical comparisons. This is a source review and local functional audit, not a penetration test, legal assessment, production capacity certification or independent release approval.

### Verification rerun

| Check | Result | What the result establishes |
|---|---|---|
| Agent: node --test --test-concurrency=1 tests/*.test.js | 97/97 passed | Local Windows behavior, privacy, queue and runtime regressions |
| API: npm test | 62/62 passed in 15 files | Server unit and service regressions |
| Dashboard: node --test tests/*.test.mjs | 3/3 passed | Date/time boundaries, elapsed durations, invalid input; limited component unit coverage |
| Dashboard: npm run lint and npm run build | Both passed | Production bundle built; CSS processing timing warning, not a runtime failure |
| [Isolated integration lab](../scripts/phase18/run.mjs) | Exit 0, 35 passed checkpoints | Enrollment, signed traffic, receipts and retries, real Edge UI, live reconnect, privacy, roles, workforce, alerts, reports, settings, fleet and session revocation |
| Windows release artifact | **NotSigned** | Authenticode status and SHA-256 checked again; no trusted installation performed |

The lab included managed policy → both consent gates → scoped live application → SQLite receipt → MongoDB → Edge history → pause/revocation. The final HTTP 401 was the expected denial after session revocation. These are checkpoints, not 35 separate load tests. Earlier [Phase 21](phases/PHASE-21.md) simulation and the [2.0.0 release decision](releases/2026-12-28-2.0.0.md) do not qualify 2.1.0.

Inspected local candidate: candidate-VrIvx6 / EMS-Agent-2.1.0-x64-UNSIGNED.msi. SHA-256: ab4ac016932bbcec76c6a271736f8ec1fc4cced5332f30e1ad718847aa8b3e71. This identifies the test file, **not** a trusted distribution hash. [Phase 34](phases/PHASE-34.md) records administrative extraction and inspection. Extracting files is not an upgrade, repair or uninstall test.

## 2. Features and real-world fit

| Area | Available today | Practical limit |
|---|---|---|
| Employee experience | Windows tray, visible participation status, review, join once or remember, pause/decline, personal history and insights | Interactive Windows user required. Installing silently does not grant consent. |
| Fleet | Enrollment, assignment history, version inventory, groups/rings, configuration synchronization, approval, stop, rollback and retirement | IT must stage packages and publisher trust. No general internet update delivery or demonstrated recovery from a non-starting agent. |
| Live operations | Online/offline and authorization counts, cards, metrics, app icons, timeline, usage, department filters, connection history and sync diagnostics | Live foreground data expires. No data is not proof of inactivity. |
| Incidents | Offline/reconnect, resource thresholds, synchronization problems, expiry reminders, severity, acknowledgement, resolution and history | Test a real mail relay, escalation and on-call ownership before relying on notifications. |
| Organization | Departments, teams, reporting lines, scoped managers, profiles, onboarding/offboarding and device reassignment | Current membership can change the interpretation of historical reports. Treat as single-organization unless isolation is independently established. |
| Attendance | Shift schedules, check-in/out, breaks, declared idle, holiday and leave handling | Attendance is a separate record, not a derivation from keyboard activity or computer uptime. |
| Application intelligence | Productive/neutral/unproductive categories, department overrides, targets, active/idle breakdown, daily/weekly trends and employee views | Categories describe applications, not the value of a person's work. Meetings, offline work and parallel devices distort totals. |
| Reporting | Executive views, comparisons, heatmaps, utilization, saved filters, scheduled snapshots, CSV/Excel/PDF | Scheduled generation is not automatic email distribution. Closed-shift time against a target is not output or payroll evidence. |
| Administration | Branding, display preferences, agent settings, retention, SMTP, notification preferences, diagnostics, encrypted logical backup, configuration history and rollback | Restoring configuration is not restoring the database or reversing an already executed cleanup. |
| Security | Built-in roles, limited custom grants, TOTP, recovery, sessions, login signals, browser/IP restrictions, audit and selected approvals | MFA is optional; custom grants and approvals do not cover all administrative actions. |
| Interface | Responsive navigation, themes, charts, search and shortcuts, filters, loading/empty states, confirmations and toasts | Browser smoke coverage is useful, but not a full keyboard, screen-reader or large-dataset usability assessment. |

**Strongest design choice:** presence, permission, collection and delivery are independent. This lets IT see a healthy device without exposing an employee's foreground application. **Biggest usability issue:** those independent states can look like a broken system when the user sees only an empty chart or an offline badge.

## 3. End-to-end flow

1. **IT provisions the device.** Install in the intended Windows user context. Use a short-lived enrollment token to establish a device identity. Windows DPAPI protects local credentials. Subsequent signed requests include replay protection. Enrollment is not employee assignment.
2. **Administrator assigns and publishes.** Associate the correct employee and device, set the allowed applications, schedule, expiry and delivery/live switches. Verify department scope. Publishing does not opt anyone in.
3. **Employee participates.** Join under **Activity privacy** in the dashboard. After a successful heartbeat, open the unlocked Windows EMS tray and choose **Join and remember on this device**. No recurring terminal command or UUID is required. The ordinary Join option is intentionally session-only.
4. **Restart revalidates rather than bypasses consent.** The [remembered choice](../src/privacy/remember.js) is tied to the user and server/device/assignment/policy decision. The tray must be ready, the session interactive and the server must confirm the same decision. Collection still needs a fresh short-lived grant. Pause, decline or changed scope must not silently restart monitoring. Startup review alone does not mean consent.
5. **Presence and authorization refresh.** The agent normally sends heartbeats about every 10 seconds with jitter. The [fleet service](https://github.com/strengerx/ems-server/blob/main/src/modules/device/fleet.js) checks active state and server freshness (default 120 seconds). A collection grant lasts at most 30 seconds. A device can therefore remain online after collection stops.
6. **Two data paths serve different needs.** The [Socket.IO service](https://github.com/strengerx/ems-server/blob/main/src/socket/index.js) pushes administrator device metrics. REST reconciles state after interruptions and serves scoped views. The [monitoring endpoint](https://github.com/strengerx/ems-server/blob/main/src/modules/activity/monitoring.js) separately checks permission and freshness for ephemeral foreground samples. It does not broadcast the app to every socket. No second SSE channel is needed. Managed capture uses permitted executable names, not window contents, screenshots or typed text.
7. **History follows durable delivery.** Observed intervals enter local SQLite WAL. Signed batches go to the API. [Receipt processing](https://github.com/strengerx/ems-server/blob/main/src/modules/activity/receipt.js) checks identity and digest, requires the unique device/UUID index and confirms durable writes. Only accepted or identical duplicate receipts settle rows. Missing acknowledgements retry; conflicting records are held. A live sample is not a stored interval.
8. **People use the results.** Employees inspect their own records, managers review permitted departments, administrators investigate incidents and inventory. Store UTC, exchange ISO timestamps and render in the organization zone (default Asia/Kolkata). Distinguish elapsed duration from local calendar boundaries.
9. **Offboarding closes access.** Revoke sessions and participation, end assignments and retire credentials. IT separately removes the package and applies the approved local data disposition. Retirement is not a remote disk wipe.

### When someone says “live data is missing”

| Symptom | First checks | Avoid |
|---|---|---|
| Unknown or offline | Check API availability and last server heartbeat, then agent process, network, clock and enrollment | Marking an API outage as employee absence |
| Online, not authorized | Check assignment, policy expiry/schedule, both participation decisions, unlocked session and grant freshness | Issuing a new enrollment token as a first step |
| Authorized, no current app | Check live and bulk policy switches, permitted app, sample age and viewer scope | Displaying the last known app as if still live |
| Live app, empty history | Check interval closure, SQLite pending/held counts, last confirmed receipt, database index and report timezone | Clearing SQLite or counting retries twice |
| Repeated login throttling | Check account failures, shared IP, proxy interpretation, retry loops and cooldown | Disabling throttling globally |
| Join requested after restart | Check remembered vs session-only choice, Windows profile, tray readiness, assignment and policy revision | Treating remembered consent as perpetual authorization |

## 4. Prioritized findings

P0 = address before exposing employees or distributing the candidate. P1 = address before broader rollout or relying on the affected output. These are audit recommendations, not claims that failures occurred in production.

### P0 — release and recovery

**01 · Release engineering — no reproducible, trusted stack release.** [Release preparation](../scripts/release/prepare.mjs) uses committed sources while the [MSI builder](../scripts/phase34/build.mjs) consumes local files. The working trees differ materially from Git, the inspected MSI is unsigned and installer linking skips ICE validation. A passing checkout can differ from the files shipped. Freeze reviewed commits in all three repositories, record runtime, lockfiles, schema/index prerequisites, artifact hashes and signer in one manifest. Test old/new heartbeat compatibility, including deploymentStatus, before upgrading the API first. **Exit:** clean CI rebuild, trusted timestamped scripts/MSI, installer validation and clean Windows VM evidence for silent install, login, reboot, repair, upgrade, downgrade and uninstall.

**02 · Fleet engineering — Stop can erase the intended rollback target.** In the [rollout handler](https://github.com/strengerx/ems-server/blob/main/src/modules/device/deployment.js) the prior value is current or previous. Approve A, approve B, stop: current becomes empty and previous becomes B. Rollback now selects B, not A. The [fleet lab](../scripts/phase34/fleet.mjs) exercises a different order. The [updater](../src/workers/updater.js) also requests shutdown before the [launcher](../scripts/phase34/Launch.ps1) completes [package verification](../scripts/phase34/Verify.ps1). A failed launch cannot report its own health. Preserve a separate verified known-good release, show the exact rollback destination, preflight before shutdown, recheck at installation and use an independent recovery check. **Exit:** A → B → Stop → Rollback selects A; corrupt, untrusted, missing and non-starting candidates leave or restore a healthy signed agent without repeated install attempts.

**03 · API engineering — enrollment is not atomic across records.** [Token consumption](https://github.com/strengerx/ems-server/blob/main/src/modules/enrollment/enrollment.service.js) is atomic by itself, but [registration](https://github.com/strengerx/ems-server/blob/main/src/modules/device/device.service.js) opens a session without wrapping token use, duplicate checks, device creation and [credential persistence](https://github.com/strengerx/ems-server/blob/main/src/services/device-credential.service.js) in one transaction. A failure can consume the token or leave partial state. A lost successful response needs a safe recovery path too. Use a transaction on supported topology or a resumable state machine, with authenticated recovery and no reusable token. **Exit:** inject failures after every write and drop the final response; prove exactly one usable identity, no duplicate enrollment and a clear recovery action.

**04 · Security and privacy — privileged actions and reads need stronger accountability.** [Custom access](https://github.com/strengerx/ems-server/blob/main/src/modules/access/routes.js) covers audit, signals and session operations, not general feature-level RBAC. Dual approval covers selected custom-role and recovery actions, not every provisioning, password reset, fleet or cleanup action. [Browser authentication](https://github.com/strengerx/ems-client/blob/main/src/store/authStore.ts) persists a bearer token; browser identification is not hardware attestation. [HTTP logging](https://github.com/strengerx/ems-server/blob/main/src/middlewares/accessLog.js) and [request middleware](https://github.com/strengerx/ems-server/blob/main/src/app.js) can record query values. [Audit recording](https://github.com/strengerx/ems-server/blob/main/src/services/audit.js) is best-effort and mutation-oriented. This is exposure potential, not evidence of a breach. **Exit:** rotate bootstrap credentials, require privileged MFA, rehearse independent recovery with sufficient reviewers, restrict production [origins](https://github.com/strengerx/ems-server/blob/main/src/config/cors.js), review browser token lifetime/storage, redact query strings and test durable actor/scope/result records for exports, sensitive reads, destructive changes and approvals without storing activity payloads.

**05 · Operations — restore success does not prove service recovery.** The [logical backup](https://github.com/strengerx/ems-server/blob/main/src/modules/control/backup.js) reads selected collections sequentially, not at a single snapshot instant. It contains sensitive credential material, omits some operational state such as sessions and approvals, and restoring documents alone does not recreate required indexes. Ingestion can return 503 without the receipt index. Local unsent intervals are not in MongoDB. **Exit:** define acceptable data loss and downtime, escrow keys separately, restore an offsite copy to a clean environment during simulated writes, recreate indexes, reconcile counts and assignments, validate credential/session behavior and prove a duplicate retry settles once. Record measured recovery time and loss.

### P1 — correctness, scale and lifecycle

**06 · Reporting and HR — past results can change after a transfer.** [Reporting](https://github.com/strengerx/ems-server/blob/main/src/modules/reports/intelligence.js) applies current membership and target settings to comparison periods; [manager scope](https://github.com/strengerx/ems-server/blob/main/src/services/scope.js) is current. Define historical attribution separately from present permission to view. Store effective-dated department, target, timezone and classification versions. [Scheduled reports](https://github.com/strengerx/ems-server/blob/main/src/modules/reports/schedules.js) use 08:00 Kolkata rather than a configurable organization-local send time. **Exit:** transfer a person midweek, change targets and timezone, rerun prior periods and verify stable totals, allowed viewers, overnight boundaries and no double counting across devices.

**07 · Platform — a shared office IP can exhaust the dashboard budget.** [Fleet polling](https://github.com/strengerx/ems-client/blob/main/src/services/operations.ts) and [monitoring polling](https://github.com/strengerx/ems-client/blob/main/src/pages/device/useMonitoringStatus.ts) can each run every five seconds. Two active queries mean about 24 requests/minute/tab; 13 such tabs imply 312 before other calls against a [300/minute IP budget](https://github.com/strengerx/ems-server/blob/main/src/middlewares/rateLimit.js). This is a sizing illustration, not a measured capacity limit. The lab deliberately spaces checks. Process-local counters and socket delivery also need multi-instance qualification. **Exit:** simulate real shared-NAT offices, background tabs, proxy headers, reconnection bursts and multiple API replicas. Measure 429s, latency, stale cards and duplicate jobs. Use visibility-aware polling, backoff, shared limits and cross-instance delivery where needed; preserve sign-in protection.

**08 · Data governance — cleanup has multiple independent clocks.** [Maintenance](https://github.com/strengerx/ems-server/blob/main/src/modules/control/maintenance.js) processes up to 1,000 records per type hourly, about 24,000/day/type for that path. [MongoDB TTL](https://github.com/strengerx/ems-server/blob/main/src/models/activity.model.js) is separate (default 90 days); disabling optional cleanup does not necessarily disable TTL. SQLite has separate synced retention and pending/held records. [Local privacy actions](../src/privacy/console.js) do not by themselves remove server copies. **Exit:** show the effective policy per store, dry-run eligible counts, test backlog above daily capacity, document backup expiry, and provide a tracked correction/deletion outcome without discarding unconfirmed work.

**09 · IT operations — retirement and package removal are separate.** Fleet retirement changes the device and removes credentials in separate writes. Uninstall retains local state. Verify interruption recovery and avoid handing a new user an old profile. **Exit:** reconcile partially retired devices, confirm the old identity cannot reconnect, test reassignment with a different Windows user, and document authorized archive or deletion of local data.

## 5. Recommended feature roadmap

| Order | Feature | User outcome and acceptance check |
|---|---|---|
| 35 · Release reliability | Signed release manifest, known-good rollback, canary health gates and enrollment repair | IT can stop a bad release and recover a failed device without manual database edits. |
| 36 · Trust and recovery | Mandatory admin MFA, approval matrix, export history, restore drills and retention preview | A reviewer can reconstruct a sensitive action and prove recovery with redacted evidence. |
| 37 · Employee transparency | One “Why am I not live?” panel shared by tray and dashboard, consent receipt, next required action, correction requests | An employee can resolve a restart or permission problem without a terminal and see how a disputed interval was handled. |
| 38 · Trustworthy analytics | Effective-dated workforce rules, unclassified-app review, overlap detection and data-coverage badges | Reports distinguish zero, missing, paused, delayed and partial data; managers can explain period changes. |
| 39 · Enterprise operations | Shared-IP scaling, notification routing/escalation, SSO and directory provisioning, configurable scheduled report delivery | A multi-department pilot can provision, transfer and offboard staff with verified scope and alert ownership. |

Prefer these over screenshots, window-title collection, keystroke capture or individual productivity rankings. The existing data cannot establish work quality. Any HR/payroll integration should consume reviewed attendance and corrections, not inferred application scores.

## 6. Go/no-go evidence for the next review

- Release owner: three reviewed revisions, reproducible artifacts, compatibility matrix, signer evidence and a Windows lifecycle test record.
- API and fleet owners: failure-injection results for registration, interrupted retirement, stopped rollouts and failed startup.
- Operations: shared staging with TLS, production-like database/index topology, mail sink or approved relay, NAT/load results, alert routing and a timed restore.
- Security and privacy owners: role-by-action matrix, negative department tests, privileged recovery drill, redacted access history, employee notice, retention and dispute handling.
- Pilot owner: name the limited cohort, success thresholds, stop conditions, support contact and rollback authority before approving any enrollment.

**Bottom line:** local cross-stack behavior is credible. A clean, signed, recoverable release and verified controls over employee data are the missing evidence. Keep the [existing hold](phases/PHASE-15.md) until that evidence is reviewed.
