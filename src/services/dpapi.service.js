import { Dpapi, isPlatformSupported } from "@primno/dpapi";

const DEFAULT_SCOPE = "CurrentUser";
const OPTIONAL_ENTROPY = Buffer.from("EMS_AGENT_V1", "utf8");

const normalizeScope = (scope) => {
    if (scope !== "CurrentUser" && scope !== "LocalMachine") throw new Error("Invalid DPAPI scope");
    return scope;
};

export const protectText = (value, scope = DEFAULT_SCOPE) => {
    if (!isPlatformSupported) {
        throw new Error("DPAPI is not supported on this platform.");
    }

    if (typeof value !== "string" || !value.trim()) throw new Error("Missing DPAPI input");
    const buffer = Buffer.from(value, "utf8");
    try {

        const encrypted = Dpapi.protectData(
            buffer,
            OPTIONAL_ENTROPY,
            normalizeScope(scope)
        );

        return encrypted.toString("base64");
    } catch {
        throw new Error("Failed to protect data");
    } finally {
        buffer.fill(0);
    }
};

export const unprotectText = (value, scope = DEFAULT_SCOPE) => {
    if (!isPlatformSupported) {
        throw new Error("DPAPI is not supported on this platform.");
    }

    if (typeof value !== "string" || value.trim() === "") {
        throw new Error("Missing protected data");
    }

    try {
        const encrypted = Buffer.from(value, "base64");

        const decrypted = Dpapi.unprotectData(
            encrypted,
            OPTIONAL_ENTROPY,
            normalizeScope(scope)
        );

        try { return decrypted.toString("utf8"); }
        finally { decrypted.fill(0); }
    } catch {
        throw new Error("Failed to unprotect data");
    }
};

export const protectJson = (value, scope = DEFAULT_SCOPE) => {
    return protectText(JSON.stringify(value), scope);
};

export const unprotectJson = (value, scope = DEFAULT_SCOPE) => {
    const text = unprotectText(value, scope);

    if (!text) {
        return null;
    }

    try {
        return JSON.parse(text);
    } catch {
        throw new Error("Failed to parse decrypted JSON");
    }
};

export default {
    isPlatformSupported,
    protectText,
    unprotectText,
    protectJson,
    unprotectJson,
};
