import fs from "node:fs";

// Do not close SQLite underneath a still-running task. On timeout the OS
// releases handles; SQLite replays committed WAL pages on the next launch.
export function createShutdown({ workers, close, flush, exit = process.exit, deadlineMs = 15000 }) {
    let stopping;
    return () => stopping ??= Promise.resolve().then(async () => {
        const timer = setTimeout(() => {
            fs.writeSync(2, "EMS shutdown deadline exceeded; forced exit\n");
            exit(2);
        }, deadlineMs);
        let code = 0;
        try {
            const results = await Promise.allSettled(workers.map(worker => Promise.resolve().then(() => worker.stop())));
            if (results.some(result => result.status === "rejected")) code = 1;
            close();
        } catch {
            code = 1;
        }
        try {
            await flush(code);
        } catch {
            code = 1;
        }
        clearTimeout(timer);
        exit(code);
    });
}
