import { getWindowActivity } from "../collectors/activity.collector.js";
import logger from "../utils/logger.js";
import { addActivity, closeActivity, getUnsyncedActivities, markActivitiesSynced } from "../queue/event.queue.js";
import { getFirstDevice } from "../queue/device.queue.js";
import { sendDeviceHeartbeat } from "../services/device.registration.js";
import { syncActivitiesToServer } from "../services/activity.sync.js";
import si from "systeminformation";
import { formatBytes } from "../utils/helpers.js";

let lastActivity = null;
let lastActivityRecord = null;

const ACTIVITY_SYNC_INTERVAL_MS = 30000;
const ACTIVITY_SYNC_BATCH_SIZE = 100;

const buildHeartbeatDetails = async () => {
    const details = {
        operatingSystem: "",
        osInfo: "",
        ramInfo: "",
        cpuInfo: "",
        diskInfo: "",
        networkInfo: "",
    };

    try {
        const [osInfo, mem, cpu, disks, network] = await Promise.all([
            si.osInfo(),
            si.mem(),
            si.cpu(),
            si.fsSize(),
            si.networkInterfaces(),
        ]);

        details.operatingSystem = `${osInfo.platform} ${osInfo.distro} ${osInfo.release}`;
        details.osInfo = `${osInfo.platform} ${osInfo.distro} ${osInfo.release}`;
        details.ramInfo = mem ? `${formatBytes(mem.total)} total, ${formatBytes(mem.free)} free` : "";
        details.cpuInfo = cpu ? `${cpu.manufacturer} ${cpu.brand} ${cpu.speed}GHz` : "";
        details.diskInfo = Array.isArray(disks) ? disks.map(d => `${d.fs}:${formatBytes(d.size)}`).join("; ") : "";
        details.networkInfo = Array.isArray(network) ? network.map(n => `${n.iface}:${n.ip4 || n.ip6 || ""}`).join("; ") : "";
    } catch (error) {
        logger.debug({ msg: "Error building heartbeat details", err: error instanceof Error ? error.message : String(error) });
    }

    return details;
};

export const bootstrap = () => {

    logger.info("Bootstrapping Agent");

    // Window activity collector Local
    setInterval(async () => {

        const activity = await getWindowActivity();
        const device = getFirstDevice();
        if (!activity || !device) { return; }
        const changed = !lastActivity
            || activity.title !== lastActivity.title
            || activity.app !== lastActivity.app;

        if (changed) {
            logger.info({ msg: "Window activity changed", activity });
            try {
                if (lastActivityRecord) {
                    const duration = Math.max(0, Math.floor((Date.now() - new Date(lastActivityRecord.started_at).getTime()) / 1000));
                    await closeActivity(lastActivityRecord.id, duration);
                }

                const insertResult = await addActivity(device.device_id, activity.app || null, activity.title || null);
                lastActivityRecord = {
                    id: insertResult.lastInsertRowid,
                    started_at: new Date().toISOString()
                };
            } catch (err) {
                logger.error({ msg: "Failed to save window activity", err: err instanceof Error ? err.message : String(err) });
            }
            lastActivity = activity;
        }

    }, 2000);

    // Device heartbeat sender
    setInterval(async () => {
        try {
            const device = getFirstDevice();
            if (!device || !device.registered) {
                logger.debug({ msg: "Skipping heartbeat: device not registered" });
                return;
            }

            const details = await buildHeartbeatDetails();
            await sendDeviceHeartbeat(device, details);
            logger.debug({ msg: "Device heartbeat sent" });
        } catch (err) {
            logger.error({ msg: "Failed to send device heartbeat", err: err instanceof Error ? err.message : String(err) });
        }
    }, 10000);

    // Activity sync sender
    setInterval(async () => {
        try {
            const device = getFirstDevice();
            if (!device || !device.registered) {
                logger.debug({ msg: "Skipping activity sync: device not registered" });
                return;
            }

            const activities = getUnsyncedActivities(ACTIVITY_SYNC_BATCH_SIZE);
            if (!activities?.length) {
                logger.debug({ msg: "No unsynced activities to sync" });
                return;
            }

            const response = await syncActivitiesToServer(device, activities);
            logger.info({ msg: "Activity bulk sync response", count: activities.length, response });

            const activityIds = activities.map((activity) => activity.id);
            markActivitiesSynced(activityIds);
        } catch (err) {
            logger.error({ msg: "Failed to sync activities", err: err instanceof Error ? err.message : String(err) });
        }
    }, ACTIVITY_SYNC_INTERVAL_MS);

};