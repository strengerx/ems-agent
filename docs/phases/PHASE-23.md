# Phase 23 - Attendance and work sessions

2026-12-29 | Windows x64, Node 24.24.0 | Local verification only.
[API](https://github.com/strengerx/ems-server/blob/main/README.md) ee01e52 and [dashboard](https://github.com/strengerx/ems-client/blob/main/README.md) ba400ad.
[Phase 15](PHASE-15.md) release hold remains.

## Set up a shift

Install both lockfiles on other hosts. Verify the API's WorkSession unique indexes
and PresenceHour TTL index. No Windows collector changes or data reset are required.

1. Sign in as an administrator and open Attendance > Shift & holiday settings.
   Save the organization default first. Until configured, check-ins are unscheduled
   in UTC, without late or early flags. The example form values are not active policy.
2. Choose the IANA time zone, local start and end, working days, arrival grace in
   minutes and holiday dates. An end before the start means overnight. The local
   start date owns the whole shift, including its month and holiday classification.
3. To override, search by name and select a person, then choose the personal option.
   An override is a complete schedule, not a partial patch. Use organization default
   removes it. Current settings preview non-recorded dates; saved shifts retain
   their original schedule and timezone even if settings change.

## Daily use and reporting

- Employee accounts land on Attendance only, without a fleet socket. All roles can
  clock only themselves. Admins and managers can review any person's month and
  the organization-wide late/early table. Only admins can change schedules.
- Check in once per shift date. There can only be one open shift per account.
  Each optional break or idle pause requires an explicit confirmation. Resume work
  ends the pause. Check out also closes a pending pause. No raw keyboard, mouse,
  window or automatic idle information is sent. Sign-out does not check out.
- Times come from the server. Stale or conflicting transitions return 409; review
  the refreshed state before retrying. Net time is elapsed time minus both kinds of
  pause. Monthly totals and exceptions exclude open shifts. Arrival beyond grace
  reports the entire delay, not just the excess. Early departure uses the scheduled
  end. Holidays and days off are unscored. Missing records never imply absence.
- Devices > Connection history shows 24 hours of heartbeat-derived connectivity
  to admins and managers only. Unknown means no earlier observation was available.
  Offline means a reported disconnect or expiry of the configured heartbeat window,
  not proof of power loss or inactivity. Writes are best effort; inspect API errors
  before drawing conclusions. Hour buckets expire 26 hours after bucket start plus
  MongoDB cleanup delay. No personal attendance is derived from these observations.
  [Activity reports](PHASE-22.md) remain separate.
- Dashboard headings use Bricolage Grotesque and interface text uses Onest.
  Both variable fonts are bundled locally with system fallback.

## Evidence and remaining work

The 32 API tests passed, including overnight holidays, DST elapsed time, grace,
pause arithmetic and connectivity gaps. Dashboard lint, TypeScript and build passed.
The [Edge workflow](../../scripts/phase23/attendance.mjs) via `npm run test:dashboard`
verified access boundaries, schedule snapshots, stale actions, employee login,
consent, checkout totals, team exceptions and local font loading at 390 and 1440 px.
The isolated two-process fleet rerun delivered 600 heartbeats from 100 test identities.

Before rollout, approve attendance retention, review manager visibility and establish
a correction process for missed punches. There is no automatic checkout, split-shift
reopening or payroll integration. Confirm clock synchronization, representative
shift patterns and production storage costs. Local tests do not replace staging.
