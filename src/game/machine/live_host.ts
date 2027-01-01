// The outside world of a game that someone plays: the keys come from the page, and time passes. Runs in the Worker.
//
// The game has no moment at which it gives up control, so everything happens inside its reads: time moves on, timer interrupts
// that have come due run, new input arrives, and when the game is ahead of the real time, the Worker sleeps. What the game
// gets depends only on its own reads and on when the input arrived, never on the real time. So the log of the inputs is
// enough to play the same session again.
import { delays_now, set_delays } from "../main_exe/delays.ts";
import { opt, type OptionId, setOption } from "../main_exe/options.ts";
import { Arrow, arrowsToward, isArrow, keyOf } from "../shared/arrows.ts";
import { type Delays, ELSEWHERE, type Input, type InputSource, LET_GO, LooksHere, mousePlace, placeOf, type Sailing, type Sky, stickOf } from "../shared/input_ring.ts";
import { Timings } from "../shared/timings.ts";
import type { u16, u32, u8 } from "../x86/int.ts";
import { Clock, CLOCKS_PER_SECOND, type ClockState, Pacer, READ_CLOCKS } from "./clock.ts";
import { EndingSkipped } from "./exit.ts";
import { type Device, host, Io, type MouseAnswer } from "./host.ts";
import { InputLog, type LoggedInput, type PackedInputs, unpack } from "./input_log.ts";
import { KeyBuffer } from "./kbd.ts";
import { ram } from "./mem.ts";
import { Mouse, type MouseState } from "./mouse.ts";
import { least_speed } from "./pace.ts";
import { runningProgram } from "./programs.ts";
import type { SoundDriver } from "./sound_driver.ts";

/**
 * The game may be this many milliseconds ahead of the real time before the Worker sleeps. It looks at every timer interrupt
 * (3.4 ms), so it sleeps at the fifth: 58 times a second, with a new picture each time.
 */
const AHEAD_MS = 14;
/** If the browser shows its pictures at least this often, they wake the game (50 a second, with a little tolerance). Else only its own timer does. */
const RARE_PICTURES_MS = 21;
/** The game makes a picture for every one of the browser, or for every second, third ... if they come faster than this. */
const FAST_PICTURES_MS = 13;
/** A picture at least this often, if the PC is too slow for any sleep. */
const FRAME_MS = 1000 / 60;
/** While an earlier session is played again: a picture so often, because all of it can take some seconds. */
const AGAIN_MS = 100;

/** Automatic saves are so many milliseconds apart at least. */
const SAVE_EVERY_MS = 5 * 60_000;
/** The game looks at the real time 58 times a second. More than this from one look to the next: the PC was asleep. */
const LONGEST_LOOK_MS = 1000;

const OPTIONS = Object.keys(opt) as OptionId[];

/** Nothing in the game asks so many times in a row where the mouse is, unless it waits for a button to be released. */
const WAITS_FOR_RELEASE = 8;

const seconds = (n: number): number => Math.trunc(n * CLOCKS_PER_SECOND);
/**
 * A mouse button stays down at least so long, and up before anything else happens, in clocks. The streets look at the mouse 7 times a second, and a trackpad or a finger clicks in 10 ms: the game
 * would never notice. And when it has noticed the release, it may ask where that was.
 */
const CLICK_LASTS = seconds(0.2), RELEASE_LASTS = seconds(0.05);
/** The pointer stays so long where a button was pressed, and with the button still pressed where it's released: a finger is quick, and the game shall see where it took hold of something and where it let go. */
const PLACE_LASTS = seconds(0.01);
/**
 * So many inputs are the release of a button and two more clicks. If more than that wait behind a click, the player clicks faster than the game can follow, and it's left out: or the game would go on
 * with them when he has stopped. Three quick ones always count.
 */
const TWO_CLICKS_MORE = 5;
/** Option `click_one_step`: a button that is held for so many milliseconds of real time is more than a click or a tap, and the hero walks on. */
const WALKS_ON_MS = 250;
/** After forgetClicks: a click that comes at most so many milliseconds of real time after the last one goes on with it. */
const GOES_ON_MS = 400;
/** A pointer that has gone so many pixels with a button pressed drags something. */
const DRAGS_FROM = 8;
/** A list goes on while the mouse holds an arrow of its scroll bar: for the first time after so many clocks, then this often. See Device.scrolled. */
const SCROLLS_AFTER = seconds(0.35), SCROLLS_EVERY = seconds(0.033);
/** The stick walks straight while it is at most so far from an axis: tan 15°. */
const NEAR_AXIS = 0.268;
/** Looking around: steps of the view per second with the stick pushed as far as it goes, and at least. */
const LOOK_FASTEST = 16, LOOK_SLOWEST = 3;

/** Option `ending_skip`: these ask "Skip the ending?" during END.EXE. */
const ESC = 0x011B, RIGHT: u8 = 2;

/** Where the original puts the pointer at its start: the last pixel. It is there as long as the mouse isn't over the picture. */
const RESTING: { readonly x: u16; readonly y: u16 } = { x: 639, y: 439 };

/** The sound driver has its own state, and so has the palette cycle that uses INT 1Ch: whoever restores them sets host.int1c. */
export interface LiveState {
    clock: ClockState;
    keys: u16[];
    reads: number;
    /** The last read, if it was a question to the sound driver, and the answer. */
    asked: number;
    answer: u16;
    arrows: u8;
    /** See Device.diagonal. */
    diagonal?: u8;
    /** Undefined: there is no mouse driver. */
    mouse?: MouseState;
    /** When a mouse button went down the last time, in clocks. */
    pressedAt?: number;
    /** The time for an automatic save has come. */
    saveDue: boolean;
    /** The options that are on. */
    options: OptionId[];
}

export interface LiveSetup {
    readonly sound: SoundDriver;
    readonly input: InputSource;
    /**
     * Shows the player what the game has done so far: screen and sound. Called about 60 times a second, before every sleep, and at
     * speed 0 with everything new in `input`, because the page may have asked for something. `again`: an earlier session is being played
     * again at full speed. That is only to be seen, not to be heard.
     */
    readonly publish: (again: boolean) => void;
    /** Real time in milliseconds. */
    readonly realTime?: () => number;
    /** BIOS ticks since midnight at the start. */
    readonly startTicks?: number;
    /** Is there a mouse? Then `input` says where it is. Without one the game works with the keyboard alone, and YES / NO is elsewhere on the screen. A restored game keeps what it had. */
    readonly mouse?: boolean;
    /** Writes down how long everything took. */
    readonly timings?: Timings;
}

interface Again {
    readonly inputs: readonly LoggedInput[];
    next: number;
    readonly until: number;
    readonly done: (() => void) | undefined;
}

export class LiveHost implements Device {
    readonly #sound: SoundDriver;
    readonly #input: InputSource;
    readonly #publish: (again: boolean) => void;
    readonly #realTime: () => number;
    readonly #clock: Clock;
    readonly #pacer: Pacer;
    readonly #keys = new KeyBuffer();
    #mouse: Mouse | undefined;
    /** The last `mouseAt` of the input that the game got. */
    #mouseAt: number | undefined;
    /** When the player pressed the last button, and the clock before which the game gets nothing new. */
    #pressedAt = -Infinity;
    #busyUntil = 0;
    /** Where that was, as `mouseAt`. */
    #pressedPlace = ELSEWHERE;
    /** What the game gets next may have come while a click had to last: that is no delay to speak of. */
    #waited = false;
    /** A button that was released too early for the game: it and everything behind it waits. */
    #early: Input | undefined;
    /** So many questions about the mouse in a row had the same answer, with a button pressed. */
    #held = 0;
    /** The button that is pressed makes something go on again and again (scrolled). */
    #scrolls = false;
    /** Since forgetClicks: the player may still go on clicking as before. */
    #forgets = false;
    /** So many of the inputs that wait are older than that. */
    #old = 0;
    /** A button that the player has pressed and the game doesn't know of: it has left that out. Until he releases it. */
    #leftOut: Extract<Input, { readonly x: u16 }> | undefined;
    /** When he pressed one the last time, in real time. */
    #clickedAt = -Infinity;
    /**
     * A click in the streets is a step: what the game sees of the button the first time that it looks for a key there decides whether the hero takes one (`takes`). So each step has that look
     * before it (`looks`: it's still to come), and once the hero has gone a step with this button (`stepped`) a click needn't last longer.
     */
    readonly #step = { looks: false, takes: false, stepped: false };
    /** Option `click_one_step`: this button is held, but the game doesn't see it until the hero may walk on. 0: none. */
    #rests: u8 = 0;
    /** Reads so far, those of interrupt handlers not counted. */
    #reads = 0;
    #asked = -1;
    #answer: u16 = 0;
    #inInterrupt = false;
    readonly #log = new InputLog();
    /** While an earlier session is played again: its inputs, the number of the next one, and its last read. */
    #again: Again | undefined;
    /** Real time of the last publish(), or of the end of the sleep after it. */
    #published = -Infinity;
    readonly #timings: Timings | undefined;
    /** The browser's pictures so far. */
    #pictures = 0;
    /** When the Worker woke up for what it does now, in the time of Timings. */
    #woke = Timings.now();
    /** The hero has finished a step: a direction that is held counts at the next read. */
    #stepDone = false;
    /** Where the hero is, if no other key was pressed since: there a key that comes again because it's held means nothing new. */
    #goesOn: "walking" | "sailing" | undefined;
    /** See Device. */
    #arrows: u8 = 0;
    #diagonal: u8 = 0;
    /**
     * While the hero walks by the stick: how far his steps across are ahead of the line along which it points, in steps; one is taken when this has come to half a step. Not in LiveState: what it
     * makes is logged.
     */
    #across = 0;
    /** See Device. Not in LiveState: there is no moment to go on from while somebody chooses a number. */
    #arrowIsHeld = false;
    /** See Device. While it's false: how long the game has run since, in real milliseconds, and when that was counted last. */
    #saveDue = true;
    #played = 0;
    #countedAt = 0;
    /** See Device.wheel: notches that the game hasn't taken yet, and whether it wants them now. Not in LiveState: no snapshot is taken where the game waits for them. */
    #wheel = 0;
    #wantsWheel = false;
    /**
     * See Device.look: steps that the game hasn't taken yet, whether the player looks around, and when the last step was made, in clocks. Not in LiveState: no snapshot is taken while he looks, and
     * he has let go when the game goes on.
     */
    readonly #looks: u8[] = [];
    #looking = false;
    #lookedAt = 0;
    /** See Device.looksHere: what the page was told last. */
    #looksHere: LooksHere = LooksHere.none;
    /** See Device.sailing: what the page was told last. */
    #sailing: Sailing = false;
    /** See Device.typesName: what the page was told last. */
    #typesName = false;
    /** See InputSource.tellsDelays: what the page was told last. */
    #delays: Delays | undefined;
    /** Option `ending_skip`: the page asks "Skip the ending?" until the answer comes. Not in LiveState: no snapshot is taken in END.EXE. */
    #asksToSkip = false;
    /** The right button has asked it: until it is released, the game doesn't get it. */
    #rightAsked = false;
    /** The answer was Yes, and END.EXE ends now (launcher.ts): no more questions until another program runs. */
    #skipped = false;
    /** Does the game stand still by itself, because the player wants it to? That time doesn't count for the automatic saves. */
    public timeStands: () => boolean = () => false;

    public constructor(setup: LiveSetup) {
        this.#sound = setup.sound;
        this.#input = setup.input;
        this.#publish = (again) => {
            this.#tellDelays();
            setup.publish(again);
        };
        this.#realTime = setup.realTime ?? (() => performance.now());
        this.#timings = setup.timings;
        this.#clock = new Clock(setup.startTicks);
        this.#mouse = setup.mouse ? new Mouse() : undefined;
        this.#pacer = new Pacer(this.#realTime);
    }

    /** Virtual time, in clocks of the timer chip. */
    public get now(): number {
        return this.#clock.now;
    }
    /** Timer interrupts so far. The sound driver's writes are stamped with it. */
    public get irq0(): number {
        return this.#clock.irq0;
    }
    public get reads(): number {
        return this.#reads;
    }
    public get arrows(): u8 {
        return this.#arrows;
    }
    public get pressed(): { readonly x: u16; readonly y: u16 } | undefined {
        return this.#mouse?.pressed;
    }
    public forgetClicks(): void {
        this.#forgets = this.#again === undefined;
        this.#old = this.#input.waiting ?? 0;
    }
    public get arrowIsHeld(): boolean {
        return this.#arrowIsHeld;
    }
    public get diagonal(): u8 {
        return this.#diagonal;
    }
    public get saveDue(): boolean {
        return this.#saveDue;
    }
    public wheel(wanted: boolean): number {
        const notches = this.#wheel;
        this.#wheel = 0;
        this.#wantsWheel = wanted;
        return notches;
    }
    public look(rate: u8 = 100): u8 {
        this.#read(0); // what it makes is logged at a read of its own, after the moment of a snapshot, and comes at the same read when the game is played again
        this.#asked = -1;
        if (this.#again === undefined && this.#looks.length === 0) {
            this.#lookOn(rate);
        }
        return this.#looks.shift() ?? 0;
    }

    public looksHere(keys: LooksHere): void {
        if (keys !== this.#looksHere) {
            this.#looksHere = keys;
            this.#input.looksHere?.(keys);
        }
    }

    public sailing(on: Sailing): void {
        if (on !== this.#sailing && !(on === "covered" && this.#sailing === false)) { // a window somewhere else, or after something has taken the place of the view
            if (on === true && this.#sailing === "covered") {
                this.forgetClicks(); // those meant for a talk mustn't steer
            }
            this.#sailing = on;
            this.#input.sailing?.(on);
        }
    }

    public sky(now: Sky): void {
        this.#input.sky?.(now);
    }

    public typesName(on: boolean): void {
        if (on !== this.#typesName) {
            this.#typesName = on;
            this.#input.typesName?.(on);
        }
    }

    /** The player can change them in the game, too, and another saved game has its own. */
    #tellDelays(): void {
        const now = delays_now();
        if (now?.graphics !== this.#delays?.graphics || now?.sail !== this.#delays?.sail) {
            this.#delays = now;
            this.#input.tellsDelays?.(now);
        }
    }

    /** The next step of the view, if the player looks around and it is time for it, or LET_GO. `rate`: see Device.look. */
    #lookOn(rate: u8): void {
        const word = this.#input.look ?? 0;
        if (word === 0) {
            if (this.#looking) {
                this.#looking = false;
                this.#apply({ look: LET_GO });
            }
            return;
        }
        const [right, down] = stickOf(word), far = Math.max(Math.abs(right), Math.abs(down)) / 127;
        const every = seconds(100 / (rate * Math.max(LOOK_FASTEST * far, LOOK_SLOWEST)));
        if (this.#looking && this.#clock.now < this.#lookedAt + every) {
            return;
        }
        this.#looking = true;
        this.#lookedAt = this.#clock.now;
        this.#apply({ look: arrowsToward(right, down) });
    }

    public setSaveDue(due: boolean): void {
        this.#saveDue = due;
        this.#played = 0;
        this.#countedAt = this.#realTime();
    }
    /** How long the game has run since the last automatic save, in milliseconds of the player's time, whatever its speed was. Not in LiveState, because it isn't the same when the game is played again. */
    public get played(): number {
        return this.#played;
    }
    public set played(ms: number) {
        this.#played = ms;
    }
    /** All inputs of this session. */
    public get log(): readonly LoggedInput[] {
        return unpack(this.#log.after());
    }
    /** Those that the game got after this read. */
    public inputsAfter(read: number): PackedInputs {
        return this.#log.after(read);
    }
    /** Virtual seconds per real second now: what the player wants, or more while the game hurries. 0 stands still. */
    public get speed(): number {
        const { speed } = this.#input;
        return speed === 0 ? 0 : Math.max(speed, least_speed);
    }
    /** Is an earlier session being played again now? */
    public get playsAgain(): boolean {
        return this.#again !== undefined;
    }
    /** Real time in milliseconds since the game woke up from its last sleep: in `publish`, how long it has worked on this picture. */
    public get awakeFor(): number {
        return this.#realTime() - this.#published;
    }

    /**
     * Call it where the hero has finished a step and the game looks for the next key. If the player holds a direction, the game gets that key now. The PC's
     * keyboard sends a held key again only after half a second, so without this the hero would stand still after his first step.
     */
    public stepDone(): void {
        this.#stepDone = this.#again === undefined; // else the key is among the inputs of the earlier session
        const step = this.#step;
        step.stepped ||= step.takes;
        step.takes = false;
        step.looks = true;
    }

    /** Call it where the game looks for a key at sea. A heading stays until the next key, so a held key needn't come again. */
    public sailsOn(): void {
        this.#goesOn = "sailing";
    }

    // ------------------------------------------------------------ the game's reads
    public key(ah: u8): u16 {
        this.#read(READ_CLOCKS.key);
        this.#tellMovement();
        this.#asked = -1;
        this.#held = 0;
        switch (ah) {
            case 0: {
                let key = this.#keys.take();
                while (key === undefined) {
                    this.#waitForInterrupt();
                    this.#tellMovement();
                    key = this.#keys.take();
                }
                return key;
            }
            case 1:
                return this.#keys.peek();
            case 2:
                return ram.rd8(0x40, 0x17);
            default:
                throw new Error(`INT 16h AH=${ah.toString(16)} is not supported`);
        }
    }

    public sound(ax: u16, bx: u16, dx: u16, ds: u16): u16 {
        // The same question again, and nothing else in between: the game is waiting for the answer to change
        const waiting = ax === this.#asked && isBusy(ax, this.#answer);
        if (waiting) {
            this.#clock.skipToIrq0();
        }
        this.#read(waiting ? 0 : READ_CLOCKS.sound);
        this.#tellMovement();
        this.#held = 0;
        this.#asked = ax;
        this.#answer = this.#sound.call(ax, bx, dx, ds);
        return this.#answer;
    }

    public busy(clocks: number): void {
        this.#clock.advance(clocks);
        this.#runInterrupts();
    }

    public get hasMouse(): boolean {
        return this.#mouse !== undefined;
    }

    public mouse(ax: u16, cx: u16, dx: u16): MouseAnswer {
        const mouse = this.#mouse!, { x, y, buttons } = mouse;
        if (this.#held >= WAITS_FOR_RELEASE) {
            this.#clock.skipToIrq0();
        }
        this.#read(this.#held >= WAITS_FOR_RELEASE ? 0 : READ_CLOCKS.mouse);
        this.#tellMovement();
        this.#asked = -1;
        if (ax === 0x03 && this.#step.looks) {
            this.#step.looks = false;
            this.#step.takes = mouse.buttons !== 0;
        }
        this.#held = ax === 0x03 && buttons !== 0 && mouse.x === x && mouse.y === y && mouse.buttons === buttons ? this.#held + 1 : 0;
        return mouse.answer(ax, cx, dx);
    }

    public scrolled(): void {
        const now = this.#clock.now, first = this.#pressedAt + SCROLLS_AFTER;
        const until = now < first ? first : now + SCROLLS_EVERY;
        while (this.#clock.now < until && this.#mouse && this.#mouse.buttons !== 0) {
            this.#toInterrupt();
        }
        this.#held = 0; // it doesn't only wait for the button
        this.#scrolls = true;
    }

    public io(what: Io): u32 {
        if (!this.#inInterrupt) {
            this.#read(READ_CLOCKS.io);
            this.#asked = -1;
        }
        switch (what) {
            case Io.retrace:
                return this.#clock.retraceStatus();
            case Io.pit:
                return this.#clock.pitCounter();
            case Io.port61:
                return this.#clock.port61();
            case Io.biosTicks:
                return this.#clock.biosTicks();
            case Io.dosTime:
                return this.#clock.dosTime();
        }
    }

    // ------------------------------------------------------------ what happens during a read
    #read(clocks: number): void {
        if (this.#inInterrupt) {
            throw new Error("an interrupt handler may only read ports");
        }
        this.#reads++;
        if (this.#skipped && runningProgram() !== "END") {
            this.#skipped = false;
        }
        this.#clock.advance(clocks);
        this.#runInterrupts();
        this.#receive();
    }

    /** The game's function for the mouse runs before the question is answered: see `mouseMoved` in host.ts. */
    #tellMovement(): void {
        if (this.#mouse?.takeNews()) {
            host.mouseMoved?.(this.#mouse.x, this.#mouse.y);
        }
    }

    #waitForInterrupt(): void {
        if (this.#again && this.#again.next === this.#again.inputs.length) {
            throw new Error("the game waits for a key that the earlier session doesn't have: it is a different game");
        }
        this.#toInterrupt();
    }

    /** Nothing happens until the next timer interrupt. */
    #toInterrupt(): void {
        this.#clock.skipToIrq0();
        this.#runInterrupts();
        this.#receive();
    }

    /** The timer interrupts that have come due, and then a look at the real time. */
    #runInterrupts(): void {
        let any = false;
        while (this.#clock.takeIrq0()) {
            any = true;
            this.#sound.irq0();
            if (this.#clock.atBiosTick && host.int1c) {
                this.#inInterrupt = true;
                try {
                    host.int1c();
                } finally {
                    this.#inInterrupt = false;
                }
            }
        }
        if (any && !this.#again) {
            this.#pace();
        } else if (any && this.#realTime() - this.#published > AGAIN_MS) {
            this.#publish(true);
            this.#published = this.#realTime();
        }
    }

    /**
     * Sleeps if the game is ahead by about a picture, until the real time has caught up, or the player does something. If the browser shows pictures often enough,
     * the game stays ahead by one or more whole pictures and wakes up with the browser's: so each of its own is ready when the next one is shown.
     */
    #pace(): void {
        this.#countPlayed();
        const changes = this.speed !== this.#pacer.speed; // then publish at once: for the sound the new speed counts from there on
        let ahead = this.#aheadBy();
        const every = this.#pictureEvery();
        const sleep = ahead > (every > 0 ? Math.ceil(FAST_PICTURES_MS / every) * every : AHEAD_MS);
        if (!sleep && !changes && this.#realTime() - this.#published < Math.max(FRAME_MS, every)) {
            return;
        }
        const worked = Timings.now();
        this.#publish(false);
        const shown = Timings.now();
        let woken = false;
        while (sleep && ahead > 0) {
            if (this.#pacer.speed === 0) {
                if (this.#input.takeStep?.()) {
                    break;
                }
                if (woken) {
                    this.#publish(false);
                }
            }
            woken = this.#input.wait(ahead);
            this.#countPlayed();
            ahead = this.#aheadBy();
            if (this.#pacer.speed > 0 && (woken || (this.#isNewPicture() && ahead < every * 3 / 4))) {
                break;
            }
        }
        this.#published = this.#realTime();
        if (this.#pacer.speed > 0) {
            this.#timings?.work(this.#woke, worked - this.#woke, shown - worked, sleep && !woken ? Math.max(-ahead, 0) : 0);
        }
        this.#woke = Timings.now();
    }

    /** The time since the last call counts if the game has run. Only as long as no save is due. */
    #countPlayed(): void {
        if (this.#saveDue) {
            return;
        }
        const now = this.#realTime();
        if (this.#pacer.speed > 0 && !this.timeStands()) {
            this.#played += Math.min(now - this.#countedAt, LONGEST_LOOK_MS);
        }
        this.#countedAt = now;
    }

    /** Milliseconds from one picture of the browser to the next. 0: they don't help here. */
    #pictureEvery(): number {
        const every = this.#input.pictureEvery ?? 0;
        return every <= RARE_PICTURES_MS ? every : 0;
    }

    /** Has the browser shown one since the last call? */
    #isNewPicture(): boolean {
        const before = this.#pictures;
        this.#pictures = this.#input.pictures ?? 0;
        return this.#pictures !== before;
    }

    /** Milliseconds that the game is ahead of the real time. The speed may have changed. */
    #aheadBy(): number {
        const { speed } = this;
        if (speed !== this.#pacer.speed) {
            this.#pacer.change(this.#clock.now, speed);
        }
        return this.#pacer.aheadBy(this.#clock.now);
    }

    /** Takes the inputs that have arrived. */
    #receive(): void {
        if (this.#again) {
            this.#receiveAgain(this.#again);
            return;
        }
        if (this.#early && this.#busyUntil === this.#pressedAt + CLICK_LASTS && (this.#step.stepped || this.#isSeen())) {
            this.#busyUntil = this.#pressedAt + PLACE_LASTS;
        }
        if (this.#clock.now < this.#busyUntil) {
            this.#waited = true;
        }
        for (let input = this.#next(); input; input = this.#next()) {
            if ("x" in input) {
                this.#click(input);
            } else if ("key" in input) {
                this.#press(input);
            } else if ("skip" in input) {
                this.#answered(input.skip);
            } else if (!("wheel" in input) || (this.#wantsWheel && this.#mouse)) { // else it's lost, and not logged: a game played again doesn't need it
                this.#apply(input);
            }
        }
        if (this.#leftOut && this.#clock.now >= this.#busyUntil && this.#realTime() - this.#clickedAt >= GOES_ON_MS) {
            const held = this.#leftOut; // he means something else with it
            this.#leftOut = undefined;
            this.#forgets = false;
            this.#click(held);
        }
        if (!this.#saveDue && this.#played >= SAVE_EVERY_MS) {
            this.#apply({ saveDue: true });
        }
        const { mouseAt } = this.#input;
        const buttons = this.#mouse?.buttons ?? 0, stays = buttons !== 0 && this.#clock.now < this.#pressedAt + PLACE_LASTS;
        if (mouseAt !== undefined && mouseAt !== this.#mouseAt && this.#clock.now >= this.#busyUntil && !stays) {
            this.#point(mouseAt, buttons);
        }
        this.#waited &&= this.#clock.now < this.#busyUntil;
        if (this.#stepDone) {
            this.#stepDone = false;
            this.#restOrGoOn();
            this.#walkOn(this.#input.held ?? 0);
        }
    }

    /** The next input, if the game may have one now. */
    #next(): Input | undefined {
        if (this.#clock.now < this.#busyUntil) {
            return undefined;
        }
        const input = this.#early ?? this.#takeOne();
        this.#early = undefined;
        return input;
    }

    /** The next input from the page, without the clicks that don't count: see forgetClicks and TWO_CLICKS_MORE. */
    #takeOne(): Input | undefined {
        for (let input = this.#input.take(); input; input = this.#input.take()) {
            const isOld = this.#old > 0;
            this.#old -= isOld ? 1 : 0;
            if (!("x" in input) || !this.#leavesOut(input, isOld)) {
                return input;
            }
        }
        return undefined;
    }

    #leavesOut(input: Extract<Input, { readonly x: u16 }>, isOld: boolean): boolean {
        const before = this.#leftOut?.buttons ?? this.#mouse?.buttons ?? 0;
        if ((input.buttons & ~before) === 0) {
            const was = this.#leftOut;
            this.#leftOut = undefined;
            return was !== undefined;
        }
        const now = this.#realTime(), goesOn = now - this.#clickedAt < GOES_ON_MS;
        this.#clickedAt = now;
        this.#forgets &&= isOld || goesOn;
        const isOut = this.#forgets || (this.#input.waiting ?? 0) > TWO_CLICKS_MORE;
        this.#leftOut = isOut ? input : undefined;
        return isOut;
    }

    /** Has the game seen the button, and only waits for its release, or does the same again until then? Then a click needn't last longer if something else waits behind it. */
    #isSeen(): boolean {
        return (this.#scrolls || this.#held >= WAITS_FOR_RELEASE) && (this.#input.waiting ?? 0) > 0;
    }

    #press({ key, repeat, arrows }: Extract<Input, { readonly key: u16 }>): void {
        this.#noteArrival();
        if (key === ESC && !repeat && this.#asksToSkipEnding()) {
            return;
        }
        if (!repeat) {
            this.#goesOn = undefined;
        } else if (arrows !== undefined ? this.#goesOn !== "sailing" : this.#goesOn !== undefined) {
            // Of two arrows one is still held: that is another heading, and means nothing in a menu or for the course of a ship in a battle. And the same key again: #walkOn does that better,
            // these would come too late, and one of them still after the key was released
            return;
        }
        this.#apply(arrows === undefined ? { key } : { key, arrows });
    }

    /**
     * Option `ending_skip`: Esc or the right button during END.EXE doesn't reach the game; the page asks "Skip the ending?" in its place and lets the game stand still
     * until the answer comes. True: it asks (or asks still).
     */
    #asksToSkipEnding(): boolean {
        if (!opt.ending_skip || runningProgram() !== "END" || this.#skipped) {
            return false;
        }
        if (!this.#asksToSkip) {
            this.#asksToSkip = true;
            this.#input.asksToSkip?.(true);
        }
        return true;
    }

    /** The page's answer to "Skip the ending?". Yes ends END.EXE here: the log has it, so that a game played again does the same. */
    #answered(skip: boolean): void {
        if (!this.#asksToSkip) {
            return; // gone back to before the question (diagnostics panel)
        }
        this.#asksToSkip = false;
        this.#input.asksToSkip?.(false);
        if (skip && runningProgram() === "END") {
            this.#apply({ skip });
        }
    }

    /**
     * Option `ending_skip`: a right button that is new during END.EXE asks "Skip the ending?" (#asksToSkipEnding), and the game gets the input without it until it
     * is released. `before`: the buttons that the game has.
     */
    #withoutAskingButton(input: Extract<Input, { readonly x: u16 }>, before: u8): Extract<Input, { readonly x: u16 }> {
        if ((input.buttons & RIGHT) === 0) {
            this.#rightAsked = false;
            return input;
        }
        if (!this.#rightAsked) {
            if ((before & RIGHT) !== 0 || this.#mouse === undefined || !this.#asksToSkipEnding()) {
                return input;
            }
            this.#noteArrival();
            this.#rightAsked = true;
        }
        return { ...input, buttons: input.buttons & ~RIGHT };
    }

    /** For the timing strip: the game has the last input now. */
    #noteArrival(): void {
        if (!this.#waited) {
            this.#timings?.key(this.#input.taken ?? 0);
        }
    }

    /** A button was pressed or released. */
    #click(input: Extract<Input, { readonly x: u16 }>): void {
        const { now } = this.#clock, before = this.#mouse?.buttons ?? 0;
        input = this.#withoutAskingButton(input, before);
        this.#rests = 0;
        const { buttons } = input, place = mousePlace(input.x, input.y);
        if ((before & ~buttons) !== 0) {
            const until = this.#pressedAt + (this.#step.stepped || this.#drags(input) || this.#isSeen() ? PLACE_LASTS : CLICK_LASTS);
            if (now < until || place !== this.#mouseAt) {
                this.#early = input;
                this.#busyUntil = Math.max(until, now);
                if (now >= until) { // first the place alone
                    this.#point(place, before);
                    this.#busyUntil = now + PLACE_LASTS;
                }
                return;
            }
        }
        if ((buttons & ~before) !== 0) {
            this.#noteArrival();
            this.#pressedPlace = place;
        }
        this.#point(place, buttons);
    }

    /** Does the pointer, which is here now, drag something? Then the game has seen the button long ago, if it only waits for its release: a click needn't last longer for that. */
    #drags({ x, y }: { readonly x: u16; readonly y: u16 }): boolean {
        const from = placeOf(this.#pressedPlace);
        return this.#held >= WAITS_FOR_RELEASE && this.#pressedPlace !== ELSEWHERE && Math.abs(x - from.x) + Math.abs(y - from.y) >= DRAGS_FROM;
    }

    /** The mouse is at this place (see InputSource.mouseAt), with these buttons pressed. */
    #point(place: number, buttons: u8): void {
        const jumps = place === ELSEWHERE || this.#mouseAt === undefined || this.#mouseAt === ELSEWHERE;
        this.#mouseAt = place;
        const { x, y } = place === ELSEWHERE ? RESTING : placeOf(place), mouse = this.#mouse;
        if (mouse?.x !== x || mouse.y !== y || mouse.buttons !== buttons) { // else it's the first look after going back
            this.#apply({ x, y, buttons, ...(jumps && { jumps }) });
        }
    }

    /** Option `click_one_step`, where the hero has finished a step and the game looks for the next key: after the first one with a button it is released for the game until it's clear that the player holds it. */
    #restOrGoOn(): void {
        const buttons = this.#mouse?.buttons ?? 0, holds = this.#realTime() - this.#clickedAt >= WALKS_ON_MS;
        if (opt.click_one_step && this.#step.stepped && buttons !== 0 && !holds) {
            this.#rests = buttons;
            this.#apply({ x: this.#mouse!.x, y: this.#mouse!.y, buttons: 0 });
        } else if (this.#rests !== 0 && holds) {
            this.#apply({ x: this.#mouse!.x, y: this.#mouse!.y, buttons: this.#rests, goesOn: true });
            this.#rests = 0;
        }
    }

    #walkOn(direction: u16): void {
        const stick = this.#input.stick ?? 0;
        if (stick === 0 || !isArrow(direction)) {
            this.#across = 0;
        }
        if (direction !== 0 && this.#keys.peek() === 0) {
            this.#apply(stick !== 0 && isArrow(direction) ? this.#stickStep(stick) : { key: direction });
        }
        this.#goesOn = "walking";
        this.#timings?.step(this.#keys.peek() !== 0);
    }

    /**
     * The next step of the hero while the stick is held (option `town_diagonals`): like a line drawn on a grid, steps along the direction of the stick's larger value and across, mixed by its angle;
     * near an axis only along it.
     */
    #stickStep(stick: number): Extract<Input, { readonly key: u16 }> {
        const [right, down] = stickOf(stick), [x, y] = [Math.abs(right), Math.abs(down)];
        const sideways: u8 = right > 0 ? Arrow.right : Arrow.left, upright: u8 = down > 0 ? Arrow.down : Arrow.up;
        const [along, across] = x > y ? [sideways, upright] : [upright, sideways]; // as the page: the key of the stick is up or down if both are the same
        const [far, near] = [Math.max(x, y), Math.min(x, y)];
        if (near <= NEAR_AXIS * far) {
            this.#across = 0;
            return { key: keyOf(along) };
        }
        this.#across += near / (far + near);
        if (this.#across >= 0.5) {
            this.#across -= 1;
            return { key: keyOf(across), diagonal: along };
        }
        return { key: keyOf(along), diagonal: across };
    }

    #apply(input: Input): void {
        if ("key" in input) {
            if (!this.#keys.press(input.key)) {
                return; // lost, as if it had never been pressed
            }
            this.#diagonal = input.diagonal ?? 0;
            this.#arrows = input.arrows ?? this.#arrows;
            this.#arrowIsHeld = input.arrows === undefined; // the page says which arrows are held only when one is pressed anew
        } else if ("x" in input) {
            if (!this.#mouse) {
                return;
            }
            this.#diagonal = 0;
            const before = this.#mouse.buttons, { now } = this.#clock;
            this.#mouse.moveTo(input.x, input.y, input.jumps);
            this.#mouse.press(input.buttons, input.goesOn);
            this.#scrolls &&= input.buttons === before;
            if ((input.buttons & ~before) !== 0 && !input.goesOn) {
                this.#pressedAt = now;
                this.#step.stepped = this.#step.takes = false;
            }
            this.#busyUntil = (before & ~input.buttons) !== 0 ? now + RELEASE_LASTS : this.#busyUntil;
        } else if ("option" in input) {
            setOption(input.option, input.value);
        } else if ("wheel" in input) {
            this.#wheel += input.wheel;
        } else if ("look" in input) {
            this.#looks.push(input.look);
            this.#looking = input.look !== LET_GO; // also while a session is played again: if it ends while he looks, the player has let go since
        } else if ("saveDue" in input) {
            this.#saveDue = input.saveDue;
        } else if ("delays" in input) {
            set_delays(input.delays);
            this.#tellDelays(); // at once: the page shows the player's choice until the input is taken, and then what the game says
        }
        this.#log.push({ read: this.#reads, irq0: this.#clock.irq0, input });
        if ("skip" in input && input.skip) {
            this.#skipped = true;
            throw new EndingSkipped(); // the inputs behind it wait for the next read
        }
    }

    // ------------------------------------------------------------ snapshots
    public save(): LiveState {
        return {
            clock: this.#clock.save(),
            keys: this.#keys.save(),
            reads: this.#reads,
            asked: this.#asked,
            answer: this.#answer,
            arrows: this.#arrows,
            ...(this.#diagonal !== 0 && { diagonal: this.#diagonal }),
            ...(this.#mouse && { mouse: this.#mouse.save(), pressedAt: this.#pressedAt }),
            saveDue: this.#saveDue,
            options: OPTIONS.filter((id) => opt[id]),
        };
    }

    /** Also forgets the inputs logged after the saved moment. */
    public restore(state: LiveState): void {
        this.#clock.restore(state.clock);
        this.#keys.restore(state.keys);
        this.#reads = state.reads;
        this.#asked = state.asked;
        this.#answer = state.answer;
        this.#arrows = state.arrows;
        this.#diagonal = state.diagonal ?? 0;
        this.#across = 0;
        this.#saveDue = state.saveDue;
        this.#countedAt = this.#realTime();
        this.#mouse = state.mouse && new Mouse();
        this.#mouse?.restore(state.mouse!);
        this.#mouseAt = undefined;
        this.#pressedAt = state.pressedAt ?? -Infinity;
        this.#pressedPlace = ELSEWHERE;
        this.#busyUntil = 0;
        this.#early = undefined;
        this.#leftOut = undefined;
        this.#rests = 0;
        this.#step.looks = this.#step.takes = this.#step.stepped = false;
        this.#forgets = false;
        this.#old = 0;
        this.#scrolls = false;
        this.#held = 0;
        this.#wheel = 0;
        this.#wantsWheel = false;
        this.#looks.length = 0;
        this.#looking = false;
        this.looksHere(LooksHere.none); // until the game waits again
        this.sailing(false); // until the game says so: at sea at once, in calendar_day_loop
        this.typesName(false); // no game goes on from inside a name
        this.#rightAsked = false;
        this.#skipped = false;
        if (this.#asksToSkip) {
            this.#asksToSkip = false;
            this.#input.asksToSkip?.(false);
        }
        for (const id of OPTIONS) {
            setOption(id, state.options.includes(id));
        }
        this.#log.goBackTo(state.reads);
        this.#again = undefined;
        this.#pacer.start(this.#clock.now);
    }

    /** The player has the game again after a saved moment. A button that was pressed there isn't any more, or he would walk on for ever. */
    #release(): void {
        if (this.#mouse && this.#mouse.buttons !== 0) {
            const { x, y } = this.#mouse;
            this.#apply({ x, y, buttons: 0 });
        }
        this.#busyUntil = 0;
    }

    /**
     * restore() for a player who wants to go back and do something else. The options stay as they are now, and the time until the next automatic save, because what was saved stays, too. Keys that waited to be read then,
     * or were pressed since, are forgotten: they would only lead to the same place again.
     */
    public goBack(state: LiveState): void {
        for (let input = this.#input.take(); input; input = this.#input.take()) {
            if ("option" in input) {
                setOption(input.option, input.value);
            }
        }
        const { options, saveDue } = this.save();
        this.restore(state);
        for (let waiting = state.keys.length; waiting > 0; waiting--) {
            this.#log.removeLastKey(); // it isn't there if it was another process
        }
        this.#keys.restore([]);
        this.#release();
        for (const option of OPTIONS.filter((id) => opt[id] !== options.includes(id))) {
            this.#apply({ option, value: options.includes(option) });
        }
        if (saveDue !== this.#saveDue) {
            this.#apply({ saveDue });
        }
    }

    /**
     * Play on from here with the inputs of an earlier session, without waiting for the real time, up to its read number
     * `until`. Then `done` is called, and the player takes over again. With restore() this leads back to any moment of a session.
     */
    public playAgain(log: PackedInputs | readonly LoggedInput[], until: number, done?: () => void): void {
        const all = log instanceof Float64Array ? unpack(log) : log;
        this.#again = { inputs: all.filter((entry) => entry.read > this.#reads && entry.read <= until), next: 0, until, done };
    }

    #receiveAgain(again: Again): void {
        for (let entry = again.inputs[again.next]; entry && entry.read <= this.#reads && entry.irq0 <= this.#clock.irq0; entry = again.inputs[again.next]) {
            again.next++;
            this.#apply(entry.input);
        }
        if (this.#reads >= again.until && again.next === again.inputs.length) {
            this.#again = undefined;
            this.#release();
            this.#countedAt = this.#realTime();
            this.#pacer.start(this.#clock.now);
            again.done?.();
        }
    }
}

/** Would a program that gets this answer ask again? A countdown that still runs, or a song that still plays. */
function isBusy(ax: number, answer: number): boolean {
    switch (ax >> 8) {
        case 0xF0:
        case 0xF1:
            return (ax & 0xFF) === 0 && answer !== 0;
        case 0x03:
            return (answer & 0xFF) !== 0;
        default:
            return false;
    }
}
