import assert from "node:assert/strict";

export async function verifyFleet({apiCall,device,sendDeviceHeartbeat,pass}) {
    const target={group:"Lab",ring:"pilot"};
    const path="deployments/"+device.service_server_id;
    const set=ring=>apiCall(path,{method:"PATCH",body:JSON.stringify({...target,ring})});
    const change=(action,revision,version,status=200)=>apiCall("deployments/rollout",{method:"POST",
        body:JSON.stringify({...target,action,revision,release:version?{version,sha256:"a".repeat(64)}:undefined})},status);
    await set("pilot");
    await change("approve",0,"2.1.0");
    await change("approve",1,"2.2.0");
    await change("stop",1,null,409);
    const heartbeat=()=>sendDeviceHeartbeat(device,{deploymentStatus:{configRevision:0,state:"manual"}});
    assert.equal((await heartbeat()).update.version,"2.2.0");
    const inventory=await apiCall("deployments?group=Lab&ring=pilot");
    assert.equal(inventory.devices[0].deploymentStatus.state,"manual");
    await change("rollback",2);
    assert.equal((await heartbeat()).update.rollback,true);
    await set("hold");
    assert.equal((await heartbeat()).update,null);
    await change("stop",3);
    pass("fleet inventory, signed heartbeat ring targeting, stale approval rejection, rollback and hold");
}

export async function verifyRetirement({apiCall,apiImport,Device,pass}) {
    const {default:Credential}=await apiImport("models/deviceCredential.js");
    const deviceId="retirement-fixture";
    const row=await Device.create({deviceId,ring:"pilot",fleetGroup:"Lab"});
    await Credential.create({deviceId:row._id,encryptedSecret:"fixture"});
    const route="deployments/"+row.id+"/retire";
    await apiCall(route,{method:"POST",body:JSON.stringify({deviceId:"wrong"})},404);
    await apiCall(route,{method:"POST",body:JSON.stringify({deviceId})});
    const result=await Device.findById(row._id);
    assert.ok(result.retiredAt && !result.isActive && result.ring==="hold");
    assert.equal(await Credential.exists({deviceId:row._id}),null);
    await apiCall("devices/"+row.id,{method:"PATCH",body:'{"isActive":true}'},404);
    pass("retirement matches identity, removes credentials, holds deployment and denies reactivation");
}
