import fs from "node:fs";
import path from "node:path";

export function createUpdater(config, stop, env=process.env) {
    let report={configRevision:0,state:"manual"}, pending, requested=false;
    const managed=env.EMS_MSI_LAUNCH==="1" && env.ProgramData && env.EMS_MSI_PIN;
    return {
        status:()=>report, requested:()=>requested,
        receive(reply) {
            if (!reply?.success || requested) return;
            const previous=pending;
            pending=null;
            const revision=reply.agentConfig?.revision;
            report={configRevision:Number.isSafeInteger(revision)&&revision>=0?revision:0,state:"manual"};
            const u=reply.update;
            if (!managed) return;
            if (!u) {pending=null;report.state="hold";return;}
            report.state="blocked";
            if (!/^\d{1,3}\.\d{1,3}\.\d{1,5}$/.test(u.version) || !/^[a-f0-9]{64}$/.test(u.sha256) ||
                !Number.isSafeInteger(u.revision) || u.revision<1 || typeof u.rollback!=="boolean") return;
            report.target=u.version;
            const cmp=u.version.localeCompare(config.agentVersion,"en",{numeric:true});
            if (!cmp) {report.state="current";return;}
            if (cmp<0 && !u.rollback) return;
            const token=u.sha256+":"+u.revision;
            if (env.EMS_FAILED_PACKAGE===token) {report.state="failed";return;}
            if (!fs.existsSync(path.join(env.ProgramData,"EMS","Packages",u.sha256+".msi"))) {
                report.state="waiting-cache";pending=null;return;
            }
            report.state="requested";
            if (previous!==token) {pending=token;return;}
            try {
                const file=path.join(config.dataDir,"update-request.json");
                fs.rmSync(file,{force:true});
                fs.writeFileSync(file,JSON.stringify({sha256:u.sha256,version:u.version,revision:u.revision,at:Date.now()}),{flag:"wx"});
                requested=true;
                stop();
            } catch {report.state="failed";}
        },
    };
}
