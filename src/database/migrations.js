import fs from "fs";
import path from "path";
import crypto from "crypto";
import logger from "../utils/logger.js";

/**
 * Copies the SQLite file to a timestamped backup before an ALTER TABLE
 * migration runs, so a bad migration on one of tens of thousands of
 * endpoints can be recovered from manually instead of corrupting the only
 * copy of that device's local queue.
 *
 * Only the main DB file is copied, not -wal/-shm: at the point this runs,
 * the caller has just opened the DB in this process, and copying while a
 * WAL file exists could produce an inconsistent backup. Callers should
 * checkpoint (or ensure no pending WAL) before calling this — see usage in
 * sqlite.js, which runs immediately after `journal_mode = WAL` is set on a
 * freshly opened connection, before any writes have happened this run.
 */
function backupDatabaseFile(dbPath, backupsDir) {
    try {
        if (!fs.existsSync(dbPath)) return null;

        fs.mkdirSync(backupsDir, { recursive: true });

        const stamp = new Date().toISOString().replace(/[:.]/g, "-");
        const backupPath = path.join(
            backupsDir,
            `agent.db.${stamp}.bak`
        );

        fs.copyFileSync(dbPath, backupPath);
        logger.info({ msg: "Pre-migration database backup created", backupPath });
        return backupPath;
    } catch (err) {
        // A failed backup should not block the migration — the alternative
        // (refusing to migrate) leaves the agent permanently on an old
        // schema. Log loudly and continue.
        logger.error({
            msg: "Pre-migration database backup failed, continuing without one",
            err: err instanceof Error ? err.message : String(err),
        });
        return null;
    }
}

function columnExists(db, table, column) {
    const columns = db.prepare(`PRAGMA table_info(${table})`).all();
    return columns.some((c) => c.name === column);
}

/**
 * Runs idempotent, additive schema migrations.
 *
 * Each migration checks whether it has already been applied (via
 * PRAGMA table_info) before doing anything, so this is safe to call on
 * every startup — required, since the agent doesn't track migration state
 * itself, and a device could be on any historical version of the schema.
 */
export function runMigrations(db, dbPath, backupsDir) {
    migrateActivityUuid(db, dbPath, backupsDir);
    migrateSystemSnapshotsSyncStatus(db, dbPath, backupsDir);
}

/**
 * Improvement #1: Activity Synchronization Idempotency.
 *
 * Problem: activities were only ever identified by the local autoincrement
 * `id`. That id has no meaning to the server. If the server successfully
 * stores a batch but the HTTP response is lost (dropped connection, client
 * timeout after the server already committed, etc.), the client's retry
 * resends the same rows and the server has no way to tell "already have
 * this one" from "new activity" — resulting in duplicate activities.
 *
 * Fix: give every activity a client-generated UUID at creation time that
 * never changes and is included in every sync payload. The server can then
 * dedupe on that UUID (upsert-by-uuid) regardless of how many times a given
 * row is retried.
 */
function migrateActivityUuid(db, dbPath, backupsDir) {
    if (columnExists(db, "activities", "uuid")) return;

    backupDatabaseFile(dbPath, backupsDir);

    logger.info({ msg: "Running migration: add activities.uuid" });

    const addColumn = db.transaction(() => {
        db.exec(`ALTER TABLE activities ADD COLUMN uuid TEXT`);

        // Backfill existing rows. Each row needs a distinct UUID, so this
        // has to be a per-row UPDATE rather than a single statement — SQLite
        // has no built-in UUID generator to do it in bulk.
        const rows = db.prepare(`SELECT id FROM activities WHERE uuid IS NULL`).all();
        if (rows.length) {
            const setUuid = db.prepare(`UPDATE activities SET uuid = ? WHERE id = ?`);
            for (const row of rows) {
                setUuid.run(crypto.randomUUID(), row.id);
            }
            logger.info({
                msg: "Backfilled uuid for existing activities",
                count: rows.length,
            });
        }
    });

    addColumn();

    // Unique index so a future bug can't silently assign the same uuid to
    // two rows. NULL is intentionally allowed (SQLite treats NULLs as
    // distinct in a UNIQUE index) purely as a defensive fallback; the
    // application always supplies a uuid on insert going forward.
    db.exec(
        `CREATE UNIQUE INDEX IF NOT EXISTS idx_activities_uuid ON activities (uuid)`
    );

    logger.info({ msg: "Migration complete: activities.uuid" });
}

/**
 * Improvement #2 support: retention needs to know a row is "synced" before
 * it's safe to delete it. `system_snapshots` currently has no writer that
 * marks rows synced/unsynced (nothing in this codebase reads or clears
 * such a flag — insertSystemSnapshot/getLatestSnapshot aren't wired into
 * any worker today). Rather than purge purely by age and risk deleting a
 * row a future feature depends on, add the same sync_status column used by
 * `activities`, defaulted to SYNCED for all rows (matching current
 * behavior: nothing here is a pending outbound queue), so the retention
 * rule "never delete unsynced records" is enforced structurally rather
 * than assumed.
 */
function migrateSystemSnapshotsSyncStatus(db, dbPath, backupsDir) {
    if (columnExists(db, "system_snapshots", "sync_status")) return;

    backupDatabaseFile(dbPath, backupsDir);

    logger.info({ msg: "Running migration: add system_snapshots.sync_status" });

    db.exec(
        `ALTER TABLE system_snapshots ADD COLUMN sync_status INTEGER NOT NULL DEFAULT 1`
    );

    logger.info({ msg: "Migration complete: system_snapshots.sync_status" });
}

export default { runMigrations };
