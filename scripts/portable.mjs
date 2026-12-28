import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { suitePassed } from "./phase00/reporter.mjs";

const files = ["config", "fleet", "receipt", "release", "operations", "performance", "privacy", "evidence", "portability", "http-client", "retention-and-network"]
    .map(name => name + ".test.js");
const report = {
    suite:"portable", platform:process.platform, node:process.version, status:"incomplete",
    lockSha256:createHash("sha256").update(fs.readFileSync("package-lock.json")).digest("hex"),
};
fs.mkdirSync("output",{recursive:true});
const root = fs.mkdtempSync(path.join(os.tmpdir(),"ems-portable-"));
try {
    const settings = path.join(root,"empty.env");
    fs.writeFileSync(settings,"");
    const result = spawnSync(process.execPath, ["--test","--test-reporter=./scripts/phase00/reporter.mjs",
        ...files.map(file => "tests/" + file)], { encoding:"utf8", windowsHide:true, timeout:120000,
        env:{ SystemRoot:process.env.SystemRoot, EMS_ENV_FILE:settings, EMS_DATA_DIR:path.join(root,"data"),
            NODE_ENV:"test", LOG_LEVEL:"silent", EMS_ALLOW_LAB_HTTP:"true" } });
    if (result.error) throw result.error;
    report.tests = { ...JSON.parse(result.stdout), exit:result.status };
    report.tests.pass = suitePassed(report.tests,files);
    report.status = "completed";
    if (!report.tests.pass) process.exitCode = 1;
} catch {
    process.exitCode = 2;
} finally {
    fs.rmSync(root,{recursive:true,force:true,maxRetries:3});
    const json = JSON.stringify(report,null,2);
    fs.writeFileSync("output/portable.json",json + "\n");
    console.log(json);
}
