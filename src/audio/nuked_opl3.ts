// The first AudioBackend: the original sound, from an emulated OPL2 chip. The emulator is Nuked-OPL3, compiled to WebAssembly
// (nuked-opl3/README.md).
//
// The PC has one chip, we use two: one gets what belongs to the music, the other the two effect channels. So each can have its own
// volume. Added up they give exactly the one chip's output, to the last bit (test/audio.test.ts): a chip's output is the sum of its
// channels, and what they share doesn't depend on them. The PC's chip would cut off a sum above 16 bits. Neither of ours
// can get there by itself, so the mixer (player.ts) does that for the sum.
import type { AudioBackend } from "../game/machine/audio.ts";
import { registersOf } from "../game/machine/fmdrv/chip.ts";

/** Samples per second of the real chip. At any other rate the emulator resamples by itself, a little less well. */
export const CHIP_RATE = 49716;

const EFFECT_CHANNELS: readonly number[] = [4, 5];

// The chip's registers. The other ones are for its timers, or don't exist.
const WAVEFORMS_ALLOWED = 0x01;
const KEY_SPLIT = 0x08;
/** Also the depth of vibrato and tremolo, for all channels. */
const DRUMS = 0xBD;
const PITCH_HIGH_AND_KEY = 0xB0;

/** In PITCH_HIGH_AND_KEY: the key is down. */
const KEY = 0x20;

/** Every channel's registers, the one with the key last. */
const CHANNELS = Array.from({ length: 9 }, (_, channel) => registersOf(channel));

/** The functions in nuked-opl3.wasm (nuked-opl3/source/wasm_wrap.c). */
interface Emulator {
    readonly memory: WebAssembly.Memory;
    uw2_reset(rate: number): void;
    uw2_write(register: number, value: number): void;
    /** Address of the samples, and how many fit there. */
    uw2_pcm32(): number;
    uw2_max_frames(): number;
    uw2_render_f32(at: number, count: number, resample: 0 | 1): number;
}

class Chip {
    readonly #emulator: Emulator;
    readonly #samples: Float32Array;
    readonly #resample: 0 | 1;
    readonly #registers = new Uint8Array(256);

    public constructor(module: WebAssembly.Module, rate: number) {
        this.#emulator = new WebAssembly.Instance(module).exports as unknown as Emulator;
        this.#emulator.uw2_reset(rate);
        this.#samples = new Float32Array(this.#emulator.memory.buffer, this.#emulator.uw2_pcm32(), this.#emulator.uw2_max_frames());
        this.#resample = rate === CHIP_RATE ? 0 : 1;
    }

    public write(register: number, value: number): void {
        this.#registers[register] = value;
        this.#emulator.uw2_write(register, value);
    }

    /** Does the channel have other registers than these? */
    public differs(channel: number, registers: ArrayLike<number>): boolean {
        return CHANNELS[channel]!.some((register) => this.#registers[register] !== registers[register]);
    }

    public releaseKey(channel: number): void {
        this.write(PITCH_HIGH_AND_KEY + channel, 0);
    }

    public setChannel(channel: number, registers: ArrayLike<number>): void {
        for (const register of CHANNELS[channel]!) {
            this.write(register, registers[register]!);
        }
    }

    /** One sample that nobody hears. */
    public skipSample(): void {
        this.#emulator.uw2_render_f32(0, 1, this.#resample);
    }

    public addTo(samples: Float32Array, from: number, to: number): void {
        this.#emulator.uw2_render_f32(from, to - from, this.#resample);
        for (let i = from; i < to; i++) {
            samples[i]! += this.#samples[i]!;
        }
    }
}

export class NukedOpl3 implements AudioBackend {
    readonly #music: Chip;
    readonly #effects: Chip;
    /** What the driver has written last. The chips have the same, except for the keys of muted channels. */
    readonly #wanted = new Uint8Array(256);
    /** For each register the bits that the chip may get: in a muted channel no key is ever down. */
    readonly #allowed = new Uint8Array(256).fill(0xFF);

    /** `module`: nuked-opl3.wasm. `rate`: samples per second. */
    public constructor(module: WebAssembly.Module, rate: number) {
        this.#music = new Chip(module, rate);
        this.#effects = new Chip(module, rate);
    }

    public write(_interrupts: number, register: number, value: number): void {
        this.#wanted[register] = value;
        value &= this.#allowed[register]!;
        switch (register) {
            case WAVEFORMS_ALLOWED:
            case KEY_SPLIT:
            case DRUMS: // the effects' chip never hears of the drums' voices, so they stay silent there
                this.#music.write(register, value);
                this.#effects.write(register, value);
                break;
            default:
                (IS_EFFECT[register] ? this.#effects : this.#music).write(register, value);
        }
    }

    public event(): void {}

    /** A muted note is released and fades out like any other. A channel that can be heard again begins its note anew. */
    public mute(channels: readonly number[]): void {
        for (let channel = 0; channel < CHANNELS.length; channel++) {
            const register = PITCH_HIGH_AND_KEY + channel, allowed = channels.includes(channel) ? 0xFF & ~KEY : 0xFF;
            if (allowed !== this.#allowed[register]) {
                this.#allowed[register] = allowed;
                this.write(0, register, this.#wanted[register]!);
            }
        }
    }

    /** A channel that has these registers already plays on. On the others the note starts anew. */
    public restore(interrupts: number, all: ArrayLike<number>): void {
        this.#wanted.set(all);
        const registers = this.#wanted.map((value, register) => value & this.#allowed[register]!);
        for (const register of [WAVEFORMS_ALLOWED, KEY_SPLIT, DRUMS]) {
            this.write(interrupts, register, registers[register]!);
        }
        const chipOf = (channel: number): Chip => (EFFECT_CHANNELS.includes(channel) ? this.#effects : this.#music);
        const changed = [...CHANNELS.keys()].filter((channel) => chipOf(channel).differs(channel, registers));
        for (const channel of changed) {
            chipOf(channel).releaseKey(channel);
        }
        this.#music.skipSample(); // a chip notices only between two samples that a key has gone up
        this.#effects.skipSample();
        for (const channel of changed) {
            chipOf(channel).setChannel(channel, registers);
        }
    }

    public render(music: Float32Array, effects: Float32Array, from: number, to: number): void {
        this.#music.addTo(music, from, to);
        this.#effects.addTo(effects, from, to);
    }
}

/** Does the register belong to an effect channel? */
const IS_EFFECT: readonly boolean[] = Array.from({ length: 256 }, (_, register) =>
    EFFECT_CHANNELS.some((channel) => CHANNELS[channel]!.includes(register)));
