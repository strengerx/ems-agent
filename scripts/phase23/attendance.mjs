import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import path from "node:path";
import os from "node:os";

export async function checkAttendance({page,button,text,pass,url,apiCall,managerHeaders,registerEmployee,subject,target}) {
    const settings = {zone:"Asia/Kolkata",start:"09:00",end:"17:00",grace:5,holidays:[],days:[1,2,3,4,5]};
    const change = {method:"PATCH",body:JSON.stringify({owner:"default",settings})};
    await apiCall("attendance/schedule",{...change,headers:managerHeaders},403);
    await apiCall("attendance/schedule",change);
    await page.setViewportSize({width:1440,height:940});
    await page.goto(url+"/attendance");
    await text("Not checked in");
    assert.equal(await page.locator("summary").count(),0);
    await page.goto(url+"/connectivity/"+target.id);
    await text("Online");
    await text("Unknown");
    await button("Sign out").click();
    const account={name:"Attendance lab",email:"attendance@example.invalid",password:randomUUID()};
    const {token,employee} = await registerEmployee(account);
    const headers = {Authorization:"Bearer "+token,"Content-Type":"application/json"};
    for (const route of ["attendance/people","attendance/exceptions?month=2026-12","attendance/presence/"+target.id,"attendance?employeeId="+subject.id])
        await apiCall(route,{headers},403);
    await apiCall("attendance/clock",{method:"POST",headers,body:JSON.stringify({action:"in",owner:subject.id})},400);
    await page.locator("input[type=email]").fill(account.email);
    await page.locator("input[type=password]").fill(account.password);
    await page.locator("button[type=submit]").click();
    await button("Check in").waitFor();
    await page.goto(url+"/reports");
    await button("Check in").waitFor();
    assert.equal(new URL(page.url()).pathname,"/attendance");
    assert.equal(await page.getByRole("link",{name:"Reports"}).count(),0);
    await button("Check in").click();
    await text("Checked in");
    const before = (await apiCall("attendance",{headers})).active;
    assert.equal(before.zone,settings.zone);
    await apiCall("attendance/schedule",{method:"PATCH",body:JSON.stringify({
        owner:String(employee._id),settings:{...settings,zone:"UTC"},
    })});
    const snapshot = await apiCall("attendance",{headers});
    assert.equal(snapshot.settings.zone,"UTC");
    assert.equal(snapshot.active.zone,settings.zone);
    await apiCall("attendance/schedule",{method:"PATCH",body:JSON.stringify({owner:String(employee._id),settings:null})});
    const clock = body=>({method:"POST",headers,body:JSON.stringify(body)});
    await apiCall("attendance/clock",clock({action:"in"}),409);
    const pause={action:"idle",session:before.id,revision:before.revision};
    await apiCall("attendance/clock",clock(pause),400);
    assert.ok(await button("Start idle").isDisabled());
    await page.getByRole("checkbox").check();
    await button("Start idle").click();
    await text("Idle pause");
    await apiCall("attendance/clock",clock({...pause,consent:true}),409);
    await button("Resume work").click();
    await text("Checked in");
    await page.getByRole("checkbox").check();
    await button("Start break").click();
    await text("On break");
    await button("Check out").click();
    await text("Checked out");
    const record=(await apiCall("attendance?employeeId="+employee._id,{headers:managerHeaders})).records[0];
    assert.ok(record.checkOut && record.idleMs>0 && record.breakMs>0);
    assert.equal(record.netMs+record.idleMs+record.breakMs,Date.parse(record.checkOut)-Date.parse(record.checkIn));
    const report = await apiCall("attendance/exceptions?month="+record.day.slice(0,7),{headers:managerHeaders});
    assert.ok(report.data.some(r=>r.employeeId===String(employee._id))===Boolean(record.lateMs || record.earlyMs));
    await page.keyboard.press("/");
    const palette = page.getByRole("dialog",{name:"Search workspace"});
    await palette.getByRole("combobox").fill("Settings");
    await palette.getByText("No matching results.").waitFor();
    await page.keyboard.press("Escape");
    await palette.waitFor({state:"hidden"});
    for (const width of [1440,820,390]) {
        await page.setViewportSize({width,height:900});
        if (width<1024) await page.waitForFunction(()=>document.querySelector("aside").getBoundingClientRect().right<=0);
        const fonts = await page.evaluate(async()=>{
            await document.fonts.ready;
            return {headingWeight:getComputedStyle(document.querySelector("h1")).fontWeight,
                bodyWeight:getComputedStyle(document.body).fontWeight,
                heading:getComputedStyle(document.querySelector("h1")).fontFamily,
                body:getComputedStyle(document.body).fontFamily,loaded:[...document.fonts].filter(f=>f.status==="loaded").map(f=>f.family),
                fits:document.documentElement.scrollWidth<=innerWidth};
        });
        assert.ok(fonts.fits);
        assert.equal(fonts.headingWeight,"700");
        assert.equal(fonts.bodyWeight,"300");
        assert.match(fonts.heading,/^"?Oswald/);
        assert.match(fonts.body,/^"?Sentient/);
        for(const family of ["Sentient","Oswald"]) assert.ok(fonts.loaded.some(f=>f.includes(family)));
        if (process.argv.includes("--preview")) await page.screenshot({path:path.join(os.tmpdir(),"ems23-"+width+".png")});
    }
    pass("attendance access, shift snapshot, consent, stale actions, monthly totals and local fonts at both widths");
    return {employee,headers};
}
