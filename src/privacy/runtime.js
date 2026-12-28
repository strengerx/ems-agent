import fs from "node:fs";
import path from "node:path";
import config from "../config/index.js";
import { createPrivacy } from "./policy.js";

const file = path.join(config.dataDir, "privacy-policy.json");
export const privacy = createPrivacy(() => {
    const info = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!info?.isFile() || info.size > 32768) return null;
    return JSON.parse(fs.readFileSync(file, "utf8"));
});
