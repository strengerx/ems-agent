import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { distribution, drain, fleet } from "../scripts/phase11/model.mjs";

test("performance model separates the audit scenario from current worker defaults", () => {
    const original = fleet(10000,5000);
    assert.equal(original.heartbeatRps,800);
    assert.equal(Math.round(original.rowsPerMinute),185);
    assert.equal(Math.round(original.drainMinutes),63);
    const now = fleet(10000);
    assert.equal(now.defaultBulkRps,0);
    assert.equal(Math.round(now.heartbeatRps),909);
    assert.equal(Math.round(now.backloggedBulkRps),323);
    assert.equal(now.firstSecondHeartbeatAttempts,10000);
    assert.equal(Math.round(now.rowsPerMinute),194);
    assert.equal(fleet(10000,2000,25,0.1).drainMinutes,null);
    assert.throws(() => fleet(-1));
    assert.throws(() => fleet(1,2000,25,1.1));
});

test("revisit forecasts when production cadence or jitter changes", () => {
    const read = file => fs.readFileSync(new URL("../src/"+file,import.meta.url),"utf8").replaceAll("_","");
    const config = read("config/index.js").replaceAll(/\s/g,"");
    for (const [key,value] of Object.entries({networkStartupJitterMs:1000,heartbeatIntervalMs:10000,
        activitySyncIntervalMs:30000,activitySyncBatchSize:100,activityPollIntervalMs:2000})) {
        assert.ok(config.includes(key+":"+value+","),key);
    }
    for (const name of ["heartbeat","activity-sync"]) {
        const worker = read("workers/"+name+".worker.js");
        assert.match(worker,/jitter:\s*2000,/);
        assert.match(worker,/startupJitter:\s*config.timings.networkStartupJitterMs/);
    }
});

test("recovery conserves events, reports instability and counts service opportunities", () => {
    assert.equal(drain({arrivals:0}).minutes,3100/60);
    const ideal = drain(), partial = drain({every:2});
    assert.equal(ideal.received,10000+ideal.added);
    assert.equal(ideal.pending,0);
    assert.ok(ideal.minutes > 59 && ideal.minutes < 61);
    assert.ok(partial.minutes > 2*ideal.minutes);
    assert.deepEqual(drain({every:8}),{stable:false,minutes:null});
    assert.throws(() => drain({seconds:0}));
    assert.throws(() => drain({arrivals:NaN}));
});

test("latency uses nearest ranks without mutating raw observations", () => {
    const values = Array.from({length:100},(_,i) => 100-i);
    assert.deepEqual(distribution(values),{count:100,p50:50,p95:95,p99:99,max:100});
    assert.equal(values[0],100);
    assert.throws(() => distribution([]));
    assert.throws(() => distribution([Infinity]));
});
