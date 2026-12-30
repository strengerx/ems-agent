import { localClock, organizationZone, scheduleTime as time } from "./clock.js";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { trayUI } from "./tray-ui.js";


export function snapshot({state,policy:p}, {device,observing,storage,bulk,prompt,retention}) {
    const active = state==="authorized" && !storage.paused;
    const mode = state!=="authorized" ? state : storage.paused ? "Storage paused" :
        observing ? "Observing approved app" : "Authorized - no eligible app";
    const review = [
        "Optional participation. Not attendance or proof of work.",
        "Admins and managers can review approved apps, device ID, times and durations. No window titles, paths or keystrokes.",
        "Delivery: "+(bulk?"enabled":"off")+". Local synced retention: "+retention+" days. Pending records remain for review.",
        "Pause or decline at any time. Past deliveries remain.",
        "",
        ...(p ? [
            "Live app sharing: "+(p.live===true?"ON":"OFF"),
            "Days: "+p.days.map(i=>["Sun","Mon","Tue","Wed","Thu","Fri","Sat"][i]).join(", "),
             "Hours ("+(p.zone??organizationZone)+"): "+time(p.startMinute)+" - "+time(p.endMinute),
            "Expires: "+localClock(Date.parse(p.expiresAt),p.zone).exact,
            "Allowed: "+p.apps.join(", "),
            "Excluded: "+(p.exclude.join(", ")||"None"),
            "Revision: "+p.revision,
        ] : ["No policy. Check device assignment and server connection."]),
    ].join("\r\n");
    return {hash:p?.hash??"none", state, mode, active, review, prompt, device,
        canJoin:!!p && ["not-joined","declined","review-only"].includes(state),
        canResume:state==="paused",canPause:["authorized","awaiting-heartbeat","off-hours","review-only"].includes(state)};
}

export function handleChoice(line, privacy, interactive, preference, memory) {
    const [verb,hash,...extra]=line.split(" ");
    if (extra.length) return;
    if (verb==="pause" || verb==="decline") {
        privacy[verb]();
        memory?.forget();
        return;
    }
    if (!interactive()) return;
    if (verb==="manual" || verb==="prompt") return preference(verb==="prompt");
    const {policy,state}=privacy.status();
    if (!policy || hash!==policy.hash) return;
    if (verb==="remember" && state!=="expired" && memory?.remember()) privacy.join(policy.revision);
    if (verb==="join" && ["not-joined","declined","review-only"].includes(state)) {
        memory?.forget();
        privacy.join(policy.revision);
    }
    if (verb==="resume" && state==="paused") privacy.resume();
}

export function trayEnvironment() {
    return {SystemRoot:process.env.SystemRoot,TEMP:os.tmpdir(),TMP:os.tmpdir(),
        USERPROFILE:os.homedir(),LOCALAPPDATA:process.env.LOCALAPPDATA};
}

export function startTray({collector,privacy,memory,exit,config,device,current}) {
    const file=path.join(config.dataDir,"prompt-at-startup");
    let ready=false, prompt=fs.existsSync(file), ended=false, previous;
    const child=spawn(path.join(process.env.SystemRoot,"System32/WindowsPowerShell/v1.0/powershell.exe"),
        ["-NoProfile","-NonInteractive","-STA","-Command",trayUI],
        {windowsHide:true,stdio:["pipe","pipe","ignore"],env:trayEnvironment()});
    function preference(enable) {
        if (enable && !prompt) fs.writeFileSync(file,"prompt",{flag:"wx"});
        if (!enable && prompt) fs.unlinkSync(file);
        prompt=enable;
    }
    function send() {
        if (ended || child.stdin.writableNeedDrain) return;
        try {
            if (ready) memory.restore(privacy,()=>collector.interactive());
            const data=JSON.stringify({...snapshot(privacy.status(),{
                device:os.hostname()+"\r\n"+device,observing:!!current(2*config.timings.activityPollIntervalMs),
                storage:collector.getStatus().storage,bulk:config.bulkEnabled,prompt,
                retention:config.retention.activityRetentionDays,
            }),canRemember:memory.available(),remembered:memory.remembered()});
            if (previous!==data) child.stdin.write(data+"\n");
            previous=data;
        } catch { stop(true); }
    }
    const timer=setInterval(send,500);
    const lines=createInterface({input:child.stdout});
    function stop(failed=false) {
        if (ended) return;
        ended=true;
        clearInterval(timer);
        lines.close();
        child.stdin.end();
        privacy.disconnect();
        if (failed) {
            child.kill();
            console.warn("EMS tray unavailable. Participation stopped. Use an interactive terminal or restart EMS.");
        }
    }
    lines.on("line",line=>{
        if (ended) return;
        if (line.startsWith("exit ") && collector.interactive()) { exit(); return; }
        if (line==="ready") { ready=true; send(); return; }
        try { handleChoice(line,privacy,()=>collector.interactive(),preference,memory); }
        catch { previous=undefined; privacy.disconnect(); }
        send();
    });
    child.on("error",()=>stop(true));
    child.stdin.on("error",()=>stop(true));
    child.on("exit",()=>stop(true));
    send();
    return {stop:()=>stop()};
}
