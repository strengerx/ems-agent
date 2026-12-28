import fs from "node:fs";
import path from "node:path";

// pino-roll counts rotations within its own process. Enforce age and the
// aggregate budget across restarts too, without touching neighboring files.
export function pruneLogs({dir,retentionDays,maxSizeMb}, now = Date.now()) {
    if (!fs.lstatSync(dir,{throwIfNoEntry:false})?.isDirectory()) return;
    const files = [];
    for (const name of fs.readdirSync(dir)) {
        const match = /^agent\.(\d{4}-\d\d-\d\d)\.([1-9]\d*)\.log$/.exec(name);
        if (!match || !Number.isFinite(Date.parse(match[1]))) continue;
        const file = path.join(dir,name);
        const stat = fs.lstatSync(file,{throwIfNoEntry:false});
        if (stat?.isFile() && stat.nlink === 1)
            files.push({file,stat,day:match[1],index:Number(match[2])});
    }
    files.sort((a,b) => b.day.localeCompare(a.day) || b.index-a.index);
    const cutoff = now-retentionDays*86400000;
    const budget = (retentionDays+1)*maxSizeMb*1024*1024;
    let bytes = 0;
    for (const [index,{file,stat}] of files.entries()) {
        bytes += stat.size;
        if (stat.mtimeMs >= cutoff && (index === 0 || (index <= retentionDays && bytes <= budget))) continue;
        const current = fs.lstatSync(file,{throwIfNoEntry:false});
        if (current?.isFile() && current.nlink === 1 && current.ino === stat.ino &&
            current.mtimeMs === stat.mtimeMs && current.size === stat.size) fs.unlinkSync(file);
    }
}
