import config from "./src/config/index.js";
import { prepareStorage } from "./src/config/storage.js";
import pkg from "./package.json" with { type: "json" };

try {
    if (process.version !== "v" + pkg.engines.node || process.platform !== "win32" || process.arch !== "x64") {
        throw new Error("Expected Windows x64 Node " + pkg.engines.node);
    }
    prepareStorage();
    const [command, file, ...extra] = process.argv.slice(2);
    if (command !== "--check") {
        const { acquireInstance } = await import("./src/config/instance.js");
        process.once("exit", acquireInstance(config.dataDir));
    }
    if (command === "--restore" || command === "--snapshot") {
        if (!file || extra.length) throw new Error("Invalid recovery arguments");
        const { recover } = await import("./src/database/recovery.js");
        console.log(recover(command, file, config.dataDir));
    } else if (command === "--check") {
        const { checkNativeModules } = await import("./src/config/native.js");
        checkNativeModules();
        console.log(JSON.stringify({ version: config.agentVersion, native: "ok", storage: "ok" }));
    } else {
        if (command) throw new Error("Unknown command");
        const { start } = await import("./src/app.js");
        await start();
    }
} catch (err) {
    const reason = /^(EMS data directory|Duplicate activity UUID groups:|Insufficient migration space|Backup checksum mismatch|Recovery requires|Legacy storage|Expected Windows|Invalid setting:|Invalid timing:|EMS requires|LOG_DIR|EMS_DATA_DIR)/.test(err.message)
        ? err.message : "Check endpoint policy, storage permissions and native dependencies.";
    console.error("EMS startup failed: " + reason);
    process.exitCode = 1;
}
