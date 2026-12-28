import path from "node:path";

// Only source locations and fixed outcomes leave the test process. Test names,
// assertion diffs, diagnostics and skip reasons can contain endpoint data.
export function resultFor({ type, data }) {
    if (!["test:pass", "test:fail"].includes(type)) return null;
    const file = path.basename(data.file ?? "");
    return {
        file: /^[a-z0-9-]+\.test\.js$/.test(file) ? file : "runner",
        line: Number.isSafeInteger(data.line) ? data.line : 0,
        outcome: data.skip ? "skipped" : data.todo ? "todo" : type === "test:pass" ? "passed" : "failed",
    };
}

export default async function* reporter(events) {
    const cases = [];
    for await (const event of events) {
        const result = resultFor(event);
        if (result) cases.push(result);
    }
    const totals = { passed:0, failed:0, skipped:0, todo:0 };
    for (const item of cases) totals[item.outcome]++;
    yield JSON.stringify({ ...totals, cases }) + "\n";
}

export function suitePassed(suite, required) {
    return suite.exit === 0 && suite.passed > 0 && suite.failed === 0 &&
        suite.skipped === 0 && suite.todo === 0 &&
        required.every(file => suite.cases.some(item => item.file === file && item.outcome === "passed"));
}
