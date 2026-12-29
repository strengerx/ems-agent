import config from "../config/index.js";
import db from "../database/sqlite.js";
import { getFirstDevice } from "../repositories/device.repository.js";
import { postWithRetry } from "../utils/http-client.js";
import { agentKeyHeaders } from "./agent-key.js";
import { sealDeviceSecret } from "./device-secret.service.js";
import { parseEnrollment } from "./device.service.js";

export async function recoverCredential(ticket) {
    const device = getFirstDevice();
    if (!device?.service_server_id || !device.device_id || !/^[a-f0-9]{64}$/.test(ticket))
        throw Error("Recovery requires an existing device and a valid ticket");
    const url = new URL("recover", config.server.registerUrl).href;
    const response = await postWithRetry(
        url,
        {
            deviceId: device.device_id,
            serverId: device.service_server_id,
            ticket,
        },
        { singleAttempt: true, headers: agentKeyHeaders() },
    );
    const { serverId, token } = parseEnrollment(response.data);
    if (serverId !== device.service_server_id || token === ticket) throw Error("Invalid recovery response");
    const sealed = sealDeviceSecret(token);
    const result = db
        .prepare(
            "UPDATE device SET registered=1,secret=? WHERE device_id=? AND service_server_id=? AND registered=? AND secret IS ?",
        )
        .run(sealed, device.device_id, serverId, device.registered, device.secret);
    if (result.changes !== 1) throw Error("Device changed during recovery");
}
