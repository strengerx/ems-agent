// Select fields at every level. Never persist the enrollment request or response.
function selectFields(source, fields) {
    return Object.fromEntries(fields.filter(key => typeof source?.[key] === "string" ||
        Number.isFinite(source?.[key])).map(key => [key, source[key]]));
}

export function inventoryFrom(payload) {
    return {
        operatingSystemStructured: selectFields(payload.operatingSystemStructured,
            ["platform", "distro", "release", "arch"]),
        memory: selectFields(payload.memory, ["total", "free"]),
        cpu: selectFields(payload.cpu, ["manufacturer", "brand", "speed", "cores"]),
        disks: (payload.disks ?? []).map(d => selectFields(d, ["type", "size", "used", "available"])),
    };
}
