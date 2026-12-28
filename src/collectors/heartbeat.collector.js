import { getCurrentActivity } from "../state/activity.state.js";
import { getIdleState } from "./idle.collector.js";
import { getLiveSystemMetrics } from "./system-metrics.collector.js";
import { safeRun } from "../utils/helpers.js";
import logger from "../utils/logger.js";

export const getFormattedHeartbeatDetails = async () => {
    const activity = getCurrentActivity();

    // Remove any transient duration fields if present on activity
    const activitySanitized = activity
        ? (({ duration, durationMs, ...rest }) => rest)(activity)
        : null;

    // Each collector is independently fault tolerant (requirement #8):
    // metrics and idle detection are collected separately so a failure in
    // one never prevents the heartbeat from going out with whatever data
    // is available. getIdleState() already never throws, but it's wrapped
    // the same way here as a defensive backstop against future changes.
    const [metricsResult, idleResult] = await Promise.all([
        safeRun(() => getLiveSystemMetrics()),
        safeRun(() => getIdleState()),
    ]);

    if (!metricsResult.ok) {
        logger.error({ msg: "getLiveSystemMetrics failed", err: metricsResult.error });
    }
    if (!idleResult.ok) {
        logger.error({ msg: "getIdleState failed", err: idleResult.error });
    }

    return {
        timestamp: new Date().toISOString(),
        activity: activitySanitized,
        metrics: metricsResult.ok ? metricsResult.data : null,
        idle: idleResult.ok ? idleResult.data : null,
    };
};
