# Phase 28 - Productivity and application intelligence

## Use the dashboard

- **Administrator:** Open Productivity → Classification rules and working-hour targets. Choose Organization or a department. Add the exact application name from the breakdown (for example, code.exe), choose its classification, optionally enter a category, and save. Set the target in minutes or leave it blank to inherit. Save before switching scope.
- **Administrator or manager:** Select a department or individual under Report subject. Use Find to narrow the employee list. Choose inclusive dates (up to 366 days), group by day or week, and filter the application breakdown by category. Managers have read-only access.
- **Employee:** Open My insights. The report and summary downloads are restricted to your own account. No directory, rule editor or team view is provided.
- **Export:** Administrators and employees within their own scope can download CSV or Excel. Files contain date range, grouping, period start, shift counts, active/idle/break/target seconds and four classification totals. They exclude names, identifiers, application and category names, titles, and individual event times. Small groups can still be identifiable; handle downloads as sensitive.

## How to interpret the numbers

- **Application time** uses only receipt-backed, employee-attributed intervals, clipped to the selected range. It is summed across devices, so simultaneous app intervals may overlap. It is not a productivity score, a payroll figure or a measure of work quality. App shares use total observed app time, even when filtering categories.
- **Active** means net completed attendance: checkout minus check-in, declared idle pauses and breaks. **Idle** is an employee-started idle pause, not an estimate from keyboard inactivity, gaps between apps, connectivity or missing data. Open shifts are counted but excluded from time totals. Dashes and Unavailable mean no qualifying data, not zero.
- **Target** defaults to 480 minutes per completed shift. A department can override the organization value (1–1440 minutes). For example, two completed shifts at 420 minutes each give a 14-hour target. No target is charged for absent or still-open shifts. Compare active time with target, not application time.
- App dates use Asia/Kolkata; attendance uses the shift's recorded calendar day, including overnight shifts. Weeks begin Monday and only selected dates contribute.
- **Rule precedence:** exact, case-insensitive department entry → organization entry → Unclassified. An explicit Unclassified entry can override an organization label. Each entry replaces the whole inherited rule; an empty category uses the built-in browser, development, communication, document, design or Other category. Labels are productive, neutral, unproductive and unclassified. No app is presumed productive or unproductive. Up to 250 unique entries per scope.
- Reports use **current** membership, rules and targets, including for previous dates. Changes can alter a historical summary. They do not change collection, consent, authorization, attendance or stored intervals. No new agent telemetry is required.

## API and verification

Start the updated API before the dashboard. MongoDB stores settings per scope with revision checks. A conflicting save returns 409; reload and reconcile changes. Existing security history records settings writes and export requests. The API sends private, no-store responses.

- GET /api/productivity with from, to, period (day or week), and exactly one employeeId or departmentId. Employees must supply their authenticated ID.
- GET /api/productivity/config?scope=organization (or department ID) and PATCH /api/productivity/config with scope, revision, minutes and rules. Administrator only.
- POST /api/productivity/export/csv or /xlsx with the same report filters. Exports are rate limited. Narrow oversized reports rather than relying on partial totals.

Run API tests, dashboard lint/build and the [isolated Edge integration](../../scripts/phase18/run.mjs) with the pinned Windows runtime. The [Phase 28 scenario](../../scripts/phase28/productivity.mjs) uses a signed application upload, real attendance pauses, department overrides, employee access checks, mobile layout and summary downloads. [Release hold](PHASE-15.md) unchanged.
