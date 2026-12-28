import logger from "../utils/logger.js";
import { safeRun } from "../utils/helpers.js";

export const getWindowActivity = async () => {
    const res = await safeRun(async () => {
        const { readForeground } = await import("./foreground.windows.js");
        return readForeground();
    });
    if (!res.ok) {
        logger.error({ msg: "getWindowActivity failed", err: res.error });
        return null;
    }

    return res.data;
};
