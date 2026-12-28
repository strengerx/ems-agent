import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { spawn } from "node:child_process";
import { once } from "node:events";

const root = path.resolve(import.meta.dirname, "..");
// Never run an enrolled identity against a fresh database. Only stage source
// files; the real entrypoint still performs its normal storage and ACL checks.
async function startLab() {
    const lab = fs.mkdtempSync(path.join(process.argv[3], "session-"));
    const project = fs.mkdtempSync(path.join(process.argv[4], "source-"));
    const settings = path.join(lab, "empty.env");
    fs.writeFileSync(settings, "");
    Object.assign(process.env, {
        NODE_ENV:"development", EMS_ENV_FILE:settings, EMS_DATA_DIR:path.join(lab, "data"),
        E_TOKEN:"", EMS_BULK_ENABLED:"false", EMS_ALLOW_LAB_HTTP:"true", LOG_DIR:"logs",
        DEVICE_REGISTER_URL:"http://127.0.0.1:1/register",
        DEVICE_HEARTBEAT_URL:"http://127.0.0.1:1/heartbeat",
        DEVICE_ACTIVITY_SYNC_URL:"http://127.0.0.1:1/bulk",
    });
    for (const name of ["index.js", "package.json"])
        fs.copyFileSync(path.join(root, name), path.join(project, name));
    fs.cpSync(path.join(root, "src"), path.join(project, "src"), {
        recursive:true, filter(file) {
            const stat = fs.lstatSync(file);
            return stat.isDirectory() || (stat.isFile() && file.endsWith(".js"));
        },
    });
    const entry = path.join(project, "index.js");
    process.argv.splice(1, process.argv.length - 1, entry);
    await import(pathToFileURL(entry));
}

if (process.argv[2] === "--isolated") {
    await startLab();
} else {
    console.warn("Legacy database detected. Isolated dev session: ignoring checkout .env, no enrollment or uploads.");
    // Windows watch restarts can force-terminate the child without exit hooks.
    // Own all temporary copies in the parent, outside the watched source tree.
    const lab = fs.mkdtempSync(path.join(os.tmpdir(), "ems-dev-"));
    const project = fs.mkdtempSync(path.join(root, ".tools", "dev-"));
    try {
        const watcher = spawn(process.execPath, [
            "--watch-path=src", "--watch-path=index.js", "--watch-path=package.json",
            "--watch-path=scripts/dev.mjs", import.meta.filename, "--isolated", lab, project,
        ], { cwd:root, stdio:"inherit" });
        process.once("SIGINT", () => watcher.kill());
        const [code] = await once(watcher, "exit");
        process.exitCode = code ?? 0;
    } finally {
        for (const dir of [project, lab]) {
            try { fs.rmSync(dir, { recursive:true, force:true, maxRetries:3 }); }
            catch { console.warn("Temporary dev directory retained:", dir); }
        }
    }
}
