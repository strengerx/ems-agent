import config from "../config/index.js";
import { startWorker } from "../utils/worker.js";
import { runIfDue, pruneOldBackups } from "../database/housekeeping.js";
import db from "../database/sqlite.js";
import {
    runRetentionSweep,
    runWalCheckpoint,
    runAnalyze,
    runVacuum,
} from "../database/maintenance.js";

/**
 * Requirement #2: periodic retention sweep (deletes synced activities /
 * snapshots past their retention window) plus pruning of old migration
 * backup files. Runs on its own long interval (config.timings.maintenanceIntervalMs,
 * default 6h) — this is pure housekeeping, not something that needs to run
 * often, and each run is one transaction for both retention windows.
 */
export function startRetentionWorker() {
    return startWorker({
        name: "Retention Maintenance",
        interval: config.timings.maintenanceIntervalMs,
        task: async () => {
            const nextIntervalMs = runIfDue(db, "retention", config.timings.maintenanceIntervalMs, () => {
                runRetentionSweep(db);
                pruneOldBackups(config.dataDir, config.retention.migrationBackupRetentionDays);
            });
            return { nextIntervalMs };
        },
    });
}

/**
 * Requirement #7: WAL maintenance. Checkpointing runs frequently (default
 * every 30m) since it's cheap and keeps the -wal file from growing. ANALYZE
 * and VACUUM are heavier, so they only run once their own (much longer)
 * interval has elapsed, tracked independently of the checkpoint cadence.
 */
export function startWalMaintenanceWorker() {
    return startWorker({
        name: "WAL Maintenance",
        interval: config.timings.walCheckpointIntervalMs,
        task: async () => {
            const now = Date.now();
            const nextIntervalMs = Math.min(
                runIfDue(db, "checkpoint", config.timings.walCheckpointIntervalMs, () => runWalCheckpoint(db), now),
                runIfDue(db, "analyze", config.timings.walAnalyzeIntervalMs, () => runAnalyze(db), now, true),
                runIfDue(db, "vacuum", config.timings.walVacuumIntervalMs, () => runVacuum(db), now, true)
            );
            return { nextIntervalMs };
        },
    });
}

export default { startRetentionWorker, startWalMaintenanceWorker };
