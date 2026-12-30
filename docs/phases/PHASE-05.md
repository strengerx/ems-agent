# Phase 05 - Delivery receipts and staging integration

**28 December 2026 | Endpoint and isolated staging verified | Shared staging blocked | Rollout HOLD**

Owner: API and endpoint engineering. Named API approver and independent reviewer not confirmed.
The original [Windows probe](PHASE-00.md) exposed a real loss mode: the worker marked an
entire request synced after HTTP success even if the response acknowledged only one UUID.
The fix is prospective. Do not assume previously synced records were delivered or reset all
rows for replay. Reconcile old UUIDs with the authorized server owner before recovery.

## Receipt contract v1

The [agent](../../src/services/activity-sync.service.js) uses [EMS-HMAC](../../src/services/auth.service.js)
over the actual method, path, Unix seconds, new nonce and JSON body hash. Each worker
attempt and split has a new signature and batch UUID. Event UUIDs remain stable.
The [staging routes](../../scripts/phase05/routes.mjs) require the authenticated MongoDB
device, active server assignment, correct local device ID and a matching unexpired heartbeat
grant (at most 30 seconds). Tenant and subject come from the server. The scope binds the
policy hash, local device ID, server ID and subject, as in [Phase 09](PHASE-09.md).

- POST JSON, maximum 64 KiB and 100 events. Envelope: version (number 1), batchId,
  deviceId, serverId, scope and activities. Each event has exactly uuid, deviceId,
  appName, startedAt, endedAt and duration, in that serialization order. Timestamps
  are UTC ISO strings with milliseconds. Duration is elapsed seconds including fractions.
- The response echoes the five identifying fields and replaces activities with results.
  Each result contains exactly uuid, status and sha256 (lowercase SHA-256 hex of the
  submitted event's UTF-8 JSON serialization). The digest checks content identity; it
  does not authenticate the response. Use approved HTTPS outside the disposable loopback lab.
- A unique tenant/server/UUID index protects journaled MongoDB writes with majority
  acknowledgement. An accepted event was inserted. A duplicate requires the same scope
  and content digest on a majority read. Conflicting content is not overwritten. A partially
  completed server operation can be retried without changing event identity.
- [Validation](../../src/services/receipt.js) rejects the entire reply on a mismatched
  envelope, repeated or unknown UUID, bad digest, unsupported status, extra field or
  legacy success body. [SQLite application](../../src/repositories/activity.repository.js)
  checks the original row identity, scope, fields and pending state in one transaction per
  response. A stale row rolls back the transaction. Only accepted and duplicate become
  synced. Invalid and conflict become held. Missing UUIDs stay pending. Partial receipts
  do not advance the full-batch success timestamp.

## Retry and review

The [worker](../../src/workers/activity-sync.worker.js) rotates through pending IDs and wraps
around to retry omissions. It uses one HTTP attempt per batch, with worker backoff and
Retry-After for 429/503 (seconds or HTTP date, bounded by the Node timer limit). A 413
bisects the batch; a single oversized record is held. Network errors, malformed replies
and 5xx never imply delivery. 401/403 stop automatic delivery for issuer review; explicit
revocation codes select revoked rather than repair. Health is not a delivery receipt.

In an unlocked [authorized review session](../../src/privacy/console.js), use
`review REVISION`, wait for authorization, then `list` and `replay ID` only after a
validation or size issue has been addressed. This requeues only delivery-invalid and
delivery-oversize in the current scope. It does not send anything during review or change
the UUID. Conflict, correction, deletion and privacy holds cannot be released this way.
Rejoining and obtaining a fresh grant are required for delivery.

## Repeatable local staging

On Windows x64 with pinned Node 24.24.0, installed agent and adjacent
[EMS server dependencies](https://github.com/strengerx/ems-server/blob/main/package.json) and MongoDB Server 8.0, run
`npm run test:staging:local` from the agent checkout. An optional argument after `--`
selects the installed mongod executable. The [runner](../../scripts/phase05/staging.mjs)
creates temporary storage, a new loopback database process and a dedicated Express listener.
It verifies the MongoDB PID before using or shutting down the instance. It uses synthetic
credentials sealed with CurrentUser DPAPI, the real agent worker, the adjacent
[device signature middleware](https://github.com/strengerx/ems-server/blob/main/src/middlewares/verifyDeviceSignature.js) and
[credential service](https://github.com/strengerx/ems-server/blob/main/src/services/device-credential.service.js).
It does not start the normal server, load either checkout's environment file, use the
running MongoDB service, or change live enrollment. The fault injector is local to this runner.

| Exercise | Observed result |
|---|---|
| 100 sent; 97 accepted, one identical duplicate, one invalid, one omitted after commit | 98 synced, one held, one pending; no false acknowledgement |
| MongoDB restart and grant reset | 99 stored records survived; missing grant denied; omitted event reconciled as duplicate after fresh heartbeat |
| Wrong batch and timeout after commit | Pending until a new signed request confirmed identical content |
| 429, 500, 413 | 180-second minimum delay scheduled for 429; transient retries preserved UUIDs; split into two new signed requests |
| Two authenticated tenants, wrong device, conflicting UUID | Cross-identity submissions denied; conflicting content not overwritten |
| 403 and revoked credential 401 | Delivery stopped, pending row preserved; no extra insertion |
| Reconciliation before denial tests | All 105 delivered UUIDs matched MongoDB exactly |

[Local staging evidence](../../output/phase05/staging.json) records the harness digest and
MongoDB 8.0.10. [Windows baseline](../../output/phase00/ems-phase00-D484mE/baseline.json):
90 tests, 12 probes and three startup checks passed; zero production audit findings.
[Portable suite](../../output/portable.json): 29 passed (overlaps Windows tests).
Working-tree bundle SHA-256: `547e506e00bbefe26f854fa852a211ef8b576e2752c8657d86ffac8995b7d8cf`.
These results do not qualify the earlier [Phase 13 archive](PHASE-13.md).

## Shared staging and release decision

Keep bulk disabled by default. The adjacent [existing bulk route](https://github.com/strengerx/ems-server/blob/main/src/modules/activity/activity.routes.js)
expects the old contract. Do not point v1 traffic at it. The new staging adapter is not
deployed there. Standalone journal durability does not prove replica failover. The
in-process grant cache, local timezone, pre-provisioned identities and fixture assignments
are not production policy distribution, enrollment or cluster-wide revocation.

Before Phase 15, obtain an approved HTTPS origin, tenant pair, credential references and
server revision. Have the API owner approve and mount the versioned contract behind the
deployed authentication, tenancy, rate limiting and policy controls. Repeat enrollment,
the fault matrix, replica failover, deletion and revocation across instances with synthetic
identities. Reconcile historical omissions separately. Record the candidate digest and
independent decision in the [rollout plan](../IMPLEMENTATION-PLAN.md). No ring is authorized.
