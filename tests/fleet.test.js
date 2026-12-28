import test from "node:test";
import assert from "node:assert/strict";
import { openFleet } from "../scripts/phase14/fleet.mjs";
import { drill } from "../scripts/phase14/drill.mjs";
import { parsePolicy } from "../src/privacy/policy.js";

test("loopback fleet: isolation, reconciliation across restart, deletion, rollback and decommission", async () => {
    const result = await drill();
    assert.equal(result.reconciled,100);
    assert.equal(result.retained,99);
    assert.doesNotMatch(JSON.stringify(result),/credential|subject|appName|uuid|policyHash|\.exe/);
});

test("rotation cancels an active grant and roles cannot acquire each other's permissions", t => {
    const fleet = openFleet(":memory:");
    t.after(() => fleet.close());
    const admin = fleet.provision("a","admin","issuer");
    const support = fleet.provision("a","support","support");
    const auditor = fleet.provision("a","auditor","audit");
    const device = "demo";
    const {credential} = fleet.request(admin,"enroll",{device,subject:"synthetic"});
    const policy = { revision:"1",expiresAt:new Date(Date.now()+60000).toISOString(),
        days:[0,1,2,3,4,5,6],startMinute:0,endMinute:1440,apps:["fixture.exe"],exclude:[] };
    const beat = {device,mode:"collecting",covered:0,total:60,policyHash:parsePolicy(policy).hash};
    const denied = (token,action,input,status = 403) =>
        assert.throws(() => fleet.request(token,action,input),{status});
    denied(support,"publish",{policy});
    denied(auditor,"export",{device});
    denied(credential,"audit",{device});
    denied(admin,"audit",{});
    denied(null,"fleet",{},401);
    fleet.request(admin,"publish",{policy});
    denied(credential,"heartbeat",{...beat,covered:61},400);
    assert.equal(fleet.request(credential,"heartbeat",beat).activityAuthorization.authorized,true);
    const replacement = fleet.request(admin,"rotate",{device}).credential;
    denied(credential,"heartbeat",beat,401);
    denied(replacement,"bulk",{...beat,rows:[]});
    assert.equal(fleet.request(support,"fleet")[0].state,"paused");
    assert.equal(fleet.request(replacement,"heartbeat",beat).activityAuthorization.authorized,true);
    const log = JSON.stringify(fleet.request(auditor,"audit"));
    for (const secret of [credential,replacement,admin,beat.policyHash,"fixture.exe","synthetic"])
        assert.ok(!log.includes(secret));
});
