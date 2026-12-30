import fs from "node:fs";
import path from "node:path";
import { protectText, unprotectText } from "../services/dpapi.service.js";

// A preference, never an authorization. Only a fresh managed reply can supply the binding.
export function participationMemory(dir, endpoint) {
    const file=path.join(dir,"participation.dpapi");
    let saved, binding, attempted=false;
    try {
        if (fs.lstatSync(file).isFile() && fs.statSync(file).size<8192)
            saved=unprotectText(fs.readFileSync(file,"utf8"));
    } catch { /* absent, unreadable or a different Windows account */ }
    function forget() {
        attempted=true;
        saved=undefined;
        fs.rmSync(file,{force:true});
    }
    return {
        forget,
        receive(key,device,privacy) {
            const {policy,state}=privacy.status();
            const next=policy && state!=="expired" && device?.registered===1 && device.service_server_id &&
                /^[a-f0-9]{64}$/.test(key??"") ?
                JSON.stringify([endpoint,device.device_id,device.service_server_id,policy.hash,key]) : undefined;
            if (binding && binding!==next) privacy.disconnect();
            binding=next;
            if (saved && saved!==binding) forget();
        },
        available:()=>!!binding,
        remembered:()=>!!binding && saved===binding,
        remember() {
            if (!binding) return false;
            const blob=protectText(binding);
            fs.rmSync(file,{force:true});
            fs.writeFileSync(file,blob,{flag:"wx"});
            saved=binding;
            attempted=true;
            return true;
        },
        restore(privacy,interactive) {
            if (attempted || !binding || saved!==binding || !interactive()) return false;
            attempted=true;
            const {state,policy}=privacy.status();
            return state==="not-joined" && policy && privacy.join(policy.revision);
        },
    };
}
