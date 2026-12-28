import config from "../config/index.js";
import logger from "./logger.js";

/**
 * Tracks whether the agent currently appears to have connectivity to the
 * EMS server.
 *
 * This intentionally does NOT flip to "offline" after a single failed
 * request — a lone timeout or 502 is normal noise on any network. Instead
 * it counts consecutive network-level failures (no HTTP response at all,
 * i.e. DNS/connect/timeout errors) and only declares the device offline
 * once `config.network.offlineThreshold` of those happen in a row. Any
 * successful request immediately clears the state.
 *
 * Collectors and the SQLite write queue are completely unaffected by this;
 * collection is gated separately by local storage capacity. This module only feeds
 * network callers (http-client) so they can avoid piling up wasted retries
 * while the device is known to be offline — actual retry cadence is still
 * governed by each worker's own backoff (heartbeat/sync/registration).
 */
let consecutiveFailures = 0;
let offline = false;
let lastChangeAt = Date.now();

export function recordSuccess() {
    if (offline) {
        logger.info({
            msg: "Network connectivity restored",
            offlineDurationMs: Date.now() - lastChangeAt,
        });
        lastChangeAt = Date.now();
    }
    consecutiveFailures = 0;
    offline = false;
}

export function recordFailure(isNetworkError) {
    if (!isNetworkError) return; // HTTP error responses aren't a connectivity signal

    consecutiveFailures += 1;

    if (!offline && consecutiveFailures >= config.network.offlineThreshold) {
        offline = true;
        lastChangeAt = Date.now();
        logger.warn({
            msg: "Device appears offline (consecutive network failures)",
            consecutiveFailures,
        });
    }
}

export function isOffline() {
    return offline;
}

export function getConsecutiveFailures() {
    return consecutiveFailures;
}

export default { recordSuccess, recordFailure, isOffline, getConsecutiveFailures };
