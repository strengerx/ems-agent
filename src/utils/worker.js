import { AsyncLocalStorage } from "node:async_hooks";
import { setTimeout as sleep } from "node:timers/promises";
import logger from "./logger.js";

const activeTask = new AsyncLocalStorage();

// Tasks return { stop: true, state? } or { failed: true } for handled errors.
// The runner owns cancellation, delays and consecutive-failure accounting.
export function startWorker({ name, interval, task, jitter = 0, startupJitter = 0,
    maxBackoff = interval, onSuccess, onError }) {
    const controller = new AbortController();
    const { signal } = controller;
    const status = { state: "starting", isRunning: false, lastRun: null,
        lastDuration: 0, failureCount: 0, failures: 0, nextDelayMs: 0 };
    const wait = ms => sleep(ms, undefined, { signal }).catch(error => {
        if (!signal.aborted) throw error;
    });

    async function loop() {
        if (startupJitter) await wait(Math.random() * startupJitter);
        while (!signal.aborted) {
            status.state = "running";
            status.isRunning = true;
            status.lastRun = new Date();
            const started = performance.now();
            let result;
            try {
                result = await activeTask.run(controller, task, signal);
            } catch (error) {
                if (!signal.aborted) {
                    logger.error({ msg: name + " failed" });
                    result = { failed: true, error };
                }
            } finally {
                status.lastDuration = Math.round(performance.now() - started);
                status.isRunning = false;
            }
            if (signal.aborted) break;
            if (result?.failed) {
                status.failureCount++;
                status.failures++;
                onError?.(result.error);
            } else {
                status.failureCount = 0;
                onSuccess?.();
            }
            if (result?.stop) {
                status.state = result.state ?? "completed";
                return;
            }
            const period = typeof result === "number" ? result : result?.nextIntervalMs ?? interval;
            status.state = result?.failed ? "backoff" : "sleeping";
            status.nextDelayMs = result?.failed
                ? Math.min(maxBackoff, interval * 2 ** Math.min(31, status.failureCount) + Math.random() * jitter)
                : Math.max(0, period - status.lastDuration) + Math.random() * jitter;
            if (result?.retryAfterMs) {
                // Spread the post-throttle wave without retrying before the server permits it.
                status.nextDelayMs = Math.min(2147483647,
                    Math.max(status.nextDelayMs, result.retryAfterMs + Math.random() * jitter));
            }
            await wait(status.nextDelayMs);
        }
        status.state = "stopped";
    }

    // Defer invocation until the caller owns the handle, even without jitter.
    const done = Promise.resolve().then(loop).finally(() => { status.nextDelayMs = 0; });
    return {
        name, done,
        stop() {
            controller.abort();
            // A legacy task must never join its own promise. External callers always join.
            return activeTask.getStore() === controller ? Promise.resolve() : done;
        },
        getStatus: () => ({ ...status }),
    };
}

export default { startWorker };
