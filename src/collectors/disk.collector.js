import si from "systeminformation";
import { safeRun } from "../utils/helpers.js";

export const getDiskInfo = async () => {
    const layoutRes = await safeRun(() => si.diskLayout());
    const usageRes = await safeRun(() => si.fsSize());

    if (!layoutRes.ok && !usageRes.ok) return { ok: false, error: `${layoutRes.error || ''} ${usageRes.error || ''}`.trim(), data: null };

    return {
        ok: true,
        data: {
            layout: layoutRes.ok ? layoutRes.data : null,
            usage: usageRes.ok ? usageRes.data : null
        }
    };
};
