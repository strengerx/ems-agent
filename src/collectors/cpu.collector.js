import si from "systeminformation";

export const getCpuInfo = async () => {
    const [cpu, load] = await Promise.all([
        si.cpu(),
        si.currentLoad()
    ]);

    return {
        manufacturer: cpu.manufacturer,
        brand: cpu.brand,
        cores: cpu.cores,
        usage: load.currentLoad
    };
};