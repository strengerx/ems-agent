import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createPrivacy } from "../src/privacy/policy.js";
import { handleChoice, snapshot, trayEnvironment } from "../src/privacy/tray.js";
import { trayUI } from "../src/privacy/tray-ui.js";

const policy={revision:"lab",expiresAt:"2099-01-01T00:00:00.000Z",apps:["approved.exe"],exclude:[],
    days:[0,1,2,3,4,5,6],startMinute:0,endMinute:1440,live:true};
const options={device:"lab",bulk:true,storage:{paused:false},retention:7,prompt:false};

test("tray rejects locked and stale joins; changing startup prompt never grants consent",()=>{
    let current=policy, prompt=false;
    const privacy=createPrivacy(()=>current);
    const first=snapshot(privacy.status(),options);
    const act=(command,interactive=true)=>handleChoice(command+" "+first.hash,privacy,()=>interactive,v=>prompt=v);
    act("join",false);
    act("prompt");
    assert.equal(prompt,true);
    assert.equal(privacy.status().state,"not-joined");
    act("join");
    assert.equal(privacy.status().state,"awaiting-heartbeat");
    act("pause",false);
    act("resume",false);
    assert.equal(privacy.status().state,"paused");
    act("resume");
    assert.equal(privacy.status().state,"awaiting-heartbeat");
    act("decline");
    assert.equal(privacy.status().state,"declined");
    current={...policy,live:false};
    act("join");
    assert.equal(privacy.status().state,"not-joined");
    assert.match(snapshot(privacy.status(),options).review,/sharing: OFF/);
});

test("Windows tray consumes real pipe input and binds Join to the reviewed snapshot",{skip:process.platform!=="win32"},async t=>{
    const first=snapshot(createPrivacy(()=>policy).status(),options);
    const script=trayUI.replace("$tray.Visible = $true","$tray.Visible = $false")
        .replace("$tray.ShowBalloonTip", "# $tray.ShowBalloonTip")
        .replace("Set-Snapshot (ConvertFrom-Json -InputObject $line)",`
            Set-Snapshot (ConvertFrom-Json -InputObject $line)
            if(!$join.Enabled -or $pause.Enabled -or !$review.Text.Contains('approved.exe')){throw 'Invalid controls'}
            $join.GetType().GetMethod('OnClick',[Reflection.BindingFlags]'NonPublic,Instance').Invoke($join,@([EventArgs]::Empty))
        `);
    // Match startTray: the restricted child environment has no PATH.
    const shell=path.join(process.env.SystemRoot,"System32/WindowsPowerShell/v1.0/powershell.exe");
    const result=spawnSync(shell,["-NoProfile","-NonInteractive","-STA","-Command",script],
        {input:JSON.stringify(first)+"\n",encoding:"utf8",windowsHide:true,timeout:20000,env:trayEnvironment()});
    // The CI reporter retains only source locations, never PowerShell output.
    await t.test("PowerShell finished within the deadline",()=>{
        assert.notEqual(result.error?.code,"ETIMEDOUT");
    });
    await t.test("the hidden tray ran successfully",()=>{
        assert.ifError(result.error);
        assert.equal(result.status,0,result.stderr);
    });
    await t.test("only the reviewed join choice was emitted",()=>{
        assert.equal(result.stdout?.trim(),"join "+first.hash);
    });
});
