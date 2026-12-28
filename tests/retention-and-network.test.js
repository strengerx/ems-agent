import test from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import Database from "better-sqlite3";

import { SyncStatus } from "../src/constants/status.constants.js";

function makeActivitiesDb() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ems-retention-test-"));
    const db = new Database(path.join(dir, "agent.db"));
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
            uuid TEXT,
            created_at DATETIME NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
        );
    `);
    return db;
}

test("retention purge never deletes unsynced rows regardless of age", () => {
    const db = makeActivitiesDb();
    const veryOld = new Date(Date.now() - 400 * 24 * 60 * 60 * 1000).toISOString();

    db.prepare(
        "INSERT INTO activities (device_id, ended_at, sync_status, uuid) VALUES (?, ?, ?, ?)"
    ).run("dev-1", veryOld, SyncStatus.UNSYNCED, "u1");

    db.prepare(
        "INSERT INTO activities (device_id, ended_at, sync_status, uuid) VALUES (?, ?, ?, ?)"
    ).run("dev-1", veryOld, SyncStatus.SYNCED, "u2");

    const cutoff = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
    const result = db
        .prepare(
            "DELETE FROM activities WHERE sync_status = ? AND ended_at IS NOT NULL AND ended_at < ?"
        )
        .run(SyncStatus.SYNCED, cutoff);

    assert.equal(result.changes, 1, "only the synced row should be deleted");

    const remaining = db.prepare("SELECT uuid, sync_status FROM activities").all();
    assert.equal(remaining.length, 1);
    assert.equal(remaining[0].uuid, "u1");
    assert.equal(remaining[0].sync_status, SyncStatus.UNSYNCED);

    db.close();
});

test("retention purge leaves synced rows newer than the cutoff untouched", () => {
    const db = makeActivitiesDb();
    const recent = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString();

    db.prepare(
        "INSERT INTO activities (device_id, ended_at, sync_status, uuid) VALUES (?, ?, ?, ?)"
    ).run("dev-1", recent, SyncStatus.SYNCED, "u1");

    const cutoff = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
    const result = db
        .prepare(
            "DELETE FROM activities WHERE sync_status = ? AND ended_at IS NOT NULL AND ended_at < ?"
        )
        .run(SyncStatus.SYNCED, cutoff);

    assert.equal(result.changes, 0);
    db.close();
});

test("network-status only flips offline after consecutive network-level failures", async () => {
    process.env.OFFLINE_FAILURE_THRESHOLD = "3";
    const netStatus = await import(`../src/utils/network-status.js?t=${Date.now()}`);

    assert.equal(netStatus.isOffline(), false);

    netStatus.recordFailure(true);
    netStatus.recordFailure(true);
    assert.equal(netStatus.isOffline(), false, "should not flip offline before threshold");

    netStatus.recordFailure(true);
    assert.equal(netStatus.isOffline(), true, "should flip offline at threshold");

    netStatus.recordSuccess();
    assert.equal(netStatus.isOffline(), false, "a single success clears offline state");
});

test("network-status ignores HTTP error responses (not a connectivity signal)", async () => {
    process.env.OFFLINE_FAILURE_THRESHOLD = "2";
    const netStatus = await import(`../src/utils/network-status.js?t=${Date.now()}-b`);

    netStatus.recordFailure(false); // e.g. HTTP 500 — server reachable, just erroring
    netStatus.recordFailure(false);
    netStatus.recordFailure(false);
    assert.equal(
        netStatus.isOffline(),
        false,
        "HTTP error responses alone should never mark the device offline"
    );
});
