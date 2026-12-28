import { events } from "../ops/events.js";
import { privacy } from "../privacy/runtime.js";
import { capacity } from "../database/sqlite.js";
import config from "../config/index.js";
import { startWorker } from "../utils/worker.js";
import { getWindowActivity } from "../collectors/activity.collector.js";
import { getFirstDevice } from "../repositories/device.repository.js";
import { createActivityTimeline } from "../repositories/activity.repository.js";
import { setCurrentActivity } from "../state/activity.state.js";
import { attachSession, createSessionMonitor, sampleClock } from "../state/session.js";
import { RegistrationStatus } from "../constants/status.constants.js";

const enrolled = () => getFirstDevice()?.registered === RegistrationStatus.REGISTERED;

export function startActivityCollector(readActivity = getWindowActivity, sources, storage = capacity) {
    let interrupted = false;
    const interval = config.timings.activityPollIntervalMs;
    const clock = sampleClock(interval);
    const timeline = createActivityTimeline({
        admit: storage.admit,
        segmentMs: config.timings.activitySegmentIntervalMs, maxGapMs: 2 * interval,
    });
    function invalidate() {
        setCurrentActivity(null);
        interrupted = true;
    }
    function finish(pressure) {
        invalidate();
        timeline.interrupt(pressure?.paused ? "pressure" : "unobserved", pressure?.pausedSince);
        interrupted = false;
    }
    const unsubscribe = privacy.onStop(invalidate);
    const monitor = createSessionMonitor(invalidate, { ...sources, onDisconnect: privacy.disconnect });
    attachSession(monitor);
    const worker = startWorker({
        name: "Activity Collector", interval,
        task: async signal => {
            try {
                await collect(signal);
            } catch (error) {
                invalidate();
                const pressure = storage.failed(error);
                try { finish(pressure); }
                catch (closeError) { storage.failed(closeError); }
                return { failed: true };
            }
        },
    });

    async function collect(signal) {
        clock.tick();
        const status = storage.check();
        if (status.paused) return finish(status);
        const permit = privacy.session(getFirstDevice());
        if (!permit) return finish();
        const before = monitor.read();
        if (interrupted) finish();
        if (permit.signal.aborted || before.state !== "active") return;
        const started = Date.now();
        const raw = await readActivity();
        signal.throwIfAborted();
        const after = monitor.read();
        const activity = privacy.project(raw, getFirstDevice());
        if (permit.signal.aborted || activity?.scope !== permit.scope) return finish();
        const elapsed = Date.now() - started;
        if (elapsed < 0 || elapsed > 2 * interval || !activity || !enrolled() || after.state !== "active" ||
            before.generation !== after.generation) return finish();

        const sample = timeline.observe(getFirstDevice().device_id, activity);
        if (sample) events.lastObservationAt = sample.observedAt;
        const updated = storage.check();
        if (updated.paused) return finish(updated);
        setCurrentActivity(activity, sample);
    }

    return {
        ...worker,
        interactive: () => monitor.read(false).state === "interactive",
        getStatus: () => ({ ...worker.getStatus(), ...clock.status(), storage: storage.status() }),
        async stop() {
            await worker.stop();
            unsubscribe();
            attachSession(null);
            try { finish(); } finally { monitor.close(); }
        },
    };
}
