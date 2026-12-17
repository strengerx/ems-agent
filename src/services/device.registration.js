import { createAgentApi } from "./api.js";

// The server provisions device identifiers and credentials. The agent cannot self-enroll.
export const verifyDevice = async (config) => {
    const response = await createAgentApi(config)("/api/devices/self");
    if (response?.data?.deviceId !== config.deviceId) {
        throw new Error("The credential does not match the configured device");
    }
    return response.data;
};

export const sendDeviceHeartbeat = (config) =>
    createAgentApi(config)("/api/devices/heartbeat", {
        deviceId: config.deviceId, agentVersion: "1.0.0", status: "online",
    });
