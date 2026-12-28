// Loaded before any agent imports in the disposable lab, never in production.
import net from "node:net";
import { registerHooks } from "node:module";
import { existsSync, realpathSync } from "node:fs";
import path from "node:path";

const lab = process.env.EMS_PHASE00_ROOT && realpathSync.native(process.env.EMS_PHASE00_ROOT);
if (!lab || !existsSync(path.join(lab, ".phase00")) ||
    !realpathSync.native(process.cwd()).startsWith(lab + path.sep)) throw Error("Disposable lab required");
process.env.EMS_PHASE00_ROOT = lab;

const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
    const options = Array.isArray(args[0]) ? args[0][0] : args[0];
    const host = typeof options === "object" ? options.host : args[1];
    if (host !== "127.0.0.1") throw Error("Non-loopback connection blocked");
    return connect.apply(this, args);
};

registerHooks({
    resolve(name, context, next) {
        if (name === "active-win" || name === "get-windows") {
            const stub = 'export async function activeWindow(){return null} export default activeWindow';
            return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(stub) };
        }
        return next(name, context);
    },
});
