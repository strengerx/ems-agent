import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";
import { spawn, spawnSync } from "node:child_process";
import Database from "better-sqlite3";
import { schema } from "../src/database/schema.js";
import { runMigrations } from "../src/database/migrations.js";
import { recover } from "../src/database/recovery.js";
import { checkIntegrity, verifyBackup } from "../src/database/snapshot.js";
import { runIfDue, pruneOldBackups } from "../src/database/housekeeping.js";
import { purgeSyncedActivitiesOlderThan, purgeSyncedSnapshotsOlderThan } from "../src/repositories/retention.repository.js";

const uuid = "550e8400-e29b-41d4-a716-446655440000";
function legacy(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ems-recovery-"));
    const file = path.join(root, "agent.db");
    const db = new Database(file);
    t.after(() => {
        if (db.open) db.close();
        fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
    });
    db.pragma("journal_mode=WAL");
    db.pragma("wal_autocheckpoint=0");
    db.exec(schema);
    db.exec("ALTER TABLE device DROP COLUMN secret; ALTER TABLE activities DROP COLUMN last_observed_at");
    db.pragma("wal_checkpoint(TRUNCATE)");
    db.exec(`
        INSERT INTO device(id,device_id,registered,service_server_id) VALUES (1,'lab',1,'server');
        INSERT INTO system_info(payload) VALUES ('{"enrollmentToken":"canary","cpu":{"brand":"lab","token":"canary"}}');
        INSERT INTO system_snapshots(payload) VALUES ('{"secret":"canary"}');
        INSERT INTO activities(device_id,uuid,started_at,ended_at)
            VALUES ('lab','${uuid}','2026-10-01 12:00:00','2026-10-01 12:00:01');
    `);
    return { root, file, db, migrate: () => runMigrations(db, file, path.join(root, "backups")) };
}

test("WAL-only rows survive snapshot before credential cleanup; quarantine preserves IDs", t => {
    const { db, file, migrate } = legacy(t);
    db.exec("INSERT INTO activities(device_id,uuid) VALUES ('other','bad'),('lab','invalid')");
    assert.ok(fs.statSync(file + "-wal").size > 0);
    const backup = migrate();
    verifyBackup(backup);
    const original = new Database(backup, { readonly: true });
    try {
        assert.equal(original.pragma("user_version", { simple: true }), 0);
        assert.match(original.prepare("SELECT payload FROM system_info").pluck().get(), /canary/);
        assert.equal(original.prepare("SELECT uuid FROM activities ORDER BY id").pluck().get(), uuid);
        assert.equal(original.prepare("SELECT count(*) FROM activities").pluck().get(), 3);
    } finally { original.close(); }
    for (const table of ["system_info","system_snapshots"]) {
        assert.doesNotMatch(db.prepare("SELECT payload FROM " + table).pluck().get(), /canary/);
    }
    assert.deepEqual(db.prepare("SELECT registered,secret FROM device").get(), { registered: 2, secret: null });
    assert.deepEqual(db.prepare("SELECT sync_status,quarantine_reason FROM activities ORDER BY id").raw().all(),
        [[0,null],[2,"identity"],[2,"uuid"]]);
    assert.equal(db.prepare("SELECT started_at FROM activities WHERE id=1").pluck().get(), "2026-10-01T12:00:00.000Z");
    assert.equal(migrate(), undefined);
    assert.throws(() => db.prepare("INSERT INTO activities(device_id,uuid) VALUES ('lab',?)").run(uuid), /UNIQUE/);
});

test("duplicate IDs or interrupted cleanup roll back DDL, data and version", t => {
    for (const [sql, reason] of [
        ["INSERT INTO activities(device_id,uuid) SELECT device_id,uuid FROM activities", /Duplicate activity UUID groups: 1/],
        ["CREATE TRIGGER interrupt BEFORE UPDATE ON system_snapshots BEGIN SELECT RAISE(ABORT,'interrupted'); END", /interrupted/],
    ]) {
        const { db, migrate } = legacy(t);
        db.exec(sql);
        assert.throws(migrate, reason);
        assert.equal(db.pragma("user_version", { simple: true }), 0);
        assert.equal(db.pragma("table_info(device)").some(c => c.name === "secret"), false);
        assert.match(db.prepare("SELECT payload FROM system_info").pluck().get(), /canary/);
        assert.equal(db.prepare("SELECT count(*) FROM activities").pluck().get(), sql.startsWith("INSERT") ? 2 : 1);
    }
});

test("full disk, unavailable backup directory and newer version block migration", t => {
    const { db, root, migrate } = legacy(t);
    const space = t.mock.method(fs, "statfsSync", () => ({ bavail: 0, bsize: 4096 }));
    assert.throws(migrate, /Insufficient/);
    space.mock.restore();
    fs.rmdirSync(path.join(root, "backups"));
    fs.writeFileSync(path.join(root, "backups"), "occupied");
    assert.throws(migrate, /EEXIST/);
    assert.equal(db.pragma("user_version", { simple: true }), 0);
    db.pragma("user_version=99");
    assert.throws(migrate, /newer agent/);
});

test("pruning spares neighbors, rejects corrupted pairs and invalid SQLite", async t => {
    const { root, migrate, file } = legacy(t);
    const backup = migrate();
    const other = path.join(root, "backups", "agent.db.2000-01-01T00-00-00-000Z.bak");
    fs.writeFileSync(other, "unrelated");
    const second = recover("--snapshot", file, root);
    fs.appendFileSync(second, "damage");
    for (const f of [backup, second, other]) fs.utimesSync(f, 1, 1);
    assert.equal(await pruneOldBackups(root, 30), 1);
    assert.ok(!fs.existsSync(backup) && !fs.existsSync(backup + ".sha256"));
    assert.equal(fs.readFileSync(other, "utf8"), "unrelated");
    const target = path.join(root, "restore");
    fs.mkdirSync(target);
    assert.throws(() => recover("--restore", second, target), /checksum/);
    assert.throws(() => recover("--snapshot", other, root), /not a database/);
    assert.deepEqual(fs.readdirSync(target), []);
});

test("UTC retention preserves exact cutoff, newer, pending, held and invalid rows", t => {
    const { db } = legacy(t);
    const cutoff = "2026-10-01T12:00:00.001Z";
    for (const [table, field, purge] of [
        ["activities", "ended_at", purgeSyncedActivitiesOlderThan],
        ["system_snapshots", "created_at", purgeSyncedSnapshotsOlderThan],
    ]) {
        db.exec("DELETE FROM " + table);
        const columns = table === "activities" ? "device_id,uuid" : "device_id,payload";
        const insert = db.prepare(`INSERT INTO ${table}(${columns},sync_status,${field}) VALUES ('lab','test',?,?)`);
        for (const time of ["2026-10-01 12:00:00",cutoff,"2026-10-01 12:00:00.002","invalid"]) insert.run(1,time);
        for (const status of [0,2]) insert.run(status,"2020-01-01");
        assert.equal(purge(db, cutoff).changes, 1);
        assert.deepEqual(db.prepare(`SELECT ${field} FROM ${table} ORDER BY id`).pluck().all(),
            [cutoff,"2026-10-01 12:00:00.002","invalid","2020-01-01","2020-01-01"]);
    }
});

test("maintenance deadlines survive restart and failed jobs remain due", t => {
    const { db, file } = legacy(t);
    runIfDue(db, "vacuum", 1000, assert.fail, 1000, true);
    db.close();
    const next = new Database(file);
    try {
        assert.equal(runIfDue(next, "vacuum", 1000, assert.fail, 1999), 1);
        assert.throws(() => runIfDue(next, "vacuum", 1000, () => { throw Error("busy"); }, 2000), /busy/);
        let calls = 0;
        runIfDue(next, "vacuum", 1000, () => calls++, 2001);
        assert.equal(calls, 1);
    } finally { next.close(); }
});

test("CLI restores to empty private storage; offline startup cannot connect or re-enroll", async t => {
    const { migrate } = legacy(t);
    const backup = migrate();
    const project = path.resolve(import.meta.dirname, "..");
    const sandbox = fs.mkdtempSync(path.join(project, ".lab-recovery-"));
    const cwd = path.join(sandbox, "app");
    const target = path.join(sandbox, "data");
    t.after(() => {
        fs.rmSync(sandbox, { recursive: true, force: true, maxRetries: 4 });
    });
    fs.cpSync(path.join(project,"src"), path.join(cwd,"src"), { recursive: true,
        filter: file => fs.lstatSync(file).isDirectory() || file.endsWith(".js") });
    fs.mkdirSync(path.join(cwd, "scripts"));
    for (const name of ["index.js","package.json","package-lock.json",".nvmrc","scripts/build.js"]) fs.copyFileSync(path.join(project,name),path.join(cwd,name));
    const env = { ...process.env, EMS_DATA_DIR: target, NODE_ENV: "test", EMS_ALLOW_LAB_HTTP: "true",
        LOG_DIR: "logs", LOG_LEVEL: "silent", E_TOKEN: "synthetic", EMS_ALLOWED_ORIGINS: "",
        DEVICE_REGISTER_URL: "http://127.0.0.1:1/register", DEVICE_HEARTBEAT_URL: "http://127.0.0.1:1/heartbeat",
        DEVICE_ACTIVITY_SYNC_URL: "http://127.0.0.1:1/bulk" };
    delete env.EMS_ENV_FILE;
    const run = (...args) => spawnSync(process.execPath, args, { cwd, env, encoding: "utf8", timeout: 20000 });
    const build = run("scripts/build.js");
    assert.equal(build.status, 0, build.stderr);
    // Hold the exact same guard as startup, then simulate abrupt process death.
    const preflight = run("dist/index.js", "--check");
    assert.equal(preflight.status, 0, preflight.stderr);
    const owner = spawn(process.execPath, ["--input-type=module","-e", `
        import { acquireInstance } from "./src/config/instance.js";
        acquireInstance(process.env.EMS_DATA_DIR);
        console.log("locked");
        setInterval(() => {}, 10000);
    `], { cwd, env, windowsHide: true });
    const died = once(owner, "exit");
    try {
        const ready = await Promise.race([once(owner.stdout, "data"), died]);
        assert.equal(String(ready[0]).trim(), "locked");
        const empty = run("dist/index.js","--status");
        assert.equal(empty.status,2,empty.stderr);
        assert.deepEqual(JSON.parse(empty.stdout).alerts,["status-unavailable"]);
        for (const args of [[], ["--restore",backup]]) {
            const duplicate = run("dist/index.js", ...args);
            assert.equal(duplicate.status, 1, duplicate.stderr);
            assert.match(duplicate.stderr, /in use or inaccessible/);
            assert.equal(fs.existsSync(path.join(target,"agent.db")), false);
            assert.deepEqual(fs.readdirSync(path.join(target,"backups")), []);
        }
    } finally {
        owner.kill("SIGKILL");
        await died;
    }
    const result = run("dist/index.js","--restore",backup);
    assert.equal(result.status, 0, result.stderr);
    assert.match(run("dist/index.js","--restore",backup).stderr, /empty data directory/);
    const start = run("--input-type=module","-e",`
        import net from "node:net";
        net.Socket.prototype.connect = () => process.exit(70);
        await import("./dist/index.js");
        if (!process.listenerCount("SIGINT")) process.exit(71);
        const { spawnSync } = await import("node:child_process");
        const live = spawnSync(process.execPath,["dist/index.js","--status"],{encoding:"utf8",windowsHide:true,timeout:10000});
        if (live.status !== 2 || JSON.parse(live.stdout).lifecycle !== "running" ||
            !JSON.parse(live.stdout).alerts.includes("enrollment-failed")) process.exit(72);
        setTimeout(() => process.emit("SIGINT"), 350);
    `);
    assert.equal(start.status, 0, start.stderr);
    const status = run("dist/index.js","--status");
    assert.equal(status.status,0,status.stderr);
    const snapshot = JSON.parse(status.stdout);
    assert.equal(snapshot.lifecycle,"stopped");
    assert.equal(snapshot.enrollment,"repair");
    assert.equal(snapshot.storage.pending,1);
    const diagnostic = path.join(sandbox,"support.json");
    const exported = run("dist/index.js","--diagnostics",diagnostic);
    assert.equal(exported.status,0,exported.stderr);
    const text = fs.readFileSync(diagnostic,"utf8");
    for (const secret of [uuid,"canary","synthetic","server","agent.db"]) assert.ok(!text.includes(secret));
    const copy = new Database(path.join(target, "agent.db"), { readonly: true });
    try {
        checkIntegrity(copy);
        assert.deepEqual(copy.prepare("SELECT device_id,service_server_id,registered FROM device").raw().all(), [["lab","server",2]]);
        assert.deepEqual(copy.prepare("SELECT uuid,sync_status FROM activities").raw().all(), [[uuid,0]]);
        for (const table of ["system_info","system_snapshots"]) assert.equal(copy.prepare("SELECT count(*) FROM " + table).pluck().get(),1);
    } finally { copy.close(); }
    const newer = new Database(path.join(target,"agent.db"));
    newer.pragma("user_version=9999");
    newer.close();
    assert.equal(run("dist/index.js").status,1);
    const failed = run("dist/index.js","--status");
    assert.equal(failed.status,2);
    assert.deepEqual(JSON.parse(failed.stdout).alerts,["migration-failed"]);
});

test("current-version restores block enrolled and pending identities and preserve revocation", t => {
    const { db, root, file, migrate } = legacy(t);
    migrate();
    for (const state of [0,1,3]) {
        db.prepare("UPDATE device SET registered=?,secret=?,service_server_id=?")
            .run(state, state ? "user-v1:synthetic" : null, state ? "server" : null);
        const backup = recover("--snapshot", file, root);
        const target = path.join(root, "restored-" + state);
        fs.mkdirSync(target);
        recover("--restore", backup, target);
        const copy = new Database(path.join(target, "agent.db"), { readonly: true });
        try {
            assert.equal(copy.prepare("SELECT registered FROM device").pluck().get(), state === 3 ? 3 : 2);
            assert.equal(db.prepare("SELECT registered FROM device").pluck().get(), state);
        } finally { copy.close(); }
    }
});
