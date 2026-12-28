import { randomUUID, createHash } from "node:crypto";

export const digest = event => createHash("sha256").update(JSON.stringify(event)).digest("hex");

export function makeBatch(device, rows) {
    return {
        version:1, batchId:randomUUID(), deviceId:device.device_id, serverId:device.service_server_id,
        scope:rows[0].policy_id,
        activities:rows.map(row => ({
            uuid:row.uuid, deviceId:row.device_id, appName:row.app_name,
            startedAt:row.started_at, endedAt:row.ended_at, duration:row.duration,
        })),
    };
}

const exact = (value,keys) => value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value,key));

// Validate the entire envelope before applying even one confirmation.
export function verifyReceipt(batch, reply) {
    const invalid = () => { throw Error("Unverified activity receipt"); };
    const keys = ["version","batchId","deviceId","serverId","scope"];
    if (!exact(reply,[...keys,"results"]) || keys.some(k => reply[k] !== batch[k]) ||
        !Array.isArray(reply.results) || reply.results.length > batch.activities.length) invalid();
    const pending = new Map(batch.activities.map(event => [event.uuid,event]));
    if (pending.size !== batch.activities.length) invalid();
    const outcomes = new Map();
    for (const result of reply.results) {
        if (!exact(result,["uuid","status","sha256"]) || !pending.has(result.uuid) ||
            !["accepted","duplicate","invalid","conflict"].includes(result.status) ||
            result.sha256 !== digest(pending.get(result.uuid))) invalid();
        pending.delete(result.uuid);
        outcomes.set(result.uuid,result.status);
    }
    return outcomes;
}
