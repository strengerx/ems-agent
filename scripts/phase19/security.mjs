import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { once } from "node:events";
import { randomUUID } from "node:crypto";

export async function verifySecurity({
    mongoose,
    base,
    headers,
    admin,
    serverId,
    deviceId,
    apiCall,
    agentImport,
    apiImport,
    key,
    getFirstDevice,
    buildAuthHeaders,
    socket,
    pass,
    db,
}) {
    const auth = (token) => ({ Authorization: "Bearer " + token, "Content-Type": "application/json" });
    const post = (path, body, credentials = headers) =>
        fetch(base + "/api/" + path, {
            method: "POST",
            headers: credentials,
            body: JSON.stringify(body),
        });
    const signIn = async (user) =>
        (
            await apiCall("auth/login", {
                method: "POST",
                body: JSON.stringify({ email: user.email, password: user.password }),
            })
        ).token;
    const expired = await signIn(admin);
    const { verifyToken } = await apiImport("tokens/jwt.js");
    const { sid } = verifyToken({ token: expired, type: "access" });
    const sessions = mongoose.connection.db.collection("authsessions");
    assert.equal(
        (await sessions.updateOne({ _id: sid }, { $set: { expiresAt: new Date(0) } })).modifiedCount,
        1,
    );
    await apiCall("devices", { headers: auth(expired) }, 401);
    const token = await signIn(admin);
    assert.equal((await post("auth/logout", {}, auth(token))).status, 204);
    assert.equal(await sessions.countDocuments({ _id: verifyToken({ token, type: "access" }).sid }), 0);
    await apiCall("devices", { headers: auth(token) }, 401);
    const { registerEmployee } = await apiImport("modules/auth/auth.service.js");
    const reader = await registerEmployee({
        name: "Reader",
        email: "reader@example.invalid",
        password: randomUUID(),
        role: "manager",
    });
    const readerHeaders = auth(reader.token);
    await apiCall("audit", { headers: readerHeaders }, 403);
    assert.equal((await post("devices/" + serverId + "/recovery-ticket", {}, readerHeaders)).status, 403);
    await apiCall("employees/" + reader.employee._id, {
        method: "PATCH",
        body: JSON.stringify({ role: "employee" }),
    });
    await apiCall("devices", { headers: readerHeaders }, 401);
    pass("expired session, logout, stale role and manager restrictions");

    const heartbeat = "devices/heartbeat";
    const body = { id: serverId, status: "online" };
    const sign = async (payload) => ({
        ...headers,
        ...(await buildAuthHeaders("POST", base + "/api/" + heartbeat, payload)),
    });
    const signed = await sign(body);
    const responses = await Promise.all([post(heartbeat, body, signed), post(heartbeat, body, signed)]);
    assert.deepEqual(responses.map((r) => r.status).sort(), [200, 401]);
    assert.ok(
        await mongoose.connection.db
            .collection("devicenonces")
            .findOne({ _id: serverId + ":" + signed["X-Nonce"] }),
    );
    // Simulate a claim made by another process; no in-memory state can know this nonce.
    const remote = await sign(body);
    await mongoose.connection.db.collection("devicenonces").insertOne({
        _id: serverId + ":" + remote["X-Nonce"],
        expiresAt: new Date(Date.now() + 60000),
    });
    assert.equal((await post(heartbeat, body, remote)).status, 401);
    const foreground = { ...body, activity: { windowTitle: "fixture" } };
    assert.equal((await post(heartbeat, foreground, await sign(foreground))).status, 400);
    assert.equal(
        (await post("activities", {}, { "Content-Type": "application/json", "X-Agent-Api-Key": key })).status,
        410,
    );
    pass("atomic replay rejection, persistent nonce, no foreground or legacy ingestion");

    const old = await sign(body);
    const currentAdmin = verifyToken({ token: headers.Authorization.slice(7), type: "access" });
    await apiCall(
        "employees/" + currentAdmin.id,
        { method: "PATCH", body: JSON.stringify({ active: false }) },
        403,
    );
    const ticketPath = "devices/" + serverId + "/recovery-ticket";
    const issue = async () => (await apiCall(ticketPath, { method: "POST" })).ticket;
    const canceled = await issue();
    assert.equal((await post("devices/" + serverId + "/revoke", {})).status, 204);
    assert.equal((await post(heartbeat, body, old)).status, 401);
    const { recoverCredential } = await agentImport("services/recovery.js");
    await assert.rejects(recoverCredential(canceled), (e) => e.status === 403);
    const ticket = await issue();
    const rows = db.prepare("SELECT uuid,sync_status FROM activities").all();
    // Exercise the actual CLI entry point with the isolated SQLite path and stdin only.
    const cli = async () => {
        const child = spawn(process.execPath,[fileURLToPath(new URL("./recover.mjs",import.meta.url))],{
            stdio:["pipe","ignore","ignore"],windowsHide:true,
        });
        const completion = once(child,"exit");
        child.stdin.end(ticket+"\n");
        return (await completion)[0];
    };
    const {acquireInstance} = await agentImport("config/instance.js");
    const release = acquireInstance(process.env.EMS_DATA_DIR);
    try { assert.equal(await cli(),1); } finally { release(); }
    assert.equal(await cli(),0);
    assert.equal(getFirstDevice().service_server_id, serverId);
    assert.equal(getFirstDevice().device_id, deviceId);
    assert.deepEqual(db.prepare("SELECT uuid,sync_status FROM activities").all(), rows);
    await assert.rejects(recoverCredential(ticket), (e) => e.status === 403);
    assert.equal((await post(heartbeat, body, old)).status, 401);
    assert.equal((await post(heartbeat, body, await sign(body))).status, 200);
    pass("device revocation, single-use credential replacement and preserved queue");

    const audit = await apiCall("audit");
    assert.ok(
        audit.data.some((row) => row.action === "POST devices/:id/recovery-ticket" && row.target === serverId),
    );
    assert.ok(!JSON.stringify(audit).includes(ticket));
    const disconnected = once(socket, "disconnect", { signal: AbortSignal.timeout(5000) });
    const me = (await apiCall("employees?q=admin")).data.find((user) => user.email === admin.email);
    assert.equal((await post("employees/" + me._id + "/revoke-sessions", {})).status, 204);
    await disconnected;
    await apiCall("devices", {}, 401);
    pass("redacted administrative history and immediate HTTP/socket session revocation");
}
