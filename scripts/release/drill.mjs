import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { randomUUID, sign } from "node:crypto";
import { spawnSync } from "node:child_process";
import { describe } from "./package.mjs";
import { hash, inventory } from "./install.mjs";

export async function drill(dir,privateKey,publicKey,evidence) {
    const lab = fs.mkdtempSync(path.join(os.tmpdir(),"ems-package-"));
    const data = path.join(lab,"private"), root = path.join(lab,"program");
    const release = path.join(lab,"candidate"), old = path.join(lab,"fixture");
    const settings = path.join(lab,"settings.env");
    const checks = {};
    const record = () => fs.writeFileSync(path.join(dir,"drill.json"),JSON.stringify({labOnly:true,...evidence,checks},null,2));
    const step = name => { checks[name] = true; record(); console.log("Passed:",name); };
    const env = { EMS_ENV_FILE:settings, EMS_DATA_DIR:data, NODE_ENV:"test", EMS_ALLOW_LAB_HTTP:"true",
        LOG_LEVEL:"silent", E_TOKEN:"", EMS_BULK_ENABLED:"false", NO_PROXY:"*" };
    for (const k of ["SystemRoot","PATH","TEMP","TMP","USERPROFILE","LOCALAPPDATA","APPDATA","ComSpec","PATHEXT"])
        if (process.env[k]) env[k] = process.env[k];
    function run(args,expected,cwd=lab) {
        const child = spawnSync(process.execPath,args,{cwd,env,encoding:"utf8",windowsHide:true,timeout:120000});
        if (child.error) throw child.error;
        if (expected) {
            assert.notEqual(child.status,0);
            assert.match(child.stderr,expected);
        } else assert.equal(child.status,0,child.stderr);
        return child.stdout.trim();
    }
    const pin = evidence.publisherSha256;
    const op = (action,expected,source=release) => run([path.join(source,"install.mjs"),action,pin,root],expected);
    const boot = entry => run(["--input-type=module","-e",`
        import net from "node:net";
        net.Socket.prototype.connect = () => process.exit(70);
        await import(${JSON.stringify(pathToFileURL(entry).href)});
        if (!process.listenerCount("SIGINT")) process.exit(71);
        setTimeout(() => process.emit("SIGINT"),400);
    `]);
    const active = () => fs.readFileSync(path.join(root,"active.json"),"utf8");
    const dbFile = path.join(data,"agent.db");
    const Database = createRequire(path.join(dir,"source","index.js"))("better-sqlite3");
    const uuid = randomUUID();
    let id;
    function inspect(seed=false) {
        const db = new Database(dbFile,{fileMustExist:true});
        try {
            assert.equal(db.pragma("integrity_check",{simple:true}),"ok");
            const identity = db.prepare("SELECT device_id FROM device").pluck().all();
            if (seed) {
                id = identity[0];
                assert.ok(id);
                db.prepare("INSERT INTO activities(device_id,uuid,started_at,ended_at) VALUES (?,?,?,?)")
                    .run(id,uuid,"2026-01-01T00:00:00Z","2026-01-01T00:00:02Z");
            }
            assert.deepEqual(identity,[id]);
            assert.deepEqual(db.prepare("SELECT uuid,sync_status FROM activities").raw().all(),[[uuid,0]]);
        } finally { db.close(); }
    }
    try {
        fs.writeFileSync(settings,"# synthetic only\n");
        fs.mkdirSync(release);
        const archive = path.join(dir,"ems-agent-"+evidence.version+"-win32-x64.zip");
        assert.equal(hash(fs.readFileSync(archive)),evidence.archiveSha256);
        const unpack = spawnSync(path.join(process.env.SystemRoot,"System32","tar.exe"),["-xf",archive],
            {cwd:release,windowsHide:true});
        assert.equal(unpack.status,0);
        const candidate = JSON.parse(fs.readFileSync(path.join(release,"release.json")));
        assert.equal(inventory(path.join(release,"payload")),candidate.manifest.tree);
        step("archive");
        // A distinct, synthetic lower version compiled from the SAME lab source.
        // Never run an insecure historical agent or distribute this fixture.
        fs.mkdirSync(old);
        const fixture = path.join(dir,"source","fixture-"+randomUUID());
        fs.mkdirSync(fixture);
        for (const name of ["src","scripts","index.js","package.json","package-lock.json",".nvmrc"])
            fs.cpSync(path.join(dir,"source",name),path.join(fixture,name),{recursive:true});
        const pkg = JSON.parse(fs.readFileSync(path.join(fixture,"package.json")));
        pkg.version = "0.0.1";
        fs.writeFileSync(path.join(fixture,"package.json"),JSON.stringify(pkg));
        run(["scripts/build.js"],null,fixture);
        fs.cpSync(path.join(fixture,"dist"),path.join(old,"payload"),{recursive:true});
        fs.cpSync(path.join(release,"payload","node_modules"),path.join(old,"payload","node_modules"),{recursive:true});
        const manifest = describe(old,"synthetic-not-releasable",candidate.manifest.schema);
        fs.writeFileSync(path.join(old,"release.json"),JSON.stringify({manifest,
            publicKey:publicKey.export({type:"spki",format:"pem"}),
            signature:sign(null,Buffer.from(JSON.stringify(manifest)),privateKey).toString("base64")}));
        const first = op("install",null,old);
        boot(first);
        inspect(true);
        step("cleanInstallAndShutdown");
        const prior = active();
        const installer = path.join(release,"install.mjs");
        run([installer,"upgrade","0".repeat(64),root],/Publisher mismatch/);
        const signed = path.join(release,"release.json");
        fs.writeFileSync(signed,JSON.stringify({...candidate,signature:"invalid"}));
        op("upgrade",/Invalid signature/);
        fs.writeFileSync(signed,JSON.stringify(candidate));
        const entry = path.join(release,"payload","index.js");
        const original = fs.readFileSync(entry);
        fs.appendFileSync(entry,"// changed");
        op("upgrade",/Payload mismatch/);
        fs.writeFileSync(entry,original);
        assert.equal(active(),prior);
        step("publisherSignatureAndTamperRejection");
        run(["--input-type=module","-e",`
            import fs from "node:fs";
            import { deploy } from ${JSON.stringify(pathToFileURL(installer).href)};
            fs.renameSync = () => { throw Error("simulated interruption"); };
            deploy("upgrade",...process.argv.slice(1));
        `,release,pin,root],/simulated interruption/);
        assert.equal(active(),prior);
        inspect();
        step("interruptedBeforeActivation");
        const current = op("upgrade");
        boot(current);
        inspect();
        step("pendingUpgrade");
        op("upgrade",/Downgrade blocked/,old);
        assert.equal(op("verify"),current);
        step("downgradeRejected");
        const repaired = op("repair");
        assert.notEqual(repaired,current);
        boot(repaired);
        inspect();
        step("repair");
        const db = new Database(dbFile);
        db.pragma("user_version=9999");
        db.close();
        op("verify",/Newer schema blocked/);
        step("futureSchemaRejected");
        assert.match(op("rollback"),/STOPPED/);
        op("repair",/Stopped: preserve/);
        inspect();
        step("stopAndPreserve");
        op("uninstall");
        assert.ok(!fs.existsSync(current) && !fs.existsSync(repaired) && !fs.existsSync(first));
        assert.equal(JSON.parse(active()).active,null);
        assert.equal(fs.readFileSync(settings,"utf8"),"# synthetic only\n");
        inspect();
        step("uninstallPreservesData");
    } finally {
        fs.rmSync(lab,{recursive:true,force:true,maxRetries:5});
    }
}
