# Phase 01 · Enrollment security

**Endpoint implementation tested locally. Release remains on hold.** This is not an upgrade for provisioned devices yet. No issuer action, production traffic, live DB migration, server modification or organizational rollout was performed.

## Configuration and behavior

- Configure all three device URLs and set `EMS_ALLOWED_ORIGINS` to a comma-separated list of exact HTTPS origins without paths or trailing slashes, including nondefault ports. Credentials, queries and fragments in URLs are rejected. Redirects are disabled. Validation runs before the source entry point loads the DB and again at the HTTP boundary.
- Only a development or test process with `EMS_ALLOW_LAB_HTTP=true` can use HTTP, and only on localhost, 127.0.0.1 or ::1. The example is for a synthetic local lab. The existing local configuration used loopback without this opt-in at review time; **it will not start unchanged**. Do not enable lab mode for real credentials. No local secret file was edited.
- Provision the bootstrap token only for a pending device. After enrollment, remove it from the provisioning environment through the authorized deployment workflow. A restart with an enrolled credential does not require a bootstrap token. Example and packaged templates contain no bootstrap value.
- The agent drops raw responses, nested errors, headers, paths, titles and other objects from logs before serialization. Log messages must be application-authored constants; never interpolate private data. Inventory retains selected OS, memory, CPU and disk fields. This change **does not remove titles from activity storage or reporting**; that is Phase 09.

| Stored device.registered | Meaning | Behavior |
|---|---|---|
| 0 | Pending | Needs a new local identity with no existing server ID or secret. Missing bootstrap token leaves it pending. Transient failures back off. |
| 1 | Enrolled | A validated server ID and verified CurrentUser DPAPI blob were committed with inventory. Only this state permits collection, heartbeat and activity sync. |
| 2 | Repair required | Missing, unversioned or unreadable credentials, denied authorization, invalid registration reply or local commit failure. Preserve existing credential data; stop automatic enrollment. |
| 3 | Revoked | Explicit revocation on 401/403. Remains blocked across restarts. No automatic reset. |

The role of this integer changed from a Boolean. Do not run an old agent against a DB with these states; old code treats nonzero values as enrolled. Authorization failures without an explicit revocation code are repair-required, not evidence of revocation. The candidate server's precise expiration and revocation contract must be verified. Do not reset flags manually or delete the database to force re-enrollment.

## Exposure review and Phase 06 handoff

A read-only, field-name-only scan found the old enrollment-token JSON key in the local main DB, not in the checked WAL or one backup. This does not prove token validity, absence from other copies or unauthorized access. The prior example contained a 64-character hexadecimal value distinct from the active configuration. It was removed and the distribution rebuilt. Previously copied examples, archives, historical logs, old installations and server logs remain in scope for the issuer and security owner. Keep all such copies restricted. Do not paste credentials into tickets.

1. Inventory affected devices and copies under an incident reference. Preserve required evidence in restricted storage. Confirm whether the example or logged values were ever issued. Revoke exposed credentials through the issuer and record counts and dates, not values. Do not postpone containment of a confirmed compromise for a migration.
2. Stop old writers. Take a restricted, WAL-consistent pre-change snapshot, verify integrity, identity, pending UUIDs and restore on a separate machine. Never distribute the snapshot as a diagnostic artifact.
3. Verify the intended Windows account and device mapping with the issuer. Do not let the first account to open a machine-scoped blob claim it. For an authorized replacement, obtain a fresh device secret, protect and verify it as that user, and verify the issuer accepts the replacement in a controlled handover. A revoked device requires separate explicit issuer authorization.
4. In the Phase 06 migration, rebuild legacy inventory from the nested allowlist and update the verified credential and enrollment state transactionally. Reject malformed legacy data for review. Preserve identity and pending UUIDs. If verification fails, retain the restricted original, stay blocked and reconcile with the issuer. Never restore revoked credentials to service.
5. Reopen under the intended identity; verify authorized heartbeat, cross-account rejection and unchanged pending IDs. Retire superseded credentials and dispose of obsolete snapshots, WAL copies, installation artifacts and logs according to approved retention. Logical removal alone is not secure erasure.

## Verification and open gates

Run `node --test "tests/*.test.js"` under Windows Node 24 with matching dependencies. [Enrollment tests](../../tests/enrollment.test.js) use disposable source copies, synthetic data, mocked requests and loopback fixtures. OpenSSL is required for the self-signed certificate case. The original [Phase 00 archive](PHASE-00.md) remains the pre-change reference.

Local run: **24 passed, 0 failed, 0 skipped** on Node 24.24.0. Confirmed same-user DPAPI round trip, malformed responses, transaction rollback, network failure, denial, revocation, legacy/corrupt blobs, production log rotation with canaries, loopback redirect rejection and rejection of an untrusted TLS certificate before any HTTP request. Build passed; source and packaged example tokens were empty. A separate fixture verified production HTTP rejection before application import and removal of a multiline template canary.

The [clean-install rerun](../../output/phase00/ems-phase00-xLr389/baseline.json) also passed 24 tests. The inventory canary regression now passes. Six unrelated baseline probes still fail: idle, downtime, backup, UUID uniqueness, partial acknowledgement and generic worker self-stop. Registration now returns a stop result instead of awaiting its own task, but the generic self-stop probe still reproduces the Phase 07 runner problem. The relocated bundle and 14 production dependency findings remain open for Phase 04. The overall harness therefore correctly returns 1.

Outstanding: second Windows user rejection on an isolated VM, issuer-led incident closure, staging authorization and expiration tests, legacy migration/restore and future support-export checks. The adjacent server's registration handler still logs the body; its production registration/bulk routes require an additional key not sent by this agent. Resolve both before real enrollment. No shared fleet key was embedded.
