# Phase 20 - Performance, scalability and live updates

2026-12-29 | Windows x64, Node 24.24.0 | Local checks only. [Phase 15](PHASE-15.md) production HOLD remains. Companion revisions: [API](https://github.com/strengerx/ems-server/blob/main/README.md) bc29dce and [dashboard](https://github.com/strengerx/ems-client/blob/main/README.md) dd8e652.

## Transport decision: Socket.IO, not SSE

- Agent to API: signed HTTP requests for heartbeats and batches. Only verified receipts settle the SQLite queue. An open socket is not proof that an activity was saved.
- API to dashboard: one authenticated Socket.IO connection per mounted dashboard, not one per page or device. The API emits persisted heartbeat snapshots to authorized readers. The dashboard batches up to 100 updates or 100 ms per store notification, preserves order, rejects stale identities/timestamps and prunes tracking for devices outside the snapshot.
- Dashboard to API: REST for initial data, actions, history and reconciliation. Active reports poll every 30 seconds in the foreground even while connected; cached reports stay fresh for five seconds. On transport reconnect the dashboard invalidates the device list and overview immediately. Live means the socket is connected, not that every agent is online. Polling means the socket is down, not necessarily that REST is healthy.
- SSE (Server-Sent Events) is a one-way HTTP stream. It could carry heartbeats, but EMS already has Socket.IO authentication, reader rooms, revocation and reconnect handling. A second stream would duplicate delivery and require another authorization and recovery path. No SSE endpoint or EventSource client is needed. Socket.IO's own HTTP long-polling transport is distinct from periodic REST report refreshes.

## Changes and verification

The [agent migration](../../src/database/migrations.js) snapshots existing installations before adding partial indexes for pending queue age and scoped delivery. A 10,000-row regression verifies unchanged results, indexed plans and idempotent startup. This reduces scan work; it is not a measured endpoint memory reduction.

The API uses one unordered majority-journaled bulk upsert per valid batch, not one awaited save per event. Existing rows are never overwritten. One majority read distinguishes duplicates from conflicts; ambiguous writes do not yield a receipt. Mixed outcomes, lost acknowledgements and 100-event batches were tested. A compound index matches newest-first ordering with the ID tie-breaker. The first 20-row unfiltered query examined at most 20 documents; this does not cover deep pagination or all filters.

Run from the agent checkout with the pinned runtime and local MongoDB executable available:

- `npm run test:dashboard`: [Edge test](../../scripts/phase18/browser.mjs) forced a transport closure and observed Polling, Live and a successful device REST refresh. The stack test also verifies one store notification for 100 updates.
- `npm run test:load` or `npm run test:load -- --soak`: [disposable lab](../../scripts/phase20/load.mjs) uses four synthetic identities, real signatures, direct fixture grants, loopback HTTP and temporary MongoDB. The sustained option adds about one minute. It does not simulate four Windows desktops.

Three rounds of four concurrent 25-event batches took 793 ms before and 445 ms after (379 vs 674 events/s). This includes fixture grant renewal. One optimized run under concurrent build/test load took 858 ms (350 events/s); these are samples, not a guaranteed speedup. The sustained run completed 68 additional rounds of four 10-event batches, with 3,422 total rows including fixtures and bursts. Four HTTP 429 responses recovered after Retry-After, renewed grants and fresh signatures with unchanged event IDs. CPU and RSS diagnostics cover the combined harness/API process, not isolated agents.

## Remaining gates

The shared 300 requests/minute per-IP API limit can throttle a whole office behind NAT. Keep the protection in place; qualify separate authenticated device budgets and shared counters under realistic traffic before scaling. Test multiple API instances with shared Socket.IO delivery, load balancer routing, database failover and reconnect storms. Run a multi-hour packaged Windows soak with independent CPU, memory, queue lag and latency measurements, then record candidate digest, owners, restricted evidence and independent review before release.
