// The sound driver of a game that sometimes hurries (pace.ts). Its music depends on the game's time, so it would play four times as fast; and the game may ask the driver about the song, so it has to. That's
// why a second driver then plays what is to be heard: it begins as a copy of the first, and gets fewer timer interrupts. The effects stay those of the first.
//
// Afterwards the second one goes on, because its song isn't as far as the game's and would jump. It ends when the game does something about the music: another song, silence, a fade.
import type { u16, u8 } from "../x86/int.ts";
import type { AudioListener } from "./audio.ts";
import { DRUMS, registersOf } from "./fmdrv/chip.ts";
import { MUSIC_CHANNELS } from "./fmdrv/core.ts";
import { Fmdrv } from "./fmdrv/driver.ts";
import { type DriverState, resetChannel } from "./fmdrv/state.ts";
import type { SoundDriver } from "./sound_driver.ts";

/** The chip's registers of the channels that play the music, the one with the key last. */
const CHANNELS = Array.from({ length: MUSIC_CHANNELS }, (_, channel) => registersOf(channel));
/** Those that a song changes: DRUMS also has the depth of vibrato and tremolo. */
const MUSIC: ReadonlySet<u8> = new Set([DRUMS, ...CHANNELS.flat()]);

/** The driver's functions (AH) that have nothing to do with the music: questions, effects, countdowns. */
const ASKS_STATUS = 0x03, EFFECTS = [0x05, 0x06, 0x07], COUNTDOWNS = [0xF0, 0xF1];
const NOT_MUSIC: readonly number[] = [ASKS_STATUS, ...EFFECTS, ...COUNTDOWNS];
const SONG = 0xFF; // in the status: 0 = none plays

export class SteadyMusic implements SoundDriver {
    readonly #driver: Fmdrv;
    readonly #listener: AudioListener;
    readonly #tempo: () => number;
    /** Plays the music that is heard. Undefined: the first one does. */
    #second: Fmdrv | undefined;
    /** Interrupts of the second one that are due: less than one. */
    #due = 0;

    /** `tempo`: how fast the music is to play, compared with the game: 0.25 if the game runs at 4 times the speed that the player has chosen, else 1. */
    public constructor(listener: AudioListener, tempo: () => number) {
        this.#listener = listener;
        this.#tempo = tempo;
        this.#driver = new Fmdrv({
            write: (interrupts, register, value) => {
                if (!this.#second || !MUSIC.has(register)) {
                    listener.write(interrupts, register, value);
                }
            },
            event: (interrupts, event) => listener.event(interrupts, event),
            restore: (interrupts, registers) => {
                this.#second = undefined;
                listener.restore(interrupts, registers);
            },
        });
    }

    /** The second one doesn't count: it is only to be heard. */
    public save(): DriverState {
        return this.#driver.save();
    }

    public restore(state: DriverState): void {
        this.#driver.restore(state);
    }

    public call(ax: u16, bx: u16, dx: u16, ds?: u16): u16 {
        if (this.#second && !NOT_MUSIC.includes(ax >> 8)) {
            this.#end(this.#second);
        }
        return this.#driver.call(ax, bx, dx, ds);
    }

    public irq0(): void {
        this.#driver.irq0();
        const tempo = this.#tempo();
        if (this.#second) {
            if ((this.#driver.call(ASKS_STATUS << 8, 0, 0) & SONG) === 0) {
                this.#end(this.#second); // the song has ended, so the game may put something else into its memory at any time
                return;
            }
        } else if (tempo < 1 && (this.#driver.call(ASKS_STATUS << 8, 0, 0) & SONG) !== 0) {
            this.#begin();
        }
        this.#due += tempo;
        if (this.#due >= 1) {
            this.#due--;
            this.#second?.irq0();
        }
    }

    #begin(): void {
        const state = this.#driver.save();
        state.channels.slice(MUSIC_CHANNELS).forEach(resetChannel);
        let plays = false;
        const second = new Fmdrv({
            write: (_, register, value) => {
                if (plays && MUSIC.has(register)) {
                    this.#listener.write(this.#driver.interrupts, register, value);
                }
            },
            event: () => {},
            restore: () => {},
        });
        second.restore(state);
        plays = true;
        this.#second = second;
        this.#due = 0;
    }

    /** The first one is heard again, from where the game is in its song. */
    #end(second: Fmdrv): void {
        this.#second = undefined;
        const { registers: wanted, interrupts } = this.#driver.save(), { registers: heard } = second.save();
        const write = (register: u8, value: u8): void => this.#listener.write(interrupts, register, value);
        write(DRUMS, wanted[DRUMS]!);
        for (const registers of CHANNELS.filter((own) => own.some((register) => heard[register] !== wanted[register]))) {
            write(registers.at(-1)!, 0); // the key goes up, so that a note begins anew
            for (const register of registers) {
                write(register, wanted[register]!);
            }
        }
    }
}
