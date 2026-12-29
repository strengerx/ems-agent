import { build } from "esbuild";
import { fileURLToPath } from "url";
import path from "path";
import fs from "fs";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const pkg = require("../package.json");

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const outDir = path.join(rootDir, "dist");

// Keep native dependencies and logging transports external to the JS bundle.
const externalDeps = Object.keys(pkg.dependencies || {});

async function run() {
    if (process.version !== "v" + pkg.engines.node || process.arch !== "x64" || process.platform !== "win32") {
        throw new Error("Build requires Windows x64 Node " + pkg.engines.node);
    }
    // Never erase arbitrary files (including an operator's .env) in a prior build.
    fs.mkdirSync(outDir, { recursive: true });
    const managed = new Set(["index.js", "index.js.map", ".env.example", ".nvmrc", "package.json", "package-lock.json"]);
    if (fs.lstatSync(outDir).isSymbolicLink() ||
        fs.readdirSync(outDir, { withFileTypes: true }).some(file => !file.isFile() || !managed.has(file.name))) {
        throw new Error("Use a clean dist directory; unexpected files or links detected");
    }

    await build({
        entryPoints: [path.join(rootDir, "index.js")],
        bundle: true,
        platform: "node",
        target: "node24",
        define: { __EMS_BUNDLED__: "true" },
        format: "esm",
        outfile: path.join(outDir, "index.js"),
        external: externalDeps,
        minify: true,
        sourcemap: false,
    });

    fs.rmSync(path.join(outDir, "index.js.map"), { force: true });
    for (const file of ["package.json", "package-lock.json", ".nvmrc"]) {
        fs.copyFileSync(path.join(rootDir, file), path.join(outDir, file));
    }
    // Do not copy developer-specific endpoints or credentials into releases.
    const template = "NODE_ENV=production\nEMS_ALLOWED_ORIGINS=\nE_TOKEN=\nEMS_AGENT_API_KEY=\nACTIVITY_SEGMENT_MS=900000\nEMS_BULK_ENABLED=false\nEMS_QUEUE_MAX_BYTES=8388608\n" +
        "DEVICE_REGISTER_URL=\nDEVICE_HEARTBEAT_URL=\nDEVICE_ACTIVITY_SYNC_URL=\n";
    fs.writeFileSync(path.join(outDir, ".env.example"), template);

    console.log(`Build complete: ${outDir}`);
    console.log(
        "In a clean release directory use npm ci --omit=dev, then node index.js --check."
    );
}

run().catch((err) => {
    console.error(err);
    process.exit(1);
});
