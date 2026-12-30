import "./guard.mjs";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { SCHEMA_VERSION } from "../../src/database/migrations.js";

// Exercise the relocated entry point without an enrollment token or any
// connection. A Windows child.kill("SIGINT") would terminate, not drain.
function exerciseStartup(results) {
    const env = process.env;
    const cwd = path.join(env.EMS_PHASE00_ROOT,"other-cwd");
    const relocated = path.join(env.EMS_PHASE00_ROOT,"isolated","install","dist");
    const run = (args,options) => spawnSync(process.execPath,args,{
        encoding:"utf8",windowsHide:true,...options,
    });
    const entry = path.join(relocated, "index.js");
    const Database = createRequire(entry)("better-sqlite3");
    const root = path.join(cwd, "private");
    const file = path.join(root, "agent.db");
    const options = { cwd, timeout:30000, env:{ ...env, EMS_DATA_DIR:root, E_TOKEN:"" } };
    const boot = () => run(["--input-type=module", "-e", `
        import net from "node:net";
        net.Socket.prototype.connect = () => process.exit(70);
        await import(${JSON.stringify(pathToFileURL(entry).href)});
        if (!process.listenerCount("SIGINT")) process.exit(71);
        setTimeout(() => process.emit("SIGINT"), 400);
    `], options);
    function inspect(check) {
        assert.equal(fs.existsSync(file + "-wal"), false);
        const db = new Database(file, { fileMustExist:true });
        try {
            assert.equal(db.pragma("integrity_check", {simple:true}), "ok");
            assert.equal(db.pragma("user_version", {simple:true}), SCHEMA_VERSION);
            assert.equal(db.prepare("SELECT count(*) FROM device").pluck().get(),1);
            check(db);
        } finally { db.close(); }
    }
    results.legacyConflict = false;
    const legacy = path.join(relocated, "agent.db-wal");
    fs.writeFileSync(legacy, "fixture", { flag:"wx" });
    const blocked = run([entry,"--check"],options);
    assert.equal(blocked.status,1);
    assert.match(blocked.stderr,/Legacy storage/);
    assert.equal(fs.existsSync(file),false);
    assert.equal(fs.readFileSync(legacy,"utf8"),"fixture");
    fs.unlinkSync(legacy);
    results.legacyConflict = true;

    results.freshShutdown = false;
    assert.equal(boot().status,0);
    let identity;
    inspect(db => {
        identity = db.prepare("SELECT device_id FROM device WHERE registered=0").pluck().get();
        assert.ok(identity);
        assert.equal(db.prepare("SELECT count(*) FROM activities").pluck().get(),0);
        // Recreate the older schema without leaving an index on the removed column.
        db.exec("DROP INDEX idx_queue_scope; ALTER TABLE activities DROP COLUMN policy_id; PRAGMA user_version=2");
        db.prepare("INSERT INTO activities(device_id,uuid,window_title,started_at,ended_at) VALUES (?,?,'fixture',?,?)")
            .run(identity, crypto.randomUUID(), "2026-01-01T00:00:00Z", "2026-01-01T00:00:01Z");
    });
    results.freshShutdown = true;
    results.upgradeShutdown = false;
    const backups = () => fs.readdirSync(path.join(root,"backups")).filter(x => x.endsWith(".bak")).length;
    const before = backups();
    assert.equal(boot().status,0);
    assert.equal(backups(),before+1);
    inspect(db => {
        assert.deepEqual(db.pragma("index_info(idx_queue_scope)").map(column => column.name), ["policy_id", "id"]);
        assert.equal(db.prepare("SELECT device_id FROM device").pluck().get(),identity);
        assert.deepEqual(db.prepare("SELECT device_id,window_title,policy_id,sync_status FROM activities").raw().all(),
            [[identity,null,null,0]]);
    });
    results.upgradeShutdown = true;
}

const results = {};
try {
    exerciseStartup(results);
} catch {
    process.exitCode = 1;
} finally {
    console.log(JSON.stringify(results));
}
