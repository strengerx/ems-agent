import { suitePassed } from "./reporter.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";

if (process.platform !== "win32" || !process.version.startsWith("v24.")) {
    throw Error("Use Windows and Node 24 (baseline: 24.24.0)");
}
const source = path.resolve(import.meta.dirname, "../..");
const temp = fs.realpathSync.native(os.tmpdir());
const lab = fs.mkdtempSync(path.join(temp, "ems-phase00-"));
const project = path.join(lab, "project");
const output = path.join(source, "output", "phase00", path.basename(lab));
fs.mkdirSync(output, { recursive: true });
fs.mkdirSync(project);
fs.writeFileSync(path.join(lab, ".phase00"), "");
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const read = file => fs.readFileSync(path.join(project, file));
const save = (file, data) => fs.writeFileSync(path.join(output, file), JSON.stringify(data, null, 2) + "\n");
const npm = process.env.npm_execpath || path.join(path.dirname(process.execPath), "node_modules/npm/bin/npm-cli.js");
const env = {
    EMS_DATA_DIR: path.join(lab, "data"),
    EMS_PHASE00_ROOT: lab, NODE_ENV: "test", EMS_ALLOW_LAB_HTTP: "true", LOG_LEVEL: "silent", E_TOKEN: "synthetic-only",
    DEVICE_REGISTER_URL: "http://127.0.0.1:1/register",
    DEVICE_HEARTBEAT_URL: "http://127.0.0.1:1/heartbeat",
    DEVICE_ACTIVITY_SYNC_URL: "http://127.0.0.1:1/bulk",
    NO_PROXY: "*", DOTENV_CONFIG_QUIET: "true", TEMP: lab, TMP: lab,
    PATH: path.dirname(process.execPath) + path.delimiter + process.env.PATH,
};
for (const key of ["SystemRoot", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "ComSpec", "PATHEXT", "ProgramFiles", "ProgramFiles(x86)", "ProgramData", "SystemDrive"]) {
    if (process.env[key]) env[key] = process.env[key];
}
function run(args, options = {}) {
    const result = spawnSync(process.execPath, args, {
        cwd: project, env, encoding: "utf8", windowsHide: true, timeout: 60000, ...options,
    });
    if (result.error) throw result.error;
    return result;
}
function required(args, options) {
    const r = run(args, options);
    if (r.status !== 0) throw Error((r.stderr || r.stdout).slice(-1400));
    return r.stdout;
}
const report = {
    stage: "prepare", suite: "windows-x64-lab", staging: "not-run", signedCandidate: "not-run",
    timestamp: new Date().toISOString(), windows: os.release(), arch: process.arch,
    node: process.version, abi: process.versions.modules, status: "incomplete",
};
console.log("Evidence:", output);
try {
    // Copy only reviewed source classes. Do not recurse through runtime data or node_modules.
    const files = ["index.js", "package.json", "package-lock.json", ".nvmrc", "scripts/build.js", "scripts/portable.mjs", "scripts/release/install.mjs"];
    for (const dir of ["src", "tests", "scripts/phase00", "scripts/phase11", "scripts/phase14"]) {
        for (const entry of fs.readdirSync(path.join(source, dir), { recursive: true, withFileTypes: true })) {
            if (entry.isFile() && /\.m?js$/.test(entry.name)) {
                files.push(path.relative(source, path.join(entry.parentPath, entry.name)).replaceAll("\\", "/"));
            }
        }
    }
    const manifest = {};
    for (const file of files.sort()) {
        const target = path.join(project, file);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.copyFileSync(path.join(source, file), target);
        manifest[file] = hash(read(file));
    }
    save("manifest.json", manifest);
    report.sourceSha256 = hash(JSON.stringify(Object.entries(manifest).filter(([f]) => !f.startsWith("scripts/phase00/"))));
    report.lockSha256 = manifest["package-lock.json"];
    const archive = path.join(output, "source.zip");
    const tar = spawnSync("tar.exe", ["-acf", archive, ...files], { cwd: project, windowsHide: true });
    if (tar.status !== 0) throw Error("Source archive creation failed");
    report.archiveSha256 = hash(fs.readFileSync(archive));
    // Do not export even example credential values.
    fs.writeFileSync(path.join(project, ".env.example"), "E_TOKEN=\n");
    report.npm = required([npm, "--version"]).trim();
    console.log("Installing locked dependencies in the temporary project...");
    report.stage = "install";
    required([npm, "ci", "--no-fund", "--no-audit"], { timeout: 600000 });
    report.cleanInstall = true;
    const pkg = JSON.parse(read("package.json"));
    report.dependencies = Object.fromEntries(Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })
        .map(name => [name, JSON.parse(read("node_modules/" + name + "/package.json")).version]));
    report.stage = "audit";
    const audit = run([npm, "audit", "--omit=dev", "--json"]);
    const result = JSON.parse(audit.stdout);
    if (!result.metadata?.vulnerabilities) throw Error("No audit result");
    report.productionAudit = result.metadata.vulnerabilities;
    report.affectedPackages = Object.keys(result.vulnerabilities).sort();
    const guard = path.join(project, "scripts/phase00/guard.mjs");
    const guarded = ["--import", pathToFileURL(guard).href];
    report.stage = "powershell";
    const ps = path.join(env.SystemRoot, "System32/WindowsPowerShell/v1.0/powershell.exe");
    const { SystemRoot, TEMP, TMP, USERPROFILE, LOCALAPPDATA } = env;
    const minimal = { SystemRoot, TEMP, TMP, USERPROFILE };
    const shellEnv = { ...minimal, LOCALAPPDATA, APPDATA: env.APPDATA, windir: SystemRoot,
        PATH: path.join(SystemRoot,"System32"), SystemDrive: env.SystemDrive, ProgramData: env.ProgramData };
    for (const [label, childEnv] of Object.entries({ lab:env, minimal, tray:{...minimal, LOCALAPPDATA}, shellEnv })) {
        const start = Date.now();
        const probe = spawnSync(ps, ["-NoProfile", "-NonInteractive", "-Command",
            "Write-Output 1; $null = Get-Acl -LiteralPath $env:TEMP; Write-Output 2"], {
            env: childEnv, cwd: project, encoding: "utf8", timeout: 35000, windowsHide:true,
        });
        console.log("PowerShell probe",label,Date.now()-start,probe.status,probe.error?.code,
            probe.stdout?.includes("1"),probe.stdout?.includes("2"));
    }
    report.stage = "tests";
    const testFiles = fs.readdirSync(path.join(project,"tests")).filter(name => name.endsWith(".test.js"));
    const tests = run([...guarded, "--test", "--test-reporter=./scripts/phase00/reporter.mjs", "tests/*.test.js"],
        { timeout:180000 });
    report.tests = { ...JSON.parse(tests.stdout), exit:tests.status };
    report.tests.pass = suitePassed(report.tests,testFiles);
    report.stage = "build";
    required(["scripts/build.js"]);
    report.build = true;
    report.bundleSha256 = hash(read("dist/index.js"));
    report.stage = "relocation";
    const relocated = path.join(lab, "isolated", "install", "dist");
    const cwd = path.join(lab, "other-cwd");
    fs.mkdirSync(cwd);
    fs.writeFileSync(path.join(cwd, ".env"), "AGENT_VERSION=wrong-directory\n");
    // Diagnose source startup without publishing configuration, paths or child output.
    report.stage = "source-check";
    const sourceRun = run([path.join(project, "index.js"), "--check"], { cwd });
    if (sourceRun.status !== 0) {
        report.sourceExit = sourceRun.status;
        const probe = run(["--input-type=module", "-e", `
            let step = "config";
            try {
                const config = await import("./src/config/index.js");
                config.validateConfig();
                step = "storage";
                const { prepareStorage } = await import("./src/config/storage.js");
                prepareStorage();
                step = "native";
                (await import("./src/config/native.js")).checkNativeModules();
            } catch (err) {
                const code = ["ENOENT","EACCES","ETIMEDOUT","EPERM","ERR_DLOPEN_FAILED","ERR_MODULE_NOT_FOUND"].includes(err.code) ? err.code : "other";
                console.log(JSON.stringify({step, code, status: Number.isInteger(err.status) ? err.status : null}));
                process.exitCode = 1;
            }
        `]);
        if (probe.status === 1 && probe.stdout.startsWith("{")) {
            const {step,code,status} = JSON.parse(probe.stdout);
            report.sourceFailure = {step,code,status};
            console.error("Source preflight:",step,code,status);
        }
        throw Error("Source check exited unsuccessfully");
    }
    const sourceCheck = JSON.parse(sourceRun.stdout);
    if (sourceCheck.version !== pkg.version || sourceCheck.native !== "ok") throw Error("Source check failed");
    report.sourceCheck = sourceCheck;
    report.stage = "relocation";
    fs.cpSync(path.join(project, "dist"), relocated, { recursive: true });
    if (!read("package-lock.json").equals(fs.readFileSync(path.join(relocated, "package-lock.json")))) {
        throw Error("Distribution lockfile mismatch");
    }
    required([npm, "ci", "--omit=dev", "--no-fund", "--no-audit"], { cwd: relocated, timeout: 600000 });
    const launch = run([path.join(relocated, "index.js"), "--check"], { cwd });
    if (launch.status === 0 && JSON.stringify(JSON.parse(launch.stdout)) !== JSON.stringify(sourceCheck)) {
        throw Error("Source and bundle checks disagree");
    }
    report.relocatedStartup = /Cannot find module ['"]\.\.\/\.\.\/package\.json/.test(launch.stderr)
        ? "missing ancestor package.json" : launch.error?.code || "exit " + launch.status;
    report.stage = "startup";
    const relocatedBundle = path.join(relocated,"index.js");
    assertBundle();
    // Keep the SQLite addon in a child: Windows locks loaded DLLs until exit.
    const startup = run(["scripts/phase00/startup.mjs"], { timeout:105000 });
    report.startup = JSON.parse(startup.stdout);
    if (startup.status !== 0 || !report.startup.upgradeShutdown) throw Error("Startup drill failed");
    assertBundle();
    function assertBundle() {
        if (hash(fs.readFileSync(relocatedBundle)) !== report.bundleSha256) throw Error("Bundle changed");
    }
    report.stage = "probes";
    const raw = required(["scripts/phase00/probes.mjs"]);
    report.probes = JSON.parse(raw.match(/^PHASE00=(.+)$/m)[1]);
    report.stage = "finished";
    report.status = "completed";
    console.log(JSON.stringify(report, null, 2));
    // A measured failure is not a passing acceptance test.
    if (!report.tests.pass || report.productionAudit.total || launch.status !== 0 ||
        Object.values(report.probes).some(p => !p.pass)) process.exitCode = 1;
} catch (error) {
    console.error("Baseline failed during " + report.stage + " (" + error.name + ")");
    process.exitCode = 2;
} finally {
    save("baseline.json", report);
    if (path.dirname(lab) === temp && path.basename(lab).startsWith("ems-phase00-") &&
        fs.existsSync(path.join(lab, ".phase00"))) {
        fs.rmSync(lab, { recursive: true, force: true, maxRetries: 6 });
    }
}
