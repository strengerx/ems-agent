import http from "http";
import https from "https";
import axios from "axios";
import config, { validateDestination } from "../config/index.js";
import logger from "./logger.js";
import { setTimeout as sleep } from "node:timers/promises";
import { recordSuccess, recordFailure, isOffline } from "./network-status.js";

const isNetworkError = (err) => !err.response;

const isRetryable = (err) => {
    // Network errors (no response) and 5xx/429 are worth retrying.
    // 4xx (other than 429) means the request itself is bad — retrying won't help.
    if (isNetworkError(err)) return true;
    const status = err.response.status;
    return status === 429 || status >= 500;
};

/**
 * Shared, long-lived keep-alive agents.
 *
 * Created once at module load and reused for every request the agent makes
 * (heartbeat, sync, registration all import this same client). Without
 * keepAlive, axios/Node opens a brand new TCP connection — and, for HTTPS,
 * redoes the full TLS handshake — for every single POST. On a device that
 * heartbeats every ~10s for months, that's a meaningful and pointless
 * amount of CPU/network overhead. Reusing sockets avoids that.
 */
const httpAgent = new http.Agent({
    keepAlive: config.http.keepAlive,
    keepAliveMsecs: config.http.keepAliveMsecs,
    maxSockets: config.http.maxSockets,
    maxFreeSockets: config.http.maxFreeSockets,
    timeout: config.http.freeSocketTimeoutMs,
});

const httpsAgent = new https.Agent({
    rejectUnauthorized: true,
    keepAlive: config.http.keepAlive,
    keepAliveMsecs: config.http.keepAliveMsecs,
    maxSockets: config.http.maxSockets,
    maxFreeSockets: config.http.maxFreeSockets,
    timeout: config.http.freeSocketTimeoutMs,
});

/**
 * Backoff delay with full jitter: a random value in [baseDelay, baseDelay*2)
 * for the current attempt, capped at maxDelayMs.
 *
 * Plain exponential backoff (delay = base * 2^n) is deterministic, so if
 * many devices hit a failure at the same time (e.g. the EMS server restarts
 * and every connected agent's request fails simultaneously) they all retry
 * on the same schedule and hammer the server together on every attempt.
 * Randomizing within the window spreads retries out so a fleet of agents
 * doesn't turn a brief outage into a self-inflicted retry storm.
 */
const backoffDelay = (attempt, baseDelayMs, maxDelayMs) => {
    const window = baseDelayMs * 2 ** (attempt - 1);
    const min = Math.min(window, maxDelayMs);
    const max = Math.min(window * 2, maxDelayMs);
    return min + Math.random() * Math.max(0, max - min);
};

/**
 * POST with exponential backoff retry. Used for every call the agent makes
 * to the EMS server so a flaky connection doesn't silently drop data or
 * spam logs with one-off failures.
 */
export async function postWithRetry(url, payload, options = {}) {
    const destination = validateDestination(url);
    const { baseDelayMs, maxDelayMs } = config.retry;

    // While the agent already believes it's offline (several consecutive
    // network failures across recent calls), don't burn through the full
    // in-call retry budget — one quick attempt is enough to detect recovery.
    // The calling worker's own backoff (which grows on repeated failures)
    // still governs how often that probe happens, so this doesn't change
    // request *frequency*, just avoids multiplying it while offline.
    const maxAttempts = options.singleAttempt || isOffline() ? 1 : config.retry.maxAttempts;

    let attempt = 0;
    let lastError;

    while (attempt < maxAttempts) {
        options.beforeAttempt?.();
        options.signal?.throwIfAborted();
        attempt += 1;
        try {
            const requestOptions = {
                signal: options.signal,
                maxContentLength: options.maxContentLength ?? -1,
                timeout: options.timeout ?? 10_000,
                httpAgent,
                httpsAgent,
                maxRedirects: 0,
                // A loopback lab request must never pass through an environment proxy.
                ...(destination.protocol === "http:" ? { proxy: false } : {}),
                headers: {
                    "Content-Type": "application/json",
                    ...(options.headers ?? {}),
                },
            };

            const response = await axios.post(url, payload, requestOptions);

            options.signal?.throwIfAborted();
            recordSuccess();
            return response;
        } catch (err) {
            options.signal?.throwIfAborted();
            lastError = err;
            recordFailure(isNetworkError(err));

            if (!isRetryable(err) || attempt >= maxAttempts) {
                break;
            }

            const delay = backoffDelay(attempt, baseDelayMs, maxDelayMs);

            logger.warn({
                msg: "Request failed, retrying",
                attempt,
                maxAttempts,
                delayMs: Math.round(delay),
                status: err.response?.status,
            });

            await sleep(delay, undefined, { signal: options.signal });
        }
    }

    // Axios errors carry headers, request bodies and remote response text.
    const status = lastError?.response?.status;
    const code = lastError?.response?.data?.code;
    const error = new Error("EMS request failed");
    error.status = status;
    const retry = lastError?.response?.headers?.["retry-after"];
    if (retry && (status === 429 || status === 503)) {
        const ms = /^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - Date.now();
        if (ms > 0) error.retryAfterMs = Math.min(ms, 2147483647);
    }
    error.grantDenied = status === 403 && code === "ERR_ACTIVITY_GRANT";
    error.transient = isRetryable(lastError);
    error.revoked = [401, 403].includes(status) &&
        ["ERR_AUTH_REVOKED", "ERR_DEVICE_REVOKED", "DEVICE_REVOKED"].includes(code);
    throw error;
}

export function closeHttpAgents() {
    httpAgent.destroy();
    httpsAgent.destroy();
}

export default { postWithRetry };
