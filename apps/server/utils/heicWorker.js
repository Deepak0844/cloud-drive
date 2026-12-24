/** Worker thread: decodes one HEIC image into raw RGBA pixels. Started by heicUtils.js. */
import { parentPort, workerData } from "worker_threads";
import decode from "heic-decode";

const { width, height, data } = await decode({ buffer: Buffer.from(workerData) });
const pixels = Uint8Array.from(data);
parentPort.postMessage({ width, height, pixels }, [pixels.buffer]);
