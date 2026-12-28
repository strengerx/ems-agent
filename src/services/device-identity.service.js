import { getFirstDevice } from "../repositories/device.repository.js";

export async function getDeviceServerId() {
    const device = await getFirstDevice();

    if (!device?.service_server_id) {
        throw new Error("Device is not registered.");
    }

    return device.service_server_id;
}