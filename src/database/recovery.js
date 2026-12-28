import { lockName } from "../config/instance.js";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import Database from "better-sqlite3";
import { checkIntegrity, createSnapshot, fileDigest, verifyBackup } from "./snapshot.js";
import { runMigrations } from "./migrations.js";

// Offline only. The entry point validates storage before importing this module.
export function recover(command, file, root) {
    if (!path.isAbsolute(file) || !fs.lstatSync(file).isFile()) {
        throw new Error("Recovery requires an absolute regular file path");
    }
    const backups = path.join(root, "backups");
    if (command === "--snapshot") {
        const source = new Database(file, { readonly: true, fileMustExist: true });
        try {
            return createSnapshot(source, backups);
        } finally {
            source.close();
        }
    }
    if (command !== "--restore" || fs.readdirSync(root).some(name => name !== "backups" && name !== lockName) ||
        (fs.existsSync(backups) && fs.readdirSync(backups).length)) {
        throw new Error("Recovery requires an empty data directory");
    }

    const digest = verifyBackup(file);
    const stage = path.join(root, randomUUID() + ".partial");
    fs.copyFileSync(file, stage, fs.constants.COPYFILE_EXCL);
    try {
        if (fileDigest(stage) !== digest) throw new Error("Backup checksum mismatch");
        const db = new Database(stage, { fileMustExist: true });
        try {
            db.pragma("trusted_schema = OFF");
            checkIntegrity(db);
            db.pragma("journal_mode = DELETE");
            runMigrations(db, stage, backups);
            if (!db.prepare("SELECT device_id FROM device WHERE id=1").get()?.device_id) {
                throw new Error("Recovery requires a device identity");
            }
            // Never auto-enroll, collect or replay a restored queue.
            db.exec("UPDATE device SET registered=2 WHERE registered IS NOT 3");
            checkIntegrity(db);
        } finally {
            db.close();
        }
        // Same-volume atomic publication with no overwrite, even on a race.
        fs.linkSync(stage, path.join(root, "agent.db"));
        return "Restored offline; enrollment remains blocked pending review.";
    } finally {
        fs.rmSync(stage, { force: true });
    }
}
