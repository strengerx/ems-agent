# EMS desktop agent

The companion to [EMS Server](https://github.com/strengerx/ems-server) registers a desktop device, reports its heartbeat, and queues active-window records in a local SQLite database. Run it on a consenting test desktop: records include the application name, window title, and duration, and the agent sends them to its configured server.

## Local development

Install Node.js and npm in a graphical desktop environment supported by the native `active-win` and `better-sqlite3` dependencies. Start the companion API first. The default server addresses are:

| Environment variable | Default URL |
| --- | --- |
| `DEVICE_REGISTER_URL` | `http://localhost:3000/api/devices/register` |
| `DEVICE_HEARTBEAT_URL` | `http://localhost:3000/api/devices/heartbeat` |
| `DEVICE_ACTIVITY_SYNC_URL` | `http://localhost:3000/api/activities/bulk` |

Set these variables in the launching shell if your server uses different routes or a different port. From the repository root:

```sh
npm ci
node index.js
```

Stop the foreground process with Ctrl+C. The agent creates `agent.db` in the working directory and reuses its stored device identity on subsequent starts.

## What happens after startup

The agent samples the active window every two seconds and records changes in SQLite. Registered devices send heartbeats every ten seconds. Every thirty seconds, the agent attempts to sync up to 100 queued activity records. See [the startup loop](src/startup/bootstrap.js) for the collection and sync behavior.
