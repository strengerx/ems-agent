import { localClock, organizationZone, scheduleTime } from "./clock.js";
import { createInterface } from "node:readline";
import config from "../config/index.js";
import db from "../database/sqlite.js";
import { getFirstDevice } from "../repositories/device.repository.js";
import { getCurrentActivity } from "../state/activity.state.js";
import { privacy, memory } from "./runtime.js";

const notice = [
    "EMS preview: foreground observation for lab validation, NOT attendance or proof of work.",
    "Participation is optional. Health and enrollment continue independently.",
    "Only allowed app names, device/event IDs, UTC intervals and duration are recorded.",
    "If live sharing is enabled, authorized administrators and managers see the current allowed app name.",
    "No window titles, executable paths or process IDs. Missing observations are unknown.",
    "The configured EMS service receives activity only when bulk delivery is enabled.",
    "Local synced retention: " + config.retention.activityRetentionDays + " days; pending and held rows stay for review.",
    "Contact the privacy owner for server and backup retention, access, correction or deletion.",
    "Commands: status | join | remember | decline | pause | resume | review REVISION | list [page] | correct ID | delete ID | replay ID",
].join("\n");

function describe() {
    const { policy } = privacy.status();
    if (!policy) return "No valid privacy policy. Activity recording and delivery are blocked.";
    return "Policy " + policy.revision + " expires " + localClock(Date.parse(policy.expiresAt),policy.zone).exact +
        "; scheduled days (Sun=0): " + policy.days.join(",") +
        "; hours (" + (policy.zone??organizationZone) + "): " + scheduleTime(policy.startMinute) + "-" + scheduleTime(policy.endMinute) +
        "; live app sharing: " + (policy.live === true ? "on" : "off") +
        "; allowed: " + policy.apps.join(", ") + "; excluded: " + (policy.exclude.join(", ") || "none");
}

export function privacyCommand(line) {
    const [verb, arg, extra] = line.trim().split(/\s+/);
    if (extra) return "Invalid command";
    if (verb === "status") return notice + "\n" + describe();
    if (["review","join"].includes(verb)) memory.forget();
    if (verb==="remember") {
        const {policy,state}=privacy.status();
        if (!policy || state==="expired" || !memory.remember()) return "First join in Activity privacy and wait for the next heartbeat.";
        privacy.join(policy.revision);
        return "Remembered for this policy and assignment. Waiting for fresh authorization.";
    }
    if (verb === "join" || verb === "review") {
        return privacy.join(arg ?? (verb==="join"?privacy.status().policy?.revision:undefined), verb === "review") ? "Waiting for fresh server authorization." : describe();
    }
    if (verb === "pause") { privacy.pause(); memory.forget(); }
    else if (verb === "resume") privacy.resume();
    else if (verb === "decline") { privacy.decline(); memory.forget(); }
    else if (["list","correct","delete","replay"].includes(verb)) {
        const device = getFirstDevice();
        const review = privacy.session(device, true);
        if (!review) return "Enter review REVISION and wait for authorization. Review does not enable collection.";
        if (verb === "list") {
            const page = Number(arg ?? 1);
            if (!Number.isSafeInteger(page) || page < 1 || page > 1000000) return "Invalid page";
            const rows = db.prepare(`SELECT id,app_name,started_at,ended_at,duration,sync_status,uuid,policy_id,device_id,
                CASE WHEN window_title IS NOT NULL THEN 1 END AS window_title FROM activities
                WHERE policy_id=? AND device_id=? ORDER BY id DESC LIMIT 20 OFFSET ?`)
                .all(review.scope, device.device_id, (page-1)*20);
            return JSON.stringify(rows.filter(row => privacy.permits(row, device, review, true))
                .map(({ id,app_name,started_at,ended_at,duration,sync_status }) =>
                    ({ id,app_name,started_at,ended_at,duration,sync_status })));
        }
        if (!/^[1-9][0-9]{0,14}$/.test(arg ?? "")) return "Invalid record ID";
        const row = db.prepare("SELECT uuid FROM activities WHERE id=? AND device_id=? AND policy_id=?")
            .get(Number(arg), device.device_id, review.scope);
        if (!row || !/^[a-f0-9-]{36}$/i.test(row.uuid)) return "Record unavailable in this review scope.";
        if (verb === "replay") {
            // Only delivery quarantines in this authorized review scope; never release privacy holds.
            const result = db.prepare(`UPDATE activities SET sync_status=0,quarantine_reason=NULL
                WHERE id=? AND policy_id=? AND device_id=? AND sync_status=2
                AND quarantine_reason IN ('delivery-invalid','delivery-oversize')`)
                .run(Number(arg),review.scope,device.device_id);
            return result.changes ? "Queued for revalidation after participation resumes." : "Not replayable.";
        }
        // Hold unsent events. Never silently alter a delivered record or
        // promise remote deletion without the server and backup custodians.
        const result = db.prepare(`UPDATE activities SET sync_status=2,quarantine_reason=?
            WHERE id=? AND policy_id=? AND ended_at IS NOT NULL
            AND (sync_status=0 OR (sync_status=2 AND quarantine_reason IN ('delivery-invalid','delivery-oversize')))`)
            .run("privacy-" + verb, Number(arg), review.scope);
        return JSON.stringify({ request: verb, event: row.uuid, pendingHeld: result.changes === 1,
            next: "Give this reference to the privacy owner. Nothing was transmitted, corrected or deleted." });
    } else return "Type status for the notice and controls.";
    return privacy.status().state;
}

export function startPrivacyConsole(collector) {
    if (!process.stdin.isTTY || !process.stdout.isTTY) {
        return { stop: () => privacy.disconnect() };
    }
    const ui = createInterface({ input: process.stdin, output: process.stdout, historySize: 0 });
    let previous, shown;
    function display() {
        const { state, policy } = privacy.status();
        if (shown !== policy?.hash) {
            shown = policy?.hash;
            console.log(describe());
        }
        const storage = collector.getStatus().storage;
        const mode = state !== "authorized" ? state : storage.paused ? "paused: " + storage.reason :
            getCurrentActivity(2 * config.timings.activityPollIntervalMs) ? "observing" : "no eligible observation";
        const message = "EMS: " + mode + " | policy: " + (policy?.revision ?? "none") +
            " | bulk: " + (config.bulkEnabled ? "enabled" : "disabled");
        if (previous !== message) console.log(message);
        previous = message;
    }
    console.log(notice);
    display();
    const timer = setInterval(display, 500);
    ui.on("line", line => {
        try {
            if (!/^(decline|pause|status)$/.test(line.trim()) && !collector.interactive()) {
                privacy.disconnect();
                console.log("An unlocked interactive Windows session is required.");
            } else console.log(privacyCommand(line));
        }
        catch { console.log("Privacy action unavailable. Contact the privacy owner."); }
        display();
    });
    ui.on("SIGINT", () => process.emit("SIGINT"));
    ui.on("close", () => { clearInterval(timer); privacy.decline(); });
    return { stop() { clearInterval(timer); privacy.decline(); ui.close(); } };
}
