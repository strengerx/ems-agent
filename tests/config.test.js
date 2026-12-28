import test from "node:test";
import assert from "node:assert/strict";
import { formatBytes } from "../src/utils/helpers.js";

test("formatBytes formats zero", () => {
    assert.equal(formatBytes(0), "0 B");
});

test("formatBytes formats kilobytes", () => {
    assert.equal(formatBytes(2048), "2.00 KB");
});

test("formatBytes formats gigabytes", () => {
    assert.equal(formatBytes(2 * 1024 ** 3), "2.00 GB");
});
