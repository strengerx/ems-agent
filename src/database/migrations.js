import { randomUUID } from "node:crypto";
import path from "node:path";
import { schema } from "./schema.js";
import { checkIntegrity, createSnapshot } from "./snapshot.js";
import { inventoryFrom } from "../services/inventory.js";

export const SCHEMA_VERSION = 3;
const pragma = (db, name) => db.pragma(name, { simple: true });
const hasColumn = (db, table, name) =>
    db.pragma("table_info(" + table + ")").some(column => column.name === name);

function uniqueUuid(db) {
    const index = db.pragma("index_list(activities)").find(i => i.name === "idx_activities_uuid");
    if (!index?.unique || index.partial) return false;
    const keys = db.pragma("index_info(idx_activities_uuid)");
    return keys.length === 1 && keys[0].name === "uuid";
}

function upgradeInventory(db) {
    for (const table of ["system_info", "system_snapshots"]) {
        const write = db.prepare(`UPDATE ${table} SET payload=? WHERE id=?`);
        const batch = db.prepare(`SELECT id,payload FROM ${table} WHERE ? IS NULL OR id>? ORDER BY id LIMIT 100`);
        let after = null;
        for (;;) {
            const rows = batch.all(after, after);
            if (!rows.length) break;
            for (const { id, payload } of rows) {
                const value = JSON.parse(payload);
                if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid legacy inventory");
                write.run(JSON.stringify(inventoryFrom(value)), id);
            }
            after = rows.at(-1).id;
        }
    }
    // Retain the original credential for issuer-led recovery, never claim a
    // machine-scoped blob for whoever happened to start the upgrade.
    db.exec(`
        UPDATE device SET registered=2 WHERE registered IS NULL OR registered NOT IN (0,1,2,3)
          OR (registered=1 AND (secret IS NULL OR secret NOT GLOB 'user-v1:?*'
              OR coalesce(trim(service_server_id),'')=''))
          OR (registered=0 AND (secret IS NOT NULL OR service_server_id IS NOT NULL))
    `);
}

function upgradeActivities(db) {
    const duplicates = db.prepare(`
        SELECT count(*) FROM (SELECT uuid FROM activities WHERE trim(uuid)<>''
        GROUP BY uuid HAVING count(*)>1)
    `).pluck().get();
    if (duplicates) throw new Error("Duplicate activity UUID groups: " + duplicates);
    const assign = db.prepare("UPDATE activities SET uuid=? WHERE id=?");
    const missing = db.prepare("SELECT id FROM activities WHERE uuid IS NULL OR trim(uuid)='' LIMIT 500");
    for (;;) {
        const rows = missing.all();
        if (!rows.length) break;
        for (const { id } of rows) assign.run(randomUUID(), id);
    }
    if (!uniqueUuid(db)) {
        db.exec("DROP INDEX IF EXISTS idx_activities_uuid; CREATE UNIQUE INDEX idx_activities_uuid ON activities(uuid)");
    }
    // Older ALTER TABLE schemas allow NULL; the index alone cannot reject it.
    for (const action of ["INSERT", "UPDATE"]) {
        db.exec(`CREATE TRIGGER IF NOT EXISTS require_uuid_${action} BEFORE ${action} ON activities
            WHEN NEW.uuid IS NULL OR trim(NEW.uuid)=''
            BEGIN SELECT RAISE(ABORT,'Missing activity UUID'); END`);
    }
    for (const [table, field] of [["activities","started_at"], ["activities","ended_at"],
        ["activities","created_at"], ["system_snapshots","created_at"]]) {
        db.exec(`UPDATE ${table} SET ${field}=strftime('%Y-%m-%dT%H:%M:%fZ', ${field})
            WHERE ${field} IS NOT NULL AND julianday(${field}) IS NOT NULL
            ${table === "activities" ? "AND sync_status IS NOT 1" : ""}`);
    }
    db.function("valid_activity_uuid", value =>
        Number(typeof value === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value)));
    // Preserve rows which cannot safely be sent; never turn a rejection into a receipt.
    db.exec(`
        UPDATE activities SET quarantine_reason = CASE
            WHEN NOT EXISTS (SELECT 1 FROM device WHERE device.device_id=activities.device_id) THEN 'identity'
            WHEN NOT valid_activity_uuid(uuid) THEN 'uuid'
            WHEN julianday(started_at) IS NULL OR (ended_at IS NOT NULL AND
                (julianday(ended_at) IS NULL OR julianday(ended_at)<julianday(started_at))) OR typeof(duration) NOT IN ('integer','real') OR duration<0 THEN 'time'
            WHEN sync_status IS NULL OR sync_status NOT IN (0,1,2) THEN 'status'
            ELSE quarantine_reason END
        WHERE sync_status IS NOT 1;
        UPDATE activities SET sync_status=2 WHERE quarantine_reason IS NOT NULL AND sync_status IS NOT 1;
    `);
}

function migrate(db, needsLegacyUpgrade) {
    db.exec(schema);
    for (const [table, field, type] of [
        ["activities", "policy_id", "TEXT"], ["activities", "uuid", "TEXT"], ["activities", "last_observed_at", "TEXT"],
        ["activities", "quarantine_reason", "TEXT"], ["device", "secret", "TEXT"],
        ["system_snapshots", "sync_status", "INTEGER NOT NULL DEFAULT 1"],
    ]) {
        if (!hasColumn(db, table, field)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${field} ${type}`);
    }
    // Old pending titles must not enter the new delivery path. A missing
    // scope remains ineligible, never retroactively attributed to a participant.
    db.exec("UPDATE activities SET window_title=NULL WHERE sync_status IS NOT 1 AND window_title IS NOT NULL");
    if (needsLegacyUpgrade) {
        upgradeInventory(db);
        upgradeActivities(db);
    }
    // Partial indexes keep delivered history out of hot queue reads.
    db.exec(`CREATE INDEX IF NOT EXISTS idx_queue_scope ON activities(policy_id,id)
        WHERE sync_status=0 AND ended_at IS NOT NULL;
        CREATE INDEX IF NOT EXISTS idx_queue_age ON activities(sync_status,julianday(started_at))
        WHERE sync_status=0`);
    checkIntegrity(db);
    db.pragma("user_version = " + SCHEMA_VERSION);
}

export function runMigrations(db, dbPath, backupsDir) {
    if (path.resolve(db.name) !== path.resolve(dbPath)) throw new Error("Database path mismatch");
    const generation = pragma(db, "data_version");
    const version = pragma(db, "user_version");
    if (version > SCHEMA_VERSION) throw new Error("Database requires a newer agent");
    const fresh = !db.prepare("SELECT 1 FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' LIMIT 1").get();
    const uuidGuards = db.prepare("SELECT count(*) FROM sqlite_schema WHERE type='trigger' AND tbl_name='activities' AND name IN ('require_uuid_INSERT','require_uuid_UPDATE')").pluck().get();
    const legacyReady = version >= 1 && uuidGuards === 2 && uniqueUuid(db) && hasColumn(db, "device", "secret") &&
        hasColumn(db, "activities", "last_observed_at") && hasColumn(db, "activities", "quarantine_reason") &&
        hasColumn(db, "system_snapshots", "sync_status") && hasColumn(db, "maintenance_schedule", "task");
    const queueReady = db.prepare("SELECT count(*) FROM sqlite_schema WHERE type='index' AND name IN ('idx_queue_scope','idx_queue_age')").pluck().get() === 2;
    if (version === SCHEMA_VERSION && queueReady && legacyReady && hasColumn(db, "activity_gaps", "missed_ms") &&
        hasColumn(db, "activities", "policy_id")) return;

    // Snapshot before DDL, redaction, journal-mode changes or UUID assignment.
    const before = fresh ? null : createSnapshot(db, backupsDir);
    db.transaction(() => {
        if (pragma(db, "data_version") !== generation) throw new Error("Concurrent writes during migration");
        migrate(db, !legacyReady);
    }).immediate();
    // There is nothing to recover before a first install. Capture its initialized schema instead.
    return before ?? createSnapshot(db, backupsDir);
}
