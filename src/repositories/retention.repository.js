import { SyncStatus } from "../constants/status.constants.js";

// Old builds stored both SQLite UTC and ISO times. Never compare their text.
export function purgeSyncedActivitiesOlderThan(db, cutoff) {
    return db.prepare("DELETE FROM activities WHERE sync_status=? AND julianday(ended_at)<julianday(?)")
        .run(SyncStatus.SYNCED, cutoff);
}

export function purgeSyncedSnapshotsOlderThan(db, cutoff) {
    return db.prepare("DELETE FROM system_snapshots WHERE sync_status=? AND julianday(created_at)<julianday(?)")
        .run(SyncStatus.SYNCED, cutoff);
}
