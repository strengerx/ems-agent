import config from "../config/index.js";
import { startWorker } from "../utils/worker.js";
import { getWindowActivity } from "../collectors/activity.collector.js";
import { getFirstDevice } from "../repositories/device.repository.js";
import { addActivity, closeActivity, finishObserved } from "../repositories/activity.repository.js";
import { setCurrentActivity } from "../state/activity.state.js";
import { attachSession, createSessionMonitor, sampleClock } from "../state/session.js";
import { RegistrationStatus } from "../constants/status.constants.js";

const enrolled = () => getFirstDevice()?.registered === RegistrationStatus.REGISTERED;

export function startActivityCollector(readActivity = getWindowActivity, sources) {
    let observed, lastActivity, lastActivityId, interrupted = false;
    const interval = config.timings.activityPollIntervalMs;
    const clock = sampleClock(interval);
    function invalidate() {
        setCurrentActivity(null);
        interrupted = true;
    }
    function finish() {
        invalidate();
        if (lastActivityId) finishObserved(lastActivityId, observed);
        lastActivityId = lastActivity = null;
        interrupted = false;
    }
    const monitor = createSessionMonitor(invalidate, sources);
    attachSession(monitor);
    const worker = startWorker({
        name: "Activity Collector", interval,
        task: async signal => {
            if (clock.tick()) invalidate();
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

            const changed = !lastActivity || ["title","app","path","pid"].some(key =>
                activity[key] !== lastActivity[key]);
            if (changed) {
                if (lastActivityId) closeActivity(lastActivityId);
                const result = addActivity(getFirstDevice().device_id, activity.app ?? null, activity.title ?? null);
                lastActivityId = result.lastInsertRowid;
                lastActivity = activity;
            }
            observed = new Date().toISOString();
            setCurrentActivity(activity);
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
