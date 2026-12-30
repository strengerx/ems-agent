import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import net from "node:net";
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { makeBatch } from "../../src/services/receipt.js";

const fleetTest = process.argv.includes("--fleet");
const browserTest = process.env.EMS_BROWSER_TEST === "true";
const root = path.resolve(import.meta.dirname,"../..");
const api = path.resolve(root,"../EMS V2");
const requireApi = createRequire(path.join(api,"package.json"));
let socket, io;
const mongoose = requireApi("mongoose");
const apiImport = name => import(pathToFileURL(path.join(api,"src",name)));
const temp = fs.mkdtempSync(path.join(os.tmpdir(),"ems-phase17-"));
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
    let previewPort;
    if (browserTest) {
        const previewProbe = net.createServer().listen(0,host);
        await once(previewProbe,"listening");
        previewPort = previewProbe.address().port;
        await new Promise(resolve => previewProbe.close(resolve));
        process.env.WSIO_CLIENT_ORIGINS = process.env.CORS_ORIGINS = "http://127.0.0.1:"+previewPort;
    }
    const uri = "mongodb://" + host + ":" + port + "/ems_receipts_" + randomBytes(8).toString("hex");
    fs.writeFileSync("empty.env","");
    Object.assign(process.env,{ NODE_ENV:"test",MONGODB_URI:uri,JWT_SECRET:randomBytes(32).toString("hex"),
        DEVICE_SECRET_MASTER_KEY:randomBytes(32).toString("hex"),EMS_DATA_DIR:path.join(temp,"data"),
        EMS_ENV_FILE:path.join(temp,"empty.env"),EMS_ALLOW_LAB_HTTP:"true",EMS_BULK_ENABLED:"true",
        LOG_LEVEL:"silent",DOTENV_CONFIG_QUIET:"true" });
    fs.mkdirSync("mongo");
    async function startMongo() {
        mongo = spawn(process.argv.slice(2).find(arg => !arg.startsWith("--")) ?? path.join(process.env.ProgramFiles,"MongoDB/Server/8.0/bin/mongod.exe"),
            [...(fleetTest ? ["--replSet","emsLab"] : []),"--dbpath",path.join(temp,"mongo"),"--bind_ip",host,"--port",String(port),"--logpath",path.join(temp,"mongo.log")],
            {windowsHide:true,stdio:"ignore"});
        await once(mongo,"spawn");
        if (fleetTest) {
            const bootstrap = new mongoose.mongo.MongoClient(uri,{directConnection:true,serverSelectionTimeoutMS:60000});
            try {
                const admin = bootstrap.db().admin();
                assert.equal((await admin.command({serverStatus:1})).pid,mongo.pid);
                await admin.command({replSetInitiate:{_id:"emsLab",members:[{_id:0,host:host+":"+port}]}});
            } finally { await bootstrap.close(); }
            process.env.EMS_SOCKET_ADAPTER = "mongo";
        }
        await mongoose.connect(uri,{serverSelectionTimeoutMS:60000,autoIndex:false});
        const storage = mongoose.connection.db;
        const status = await storage.admin().command({serverStatus:1});
        assert.equal(status.pid,mongo.pid);
        report.mongo = status.version;
        return storage;
    }
    await startMongo();
    const policy = { revision:"fixture",expiresAt:new Date(Date.now()+300000).toISOString(),
        days:[0,1,2,3,4,5,6],startMinute:0,endMinute:1440,apps:["fixture.exe"],exclude:[] };
    const key = randomBytes(32).toString("hex");
    Object.assign(process.env, { EMS_BACKUP_DIR:path.join(temp,"recovery"), EMS_ACTIVITY_POLICY_JSON:JSON.stringify(policy),
        AGENT_API_KEY:key, EMS_AGENT_API_KEY:key });
    const {default:app} = await apiImport("app.js");
    const {initSocketIO} = await apiImport("socket/index.js");
    const {default:Employee} = await apiImport("models/employee.model.js");
    const {default:Device} = await apiImport("models/device.model.js");
    const {default:Activity} = await apiImport("models/activity.model.js");
    await Promise.all(Object.values(mongoose.models).map(model => model.createIndexes()));
    listener = app.listen(0,host);
    await once(listener,"listening");
    io = await initSocketIO(listener);
    const base = "http://127.0.0.1:" + listener.address().port;
    Object.assign(process.env,{DEVICE_ACTIVITY_SYNC_URL:base+"/api/activities/bulk",
        DEVICE_HEARTBEAT_URL:base+"/api/devices/heartbeat", DEVICE_REGISTER_URL:base+"/api/devices/register"});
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
    const {getFirstDevice} = await agentImport("repositories/device.repository.js");
    const {sendDeviceHeartbeat} = await agentImport("services/device.service.js");
    const {privacy} = await agentImport("privacy/runtime.js");
    const {buildAuthHeaders} = await agentImport("services/auth.service.js");
    const http = await agentImport("utils/http-client.js");
    closeHttpAgents = http.closeHttpAgents;
    const {registerDeviceToServer} = await agentImport("services/device.service.js");
    const {syncActivitiesToServer} = await agentImport("services/activity-sync.service.js");
    const {getUnsyncedActivities,applyReceipt} = await agentImport("repositories/activity.repository.js");
    const deviceId = randomUUID();
    const admin = {name:"Admin",email:"admin@example.invalid",password:randomUUID()};
    const headers = {"Content-Type":"application/json"};
    const apiCall = async (route,options={},expected=200) => {
        const response = await fetch(base+"/api/"+route,{headers,...options});
        assert.equal(response.status,expected,route);
        return (await response.json()).data;
    };
    await apiCall("auth/bootstrap-admin",{method:"POST",body:JSON.stringify(admin)},201);
    const login = await apiCall("auth/login",{method:"POST",body:JSON.stringify({
        email:admin.email,password:admin.password})});
    headers.Authorization = "Bearer "+login.token;
    const {enrollmentToken} = await apiCall("enrollment/token",{method:"POST"});
    db.prepare("INSERT INTO device(device_id,registered) VALUES (?,0)").run(deviceId);
    await registerDeviceToServer({deviceId,enrollmentToken,hostname:"local-only"});
    const device = getFirstDevice();
    const serverId = device.service_server_id;
    assert.equal(device.registered,1);
    assert.equal((await Device.findById(serverId)).hostname,undefined);
    const unassigned = await sendDeviceHeartbeat(device);
    assert.equal(unassigned.activityAuthorization.authorized,false);
    pass("private enrollment, DPAPI, signed presence without grant");
    if (!fleetTest && !process.argv.includes("--load")) {
        const {verifyFleet}=await import("../phase34/fleet.mjs");
        await verifyFleet({apiCall,device,sendDeviceHeartbeat,pass});
    }
    const subject = await Employee.create({name:"Fixture",email:"test@example.invalid",password:randomUUID()});
    await apiCall("devices/"+serverId,{method:"PATCH",body:JSON.stringify({employeeId:subject.id})});
    const web = path.join(root,"../EMS-CLIENT-RF");
    const {useLiveDeviceStore:store} = await import(pathToFileURL(path.join(web,"src/store/useLiveDeviceStore.ts")));
    store.getState().initialize((await apiCall("devices")).data);
    const client = createRequire(path.join(web,"package.json"))("socket.io-client");
    socket = client.io(base,{auth:{token:headers.Authorization},reconnection:false});
    const waitFor = event => once(socket,event,{signal:AbortSignal.timeout(10000)});
    await waitFor("connect");
    fs.writeFileSync(path.join(config.dataDir,"privacy-policy.json"),JSON.stringify(policy));
    assert.ok(privacy.join(policy.revision));
    const ticket = privacy.request();
    const incoming = waitFor("heartbeat:update");
    const reply = await sendDeviceHeartbeat(device,{activityPolicy:ticket,metrics:{cpuPercent:17},
        storage:{pending:1,paused:false}});
    assert.ok(privacy.authorize(ticket,reply,device));
    const [event] = await incoming;
    store.getState().mergeHeartbeat(event);
    store.getState().mergeHeartbeat({...event,lastSeen:new Date(0).toISOString(),metrics:{cpuUsage:99}});
    assert.equal(store.getState().devices.get(serverId).metrics.cpuUsage,17);
    assert.equal((await apiCall("devices/"+serverId)).lastSeen,event.lastSeen);
    pass("admin assignment, grant, Socket.IO to dashboard store, stale event rejection");
    let notifications = 0;
    const unsubscribe = store.subscribe(() => notifications++);
    store.getState().mergeHeartbeats(Array.from({length:100},(_,cpuUsage)=>({...event,metrics:{cpuUsage}})));
    unsubscribe();
    assert.equal(notifications,1);
    assert.equal(store.getState().devices.get(serverId).metrics.cpuUsage,99);
    const scope = privacy.session(device).scope;
    const end = new Date(Date.now()-86400000);
    end.setHours(12,0,0,0);
    db.prepare("INSERT INTO activities(device_id,uuid,app_name,policy_id,started_at,ended_at,duration) VALUES (?,?,?,?,?,?,?)")
        .run(deviceId,randomUUID(),"fixture.exe",scope,new Date(+end-1250).toISOString(),end.toISOString(),1.25);
    const rows = getUnsyncedActivities(scope);
    const queuePlan = db.prepare("EXPLAIN QUERY PLAN SELECT id FROM activities WHERE sync_status=0 AND policy_id=? AND ended_at IS NOT NULL AND id>? ORDER BY id LIMIT 100").all(scope,0);
    assert.match(queuePlan.map(step=>step.detail).join(" "), /idx_queue_scope/);
    const destination = config.server.activitySyncUrl;
    config.server.activitySyncUrl = "http://127.0.0.1:1/api/activities/bulk";
    await assert.rejects(syncActivitiesToServer(device,rows), error => error.transient);
    assert.equal(getUnsyncedActivities(scope).length,1);
    config.server.activitySyncUrl = destination;
    await Device.updateOne({_id:serverId},{"activityGrant.until":new Date(0)});
    await assert.rejects(syncActivitiesToServer(device,rows), error => error.grantDenied === true);
    const {startActivitySyncWorker} = await agentImport("workers/activity-sync.worker.js");
    const worker = startActivitySyncWorker();
    try {
        const deadline = Date.now()+10000;
        while (worker.getStatus().state !== "backoff" && Date.now() < deadline)
            await new Promise(resolve => setTimeout(resolve,20));
        assert.equal(worker.getStatus().state,"backoff");
        assert.equal(privacy.status().state,"awaiting-heartbeat");
        assert.equal(getUnsyncedActivities(scope).length,1);
        assert.equal(getFirstDevice().registered,1);
    } finally { await worker.stop(); }
    const renewal = privacy.request();
    assert.ok(privacy.authorize(renewal,await sendDeviceHeartbeat(device,{activityPolicy:renewal}),device));
    pass("temporary grant denial and renewal with the original credential");
    const first = await syncActivitiesToServer(device,rows);
    assert.equal(first.get(rows[0].uuid),"accepted");
    // Simulate losing the first response before the local transaction commits.
    assert.equal(getUnsyncedActivities(scope).length,1);
    const retry = await syncActivitiesToServer(device,rows);
    assert.equal(retry.get(rows[0].uuid),"duplicate");
    assert.equal(applyReceipt(rows,retry),1);
    assert.equal(getUnsyncedActivities(scope).length,0);
    assert.equal(await Activity.countDocuments(),1);
    const list = (await apiCall("activities")).data;
    assert.equal(list[0].device._id,serverId);
    assert.equal(list[0].duration,1.25);
    pass("journaled receipt, lost acknowledgement, retry, SQLite reconciliation and dashboard list");
    const signed = async (url,body) => fetch(url,{method:"POST",body:JSON.stringify(body),
        headers:{"Content-Type":"application/json","X-Agent-Api-Key":key,...await buildAuthHeaders("POST",url,body)}});
    const bulk = config.server.activitySyncUrl;
    const batch = makeBatch(device,rows);
    assert.equal((await signed(bulk,{...batch,scope:"0".repeat(64)})).status,403);
    assert.equal((await signed(config.server.heartbeatUrl,{id:"other"})).status,403);
    const changed = {...rows[0],started_at:new Date(+end-1000).toISOString(),duration:1};
    assert.equal((await syncActivitiesToServer(device,[changed])).get(changed.uuid),"conflict");
    if (process.argv.includes("--load")) {
        const mixed = makeBatch(device,[rows[0],{...changed,uuid:randomUUID(),app_name:"excluded.exe"},
            {...rows[0],uuid:randomUUID()}]);
        const response = await signed(bulk,mixed);
        assert.deepEqual((await response.json()).results.map(r=>r.status),["duplicate","invalid","accepted"]);
    }
    const invalid = makeBatch(device,[{...changed,uuid:randomUUID(),app_name:"excluded.exe"}]);
    assert.equal((await (await signed(bulk,invalid)).json()).results[0].status,"invalid");
    if (fleetTest) {
        const {runFleet} = await import("../phase21/fleet.mjs");
        await runFleet({api,apiImport,agentImport,Device,base,socket,headers,pass,mongoose,subject});
    } else if (process.argv.includes("--load")) {
        const {runLoad} = await import("../phase20/load.mjs");
        await runLoad({apiImport, agentImport, Device, Activity, subject, ticket:renewal, bulk, key, rows});
    } else {
        await Employee.updateOne({_id:subject._id},{active:false});
        assert.equal((await signed(bulk,batch)).status,403);
        assert.equal(await Activity.countDocuments(),1);
        pass("wrong scope, foreign ID, UUID conflict, policy exclusion and employee deactivation");
        if (browserTest) {
            const { verifyDashboard } = await import("../phase18/browser.mjs");
            const secondBatch = await verifyDashboard({ web, base, temp, admin, Device, Employee, Activity, subject, deviceId,
                apiImport, apiCall, previewPort, pass, lab:{db,agentImport,device,privacy,getUnsyncedActivities,syncActivitiesToServer,applyReceipt}, heartbeat: details => sendDeviceHeartbeat(device,details) });
            // Browser and security fixtures share the real loopback IP budget.
            const remaining=secondBatch+61000-Date.now();
            if (remaining>0) await new Promise(resolve=>setTimeout(resolve,remaining));
        }
        const {verifyRetirement}=await import("../phase34/fleet.mjs");
        await verifyRetirement({apiCall,apiImport,Device,pass});
        const {checkAccess}=await import("../phase33/access.mjs");
        await checkAccess({api,apiCall,apiImport,pass,client,base});
        const {verifySecurity} = await import("../phase19/security.mjs");
        await verifySecurity({mongoose, base, headers, admin, serverId, deviceId, apiCall, agentImport,
            apiImport, key, getFirstDevice, buildAuthHeaders, socket, pass, db});
    }
} finally {
    socket?.disconnect();
    await io?.close();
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
