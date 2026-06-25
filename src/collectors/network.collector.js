import si from "systeminformation";
import { safeRun } from "../utils/helpers.js";

export const getNetworkInfo = async () => {
    const res = await safeRun(() => si.networkInterfaces());
    if (!res.ok) return { ok: false, error: res.error, data: null };

    return { ok: true, data: res.data };
};
