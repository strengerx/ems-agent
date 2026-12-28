import os from "node:os";
import logger from "../utils/logger.js";
import config from "../config/index.js";
import { startWorker } from "../utils/worker.js";
import { getFirstDevice, blockEnrollment } from "../repositories/device.repository.js";
import { RegistrationStatus } from "../constants/status.constants.js";
import { getDeviceSecret } from "../services/device-secret.service.js";
import { buildDeviceRegistrationPayload, registerDeviceToServer } from "../services/device.service.js";

export function startRegistrationWorker(buildPayload = buildDeviceRegistrationPayload) {
    return startWorker({
        name: "Registration Worker",
        interval: config.timings.registrationRetryIntervalMs,
        jitter: 2000,
        startupJitter: config.timings.networkStartupJitterMs,
        maxBackoff: config.timings.registrationRetryMaxBackoffMs,
        task: async signal => {
            const device = getFirstDevice();
            if (device?.registered === RegistrationStatus.REVOKED) return { stop: true, state: "revoked" };
            if (device?.registered === RegistrationStatus.REPAIR_REQUIRED) return { stop: true, state: "repair" };
            if (!device) throw new Error("Device bootstrap missing");
            if (device.registered === RegistrationStatus.REGISTERED) {
                try { getDeviceSecret(); }
                catch { return { stop: true, failed: true, state: "repair" }; }
                return { stop: true };
            }
            if (device.registered !== RegistrationStatus.UNREGISTERED ||
                device.secret !== null || device.service_server_id !== null) {
                blockEnrollment(device);
                logger.warn({ msg: "Enrollment blocked; issuer review required" });
                return { stop: true, state: "repair" };
            }
            if (!config.enrollToken) {
                logger.warn({ msg: "Enrollment pending; configure E_TOKEN and restart" });
                return { stop: true };
            }

            const payload = await buildPayload(device.device_id, device.hostname || os.hostname());
            try {
                signal.throwIfAborted();
                await registerDeviceToServer(payload, signal);
                logger.info({ msg: "Enrollment committed" });
                return { stop: true };
            } catch (err) {
                signal.throwIfAborted();
                if (err.transient) {
                    logger.warn({ msg: "Enrollment temporarily unavailable", status: err.status });
                    return { failed: true };
                }
                // A successful remote write may already have consumed the bootstrap
                // credential. Never loop on malformed responses or local commit errors.
                blockEnrollment(device, err.revoked);
                logger.error({ msg: "Enrollment blocked; issuer review required", status: err.status });
                return { stop: true, failed: true, state: err.revoked ? "revoked" : "repair" };
            }
        },
    });
}
