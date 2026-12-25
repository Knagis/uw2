// The browser's audio thread and the game's sound driver without a browser, for audio.test.ts; and the sound as it should be.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { CLOCKS_PER_IRQ0, CLOCKS_PER_SECOND } from "../src/game/machine/clock.ts";
import { Fmdrv } from "../src/game/machine/fmdrv/driver.ts";
import { EFFECTS, type EffectId } from "../src/game/machine/fmdrv/sounds.ts";
import { ds } from "../src/game/machine/mem.ts";
import { AudioClock } from "../src/game/shared/audio_clock.ts";
import { AudioLink } from "../src/game/shared/audio_link.ts";
import type { ProcessorStats, ToProcessor } from "../src/audio/worklet.ts";

export const RATE = 49716;
export const QUANTUM = 128;
/** Frames per timer interrupt at this rate. */
export const perInterrupt = (rate = RATE): number => rate * CLOCKS_PER_IRQ0 / CLOCKS_PER_SECOND;

const EMULATOR = new Uint8Array(readFileSync(resolve(import.meta.dirname, "../src/audio/nuked-opl3/nuked-opl3.wasm")));

// ------------------------------------------------------------ the browser
/** One end of a MessageChannel that delivers at once. */
class Port {
    public onmessage: ((message: { data: unknown }) => void) | null = null;
    public other!: Port;
    public sent = 0;

    public static pair(): [Port, Port] {
        const a = new Port(), b = new Port();
        a.other = b;
        b.other = a;
        return [a, b];
    }
    public postMessage(data: object, transfer: ArrayBuffer[] = []): void {
        this.sent++;
        this.other.onmessage?.({ data: "game" in data ? data : structuredClone(data, { transfer }) });
    }
}

interface Processor {
    process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean;
}
type ProcessorClass = new (options: object) => Processor;

let nextPort: Port;
let SoundProcessor: ProcessorClass;
Object.assign(globalThis, {
    AudioWorkletProcessor: class {
        public readonly port = nextPort;
    },
    registerProcessor: (_name: string, processor: ProcessorClass) => {
        SoundProcessor = processor;
    },
});
await import("../src/audio/worklet.ts");

/** The real worklet. */
export class AudioThread {
    public readonly clock = new AudioClock();
    /** The port for the game. */
    public readonly port: Port;
    readonly #node: Port;
    readonly #processor: Processor;
    #samples = new Int16Array(20 * RATE);
    public readonly rate: number;
    /** Frames played so far. */
    public frame = 0;

    public constructor(rate = RATE) {
        this.rate = rate;
        const [node, processor] = Port.pair();
        const [game, audio] = Port.pair();
        this.port = game;
        this.#node = node;
        nextPort = processor;
        Object.assign(globalThis, { sampleRate: rate });
        this.#processor = new SoundProcessor({ processorOptions: { emulator: EMULATOR.buffer, clock: this.clock.memory } });
        this.tell({ game: audio as unknown as MessagePort });
    }

    public tell(message: ToProcessor): void {
        this.#node.postMessage(message);
    }

    /** What Sound does when the browser's sound starts, stops or goes on. */
    public setRunning(on: boolean): void {
        this.clock.setRunning(on, this.rate);
    }

    public stats(): ProcessorStats {
        let stats: ProcessorStats | undefined;
        this.#node.onmessage = ({ data }) => {
            stats = data as ProcessorStats;
        };
        this.tell({ stats: true });
        return stats!;
    }

    /** Plays on until this frame or a little more. */
    public playTo(frame: number): void {
        const out = new Float32Array(QUANTUM);
        while (this.frame < frame) {
            this.#processor.process([], [[out]]);
            if (this.frame + QUANTUM > this.#samples.length) {
                const longer = new Int16Array(2 * this.#samples.length);
                longer.set(this.#samples);
                this.#samples = longer;
            }
            for (let i = 0; i < QUANTUM; i++) {
                this.#samples[this.frame + i] = out[i]! * 32768;
            }
            this.frame += QUANTUM;
        }
    }

    /** Everything played so far, as 16-bit samples. */
    public get samples(): Int16Array {
        return this.#samples.subarray(0, this.frame);
    }
}

// ------------------------------------------------------------ the game
/** [timer interrupts, register, value] */
export type Write = [number, number, number];

/** The sound driver with the line to the audio thread. Give it the segment of D2.MML. */
export class Game {
    public readonly writes: Write[] = [];
    public readonly driver: Fmdrv;
    public interrupts = 0;
    public speed = 1;
    readonly #link: AudioLink;

    public constructor(thread: AudioThread, bank: number) {
        this.#link = new AudioLink(thread.port as unknown as MessagePort, thread.clock.memory);
        this.driver = new Fmdrv({
            write: (interrupts, register, value) => {
                this.writes.push([interrupts, register, value]);
                this.#link.write(interrupts, register, value);
            },
            event: () => {},
            restore: (interrupts, registers) => this.#link.restore(interrupts, registers),
        });
        this.driver.call(0x0000, 0, 0, bank);
    }

    public playSong(song: number): void {
        this.driver.call(0x0100 | song, 0, 0);
        this.driver.call(0x0401, 0, 0);
    }
    public playEffect(id: EffectId): void {
        this.driver.call(0x0500, 0, EFFECTS[id].voice, ds.number);
        this.driver.call(0x0600, 0, EFFECTS[id].note);
    }

    /** Plays a picture's time, and sends it. */
    public picture(interrupts = 5): void {
        for (let i = 0; i < interrupts; i++) {
            this.driver.irq0();
            this.interrupts++;
        }
        this.#link.flush(this.interrupts, this.speed);
    }

    /** All registers as they are after the writes up to this interrupt. */
    public registersAt(interrupts: number): Uint8Array {
        const registers = new Uint8Array(256);
        for (const [time, register, value] of this.writes) {
            if (time <= interrupts) {
                registers[register] = value;
            }
        }
        return registers;
    }
}

/** Where a run of the game came to in the sound. */
export interface Run {
    /** The frame at which its first batch arrived, and up to which interrupt that went. */
    readonly start: number;
    readonly interrupts: number;
    /** The frame at which an interrupt is heard. */
    readonly frameOf: (interrupt: number) => number;
}

/**
 * Both together in real time, for so many pictures of 5 timer interrupts (58 are a second). Each picture comes at its time plus
 * `delay(n)` milliseconds.
 */
export function run(thread: AudioThread, game: Game, pictures: number, delay: (picture: number) => number = () => 0): Run {
    const from = thread.frame;
    const frames = perInterrupt(thread.rate) / (game.speed || 1);
    const playUntilPicture = (n: number): void => thread.playTo(from + n * 5 * frames + delay(n) * thread.rate / 1000);
    playUntilPicture(0);
    thread.stats();
    game.picture();
    // how long its last write waits, says how the sound is shifted
    const start = thread.frame;
    const { interrupts } = game;
    const shift = start + Math.round(thread.stats().longestDelay * thread.rate / 1000) - Math.trunc(interrupts * frames);
    for (let n = 1; n < pictures; n++) {
        playUntilPicture(n);
        game.picture();
    }
    thread.playTo(from + pictures * 5 * frames);
    return { start, interrupts, frameOf: (interrupt) => Math.trunc(interrupt * frames) + shift };
}

// ------------------------------------------------------------ the sound as it should be
/** Node has it, but its types don't. */
declare const WebAssembly: {
    readonly Module: new (bytes: Uint8Array) => object;
    readonly Instance: new (module: object) => { readonly exports: unknown };
};

interface Emulator {
    memory: { readonly buffer: ArrayBuffer };
    uw2_reset(rate: number): void;
    uw2_write(register: number, value: number): void;
    uw2_pcm16(): number;
    uw2_generate(count: number): number;
    uw2_generate_resampled(count: number): number;
}

/** Every write takes a frame, so those of one interrupt come one after the other. */
export function oneByOne(writes: readonly Write[]): Write[] {
    let ready = -Infinity;
    return writes.map(([frame, register, value]) => {
        const at = Math.max(frame, ready);
        ready = at + 1;
        return [at, register, value];
    });
}

/** The one chip of the PC, played offline: the same as render_log_nuked in the decomp repo's tools/audio/nuked.py (with its gap=1 after oneByOne). */
export class OneChip {
    readonly #emulator = new WebAssembly.Instance(new WebAssembly.Module(EMULATOR)).exports as Emulator;
    readonly #rate: number;

    public constructor(rate = RATE) {
        this.#rate = rate;
        this.#emulator.uw2_reset(rate);
    }

    #generate(count: number): void {
        (this.#rate === RATE ? this.#emulator.uw2_generate : this.#emulator.uw2_generate_resampled)(count);
    }

    /** All registers at once, the keys last. Takes one sample, as in NukedOpl3.restore. */
    public setRegisters(registers: Uint8Array): void {
        this.#generate(1);
        const isKey = (register: number): boolean => register >= 0xB0 && register <= 0xB8;
        for (const keys of [false, true]) {
            registers.forEach((value, register) => {
                if (isKey(register) === keys) {
                    this.#emulator.uw2_write(register, value);
                }
            });
        }
    }

    /** The samples `from`..`to`. The writes say at which frame each of them comes. */
    public render(writes: readonly Write[], from: number, to: number): Int16Array {
        const out = new Int16Array(to - from);
        let at = from;
        const renderTo = (end: number): void => {
            while (at < end) {
                const count = Math.min(end - at, 4096);
                this.#generate(count);
                out.set(new Int16Array(this.#emulator.memory.buffer, this.#emulator.uw2_pcm16(), count), at - from);
                at += count;
            }
        };
        for (const [frame, register, value] of writes) {
            renderTo(Math.min(frame, to));
            if (frame < to) {
                this.#emulator.uw2_write(register, value);
            }
        }
        renderTo(to);
        return out;
    }
}
