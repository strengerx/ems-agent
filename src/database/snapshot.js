import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import Database from "better-sqlite3";

const tables = ["activities", "activity_gaps", "device", "system_info", "system_snapshots", "maintenance_schedule"];
export const backupName = /^agent\.db\.\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-[a-f0-9-]{36}\.bak$/;

export function checkIntegrity(db) {
    if (db.pragma("integrity_check", { simple: true }) !== "ok" ||
        db.pragma("foreign_key_check").length) throw new Error("SQLite integrity verification failed");
}

// Compare every row, including identity, UUIDs and queue state, in bounded memory.
// The digest is not a credential or a substitute for a trusted backup location.
function inventory(db) {
    const names = db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").pluck().all();
    if (!names.includes("activities") || names.some(name => !tables.includes(name))) {
        throw new Error("Unexpected EMS database layout");
    }
    const hash = createHash("sha256");
    hash.update(JSON.stringify([names, db.pragma("user_version", { simple: true })]));
    for (const name of names) {
        const order = name === "maintenance_schedule" ? "task" : "id";
        const rows = db.prepare("SELECT * FROM " + name + " ORDER BY " + order).iterate();
        let count = 0;
        for (const row of rows) {
            hash.update(JSON.stringify(row));
            count++;
        }
        hash.update(JSON.stringify([name, count]));
    }
    return hash.digest("hex");
}

export function fileDigest(file) {
    const hash = createHash("sha256");
    const buffer = Buffer.alloc(65536);
    const fd = fs.openSync(file, "r");
    try {
        let size;
        while ((size = fs.readSync(fd, buffer))) hash.update(buffer.subarray(0, size));
        return hash.digest("hex");
    } finally {
        fs.closeSync(fd);
    }
}

export function verifyBackup(file) {
    const checksum = file + ".sha256";

    if (!backupName.test(path.basename(file)) || !fs.lstatSync(file).isFile() ||
        !fs.lstatSync(checksum).isFile() || fs.statSync(checksum).size !== 64) {
        throw new Error("Backup checksum mismatch");
    }
    const digest = fileDigest(file);
    if (digest !== fs.readFileSync(checksum, "ascii")) throw new Error("Backup checksum mismatch");
    return digest;
}

export function createSnapshot(db, dir, space = fs.statfsSync) {
    checkIntegrity(db);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (!fs.lstatSync(dir).isDirectory()) throw new Error("Invalid backup directory");
    const { bavail, bsize } = space(dir);
    const bytes = db.pragma("page_count", { simple: true }) * db.pragma("page_size", { simple: true });
    if (!(bavail * bsize >= bytes * 3 + 1024 * 1024)) throw new Error("Insufficient migration space");

    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const file = path.join(dir, "agent.db." + stamp + "-" + randomUUID() + ".bak");
    const temp = file + ".partial";
    try {
        // VACUUM INTO includes committed WAL pages without moving the source checkpoint.
        db.prepare("VACUUM INTO ?").run(temp);
        const copy = new Database(temp, { readonly: true, fileMustExist: true });
        try {
            checkIntegrity(copy);
            if (inventory(copy) !== inventory(db)) throw new Error("Snapshot content mismatch");
        } finally {
            copy.close();
        }
        const fd = fs.openSync(temp, "r+");
        try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
        fs.renameSync(temp, file);
        fs.writeFileSync(file + ".sha256", fileDigest(file), { flag: "wx", mode: 0o600, flush: true });
        verifyBackup(file);
        return file;
    } finally {
        fs.rmSync(temp, { force: true });
    }
}
