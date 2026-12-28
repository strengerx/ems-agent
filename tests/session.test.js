import test from "node:test";
import assert from "node:assert/strict";
import koffi from "koffi";
import { idleFromTicks, getIdleState, unknownIdle } from "../src/collectors/idle.collector.js";
import { openSession, listen, notification, decodeSession } from "../src/collectors/session.windows.js";
import { createSessionMonitor, sampleClock } from "../src/state/session.js";

test("idle threshold, tick rollover and invalid observations", () => {
    const now = Date.UTC(2026, 11, 28);
    assert.equal(idleFromTicks(1, 300000, now).isIdle, false);
    assert.equal(idleFromTicks(1, 300001, now).isIdle, true);
    assert.equal(idleFromTicks(0xfffffff0, 0x100000010, now).idleMs, 32);
    assert.equal(idleFromTicks(0xfffffff0, 0x100000010, now).lastInputAt, new Date(now - 32).toISOString());
    for (const [input, tick] of [[0, 100], [101, 100], [-1, 100], [0xffffffff, 20],
        [10, 0x80000020], [1, NaN], [0x100000001, 100]]) {
        assert.deepEqual(idleFromTicks(input, tick), unknownIdle());
    }
});

test("session data must describe this active, unlocked, non-service session", () => {
    const data = Buffer.alloc(20);
    data.writeUInt32LE(1);
    data.writeUInt32LE(7, 8);
    assert.equal(decodeSession(data, 7), "locked");
    data.writeInt32LE(1, 16);
    assert.equal(decodeSession(data, 7), "interactive");
    for (const id of [0, 8]) assert.equal(decodeSession(data, id), "unknown");
    assert.equal(decodeSession(data.subarray(0, 16), 7), "unknown");
    data.writeUInt32LE(4, 12);
    assert.equal(decodeSession(data, 7), "disconnected");
    data.writeUInt32LE(0, 12);
    data.writeInt32LE(-1, 16);
    assert.equal(decodeSession(data, 7), "unknown");
});

test("timestamped console switch, RDP, lock and sleep transitions invalidate stale activity", t => {
    let notify, stale = false, reads = 0, state = "interactive", input = { isIdle: false };
    const monitor = createSessionMonitor(() => { stale = false; }, {
        open: () => ({ id: 7, read: () => state }),
        subscribe: (_, fn) => { notify = fn; return { pump() {}, close() {} }; },
        idle: () => { reads++; return input; },
    });
    const trace = [];
    const check = expected => {
        const sample = monitor.read();
        trace.push([new Date(Date.UTC(2026,11,28,0,0,trace.length * 2)).toISOString(), sample.state]);
        assert.equal(sample.state, expected);
        if (expected !== "active") assert.equal(stale, false);
        if (!["active","idle"].includes(expected)) assert.equal(sample.idle.isIdle, null);
    };
    const wts = code => notify(notification(0x2b1, code, 7, 7));
    const power = code => notify(notification(0x218, code, 0, 7));
    check("active");
    stale = true;
    assert.equal(notification(0x2b1, 7, 8, 7), null);
    wts(7); check("locked");
    power(4); check("suspended");
    power(18); check("locked");
    wts(8); check("active");
    assert.equal(stale, false);
    wts(2); check("disconnected");
    state = "locked"; wts(1); check("locked");
    state = "interactive"; wts(8); check("active");
    wts(4); check("disconnected");
    state = "disconnected"; wts(3); check("disconnected");
    state = "interactive"; check("active");
    assert.equal(reads, 4);
    input = { isIdle: true }; check("idle");
    input = unknownIdle(); check("unknown");
    t.diagnostic(JSON.stringify(trace));
    monitor.close();
});

test("native initialization, notification, session and input failures never default to active", () => {
    const fail = () => { throw Error("unavailable"); };
    const sources = { open: () => ({ id: 1, read: () => "interactive" }),
        subscribe: () => ({ pump() {}, close() {} }), idle: () => ({ isIdle: false }) };
    for (const change of [{ open: fail }, { subscribe: fail }, { open: () => ({ id: 1, read: fail }) }, { idle: fail }]) {
        const monitor = createSessionMonitor(() => {}, { ...sources, ...change });
        assert.equal(monitor.read().state, "unknown");
        monitor.close();
    }
});

test("poll clock records elapsed time, missed periods, sleep and backwards wall jumps", () => {
    const clock = sampleClock(2000);
    assert.equal(clock.tick(0, 0), false);
    assert.equal(clock.tick(2000, 2000), false);
    assert.equal(clock.tick(8100, 8100), true);
    assert.deepEqual(clock.status(), { elapsedMs: 6100, missedSamples: 2 });
    assert.equal(clock.tick(8200, 18100), true);
    assert.equal(clock.status().missedSamples, 6);
    assert.equal(clock.tick(8300, 100), true);
});

test("native session and private window dispatch on Windows x64", { skip: process.platform !== "win32" }, t => {
    const session = openSession();
    assert.ok(["interactive","locked","disconnected","unknown"].includes(session.read()));
    const events = [];
    const listener = listen(session.id, event => events.push(event));
    t.after(() => listener.close());
    const post = koffi.load("user32.dll").func("int PostMessageW(void *hwnd, uint32 msg, uintptr_t w, intptr_t l)");
    for (const [msg, code] of [[0x2b1,7],[0x2b1,8],[0x2b1,4],[0x2b1,3],[0x218,4],[0x218,18]]) {
        assert.ok(post(listener.hwnd, msg, code, session.id));
    }
    listener.pump();
    assert.deepEqual(events, ["locked","refresh","disconnected","refresh","suspended","resume"]);
    const sample = getIdleState();
    assert.ok(sample.unknown || Number.isFinite(sample.idleMs));
});
