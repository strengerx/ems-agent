import assert from "node:assert/strict";
import fs from "node:fs/promises";

export async function checkExecutive({ apiImport, apiCall, supervisor, manager, self, department, pass }) {
    const path = "reports/bi/";
    const post = body => ({ method: "POST", body: JSON.stringify(body) });
    const { exportDate } = await apiImport("utils/dateTime.js");
    const query = { from: exportDate(Date.now()-6*86400000), to: exportDate(Date.now()),
        columns: ["active","apps","shifts","target","utilization"], period: "day", compare: "previous" };
    const preview = (who, q, code) => apiCall(path+"preview", { ...who, ...post(q) }, code);
    await preview(self, query, 403);
    await preview(manager, { ...query, departmentId: "0".repeat(24) }, 403);
    await preview(manager, { ...query, employeeId: "0".repeat(24) }, 400);
    const scoped = await preview(manager, query);
    assert.equal(scoped.current.departments.length, 1);
    assert.equal(scoped.current.departments[0].id, department);
    assert.equal(scoped.current.total.shifts, 1);
    assert.equal(scoped.current.total.target, 420*60000);
    assert.equal(scoped.current.total.apps, 1000);
    assert.equal(scoped.current.heat[0].name, "sample.exe");
    assert.equal(scoped.prior.trends.length, 7);
    assert.doesNotMatch(JSON.stringify(scoped), /employeeId|Attendance lab|windowTitle|receiptDigest|fixture.exe/);
    const config = { name: "Team week", cadence: "daily", query };
    await apiCall(path+"saved", { ...manager, ...post(config) }, 403);
    await apiCall(path+"saved", { ...manager, ...post({ ...config, cadence: "off" }) });
    assert.equal((await apiCall(path+"saved",manager))[0].query.departmentId, department);
    assert.equal((await apiCall(path+"saved")).length, 0);
    await apiCall(path+"export/pdf", { ...manager, ...post(query) }, 403);

    const button = name => supervisor.getByRole("button", { name, exact: true });
    await supervisor.getByRole("link", { name: "Executive", exact: true }).click();
    await supervisor.getByText("Application usage heatmap", { exact: true }).waitFor();
    await supervisor.getByLabel("Department", { exact: true }).selectOption(department);
    await supervisor.getByLabel("Grouping").selectOption("week");
    await button("Run report").click();
    await supervisor.getByRole("heading", { name: /^Studio ·/ }).waitFor();
    await button("Comparison period").click();
    await supervisor.getByText("No confirmed app intervals.", { exact: true }).waitFor();
    await button("Current period").click();
    await supervisor.getByLabel("Report name").fill("Studio weekly");
    await supervisor.getByLabel("Generate", { exact: true }).selectOption("daily");
    await button("Save report").click();
    await supervisor.getByText("Report saved.", { exact: true }).waitFor();
    const [saved] = await apiCall(path+"saved");
    assert.equal(saved.cadence, "daily");
    assert.ok(saved.nextAt);
    await apiCall(path+"saved/"+saved._id, { ...manager, method:"DELETE" }, 404);
    const { generateDue, Saved } = await apiImport("modules/reports/schedules.js");
    const now = new Date(Date.now()+86400000);
    await Saved.updateOne({ _id:saved._id },{ nextAt:new Date(+now-1000) });
    await Promise.all([generateDue(now), generateDue(now)]);
    const [ready] = await apiCall(path+"saved");
    assert.equal(ready.status, "Ready");
    assert.ok(Date.parse(ready.nextAt) > +now);
    assert.equal(ready.snapshot, undefined);
    await button("Refresh").click();
    await supervisor.reload();
    await supervisor.getByText(/^Saved reports \(/).click();
    for (const label of ["PDF","CSV","Excel","Latest PDF"]) {
        const pending = supervisor.waitForEvent("download");
        await button(label).click();
        const bytes = await fs.readFile(await (await pending).path());
        if (label.endsWith("PDF")) assert.equal(bytes.subarray(0,5).toString(), "%PDF-");
        else if (label==="Excel") assert.equal(bytes.subarray(0,2).toString(),"PK");
        else {
            assert.match(bytes.toString(), /sample\.exe/);
            assert.doesNotMatch(bytes.toString(), /Attendance lab|receiptScope|windowTitle/);
        }
    }
    await button("Studio weekly").click();
    await supervisor.getByRole("heading", { name: /^Studio ·/ }).waitFor();
    await supervisor.setViewportSize({ width:390, height:844 });
    assert.ok(await supervisor.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await supervisor.setViewportSize({ width:1440, height:940 });
    await supervisor.getByLabel("Trend metric").selectOption("apps");
    const slider = supervisor.getByRole("slider",{name:"Inspect period"});
    await slider.press("Home");
    assert.equal(await slider.inputValue(),"0");
    await button("Delete").click();
    await button("Confirm").click();
    await supervisor.getByText("Report deleted.",{exact:true}).waitFor();
    assert.equal((await apiCall(path+"saved")).length,0);
    pass("executive scope, utilization, historical comparison, saved views, scheduled snapshots and all three exports");
}
