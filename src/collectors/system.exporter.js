import { getSystemBasicInfo } from "./system.info.collector.js";
import { getMemoryInfo } from "./memory.collector.js";
import { getDiskInfo } from "./disk.collector.js";
import { getNetworkInfo } from "./network.collector.js";
import { getProcessesInfo } from "./processes.collector.js";
import { getTimeInfo } from "./time.collector.js";
import { getCpuInfo } from "./cpu.collector.js";

export const getAllSystemMetrics = async () => {
    const [basic, memory, cpu, disks, network, processes, time] = await Promise.all([
        getSystemBasicInfo(),
        getMemoryInfo(),
        getCpuInfo().then(d => ({ ok: true, data: d })).catch(e => ({ ok: false, error: e.message })),
        getDiskInfo(),
        getNetworkInfo(),
        getProcessesInfo(),
        getTimeInfo()
    ]);

    const errors = [];
    for (const item of [
        { key: 'basic', v: basic },
        { key: 'memory', v: memory },
        { key: 'cpu', v: cpu },
        { key: 'disks', v: disks },
        { key: 'network', v: network },
        { key: 'processes', v: processes },
        { key: 'time', v: time }
    ]) {
        if (!item.v || item.v.ok === false) {
            errors.push({ key: item.key, error: item.v?.error ?? 'failed' });
        }
    }

    return {
        ok: errors.length === 0,
        errors: errors.length ? errors : undefined,
        data: {
            basic: basic?.data ?? null,
            memory: memory?.data ?? null,
            cpu: cpu?.data ?? null,
            disks: disks?.data ?? null,
            network: network?.data ?? null,
            processes: processes?.data ?? null,
            time: time?.data ?? null
        }
    };
};

export default { getAllSystemMetrics };
