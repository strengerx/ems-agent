import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { schema } from "../src/database/schema.js";
import { runMigrations } from "../src/database/migrations.js";
import { createTimeline, recoverActivities } from "../src/repositories/timeline.js";
import { getCurrentActivity, setCurrentActivity } from "../src/state/activity.state.js";

const base = Date.UTC(2026, 11, 28, 23, 59, 59);
const iso = offset => new Date(base + offset).toISOString();
const windowA = { app: "editor", title: "lab", path: "local", pid: 10 };
const settings = { segmentMs: 900000, maxGapMs: 4000 };

function fixture(t, segmentMs = settings.segmentMs) {
    const db = new Database(":memory:");
    t.after(() => db.close());
    db.exec(schema);
    const timeline = createTimeline(db, { ...settings, segmentMs });
    const observe = (ms, activity = windowA, tick = ms) =>
        timeline.observe("lab", activity, base + ms, tick);
    const rows = () => db.prepare("SELECT * FROM activities ORDER BY id").all();
    const gaps = () => db.prepare("SELECT * FROM activity_gaps ORDER BY id").all();
    return { db, timeline, observe, rows, gaps };
}

test("12 hours offline recover zero or exactly 20 seconds once; delivered history is immutable", t => {
    const { db, rows, gaps } = fixture(t);
    const insert = db.prepare(`INSERT INTO activities(device_id,uuid,started_at,last_observed_at,sync_status)
        VALUES ('lab',?,?,?,?)`);
    insert.run("legacy", iso(0), null, 0);
    insert.run("confirmed", iso(0), iso(20000), 0);
    insert.run("malformed", iso(0), "invalid", 0);
    insert.run("reversed", iso(0), iso(-1), 0);
    insert.run("sent", iso(0), iso(20000), 1);
    insert.run("held", iso(0), null, 2);
    const before = rows().slice(4);
    const now = base + 43200000;
    assert.equal(recoverActivities(db, now).changes, 4);
    assert.deepEqual(rows().map(row => row.duration), [0,20,0,0,0,0]);
    assert.deepEqual(rows().map(row => row.sync_status), [2,0,2,2,1,2]);
    assert.equal(rows()[0].quarantine_reason, "unconfirmed-checkpoint");
    assert.equal(rows()[1].ended_at, iso(20000));
    assert.deepEqual(rows().slice(4), before);
    assert.equal(recoverActivities(db, now + 5000).changes, 0);
    assert.equal(gaps().length, 1);
    assert.equal(gaps()[0].missed_ms, 43180000);
});

test("subsecond switches across midnight share one identity and preserve milliseconds", t => {
    const { observe, rows, timeline } = fixture(t);
    for (let i = 0; i <= 10; i++) observe(i * 175, { ...windowA, pid: 100 + i });
    timeline.interrupt();
    const result = rows();
    assert.equal(result.length, 11);
    assert.equal(result.reduce((sum,row) => sum + Math.round(row.duration * 1000), 0), 1750);
    for (let i = 1; i < result.length; i++) assert.equal(result[i].started_at, result[i-1].ended_at);
    assert.equal(result.at(-1).ended_at, iso(1750));
    assert.ok(!("pid" in result[0]) && !("path" in result[0]));
});

test("unchanged windows split exactly, live segment follows the committed start", t => {
    const { observe, rows, timeline } = fixture(t, 1500);
    observe(0);
    const sample = observe(3700);
    setCurrentActivity(windowA, sample);
    t.after(() => setCurrentActivity(null));
    t.mock.method(Date, "now", () => sample.observedAt);
    assert.equal(getCurrentActivity().startedAt, base + 3000);
    assert.equal(sample.startedAt, base + 3000);
    assert.deepEqual(rows().map(r => r.duration), [1.5,1.5,0.7]);
    assert.deepEqual(rows().map(r => r.ended_at), [iso(1500),iso(3000),null]);
    observe(4500, { ...windowA, path: "other" });
    assert.equal(rows().length, 4);
    assert.equal(new Set(rows().map(r => r.uuid)).size, 4);
    timeline.interrupt();
    assert.equal(rows().at(-1).duration, 0);
});

test("gaps, session interruption and clock rollback never bridge unobserved time", t => {
    const { observe, timeline, rows, gaps } = fixture(t);
    observe(0);
    observe(4000);
    observe(8001);
    assert.equal(rows()[0].duration, 4);
    assert.equal(gaps()[0].missed_ms, 4001);
    observe(10001);
    timeline.interrupt();
    observe(20001);
    assert.equal(gaps()[1].missed_ms, 10000);
    assert.equal(observe(19001, windowA, 22001), null);
    assert.equal(observe(19501, windowA, 22501), null);
    observe(21001, windowA, 24001);
    observe(23001, windowA, 26001);
    timeline.interrupt();
    assert.deepEqual(rows().map(r => r.duration), [4,2,0,2]);
    assert.equal(gaps()[2].reason, "clock");
    assert.equal(gaps()[2].missed_ms, 4000);
    const intervals = rows();
    for (let i = 1; i < intervals.length; i++) assert.ok(intervals[i-1].ended_at <= intervals[i].started_at);
});

test("monotonic elapsed wins over wall jitter and forward steps break continuity", t => {
    const { observe, rows, gaps } = fixture(t);
    observe(0);
    observe(2010, windowA, 2000);
    assert.equal(rows()[0].last_observed_at, iso(2000));
    observe(80000, windowA, 4000);
    assert.equal(rows()[0].duration, 2);
    assert.equal(gaps()[0].reason, "clock");
    assert.equal(rows()[1].started_at, iso(80000));
});

test("a restart after a clock setback preserves confirmed time and waits for UTC", t => {
    const { db, observe, rows } = fixture(t);
    observe(0);
    observe(2000);
    recoverActivities(db, base - 1000);
    const restarted = createTimeline(db, settings);
    assert.equal(restarted.observe("lab", windowA, base, 0), null);
    restarted.observe("lab", windowA, base + 3000, 3000);
    assert.equal(rows()[0].duration, 2);
    assert.equal(rows()[1].started_at, iso(3000));
});

test("failed replacement rolls back both rows and the in-memory checkpoint", t => {
    const { db, observe, rows } = fixture(t);
    observe(0);
    observe(500);
    const before = rows();
    db.exec("CREATE TRIGGER fail BEFORE INSERT ON activities BEGIN SELECT raise(ABORT,'fixture'); END");
    assert.throws(() => observe(1000, { ...windowA, pid: 5 }), /fixture/);
    assert.deepEqual(rows(), before);
    db.exec("DROP TRIGGER fail");
    observe(1500);
    assert.equal(rows()[0].duration, 1.5);
});

function folder(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ems-timeline-"));
    t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
    return root;
}

test("v1 migration snapshots once and leaves delivered rows unchanged", t => {
    const root = folder(t);
    const file = path.join(root, "agent.db");
    const db = new Database(file);
    try {
        const migrate = () => runMigrations(db, file, path.join(root, "backups"));
        migrate();
        db.exec(`DROP TABLE activity_gaps; PRAGMA user_version=1;
            INSERT INTO activities(device_id,uuid,started_at,ended_at,duration,sync_status)
            VALUES ('lab','delivered','2026-01-01 00:00:00','2026-01-01 00:00:02',2,1)`);
        const sent = db.prepare("SELECT * FROM activities WHERE sync_status=1");
        const before = sent.get();
        assert.ok(fs.existsSync(migrate()));
        assert.equal(db.pragma("user_version", {simple:true}), 3);
        assert.deepEqual(sent.get(), before);
        assert.equal(migrate(), undefined);
    } finally { db.close(); }
});

test("v2 upgrade snapshots titles before redacting pending rows without assigning a scope", t => {
    const root = folder(t);
    const file = path.join(root,"agent.db");
    const db = new Database(file);
    try {
        const migrate = () => runMigrations(db,file,path.join(root,"backups"));
        migrate();
        db.exec("DROP INDEX idx_queue_scope; ALTER TABLE activities DROP COLUMN policy_id; PRAGMA user_version=2");
        const insert = db.prepare("INSERT INTO activities(device_id,uuid,window_title,sync_status) VALUES ('lab',?,'synthetic',?)");
        for (const state of [0,1,2]) insert.run(crypto.randomUUID(),state);
        const backup = new Database(migrate(),{readonly:true});
        try {
            assert.equal(backup.prepare("SELECT count(window_title) FROM activities").pluck().get(),3);
        } finally { backup.close(); }
        assert.deepEqual(db.prepare("SELECT window_title FROM activities ORDER BY sync_status").pluck().all(),[null,"synthetic",null]);
        assert.equal(db.prepare("SELECT count(policy_id) FROM activities").pluck().get(),0);
        assert.equal(migrate(),undefined);
    } finally { db.close(); }
});

test("existing v3 installs add queue indexes once and avoid history scans", t => {
    const root = folder(t);
    const file = path.join(root, "queue.db");
    const db = new Database(file);
    try {
        const migrate = () => runMigrations(db, file, path.join(root, "backups"));
        migrate();
        db.exec("DROP INDEX idx_queue_scope; DROP INDEX idx_queue_age");
        db.exec(`WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<10000)
            INSERT INTO activities(device_id,uuid,policy_id,ended_at,sync_status)
            SELECT 'lab',printf('%08x-0000-4000-8000-000000000000',i),'scope',CURRENT_TIMESTAMP,i%2 FROM n`);
        const age = "SELECT min(julianday(started_at)) FROM activities WHERE sync_status=0";
        const page = "SELECT id FROM activities WHERE sync_status=0 AND policy_id='scope' AND ended_at IS NOT NULL AND id>0 ORDER BY id LIMIT 100";
        const before = [db.prepare(age).get(),db.prepare(page).all()];
        assert.ok(fs.existsSync(migrate()));
        assert.deepEqual([db.prepare(age).get(),db.prepare(page).all()],before);
        for (const [sql,index] of [[age,"idx_queue_age"],[page,"idx_queue_scope"]]) {
            const plan = db.prepare("EXPLAIN QUERY PLAN "+sql).all().map(row=>row.detail).join(" ");
            assert.ok(plan.includes(index),plan);
            assert.doesNotMatch(plan,/TEMP B-TREE/);
        }
        assert.equal(migrate(),undefined);
    } finally { db.close(); }
});

test("forced writer termination recovers the durable WAL checkpoint", { timeout: 20000 }, async t => {
    const root = folder(t);
    const file = path.join(root, "agent.db");
    const child = spawn(process.execPath, ["--input-type=module", "-e", `
        import Database from "better-sqlite3";
        import { schema } from "./src/database/schema.js";
        import { createTimeline } from "./src/repositories/timeline.js";
        const db = new Database(process.argv[1]);
        db.pragma("journal_mode=WAL");
        db.pragma("wal_autocheckpoint=0");
        db.exec(schema);
        const timeline = createTimeline(db, ${JSON.stringify(settings)});
        for (let ms = 0; ms <= 20000; ms += 2000) timeline.observe("lab", { app:"lab" }, ${base} + ms, ms);
        console.log("committed");
        setInterval(() => {}, 10000);
    `, file], { cwd: path.resolve(import.meta.dirname,".."), windowsHide: true });
    const died = once(child, "exit");
    try {
        const ready = await Promise.race([once(child.stdout, "data"), died]);
        assert.equal(String(ready[0]).trim(), "committed");
        assert.ok(fs.statSync(file + "-wal").size > 0);
    } finally {
        child.kill("SIGKILL");
        await died;
    }
    const db = new Database(file, { fileMustExist: true });
    try {
        assert.equal(recoverActivities(db, base + 43200000).changes, 1);
        assert.equal(recoverActivities(db).changes, 0);
        assert.equal(db.prepare("SELECT duration FROM activities").pluck().get(), 20);
        assert.equal(db.pragma("integrity_check", {simple:true}), "ok");
    } finally { db.close(); }
});
