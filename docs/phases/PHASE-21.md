# Phase 21 - Enterprise fleet reliability

2026-12-29 | Windows x64, Node 24.24.0 | Verified locally, not a rollout approval.
[API](https://github.com/strengerx/ems-server/blob/main/README.md) dfe4137 and [dashboard](https://github.com/strengerx/ems-client/blob/main/README.md) c881b30.
[Phase 15](PHASE-15.md) production HOLD remains.

## Operational changes

- The [Phase 20](PHASE-20.md) shared-office limit no longer accumulates completed, signature-verified device traffic. Each API still reserves an IP slot until response completion. Invalid signatures, replays, registration and dashboard requests still consume the IP budget. Bursts of 300 concurrent reservations or an exhausted IP pool can still throttle a site.
- Heartbeats and bulk uploads share 600 requests per device per 60-second window across workers. MongoDB time determines expiry, independent of eventual TTL deletion. This adds a database write per verified request. Watch database latency, 429 rates and queue age. Account and IP counters are still process-local.
- Heartbeat and activity workers respect Retry-After with randomized delay. The dashboard refreshes device and overview data after authenticated Socket.IO reconnection. REST remains authoritative; there is no SSE channel.
- No change is needed to the working single API configuration. Install the locked API dependencies on other hosts. For multi-node deployment, follow the [API setup](https://github.com/strengerx/ems-server/blob/main/README.md) and use EMS_SOCKET_ADAPTER=mongo on all replicas. Require a change-stream-capable database, restricted event collection access and sticky polling sessions. Do not enable this mode on standalone MongoDB. To roll back, route traffic to one API and restore local mode before scaling down the others.

## Reproduce and interpret

Run `npm run test:fleet` for six waves or `npm run test:fleet -- --soak` for at least two minutes, with the pinned runtime and local MongoDB 8 executable. The [isolated integration runner](../../scripts/phase17/integration.mjs) creates a temporary single-member replica set, not the live database. The [fleet driver](../../scripts/phase21/fleet.mjs) and [peer](../../scripts/phase21/peer.mjs) run two independent API processes. Use `npm run test:dashboard` for the separate Edge interruption test.

- 100 synthetic identities on one loopback IP, ten requests in flight, 17 waves, 1,700 successful signed heartbeats in 121 seconds. The first four waves targeted one API. The extra quota check seeded a counter at 599, observed request 600 succeed and the next return 429 on the peer. A neighbor continued and the expired counter reset before cleanup.
- A heartbeat sent to the peer reached the original authenticated socket. Logout on the peer disconnected the original session. Edge separately observed polling, reconnect and REST reconciliation. The standard integration tests covered unreachable delivery, retained SQLite rows and idempotent retry.
- Peer samples reached 106 MiB RSS and 14.75 CPU seconds during the waves. This is API process sampling, not a Windows agent memory budget or proof of leak-free operation. Agent 92 tests and API 25 tests passed; dashboard lint and production build passed.

## Still open

Qualify real NAT and ingress routing, multi-host MongoDB election and change-stream interruption, recovery under synchronized reconnects and multi-hour packaged endpoint CPU/RSS, battery, queue age and delivery latency. Monitor event collection expiry and recheck authorization after failover. Record candidate digests, restricted staging evidence, owners and independent sign-off before any rollout. These local samples do not establish a supported fleet ceiling.
