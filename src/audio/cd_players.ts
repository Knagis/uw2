// The players of the CD soundtrack's tracks (cd_music.ts): <audio> elements, with what Safari needs. There an element that begins to play by itself, as the game goes on, must have been
// loaded once in the middle of a click, a tap or a key. And on iPhones and iPads a page can't set the volume of an element: there each goes through a gain of the Web Audio API.
import type { CdPlayer } from "./cd_music.ts";

/** What this needs of the browser. */
export interface AudioParts {
    readonly newAudio: () => HTMLAudioElement;
    readonly newContext: () => AudioContext;
}
const BROWSER: AudioParts = { newAudio: () => new Audio(), newContext: () => new AudioContext() };

/** How fast the gain follows, in seconds, so that a change can't be heard as a click. */
const SMOOTH = 0.01;

/** Can the page set the volume of a player? Else it is always 1. */
export function hasVolume(audio: Pick<HTMLAudioElement, "volume">): boolean {
    audio.volume = 0.5;
    const has = audio.volume === 0.5;
    audio.volume = 1;
    return has;
}

export class CdPlayers {
    readonly #folder: string;
    readonly #most: number;
    readonly #parts: AudioParts;
    /** Loaded in the middle of a click, and without a track yet. */
    #spare: HTMLAudioElement[] | undefined;
    #context: AudioContext | undefined;

    /** `folder`: where the tracks are, with "/" at the end. `most`: how many there are at most. */
    public constructor(folder: string, most: number, parts = BROWSER) {
        this.#folder = folder;
        this.#most = most;
        this.#parts = parts;
    }

    /** To be called in the middle of each click, tap and key, if the CD is to be played. */
    public touched(): void {
        if (!this.#spare) {
            this.#spare = Array.from({ length: this.#most }, () => this.#parts.newAudio());
            this.#spare.forEach((audio) => audio.load());
        }
        this.#wake(); // iOS stops it for a phone call, for example
    }

    /** For CdMusic. */
    public newPlayer(file: string): CdPlayer {
        const audio = this.#spare?.pop() ?? this.#parts.newAudio(), hasOwn = hasVolume(audio);
        audio.src = `${this.#folder}${file}`;
        return hasOwn ? audio : this.#throughGain(audio);
    }

    #throughGain(audio: HTMLAudioElement): CdPlayer {
        const context = this.#context ??= this.#parts.newContext(), { gain } = this.#gainFor(context, audio);
        this.#wake();
        let volume = 1;
        const play = (): Promise<void> => {
            this.#wake();
            return audio.play();
        };
        return {
            play,
            pause: () => audio.pause(),
            get paused() { return audio.paused; },
            get ended() { return audio.ended; },
            get error() { return audio.error; },
            get currentTime() { return audio.currentTime; },
            set currentTime(to) { audio.currentTime = to; },
            get loop() { return audio.loop; },
            set loop(to) { audio.loop = to; },
            get onerror() { return audio.onerror; },
            set onerror(to) { audio.onerror = to; },
            get volume() { return volume; },
            set volume(to) {
                if (to !== volume) {
                    volume = to;
                    gain.setTargetAtTime(to, context.currentTime, SMOOTH);
                }
            },
        };
    }

    #gainFor(context: AudioContext, audio: HTMLAudioElement): GainNode {
        const node = context.createGain();
        context.createMediaElementSource(audio).connect(node).connect(context.destination);
        return node;
    }

    #wake(): void {
        if (this.#context && this.#context.state !== "running") {
            this.#context.resume().catch(() => {}); // not yet: the next click tries again
        }
    }
}
