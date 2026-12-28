import { build } from "esbuild";
import { fileURLToPath } from "url";
import path from "path";
import fs from "fs";
import { parse } from "dotenv";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const pkg = require("../package.json");

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const outDir = path.join(rootDir, "dist");

// Native modules (better-sqlite3, active-win, systeminformation use native
// bindings/OS calls) can't be bundled — they ship alongside dist/ via their
// own node_modules entries, same as in a normal `npm install --production`.
const externalDeps = Object.keys(pkg.dependencies || {});

async function run() {
    fs.rmSync(outDir, { recursive: true, force: true });

    await build({
        entryPoints: [path.join(rootDir, "index.js")],
        bundle: true,
        platform: "node",
        target: "node18",
        format: "esm",
        outfile: path.join(outDir, "index.js"),
        external: externalDeps,
        minify: true,
        sourcemap: true,
    });

    fs.copyFileSync(
        path.join(rootDir, "package.json"),
        path.join(outDir, "package.json")
    );
    // Serialize parsed values so quoted/multiline bootstrap values cannot leak.
    const example = parse(fs.readFileSync(path.join(rootDir, ".env.example")));
    example.E_TOKEN = "";
    fs.writeFileSync(path.join(outDir, ".env.example"),
        Object.entries(example).map(([key, value]) => key + "=" + value).join("\n") + "\n");

    console.log(`Build complete: ${outDir}`);
    console.log(
        "Run `npm install --omit=dev` inside dist/ before deploying to install native dependencies."
    );
}

run().catch((err) => {
    console.error(err);
    process.exit(1);
});
