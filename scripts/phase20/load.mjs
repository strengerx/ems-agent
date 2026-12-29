import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { makeBatch, verifyReceipt } from "../../src/services/receipt.js";

// Runs only inside Phase 17's disposable loopback stack.
export async function runLoad({apiImport, agentImport, Device, Activity, subject, ticket, bulk, key, rows}) {
    const {createDeviceCredential} = await apiImport("services/device-credential.service.js");
    const {authorizeActivity} = await apiImport("modules/activity/receipt.js");
    const {signRequest} = await agentImport("services/auth.service.js");
    const initial = await Activity.countDocuments();
    const fleet = await Promise.all(Array.from({length:4}, async () => {
        const device = await Device.create({deviceId:randomUUID(), employeeId:subject.id});
        const secret = await createDeviceCredential(device.id);
        return {device, secret};
    }));
    const timings = [];
    let throttled = 0;
    const send = async ({device,secret}, size) => {
        const {grant} = await authorizeActivity(device,ticket);
        await Device.updateOne({_id:device.id},{activityGrant:grant});
        const batch = makeBatch({device_id:device.deviceId,service_server_id:device.id},
            Array.from({length:size},()=>({...rows[0],uuid:randomUUID(),device_id:device.deviceId,policy_id:grant.scope})));
        const start = performance.now();
        const post = () => fetch(bulk,{method:"POST",body:JSON.stringify(batch),headers:{
            "Content-Type":"application/json","X-Agent-Api-Key":key,
            ...signRequest("POST",bulk,batch,device.id,secret)}});
        let reply = await post();
        if (reply.status === 429) {
            const seconds = Number(reply.headers.get("retry-after"));
            assert.ok(seconds > 0 && seconds <= 60);
            await reply.body.cancel();
            throttled++;
            await delay(seconds*1000);
            const renewed = await authorizeActivity(device,ticket);
            assert.equal(renewed.grant.scope,batch.scope);
            await Device.updateOne({_id:device.id},{activityGrant:renewed.grant});
            reply = await post(); // same events, new nonce and timestamp
        }
        assert.equal(reply.status,200);
        const outcomes = verifyReceipt(batch,await reply.json());
        assert.equal(outcomes.size,size);
        assert.ok([...outcomes.values()].every(status=>status==="accepted"));
        timings.push(performance.now()-start);
    };
    const start = performance.now();
    for (let i=0;i<3;i++) await Promise.all(fleet.map(item=>send(item,25)));
    const elapsed = performance.now()-start;
    timings.sort((a,b)=>a-b);
    console.log({events:300,elapsedMs:Math.round(elapsed),eventsPerSecond:Math.round(300000/elapsed),
        medianBatchMs:Math.round(timings[5]),maxBatchMs:Math.round(timings.at(-1))});
    assert.equal(await Activity.countDocuments(),initial+300);

    await Promise.all(fleet.map(item=>send(item,100)));
    const plan = await Activity.find().sort({startedAt:-1,_id:-1}).limit(20).explain("executionStats");
    assert.ok(plan.executionStats.totalDocsExamined<=20);
    const cpu = process.cpuUsage();
    const rss = process.memoryUsage().rss;
    const until = performance.now()+(process.argv.includes("--soak") ? 60000 : 3000);
    let rounds = 0;
    do {
        await Promise.all(fleet.map(item=>send(item,10)));
        rounds++;
        await delay(500);
    } while (performance.now()<until);
    assert.equal(await Activity.countDocuments(),initial+700+rounds*40);
    console.log({rounds,throttled,totalRows:initial+700+rounds*40,cpuUs:process.cpuUsage(cpu),
        rssDeltaMiB:Math.round((process.memoryUsage().rss-rss)/1048576)});
}
