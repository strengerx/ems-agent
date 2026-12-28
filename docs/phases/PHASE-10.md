# Phase 10 - Regression and integration evidence

> Follow-up: the [Phase 05 receipt fix](PHASE-05.md) passed a later Windows baseline and isolated MongoDB staging. Failures below describe the original run, not the updated endpoint.

**Release decision: HOLD.** The automated checks qualify a source build in a synthetic lab. They do not approve monitoring, establish server durability or qualify a signed installer.

## Run and interpret

- **Windows x64 lab:** use the pinned runtime with `npm run test:windows` or the local [PowerShell wrapper](../../scripts/windows.ps1) with task `baseline`. The [runner](../../scripts/phase00/run.mjs) copies reviewed source classes into a new temporary project, installs the lockfile, audits production dependencies, runs the full test suite, builds, preflights source, relocates the bundle, installs production dependencies independently and preflights from an unrelated working directory. Use a disposable account with OpenSSL and a Windows session capable of a native idle reading. A missing capability is not a pass.
- **Portable logic:** with the pinned runtime run `npm ci --ignore-scripts --no-audit --no-fund` in a separate clean checkout, then `npm run test:portable`. This installation is not for Windows native tests. [The selected suites](../../scripts/portable.mjs) cover policy, configuration, evidence, portability, HTTP and network state. The Linux job cannot qualify Windows ACLs, DPAPI, sessions or native SQLite.
- **Results:** the [CI jobs](../../.github/workflows/windows.yml) upload only the corresponding JSON on success or failure, labeled by commit and attempt. The Windows report records source, lockfile, archive and bundle SHA-256. The bundle is checked before and after the relocated lifecycle drill. The portable report identifies the platform and lockfile; no bundle is built on Linux. Do not publish source archives, raw test output, databases, environment files or logs.
- **Reading a failure:** exit 0 means measured checks passed, 1 means a failed gate, 2 means incomplete execution. Inspect status and stage first. The [reporter](../../scripts/phase00/reporter.mjs) records a test file, source line and outcome instead of test arguments, assertion values, skip reasons or stack traces. Look up that line at the tested commit. A skip, todo, empty result or missing required file result fails the suite. A completed report can contain failed probes. No report is not a pass.
- **Isolation:** the [guard](../../scripts/phase00/guard.mjs) limits guarded Node sockets to loopback and substitutes the foreground reader. The [startup drill](../../scripts/phase00/startup.mjs) blocks TCP, omits enrollment credentials and runs headless. Synthetic fixtures use disposable databases. Installation scripts are not sandboxed by these hooks. Keep the lab separate from live routes, real credentials and participant data.

## Critical regression map

Compare the [original evidence](PHASE-00.md) with the latest Windows JSON. These are endpoint results, not a claim about a deployed fleet.

| Risk | Before | Automated evidence and expected outcome |
|---|---|---|
| Secret retention and transport | Enrollment canary persisted; 14 production audit entries | inventoryContainsCanary = false; [enrollment suite](../../tests/enrollment.test.js) checks logs, TLS, redirects, denial and revocation. Check audit total separately. |
| Idle and session boundaries | Native comparison disagreed | idleMatchesNative = true; [session tests](../../tests/session.test.js) cover tick rollover, transitions and unknowns. Physical lock, RDP and sleep require a witness. |
| Inflated time | About 43,200 seconds credited during absence | unobservedSeconds = 0, confirmedSeconds = 20, repeatRecoveryChanges = 0; [timeline tests](../../tests/timeline.test.js) include writer termination. |
| Invalid configuration or misplaced install | Moved bundle required an ancestor manifest | [Configuration boundaries](../../tests/config.test.js) fail before storage. Relocated preflight exits 0; legacyConflict rejects a stray WAL without creating a new identity. |
| Missing receipts | One omitted event marked synced | **Still failing:** omittedRowsMarkedSynced must be 0. [Loopback probes](../../scripts/phase00/probes.mjs) verify actual heartbeat and bulk request signatures, distinct nonces and positive authorization. An HTTP success is not a per-event receipt. Keep bulk disabled. |
| Migration and recovery | Empty first backup, duplicate UUID accepted | backupApplicationTables = 4 and duplicateRowsInserted = 0. [Recovery tests](../../tests/recovery.test.js) call production retention functions, restore offline and verify WAL contents. upgradeShutdown verifies a v2 database upgrade, preserved identity, pending status, redaction and a new backup. |
| Hung stop | Worker stopped itself and never settled | selfStopSettled = true. freshShutdown and upgradeShutdown require a registered SIGINT handler, zero exit, no residual WAL and integrity check. This emits SIGINT inside Node, not an OS service-stop test. |
| Unbounded queue | No ceiling | [Capacity tests](../../tests/capacity.test.js) cover 10,000 rows, byte pressure, SQLite full and resume; physical volume test remains open. |
| Foreground leakage | Window details could reach reports | [Policy tests](../../tests/privacy.test.js) inject wall and monotonic clocks. [Worker fixtures](../../tests/enrollment.test.js) inject synthetic foreground samples and mock HTTP, checking refusal, exclusions, review and redaction. |

## Separate release evidence still required

1. **Hosted jobs:** record CI run link, commit, attempt and both JSON artifacts. Reproduce failures at the exact source revision. Local runs do not establish hosted Linux or Windows results.
2. **Staging server:** use a separately approved test environment, synthetic identities and the agreed Phase 05 contract. Witness enrollment, denial and revocation, partial acknowledgements, duplicate retries after a dropped reply, conflicting payloads and recovery across a server restart. Reconcile UUIDs against durable records. Record counts, server build, case IDs and outcome only; never export credentials or payloads. The loopback mock does not fulfill this gate.
3. **Signed candidate:** after packaging, record installer SHA-256, verified publisher and installed bundle digest. On a clean VM run install, first launch, refusal, authorized observation, account switch, upgrade with pending data, offline restore, orderly stop and rollback on that same candidate. Verify the delivered binary again after testing. Do not transfer results from a rebuild or use a source bundle as proof of signing.
4. **Release authority:** require witnessed results for every external case, privacy-owner approval and resolution of every critical failure. Missing, skipped or incomplete required evidence keeps the release on hold.

## Local run - 28 December 2026

The isolated [Windows report](../../output/phase00/ems-phase00-6ilNEE/baseline.json) records 74 passed, zero failed, skipped or todo, zero production dependency findings, successful clean install, build, preflight and all three startup checks. Bundle SHA-256: 22da3285ba445bb1ae3a797d50eee1d0ef11f1e1bd39dd9330cb53b4cfbcff18. Ten of eleven probes passed, including signed heartbeat and bulk verification. Exit 1: one omitted row was incorrectly marked synced. The [portable subset](../../output/phase00/ems-phase00-6ilNEE/portable.json) passed 14/14 on Windows after a separate locked install with lifecycle scripts disabled. These overlap the full suite. Hosted Linux, hosted Windows, staging and signed-candidate results have not been observed.
