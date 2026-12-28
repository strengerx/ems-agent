let currentActivity = null;

export const setCurrentActivity = (activity) => {
    if (!activity) {
        currentActivity = null;
        return;
    }
    const same =
        currentActivity &&
        currentActivity.appName === activity.app &&
        currentActivity.windowTitle === activity.title;

    currentActivity = {
        appName: activity.app,
        windowTitle: activity.title,
        path: activity.path,
        pid: activity.pid,
        startedAt: same ? currentActivity.startedAt : Date.now(),
    };
};

export const getCurrentActivity = () => currentActivity;
