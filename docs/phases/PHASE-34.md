# Phase 34 — Windows deployment, fleet and remembered participation

**Candidate 2.1.0 · Lab only.** The [release hold](PHASE-15.md) remains. No production enrollment, installation or signing was performed.

## The agreement after restart

1. An administrator assigns a device and publishes an activity policy. Publishing is not employee consent.
2. The assigned employee reviews **Activity privacy** and joins once. If already joined, skip this step.
3. After a successful heartbeat, open the EMS icon in the Windows notification area. Review the scope and choose **Join and remember on this device**. Alternatively enter **remember** in the unlocked agent console. No UUID is needed. **Join on this device** or **join** is session-only. The startup review checkbox just shows the form.
4. A restart under the same Windows user restores that choice only after the tray is ready, the session is interactive and the server confirms the same enrollment, assignment, policy and dashboard decision. A subsequent heartbeat must issue a fresh authorization. Startup does not restore a grant. A disconnected or expired grant never allows collection. An isolated dev watcher with disposable storage cannot remember choices across discarded profiles.
5. Pause or decline clears the remembered choice. Server changes take effect at the next successful heartbeat; a different dashboard decision, assignment, policy, server, expiry or Windows user prevents restoration. The saved preference is protected by Windows CurrentUser DPAPI. Local **Exit EMS Agent** stops the process; it does not revoke the agreement. Use Decline first to opt out.

## Build and trust

Use pinned Windows x64 Node 24.24.0 and npm, WiX Toolset 3.14.1 (set WIX_TOOLS to the directory containing candle.exe and light.exe, or use .tools/wix/tools). Run **npm run msi:build** from the agent repository. The [builder](../../scripts/phase34/build.mjs) uses the working tree, the locked production dependencies and the pinned Node executable. It does not copy checkout credentials or user data. For release, build only from a clean, reviewed revision. Unsigned files are marked UNSIGNED. [Inspection](../../scripts/phase34/Inspect.ps1) reads installer tables and tests rejection of an incorrect hash and untrusted signer. The WiX link skips ICE validation; complete installer validation separately in the qualification VM.

For signing, provision a trusted code-signing certificate with private key under CurrentUser/My, set EMS_SIGN_THUMBPRINT, EMS_TIMESTAMP_URL (HTTPS) and EMS_SIGNTOOL (Windows SDK x64 signtool path). The build signs both launcher scripts and the MSI, timestamps, and checks publisher, family and version. Never include private keys in a release. Distribute the SHA-256 and publisher thumbprint over an independent trusted channel. The [verification and deployment wrapper](../../scripts/phase34/Verify.ps1) defaults to verification only and refuses unsigned packages.

## Per-user silent deployment

Deploy API first, then dashboard and endpoints. Run in the enrolled user's context, not SYSTEM. Provision a private, ACL-restricted %LOCALAPPDATA%\EMS Agent\agent.env using the approved HTTPS endpoints, EMS_ALLOWED_ORIGINS, enrollment token and agent API key. Keep credentials out of MSI properties, command lines and logs. The agent's private SQLite and DPAPI state remain under the sibling V2 directory. Follow existing enrollment and retention policies. Bulk delivery is independent of installation.

From trusted enterprise tooling, supply the verified release values and call:

    .\scripts\phase34\Verify.ps1 -Package $msi -Digest $sha256 -Publisher $thumbprint -Version $version -Action Install

This runs Windows Installer quietly without forcing a reboot. The MSI installs under LocalAppData, adds Start menu and interactive sign-in shortcuts, and does not install a background service. Start EMS from the Start menu or sign in again. Do not run a separate development watcher against the same identity. A 3010 warning means Windows requests restart.

## Managed updates and inventory

- **Deployments** is admin-only. Filter by device/version, exact group and ring. A new or ungrouped endpoint is held by default. Choose a group and pilot, standard or broad. No automatic promotion between rings.
- Provision the trusted certificate thumbprint as HKLM\SOFTWARE\EMS, string PublisherThumbprint (64-bit view). Pre-stage each signed MSI through enterprise tooling at %ProgramData%\EMS\Packages\<lowercase-sha256>.msi. Restrict write access to administrators. There is no remote command or arbitrary URL execution. Manual launches without the managed launcher and pin do not update.
- Approve a version and digest for an exact group/ring. The launcher waits for two matching successful heartbeat instructions and a cached package. The agent closes workers and SQLite before the launcher verifies the MSI and attempts installation. It restarts the installed version on rejection; the same failed approval is suppressed for that launcher lifetime. Confirm the resulting version in inventory. Stop cancels future offers, not installations already started. Rollback selects the previous approved package; retain the cache and check schema compatibility before rolling back. No database downgrade is attempted.
- Agent settings sync heartbeat cadence and metrics only. The next heartbeat reports configuration revision, update state and target. Health uses last contact, queue counts, hold reason and connection history. No policy or release can silently opt an employee into monitoring.
- Before decommissioning, reconcile pending and held records. Choose **Retire device** to disable the identity, remove credentials and the assignment and clear authorization. Stop EMS via the tray. Use the same trusted wrapper with the installed release and **-Action Remove**. Uninstall preserves local data and configuration for authorized retention and recovery. Remove provisioning secrets and dispose of retained data separately under organizational policy. Retirement is not remote erasure.

## Evidence and remaining checks

The [fleet lab](../../scripts/phase34/fleet.mjs) exercises approval conflicts, targeting, rollback, hold and retirement. [Agent tests](../../tests/deployment.test.js) check DPAPI restart behavior, authorization boundaries and update eligibility. The isolated Edge suite verifies the management page, role restrictions and both participation gates. Before rollout, verify trusted signing, a real per-user installation, logon, signed upgrade, downgrade, repair and uninstall on disposable Windows VMs. Do not deploy the unsigned lab MSI.
