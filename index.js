import { validateConfig } from "./src/config/index.js";

try {
    validateConfig(); // Check transport policy before opening any storage.
    const { start } = await import("./src/app.js");
    await start();
} catch {
    console.error("EMS startup failed. Check endpoint policy, storage and native dependencies.");
    process.exitCode = 1;
}
