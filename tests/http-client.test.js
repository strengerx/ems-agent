import test from "node:test";
import assert from "node:assert/strict";
import axios from "axios";

test("postWithRetry merges auth headers with the default JSON content type", async () => {
    const originalPost = axios.post;
    let seenOptions;

    axios.post = async (_url, _payload, options) => {
        seenOptions = options;
        return { data: { ok: true } };
    };

    try {
        const { postWithRetry } = await import("../src/utils/http-client.js");

        const { default: config } = await import("../src/config/index.js");
        config.allowedOrigins.push("https://example.test");
        await postWithRetry("https://example.test/heartbeat", { ok: true }, {
            headers: {
                Authorization: "EMS-HMAC",
                "X-Device-Id": "device-123",
            },
        });

        assert.equal(seenOptions.headers["Content-Type"], "application/json");
        assert.equal(seenOptions.headers.Authorization, "EMS-HMAC");
        assert.equal(seenOptions.headers["X-Device-Id"], "device-123");
        assert.equal(seenOptions.maxRedirects, 0);
        assert.equal(seenOptions.httpsAgent.options.rejectUnauthorized, true);
    } finally {
        axios.post = originalPost;
    }
});
