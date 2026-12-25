// Runs the game's Worker (src/game/worker/game.worker.ts) in a thread of Node, which has another way to send messages than a browser.
import { parentPort } from "node:worker_threads";

Object.assign(globalThis, { onmessage: null, postMessage: (message: unknown) => parentPort!.postMessage(message) });
await import("../src/game/worker/game.worker.ts");
parentPort!.on("message", (data) => (globalThis as unknown as { onmessage(event: { data: unknown }): void }).onmessage({ data }));
