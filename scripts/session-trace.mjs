// Standalone Windows lab probe. No agent configuration, DB, network,
// foreground titles, input content, identities or absolute input times.
import { setTimeout as sleep } from "node:timers/promises";
import { createSessionMonitor, sampleClock } from "../src/state/session.js";
import { listen } from "../src/collectors/session.windows.js";

const seconds = Number(process.argv[2] ?? 10);
if (!Number.isInteger(seconds) || seconds < 1 || seconds > 3600) {
    throw Error("Specify a trace length of 1 to 3600 seconds");
}
const emit = data => console.log(JSON.stringify({ at: new Date().toISOString(), ...data }));
const clock = sampleClock(2000);
const monitor = createSessionMonitor(() => {}, {
    subscribe: (id, notify) => listen(id, event => {
        notify(event);
        emit({ notification: event });
    }),
});
const end = performance.now() + seconds * 1000;
let previous;
try {
    do {
        clock.tick();
        const { state, idle } = monitor.read();
        const inputAdvanced = previous != null && idle.idleMs != null && idle.idleMs < previous;
        previous = idle.idleMs;
        emit({ state, inputAdvanced, ...clock.status() });
        await sleep(Math.min(2000, Math.max(0, end - performance.now())));
    } while (performance.now() < end);
} finally {
    monitor.close();
}
