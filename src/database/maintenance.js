import logger from "../utils/logger.js";
import config from "../config/index.js";
import { purgeSyncedActivitiesOlderThan, purgeSyncedSnapshotsOlderThan } from "../repositories/retention.repository.js";

export function runRetentionSweep(db, now = Date.now()) {
    const cutoff = days => new Date(now - days * 86400000).toISOString();
    return db.transaction(() => ({
        gapsResult: db.prepare("DELETE FROM activity_gaps WHERE ended_at < ?")
            .run(cutoff(config.retention.activityRetentionDays)),
        activitiesResult: purgeSyncedActivitiesOlderThan(db, cutoff(config.retention.activityRetentionDays)),
        snapshotsResult: purgeSyncedSnapshotsOlderThan(db, cutoff(config.retention.snapshotRetentionDays)),
    }))();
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
    runWalCheckpoint,
    runAnalyze,
    runVacuum,
};
