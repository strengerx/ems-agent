import { upsertSystemInfo } from "./systemInfo.repository.js";
import db from "../database/sqlite.js";
import { RegistrationStatus } from "../constants/status.constants.js";

// Prepared once at module load and reused for the process lifetime — see
// activity.repository.js for the rationale (single sync connection, no
// concurrency to guard against, statements are otherwise recreated on every
// call which is pure overhead on a device polling this every few seconds).
const stmts = {
    getById: db.prepare(
        "SELECT id, device_id, mac_address, service_server_id, hostname, registered FROM device WHERE device_id = ?"
    ),
    getByMac: db.prepare(
        "SELECT id, device_id, mac_address, service_server_id, hostname, registered FROM device WHERE mac_address = ?"
    ),
    getByServerId: db.prepare(
        "SELECT id, device_id, mac_address, service_server_id, hostname, registered FROM device WHERE service_server_id = ?"
    ),
    getFirst: db.prepare(
        "SELECT id, device_id, mac_address, service_server_id, hostname, registered, secret FROM device ORDER BY id LIMIT 1"
    ),
    find: db.prepare(
        `SELECT id, device_id, mac_address, service_server_id, hostname, registered
         FROM device
         WHERE device_id = ? OR mac_address = ? OR service_server_id = ?
         ORDER BY id LIMIT 1`
    ),
    insert: db.prepare(
        "INSERT INTO device (device_id, hostname, mac_address, service_server_id, registered) VALUES (?, ?, ?, ?, ?)"
    ),
    enroll: db.prepare(`
        UPDATE device SET hostname = COALESCE(?, hostname), mac_address = ?,
            service_server_id = ?, secret = ?, registered = ?
        WHERE device_id = ? AND registered = ? AND secret IS NULL AND service_server_id IS NULL
    `),
    block: db.prepare("UPDATE device SET registered = ? WHERE device_id = ? AND registered = ?"),
};

export const getDeviceById = (deviceId) => {
    if (!deviceId) return null;
    return stmts.getById.get(deviceId);
};

export const getDeviceByMac = (macAddress) => {
    if (!macAddress) return null;
    return stmts.getByMac.get(macAddress);
};

export const getDeviceByServerId = (serviceServerId) => {
    if (!serviceServerId) return null;
    return stmts.getByServerId.get(serviceServerId);
};

export const getFirstDevice = () => {
    return stmts.getFirst.get();
};

export const findDevice = ({ deviceId, macAddress, serviceServerId }) => {
    return stmts.find.get(
        deviceId || null,
        macAddress || null,
        serviceServerId || null
    );
};

export function createDevice(deviceId, hostname = null) {
    if (!deviceId) throw new Error("Missing device ID");
    return stmts.insert.run(deviceId, hostname, null, null, RegistrationStatus.UNREGISTERED);
}

export function blockEnrollment(device, revoked = false) {
    const state = revoked ? RegistrationStatus.REVOKED : RegistrationStatus.REPAIR_REQUIRED;
    if (device.registered === RegistrationStatus.REVOKED) return;
    stmts.block.run(state, device.device_id, device.registered);
}

// Both writes must succeed. A stale response cannot overwrite a blocked device.
export const commitEnrollment = db.transaction(({ deviceId, hostname, macAddress, serverId, secret, inventory }) => {
    if (!serverId || !secret) throw new Error("Incomplete enrollment");
    const result = stmts.enroll.run(hostname ?? null, macAddress || null, serverId, secret,
        RegistrationStatus.REGISTERED, deviceId, RegistrationStatus.UNREGISTERED);
    if (result.changes !== 1) throw new Error("Enrollment state changed");
    upsertSystemInfo({ deviceId, hostname, macAddress: macAddress || null,
        serviceServerId: serverId, payload: inventory });
});
