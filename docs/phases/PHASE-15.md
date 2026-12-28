# Phase 15 - Independent review and rollout controls

**HOLD. No human pilot, ring expansion or production deployment.** Start with the
[dated release decision](../releases/2026-12-28-2.0.0.md). The lab ZIP is not an enterprise
release. This is a qualification record, not approval or a deployment command.

## Verify a candidate

1. Freeze the Git revision, lockfile, configuration profile, server revision, tenant scope,
   OS matrix, owners, recovery authority and change window. Build from Git, not a live
   checkout or its database. Follow the [package procedure](PHASE-13.md). Pin the signer
   and archive digest independently. Never reuse evidence based on the version string.
2. From a clean export of the same revision, run the [Windows and portable gates](PHASE-10.md),
   [signed receipt integration](PHASE-05.md), [fleet drill](PHASE-14.md) and
   [performance exercise](PHASE-11.md). Require the Windows bundle and lockfile to match
   the package. Run the installer lifecycle and the startup suite on the extracted archive.
   Record incomplete attempts separately. Do not disable failing probes or extend deadlines
   to manufacture a pass.
3. Check the frozen record locally with
   `npm run release:review -- docs/releases/2026-12-28-2.0.0.json`.
   The [verifier](../../scripts/phase15/review.mjs) reads the referenced local evidence,
   checks file digests, authenticates the manifest against the recorded lab key, and
   compares identity and results. Exit 0 means the listed **local evidence** passed;
   1 means a local gate failed; 2 means unavailable, altered or incompatible evidence.
   Every result stays HOLD. There is no deployment path or approval flag. The record and
   evidence must be obtained through trusted channels; co-editable hashes are not independent
   attestation. For a new candidate create a new record and review thresholds and test names.
4. Have independent QA repeat on representative clean Windows 11 Pro and Enterprise x64 VMs
   as standard users. Include multi-session, lock, sleep, clock jumps, network loss, disk
   pressure, real proxy/TLS, interruption during upgrade, restore with newer writes, credential
   continuity, tampering, revocation and uninstall. Record observed vs expected outcomes and
   independently reconcile UUIDs and policy scopes. A synthetic downgrade fixture is not a
   fallback release.
5. Run the actual approved package for 72 continuous hours against approved shared staging
   with synthetic identities. Record start/end UTC, observation gaps, per-hour coverage and
   unknown time, queue age and drain rate, CPU/RSS trends, disk and battery use, server p95,
   failures, alerts and recovery. Reconcile full client and server ID sets after replay.
   Accelerated storage replay and paced storage-only runs are not full-agent soak evidence.
   Retain private artifacts in the approved restricted case store, not Git.

## Promotion requires a new human decision at every boundary

| Ring | Minimum evidence before advancing |
|---|---|
| Lab | Above checks, independent reviews, accepted budgets, verified stop/recovery and a complete 72-hour witness log |
| Pilot | 5-10 informed participants, one working week, verified withdrawal, support feedback, reconciliation and no stop event |
| Canary | 5% of eligible devices, excluding pilot duplicates, 48 hours including a working day |
| Expansion | 25%, then 50%; separate 48-hour reviews against baseline for each step, stratified by OS, location and session type |
| General | Remaining eligible devices only after named handoff; review daily during week one |

Record cohort denominator, exact build and policy, start/end, dashboard and case references,
observations, exceptions, decision maker and backup for each step. Leave unobserved values
unknown. Do not infer attendance, effort or performance from coverage. Do not expand on a timer.

## Monitor and stop

- Before any ring, verify signed inventory and active selection, snapshot integrity, service
  health, account binding, policy revision, participation controls, pager acknowledgement,
  recovery owner and the approved thresholds. Compare server and endpoint timestamps.
- Use [operator status](PHASE-12.md) and protected fleet monitoring. Investigate missing or
  stale running snapshots (>30 s), heartbeat gaps (>60 s), stalled delivery, disk pressure,
  failed backups or loss of visibility immediately. A missing sample is not a zero. Freeze
  expansion while unexplained. Apply approved resource stop limits; the
  [engineering targets](../../scripts/phase11/model.mjs) are proposals only.
- Immediately stop for credential exposure, unauthorized collection, wrong-user attribution,
  credited downtime, unexplained loss, unsafe migration, failed rollback or a critical budget
  breach. Freeze promotion, stop the affected flow, preserve queues and evidence, notify the
  incident lead and contain exposed credentials. Do not paste raw diagnostics into Git.
- Use [stop-and-preserve](PHASE-13.md) unless a compatible recovery build is independently
  qualified. Never install the prior same-version archive over this candidate. Reconcile
  post-snapshot writes, UUIDs and policy state before any restore or replay. Add a regression,
  retest the affected ring and obtain a fresh decision. Record notification obligations with
  the privacy owner. No remediation automatically resumes collection or rollout.
