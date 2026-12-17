import { getWindowActivity } from "../collectors/activity.collector.js";
import { addActivity, closeActivity, getUnsyncedActivities, markActivitiesSynced } from "../queue/event.queue.js";
import { sendDeviceHeartbeat } from "../services/device.registration.js";
import { syncActivitiesToServer } from "../services/activity.sync.js";

export const bootstrap = (config) => {
    let stopped = false;
    let authorized = true;
    let current = null;
    let captureBusy = false;
    let heartbeatBusy = false;
    let syncBusy = false;
    const timers = [];

    const closeCurrent = async () => {
        const record = current;
        current = null;
        if (record) {
            const duration = Math.max(0, Math.floor((Date.now() - record.started) / 1000));
            await closeActivity(record.id, Math.min(duration, 86400));
        }
    };
    const pause = async () => {
        authorized = false;
        await closeCurrent();
    };
    const stop = async () => {
        if (stopped) return;
        stopped = true;
        timers.forEach(clearInterval);
        await pause();
        console.log("EMS activity collection stopped.");
    };
    const handleFailure = async (error) => {
        if ([401, 403].includes(error?.status)) {
            await stop();
            console.error("Device authorization revoked. Re-enrollment is required.");
        } else {
            await pause();
            console.error("EMS server unavailable; activity collection paused.");
        }
    };

    timers.push(setInterval(async () => {
        if (stopped || !authorized || captureBusy) return;
        captureBusy = true;
        try {
            const activity = await getWindowActivity();
            if (stopped || !authorized) return;
            const app = activity?.app;
            if (!app) { await closeCurrent(); return; }
            if (app === current?.app) return;
            await closeCurrent();
            if (stopped || !authorized) return;
            const record = await addActivity(config.deviceId, app, null);
            current = { id: record.lastInsertRowid, app, started: Date.now() };
            if (stopped || !authorized) await closeCurrent();
        } catch { console.error("Unable to record activity."); }
        finally { captureBusy = false; }
    }, 2000));

    timers.push(setInterval(async () => {
        if (stopped || heartbeatBusy) return;
        heartbeatBusy = true;
        try {
            await sendDeviceHeartbeat(config);
            if (!stopped) authorized = true;
        } catch (error) {
            await handleFailure(error);
        } finally { heartbeatBusy = false; }
    }, 10000));

    timers.push(setInterval(async () => {
        if (stopped || !authorized || syncBusy) return;
        syncBusy = true;
        try {
            const records = getUnsyncedActivities(config.deviceId, 25);
            if (!records.length) return;
            await syncActivitiesToServer(config, records);
            markActivitiesSynced(records.map(record => record.id));
        } catch (error) {
            await handleFailure(error);
        } finally { syncBusy = false; }
    }, 30000));

    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
    console.log("EMS activity collection is active. Press Ctrl+C to stop.");
    return stop;
};
