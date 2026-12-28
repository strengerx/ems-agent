import "./guard.mjs";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import Database from "better-sqlite3";
import koffi from "koffi";

// Never import the application's eager SQLite singleton from the real checkout.
const root = path.join(process.env.EMS_PHASE00_ROOT, "project");
assert.equal(path.resolve(import.meta.dirname, "../.."), root);
assert.equal(fs.realpathSync.native(process.cwd()), root);
assert.equal(fs.existsSync("agent.db"), false);
assert.equal(fs.existsSync(".env"), false);
assert.throws(() => net.connect({ host: "example.invalid", port: 443 }), /blocked/);

const canary = "synthetic-enrollment-only";
const routes = { register: "/api/devices/register", bulk: "/api/activities/bulk" };
let receipt, registered = false;
const server = http.createServer(async (request, response) => {
    let raw = "";
    for await (const chunk of request) raw += chunk;
    const body = JSON.parse(raw);
    response.setHeader("Content-Type", "application/json");
    if (request.url === routes.register && body.enrollmentToken === canary) {
        registered = true;
        response.end(JSON.stringify({ data: { serverId: "lab", token: "synthetic-issued" } }));
    } else if (request.url === routes.bulk && body.length === 2 && request.headers["x-signature"]) {
        receipt = body[0].uuid;
        response.end(JSON.stringify({ data: { activities: [{ uuid: receipt }] } }));
    } else {
        response.writeHead(400).end("{}");
    }
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const base = "http://127.0.0.1:" + server.address().port;
process.env.DEVICE_REGISTER_URL = base + routes.register;
process.env.DEVICE_ACTIVITY_SYNC_URL = base + routes.bulk;
process.env.EMS_BULK_ENABLED = "true"; // Synthetic loopback receipt probe only.
const results = {};
function check(name, actual, expected) {
    results[name] = { actual, expected, pass: actual === expected };
}

try {
    const { default: db, dbPath, backupsDir } = await import("../../src/database/sqlite.js");
    assert.equal(dbPath, path.join(process.env.EMS_PHASE00_ROOT, "data", "agent.db"));
    const { registerDeviceToServer } = await import("../../src/services/device.service.js");
    const { createDevice, getFirstDevice } = await import("../../src/repositories/device.repository.js");
    const { closeDanglingActivities } = await import("../../src/repositories/activity.repository.js");
    const { startWorker } = await import("../../src/utils/worker.js");
    const { startActivitySyncWorker } = await import("../../src/workers/activity-sync.worker.js");
    const { getIdleState } = await import("../../src/collectors/idle.collector.js");

    const files = fs.readdirSync(backupsDir).filter(f => f.endsWith(".bak")).sort();
    assert.ok(files.length, "Missing migration fixture");
    const backup = new Database(path.join(backupsDir, files[0]), { readonly: true });
    check("backupApplicationTables", backup.prepare(
        "SELECT count(*) FROM sqlite_master WHERE type='table' AND name IN ('activities','system_info','system_snapshots','device')"
    ).pluck().get(), 4);
    backup.close();

    const insert = db.prepare("INSERT INTO activities(device_id,uuid,app_name,started_at) VALUES ('fixture',?,'Lab App',datetime('now','-12 hours'))");
    insert.run("abandoned");
    closeDanglingActivities();
    check("unobservedSeconds", db.prepare("SELECT duration FROM activities").pluck().get(), 0);
    const duplicate = db.prepare("INSERT OR IGNORE INTO activities(device_id,uuid) VALUES ('fixture','abandoned')");
    check("duplicateRowsInserted", duplicate.run().changes, 0);
    db.exec("DELETE FROM activities");

    // Compare two native calls bracketing the collector. Retain no real input times.
    const layout = koffi.struct("LABINPUT", { cbSize: "uint32", dwTime: "uint32" });
    const readInput = koffi.load("user32.dll").func("bool GetLastInputInfo(_Inout_ LABINPUT *info)");
    const ticks = koffi.load("kernel32.dll").func("uint32 GetTickCount()");
    function reference() {
        const info = { cbSize: koffi.sizeof(layout), dwTime: 0 };
        assert.ok(readInput(info) && info.dwTime, "No native idle reference available");
        return (ticks() - info.dwTime) >>> 0;
    }
    const before = reference();
    const idle = getIdleState();
    const after = reference();
    check("idleMatchesNative", Number.isFinite(idle.idleMs) &&
        Math.min(Math.abs(before - idle.idleMs), Math.abs(after - idle.idleMs)) < 250, true);

    await createDevice("fixture", "lab");
    await registerDeviceToServer({ deviceId: "fixture", enrollmentToken: canary });
    assert.ok(registered);
    const inventory = db.prepare("SELECT payload FROM system_info").pluck().get();
    assert.ok(inventory);
    check("inventoryContainsCanary", inventory.includes(canary), false);
    // A missing checkpoint now quarantines legacy rows. Use two confirmed
    // intervals for the separate delivery probe, not uncertain crash records.
    insert.run(randomUUID());
    insert.run(randomUUID());
    db.exec("UPDATE activities SET last_observed_at=datetime(started_at,'+20 seconds')");
    closeDanglingActivities();
    check("confirmedSeconds", db.prepare("SELECT min(duration) FROM activities").pluck().get(), 20);
    check("repeatRecoveryChanges", closeDanglingActivities().changes, 0);
    const { privacy } = await import("../../src/privacy/runtime.js");
    fs.writeFileSync(path.join(process.env.EMS_DATA_DIR,"privacy-policy.json"), JSON.stringify({
        revision:"lab",days:[0,1,2,3,4,5,6], startMinute:0,endMinute:1440,apps:["Lab App"],exclude:[],
        expiresAt:new Date(Date.now()+60000).toISOString(),
    }));
    privacy.join("lab");
    const ticket = privacy.request();
    const device = getFirstDevice();
    assert.ok(privacy.authorize(ticket,{success:true,activityAuthorization:{
        authorized:true,policyHash:ticket.hash,subjectId:"fixture",serverId:"lab",
        expiresAt:new Date(Date.now()+30000).toISOString(),
    }},device));
    const end = new Date(Date.now()-86400000);
    end.setHours(12,0,0,0);
    db.prepare("UPDATE activities SET policy_id=?, started_at=?, ended_at=?").run(
        privacy.session(device).scope, new Date(+end-20000).toISOString(), end.toISOString());
    const sync = startActivitySyncWorker();
    // Receipt creation happens on the server, before the client has applied
    // the response. Stopping then would test cancellation, not delivery.
    for (let i = 0; i < 500; i++) {
        const status = sync.getStatus();
        if (status.lastRun && !status.isRunning) break;
        await delay(20);
    }
    const attempt = sync.getStatus();
    await sync.stop();
    assert.ok(attempt.lastRun && !attempt.isRunning, "Sync attempt did not settle");
    assert.ok(receipt, "Mock never received a signed two-row batch");
    const delivered = db.prepare("SELECT uuid FROM activities WHERE sync_status=1").pluck().all();
    assert.ok(delivered.includes(receipt), "Acknowledged row not marked");
    check("omittedRowsMarkedSynced", delivered.filter(id => id !== receipt).length, 0);

    let entered = false;
    const worker = startWorker({ name: "lab", interval: 1000, task: async () => {
        entered = true;
        await worker.stop();
    } });
    await delay(200);
    assert.ok(entered);
    check("selfStopSettled", !worker.getStatus().isRunning, true);
    db.close();
    console.log("PHASE00=" + JSON.stringify(results));
} finally {
    server.closeAllConnections();
    server.close();
}
