// Someone who plays, for tests of the live game: what is pressed when, and a real time that the test controls.
import assert from "node:assert/strict";
import { Fmdrv } from "../src/game/machine/fmdrv/driver.ts";
import { host } from "../src/game/machine/host.ts";
import { gameRow } from "../src/game/machine/vga.ts";
import { LiveHost } from "../src/game/machine/live_host.ts";
import { type Delays, type Input, type InputSource, LooksHere, mousePlace, type Sailing, type Sky } from "../src/game/shared/input_ring.ts";
import type { Timings } from "../src/game/shared/timings.ts";
import type { u16, u8 } from "../src/game/x86/int.ts";

interface Planned {
    readonly at: number;
    readonly input?: Input;
    readonly speed?: number;
    readonly steps?: number;
    /** The direction held from now on; 0 = none. */
    readonly held?: u16;
    /** Where the gamepad's stick points from now on (InputSource.stick); 0 = it doesn't. */
    readonly stick?: number;
    /** Where the player looks around from now on (InputSource.look); 0 = he doesn't. */
    readonly look?: number;
    /** The mouse goes to this place of the game's 640 x 400 pixels. `buttons`: from now on these are pressed (1 left, 2 right). */
    readonly mouse?: readonly [x: number, y: number, buttons?: u8];
}

/** A player and a real time that only passes while the Worker sleeps (plus `work` ms for every look at it). */
export class Player implements InputSource {
    public real = 0;
    public work = 0;
    public speed = 1;
    /** How many timer interrupts the game may go on at speed 0. */
    public steps = 0;
    public held: u16 = 0;
    public stick = 0;
    public look = 0;
    /** What the game has said last about the keys that look around with Shift (InputSource.looksHere). */
    public keysThatLook: LooksHere = LooksHere.none;
    /** What the game has said last about whether it sails (InputSource.sailing), and every change of it. */
    public isSailing = false;
    public readonly sailed: Sailing[] = [];
    /** What the game has said last about the sky at sea (InputSource.sky). */
    public skyNow: Sky | undefined;
    /** What the game has said last about the name keyboard (InputSource.typesName). */
    public isTypingName = false;
    /** What the game has said about its settings Graphics Delay and Sail Delay (InputSource.tellsDelays): every change. */
    public readonly delays: (Delays | undefined)[] = [];
    public mouseAt: number | undefined;
    /** Timers end only at multiples of this, as on Windows (15.625). 0: in time. */
    public timerStep = 0;
    /** The browser shows a picture so often, in milliseconds. 0: never. */
    public pictureEvery = 0;
    /** Real times of the sleeps and of publish(). */
    public readonly slept: number[] = [];
    public readonly published: number[] = [];
    /** How many of them were only to show that an earlier session is being played again. */
    public again = 0;
    public onPublish: (() => void) | undefined;
    /**
     * Option `ending_skip`: his answers to "Skip the ending?", one for each time, each after so many milliseconds in which the game stands still, as the page lets it. None left: he
     * doesn't answer.
     */
    public readonly skipAnswers: { readonly skip: boolean; readonly after: number }[] = [];
    /** How often the game has asked it. */
    public skipAsked = 0;
    #plan: Planned[] = [];
    #waiting: Input[] = [];

    public looksHere(keys: LooksHere): void {
        this.keysThatLook = keys;
    }

    public sailing(on: Sailing): void {
        this.isSailing = on === true;
        this.sailed.push(on);
    }

    public sky(now: Sky): void {
        this.skyNow = now;
    }

    public typesName(on: boolean): void {
        this.isTypingName = on;
    }

    public tellsDelays(now: Delays | undefined): void {
        this.delays.push(now);
    }

    public asksToSkip(asks: boolean): void {
        const answer = asks ? this.skipAnswers.shift() : undefined;
        this.skipAsked += asks ? 1 : 0;
        if (answer) {
            this.plan({ at: this.real, speed: 0 }, { at: this.real + answer.after, input: { skip: answer.skip }, speed: this.speed });
        }
    }

    /** Holds this direction, as the page reports it: the keyboard repeats it after half a second. */
    public hold(key: u16, from: number, to: number): this {
        this.plan({ at: from, input: { key }, held: key }, { at: to, held: 0 });
        for (let at = from + 500; at < to; at += 33) {
            this.plan({ at, input: { key, repeat: true } });
        }
        return this;
    }

    /** Moves the mouse there and presses the left button, or another one, for 0.2 s. */
    public click(at: number, x: number, y: number, button: u8 = 1): this {
        return this.plan({ at, mouse: [x, y] }, { at: at + 50, mouse: [x, y, button] }, { at: at + 250, mouse: [x, y, 0] });
    }

    /** What the player will do, at which real time. */
    public plan(...plan: Planned[]): this {
        this.#plan = [...this.#plan, ...plan].sort((a, b) => a.at - b.at);
        return this;
    }
    /** True if something has come that wakes a sleeping Worker: anything but a direction that only comes again because it is held (InputRing.send). */
    #arrive(): boolean {
        let any = false;
        while (this.#plan[0] && this.#plan[0].at <= this.real) {
            const planned = this.#plan.shift()!;
            any ||= !onlyRepeats(planned);
            const { input, speed, steps, held, stick, look, mouse } = planned;
            if (mouse) {
                const [x, y, buttons] = [mouse[0] as u16, gameRow(mouse[1]) as u16, mouse[2]];
                this.mouseAt = mousePlace(x, y);
                this.#waiting.push(...(buttons === undefined ? [] : [{ x, y, buttons }]));
            }
            this.#waiting.push(...(input ? [input] : []));
            this.speed = speed ?? this.speed;
            this.steps = steps ?? this.steps;
            this.held = held ?? this.held;
            this.stick = stick ?? this.stick;
            this.look = look ?? this.look;
        }
        return any;
    }

    public take(): Input | undefined {
        this.#arrive();
        return this.#waiting.shift();
    }
    public get waiting(): number {
        this.#arrive();
        return this.#waiting.length;
    }
    public get pictures(): number {
        return this.pictureEvery > 0 ? Math.floor(this.real / this.pictureEvery) : 0;
    }
    public takeStep(): boolean {
        return this.steps > 0 && this.steps-- > 0;
    }
    public wait(ms: number): boolean {
        this.slept.push(this.real);
        const next = this.#plan.find((planned) => !onlyRepeats(planned))?.at ?? Infinity;
        assert.ok(Math.min(next, ms) < Infinity, "sleeps forever");
        let end = this.real + Math.max(ms, 0.001); // a clock has a resolution
        if (this.timerStep > 0) {
            end = Math.ceil(end / this.timerStep) * this.timerStep;
        }
        if (this.pictureEvery > 0) {
            end = Math.min(end, (this.pictures + 1) * this.pictureEvery + 0.001);
        }
        this.real = Math.min(end, Math.max(next, this.real));
        return this.#arrive();
    }
}

/** A direction that the keyboard sends again because it is held, and nothing else: it doesn't wake the Worker. */
const onlyRepeats = ({ at: _, input, ...rest }: Planned): boolean =>
    input !== undefined && "key" in input && input.repeat === true && input.arrows === undefined && Object.keys(rest).length === 0;

export function start(player = new Player(), mouse = false, timings?: Timings): { player: Player; live: LiveHost; driver: Fmdrv } {
    const driver = new Fmdrv();
    const live = new LiveHost({
        sound: driver,
        input: player,
        publish: (again) => {
            if (again) {
                player.again++;
                return;
            }
            player.published.push(player.real);
            player.onPublish?.();
        },
        realTime: () => (player.real += player.work),
        mouse,
        ...(timings && { timings }),
    });
    host.attach(live);
    return { player, live, driver };
}
