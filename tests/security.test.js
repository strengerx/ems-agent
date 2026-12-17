import assert from "node:assert/strict";
import { test } from "node:test";
import { randomBytes } from "node:crypto";
import { loadAgentConfig } from "../src/config/env.js";
import { requestConsent } from "../src/security/consent.js";
import { createAgentApi } from "../src/services/api.js";
import { buildActivityPayload } from "../src/services/activity.sync.js";

const token = randomBytes(32).toString("base64url");
const env = { EMS_DEVICE_ID: "device-one", EMS_DEVICE_TOKEN: token };
const config = loadAgentConfig(env);

test("credentials are mandatory; HTTP outside loopback and credential-bearing URLs are refused", () => {
    assert.throws(() => loadAgentConfig({}));
    assert.throws(() => loadAgentConfig({ ...env, EMS_DEVICE_TOKEN: "bad" }));
    assert.throws(() => loadAgentConfig({ ...env, EMS_SERVER_URL: "http://example.com" }));
    assert.throws(() => loadAgentConfig({ ...env, EMS_SERVER_URL: "https://user:pass@example.com" }));
    assert.equal(config.baseUrl, "http://127.0.0.1:3000");
});
test("consent cannot be implicitly supplied to non-interactive background launches", async () => {
    assert.equal(await requestConsent(config.baseUrl,{input:{isTTY:false},output:{isTTY:false}}),false);
});
test("agent request uses scoped bearer credentials and refuses redirects", async () => {
    let sent;
    const api = createAgentApi(config, async (url, options) => {
        sent = {url,options};
        return {ok:true,json:async()=>({data:{deviceId:config.deviceId}})};
    });
    await api("/api/devices/self");
    assert.equal(sent.url, config.baseUrl + "/api/devices/self");
    assert.equal(sent.options.headers.Authorization, "Bearer " + token);
    assert.equal(sent.options.redirect, "error");
    await assert.rejects(api("/api/employees"));
});
test("server errors are sanitized and credentials are not copied into exceptions", async () => {
    const api = createAgentApi(config, async()=>({ok:false,status:401}));
    await assert.rejects(api("/api/devices/self"),error=>error.status===401&&!error.message.includes(token));
});
test("activity payload is device-scoped and excludes window titles and other private details", () => {
    const record = { device_id:config.deviceId,app_name:"Editor",window_title:"Private filename",
        started_at:"2026-01-01T10:00:00.000Z",ended_at:"2026-01-01T10:00:20.000Z",duration:20 };
    const result = buildActivityPayload(config,[record])[0];
    assert.deepEqual(Object.keys(result).sort(),["appName","deviceId","duration","endedAt","startedAt"].sort());
    assert.throws(()=>buildActivityPayload(config,[{...record,device_id:"another-device"}]));
});
