# Phase 06 - SQLite migration and offline recovery

**Scope:** Local Windows lab only. This does not authorize production migration, credential reuse or rollout. No live endpoint was migrated.

## Upgrade behavior

[Startup](../../src/database/sqlite.js) checks the database version before enabling WAL. An existing database requiring changes must first pass SQLite integrity and foreign-key checks. [Snapshot creation](../../src/database/snapshot.js) checks for at least three times the logical database size plus 1 MiB free on the backup volume. This is a preflight estimate, not a disk reservation. Automatic backups are on the data volume.

SQLite VACUUM INTO captures committed WAL data. The verifier checks the table inventory, version, counts and ordered row digests, including UUIDs and device IDs. The output is flushed and paired with a SHA-256 sidecar. This is a logical snapshot, not a forensic disk image or proof of origin. An initialized, empty schema snapshot on a fresh install has no identity and cannot be restored as an enrolled device.

[Version 1](../../src/database/migrations.js) applies DDL and cleanup in one immediate transaction. A changed source generation, invalid inventory, duplicate UUID group or SQL error aborts the upgrade. Never resolve conflicts by deleting a row or rewriting an existing delivery ID. Preserve the original, reconcile with server receipts and retry on a separate copy. Missing IDs receive a UUID; missing secrets are not invented. Unknown newer versions require a compatible build.

Inventory in both local tables is rebuilt from the [nested allowlist](../../src/services/inventory.js). Incomplete or legacy enrollment is blocked for review. Pending activities with a mismatched device, malformed UUID, invalid time/duration or unsupported status are held (2), not marked delivered (1). Pending is 0. The checkpoint column prepares for Phase 03; this change does not fix downtime attribution. Title policy and receipt reconciliation remain separate release gates.

## Offline drill

1. Stop all writers, isolate networking and use the original Windows account. Inventory the primary file and its WAL/SHM together; never move just the primary file. If two installations have data, do not merge or pick one automatically. Reconcile identities and pending IDs with the issuer.
2. Use a [clean relocated installation](PHASE-04.md) with the pinned runtime, valid isolated lab configuration and no real token. Use trusted local NTFS storage outside the installation. The commands below use synthetic example paths. Let the agent create each new private root. Do not run from the legacy checkout.
3. From that installation, capture a stopped source using a read-only SQLite connection. For an existing verified pair skip the snapshot step. Use the exact absolute path returned; never select by modification time alone.

~~~powershell
$env:EMS_DATA_DIR = 'C:\EMS-Lab\evidence'
$copy = node index.js --snapshot 'C:\EMS-Lab\stopped\agent.db'
if ($LASTEXITCODE -ne 0) { throw 'Snapshot failed' }
$env:EMS_DATA_DIR = 'C:\EMS-Lab\recovered'
node index.js --restore $copy
if ($LASTEXITCODE -ne 0) { throw 'Restore failed' }
node index.js --check
~~~

4. [Restore](../../src/database/recovery.js) requires an empty destination, validates the checksum again on a staged copy, checks SQLite integrity, migrates if necessary and publishes without replacing an existing database. It requires an identity. Repair is mandatory even for a previously enrolled CurrentUser credential; revocation remains in force. Neither recovery command starts workers. On failure, retain evidence, investigate and choose a fresh destination; do not start a failed restore.
5. Before and after isolated startup, compare device and server IDs, table counts, pending UUID sets and held rows with the source. Account separately for assigned IDs, sanitization and retention. Verify integrity and foreign keys. Run the bundled entry point offline, stop with Ctrl+C and confirm no outbound activity. Do not edit registration flags to resume. Require issuer verification, rotation of exposed credentials and authorization of queued data first. To roll back, keep the failed target isolated and repeat from the original verified pair with a compatible build.

## Custody and retention

Originals, partial files, old backups, WAL and copies may contain plaintext credentials or titles. Keep them on encrypted, access-controlled storage with an owner, collection time, independent digest and disposal deadline. Do not place them in Git, logs or support tickets. The local ACL permits the current account, SYSTEM and administrators. A checksum next to a file does not authenticate its creator.

[Maintenance](../../src/database/housekeeping.js) prunes only expired matching backup/checksum pairs under the configured backups directory (default 30 days by file modification time). A stopped evidence directory has no worker: assign manual expiry. Move authorized incident holds to separately restricted custody before expiry. Review orphaned, damaged and legacy files manually. At expiry, dispose of all copies and sidecars under the organization's media policy and record completion. Logical row cleanup and unlinking do not guarantee physical erasure.

Only synced activities and snapshots strictly older than their UTC cutoffs are purged (defaults 90 and 30 days). Pending and held rows are not aged out. Retention, checkpoint, analyze and vacuum deadlines persist across restarts. Offline capacity limits remain Phase 08 work.

## Local evidence - 28 December 2026

The [clean-install baseline](../../output/phase00/ems-phase00-xITrYd/baseline.json) completed with 31 tests passing, no production dependency findings, a successful build and matching source and relocated preflight checks. Both database probes now pass: all four business tables in the snapshot and zero duplicate inserts. The [recovery tests](../../tests/recovery.test.js) also cover WAL-only data, rollback on injected SQL abort, simulated low space, missing columns, corruption, exact UTC boundaries, neighboring files and restart schedules. A bundled offline startup with socket connections forbidden preserved the synthetic identity, pending UUID and table counts. A subsequent test added pending, enrolled and revoked current-version restores; the final local suite passed 32/32.

The wider baseline exited 1: 43,200 unobserved seconds were counted, idle differed from native, one omitted row was marked delivered and a self-stopping worker did not settle. Keep rollout on hold. Next: [Phase 07](../IMPLEMENTATION-PLAN.md). Independent standard-user VM, second-user access denial, power-loss testing, real storage pressure and issuer-led recovery remain unverified.
