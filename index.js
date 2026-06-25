import os from "os";
import crypto from "crypto";
import { getFirstDevice, createDevice, markDeviceRegistered } from "./src/queue/device.queue.js";
import { buildDeviceRegistrationPayload, registerDeviceToServer } from "./src/services/device.registration.js";
import { bootstrap } from "./src/startup/bootstrap.js";
import logger from "./src/utils/logger.js";

logger.info("Agent starting...");

const hostname = os.hostname();
let device = getFirstDevice();

if (!device) {
    const deviceId = crypto.randomUUID();
    await createDevice(deviceId, hostname);
    device = getFirstDevice();
}

if (device) {
    if (device.registered) {
        logger.info({ msg: "Device already registered locally", deviceId: device.device_id, serverId: device.service_server_id });
    } else {
        logger.info({ msg: "Local device exists but not registered locally" });

        const payload = await buildDeviceRegistrationPayload(device.device_id, device.hostname || hostname);
        payload.device_id = payload.deviceId;
        logger.info({ msg: "Registration payload" });

        try {
            const response = await registerDeviceToServer(payload);
            const serverId = response?.data?._id || response?.data?.id || response?.data?.service_server_id || response?.data?.serverId || null;
            logger.info({ msg: "Device registered to server", serverId });

            await markDeviceRegistered(device.device_id, hostname, payload.macAddress, serverId);
            device = getFirstDevice();
            logger.info({ msg: "Local device record updated", device });
        } catch (error) {
            logger.error({ msg: "Device registration request failed", err: error instanceof Error ? error.message : String(error) });
        }
    }
}

bootstrap();
