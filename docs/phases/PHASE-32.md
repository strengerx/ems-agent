# Phase 32 — Dashboard design and interaction

Scope: EMS-CLIENT-RF and the isolated integration suite. No API schema, role grant, retention, device collection, consent or deployment changes.

## Operator guide

- Navigation groups Operations, People, Insights and Administration use the same visible routes as search. Narrow screens use a modal drawer. Escape closes the drawer, search or a confirmation. Tab from the start of a page for Skip to content.
- Press Ctrl+K, Command+K or / outside an editable field to search. Use arrow keys and Enter. Pages match immediately. After two characters and a 300 ms pause, authorized roles can search devices; administrators can also find employee profiles. Each directory returns up to five results through the existing authenticated endpoints. Employees have page search only. Closing the palette releases its short-lived queries.
- Initial colours follow the operating system. The sun/moon button stores an explicit browser preference, not an organization setting. Headings use self-hosted Oswald Bold and interface text Sentient Light. Reduced motion follows the system setting.
- Fleet counters are filters. Each bar shows a share of the scoped fleet, not a partition: a device can be online and authorized. Application usage switches between total share and top-app scaling without changing the percentages. Executive → Period explorer lets you select a metric and inspect values by pointer, touch or slider keys; the table below retains the readings. An em dash indicates missing data.
- Employees and Security history share sortable headers, text and categorical filters, and a clear action. These controls affect the loaded page only. Use the employee directory search for server-wide matching within scope. Audit timestamps remain UTC.
- Refresh and settings actions provide toast feedback. Sensitive actions such as credential revocation, offboarding and restore require an explicit decision where the previous interface used a browser prompt. Cancel is first in focus order. Server permission checks remain authoritative.

## Verification

Use the pinned Windows Node runtime. In the dashboard repository run node --test tests/*.test.mjs, npm run lint and npm run build. In the agent repository run node scripts/phase18/run.mjs. The lab builds a production client with disposable data, not the production service.

Coverage includes theme persistence, mobile navigation, keyboard device lookup, employee search restrictions, page sorting and reset, dialog cancellation, trend selection and confirmed removal of a disposable saved report. The lab also exercises the existing live connection, attendance, access-control and reporting flows. The optional --preview flag writes fixture screenshots to the temporary directory.

Remaining checks before rollout: manual screen-reader and high-zoom testing, other browser engines and production performance measurements. No accessibility certification or production release is implied.
