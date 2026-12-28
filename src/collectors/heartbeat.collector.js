import config from "../config/index.js";
import { getCurrentActivity } from "../state/activity.state.js";
import { heartbeatSession } from "../state/session.js";
import { getLiveSystemMetrics } from "./system-metrics.collector.js";
import { safeRun } from "../utils/helpers.js";
import logger from "../utils/logger.js";

export async function getFormattedHeartbeatDetails(metrics = getLiveSystemMetrics) {
    const result = await safeRun(metrics);
    if (!result.ok) logger.error({ msg: "getLiveSystemMetrics failed" });

    // Check *after* slow probes so a lock during metrics collection cannot
    // publish the old foreground. Process IDs and executable paths stay local.
    const idle = heartbeatSession();
    const live = idle.state === "active" ? getCurrentActivity(2 * config.timings.activityPollIntervalMs) : null;
    return {
        timestamp: new Date().toISOString(),
        activity: live ? { appName: live.appName, windowTitle: live.windowTitle, startedAt: live.startedAt } : null,
        metrics: result.ok ? result.data : null,
        idle,
    };
}
