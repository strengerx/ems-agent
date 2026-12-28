import activeWindow from "active-win";
import logger from "../utils/logger.js";
import { safeRun } from "../utils/helpers.js";

export const getWindowActivity = async () => {
    const res = await safeRun(() => activeWindow());
    if (!res.ok) {
        logger.error({ msg: "getWindowActivity failed", err: res.error });
        return null;
    }

    const window = res.data;
    if (!window) return null;

    try {
        return {
            title: window.title,
            app: window.owner?.name,
            path: window.owner?.path,
            pid: window.owner?.processId,
        };
    } catch (err) {
        logger.error({
            msg: "getWindowActivity processing error",
            err: err instanceof Error ? err.message : String(err),
        });
        return null;
    }
};
