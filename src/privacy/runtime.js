import fs from "node:fs";
import path from "node:path";
import config from "../config/index.js";
import { createPrivacy } from "./policy.js";

const file = path.join(config.dataDir, "privacy-policy.json");
// A managed policy is a proposal, never participation. Keep it in memory only.
let managed;
export function receivePolicy(reply) {
    if (reply?.success === true && Object.hasOwn(reply,"managedActivityPolicy")) {
        managed = reply.managedActivityPolicy ?? null;
        privacy.status(); // revoke the old grant synchronously on change
    }
}

export const privacy = createPrivacy(() => {
    if (managed !== undefined) return managed;
    const info = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!info?.isFile() || info.size > 32768) return null;
    return JSON.parse(fs.readFileSync(file, "utf8"));
});
