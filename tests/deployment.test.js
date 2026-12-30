import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createUpdater } from "../src/workers/updater.js";
import { createPrivacy } from "../src/privacy/policy.js";
import { handleChoice } from "../src/privacy/tray.js";

function workspace(t) {
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),"ems-deployment-"));
    t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
    return dir;
}
test("managed updates require cache, approval stability and explicit rollback",t=>{
    const dir=workspace(t);
    const config={agentVersion:"2.1.0",dataDir:dir};
    const env={EMS_MSI_LAUNCH:"1",ProgramData:dir,EMS_MSI_PIN:"test"};
    let stopped=false;
    const u=createUpdater(config,()=>stopped=true,env);
    const update={version:"2.0.0",sha256:"a".repeat(64),rollback:false,revision:1};
    const send=()=>u.receive({success:true,update,agentConfig:{revision:4}});
    send();assert.equal(u.status().state,"blocked");
    update.rollback=true;
    send();assert.equal(u.status().state,"waiting-cache");
    fs.mkdirSync(path.join(dir,"EMS/Packages"),{recursive:true});
    fs.writeFileSync(path.join(dir,"EMS/Packages",update.sha256+".msi"),"fixture");
    send();assert.equal(stopped,false);
    u.receive({success:true,update:null});
    send();assert.equal(stopped,false);
    send();assert.ok(stopped);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir,"update-request.json"))).version,"2.0.0");
});
test("remember is scoped, explicit, interactive and cannot restore a live grant",{skip:process.platform!=="win32"},async t=>{
    const {participationMemory}=await import("../src/privacy/remember.js");
    const dir=workspace(t);
    const d={registered:1,device_id:"local",service_server_id:"server"};
    const policy={revision:"v1",apps:["sample.exe"],exclude:[],days:[0,1,2,3,4,5,6],
        startMinute:0,endMinute:1440,expiresAt:"2099-01-01T00:00:00Z"};
    const key="1".repeat(64);
    const load=()=>participationMemory(dir,"https://ems");
    let p=createPrivacy(()=>policy),m=load();
    const remember=()=>handleChoice("remember "+p.status().policy.hash,p,()=>true,()=>{},m);
    remember();assert.equal(p.request(),null);
    m.receive(key,d,p);remember();assert.ok(p.request());
    p=createPrivacy(()=>policy);m=load();
    assert.equal(m.restore(p,()=>true),false);
    m.receive(key,d,p);assert.equal(m.restore(p,()=>false),false);
    assert.ok(m.restore(p,()=>true));assert.equal(p.session(d),null);
    assert.equal(p.status().state,"awaiting-heartbeat");
    handleChoice("pause",p,()=>false,()=>{},m);
    m=load();m.receive(key,d,p);assert.equal(m.remembered(),false);
    remember();m.receive("2".repeat(64),d,p);
    assert.equal(p.request(),null);assert.equal(m.remembered(),false);
    remember();policy.live=true;m.receive("2".repeat(64),d,p);
    assert.equal(m.remembered(),false);
});
