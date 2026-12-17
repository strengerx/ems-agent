import { createAgentApi } from "./api.js";

export const buildActivityPayload = (config, activities) => activities.map(activity => {
        if (activity.device_id !== config.deviceId) throw new Error("Queued activity belongs to another device");
        return {
            deviceId: config.deviceId,
            appName: activity.app_name,
            startedAt: activity.started_at,
            endedAt: activity.ended_at,
            duration: activity.duration,
        };
    });

export const syncActivitiesToServer = async (config, activities) => {
    if (!activities?.length) return null;
    return createAgentApi(config)("/api/activities/bulk", buildActivityPayload(config, activities));
};
