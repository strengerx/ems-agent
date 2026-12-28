let currentActivity = null;
let sampledAt;

export const setCurrentActivity = (activity) => {
    if (!activity) {
        currentActivity = null;
        return;
    }
    sampledAt = Date.now();
    const same =
        currentActivity &&
        currentActivity.appName === activity.app &&
        currentActivity.windowTitle === activity.title &&
        currentActivity.path === activity.path && currentActivity.pid === activity.pid;

    currentActivity = {
        appName: activity.app,
        windowTitle: activity.title,
        path: activity.path,
        pid: activity.pid,
        startedAt: same ? currentActivity.startedAt : Date.now(),
    };
};

export function getCurrentActivity(maxAgeMs = Infinity) {
    const age = Date.now() - sampledAt;
    return age >= 0 && age <= maxAgeMs ? currentActivity : null;
}
