// What the sound driver's music does now, in few words, for a page that plays other music in its place (src/audio/cd_music.ts). The driver goes on as always: it decides when a song begins, fades and
// ends, and the game can ask it. The Worker sends a MusicNow whenever that has changed, at most one with each picture.
import type { AudioEvent } from "../machine/audio.ts";
import { type SongId, songId } from "../machine/fmdrv/sounds.ts";
import type { DriverState } from "../machine/fmdrv/state.ts";

export interface MusicNow {
    /** Counts the songs that have begun: with another number it is a new one, or the same from its start. */
    readonly begun: number;
    /** Undefined: none plays. */
    readonly song: SongId | undefined;
    /** At its end it begins again. */
    readonly repeats: boolean;
    /** It fades out, in so many seconds of the game's time from when this was first said. Undefined: it doesn't. */
    readonly fades: number | undefined;
}

export const SILENCE: MusicNow = { begun: 0, song: undefined, repeats: false, fades: undefined };

/** A step of the fade is every fourth of the driver's wobble ticks (fade() in fmdrv/sequencer.ts). */
const FADE_STEP = 4 * 256 / (0x36 * 291.3);

export class MusicWatch {
    readonly #driver: () => DriverState;
    #now = SILENCE;
    #hasNews = false;
    #isRestored = false;
    /** The song that plays now has only been announced (`comes`). */
    #isAhead = false;

    /** `driver`: the state of the sound driver now; asked for only after `restored`. */
    public constructor(driver: () => DriverState) {
        this.#driver = driver;
    }

    /**
     * The driver will begin this song soon, and for the page it plays already: the CD's track for the intro begins with the logos, in which the game is silent. When the driver begins it, it
     * goes on; if another song comes in its place, that is a new one, as always.
     */
    public comes(song: SongId): void {
        if (!this.#isRestored) {
            this.#set({ begun: this.#now.begun + 1, song, repeats: true, fades: undefined });
            this.#isAhead = true;
        }
    }

    /** The driver reports this. */
    public event(event: AudioEvent): void {
        if (this.#isRestored) {
            return; // take() asks the driver
        }
        const { begun, song } = this.#now, isAhead = this.#isAhead;
        switch (event.type) {
            case "songStart":
                this.#isAhead = false;
                if (isAhead && event.song === song) {
                    break;
                }
                this.#set({ begun: begun + 1, song: event.song, repeats: event.repeat, fades: undefined });
                break;
            case "songStop":
                this.#set({ song: undefined, fades: undefined });
                break;
            case "repeat":
                if (event.on !== this.#now.repeats) {
                    this.#set({ repeats: event.on });
                }
                break;
            case "fade":
                if (song !== undefined) {
                    this.#set({ fades: (event.steps + 1) * FADE_STEP });
                }
                break;
        }
    }

    /** The driver goes on from a saved state. */
    public restored(): void {
        this.#isRestored = true;
    }

    /** What the music does now. Undefined: nothing else than at the last call. */
    public take(): MusicNow | undefined {
        if (this.#isRestored) {
            this.#isRestored = this.#isAhead = false;
            const { bankSeg, bankOff, song, repeat, fadeSteps, fadeStep } = this.#driver();
            this.#set({
                begun: this.#now.begun + 1, song: song === 0 ? undefined : songId(bankSeg, bankOff, song), repeats: repeat !== 0,
                fades: song === 0 || fadeSteps === 0 ? undefined : (fadeSteps - fadeStep + 1) * FADE_STEP,
            });
        }
        if (!this.#hasNews) {
            return undefined;
        }
        this.#hasNews = false;
        return this.#now;
    }

    #set(changed: Partial<MusicNow>): void {
        this.#now = { ...this.#now, ...changed };
        this.#hasNews = true;
    }
}
