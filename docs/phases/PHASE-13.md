# Phase 13 - Windows packaging and recovery

> Follow-up: the [Phase 05 receipt fix](PHASE-05.md) passed a later Windows baseline and isolated MongoDB staging. Failures below describe the original run, not the updated endpoint.

**HOLD. Lab artifact only.** This is an offline, script-based installer with a detached Ed25519 signature over a manifest, not an MSI, Authenticode signature, trusted Windows publisher or approved employer deployment. The ZIP includes production dependencies, not Node or enrollment credentials. No agent was installed on a real endpoint, registered for automatic startup or published externally.

## Target and trust model

- Qualification target: Windows 11 Pro and Enterprise x64, a local NTFS volume, separately managed Node 24.24.0 x64 and Windows PowerShell. Other editions, ARM64, virtual desktop pools and Windows Server are unqualified. The current runtime guard checks platform, architecture and Node version, not edition. Require a separate interactive standard-user account and protected configuration and data root per participant. No elevation, service installation or scheduled task is needed. Headless execution cannot opt in or supply foreground observations; see [session detection](PHASE-02.md) and [participation](PHASE-09.md).
- Provision the config file independently. Limit read access to the enrolling account and authorized administrators. Use a private per-user application root separate from both configuration and data. The preflight creates or validates the root ACL for the current account, SYSTEM and Administrators. It rejects broad grants rather than rewriting existing permissions. No machine-wide writable install share. Pin runtime, bootstrap digest, archive digest and publisher through an independently controlled release record. Protect that record and the launcher from user changes. Local state is not a tamper-proof enterprise version ledger.
- Installation is offline. Registry access is needed only on the build machine. Runtime HTTPS uses the configured approved origins and normal Axios proxy environment behavior. Loopback HTTP bypasses proxies and is lab-only. Keep proxy credentials out of command lines, package files and diagnostics. Test the actual proxy, TLS trust, proxy authentication and bypass policy on staging. No automatic PAC, integrated-auth or TLS-interception compatibility is asserted. Never disable certificate validation to pass preflight.

## Build and sign

1. On a trusted clean builder, use the pinned runtime. Run `npm run release:prepare`. The [builder](../../scripts/release/prepare.mjs) archives committed application sources from Git HEAD, runs two locked installs, builds and checks the production dependency tree. It prints a new work directory under the ignored output root. Uncommitted application changes are intentionally not shipped. The release tooling comes from the checkout; independently verify its revision as well.
2. For an isolated exercise, run `npm run release:lab -- "<work-directory>"`. The [packager](../../scripts/release/package.mjs) signs with an ephemeral lab-only key, writes the ZIP and [runs a disposable lifecycle drill](../../scripts/release/drill.mjs). No private key is exported. Every lab run has a new publisher; never use that key as an enterprise trust anchor. Use a fresh prepared directory per signing attempt.
3. For a controlled signing workflow, use a separate clean build. Run `node scripts/release/package.mjs describe "<work-directory>"`. Independently review the exact manifest bytes, application version, schema, revision, installer and bundle digests, lockfile, inventory and file tree. An approved external signer signs the exact unmodified manifest bytes with Ed25519. Supply a public SPKI PEM, raw signature file and independently provisioned SHA-256 fingerprint of the DER SubjectPublicKeyInfo to `node scripts/release/package.mjs seal "<work-directory>" "<public.pem>" "<signature.bin>" "<publisher-pin>"`. This does not provision a key or satisfy any Windows code-signing requirement. Record the resulting archive and installer SHA-256 outside the distribution channel. Retain the signing audit trail.
4. On a clean test host use the trusted [smoke runner](../../scripts/release/smoke.mjs) with `node scripts/release/smoke.mjs "<zip>" "<archive-sha256>" "<publisher-pin>"`. It checks the archive before extraction, verifies the manifest and extracted tree, runs the [Phase 10 startup checks](../../scripts/phase00/startup.mjs) and rechecks the tree. Do not transfer results between different archive hashes.

## Install and operate

Check the ZIP hash against the independent release record before extraction into a new, private, local directory. Verify the extracted installer hash before executing any package code. Reject any mismatch. Never derive the expected pin or hashes solely from files in the download. Retain the verified source package separately from the managed application root. Run the following from its extracted directory, substituting the approved values for the isolated account:

```powershell
$pin = '<independently-approved-publisher-sha256>'
$root = Join-Path $env:LOCALAPPDATA 'EMS-Lab-Program'
$env:EMS_DATA_DIR = Join-Path $env:LOCALAPPDATA 'EMS-Lab-Data'
$env:EMS_ENV_FILE = Join-Path $env:LOCALAPPDATA 'EMS-Lab-Config\agent.env'
if ((Get-FileHash -LiteralPath .\install.mjs -Algorithm SHA256).Hash -ne '<approved-installer-sha256>') { throw 'Installer mismatch' }
node .\install.mjs install $pin $root
if ($LASTEXITCODE) { throw 'Install blocked' }
node .\install.mjs verify $pin $root
```

The [installer](../../scripts/release/install.mjs) verifies publisher, signature, platform, pinned runtime, payload tree, installer and inventory. The supplied settings file must already exist outside the application root. The agent's data-root instance guard blocks changes while the agent owns it. Use one managed operator per installation. Stop the agent gracefully and confirm stopped status before servicing. Do not run slot entry points directly or race a launch against servicing.

| Operation | Effect |
|---|---|
| install | New private root and side-by-side slot. Empty or previously uninstalled root only. No automatic launch. |
| verify / start | Verify the exact active tree and schema compatibility. Start runs the agent interactively; verify only prints the selected entry point. Do not launch with a real account during qualification. |
| repair | Restage the exact signed release into a fresh slot and switch only after preflight. Do not treat a different same-version payload as repair. |
| upgrade | Require a higher numeric version and a non-decreasing schema target. Check the local DB version read-only. Verify the copied slot and preflight before replacing the active selection. Migrations run on agent startup, not during selection. |
| rollback | No independently qualified fallback exists. Deactivate launch, preserve slots, configuration, identity, database and queues. This is **stop-and-preserve**, not a binary downgrade. Repair cannot reactivate this stopped state. Use a qualified forward upgrade after investigation. |
| uninstall | Verify recorded slot trees, deactivate, remove managed copies only and keep the signed version floor, external config, data, logs and backups. Modified slots require manual review. It does not revoke the server identity or securely erase data. |

Use the same command form with the operation replacing `install`. Before upgrade, preserve a verified snapshot and reconciliation point under the [recovery runbook](PHASE-06.md). On interruption, inspect the active selection and verify it before launch. A partial slot or temporary metadata file not referenced by the committed selection is never a recovery candidate. Isolate it for manual review, including after uninstall. Do not delete uncertain files or force an older release to read a newer database. If the selection is missing, damaged or incompatible, stop and escalate. Never restore an old snapshot over current data: reconcile post-snapshot writes and receipts with the service owner first.

For decommissioning, endpoint operations stops the agent; identity operations revokes the device. The privacy owner and records custodian must authorize any deletion, resolve legal holds and pending events, account for backups and approve media-appropriate secure disposal. Ordinary package removal is not such approval.

## Evidence and open gates

The [release tests](../../tests/release.test.js) cover signature changes, wrong publishers, numeric version ordering and schema regression. The lab drill builds a lower **synthetic** version from the same source, starts it with TCP blocked, records a synthetic device identity and pending UUID, interrupts before selection replacement and exercises the signed candidate. No historical insecure release or real credentials are used. Device-ID continuity is not proof of CurrentUser credential recovery.

Still required: an approved organizational publisher and any required Authenticode packaging, independent Windows edition and clean-machine checks, managed trust and version policy, real proxy qualification, approved issuer-backed identity preservation, physical interruption and rollback qualification, and resolution of the [Phase 05 receipt defect](../IMPLEMENTATION-PLAN.md).

## Local results - 28 December 2026

The [lab ZIP](../../output/phase13/build-lUmzk5/ems-agent-2.0.0-win32-x64.zip) contains the application from commit 031e0b0 with 96 production packages. Archive SHA-256: a09eec0350927fe2768310a61cc88c2d333935b5e32e9ffa049fb93bbe924329. The following evidence is generated locally, not committed or published.

- [Lifecycle drill](../../output/phase13/build-lUmzk5/drill.json): 10/10 checks passed, including data retention after uninstall and deactivation without downgrade.
- [Extracted archive smoke test](../../output/phase13/build-lUmzk5/ems-agent-2.0.0-win32-x64.zip.smoke.json): legacy conflict detection, fresh shutdown and upgrade shutdown passed.
- Portable suite: 25 passed. [Windows baseline](../../output/phase00/ems-phase00-HHoqmg/baseline.json): 85 tests passed; build and relocated startup passed. Overall baseline failed: 11/12 probes passed. One row omitted from a server receipt was incorrectly marked synced (expected zero). This remains a Phase 05 release blocker.
