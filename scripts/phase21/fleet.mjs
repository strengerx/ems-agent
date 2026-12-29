import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";

export async function runFleet({apiImport,agentImport,Device,base,socket,headers,pass,mongoose,subject}) {
    const {createDeviceCredential} = await apiImport("services/device-credential.service.js");
    const {signRequest} = await agentImport("services/auth.service.js");
    const peer = fork(new URL("./peer.mjs",import.meta.url),[],{
        windowsHide:true,stdio:["ignore","ignore","inherit","ipc"],
    });
    const done = once(peer,"exit");
    const wait = (source,event) => once(source,event,{signal:AbortSignal.timeout(15000)});
    try {
        const [{port}] = await Promise.race([wait(peer,"message"),done.then(()=>{throw Error("Peer stopped");})]);
        const remote = "http://127.0.0.1:"+port;
        const devices = await Device.insertMany(Array.from({length:100},()=>({
            employeeId:subject.id,deviceId:randomUUID(),
        })));
        const secrets = new Map();
        for (const device of devices) secrets.set(device.id,await createDeviceCredential(device.id));
        async function heartbeat(device,origin,expected=200) {
            const url = origin+"/api/devices/heartbeat";
            const body = {id:device.id,deviceId:device.deviceId};
            const response = await fetch(url,{method:"POST",body:JSON.stringify(body),
                headers:{"Content-Type":"application/json",...signRequest("POST",url,body,device.id,secrets.get(device.id))}});
            await response.arrayBuffer();
            assert.equal(response.status,expected);
            if (expected===429) assert.ok(Number(response.headers.get("retry-after"))>0);
        }
        const update = wait(socket,"heartbeat:update");
        await heartbeat(devices[0],remote);
        assert.equal((await update)[0].id,devices[0].id);
        pass("remote signed heartbeat delivered to authenticated local Socket.IO reader");

        const budgets = mongoose.model("DeviceBudget").collection;
        await budgets.updateOne({_id:devices[0]._id},{$set:{count:599,expiresAt:new Date(Date.now()+60000)}});
        await heartbeat(devices[0],base);
        await heartbeat(devices[0],remote,429);
        await heartbeat(devices[1],remote);
        await budgets.updateOne({_id:devices[0]._id},{$set:{expiresAt:new Date(0)}});
        await heartbeat(devices[0],remote);
        assert.equal((await budgets.findOne({_id:devices[0]._id})).count,1);
        pass("shared device budget, neighbor isolation, Retry-After and reset before TTL cleanup");

        async function sample() {
            const reply = wait(peer,"message");
            peer.send("sample");
            return (await reply)[0];
        }
        const before = await sample();
        const started = performance.now();
        const soak = process.argv.includes("--soak");
        let rounds=0, peak=before.rss;
        do {
            // First four waves alone exceed the old 300/minute single-IP ceiling on node A.
            const origin = rounds<4 || rounds%2===0 ? base : remote;
            for (let i=0;i<devices.length;i+=10)
                await Promise.all(devices.slice(i,i+10).map(device=>heartbeat(device,origin)));
            rounds++;
            peak=Math.max(peak,(await sample()).rss);
            if (soak) await delay(2000);
        } while (rounds<6 || (soak && performance.now()-started<120000));
        const after = await sample();
        assert.equal(await Device.countDocuments({_id:{$in:devices.map(d=>d._id)},lastSeen:{$ne:null}}),100);
        console.log({rounds,requests:rounds*100,seconds:Math.round((performance.now()-started)/1000),
            peerPeakMiB:Math.round(peak/1048576),peerGrowthMiB:Math.round((after.rss-before.rss)/1048576),
            peerCpuMs:Math.round((after.cpu.user+after.cpu.system-before.cpu.user-before.cpu.system)/1000)});
        pass("100 devices sharing one IP across two independent API processes");
        const closed = wait(socket,"disconnect");
        const logout = await fetch(remote+"/api/auth/logout",{method:"POST",headers});
        assert.equal(logout.status,204);
        assert.equal((await closed)[0],"io server disconnect");
        pass("remote logout disconnects the original session room");
    } finally {
        if (peer.connected) peer.disconnect();
        const timer = setTimeout(()=>peer.kill(),5000);
        try { await done; } finally { clearTimeout(timer); }
    }
}
