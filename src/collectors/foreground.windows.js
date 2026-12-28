import path from "node:path";
import koffi from "koffi";

// Same four fields as the old activity provider, using the existing Windows
// FFI dependency. Loading these functions does not sample the desktop.
const user = koffi.load("user32.dll");
const kernel = koffi.load("kernel32.dll");
const foreground = user.func("void *GetForegroundWindow()");
const owner = user.func("uint32 GetWindowThreadProcessId(void *hwnd, _Out_ uint32 *pid)");
const title = user.func("int GetWindowTextW(void *hwnd, void *text, int capacity)");
const open = kernel.func("void *OpenProcess(uint32 access, int inherit, uint32 pid)");
const image = kernel.func("int QueryFullProcessImageNameW(void *handle, uint32 flags, void *text, _Inout_ uint32 *capacity)");
const close = kernel.func("int CloseHandle(void *handle)");
const QUERY_LIMITED_INFORMATION = 0x1000;

export function readForeground() {
    const hwnd = foreground();
    const pid = [0];
    if (!hwnd || !owner(hwnd, pid) || !pid[0]) return null;
    const handle = open(QUERY_LIMITED_INFORMATION, 0, pid[0]);
    if (!handle) return null;
    try {
        const chars = [32768];
        const buffer = Buffer.alloc(chars[0] * 2);
        if (!image(handle, 0, buffer, chars)) return null;
        const exe = buffer.toString("utf16le", 0, chars[0] * 2);
        const length = title(hwnd, buffer, buffer.length / 2);
        // Discard samples spanning a focus change.
        if (foreground() !== hwnd) return null;
        return { app: path.win32.basename(exe), title: buffer.toString("utf16le", 0, length * 2),
            path: exe, pid: pid[0] };
    } finally {
        close(handle);
    }
}
