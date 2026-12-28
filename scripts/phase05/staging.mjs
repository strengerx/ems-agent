import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import net from "node:net";
import { spawn } from "node:child_process";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { receiptRoutes } from "./routes.mjs";
import { makeBatch } from "../../src/services/receipt.js";

const root = path.resolve(import.meta.dirname,"../..");
const api = path.resolve(root,"../EMS V2");
const requireApi = createRequire(path.join(api,"package.json"));
const express = requireApi("express");
const mongoose = requireApi("mongoose");
const apiImport = name => import(pathToFileURL(path.join(api,"src",name)));
const temp = fs.mkdtempSync(path.join(os.tmpdir(),"ems-staging-"));
const host = "127.0.0.1";
let mongo, listener, db, closeHttpAgents;
async function stopMongo() {
    if (mongo?.pid && mongoose.connection.readyState === 1) {
        const admin = mongoose.connection.db.admin();
        const status = await admin.command({serverStatus:1}).catch(() => null);
        if (status?.pid === mongo.pid) await admin.command({shutdown:1,force:true,timeoutSecs:1}).catch(()=>{});
    }
    await mongoose.disconnect();
    if (mongo?.pid && mongo.exitCode === null && !mongo.signalCode) {
        const done = once(mongo,"exit");
        const timer = setTimeout(() => mongo.kill(),5000);
        await done;
        clearTimeout(timer);
    }
}
const report = { localOnly:true, started:new Date().toISOString(), checks:[] };
const pass = name => { report.checks.push(name); console.log("Passed:",name); };
try {
    process.chdir(temp);
    // Do not load either checkout's .env, production secrets or database URI.
    for (const name of Object.keys(process.env))
        if (!/^(systemroot|path|temp|tmp|userprofile|appdata|localappdata|programfiles|comspec|pathext|windir)$/i.test(name))
            delete process.env[name];
    const probe = net.createServer().listen(0,host);
    await once(probe,"listening");
    const port = probe.address().port;
    await new Promise(resolve => probe.close(resolve));
    const uri = "mongodb://" + host + ":" + port + "/ems_receipts_" + randomBytes(8).toString("hex");
    fs.writeFileSync("empty.env","");
    Object.assign(process.env,{ NODE_ENV:"test",MONGODB_URI:uri,JWT_SECRET:randomBytes(32).toString("hex"),
        DEVICE_SECRET_MASTER_KEY:randomBytes(32).toString("hex"),EMS_DATA_DIR:path.join(temp,"data"),
        EMS_ENV_FILE:path.join(temp,"empty.env"),EMS_ALLOW_LAB_HTTP:"true",EMS_BULK_ENABLED:"true",
        LOG_LEVEL:"silent",DOTENV_CONFIG_QUIET:"true" });
    fs.mkdirSync("mongo");
    async function startMongo() {
        mongo = spawn(process.argv[2] ?? path.join(process.env.ProgramFiles,"MongoDB/Server/8.0/bin/mongod.exe"),
            ["--dbpath",path.join(temp,"mongo"),"--bind_ip",host,"--port",String(port),"--logpath",path.join(temp,"mongo.log")],
            {windowsHide:true,stdio:"ignore"});
        await once(mongo,"spawn");
        await mongoose.connect(uri,{serverSelectionTimeoutMS:20000,autoIndex:false});
        const storage = mongoose.connection.db;
        const status = await storage.admin().command({serverStatus:1});
        assert.equal(status.pid,mongo.pid);
        report.mongo = status.version;
        return storage;
    }
    let storage = await startMongo();
    const {default:verify} = await apiImport("middlewares/verifyDeviceSignature.js");
    const {default:Device} = await apiImport("models/device.model.js");
    const {createDeviceCredential,revokeDeviceCredential} = await apiImport("services/device-credential.service.js");
    const deviceId = "fixture";
    const serverId = String((await Device.create({deviceId,hostname:"fixture",username:"synthetic",
        ipAddress:host,macAddress:"00:00:00:00:00:01"}))._id);
    const issued = await createDeviceCredential(serverId);
    const peerId = String((await Device.create({deviceId:"peer",hostname:"peer",username:"other",
        ipAddress:host,macAddress:"00:00:00:00:00:02"}))._id);
    const peerSecret = await createDeviceCredential(peerId);
    const policy = { revision:"fixture",expiresAt:new Date(Date.now()+300000).toISOString(),
        days:[0,1,2,3,4,5,6],startMinute:0,endMinute:1440,apps:["fixture.exe"],exclude:[] };
    let records, routes;
    async function mount() {
        records = storage.collection("staging_activities");
        routes = await receiptRoutes({records,assignment:id => id === serverId ?
            {tenant:"alpha",subject:"synthetic",policy} :
            id === peerId ? {tenant:"beta",subject:"other",policy} : null});
    }
    await mount();
    const app = express();
    app.use(express.json({limit:"64kb"}));
    app.post("/heartbeat",verify,(req,res) => routes.heartbeat(req,res));
    let fault, last, calls = 0;
    app.post("/bulk",verify,(req,res,next) => {
        calls++;
        const mode = fault;
        fault = null;
        if (typeof mode === "number") return res.set("Retry-After","180").sendStatus(mode);
        const json = res.json.bind(res);
        res.json = body => {
            if (mode === "omit") body.results = body.results.slice(0,-1);
            last = body.results;
            if (mode === "wrong") body.batchId = randomUUID();
            if (mode !== "timeout") return json(body);
        };
        next();
    },(req,res) => routes.bulk(req,res));
    app.use((err,req,res,next) => res.status(err.statusCode || 500).json({code:err.code}));
    listener = app.listen(0,host);
    await once(listener,"listening");
    const base = "http://127.0.0.1:" + listener.address().port;
    Object.assign(process.env,{DEVICE_ACTIVITY_SYNC_URL:base+"/bulk",DEVICE_HEARTBEAT_URL:base+"/heartbeat",
        DEVICE_REGISTER_URL:base+"/unused"});
    // Mirror source only so real legacy data cannot influence or be touched by this run.
    const project = path.join(temp,"agent");
    fs.mkdirSync(project);
    fs.copyFileSync(path.join(root,"package.json"),path.join(project,"package.json"));
    fs.cpSync(path.join(root,"src"),path.join(project,"src"),{recursive:true,
        filter:file => fs.lstatSync(file).isDirectory() || file.endsWith(".js")});
    fs.symlinkSync(path.join(root,"node_modules"),path.join(project,"node_modules"),"junction");
    const agentImport = name => import(pathToFileURL(path.join(project,"src",name)));
    db = (await agentImport("database/sqlite.js")).default;
    const {default:config} = await agentImport("config/index.js");
    config.timings.networkStartupJitterMs = 0;
    const {sealDeviceSecret} = await agentImport("services/device-secret.service.js");
    const {getFirstDevice} = await agentImport("repositories/device.repository.js");
    const {sendDeviceHeartbeat} = await agentImport("services/device.service.js");
    const {privacy} = await agentImport("privacy/runtime.js");
    const {startActivitySyncWorker} = await agentImport("workers/activity-sync.worker.js");
    const {buildAuthHeaders} = await agentImport("services/auth.service.js");
    const http = await agentImport("utils/http-client.js");
    closeHttpAgents = http.closeHttpAgents;
    db.prepare("INSERT INTO device(device_id,service_server_id,registered,secret) VALUES (?,?,1,?)")
        .run(deviceId,serverId,sealDeviceSecret(issued));
    const device = getFirstDevice();
    fs.writeFileSync(path.join(config.dataDir,"privacy-policy.json"),JSON.stringify(policy));
    assert.ok(privacy.join(policy.revision));
    async function authorize() {
        const ticket = privacy.request();
        const reply = await sendDeviceHeartbeat(device,{activityPolicy:ticket});
        assert.ok(privacy.authorize(ticket,reply,device));
    }
    await authorize();
    const scope = privacy.session(device).scope;
    const insert = db.prepare("INSERT INTO activities(device_id,uuid,app_name,policy_id,started_at,ended_at,duration) VALUES (?,?,?,?,?,?,?)");
    const end = new Date(Date.now()-86400000);
    end.setHours(12,0,0,0);
    function enqueue(duration = 1.25) {
        const uuid = randomUUID();
        insert.run(deviceId,uuid,"fixture.exe",scope,new Date(+end-1250).toISOString(),end.toISOString(),duration);
        return uuid;
    }
    const counts = () => [1,2,0].map(n => db.prepare("SELECT count(*) FROM activities WHERE sync_status=?").pluck().get(n));
    const send = async body => http.postWithRetry(base+"/bulk",body,{singleAttempt:true,
        headers:await buildAuthHeaders("POST",base+"/bulk",body)});
    async function cycle(mode) {
        fault = mode;
        const worker = startActivitySyncWorker();
        try {
            for (let i=0;i<2000;i++) {
                const state = worker.getStatus();
                if (state.lastRun && !state.isRunning) return state;
                await delay(10);
            }
            throw Error("Worker timeout");
        } finally { await worker.stop(); }
    }
    for (let i=0;i<100;i++) enqueue(i === 98 ? 2 : 1.25);
    const first = db.prepare("SELECT * FROM activities WHERE id=1").get();
    const seed = makeBatch(device,[first]);
    // Authenticate the second tenant and obtain its own grant, then check the first
    // tenant's envelope cannot be submitted with that valid identity.
    const switchFixture = db.prepare("UPDATE device SET device_id=?,service_server_id=?,secret=?");
    switchFixture.run("peer",peerId,sealDeviceSecret(peerSecret));
    const peerReply = await sendDeviceHeartbeat(getFirstDevice(),{activityPolicy:privacy.request()});
    assert.equal(peerReply.activityAuthorization.serverId,peerId);
    await assert.rejects(send(seed),{status:403});
    switchFixture.run(deviceId,serverId,sealDeviceSecret(issued));
    pass("two authenticated tenants cannot exchange batches");
    await assert.rejects(send({...seed,activities:[{...seed.activities[0],deviceId:"peer"}]}),{status:403});
    await assert.rejects(send({...seed,scope:"another-tenant"}),{status:403});
    assert.equal(await records.countDocuments(),0);
    assert.equal((await send(seed)).data.results[0].status,"accepted");
    const changed = makeBatch(device,[{...first,duration:1,started_at:new Date(+end-1000).toISOString()}]);
    assert.equal((await send(changed)).data.results[0].status,"conflict");
    pass("signed heartbeat, identity binding and conflicting UUID");
    await cycle("omit");
    assert.deepEqual(counts(),[98,1,1]);
    assert.deepEqual(["accepted","duplicate","invalid"].map(s => last.filter(r => r.status === s).length),[97,1,1]);
    report.firstBatch = {delivered:98,held:1,pending:1};
    pass("97 accepted + 1 identical duplicate + 1 rejected + 1 omitted");
    await stopMongo();
    storage = await startMongo();
    await mount();
    assert.equal(await records.countDocuments(),99);
    await assert.rejects(send(seed),{status:403});
    await authorize();
    await cycle();
    assert.equal(last[0].status,"duplicate");
    pass("database restart, new grant and duplicate reconciliation");
    assert.deepEqual(counts(),[99,1,0]);
    for (const mode of ["wrong",429,500,"timeout"]) {
        await authorize();
        enqueue();
        const before = calls;
        const result = await cycle(mode);
        assert.equal(result.state,"backoff");
        assert.equal(calls,before+1);
        assert.equal(counts()[2],1);
        if (mode === 429) assert.ok(result.nextDelayMs >= 180000);
        if (mode === "timeout" || mode === "wrong") assert.equal(await records.countDocuments(),counts()[0]+1);
        await authorize();
        await cycle();
        assert.equal(counts()[2],0);
        if (mode === "timeout" || mode === "wrong") assert.equal(last[0].status,"duplicate");
        pass("retry after " + mode);
    }
    enqueue(); enqueue();
    const before = calls;
    await cycle(413);
    assert.equal(calls,before+3);
    assert.equal(counts()[2],0);
    pass("413 split into fresh signed requests");
    const ids = db.prepare("SELECT uuid FROM activities WHERE sync_status=1 ORDER BY uuid").pluck().all();
    const persisted = await records.find({tenant:"alpha",serverId}).sort({uuid:1}).toArray();
    assert.deepEqual(ids,persisted.map(r=>r.uuid));
    report.matched = ids.length;
    pass("SQLite and MongoDB UUID equality");
    enqueue();
    assert.equal((await cycle(403)).state,"repair");
    assert.equal(counts()[2],1);
    // Simulate explicit issuer repair of this synthetic identity only.
    db.exec("UPDATE device SET registered=1");
    assert.ok(privacy.join(policy.revision));
    await authorize();
    await revokeDeviceCredential(serverId);
    assert.equal((await cycle()).state,"repair");
    assert.equal(counts()[2],1);
    assert.equal(await records.countDocuments(),ids.length);
    pass("403 and revoked credential 401 preserve pending rows");
    const hash = createHash("sha256");
    for (const file of ["scripts/phase05/staging.mjs","scripts/phase05/routes.mjs","src/services/receipt.js",
        "src/workers/activity-sync.worker.js","src/services/activity-sync.service.js","src/repositories/activity.repository.js",
        "../EMS V2/src/middlewares/verifyDeviceSignature.js","../EMS V2/src/services/device-credential.service.js"])
        hash.update(fs.readFileSync(path.resolve(root,file)));
    report.sourceSha256 = hash.digest("hex");
    fs.mkdirSync(path.join(root,"output/phase05"),{recursive:true});
    fs.writeFileSync(path.join(root,"output/phase05/staging.json"),JSON.stringify(report,null,2)+"\n");
} finally {
    closeHttpAgents?.();
    db?.close();
    listener?.closeAllConnections();
    listener?.close();
    await stopMongo();
    process.chdir(root);
    const modules = path.join(temp,"agent","node_modules");
    if (fs.lstatSync(modules,{throwIfNoEntry:false})?.isSymbolicLink()) fs.unlinkSync(modules);
    fs.rmSync(temp,{recursive:true,force:true,maxRetries:5});
}
