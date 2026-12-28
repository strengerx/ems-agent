import http from "node:http";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import { distribution } from "./model.mjs";

// Fixed loopback only. No configurable target, proxy, EMS credentials or
// endpoint data. Both sides share one event loop, so this is not a server SLA.
export async function exerciseLoopback() {
    const received = new Set(), expected = new Set();
    let duplicates = 0, replays = 0;
    const server = http.createServer(async (request,response) => {
        let raw = "";
        for await (const chunk of request) raw += chunk;
        const { fault, events } = JSON.parse(raw);
        if (fault === "slow") await sleep(40);
        if ([429,502,503].includes(fault)) return response.writeHead(fault).end();
        for (const event of events ?? []) {
            if (received.has(event.uuid)) duplicates++;
            received.add(event.uuid);
        }
        if (fault === "lost-reply") return response.destroy();
        response.end(JSON.stringify({ ids:events?.map(row => row.uuid) ?? [] }));
    });
    const agent = new http.Agent({keepAlive:true,maxSockets:32});
    server.listen(0,"127.0.0.1");
    await once(server,"listening");
    const port = server.address().port;
    function post(body) {
        return new Promise((resolve,reject) => {
            const request = http.request({host:"127.0.0.1",port,method:"POST",agent,timeout:5000,
                headers:{"Content-Type":"application/json"}}, response => {
                let raw = "";
                response.on("data",chunk => raw += chunk);
                response.on("error",reject);
                response.on("end",() => resolve({status:response.statusCode,raw}));
            });
            request.on("error",reject);
            request.on("timeout",() => request.destroy(Error("Lab timeout")));
            request.end(JSON.stringify(body));
        });
    }
    const stages = [];
    try {
        for (const [clients, fault] of [[1,null],[8,null],[32,null],[32,"slow"],[32,502],[32,429],[32,503],[32,"lost-reply"]]) {
            const heartbeat = [], bulk = [];
            let failures = 0;
            const start = performance.now();
            await Promise.all(Array.from({length:clients},async () => {
                for (let round=0;round<Math.ceil(128/clients);round++) {
                    const first = round === 0 ? fault : null;
                    const before = performance.now();
                    const health = await post({status:"online",fault:first === "slow" ? first : null});
                    if (health.status !== 200) throw Error("Health failure");
                    heartbeat.push(performance.now()-before);
                    const events = Array.from({length:100},() => ({uuid:crypto.randomUUID(),appName:"fixture.exe",
                        deviceId:"synthetic",startedAt:"2026-01-01T00:00:00Z",endedAt:"2026-01-01T00:00:02Z",duration:2}));
                    for (const event of events) expected.add(event.uuid);
                    const sent = performance.now();
                    let reply;
                    try { reply = await post({events,fault:first}); }
                    catch (error) {
                        if (first !== "lost-reply" || error.code !== "ECONNRESET") throw error;
                        replays += events.length;
                    }
                    if (reply?.status !== 200) {
                        if (reply && reply.status !== first) throw Error("Unexpected status");
                        failures++;
                        await sleep(20);
                        reply = await post({events});
                    }
                    if (reply.status !== 200 || JSON.stringify(JSON.parse(reply.raw).ids) !==
                        JSON.stringify(events.map(row => row.uuid))) throw Error("Unexpected receipt");
                    bulk.push(performance.now()-sent);
                }
            }));
            stages.push({clients,fault,failures,elapsedMs:performance.now()-start,
                heartbeatMs:distribution(heartbeat),bulkMs:distribution(bulk)});
        }
        return {stages,expected:expected.size,received:received.size,duplicates,replays,
            missing:[...expected].filter(id => !received.has(id)).length};
    } finally {
        agent.destroy();
        server.closeAllConnections();
        server.close();
    }
}
