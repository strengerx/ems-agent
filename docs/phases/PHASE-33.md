# Phase 33 — Enterprise security and access control

Scope: API, dashboard and isolated Windows integration lab. Existing passwords remain valid. The rollout does not enroll users, activate restrictions, change the production database or alter agent consent.

## Account security

Open **Account security** from the sidebar. The page is available to employees, managers and administrators.

1. Set a unique password. New passwords must contain a letter and a non-letter, at least 12 characters and at most 72 UTF-8 bytes. Password changes require the old password and a fresh code when enrolled. Existing sessions are invalidated. Existing accounts are not forcibly migrated.
2. Choose **Set up MFA**, enter the current password, and add the displayed manual key in an authenticator app (time-based, SHA-1, 6 digits, 30 seconds). Save the separate one-use recovery code offline. Complete setup with a current code within ten minutes in the same session. Setup alone does not enable MFA. Setup and verification material is not included in normal account responses.
3. Sign in again with a fresh code. A time step can be consumed only once, including the enrollment code. One adjacent step is accepted for clock drift. Using the recovery code with the password removes MFA and revokes previous sessions. Re-enroll immediately. Recovery does not bypass network or browser restrictions.
4. Review sessions and login events. Revoke individual sessions or use the existing administrator sign-out-all flow. Only the newest 200 sessions and 50 signals in scope are shown. Successful IP or browser changes are review signals, not proof of compromise. Repeated failures, blocked access and recovery are recorded. Five password or factor failures in the preceding 15 minutes block further sign-in until fewer than five remain; the separate IP rate limits also apply.
5. Optionally bind the account to the current IP, the current browser, or both. The API checks the actual peer IP and a digest of a random browser token on sign-in, authenticated HTTP and Socket.IO. The token is held in browser local storage; it can be copied and is not hardware attestation. Do not pin a changing IP, shared proxy address or temporary browser profile. Test the real proxy topology first. No arbitrary forwarded IP headers are trusted.

**Lockout warning:** arrange two independent, accessible administrators other than the target before pinning. A sole administrator should leave IP and browser restrictions off. Do not clear browser storage while pinned. Losing both MFA and the recovery code also requires administrative recovery.

## Delegated roles and approvals

Base employee, manager and administrator behavior remains in place. One named custom role can supplement a non-admin account. These grants are organization-wide, not limited to the manager's department. They do not expand operational or employee-data access.

| Grant | Effect |
| --- | --- |
| audit.read | Read administrative history from Account security |
| signals.read | Read organization login signals |
| sessions.read | Inspect organization sessions |
| sessions.revoke | Revoke non-administrator sessions; requires sessions.read |

An admin creates an immutable named role, selects a target account and submits Assign, Remove or Recover. A different admin who is not the target approves or rejects within 24 hours. Requests are claimed once. Changes to the requester or target account version, target security revision or active status can invalidate a request. Applied actions invalidate the target's sessions. Recovery clears MFA and both restrictions, not the password. Check required or stranded Processing records must be reconciled against actual grants and sessions before raising a new request. Role changes and offboarding clear delegated grants.

Approval is scoped to these three operations. Existing full administrators still control base account provisioning, password resets for other accounts and other system settings. This is not organization-wide separation of duties against a malicious full administrator. Protect administrator accounts and review privileged activity independently.

## Operations and verification

- Install the locked API dependencies, retain the existing secret keyring, deploy the API and dashboard together, and use HTTPS/WSS. Encrypted authenticator secrets depend on their recorded key ID. Keep historical decryption keys available. Backups include access profiles and roles; protect and test recovery copies accordingly. Do not roll back to a pre-MFA API while relying on these controls.
- Login events use a 30-day TTL; decisions and administrative history use 90 days. Verify MongoDB TTL indexes in the deployment. Login events contain IP addresses and shortened browser digests are shown to authorized viewers. Session revocation uses a POST body rather than a session identifier in the URL. The authenticated registration endpoint no longer issues a login token for a new user.
- With the pinned Windows runtime, run the API test suite, dashboard lint and production build, and node scripts/phase18/run.mjs from the agent repository. The [access regression](../../scripts/phase33/access.mjs) exercises disposable identities, authenticator replay, recovery, session isolation, browser restrictions, independent decision and delegated audit access. The browser and security batches share one loopback rate budget and are paced accordingly.
- Not a production rollout or external security assessment. Independently validate identity recovery, proxy addresses, browser storage policy, administrator staffing and backup key availability before enforcing restrictions.
