import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../",import.meta.url));
const version = fs.readFileSync(path.join(root,".nvmrc"),"utf8").trim();
if (process.platform !== "win32" || process.arch !== "x64" || process.version !== "v"+version)
    throw Error("Use pinned Windows x64 Node");
const npm = process.env.npm_execpath;
if (!npm || !path.isAbsolute(npm)) throw Error("Run with npm or the Windows wrapper");
const parent = path.join(root,"output","phase13");
fs.mkdirSync(parent,{recursive:true});
const work = fs.mkdtempSync(path.join(parent,"build-"));
console.log("Build:",work);
const source = path.join(work,"source");
fs.mkdirSync(source);
function run(command,args,cwd = source) {
    const result = spawnSync(command,args,{cwd,windowsHide:true,stdio:"inherit",timeout:600000});
    if (result.error || result.status !== 0) throw Error("Release build step failed");
}
// Build only committed source. Never copy working-tree configuration, data or dist.
const revision = spawnSync("git",["rev-parse","HEAD"],{cwd:root,encoding:"utf8"}).stdout.trim();
if (!/^[a-f0-9]{40}$/.test(revision)) throw Error("Git revision required");
fs.writeFileSync(path.join(work,"revision"),revision);
const archive = path.join(work,"source.tar");
run("git",["archive","-o",archive,revision,"src","scripts/build.js","index.js","package.json","package-lock.json",".nvmrc"],root);
run(path.join(process.env.SystemRoot,"System32","tar.exe"),["-xf",archive]);
const install = [npm,"ci","--no-audit","--no-fund"];
run(process.execPath,install);
run(process.execPath,["scripts/build.js"]);
const payload = path.join(work,"payload");
fs.renameSync(path.join(source,"dist"),payload);
run(process.execPath,[...install,"--omit=dev"],payload);
run(process.execPath,[npm,"ls","--omit=dev","--all","--silent"],payload);
console.log("Prepared:",work);
