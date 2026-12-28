import { randomUUID } from "node:crypto";

const iso = ms => new Date(ms).toISOString();
const sameWindow = (a, b) => ["app", "title", "path", "pid"].every(key => a[key] === b[key]);

function gapWriter(db) {
    const insert = db.prepare(`INSERT INTO activity_gaps(started_at,ended_at,missed_ms,reason)
        VALUES (?,?,?,?)`);
    return (from, to, missed, reason) => {
        if (missed > 0 || to > from) insert.run(iso(from), iso(Math.max(from, to)), missed, reason);
    };
}

// Recovery does not depend on the current foreground, registration, or last
// shutdown time. SQLite parses both historical UTC text and ISO timestamps.
export function recoverActivities(db, now = Date.now()) {
    const gap = gapWriter(db);
    const rows = db.prepare(`SELECT id,started_at,duration,
        strftime('%Y-%m-%dT%H:%M:%fZ',started_at) AS start,
        strftime('%Y-%m-%dT%H:%M:%fZ',last_observed_at) AS checkpoint
        FROM activities WHERE ended_at IS NULL AND sync_status=0`);
    const close = db.prepare(`UPDATE activities SET ended_at=?, duration=?,
        sync_status=?, quarantine_reason=? WHERE id=? AND ended_at IS NULL AND sync_status=0`);
    return db.transaction(() => {
        let changes = 0;
        let lastEnd = -Infinity;
        for (const row of rows.all()) {
            const start = Date.parse(row.start);
            const checkpoint = Date.parse(row.checkpoint);
            // A clock rollback may put a genuine checkpoint ahead of the wall.
            // In that case require the independently persisted elapsed duration.
            const valid = Number.isFinite(start) && checkpoint >= start &&
                (checkpoint <= now || Math.round(row.duration * 1000) === checkpoint - start);
            const end = valid ? checkpoint : start;
            changes += close.run(valid ? row.checkpoint : row.started_at,
                valid ? (end - start) / 1000 : 0, valid ? 0 : 2,
                valid ? null : "unconfirmed-checkpoint", row.id).changes;
            if (Number.isFinite(end)) lastEnd = Math.max(lastEnd, end);
        }
        // Multiple abandoned legacy rows belong to one interruption.
        if (Number.isFinite(lastEnd) && now > lastEnd) gap(lastEnd, now, now - lastEnd, "restart");
        return { changes };
    }).immediate();
}

// The timeline is owned by the single enrolled collector. Elapsed times are
// integer monotonic milliseconds. UTC labels are anchored at the first sample
// of each continuous run; the wire duration remains seconds, including fractions.
export function createTimeline(db, { segmentMs, maxGapMs, admit }) {
    if (!Number.isSafeInteger(segmentMs) || segmentMs < 1000 ||
        !Number.isSafeInteger(maxGapMs) || maxGapMs < 1) throw Error("Invalid timeline settings");
    const insert = db.prepare(`INSERT INTO activities
        (device_id, app_name, window_title, uuid, started_at, created_at, last_observed_at)
        VALUES (?, ?, ?, ?, @time, @time, @time)`);
    const update = db.prepare(`UPDATE activities SET last_observed_at=?, duration=?, ended_at=?
        WHERE id=? AND ended_at IS NULL AND sync_status=0`);
    const latest = db.prepare(`SELECT strftime('%Y-%m-%dT%H:%M:%fZ',ended_at) AS utc FROM activities
        WHERE device_id=? AND ended_at IS NOT NULL
        AND sync_status IN (0,1) ORDER BY ended_at DESC LIMIT 1`);
    const gap = gapWriter(db);
    let current, boundary;

    function open(device, activity, at) {
        admit?.(device, activity);
        const { lastInsertRowid } = insert.run(device, activity.app ?? null, activity.title ?? null,
            randomUUID(), { time: iso(at) });
        return { id: lastInsertRowid, start: at, device, activity };
    }
    function write(row, end, closed) {
        const timestamp = iso(end);
        if (end < row.start || update.run(timestamp, (end - row.start) / 1000,
            closed ? timestamp : null, row.id).changes !== 1) throw Error("Invalid activity transition");
    }

    const transition = db.transaction((device, activity, wall, tick) => {
        const prior = current ?? boundary;
        const elapsed = prior ? tick - prior.tick : 0;
        const utcDelta = prior ? wall - prior.wall : 0;
        const clockJump = elapsed < 0 || utcDelta < 0 || Math.abs(utcDelta - elapsed) > 250;
        if (!current || clockJump || elapsed > maxGapMs || utcDelta > maxGapMs || current.device !== device) {
            if (current) write(current, current.end, true);
            const floor = prior?.end ?? Date.parse(latest.get(device)?.utc);
            // On rollback, do not manufacture future timestamps or overlap an
            // earlier segment. Wait for UTC to catch up before resuming.
            if (wall < floor) return {
                boundary: { end: floor, tick: prior?.tick ?? tick, wall: prior?.wall ?? wall, reason: "clock" },
            };
            if (prior) {
                const reason = boundary?.reason ?? (clockJump ? "clock" : "unobserved");
                gap(prior.end, wall, Math.max(0, elapsed, wall - prior.end), reason);
            }
            return { row: { ...open(device, activity, wall), end: wall, wall, tick } };
        }

        const end = current.end + elapsed;
        let row = current;
        // Split exactly on the configured boundary, even if the poll ran late.
        while (row.start + segmentMs < end) {
            const cut = row.start + segmentMs;
            write(row, cut, true);
            row = open(device, row.activity, cut);
        }
        if (!sameWindow(row.activity, activity) || end - row.start === segmentMs) {
            write(row, end, true);
            row = open(device, activity, end);
        } else {
            write(row, end, false);
        }
        return { row: { ...row, end, wall, tick } };
    });

    return {
        observe(device, activity, wall = Date.now(), tick = Math.round(performance.now())) {
            const result = transition.immediate(device, activity, wall, tick);
            // Do not advance in-memory state on rollback.
            current = result.row;
            boundary = result.boundary;
            return current ? { startedAt: current.start, observedAt: wall } : null;
        },
        interrupt(reason = "unobserved", since) {
            if (!current) {
                if (reason === "pressure" && since != null) {
                    boundary ??= { end: since, wall: since, tick: Math.round(performance.now()), reason };
                    boundary.reason = reason;
                }
                return;
            }
            write(current, current.end, true);
            boundary = { end: current.end, wall: current.wall, tick: current.tick, reason };
            current = null;
        },
    };
}
