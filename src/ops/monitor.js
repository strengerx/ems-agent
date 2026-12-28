import pkg from "../../package.json" with { type:"json" };
import config from "../config/index.js";
import { capacity } from "../database/sqlite.js";
import { getFirstDevice } from "../repositories/device.repository.js";
import { hasPendingBatch } from "../repositories/activity.repository.js";
import { getCurrentActivity } from "../state/activity.state.js";
import { privacy } from "../privacy/runtime.js";
import logger from "../utils/logger.js";
import { events } from "./events.js";
import { publish, summarize } from "./status.js";
import { pruneLogs } from "./retention.js";

export function startMonitor(workers) {
    let previous = "", lastSweep = 0, eligibleSince, scope, unavailable = false;
    function update(lifecycle = "running") {
        const now = Date.now();
        try {
            const device = getFirstDevice();
            const permit = config.bulkEnabled && privacy.session(device);
            const eligible = permit && hasPendingBatch(permit.scope);
            if (!eligible || scope !== permit.scope) eligibleSince = null;
            if (eligible) eligibleSince ??= now;
            scope = permit?.scope;
            const { state, policy } = privacy.status();
            const status = summarize({
                ...events, lifecycle, updatedAt:now, agentVersion:pkg.version, reportedVersion:config.agentVersion,
                enrollment:["pending","registered","repair","revoked"][device?.registered],
                participation:state, policyRevision:policy?.revision, bulkEnabled:config.bulkEnabled,
                observing:!!getCurrentActivity(config.timings.activityPollIntervalMs*2),
                storage:capacity.health(), eligibleSince,
                workers:Object.fromEntries(Object.entries(workers).map(([key,worker]) => [key,worker.getStatus()])),
            },now,process.env.EMS_EXPECTED_VERSION);
            const current = status.alerts.join(",");
            if (current !== previous && lifecycle === "running") {
                for (const code of status.alerts) logger.warn({ msg:"Operator alert: " + code });
                if (!current) logger.info({ msg:"Operator alerts cleared" });
                previous = current;
            }
            publish(config.dataDir,status);
            unavailable = false;
        } catch {
            if (!unavailable) logger.warn({msg:"Operator snapshot unavailable"});
            unavailable = true;
        }
        if (config.isProduction && now-lastSweep >= 3600000) {
            lastSweep = now;
            try { pruneLogs(config.logging,now); }
            catch { logger.warn({msg:"Log retention sweep failed"}); }
        }
    }
    update();
    const timer = setInterval(update,10000);
    timer.unref();
    return { stop() { clearInterval(timer); }, finish() { update("stopped"); } };
}
