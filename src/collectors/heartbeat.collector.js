import { getLiveSystemMetrics } from "./system-metrics.collector.js";
import { safeRun } from "../utils/helpers.js";
import logger from "../utils/logger.js";

// Health and authorization must work before participation, while paused,
// and off-hours. Do not sample the foreground or last-input time here.
export async function getFormattedHeartbeatDetails(metrics = getLiveSystemMetrics) {
    const result = await safeRun(metrics);
    if (!result.ok) logger.error({ msg: "getLiveSystemMetrics failed" });
    return { timestamp: new Date().toISOString(), metrics: result.ok ? result.data : null };
}
