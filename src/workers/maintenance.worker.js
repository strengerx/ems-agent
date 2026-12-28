import config from "../config/index.js";
import logger from "../utils/logger.js";
import { startWorker } from "../utils/worker.js";
import db, { backupsDir } from "../database/sqlite.js";
import {
    runRetentionSweep,
    pruneOldBackups,
    runWalCheckpoint,
    runAnalyze,
    runVacuum,
} from "../database/maintenance.js";

/**
 * Requirement #2: periodic retention sweep (deletes synced activities /
 * snapshots past their retention window) plus pruning of old migration
 * backup files. Runs on its own long interval (config.timings.maintenanceIntervalMs,
 * default 6h) — this is pure housekeeping, not something that needs to run
 * often, and each run is a couple of fast indexed deletes.
 */
export function startRetentionWorker() {
    return startWorker({
        name: "Retention Maintenance",
        interval: config.timings.maintenanceIntervalMs,
        task: async () => {
            runRetentionSweep(db);
            pruneOldBackups(backupsDir);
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
    // Start the clock at worker-start time (not 0) so ANALYZE/VACUUM wait a
    // full interval before their first run instead of firing immediately
    // alongside every other startup task.
    let lastAnalyzeAt = Date.now();
    let lastVacuumAt = Date.now();

    return startWorker({
        name: "WAL Maintenance",
        interval: config.timings.walCheckpointIntervalMs,
        task: async () => {
            runWalCheckpoint(db);

            const now = Date.now();

            if (now - lastAnalyzeAt >= config.timings.walAnalyzeIntervalMs) {
                runAnalyze(db);
                lastAnalyzeAt = now;
            }

            if (now - lastVacuumAt >= config.timings.walVacuumIntervalMs) {
                runVacuum(db);
                lastVacuumAt = now;
            }
        },
    });
}

export default { startRetentionWorker, startWalMaintenanceWorker };
