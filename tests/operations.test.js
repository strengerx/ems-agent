import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { events, recordHeartbeat, recordReceipt } from "../src/ops/events.js";
import { summarize, publish, readStatus, exportStatus } from "../src/ops/status.js";
import { pruneLogs } from "../src/ops/retention.js";

const now = Date.UTC(2026,11,28,12);
const live = { lifecycle:"running", updatedAt:now, startedAt:now-300000,
    agentVersion:"2.0.0", reportedVersion:"2.0.0", enrollment:"registered",
    lastHeartbeatAt:now-1000, participation:"authorized", observing:true, bulkEnabled:true };
function temp(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(),"ems-ops-"));
    t.after(() => fs.rmSync(root,{recursive:true,force:true,maxRetries:3}));
    return root;
}

test("operator alerts distinguish stale health, planned non-delivery and stalled eligible work", () => {
    const pending = { ...live, eligibleSince:now-120000, storage:{pending:1,held:2,queueRows:3} };
    const report = extra => summarize({...pending,...extra},now);
    assert.deepEqual(report({}).alerts,["delivery-stalled"]);
    assert.deepEqual(report({lastAcceptedUploadAt:now-100}).alerts,[]);
    assert.deepEqual(report({lastHeartbeatAt:now-60001}).alerts,["heartbeat-stale"]);
    assert.deepEqual(report({lastHeartbeatAt:null}).alerts,["heartbeat-stale"]);
    for (const participation of ["paused","off-hours","declined","expired","review-only"]) {
        const s = report({participation});
        assert.equal(s.collection,participation);
        assert.equal(s.delivery,"blocked");
        assert.deepEqual(s.alerts,[]);
    }
    assert.equal(report({bulkEnabled:false}).delivery,"disabled");
    assert.deepEqual(report({bulkEnabled:false}).alerts,[]);
    assert.deepEqual(report({eligibleSince:null}).alerts,[]);
    assert.deepEqual(report({updatedAt:now-30001}).alerts,["status-stale"]);
    assert.equal(report({updatedAt:now-30001}).collection,"unknown");
    const disk = report({storage:{paused:true,reason:"disk"}});
    assert.equal(disk.collection,"storage-paused");
    assert.equal(disk.delivery,"pending");
    assert.ok(disk.alerts.includes("disk-pause"));
});

test("operator alerts identify enrollment, migration, drift and worker failure", () => {
    const workers = {registration:{state:"backoff",failureCount:3,failures:5}};
    const status = summarize({...live,enrollment:"pending",workers},now);
    assert.equal(status.workers.registration.failures,5);
    assert.deepEqual(status.alerts,["enrollment-failed","worker-failing"]);
    assert.deepEqual(summarize({...live,lifecycle:"migration-failed"},now).alerts,["migration-failed"]);
    assert.deepEqual(summarize(live,now,"2.1.0").alerts,["version-drift"]);
    assert.deepEqual(summarize({...live,reportedVersion:"0.1.0"},now).alerts,["version-drift"]);
    assert.deepEqual(summarize({...live,enrollment:"revoked"},now).alerts,["enrollment-failed"]);
});

test("matching batch evidence is distinct from health and partial or ambiguous replies", () => {
    recordHeartbeat({success:true},false,1);
    assert.equal(events.lastHeartbeatAt,1);
    assert.equal(events.lastAuthorizedHeartbeatAt,undefined);
    recordHeartbeat({success:true},true,2);
    recordHeartbeat({success:false},false,3);
    assert.equal(events.lastAuthorizedHeartbeatAt,2);
    const batch = [{uuid:crypto.randomUUID()},{uuid:crypto.randomUUID()}];
    recordReceipt({data:{activities:batch}},batch,4);
    assert.equal(events.lastAcceptedUploadAt,4);
    for (const reply of [null,{}, {data:{activities:batch,deviceId:"other"}}, {success:false,data:{activities:batch}},
        {data:{activities:batch.slice(1)}},{data:{activities:[batch[0],batch[0]]}},
        {data:{activities:[batch[0],{...batch[1],accepted:false}]}}]) {
        recordReceipt(reply,batch,5);
        assert.equal(events.lastAcceptedUploadAt,4);
    }
    assert.ok(summarize({...live,...events},now).alerts.includes("receipt-unverified"));
});

test("status and create-only export reject arbitrary data, malformed snapshots and nested canaries", t => {
    const root = temp(t), file = path.join(root,"operator-status.json");
    const out = path.join(root,"case.json");
    const canary = "private-canary";
    assert.deepEqual(readStatus(root).alerts,["status-unavailable"]);
    publish(root,{...live,updatedAt:Date.now(),token:canary,policyRevision:"lab1",
        storage:{held:5,freeBytes:1234,reason:canary,paused:true,raw:canary},
        workers:{sync:{state:canary,failures:7,activity:canary}},response:{data:canary}});
    const raw = fs.readFileSync(file,"utf8");
    assert.ok(!raw.includes(canary));
    fs.writeFileSync(file,JSON.stringify({...JSON.parse(raw),token:canary,policyRevision:canary,
        server:{secret:canary},alerts:[canary],lastObservationAt:canary}));
    exportStatus(root,out);
    const text = fs.readFileSync(out,"utf8");
    assert.ok(!text.includes(canary));
    const report = JSON.parse(text);
    assert.equal(report.storage.held,5);
    assert.equal(report.workers.sync.failures,7);
    assert.equal(report.policyRevisionHash.length,64);
    assert.throws(() => exportStatus(root,out));
    assert.throws(() => exportStatus(root,"relative.json"));
    assert.throws(() => exportStatus(root,file));
    for (const bad of ["{","null","x".repeat(17000)]) {
        fs.writeFileSync(file,bad);
        assert.deepEqual(readStatus(root).alerts,["status-unavailable"]);
    }
});

test("production log retention prunes expired rotations and excess bytes across restarts, not neighbors", t => {
    const dir = temp(t);
    const put = (name,age,bytes) => {
        const file = path.join(dir,name);
        fs.writeFileSync(file,Buffer.alloc(bytes));
        const stamp = new Date(now-age*86400000);
        fs.utimesSync(file,stamp,stamp);
    };
    put("agent.2026-12-01.1.log",27,10);
    pruneLogs({dir,retentionDays:2,maxSizeMb:1},now);
    assert.equal(fs.existsSync(path.join(dir,"agent.2026-12-01.1.log")),false);
    put("agent.2026-12-27.1.log",1,900000);
    put("agent.2026-12-28.1.log",0,900000);
    put("agent.2026-12-28.2.log",0,900000);
    put("agent.2026-12-28.3.log",0,900000);
    put("neighbor.log",90,10);
    put("agent.2026-12-01.1.log.bak",90,10);
    pruneLogs({dir,retentionDays:3,maxSizeMb:0.75},now);
    assert.deepEqual(fs.readdirSync(dir).sort(),["agent.2026-12-01.1.log.bak","agent.2026-12-28.1.log",
        "agent.2026-12-28.2.log","agent.2026-12-28.3.log","neighbor.log"]);
});
