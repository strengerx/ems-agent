import koffi from "koffi";
import logger from "../utils/logger.js";

const user32 = koffi.load("user32.dll");
const kernel32 = koffi.load("kernel32.dll");

const LASTINPUTINFO = koffi.struct("LASTINPUTINFO", {
    cbSize: "uint32",
    dwTime: "uint32",
});

const GetLastInputInfo = user32.func(
    "bool GetLastInputInfo(LASTINPUTINFO *plii)"
);

const GetTickCount = kernel32.func("uint32 GetTickCount()");

/**
 * Collector resilience (#8): this talks to the Win32 API directly via FFI,
 * which can fail on some machines/permission setups. Idle detection is a
 * "nice to have" enrichment on the heartbeat, not something the heartbeat
 * itself depends on — so a failure here must never throw out to the caller
 * and must never take down the heartbeat worker. Callers get an explicit
 * "unknown" idle state instead.
 */
export const getIdleState = () => {
    try {
        const info = {
            cbSize: koffi.sizeof(LASTINPUTINFO),
            dwTime: 0,
        };

        const ok = GetLastInputInfo(info);

        if (!ok) {
            throw new Error("GetLastInputInfo failed");
        }

        const tick = GetTickCount();
        const idleMs = tick - info.dwTime;
        const lastInputAt = Date.now() - idleMs;

        return {
            isIdle: idleMs >= 5 * 60 * 1000, // 5 minutes
            idleMs,
            idleSeconds: Math.floor(idleMs / 1000),
            idleSince: new Date(Date.now() - idleMs).toISOString(),
            lastInputAt: new Date(lastInputAt).toISOString(),
        };
    } catch (err) {
        logger.error({
            msg: "getIdleState failed, reporting unknown idle state",
            err: err instanceof Error ? err.message : String(err),
        });

        return {
            isIdle: null,
            idleMs: null,
            idleSeconds: null,
            idleSince: null,
            lastInputAt: null,
            unknown: true,
        };
    }
};
