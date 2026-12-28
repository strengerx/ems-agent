import config from "./src/config/index.js";
import { prepareStorage } from "./src/config/storage.js";
import pkg from "./package.json" with { type: "json" };

try {
    if (process.version !== "v" + pkg.engines.node || process.platform !== "win32" || process.arch !== "x64") {
        throw new Error("Expected Windows x64 Node " + pkg.engines.node);
    }
    prepareStorage();
    if (process.argv.includes("--check")) {
        const { checkNativeModules } = await import("./src/config/native.js");
        checkNativeModules();
        console.log(JSON.stringify({ version: config.agentVersion, native: "ok", storage: "ok" }));
    } else {
        const { start } = await import("./src/app.js");
        await start();
    }
} catch (err) {
    const reason = /^(Legacy storage|Expected Windows|Invalid setting:|Invalid timing:|EMS requires|LOG_DIR|EMS_DATA_DIR)/.test(err.message)
        ? err.message : "Check endpoint policy, storage permissions and native dependencies.";
    console.error("EMS startup failed: " + reason);
    process.exitCode = 1;
}
