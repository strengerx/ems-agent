import { createServer } from "node:http";
import { once } from "node:events";

// No public bind, CORS, real enrollment route, persistent operator token or request logging.
export async function loopback(fleet) {
    const server = createServer(async (req,res) => {
        res.setHeader("Content-Type","application/json");
        res.setHeader("Cache-Control","no-store");
        try {
            if (req.method !== "POST" || req.headers.origin || req.headers["content-type"] !== "application/json" ||
                !/^\/lab\/v1\/[a-z]+$/.test(req.url)) return res.writeHead(400).end("{}");
            const chunks = [];
            let length = 0;
            for await (const chunk of req) {
                length += chunk.length;
                if (length > 65536) return res.writeHead(413).end("{}");
                chunks.push(chunk);
            }
            const token = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization)?.[1];
            const reply = fleet.request(token,req.url.split("/").pop(),JSON.parse(Buffer.concat(chunks).toString()));
            res.end(JSON.stringify(reply));
        } catch (error) {
            res.writeHead(error.status ?? (error instanceof SyntaxError ? 400 : 500)).end("{}");
        }
    });
    server.listen(0,"127.0.0.1");
    await once(server,"listening");
    const base = "http://127.0.0.1:" + server.address().port + "/lab/v1/";
    return {
        async call(token,action,input = {}) {
            const response = await fetch(base + action, { method:"POST", redirect:"error",
                headers:{ Authorization:"Bearer " + token,"Content-Type":"application/json" },
                body:JSON.stringify(input), signal:AbortSignal.timeout(5000) });
            const result = await response.json();
            if (!response.ok) throw Object.assign(Error(action + " denied"), { status:response.status });
            return result;
        },
        async close() {
            const closed = once(server,"close");
            server.close();
            server.closeAllConnections();
            await closed;
        },
    };
}
