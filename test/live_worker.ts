// The game's side of "a sleeping Worker gets a key at once" in live_host.test.ts.
import { parentPort, workerData } from "node:worker_threads";
import { kbd_get_key_flush } from "../src/game/kl/input/kbd.ts";
import { Fmdrv } from "../src/game/machine/fmdrv/driver.ts";
import { host } from "../src/game/machine/host.ts";
import { LiveHost } from "../src/game/machine/live_host.ts";
import { ram, RAM_SIZE } from "../src/game/machine/mem.ts";
import { InputRing } from "../src/game/shared/input_ring.ts";

ram.attach(new ArrayBuffer(RAM_SIZE));
host.attach(new LiveHost({ sound: new Fmdrv(), input: new InputRing(workerData as SharedArrayBuffer), publish: () => {} }));
parentPort!.postMessage("waiting");
const result = kbd_get_key_flush();
parentPort!.postMessage({ result, at: performance.timeOrigin + performance.now() });
