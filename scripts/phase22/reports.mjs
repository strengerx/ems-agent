import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";

export async function checkReports({page, subject, text, button, pass, apiCall, managerHeaders, apiImport, Activity}) {
    await page.getByRole("link",{name:"Reports",exact:true}).click();
    await text("Activity reports");
    await text("fixture.exe");
    await text("Observed time by period");
    await text("1.25s");
    await page.getByLabel("Group by").selectOption("week");
    await page.locator("select[name=employeeId] option").nth(1).waitFor({state:"attached"});
    await page.locator("select[name=employeeId]").selectOption(subject.id);
    await button("Apply report").click();
    await page.locator("p").filter({hasText:/Weekly.*Fixture/}).waitFor();
    await button("Periods").click();
    await text("Period starting (Asia/Kolkata)");
    await button("Employees").click();
    await page.getByRole("columnheader",{name:"Employee",exact:true}).waitFor();
    for (const format of ["CSV","Excel"]) {
        const pending = page.waitForEvent("download");
        await button(format).click();
        const download = await pending;
        assert.ok(download.suggestedFilename().endsWith(format==="CSV" ? ".csv" : ".xlsx"));
        const content = await fs.readFile(await download.path());
        if (format==="CSV") {
            assert.match(content.toString(),/"week".*"Fixture".*"fixture.exe","1.25"/);
            assert.doesNotMatch(content.toString(),/editor.exe|receiptScope|windowTitle/);
        } else assert.equal(content.subarray(0,2).toString(),"PK");
    }
    const audit = await apiCall("audit?limit=25");
    assert.ok(audit.data.some(entry=>entry.action==="POST reports/export/:format" && entry.status===200));
    await page.locator("input[name=from]").fill("2001-01-01");
    await page.locator("input[name=to]").fill("2001-01-02");
    await button("Apply report").click();
    await text("No approved app intervals for this selection.");
    assert.ok(await button("Excel").isDisabled());
    pass("report filters, employee and period views, CSV and Excel downloads and empty state");

    const {issueSession} = await apiImport("services/session.js");
    const employee = {headers:{Authorization:"Bearer "+await issueSession(subject)}};
    const query = "?from=2024-03-31&to=2024-04-01";
    await apiCall("reports"+query,employee,403);
    await apiCall("reports/people"+query,employee,403);
    await apiCall("reports/export/csv"+query,{headers:managerHeaders,method:"POST"},403);
    await apiCall("reports/export/xlsx"+query,{headers:managerHeaders,method:"POST"},403);
    await apiCall("reports?from=2024-02-30&to=2024-03-03",{},400);
    await apiCall("reports?from=2024-01-01&to=2025-01-01",{},400);
    const example = {
        employeeId:subject.id,deviceId:"boundary",appName:"Editor.exe",
        startedAt:new Date("2024-03-31T18:29:59.500Z"),endedAt:new Date("2024-03-31T18:30:02Z"),
        duration:2.5,receiptScope:"a".repeat(64),receiptDigest:"b".repeat(64),
    };
    await Activity.insertMany([{...example,uuid:randomUUID()},
        {...example,uuid:randomUUID(),receiptDigest:null,appName:"unsigned.exe"}]);
    for (const period of ["day","week","month"]) {
        const result = await apiCall("reports"+query+"&period="+period,{headers:managerHeaders});
        assert.deepEqual(result.rows.map(row=>row.ms),[2000,500]);
        assert.equal(result.rows[1].periodStart, {day:"2024-03-31",week:"2024-03-25",month:"2024-03-01"}[period]);
        assert.equal(result.idleMs,null);
        assert.equal(result.offlineMs,null);
    }
    const clipped = await apiCall("reports?from=2024-04-01&to=2024-04-01&employeeId="+subject.id);
    assert.equal(clipped.rows[0].ms,2000);
    assert.equal((await apiCall("reports"+query+"&employeeId="+"0".repeat(24))).rows.length,0);
    pass("Kolkata midnight clipping, Sunday/Monday and month boundaries, unsigned exclusion and report role enforcement");
}
