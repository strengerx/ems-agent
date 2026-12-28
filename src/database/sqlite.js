import { createCapacity } from "./capacity.js";
import path from "path";
import config from "../config/index.js";
import { prepareStorage } from "../config/storage.js";
import Database from "better-sqlite3";
import logger from "../utils/logger.js";
import { runMigrations } from "./migrations.js";

prepareStorage();
const dbPath = path.join(config.dataDir, "agent.db");
const backupsDir = path.join(path.dirname(dbPath), "backups");

const db = new Database(dbPath);

export let capacity;
try {
    try { runMigrations(db, dbPath, backupsDir); }
    catch (error) { throw Object.assign(Error(error.message,{cause:error}),{code:"EMS_MIGRATION"}); }
    db.pragma("journal_mode = WAL");
    db.pragma("journal_size_limit = 16777216"); // Reclaim oversized WAL on reuse, not a hard quota.
    capacity = createCapacity(db, {
        root: config.dataDir, logDir: config.logging.dir, byteLimit: config.queueByteLimit,
        report: status => logger.warn({
            msg: status.paused ? "Collection paused: " + status.reason : "Collection resumed",
            ...status,
        }),
    });
    capacity.check();
} catch (error) {
    db.close();
    throw error;
}

/**
 * Closes the underlying SQLite connection. Called during graceful shutdown
 * so WAL checkpoints flush cleanly instead of relying on the OS to tear
 * the process down (V1 never did this).
 */
export function closeDatabase() {
    if (db.open) {
        db.close();
        logger.info("SQLite connection closed");
    }
}

export { dbPath, backupsDir };
export default db;
