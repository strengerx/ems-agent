import koffi from "koffi";

const threshold = 300000;
export const unknownIdle = () => ({
    isIdle: null, idleMs: null, idleSeconds: null, idleSince: null, lastInputAt: null, unknown: true,
});

export function idleFromTicks(input, uptime, now = Date.now()) {
    if (!Number.isInteger(input) || input <= 0 || input > 0xffffffff ||
        !Number.isSafeInteger(uptime) || uptime < 0) return unknownIdle();
    // Last input is a DWORD even on x64. A future stamp must not turn into
    // 49 days of inactivity. Reject ambiguous half-range and pre-boot ages.
    const idleMs = (uptime - input) >>> 0;
    if (idleMs > 0x7fffffff || idleMs > uptime) return unknownIdle();
    const lastInputAt = new Date(now - idleMs).toISOString();
    return {
        isIdle: idleMs >= threshold, idleMs, idleSeconds: Math.floor(idleMs / 1000),
        idleSince: lastInputAt, lastInputAt,
    };
}

function bindInput() {
    const layout = koffi.struct({ cbSize: "uint32", dwTime: "uint32" });
    const read = koffi.load("user32.dll").func("GetLastInputInfo", "int", [koffi.inout(koffi.pointer(layout))]);
    const uptime = koffi.load("kernel32.dll").func("uint64 GetTickCount64()");
    return () => {
        const info = { cbSize: koffi.sizeof(layout), dwTime: 0 };
        if (!read(info)) return unknownIdle();
        return idleFromTicks(info.dwTime, Number(uptime()));
    };
}

let sample;
export function getIdleState() {
    try {
        sample ??= bindInput();
        return sample();
    } catch {
        return unknownIdle();
    }
}
