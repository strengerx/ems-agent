import assert from "node:assert/strict";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";

export async function verifyDashboard({
    web,
    base,
    temp,
    admin,
    Device,
    Employee,
    Activity,
    subject,
    deviceId,
    apiImport,
    apiCall,
    previewPort,
    pass,
    lab, heartbeat,
}) {
    const requireWeb = createRequire(path.join(web, "package.json"));
    const { chromium } = requireWeb("playwright-core");
    const { build, preview } = await import(pathToFileURL(requireWeb.resolve("vite")));
    const { registerEmployee } = await apiImport("modules/auth/auth.service.js");
    const manager = {
        name: "Manager",
        email: "manager@example.invalid",
        password: randomUUID(),
        role: "manager",
    };
    const { token: managerToken } = await registerEmployee(manager);
    const target = await Device.findOne({ deviceId });
    const managerHeaders = { Authorization: "Bearer " + managerToken, "Content-Type": "application/json" };
    const patch = { method: "PATCH", body: JSON.stringify({ employeeId: subject.id }) };
    await apiCall("devices/" + target.id, { ...patch, headers: managerHeaders }, 403);
    await apiCall("enrollment/token", { method: "POST", headers: managerHeaders }, 403);
    await apiCall("devices/" + target.id, patch, 400);
    pass("manager writes and assignments to inactive employees rejected by API");
    await Employee.updateOne({ _id: subject._id }, { active: true });
    await Device.insertMany(
        Array.from({ length: 55 }, (_, i) => ({ deviceId: "lab-" + i, hostname: "Station " + i })),
    );
    await Activity.insertMany(
        Array.from({ length: 22 }, (_, i) => ({
            deviceId: "lab-1",
            uuid: randomUUID(),
            appName: "editor.exe",
            startedAt: new Date(Date.now() - 60000 - i),
            endedAt: new Date(Date.now() - 50000 - i),
            duration: 10,
        })),
    );
    await heartbeat({
        storage: { pending: 4, held: 2, paused: true, reason: "disk" },
        metrics: { cpuPercent: 22 },
    });
    const overview = await apiCall("devices/overview");
    assert.equal(overview.total, 56);
    assert.equal(overview.online, 1);
    assert.equal(overview.attention, 1);
    assert.equal(overview.reporting, 1);
    assert.equal(overview.unassigned, 55);
    assert.equal((await apiCall("devices?q=Station%2054")).total, 1);
    assert.equal((await apiCall("devices?q=.*")).total, 0);
    assert.equal((await apiCall("activities?from=2000-01-01T00:00:00Z&to=2001-01-01T00:00:00Z")).total, 0);
    pass("fleet totals across pages, queue warning, literal directory search and time boundaries");

    await apiCall("activities?from=2026-02-01T00:00:00Z&to=2026-01-01T00:00:00Z", {}, 400);
    assert.equal((await apiCall("devices?status=offline")).total, 55);
    assert.equal((await apiCall("activities?period=day")).total, overview.activities);
    const config = {
        root: web,
        envFile: false,
        mode: "production",
        logLevel: "warn",
        define: {
            "import.meta.env.VITE_API_URL": JSON.stringify(base + "/api"),
            "import.meta.env.VITE_SOCKETIO_URI": JSON.stringify(base),
        },
        build: { outDir: path.join(temp, "dashboard"), emptyOutDir: false },
        preview: { host: "127.0.0.1", port: previewPort, strictPort: true, open: false },
    };
    const cwd = process.cwd();
    let server, browser;
    try {
        process.chdir(web);
        process.env.NODE_ENV = "production";
        const output = await build(config);
        const sizes = output.output
            .filter((item) => item.type === "chunk")
            .map((item) => Buffer.byteLength(item.code));
        console.log("Largest JS chunk (bytes):", Math.max(...sizes));
        server = await preview(config);
        const url = "http://127.0.0.1:" + server.httpServer.address().port;
        browser = await chromium.launch({
            executablePath: "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
            headless: true,
        });
        const page = await browser.newPage({ viewport: { width: 1440, height: 940 } });
        page.setDefaultTimeout(18000);
        const errors = [];
        page.on("pageerror", (error) => errors.push(error.message));
        const button = (name) => page.getByRole("button", { name, exact: true });
        const text = (value) => page.getByText(value, { exact: true }).first().waitFor();
        const login = async (user) => {
            await page.goto(url);
            await page.locator("input[type=email]").fill(user.email);
            await page.locator("input[type=password]").fill(user.password);
            await page.locator("button[type=submit]").click();
            await text("Fleet overview");
            await text("56");
        };
        await login(admin);
        await text("1 with sync warnings");
        await page.getByRole("link",{name:"Attendance",exact:true}).click();
        await text("Not checked in");
        await page.locator("summary").click();
        await page.getByLabel("Time zone").fill("Asia/Kolkata");
        await button("Save schedule").click();
        await text("Schedule saved.");
        await page.getByRole("link", {name:"Security history"}).click();
        await text("POST auth/login");
        await page.getByRole("link", { name: "Employees", exact: true }).click();
        await text("3 matching accounts");
        await page.getByLabel("Search employees").fill("Fixture");
        await button("Search").click();
        await text("1 matching account");
        await page.getByRole("link", { name: "Enrollment", exact: true }).click();
        await button("Generate token").click();
        const token = page.getByLabel("Enrollment token", { exact: true });
        await token.waitFor();
        assert.equal(await token.getAttribute("type"), "password");
        assert.equal((await token.inputValue()).length, 64);
        await button("Clear").click();
        await page.getByRole("link", { name: "Devices", exact: true }).click();
        await text("4 pending · 2 held");
        await button("Credentials").first().click();
        await button("Issue ticket").click();
        const recovery = page.getByLabel(/One-time recovery ticket/);
        await recovery.waitFor();
        assert.equal(await recovery.getAttribute("type"), "password");
        assert.equal((await recovery.inputValue()).length,64);
        await button("Close").click();
        await text("Live");
        await heartbeat({
            metrics: { cpuPercent: 44, memoryPercent: 51 },
            storage: { pending: 0, held: 0, paused: false },
        });
        await text("44% / 51%");
        await text("Queue empty");
        const {getIO} = await apiImport("socket/index.js");
        const browserSocket = [...getIO().sockets.sockets.values()].find(
            connection => connection.handshake.headers.origin === url);
        assert.ok(browserSocket);
        const refreshed = page.waitForResponse(response =>
            new URL(response.url()).pathname === "/api/devices" && response.status() === 200);
        browserSocket.conn.close();
        await text("Polling");
        await text("Live");
        await refreshed;
        pass("Socket.IO transport interruption, REST reconciliation and live reconnect");
        await button("Next page").click();
        await text("Page 2 of 4");
        await page.getByLabel("Search devices").fill("Station 54");
        await button("Search").click();
        await text("Station 54");
        await button("Assign").click();
        await page.getByRole("radio", { name: /Fixture/ }).check();
        await button("Save assignment").click();
        await button("Reassign").waitFor();
        await text("Fixture");
        assert.equal(String((await Device.findOne({ deviceId: "lab-54" })).employeeId), subject.id);
        await button("Reassign").click();
        await page.getByRole("radio", { name: "Unassigned" }).check();
        await button("Save assignment").click();
        await button("Assign").waitFor();
        assert.equal((await Device.findOne({ deviceId: "lab-54" })).employeeId, null);
        pass(
            "production browser: login, token issuance, live metrics, device pagination, assignment and removal",
        );
        await page.getByRole("link", { name: "Activity Logs" }).click();
        await text("23 events · Newest first");
        await button("Next page").click();
        await text("Page 2 of 2");
        await page.getByLabel("Application", { exact: true }).fill("fixture.exe");
        await button("Apply filters").click();
        await text("1 event · Newest first");
        await text(deviceId);
        const {checkReports} = await import("../phase22/reports.mjs");
        await checkReports({page,subject,text,button,pass,apiCall,managerHeaders,apiImport,Activity});
        await button("Sign out").click();
        await page.locator("input[type=email]").waitFor();
        await login(manager);
        assert.equal(await page.getByRole("link", { name: "Enrollment" }).count(), 0);
        assert.equal(await page.getByRole("link", {name:"Security history"}).count(),0);
        await page.goto(url + "/reports");
        await text("fixture.exe");
        assert.equal(await button("CSV").count(),0);
        assert.equal(await button("Excel").count(),0);
        await page.setViewportSize({width:390,height:844});
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
        await page.setViewportSize({width:1440,height:940});
        await page.goto(url + "/audit");
        await text("Fleet overview");
        await page.goto(url + "/enrollment-tokens");
        await text("Fleet overview");
        await page.goto(url + "/devices");
        await text("Queue empty");
        assert.equal(await button("Assign").count(), 0);
        assert.equal(await button("Credentials").count(), 0);
        await page.setViewportSize({ width: 390, height: 844 });
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        const {checkAttendance} = await import("../phase23/attendance.mjs");
        const participant=await checkAttendance({page,button,text,pass,url,apiCall,managerHeaders,registerEmployee,subject,target});
        const {checkMonitoring}=await import("../phase23-1/monitoring.mjs");
        await checkMonitoring({page,browser,url,admin,apiCall,pass,participant,managerHeaders,Activity,heartbeat,...lab});
        assert.deepEqual(errors, []);
        pass("activity filters and pages, role restrictions, mobile viewport and browser errors");
    } finally {
        await browser?.close();
        await server?.close();
        process.env.NODE_ENV = "test";
        process.chdir(cwd);
    }
}
