import test from "node:test";
import assert from "node:assert/strict";
import { agentPreferences } from "../src/workers/agentPreferences.js";

test("heartbeat configuration accepts only bounded timing and the resource switch", () => {
    assert.deepEqual(agentPreferences({ heartbeatSeconds: 12, metrics: false, live: true, bulkEnabled: true }),
        { nextIntervalMs: 12000, metrics: false });
    for (const heartbeatSeconds of [0, 7, 16, 9.5, "12", undefined])
        assert.deepEqual(agentPreferences({ heartbeatSeconds }), { nextIntervalMs: 10000, metrics: true });
    assert.equal(agentPreferences().nextIntervalMs, 10000);
});
