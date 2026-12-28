import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { hash, verifyEnvelope } from "../release/install.mjs";

const probes = ["backupApplicationTables","unobservedSeconds","duplicateRowsInserted","idleMatchesNative",
    "inventoryContainsCanary","confirmedSeconds","repeatRecoveryChanges","signedHeartbeatAuthorized",
    "verifiedHeartbeatAndBulk","partialReceiptNotCountedAsAccepted","omittedRowsMarkedSynced","selfStopSettled"];
const lifecycle = ["archive","cleanInstallAndShutdown","publisherSignatureAndTamperRejection",
    "interruptedBeforeActivation","pendingUpgrade","downgradeRejected","repair","futureSchemaRejected",
    "stopAndPreserve","uninstallPreservesData"];
const startup = ["legacyConflict","freshShutdown","upgradeShutdown"];
const performanceChecks = ["cadence","sampledCpu","sampledRss","accounted","pressure","recovered",
    "sqlite","localLatency","storage","receipts","injectedFaults"];
const passed = (obj,names) => names.every(k => obj?.[k] === true);
const stagingChecks = ["two authenticated tenants cannot exchange batches",
    "signed heartbeat, identity binding and conflicting UUID",
    "97 accepted + 1 identical duplicate + 1 rejected + 1 omitted",
    "database restart, new grant and duplicate reconciliation","retry after wrong","retry after 429",
    "retry after 500","retry after timeout","413 split into fresh signed requests",
    "SQLite and MongoDB UUID equality","403 and revoked credential 401 preserve pending rows"];
const suite = tests => tests?.pass === true && tests.exit === 0 && tests.failed === 0 &&
    tests.skipped === 0 && tests.todo === 0 && tests.passed > 0 && tests.cases?.length === tests.passed &&
    tests.cases.every(c => c.outcome === "passed");

// This check validates a frozen lab record. It cannot approve a pilot, start an
// agent, change a ring or infer independent evidence from a successful lab run.
export function assess(m, archive, {windows, portable, stage, fleet, perf, drill, smoke}) {
    const checks = {
        windows:windows.status === "completed" && windows.stage === "finished" &&
            windows.arch === "x64" && windows.node === "v"+m.node && windows.bundleSha256 === m.bundle &&
            windows.lockSha256 === m.lock && windows.productionAudit?.total === 0 &&
            windows.cleanInstall === true && windows.build === true && windows.relocatedStartup === "exit 0" &&
            suite(windows.tests) && windows.tests.passed >= 90 && passed(windows.startup,startup),
        probes:probes.every(k => windows.probes?.[k]?.pass === true &&
            Object.hasOwn(windows.probes[k],"actual") && windows.probes[k].actual === windows.probes[k].expected) &&
            windows.probes?.omittedRowsMarkedSynced?.actual === 0,
        portable:portable.status === "completed" && portable.lockSha256 === m.lock &&
            portable.node === "v"+m.node && suite(portable.tests) && portable.tests.passed >= 29,
        receipts:stage.localOnly === true && stage.firstBatch?.delivered === 98 &&
            stage.firstBatch?.held === 1 && stage.firstBatch?.pending === 1 && stage.matched === 105 &&
            Array.isArray(stage.checks) && stagingChecks.every(k => stage.checks.includes(k)),
        fleet:fleet.labOnly === true && fleet.reconciled === 100 && fleet.retained === 99 &&
            fleet.final?.some(row => row.state === "revoked") === true,
        accelerated:perf.status === "passed-local" && perf.realtime === false &&
            perf.inputs?.["package-lock.json"] === m.lock && passed(perf.checks,performanceChecks),
        lifecycle:drill.labOnly === true && drill.revision === m.revision && drill.version === m.version &&
            drill.archiveSha256 === archive && drill.installerSha256 === m.installer &&
            drill.packages === m.packages && passed(drill.checks,lifecycle),
        smoke:smoke.archiveSha256 === archive && smoke.version === m.version &&
            smoke.bundleSha256 === m.bundle && passed(smoke.checks,startup),
    };
    return { checks, localVerified:Object.values(checks).every(Boolean), decision:"HOLD",
        authorizedDevices:0, blockers:["shared-staging","independent-review","enterprise-signing",
            "witnessed-72h-soak","operational-ownership","recovery-qualification","privacy-approval"] };
}

export function review(record, root = path.resolve(import.meta.dirname,"../..")) {
    function read(name) {
        const entry = record.files[name];
        const bytes = fs.readFileSync(path.resolve(root,entry.path));
        if (hash(bytes) !== entry.sha256) throw Error("Evidence mismatch: "+name);
        return bytes;
    }
    if (record.decision !== "HOLD" || record.authorizedDevices !== 0) throw Error("Not a lab-only record");
    read("archive");
    const manifest = verifyEnvelope(JSON.parse(read("envelope")),record.publisherSha256);
    if (record.revision !== manifest.revision || record.bundleSha256 !== manifest.bundle)
        throw Error("Wrong candidate");
    const reports = {};
    for (const key of ["windows","portable","stage","fleet","perf","drill","smoke"])
        reports[key] = JSON.parse(read(key));
    const source = JSON.parse(read("sources"));
    if (reports.windows.sourceSha256 !== hash(JSON.stringify(Object.entries(source)
        .filter(([file]) => !file.startsWith("scripts/phase00/")))) ||
        Object.entries(reports.perf.inputs).some(([file,digest]) => source[file] !== digest))
        throw Error("Source evidence mismatch");
    if (reports.drill.publisherSha256 !== record.publisherSha256) throw Error("Wrong drill publisher");
    return assess(manifest,record.files.archive.sha256,reports);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
    try {
        const result = review(JSON.parse(fs.readFileSync(process.argv[2],"utf8")));
        console.log(JSON.stringify(result,null,2));
        // A green evidence check is not a release decision.
        if (!result.localVerified) process.exitCode = 1;
    } catch (error) {
        console.error("HOLD: cannot verify local evidence:",error.message);
        process.exitCode = 2;
    }
}
