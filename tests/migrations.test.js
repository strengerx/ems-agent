import test from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import Database from "better-sqlite3";

import { runMigrations } from "../src/database/migrations.js";

function makeFreshDb(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ems-test-"));
    const dbPath = path.join(dir, "agent.db");
    const backupsDir = path.join(dir, "backups");
    const db = new Database(dbPath);
    t.after(() => {
        if (db.open) db.close();
        fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});
    });
    db.pragma("journal_mode = WAL");

    db.exec(`
        CREATE TABLE activities (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            device_id TEXT NOT NULL,
            app_name TEXT,
            window_title TEXT,
            started_at DATETIME NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
            ended_at DATETIME,
            duration INTEGER NOT NULL DEFAULT 0,
            sync_status INTEGER NOT NULL DEFAULT 0,
            created_at DATETIME NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
        );
        CREATE TABLE system_snapshots (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            device_id TEXT,
            mac_address TEXT,
            service_server_id TEXT,
            hostname TEXT,
            category TEXT,
            payload TEXT NOT NULL,
            created_at DATETIME NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
        );
    `);

    return { db, dbPath, backupsDir, dir };
}

test("migration adds uuid column and backfills existing rows", t => {
    const { db, dbPath, backupsDir } = makeFreshDb(t);

    // Insert rows *before* migration runs, simulating an existing device
    // upgrading from a pre-uuid schema.
    db.prepare(
        "INSERT INTO activities (device_id, app_name, window_title) VALUES (?, ?, ?)"
    ).run("dev-1", "chrome", "tab");
    db.prepare(
        "INSERT INTO activities (device_id, app_name, window_title) VALUES (?, ?, ?)"
    ).run("dev-1", "vscode", "file.js");

    runMigrations(db, dbPath, backupsDir);

    const rows = db.prepare("SELECT id, uuid FROM activities").all();
    assert.equal(rows.length, 2);
    for (const row of rows) {
        assert.ok(row.uuid, "existing row should be backfilled with a uuid");
    }
    assert.notEqual(rows[0].uuid, rows[1].uuid, "uuids must be distinct");

    // A pre-migration backup should have been created.
    assert.ok(fs.existsSync(backupsDir));
    assert.ok(fs.readdirSync(backupsDir).length >= 1);
});

test("migration is idempotent (safe to run twice)", t => {
    const { db, dbPath, backupsDir } = makeFreshDb(t);

    runMigrations(db, dbPath, backupsDir);
    const backupCountAfterFirst = fs.readdirSync(backupsDir).length;

    // Running again should not throw, add a second uuid column, or create
    // another backup (nothing changed, so nothing to back up).
    assert.doesNotThrow(() => runMigrations(db, dbPath, backupsDir));

    const cols = db.prepare("PRAGMA table_info(activities)").all();
    const uuidCols = cols.filter((c) => c.name === "uuid");
    assert.equal(uuidCols.length, 1);

    const backupCountAfterSecond = fs.readdirSync(backupsDir).length;
    assert.equal(backupCountAfterSecond, backupCountAfterFirst);
});

test("migration enforces uuid uniqueness going forward", t => {
    const { db, dbPath, backupsDir } = makeFreshDb(t);
    runMigrations(db, dbPath, backupsDir);

    db.prepare(
        "INSERT INTO activities (device_id, app_name, window_title, uuid) VALUES (?, ?, ?, ?)"
    ).run("dev-1", "chrome", "tab", "duplicate-uuid");

    assert.throws(() => {
        db.prepare(
            "INSERT INTO activities (device_id, app_name, window_title, uuid) VALUES (?, ?, ?, ?)"
        ).run("dev-1", "vscode", "file.js", "duplicate-uuid");
    }, /UNIQUE constraint failed/);
});
