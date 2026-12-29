import crypto from "crypto";
import { getDeviceServerId } from "./device-identity.service.js";
import { getDeviceSecret } from "./device-secret.service.js";

export async function buildAuthHeaders(method, path, body) {
    const deviceId = await getDeviceServerId();
    const secret = await getDeviceSecret(); // decrypted via DPAPI

    return signRequest(method, path, body, deviceId, secret);
}

export function signRequest(method, path, body, deviceId, secret) {
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const nonce = crypto.randomUUID();

    const bodyHash = crypto
        .createHash("sha256")
        .update(JSON.stringify(body))
        .digest("hex");

    const canonicalPath = (() => {
        try {
            const url = new URL(path);
            return url.pathname + url.search;
        } catch {
            return path;
        }
    })();

    const canonical = [
        method.toUpperCase(),
        canonicalPath,
        timestamp,
        nonce,
        bodyHash,
    ].join("\n");

    const signature = crypto
        .createHmac("sha256", secret)
        .update(canonical)
        .digest("hex");

    return {
        Authorization: "EMS-HMAC",
        "X-Device-Id": deviceId,
        "X-Timestamp": timestamp,
        "X-Nonce": nonce,
        "X-Signature": signature,
    };
}