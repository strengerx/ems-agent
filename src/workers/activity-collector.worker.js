import config from "../config/index.js";
import logger from "../utils/logger.js";
import { startWorker } from "../utils/worker.js";
import { getWindowActivity } from "../collectors/activity.collector.js";
import { getFirstDevice } from "../repositories/device.repository.js";
import {
    addActivity,
    closeActivity,
    finishObserved,
} from "../repositories/activity.repository.js";
import { setCurrentActivity } from "../state/activity.state.js";
import { RegistrationStatus } from "../constants/status.constants.js";

export function startActivityCollector(readActivity = getWindowActivity) {
    let observed;
    let lastActivity = null;
    let lastActivityId = null;

    const worker = startWorker({
        name: "Activity Collector",
        interval: config.timings.activityPollIntervalMs,
        jitter: 5000,

        task: async signal => {
            if (getFirstDevice()?.registered !== RegistrationStatus.REGISTERED) {
                if (lastActivityId) closeActivity(lastActivityId);
                lastActivity = lastActivityId = null;
                setCurrentActivity(null);
                return;
            }
            const activity = await readActivity();
            signal.throwIfAborted();
            const device = getFirstDevice();

            if (!activity || device?.registered !== RegistrationStatus.REGISTERED) return;
            // Always keep live state fresh
            observed = new Date().toISOString();
            setCurrentActivity(activity);

            // A new activity is only recorded when a *meaningful* change
            // happens, i.e. the user actually switched to a different
            // window/process:
            //  - app name or window title differ (visible change), or
            //  - executable path differs (a different program is reporting
            //    the same displayed app name — rare, but a real distinction
            //    e.g. two binaries both surfacing as "Electron"), or
            //  - pid differs (the same app/title reopened as a new process,
            //    e.g. relaunched or crashed and restarted) — otherwise a
            //    relaunch under an identical title would get silently
            //    merged into the previous activity's duration.
            // We deliberately do NOT compare anything more volatile (e.g.
            // sub-second title mutations from a clock/progress counter in
            // the title bar) since that would fragment one real activity
            // into many unnecessary rows.
            const changed =
                !lastActivity ||
                activity.title !== lastActivity.title ||
                activity.app !== lastActivity.app ||
                activity.path !== lastActivity.path ||
                activity.pid !== lastActivity.pid;

            if (!changed) return;

            logger.debug({ msg: "Window activity changed" });

            if (lastActivityId) {
                closeActivity(lastActivityId);
            }
            const result = addActivity(
                device.device_id,
                activity.app ?? null,
                activity.title ?? null
            );
            lastActivityId = result.lastInsertRowid;
            lastActivity = activity;
        },
    });

    return {
        ...worker,
        // On shutdown, close out whatever activity is currently open so it
        // gets picked up by the next sync instead of sitting open forever.
        stop: async () => {
            await worker.stop();
            if (lastActivityId) {
                finishObserved(lastActivityId, observed);
                lastActivityId = null;
                setCurrentActivity(null);
            }
        },
    };
}

export default { startActivityCollector };
