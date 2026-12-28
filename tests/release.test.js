import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { checkTransition, hash, verifyEnvelope } from "../scripts/release/install.mjs";

test("release verification pins the publisher and rejects changed version or schema", () => {
    const {publicKey,privateKey} = generateKeyPairSync("ed25519");
    const manifest = {product:"ems-agent",version:"2.0.0",platform:"win32-x64",schema:3,tree:"a".repeat(64)};
    const envelope = {manifest,publicKey:publicKey.export({type:"spki",format:"pem"}),
        signature:sign(null,Buffer.from(JSON.stringify(manifest)),privateKey).toString("base64")};
    const pin = hash(publicKey.export({type:"spki",format:"der"}));
    assert.deepEqual(verifyEnvelope(envelope,pin),manifest);
    assert.throws(() => verifyEnvelope(envelope,"0".repeat(64)),/Publisher/);
    for (const change of [{version:"3.0.0"},{schema:4},{tree:"b".repeat(64)}])
        assert.throws(() => verifyEnvelope({...envelope,manifest:{...manifest,...change}},pin),/signature/);
});

test("release floor rejects downgrade, schema regression and same-version substitution", () => {
    const prior = {version:"2.9.0",schema:3,tree:"a"};
    assert.doesNotThrow(() => checkTransition("install",null,prior));
    assert.doesNotThrow(() => checkTransition("repair",prior,prior));
    assert.doesNotThrow(() => checkTransition("upgrade",prior,{...prior,version:"2.10.0"}));
    assert.throws(() => checkTransition("upgrade",prior,{...prior,version:"2.8.9"}),/Downgrade/);
    assert.throws(() => checkTransition("upgrade",prior,{...prior,version:"3.0.0",schema:2}),/Downgrade/);
    assert.throws(() => checkTransition("repair",prior,{...prior,tree:"b"}),/Exact/);
    assert.throws(() => checkTransition("upgrade",prior,prior),/advance/);
});
