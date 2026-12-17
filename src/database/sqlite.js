import Database from "better-sqlite3";
import logger from "../utils/logger.js";

const db = new Database(process.env.EMS_SECURE_DB_FILE || "agent-secure.db");

db.pragma("journal_mode = WAL");

db.exec(`
CREATE TABLE IF NOT EXISTS activities (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    device_id TEXT NOT NULL,
    app_name TEXT,
    window_title TEXT,
    started_at DATETIME NOT NULL,
    ended_at DATETIME,
    duration INTEGER DEFAULT 0,
    sync_status INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS device (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    device_id TEXT NOT NULL UNIQUE,
    mac_address TEXT UNIQUE,
    service_server_id TEXT UNIQUE,
    hostname TEXT,
    registered INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);`);

logger.info("SQLite initialized");

export default db;
