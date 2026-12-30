import test from "node:test";
import assert from "node:assert/strict";
import { createPrivacy } from "../src/privacy/policy.js";

const device = { registered:1, device_id:"machine", service_server_id:"lab" };
const start = Date.parse("2026-12-28T10:00:00+05:30");
const iso = at => new Date(at).toISOString();
function setup() {
    const clock = { wall:start, ticks:0 };
    const policy = { revision:"one", days:[1], startMinute:540, endMinute:1020,
        expiresAt:iso(start+86400000), apps:["Lab.exe","blocked.exe"], exclude:["BLOCKED.exe"] };
    const p = createPrivacy(() => policy, () => clock.wall, () => clock.ticks);
    const authorize = (ticket = p.request(), changes = {}) => p.authorize(ticket, {
        success:true, activityAuthorization:{ authorized:true, subjectId:"a", serverId:"lab",
            expiresAt:iso(start+86400000), policyHash:ticket?.hash, ...changes },
    },device);
    return { p, policy, clock, authorize };
}

test("first launch, refusal, pause, reconnect and delayed replies fail closed", () => {
    for (const bad of [null, {}, {revision:"bad"}, () => { throw Error(); }])
        assert.equal(createPrivacy(() => typeof bad === "function" ? bad() : bad).join("bad"),false);
    const { p, authorize } = setup();
    assert.equal(p.request(),null);
    assert.equal(p.join("old"),false);
    p.join("one");
    const ticket = p.request();
    p.decline();
    assert.equal(authorize(ticket),false);
    p.resume();
    assert.equal(p.request(),null);
    p.join("one");
    assert.ok(authorize());
    const active = p.session(device);
    p.pause();
    assert.ok(active.signal.aborted);
    p.resume();
    assert.equal(p.session(device),null);
    assert.ok(authorize());
    p.disconnect();
    assert.equal(p.request(),null);
});

test("both clocks, off-hours, policy replacement and expiry cancel transfer", () => {
    for (const change of [
        ({clock}) => clock.wall += 30000, ({clock}) => clock.ticks += 30000,
        ({clock}) => clock.wall--, ({clock}) => clock.wall += 7*3600000,
        ({policy}) => policy.apps.pop(), ({policy}) => policy.expiresAt = iso(start),
    ]) {
        const fixture = setup();
        const { p, authorize } = fixture;
        p.join("one");
        assert.ok(authorize());
        const active = p.session(device);
        change(fixture);
        assert.equal(p.project({app:"lab.exe"},device),null);
        assert.ok(active.signal.aborted);
    }
    const { p, clock } = setup();
    clock.wall -= 3600001;
    p.join("one");
    assert.equal(p.status().state,"off-hours");
    assert.equal(p.request(),null);
});

test("server failures, revocation and subject switches invalidate previous access", () => {
    const { p, authorize } = setup();
    p.join("one");
    for (const changes of [{authorized:false},{serverId:"other"},{policyHash:"other"},{expiresAt:iso(start)},{revoked:true}]) {
        assert.ok(authorize());
        assert.equal(authorize(p.request(),changes),false);
        assert.equal(p.session(device),null);
    }
    assert.ok(authorize());
    p.fail(p.request());
    assert.equal(p.session(device),null);
    assert.ok(authorize());
    const old = p.session(device);
    assert.equal(authorize(p.request(),{subjectId:"b"}),false);
    assert.equal(p.request(),null);
    p.join("one");
    assert.ok(authorize(p.request(),{subjectId:"b"}));
    assert.notEqual(p.session(device).scope,old.scope);
    assert.equal(p.session({...device,registered:3}),null);
    assert.equal(p.session(device),null);
});

test("projection and replay reject excluded, malformed, out-of-schedule and unscoped data", () => {
    const { p, authorize } = setup();
    p.join("one");
    authorize();
    const active = p.session(device);
    assert.deepEqual(p.project({app:"LAB.exe",pid:42,title:"private"},device),{app:"lab.exe",scope:active.scope});
    for (const app of ["blocked.exe","dir/lab.exe","other.exe",null])
        assert.equal(p.project({app},device),null);
    const row = { device_id:"machine",uuid:crypto.randomUUID(),app_name:"lab.exe",
        policy_id:active.scope,started_at:iso(start-1000),ended_at:iso(start),duration:1 };
    assert.ok(p.permits(row,device,active));
    for (const change of [{policy_id:null},{app_name:"blocked.exe"},{window_title:"private"},
        {uuid:"private"},{duration:Infinity},{started_at:iso(start-3600001)},{device_id:"other"}])
        assert.equal(p.permits({...row,...change},device,active),false);
});
