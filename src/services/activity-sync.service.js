import config from "../config/index.js";
import { postWithRetry } from "../utils/http-client.js";
import { buildAuthHeaders } from "./auth.service.js";
import { privacy } from "../privacy/runtime.js";
import { getFirstDevice } from "../repositories/device.repository.js";

export async function syncActivitiesToServer(device, rows, signal) {
    const active = privacy.session(device);
    if (!config.bulkEnabled || !active || !rows?.length ||
        !rows.every(row => privacy.permits(row, device, active))) throw Error("Activity delivery blocked");
    const payload = rows.map(row => ({
        uuid: row.uuid, deviceId: row.device_id, appName: row.app_name,
        startedAt: row.started_at, endedAt: row.ended_at, duration: row.duration,
    }));
    const headers = await buildAuthHeaders("POST", config.server.activitySyncUrl, payload);
    const response = await postWithRetry(config.server.activitySyncUrl, payload, {
        timeout: 15000, headers,
        signal: signal ? AbortSignal.any([signal, active.signal]) : active.signal,
        beforeAttempt() {
            if (!config.bulkEnabled || privacy.session(getFirstDevice())?.signal !== active.signal)
                throw Error("Activity authorization expired");
        },
    });
    return response.data;
}

export default { syncActivitiesToServer };
