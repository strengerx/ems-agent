# Phase 22 - Reporting and analytics

2026-12-29 | Windows x64, Node 24.24.0 | Verified locally.
[API](https://github.com/strengerx/ems-server/blob/main/README.md) 6d9a799 and [dashboard](https://github.com/strengerx/ems-client/blob/main/README.md) 0924b71.
The [Phase 15](PHASE-15.md) production hold remains.

## Using Reports

Install the updated API dependencies on other hosts. No new agent installation,
collection permission or data migration is needed. Open Reports as an admin or
manager. The default is the last seven UTC calendar dates, including today.
Choose an inclusive range of up to 366 days and apply it. The employee selector
then lists people with recorded intervals in that range. Apply an employee or
grouping change before exporting. Refresh reruns both queries.

- Daily, weekly (Monday start) and monthly bars use UTC calendar boundaries.
  Only periods with data appear. A partial week or month is labeled by its
  calendar start, even if that date precedes the filter.
- Applications, Employees and Periods rank or list observed durations and
  their shares of the selection. Matching IDs distinguish duplicate names.
- Admins can download CSV or Excel. Managers can read reports but cannot
  use export endpoints. Employees cannot access these reports. Access is
  organization-wide for managers, not restricted to direct reports.
- Downloads recompute all matching employee/application/period rows, not just
  the visible page. Newly delivered records may change totals. The API records
  export attempts in security history without the report contents. Treat the
  downloaded files as sensitive employee data and restrict their distribution.

## What is counted

Only employee-attributed app intervals with receipt metadata contribute.
The employee ID comes from the event, not the current device assignment.
Names use the current directory or a former-employee label. Intervals are
clipped to the requested dates and split at calendar boundaries. For example,
23:59:59.500 Sunday through 00:00:02 Monday contributes 0.5 and 2 seconds
respectively. Each device contributes separately, so overlapping devices
can produce more than one hour of observed time per clock hour.

[Phase 09](PHASE-09.md) excludes raw idle data. Current heartbeat status is
not historical uptime. Idle and offline durations are unavailable, never
inferred from gaps. Excluded apps, pauses, missing grants, retention expiry
and unsent data can all reduce coverage. This is neither attendance nor an
assessment of productivity.

## Limits and evidence

- More than 10,000 grouped rows returns 422 instead of a partial report.
  Narrow the range, choose a person or use monthly grouping. Admin export
  requests are limited to ten per minute per process.
- API: 28 tests passed, including invalid dates, leap years, CSV escaping,
  spreadsheet formula handling and numeric XLSX seconds. Dashboard lint,
  TypeScript and production build passed.
- Run `npm run test:dashboard` from the agent checkout with the pinned runtime.
  The [Edge checks](../../scripts/phase22/reports.mjs) use temporary MongoDB
  and SQLite data. They verified fractional seconds, week/month boundaries,
  date clipping, filtering, empty results, unsigned row exclusion, admin
  downloads, audit recording, manager read-only access and employee denial.
- Still required for release: review authorized manager scope and export
  retention, benchmark large date ranges against representative staging
  volumes, and record candidate digests and independent approval.
