export const schema = `
    CREATE TABLE IF NOT EXISTS activities (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        device_id TEXT NOT NULL,
        app_name TEXT,
        window_title TEXT,

        uuid TEXT NOT NULL,
        last_observed_at TEXT,
        quarantine_reason TEXT,

        started_at DATETIME NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        ended_at DATETIME,
        duration INTEGER NOT NULL DEFAULT 0,

        sync_status INTEGER NOT NULL DEFAULT 0,

        created_at DATETIME NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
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
        created_at DATETIME DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE TABLE IF NOT EXISTS system_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        device_id TEXT,
        mac_address TEXT,
        service_server_id TEXT,
        hostname TEXT,
        category TEXT,
        sync_status INTEGER NOT NULL DEFAULT 1,
        payload TEXT NOT NULL,
        created_at DATETIME NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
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
        updated_at DATETIME NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE TABLE IF NOT EXISTS maintenance_schedule (
        task TEXT PRIMARY KEY, last_run_ms INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_system_info_lookup
        ON system_info (device_id, mac_address, service_server_id);
`;
