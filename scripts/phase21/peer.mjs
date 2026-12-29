import { once } from "node:events";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import path from "node:path";

const api = path.resolve(import.meta.dirname, "../../../EMS V2");
if (!process.send || process.env.NODE_ENV !== "test" ||
    !/^mongodb:\/\/127\.0\.0\.1:\d+\/ems_receipts_[a-f0-9]{16}$/.test(process.env.MONGODB_URI))
    throw Error("Disposable fleet lab required");
const mongoose = createRequire(path.join(api,"package.json"))("mongoose");
const load = file => import(pathToFileURL(path.join(api,"src",file)));
await mongoose.connect(process.env.MONGODB_URI,{autoIndex:false});
const {default:app} = await load("app.js");
const {initSocketIO} = await load("socket/index.js");
const server = app.listen(0,"127.0.0.1");
await once(server,"listening");
const io = await initSocketIO(server);
process.once("disconnect",async () => {
    await io.close();
    await mongoose.disconnect();
});
process.on("message",()=>process.send({rss:process.memoryUsage().rss,cpu:process.cpuUsage()}));
process.send({port:server.address().port});
