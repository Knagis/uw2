// The page's side of the sound: the browser's audio output, and the line from the game to it.
//
//   page:    const sound = new Sound();   worker.postMessage({ port: sound.port, clock: sound.clock, ... }, [sound.port]);
//            onclick: sound.start();
//   Worker:  const link = new AudioLink(port, clock);
//            new LiveHost({ sound: new Fmdrv(link), realTime: link.realTime, publish: () => link.flush(live.irq0, input.speed), ... })
//
// The game doesn't need to know whether there is sound. Whenever it starts, it joins in with what plays at that moment.
//
// Nothing here may ask the AudioContext for its outputLatency (or getOutputTimestamp): while sound plays, Firefox up to at least 162 then
// sometimes stops for good (bugzilla.mozilla.org, bugs 2096427 and 2087988).
import { AudioClock } from "../game/shared/audio_clock.ts";
import { CHIP_RATE } from "./nuked_opl3.ts";
import type { Volumes } from "./player.ts";
import type { ProcessorSetup, ProcessorStats, ToProcessor } from "./worklet.ts";

export type SoundStats = ProcessorStats & {
    /** Samples per second. CHIP_RATE is the original's. */
    readonly rate: number;
};

export class Sound {
    /** For the game's AudioLink. */
    public readonly port: MessagePort;
    readonly #audioPort: MessagePort;
    readonly #clock = new AudioClock();
    #context: AudioContext | undefined;
    #connected: Promise<void> | undefined;
    /** The audio thread. Undefined until everything is loaded. */
    #node: AudioWorkletNode | undefined;
    #suspended = false;
    #closed = false;
    #volumes: Volumes = { music: 1, effects: 1 };
    #muted: readonly number[] = [];

    public constructor() {
        const { port1, port2 } = new MessageChannel();
        this.port = port1;
        this.#audioPort = port2;
    }

    /** For the game's AudioLink. */
    public get clock(): SharedArrayBuffer {
        return this.#clock.memory;
    }

    /**
     * Turns the sound on. Browsers allow that only after a click or a key, so call it from there. Calling it again does no harm, so
     * it can simply be called with every key. The promise is fulfilled when everything is loaded.
     */
    public async start(): Promise<void> {
        const context = this.#context ??= this.#newContext();
        void (this.#suspended ? context.suspend() : this.#wake(context)); // without a click it waits for one
        await (this.#connected ??= this.#connect(context));
    }

    /**
     * The PC speaker's beep of the BIOS (INT 10h writing BEL): a square wave of 896 Hz for half a second, as loud as the effects. Without a started sound,
     * nothing.
     */
    public beep(): void {
        const context = this.#context;
        if (!context || this.#closed || this.#volumes.effects === 0) {
            return;
        }
        const tone = new OscillatorNode(context, { type: "square", frequency: 1_193_182 / 0x533 });
        const gain = new GainNode(context, { gain: 0.15 * this.#volumes.effects });
        tone.connect(gain).connect(context.destination);
        tone.start();
        tone.stop(context.currentTime + 0.5);
    }

    /** 0 = silent, 1 = full, as on a slider: half way sounds about half as loud. Any time, also before the start. */
    public setVolume(music: number, effects: number): void {
        this.#volumes = { music: music ** 2, effects: effects ** 2 };
        this.#send({ volumes: this.#volumes });
    }

    /** These channels of the sound driver (0..3 music, 4 and 5 effects) can't be heard until the next call. For the diagnostics panel. */
    public mute(channels: readonly number[]): void {
        this.#muted = channels;
        this.#send({ muted: channels });
    }

    /** Silence, and the audio thread rests; for a hidden page. The game may go on meanwhile, or stand still. */
    public async suspend(): Promise<void> {
        this.#suspended = true;
        this.#tellGame();
        await this.#context?.suspend();
    }

    /** The sound goes on with what the game plays now. */
    public async resume(): Promise<void> {
        this.#suspended = false;
        await (this.#context && this.#wake(this.#context));
        this.#tellGame();
    }

    /** Silence for good: the game has ended. The next one gets a new Sound. */
    public async close(): Promise<void> {
        this.#closed = true;
        this.#clock.setRunning(false, 0);
        await this.#context?.close();
    }

    /** How it has been going since the last call. Undefined while there is no sound. */
    public async stats(): Promise<SoundStats | undefined> {
        const context = this.#context, port = this.#node?.port;
        if (!port || context?.state !== "running") {
            return undefined;
        }
        const answer = new Promise<ProcessorStats>((done) => {
            port.onmessage = ({ data }: MessageEvent<ProcessorStats>) => done(data);
        });
        this.#send({ stats: true });
        return { ...await answer, rate: context.sampleRate };
    }

    /** Without permission or without a sound card this waits, perhaps until close(). The browser calls that an error, but it isn't one. */
    async #wake(context: AudioContext): Promise<void> {
        try {
            await context.resume();
        } catch (e) {
            if (!this.#closed && context.state !== "interrupted") { // iOS: a phone call, for example. The next tap tries again
                throw e;
            }
        }
    }

    #newContext(): AudioContext {
        let context: AudioContext;
        try {
            context = new AudioContext({ sampleRate: CHIP_RATE }); // the browser brings it to the rate of the sound card
        } catch {
            context = new AudioContext(); // the emulator does it
        }
        context.onstatechange = () => this.#tellGame();
        return context;
    }

    async #connect(context: AudioContext): Promise<void> {
        const [emulator] = await Promise.all([
            fetch(new URL("./nuked-opl3/nuked-opl3.wasm", import.meta.url)).then((file) => file.arrayBuffer()),
            context.audioWorklet.addModule(new URL("./worklet.ts", import.meta.url)),
        ]);
        this.#node = new AudioWorkletNode(context, "uw2-sound", {
            numberOfInputs: 0,
            outputChannelCount: [1], // the browser gives it to both loudspeakers
            processorOptions: { emulator, clock: this.clock } satisfies ProcessorSetup,
        });
        this.#send({ volumes: this.#volumes });
        this.#send({ muted: this.#muted });
        this.#send({ game: this.#audioPort }, [this.#audioPort]);
        this.#node.connect(context.destination);
        this.#tellGame();
    }

    #send(message: ToProcessor, transfer: Transferable[] = []): void {
        this.#node?.port.postMessage(message, transfer);
    }

    #tellGame(): void {
        const context = this.#context;
        if (context) {
            this.#clock.setRunning(this.#node !== undefined && !this.#suspended && context.state === "running", context.sampleRate);
        }
    }
}
