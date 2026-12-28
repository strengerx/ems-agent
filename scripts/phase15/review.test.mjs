import test from "node:test";
import assert from "node:assert/strict";
import { assess, review } from "./review.mjs";

const manifest = { version:"2.0.0", revision:"candidate", installer:"bootstrap", packages:96,
    bundle:"bundle",lock:"lock",node:"24.24.0" };
const startup = {legacyConflict:true,freshShutdown:true,upgradeShutdown:true};
function fixture() {
    return {
        windows:{probes:{omittedRowsMarkedSynced:{pass:true,actual:0,expected:0}}},
        portable:{},stage:{},fleet:{},perf:{},
        drill:{labOnly:true,archiveSha256:"zip",revision:"candidate",version:"2.0.0",
            installerSha256:"bootstrap",packages:96,checks:{
                archive:true,cleanInstallAndShutdown:true,publisherSignatureAndTamperRejection:true,
                interruptedBeforeActivation:true,pendingUpgrade:true,downgradeRejected:true,repair:true,
                futureSchemaRejected:true,stopAndPreserve:true,uninstallPreservesData:true,
            }},
        smoke:{archiveSha256:"zip",version:"2.0.0",bundleSha256:"bundle",checks:{...startup}},
    };
}

test("an incomplete review cannot promote a ring even with a valid local smoke and lifecycle", () => {
    const result = assess(manifest,"zip",fixture());
    assert.equal(result.checks.lifecycle,true);
    assert.equal(result.checks.smoke,true);
    assert.equal(result.checks.probes,false);
    assert.equal(result.localVerified,false);
    assert.equal(result.decision,"HOLD");
    assert.equal(result.authorizedDevices,0);
});

test("reject a prior archive, a different source revision and missing or failing checks", () => {
    const data = fixture();
    const run = () => assess(manifest,"zip",data).checks;
    data.smoke.archiveSha256 = "other";
    data.drill.revision = "old";
    assert.equal(run().smoke,false);
    assert.equal(run().lifecycle,false);
    data.drill.revision = manifest.revision;
    data.drill.checks.stopAndPreserve = false;
    assert.equal(run().lifecycle,false);
    data.smoke.archiveSha256 = "zip";
    delete data.smoke.checks.upgradeShutdown;
    assert.equal(run().smoke,false);
});

test("reject evidence that does not match the frozen digest before parsing", () => {
    assert.throws(() => review({decision:"HOLD",authorizedDevices:0,files:{archive:{path:import.meta.filename,sha256:"wrong"}}}),/Evidence mismatch/);
});
