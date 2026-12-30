# Phase 14 - Server and fleet controls

> Follow-up: the [Phase 05 receipt fix](PHASE-05.md) passed a later Windows baseline and isolated MongoDB staging. Failures below describe the original run, not the updated endpoint.

**28 December 2026 | HOLD | Local contract verified; staging integration blocked.**
Lead: API/product. Independent reviewer and named operational owners: not confirmed.
No staging tenant, issuer-backed test accounts or approved server revision were established.
The separate server checkout was inspected, not started or changed. No production traffic,
real employee records, endpoint enrollment, policy file changes or bulk enablement.

## Compatibility and ownership

The [agent](../../package.json) is 2.0.0. The adjacent [server package](https://github.com/strengerx/ems-server/blob/main/package.json)
declares 1.0.0; that is not a deployment identifier. Do not pair these builds for rollout.
The [discovery notes](PHASE-00.md) and the source inventory below describe a candidate only.
Accountability is assigned by function; the release manager must record named acceptance.

| Accountable function | Observed surface | Required before staging sign-off |
|---|---|---|
| Identity API | [Enrollment](https://github.com/strengerx/ems-server/blob/main/src/modules/enrollment/enrollment.routes.js) and [registration](https://github.com/strengerx/ems-server/blob/main/src/modules/device/device.routes.js) | Bind one-use issuance to tenant, subject and device. Remove registration body logging. Align required agent key without distributing a global secret. |
| Security engineering | [Signature middleware](https://github.com/strengerx/ems-server/blob/main/src/middlewares/verifyDeviceSignature.js) and [credential service](https://github.com/strengerx/ems-server/blob/main/src/services/device-credential.service.js) include signature checks and rotation/revocation primitives | Verify principal-to-body binding, replay controls across replicas, rotation, immediate revocation and decommission across all routes. |
| Activity API / database | [Bulk schema](https://github.com/strengerx/ems-server/blob/main/src/modules/activity/activity.schema.js) expects integer durations; [service](https://github.com/strengerx/ems-server/blob/main/src/modules/activity/activity.service.js) uses unordered insertion | Agent sends fractional seconds. Agree precision, tenant-scoped idempotency, commit semantics, conflicting UUID handling and correlated per-row receipts. |
| Product / privacy | [Agent participation](PHASE-09.md) uses local policy and short grants | Establish authenticated policy distribution, approval, timezone, monotonic rollback, expiry and local deletion acknowledgements. |
| Fleet operations | [Device service](https://github.com/strengerx/ems-server/blob/main/src/modules/device/device.service.js) and [endpoint status](PHASE-12.md) | Confirm freshness thresholds, operational-only access, redaction and incident routing against the deployed fleet view. |
| Security operations | [Activity routes](https://github.com/strengerx/ems-server/blob/main/src/modules/activity/activity.routes.js) use role checks | Verify organization filters on every read/write, immutable access/export logs, review and retention. A role alone is not proof of tenant isolation. |
| Privacy operations | No verified end-to-end employee request workflow | Authenticate requester, verify authority and scope, approve export/deletion, reconcile all copies including backups, record outcome and communicate completion. |

## Run the isolated exercise

With pinned Node 24.24.0 run `npm run fleet:lab` from the repository root.
The [drill](../../scripts/phase14/drill.mjs) starts a temporary [HTTP listener](../../scripts/phase14/loopback.mjs)
on IPv4 loopback and a [SQLite control plane](../../scripts/phase14/fleet.mjs) in a fresh temporary directory.
Success prints two fleet snapshots and writes a [local report](../../output/phase14/fleet.json).
Check the exit code and run timestamp; a prior report is not evidence of a new run.
The temporary database is removed at shutdown. No server is installed or left listening.
The [regression tests](../../tests/fleet.test.js) run in both portable and Windows suites.

The lab wire contract is **not** a replacement server URL. It accepts JSON POSTs under
`/lab/v1/` (64 KiB maximum) with ephemeral bearer credentials. Operator identities are
provisioned in process, not via HTTP. Tenant and role derive from the credential, never
from a client-supplied organization. The Windows [signed client](../../src/services/auth.service.js)
does not speak this protocol. Only the [privacy state machine](../../src/privacy/policy.js),
authorization response and activity field shapes are exercised directly. The lab uses a shared
local timezone and simulated clock, not a geographically distributed deployment.

| Role | Permitted operations |
|---|---|
| Admin | Enroll synthetic device, rotate, decommission, publish policy, view fleet. No activity export. |
| Support | Read fleet only. No subject, app, activity ID, credential, export or policy editing. |
| Device | Fetch own policy and deletions, heartbeat, submit own authorized batch. |
| Privacy reviewer | Read, export or tombstone records for a device within the tenant. |
| Auditor | Read tenant audit history. No record access. |

The fleet table shows last heartbeat (epoch milliseconds), online flag, state, covered seconds
and unknown seconds in the **last reported window**. Never-seen coverage is null. A heartbeat
older than or equal to 60 seconds is delayed; a collecting grant expires within 30 seconds
and becomes paused if not renewed. Revoked and repair-required take precedence. Coverage
is self-reported, not inferred from server receipts. Unknown time is not inactivity or a score.

## Local evidence and limits

Windows x64, Node 24.24.0. SHA-256 of the concatenated drill, fleet, loopback and privacy
sources in that order: `1c427737921fb3ed2e5081cfd1d67a0c664f060e99aefc6ff0beb531d06a68f0`.
This identifies the harness, not a signed deployment candidate.

- Two tenants reused a device ID without sharing data. Wrong-device batches, unauthorized
  roles, cross-tenant operations and old credentials were denied. A mixed-device batch left zero rows.
- All 100 submitted IDs reconciled after closing and reopening SQLite. Identical replay returned
  duplicates; conflicting content failed. A transaction commits before a success response.
  One deletion propagated to the synthetic client, leaving 99 matching records. A tombstone
  prevented re-insertion. This is logical removal, not physical erasure or real queue cleanup.
- Publish revision 1, replace with 2, reject replay of 1, restore the original rules as 3,
  expire them, then publish 4. The old session aborted; expired grants failed. Decommission
  invalidated an active credential and blocked heartbeat, bulk and re-enrollment.
- Audit history traced successful policy changes, rotation, reads, exports, deletion and
  decommission. This local table is neither tamper-proof nor a failed-access monitoring service.
- [Windows baseline](../../output/phase00/ems-phase00-m9fjPd/baseline.json): 87 tests and all three startup checks passed. Overall result failed: 11/12 probes passed. One omitted UUID was marked synced instead of zero.
- 27 portable tests passed, including both fleet tests. The [Phase 05 gate](../IMPLEMENTATION-PLAN.md#phase-05--verify-delivery-and-retry-semantics-with-the-server)
  remains open: this all-or-nothing lab contract does not prove partial receipt handling.

## Staging handoff

1. Record the approved server revision, test tenant pair, test devices, role accounts, API owner,
   approved policy issuer and isolated HTTPS origin. Keep secrets outside evidence.
2. Repeat the denial matrix against the actual signed routes, including alternate registration,
   single-record writes, list/detail, exports and cross-tenant IDs. Check audit attribution.
3. Verify signed policy change, rollback by new revision, expiry and deletion on a disconnected
   endpoint after reconnect. Reconcile queue, server, export and restore behavior before closing a request.
4. Repeat Phase 05 partial receipts and timeout-after-commit tests, revoke during delivery,
   and verify all replicas reject the credential. Attach redacted evidence and independent review
   before considering [Phase 15](../IMPLEMENTATION-PLAN.md#phase-15--independent-review-pilot-and-rollout).
