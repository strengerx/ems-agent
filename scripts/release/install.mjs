// Trusted bootstrap: verify this file against the independent release record
// BEFORE executing it. The publisher pin must not come from the package.
import fs from "node:fs";
import path from "node:path";
import { createHash, createPublicKey, randomUUID, verify } from "node:crypto";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const read = file => fs.readFileSync(file);
const json = file => JSON.parse(read(file));
function requireTrue(condition, message) {
    if (!condition) throw Error(message);
}

export function inventory(root) {
    const files = [];
    function visit(dir) {
        requireTrue(fs.lstatSync(dir).isDirectory(),"Linked directory");
        for (const name of fs.readdirSync(dir).sort()) {
            const file = path.join(dir,name);
            const stat = fs.lstatSync(file);
            if (stat.isDirectory()) visit(file);
            else {
                requireTrue(stat.isFile() && stat.nlink === 1,"Linked or non-regular file");
                files.push([path.relative(root,file).split(path.sep).join("/"),hash(read(file))]);
            }
        }
    }
    visit(root);
    return hash(JSON.stringify(files));
}

export function verifyEnvelope(envelope,pin) {
    const key = createPublicKey(envelope.publicKey);
    requireTrue(key.asymmetricKeyType === "ed25519" &&
        hash(key.export({type:"spki",format:"der"})) === pin,"Publisher mismatch");
    const bytes = Buffer.from(JSON.stringify(envelope.manifest));
    requireTrue(verify(null,bytes,key,Buffer.from(envelope.signature,"base64")),"Invalid signature");
    const m = envelope.manifest;
    requireTrue(m.product === "ems-agent" && m.platform === "win32-x64" &&
        /^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(m.version) && Number.isSafeInteger(m.schema) && m.schema > 0 &&
        /^[a-f0-9]{64}$/.test(m.tree),"Invalid release");
    return m;
}

export function checkTransition(action,prior,next) {
    if (!prior) return requireTrue(action === "install","No installed release");
    const parts = value => value.split(".").map(Number);
    const order = parts(next.version).map((n,i) => n-parts(prior.version)[i]).find(n => n !== 0) ?? 0;
    requireTrue(order >= 0 && next.schema >= prior.schema,"Downgrade blocked");
    if (action === "upgrade") requireTrue(order > 0,"Upgrade must advance version");
    else requireTrue(order === 0 && next.tree === prior.tree,"Exact release required");
}

function local(value) {
    requireTrue(typeof value === "string" && /^[a-z]:[\\/]/i.test(value),"Absolute local path required");
    const full = path.resolve(value);
    requireTrue(full !== path.parse(full).root,"Dedicated directory required");
    for (let p=full; p!==path.dirname(p); p=path.dirname(p))
        requireTrue(!fs.lstatSync(p,{throwIfNoEntry:false})?.isSymbolicLink(),"Linked path blocked");
    return full;
}

function preflight(dir,root) {
    const result = spawnSync(process.execPath,[path.join(dir,"index.js"),"--check"],{
        cwd:dir,env:{...process.env,EMS_DATA_DIR:root},encoding:"utf8",timeout:30000,windowsHide:true,
    });
    requireTrue(result.status === 0 && JSON.parse(result.stdout).native === "ok","Preflight failed");
}

function acquire(load,data) {
    const lock = path.join(data,".ems-instance.lock");
    const stat = fs.lstatSync(lock,{throwIfNoEntry:false});
    requireTrue(!stat || (stat.isFile() && stat.size === 0 && stat.nlink === 1),"Invalid instance guard");
    const kernel = load("koffi").load("kernel32.dll");
    const open = kernel.func("int64 CreateFileW(const char16_t *, uint32, uint32, void *, uint32, uint32, void *)");
    const close = kernel.func("int CloseHandle(int64)");
    const handle = open(lock,0xc0000000,0,null,4,0x00200000,null);
    requireTrue(handle !== -1 && handle !== -1n,"Stop the running agent first");
    return () => close(handle);
}

export function deploy(action,source,pin,location) {
    requireTrue(["install","repair","upgrade","verify","rollback","uninstall"].includes(action),"Unknown operation");
    const envelope = json(path.join(source,"release.json"));
    const manifest = verifyEnvelope(envelope,pin);
    requireTrue(process.platform === "win32" && process.arch === "x64" &&
        process.version === "v"+manifest.node,"Wrong runtime");
    requireTrue(hash(read(import.meta.filename)) === manifest.installer,"Installer mismatch");
    const payload = path.join(source,"payload");
    requireTrue(inventory(payload) === manifest.tree,"Payload mismatch");
    requireTrue(hash(read(path.join(source,"inventory.json"))) === manifest.inventory,"Inventory mismatch");
    const pkg = json(path.join(payload,"package.json"));
    requireTrue(pkg.name === manifest.product && pkg.version === manifest.version &&
        pkg.engines.node === manifest.node,"Package mismatch");
    const root = local(location), data = local(process.env.EMS_DATA_DIR), settings = local(process.env.EMS_ENV_FILE);
    const inside = (dir,p) => {
        const rel = path.relative(dir,p);
        return !rel || (!rel.startsWith(".."+path.sep) && rel !== ".." && !path.isAbsolute(rel));
    };
    requireTrue(!inside(root,data) && !inside(data,root) && !inside(root,settings) &&
        !inside(root,source) && !inside(source,root) && !inside(source,data) &&
        fs.lstatSync(settings).isFile(),"Separate install, data and configuration paths required");
    const stateFile = path.join(root,"active.json");
    if (!fs.existsSync(stateFile)) {
        requireTrue(action === "install" && (!fs.existsSync(root) ||
            fs.readdirSync(root).every(name => name === "backups" || /^slot-[a-f0-9-]{36}$/.test(name))),
            "Empty install root required");
    }
    // Reuse the agent's ACL and native preflight, without starting workers.
    preflight(payload,root);
    preflight(payload,data);
    const load = createRequire(path.join(payload,"index.js"));
    const release = acquire(load,data);
    try {
        const state = fs.existsSync(stateFile) ? json(local(stateFile)) : null;
        const prior = state && verifyEnvelope(state.release,pin);
        if (state) requireTrue(state.data === data && state.settings === settings,"Install context changed");
        const slot = name => {
            requireTrue(/^slot-[a-f0-9-]{36}$/.test(name),"Invalid slot");
            return local(path.join(root,name));
        };
        function commit(next) {
            const temp = path.join(root,randomUUID()+".tmp");
            fs.writeFileSync(temp,JSON.stringify(next),{flag:"wx",flush:true});
            fs.renameSync(temp,stateFile);
        }
        if (["rollback","uninstall"].includes(action)) checkTransition(action,prior,manifest);
        if (action === "rollback") {
            requireTrue(state?.active,"No active release");
            commit({...state,active:null});
            return "STOPPED: no qualified recovery build; slots and data preserved";
        }
        if (action === "uninstall") {
            requireTrue(state,"No installed release");
            const removals = state.slots.map(item => {
                const dir = slot(item.name);
                const signed = verifyEnvelope(item.release,pin);
                requireTrue(inventory(dir) === signed.tree,"Modified slot: preserve for manual review");
                return dir;
            });
            commit({...state,active:null,slots:[]});
            for (const dir of removals) fs.rmSync(dir,{recursive:true,maxRetries:3});
            return "Uninstalled; external data, configuration and version floor retained";
        }
        checkTransition(action,prior,manifest);
        if (action === "repair") requireTrue(state.active,"Stopped: preserve until qualified upgrade");
        if (action === "install") requireTrue(!state || !state.slots.length,"Already installed");
        const dbFile = local(path.join(data,"agent.db"));
        if (fs.existsSync(dbFile)) {
            const Database = load("better-sqlite3");
            const db = new Database(dbFile,{readonly:true,fileMustExist:true});
            try { requireTrue(db.pragma("user_version",{simple:true}) <= manifest.schema,"Newer schema blocked"); }
            finally { db.close(); }
        }
        if (action === "verify") {
            requireTrue(state.active && inventory(slot(state.active)) === manifest.tree,"Inactive or modified slot");
            return path.join(slot(state.active),"index.js");
        }
        const name = "slot-"+randomUUID();
        const dir = slot(name);
        fs.cpSync(payload,dir,{recursive:true,errorOnExist:true,force:false});
        requireTrue(inventory(dir) === manifest.tree,"Staged copy mismatch");
        preflight(dir,data);
        const slots = [...(state?.slots ?? []),{name,release:envelope}];
        commit({active:name,slots,release:envelope,data,settings});
        return path.join(dir,"index.js");
    } finally { release(); }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
    try {
        const [action,pin,location] = process.argv.slice(2);
        const result = deploy(action === "start" ? "verify" : action,import.meta.dirname,pin,location);
        if (action === "start") {
            const child = spawnSync(process.execPath,[result],{stdio:"inherit",cwd:path.dirname(result)});
            process.exitCode = child.status ?? 1;
        } else console.log(result);
    } catch (err) {
        console.error("Deployment blocked:",err.message);
        process.exitCode = 1;
    }
}
