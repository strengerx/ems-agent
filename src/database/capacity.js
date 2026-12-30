import fs from "node:fs";
import path from "node:path";

export const MiB = 1024 * 1024;
const overhead = 448;
const fields = ["device_id", "app_name", "window_title", "policy_id", "quarantine_reason"];
const rowBytes = prefix => [overhead, ...fields.map(field =>
    "coalesce(octet_length(" + prefix + field + "),0)")].join("+");

// One writer owns this connection. Rebuild on launch, then update the counters
// transactionally, including rollbacks. Checkpoint-only updates do no extra work.
function queueCounters(db) {
    function adjust(row, sign) {
        return `UPDATE ems_queue SET pending=pending ${sign} (${row}.sync_status=0),
            held=held ${sign} (${row}.sync_status=2),
            bytes=bytes ${sign} (${rowBytes(row + ".")})
            WHERE ${row}.sync_status IN (0,2);`;
    }
    db.exec(`
        CREATE TEMP TABLE IF NOT EXISTS ems_queue(pending INTEGER, held INTEGER, bytes INTEGER);
        DELETE FROM ems_queue;
        INSERT INTO ems_queue SELECT count(*) FILTER(WHERE sync_status=0),
            count(*) FILTER(WHERE sync_status=2), coalesce(sum(${rowBytes("")}),0)
            FROM activities WHERE sync_status IN (0,2);
        CREATE TEMP TRIGGER IF NOT EXISTS queue_add AFTER INSERT ON main.activities
            BEGIN ${adjust("NEW", "+")} END;
        CREATE TEMP TRIGGER IF NOT EXISTS queue_remove AFTER DELETE ON main.activities
            BEGIN ${adjust("OLD", "-")} END;
        CREATE TEMP TRIGGER IF NOT EXISTS queue_change AFTER UPDATE OF sync_status,${fields.join(",")} ON main.activities
            BEGIN ${adjust("OLD", "-")} ${adjust("NEW", "+")} END;
    `);
    return db.prepare("SELECT pending,held,pending+held AS queueRows,bytes AS queueBytes FROM ems_queue");
}

function size(file) {
    const info = fs.lstatSync(file, { throwIfNoEntry: false });
    return info?.isFile() ? info.size : 0;
}

function directoryBytes(dir) {
    if (!fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) return 0;
    return fs.readdirSync(dir).reduce((total, name) => total + size(path.join(dir, name)), 0);
}

export function isStorageFailure(error) {
    return /^(SQLITE_(FULL|IOERR|READONLY|CANTOPEN)|ENOSPC|EDQUOT|EROFS)/.test(error?.code);
}

export function createCapacity(db, { root, logDir = path.join(root, "logs"),
    byteLimit = 8 * MiB, statfs = fs.statfsSync, now = Date.now, report = () => { } }) {
    const counts = queueCounters(db);
    const oldest = db.prepare("SELECT min(julianday(started_at)) FROM activities WHERE sync_status=0").pluck();
    // Persist the pending resume check so restart cannot bypass hysteresis.
    const task = "resume-collection";
    const save = db.prepare("INSERT OR IGNORE INTO maintenance_schedule(task,last_run_ms) VALUES (?,?)");
    const clear = db.prepare("DELETE FROM maintenance_schedule WHERE task=?");
    let since = db.prepare("SELECT last_run_ms FROM maintenance_schedule WHERE task=?").pluck().get(task);
    let reason = since == null ? null : "recovery";
    let retryAt = 0, freeBytes = null, persisted = since != null;
    let queue = counts.get();

    function status() {
        return { ...queue, freeBytes, paused: reason !== null, reason, pausedSince: since ?? null, byteLimit };
    }
    function pause(cause) {
        const changed = cause !== reason;
        reason = cause;
        since ??= now();
        if (!persisted) {
            try { save.run(task, since); persisted = true; }
            catch { /* At ENOSPC the in-memory latch must still stop capture. */ }
        }
        if (changed) report(status());
        return status();
    }
    function failed(error) {
        if (error?.code === "EMS_QUEUE_LIMIT") {
            retryAt = now() + 30000;
            return pause(error.reason);
        }
        if (!isStorageFailure(error)) throw error;
        retryAt = now() + 30000;
        return pause("write-error");
    }
    function check() {
        try {
            queue = counts.get();
            const { bavail, bsize } = statfs(root);
            freeBytes = bavail * bsize;
            if (!Number.isFinite(freeBytes) || freeBytes < 0) throw Error("Invalid capacity");
        } catch {
            freeBytes = null;
            return pause("unavailable");
        }
        if (freeBytes < 256 * MiB) return pause("disk");
        if (queue.queueRows >= 10000) return pause("rows");
        if (queue.queueBytes >= byteLimit) return pause("bytes");
        if (reason && freeBytes >= 384 * MiB && queue.queueRows < 8000 &&
            queue.queueBytes < byteLimit * 0.8 && now() >= retryAt) {
            try { if (persisted) clear.run(task); }
            catch (error) { return failed(error); }
            persisted = false;
            reason = null;
            since = undefined;
            report(status());
        }
        return status();
    }
    // Called inside the timeline transaction for *every* candidate segment.
    function admit(device, activity) {
        const { queueRows, queueBytes } = counts.get();
        const bytes = overhead + [device, activity.app, activity.scope].reduce(
            (sum, text) => sum + Buffer.byteLength(text ?? ""), 0);
        if (reason || queueRows >= 10000 || queueBytes + bytes > byteLimit) {
            throw Object.assign(Error("Activity queue limit"), {
                code: "EMS_QUEUE_LIMIT", reason: reason ?? (queueRows >= 10000 ? "rows" : "bytes"),
            });
        }
    }
    function health() {
        const snapshot = status();
        try {
            const day = oldest.get();
            return {
                ...snapshot, ...counts.get(),
                oldestPendingAgeMs: day == null ? null : Math.max(0, Math.round(now() - (day - 2440587.5) * 86400000)),
                databaseBytes: size(db.name), walBytes: size(db.name + "-wal"),
                backupBytes: directoryBytes(path.join(root, "backups")), logBytes: directoryBytes(logDir)
            };
        } catch {
            return { ...snapshot, metricsUnavailable: true };
        }
    }
    return { check, admit, failed, status, health };
}
