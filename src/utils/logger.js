import fs from "fs";
import path from "path";
import pino from "pino";
import config from "../config/index.js";

/**
 * Production logging target.
 *
 * V1/early V2 shipped stdout-only logging, which is fine for a foreground
 * process but for a background Windows agent running for a year, stdout is
 * usually redirected to a single file that never rotates and grows without
 * bound. `pino-roll` gives us size-based rotation with automatic pruning of
 * old files so the agent doesn't slowly fill the disk with logs. Rotated
 * files past the configured retention are pruned by the maintenance worker
 * (see workers/maintenance.worker.js), the same way DB/backup retention is
 * handled.
 */
function buildTransport() {
    if (!config.isProduction) {
        // Pretty-printing is for humans watching a terminal.
        return {
            target: "pino-pretty",
            options: { colorize: true },
        };
    }

    try {
        const logDir = path.resolve(config.logging.dir);
        fs.mkdirSync(logDir, { recursive: true });

        return {
            target: "pino-roll",
            options: {
                file: path.join(logDir, config.logging.fileName),
                size: `${config.logging.maxSizeMb}m`,
                frequency: "daily",
                mkdir: true,
                dateFormat: "yyyy-MM-dd",
                // Keep at most N rotated files (plus the active one) so log
                // volume is self-bounding regardless of verbosity.
                limit: { count: config.logging.retentionDays },
            },
        };
    } catch {
        // If we can't set up file rotation (e.g. no write permission), fall
        // back to plain stdout rather than crashing the agent over logging.
        // eslint-disable-next-line no-console
        console.error("Failed to configure log rotation, falling back to stdout");
        return undefined;
    }
}

// Only application-authored messages and known numeric measurements may leave
// the process. Drop entire objects (including Errors) before Pino serializes them.
const measurements = new Set([
    "queueRows", "queueBytes", "freeBytes", "pending", "held",
    "attempt", "maxAttempts", "delayMs", "status", "count", "durationMs",
    "offlineDurationMs", "consecutiveFailures", "activitiesDeleted", "snapshotsDeleted",
    "activityRetentionDays", "snapshotRetentionDays", "deleted",
]);

export function safeLogRecord(record) {
    const msg = typeof record === "string" ? record : record?.msg;
    const safe = { msg: typeof msg === "string" ? msg : "EMS event" };
    for (const key of measurements) {
        if (Number.isFinite(record?.[key])) safe[key] = record[key];
    }
    return safe;
}

const logger = pino({
    base: null,
    hooks: {
        logMethod(args, method) {
            return method.call(this, safeLogRecord(args[0]));
        },
    },
    level: config.logLevel,
    transport: buildTransport(),
});

export default logger;
