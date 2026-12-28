import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { hash, inventory, verifyEnvelope } from "./install.mjs";

const [file,digest,pin] = process.argv.slice(2);
const archive = path.resolve(file);
const lab = fs.mkdtempSync(path.join(os.tmpdir(),"ems-release-smoke-"));
const project = path.join(lab,"project");
const extracted = path.join(lab,"isolated","install");
const relocated = path.join(extracted,"dist");
const env = { EMS_PHASE00_ROOT:lab, EMS_ALLOW_LAB_HTTP:"true", NODE_ENV:"test", LOG_LEVEL:"silent",
    TEMP:lab,TMP:lab,NO_PROXY:"*",E_TOKEN:"" };
for (const k of ["SystemRoot","PATH","USERPROFILE","LOCALAPPDATA","APPDATA","ComSpec","PATHEXT"])
    if (process.env[k]) env[k] = process.env[k];
try {
    assert.equal(hash(fs.readFileSync(archive)),digest,"Archive digest mismatch");
    fs.writeFileSync(path.join(lab,".phase00"),"");
    fs.mkdirSync(extracted,{recursive:true});
    fs.mkdirSync(project);
    fs.mkdirSync(path.join(lab,"other-cwd"));
    execFileSync(path.join(process.env.SystemRoot,"System32","tar.exe"),["-xf",archive],{cwd:extracted,windowsHide:true});
    const m = verifyEnvelope(JSON.parse(fs.readFileSync(path.join(extracted,"release.json"))),pin);
    assert.equal(hash(fs.readFileSync(path.join(extracted,"install.mjs"))),m.installer);
    assert.equal(hash(fs.readFileSync(path.join(extracted,"inventory.json"))),m.inventory);
    fs.renameSync(path.join(extracted,"payload"),relocated);
    assert.equal(inventory(relocated),m.tree);
    const script = path.resolve(import.meta.dirname,"../phase00/startup.mjs");
    const checks = JSON.parse(execFileSync(process.execPath,[script],{
        cwd:project,env,windowsHide:true,encoding:"utf8",timeout:110000,
    }));
    assert.deepEqual(checks,{legacyConflict:true,freshShutdown:true,upgradeShutdown:true});
    assert.equal(inventory(relocated),m.tree);
    const report = { archiveSha256:digest,version:m.version,bundleSha256:m.bundle,checks };
    fs.writeFileSync(archive+".smoke.json",JSON.stringify(report,null,2)+"\n");
    console.log(report);
} finally {
    fs.rmSync(lab,{recursive:true,force:true,maxRetries:5});
}
