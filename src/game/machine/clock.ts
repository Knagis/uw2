// Time (decomp repo, docs/port/architecture.md 5.1). All clocks of the PC follow from one number, the virtual time. Only the
// devices move it, so the game sees the same times whenever it makes the same reads. The Pacer keeps it in step with the
// real time, which the game never sees.
import type { u32 } from "../x86/int.ts";

/** Virtual time is counted in clocks of the timer chip (PIT). */
export const CLOCKS_PER_SECOND = 1_193_182;
/** The sound driver sets the timer chip to one interrupt (IRQ0) every 4096 clocks: 291.3 a second. */
export const CLOCKS_PER_IRQ0 = 4096;

/** Every 16th interrupt goes on to the BIOS, beginning with the very first: 18.2 a second. The BIOS then calls INT 1Ch. */
const IRQ0_PER_BIOS_TICK = 16;
/** The BIOS counts from 0 again at midnight. */
const BIOS_TICKS_PER_DAY = 0x1800B0;
const CLOCKS_PER_BIOS_TICK = 0x10000;
/** The recordings start at noon, so this is the default here too. */
export const NOON = Math.trunc(12 * 3600 * CLOCKS_PER_SECOND / CLOCKS_PER_BIOS_TICK);

const FRAMES_PER_SECOND = 60;
/** The vertical retrace lasts 45 of the 525 lines of a frame. The frame begins with it. */
const RETRACE_LINES = 45;
const LINES = 525;

/**
 * How long a read takes, in clocks: the work the original does from one read to the next in its waiting loops, measured in
 * the emulator at 10.5 million instructions a second. Everything else the game does takes no time.
 */
export const READ_CLOCKS = {
    /** A menu waiting for a key: 125 instructions per round. Sets how fast the random numbers advance there. */
    key: 14,
    /** A timed wait: 20 instructions per round, 12 of them in the driver. */
    sound: 2,
    /** A question to the mouse driver: 63 instructions. A menu that waits asks two in each round. */
    mouse: 7,
    /** Reading a port: 8 instructions. */
    io: 1,
} as const;

export interface ClockState {
    now: number;
    irq0: number;
    startTicks: number;
    retraceReads: number;
}

export class Clock {
    #now = 0;
    #irq0 = 0;
    #startTicks: number;
    #retraceReads = 0;

    /** startTicks: BIOS ticks since midnight when the PC is switched on. */
    public constructor(startTicks = NOON) {
        this.#startTicks = startTicks;
    }

    /** Clocks since the start. Always a whole number. */
    public get now(): number {
        return this.#now;
    }
    /** Timer interrupts so far. */
    public get irq0(): number {
        return this.#irq0;
    }

    public advance(clocks: number): void {
        this.#now += clocks;
    }

    /** Skip the time until the next timer interrupt: until then nothing changes that a waiting program could see. */
    public skipToIrq0(): void {
        this.#now = Math.max(this.#now, (this.#irq0 + 1) * CLOCKS_PER_IRQ0);
    }

    /** True if a timer interrupt is due, and counts it. Call it until it returns false. */
    public takeIrq0(): boolean {
        if (this.#now < (this.#irq0 + 1) * CLOCKS_PER_IRQ0) {
            return false;
        }
        this.#irq0++;
        return true;
    }

    /** Is the interrupt just taken one that the BIOS gets? */
    public get atBiosTick(): boolean {
        return this.#irq0 % IRQ0_PER_BIOS_TICK === 1;
    }

    /** BIOS ticks since midnight. */
    public biosTicks(): u32 {
        const ticks = Math.ceil(this.#irq0 / IRQ0_PER_BIOS_TICK);
        return ((this.#startTicks + ticks) % BIOS_TICKS_PER_DAY) as u32;
    }

    /** Time of day in 1/100 s, from the BIOS ticks like DOS does it. */
    public dosTime(): u32 {
        return Math.trunc(this.biosTicks() * CLOCKS_PER_BIOS_TICK * 100 / CLOCKS_PER_SECOND) as u32;
    }

    /** Port 40h: the timer chip counts down to the next interrupt. Only the low byte. */
    public pitCounter(): u32 {
        return ((CLOCKS_PER_IRQ0 - 1 - this.#now % CLOCKS_PER_IRQ0) & 0xFF) as u32;
    }

    /** Port 61h: only its clock output, bit 5. */
    public port61(): u32 {
        return (this.#now % CLOCKS_PER_BIOS_TICK >= 0x8000 ? 0x20 : 0) as u32;
    }

    /** Port 3DAh: bit 3 (and 0) during the vertical retrace. Bit 0 also changes with every read. */
    public retraceStatus(): u32 {
        this.#retraceReads ^= 1;
        const inFrame = this.#now * FRAMES_PER_SECOND % CLOCKS_PER_SECOND;
        const retrace = inFrame * LINES < RETRACE_LINES * CLOCKS_PER_SECOND;
        return (this.#retraceReads | (retrace ? 9 : 0)) as u32;
    }

    public save(): ClockState {
        return { now: this.#now, irq0: this.#irq0, startTicks: this.#startTicks, retraceReads: this.#retraceReads };
    }
    public restore(state: ClockState): void {
        this.#now = state.now;
        this.#irq0 = state.irq0;
        this.#startTicks = state.startTicks;
        this.#retraceReads = state.retraceReads;
    }
}

/**
 * Keeps the virtual time in step with the real time. When the game is late, it is simply late: the lost time is never made up
 * in a burst. Nothing here is state of the game, so it isn't saved.
 */
export class Pacer {
    /** Small delays do even out: up to this many milliseconds. */
    static readonly #FORGIVEN = 50;

    readonly #realTime: () => number;
    #speed = 1;
    /** A moment in both times. Both run on from there. */
    #virtual = 0;
    #real: number;

    /** realTime: milliseconds, from any start. */
    public constructor(realTime: () => number) {
        this.#realTime = realTime;
        this.#real = realTime();
    }

    /** Virtual seconds per real second: 1 is the original, 0 stands still. */
    public get speed(): number {
        return this.#speed;
    }

    /** Both times continue from here at this speed. */
    public start(now: number, speed = this.#speed): void {
        this.#speed = speed;
        this.#virtual = now;
        this.#real = this.#realTime();
    }

    /** From now on at another speed. The game stays as many milliseconds ahead as it was, or the sound would get further behind it with every change. */
    public change(now: number, speed: number): void {
        const ahead = this.#speed === 0 ? 0 : this.aheadBy(now);
        this.start(now, speed);
        this.#real += ahead;
    }

    /** How many milliseconds the virtual time `now` is ahead of the real time. Zero or less: no reason to wait. */
    public aheadBy(now: number): number {
        if (this.#speed === 0) {
            return Infinity;
        }
        const ahead = (now - this.#virtual) * 1000 / (CLOCKS_PER_SECOND * this.#speed) - (this.#realTime() - this.#real);
        if (ahead < -Pacer.#FORGIVEN) {
            this.start(now);
            return 0;
        }
        return ahead;
    }
}
