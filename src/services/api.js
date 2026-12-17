export class AgentRequestError extends Error {
    constructor(status) {
        super(`EMS request failed (HTTP ${status})`);
        this.status = status;
    }
}

export const createAgentApi = (config, fetcher = fetch) => async (path, body) => {
    if (!["/api/devices/self", "/api/devices/heartbeat", "/api/activities/bulk"].includes(path)) {
        throw new Error("Unsupported EMS agent route");
    }
    const response = await fetcher(config.baseUrl + path, {
        method: body === undefined ? "GET" : "POST",
        headers: { Authorization: `Bearer ${config.token}`, "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: "error",
        signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new AgentRequestError(response.status);
    return response.json();
};
