// Our own FMDRV.COM, KOEI's sound driver ("OPL-II Sound Driver v3.11"): the same writes to the sound chip at the same timer
// interrupts as the original (proven by the decomp repo's tools/port/tests/fmdrv.py). Its specification is docs/re/sound.md there.
// Left out, because the game never uses them: drum tracks, AH 09h (callback), 82h and 83h (drums), FFh (unload).
import type { AudioListener } from "../audio.ts";
import type { SoundDriver } from "../sound_driver.ts";
import { s8, type u16, u8 } from "../../x86/int.ts";
import { applyDrumVolume, applyVolume, keyOff, loadVoice, sendSilentLevels, setUpChip, silence } from "./chip.ts";
import { Core, effectOf, MUSIC_CHANNELS } from "./core.ts";
import { fade, playNote, playSong, startSong, stopSong } from "./sequencer.ts";
import { type DriverState, resetChannel } from "./state.ts";
import { moveNotes } from "./wobble.ts";

/** Added to 8-bit sums with every interrupt; each overflow is one tick. 61.4 per second for wobble and fade... */
const WOBBLE_STEP = 0x36;
/** ... and 60.3 for the countdowns. */
const COUNTDOWN_STEP = 0x35;

export class Fmdrv implements SoundDriver {
    readonly #core: Core;

    /** The listener hears everything from the chip's setup on. */
    public constructor(listener?: AudioListener) {
        this.#core = new Core(listener);
        setUpChip(this.#core);
    }

    /** Timer interrupts since the driver was loaded, with the running one. */
    public get interrupts(): number {
        return this.#core.state.interrupts;
    }

    /** A copy of everything the driver knows, as plain data. The song bank and the voices stay in the PC's memory. */
    public save(): DriverState {
        return structuredClone(this.#core.state);
    }

    public restore(state: DriverState): void {
        this.#core.state = structuredClone(state);
        this.#core.restored();
    }

    public call(ax: u16, bx: u16, dx: u16, ds?: u16): u16 {
        const d = this.#core;
        const s = d.state;
        const ah = ax >> 8;
        const al = ax & 0xFF;
        const dl = dx & 0xFF;
        switch (ah) {
            case 0x00: { // song bank
                const seg = this.#segment(ah, ds);
                this.#stop();
                s.bankSeg = seg;
                s.bankOff = dx;
                for (const c of d.musicChannels) {
                    c.volumeOffset = 0;
                    c.transpose = 0;
                }
                s.drumVolumeOffset = 0;
                return 0;
            }
            case 0x01: // play a song; 0 = none
                this.#stop();
                if ((s.bankSeg | s.bankOff) !== 0) {
                    startSong(d, al);
                }
                return this.#status();
            case 0x02: // fade out; 0 = stop now
                if (al === 0) {
                    this.#stop();
                } else {
                    s.queuedSong = 0;
                    s.fadeSteps = al;
                    d.event({ type: "fade", steps: al });
                }
                return this.#status();
            case 0x03:
                return this.#status();
            case 0x04:
                s.repeat = al;
                d.event({ type: "repeat", on: al !== 0 });
                return this.#status();
            case 0x05:
                this.#effectVoice(al, dx, this.#segment(ah, ds));
                return 0;
            case 0x06:
                this.#effectNote(al, dl);
                return 0;
            case 0x07:
                if (al < 2) {
                    keyOff(d, s.channels[MUSIC_CHANNELS + al]!);
                }
                return 0;
            case 0x08: // play this song after the current one
                s.queuedSong = al;
                s.queuedRepeat = dl;
                return this.#status();
            case 0x80: // extra volume
                if (al < 6) {
                    s.channels[al]!.volumeOffset = dl;
                    applyVolume(d, s.channels[al]!);
                } else if (al === 6) {
                    s.drumVolumeOffset = dl;
                    applyDrumVolume(d);
                }
                return ax;
            case 0x81:
                if (al < 6) {
                    s.channels[al]!.transpose = s8(dl);
                }
                return ax;
            case 0xF0:
            case 0xF1: {
                const i = ah - 0xF0;
                if (al === 0) {
                    return s.countdown[i]!;
                }
                s.countdown[i] = bx;
                s.countdownSum[i] = 0;
                return ax;
            }
            case 0x09:
            case 0x82:
            case 0x83:
            case 0xFF:
                throw new Error(`the port's sound driver doesn't have function ${ah.toString(16)}h`);
        }
        return ax; // no such function in the original
    }

    public irq0(): void {
        const s = this.#core.state;
        s.interrupts++;
        s.tempoSum += s.tempoStep;
        if (s.tempoSum > 0xFFFF) {
            s.tempoSum &= 0xFFFF;
            s.songTicksDue++;
        }
        s.wobbleSum += WOBBLE_STEP;
        if (s.wobbleSum > 0xFF) {
            s.wobbleSum &= 0xFF;
            s.wobbleTicksDue++;
        }
        for (const i of [0, 1] as const) {
            s.countdownSum[i] += COUNTDOWN_STEP;
            if (s.countdownSum[i] > 0xFF) {
                s.countdownSum[i] &= 0xFF;
                s.countdown[i] = Math.max(s.countdown[i] - 1, 0);
            }
        }
        s.toBiosClock--;
        if (s.toBiosClock === 0) {
            s.toBiosClock = 16; // the BIOS gets this one, and what is due now waits for the next
        } else {
            this.#work();
        }
    }

    #work(): void {
        const d = this.#core;
        const s = d.state;
        while (s.songTicksDue > 0 || s.wobbleTicksDue > 0) {
            if (s.songTicksDue > 0) {
                playSong(d);
                s.songTicksDue--;
            }
            if (s.wobbleTicksDue > 0) {
                if (!fade(d)) {
                    moveNotes(d);
                }
                s.wobbleTicks = (s.wobbleTicks + 1) & 0xFFFF;
                s.wobbleTicksDue--;
            }
        }
    }

    #stop(): void {
        this.#core.state.queuedSong = 0;
        stopSong(this.#core);
    }

    /** The song that plays, and the repeat flag * 256. */
    #status(): u16 {
        const s = this.#core.state;
        return s.song | (s.repeat << 8);
    }

    #segment(ah: number, ds: u16 | undefined): u16 {
        if (ds === undefined) {
            throw new Error(`function ${ah}h of the sound driver needs the segment of what DX points to`);
        }
        return ds;
    }

    /** 0:0 = no voice. */
    #effectVoice(i: u8, off: u16, seg: u16): void {
        if (i >= 2) {
            return;
        }
        const d = this.#core;
        const c = d.state.channels[MUSIC_CHANNELS + i]!;
        silence(d, c);
        if ((seg | off) === 0) {
            resetChannel(c);
            sendSilentLevels(d, c);
        } else {
            c.volume = 0;
            c.wobbleWanted = true;
            loadVoice(d, c, seg, off);
        }
    }

    /** The driver never releases the note by itself. */
    #effectNote(i: u8, note: u8): void {
        if (i >= 2 || note > 0x5F) {
            return;
        }
        const d = this.#core;
        const c = d.state.channels[MUSIC_CHANNELS + i]!;
        c.slideArmed = false;
        c.tied = false;
        c.sounding = false;
        playNote(d, c, note, 1);
        c.tied = false;
        if (c.keyOn) {
            d.event({ type: "effectStart", effect: effectOf(c), note });
        }
    }
}
