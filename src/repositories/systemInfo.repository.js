import db from "../database/sqlite.js";

// Prepared once at module load and reused — see activity.repository.js.
const stmts = {
    findExisting: db.prepare(
        `SELECT id FROM system_info WHERE device_id = ? OR mac_address = ? OR service_server_id = ? ORDER BY id LIMIT 1`
    ),
    update: db.prepare(
        `UPDATE system_info
         SET device_id = COALESCE(?, device_id),
             mac_address = COALESCE(?, mac_address),
             service_server_id = COALESCE(?, service_server_id),
             hostname = COALESCE(?, hostname),
             payload = ?,
             updated_at = (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
         WHERE id = ?`
    ),
    insert: db.prepare(
        `INSERT INTO system_info (device_id, mac_address, service_server_id, hostname, payload) VALUES (?, ?, ?, ?, ?)`
    ),
    get: db.prepare(
        `SELECT * FROM system_info WHERE device_id = ? OR mac_address = ? OR service_server_id = ? ORDER BY id LIMIT 1`
    ),
};

export const upsertSystemInfo = (opts = {}) => {
    const { deviceId = null, macAddress = null, serviceServerId = null, hostname = null, payload = "{}" } = opts;

    const existing = stmts.findExisting.get(deviceId || null, macAddress || null, serviceServerId || null);
    const payloadStr = typeof payload === "string" ? payload : JSON.stringify(payload);

    if (existing) {
        return stmts.update.run(deviceId, macAddress, serviceServerId, hostname, payloadStr, existing.id);
    }

    return stmts.insert.run(deviceId, macAddress, serviceServerId, hostname, payloadStr);
};

export const getSystemInfo = ({ deviceId = null, macAddress = null, serviceServerId = null } = {}) => {
    return stmts.get.get(deviceId || null, macAddress || null, serviceServerId || null);
};

export default { upsertSystemInfo, getSystemInfo };
