# Phase 27 - Notifications, alerts and incident management

## Operator workflow

Open **Notifications** from the sidebar or the header bell. The number counts **open**, not acknowledged, incidents across the organization. A question mark indicates a failed refresh. Filter by severity and status together, or use **All history** to see recoveries as well as active incidents. The newest 20 entries appear first. Times are displayed in Asia/Kolkata.

1. Check the last successful scan. The center warns if the last scan is more than 90 seconds old at refresh. If scans stop, check API logs for alert scan failures and MongoDB availability.
2. Compare the source and original reading with the current device in the fleet view. For synchronization failures check held records, upload receipts and queue capacity before retrying. Do not delete queued data.
3. **Acknowledge** takes an incident out of the open count without hiding it from history. **Resolve** closes the operator workflow. Both actions record the actor ID and UTC timestamp. Concurrent or repeated invalid transitions return 409.
4. Manual resolution does not assert recovery. Until a healthy sample arrives, the center shows recovery as unconfirmed and suppresses duplicate alerts. A cleared signal can trigger a new incident if it recurs. An unhandled incident resolves automatically on clearance. Reconnection also creates an informational history entry.
5. Only administrators can change organization-wide **Thresholds**. Managers can review, acknowledge and resolve. Employee accounts cannot access alert data or controls. Alert actions are included in security history.

## Signals

| Condition | Default | Severity |
| --- | --- | --- |
| Offline | Fleet heartbeat deadline or reported offline; disabled and never-seen devices excluded | Critical |
| Reconnected | Fresh online heartbeat after a detected outage | Info |
| Synchronization | Unverified receipt, held records, paused/unavailable queue, or oldest pending age at least 5 minutes | Critical |
| CPU / memory | At least 90% for each measured resource | Warning |
| Storage | Less than 1024 MiB free on the monitored volume, or a disk-related pause | Warning |
| Activity policy | Within 7 days of expiry / expired | Warning / critical |

Set CPU and memory independently (1–100%), free space (1–1048576 MiB), pending age (1–1440 minutes) and policy lead time (1–365 days). Changes apply on the next scan. Offline timing uses the existing server fleet setting rather than an independent dashboard timeout. Policy expiry is evaluated in absolute time; a reminder does not extend consent or policy validity.

## Operation and verification

- Start the updated API before the dashboard. No new agent build or external delivery service is required. The API scans at startup and every 30 seconds; the foreground dashboard polls every 30 seconds. Allow roughly a minute after a condition becomes detectable. Brief excursions between samples may be missed. This is in-app notification, not email, SMS or OS push.
- Only the latest signed telemetry is evaluated. Missing readings and offline devices do not prove resource recovery. Disabling/removing a device clears its incidents without a reconnection. A policy revision or expiry transition retires the previous reminder.
- MongoDB stores a single ongoing incident per source and kind, enforced by a partial unique index. After clearance, a TTL index schedules deletion after 90 days. No activity titles, screenshots, tokens or raw heartbeat payloads are copied to incidents.
- API: GET /api/alerts (page, state, severity), GET /api/alerts/summary, PATCH /api/alerts/config (all five limits), PATCH /api/alerts/:id (action: acknowledge or resolve). Responses are private and not cacheable.
- Run the API test suite and dashboard lint/build, then run `node scripts/phase18/run.mjs` from the agent repository with the pinned Windows Node runtime, local MongoDB and Edge. The [alert scenario](../../scripts/phase27/alerts.mjs) exercises a disposable fleet, settings, permissions, filters, duplicate suppression, recovery and recurrence. The [release hold](PHASE-15.md) remains unchanged.
