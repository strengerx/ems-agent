import { performance } from "node:perf_hooks"; // NEW
import logger from "./logger.js";

/**
 * Runs `task` on a fixed interval until `.stop()` is called.
 */
export function startWorker({ name, interval, task, jitter = 0, onSuccess, onError, }) {
    logger.info({ msg: `${name} started` });

    let stopped = false;
    let currentRun = Promise.resolve();
    let interruptSleep = () => { };

    // NEW: Worker status
    const status = {
        isRunning: false, lastRun: null, lastDuration: 0, failureCount: 0,
    };

    const interruptibleSleep = (ms) =>
        new Promise((resolve) => {
            const timer = setTimeout(resolve, ms);

            interruptSleep = () => { clearTimeout(timer); resolve(); };
        });

    const loop = async () => {
        while (!stopped) {
            status.isRunning = true;
            status.lastRun = new Date();

            const started = performance.now();
            let taskResult;

            currentRun = Promise.resolve()
                .then(task)
                .then((result) => {
                    taskResult = result;
                    status.failureCount = 0;
                    onSuccess?.();
                })
                .catch((err) => {
                    status.failureCount++;

                    logger.error({
                        msg: `${name} failed`,
                        err: err instanceof Error ? err.message : String(err),
                    });

                    onError?.(err);
                });

            await currentRun;

            status.lastDuration = Math.round(performance.now() - started);
            status.isRunning = false;
            if (stopped || taskResult?.stop === true) break;

            let nextInterval = interval;
            if (taskResult && typeof taskResult === "object" && typeof taskResult.nextIntervalMs === "number") {
                nextInterval = taskResult.nextIntervalMs;
            } else if (typeof taskResult === "number") {
                nextInterval = taskResult;
            }

            const delay = Math.max(0, nextInterval - status.lastDuration) + (jitter > 0 ? Math.random() * jitter : 0);
            await interruptibleSleep(delay);
        }

        logger.info({ msg: `${name} stopped` });
    };

    const runningLoop = loop();

    return {
        name,
        stop: async () => {
            stopped = true;
            interruptSleep();

            await currentRun;
            await runningLoop;
        },

        // NEW
        getStatus() { return { ...status }; },
    };
}

export default { startWorker };
