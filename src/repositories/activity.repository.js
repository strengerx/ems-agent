import crypto from "crypto";
import db from "../database/sqlite.js";
import { SyncStatus } from "../constants/status.constants.js";
import logger from "../utils/logger.js";

/**
 * Prepared statements are created once at module load and reused for the
 * lifetime of the process (V2 previously called db.prepare() on every
 * single invocation, i.e. every 2s for addActivity). better-sqlite3
 * statements are cheap to reuse and this is a single synchronous
 * connection on one thread — there's no concurrent access to guard
 * against, so caching them is a plain win with no added complexity.
 */
const stmts = {
    insertActivity: db.prepare(`
        INSERT INTO activities (
            device_id,
            app_name,
            window_title,
            uuid, started_at, created_at
        )
        VALUES (?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    `),

    closeActivity: db.prepare(`
        UPDATE activities
        SET
            ended_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'),
            duration = max(0, CAST(round((julianday('now') - julianday(started_at)) * 86400000) / 1000 AS INTEGER)),
            sync_status = ?
        WHERE id = ? AND sync_status = 0
    `),

    finishObserved: db.prepare(`
        UPDATE activities SET last_observed_at = max(started_at, @observed),
            ended_at = max(started_at, @observed),
            duration = max(0, CAST(round((julianday(@observed) - julianday(started_at)) * 86400000) / 1000 AS INTEGER))
        WHERE id = @id AND ended_at IS NULL AND sync_status = 0
    `),

    getUnsyncedActivities: db.prepare(`
        SELECT *
        FROM activities
        WHERE sync_status = ? AND ended_at IS NOT NULL
        ORDER BY started_at
        LIMIT ?
    `),

    closeDanglingActivities: db.prepare(`
        UPDATE activities
        SET
            ended_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'),
            duration = max(0, CAST(round((julianday('now') - julianday(started_at)) * 86400000) / 1000 AS INTEGER)),
            sync_status = ?
        WHERE ended_at IS NULL AND sync_status = 0
    `),
};

/**
 * `markActivitiesSynced` takes a variable-length array of ids, so its SQL
 * (and therefore its prepared statement) depends on the batch size. We
 * cache one prepared statement per distinct batch size seen so far instead
 * of preparing a fresh one on every call — in practice there's only ever
 * one or two distinct sizes (the configured batch size, and a smaller
 * final batch), so this still gives full statement reuse in steady state.
 */
const markSyncedStmtCache = new Map();
function getMarkSyncedStmt(count) {
    let stmt = markSyncedStmtCache.get(count);
    if (!stmt) {
        const placeholders = Array(count).fill("?").join(",");
        stmt = db.prepare(
            `UPDATE activities SET sync_status = ? WHERE sync_status = 0 AND id IN (${placeholders})`
        );
        markSyncedStmtCache.set(count, stmt);
    }
    return stmt;
}

export const addActivity = (deviceId, appName, windowTitle) => {
    // Generated once, here, and never changed afterwards. Included in every
    // sync payload (see services/activity-sync.service.js) so the server
    // can dedupe retried batches instead of creating duplicate activities
    // when a response is lost after the server already committed the row.
    const uuid = crypto.randomUUID();

    return stmts.insertActivity.run(deviceId, appName, windowTitle, uuid);
};

export const finishObserved = (id, observed) => stmts.finishObserved.run({ id, observed });

export const closeActivity = (activityId) => {
    return stmts.closeActivity.run(SyncStatus.UNSYNCED, activityId);
};

export const getUnsyncedActivities = (limit = 100) => {
    return stmts.getUnsyncedActivities.all(SyncStatus.UNSYNCED, limit);
};

export const markActivitiesSynced = (activityIds) => {
    if (!activityIds?.length) return;

    return getMarkSyncedStmt(activityIds.length).run(
        SyncStatus.SYNCED,
        ...activityIds
    );
};

/**
 * Bug fix vs. V1: the "currently open" activity was tracked only in an
 * in-memory variable, so a crash or restart left the previous activity row
 * with ended_at = NULL forever — it would never sync and would silently
 * hide that block of time. Call this once at startup to close out any
 * activity left open by a previous run.
 */
export const closeDanglingActivities = () => {
    const result = stmts.closeDanglingActivities.run(SyncStatus.UNSYNCED);

    if (result.changes > 0) {
        logger.warn({
            msg: "Closed activities left open from a previous run",
            count: result.changes,
        });
    }

    return result;
};
