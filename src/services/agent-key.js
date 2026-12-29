// Only registration and bulk use the API deployment key. Never include it in a payload.
export function agentKeyHeaders() {
    const key = process.env.EMS_AGENT_API_KEY?.trim();
    return key ? { "X-Agent-Api-Key": key } : {};
}
