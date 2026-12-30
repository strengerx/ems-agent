# Phase 19 - Security and access control

**2026-12-29 | Verified locally | Production HOLD** - [Phase 15](PHASE-15.md) still governs release. Companion revisions: [API](https://github.com/strengerx/ems-server/blob/main/README.md) d85c968 and [dashboard](https://github.com/strengerx/ems-client/blob/main/README.md) 178a1c3. This is not a signed candidate or independent release review.

## Upgrade and operation

- Deploy the matching API and dashboard together. Verify MongoDB unique and TTL indexes before accepting traffic. Existing tokens lack a server-side session: sign in again. No password or data reset is required.
- Logout invalidates the current session. Administrators can use Employees > Sign out all for a single employee. Role, email, password and active-state changes invalidate previous sessions. HTTP checks the current account and expiry; local sockets disconnect on revocation and other API instances recheck within a nominal 15 seconds.
- Administrators can inspect Security history for actor, target, action, time and HTTP status. Retention is 90 days plus TTL cleanup delay. Recording is asynchronous and best effort, not a tamper-proof compliance archive. Managers cannot use the administrative security actions.
- Login allows 10 failed attempts per IP per 15 minutes; successes are refunded. Setup has a separate counter. The dashboard displays the retry delay. Recovery allows 10 attempts per IP per 15 minutes; enrollment and recovery ticket issuance each allow 30 per administrator per minute. Counters are process-local, not fleet-wide.

## Replace a device credential

1. Confirm the active device and its owner. Recovery needs the existing local device and server IDs. For a lost database use fresh enrollment, not this procedure.
2. For suspected compromise, use Devices > Credentials > Revoke first. This also cancels outstanding tickets. Otherwise the current credential remains valid until successful replacement.
3. Issue a recovery ticket there. Transfer it securely to the operator. It is device-specific, single-use, stored as a hash and expires after ten minutes. A newer ticket replaces the previous one.
4. Stop the agent. Under the enrolling Windows account, run `npm run recover:device` from the agent checkout. Enter the ticket at the masked prompt, never as an argument. Clear the clipboard. The tool requires exclusive access and seals the replacement with CurrentUser DPAPI.
5. Restart and check heartbeat, assignment and queued delivery. Recovery preserves identity and SQLite queue; it does not grant consent or bypass policy. If the response is lost, issue a fresh ticket and repeat.

## Enforcement and local evidence

Signed requests claim a unique device/nonce pair in MongoDB through the full timestamp acceptance window, including future skew. The legacy single-activity endpoint returns 410. Use signed v1 batches with a valid policy grant; current and event hours are checked. Heartbeats omit raw foreground and idle details.

Windows x64, Node 24.24.0, temporary MongoDB and SQLite, Windows DPAPI and Edge:

- Agent 90/90 and API 24/24 tests passed. Dashboard lint, TypeScript and production build passed.
- [Security checks](../../scripts/phase19/security.mjs) via [integration](../../scripts/phase17/integration.mjs): expired, revoked and stale-role sessions rejected; concurrent and previously claimed nonces rejected on replay; policy rejection verified. Recovery refused a running instance, then replaced the credential while preserving identity and queue. The old credential failed.
- [Dashboard browser checks](../../scripts/phase18/browser.mjs) via `npm run test:dashboard`: admin history and masked ticket available, manager actions restricted, assignment and live queue working.

Before rollout, qualify the packaged recovery workflow, shared throttling, cross-instance revocation and database failover in staging. Record candidate digest, restricted evidence, owners and independent approval against the release gates.
