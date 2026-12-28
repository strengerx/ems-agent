import { capacity } from "../database/sqlite.js";
import config from "../config/index.js";
import logger from "../utils/logger.js";
import { startWorker } from "../utils/worker.js";
import { RegistrationStatus } from "../constants/status.constants.js";
import { getFirstDevice, blockEnrollment } from "../repositories/device.repository.js";
import {
    buildHeartbeatDetails,
    sendDeviceHeartbeat,
} from "../services/device.service.js";

export function startHeartbeatWorker() {
    return startWorker({
        name: "Heartbeat Service",
        interval: config.timings.heartbeatIntervalMs,
        jitter: 2000,
        startupJitter: config.timings.networkStartupJitterMs,
        maxBackoff: config.timings.heartbeatMaxBackoffMs,
        task: async signal => {
            const device = getFirstDevice();
            if (device?.registered === RegistrationStatus.REVOKED) return { stop: true, state: "revoked" };
            if (device?.registered === RegistrationStatus.REPAIR_REQUIRED) return { stop: true, state: "repair" };

            if (device?.registered !== RegistrationStatus.REGISTERED) {
                logger.debug({ msg: "Skipping heartbeat: device not registered" });
                return;
            }

            try {
                const details = await buildHeartbeatDetails();
                signal.throwIfAborted();
                details.storage = { ...capacity.health(), bulkEnabled: config.bulkEnabled };
                if (details.storage.paused) details.activity = null;
                await sendDeviceHeartbeat(device, details, signal);

                logger.debug({ msg: "Heartbeat sent" });
            } catch (err) {
                signal.throwIfAborted();
                if (err.status === 401 || err.status === 403) {
                    blockEnrollment(device, err.revoked);
                    logger.error({ msg: "Heartbeat authorization denied; issuer review required", status: err.status });
                    return { stop: true, failed: true, state: err.revoked ? "revoked" : "repair" };
                }
                logger.warn({
                    msg: "Heartbeat failed, backing off before next attempt",
                    status: err.status,
                });

                return { failed: true };
            }
        },
    });
}

export default { startHeartbeatWorker };
