import "dotenv/config";
import os from "node:os";
import { createHash } from "node:crypto";
import { loadAgentConfig } from "./src/config/env.js";
import { requestConsent } from "./src/security/consent.js";
import { verifyDevice, sendDeviceHeartbeat } from "./src/services/device.registration.js";

const main = async () => {
    const config = loadAgentConfig();
    if (!await requestConsent(config.baseUrl)) {
        console.log("Consent not given. No activity was collected.");
        return;
    }
    // Before opening a local database or collecting activity, authenticate this device.
    await verifyDevice(config);
    await sendDeviceHeartbeat(config);
    if (process.platform !== "win32") process.umask(0o077);
    // Credential rotation/reassignment never carries old buffered records to a new enrollment.
    process.env.EMS_SECURE_DB_FILE = `agent-secure-${createHash("sha256").update(config.token).digest("hex").slice(0, 24)}.db`;
    const { getFirstDevice, createDevice } = await import("./src/queue/device.queue.js");
    const { RegistrationStatus } = await import("./src/constants/status.constants.js");
    let device = getFirstDevice();
    if (device && device.device_id !== config.deviceId) {
        throw new Error("Local secure database belongs to another device; preserve it separately before re-enrollment.");
    }
    if (!device) {
        await createDevice(config.deviceId, os.hostname(), null, null, RegistrationStatus.REGISTERED);
    }
    const { bootstrap } = await import("./src/startup/bootstrap.js");
    bootstrap(config);
};

try {
    await main();
} catch (error) {
    // Avoid printing the bearer token, HTTP headers, request objects or activity payloads.
    console.error("EMS agent did not start:", error instanceof Error ? error.message : "unknown error");
    process.exitCode = 1;
}
