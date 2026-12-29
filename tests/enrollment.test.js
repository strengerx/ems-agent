import crypto from "node:crypto";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createServer } from "node:http";
import { createServer as createTlsServer } from "node:https";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import axios from "axios";

// Never load a real device or a provisioned endpoint for these tests.
const root = path.resolve(import.meta.dirname, "..");
const fixture = fs.mkdtempSync(path.join(root, ".enrollment-test-"));
const dataDir = fixture + "-data";
fs.cpSync(path.join(root, "src"), path.join(fixture, "src"), {
    recursive: true, filter: file => fs.lstatSync(file).isDirectory() || file.endsWith(".js"),
});
fs.copyFileSync(path.join(root, "package.json"), path.join(fixture, "package.json"));
const load = file => import(pathToFileURL(path.join(fixture, "src", file)));
const canary = "synthetic-enrollment-canary";
Object.assign(process.env, {
    NODE_ENV: "test", EMS_ALLOW_LAB_HTTP: "true", LOG_LEVEL: "silent", E_TOKEN: canary,
    EMS_DATA_DIR: dataDir, LOG_DIR: "logs", EMS_BULK_ENABLED: "true",
    NO_PROXY: "*", EMS_ALLOWED_ORIGINS: "",
    DEVICE_REGISTER_URL: "http://127.0.0.1:1/register",
    DEVICE_ACTIVITY_SYNC_URL: "http://127.0.0.1:1/bulk",
});
delete process.env.EMS_ENV_FILE;
const { default: config, validateDestination } = await load("config/index.js");
const { postWithRetry } = await load("utils/http-client.js");
const { safeLogRecord } = await load("utils/logger.js");
let db;
test.after(() => {
    db?.close();
    fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 3 });
    fs.rmSync(fixture, { recursive: true, force: true, maxRetries: 3 });
});

test("production requires exact approved HTTPS origins even with lab flag set", () => {
    const policy = { env: "production", allowLabHttp: true, allowedOrigins: ["https://ems.test"] };
    assert.equal(validateDestination("https://ems.test/path", policy).hostname, "ems.test");
    for (const url of ["http://127.0.0.1", "http://localhost", "http://ems.test",
        "https://ems.test.invalid", "https://ems.test:444", "https://a:b@ems.test",
        "https://ems.test/?key=private", "https://ems.test/#private", "invalid"]) {
        assert.throws(() => validateDestination(url, policy));
    }
    assert.throws(() => validateDestination("http://localhost", { ...policy, env: "test", allowLabHttp: false }));
    assert.throws(() => validateDestination("http://remote.test", { ...policy, env: "test" }));
});

test("HTTP redirects are never followed, even if options attempt to enable them", async t => {
    let calls = 0;
    const server = createServer((req, res) => {
        calls++;
        res.writeHead(307, { Location: "/unexpected" }).end();
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => server.close());
    await assert.rejects(postWithRetry("http://127.0.0.1:" + server.address().port, { canary },
        { maxRedirects: 3 }), err => err.status === 307 && !JSON.stringify(err).includes(canary));
    assert.equal(calls, 1);
});

test("structured logs drop private data, errors and nested request/response objects", () => {
    const record = safeLogRecord({ msg: "Request failed", token: canary, err: new Error(canary),
        headers: { Authorization: canary }, activity: { title: canary, path: canary },
        response: { data: { token: canary } }, count: 4, status: canary });
    assert.deepEqual(record, { msg: "Request failed", count: 4 });
});

test("production log rotation does not retain nested canaries", () => {
    const dir = path.join(fixture, "logs");
    const child = spawnSync(process.execPath, ["--input-type=module", "-e", `
        import logger from "./src/utils/logger.js";
        import { setTimeout as delay } from "node:timers/promises";
        import fs from "node:fs";
        for (let i = 0; i < 80; i++) {
            for (let j = 0; j < 35; j++) {
                logger.info({ msg: "fixture event", token: process.env.E_TOKEN,
                    err: new Error(process.env.E_TOKEN), response: { data: process.env.E_TOKEN },
                    activity: { path: process.env.E_TOKEN, title: process.env.E_TOKEN } });
            }
            await delay(100);
            if (fs.readdirSync(process.env.LOG_DIR).length >= 3) break;
        }
    `], { cwd: fixture, encoding: "utf8", timeout: 15000, windowsHide: true,
        env: { ...process.env, NODE_ENV: "production", LOG_LEVEL: "info", LOG_DIR: dir,
            LOG_MAX_SIZE_MB: "0.001", LOG_RETENTION_DAYS: "14" } });
    assert.equal(child.status, 0, child.stderr);
    const files = fs.readdirSync(dir);
    assert.ok(files.length >= 2, "Expected rotation");
    const logs = files.map(file => fs.readFileSync(path.join(dir, file), "utf8")).join("");
    assert.match(logs, /fixture event/);
    assert.ok(![logs, child.stderr, child.stdout].some(s => s.includes(canary)));
});

test("untrusted TLS certificate is rejected before sending enrollment data", async t => {
    const gitOpenSSL = "C:/Program Files/Git/usr/bin/openssl.exe";
    const openssl = fs.existsSync(gitOpenSSL) ? gitOpenSSL : "openssl";
    const cert = spawnSync(openssl, ["req", "-x509", "-newkey", "rsa:2048", "-nodes",
        "-days", "1", "-subj", "/CN=localhost", "-addext", "subjectAltName=IP:127.0.0.1",
        "-keyout", "key.pem", "-out", "cert.pem"], { cwd: fixture, windowsHide: true });
    if (cert.error?.code === "ENOENT") return t.skip("OpenSSL needed for ephemeral TLS fixture");
    assert.equal(cert.status, 0);
    let requests = 0;
    const server = createTlsServer({
        key: fs.readFileSync(path.join(fixture, "key.pem")),
        cert: fs.readFileSync(path.join(fixture, "cert.pem")),
    }, (_, res) => { requests++; res.end("{}"); });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => server.close());
    const origin = "https://127.0.0.1:" + server.address().port;
    config.allowedOrigins.push(origin);
    config.retry.maxAttempts = 1;
    let handshakes = 0;
    server.on("connection", () => handshakes++);
    await assert.rejects(postWithRetry(origin, { enrollmentToken: canary }), /EMS request failed/);
    assert.equal(handshakes, 1);
    assert.equal(requests, 0);
});

test("Windows enrollment and authorization lifecycle", { skip: process.platform !== "win32" }, async t => {
    const sqlite = await load("database/sqlite.js");
    db = sqlite.default;
    assert.equal(fs.realpathSync(sqlite.dbPath), fs.realpathSync(path.join(dataDir, "agent.db")));
    const { createDevice, getFirstDevice } = await load("repositories/device.repository.js");
    const { registerDeviceToServer, parseEnrollment } = await load("services/device.service.js");
    const { getDeviceSecret } = await load("services/device-secret.service.js");
    const { protectText } = await load("services/dpapi.service.js");
    const { startRegistrationWorker } = await load("workers/registration.worker.js");
    const { startActivitySyncWorker } = await load("workers/activity-sync.worker.js");
    const { events } = await load("ops/events.js");
    const { privacy } = await load("privacy/runtime.js");
    const { privacyCommand } = await load("privacy/console.js");
    const policy = {
        revision:"test1", expiresAt:new Date(Date.now()+86400000).toISOString(),
        days:[0,1,2,3,4,5,6], startMinute:0, endMinute:1440,
        apps:["fixture","lab","pressure-fixture","excluded.exe"], exclude:["excluded.exe"],
    };
    fs.writeFileSync(path.join(dataDir, "privacy-policy.json"), JSON.stringify(policy));
    function grant(review = false) {
        privacyCommand((review ? "review " : "join ") + policy.revision);
        const ticket = privacy.request();
        assert.ok(privacy.authorize(ticket, {success:true,activityAuthorization:{
            authorized:true, serverId:"server-id", subjectId:"participant", policyHash:ticket.hash,
            expiresAt:new Date(Date.now()+30000).toISOString(),
        }}, getFirstDevice()));
        return privacy.session(getFirstDevice(),review).scope;
    }
    function enqueue(uuid) {
        const time = new Date().toISOString();
        db.prepare("INSERT INTO activities(device_id,uuid,app_name,started_at,ended_at,policy_id) VALUES ('fixture',?,'lab',?,?,?)")
            .run(uuid,time,time,grant());
    }
    const { RegistrationStatus: state } = await load("constants/status.constants.js");
    const payload = { deviceId: "fixture", hostname: "lab", enrollmentToken: canary,
        cpu: { brand: "fixture", token: canary }, disks: [{ size: 12, path: canary }] };
    const issued = "synthetic-issued-secret";
    const reply = { data: { status: "success", data: { serverId: "server-id", token: issued } } };
    createDevice("fixture", "lab");
    const original = axios.post;
    t.after(() => { axios.post = original; });
    config.retry.maxAttempts = 1;
    config.timings.networkStartupJitterMs = 0;

    await t.test("ambiguous or rejected responses cannot enroll", async () => {
        for (const body of [null, {}, { token: issued }, { serverId: " ", token: issued },
            { serverId: "id", token: " " }, { serverId: "id", token: 4 },
            { serverId: "id", data: { token: issued } }, { ...reply.data, status: "error" }]) {
            assert.throws(() => parseEnrollment(body));
            axios.post = async () => ({ data: body });
            await assert.rejects(registerDeviceToServer(payload));
        }
        assert.equal(getFirstDevice().registered, state.UNREGISTERED);
        assert.equal(getFirstDevice().secret, null);
    });

    await t.test("offline stays pending; denial exposes neither request nor response", async () => {
        axios.post = async () => { throw new Error(canary); };
        await assert.rejects(registerDeviceToServer(payload), err => err.transient && !err.message.includes(canary));
        axios.post = async () => { throw { response: { status: 403, data: { message: canary } } }; };
        await assert.rejects(registerDeviceToServer(payload), err =>
            err.status === 403 && !err.revoked && !err.transient && !JSON.stringify(err).includes(canary));
        assert.equal(getFirstDevice().registered, state.UNREGISTERED);
    });

    await t.test("inventory failure rolls back device credentials", async () => {
        axios.post = async (_, { enrollmentToken, ...body }) => {
            assert.equal(enrollmentToken,canary);
            assert.ok(!JSON.stringify(body).includes(canary));
            assert.equal(body.hostname,undefined);
            return reply;
        };
        db.exec("CREATE TRIGGER reject_inventory BEFORE INSERT ON system_info BEGIN SELECT RAISE(ABORT,'fixture'); END");
        await assert.rejects(registerDeviceToServer(payload), /fixture/);
        db.exec("DROP TRIGGER reject_inventory");
        assert.equal(getFirstDevice().secret, null);
        assert.equal(getFirstDevice().service_server_id, null);
        assert.equal(getFirstDevice().registered, state.UNREGISTERED);
    });

    await t.test("worker retries network failures but stops on denial without re-enrolling", async () => {
        let calls = 0;
        const build = async () => payload;
        axios.post = async () => { calls++; throw new Error(canary); };
        const retry = startRegistrationWorker(build);
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(retry.getStatus().failureCount, 1);
        await retry.stop();
        assert.equal(getFirstDevice().registered, state.UNREGISTERED);
        axios.post = async () => { calls++; throw { response: { status: 403 } }; };
        await startRegistrationWorker(build).done;
        assert.equal(getFirstDevice().registered, state.REPAIR_REQUIRED);
        await startRegistrationWorker(build).done;
        assert.equal(calls, 2);
        // Reset only this disposable fixture for the next independent enrollment.
        db.exec("DELETE FROM device");
        createDevice("fixture", "lab");
    });

    async function interruptRequest(start, key) {
        const received = Promise.withResolvers();
        const server = createServer((_req, _res) => received.resolve());
        server.listen(0, "127.0.0.1");
        await once(server, "listening");
        const saved = config.server[key];
        config.server[key] = "http://127.0.0.1:" + server.address().port + "/hold";
        axios.post = original;
        const worker = start();
        try {
            await received.promise;
            const began = performance.now();
            await worker.stop();
            assert.ok(performance.now() - began < 15000);
            assert.equal(worker.getStatus().state, "stopped");
            assert.equal(worker.getStatus().failureCount, 0);
        } finally {
            server.closeAllConnections();
            server.close();
            config.server[key] = saved;
        }
    }

    await t.test("shutdown aborts an in-flight enrollment without committing a response", { timeout: 15000 }, async () => {
        await interruptRequest(() => startRegistrationWorker(async () => payload), "registerUrl");
        assert.equal(getFirstDevice().registered, state.UNREGISTERED);
        assert.equal(getFirstDevice().secret, null);
    });

    await t.test("CurrentUser DPAPI round trip and nested inventory allowlist", async () => {
        axios.post = async () => reply;
        await registerDeviceToServer(payload);
        assert.equal(getFirstDevice().registered, state.REGISTERED);
        assert.match(getFirstDevice().secret, /^user-v1:/);
        assert.equal(getDeviceSecret(), issued);
        const inventory = db.prepare("SELECT payload FROM system_info").pluck().get();
        assert.deepEqual(JSON.parse(inventory).cpu, { brand: "fixture" });
        for (const value of [canary, issued]) {
            assert.ok(!inventory.includes(value));
            assert.ok(!JSON.stringify(getFirstDevice()).includes(value));
        }
        assert.throws(() => protectText(null));
        config.enrollToken = "";
        await startRegistrationWorker().done;
        assert.equal(getFirstDevice().registered, state.REGISTERED);
    });

    await t.test("first run and decline skip foreground; heartbeat authorizes without any window data", async () => {
        const { startActivityCollector } = await load("workers/activity-collector.worker.js");
        const { startHeartbeatWorker } = await load("workers/heartbeat.worker.js");
        const tick = () => new Promise(resolve => setImmediate(resolve));
        let reads = 0;
        const sources = { open: () => ({id:1,read:()=>"interactive"}),
            subscribe: () => ({pump(){},close(){}}), idle:()=>({isIdle:false}) };
        const attempt = async app => {
            const worker = startActivityCollector(async () => {
                reads++;
                return { app, title: canary, path: canary, pid: 91234 };
            }, sources);
            await tick();
            await worker.stop();
        };
        await attempt("lab");
        privacyCommand("decline");
        await attempt("lab");
        assert.equal(reads,0);
        privacyCommand("join test1");
        await attempt("lab");
        assert.equal(reads,0);
        let heartbeat;
        axios.post = async (_, body) => {
            heartbeat = body;
            return { data:{ success:true, activityAuthorization:{
                authorized:true, serverId:"server-id",subjectId:"participant",policyHash:body.activityPolicy.hash,
                expiresAt:new Date(Date.now()+30000).toISOString(),
            } } };
        };
        const worker = startHeartbeatWorker(async () => ({activity:{windowTitle:canary},idle:{lastInputAt:canary},
            metrics:{cpuPercent:5,disk:{path:canary},network:{pid:canary}}}));
        await tick();
        await worker.stop();
        assert.ok(events.lastAuthorizedHeartbeatAt);
        assert.ok(heartbeat.activityPolicy);
        assert.equal(heartbeat.metrics.cpuPercent,5);
        assert.ok(!JSON.stringify(heartbeat).includes(canary));
        assert.equal(privacy.status().state,"authorized");
        await attempt("excluded.exe");
        assert.equal(db.prepare("SELECT count(*) FROM activities").pluck().get(),0);
        await attempt("fixture");
        assert.ok(events.lastObservationAt);
        assert.equal(db.prepare("SELECT window_title FROM activities").pluck().get(),null);
        privacyCommand("pause");
        await attempt("fixture");
        assert.equal(reads,2);
        privacyCommand("resume");
        assert.equal(privacy.status().state,"awaiting-heartbeat");
        grant();
    });

    await t.test("collector shutdown ends the row at the last observed sample, not stop time", async () => {
        const { startActivityCollector } = await load("workers/activity-collector.worker.js");
        const worker = startActivityCollector(async () => ({ app: "fixture", title: "synthetic" }), {
            open: () => ({ id: 1, read: () => "interactive" }),
            subscribe: () => ({ pump() {}, close() {} }),
            idle: () => ({ isIdle: false }),
        });
        await new Promise(resolve => setImmediate(resolve));
        const open = db.prepare("SELECT id FROM activities WHERE ended_at IS NULL").get();
        assert.ok(open);
        await new Promise(resolve => setTimeout(resolve, 40));
        const stopAt = new Date().toISOString();
        await worker.stop();
        const row = db.prepare("SELECT ended_at,last_observed_at FROM activities WHERE id=?").get(open.id);
        assert.equal(row.ended_at, row.last_observed_at);
        assert.ok(row.ended_at && row.ended_at < stopAt);
    });

    await t.test("session changes suppress foreground and stale heartbeat data without suppressing metrics", async () => {
        const { startActivityCollector } = await load("workers/activity-collector.worker.js");
        const { getFormattedHeartbeatDetails } = await load("collectors/heartbeat.collector.js");
        const { getCurrentActivity } = await load("state/activity.state.js");
        let notify, reads = 0, state = "locked";
        const sources = {
            open: () => ({ id: 1, read: () => state }),
            subscribe: (_, handler) => { notify = handler; return { pump() {}, close() {} }; },
            idle: () => ({ isIdle: false }),
        };
        const read = async () => { reads++; return { app: "lab", title: "sample", path: "private", pid: 5 }; };
        const tick = () => new Promise(resolve => setImmediate(resolve));
        let worker = startActivityCollector(read, sources);
        await tick();
        await worker.stop();
        assert.equal(reads, 0);
        state = "interactive";
        worker = startActivityCollector(async () => {
            notify("locked");
            notify("refresh");
            return read();
        }, sources);
        await tick();
        await worker.stop();
        assert.equal(db.prepare("SELECT count(*) FROM activities WHERE app_name='lab'").pluck().get(), 0);
        worker = startActivityCollector(read, sources);
        try {
            await tick();
            const live = await getFormattedHeartbeatDetails(async () => ({}));
            assert.equal(getCurrentActivity().appName, "lab");
            assert.ok(!("windowTitle" in getCurrentActivity()));
            assert.equal(live.activity, undefined);
            const heartbeat = await getFormattedHeartbeatDetails(async () => {
                notify("disconnected");
                return { healthy: true };
            });
            assert.equal(heartbeat.idle, undefined);
            assert.equal(privacy.status().state,"not-joined");
            assert.equal(heartbeat.activity, undefined);
            assert.equal(heartbeat.metrics.healthy, true);
            notify("refresh");
            assert.equal(getCurrentActivity(), null);
            assert.equal((await getFormattedHeartbeatDetails(async () => ({}))).activity, undefined);
        } finally { await worker.stop(); }
    });

    await t.test("shutdown aborts a signed sync without acknowledging pending rows", { timeout: 15000 }, async () => {
        enqueue("550e8400-e29b-41d4-a716-446655440000");
        await interruptRequest(startActivitySyncWorker, "activitySyncUrl");
        assert.equal(db.prepare("SELECT sync_status FROM activities WHERE uuid='550e8400-e29b-41d4-a716-446655440000'").pluck().get(), 0);
    });

    await t.test("collector stops before reading under pressure, closes and resumes with a gap", { timeout: 5000 }, async () => {
        const { startActivityCollector } = await load("workers/activity-collector.worker.js");
        const { createCapacity, MiB } = await load("database/capacity.js");
        const { getCurrentActivity } = await load("state/activity.state.js");
        const oldInterval = config.timings.activityPollIntervalMs;
        config.timings.activityPollIntervalMs = 100;
        let free = 512, calls = 0;
        const storage = createCapacity(db, { root:dataDir, statfs: () => ({ bavail:free, bsize:MiB }) });
        const worker = startActivityCollector(async () => {
            calls++;
            return { app:"pressure-fixture", title:"synthetic" };
        }, {
            open: () => ({ id:1, read:() => "interactive" }),
            subscribe: () => ({ pump() {}, close() {} }),
            idle: () => ({ isIdle:false }),
        }, storage);
        const until = async predicate => {
            for (let i=0; i<100 && !predicate(); i++) await new Promise(resolve => setTimeout(resolve,10));
            assert.ok(predicate());
        };
        try {
            await until(() => !!getCurrentActivity());
            free = 250;
            await until(() => worker.getStatus().storage.paused);
            assert.equal(getCurrentActivity(),null);
            assert.equal(db.prepare("SELECT count(*) FROM activities WHERE ended_at IS NULL").pluck().get(),0);
            const previous = calls;
            free = 350;
            await new Promise(resolve => setTimeout(resolve,150));
            assert.equal(calls,previous);
            free = 384;
            await until(() => calls > previous);
            assert.equal(worker.getStatus().storage.paused,false);
            assert.ok(db.prepare("SELECT missed_ms FROM activity_gaps WHERE reason='pressure'").pluck().get() > 0);
        } finally {
            await worker.stop();
            config.timings.activityPollIntervalMs = oldInterval;
        }
    });

    await t.test("disabled delivery sends nothing; enabled drain continues during storage pause", async () => {
        const { capacity } = sqlite;
        const count = () => db.prepare("SELECT count(*) FROM activities WHERE sync_status=0").pluck().get();
        const pending = count();
        assert.ok(pending > 0);
        let calls = 0;
        axios.post = async (_, {activities:rows,...header}) => {
            calls++;
            return { data:{ ...header, results:rows.map(row => ({uuid:row.uuid,status:"accepted",
                sha256:crypto.createHash("sha256").update(JSON.stringify(row)).digest("hex")})) } };
        };
        config.bulkEnabled = false;
        const disabled = startActivitySyncWorker();
        await disabled.done;
        assert.equal(disabled.getStatus().state,"disabled");
        assert.equal(calls,0);
        assert.equal(count(),pending);
        config.bulkEnabled = true;
        capacity.failed({ code:"SQLITE_FULL" });
        assert.equal(capacity.check().paused,true);
        const sync = startActivitySyncWorker();
        await new Promise(resolve => setImmediate(resolve));
        await sync.stop();
        assert.equal(calls,1);
        assert.ok(events.lastAcceptedUploadAt);
        assert.equal(count(),0);
        assert.equal(capacity.check().queueRows,0);
    });

    await t.test("review holds only scoped pending requests and never enables collection", () => {
        const id = () => db.prepare("SELECT max(id) FROM activities").pluck().get();
        enqueue(crypto.randomUUID());
        const first = id();
        enqueue(crypto.randomUUID());
        const second = id();
        enqueue(crypto.randomUUID());
        db.prepare("UPDATE activities SET policy_id=NULL WHERE id=?").run(id());
        grant(true);
        assert.equal(privacy.session(getFirstDevice()), null);
        const rows = JSON.parse(privacyCommand("list"));
        assert.ok(rows.some(row => row.id === first));
        assert.ok(!rows.some(row => row.id === id()));
        assert.match(privacyCommand("delete " + id()), /unavailable/);
        for (const [verb, key] of [["correct",first],["delete",second]]) {
            const receipt = JSON.parse(privacyCommand(verb + " " + key));
            assert.equal(receipt.pendingHeld,true);
            assert.equal(db.prepare("SELECT quarantine_reason FROM activities WHERE uuid=? AND sync_status=2")
                .pluck().get(receipt.event),"privacy-" + verb);
        }
        privacy.disconnect();
        assert.match(privacyCommand("list"), /wait for authorization/);
    });

    await t.test("receipt updates roll back on stale rows and scoped review never replays privacy holds", async () => {
        const { applyReceipt, getUnsyncedActivities } = await load("repositories/activity.repository.js");
        const ids = [crypto.randomUUID(),crypto.randomUUID()];
        ids.forEach(enqueue);
        const scope = grant();
        const rows = getUnsyncedActivities(scope,2);
        assert.deepEqual(rows.map(r => r.uuid),ids);
        assert.equal(getUnsyncedActivities(scope,1,rows[0].id)[0].uuid,ids[1]);
        assert.equal(getUnsyncedActivities(scope,1,rows[1].id)[0].uuid,ids[0]);
        const confirmations = new Map(ids.map(id => [id,"accepted"]));
        assert.throws(() => applyReceipt([rows[0],{...rows[1],duration:999}],confirmations),/Queue changed/);
        assert.equal(getUnsyncedActivities(scope,2).length,2);
        applyReceipt(rows,new Map([[ids[0],"invalid"],[ids[1],"oversize"]]));
        assert.match(privacyCommand("replay " + rows[0].id),/review REVISION/);
        grant(true);
        assert.match(privacyCommand("replay " + rows[0].id),/Queued/);
        for (const row of rows) {
            assert.ok(JSON.parse(privacyCommand("delete " + row.id)).pendingHeld);
            assert.equal(privacyCommand("replay " + row.id),"Not replayable.");
        }
        assert.equal(getUnsyncedActivities(scope,2).length,0);
    });

    await t.test("bulk omits legacy, held, excluded and titled events", async () => {
        for (const column of ["app_name","window_title"]) {
            const uuid = crypto.randomUUID();
            enqueue(uuid);
            db.prepare("UPDATE activities SET " + column + "=? WHERE uuid=?")
                .run(column === "app_name" ? "excluded.exe" : canary,uuid);
        }
        const allowed = crypto.randomUUID();
        enqueue(allowed);
        let sent;
        axios.post = async (_, body) => { sent = body.activities; return { data: {} }; };
        const worker = startActivitySyncWorker();
        await new Promise(resolve => setImmediate(resolve));
        await worker.stop();
        assert.deepEqual(sent.map(row => row.uuid),[allowed]);
        assert.deepEqual(Object.keys(sent[0]).sort(),["appName","deviceId","duration","endedAt","startedAt","uuid"]);
        assert.equal(db.prepare("SELECT count(*) FROM activities WHERE quarantine_reason='privacy'").pluck().get(),2);
    });

    await t.test("revocation persists and prevents automatic re-enrollment", async () => {
        let attempts = 0;
        axios.post = async () => {
            attempts++;
            throw { response: { status: 401, data: { code: "ERR_DEVICE_REVOKED" } } };
        };
        enqueue(crypto.randomUUID());
        const sync = startActivitySyncWorker();
        await sync.done;
        assert.equal(sync.getStatus().state, "revoked");
        assert.equal(getFirstDevice().registered, state.REVOKED);
        config.enrollToken = canary;
        await startRegistrationWorker().done;
        await startActivitySyncWorker().done;
        assert.equal(attempts, 1);
        assert.throws(getDeviceSecret);
        assert.equal(getFirstDevice().registered, state.REVOKED);
    });

    await t.test("corrupt and unversioned machine blobs are preserved for repair", async () => {
        for (const blob of ["user-v1:invalid", protectText(issued, "LocalMachine")]) {
            db.prepare("UPDATE device SET registered=1, secret=?").run(blob);
            await startRegistrationWorker().done;
            assert.equal(getFirstDevice().registered, state.REPAIR_REQUIRED);
            assert.equal(getFirstDevice().secret, blob);
            assert.throws(getDeviceSecret);
        }
    });
});

test("retry sleep is abortable and never sends another POST", { timeout: 3000 }, async t => {
    const saved = { ...config.retry };
    t.after(() => Object.assign(config.retry, saved));
    Object.assign(config.retry, { baseDelayMs: 30000, maxDelayMs: 30000, maxAttempts: 3 });
    const post = t.mock.method(axios, "post", async () => { throw { response: { status: 503 } }; });
    const controller = new AbortController();
    const pending = postWithRetry(config.server.registerUrl, {}, { signal: controller.signal });
    await new Promise(resolve => setImmediate(resolve));
    controller.abort();
    await assert.rejects(pending, { name: "AbortError" });
    assert.equal(post.mock.callCount(), 1);
});

test("runner backs off for handled and thrown failures, resets on success and joins sleep", { timeout: 3000 }, async () => {
    const { startWorker } = await load("utils/worker.js");
    let runs = 0;
    const delays = [];
    const worker = startWorker({
        name: "fixture", interval: 10, maxBackoff: 30,
        task: async () => {
            delays.push(worker.getStatus().nextDelayMs);
            if (++runs === 1) return { failed: true };
            if (runs === 2) throw Error("fixture");
            return { nextIntervalMs: 60000 };
        },
    });
    while (runs < 3) await new Promise(resolve => setTimeout(resolve, 5));
    assert.deepEqual(delays, [0,20,30]);
    assert.equal(worker.getStatus().failureCount, 0);
    await Promise.all([worker.stop(), worker.stop()]);
    assert.equal(worker.getStatus().state, "stopped");
    const self = startWorker({ name: "self", interval: 1000, task: async () => self.stop() });
    await self.done;
    assert.equal(self.getStatus().isRunning, false);
});

test("shutdown joins all tasks once before close, flush and exit", async () => {
    const { createShutdown } = await load("utils/shutdown.js");
    const events = [];
    const shutdown = createShutdown({
        workers: [{ stop: async () => { throw Error("fixture"); } }, {
            stop: async () => { await new Promise(resolve => setImmediate(resolve)); events.push("write"); },
        }],
        close: () => events.push("close"), flush: async () => events.push("flush"),
        exit: code => events.push(code),
    });
    await Promise.all([shutdown(), shutdown()]);
    assert.deepEqual(events, ["write","close","flush",1]);
});

test("deadline exits nonzero without closing under a stuck writer", () => {
    const child = spawnSync(process.execPath, ["--input-type=module","-e",`
        import { createShutdown } from "./src/utils/shutdown.js";
        await createShutdown({
            workers: [{ stop: () => new Promise(() => {}) }],
            close: () => process.exit(77), deadlineMs: 50,
        })();
    `], { cwd: fixture, timeout: 5000, encoding: "utf8" });
    assert.equal(child.status, 2, child.stderr);
    assert.match(child.stderr, /deadline exceeded/);
});

test("throttled workers respect Retry-After, spread retries and remain cancellable", async () => {
    const { startWorker } = await load("utils/worker.js");
    for (const retryAfterMs of [60000,2147483647]) {
        const worker = startWorker({name:"throttle",interval:10,jitter:2000,
            task:async () => ({failed:true,retryAfterMs})});
        try {
            await new Promise(resolve=>setImmediate(resolve));
            const {nextDelayMs,state} = worker.getStatus();
            assert.equal(state,"backoff");
            assert.ok(nextDelayMs>=retryAfterMs && nextDelayMs<=Math.min(2147483647,retryAfterMs+2000));
        } finally { await worker.stop(); }
    }
});
