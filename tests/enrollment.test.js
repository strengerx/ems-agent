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
    EMS_DATA_DIR: dataDir, LOG_DIR: "logs",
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
    const { RegistrationStatus: state } = await load("constants/status.constants.js");
    const payload = { deviceId: "fixture", hostname: "lab", enrollmentToken: canary,
        cpu: { brand: "fixture", token: canary }, disks: [{ size: 12, path: canary }] };
    const issued = "synthetic-issued-secret";
    const reply = { data: { status: "success", data: { serverId: "server-id", token: issued } } };
    createDevice("fixture", "lab");
    const original = axios.post;
    t.after(() => { axios.post = original; });
    config.retry.maxAttempts = 1;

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
        axios.post = async () => reply;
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
        await startRegistrationWorker(build).stop();
        assert.equal(getFirstDevice().registered, state.UNREGISTERED);
        axios.post = async () => { calls++; throw { response: { status: 403 } }; };
        await startRegistrationWorker(build).stop();
        assert.equal(getFirstDevice().registered, state.REPAIR_REQUIRED);
        await startRegistrationWorker(build).stop();
        assert.equal(calls, 2);
        // Reset only this disposable fixture for the next independent enrollment.
        db.exec("DELETE FROM device");
        createDevice("fixture", "lab");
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
        await startRegistrationWorker().stop();
        assert.equal(getFirstDevice().registered, state.REGISTERED);
    });

    await t.test("revocation persists and prevents automatic re-enrollment", async () => {
        let attempts = 0;
        axios.post = async () => {
            attempts++;
            throw { response: { status: 401, data: { code: "ERR_DEVICE_REVOKED" } } };
        };
        db.exec("INSERT INTO activities(device_id,uuid,ended_at) VALUES ('fixture','row',CURRENT_TIMESTAMP)");
        await startActivitySyncWorker().stop();
        assert.equal(getFirstDevice().registered, state.REVOKED);
        config.enrollToken = canary;
        await startRegistrationWorker().stop();
        await startActivitySyncWorker().stop();
        assert.equal(attempts, 1);
        assert.throws(getDeviceSecret);
        assert.equal(getFirstDevice().registered, state.REVOKED);
    });

    await t.test("corrupt and unversioned machine blobs are preserved for repair", async () => {
        for (const blob of ["user-v1:invalid", protectText(issued, "LocalMachine")]) {
            db.prepare("UPDATE device SET registered=1, secret=?").run(blob);
            await startRegistrationWorker().stop();
            assert.equal(getFirstDevice().registered, state.REPAIR_REQUIRED);
            assert.equal(getFirstDevice().secret, blob);
            assert.throws(getDeviceSecret);
        }
    });
});
