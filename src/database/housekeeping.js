import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { backupName } from "./snapshot.js";

export async function pruneOldBackups(root, days, now = Date.now(), signal) {
    const dir = path.join(root, "backups");
    if (!fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) return 0;
    let deleted = 0;
    for (const name of fs.readdirSync(dir)) {
        signal?.throwIfAborted();
        if (!backupName.test(name)) continue;
        const file = path.join(dir, name);
        if (fs.lstatSync(file).mtimeMs >= now - days * 86400000) continue;
        try {
            const before = fs.lstatSync(file);
            const digest = fs.lstatSync(file + ".sha256");
            if (!before.isFile() || !digest.isFile() || digest.size !== 64) continue;
            const hash = createHash("sha256");
            for await (const chunk of fs.createReadStream(file, { signal })) hash.update(chunk);
            const after = fs.lstatSync(file);
            if (!after.isFile() || before.ino !== after.ino || before.mtimeMs !== after.mtimeMs ||
                hash.digest("hex") !== fs.readFileSync(file + ".sha256", "ascii")) continue;
        } catch {
            continue; // Unpaired or damaged copies require manual review.
        }
        signal?.throwIfAborted();
        fs.unlinkSync(file);
        fs.unlinkSync(file + ".sha256");
        deleted++;
    }
    return deleted;
}

// Failed or interrupted jobs remain due, including asynchronous retention.
export function runIfDue(db, task, interval, run, now = Date.now(), deferFirst = false) {
    const last = db.prepare("SELECT last_run_ms FROM maintenance_schedule WHERE task=?").pluck().get(task);
    if (last !== undefined && last <= now && now - last < interval) return interval - (now - last);
    function complete(result) {
        if (result === false) return 60000;
        db.prepare(`INSERT INTO maintenance_schedule(task,last_run_ms) VALUES (?,?)
            ON CONFLICT(task) DO UPDATE SET last_run_ms=excluded.last_run_ms`).run(task, now);
        return interval;
    }
    const result = last !== undefined || !deferFirst ? run() : undefined;
    return result?.then ? result.then(complete) : complete(result);
}
