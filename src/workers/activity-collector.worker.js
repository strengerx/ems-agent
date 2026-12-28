import config from "../config/index.js";
import { startWorker } from "../utils/worker.js";
import { getWindowActivity } from "../collectors/activity.collector.js";
import { getFirstDevice } from "../repositories/device.repository.js";
import { createActivityTimeline } from "../repositories/activity.repository.js";
import { setCurrentActivity } from "../state/activity.state.js";
import { attachSession, createSessionMonitor, sampleClock } from "../state/session.js";
import { RegistrationStatus } from "../constants/status.constants.js";

const enrolled = () => getFirstDevice()?.registered === RegistrationStatus.REGISTERED;

export function startActivityCollector(readActivity = getWindowActivity, sources) {
    let interrupted = false;
    const interval = config.timings.activityPollIntervalMs;
    const clock = sampleClock(interval);
    const timeline = createActivityTimeline({
        segmentMs: config.timings.activitySegmentIntervalMs, maxGapMs: 2 * interval,
    });
    function invalidate() {
        setCurrentActivity(null);
        interrupted = true;
    }
    function finish() {
        invalidate();
        timeline.interrupt();
        interrupted = false;
    }
    const monitor = createSessionMonitor(invalidate, sources);
    attachSession(monitor);
    const worker = startWorker({
        name: "Activity Collector", interval,
        task: async signal => {
            clock.tick();
            if (!enrolled()) return finish();
            const before = monitor.read();
            if (interrupted) finish();
            if (before.state !== "active") return;
            const started = Date.now();
            const activity = await readActivity();
            signal.throwIfAborted();
            const after = monitor.read();
            const elapsed = Date.now() - started;
            if (elapsed < 0 || elapsed > 2 * interval || !activity || !enrolled() || after.state !== "active" ||
                before.generation !== after.generation) return finish();

            try {
                const sample = timeline.observe(getFirstDevice().device_id, activity);
                setCurrentActivity(activity, sample);
            } catch (error) {
                invalidate();
                throw error;
            }
        },
    });

    return {
        ...worker,
        getStatus: () => ({ ...worker.getStatus(), ...clock.status() }),
        async stop() {
            await worker.stop();
            attachSession(null);
            try { finish(); } finally { monitor.close(); }
        },
    };
}
