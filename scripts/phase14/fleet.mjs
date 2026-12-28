// Disposable synthetic tenants only. Never mounted by the Windows agent.
import { DatabaseSync } from "node:sqlite";
import { randomBytes, createHash } from "node:crypto";
import { parsePolicy } from "../../src/privacy/policy.js";

const key = () => randomBytes(32).toString("hex");
const hash = value => createHash("sha256").update(value).digest("hex");
const id = value => typeof value === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(value);
const uuid = value => typeof value === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value);
function check(ok, status = 400) {
    if (!ok) throw Object.assign(Error("Request denied"), { status });
}

export function openFleet(file, now = Date.now) {
    const db = new DatabaseSync(file);
    db.exec(`PRAGMA synchronous=FULL;
        CREATE TABLE IF NOT EXISTS devices(org TEXT, device TEXT, subject TEXT, credential TEXT UNIQUE,
            revoked INTEGER DEFAULT 0, seen INTEGER, mode TEXT, covered INTEGER, total INTEGER,
            untilMs INTEGER DEFAULT 0, PRIMARY KEY(org,device));
        CREATE TABLE IF NOT EXISTS policies(org TEXT, revision INTEGER, body TEXT, PRIMARY KEY(org,revision));
        CREATE TABLE IF NOT EXISTS records(org TEXT, device TEXT, uuid TEXT, body TEXT, PRIMARY KEY(org,device,uuid));
        CREATE TABLE IF NOT EXISTS audit(org TEXT, at INTEGER, actor TEXT, action TEXT, target TEXT); `);
    const one = (sql,...args) => db.prepare(sql).get(...args);
    const all = (sql,...args) => db.prepare(sql).all(...args);
    const write = (sql,...args) => db.prepare(sql).run(...args);
    const operators = new Map();
    // Out-of-band lab fixture provisioning, never an HTTP operation.
    function provision(org, role, actor) {
        check(id(org) && id(actor) && ["admin","support","privacy","auditor"].includes(role));
        const token = key();
        operators.set(hash(token), { org, role, actor });
        return token;
    }
    function dispatch(token, action, input) {
        check(typeof token === "string" && /^[a-f0-9]{64}$/.test(token),401);
        const secret = hash(token);
        const agent = one("SELECT * FROM devices WHERE credential=? AND revoked=0",secret);
        const principal = operators.get(secret) ?? (agent && {
            org:agent.org, role:"device", actor:"device:" + agent.device,
        });
        check(principal,401);
        const {org, role, actor} = principal;
        check(input && typeof input === "object" && !Array.isArray(input));
        const { device } = input;
        check(!("org" in input) && (!agent || agent.device === device),403);
        const at = now();
        const log = target => write("INSERT INTO audit VALUES(?,?,?,?,?)",org,at,actor,action,target);
        const requireRole = (...roles) => check(roles.includes(role),403);
        const policy = JSON.parse(one("SELECT body FROM policies WHERE org=? ORDER BY revision DESC LIMIT 1",org)?.body ?? "null");
        const current = parsePolicy(policy);
        const valid = current && Date.parse(current.expiresAt) > at;
        if (action === "audit") {
            requireRole("auditor");
            log("tenant");
            return all("SELECT at,actor,action,target FROM audit WHERE org=? ORDER BY rowid",org);
        }
        if (action === "fleet") {
            requireRole("support","admin");
            log("tenant");
            return all("SELECT device,seen,mode,covered,total,revoked,untilMs FROM devices WHERE org=? ORDER BY device",org)
                .map(row => {
                    const online = !row.revoked && row.seen !== null && at >= row.seen && at - row.seen < 60000;
                    const state = row.revoked ? "revoked" : row.mode === "repair-required" ? row.mode :
                        !online ? "delayed" : row.mode === "collecting" && (!valid || row.untilMs <= at) ? "paused" : row.mode;
                    return { device:row.device, online, state, lastSeen:row.seen,
                        coveredSeconds:row.covered, unknownSeconds:row.total === null ? null : row.total - row.covered };
                });
        }
        if (action === "publish") {
            requireRole("admin");
            const p = input.policy;
            check(parsePolicy(p) && Date.parse(p.expiresAt) > at &&
                Object.keys(p).every(k => ["revision","expiresAt","days","startMinute","endMinute","apps","exclude"].includes(k)));
            check(/^[1-9]\d{0,8}$/.test(p.revision) && +p.revision > +(policy?.revision ?? 0),409);
            write("INSERT INTO policies VALUES(?,?,?)",org,+p.revision,JSON.stringify(p));
            write("UPDATE devices SET untilMs=0 WHERE org=?",org);
            log(p.revision);
            return { revision:p.revision };
        }
        check(id(device));
        const row = one("SELECT * FROM devices WHERE org=? AND device=?",org,device);
        if (action === "enroll") {
            requireRole("admin");
            check(id(input.subject));
            check(!row,409);
            const credential = key();
            write("INSERT INTO devices(org,device,subject,credential) VALUES(?,?,?,?)",org,device,input.subject,hash(credential));
            log(device);
            return { credential };
        }
        check(row,403);
        if (action === "rotate" || action === "decommission") {
            requireRole("admin");
            check(!row.revoked,409);
            const credential = action === "rotate" ? key() : null;
            write("UPDATE devices SET revoked=?,credential=?,untilMs=0 WHERE org=? AND device=?",
                credential ? 0 : 1, credential && hash(credential),org,device);
            log(device);
            return credential ? { credential } : { revoked:true };
        }
        if (action === "read" || action === "export") {
            requireRole("privacy");
            log(device);
            return all("SELECT body FROM records WHERE org=? AND device=? AND body IS NOT NULL ORDER BY uuid",org,device)
                .map(r => JSON.parse(r.body));
        }
        if (action === "delete") {
            requireRole("privacy");
            check(uuid(input.uuid));
            // Tombstones also block late retries and offline events not yet received.
            write("INSERT INTO records VALUES(?,?,?,NULL) ON CONFLICT(org,device,uuid) DO UPDATE SET body=NULL",org,device,input.uuid);
            log(device + ":" + input.uuid);
            return { deleted:true };
        }
        requireRole("device");
        if (action === "policy") return { policy:valid ? policy : null };
        if (action === "deletions") return all("SELECT uuid FROM records WHERE org=? AND device=? AND body IS NULL",org,device);
        if (action === "heartbeat") {
            const { mode, covered, total } = input;
            check(["online","paused","repair-required","collecting"].includes(mode));
            check(Number.isSafeInteger(total) && Number.isSafeInteger(covered) && covered >= 0 && covered <= total && total <= 86400);
            const authorized = Boolean(valid && mode === "collecting" && input.policyHash === current.hash);
            const until = authorized ? Math.min(at + 30000,Date.parse(policy.expiresAt)) : 0;
            write("UPDATE devices SET seen=?,mode=?,covered=?,total=?,untilMs=? WHERE org=? AND device=?",
                at,mode,covered,total,until,org,device);
            return { success:true, activityAuthorization:authorized ? { authorized, policyHash:current.hash,
                serverId:device, subjectId:row.subject, expiresAt:new Date(until).toISOString() } : { authorized } };
        }
        check(action === "bulk" && valid && row.seen <= at && row.untilMs > at && input.policyHash === current.hash,403);
        check(Array.isArray(input.rows) && input.rows.length > 0 && input.rows.length <= 100);
        const seen = new Set();
        const activities = input.rows.map(event => {
            check(event && event.deviceId === device,403);
            const {uuid:uid,appName,startedAt,endedAt,duration} = event;
            check(uuid(uid) && !seen.has(uid) && Object.keys(event).length === 6);
            seen.add(uid);
            check(current.apps.includes(appName) && !current.exclude.includes(appName));
            const start = Date.parse(startedAt), end = Date.parse(endedAt);
            for (const [ms,text] of [[start,startedAt],[end,endedAt]]) {
                const date = new Date(ms);
                const minute = date.getHours()*60 + date.getMinutes();
                check(Number.isFinite(ms) && date.toISOString() === text && current.days.includes(date.getDay()) &&
                    minute >= current.startMinute && minute < current.endMinute);
            }
            check(start <= end && end <= at && new Date(start).toDateString() === new Date(end).toDateString() &&
                typeof duration === "number" && duration === (end-start)/1000);
            const body = JSON.stringify({uuid:uid,deviceId:device,appName,startedAt,endedAt,duration,policyHash:current.hash});
            const existing = one("SELECT body FROM records WHERE org=? AND device=? AND uuid=?",org,device,uid);
            check(!existing || existing.body === body,409);
            if (!existing) write("INSERT INTO records VALUES(?,?,?,?)",org,device,uid,body);
            return { uuid:uid, deviceId:device, accepted:true, duplicate:Boolean(existing) };
        });
        return { success:true, data:{ activities } };
    }
    return { provision, close:() => db.close(), request(token,action,input = {}) {
        db.exec("BEGIN IMMEDIATE");
        try {
            const reply = dispatch(token,action,input);
            db.exec("COMMIT");
            return reply;
        } catch (error) {
            db.exec("ROLLBACK");
            throw error;
        }
    }};
}
