// Process-local evidence only. Never retain a payload, UUID, error or token.
export const events = { startedAt:Date.now() };

export function recordHeartbeat(reply, authorized, now = Date.now()) {
    if (reply?.success !== true || reply.error || reply.errors || reply.revoked ||
        (reply.status !== undefined && reply.status !== "success")) return;
    events.lastHeartbeatAt = now;
    if (authorized) events.lastAuthorizedHeartbeatAt = now;
}

// Only committed confirmations count. An incomplete batch is never a full success.
export function recordReceipt(delivered, sent, now = Date.now()) {
    events.unverifiedReceipt = !(sent > 0 && delivered === sent);
    if (!events.unverifiedReceipt) events.lastAcceptedUploadAt = now;
}
