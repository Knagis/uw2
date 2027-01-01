// What the page tells the Worker: keys, option changes, the speed, and what it wants to have, in memory that both share. The Worker never
// returns to its event loop, so messages would not reach it; this also wakes it when it sleeps.
import { opt, type OptionId } from "../main_exe/options.ts";
import { u16, u8 } from "../x86/int.ts";

/** Something the player did. It reaches the game at its next read, never in between. */
export type Input =
    /**
     * Scan code << 8 | ASCII. `repeat`: a direction that comes again because the player holds it, and `held` says so too. `arrows`: all arrow keys that are held now
     * (arrows.ts), if they are others than with the last key that said so. `diagonal`: the key is an arrow, a step of a diagonal walk by the gamepad's stick, and this is the other one of its
     * two directions (option `town_diagonals`). The page never says that, LiveHost makes these steps.
     */
    | { readonly key: u16; readonly repeat?: true; readonly arrows?: u8; readonly diagonal?: u8 }
    | { readonly option: OptionId; readonly value: boolean }
    /**
     * The mouse is at this place of the picture of 640 x 480, and these buttons are pressed (1 the left, 2 the right one). For every change of a button, in its place among the keys. `jumps`: it has
     * come over the picture or left it, so the way there is no movement. `goesOn`: the player has held the button all the time, and the game sees it again after the pause of option
     * `click_one_step`. The page never says these two, LiveHost finds them out.
     */
    | { readonly x: u16; readonly y: u16; readonly buttons: u8; readonly jumps?: true; readonly goesOn?: true }
    /** The time for the next automatic save has come (host.ts, `saveDue`). The page never says that, LiveHost counts the time; false is only for going back to a moment when it was. */
    | { readonly saveDue: boolean }
    /**
     * Option `ending_skip`: the player's answer to "Skip the ending?", which LiveHost has asked (InputSource.asksToSkip). Only true goes into the log: there END.EXE ends at once
     * (machine/exit.ts, EndingSkipped).
     */
    | { readonly skip: boolean }
    /** The mouse wheel has turned by so many notches, + towards the player (down), from -128 to 127. Only for the options that use it (host.ts, `wheel`). */
    | { readonly wheel: number }
    /**
     * Looking around (option `look_around`): the view goes a tile further towards these arrows (arrows.ts), or LET_GO: the player has let go of the keys or the stick. The page never says that,
     * LiveHost makes these steps when the game asks (host.ts, `look`).
     */
    | { readonly look: u8 }
    /** The player has changed one of these settings of the game in the page. */
    | { readonly delays: Partial<Delays> };

/** The settings of the game that the page shows beside its speeds (main_exe/delays.ts). */
export interface Delays {
    /** Graphics Delay. */
    readonly graphics: boolean;
    /** Sail Delay, 0 to 10. */
    readonly sail: u8;
}

/** In `{ look }`: the player has let go. */
export const LET_GO: u8 = 0x10;

/**
 * Option `look_around`: which keys look around with Shift where the game waits now (InputSource.looksHere). In the street the arrows and W A S D, which walk there; in a battle, where the game
 * asks while a menu or a hex waits, only the arrows, for the letters are commands there; everywhere else none, so that Shift with them is what it always was, e.g. a capital letter in a name.
 */
export const LooksHere = { none: 0, arrows: 1, letters: 2 } as const;
export type LooksHere = (typeof LooksHere)[keyof typeof LooksHere];

/**
 * Does the fleet sail (InputSource.sailing)? "stands": no, the player has stopped the time, but nothing covers the view. "covered": no, menus or other windows are open over parts of the view, or a map
 * over all of it, and the rest stays as it was; which parts, the picture says (Picture.windows).
 */
export type Sailing = boolean | "stands" | "covered";
const SAILINGS: readonly Sailing[] = [false, true, "stands", "covered"];

export type SkyWeather = "ordinary" | "storm" | "calm" | "fog";
const WEATHERS: readonly SkyWeather[] = ["ordinary", "storm", "calm", "fog"];

/** The sky over the view at sea, and where that is, for the page's clouds (InputSource.sky). */
export interface Sky {
    /** As g.wind: bits 0-2 its strength, bits 3-5 where it blows to, 0 north, clockwise. */
    readonly wind: u8;
    /** What is only gathering isn't told yet. */
    readonly weather: SkyWeather;
    /** The view's upper left tile in the world. */
    readonly x: u16;
    readonly y: u16;
    /** The tile of the hero's fleet in the view. */
    readonly shipX: u8;
    readonly shipY: u8;
}

/** Where a live game gets its input, and where it sleeps. */
export interface InputSource {
    /** The next input, if there is one. */
    take(): Input | undefined;
    /** Virtual seconds per real second. 1 is the original, 0 stands still. */
    readonly speed: number;
    /** The direction that the player holds now, as a key. 0: none, or the hero shall walk with the repeated keys only, as on a PC. */
    readonly held?: u16;
    /** Where the gamepad's stick points, if `held` comes from it and the hero shall walk by its angle (option `town_diagonals`): see stickWord. 0: it doesn't. */
    readonly stick?: number;
    /** Where and how fast the player looks around now (option `look_around`), as stickWord: the keys or the gamepad's right stick. 0: he doesn't. */
    readonly look?: number;
    /** The game says which keys look around with Shift where it waits now (LooksHere), for the page, which decides at each key. Nothing that the game gets back. */
    looksHere?(keys: LooksHere): void;
    /**
     * Option `ending_skip`: true when Esc or the right button has come during END.EXE and the page shall ask "Skip the ending?"; the game didn't get it. False when the answer has come
     * (`{ skip }`). Meanwhile the page lets the game stand still.
     */
    asksToSkip?(asks: boolean): void;
    /**
     * The game says whether it sails now (Device.sailing), for the page, whose player may have chosen another speed for that (Speed at sea). Nothing that the game gets back: the page
     * changes `speed`, which only decides how fast the same game runs.
     */
    sailing?(on: Sailing): void;
    /** The sky at this step of the time at sea (Device.sky), for the page's clouds. Nothing that the game gets back. */
    sky?(now: Sky): void;
    /** Option `name_keys_move`: the game says whether the name keyboard waits (Device.typesName), for the page, whose gamepad's X sends Backspace there. Nothing that the game gets back. */
    typesName?(on: boolean): void;
    /** The game says what these settings are, for the page, which shows them. Undefined: a program without them runs. Nothing that the game gets back. */
    tellsDelays?(now: Delays | undefined): void;
    /**
     * Where the mouse is now: y * 640 + x, or ELSEWHERE. Only the newest place counts, so it's no input of its own. Before an input with a button this must be that one's place or a later one.
     * Undefined: there is no mouse, or it hasn't been seen yet.
     */
    readonly mouseAt?: number | undefined;
    /** The number of the last input that take() returned. */
    readonly taken?: number;
    /** So many inputs wait for take(). */
    readonly waiting?: number;
    /**
     * Sleep this many milliseconds, or until there is something new since the last take() or wait(), or until the browser shows its next picture. True:
     * something new.
     */
    wait(ms: number): boolean;
    /** Pictures that the browser has shown, and the milliseconds from one to the next. */
    readonly pictures?: number;
    readonly pictureEvery?: number;
    /** At speed 0: may the game run on to its next timer interrupt? Takes one of the steps that the diagnostics panel asked for. */
    takeStep?(): boolean;
}

// The shared words. The page writes all of them except TAIL, LOOKS_HERE, ASKS_TO_SKIP, SAILING, TYPES_NAME, SKY, VIEW and DELAYS, and the Worker takes from STEPS and BACK. A page and a Worker of
// different builds may count them differently: the Worker refuses to start then (build.ts).
const CHANGES = 0; // counts up with everything new; the Worker sleeps on it
const HEAD = 1; // inputs sent
const TAIL = 2; // inputs taken
const SPEED = 3; // in percent
const WATCHED = 4; // 1 while the diagnostics panel is open
const STEPS = 5; // timer interrupts that the game may run although its speed is 0
const TO_PICTURE = 6; // 1: these steps end early, with the next new picture
const BACK = 7; // seconds that the game shall go back; 0 = no
const KEEP = 8; // counts how often the page has asked for the game as it is, to keep it
const HELD = 9; // the direction that the player holds, as a key; 0 = none
const PICTURES = 10; // pictures that the browser has shown
const PICTURE_EVERY = 11; // the time from one to the next, in microseconds
const MOUSE_AT = 12; // where the mouse is, plus 1; 0 = it hasn't been seen yet
const POINTER_IN_PICTURE = 13; // 1: the page wants the game's picture with the mouse pointer in it
const STICK = 14; // where the gamepad's stick points while the hero walks by it; 0 = it doesn't
const LOOK = 15; // where the player looks around, as stickWord; 0 = he doesn't
const LOOKS_HERE = 16; // which keys look around with Shift where the game waits now: LooksHere
const ASKS_TO_SKIP = 17; // 1: the game asks "Skip the ending?" (option ending_skip)
const SAILING = 18; // whether the fleet sails, in the steps of the time at sea: number in SAILINGS (InputSource.sailing)
const TYPES_NAME = 19; // 1: the name keyboard waits, with option name_keys_move (InputSource.typesName)
const SKY = 20; // Sky without its place: wind | number in WEATHERS << 8 | shipX << 16 | shipY << 24
const VIEW = 21; // the place of it: x | y << 16
const DELAYS = 22; // the game's own settings, as delaysWord; 0 = no program runs that has them (InputSource.tellsDelays)
const ENTRIES = 23;
const ROOM = 64;

/** An entry with this bit is an option change: its number << 1 | value. Both sides have the same list of options. */
const OPTION = 0x10000;
/** A key that comes again because it is held. */
const REPEAT = 0x20000;
/** A key that says which arrows are held: their bits are behind this one. */
const ARROWS = 0x40000, ARROWS_SHIFT = 19;
/** The mouse: its place, and the buttons behind that. */
const MOUSE = 0x1000000, BUTTONS_SHIFT = 20, PLACES = 1 << BUTTONS_SHIFT, JUMPS = 0x400000, GOES_ON = 0x4000000;
/** `saveDue`, and the bit for true. With SKIP it is `{ skip }`, with DELAY `{ delays }`, as delaysWord. */
const SAVE_DUE = 0x800000, SKIP = 0x2, DELAY = 0x4;
/** In delaysWord: Graphics Delay is there, its value is the lowest bit; Sail Delay is there, behind these bits. */
const HAS_GRAPHICS = 0x10, HAS_SAIL = 0x20, SAIL_SHIFT = 8;
/** The wheel: its notches, as a signed byte behind this bit. */
const WHEEL = 0x2000000;
/** A key's `diagonal`: its arrow bits from here on. */
const DIAGONAL_SHIFT = 26;
/** `{ look }`, with its bits behind this one. */
const LOOKS = 0x40000000;
const OPTIONS = Object.keys(opt) as OptionId[];

const delaysWord = ({ graphics, sail }: Partial<Delays>): number =>
    (graphics === undefined ? 0 : HAS_GRAPHICS | (graphics ? 1 : 0)) | (sail === undefined ? 0 : HAS_SAIL | sail << SAIL_SHIFT);
const delaysOf = (word: number): Partial<Delays> => ({
    ...(word & HAS_GRAPHICS && { graphics: (word & 1) === 1 }), ...(word & HAS_SAIL && { sail: ((word >> SAIL_SHIFT) & 0x0F) as u8 }),
});

/** As one number of 31 bits. */
export function encode(input: Input): number {
    if ("look" in input) {
        return LOOKS | input.look;
    }
    if ("wheel" in input) {
        return WHEEL | (input.wheel & 0xFF);
    }
    if ("x" in input) {
        return MOUSE | (input.jumps ? JUMPS : 0) | (input.goesOn ? GOES_ON : 0) | input.buttons << BUTTONS_SHIFT | mousePlace(input.x, input.y);
    }
    if ("option" in input) {
        return OPTION | OPTIONS.indexOf(input.option) << 1 | (input.value ? 1 : 0);
    }
    if ("saveDue" in input) {
        return SAVE_DUE | (input.saveDue ? 1 : 0);
    }
    if ("skip" in input) {
        return SAVE_DUE | SKIP | (input.skip ? 1 : 0);
    }
    if ("delays" in input) {
        return SAVE_DUE | DELAY | delaysWord(input.delays);
    }
    const { key, repeat, arrows, diagonal } = input;
    return key | (repeat ? REPEAT : 0) | (arrows === undefined ? 0 : ARROWS | arrows << ARROWS_SHIFT) | (diagonal ?? 0) << DIAGONAL_SHIFT;
}
export function decode(entry: number): Input {
    if (entry & LOOKS) {
        return { look: entry & 0x1F };
    }
    if (entry & WHEEL) {
        return { wheel: ((entry & 0xFF) ^ 0x80) - 0x80 };
    }
    if (entry & MOUSE) {
        const buttons = ((entry >> BUTTONS_SHIFT) & 3) as u8;
        return { ...placeOf(entry % PLACES), buttons, ...(entry & JUMPS && { jumps: true as const }), ...(entry & GOES_ON && { goesOn: true as const }) };
    }
    if (entry & SAVE_DUE) {
        const on = (entry & 1) === 1;
        return entry & SKIP ? { skip: on } : entry & DELAY ? { delays: delaysOf(entry) } : { saveDue: on };
    }
    if (entry & OPTION) {
        return { option: OPTIONS[(entry & 0xFFFF) >> 1]!, value: (entry & 1) === 1 };
    }
    return {
        key: u16(entry), ...(entry & REPEAT && { repeat: true as const }), ...(entry & ARROWS && { arrows: (entry >> ARROWS_SHIFT) & 0x0F }),
        ...(entry >> DIAGONAL_SHIFT && { diagonal: (entry >> DIAGONAL_SHIFT) & 0x0F }),
    };
}

const WIDTH = 640;
/** For `mouseAt`: the mouse isn't over the picture. */
export const ELSEWHERE = WIDTH * 480;
/**
 * For `stick`: the gamepad's stick, `right` and `down` from -1 to 1. Only its direction counts, so they are kept as signed bytes. 0: it is in the middle.
 */
export const stickWord = (right: number, down: number): number => (Math.round(right * 127) & 0xFF) | (Math.round(down * 127) & 0xFF) << 8;
/** What stickWord has made of a stick, as signed bytes. */
export const stickOf = (word: number): readonly [right: number, down: number] => [((word & 0xFF) ^ 0x80) - 0x80, (((word >> 8) & 0xFF) ^ 0x80) - 0x80];

/** The number of a pixel in the picture of 640 x 480, for `mouseAt`. */
export const mousePlace = (x: number, y: number): number => y * WIDTH + x;
export const placeOf = (place: number): { readonly x: u16; readonly y: u16 } => ({ x: (place % WIDTH) as u16, y: Math.trunc(place / WIDTH) as u16 });

export class InputRing implements InputSource {
    readonly #words: Int32Array<SharedArrayBuffer>;
    /** CHANGES as it was before the last look at the other words. */
    #seen = 0;

    /** The page calls it without memory and gives the new ring's memory to the Worker, which makes its InputRing on that. */
    public constructor(memory?: SharedArrayBuffer) {
        this.#words = new Int32Array(memory ?? new SharedArrayBuffer((ENTRIES + ROOM) * 4));
        if (!memory) {
            this.setSpeed(1);
        }
    }

    public get memory(): SharedArrayBuffer {
        return this.#words.buffer;
    }

    // ------------------------------------------------------------ the page
    /**
     * Returns false if the game has not taken anything for so long that there is no room. The input is lost then. A direction that only comes again because it is held doesn't wake the
     * Worker: it takes it when the browser's next picture wakes it. Mostly such a key means nothing (LiveHost), and a Worker woken in the middle of a picture runs ahead and shows a step of the
     * walking hero a picture too early and the next one too late, again and again while the keyboard repeats the key: about every third step had a small hiccup.
     */
    public send(input: Input): boolean {
        const head = Atomics.load(this.#words, HEAD);
        if (head - Atomics.load(this.#words, TAIL) === ROOM) {
            return false;
        }
        Atomics.store(this.#words, ENTRIES + head % ROOM, encode(input));
        Atomics.store(this.#words, HEAD, head + 1);
        if (!("key" in input && input.repeat && input.arrows === undefined)) {
            this.#wake();
        }
        return true;
    }

    /** The number of the last input that was sent. They count from 1. */
    public get sent(): number {
        return Atomics.load(this.#words, HEAD);
    }

    /** The player holds this direction now. 0 = none. `stick`: see InputSource.stick. Doesn't wake the Worker: the game looks when the hero has finished his step. */
    public hold(direction: u16, stick = 0): void {
        Atomics.store(this.#words, STICK, stick);
        Atomics.store(this.#words, HELD, direction);
    }

    /** The player looks around so (InputSource.look), or not (0). Doesn't wake the Worker: the game asks when it can. */
    public lookAround(word: number): void {
        Atomics.store(this.#words, LOOK, word);
    }

    /** The mouse is there now: a pixel of the picture (mousePlace) or ELSEWHERE. Doesn't wake the Worker, which looks at every picture anyway: a mouse that moves costs nothing. */
    public mouseTo(place: number): void {
        Atomics.store(this.#words, MOUSE_AT, place + 1);
    }

    /** Shall the game's picture have the mouse pointer in it, as on a PC? Else the page gets it without, and shows the pointer itself. */
    public showPointer(inPicture: boolean): void {
        Atomics.store(this.#words, POINTER_IN_PICTURE, inPicture ? 1 : 0);
    }

    /**
     * The browser shows a picture now, and one every `every` milliseconds. This wakes the Worker, because its own sleep can be much too long: on Windows a timer is
     * up to 16 ms late. Being woken takes no time anywhere.
     */
    public pictureNow(every: number): void {
        Atomics.store(this.#words, PICTURE_EVERY, Math.round(every * 1000));
        Atomics.add(this.#words, PICTURES, 1);
        Atomics.notify(this.#words, CHANGES); // CHANGES stays the same, so wait() knows that there is nothing new
    }

    public setSpeed(speed: number): void {
        Atomics.store(this.#words, SPEED, Math.round(speed * 100));
        this.#wake();
    }

    /** Opens and closes the line to the diagnostics panel. While it is closed, the Worker does nothing for it. */
    public watch(on: boolean): void {
        Atomics.store(this.#words, WATCHED, on ? 1 : 0);
        this.#wake();
    }

    /** At speed 0: go on for so many timer interrupts. `toPicture`: at most, and only until there is a new picture. */
    public step(interrupts: number, toPicture = false): void {
        Atomics.store(this.#words, TO_PICTURE, toPicture ? 1 : 0);
        Atomics.store(this.#words, STEPS, interrupts);
        this.#wake();
    }

    /** Go back by about so many seconds, or as far as the Worker can. Only while it is watched. */
    public goBack(seconds: number): void {
        Atomics.store(this.#words, BACK, seconds);
        this.#wake();
    }

    /** Please send the game as it is now. */
    public askToKeep(): void {
        Atomics.add(this.#words, KEEP, 1);
        this.#wake();
    }

    #wake(): void {
        Atomics.add(this.#words, CHANGES, 1);
        Atomics.notify(this.#words, CHANGES);
    }

    // ------------------------------------------------------------ the game
    public take(): Input | undefined {
        this.#seen = Atomics.load(this.#words, CHANGES); // first, so that wait() notices whatever comes after this
        const tail = Atomics.load(this.#words, TAIL);
        if (tail === Atomics.load(this.#words, HEAD)) {
            return undefined;
        }
        const entry = Atomics.load(this.#words, ENTRIES + tail % ROOM);
        Atomics.store(this.#words, TAIL, tail + 1);
        return decode(entry);
    }

    public get taken(): number {
        return Atomics.load(this.#words, TAIL);
    }

    public get waiting(): number {
        return Atomics.load(this.#words, HEAD) - Atomics.load(this.#words, TAIL);
    }

    public get pictures(): number {
        return Atomics.load(this.#words, PICTURES);
    }
    public get pictureEvery(): number {
        return Atomics.load(this.#words, PICTURE_EVERY) / 1000;
    }

    public get held(): u16 {
        return u16(Atomics.load(this.#words, HELD));
    }

    public get stick(): number {
        return Atomics.load(this.#words, STICK);
    }

    public get look(): number {
        return Atomics.load(this.#words, LOOK);
    }

    /** Which keys look around with Shift where the game waits now. */
    public get keysThatLook(): LooksHere {
        return Atomics.load(this.#words, LOOKS_HERE) as LooksHere;
    }
    public looksHere(keys: LooksHere): void {
        Atomics.store(this.#words, LOOKS_HERE, keys);
    }

    /** Does the game ask "Skip the ending?" now (option `ending_skip`)? The page answers with `{ skip }`. */
    public get asksToSkipEnding(): boolean {
        return Atomics.load(this.#words, ASKS_TO_SKIP) === 1;
    }
    public asksToSkip(asks: boolean): void {
        Atomics.store(this.#words, ASKS_TO_SKIP, asks ? 1 : 0);
    }

    /** Does the fleet sail now? Then the page gives the game the player's Speed at sea. */
    public get isSailing(): boolean {
        return this.sails === true;
    }
    /** The same, and whether the view at sea is still there if it doesn't. */
    public get sails(): Sailing {
        return SAILINGS[Atomics.load(this.#words, SAILING)]!;
    }
    public sailing(on: Sailing): void {
        Atomics.store(this.#words, SAILING, SAILINGS.indexOf(on));
    }

    /** The sky at the last step of the time at sea. If the page looks just while the game tells the next one, it sees half of it for one of its pictures. */
    public get skyNow(): Sky {
        const sky = Atomics.load(this.#words, SKY), view = Atomics.load(this.#words, VIEW);
        return { wind: u8(sky), weather: WEATHERS[u8(sky >> 8)]!, shipX: u8(sky >> 16), shipY: u8(sky >> 24), x: u16(view), y: u16(view >> 16) };
    }
    public sky({ wind, weather, x, y, shipX, shipY }: Sky): void {
        Atomics.store(this.#words, SKY, wind | WEATHERS.indexOf(weather) << 8 | shipX << 16 | shipY << 24);
        Atomics.store(this.#words, VIEW, x | y << 16);
    }

    /** Does the name keyboard wait (option `name_keys_move`)? Then the gamepad's X sends Backspace. */
    public get isTypingName(): boolean {
        return Atomics.load(this.#words, TYPES_NAME) === 1;
    }
    public typesName(on: boolean): void {
        Atomics.store(this.#words, TYPES_NAME, on ? 1 : 0);
    }

    /** What these settings of the game are. Undefined: no program runs that has them. */
    public get delays(): Delays | undefined {
        const word = Atomics.load(this.#words, DELAYS);
        return word === 0 ? undefined : delaysOf(word) as Delays;
    }
    public tellsDelays(now: Delays | undefined): void {
        Atomics.store(this.#words, DELAYS, now ? delaysWord(now) : 0);
    }

    public get mouseAt(): number | undefined {
        const place = Atomics.load(this.#words, MOUSE_AT);
        return place === 0 ? undefined : place - 1;
    }

    public get pointerInPicture(): boolean {
        return Atomics.load(this.#words, POINTER_IN_PICTURE) === 1;
    }

    public get speed(): number {
        return Atomics.load(this.#words, SPEED) / 100;
    }

    public takeStep(): boolean {
        if (Atomics.load(this.#words, STEPS) <= 0) {
            return false;
        }
        Atomics.sub(this.#words, STEPS, 1);
        return true;
    }

    /** There is a new picture: a step may end with it. */
    public pictureShown(): void {
        if (Atomics.load(this.#words, TO_PICTURE) === 1) {
            Atomics.store(this.#words, STEPS, 0);
        }
    }

    /** Is the diagnostics panel open? */
    public get watched(): boolean {
        return Atomics.load(this.#words, WATCHED) === 1;
    }

    /** How many seconds the game shall go back now. 0 = not at all. */
    public takeBack(): number {
        return Atomics.exchange(this.#words, BACK, 0);
    }

    /** Another number than before: the page has called askToKeep(). */
    public get keepAsked(): number {
        return Atomics.load(this.#words, KEEP);
    }

    public wait(ms: number): boolean {
        Atomics.wait(this.#words, CHANGES, this.#seen, ms);
        const before = this.#seen;
        this.#seen = Atomics.load(this.#words, CHANGES);
        return this.#seen !== before;
    }
}
