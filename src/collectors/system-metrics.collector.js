import os from "os";
import si from "systeminformation";
import { safeRun, formatBytes } from "../utils/helpers.js";
import { info } from "console";

/**
 * Raw system metrics via `systeminformation`, each wrapped with safeRun so a
 * single failing probe (e.g. disk info on a locked-down machine) doesn't take
 * down the whole heartbeat/registration payload.
 */
export const getCpuInfo = () => safeRun(() => si.cpu());
export const getMemoryInfo = () => safeRun(() => si.mem());
export const getDiskInfo = () => safeRun(() => si.fsSize());
export const getNetworkInfo = () => safeRun(() => si.networkInterfaces());
export const getOsInfo = () => safeRun(() => si.osInfo());

/**
 * Local (non-si) network details: first non-internal IPv4 interface with a
 * real MAC address. Used as this device's identifying network info.
 */
export const getLocalNetworkDetails = () => {
    const interfaces = os.networkInterfaces();
    for (const name of Object.keys(interfaces || {})) {
        for (const iface of interfaces[name] || []) {
            if (iface.internal || iface.family !== "IPv4") continue;
            if (!iface.mac || iface.mac === "00:00:00:00:00:00") continue;
            return { ipAddress: iface.address, macAddress: iface.mac };
        }
    }
    return { ipAddress: "127.0.0.1", macAddress: "00:00:00:00:00:00" };
};

/**
 * Builds the flattened, human-readable string fields the EMS server expects
 * (operatingSystem, osInfo, ramInfo, cpuInfo, diskInfo, networkInfo).
 *
 * This is the single source of truth for that shape — V1 had this logic
 * duplicated (and slightly out of sync) between device.registration.js and
 * bootstrap.js. Both device registration and heartbeats now call this.
 */
export const getFormattedSystemDetails = async () => {
    const details = {
        // Legacy flattened strings (kept for backward compatibility)
        operatingSystem: `${os.type()} ${os.release()} ${os.arch()}`,
        osInfo: `${os.type()} ${os.release()}`,
        ramInfo: "",
        cpuInfo: "",
        diskInfo: "",
        networkInfo: "",

        // New structured fields
        operatingSystemStructured: {
            platform: os.type(),
            distro: null,
            release: os.release(),
            arch: os.arch(),
        },
        memory: { total: null, free: null },
        cpu: { manufacturer: null, brand: null, speed: null, cores: null },
        disks: [],
        networks: [],
    };

    const [osInfo, mem, cpu, disks, network] = await Promise.all([
        getOsInfo(),
        getMemoryInfo(),
        getCpuInfo(),
        getDiskInfo(),
        getNetworkInfo(),
    ]);

    if (osInfo.ok) {
        details.operatingSystem = `${osInfo.data.platform} ${osInfo.data.distro} ${osInfo.data.release}`;
        details.osInfo = details.operatingSystem;
        details.operatingSystemStructured = {
            platform: osInfo.data.platform,
            distro: osInfo.data.distro,
            release: osInfo.data.release,
            arch: os.arch(),
        };
    }

    if (mem.ok) {
        details.ramInfo = `${formatBytes(mem.data.total)} total, ${formatBytes(mem.data.free)} free`;
        details.memory = { total: mem.data.total, free: mem.data.free };
    }

    if (cpu.ok) {
        details.cpuInfo = `${cpu.data.manufacturer} ${cpu.data.brand} ${cpu.data.speed}GHz`;
        details.cpu = {
            manufacturer: cpu.data.manufacturer,
            brand: cpu.data.brand,
            speed: cpu.data.speed,
            cores: cpu.data.cores,
        };
    }

    if (disks.ok && Array.isArray(disks.data)) {
        details.diskInfo = disks.data
            .map((d) => `${d.fs}: ${formatBytes(d.size)}`)
            .join("; ");
        details.disks = disks.data.map((d) => ({
            name: d.fs,
            type: d.type,
            size: d.size,
            used: d.used,
            available: d.available,
        }));
    }

    if (network.ok && Array.isArray(network.data)) {
        details.networkInfo = network.data
            .map((n) => `${n.iface}: ${n.ip4 || n.ip6 || ""}`)
            .join("; ");
        details.networks = network.data.map((n) => ({
            interface: n.iface,
            ipv4: n.ip4,
            ipv6: n.ip6,
            mac: n.mac,
        }));
    }

    return details;
};

export const getLiveSystemMetrics = async () => {
    // Each probe is independently wrapped so a single failing one (e.g.
    // fsSize() on a machine with a disconnected/locked-down disk) returns
    // `null` for just that piece instead of rejecting the whole
    // Promise.all and losing the entire heartbeat's metrics.
    const [load, mem, disks, network] = await Promise.all([
        safeRun(() => si.currentLoad()),
        safeRun(() => si.mem()),
        safeRun(() => si.fsSize()),
        safeRun(() => si.networkStats()),
    ]);

    const cpuPercent = load.ok ? Number(load.data.currentLoad.toFixed(2)) : null;

    const memoryPercent = mem.ok
        ? Number((((mem.data.total - mem.data.available) / mem.data.total) * 100).toFixed(2))
        : null;

    let diskUsage = null;
    if (disks.ok && Array.isArray(disks.data)) {
        const totalDisk = disks.data.reduce((sum, disk) => sum + disk.size, 0);
        const usedDisk = disks.data.reduce((sum, disk) => sum + disk.used, 0);
        diskUsage = totalDisk > 0 ? Number(((usedDisk / totalDisk) * 100).toFixed(2)) : 0;
    }

    let rxBytesPerSec = null;
    let txBytesPerSec = null;
    if (network.ok && Array.isArray(network.data)) {
        rxBytesPerSec = network.data.reduce((sum, nic) => sum + nic.rx_sec, 0);
        txBytesPerSec = network.data.reduce((sum, nic) => sum + nic.tx_sec, 0);
    }

    return {
        cpuPercent,
        memoryPercent,
        disk: { usage: diskUsage },
        network: { rxBytesPerSec, txBytesPerSec },
        uptime: os.uptime(),
    };
};

export default {
    getCpuInfo,
    getMemoryInfo,
    getDiskInfo,
    getNetworkInfo,
    getOsInfo,
    getLocalNetworkDetails,
    getFormattedSystemDetails,
};

// deveive structured info for later use

// return {
//     operatingSystem: {
//         platform: osInfo.data.platform,
//         distro: osInfo.data.distro,
//         release: osInfo.data.release,
//         arch: os.arch(),
//     },

//     memory: {
//         total: mem.data.total,
//         free: mem.data.free,
//     },

//     cpu: {
//         manufacturer: cpu.data.manufacturer,
//         brand: cpu.data.brand,
//         speed: cpu.data.speed,
//         cores: cpu.data.cores,
//     },

//     disks: disks.data.map((d) => ({
//         name: d.fs,
//         type: d.type,
//         size: d.size,
//         used: d.used,
//         available: d.available,
//     })),

//     networks: network.data.map((n) => ({
//         interface: n.iface,
//         ipv4: n.ip4,
//         ipv6: n.ip6,
//         mac: n.mac,
//     })),
// };