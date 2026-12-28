import fs from "fs";
import path from "path";
import logger from "../utils/logger.js";
import config from "../config/index.js";
import {
    purgeSyncedActivitiesOlderThan,
} from "../repositories/activity.repository.js";
import { purgeSyncedSnapshotsOlderThan } from "../repositories/system.repository.js";

const daysAgoIso = (days) =>
    new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

/**
 * Requirement #2: automatic SQLite retention policy.
 *
 * Deletes activities/snapshots that are both (a) already synced to the
 * server and (b) older than their configured retention window. Unsynced
 * rows are never touched — the WHERE clause in each repository purge
 * method filters on sync_status = SYNCED, so there's no way for this to
 * delete data the server doesn't have yet, regardless of age.
 *
 * Each purge runs in its own implicit transaction (a single DELETE
 * statement is already atomic in SQLite) and is a quick, indexed
 * range-delete — not a full table scan — so it doesn't meaningfully
 * compete with the activity collector's 2s polling loop.
 */
export function runRetentionSweep(db) {
    const startedAt = Date.now();

    const activityCutoff = daysAgoIso(config.retention.activityRetentionDays);
    const snapshotCutoff = daysAgoIso(config.retention.snapshotRetentionDays);

    const activitiesResult = purgeSyncedActivitiesOlderThan(activityCutoff);
    const snapshotsResult = purgeSyncedSnapshotsOlderThan(snapshotCutoff);

    logger.info({
        msg: "Retention sweep complete",
        activitiesDeleted: activitiesResult.changes,
        snapshotsDeleted: snapshotsResult.changes,
        activityRetentionDays: config.retention.activityRetentionDays,
        snapshotRetentionDays: config.retention.snapshotRetentionDays,
        durationMs: Date.now() - startedAt,
    });

    return { activitiesResult, snapshotsResult };
}

/**
 * Deletes pre-migration backup files (see database/migrations.js) older
 * than the configured retention window. Backups are only ever created
 * right before a schema migration, so under normal operation there will be
 * very few of these — this just stops them from accumulating forever on a
 * device that's been alive (and migrated a few times) for years.
 */
export function pruneOldBackups(backupsDir) {
    if (!fs.existsSync(backupsDir)) return { deleted: 0 };

    const cutoffMs = Date.now() - config.retention.migrationBackupRetentionDays * 24 * 60 * 60 * 1000;
    let deleted = 0;

    for (const name of fs.readdirSync(backupsDir)) {
        if (!/^agent\.db\.\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.bak$/.test(name)) continue;
        const filePath = path.join(backupsDir, name);
        try {
            const stat = fs.lstatSync(filePath);
            if (stat.isFile() && stat.mtimeMs < cutoffMs) {
                fs.unlinkSync(filePath);
                deleted += 1;
            }
        } catch (err) {
            logger.warn({
                msg: "Failed to inspect/delete old migration backup",
                filePath,
                err: err instanceof Error ? err.message : String(err),
            });
        }
    }

    if (deleted > 0) {
        logger.info({ msg: "Pruned old migration backups", deleted });
    }

    return { deleted };
}

/**
 * Requirement #7: SQLite WAL maintenance.
 *
 * `wal_checkpoint(TRUNCATE)` copies WAL contents back into the main DB file
 * and then truncates the WAL file to zero bytes, instead of just resetting
 * it to the start (the default checkpoint behavior). Without this, WAL
 * mode's -wal file can grow indefinitely on a long-running writer — this
 * agent writes activity rows roughly every couple of seconds, continuously,
 * for the agent's entire lifetime.
 *
 * TRUNCATE checkpoints require no other connections to be mid-transaction;
 * this process is the only writer, and the operation itself is normally a
 * few milliseconds, so it's run frequently and cheaply rather than risking
 * WAL growth between rarer runs.
 */
export function runWalCheckpoint(db) {
    const startedAt = Date.now();
    const result = db.pragma("wal_checkpoint(TRUNCATE)");
    logger.debug({
        msg: "WAL checkpoint complete",
        result,
        durationMs: Date.now() - startedAt,
    });
    return result;
}

/**
 * ANALYZE refreshes SQLite's query planner statistics. Cheap relative to
 * VACUUM, but still only needed occasionally since this agent's query
 * patterns (and roughly how much data exists) don't change quickly.
 */
export function runAnalyze(db) {
    const startedAt = Date.now();
    db.exec("ANALYZE");
    logger.info({ msg: "ANALYZE complete", durationMs: Date.now() - startedAt });
}

/**
 * VACUUM rebuilds the database file to reclaim space freed by the
 * retention sweep's deletes and defragment it. This is the heaviest of the
 * maintenance operations and, being synchronous (better-sqlite3, same as
 * everything else in this codebase), briefly blocks the event loop for its
 * duration — see the risk assessment in the final report. Retention keeps
 * this database small (bounded by the configured day windows rather than
 * growing forever), which keeps VACUUM's cost bounded too; it's run at most
 * weekly, at a low-traffic point relative to the 2s collector cadence.
 */
export function runVacuum(db) {
    const startedAt = Date.now();
    db.exec("VACUUM");
    logger.info({ msg: "VACUUM complete", durationMs: Date.now() - startedAt });
}

export default {
    runRetentionSweep,
    pruneOldBackups,
    runWalCheckpoint,
    runAnalyze,
    runVacuum,
};
