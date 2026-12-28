import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { schema } from "../src/database/schema.js";
import { createCapacity, MiB } from "../src/database/capacity.js";
import { createTimeline } from "../src/repositories/timeline.js";
import { maintenancePolicy, runRetentionSweep, runWalCheckpoint } from "../src/database/maintenance.js";
import { runIfDue } from "../src/database/housekeeping.js";

const base = Date.UTC(2026, 11, 28);
function fixture(t, byteLimit = 8 * MiB) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ems-capacity-"));
    const file = path.join(root,"agent.db");
    const db = new Database(file);
    t.after(() => {
        if (db.open) db.close();
        fs.rmSync(root, { recursive:true, force:true, maxRetries:3 });
    });
    db.pragma("journal_mode=WAL");
    db.exec(schema);
    const volume = { free: 512 * MiB, time: base };
    const options = { root, byteLimit, now: () => volume.time, statfs: target => {
        assert.equal(target,root);
        if (volume.free == null) throw Error("unavailable");
        return { bavail: volume.free, bsize: 1 };
    }};
    const storage = createCapacity(db, options);
    const insert = db.prepare(`INSERT INTO activities(device_id,uuid,window_title,sync_status,started_at,ended_at)
        VALUES ('lab',?, ?, ?, '2026-12-27T23:00:00.000Z','2026-12-27T23:00:02.000Z')`);
    const fill = db.transaction((n, status=0, title="fixture") => {
        for (let i=0; i<n; i++) insert.run(String(i), title, status);
    });
    const timeline = createTimeline(db, { segmentMs: 900000, maxGapMs:4000, admit:storage.admit });
    return { db, file, root, volume, options, fill, storage, timeline };
}

test("10,000 rows including quarantine pause; restart requires below 8,000 and 384 MiB", t => {
    const { db, file, fill, storage, options, volume } = fixture(t);
    fill(9999);
    assert.equal(storage.check().paused, false);
    fill(1,2);
    assert.equal(storage.check().reason,"rows");
    assert.equal(storage.health().held,1);
    assert.equal(storage.health().oldestPendingAgeMs, 3600000);
    db.exec("UPDATE activities SET sync_status=1 WHERE id<=2000");
    assert.equal(storage.check().paused,true);
    db.close();
    const next = new Database(file);
    try {
        const guard = createCapacity(next, options);
        assert.equal(guard.check().paused,true);
        next.exec("UPDATE activities SET sync_status=1 WHERE id=2001");
        volume.free = 384 * MiB - 1;
        assert.equal(guard.check().paused,true);
        volume.free++;
        assert.equal(guard.check().paused,false);
        assert.equal(guard.status().queueRows,7999);
        assert.equal(next.prepare("SELECT count(*) FROM activities").pluck().get(),10000);
    } finally { next.close(); }
});

test("data volume boundary, failed measurement, WAL and restricted footprint reporting", t => {
    const { db, root, fill, storage, volume } = fixture(t);
    volume.free = 256 * MiB;
    assert.equal(storage.check().paused,false);
    volume.free--;
    assert.equal(storage.check().reason,"disk");
    volume.free = null;
    assert.equal(storage.check().reason,"unavailable");
    volume.free = 384 * MiB;
    assert.equal(storage.check().paused,false);
    for (const dir of ["logs","backups"]) {
        fs.mkdirSync(path.join(root,dir));
        fs.writeFileSync(path.join(root,dir,"fixture"),"abc");
    }
    db.pragma("wal_autocheckpoint=0");
    const before = storage.health().walBytes;
    fill(500);
    const stats = storage.health();
    assert.ok(stats.databaseBytes > 0 && stats.walBytes > before);
    assert.equal(stats.logBytes,3);
    assert.equal(stats.backupBytes,3);
    assert.ok(!JSON.stringify(stats).includes("fixture"));
    runWalCheckpoint(db);
    assert.equal(db.pragma("integrity_check",{simple:true}),"ok");
});

test("byte budget counts UTF-8 and quarantine; rejected switches roll back counters and preserve checkpoints", t => {
    const { db, storage, volume, timeline } = fixture(t, 2048);
    const first = { app: "editor", title: "a" };
    timeline.observe("lab", first, base, 0);
    timeline.observe("lab", first, base+2000, 2000);
    const initial = storage.check().queueBytes;
    assert.equal(initial,458);
    assert.throws(() => timeline.observe("lab", {title:"\u20ac".repeat(550)},base+4000,4000), error => {
        assert.equal(storage.failed(error).reason,"bytes");
        return true;
    });
    timeline.interrupt("pressure");
    assert.equal(storage.check().queueBytes,initial);
    assert.equal(db.prepare("SELECT duration FROM activities").pluck().get(),2);
    volume.time += 30000;
    assert.equal(storage.check().paused,false);
    timeline.observe("lab",first,base+40000,40000);
    assert.deepEqual(db.prepare("SELECT reason,missed_ms FROM activity_gaps").get(),{reason:"pressure",missed_ms:38000});
    db.exec("UPDATE activities SET sync_status=2, window_title=zeroblob(800) WHERE id=1");
    assert.equal(storage.check().queueBytes, initial*2+799);
    db.exec("UPDATE activities SET window_title=zeroblob(1300) WHERE id=1");
    assert.equal(storage.check().reason,"bytes");
    db.exec("UPDATE activities SET sync_status=1 WHERE id=2");
    assert.equal(storage.check().paused,true);
    db.exec("UPDATE activities SET window_title='short' WHERE id=1");
    assert.equal(storage.check().paused,false);
});

test("SQLite page quota fails mid-write, no pending data is lost, then capture recovers", t => {
    const { db, storage, timeline, volume } = fixture(t);
    timeline.observe("lab",{app:"a"},base,0);
    const pages = db.pragma("page_count",{simple:true});
    db.pragma("max_page_count=" + pages);
    assert.throws(() => timeline.observe("lab",{title:"x".repeat(64000)},base+2000,2000), error => {
        assert.equal(error.code,"SQLITE_FULL");
        assert.equal(storage.failed(error).reason,"write-error");
        return true;
    });
    assert.equal(storage.check().paused,true);
    assert.equal(storage.health().pending,1);
    db.pragma("max_page_count=5000");
    timeline.interrupt("pressure");
    volume.time += 30000;
    assert.equal(storage.check().paused,false);
    timeline.observe("lab",{app:"b"},base+32000,32000);
    assert.equal(storage.health().pending,2);
    assert.equal(db.prepare("SELECT duration FROM activities WHERE id=1").pluck().get(),0);
    assert.equal(db.pragma("integrity_check",{simple:true}),"ok");
});

test("accelerated outage: one switch per two seconds until row cap, then simulated drain", t => {
    const { db, storage, timeline } = fixture(t);
    const started = base - 20000000;
    for (let i=0;i<10000;i++) {
        const stamp = started + i * 2000;
        timeline.observe("lab",{title:String(i)},stamp,i*2000);
    }
    assert.equal(storage.check().reason,"rows");
    timeline.interrupt("pressure");
    assert.equal(db.prepare("SELECT sum(duration) FROM activities").pluck().get(),19998);
    assert.equal(db.prepare("SELECT count(DISTINCT uuid) FROM activities").pluck().get(),10000);
    assert.throws(() => timeline.observe("lab",{app:"extra"},base,20000000), /queue limit/);
    db.exec("UPDATE activities SET sync_status=1 WHERE id<=2001");
    assert.equal(storage.check().paused,false);
    timeline.observe("lab",{app:"resumed"},base+1000,20001000);
    assert.equal(storage.check().queueRows,8000);
    assert.equal(db.prepare("SELECT count(*) FROM activities").pluck().get(),10001);
});

test("pressure defers maintenance; interrupted retention yields and preserves unsynced records", async t => {
    const { db, storage, fill, volume } = fixture(t);
    fill(600,1); fill(2,0); fill(2,2);
    volume.free = 200 * MiB;
    storage.check();
    assert.deepEqual(maintenancePolicy(storage.health(),false), { checkpoint:false, analyze:false, vacuum:false });
    volume.free = 512 * MiB;
    storage.check();
    assert.equal(maintenancePolicy(storage.health(),true).vacuum,false);
    const retention = { activityRetentionDays:1,snapshotRetentionDays:1 };
    const now = base + 86400000 * 3;
    let batches = 0;
    await runIfDue(db,"retention",10000,() => runRetentionSweep(db,retention,() => ++batches < 2,now));
    assert.equal(db.prepare("SELECT count(*) FROM activities").pluck().get(),348);
    assert.equal(db.prepare("SELECT count(*) FROM maintenance_schedule WHERE task='retention'").pluck().get(),0);
    await runRetentionSweep(db,retention,() => true,now);
    assert.equal(db.prepare("SELECT count(*) FROM activities").pluck().get(),4);
    assert.equal(storage.check().queueRows,4);
});

test("24 simulated hours at two-second polling and one switch per 30 seconds fit the default budget", t => {
    const db = new Database(":memory:");
    t.after(() => db.close());
    db.exec(schema);
    const storage = createCapacity(db, { root:os.tmpdir(), statfs:() => ({ bavail:512,bsize:MiB }) });
    const timeline = createTimeline(db,{ segmentMs:900000,maxGapMs:4000,admit:storage.admit });
    const device = "a".repeat(36);
    for (let i=0; i<=43200; i++) {
        const stamp = i * 2000;
        timeline.observe(device, { app:"fixture-editor.exe", title:"a".repeat(256), pid:Math.floor(i/15) },
            base + stamp, stamp);
    }
    timeline.interrupt();
    const status = storage.check();
    assert.equal(status.paused,false);
    assert.equal(status.queueRows,2881);
    assert.equal(status.queueBytes,2881 * 758);
    assert.equal(db.prepare("SELECT sum(duration) FROM activities").pluck().get(),86400);
});
