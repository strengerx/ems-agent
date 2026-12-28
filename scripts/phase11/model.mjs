// Proposed lab targets, not approved service levels.
export const targets = {
    idleCorePercent: 1, sustainedCorePercent: 3, rssMiB: 160, rssGrowthMiBPerDay: 10,
    extraBatteryPointsPerHour: 1, dbAndWalMiB: 64, sampleP99Ms: 100,
    heartbeatP95Ms: 500, bulkP95Ms: 1500, recoveryMinutes: 75,
};

export function distribution(values) {
    if (!values.length || values.some(v => !Number.isFinite(v) || v < 0)) throw Error("Invalid samples");
    const sorted = [...values].sort((a,b) => a-b);
    const at = q => Number(sorted[Math.ceil(q * sorted.length)-1].toFixed(3));
    return { count:sorted.length, p50:at(0.5), p95:at(0.95), p99:at(0.99), max:at(1) };
}

// Steady state with successful calls shorter than their interval. Bulk RPS
// assumes continuous eligible backlog and explicit opt-in, not the default.
export function fleet(devices, jitterMs = 2000, arrivalsPerMinute = 25, successFraction = 1) {
    if (!Number.isSafeInteger(devices) || devices < 1 ||
        ![jitterMs, arrivalsPerMinute, successFraction].every(n => Number.isFinite(n) && n >= 0) ||
        successFraction > 1) throw Error("Invalid forecast");
    const heartbeatSeconds = 10 + jitterMs/2000;
    const bulkSeconds = 30 + jitterMs/2000;
    const rowsPerMinute = 100 * 60 / bulkSeconds * successFraction;
    const netPerMinute = rowsPerMinute - arrivalsPerMinute;
    return { devices, jitterMs, arrivalsPerMinute, successFraction, heartbeatSeconds, bulkSeconds,
        heartbeatRps:devices/heartbeatSeconds, defaultBulkRps:0, backloggedBulkRps:devices/bulkSeconds,
        rowsPerMinute, netPerMinute, drainMinutes:netPerMinute > 0 ? 10000/netPerMinute : null,
        firstSecondHeartbeatAttempts:devices };
}

// FIFO service at discrete batch boundaries. Success means a complete,
// durable receipt. Lost opportunities are not retried in the same slot.
export function drain({ backlog = 10000, arrivals = 25, seconds = 31, batch = 100, every = 1 } = {}) {
    if (![backlog,seconds,batch,every].every(n => Number.isSafeInteger(n) && n > 0) ||
        !Number.isFinite(arrivals) || arrivals < 0) throw Error("Invalid recovery scenario");
    const capacity = batch * 60 / (seconds * every);
    if (capacity <= arrivals) return { stable:false, minutes:null };
    let pending = backlog, received = 0, added = 0, tick = 0, peak = backlog;
    // A bounded projection, independent of real collector admission limits.
    while (pending && (tick+1)*seconds <= 72*3600) {
        tick++;
        const produced = Math.floor(arrivals * tick * seconds / 60);
        pending += produced - added;
        added = produced;
        peak = Math.max(peak,pending);
        if (tick % every === 0) {
            const count = Math.min(pending,batch);
            pending -= count;
            received += count;
        }
    }
    return { stable:true, minutes:pending ? null : tick*seconds/60, peak, added, received, pending };
}
