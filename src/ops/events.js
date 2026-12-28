// Process-local evidence only. Never retain a payload, UUID, error or token.
export const events = { startedAt:Date.now() };

export function recordHeartbeat(reply, authorized, now = Date.now()) {
    if (reply?.success !== true || reply.error || reply.errors || reply.revoked ||
        (reply.status !== undefined && reply.status !== "success")) return;
    events.lastHeartbeatAt = now;
    if (authorized) events.lastAuthorizedHeartbeatAt = now;
}

// The preview response can report matching IDs, not durable storage.
// Do not infer acceptance from HTTP status or local sync_status alone.
export function recordReceipt(reply, sent, now = Date.now()) {
    const rows = reply?.data?.activities;
    const ids = new Set(sent.map(row => row.uuid));
    const device = sent[0]?.device_id;
    const clean = body => body && !body.error && !body.errors && !body.rejected &&
        (body.success === undefined || body.success === true) &&
        (body.accepted === undefined || body.accepted === true) &&
        (body.deviceId === undefined || body.deviceId === device) &&
        (body.status === undefined || body.status === "success");
    if (sent.length && ids.size === sent.length && clean(reply) && clean(reply?.data) &&
        Array.isArray(rows) && rows.length === sent.length &&
        rows.every(row => clean(row) && ids.delete(row.uuid))) {
        events.lastAcceptedUploadAt = now;
        return;
    }
    events.unverifiedReceipt = true;
}
