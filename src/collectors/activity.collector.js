import activeWindow from "active-win";
import logger from "../utils/logger.js";
import { safeRun } from "../utils/helpers.js";

export const getWindowActivity = async () => {
    const res = await safeRun(() => activeWindow());
    if (!res.ok) {
        logger.error({ msg: 'getWindowActivity failed', err: res.error });
        return null;
    }

    const window = res.data;
    if (!window) return null;

    try {
        return {
            app: window.owner?.name?.slice(0, 200),
        };
    } catch (err) {
        logger.error({ msg: 'getWindowActivity processing error', err: err instanceof Error ? err.message : String(err) });
        return null;
    }
};
