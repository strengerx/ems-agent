import { SyncStatus } from "../constants/status.constants.js";

// Old builds stored both SQLite UTC and ISO times. Never compare their text.
export function purgeSyncedActivitiesOlderThan(db, cutoff, start = -Number.MAX_SAFE_INTEGER, end = Number.MAX_SAFE_INTEGER) {
    return db.prepare("DELETE FROM activities NOT INDEXED WHERE id>? AND id<=? AND sync_status=? AND julianday(ended_at)<julianday(?)")
        .run(start, end, SyncStatus.SYNCED, cutoff);
}

export function purgeSyncedSnapshotsOlderThan(db, cutoff, start = -Number.MAX_SAFE_INTEGER, end = Number.MAX_SAFE_INTEGER) {
    return db.prepare("DELETE FROM system_snapshots NOT INDEXED WHERE id>? AND id<=? AND sync_status=? AND julianday(created_at)<julianday(?)")
        .run(start, end, SyncStatus.SYNCED, cutoff);
}
