import si from "systeminformation";
import { safeRun } from "../utils/helpers.js";

export const getProcessesInfo = async () => {
    const res = await safeRun(() => si.processes());
    if (!res.ok) return { ok: false, error: res.error, data: null };

    const p = res.data;
    return { ok: true, data: { all: p.all, running: p.running, blocked: p.blocked } };
};
