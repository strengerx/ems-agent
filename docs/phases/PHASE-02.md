# Phase 02 - Windows idle and session detection

**Decision: local implementation verified; independent Windows qualification still open.** The agent observes its own interactive process session. It does not switch desktops, impersonate another user or follow the active console to another session.

## Capture policy

- The [input adapter](../../src/collectors/idle.collector.js) lazily binds [GetLastInputInfo](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-getlastinputinfo) with an in/out structure. It computes unsigned 32-bit elapsed ticks against 64-bit uptime. Exactly 300,000 ms is idle. Zero, future, pre-boot or ambiguous half-range timestamps are unknown. Idle measures absence of input, not productivity.
- The [Windows adapter](../../src/collectors/session.windows.js) checks the process session ID against the numeric header of [WTSINFOEX](https://learn.microsoft.com/en-us/windows/win32/api/wtsapi32/ns-wtsapi32-wtsinfoex_level1_w) on Windows x64. It never decodes the username or domain. Session zero, mismatched IDs, failed queries and unknown lock flags are not eligible for capture.
- A hidden window receives [session changes](https://learn.microsoft.com/en-us/windows/win32/termserv/wm-wtssession-change) for this session and [power notifications](https://learn.microsoft.com/en-us/windows/win32/power/wm-powerbroadcast). The message queue is pumped every 200 ms and before session checks. Notifications invalidate live state. Suspend takes precedence over lock; resume does not unlock a locked session.
- During fast user switching or an RDP disconnect the old session must not record the new desktop. Reconnect, unlock or resume only permit rechecking Windows. A new successful foreground sample is required. A single data root still has one owner; do not share it between users or merge sessions. This is session attribution, not identification of the person operating a remote desktop.
- The [collector](../../src/workers/activity-collector.worker.js) checks enrollment and session eligibility around the foreground read. Events invalidate even an in-flight sample that spans lock and unlock. Idle, locked, disconnected, suspended and unknown clear the live foreground. The previous row finishes at its last observation on the next poll or orderly stop. Abrupt death before this write still requires Phase 03.
- Local polling targets two seconds without random delay. Worker status includes elapsed milliseconds and cumulative missed periods. A backwards wall clock or gap over four seconds breaks continuity. The [heartbeat](../../src/collectors/heartbeat.collector.js) rechecks session state after metrics collection and omits stale foreground data, PID and path. Machine health can still be sent without an interactive session. Network jitter is unchanged.

## Reproduction

Use a disposable Windows x64 desktop with the pinned Node runtime. Run the [tests](../../tests/session.test.js) and [enrollment fixture](../../tests/enrollment.test.js) through the wrapper. The [trace tool](../../scripts/session-trace.mjs) is standalone: no agent startup, database, network or foreground text. It emits UTC sample times, state, a decrease in idle age, elapsed milliseconds, missed periods and notification labels. It accepts a duration in seconds (1-3600). Treat traces as restricted lab evidence.

~~~powershell
.\scripts\windows.ps1 test
.\scripts\windows.ps1 baseline
.\.tools\node_modules\node-win-x64\bin\node.exe scripts/session-trace.mjs 900
~~~

On a dedicated VM, provide normal input, wait past five minutes, resume input, lock/unlock, sleep/resume, switch users and disconnect/reconnect RDP. Compare the trace with independently recorded operator times. Require no active observations while locked, suspended or disconnected, no stale foreground on resume and no cross-session attribution. Verify missing APIs and a noninteractive service context fail closed. Do not run disruptive actions on an occupied workstation.

## Local evidence - 28 December 2026

- A ten-second standalone host trace starting 08:24:27 UTC returned five active samples, four measured intervals of 2094, 2013, 2008 and 2010 ms, and no missed periods. No input reset was observed in this short sample. A separately bundled, minified session probe also returned active.
- Deterministic tests cover the exact threshold, tick rollover, invalid input, mismatched session, unavailable APIs and a timestamped transition sequence. The native test registered a real window and dispatched synthetic messages only to that window. A separate integration test verified lock during foreground capture and disconnect during heartbeat metrics collection.
- These are not live lock, sleep, user-switch or RDP trials. The full five-minute wait, independent operator traces, server handling of the added idle state and stored timeline reconciliation remain open.

The [clean-install baseline](../../output/phase00/ems-phase00-9xNK1B/baseline.json) passed 46/46 tests, the build, source and relocated preflight, with zero production dependency findings. The idle sample matched the independent native reference within the 250 ms tolerance. The wider harness exited 1: the crash fixture still credited 43,200 unobserved seconds and the sync fixture marked one omitted row delivered. Next: [Phase 03](../IMPLEMENTATION-PLAN.md), observed-time accounting.
