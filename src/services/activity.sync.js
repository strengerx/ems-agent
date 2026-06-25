import axios from "axios";
import { SyncStatus } from "../constants/status.constants.js";

const ACTIVITY_SYNC_URL = process.env.DEVICE_ACTIVITY_SYNC_URL || "http://localhost:3000/api/activities/bulk";

export const syncActivitiesToServer = async (device, activities) => {
    if (!device || !activities?.length) {
        return null;
    }

    const payload = activities.map((activity) => ({
        deviceId: activity.device_id,
        appName: activity.app_name || undefined,
        windowTitle: activity.window_title || undefined,
        startedAt: activity.started_at,
        endedAt: activity.ended_at || undefined,
        duration: typeof activity.duration === "number" ? activity.duration : undefined,
        syncStatus: SyncStatus.UNSYNCED,
    }));

    const response = await axios.post(ACTIVITY_SYNC_URL, payload, {
        timeout: 15000,
        headers: { "Content-Type": "application/json" },
    });

    return response.data;
};
