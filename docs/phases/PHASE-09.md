# Phase 09 - Participant controls and app-only observation

**Endpoint preview only. Organizational rollout remains on hold.** The lab purpose is to validate foreground sampling and delivery, not to evaluate productivity or attendance. A foreground sample says nothing about effort. Idle, locked, disconnected, sleeping, excluded, paused, offline, storage-limited and otherwise unavailable periods are unknown, not absence or non-work.

## Start with no activity

Use the [isolated setup](../../README.md) and a synthetic device. No policy is shipped. A missing, malformed, expired or unreadable policy, non-interactive process, redirected input/output or closed console prevents recording and bulk delivery. Enrollment and machine health continue even if participation is declined. Registration sends the bootstrap credential, device ID, agent version, status and selected OS, memory, CPU and disk inventory, not hostname, username, network inventory or disk paths. Confirm the reduced request with the issuer before use.

For an isolated exercise only, place a regular UTF-8 file named `privacy-policy.json` (maximum 32 KiB) in the private `EMS_DATA_DIR` after any restore. This example is intentionally expired. Use a short future UTC expiry and only synthetic test apps in the lab.

```json
{
  "revision": "lab1",
  "expiresAt": "2026-01-01T00:00:00Z",
  "days": [1, 2, 3, 4, 5],
  "startMinute": 540,
  "endMinute": 1020,
  "apps": ["fixture.exe", "excluded.exe"],
  "exclude": ["excluded.exe"]
}
```

Days are local Sunday=0 through Saturday=6. The single local window includes the start and excludes the end (here 09:00-17:00). No overnight ranges. Exact case-insensitive executable basenames only; exclusions win. No wildcard or path matching. The file is not a signed management policy. The issuer must independently approve the exact policy digest, participant, device and time window, not simply echo a client request. Local time, policy distribution and account binding still need deployment review.

## Participant workflow

- Read the startup notice and policy. Type `status` to repeat them. The console displays state changes and whether bulk is enabled. `decline` keeps activity off. There is no remembered opt-in, service override or automatic acceptance.
- In an unlocked interactive Windows session, type `join lab1` for this example. A positive heartbeat is still required. `pause` stops observation and delivery; `resume` waits for new authorization. Closing the console stops participation. A Windows disconnect, changed participant or changed policy requires a new choice. Use separate Windows accounts, private data roots and distinct issuer subjects; do not share an unlocked account.
- `review lab1` switches to review only, not monitoring. After authorization, `list` or `list 2` shows pages of up to 20 eligible local records for that scope. Status 0 means pending, 1 locally marked synced, 2 held. An open row may need one collector cycle to close. `correct ID` or `delete ID` uses the numeric local ID. Save the returned event reference privately and give it to the responsible owner via the approved channel. A closed pending row is held, not erased. These commands do not send a request, change a delivered record or promise deletion. Other scopes, expired policies, unavailable devices and out-of-hours requests need owner-assisted access.
- Opting out is prospective. A request already received by a server cannot be recalled. Do not enable bulk outside an isolated test. Pending and held rows consume capacity and do not age out like synced rows. See [recovery and retention](PHASE-06.md) and [pressure controls](PHASE-08.md).

## Authorization and delivery contract

[Policy enforcement](../../src/privacy/policy.js) checks the current file, local hours, participation, enrollment and grant before reading foreground data, then projects only an allowed lowercase basename and opaque local scope before live state or persistence. Windows resolves the owner PID and image path transiently to obtain the basename; no window-text call is made. Health reports contain machine and queue metrics, never the app, window, raw input time or idle status. Diagnostic logs are not an activity feed.

During participation or review, the signed heartbeat request adds `activityPolicy: {revision, hash}`. Hash is lowercase SHA-256 hex of UTF-8 JSON.stringify of the parsed file before normalization (key order matters). The proposed response is top-level JSON, for example:

```json
{
  "success": true,
  "activityAuthorization": {
    "authorized": true,
    "serverId": "registered-server-id",
    "subjectId": "opaque-participant-id",
    "policyHash": "exact-request-hash",
    "expiresAt": "2026-01-01T00:00:00Z"
  }
}
```

Use a future UTC instant. A generic HTTP 200 is insufficient. The response relies on trusted transport, not a separate response signature. Do not use plaintext outside the loopback fixture. There is no offline mode: a failed renewal, denial or explicit revocation cancels the grant; undetected loss is bounded by the earlier of 30 seconds from acceptance, grant expiry and policy expiry. Wall and monotonic clocks limit use. Explicit device revocation blocks automatic enrollment. Reauthorization cannot revive a cancelled in-flight transfer.

[Schema v3](../../src/database/migrations.js) snapshots before redacting pending and held titles. It does not rewrite delivered history or assign a participant to old rows. Legacy data and backups may still be sensitive; logical redaction is not physical erasure. Scope binds policy hash, device, issuer server ID and subject. Different or missing scopes cannot drain. Current-scope rows must pass app, title, timestamp, schedule, identifier and duration checks; rejected rows are held. Only event UUID, device ID, app name, UTC start/end and duration go to bulk. Retries check the current grant again. Scope changes can strand pending rows; reconcile with the privacy owner rather than relabel them.

## Evidence and remaining gates

- [Policy tests](../../tests/privacy.test.js) cover first launch, stale replies, decline, pause, clock limits, hours, policy changes, failure, revocation, shared subjects and historical replay.
- [Windows integration fixtures](../../tests/enrollment.test.js) exercise the collector, signed requests with mocked responses, app exclusions, privacy canaries, review holds, scoped delivery and persisted revocation. [Migration tests](../../tests/timeline.test.js) verify that the pre-upgrade snapshot retains synthetic titles and only delivered history retains them in the upgraded database.
- **Owner approval outstanding:** record purpose, permitted fields, audience and access roles, working hours, exclusions, retention for all copies, notice and refusal process, access/correction/deletion service levels and shared-device rules. An interactive choice is not organizational clearance.
- **End-to-end exercise outstanding:** with a synthetic account and approved test issuer, record the event UUID and verify access in the endpoint and server export. Confirm another account cannot retrieve it. Apply a correction and then deletion through the owner workflow. Reconcile pending, delivered, quarantined and derived reports, identify affected backup generations, document expiration or suppression, restore into isolation and check that the event cannot reappear. Record owner, dates, receipts and restore result without raw activity. No real issuer, employee data or external backup was used here. Test live Windows account switching and server-side revoke timing before any pilot.

On 28 December 2026 the [clean-install baseline](../../output/phase00/ems-phase00-F6qnHD/baseline.json) passed 72/72 tests, build, source preflight and relocated startup. Production dependency audit: zero findings. Eight of nine probes passed. Exit 1 is the open Phase 05 receipt defect: the loopback server acknowledged only one of two events, but the agent marked both synced. Keep bulk disabled.
