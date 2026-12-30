import { localClock, validZone } from "./clock.js";
import { createHash } from "node:crypto";

const digest = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const identifier = value => typeof value === "string" && /^[a-zA-Z0-9_-]{1,80}$/.test(value);
const appName = value => typeof value === "string" && /^[a-z0-9][a-z0-9 ._+-]{0,126}[a-z0-9]$/i.test(value);
const instant = text => typeof text === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(text)
    ? Date.parse(text) : NaN;

export function parsePolicy(p) {
    if (!p || !validZone(p.zone) || !identifier(p.revision) || !Number.isFinite(instant(p.expiresAt)) ||
        !Array.isArray(p.days) || !p.days.length || !p.days.every(n => Number.isInteger(n) && n >= 0 && n <= 6) ||
        !Number.isInteger(p.startMinute) || !Number.isInteger(p.endMinute) ||
        p.startMinute < 0 || p.endMinute > 1440 || p.endMinute <= p.startMinute ||
        !Array.isArray(p.apps) || !p.apps.length || !p.apps.every(appName) ||
        !Array.isArray(p.exclude) || !p.exclude.every(appName)) return null;
    return { ...p, hash: digest(p), apps: p.apps.map(s => s.toLowerCase()), exclude: p.exclude.map(s => s.toLowerCase()) };
}

function inHours(policy, at) {
    const {day,minute}=localClock(at,policy.zone);
    return policy.days.includes(day) && minute >= policy.startMinute && minute < policy.endMinute;
}

function allowed(policy, name) {
    if (!appName(name)) return false;
    const app = name.toLowerCase();
    return policy.apps.includes(app) && !policy.exclude.includes(app);
}

// Participation and authorization are never loaded from the database or env.
// A policy change, even without a revision bump, invalidates both.
export function createPrivacy(load, now = Date.now, ticks = () => performance.now()) {
    let policy, choice = "not-joined", grant, epoch = 0, subject, reviewing = false;
    const listeners = new Set();
    function invalidate(next = choice) {
        choice = next;
        epoch++;
        grant?.controller.abort();
        grant = null;
        for (const listener of listeners) listener();
    }
    function refresh() {
        let next;
        try { next = parsePolicy(load()); } catch { next = null; }
        if (next?.hash !== policy?.hash) {
            policy = next;
            subject = null;
            invalidate("not-joined");
        }
        if (!policy) return "no-policy";
        if (now() >= instant(policy.expiresAt)) {
            if (choice === "joined") invalidate("not-joined");
            return "expired";
        }
        if (choice !== "joined") return choice;
        if (!inHours(policy, now())) {
            if (grant) invalidate();
            return "off-hours";
        }
        if (grant && (now() >= grant.until || ticks() >= grant.deadline || now() < grant.issued)) invalidate();
        return grant ? "authorized" : "awaiting-heartbeat";
    }
    function request() {
        if (!["authorized","awaiting-heartbeat"].includes(refresh())) return null;
        return { revision: policy.revision, hash: policy.hash, epoch };
    }
    function authorize(ticket, body, device) {
        const current = request();
        if (!ticket || !current || current.epoch !== ticket.epoch || ticket.hash !== current.hash) return false;
        const auth = body?.activityAuthorization;
        const at = now();
        if (body?.success !== true || (body.status !== undefined && body.status !== "success") || body.error || body.errors || body.revoked ||
            auth?.authorized !== true || auth.revoked || !identifier(auth.subjectId) ||
            auth.policyHash !== current.hash || auth.serverId !== device?.service_server_id ||
            !auth.serverId || device.registered !== 1 || !(instant(auth.expiresAt) > at)) {
            invalidate();
            return false;
        }
        if (subject && subject !== auth.subjectId) {
            subject = null;
            invalidate("not-joined");
            return false;
        }
        subject = auth.subjectId;
        const until = Math.min(at + 30000, instant(auth.expiresAt), instant(policy.expiresAt));
        const scope = digest([policy.hash, device.device_id, auth.serverId, subject]);
        if (grant && grant.scope !== scope) invalidate();
        grant = { scope, issued: at, until, deadline: ticks() + until - at,
            controller: grant?.controller ?? new AbortController(), device: device.device_id, server: auth.serverId };
        return true;
    }
    function session(device, review = false) {
        if (refresh() !== "authorized" || reviewing !== review) return null;
        if (device?.registered !== 1 || device.device_id !== grant.device || device.service_server_id !== grant.server) {
            invalidate("not-joined");
            return null;
        }
        return { scope: grant.scope, signal: grant.controller.signal };
    }
    function project(activity, device) {
        const active = session(device);
        if (!active || !allowed(policy, activity?.app)) return null;
        return { app: activity.app.toLowerCase(), scope: active.scope };
    }
    function permits(row, device, active, review = false) {
        if (!active || session(device, review)?.signal !== active.signal ||
            !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(row.uuid) ||
            !Number.isFinite(row.duration) || row.duration < 0 || row.policy_id !== active.scope ||
            row.device_id !== device.device_id || !allowed(policy, row.app_name) || row.window_title != null) return false;
        const start = instant(row.started_at), end = instant(row.ended_at);
        return start <= end && end <= now() && localClock(start,policy.zone).date === localClock(end,policy.zone).date &&
            inHours(policy, start) && inHours(policy, end);
    }
    return {
        request, authorize, session, project, permits,
        status() { const state = refresh(); return { state: reviewing && state === "authorized" ? "review-only" : state, policy, until: grant?.until }; },
        join(revision, review = false) {
            if (["no-policy","expired"].includes(refresh()) || revision !== policy.revision) return false;
            reviewing = review;
            invalidate("joined");
            return true;
        },
        decline() { subject = null; invalidate("declined"); },
        pause() { if (choice === "joined") invalidate("paused"); },
        resume() { if (refresh() === "paused") invalidate("joined"); },
        disconnect() { invalidate("not-joined"); },
        fail(ticket) { if (ticket && ticket.epoch === epoch) invalidate(); },
        onStop(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    };
}
