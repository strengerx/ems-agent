import axios from "axios";
import os from "os";
import si from "systeminformation";
import { formatBytes } from "../utils/helpers.js";

const REGISTER_URL = process.env.DEVICE_REGISTER_URL || "http://localhost:3000/api/devices/register";
const HEARTBEAT_URL = process.env.DEVICE_HEARTBEAT_URL || "http://localhost:3000/api/devices/heartbeat";
const AGENT_VERSION = process.env.AGENT_VERSION || "1.0.0";

const getNetworkDetails = () => {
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

const buildDetails = async () => {
    const details = {
        operatingSystem: `${os.type()} ${os.release()} ${os.arch()}`,
        osInfo: `${os.type()} ${os.release()}`,
        ramInfo: "",
        cpuInfo: "",
        diskInfo: "",
        networkInfo: "",
    };

    try {
        const [osInfo, mem, cpu, disks, network] = await Promise.all([
            si.osInfo(),
            si.mem(),
            si.cpu(),
            si.fsSize(),
            si.networkInterfaces(),
        ]);

        details.operatingSystem = `${osInfo.platform} ${osInfo.distro} ${osInfo.release}`;
        details.osInfo = `${osInfo.platform} ${osInfo.distro} ${osInfo.release}`;
        details.ramInfo = mem ? `${formatBytes(mem.total)} total, ${formatBytes(mem.free)} free` : details.ramInfo;
        details.cpuInfo = cpu ? `${cpu.manufacturer} ${cpu.brand} ${cpu.speed}GHz` : details.cpuInfo;
        details.diskInfo = Array.isArray(disks) ? disks.map(d => `${d.fs}:${formatBytes(d.size)}`).join("; ") : details.diskInfo;
        details.networkInfo = Array.isArray(network) ? network.map(n => `${n.iface}:${n.ip4 || n.ip6 || ""}`).join("; ") : details.networkInfo;
    } catch (error) {
        // Ignore optional detail collection failures.
    }

    return details;
};

export const buildDeviceRegistrationPayload = async (deviceId, hostname) => {
    const userInfo = os.userInfo?.() ?? { username: "unknown" };
    const network = getNetworkDetails();
    const details = await buildDetails();

    return {
        deviceId,
        hostname,
        username: userInfo.username || "unknown",
        ipAddress: network.ipAddress,
        macAddress: network.macAddress,
        operatingSystem: details.operatingSystem,
        agentVersion: AGENT_VERSION,
        status: "online",
        osInfo: details.osInfo,
        ramInfo: details.ramInfo,
        cpuInfo: details.cpuInfo,
        diskInfo: details.diskInfo,
        networkInfo: details.networkInfo,
        registeredAt: new Date().toISOString(),
    };
};

export const registerDeviceToServer = async (payload) => {
    // log request for debugging
    try {
        const response = await axios.post(REGISTER_URL, payload, {
            timeout: 10000,
            headers: { "Content-Type": "application/json" },
        });
        return response.data;
    } catch (err) {
        // attach some context then rethrow
        const e = err instanceof Error ? err : new Error(String(err));
        e.message = `registerDeviceToServer failed: ${e.message}`;
        throw e;
    }
};

export const sendDeviceHeartbeat = async (device, details = {}) => {
    if (!device) return null;

    const payload = {
        status: "online",
        operatingSystem: details.operatingSystem || "",
        agentVersion: AGENT_VERSION,
        osInfo: details.osInfo || "",
        ramInfo: details.ramInfo || "",
        cpuInfo: details.cpuInfo || "",
        diskInfo: details.diskInfo || "",
        networkInfo: details.networkInfo || "",
    };

    // include at least one identifier (prefer service_server_id, fallback to deviceId or macAddress)
    if (device.service_server_id) {
        payload.id = device.service_server_id;
    } else if (device.device_id) {
        payload.deviceId = device.device_id;
    }

    // include mac_address for deduping
    if (device.mac_address) {
        payload.macAddress = device.mac_address;
    }

    try {
        const response = await axios.post(HEARTBEAT_URL, payload, {
            timeout: 5000,
            headers: { "Content-Type": "application/json" },
        });
        return response.data;
    } catch (err) {
        // log but don't rethrow - heartbeat failures shouldn't crash the agent
        const e = err instanceof Error ? err : new Error(String(err));
        e.message = `sendDeviceHeartbeat failed: ${e.message}`;
        throw e;
    }
};
