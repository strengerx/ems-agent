import db from "../database/sqlite.js";
import { SyncStatus } from "../constants/status.constants.js";

// Prepared once at module load and reused — see activity.repository.js.
const stmts = {
    insert: db.prepare(
        `INSERT INTO system_snapshots (device_id, mac_address, service_server_id, hostname, category, payload) VALUES (?, ?, ?, ?, ?, ?)`
    ),
    purgeOlderThan: db.prepare(
        `DELETE FROM system_snapshots WHERE sync_status = ? AND created_at < ?`
    ),
};

// getLatestSnapshot builds a dynamic WHERE clause depending on which
// filters are supplied, so its statement is cached per distinct filter
// signature rather than always preparing fresh (the set of distinct
// signatures actually used by callers is small and stable).
const latestSnapshotStmtCache = new Map();
function getLatestSnapshotStmt(where) {
    const key = where.join("&&");
    let stmt = latestSnapshotStmtCache.get(key);
    if (!stmt) {
        const whereClause = where.length ? `WHERE ${where.join(" AND ")}` : "";
        stmt = db.prepare(
            `SELECT * FROM system_snapshots ${whereClause} ORDER BY created_at DESC LIMIT 1`
        );
        latestSnapshotStmtCache.set(key, stmt);
    }
    return stmt;
}

export const insertSystemSnapshot = (opts = {}) => {
    const {
        deviceId = null,
        macAddress = null,
        serviceServerId = null,
        hostname = null,
        category = "heartbeat",
        payload = "{}",
    } = opts;

    return stmts.insert.run(
        deviceId,
        macAddress,
        serviceServerId,
        hostname,
        category,
        typeof payload === "string" ? payload : JSON.stringify(payload)
    );
};

export const getLatestSnapshot = ({
    deviceId = null,
    macAddress = null,
    serviceServerId = null,
    category = null,
} = {}) => {
    const where = [];
    const params = [];

    if (deviceId) {
        where.push("device_id = ?");
        params.push(deviceId);
    }
    if (macAddress) {
        where.push("mac_address = ?");
        params.push(macAddress);
    }
    if (serviceServerId) {
        where.push("service_server_id = ?");
        params.push(serviceServerId);
    }
    if (category) {
        where.push("category = ?");
        params.push(category);
    }

    return getLatestSnapshotStmt(where).get(...params);
};

/**
 * Retention: deletes snapshot rows older than `cutoffIso` that are marked
 * synced. See database/migrations.js for why this table has a sync_status
 * column at all (nothing currently writes it as unsynced, so in practice
 * this purges purely by age today — but the guard is structural, not
 * assumed, so it stays correct if a future feature starts using this table
 * as a real outbound queue).
 */
export const purgeSyncedSnapshotsOlderThan = (cutoffIso) => {
    return stmts.purgeOlderThan.run(SyncStatus.SYNCED, cutoffIso);
};

export default { insertSystemSnapshot, getLatestSnapshot, purgeSyncedSnapshotsOlderThan };
