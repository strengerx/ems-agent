import { recordReceipt } from "../ops/events.js";
import { privacy } from "../privacy/runtime.js";
import { capacity } from "../database/sqlite.js";
import { isStorageFailure } from "../database/capacity.js";
import config from "../config/index.js";
import logger from "../utils/logger.js";
import { startWorker } from "../utils/worker.js";
import { RegistrationStatus } from "../constants/status.constants.js";
import { getFirstDevice, blockEnrollment } from "../repositories/device.repository.js";
import {
    getUnsyncedActivities, holdActivity,
    markActivitiesSynced,
} from "../repositories/activity.repository.js";
import { syncActivitiesToServer } from "../services/activity-sync.service.js";

export function startActivitySyncWorker() {
    if (!config.bulkEnabled) logger.warn({ msg: "Bulk activity delivery disabled" });
    return startWorker({
        name: "Activity Sync",
        interval: config.timings.activitySyncIntervalMs,
        jitter: 2000,
        startupJitter: config.timings.networkStartupJitterMs,
        maxBackoff: config.timings.activitySyncMaxBackoffMs,

        task: async signal => {
            if (!config.bulkEnabled) return { stop: true, state: "disabled" };
            const device = getFirstDevice();
            if (device?.registered === RegistrationStatus.REVOKED) return { stop: true, state: "revoked" };
            if (device?.registered === RegistrationStatus.REPAIR_REQUIRED) return { stop: true, state: "repair" };

            if (device?.registered !== RegistrationStatus.REGISTERED) {
                logger.debug({
                    msg: "Skipping activity sync: device not registered",
                });
                return;
            }

            const permit = privacy.session(device);
            if (!permit) return;
            const rows = getUnsyncedActivities(permit.scope, config.timings.activitySyncBatchSize);
            const activities = [];
            for (const row of rows) {
                if (privacy.permits(row, device, permit)) activities.push(row);
                else holdActivity(row.id);
            }

            if (!activities.length) {
                logger.debug({ msg: "No unsynced activities" });
                return;
            }

            try {
                const reply = await syncActivitiesToServer(device, activities, signal);
                signal.throwIfAborted();

                if (permit.signal.aborted) return;
                recordReceipt(reply, activities);
                markActivitiesSynced(activities.map((activity) => activity.id));

                logger.info({
                    msg: "Activity batch returned",
                    count: activities.length,
                });
            } catch (err) {
                signal.throwIfAborted();
                if (isStorageFailure(err)) capacity.failed(err);
                if (err.status === 401 || err.status === 403) {
                    privacy.disconnect();
                    blockEnrollment(device, err.revoked);
                    logger.error({ msg: "Activity sync authorization denied; issuer review required", status: err.status });
                    return { stop: true, failed: true, state: err.revoked ? "revoked" : "repair" };
                }
                logger.warn({
                    msg: "Activity sync failed, backing off before retrying",
                    status: err.status,
                });

                return { failed: true };
            }
        },
    });
}

export default { startActivitySyncWorker };
