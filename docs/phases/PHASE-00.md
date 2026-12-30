# Phase 00 · EMS Agent V2 baseline

28 December 2026 · **Local baseline recorded; independent Windows lab qualification pending. Release: HOLD.**

The baseline measures the original endpoint, not Preview 1. No runtime fixes are included. A failing safety check here is evidence for a later phase, not an instruction to weaken the check.

## Evidence

- [Source archive](../../output/phase00/ems-phase00-SPdhML/source.zip) · [per-file SHA-256 manifest](../../output/phase00/ems-phase00-SPdhML/manifest.json) · [machine-readable run](../../output/phase00/ems-phase00-SPdhML/baseline.json)
- Windows NT 10.0.26300 x64, Node 24.24.0 (ABI 137), npm 11.21.3. The run records the installed versions of all direct dependencies. The lockfile pins the transitive graph.
- Source digest: `f52ae9e733c221837cd3cbe4648b2f6cdee3ace99b0dcc0a015450adaeacbb2a`. This hashes the compact JSON array of sorted relative-path/SHA-256 pairs, excluding the new harness. It is not a Git revision.
- Lockfile SHA-256: `75143cf8eddf496104eb185a02ed7174f29c5dbe31c6b45b2c9dad75f1921a59`.
- Archive SHA-256: `845395b178d8b977a39e6aa46e74d6cb81db78c54dd66814415c17a7bebc318c`. All 42 archived entries were checked against the manifest and workspace. ZIP timestamps may differ on subsequent runs; compare the source digest and manifest, not the ZIP bytes, across independently created archives.

## Reproduce without starting the live agent

1. Prefer a disposable Windows x64 VM with an interactive standard user, Node 24.24.0, npm 11.21.3 and Windows tar. Take a VM snapshot. Use a second **test** account for cross-identity checks. Do not copy real environment files or endpoint data.
2. Verify the downloaded ZIP with PowerShell `Get-FileHash -Algorithm SHA256 .\source.zip` against the value above. Extract into an empty folder. Alternatively run from this workspace using the matching runtime. The harness expects npm beside Node; for separate installations set the process variable `npm_execpath` to the absolute npm CLI JavaScript entry point.
3. From the extracted root run `node scripts/phase00/run.mjs`. Do **not** invoke the probe directly or run the production entry point. A fresh run directory is printed under the local output folder. Installation and the dependency audit need registry access. The audit sends dependency metadata, not activity records; advisory results can change.
4. Read the JSON status before interpreting exit codes: **0** = no measured failures, **1** = completed with failing checks, **2** = runner error. This baseline should return **1**. A missing or incomplete report is not a valid result. A startup timeout does not prove healthy startup.
5. Compare the source and lock digests, test totals, relocation error and seven outcomes below. Record differences and attach only sanitized evidence. Revert the disposable VM after testing. A second reviewer must record their own run before closing Phase 00.

The [runner](../../scripts/phase00/run.mjs) copies source, tests, build script, package metadata and the harness into a new temporary directory. It creates a blank example token for the build rather than copying environment files. The archive excludes installed modules, databases, backups, logs and previous outputs. The temporary directory is removed on normal completion. No live DB or dependency installation is reused.

The [guard](../../scripts/phase00/guard.mjs) replaces foreground-window imports with a null provider and restricts Node TCP connections in the tested processes to IPv4 loopback. The [probe](../../scripts/phase00/probes.mjs) verifies the guard, uses synthetic device data and an ephemeral local HTTP listener, and compares native idle readings without retaining actual input timestamps. The guard is **not** OS network isolation and does not sandbox installation scripts. For independent qualification, isolate the VM from real EMS routes and production networks. The relocated build resolves dependencies from the temporary parent project; this is not standalone installer verification.

## Expected failures and owners

| Check | Baseline observed | Required behavior | Follow-up |
|---|---|---|---|
| Inventory after mock registration | Synthetic enrollment value persisted | No enrollment credential in inventory | 01 Security |
| Native idle comparison | Collector disagreed with in/out Win32 reference | Valid measurement within 250 ms of a bracketing reading | 02 Endpoint |
| Abandoned 12-hour row | About 43,200 seconds credited | Zero confirmed seconds without a checkpoint | 03 Endpoint |
| Relocated bundle | Missing ancestor package manifest | Start from independent cwd without unrelated files | 04 Endpoint |
| Two submitted, one UUID returned | Both marked synced | Omitted row stays pending | 05 API |
| First migration backup | Zero application tables | Four expected application tables in this fixture | 06 Endpoint |
| Repeated activity UUID | Duplicate inserted | Second insert rejected | 06 Endpoint |
| Runner task awaiting its own stop | Still running at 200 ms | Completion without waiting on itself | 07 Endpoint |

The normal suite passed 11/11 and the build succeeded. The production audit reported 14 affected entries (1 critical, 11 high, 2 moderate). Separately, the original workspace under Node 26.14.0 passed 6/11: five SQLite tests failed to load an ABI 137 binary under ABI 147. That environment failure is not an assertion failure and does not qualify or disqualify a clean Node 26 install.

## Integration inventory — static review only

The adjacent server is a **candidate** counterpart, not a verified staging deployment. The [server mounts](https://github.com/strengerx/ems-server/blob/main/src/app.js), [device routes](https://github.com/strengerx/ems-server/blob/main/src/modules/device/device.routes.js), [activity routes](https://github.com/strengerx/ems-server/blob/main/src/modules/activity/activity.routes.js) and [agent-key middleware](https://github.com/strengerx/ems-server/blob/main/src/middlewares/agentAuth.js) were read without starting the service.

| Agent default POST path | Candidate server behavior | Decision needed |
|---|---|---|
| /api/devices/register | Enrollment body plus agent-key middleware. The default route logs the request body before authorization. | Security: remove body logging on the server too; review exposure before using any real credential. |
| /api/devices/heartbeat | Signed device request. | API: confirm identity, payload and replay behavior in staging. |
| /api/activities/bulk | Device signature and agent key; controller returns data.activities. | API: agree on authentication, durable receipt and duplicate handling. |

The current agent does not send the production-required x-agent-api-key header on registration or bulk. Resolve the contract with the server owner rather than embedding a shared production secret. The mock deliberately returns a partial activity list; this proves client behavior, **not** that the candidate server returns partial success. The mock checks signature presence, not validity.

## Open exit criteria

| Dependency | Status and next verification |
|---|---|
| Disposable VM, two test identities | Not provisioned. No Hyper-V management command, Windows Sandbox executable or standard VirtualBox/VMware CLI was found. This run used a temporary project on the current Windows host, not a second security boundary. QA to repeat on an isolated VM with a second account. |
| Independent reproduction | Pending a second engineer's recorded run, artifact hashes and review date. Same-host repeats do not substitute for this. |
| Staging | Candidate routes identified. Actual server revision, staging tenant, test credentials, issuer and API owner unconfirmed. Do not contact production for this check. |
| Fleet scope | Only the host build above was exercised. Confirm supported Windows editions, architectures, execution identity, proxy/VPN requirements, fleet size, named QA/API/Security/Ops owners and backups before scheduling a pilot. |

Local evidence is sufficient to begin isolated remediation in Phases 01 and 04. It does not approve real-user collection, staging access, credential rotation or deployment.
