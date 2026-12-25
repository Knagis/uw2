// Plays what the game sends: brings every write to the sound chip at its moment, lets the backends make the sound in between, and
// mixes it. Runs in the audio thread (worklet.ts), but knows nothing about browsers.
//
// The game stamps the writes with its timer interrupts, 291.3 a second. Interrupt n is played at frame
// trunc(n * frames per interrupt) + shift. The shift is a whole number of frames, so however the game's batches arrive, the
// samples are those of one chip played offline, only later (test/audio.test.ts).
import type { AudioBackend } from "../game/machine/audio.ts";
import { CLOCKS_PER_IRQ0, CLOCKS_PER_SECOND } from "../game/machine/clock.ts";
import type { AudioBatch } from "../game/shared/audio_link.ts";

/** The game sends a batch with every picture. In seconds, like all of these. */
const PICTURE = 1 / 60;
/**
 * How long a batch lies here before its first write is due: the spare time, for delays on the way and because the browser asks for
 * sound in bursts of 10 ms and more. This much when the sound starts...
 */
const SPARE_AT_START = 0.04;
/** ... and this much when the sound has to be shifted. */
const SPARE = 0.02;
/**
 * If it was always at least this much more than SPARE for so long, the sound is shifted back. Only then, because a shift can be heard
 * and a little more delay can't.
 */
const SPARE_TOO_MUCH = 0.04;
const SPARE_CHECKED = 5;
/** At more than this, the sound stood still while the game went on. */
const SPARE_MOST = 0.12;
/** Without news from the game the last notes sound on for this long, then it counts as stopped. */
const PATIENCE = 0.5;
/** A change of volume from silent to full. At once it would click. */
const FADE = 0.02;
/** Above this speed the music is only noise, so it is silent. */
const FASTEST_MUSIC = 2;

/**
 * Frames that every write takes. The original's driver reads a port 27 times after each one, because the chip needs that time: about
 * one frame. It is heard: many notes begin in the same interrupt in which the last one ends, and only if the chip sees the key go up
 * in between, the new note gets its attack (decomp repo, docs/re/sound.md, Nuked-OPL3 cross-check).
 */
const WRITE_FRAMES = 1;

/** Writes waiting for their moment. A busy song has about 10. */
const ROOM = 4096;

const LOUDEST = 32767 / 32768;

export interface Volumes {
    /** 0 = silent, 1 = full: what the samples are multiplied by. */
    readonly music: number;
    readonly effects: number;
}

/** For tests and for the curious. Everything counts from the last question. */
export interface PlayerStats {
    frames: number;
    batches: number;
    /** Writes that came after their moment. They are played as soon as possible. */
    late: number;
    /** How often the sound had to be shifted, because writes came too late or much too early. */
    shifts: number;
    /** The shortest spare time of a batch in milliseconds. */
    leastSpare: number;
    /** The longest time in milliseconds from the arrival of a batch until all of it was played. */
    longestDelay: number;
    /** Largest sample, 1 = the most that is possible. */
    peak: number;
}

const noStats = (): PlayerStats => ({ frames: 0, batches: 0, late: 0, shifts: 0, leastSpare: Infinity, longestDelay: 0, peak: 0 });

/** A volume that changes smoothly. */
class Fader {
    #value = 0;
    public target = 0;
    readonly #step: number;

    public constructor(step: number) {
        this.#step = step;
    }

    public get silent(): boolean {
        return this.#value === 0 && this.target === 0;
    }

    /** The volume of the next sample. */
    public next(): number {
        if (this.#value !== this.target) {
            const missing = this.target - this.#value;
            this.#value = Math.abs(missing) <= this.#step ? this.target : this.#value + Math.sign(missing) * this.#step;
        }
        return this.#value;
    }
}

export class Player {
    readonly #backends: readonly AudioBackend[];
    readonly #rate: number;
    #volumes: Volumes = { music: 1, effects: 1 };
    readonly #musicFader: Fader;
    readonly #effectsFader: Fader;
    #music = new Float32Array(128);
    #effects = new Float32Array(128);

    /** Frames played so far. */
    #frame = 0;
    #speed = 1;
    #musicSpeed = 1;
    #framesPerInterrupt: number;
    #shift = 0;
    /** Timer interrupts up to the last batch. */
    #received = 0;
    /** The least spare time, in frames, since the frame #checkedFrom. */
    #leastSpare = Infinity;
    #checkedFrom = 0;
    /** The sound stops at this frame if the game sends nothing more. */
    #end = 0;

    // The waiting writes, in a ring. The counters only grow.
    readonly #times = new Float64Array(ROOM);
    readonly #writes = new Uint32Array(ROOM);
    #added = 0;
    #taken = 0;
    /** The chip is busy with the last write until this frame. */
    #nextWrite = 0;

    #stats = noStats();

    public constructor(rate: number, backends: readonly AudioBackend[]) {
        this.#rate = rate;
        this.#backends = backends;
        this.#framesPerInterrupt = rate * CLOCKS_PER_IRQ0 / CLOCKS_PER_SECOND;
        this.#musicFader = new Fader(1 / (FADE * rate));
        this.#effectsFader = new Fader(1 / (FADE * rate));
    }

    public setVolumes(volumes: Volumes): void {
        this.#volumes = volumes;
    }

    /** These channels of the sound driver can't be heard until the next call. */
    public mute(channels: readonly number[]): void {
        for (const backend of this.#backends) {
            backend.mute?.(channels);
        }
    }

    public takeStats(): PlayerStats {
        const stats = this.#stats;
        this.#stats = noStats();
        return stats;
    }

    /** The frame at which this interrupt is played. */
    #frameOf(interrupts: number): number {
        return Math.trunc(interrupts * this.#framesPerInterrupt) + this.#shift;
    }

    public receive({ interrupts, speed, musicSpeed, writes, registers }: AudioBatch): void {
        if (registers) {
            this.#taken = this.#added;
            for (const backend of this.#backends) {
                backend.restore(interrupts, registers);
            }
            this.#received = interrupts;
            this.#shiftTo(SPARE_AT_START + PICTURE); // the next batch comes in a picture's time
        } else {
            this.#keepInTime(writes);
        }
        this.#stats.batches++;
        this.#stats.longestDelay = Math.max(this.#stats.longestDelay, this.#milliseconds(this.#frameOf(interrupts) - this.#frame));

        for (let i = 0; i < writes.length; i += 2) {
            if (this.#added - this.#taken === ROOM) {
                this.#playNext();
            }
            this.#times[this.#added % ROOM] = writes[i]!;
            this.#writes[this.#added % ROOM] = writes[i + 1]!;
            this.#added++;
        }
        this.#received = interrupts;
        this.#setSpeed(speed);
        this.#musicSpeed = musicSpeed;
        this.#end = this.#frameOf(interrupts) + (speed === 0 ? 0 : PATIENCE * this.#rate);
    }

    readonly #milliseconds = (frames: number): number => frames * 1000 / this.#rate;

    /** Frames from now until something that comes right after the last batch is due. */
    get #spare(): number {
        return this.#frameOf(this.#received) - this.#frame;
    }

    /** Shifts the sound so that a batch that arrives now has this much spare time. */
    #shiftTo(seconds: number): void {
        this.#shift += Math.round(seconds * this.#rate) - this.#spare;
        this.#leastSpare = Infinity;
        this.#checkedFrom = this.#frame;
    }

    /** Looks at how early the batch with these writes has come, and shifts the sound if necessary. */
    #keepInTime(writes: Uint32Array): void {
        const spare = this.#spare;
        if (spare < 0 || spare > SPARE_MOST * this.#rate) {
            if (this.#speed !== 0) { // else it was a pause
                this.#stats.late += this.#countLate(writes);
                this.#stats.shifts++;
            }
            this.#shiftTo(SPARE);
            return;
        }
        this.#stats.leastSpare = Math.min(this.#stats.leastSpare, this.#milliseconds(spare));
        this.#leastSpare = Math.min(this.#leastSpare, spare);
        if (this.#frame - this.#checkedFrom > SPARE_CHECKED * this.#rate) {
            const tooMuch = this.#leastSpare - SPARE * this.#rate;
            if (tooMuch > SPARE_TOO_MUCH * this.#rate) {
                this.#shift -= Math.round(tooMuch);
                this.#stats.shifts++;
            }
            this.#leastSpare = Infinity;
            this.#checkedFrom = this.#frame;
        }
    }

    /** The new speed counts from the end of the last batch on; that moment stays. */
    #setSpeed(speed: number): void {
        if (speed !== this.#speed && speed !== 0) {
            const frame = this.#frameOf(this.#received);
            this.#framesPerInterrupt = this.#rate * CLOCKS_PER_IRQ0 / (CLOCKS_PER_SECOND * speed);
            this.#shift += frame - this.#frameOf(this.#received);
        }
        this.#speed = speed;
    }

    #countLate(writes: Uint32Array): number {
        let late = 0;
        while (2 * late < writes.length && this.#frameOf(writes[2 * late]!) < this.#frame) {
            late++;
        }
        return late;
    }

    /** Fills `out` with the next samples. */
    public play(out: Float32Array): void {
        const sounds = this.#frame < this.#end;
        this.#musicFader.target = sounds && this.#musicSpeed <= FASTEST_MUSIC ? this.#volumes.music : 0;
        this.#effectsFader.target = sounds ? this.#volumes.effects : 0;
        if (sounds || !this.#musicFader.silent || !this.#effectsFader.silent) {
            this.#render(out.length);
            this.#mix(out);
        } else {
            out.fill(0); // the chips stand still too, and go on from here later
        }
        this.#frame += out.length;
        this.#stats.frames += out.length;
    }

    #render(length: number): void {
        if (this.#music.length !== length) {
            this.#music = new Float32Array(length);
            this.#effects = new Float32Array(length);
        }
        this.#music.fill(0);
        this.#effects.fill(0);
        let from = 0;
        while (from < length) {
            const to = Math.min(this.#playDue(this.#frame + from) - this.#frame, length);
            for (const backend of this.#backends) {
                backend.render(this.#music, this.#effects, from, to);
            }
            from = to;
        }
    }

    /** Plays the writes that are due at this frame. Returns the frame of the next one. */
    #playDue(frame: number): number {
        while (this.#taken < this.#added) {
            const due = Math.max(this.#frameOf(this.#times[this.#taken % ROOM]!), this.#nextWrite);
            if (due > frame) {
                return due;
            }
            this.#playNext();
            this.#nextWrite = frame + WRITE_FRAMES;
        }
        return Infinity;
    }

    #playNext(): void {
        const interrupts = this.#times[this.#taken % ROOM]!;
        const write = this.#writes[this.#taken % ROOM]!;
        this.#taken++;
        for (const backend of this.#backends) {
            backend.write(interrupts, write >> 8, write & 0xFF);
        }
    }

    #mix(out: Float32Array): void {
        let peak = this.#stats.peak;
        for (let i = 0; i < out.length; i++) {
            const sum = this.#music[i]! * this.#musicFader.next() + this.#effects[i]! * this.#effectsFader.next();
            const sample = Math.min(Math.max(sum, -1), LOUDEST); // like the one chip of the PC (nuked_opl3.ts)
            out[i] = sample;
            peak = Math.max(peak, Math.abs(sample));
        }
        this.#stats.peak = peak;
    }
}
