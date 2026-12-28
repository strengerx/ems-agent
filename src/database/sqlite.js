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

try {
    runMigrations(db, dbPath, backupsDir);
    db.pragma("journal_mode = WAL");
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
