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
    applyReceipt,
} from "../repositories/activity.repository.js";
import { syncActivitiesToServer } from "../services/activity-sync.service.js";

export function startActivitySyncWorker() {
    if (!config.bulkEnabled) logger.warn({ msg: "Bulk activity delivery disabled" });
    let cursor = 0;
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
            const rows = getUnsyncedActivities(permit.scope, Math.min(100, config.timings.activitySyncBatchSize), cursor);
            const activities = [];
            for (const row of rows) {
                if (privacy.permits(row, device, permit)) activities.push(row);
                else holdActivity(row.id);
            }

            if (!activities.length) {
                logger.debug({ msg: "No unsynced activities" });
                return;
            }

            // Advance even on omission so an unconfirmed prefix cannot starve later IDs.
            cursor = rows.at(-1).id;
            let delivered = 0;
            async function send(batch) {
                let outcomes;
                try {
                    outcomes = await syncActivitiesToServer(device, batch, signal);
                } catch (error) {
                    signal.throwIfAborted();
                    if (error.status !== 413 || privacy.session(getFirstDevice())?.signal !== permit.signal) throw error;
                    if (batch.length === 1) {
                        applyReceipt(batch, new Map([[batch[0].uuid,"oversize"]]));
                        return;
                    }
                    const mid = Math.ceil(batch.length / 2);
                    await send(batch.slice(0,mid));
                    await send(batch.slice(mid));
                    return;
                }
                signal.throwIfAborted();
                if (privacy.session(getFirstDevice())?.signal !== permit.signal) throw Error("Authorization changed");
                delivered += applyReceipt(batch, outcomes);
            }
            try {
                await send(activities);
                recordReceipt(delivered, activities.length);
                logger.info({ msg:"Activity rows confirmed", count:delivered });
                if (delivered !== activities.length) return { failed:true };
            } catch (err) {
                recordReceipt(0, activities.length);
                signal.throwIfAborted();
                if (isStorageFailure(err)) capacity.failed(err);
                if (err.grantDenied) {
                    // A policy/assignment change is not a device credential failure.
                    if (privacy.session(getFirstDevice())?.signal === permit.signal) privacy.fail(privacy.request());
                    return { failed: true, state: "awaiting-heartbeat" };
                }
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

                return { failed: true, retryAfterMs:err.retryAfterMs };
            }
        },
    });
}

export default { startActivitySyncWorker };
