import config from "./src/config/index.js";
import { prepareStorage } from "./src/config/storage.js";
import pkg from "./package.json" with { type: "json" };

let starting = false;
try {
    if (process.version !== "v" + pkg.engines.node || process.platform !== "win32" || process.arch !== "x64") {
        throw new Error("Expected Windows x64 Node " + pkg.engines.node);
    }
    prepareStorage();
    const [command, file, ...extra] = process.argv.slice(2);
    const diagnostic = command === "--status" || command === "--diagnostics";
    if (!diagnostic && command !== "--check") {
        const { acquireInstance } = await import("./src/config/instance.js");
        process.once("exit", acquireInstance(config.dataDir));
    }
    if (diagnostic) {
        const { readStatus, exportStatus } = await import("./src/ops/status.js");
        const target = process.env.EMS_EXPECTED_VERSION || pkg.version;
        if (command === "--status" && !file) {
            const status = readStatus(config.dataDir,target);
            console.log(JSON.stringify(status,null,2));
            if (status.alerts.length) process.exitCode = 2;
        } else if (command === "--diagnostics" && file && !extra.length) {
            exportStatus(config.dataDir,file,target);
            console.log("Redacted diagnostic report saved");
        } else throw Error("Invalid diagnostic arguments");
    } else if (command === "--restore" || command === "--snapshot") {
        if (!file || extra.length) throw new Error("Invalid recovery arguments");
        const { recover } = await import("./src/database/recovery.js");
        console.log(recover(command, file, config.dataDir));
    } else if (command === "--check") {
        const { checkNativeModules } = await import("./src/config/native.js");
        checkNativeModules();
        console.log(JSON.stringify({ version: config.agentVersion, native: "ok", storage: "ok" }));
    } else {
        if (command) throw new Error("Unknown command");
        starting = true;
        const { start } = await import("./src/app.js");
        await start();
    }
} catch (err) {
    if (starting) {
        const lifecycle = err.code === "EMS_MIGRATION" ? "migration-failed" : "startup-failed";
        try {
            const { publish } = await import("./src/ops/status.js");
            publish(config.dataDir,{lifecycle,updatedAt:Date.now(),agentVersion:pkg.version,reportedVersion:config.agentVersion});
        } catch { /* A full volume may also prevent publishing. */ }
        console.error("EMS operator alert: " + lifecycle);
    }
    const reason = /^(EMS data directory|Duplicate activity UUID groups:|Insufficient migration space|Backup checksum mismatch|Recovery requires|Legacy storage|Expected Windows|Invalid setting:|Invalid timing:|EMS requires|LOG_DIR|EMS_DATA_DIR)/.test(err.message)
        ? err.message : "Check endpoint policy, storage permissions and native dependencies.";
    console.error("EMS startup failed: " + reason);
    process.exitCode = 1;
}
