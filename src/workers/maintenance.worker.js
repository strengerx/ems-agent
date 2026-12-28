import config from "../config/index.js";
import { startWorker } from "../utils/worker.js";
import { runIfDue, pruneOldBackups } from "../database/housekeeping.js";
import db, { capacity } from "../database/sqlite.js";
import { getFirstDevice } from "../repositories/device.repository.js";
import { RegistrationStatus } from "../constants/status.constants.js";
import { maintenancePolicy, runRetentionSweep, runWalCheckpoint, runAnalyze, runVacuum } from "../database/maintenance.js";

const retryMs = 60000;
const timings = config.timings;

export function startRetentionWorker() {
    return startWorker({
        name: "Retention Maintenance",
        interval: timings.maintenanceIntervalMs,
        task: async signal => {
            const available = () => !signal.aborted && !capacity.check().paused;
            if (!available()) return retryMs;
            try {
                return await runIfDue(db, "retention", timings.maintenanceIntervalMs, async () => {
                    if (!await runRetentionSweep(db, config.retention, available)) return false;
                    await pruneOldBackups(config.dataDir, config.retention.migrationBackupRetentionDays, Date.now(), signal);
                    return available();
                });
            } catch (error) {
                capacity.failed(error);
                return retryMs;
            }
        },
    });
}

export function startWalMaintenanceWorker() {
    return startWorker({
        name: "WAL Maintenance",
        interval: timings.walCheckpointIntervalMs,
        task: () => {
            if (capacity.check().paused) return retryMs;
            const policy = maintenancePolicy(capacity.health(),
                getFirstDevice()?.registered === RegistrationStatus.REGISTERED);
            const now = Date.now();
            try {
                return Math.min(
                    policy.checkpoint ? runIfDue(db, "checkpoint", timings.walCheckpointIntervalMs,
                        () => runWalCheckpoint(db), now) : retryMs,
                    policy.analyze ? runIfDue(db, "analyze", timings.walAnalyzeIntervalMs,
                        () => runAnalyze(db), now, true) : retryMs,
                    policy.vacuum ? runIfDue(db, "vacuum", timings.walVacuumIntervalMs,
                        () => runVacuum(db), now, true) : timings.walCheckpointIntervalMs
                );
            } catch (error) {
                capacity.failed(error);
                return retryMs;
            }
        },
    });
}

export default { startRetentionWorker, startWalMaintenanceWorker };
