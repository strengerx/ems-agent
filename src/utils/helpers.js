export const safeRun = async (fn, defaultValue = null) => {
    try {
        const res = await fn();
        return { ok: true, data: res };
    } catch (err) {
        return {
            ok: false,
            error: err instanceof Error ? err.message : String(err),
            data: defaultValue,
        };
    }
};

export const formatBytes = (bytes) => {
    if (!bytes) return "0 B";
    const k = 1024;
    const sizes = ["B", "KB", "MB", "GB", "TB"];
    const i = Math.floor(Math.log(Math.abs(bytes)) / Math.log(k));
    return `${(bytes / Math.pow(k, i)).toFixed(2)} ${sizes[i]}`;
};

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export default { safeRun, formatBytes, sleep };
