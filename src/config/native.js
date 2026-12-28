import Database from "better-sqlite3";
import { isPlatformSupported } from "@primno/dpapi";
import "../collectors/foreground.windows.js";

// Resolve native symbols without reading any foreground activity.
export function checkNativeModules() {
    if (!isPlatformSupported) throw new Error("DPAPI unavailable");
    new Database(":memory:").close();
}
