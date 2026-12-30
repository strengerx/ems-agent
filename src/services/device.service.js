import { events } from "../ops/events.js";
import { privacy, receivePolicy } from "../privacy/runtime.js";
import { getCurrentActivity } from "../state/activity.state.js";
import { agentKeyHeaders } from "./agent-key.js";
import { inventoryFrom } from "./inventory.js";
import config from "../config/index.js";
import { postWithRetry } from "../utils/http-client.js";
import {
    getFormattedSystemDetails,
} from "../collectors/system-metrics.collector.js";
import { getFormattedHeartbeatDetails } from "../collectors/heartbeat.collector.js";
import { commitEnrollment } from "../repositories/device.repository.js";
import { sealDeviceSecret } from "./device-secret.service.js";
import { buildAuthHeaders } from "./auth.service.js";

export const buildDeviceRegistrationPayload = async (deviceId, hostname) => {
    return {
        enrollmentToken: config.enrollToken, deviceId: deviceId.trim(), hostname: hostname.trim(),
        ...inventoryFrom(await getFormattedSystemDetails()),
    };
};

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

export async function registerDeviceToServer(payload, signal) {
    if (!payload.enrollmentToken?.trim()) throw new Error("Enrollment credential required");
    const response = await postWithRetry(config.server.registerUrl, {
        enrollmentToken: payload.enrollmentToken, deviceId: payload.deviceId,
        agentVersion: config.agentVersion, status: "online", ...inventoryFrom(payload),
    }, { signal, headers: agentKeyHeaders() });
    signal?.throwIfAborted();
    const { serverId, token } = parseEnrollment(response.data);
    if (token === payload.enrollmentToken) throw new Error("Issuer returned bootstrap credential");
    const secret = sealDeviceSecret(token);
    commitEnrollment({
        deviceId: payload.deviceId, hostname: payload.hostname, macAddress: payload.macAddress,
        serverId, secret, inventory: inventoryFrom(payload),
    });
}

export const buildHeartbeatDetails = () => getFormattedHeartbeatDetails();

export const sendDeviceHeartbeat = async (device, details = {}, signal) => {
    if (!device) return null;

    const numeric = (source, fields) => Object.fromEntries(fields.filter(k => Number.isFinite(source?.[k]))
        .map(k => [k, source[k]]));
    const { metrics, storage, activityPolicy } = details;
    // Never accept a foreground value from caller-provided heartbeat details.
    const {state,policy} = privacy.status();
    const session = activityPolicy?.hash === policy?.hash && privacy.session(device);
    const sample = session && !storage?.paused && getCurrentActivity(2*config.timings.activityPollIntervalMs);
    const projected = sample && privacy.project({app:sample.appName},device);
    const app = config.bulkEnabled && policy?.live === true && projected ? projected.app : undefined;
    const payload = {
        status: "online", agentVersion: config.agentVersion,
        timestamp: new Date().toISOString(),
        id: device.service_server_id,
        metrics: metrics ? {
            ...numeric(metrics, ["cpuPercent","memoryPercent","uptime"]),
            disk: numeric(metrics.disk, ["usage"]),
            network: numeric(metrics.network, ["rxBytesPerSec","txBytesPerSec"]),
        } : null,
        storage: storage && {
            ...numeric(storage, ["pending","held","queueRows","queueBytes","freeBytes","pausedSince","byteLimit",
                "oldestPendingAgeMs","databaseBytes","walBytes","backupBytes","logBytes"]),
            paused: storage.paused === true, bulkEnabled: config.bulkEnabled,
            metricsUnavailable: storage.metricsUnavailable === true,
            unverifiedReceipt: events.unverifiedReceipt,
            lastAcceptedUploadAt: events.lastAcceptedUploadAt ? new Date(events.lastAcceptedUploadAt).toISOString() : undefined,
            reason: ["recovery","write-error","unavailable","disk","rows","bytes"].includes(storage.reason)
                ? storage.reason : null,
        },
        deploymentStatus: details.deploymentStatus,
        observation: {state,observing:!!projected,app},
        activityPolicy: activityPolicy ? { revision: activityPolicy.revision, hash: activityPolicy.hash } : undefined,
    };
    const headers = await buildAuthHeaders("POST", config.server.heartbeatUrl, payload);
    const response = await postWithRetry(config.server.heartbeatUrl, payload, {
        timeout: 5_000, headers, singleAttempt:true,
        signal:app && session ? (signal ? AbortSignal.any([signal,session.signal]) : session.signal) : signal,
        beforeAttempt() {
            if (app && (privacy.session(device)?.signal !== session.signal ||
                getCurrentActivity(2*config.timings.activityPollIntervalMs)?.appName !== app))
                throw Error("Activity changed before heartbeat");
        },
    });
    receivePolicy(response.data,device);
    return response.data;
};
