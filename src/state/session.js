import { getIdleState, unknownIdle } from "../collectors/idle.collector.js";
import { listen, openSession } from "../collectors/session.windows.js";

export function createSessionMonitor(invalidate, {
    open = openSession, subscribe = listen, idle = getIdleState, onDisconnect,
} = {}) {
    let session, listener, suspended = false, blocked, generation = 0;
    function boundary() {
        generation++;
        invalidate();
    }
    function notify(event) {
        if (event === "disconnected") onDisconnect?.();
        if (event === "suspended") suspended = true;
        else if (event === "resume") suspended = false;
        else blocked = event === "refresh" ? null : event;
        boundary();
    }
    function read(checkIdle = true) {
        let state = "unknown", input = unknownIdle();
        try {
            session ??= open();
            listener ??= subscribe(session.id, notify);
            listener.pump();
            state = suspended ? "suspended" : blocked ?? session.read();
            if (state === "disconnected" && !blocked) onDisconnect?.();
            if (checkIdle && state === "interactive") {
                input = idle();
                state = input.isIdle === true ? "idle" : input.isIdle === false ? "active" : "unknown";
            }
        } catch {
            state = "unknown";
            input = unknownIdle();
        }
        if (state !== "active" && state !== "interactive") boundary();
        return { state, generation, idle: { ...input, state } };
    }
    return {
        read,
        close() { listener?.close(); listener = null; },
    };
}

// One foreground collector per process. Heartbeat never opens a different
// desktop or a second listener, and machine metrics do not depend on either.
let current;
export function attachSession(monitor) { current = monitor; }
export function heartbeatSession() {
    return current?.read().idle ?? { ...unknownIdle(), state: "unknown" };
}

export function sampleClock(period) {
    let previous, wall, missed = 0, elapsedMs = 0;
    return {
        tick(now = performance.now(), utc = Date.now()) {
            elapsedMs = previous === undefined ? 0 : Math.max(0, now - previous);
            const wallDelta = wall === undefined ? 0 : utc - wall;
            const gap = Math.max(elapsedMs, wallDelta);
            missed += Math.max(0, Math.floor(gap / period) - 1);
            previous = now;
            wall = utc;
            return gap > 2 * period || wallDelta < 0;
        },
        status: () => ({ elapsedMs: Math.round(elapsedMs), missedSamples: missed }),
    };
}
