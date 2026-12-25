// Runs the port's sound driver by itself for a comparison test (decomp repo, tools/port/tests/fmdrv.py).
import type { AudioEvent, AudioListener } from "../src/game/machine/audio.ts";
import { Fmdrv } from "../src/game/machine/fmdrv/driver.ts";
import { ram } from "../src/game/machine/mem.ts";
import type { u16 } from "../src/game/x86/int.ts";

type Step =
    | ["new"] // load the driver
    | ["ram", number, string] // linear address, base64
    | ["call", u16, u16, u16, u16] // INT 66h: AX, BX, DX, DS
    | ["irq", number] // so many timer interrupts
    | ["reload"]; // save the state, load a new driver, and restore the state there

export interface DriverRequest {
    op: "driver";
    steps: Step[];
}

/** Keeps every write as the original's test does: interrupt count (4 bytes), register, value. */
export class Log implements AudioListener {
    readonly #writes: number[] = [];
    public readonly events: [number, AudioEvent][] = [];
    public muted = false;
    /** What the last restore handed over. */
    public registers: readonly number[] = [];

    public write(interrupts: number, register: number, value: number): void {
        if (this.muted) {
            return;
        }
        this.#writes.push(interrupts & 0xFF, (interrupts >> 8) & 0xFF, (interrupts >> 16) & 0xFF, interrupts >>> 24, register, value);
    }
    public event(interrupts: number, event: AudioEvent): void {
        this.events.push([interrupts, event]);
    }
    public restore(_interrupts: number, registers: readonly number[]): void {
        this.registers = registers;
    }

    /** The writes since the last call. */
    public takeWrites(): Buffer {
        return Buffer.from(this.#writes.splice(0));
    }
    /** The same, without taking them out. */
    public writesSoFar(): Uint8Array {
        return Uint8Array.from(this.#writes);
    }
    /** Begins with these writes in place of its own. */
    public continueWith(writes: Uint8Array): void {
        this.#writes.splice(0, Infinity, ...writes);
    }
}

let log = new Log();
let driver = new Fmdrv(log);

export function runDriver(q: DriverRequest): object {
    const results: number[] = [];
    for (const step of q.steps) {
        switch (step[0]) {
            case "new":
                log = new Log();
                driver = new Fmdrv(log);
                break;
            case "ram":
                ram.write(step[1], Buffer.from(step[2], "base64"));
                break;
            case "call":
                results.push(driver.call(step[1], step[2], step[3], step[4]));
                break;
            case "irq":
                for (let i = 0; i < step[1]; i++) {
                    driver.irq0();
                }
                break;
            case "reload": {
                const state = JSON.parse(JSON.stringify(driver.save())) as ReturnType<Fmdrv["save"]>;
                log.muted = true; // the new driver's setup of the chip doesn't count
                driver = new Fmdrv(log);
                log.muted = false;
                driver.restore(state);
                break;
            }
        }
    }
    return { results, writes: log.takeWrites().toString("base64"), events: log.events.splice(0) };
}
