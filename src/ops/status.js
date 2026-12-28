import fs from "node:fs";
import path from "node:path";
import { randomUUID, createHash } from "node:crypto";

const workerNames = ["registration","collector","heartbeat","sync","retention","wal"];
const privacyStates = ["no-policy","expired","off-hours","declined","not-joined","paused",
    "awaiting-heartbeat","authorized","review-only"];
const metricNames = ["queueRows","queueBytes","pending","held","oldestPendingAgeMs","freeBytes",
    "byteLimit","databaseBytes","walBytes","backupBytes","logBytes"];
const times = ["startedAt","updatedAt","lastObservationAt","lastHeartbeatAt",
    "lastAuthorizedHeartbeatAt","lastAcceptedUploadAt","eligibleSince"];
const enumValue = (v, values) => values.includes(v) ? v : "unknown";
const number = n => Number.isSafeInteger(n) && n >= 0 ? n : null;
const version = v => typeof v === "string" && /^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(v) ? v : null;

// Re-project on read too: never trust an on-disk JSON object as an export.
export function project(raw) {
    const storage = raw.storage ?? {};
    const revision = raw.policyRevision;
    return {
        schema:1, lifecycle:enumValue(raw.lifecycle,["running","stopped","migration-failed","startup-failed"]),
        agentVersion:version(raw.agentVersion), reportedVersion:version(raw.reportedVersion),
        policyRevision:typeof revision === "string" && /^[a-z0-9_-]{1,80}$/i.test(revision) ? revision : null,
        enrollment:enumValue(raw.enrollment,["pending","registered","repair","revoked"]),
        participation:enumValue(raw.participation,privacyStates),
        observing:raw.observing === true, bulkEnabled:raw.bulkEnabled === true,
        unverifiedReceipt:raw.unverifiedReceipt === true,
        ...Object.fromEntries(times.map(key => [key,number(raw[key])])),
        storage:{
            ...Object.fromEntries(metricNames.map(key => [key,number(storage[key])])),
            reason:storage.paused === true ? enumValue(storage.reason,
                ["disk","rows","bytes","unavailable","recovery","write-error"]) : null,
            paused:storage.paused === true, metricsUnavailable:storage.metricsUnavailable === true,
        },
        workers:Object.fromEntries(workerNames.map(key => {
            const worker = raw.workers?.[key] ?? {};
            return [key,{ state:enumValue(worker.state,["starting","running","sleeping","backoff",
                "completed","disabled","repair","revoked","stopped"]),
                failureCount:number(worker.failureCount), failures:number(worker.failures) }];
        })),
    };
}

export function summarize(raw, now = Date.now(), expectedVersion) {
    const s = project(raw);
    const alerts = [];
    const running = s.lifecycle === "running";
    const stale = running && (!s.updatedAt || now < s.updatedAt || now-s.updatedAt > 30000);
    const registered = s.enrollment === "registered";
    const authorized = registered && s.participation === "authorized";
    const delivery = !s.bulkEnabled ? "disabled" : !authorized ? "blocked" :
        s.eligibleSince === null ? "no-eligible-batch" : "pending";
    const collection = s.storage.paused ? "storage-paused" : !registered ? "not-enrolled" :
        !authorized ? s.participation : s.observing ? "observing" : "no-eligible-observation";
    if (s.lifecycle === "migration-failed") alerts.push("migration-failed");
    if (s.lifecycle === "startup-failed") alerts.push("startup-failed");
    if (s.lifecycle === "unknown") alerts.push("status-unavailable");
    if (stale) alerts.push("status-stale");
    if (s.lifecycle !== "unknown" && (!s.agentVersion || s.agentVersion !== s.reportedVersion ||
        (expectedVersion && s.agentVersion !== expectedVersion))) alerts.push("version-drift");
    if (s.unverifiedReceipt) alerts.push("receipt-unverified");
    if (running && !stale) {
        const heartbeat = s.lastHeartbeatAt ?? s.startedAt;
        const healthy = s.lastHeartbeatAt !== null && now-s.lastHeartbeatAt <= 60000;
        if (registered && (!heartbeat || now-heartbeat > 60000)) alerts.push("heartbeat-stale");
        if (healthy && delivery === "pending" &&
            now-Math.max(s.eligibleSince,s.lastAcceptedUploadAt ?? 0) >= 120000) alerts.push("delivery-stalled");
        if (s.storage.paused) alerts.push(s.storage.reason === "disk" ? "disk-pause" : "storage-pause");
        if (s.storage.metricsUnavailable) alerts.push("storage-unavailable");
        if (["repair","revoked"].includes(s.enrollment) || s.workers.registration.failureCount >= 3)
            alerts.push("enrollment-failed");
        if (s.enrollment === "pending" && s.workers.registration.state === "completed") alerts.push("enrollment-pending");
        if (workerNames.some(key => s.workers[key].failureCount >= 3)) alerts.push("worker-failing");
    }
    const inactive = stale ? "unknown" : s.lifecycle;
    return { ...s, collection:running && !stale ? collection : inactive,
        delivery:running && !stale ? delivery : inactive, alerts };
}

const filename = root => path.join(root,"operator-status.json");
export function publish(root, raw) {
    const temp = path.join(root,randomUUID()+".tmp");
    const fd = fs.openSync(temp,"wx",0o600);
    try {
        try { fs.writeFileSync(fd,JSON.stringify(project(raw))); }
        finally { fs.closeSync(fd); }
        fs.renameSync(temp,filename(root));
    } finally { fs.rmSync(temp,{force:true}); }
}

export function readStatus(root, expectedVersion) {
    let raw;
    try {
        const file = filename(root);
        const info = fs.lstatSync(file);
        if (!info.isFile() || info.nlink !== 1 || info.size > 16384) throw Error();
        raw = JSON.parse(fs.readFileSync(file,"utf8"));
        if (raw.schema !== 1) throw Error();
    } catch { raw = {}; }
    return summarize(raw,Date.now(),expectedVersion);
}

export function exportStatus(root, destination, expectedVersion) {
    if (!path.isAbsolute(destination) || !/\.json$/i.test(destination) ||
        path.resolve(destination).toLowerCase() === filename(root).toLowerCase()) throw Error("Invalid export");
    const {policyRevision,...safe} = readStatus(root,expectedVersion);
    safe.policyRevisionHash = policyRevision ? createHash("sha256").update(policyRevision).digest("hex") : null;
    fs.writeFileSync(destination,JSON.stringify(safe,null,2)+"\n",{flag:"wx",mode:0o600});
}
