import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import Database from "better-sqlite3";
import logger from "../utils/logger.js";
import { runMigrations } from "./migrations.js";

const srcDbPath = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    "..",
    "agent.db"
);
const rootDbPath = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "..",
    "..",
    "agent.db"
);

let dbPath = rootDbPath;

if (fs.existsSync(srcDbPath) && !fs.existsSync(rootDbPath)) {
    fs.copyFileSync(srcDbPath, rootDbPath);
    logger.info({
        msg: "Migrated SQLite database from src/agent.db to workspace root agent.db",
        from: srcDbPath,
        to: rootDbPath,
    });
}

if (fs.existsSync(rootDbPath)) {
    dbPath = rootDbPath;
} else if (fs.existsSync(srcDbPath)) {
    dbPath = srcDbPath;
}

const backupsDir = path.join(path.dirname(dbPath), "backups");

const db = new Database(dbPath);

logger.info({ msg: "SQLite opened", path: dbPath });

db.pragma("journal_mode = WAL");

db.exec(`
    CREATE TABLE IF NOT EXISTS activities (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        device_id TEXT NOT NULL,
        app_name TEXT,
        window_title TEXT,
        
        uuid TEXT NOT NULL,

        started_at DATETIME NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        ended_at DATETIME,
        duration INTEGER NOT NULL DEFAULT 0,

        sync_status INTEGER NOT NULL DEFAULT 0,

        created_at DATETIME NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
    );

    CREATE INDEX IF NOT EXISTS idx_activities_sync_pending
        ON activities (sync_status, ended_at, started_at);

    CREATE TABLE IF NOT EXISTS device (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        device_id TEXT NOT NULL UNIQUE,
        mac_address TEXT UNIQUE,
        service_server_id TEXT UNIQUE,
        hostname TEXT,
        registered INTEGER DEFAULT 0,
        secret TEXT NULL,
        created_at DATETIME DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
    );

    CREATE TABLE IF NOT EXISTS system_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        device_id TEXT,
        mac_address TEXT,
        service_server_id TEXT,
        hostname TEXT,
        category TEXT,
        payload TEXT NOT NULL,
        created_at DATETIME NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
    );

    CREATE INDEX IF NOT EXISTS idx_system_snapshots_device
        ON system_snapshots (device_id, mac_address, service_server_id, category);

    CREATE TABLE IF NOT EXISTS system_info (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        device_id TEXT UNIQUE,
        mac_address TEXT UNIQUE,
        service_server_id TEXT UNIQUE,
        hostname TEXT,
        payload TEXT NOT NULL,
        updated_at DATETIME NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
    );

    CREATE INDEX IF NOT EXISTS idx_system_info_lookup
        ON system_info (device_id, mac_address, service_server_id);
`);

logger.info("SQLite initialized");

// Additive, idempotent schema migrations (e.g. activities.uuid). Safe to run
// on every startup — see database/migrations.js for details.
runMigrations(db, dbPath, backupsDir);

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
