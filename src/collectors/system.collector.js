import exporter from "./system.exporter.js";

export const getSystemInfo = async () => {
    const res = await exporter.getAllSystemMetrics();
    if (!res.ok) return { ...res, data: res.data };
    return res.data;
};

export default { getSystemInfo };