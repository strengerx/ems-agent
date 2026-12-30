# Phase 26 — Employee profiles and advanced analytics

Local integration scope. [Production release remains on hold](PHASE-15.md). No changes to enrollment, monitoring permissions or employee participation.

## Where to start

- Admins and managers: open **Analytics**. Search for a name, then select an employee or department. Selecting one clears the other. The URL preserves the applied scope, grouping and date range. From the operations dashboard, focus an employee or department and follow the profile link. Administrators can also select a name in Employees.
- Choose inclusive dates (up to 366 days) and daily, weekly or monthly grouping. Apply dates. Weeks begin on Monday; partial calendar periods are labeled by their true start date.
- Choose an application category to inspect exact executable totals. Categories use a fixed list of recognized basenames. Unknown executables are Other. Percentages refer to all observed app time, not just the selected category.
- Admins may download employee CSV and XLSX summaries. File dates use yyyy-MM-dd. Period observations and application range totals use separate numeric seconds columns to avoid double counting. No department or manager export is enabled.

## Definitions

Attendance sums completed sessions by their recorded shift date, less recorded idle and break pauses. An overnight shift belongs to its scheduled start day. Open shifts are counted separately. Application time uses receipt owners and intervals clipped at Asia/Kolkata boundaries, not the current assignment. Device time may overlap. These totals are independent, not estimates of productivity or missing work. A dash means unavailable, not zero.

Department views reflect current membership for both reports. Device health reflects the currently assigned machines, not an assertion that a specific employee used them on a historical date. Each daily health row contains a device key, calendar date, sample counts, CPU/memory sums and queue warning counts. It does not include the employee, app, window title or raw payload. Health summaries begin with the first heartbeat after this update; no fabricated backfill. Daily rows expire at the start of day 90, independently of asynchronous TTL deletion. CPU and memory are sample-weighted; warning percentage uses storage-bearing reports only. The separate 24-hour connection history is unchanged.

## Verification

Run API tests, client lint/build, then the [isolated Edge scenario](../../scripts/phase18/run.mjs) on the pinned Windows runtime. The [profile checks](../../scripts/phase23-1/monitoring.mjs) use disposable accounts and signed activity receipts. Verify role denial, all three groupings, attendance, department scope, health readings, both exports and a narrow viewport. Large queries are bounded to avoid silently presenting partial results.
