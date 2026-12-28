import dotenv from "dotenv";
import { createRequire } from "module";

dotenv.config({ quiet: true });

const require = createRequire(import.meta.url);
const pkg = require("../../package.json");

const env = process.env.NODE_ENV || "development";
const isProduction = env === "production";

// Timing intervals (ms) for the background workers.
const timings = {
    activityPollIntervalMs: 2_000,
    heartbeatIntervalMs: 10_000,
    heartbeatMaxBackoffMs: 120_000,
    activitySyncIntervalMs: 30_000,
    activitySyncBatchSize: 100,
    activitySyncMaxBackoffMs: 120_000,
    registrationRetryIntervalMs: 10_000,
    registrationRetryMaxBackoffMs: 120_000,

    // How often the maintenance worker runs its retention sweep (delete old
    // synced rows). Runs infrequently since it's a background housekeeping
    // task, not a latency-sensitive one.
    maintenanceIntervalMs: Number(
        process.env.MAINTENANCE_INTERVAL_MS || 6 * 60 * 60 * 1000 // 6h
    ),

    // How often the maintenance worker runs a WAL checkpoint(TRUNCATE).
    // Kept short so the -wal file never grows unbounded between runs.
    walCheckpointIntervalMs: Number(
        process.env.WAL_CHECKPOINT_INTERVAL_MS || 30 * 60 * 1000 // 30m
    ),

    // ANALYZE/VACUUM are heavier and only need to run occasionally.
    walAnalyzeIntervalMs: Number(
        process.env.WAL_ANALYZE_INTERVAL_MS || 24 * 60 * 60 * 1000 // 24h
    ),
    walVacuumIntervalMs: Number(
        process.env.WAL_VACUUM_INTERVAL_MS || 7 * 24 * 60 * 60 * 1000 // 7d
    ),
};

// Retry/backoff policy for outbound HTTP calls to the EMS server.
const retry = {
    maxAttempts: 3,
    baseDelayMs: 500,
    maxDelayMs: 5_000,
};

// How long synced/inactive data is kept locally before automatic cleanup.
// Unsynced records are never deleted regardless of age (see maintenance
// service), so these only bound disk growth once the server has the data.
const retention = {
    activityRetentionDays: Number(process.env.ACTIVITY_RETENTION_DAYS || 90),
    snapshotRetentionDays: Number(process.env.SNAPSHOT_RETENTION_DAYS || 30),
    migrationBackupRetentionDays: Number(
        process.env.MIGRATION_BACKUP_RETENTION_DAYS || 30
    ),
};

// Outbound HTTP connection pooling. Reusing TCP/TLS connections across the
// heartbeat/sync/registration calls this agent makes every few seconds
// avoids paying a fresh TCP+TLS handshake per request.
const http = {
    keepAlive: true,
    keepAliveMsecs: 15_000,
    maxSockets: 10,
    maxFreeSockets: 5,
    freeSocketTimeoutMs: 30_000,
};

// Consecutive network-error threshold before the agent considers itself
// "offline" and reduces retry pressure. A single failed request is not
// enough signal on its own (could be a one-off blip).
const network = {
    offlineThreshold: Number(process.env.OFFLINE_FAILURE_THRESHOLD || 3),
};

// Log rotation (production only — see utils/logger.js). Keeps the agent's
// own log file from growing unbounded over a year of continuous uptime.
const logging = {
    dir: process.env.LOG_DIR || "logs",
    fileName: "agent.log",
    maxSizeMb: Number(process.env.LOG_MAX_SIZE_MB || 10),
    retentionDays: Number(process.env.LOG_RETENTION_DAYS || 14),
};

const config = {
    env,
    isProduction,
    logLevel: process.env.LOG_LEVEL || (isProduction ? "info" : "debug"),

    enrollToken: (process.env.E_TOKEN || "").trim(),
    allowLabHttp: process.env.EMS_ALLOW_LAB_HTTP === "true",
    allowedOrigins: (process.env.EMS_ALLOWED_ORIGINS || "").split(",").map(s => s.trim()).filter(Boolean),
    agentVersion: process.env.AGENT_VERSION || pkg.version,

    server: {
        registerUrl:
            process.env.DEVICE_REGISTER_URL ||
            "http://localhost:3000/api/devices/register",
        heartbeatUrl:
            process.env.DEVICE_HEARTBEAT_URL ||
            "http://localhost:3000/api/devices/heartbeat",
        activitySyncUrl:
            process.env.DEVICE_ACTIVITY_SYNC_URL ||
            "http://localhost:3000/api/activities/bulk",
    },

    timings,
    retry,
    retention,
    http,
    network,
    logging,
};

export function validateDestination(value, policy = config) {
    let url;
    try { url = new URL(value); }
    catch { throw new Error("Invalid EMS endpoint"); }
    if (url.username || url.password || url.hash || url.search || /[\\\s]/.test(value)) {
        throw new Error("EMS endpoints must not include credentials, query, fragment or whitespace");
    }
    const lab = ["development", "test"].includes(policy.env) && policy.allowLabHttp;
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (url.protocol === "http:" && lab && loopback) return url;
    if (url.protocol !== "https:" || !policy.allowedOrigins.includes(url.origin)) {
        throw new Error("EMS requires an approved HTTPS origin");
    }
    return url;
}

export function validateConfig() {
    for (const url of Object.values(config.server)) validateDestination(url);
}

export default config;
