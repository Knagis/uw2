// Finds out why something came late (shown by timing_strip.ts): the game's own work, its thread that wasn't woken in time, the page, or the keys. All times in
// milliseconds of Timings.now().
import type { KeyArrived, Step, Timing, Work } from "../game/shared/timings.ts";
import type { u16 } from "../game/x86/int.ts";

/** One picture of the browser. */
export interface Frame {
    readonly at: number;
    /** Since the one before. */
    readonly gap: number;
    /** What the page itself did in it. */
    readonly own: number;
}

/** A key on its way. */
export interface KeyTimes {
    /** When it was pressed, as the browser says. */
    readonly at: number;
    /** When the page heard of it. */
    readonly heard: number;
    readonly repeat: boolean;
    /** When the game's thread got it. */
    arrived?: number;
}

/** The direction that the player holds from this moment on; 0 = none. */
export interface Hold {
    readonly at: number;
    readonly direction: u16;
}

/** Something that the player may have noticed. */
export interface Hiccup {
    readonly at: number;
    until: number;
    readonly why: "game" | "thread" | "page" | "key" | "repeat";
    /** The window wasn't the one in use. Browsers give such a page less time, and nobody plays then. */
    readonly unfocused: boolean;
    readonly text: () => string;
}

/** From this moment on the window is the one in use, or not. */
export interface FocusChange {
    readonly at: number;
    readonly focused: boolean;
}

/** A step of the hero, or that he stood. */
export interface SeenStep extends Step {
    /** The player held a direction. */
    readonly held: boolean;
}

/** The log goes back this far. */
export const KEPT = 5000;
const HICCUPS_KEPT = 60_000;

/** The game makes 58 pictures a second, so it has so much time for each. */
export const ROOM = 17;
/** A thread that sleeps is rarely woken to the millisecond. From here on it can be seen. */
const LATE = 10;
/** More than two pictures of a screen with 60 a second. */
const LONG_FRAME = 35;
const LATE_KEY = 25;
/** When the window gets the focus again, the browser may need so long until everything runs as before. */
const RECOVERY = 500;
/** How long the hero takes for a step with animations on. */
const STEP = 133;

const ms = (value: number): string => (value < 9.95 ? value.toFixed(1) : value.toFixed(0));

export class TimingLog {
    public readonly works: Work[] = [];
    public readonly frames: Frame[] = [];
    public readonly keys: KeyTimes[] = [];
    public readonly steps: SeenStep[] = [];
    public readonly holds: Hold[] = [];
    public readonly focusChanges: FocusChange[] = [];
    public readonly hiccups: Hiccup[] = [];
    readonly #underWay = new Map<number, KeyTimes>();

    // ------------------------------------------------------------ what has happened
    /** `number`: InputRing.sent after it was sent. */
    public key(key: KeyTimes, number: number): void {
        this.keys.push(key);
        this.#underWay.set(number, key);
        if (key.heard - key.at > LATE_KEY) {
            this.#hiccup("key", key.at, key.heard, () => `the browser passed on a key ${ms(key.heard - key.at)} ms after it was pressed`);
        }
    }

    public hold(at: number, direction: u16): void {
        if (direction !== (this.holds.at(-1)?.direction ?? 0)) {
            this.holds.push({ at, direction });
        }
    }

    public focus(at: number, focused: boolean): void {
        this.focusChanges.push({ at, focused });
    }

    /** Was the window in use all this time, and for a moment before? */
    public hadFocus(from: number, to = from): boolean {
        return this.focusChanges.every(({ at, focused }, i) =>
            focused || at > to || (this.focusChanges[i + 1]?.at ?? Infinity) + RECOVERY < from);
    }

    public frame(frame: Frame): void {
        this.frames.push(frame);
        if (frame.gap > LONG_FRAME) {
            this.#hiccup("page", frame.at - frame.gap, frame.at, () => `the browser showed no new picture for ${ms(frame.gap)} ms`);
        }
    }

    public receive(timings: readonly Timing[]): void {
        for (const timing of timings) {
            switch (timing.kind) {
                case "work":
                    this.#work(timing);
                    break;
                case "key":
                    this.#arrived(timing);
                    break;
                case "step":
                    this.#step(timing);
            }
        }
    }

    #work(work: Work): void {
        this.works.push(work);
        const { at, game, show, late } = work, total = game + show;
        if (total > ROOM) {
            this.#hiccup("game", at, at + total, () => `the game worked ${ms(total)} ms on one tick: ${ms(game)} its own code, ${ms(show)} passing it on`);
        }
        if (late > LATE) {
            this.#hiccup("thread", at, at + total + late, () => `the game's thread was woken ${ms(late)} ms late: the PC or the browser was busy`);
        }
    }

    #arrived({ at, number }: KeyArrived): void {
        const key = this.#underWay.get(number);
        this.#underWay.delete(number);
        if (!key) {
            return; // sent before the log was opened
        }
        key.arrived = at;
        if (at - key.heard > LATE_KEY) {
            this.#hiccup("key", key.heard, at, () => `the game's thread took a key ${ms(at - key.heard)} ms after the page had it`);
        }
    }

    #step(step: Step): void {
        const held = (this.holds.findLast((hold) => hold.at < step.at)?.direction ?? 0) !== 0;
        this.steps.push({ ...step, held });
        if (held && !step.walks) {
            const before = this.hiccups.findLast(({ why }) => why === "repeat");
            if (before && this.steps.slice(0, -1).findLast((other) => other.at >= before.at && other.walks) === undefined) {
                before.until = step.at; // he still stands
            } else {
                const hiccup = this.#hiccup("repeat", step.at, step.at, () =>
                    `the hero stood for ${ms(hiccup.until - hiccup.at + STEP)} ms with an arrow key held: the keyboard hadn't sent it again yet`);
            }
        }
    }

    #hiccup(why: Hiccup["why"], at: number, until: number, text: () => string): Hiccup {
        const hiccup = { why, at, until, text, unfocused: !this.hadFocus(at, until) };
        this.hiccups.push(hiccup);
        return hiccup;
    }

    /** Forgets what is too old. */
    public forget(now: number): void {
        for (const list of [this.works, this.frames, this.keys, this.steps] as const) {
            dropBefore(list, now - KEPT);
        }
        dropBefore(this.hiccups, now - HICCUPS_KEPT);
        for (const list of [this.holds, this.focusChanges] as const) {
            list.splice(0, list.findLastIndex(({ at }) => at < now - 2 * KEPT)); // the last of the old ones still counts
        }
        for (const [number, key] of this.#underWay) {
            if (key.at < now - KEPT) {
                this.#underWay.delete(number);
            }
        }
    }

    // ------------------------------------------------------------ in words
    public summary(): string[] {
        const { works, frames, keys, steps } = this;
        const arrived = keys.filter((key) => key.arrived !== undefined && !key.repeat); // a key that comes again waits for the next picture (InputRing.send)
        const between = steps.slice(1).map((step, i) => (step.walks && steps[i]!.walks ? step.at - steps[i]!.at : undefined)).filter((gap) => gap !== undefined);
        return [
            `Game: ${range(works.map(({ game, show }) => game + show))} for a tick, there is room for ${ROOM}. Woken late by ${range(works.map(({ late }) => late))}`,
            `Page: ${range(frames.map(({ gap }) => gap))} from picture to picture. Its own work ${range(frames.map(({ own }) => own))}`,
            `Keys: ${range(keys.map(({ at, heard }) => heard - at))} to the page, ${range(arrived.map(({ heard, arrived: at }) => at! - heard))} on to the game. A step every ${range(between)}`,
        ];
    }
}

function dropBefore(list: { readonly at: number }[], at: number): void {
    const first = list.findIndex((entry) => entry.at >= at);
    list.splice(0, first < 0 ? list.length : first);
}

/** "0.3 ms (at most 4.1)" */
function range(values: readonly number[]): string {
    if (values.length === 0) {
        return "–";
    }
    return `${ms(values.reduce((sum, value) => sum + value, 0) / values.length)} ms (at most ${ms(Math.max(...values))})`;
}
