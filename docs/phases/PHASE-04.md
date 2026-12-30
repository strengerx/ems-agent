# Phase 04 · Windows build portability

**Scope:** Windows x64, Node 24.24.0. Local checks do not qualify a fleet rollout. No live endpoint migration or remote Git publication.

## Use the pinned runtime

In PowerShell run the following from the checkout. A working system npm is needed once to provision the ignored local toolchain. This does not switch the machine's global runtime.

```powershell
.\scripts\windows.ps1 install
.\scripts\windows.ps1 test
.\scripts\windows.ps1 audit
.\scripts\windows.ps1 build
```

The equivalent with the pinned Node selected is `npm ci`, `npm test`, `npm audit`, then `npm run build`. The [Windows workflow](../../.github/workflows/windows.yml) follows the pin in [.nvmrc](../../.nvmrc). The [local wrapper](../../scripts/windows.ps1) also provides `check` and `baseline`. The broader baseline still returns nonzero for unresolved future-phase regressions.

## Install and verify a clean candidate

1. Copy only the five build files (including the two dotfiles) from the generated dist directory to an empty installation directory outside this checkout. The build refuses unexpected files in its output folder rather than deleting them. Do not use the build folder as a running installation.
2. In the new folder, with the pinned Windows x64 Node, run `npm ci --omit=dev`. The output is a locked Node distribution, not a standalone executable. Keep optional native dependencies and install scripts enabled. The build embeds version metadata and ships the same lockfile.
3. Set `EMS_ENV_FILE` in the launching process to an absolute protected configuration path, or place a separate configuration beside the installed entry point. An unrelated working directory's environment file is ignored. The packaged example defaults to production and deliberately contains no credentials or addresses. Set all three endpoint URLs and exact approved HTTPS origins. Use only synthetic credentials in the lab.
4. Run `node index.js --check` from the installation or use its absolute entry path from another working directory. A successful check returns version, native and storage status. It prepares the private directory, loads Win32 symbols and tests SQLite in memory. It does not register, sample foreground data, open a persistent database or start workers.
5. For a lab restart test, use a new dedicated data directory, no bootstrap credential and explicit test-only loopback settings. Verify pending device identity survives restart and no activity rows appear. Do not use the existing production-like workspace DB for this exercise.

## Storage and upgrades

Data defaults to **%LOCALAPPDATA%\EMS Agent\V2**. Set `EMS_DATA_DIR` only to an absolute local directory outside the application tree. Windows creates a private directory for the current account, SYSTEM and local administrators. Broad existing grants are rejected, not rewritten. Logs are resolved under that root. Preserve the same Windows identity for CurrentUser DPAPI.

Startup refuses populated legacy DBs or WALs in known source and old bundle paths. The previous raw file copy was removed. This intentionally blocks running from this checkout while the original DB is present. Do not delete, rename or copy only the main DB to make startup pass. Phase 06 must reconcile the old identity, WAL, credentials, pending IDs and backups. If the old installation is elsewhere, inventory that path explicitly before moving the application; directory detection is not a disk-wide search.

## Dependency decision

The initial get-windows 10 experiment worked in a warm installation. Its node-pre-gyp dependency retained an affected tar 7 release. Overriding tar to 8.2.3 cleared the scanner but failed a fresh Windows install with “dest.on is not a function” and “extract needs input or file”. Neither the dependency nor the override is retained.

The [foreground adapter](../../src/collectors/foreground.windows.js) uses the agent's existing Koffi dependency and limited process-query permission. It returns null on unavailable handles and releases acquired handles. App name is the executable basename; validate grouping against historical labels before reporting. The Windows probe checked field types only; it did not print or persist titles. See Microsoft's [process image query](https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-queryfullprocessimagenamew) and [window text](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-getwindowtextw) contracts.

Removed unused packaging tools and switched development reload to Node watch mode. Full and production-only npm audits reported zero affected entries for the updated lockfile. This is a point-in-time dependency check, not evidence of application security.

## Local evidence and remaining gates

The [clean-install report](../../output/phase00/ems-phase00-wJZZT1/baseline.json) records 26/26 tests passing, zero production audit findings and matching source and relocated bundle preflight checks. The second installation was outside the source tree using production dependencies only. The wider harness still flags six known problems: missing backup tables and UUID uniqueness, downtime inflation, idle mismatch, omitted sync receipts and self-stop. These are separate release blockers, not passing checks.

Windows tests passed with native modules, including invalid configuration and legacy conflict fixtures. A separate relocated pending-device run completed two starts and graceful shutdowns with the same ID and zero activities. The new storage ACL had three explicit inheritable grants. The existing workspace database, environment and credentials were not migrated.

Remaining: independent clean standard-user VM, second-user access denial, protected processes and remote-session behavior, hosted CI execution, authorized server integration, signed installer and upgrade/rollback rehearsals. See the [implementation plan](../IMPLEMENTATION-PLAN.md).
