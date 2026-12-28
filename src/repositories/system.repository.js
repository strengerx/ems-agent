import db from "../database/sqlite.js";

// Prepared once at module load and reused — see activity.repository.js.
const stmts = {
    insert: db.prepare(
        `INSERT INTO system_snapshots (device_id, mac_address, service_server_id, hostname, category, payload) VALUES (?, ?, ?, ?, ?, ?)`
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

export default { insertSystemSnapshot, getLatestSnapshot };
