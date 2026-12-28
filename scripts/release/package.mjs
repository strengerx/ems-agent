import fs from "node:fs";
import path from "node:path";
import { createPublicKey, generateKeyPairSync, sign } from "node:crypto";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { drill } from "./drill.mjs";
import { hash, inventory, verifyEnvelope } from "./install.mjs";

const read = file => fs.readFileSync(file);
const write = (file,value) => fs.writeFileSync(file,JSON.stringify(value,null,2)+"\n",{flag:"wx"});
export const fingerprint = key => hash(key.export({type:"spki",format:"der"}));

export function describe(dir,revision,schema) {
    const payload = path.join(dir,"payload");
    const pkg = JSON.parse(read(path.join(payload,"package.json")));
    const lock = JSON.parse(read(path.join(payload,"node_modules",".package-lock.json")));
    const dependencies = Object.entries(lock.packages).map(([location,p]) => ({
        location, version:p.version, license:p.license, integrity:p.integrity,
    }));
    if (!dependencies.length || dependencies.some(d => !d.version || !d.integrity)) throw Error("Incomplete inventory");
    const allowed = [".env.example",".nvmrc","index.js","node_modules","package-lock.json","package.json"];
    if (fs.readdirSync(payload).some(name => !allowed.includes(name))) throw Error("Unexpected release file");
    write(path.join(dir,"inventory.json"),dependencies);
    fs.copyFileSync(path.join(import.meta.dirname,"install.mjs"),path.join(dir,"install.mjs"),fs.constants.COPYFILE_EXCL);
    const manifest = { product:pkg.name,version:pkg.version,revision,schema,platform:"win32-x64",
        node:pkg.engines.node,tree:inventory(payload),bundle:hash(read(path.join(payload,"index.js"))),
        lock:hash(read(path.join(payload,"package-lock.json"))),installer:hash(read(path.join(dir,"install.mjs"))),
        inventory:hash(read(path.join(dir,"inventory.json"))),packages:dependencies.length };
    fs.writeFileSync(path.join(dir,"manifest.json"),JSON.stringify(manifest),{flag:"wx"});
    return manifest;
}

export function seal(dir,key,signature,pin) {
    const envelope = { manifest:JSON.parse(read(path.join(dir,"manifest.json"))),
        publicKey:key.export({type:"spki",format:"pem"}), signature:signature.toString("base64") };
    const m = verifyEnvelope(envelope,pin);
    if (inventory(path.join(dir,"payload")) !== m.tree || hash(read(path.join(dir,"install.mjs"))) !== m.installer ||
        hash(read(path.join(dir,"inventory.json"))) !== m.inventory) throw Error("Signing inputs changed");
    write(path.join(dir,"release.json"),envelope);
    const archive = path.join(dir,"ems-agent-"+m.version+"-win32-x64.zip");
    execFileSync(path.join(process.env.SystemRoot,"System32","tar.exe"),
        ["-acf",archive,"install.mjs","inventory.json","release.json","payload"],{cwd:dir,windowsHide:true});
    const evidence = {version:m.version,revision:m.revision,archiveSha256:hash(read(archive)),
        publisherSha256:pin,installerSha256:m.installer,packages:m.packages};
    write(path.join(dir,"digests.json"),evidence);
    return evidence;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
    const [mode,folder,publicFile,signatureFile,pin] = process.argv.slice(2);
    const dir = path.resolve(folder);
    if (mode === "seal") {
        console.log(seal(dir,createPublicKey(read(publicFile)),read(signatureFile),pin));
    } else if (mode === "lab" || mode === "describe") {
        const {SCHEMA_VERSION} = await import(pathToFileURL(path.join(dir,"source/src/database/migrations.js")).href);
        describe(dir,read(path.join(dir,"revision")).toString().trim(),SCHEMA_VERSION);
        if (mode === "lab") {
            const {publicKey,privateKey} = generateKeyPairSync("ed25519");
            const signature = sign(null,read(path.join(dir,"manifest.json")),privateKey);
            const evidence = seal(dir,publicKey,signature,fingerprint(publicKey));
            console.log("LAB ONLY - ephemeral publisher",evidence);
            await drill(dir,privateKey,publicKey,evidence);
        }
    } else throw Error("Expected lab, describe or seal");
}
