import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import assert from "node:assert/strict";
import { formatBytes } from "../src/utils/helpers.js";

test("formatBytes formats zero", () => {
    assert.equal(formatBytes(0), "0 B");
});

test("formatBytes formats kilobytes", () => {
    assert.equal(formatBytes(2048), "2.00 KB");
});

test("formatBytes formats gigabytes", () => {
    assert.equal(formatBytes(2 * 1024 ** 3), "2.00 GB");
});

test("validateConfig enforces queue, retention, timing, transport and bulk boundaries before storage", t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(),"ems-config-"));
    t.after(() => fs.rmSync(root,{recursive:true,force:true,maxRetries:3}));
    const settings = path.join(root,"empty.env");
    fs.writeFileSync(settings,"");
    const data = path.join(root,"data");
    const moduleUrl = new URL("../src/config/index.js",import.meta.url).href;
    const check = extra => spawnSync(process.execPath,["--input-type=module","-e",
        "import config,{validateConfig} from " + JSON.stringify(moduleUrl) +
        ";validateConfig();console.log(JSON.stringify([config.bulkEnabled,config.queueByteLimit]))"],
        {cwd:root,windowsHide:true,encoding:"utf8",timeout:10000,env:{
            SystemRoot:process.env.SystemRoot,EMS_ENV_FILE:settings,EMS_DATA_DIR:data,
            NODE_ENV:"test",EMS_ALLOW_LAB_HTTP:"true",...extra,
        }});
    assert.deepEqual(JSON.parse(check({}).stdout),[false,8388608]);
    assert.deepEqual(JSON.parse(check({ EMS_QUEUE_MAX_BYTES:"1024",EMS_BULK_ENABLED:"true",
        ACTIVITY_SEGMENT_MS:"1000",LOG_RETENTION_DAYS:"36500" }).stdout),[true,1024]);
    const production = {NODE_ENV:"production",EMS_ALLOWED_ORIGINS:"https://lab.invalid",
        DEVICE_REGISTER_URL:"https://lab.invalid/register",DEVICE_HEARTBEAT_URL:"https://lab.invalid/health",
        DEVICE_ACTIVITY_SYNC_URL:"https://lab.invalid/bulk"};
    assert.equal(check(production).status,0);
    for (const [extra,expected] of [
        [{EMS_BULK_ENABLED:"1"},/EMS_BULK_ENABLED/],
        [{EMS_QUEUE_MAX_BYTES:"1023"},/EMS_QUEUE_MAX_BYTES/],
        [{ACTIVITY_SEGMENT_MS:"999"},/activitySegmentIntervalMs/],
        [{SNAPSHOT_RETENTION_DAYS:"36501"},/snapshotRetentionDays/],
        [{MIGRATION_BACKUP_RETENTION_DAYS:"0"},/migrationBackupRetentionDays/],
        [{NODE_ENV:"production"},/approved HTTPS/],
        [{...production,DEVICE_ACTIVITY_SYNC_URL:"https://other.invalid/bulk"},/approved HTTPS/],
        [{...production,DEVICE_HEARTBEAT_URL:"https://lab.invalid/?private"},/credentials, query/],
    ]) {
        const result = check(extra);
        assert.equal(result.status,1);
        assert.match(result.stderr,expected);
    }
    assert.equal(fs.existsSync(data),false);
});
