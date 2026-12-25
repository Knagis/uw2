// The audio thread. The browser loads this file there and calls process() for every 128 samples.
import { AudioClock } from "../game/shared/audio_clock.ts";
import type { AudioBatch } from "../game/shared/audio_link.ts";
import { NukedOpl3 } from "./nuked_opl3.ts";
import { Player, type PlayerStats, type Volumes } from "./player.ts";

// What the browser has in this thread. TypeScript's libraries don't know it.
declare const sampleRate: number;
declare class AudioWorkletProcessor {
    public readonly port: MessagePort;
}
declare function registerProcessor(name: string, processor: new (options: { processorOptions: ProcessorSetup }) => AudioWorkletProcessor): void;

export interface ProcessorSetup {
    /** nuked-opl3.wasm */
    readonly emulator: ArrayBuffer;
    /** Memory of the AudioClock. */
    readonly clock: SharedArrayBuffer;
}

/** From the page. */
export type ToProcessor =
    /** The game's AudioLink is at the other end. */
    | { readonly game: MessagePort }
    | { readonly volumes: Volumes }
    /** Channels of the sound driver that are not to be heard. */
    | { readonly muted: readonly number[] }
    /** Please send the statistics. */
    | { readonly stats: true };

/** The answer. `load`: part of the time that the audio thread was busy, 1 = all of it. */
export type ProcessorStats = PlayerStats & { load: number };

class SoundProcessor extends AudioWorkletProcessor {
    readonly #player: Player;
    readonly #clock: AudioClock;
    /** Milliseconds. This thread only has a clock with whole ones, but the errors even out. */
    #busy = 0;

    public constructor({ processorOptions: { emulator, clock } }: { processorOptions: ProcessorSetup }) {
        super();
        this.#player = new Player(sampleRate, [new NukedOpl3(new WebAssembly.Module(emulator), sampleRate)]);
        this.#clock = new AudioClock(clock);
        this.port.onmessage = ({ data }: MessageEvent<ToProcessor>) => this.#receive(data);
    }

    #receive(message: ToProcessor): void {
        if ("game" in message) {
            message.game.onmessage = ({ data }: MessageEvent<AudioBatch>) => this.#player.receive(data);
        } else if ("volumes" in message) {
            this.#player.setVolumes(message.volumes);
        } else if ("muted" in message) {
            this.#player.mute(message.muted);
        } else {
            const stats = this.#player.takeStats();
            const load = this.#busy * sampleRate / (1000 * Math.max(stats.frames, 1));
            this.#busy = 0;
            this.port.postMessage({ ...stats, load } satisfies ProcessorStats);
        }
    }

    public process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
        const before = Date.now();
        const out = outputs[0]![0]!;
        this.#player.play(out);
        this.#clock.addFrames(out.length);
        this.#busy += Date.now() - before;
        return true;
    }
}

registerProcessor("uw2-sound", SoundProcessor); // sound.ts asks for this name
