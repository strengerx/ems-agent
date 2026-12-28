import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createPrivacy, parsePolicy } from "../../src/privacy/policy.js";
import { openFleet } from "./fleet.mjs";
import { loopback } from "./loopback.mjs";

export async function drill() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(),"ems-fleet-"));
    const file = path.join(dir,"lab.sqlite");
    let at = new Date(2026,11,28,12).getTime();
    const now = () => at;
    const iso = delta => new Date(at + delta).toISOString();
    let fleet = openFleet(file,now), server;
    try {
        server = await loopback(fleet);
        const call = (...args) => server.call(...args);
        const deny = (status,...args) => assert.rejects(call(...args),{status});
        const admin = fleet.provision("alpha","admin","issuer");
        const other = fleet.provision("beta","admin","issuer");
        const support = fleet.provision("alpha","support","operator");
        const privacy = fleet.provision("alpha","privacy","reviewer");
        const device = "fixture";
        const target = { device };
        const enroll = async (token,name) => (await call(token,"enroll",{ device:name, subject:"test-" + name })).credential;
        const old = await enroll(admin,device);
        const peer = await enroll(admin,"peer");
        const foreign = await enroll(other,device);
        await enroll(other,"beta-only");
        await deny(403,admin,"rotate",{device:"beta-only"});
        await deny(403,other,"decommission",{device:"peer"});
        await deny(403,foreign,"heartbeat",{...target,org:"alpha"});
        await deny(403,old,"policy",{device:"peer"});
        await deny(403,support,"rotate",target);
        await deny(403,privacy,"fleet");
        await deny(403,old,"fleet");
        await deny(403,admin,"export",target);
        const {credential} = await call(admin,"rotate",target);
        await deny(401,old,"policy",target);
        const policy = { revision:"1",expiresAt:iso(120000),days:[0,1,2,3,4,5,6],
            startMinute:0,endMinute:1440,apps:["fixture.exe","excluded.exe"],exclude:["excluded.exe"] };
        await call(admin,"publish",{policy});
        assert.equal((await call(foreign,"policy",target)).policy,null);
        let local = (await call(credential,"policy",target)).policy;
        const participant = createPrivacy(() => local,now,now);
        const endpoint = { registered:1, device_id:device, service_server_id:device };
        assert.ok(participant.join("1"));
        const ticket = participant.request();
        const beat = { device,mode:"collecting",covered:100,total:120,policyHash:ticket.hash };
        const authorize = () => call(credential,"heartbeat",beat);
        assert.ok(participant.authorize(ticket,await authorize(),endpoint));
        const session = participant.session(endpoint);
        const rows = Array.from({length:100},(_,i) => ({uuid:randomUUID(),deviceId:device,appName:"fixture.exe",
            startedAt:iso((i-100)*1000),endedAt:iso((i-99)*1000),duration:1}));
        for (const event of rows) assert.ok(participant.permits({uuid:event.uuid,device_id:device,policy_id:session.scope,
            started_at:event.startedAt,ended_at:event.endedAt,duration:event.duration,app_name:event.appName},endpoint,session));
        const batch = { device,policyHash:ticket.hash,rows };
        await deny(403,peer,"bulk",batch);
        await deny(403,foreign,"bulk",batch);
        await deny(403,credential,"bulk",{...batch,rows:[rows[0],{...rows[1],deviceId:"peer"}]});
        await deny(400,credential,"bulk",{...batch,rows:[{...rows[0],appName:"excluded.exe"}]});
        assert.deepEqual(await call(privacy,"read",target),[]);
        const receipt = await call(credential,"bulk",batch);
        assert.deepEqual(receipt.data.activities.map(r => r.uuid),rows.map(r => r.uuid));
        await deny(403,support,"read",target);
        await deny(403,support,"export",target);
        await deny(403,support,"delete",{...target,uuid:rows[0].uuid});
        for (const mode of ["online","paused","repair-required","collecting"]) {
            await call(peer,"heartbeat",{...beat,device:"peer",mode});
            assert.equal((await call(support,"fleet")).find(r => r.device === "peer").state,mode);
        }
        const view = await call(support,"fleet");
        assert.deepEqual(view.map(r => r.device),["fixture","peer"]);
        assert.deepEqual(view[0],{device,online:true,state:"collecting",lastSeen:at,coveredSeconds:100,unknownSeconds:20});
        await server.close();
        server = null;
        fleet.close();
        fleet = null;
        fleet = openFleet(file,now);
        server = await loopback(fleet);
        const reviewer = fleet.provision("alpha","privacy","reviewer");
        const issuer = fleet.provision("alpha","admin","issuer");
        const auditor = fleet.provision("alpha","auditor","audit");
        const inspector = fleet.provision("beta","privacy","reviewer");
        assert.deepEqual(await call(inspector,"read",target),[]);
        assert.ok((await call(credential,"bulk",batch)).data.activities.every(r => r.duplicate));
        await deny(409,credential,"bulk",{...batch,rows:[{...rows[1],uuid:rows[0].uuid}]});
        const exported = await call(reviewer,"export",target);
        assert.deepEqual(exported.map(r => r.uuid),rows.map(r => r.uuid).sort());
        await call(reviewer,"delete",{...target,uuid:rows[0].uuid});
        const deleted = await call(credential,"deletions",target);
        assert.deepEqual(deleted,[{uuid:rows[0].uuid}]);
        assert.deepEqual(await call(peer,"deletions",{device:"peer"}),[]);
        const retained = rows.filter(row => !deleted.some(d => d.uuid === row.uuid));
        assert.deepEqual((await call(reviewer,"read",target)).map(r => r.uuid),retained.map(r => r.uuid).sort());
        await deny(409,credential,"bulk",batch);
        const publish = p => call(issuer,"publish",{policy:p});
        await publish({...policy,revision:"2",apps:["other.exe"]});
        await deny(403,credential,"bulk",batch);
        local = (await call(credential,"policy",target)).policy;
        assert.equal(participant.session(endpoint),null);
        assert.ok(session.signal.aborted);
        assert.equal((await authorize()).activityAuthorization.authorized,false);
        await deny(409,issuer,"publish",{policy});
        await publish({...policy,revision:"3"});
        beat.policyHash = parsePolicy((await call(credential,"policy",target)).policy).hash;
        assert.ok((await authorize()).activityAuthorization.authorized);
        at += 31000;
        await deny(403,credential,"bulk",{...batch,rows:retained,policyHash:beat.policyHash});
        assert.equal((await call(issuer,"fleet"))[0].state,"paused");
        at += 90000;
        assert.equal((await call(issuer,"fleet"))[0].state,"delayed");
        assert.equal((await call(credential,"policy",target)).policy,null);
        assert.equal((await authorize()).activityAuthorization.authorized,false);
        const fresh = {...policy,revision:"4",expiresAt:iso(60000)};
        await publish(fresh);
        beat.policyHash = parsePolicy(fresh).hash;
        assert.ok((await authorize()).activityAuthorization.authorized);
        await call(issuer,"decommission",target);
        await deny(401,credential,"bulk",{...batch,policyHash:beat.policyHash,rows:retained});
        await deny(401,credential,"heartbeat",beat);
        await deny(409,issuer,"enroll",{device,subject:"test"});
        const final = await call(issuer,"fleet");
        assert.equal(final[0].state,"revoked");
        const audit = await call(auditor,"audit");
        assert.deepEqual(audit.filter(r => r.action === "publish").map(r => r.target),["1","2","3","4"]);
        for (const op of ["rotate","read","export","delete","decommission"])
            assert.ok(audit.some(r => r.action === op));
        return { labOnly:true, reconciled:exported.length, retained:retained.length, view, final };
    } finally {
        if (server) await server.close();
        fleet?.close();
        fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});
    }
}

if (import.meta.main) {
    const report = await drill();
    const hash = createHash("sha256");
    for (const file of ["./drill.mjs","./fleet.mjs","./loopback.mjs","../../src/privacy/policy.js"])
        hash.update(fs.readFileSync(new URL(file,import.meta.url)));
    report.sourceSha256 = hash.digest("hex");
    report.runAt = new Date().toISOString();
    fs.mkdirSync("output/phase14",{recursive:true});
    fs.writeFileSync("output/phase14/fleet.json",JSON.stringify(report,null,2) + "\n");
    console.table(report.view);
    console.table(report.final);
    console.log("Synthetic IDs reconciled:",report.reconciled,"Retained after deletion:",report.retained);
}
