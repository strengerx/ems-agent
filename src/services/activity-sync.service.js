import config from "../config/index.js";
import { postWithRetry } from "../utils/http-client.js";
import { buildAuthHeaders } from "./auth.service.js";

export const syncActivitiesToServer = async (device, activities, signal) => {
    if (!device || !activities?.length) {
        return null;
    }

    const payload = activities.map((activity) => ({
        // Stable client-generated identifier, set once at creation and
        // never changed (see repositories/activity.repository.js). Lets the
        // server dedupe by uuid so a retried batch — e.g. because the
        // client never saw the response to a request the server actually
        // committed — never creates a duplicate activity.
        uuid: activity.uuid || undefined,
        deviceId: activity.device_id,
        appName: activity.app_name || undefined,
        windowTitle: activity.window_title || undefined,
        startedAt: activity.started_at,
        endedAt: activity.ended_at || undefined,
        duration:
            typeof activity.duration === "number"
                ? activity.duration
                : undefined,
    }));

    const headers = await buildAuthHeaders("POST", config.server.activitySyncUrl, payload);
    const response = await postWithRetry(
        config.server.activitySyncUrl,
        payload,
        { timeout: 15_000, headers, signal }
    );

    return response.data;
};

export default { syncActivitiesToServer };
