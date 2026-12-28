import { createTimeline, recoverActivities } from "./timeline.js";
import db from "../database/sqlite.js";
import { SyncStatus } from "../constants/status.constants.js";
import logger from "../utils/logger.js";

export const createActivityTimeline = options => createTimeline(db, options);

const eligible = db.prepare("SELECT 1 FROM activities WHERE sync_status=0 AND ended_at IS NOT NULL AND policy_id=? LIMIT 1");
export const hasPendingBatch = scope => !!eligible.get(scope);

const stmts = {
    getUnsyncedActivities: db.prepare(`
        SELECT id, uuid, device_id, app_name, policy_id, started_at, ended_at, duration,
               CASE WHEN window_title IS NOT NULL THEN 1 END AS window_title
        FROM activities
        WHERE sync_status = ? AND policy_id = ? AND ended_at IS NOT NULL
        ORDER BY started_at
        LIMIT ?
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

export const getUnsyncedActivities = (scope, limit = 100) => {
    return stmts.getUnsyncedActivities.all(SyncStatus.UNSYNCED, scope, limit);
};

export const holdActivity = id => db.prepare(
    "UPDATE activities SET sync_status=2, quarantine_reason='privacy' WHERE id=? AND sync_status=0"
).run(id);

export const markActivitiesSynced = (activityIds) => {
    if (!activityIds?.length) return;

    return getMarkSyncedStmt(activityIds.length).run(
        SyncStatus.SYNCED,
        ...activityIds
    );
};

export const closeDanglingActivities = () => {
    const result = recoverActivities(db);
    if (result.changes > 0) {
        logger.warn({
            msg: "Closed activities left open from a previous run",
            count: result.changes,
        });
    }

    return result;
};
