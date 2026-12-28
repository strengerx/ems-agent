import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { makeBatch, verifyReceipt, digest } from "../src/services/receipt.js";

const device = {device_id:"fixture",service_server_id:"issuer"};
const rows = Array.from({length:100},()=>({uuid:randomUUID(),device_id:"fixture",policy_id:"scope"}));
const batch = makeBatch(device,rows);
const {activities,...header} = batch;
const results = activities.slice(0,99).map((event,i) => ({
    uuid:event.uuid,sha256:digest(event),status:i < 97 ? "accepted" : i === 97 ? "duplicate" : "invalid",
}));

test("partial receipts keep omissions pending, preserve UUIDs and rotate batch identity", () => {
    const outcomes = verifyReceipt(batch,{...header,results});
    assert.equal(outcomes.size,99);
    assert.equal(outcomes.get(rows[97].uuid),"duplicate");
    assert.equal(outcomes.get(rows[98].uuid),"invalid");
    assert.equal(outcomes.has(rows[99].uuid),false);
    const retry = makeBatch(device,rows);
    assert.notEqual(retry.batchId,batch.batchId);
    assert.deepEqual(retry.activities,activities);
});

test("reject the entire receipt on ambiguity, conflicting content or foreign identity", () => {
    const good = {...header,results};
    for (const reply of [null,{}, {...good,success:false},{...good,error:"failed"},{...good,version:2},
        {...good,deviceId:"peer"},{...good,serverId:"other"},{...good,scope:"other"},{...good,batchId:randomUUID()},
        {...good,results:[...results,results[0]]},{...good,results:null},
        ...[{uuid:randomUUID()},{status:"pending"},{sha256:"bad"},{accepted:false}].map(change =>
            ({...good,results:[results[0],{...results[97],...change}]}))])
        assert.throws(() => verifyReceipt(batch,reply),/Unverified/);
});
