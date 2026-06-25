import db from "../database/sqlite.js"
import { RegistrationStatus } from "../constants/status.constants.js";

export const getDeviceById = (deviceId) => {
    if (!deviceId) { return null; }
    const stmt = db.prepare("SELECT id, device_id, mac_address, service_server_id, hostname, registered FROM device WHERE device_id = ?");
    return stmt.get(deviceId);
};

export const getDeviceByMac = (macAddress) => {
    if (!macAddress) { return null; }
    const stmt = db.prepare("SELECT id, device_id, mac_address, service_server_id, hostname, registered FROM device WHERE mac_address = ?");
    return stmt.get(macAddress);
};

export const getDeviceByServerId = (serviceServerId) => {
    if (!serviceServerId) { return null; }
    const stmt = db.prepare("SELECT id, device_id, mac_address, service_server_id, hostname, registered FROM device WHERE service_server_id = ?");
    return stmt.get(serviceServerId);
};

export const getFirstDevice = () => {
    const stmt = db.prepare("SELECT id, device_id, mac_address, service_server_id, hostname, registered FROM device ORDER BY id LIMIT 1");
    return stmt.get();
};

export const findDevice = ({ deviceId, macAddress, serviceServerId }) => {
    const stmt = db.prepare(
        `SELECT id, device_id, mac_address, service_server_id, hostname, registered
         FROM device
         WHERE device_id = ? OR mac_address = ? OR service_server_id = ?
         ORDER BY id LIMIT 1`
    );
    return stmt.get(deviceId || null, macAddress || null, serviceServerId || null);
};

export const createDevice =
    async (deviceId, hostname = null, macAddress = null, serviceServerId = null, registered = RegistrationStatus.UNREGISTERED) => {
        if (!deviceId) { return null; }
        const stmt = db.prepare("INSERT INTO device (device_id, hostname, mac_address, service_server_id, registered) VALUES (?, ?, ?, ?, ?)");
        return stmt.run(deviceId, hostname, macAddress, serviceServerId, registered);
    };

export const markDeviceRegistered =
    async (deviceId, hostname = null, macAddress = null, serviceServerId = null) => {
        const existing = findDevice({ deviceId, macAddress, serviceServerId });
        if (existing) {
            const stmt = db.prepare(
                `UPDATE device
             SET device_id = COALESCE(?, device_id),
                 hostname = COALESCE(?, hostname),
                 mac_address = COALESCE(?, mac_address),
                 service_server_id = COALESCE(?, service_server_id),
                 registered = ?
             WHERE id = ?`
            );
            return stmt.run(deviceId, hostname, macAddress, serviceServerId, RegistrationStatus.REGISTERED, existing.id);
        }

        return createDevice(deviceId, hostname, macAddress, serviceServerId, RegistrationStatus.REGISTERED);
    }; 