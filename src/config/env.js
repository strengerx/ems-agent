export const loadAgentConfig = (env = process.env) => {
    const baseUrl = new URL(env.EMS_SERVER_URL || "http://127.0.0.1:3000");
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(baseUrl.hostname);
    if ((baseUrl.protocol !== "https:" && !(baseUrl.protocol === "http:" && loopback))
        || baseUrl.username || baseUrl.password || baseUrl.search || baseUrl.hash || baseUrl.pathname !== "/") {
        throw new Error("EMS_SERVER_URL must be an HTTPS origin (HTTP is allowed only for local development)");
    }
    const deviceId = env.EMS_DEVICE_ID?.trim();
    const token = env.EMS_DEVICE_TOKEN?.trim();
    if (!deviceId || deviceId.length > 255 || !/^[A-Za-z0-9_-]{43}$/.test(token || "")) {
        throw new Error("An administrator must enroll this device and provide EMS_DEVICE_ID and EMS_DEVICE_TOKEN");
    }
    return { baseUrl: baseUrl.origin, deviceId, token };
};
