import { getFirstDevice, blockEnrollment } from "../repositories/device.repository.js";
import { RegistrationStatus } from "../constants/status.constants.js";
import { protectText, unprotectText } from "./dpapi.service.js";

// Unversioned V2 blobs were machine-scoped. They need an authorized migration,
// not a silent fallback to the first user who happens to start the agent.
const prefix = "user-v1:";

export function sealDeviceSecret(token) {
    const blob = protectText(token, "CurrentUser");
    if (!blob || unprotectText(blob, "CurrentUser") !== token) {
        throw new Error("Device credential verification failed");
    }
    return prefix + blob;
}

export function getDeviceSecret() {
    const device = getFirstDevice();
    if (device?.registered !== RegistrationStatus.REGISTERED) {
        throw new Error("Device is not enrolled");
    }
    try {
        if (!device.service_server_id?.trim() || !device.secret?.startsWith(prefix)) {
            throw new Error("Missing or legacy credential");
        }
        const token = unprotectText(device.secret.slice(prefix.length), "CurrentUser");
        if (!token.trim()) throw new Error("Empty credential");
        return token;
    } catch {
        blockEnrollment(device);
        throw new Error("Device credential requires repair");
    }
}
