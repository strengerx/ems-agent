import { createHash } from "node:crypto";
import { parsePolicy } from "../../src/privacy/policy.js";

const sha = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const uuid = value => typeof value === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value);

function validEvent(event, policy) {
    const {appName,startedAt,endedAt,duration} = event;
    if (Object.keys(event).length !== 6 || typeof appName !== "string" ||
        !policy.apps.includes(appName.toLowerCase()) || policy.exclude.includes(appName.toLowerCase())) return false;
    const start = Date.parse(startedAt), end = Date.parse(endedAt);
    for (const [ms,text] of [[start,startedAt],[end,endedAt]]) {
        const date = new Date(ms);
        const minute = date.getHours()*60 + date.getMinutes();
        if (!Number.isFinite(ms) || date.toISOString() !== text || !policy.days.includes(date.getDay()) ||
            minute < policy.startMinute || minute >= policy.endMinute) return false;
    }
    return start <= end && end <= Date.now() && new Date(start).toDateString() === new Date(end).toDateString()
        && (end-start)/1000 === duration;
}

// Mount only on the dedicated staging listener, after EMS device authentication.
// The assignment is server-owned, not inferred from the submitted tenant or scope.
export async function receiptRoutes({ records, assignment }) {
    await records.createIndex({tenant:1,serverId:1,uuid:1},{unique:true});
    const grants = new Map();
    function principal(req) {
        const serverId = String(req.device._id);
        const binding = assignment(serverId);
        const policy = parsePolicy(binding?.policy);
        if (!req.device.isActive || !binding?.tenant || !binding.subject || !policy ||
            Date.parse(policy.expiresAt) <= Date.now()) return null;
        const deviceId = req.device.deviceId;
        const scope = sha([policy.hash,deviceId,serverId,binding.subject]);
        return { ...binding,policy,serverId,deviceId,scope };
    }
    function heartbeat(req,res) {
        const p = principal(req);
        if (!p || req.body.id !== p.serverId || req.body.activityPolicy?.hash !== p.policy.hash ||
            req.body.activityPolicy.revision !== p.policy.revision) return res.sendStatus(403);
        const until = Math.min(Date.now()+30000,Date.parse(p.policy.expiresAt));
        grants.set(p.serverId,{scope:p.scope,until,tenant:p.tenant});
        res.json({success:true,activityAuthorization:{authorized:true,serverId:p.serverId,
            subjectId:p.subject,policyHash:p.policy.hash,expiresAt:new Date(until).toISOString()}});
    }
    async function bulk(req,res) {
        const p = principal(req);
        const grant = p && grants.get(p.serverId);
        if (!grant || grant.until <= Date.now() || grant.scope !== p.scope || grant.tenant !== p.tenant ||
            req.body.scope !== p.scope || req.body.deviceId !== p.deviceId ||
            req.body.serverId !== p.serverId) return res.sendStatus(403);
        const {activities,...header} = req.body;
        if (header.version !== 1 || !uuid(header.batchId) || Object.keys(header).length !== 5 ||
            !Array.isArray(activities) || !activities.length) return res.sendStatus(400);
        if (activities.length > 100) return res.sendStatus(413);
        if (activities.some(e => !e || e.deviceId !== p.deviceId)) return res.sendStatus(403);
        if (activities.some(e => !uuid(e.uuid)) || new Set(activities.map(e => e.uuid)).size !== activities.length)
            return res.sendStatus(400);
        const results = [];
        for (const event of activities) {
            const sha256 = sha(event);
            let status = "invalid";
            if (validEvent(event,p.policy)) {
                const key = {tenant:p.tenant,serverId:p.serverId,uuid:event.uuid};
                try {
                    // The event itself is the durable receipt: one atomic journaled insert.
                    await records.insertOne({...key,scope:p.scope,sha256,event},
                        {writeConcern:{w:"majority",j:true}});
                    status = "accepted";
                } catch (error) {
                    if (error.code !== 11000) throw error;
                    const saved = await records.findOne(key,{readConcern:{level:"majority"}});
                    if (!saved) throw error;
                    status = saved.sha256 === sha256 && saved.scope === p.scope ? "duplicate" : "conflict";
                }
            }
            results.push({uuid:event.uuid,sha256,status});
        }
        res.json({...header,results});
    }
    return {heartbeat,bulk};
}
