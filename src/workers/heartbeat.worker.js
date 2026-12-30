import { agentPreferences } from "./agentPreferences.js";
import { recordHeartbeat } from "../ops/events.js";
import { privacy } from "../privacy/runtime.js";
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

export function startHeartbeatWorker(build = buildHeartbeatDetails, updater) {
    let preferences = agentPreferences();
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

            let ticket;
            try {
                const details = preferences.metrics ? await build() : {};
                ticket = privacy.request();
                signal.throwIfAborted();
                if (updater) details.deploymentStatus=updater.status();
                details.storage = { ...capacity.health(), bulkEnabled: config.bulkEnabled };
                if (ticket) details.activityPolicy = { revision: ticket.revision, hash: ticket.hash };
                const reply = await sendDeviceHeartbeat(device, details, signal);
                if (reply?.revoked === true || reply?.activityAuthorization?.revoked === true) {
                    privacy.disconnect();
                    blockEnrollment(device, true);
                    return { stop: true, failed: true, state: "revoked" };
                }
                recordHeartbeat(reply, privacy.authorize(ticket, reply, getFirstDevice()));

                preferences = agentPreferences(reply?.agentConfig);
                updater?.receive(reply);
                logger.debug({ msg: "Heartbeat sent" });
                return { nextIntervalMs: preferences.nextIntervalMs };
            } catch (err) {
                privacy.fail(ticket);
                signal.throwIfAborted();
                if (err.status === 401 || err.status === 403) {
                    privacy.disconnect();
                    blockEnrollment(device, err.revoked);
                    logger.error({ msg: "Heartbeat authorization denied; issuer review required", status: err.status });
                    return { stop: true, failed: true, state: err.revoked ? "revoked" : "repair" };
                }
                logger.warn({
                    msg: "Heartbeat failed, backing off before next attempt",
                    status: err.status,
                });

                return { failed: true, retryAfterMs: err.retryAfterMs };
            }
        },
    });
}

export default { startHeartbeatWorker };
