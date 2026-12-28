import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { drain, fleet, targets } from "./model.mjs";
import { exerciseStorage, exerciseCadence } from "./storage.mjs";
import { exerciseLoopback } from "./loopback.mjs";

const root = path.resolve(import.meta.dirname,"../..");
const read = file => fs.readFileSync(path.join(root,file));
if (process.version !== "v"+read(".nvmrc").toString().trim()) throw Error("Use pinned Node");
const realtime = process.argv[2] === "--realtime";
if (process.argv.length !== (realtime ? 3 : 2)) throw Error("Expected no argument or --realtime");
const output = path.join(root,"output","phase11");
fs.mkdirSync(output,{recursive:true});
const file = path.join(fs.mkdtempSync(path.join(output,"run-")),"results.json");
const inputs = ["package-lock.json","src/database/capacity.js","src/database/migrations.js","src/database/schema.js",
    "src/database/snapshot.js","src/services/inventory.js","src/repositories/timeline.js",
    "src/config/index.js","src/workers/heartbeat.worker.js","src/workers/activity-sync.worker.js","src/utils/worker.js",
    ...["model","storage","loopback","run"].map(name => "scripts/phase11/"+name+".mjs")];
const report = {
    started:new Date().toISOString(), platform:process.platform, arch:process.arch, node:process.version,
    logicalCPUs:os.cpus().length, ramGiB:Math.round(os.totalmem()/2**30), realtime,
    inputs:Object.fromEntries(inputs.map(name => [name,createHash("sha256").update(read(name)).digest("hex")])),
    status:"incomplete", staging:"not-run", fleetCeiling:null, proposedTargets:targets,
    forecast:{plan:fleet(10000,5000),current:[100,1000,5000,10000].map(n => fleet(n)),
        degraded:fleet(10000,2000,25,0.1), idealDrain:drain(), intermittentDrain:drain({every:2})},
};
function save() {
    fs.writeFileSync(file+".tmp",JSON.stringify(report,null,2)+"\n");
    fs.renameSync(file+".tmp",file);
}
console.log("Evidence:",file);
try {
    report.stage = "cadence";
    save();
    report.cadence = await exerciseCadence();
    report.stage = "storage";
    report.storage = await exerciseStorage(realtime,current => {
        report.progress = current;
        if (realtime || current.hour%12 === 0) save();
    });
    report.stage = "loopback";
    save();
    report.loopback = await exerciseLoopback();
    const s = report.storage, l = report.loopback;
    report.checks = {
        cadence:report.cadence.rows === 15 && report.cadence.active.latenessMs.max < 2000,
        sampledCpu:report.cadence.idle.corePercent <= targets.idleCorePercent &&
            report.cadence.active.corePercent <= targets.sustainedCorePercent,
        sampledRss:s.peak.rssMiB <= targets.rssMiB,
        accounted:s.observed+s.pressure+s.offline+s.missed === 129600 && s.missed === 0 && s.offline === 1800,
        pressure:s.peak.queueRows === 10000 && s.pausedAt !== null && s.resumedAt > s.pausedAt,
        recovered:s.recoveryMinutes !== null && s.recoveryMinutes <= targets.recoveryMinutes,
        sqlite:s.integrity && !s.pending && !s.missing && !s.duplicates && s.received === s.count,
        localLatency:Math.max(s.sampleMs.p99,report.cadence.active.latencyMs.p99) <= targets.sampleP99Ms,
        storage:s.peak.dbAndWalMiB <= targets.dbAndWalMiB,
        receipts:l.expected === l.received && !l.missing && l.duplicates === l.replays && l.replays === 3200,
        injectedFaults:l.stages.every(stage => stage.failures ===
            (stage.fault && stage.fault !== "slow" ? stage.clients : 0)),
    };
    report.status = Object.values(report.checks).every(Boolean) ? "passed-local" : "failed-local";
    console.log(report.status,report.checks);
    if (report.status === "failed-local") process.exitCode = 1;
} finally {
    report.updated = new Date().toISOString();
    save();
}
