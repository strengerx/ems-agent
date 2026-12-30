import koffi from "koffi";

// x64 WTSINFOEXW: Level followed by an eight-byte-aligned union. Only read
// the three numeric fields before the user/domain strings, never the strings.
export function decodeSession(header, sessionId) {
    if (!sessionId || header.length < 20 || header.readUInt32LE(0) !== 1 ||
        header.readUInt32LE(8) !== sessionId) return "unknown";
    const connection = header.readUInt32LE(12);
    if (connection !== 0) return connection === 4 ? "disconnected" : "unknown";
    const flags = header.readInt32LE(16);
    return flags === 0 ? "locked" : flags === 1 ? "interactive" : "unknown";
}

export function openSession() {
    const kernel = koffi.load("kernel32.dll");
    const wts = koffi.load("wtsapi32.dll");
    const id = [0];
    const identify = kernel.func("int ProcessIdToSessionId(uint32 pid, _Out_ uint32 *id)");
    if (!identify(process.pid, id) || !id[0]) throw Error("No interactive session");
    const query = wts.func("int WTSQuerySessionInformationW(void *server, uint32 session, int cls, _Out_ void **data, _Out_ uint32 *size)");
    const free = wts.func("void WTSFreeMemory(void *data)");
    return {
        id: id[0],
        read() {
            const data = [null], size = [0];
            if (!query(null, id[0], 25, data, size) || !data[0]) return "unknown";
            try {
                if (size[0] < 20) return "unknown";
                return decodeSession(Buffer.from(koffi.view(data[0], 20)), id[0]);
            } finally { free(data[0]); }
        },
    };
}

export function notification(message, code, id, ownId) {
    if (message === 0x02b1 && id === ownId) { // WM_WTSSESSION_CHANGE
        if ([2, 4, 6, 11].includes(code)) return "disconnected";
        if (code === 7) return "locked";
        if ([1, 3, 5, 8, 9, 15].includes(code)) return "refresh";
    }
    if (message === 0x0218) { // WM_POWERBROADCAST
        if (code === 4) return "suspended";
        if ([6, 7, 18].includes(code)) return "resume";
    }
    return null;
}

// A hidden top-level window receives session and suspend/resume notifications
// on the Node thread. Queue only state labels inside the native callback.
export function listen(sessionId, notify) {
    const user = koffi.load("user32.dll");
    const controls = koffi.load("comctl32.dll");
    const wts = koffi.load("wtsapi32.dll");
    const create = user.func("void *CreateWindowExW(uint32 ex, const char16_t *cls, const char16_t *title, uint32 style, int x, int y, int w, int h, void *parent, void *menu, void *instance, void *param)");
    const destroy = user.func("int DestroyWindow(void *hwnd)");
    const peek = user.func("int PeekMessageW(void *msg, void *hwnd, uint32 min, uint32 max, uint32 remove)");
    const dispatch = user.func("intptr_t DispatchMessageW(void *msg)");
    const subscribe = wts.func("int WTSRegisterSessionNotification(void *hwnd, uint32 flags)");
    const unsubscribe = wts.func("int WTSUnRegisterSessionNotification(void *hwnd)");
    const power = user.func("void *RegisterSuspendResumeNotification(void *hwnd, uint32 flags)");
    const unpower = user.func("int UnregisterSuspendResumeNotification(void *handle)");
    const subclass = controls.func("int SetWindowSubclass(void *hwnd, void *proc, uintptr_t id, uintptr_t data)");
    const remove = controls.func("int RemoveWindowSubclass(void *hwnd, void *proc, uintptr_t id)");
    const next = controls.func("intptr_t DefSubclassProc(void *hwnd, uint32 msg, uintptr_t wp, intptr_t lp)");
    const type = koffi.proto("intptr_t", ["void *", "uint32", "uintptr_t", "intptr_t", "uintptr_t", "uintptr_t"]);
    const queue = [];
    const proc = koffi.register((window, msg, wp, lp) => {
        const event = notification(msg, Number(wp), Number(lp), sessionId);
        if (event) queue.push(event);
        return next(window, msg, wp, lp);
    }, koffi.pointer(type));
    let hwnd, handle, timer, subscribed;
    function close() {
        clearInterval(timer);
        if (handle) unpower(handle);
        if (subscribed) unsubscribe(hwnd);
        if (hwnd) {
            remove(hwnd, proc, 1);
            destroy(hwnd);
        }
        koffi.unregister(proc);
    }
    try {
        hwnd = create(0, "STATIC", "", 0, 0, 0, 0, 0, null, null, null, null);
        if (!hwnd || !subclass(hwnd, proc, 1, 0) || !(subscribed = subscribe(hwnd, 0)) ||
            !(handle = power(hwnd, 0))) throw Error("Session notifications unavailable");
        const msg = Buffer.alloc(48);
        function pump() {
            for (let i = 0; i < 64 && peek(msg, hwnd, 0, 0, 1); i++) dispatch(msg);
            for (const event of queue.splice(0)) notify(event);
        }
        timer = setInterval(pump, 200);
        timer.unref();
        return { pump, close, hwnd };
    } catch (error) {
        close();
        throw error;
    }
}
