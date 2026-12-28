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
        jitter: 5000,
        task: async () => {
            const device = getFirstDevice();

            if (device?.registered !== RegistrationStatus.REGISTERED) {
                logger.debug({ msg: "Skipping heartbeat: device not registered" });
                return;
            }

            try {
                const details = await buildHeartbeatDetails();
                await sendDeviceHeartbeat(device, details);

                logger.debug({ msg: "Heartbeat sent" });
            } catch (err) {
                if (err.status === 401 || err.status === 403) {
                    blockEnrollment(device, err.revoked);
                    logger.error({ msg: "Heartbeat authorization denied; issuer review required", status: err.status });
                    return { stop: true };
                }
                logger.warn({
                    msg: "Heartbeat failed, backing off before next attempt",
                    status: err.status,
                });

                return {
                    nextIntervalMs: Math.min(
                        config.timings.heartbeatIntervalMs * 2,
                        config.timings.heartbeatMaxBackoffMs
                    ),
                };
            }
        },
    });
}

export default { startHeartbeatWorker };
