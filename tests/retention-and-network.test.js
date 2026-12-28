import test from "node:test";
import assert from "node:assert/strict";
test("network-status only flips offline after consecutive network-level failures", async () => {
    process.env.OFFLINE_FAILURE_THRESHOLD = "3";
    const netStatus = await import(`../src/utils/network-status.js?t=${Date.now()}`);

    assert.equal(netStatus.isOffline(), false);

    netStatus.recordFailure(true);
    netStatus.recordFailure(true);
    assert.equal(netStatus.isOffline(), false, "should not flip offline before threshold");

    netStatus.recordFailure(true);
    assert.equal(netStatus.isOffline(), true, "should flip offline at threshold");

    netStatus.recordSuccess();
    assert.equal(netStatus.isOffline(), false, "a single success clears offline state");
});

test("network-status ignores HTTP error responses (not a connectivity signal)", async () => {
    process.env.OFFLINE_FAILURE_THRESHOLD = "2";
    const netStatus = await import(`../src/utils/network-status.js?t=${Date.now()}-b`);

    netStatus.recordFailure(false); // e.g. HTTP 500 — server reachable, just erroring
    netStatus.recordFailure(false);
    netStatus.recordFailure(false);
    assert.equal(
        netStatus.isOffline(),
        false,
        "HTTP error responses alone should never mark the device offline"
    );
});
