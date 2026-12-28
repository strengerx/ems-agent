import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { checkLegacyStorage } from "../src/config/storage.js";

function lab(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ems-portability-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
    return dir;
}

test("legacy paths and their WALs block startup without copying or merging", t => {
    const dir = lab(t);
    const root = path.join(dir, "install", "dist");
    const target = path.join(dir, "private");
    fs.mkdirSync(path.join(root, "src"), { recursive: true });
    fs.mkdirSync(target);
    fs.writeFileSync(path.join(target, "agent.db"), "existing");
    for (const name of ["agent.db", "src/agent.db", "../agent.db-wal", "../../agent.db"]) {
        const old = path.join(root, name);
        fs.writeFileSync(old, "legacy");
        assert.throws(() => checkLegacyStorage(root, target, true), /Legacy storage/);
        assert.equal(fs.readFileSync(old, "utf8"), "legacy");
        assert.equal(fs.readFileSync(path.join(target, "agent.db"), "utf8"), "existing");
        fs.unlinkSync(old);
    }
    assert.doesNotThrow(() => checkLegacyStorage(root, target, true));
});

test("configuration is independent of cwd and invalid inputs cannot initialize storage", t => {
    const dir = lab(t);
    const settings = path.join(dir, "settings.env");
    fs.writeFileSync(settings, "AGENT_VERSION=fixture\n");
    fs.writeFileSync(path.join(dir, ".env"), "AGENT_VERSION=wrong\n");
    const file = pathToFileURL(path.resolve(import.meta.dirname, "../src/config/index.js")).href;
    const run = extra => spawnSync(process.execPath, ["--input-type=module", "-e",
        `import config, {validateConfig} from '${file}';validateConfig();console.log(config.agentVersion)`],
    { cwd: dir, windowsHide: true, encoding: "utf8", env: {
        SystemRoot: process.env.SystemRoot, NODE_ENV: "test", EMS_ALLOW_LAB_HTTP: "true",
        EMS_ENV_FILE: settings, EMS_DATA_DIR: path.join(dir, "data"), ...extra,
    } });
    assert.equal(run({}).stdout.trim(), "fixture");
    for (const extra of [
        { EMS_DATA_DIR: "relative" }, { EMS_ENV_FILE: "relative" }, { LOG_DIR: "../outside" },
        { LOG_MAX_SIZE_MB: "NaN" }, { ACTIVITY_RETENTION_DAYS: "-1" },
        { WAL_CHECKPOINT_INTERVAL_MS: "0" }, { MAINTENANCE_INTERVAL_MS: "2147483648" },
        { OFFLINE_FAILURE_THRESHOLD: "1.5" },
    ]) assert.equal(run(extra).status, 1, JSON.stringify(extra));
    assert.equal(fs.existsSync(path.join(dir, "data")), false);
});
