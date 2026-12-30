# Phase 29 - Organization and workforce management

## Start here

Deploy the API and dashboard together. No new agent build is required. **Managers without a department no longer see the entire fleet by default.** Review existing manager accounts under Employees → Manage profile. Assign a department or explicitly enable access across all departments for an organization-wide manager. Historical records are not rewritten.

1. **Organization:** Create departments under Employees. Open Workforce → Organization, teams and shifts to create teams inside each department, define named shift templates and set the organization name, default shift and shared holiday dates.
2. **Onboarding:** Use Add employee, choose a role, then follow Complete onboarding. Set the job title, department, team, assigned shift and reporting manager. Only active managers within the same department are eligible. Assign a device separately in Devices. Assignment does not grant activity consent.
3. **Profiles:** Employees → Manage profile edits the account name, email and assignments. Moving departments clears incompatible team and reporting relationships. A manager's direct reports are listed on Workforce. Direct reporting does not extend access to another department.
4. **Leave:** Employees open My workplace. Select annual, personal or unpaid leave and the inclusive first and last day (1–90 days). A pending request can be cancelled by its owner. Administrators or in-scope managers can approve or reject another person's pending request. No self-approval. Overlapping pending/approved dates are rejected. This records dates, not leave balances, payroll or medical information.
5. **Offboarding:** Confirm Offboard employee on the profile. The account is disabled, existing sessions are invalidated, open attendance is closed, pending requests are cancelled, direct reports are detached and devices are unassigned with grants and participation cleared. Historical records remain. Reactivation does not restore credentials for previous sessions, device assignments, broad manager grants or consent. Cleanup spans collections; if interrupted, retry deactivation and verify devices and attendance before reactivating.
6. **Device history:** Administrators open Devices → Assignment history. Each change records the previous and new owner, administrator and UTC time in the device update. The latest 500 changes per device are retained starting with this release, not backfilled. Deleting a device removes its embedded history.

## Schedules and reporting

Templates include an IANA zone, working days, start/end times and arrival grace. An earlier end denotes overnight work. Resolution order is assigned template, personal attendance schedule, named organization default, then existing attendance default. Saving an individual schedule in Attendance replaces a named assignment. Shared holiday dates apply on top of all templates. Approved leave takes precedence over holidays. Attendance shows the calendar and preserves the shift snapshot at check-in. Leave/holiday check-ins are recorded without late/early exceptions; approvals do not retroactively rewrite recorded shifts.

## Authorization and verification

Manager scope is computed server-side for each request using current department membership. It applies to device lists and counts, monitoring, attendance, activities, incidents, analytics, reports and leave decisions. Department managers do not see unassigned devices or ownerless incidents. Admins retain live fleet broadcasts; managers use scoped HTTP polling instead of the global heartbeat room. Previously rendered data may remain until refresh. Organization-wide managers still cannot edit departments, profiles or organization configuration. Employees retain self-service access.

The [workforce integration scenario](../../scripts/phase29/workforce.mjs) exercises a separate restricted manager, cross-department denials, changing scope within an existing session, team and reporting assignments, overnight shifts, leave overlap and decisions, mobile self-service, offboarding and device history. Run the API tests and dashboard lint/build, then run `node scripts/phase18/run.mjs` from the agent repository with the pinned Windows runtime, MongoDB and Edge. [Release hold](PHASE-15.md) remains in effect.
