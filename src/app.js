import os from "os";
import crypto from "crypto";

import config, { validateConfig } from "./config/index.js";
import logger from "./utils/logger.js";
import { closeDatabase } from "./database/sqlite.js";

import { getFirstDevice, createDevice } from "./repositories/device.repository.js";
import { closeDanglingActivities } from "./repositories/activity.repository.js";

import { startActivityCollector } from "./workers/activity-collector.worker.js";
import { startHeartbeatWorker } from "./workers/heartbeat.worker.js";
import { startActivitySyncWorker } from "./workers/activity-sync.worker.js";
import {
    startRetentionWorker,
    startWalMaintenanceWorker,
} from "./workers/maintenance.worker.js";

export async function start() {
    logger.info({ msg: "Agent starting...", version: config.agentVersion });

    validateConfig();
    closeDanglingActivities();

    if (!getFirstDevice()) createDevice(crypto.randomUUID(), os.hostname());

    logger.info({ msg: "Starting registration worker (background)" });
    const { startRegistrationWorker } = await import("./workers/registration.worker.js");
    const regWorker = startRegistrationWorker();

    logger.info({ msg: "Bootstrapping EMS Agent workers" });

    const workers = [
        regWorker,
        startActivityCollector(),
        startHeartbeatWorker(),
        startActivitySyncWorker(),
        startRetentionWorker(),
        startWalMaintenanceWorker(),
    ];

    let shuttingDown = false;

    const shutdown = async (signal) => {
        if (shuttingDown) return;
        shuttingDown = true;

        logger.info({ msg: `Received ${signal}, shutting down gracefully` });

        await Promise.all(workers.map((worker) => worker.stop()));
        closeDatabase();

        logger.info({ msg: "Shutdown complete" });
        process.exit(0);
    };

    process.on("SIGINT", () => shutdown("SIGINT"));
    process.on("SIGTERM", () => shutdown("SIGTERM"));

    return { workers, shutdown };
}

export default { start };
