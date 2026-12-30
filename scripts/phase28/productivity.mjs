import assert from "node:assert/strict";
import fs from "node:fs/promises";

export async function checkProductivity({ supervisor, page, url, apiCall, participant, managerHeaders,
    department, personal, range, see, click, pass }) {
    const self = { headers: participant.headers };
    const team = "productivity" + range + "&departmentId=" + department;
    const individual = "productivity" + personal;
    const patch = body => ({ method: "PATCH", body: JSON.stringify(body) });
    const config = { scope: "organization", revision: 0, minutes: 480,
        rules: [{ app: "SAMPLE.EXE", classification: "neutral" }] };
    await apiCall("productivity/config", { ...patch(config), headers: managerHeaders }, 403);
    await apiCall("productivity/config?scope=organization", self, 403);
    await apiCall("productivity/config", patch(config));
    await apiCall("productivity/config", patch(config), 409);
    await apiCall(team, self, 403);
    await apiCall("productivity" + range + "&employeeId=" + "0".repeat(24), self, 403);
    await apiCall("productivity/export/csv" + range + "&departmentId=" + department, { ...self, method: "POST" }, 403);
    await apiCall("productivity/export/xlsx" + personal, { method: "POST", headers: managerHeaders }, 403);
    assert.equal((await apiCall(individual, self)).totals.neutral, 1000);

    await supervisor.setViewportSize({ width: 1440, height: 940 });
    await supervisor.getByRole("link", { name: "Productivity", exact: true }).click();
    await supervisor.locator("summary").click();
    await supervisor.getByLabel("Rule scope").selectOption({ label: "Studio" });
    await supervisor.getByLabel("Target minutes per completed shift").fill("420");
    await click(supervisor, "Add rule");
    await supervisor.getByLabel("Application name").fill("sample.exe");
    await supervisor.getByLabel("Category", { exact: true }).fill("Studio work");
    await supervisor.getByRole("combobox", { name: "Classification", exact: true }).selectOption("productive");
    await click(supervisor, "Save rules and target");
    await see(supervisor, "Settings saved.");
    await supervisor.getByLabel("Report subject").selectOption({ label: "Studio" });
    await see(supervisor, "sample.exe · Studio work · productive");
    await supervisor.getByLabel("Group by").selectOption("week");
    await see(supervisor, "Weekly trends");
    for (const period of ["day", "week"]) {
        const mine = await apiCall(individual + "&period=" + period, self);
        const group = await apiCall(team + "&period=" + period, { headers: managerHeaders });
        assert.deepEqual(group, mine);
        assert.equal(mine.totals.productive, 1000);
        assert.equal(mine.totals.neutral, 0);
        const shift = mine.periods.find(p => p.shifts);
        assert.ok(shift.idle > 0 && shift.breaks > 0 && shift.active >= 0);
        assert.equal(shift.target, 420 * 60000);
        assert.doesNotMatch(JSON.stringify(mine), /employeeId|deviceId|windowTitle|receiptScope|Attendance lab/);
    }
    await page.goto(url + "/productivity");
    await see(page, "Daily trends");
    await see(page, "sample.exe · Studio work · productive");
    assert.equal(await page.getByLabel("Report subject").count(), 0);
    assert.equal(await page.locator("summary").count(), 0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    for (const format of ["CSV", "Excel"]) {
        const pending = page.waitForEvent("download");
        await click(page, "Summary " + format);
        const content = await fs.readFile(await (await pending).path());
        if (format === "CSV") {
            assert.match(content.toString(), /Declared idle seconds/);
            assert.doesNotMatch(content.toString(), /Attendance lab|sample.exe|Studio work|receipt|deviceId/i);
        } else assert.equal(content.subarray(0, 2).toString(), "PK");
    }
    pass("department overrides, daily and weekly totals, active/idle targets, employee isolation and summary exports");
}
