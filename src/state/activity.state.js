let currentActivity = null;
let sampledAt;

// The committed timeline owns window identity and segment boundaries.
export function setCurrentActivity(activity, sample) {
    if (!activity || !sample) {
        currentActivity = null;
        return;
    }
    sampledAt = sample.observedAt;
    currentActivity = {
        appName: activity.app,
        windowTitle: activity.title,
        startedAt: sample.startedAt,
    };
}

export function getCurrentActivity(maxAgeMs = Infinity) {
    const age = Date.now() - sampledAt;
    return age >= 0 && age <= maxAgeMs ? currentActivity : null;
}
