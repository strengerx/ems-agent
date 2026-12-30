# Phase 30 - Advanced reporting and business intelligence

## Use Executive

Open **Executive** from the dashboard. The initial report covers the last seven organization dates including today, with an equal-length preceding window. Under **Report builder**, choose one department or all permitted departments, 1–366 inclusive days, day/week/month grouping, comparison mode and at least one metric. Choose **Run report** to refresh the preview. The export buttons use the applied settings, not pending edits.

- **Historical comparison:** Previous equal period ends the day before the selection. Custom end date uses the same number of calendar days and must precede the selection. The department table shows both values. Switch between Current period and Comparison period to inspect trends and heatmaps. Weeks start Monday; partial buckets count only selected dates.
- **Attendance:** Closed shifts use the recorded shift day. Net hours exclude breaks and declared idle pauses. No completed shift means net time and utilization are unavailable, not zero.
- **Utilization:** Sum net time, divide by the sum of completed-shift targets, then multiply by 100. Targets use the current department override, organization target, or 480 minutes. This is not employee performance or a payroll calculation. Current department membership and targets apply to both periods.
- **App time:** Only employee-attributed, receipt-backed intervals are counted. Time is clipped to Asia/Kolkata calendar days. Concurrent devices can overlap. The heatmap totals time by weekday for the 12 most-used apps in each window. Deselect App time to omit app names entirely.
- **Limits:** A window exceeding 10,000 closed shifts or employee/app/day groups is rejected, not truncated. Narrow the period or department. The report supports up to 10,000 accounts and 500 departments.

## Saving and scheduling

Give the configuration a unique name and choose **Save report**. Saved reports are private to their owner (up to 50). Open a saved name to load or edit it, choose **Update report** to replace it, or choose **Save as new** and provide another name. Deleting a report removes its schedule and generated result. Editing resets the previous result.

Admins can choose daily, Monday or first-of-month generation at **08:00 Asia/Kolkata**. Schedules use the selected number of days ending yesterday, not the original fixed dates. Select previous equal period or no comparison; custom comparisons are on demand. The API checks due jobs at startup and once a minute, leases each job in MongoDB and processes up to ten per pass. Missed runs coalesce into one current report. A failed run shows Failed and retries at the next scheduled occurrence; the prior successful result remains dated and downloadable. A disabled or demoted owner is no longer eligible to generate reports.

The latest aggregate snapshot is stored in EMS. **Latest PDF, XLSX or CSV** downloads that snapshot, while the top buttons regenerate from current data. Nothing is emailed or sent to external services. Files contain department and period totals and, when selected, application names and weekday totals. Numeric time values are hours; no raw event timestamps, employee names, device identities or window titles are included. Small groups can still be identifying.

## Access and operation

- Admins: all departments, private views, scheduling and exports.
- Managers: preview and save private on-demand views within current permitted scope. A manager without a department or explicit organization-wide grant is denied. No executive export or schedule rights.
- Employees: no executive access. Continue using My insights for personal summaries.

Install the API lockfile dependencies (adds PDFKit) and restart the API and dashboard. No Windows agent changes are required. For additional language coverage set EMS_REPORT_FONT to a readable local TrueType font; the default is Windows Arial with Helvetica fallback.

Run API tests, dashboard lint/build and the [Edge integration scenario](../../scripts/phase30/executive.mjs) through the existing [stack runner](../../scripts/phase18/run.mjs). It exercises scope restrictions, saved view ownership, concurrent scheduler checks, historical comparison, mobile width and downloads. This is local verification, not a change to the [release hold](PHASE-15.md).
