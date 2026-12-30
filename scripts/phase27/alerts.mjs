import assert from "node:assert/strict";

export async function checkAlerts({ apiImport, Device, page, button, text, apiCall, managerHeaders, pass }) {
    const { scanAlerts, startAlertJob } = await apiImport("modules/alerts/service.js");
    const device = { deviceId: "lab-53" };
    const update = fields => Device.updateOne(device, { $set: fields });
    const patch = body => ({ method: "PATCH", body: JSON.stringify(body) });
    const rows = async (query = "") => (await apiCall("alerts" + query, { headers: managerHeaders }))
        .data.filter(row => row.source === "Station 53");
    await update({ status: "online", lastSeen: new Date(), observedMetrics: { cpu: 89, memory: 96 },
        storage: { freeBytes: 1000, unverifiedReceipt: true } });
    const stop = startAlertJob();
    try { await scanAlerts(); } finally { stop(); }
    const initial = await apiCall("alerts");
    assert.ok(initial.data.some(r => r.kind === "expiring" && r.policyExpiry));
    assert.equal((await apiCall("alerts/summary")).open, initial.total);
    assert.deepEqual((await rows()).map(r => r.kind).sort(), ["memory", "storage", "sync"]);
    const { limits } = await apiCall("alerts");
    await apiCall("alerts/config", { ...patch(limits), headers: managerHeaders }, 403);
    await apiCall("alerts/config", patch({ ...limits, cpu: 101 }), 400);
    await apiCall("alerts?severity=unknown", {}, 400);
    await page.getByRole("link", { name: "Open notification center" }).click();
    await button("Thresholds").click();
    await page.getByLabel("CPU (%)").fill("89");
    await button("Save thresholds").click();
    await text("Thresholds saved for the next scan.");
    await scanAlerts();
    await scanAlerts();
    assert.equal((await rows()).length, 4);
    await page.getByLabel("Severity").selectOption("warning");
    const article = page.locator("article").filter({ hasText: "High CPU · Station 53" });
    await article.getByRole("button", { name: "Acknowledge" }).click();
    await article.getByText(/^acknowledged$/i).waitFor();
    const [cpu] = await rows("?state=acknowledged&severity=warning");
    assert.ok(cpu.acknowledgedBy);
    await apiCall("alerts/" + cpu._id, patch({ action: "acknowledge" }), 409);
    await article.getByRole("button", { name: "Resolve" }).click();
    await article.getByText(/Recovery not yet confirmed/).waitFor();
    await scanAlerts();
    assert.equal((await rows("?state=open&severity=warning")).length, 2);
    await update({ status: "offline" });
    await scanAlerts();
    const offline = (await rows()).find(r => r.kind === "offline");
    await apiCall("alerts/" + offline._id, { ...patch({ action: "acknowledge" }), headers: managerHeaders });
    await update({ status: "online", lastSeen: new Date(), observedMetrics: { cpu: 5, memory: 10 },
        storage: { freeBytes: 2 ** 32, pending: 0 } });
    await scanAlerts();
    await scanAlerts();
    assert.equal((await rows("?state=resolved")).length, 6);
    assert.equal((await rows("?severity=info"))[0].kind, "reconnected");
    await page.getByLabel("Severity").selectOption("info");
    await text("Device reconnected · Station 53");
    await update({ observedMetrics: { cpu: 99 } });
    await scanAlerts();
    assert.equal((await rows("?state=open")).length, 1);
    await update({ lastSeen: null, status: "offline", observedMetrics: {}, storage: null });
    await scanAlerts();
    await apiCall("alerts/config", patch(limits));
    pass("alert thresholds, deduplication, incident actions, recovery, recurrence and role boundaries");
}
