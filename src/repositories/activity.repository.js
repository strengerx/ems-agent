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
        AND id > ? ORDER BY id
        LIMIT ?
    `),
};

export const getUnsyncedActivities = (scope, limit = 100, after = 0) => {
    const select = cursor => stmts.getUnsyncedActivities.all(SyncStatus.UNSYNCED, scope, cursor, limit);
    const rows = select(after);
    return rows.length || !after ? rows : select(0);
};

export const holdActivity = id => db.prepare(
    "UPDATE activities SET sync_status=2, quarantine_reason='privacy' WHERE id=? AND sync_status=0"
).run(id);

const apply = db.prepare(`UPDATE activities SET sync_status=?, quarantine_reason=?
    WHERE id=? AND uuid=? AND policy_id=? AND device_id=? AND sync_status=0
    AND app_name=? AND started_at=? AND ended_at=? AND duration=? AND window_title IS NULL`);

export const applyReceipt = db.transaction((rows, outcomes) => {
    let delivered = 0;
    for (const row of rows) {
        const status = outcomes.get(row.uuid);
        if (!status) continue;
        const accepted = status === "accepted" || status === "duplicate";
        const result = apply.run(accepted ? 1 : 2, accepted ? null : "delivery-" + status,
            row.id,row.uuid,row.policy_id,row.device_id,row.app_name,row.started_at,row.ended_at,row.duration);
        if (result.changes !== 1) throw Error("Queue changed during delivery");
        if (accepted) delivered++;
    }
    return delivered;
});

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
