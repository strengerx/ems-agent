// Server preferences cannot enable activity, override participation or change upload destinations.
export function agentPreferences(value) {
    const seconds = value?.heartbeatSeconds;
    return {
        nextIntervalMs: Number.isInteger(seconds) && seconds >= 8 && seconds <= 15 ? seconds * 1000 : 10000,
        metrics: value?.metrics !== false,
    };
}
