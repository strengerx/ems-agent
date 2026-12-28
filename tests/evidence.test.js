import test from "node:test";
import assert from "node:assert/strict";
import reporter, { suitePassed } from "../scripts/phase00/reporter.mjs";

test("reporter strips private diagnostics; failure, skip, todo and absent suites fail the gate", async () => {
    const file = "privacy.test.js";
    const data = { name:"canary", file:"/canary/" + file, line:12, details:{error:"canary"} };
    for (const extra of [{}, {skip:"canary"}, {todo:"canary"}, {failure:true}]) {
        const events = [{type:"test:stdout",data}, {type:extra.failure ? "test:fail" : "test:pass",data:{...data,...extra}}];
        const [output] = await Array.fromAsync(reporter(events));
        assert.ok(!output.includes("canary"));
        const suite = { ...JSON.parse(output), exit:0 };
        assert.equal(suitePassed(suite,[file]),Object.keys(extra).length === 0);
        assert.equal(suitePassed(suite,["missing.test.js"]),false);
        assert.equal(suitePassed({...suite,exit:1},[file]),false);
    }
});
