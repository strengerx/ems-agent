# EMS desktop agent

Companion to [EMS Server](https://github.com/strengerx/ems-server). It collects active **application names and durations** during a consenting user's foreground session and queues completed activity records in SQLite. It does not record window titles, file paths, screenshots or keystrokes.

## Requirements

- Node.js 22+ on a supported graphical desktop (native `active-win` and `better-sqlite3` dependencies).
- An updated EMS Server and administrator-issued device credential.
- Informed consent from the person using the device.

## Setup and run

Ask an administrator to enroll or rotate credentials for the device in EMS Server. Copy `.env.example` to `.env` and configure:

| Variable | Purpose |
| --- | --- |
| `EMS_SERVER_URL` | Server HTTPS origin; loopback HTTP is allowed in local development |
| `EMS_DEVICE_ID` | Enrolled device's public ID |
| `EMS_DEVICE_TOKEN` | Unique administrator-issued device credential |

Keep `.env` private and do not commit it. The token is not saved in SQLite, and HTTP redirects are rejected rather than forwarding the credential to a different destination.

```sh
npm ci
npm start
```

The agent explains what is collected and where it is sent, and requires the user to type `I CONSENT` at each foreground startup. Non-interactive startup is refused. Without consent and a successful device identity check, it does not start collection or open a local activity queue. Ctrl+C stops collection.

## Runtime behavior

- Sends its authenticated heartbeat every ten seconds.
- Samples the active application every two seconds while authorized.
- Uploads completed records in batches of up to 25, every 30 seconds, scoped to the enrolled device.
- Pauses collection on communication failure and resumes after an authenticated heartbeat. A 401/403 response stops the agent and requires re-enrollment.

The local database filename is derived from a one-way credential fingerprint so older queues are not silently uploaded after credential rotation or reassignment. Legacy `agent.db` and other old queues are preserved but not automatically migrated or uploaded. Restrict local database access with filesystem permissions/Windows ACLs and follow an approved retention/deletion policy.

## Testing

```sh
npm test
```

Security tests cover required credentials, HTTPS configuration, foreground consent, restricted API routes, credential-safe error handling, cross-device queue rejection and data minimization. Native desktop capture and full end-to-end integration with a real EMS Server/MongoDB require verification on a consenting test desktop.

Network failure retry idempotency and safe retention cleanup remain separate follow-up work. Do not run this agent as an unattended or undisclosed background monitor.
