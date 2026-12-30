import { createUpdater } from "./workers/updater.js";
import { startMonitor } from "./ops/monitor.js";
import { startTray } from "./privacy/tray.js";
import { privacy, memory } from "./privacy/runtime.js";
import { getCurrentActivity } from "./state/activity.state.js";
import { startPrivacyConsole } from "./privacy/console.js";
import { createShutdown } from "./utils/shutdown.js";
import { startRegistrationWorker } from "./workers/registration.worker.js";
import { closeHttpAgents } from "./utils/http-client.js";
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
    const regWorker = startRegistrationWorker();

    logger.info({ msg: "Bootstrapping EMS Agent workers" });

    const collector = startActivityCollector();
    const updater=createUpdater(config,()=>shutdown());
    const services = {
        registration:regWorker, collector, heartbeat:startHeartbeatWorker(undefined,updater), sync:startActivitySyncWorker(),
        retention:startRetentionWorker(), wal:startWalMaintenanceWorker(),
    };
    const tray = startTray({collector,privacy,memory,exit:()=>shutdown(),config,device:getFirstDevice().device_id,current:getCurrentActivity});
    const consoleWorker = startPrivacyConsole(collector);
    const monitor = startMonitor(services);
    const workers = [monitor, tray, consoleWorker, ...Object.values(services)];

    const shutdown = createShutdown({
        workers,
        exit:code=>process.exit(code || (updater.requested()?34:0)),
        close() {
            monitor.finish();
            closeHttpAgents();
            closeDatabase();
        },
        flush(code) {
            logger.info({ msg: code ? "Shutdown encountered an error" : "Shutdown complete" });
            return new Promise((resolve, reject) => logger.flush(err => err ? reject(err) : resolve()));
        },
    });
    for (const signal of ["SIGINT", "SIGTERM", "SIGBREAK"]) process.on(signal, shutdown);

    return { workers, shutdown };
}

export default { start };
