import db from "../database/sqlite.js"
import { SyncStatus } from "../constants/status.constants.js";

export const addActivity = async (deviceId, appName, windowTitle) => {
    const stmt = db.prepare(`
        INSERT INTO activities (device_id, app_name, window_title, started_at)
        VALUES (?, ?, ?, ?)
    `);
    return stmt.run(deviceId, appName, null, new Date().toISOString());
};

export const closeActivity = async (activityId, duration) => {
    const stmt = db.prepare(`
        UPDATE activities
        SET ended_at = ?,
            duration = ?,
            sync_status = ?
        WHERE id = ?
    `);
    return stmt.run(new Date().toISOString(), duration, SyncStatus.UNSYNCED, activityId);
};

export const getUnsyncedActivities = (deviceId, limit = 100) => {
    const stmt = db.prepare(
        `SELECT *
         FROM activities
         WHERE sync_status = ? AND device_id = ? AND ended_at IS NOT NULL
         ORDER BY started_at ASC
         LIMIT ?`
    );
    return stmt.all(SyncStatus.UNSYNCED, deviceId, limit);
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
