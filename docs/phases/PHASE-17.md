# Phase 17 - Unified API contract and integration

2026-12-29 | Local integration verified | Production remains on [HOLD](PHASE-15.md)

Companion commits: [API](https://github.com/strengerx/ems-server/blob/main/README.md) 2c972dc and
[dashboard](https://github.com/strengerx/ems-client/blob/main/README.md) 53d8c65. The agent owns the
[cross-repository test](../../scripts/phase17/integration.mjs). This is a new
source baseline, not a promotion of the previous release candidate.

## Contract

1. An admin requests POST /api/enrollment/token. The agent posts its single-use
   E_TOKEN, local device ID, agent version and minimized inventory to
   /api/devices/register. Registration and bulk use X-Agent-Api-Key when set
   (private EMS_AGENT_API_KEY matching the server's AGENT_API_KEY). The server
   returns data.serverId and data.token; the agent protects the latter with
   CurrentUser DPAPI. No hostname, IP, username or MAC is required. Existing
   device IDs cannot be overwritten by bootstrap credentials.
2. An administrator assigns an active employee using PATCH /api/devices/:id
   with employeeId. Null unassigns. Heartbeat and bulk require the existing
   EMS-HMAC headers over method, path with query, timestamp, nonce and body
   hash. The authenticated device determines the target, not a supplied ID.
3. POST /api/devices/heartbeat updates presence using server time. A matching
   activityPolicy revision and hash, active assignment and unexpired server
   policy yield a top-level activityAuthorization for at most 30 seconds.
   Otherwise presence works without a grant. The agent still enforces local
   participation, hours and application restrictions. Storage health is
   validated on input, not presented as a dashboard history.
4. POST /api/activities/bulk accepts version 1 batches with batchId, deviceId,
   serverId, scope and 1-100 activities. Scope binds the policy, both device
   identifiers and employee. Only app name, UUID, device ID, UTC boundaries
   and duration in seconds travel per event. The unwrapped receipt echoes
   the header with results containing uuid, status and sha256 over the exact
   serialized event. A journaled majority write precedes accepted; a matching
   stored scope and digest gives duplicate. Conflicts and invalid events are
   held. Missing or unverified results never mark a row delivered. Deduplication
   lasts for the retained database record, not indefinitely.
5. ERR_ACTIVITY_GRANT pauses delivery pending another heartbeat without
   destroying enrollment. Credential rejection still follows repair/revocation.
   Administrators and managers receive heartbeat:update snapshots over Socket.IO.
   The dashboard matches server and local IDs, ignores stale events and polls
   activity lists every 30 seconds while observed.

## Reproduce

Use the three sibling checkouts with dependencies installed, Windows x64,
Node 24.24.0 and MongoDB 8. Run `npm run test:stack` from the agent checkout
(or append `-- "C:/path/to/mongod.exe"`). The test spawns a temporary loopback
MongoDB, checks its PID, and uses temporary SQLite, credentials and config.
It does not use a running database service or the Phase 05 adapter.

Verified with synthetic data: admin bootstrap and login, enrollment token,
DPAPI enrollment, unassigned presence, assignment, policy authorization,
Socket.IO delivery to the real dashboard store, stale event rejection,
unreachable endpoint, expired grant and worker recovery, lost acknowledgement
and retry with one persisted row, activity list, cross-device and wrong-scope
denial, conflicting UUID, excluded app and inactive employee. Agent 90/90 and
API 21/21 tests passed. Dashboard lint, TypeScript and Vite passed with a
503.78 kB minified chunk warning.

## Deployment boundaries

- Follow the [API upgrade notes](https://github.com/strengerx/ems-server/blob/main/README.md) before upgrading
  an existing database. Verify the sparse MAC and unique activity indexes.
  No existing installation was migrated during this test.
- Provide the approved policy as EMS_ACTIVITY_POLICY_JSON, preserving the
  agent policy's property order. Use the same site time zone; this contract
  does not implement multi-zone policy distribution. Policy mode disables
  legacy activity writes. Leave EMS_BULK_ENABLED false until authorized.
- This run did not qualify hosted TLS, rendered browser flows, concurrent fleet
  load or signed installers. Repeat qualification on the intended release.
  For containment disable agent bulk first, stop affected collection and
  preserve queues. Do not remove server policy as a substitute for containment:
  that would re-enable legacy routes.
