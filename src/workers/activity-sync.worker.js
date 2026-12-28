import config from "../config/index.js";
import logger from "../utils/logger.js";
import { startWorker } from "../utils/worker.js";
import { RegistrationStatus } from "../constants/status.constants.js";
import { getFirstDevice, blockEnrollment } from "../repositories/device.repository.js";
import {
    getUnsyncedActivities,
    markActivitiesSynced,
} from "../repositories/activity.repository.js";
import { syncActivitiesToServer } from "../services/activity-sync.service.js";

export function startActivitySyncWorker() {
    return startWorker({
        name: "Activity Sync",
        interval: config.timings.activitySyncIntervalMs,
        jitter: 5000,

        task: async () => {
            const device = getFirstDevice();

            if (device?.registered !== RegistrationStatus.REGISTERED) {
                logger.debug({
                    msg: "Skipping activity sync: device not registered",
                });
                return;
            }

            const activities = getUnsyncedActivities(
                config.timings.activitySyncBatchSize
            );

            if (!activities.length) {
                logger.debug({ msg: "No unsynced activities" });
                return;
            }

            try {
                await syncActivitiesToServer(device, activities);

                markActivitiesSynced(activities.map((activity) => activity.id));

                logger.info({
                    msg: "Activities synced",
                    count: activities.length,
                });
            } catch (err) {
                if (err.status === 401 || err.status === 403) {
                    blockEnrollment(device, err.revoked);
                    logger.error({ msg: "Activity sync authorization denied; issuer review required", status: err.status });
                    return { stop: true };
                }
                logger.warn({
                    msg: "Activity sync failed, backing off before retrying",
                    status: err.status,
                });

                return {
                    nextIntervalMs: Math.min(
                        config.timings.activitySyncIntervalMs * 2,
                        config.timings.activitySyncMaxBackoffMs
                    ),
                };
            }
        },
    });
}

export default { startActivitySyncWorker };
