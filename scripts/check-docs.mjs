import fs from "node:fs";
import path from "node:path";

const docs = fs.readdirSync("docs",{recursive:true}).filter(name => name.endsWith(".md"));
const files = ["README.md",...docs.map(name => path.join("docs",name))];
const errors = [];
let count = 0, localOnly = 0;
for (const file of files) {
    const contents = fs.readFileSync(file,"utf8");
    for (const [,ref] of contents.matchAll(/\]\(([^)]+)\)/g)) {
        const [target,anchor] = ref.replace(/^<|>$/g,"").split("#");
        if (/^https?:/.test(target)) continue;
        const resolved = target ? path.resolve(path.dirname(file),target) : path.resolve(file);
        const relative = path.relative(".",resolved).replaceAll("\\","/");
        // Ignored lab artifacts, adjacent repos and reviewer-local documents
        // are not present on a clean checkout.
        if (/^(output|dist|\.\.)(\/|$)/.test(relative) || path.isAbsolute(relative)) {
            localOnly++;
            continue;
        }
        count++;
        if (!fs.existsSync(resolved)) errors.push(file+": missing "+ref);
        else if (anchor && target.endsWith(".md")) {
            const anchors = fs.readFileSync(resolved,"utf8").split(/\r?\n/).filter(s => s.startsWith("#"))
                .map(s => s.replace(/^#+\s*/,"").toLowerCase().replace(/[^a-z0-9 -]/g,"").replaceAll(" ","-"));
            if (!anchors.includes(anchor)) errors.push(file+": missing anchor "+ref);
        }
    }
}
const index = fs.readFileSync("docs/README.md","utf8");
for (const file of docs) {
    if (file !== "README.md" && !index.includes("("+file.replaceAll("\\","/")+")")) errors.push("Not indexed: "+file);
}
console.log(files.length+" documents, "+count+" repository links, "+localOnly+" local-only references");
if (errors.length) { console.error(errors.join("\n")); process.exitCode=1; }
