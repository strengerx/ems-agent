import os from "os";
import config from "../config/index.js";
import { postWithRetry } from "../utils/http-client.js";
import {
    getLocalNetworkDetails,
    getFormattedSystemDetails,
} from "../collectors/system-metrics.collector.js";
import { getFormattedHeartbeatDetails } from "../collectors/heartbeat.collector.js";
import { commitEnrollment } from "../repositories/device.repository.js";
import { sealDeviceSecret } from "./device-secret.service.js";
import { buildAuthHeaders } from "./auth.service.js";

export const buildDeviceRegistrationPayload = async (deviceId, hostname) => {
    const userInfo = os.userInfo?.() ?? { username: "unknown" };
    const network = getLocalNetworkDetails();
    const details = await getFormattedSystemDetails();

    return {
        enrollmentToken: config.enrollToken,

        deviceId: deviceId.trim(),
        hostname: hostname.trim(),
        username: (userInfo.username ?? "unknown").trim(),

        ipAddress: (network.ipAddress ?? "").trim(),
        macAddress: (network.macAddress ?? "").trim(),

        operatingSystem: details.operatingSystem ?? "",
        agentVersion: config.agentVersion,

        status: "online",

        osInfo: details.osInfo ?? "",
        ramInfo: details.ramInfo ?? "",
        cpuInfo: details.cpuInfo ?? "",
        diskInfo: details.diskInfo ?? "",
        networkInfo: details.networkInfo ?? "",
        // Structured system fields (new) — kept alongside legacy strings for compatibility
        operatingSystemStructured: details.operatingSystemStructured ?? null,
        memory: details.memory ?? null,
        cpu: details.cpu ?? null,
        disks: details.disks ?? null,
        networks: details.networks ?? null,
    };
};

// Select fields at every level. Never persist the enrollment request or response.
function selectFields(source, fields) {
    return Object.fromEntries(fields.filter(key => typeof source?.[key] === "string" ||
        Number.isFinite(source?.[key])).map(key => [key, source[key]]));
}

export function inventoryFrom(payload) {
    return {
        operatingSystemStructured: selectFields(payload.operatingSystemStructured,
            ["platform", "distro", "release", "arch"]),
        memory: selectFields(payload.memory, ["total", "free"]),
        cpu: selectFields(payload.cpu, ["manufacturer", "brand", "speed", "cores"]),
        disks: (payload.disks ?? []).map(d => selectFields(d, ["type", "size", "used", "available"])),
    };
}

export function parseEnrollment(body) {
    const data = body?.data ?? body;
    const rejected = value => value?.success === false || value?.error || value?.errors ||
        (value?.status !== undefined && value.status !== "success");
    if (rejected(body) || rejected(data) || typeof data?.serverId !== "string" ||
        !/^[A-Za-z0-9_-]{1,128}$/.test(data.serverId) ||
        typeof data.token !== "string" || !data.token.trim() || data.token !== data.token.trim()) {
        throw new Error("Invalid enrollment response");
    }
    return { serverId: data.serverId, token: data.token };
}

export async function registerDeviceToServer(payload) {
    if (!payload.enrollmentToken?.trim()) throw new Error("Enrollment credential required");
    const response = await postWithRetry(config.server.registerUrl, payload);
    const { serverId, token } = parseEnrollment(response.data);
    if (token === payload.enrollmentToken) throw new Error("Issuer returned bootstrap credential");
    const secret = sealDeviceSecret(token);
    commitEnrollment({
        deviceId: payload.deviceId, hostname: payload.hostname, macAddress: payload.macAddress,
        serverId, secret, inventory: inventoryFrom(payload),
    });
}

export const buildHeartbeatDetails = () => getFormattedHeartbeatDetails();

export const sendDeviceHeartbeat = async (device, details = {}) => {
    if (!device) return null;

    // Build payload focused on identification + activity/metrics/idle
    const payload = {
        status: "online",
        agentVersion: config.agentVersion,
        timestamp: details.timestamp || new Date().toISOString(),
        // identification (prefer server id)
        id: device.service_server_id || undefined,
        deviceId: device.service_server_id ? undefined : device.device_id || undefined,
        macAddress: device.mac_address || undefined,
        hostname: device.hostname || undefined,

        // heartbeat details from collector
        activity: details.activity ?? null,
        metrics: details.metrics ?? null,
        idle: details.idle ?? null,
    };

    // Prefer the server-assigned id; fall back to our own deviceId.
    if (device.service_server_id) {
        payload.id = device.service_server_id;
    } else if (device.device_id) {
        payload.deviceId = device.device_id;
    }

    if (device.mac_address) {
        payload.macAddress = device.mac_address;
    }

    // Do not persist heartbeat live metrics to the DB — only stable system
    // information (OS, CPU, RAM) should be stored. Heartbeat payloads are
    // transient and can be handled by the server.
    const headers = await buildAuthHeaders("POST", config.server.heartbeatUrl, payload);
    const response = await postWithRetry(config.server.heartbeatUrl, payload, { timeout: 5_000, headers });
    return response.data;
};
