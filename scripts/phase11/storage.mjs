import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import Database from "better-sqlite3";
import { runMigrations } from "../../src/database/migrations.js";
import { createTimeline } from "../../src/repositories/timeline.js";
import { createCapacity, MiB } from "../../src/database/capacity.js";
import { distribution } from "./model.mjs";

const hour = 3600000;
const base = Date.UTC(2026,0,1);
const device = crypto.randomUUID();
const scope = "a".repeat(64);

export function meter() {
    const cpu = process.cpuUsage(), start = performance.now(), rss = process.memoryUsage.rss();
    return () => {
        const elapsedMs = performance.now()-start;
        const {user,system} = process.cpuUsage(cpu);
        const cpuMs = (user+system)/1000;
        return {elapsedMs,cpuMs,corePercent:100*cpuMs/elapsedMs,rssMiB:process.memoryUsage.rss()/MiB,
            rssDeltaMiB:(process.memoryUsage.rss()-rss)/MiB};
    };
}

// Short process-level baseline at real cadence, separate from fast replay.
// It measures the hot storage path, not desktop APIs, a server or an installer.
export async function exerciseCadence() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(),"ems-cadence-"));
    let db;
    try {
        const file = path.join(root,"agent.db");
        db = new Database(file);
        runMigrations(db,file,path.join(root,"backups"));
        db.pragma("journal_mode=WAL");
        const storage = createCapacity(db,{root});
        const timeline = createTimeline(db,{segmentMs:900000,maxGapMs:4000,admit:storage.admit});
        async function sample(active, slots) {
            const elapsed = meter(), start = performance.now(), latency = [], lateness = [];
            for (let i=0;i<slots;i++) {
                const due = start+i*2000;
                await sleep(Math.max(0,due-performance.now()));
                const begin = performance.now();
                lateness.push(Math.max(0,begin-due));
                if (storage.check().paused) throw Error("Storage unavailable");
                if (active) {
                    timeline.observe(device,{app:i%2 ? "editor.exe" : "viewer.exe",scope});
                    storage.check();
                }
                if (i%5 === 0) storage.health();
                latency.push(performance.now()-begin);
            }
            await sleep(Math.max(0,start+slots*2000-performance.now()));
            timeline.interrupt();
            return { ...elapsed(), latencyMs:distribution(latency), latenessMs:distribution(lateness) };
        }
        const idle = await sample(false,5);
        const active = await sample(true,15);
        return {idle,active,rows:storage.check().queueRows};
    } finally {
        db?.close();
        fs.rmSync(root,{recursive:true,force:true,maxRetries:4});
    }
}

export async function exerciseStorage(realtime, progress) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(),"ems-performance-"));
    const file = path.join(root,"agent.db");
    let db;
    try {
        db = new Database(file);
        runMigrations(db,file,path.join(root,"backups"));
        db.pragma("journal_mode=WAL");
        db.pragma("journal_size_limit=16777216");
        let time = 0;
        const storage = createCapacity(db,{ root, now:() => base+time });
        const timeline = createTimeline(db,{segmentMs:900000,maxGapMs:4000,admit:storage.admit});
        const batch = db.prepare("SELECT id,uuid FROM activities WHERE sync_status=0 AND ended_at IS NOT NULL ORDER BY id LIMIT 100");
        const mark = db.prepare("UPDATE activities SET sync_status=1 WHERE id=? AND sync_status=0");
        const delivered = new Set();
        let duplicates = 0;
        // Local ideal-receipt fixture only. Never exercise live sync or enrollment.
        const accept = db.transaction(() => {
            for (const row of batch.all()) {
                if (delivered.has(row.uuid)) duplicates++;
                delivered.add(row.uuid);
                if (mark.run(row.id).changes !== 1) throw Error("Receipt mismatch");
            }
        });
        const peak = { queueRows:0, queueBytes:0, oldestPendingAgeMs:0, dbAndWalMiB:0, rssMiB:0 };
        const samples = [], hourly = [];
        let observed = 0, pressure = 0, offline = 0, missed = 0, nextBatch = 31000;
        let recoveredAt = null, pausedAt = null, resumedAt = null;
        const elapsed = meter();
        const start = performance.now();
        function measure() {
            const health = storage.health();
            if (health.metricsUnavailable) throw Error("Storage metrics unavailable");
            for (const key of ["queueRows","queueBytes","oldestPendingAgeMs"])
                peak[key] = Math.max(peak[key],health[key] ?? 0);
            peak.dbAndWalMiB = Math.max(peak.dbAndWalMiB,(health.databaseBytes+health.walBytes)/MiB);
            peak.rssMiB = Math.max(peak.rssMiB,process.memoryUsage.rss()/MiB);
            return health;
        }
        for (time=0; time<72*hour; time+=2000) {
            if (realtime) {
                await sleep(Math.max(0,start+time-performance.now()));
                if (performance.now()-start-time >= 2000) {
                    missed++;
                    timeline.interrupt();
                    continue;
                }
            }
            // First 6 hours: heartbeat healthy, bulk unavailable, change every
            // sample. Hour 24: authorization unavailable, no observations.
            const authorized = time < 24*hour || time >= 25*hour;
            if (time >= nextBatch) {
                nextBatch += 31000;
                if (authorized && time >= 6*hour) {
                    accept();
                    if (recoveredAt === null && !batch.get()) recoveredAt = time;
                }
            }
            const begin = performance.now();
            const state = storage.check();
            if (!authorized || state.paused) {
                if (state.paused && state.reason !== "rows") throw Error("Resource guard interrupted fixture");
                if (!authorized) offline++;
                else { pressure++; pausedAt ??= time; }
                timeline.interrupt(state.paused ? "pressure" : "unobserved",state.pausedSince);
            } else {
                if (pausedAt !== null) resumedAt ??= time;
                const index = Math.floor(time/(time < 6*hour ? 2000 : 30000));
                const sample = timeline.observe(device,{app:index%2 ? "editor.exe" : "viewer.exe",scope},base+time,time);
                if (!sample) throw Error("Unaccounted observation");
                storage.check();
                samples.push(performance.now()-begin);
                observed++;
            }
            if (time%60000 === 0 || time === pausedAt) {
                const current = measure();
                if (time%hour === 0) {
                    hourly.push({hour:time/hour,rows:current.queueRows,ageMs:current.oldestPendingAgeMs,
                        ...elapsed()});
                    progress(hourly.at(-1));
                }
            }
        }
        timeline.interrupt();
        measure();
        while (batch.get()) accept();
        const count = db.prepare("SELECT count(*) FROM activities").pluck().get();
        const missing = db.prepare("SELECT uuid FROM activities").all().filter(row => !delivered.has(row.uuid)).length;
        const pending = storage.check().queueRows;
        const resources = elapsed();
        peak.rssMiB = Math.max(peak.rssMiB,resources.rssMiB);
        return { realtime, virtualHours:72, resources, peak, hourly, sampleMs:distribution(samples),
            observed, pressure, offline, missed, pausedAt, resumedAt,
            recoveryMinutes:recoveredAt === null ? null : (recoveredAt-6*hour)/60000,
            count, received:delivered.size, duplicates, missing, pending,
            integrity:db.pragma("integrity_check",{simple:true}) === "ok" };
    } finally {
        db?.close();
        fs.rmSync(root,{recursive:true,force:true,maxRetries:4});
    }
}
