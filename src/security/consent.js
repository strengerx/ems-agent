import { createInterface } from "node:readline/promises";

export const requestConsent = async (server, { input = process.stdin, output = process.stdout } = {}) => {
    if (!input.isTTY || !output.isTTY) return false;
    const prompt = createInterface({ input, output });
    try {
        output.write(
            "\nEMS activity collection (foreground session only)\n" +
            "Collects the active application name and duration, not window titles, screenshots, or keystrokes.\n" +
            "Device heartbeats and completed activity records, including any previously queued records for this device, " +
            "are sent to " + server + ". Ctrl+C stops collection.\n" +
            "Continue only if you understand and voluntarily consent.\n",
        );
        return (await prompt.question('Type I CONSENT to start: ')).trim() === "I CONSENT";
    } finally { prompt.close(); }
};
