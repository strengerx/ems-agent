export const organizationZone = "Asia/Kolkata";
const formatters = new Map();
function formatter(zone) {
    if (!formatters.has(zone)) {
        if (typeof zone !== "string" || !zone || zone.length>80 || /^[+-]/.test(zone)) throw Error("Invalid zone");
        const format = new Intl.DateTimeFormat("en-IN",{
            timeZone:zone,year:"numeric",month:"short",day:"2-digit",weekday:"short",
            hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23",
        });
        if (formatters.size>=16) formatters.clear();
        formatters.set(zone,format);
    }
    return formatters.get(zone);
}

export function validZone(zone=organizationZone) {
    try { formatter(zone); return true; } catch { return false; }
}

export function localClock(at,zone=organizationZone) {
    const parts=Object.fromEntries(formatter(zone).formatToParts(at).map(p=>[p.type,p.value]));
    const date=parts.day+" "+parts.month.slice(0,3)+" "+parts.year;
    return {date,day:["Sun","Mon","Tue","Wed","Thu","Fri","Sat"].indexOf(parts.weekday),
        minute:Number(parts.hour)*60+Number(parts.minute),
        exact:date+", "+parts.hour+":"+parts.minute+":"+parts.second+" "+zone};
}

export function scheduleTime(n) {
    return [Math.floor(n/60)%24,n%60].map(v=>String(v).padStart(2,"0")).join(":");
}
