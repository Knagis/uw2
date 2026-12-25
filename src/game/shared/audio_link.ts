// The game's end of the line to the audio thread: collects what the sound driver writes to the chip and sends it once per picture.
// The Worker never returns to its event loop, so it can only send. Whether there is sound at all, it sees in the shared clock.
import type { AudioEvent, AudioListener } from "../machine/audio.ts";
import type { u8 } from "../x86/int.ts";
import { AudioClock } from "./audio_clock.ts";

/** What the game sends, about 60 times a second. */
export interface AudioBatch {
    /** Timer interrupts so far. Nothing from before will come later. */
    readonly interrupts: number;
    /** Virtual seconds per real second, from now on. 0 = the game stands still. */
    readonly speed: number;
    /** The same for the music, which doesn't hurry along with the game (steady_music.ts). */
    readonly musicSpeed: number;
    /** The writes to the chip, two numbers each: timer interrupts, register << 8 | value. */
    readonly writes: Uint32Array;
    /**
     * Forget everything from before: these are all the registers of the chip now. Comes when the sound starts or goes on, and when
     * the game returns to a saved moment. `writes` is empty then.
     */
    readonly registers?: Uint8Array;
}

export class AudioLink implements AudioListener {
    readonly #port: MessagePort;
    readonly #clock: AudioClock;
    /** The chip's registers after everything so far. */
    readonly #registers = new Uint8Array(256);
    #writes = new Uint32Array(1024);
    #used = 0;
    /** The period of the clock in which the last batch was sent. */
    #period = 0;
    #sendRegisters = false;
    /** For the diagnostics panel. */
    public onEvent: ((interrupts: number, event: AudioEvent) => void) | undefined;

    /** `port` and `clock` come from the page's Sound. `system`: the PC's clock in milliseconds. */
    public constructor(port: MessagePort, clock: SharedArrayBuffer, system?: () => number) {
        this.#port = port;
        this.#clock = new AudioClock(clock, system);
    }

    /** For LiveHost: real time in milliseconds, at the speed of the sound while there is any. */
    public get realTime(): () => number {
        return this.#clock.now;
    }

    public write(interrupts: number, register: u8, value: u8): void {
        this.#registers[register] = value;
        if (this.#used === this.#writes.length) {
            const longer = new Uint32Array(2 * this.#used);
            longer.set(this.#writes);
            this.#writes = longer;
        }
        this.#writes[this.#used++] = interrupts;
        this.#writes[this.#used++] = (register << 8) | value;
    }

    /** Not sent: the emulated chip doesn't need the events. For a backend that does, they would go into the batch. */
    public event(interrupts: number, event: AudioEvent): void {
        this.onEvent?.(interrupts, event);
    }

    public restore(_interrupts: number, registers: ArrayLike<u8>): void {
        this.#registers.set(registers);
        this.#sendRegisters = true;
    }

    /** Sends everything up to this timer interrupt. Call it about 60 times a second, and before every sleep. `musicSpeed`: if the music is slower than the game. */
    public flush(interrupts: number, speed: number, musicSpeed = speed): void {
        const period = this.#clock.period;
        if (period !== this.#period) {
            this.#period = period;
            this.#sendRegisters = true;
        }
        if (period !== 0) {
            const registers = this.#sendRegisters ? this.#registers.slice() : undefined;
            const writes = this.#writes.slice(0, registers ? 0 : this.#used);
            this.#port.postMessage({ interrupts, speed, musicSpeed, writes, registers } satisfies AudioBatch, [writes.buffer]);
            this.#sendRegisters = false;
        }
        this.#used = 0;
    }
}
