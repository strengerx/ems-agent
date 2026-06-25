import si from "systeminformation";
import { safeRun, formatBytes } from "../utils/helpers.js";

export const getMemoryInfo = async () => {
    const res = await safeRun(() => si.mem());
    if (!res.ok) return { ok: false, error: res.error, data: null };

    const m = res.data;
    return {
        ok: true,
        data: {
            total: m.total,
            free: m.free,
            used: m.total - m.free,
            totalHuman: formatBytes(m.total),
            freeHuman: formatBytes(m.free)
        }
    };
};
