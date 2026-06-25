import db from "../database/sqlite.js"
import { SyncStatus } from "../constants/status.constants.js";

export const addActivity = async (deviceId, appName, windowTitle) => {
    const stmt = db.prepare(`
        INSERT INTO activities (device_id, app_name, window_title, started_at)
        VALUES (?, ?, ?, CURRENT_TIMESTAMP)
    `);
    return stmt.run(deviceId, appName, windowTitle);
};

export const closeActivity = async (activityId, duration) => {
    const stmt = db.prepare(`
        UPDATE activities
        SET ended_at = CURRENT_TIMESTAMP,
            duration = ?,
            sync_status = ?
        WHERE id = ?
    `);
    return stmt.run(duration, SyncStatus.UNSYNCED, activityId);
};

export const getUnsyncedActivities = (limit = 100) => {
    const stmt = db.prepare(
        `SELECT *
         FROM activities
         WHERE sync_status = ?
         ORDER BY started_at ASC
         LIMIT ?`
    );
    return stmt.all(SyncStatus.UNSYNCED, limit);
};

export const markActivitiesSynced = (activityIds) => {
    if (!Array.isArray(activityIds) || activityIds.length === 0) {
        return null;
    }
    const placeholders = activityIds.map(() => "?").join(",");
    const stmt = db.prepare(`
        UPDATE activities
        SET sync_status = ?
        WHERE id IN (${placeholders})
    `);
    return stmt.run(SyncStatus.SYNCED, ...activityIds);
};