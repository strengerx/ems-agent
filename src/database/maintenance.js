import { setImmediate as yieldTurn } from "node:timers/promises";
import { MiB } from "./capacity.js";
import { purgeSyncedActivitiesOlderThan, purgeSyncedSnapshotsOlderThan } from "../repositories/retention.repository.js";

// Bound rows examined, not just rows deleted. Never hold a writer across a yield.
export async function runRetentionSweep(db, retention, canContinue, now = Date.now()) {
    const cutoff = days => new Date(now - days * 86400000).toISOString();
    const expired = cutoff(retention.activityRetentionDays);
    for (const [table, purge, date] of [
        ["activities", purgeSyncedActivitiesOlderThan, expired],
        ["system_snapshots", purgeSyncedSnapshotsOlderThan, cutoff(retention.snapshotRetentionDays)],
        ["activity_gaps", (db, date, start, end) =>
            db.prepare("DELETE FROM activity_gaps WHERE id>? AND id<=? AND ended_at<?").run(start,end,date), expired],
    ]) {
        const next = db.prepare(`SELECT max(id) FROM
            (SELECT id FROM ${table} WHERE id>? ORDER BY id LIMIT 256)`).pluck();
        let start = 0;
        for (;;) {
            if (!canContinue()) return false;
            const end = next.get(start);
            if (end == null) break;
            purge(db, date, start, end);
            start = end;
            await yieldTurn();
        }
    }
    return true;
}

export function maintenancePolicy(metrics, collecting) {
    const safe = !metrics.paused && !metrics.metricsUnavailable && metrics.freeBytes >= 384 * MiB;
    return {
        checkpoint: safe && metrics.walBytes <= 16 * MiB,
        analyze: safe,
        vacuum: safe && !collecting && metrics.databaseBytes <= 16 * MiB &&
            metrics.freeBytes >= 384 * MiB + 2 * metrics.databaseBytes,
    };
}

export function runWalCheckpoint(db) {
    // Do not wait for readers or a writer to release the WAL.
    return db.pragma("wal_checkpoint(PASSIVE)");
}

export function runAnalyze(db) {
    db.pragma("analysis_limit=400");
    db.exec("ANALYZE");
}

export function runVacuum(db) {
    db.exec("VACUUM");
}
