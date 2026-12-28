import fs from "node:fs";
import path from "node:path";
import koffi from "koffi";

export const lockName = ".ems-instance.lock";

// OPEN_ALWAYS, no sharing. Windows releases the handle on process death;
// the empty file itself is never evidence of a running process.
export function acquireInstance(root) {
    const file = path.join(root, lockName);
    const existing = fs.lstatSync(file, { throwIfNoEntry: false });
    if (existing && (!existing.isFile() || existing.size || existing.nlink !== 1)) {
        throw new Error("Invalid instance guard");
    }
    const kernel = koffi.load("kernel32.dll");
    const open = kernel.func("int64 CreateFileW(const char16_t *path, uint32 access, uint32 share, void *security, uint32 disposition, uint32 flags, void *templateFile)");
    const close = kernel.func("int CloseHandle(int64 handle)");
    const handle = open(file, 0xc0000000, 0, null, 4, 0x00200000, null);
    if (handle === -1 || handle === -1n) throw new Error("EMS data directory is in use or inaccessible");
    let released = false;
    return () => {
        if (!released) close(handle);
        released = true;
    };
}
