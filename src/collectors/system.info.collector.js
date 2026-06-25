import { safeRun } from "../utils/helpers.js";
import si from "systeminformation";

export const getSystemBasicInfo = async () => {
    const sysRes = await safeRun(() => si.system());
    const osRes = await safeRun(() => si.osInfo());

    const errors = [];
    if (!sysRes.ok) errors.push({ key: 'system', error: sysRes.error });
    if (!osRes.ok) errors.push({ key: 'os', error: osRes.error });

    return {
        ok: sysRes.ok && osRes.ok,
        data: {
            system: sysRes.ok ? sysRes.data : null,
            os: osRes.ok ? osRes.data : null
        },
        errors: errors.length ? errors : undefined
    };
};
