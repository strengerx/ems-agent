import fs from "node:fs";
import path from "node:path";
import { backupName, verifyBackup } from "./snapshot.js";

export function pruneOldBackups(root, days, now = Date.now()) {
    const dir = path.join(root, "backups");
    if (!fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) return 0;
    let deleted = 0;
    for (const name of fs.readdirSync(dir)) {
        if (!backupName.test(name)) continue;
        const file = path.join(dir, name);
        if (fs.lstatSync(file).mtimeMs >= now - days * 86400000) continue;
        try {
            verifyBackup(file);
        } catch {
            continue; // Unpaired or damaged copies require manual review.
        }
        fs.unlinkSync(file);
        fs.unlinkSync(file + ".sha256");
        deleted++;
    }
    return deleted;
}

// Synchronous SQLite tasks only. A failed run leaves its deadline due.
export function runIfDue(db, task, interval, run, now = Date.now(), deferFirst = false) {
    const last = db.prepare("SELECT last_run_ms FROM maintenance_schedule WHERE task=?").pluck().get(task);
    if (last !== undefined && last <= now && now - last < interval) return interval - (now - last);
    if (last !== undefined || !deferFirst) run();
    db.prepare(`INSERT INTO maintenance_schedule(task,last_run_ms) VALUES (?,?)
        ON CONFLICT(task) DO UPDATE SET last_run_ms=excluded.last_run_ms`).run(task, now);
    return interval;
}
