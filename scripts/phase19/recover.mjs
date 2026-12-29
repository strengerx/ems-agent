import config from "../../src/config/index.js";
import { prepareStorage } from "../../src/config/storage.js";
import { acquireInstance } from "../../src/config/instance.js";

let release, close, closeHttp;
try {
    prepareStorage();
    release = acquireInstance(config.dataDir);
    close = (await import("../../src/database/sqlite.js")).closeDatabase;
    closeHttp = (await import("../../src/utils/http-client.js")).closeHttpAgents;
    const { recoverCredential } = await import("../../src/services/recovery.js");
    let input = "";
    for await (const chunk of process.stdin) {
        input += chunk;
        if (input.length > 100) throw Error("Invalid input");
    }
    await recoverCredential(input.trim());
    console.log("Credential replaced for the existing device. Restart the agent.");
} catch {
    console.error("Recovery failed. Stop the agent, check connectivity and request a fresh device ticket.");
    process.exitCode = 1;
} finally {
    closeHttp?.();
    close?.();
    release?.();
}
