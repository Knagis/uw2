// The gamepad: its buttons become key words of the keyboard, so the game never knows (decomp repo, docs/port/architecture.md 5.2, P7).
// The browser only knows gamepads on the page, not in the Worker, and shows them after the first press of a button.
import { Arrow, arrowsAmong } from "../game/shared/arrows.ts";
import { stickWord } from "../game/shared/input_ring.ts";
import type { u16, u8 } from "../game/x86/int.ts";

/** What we need of the browser's Gamepad. Buttons and sticks are numbered as in its "standard" layout. */
export interface Pad {
    readonly buttons: ReadonlyArray<{ readonly pressed: boolean }>;
    /** Left stick: 0 = right, 1 = down, from -1 to 1. Right stick: 2 and 3. */
    readonly axes: readonly number[];
}

const ENTER = 0x1C0D, F1 = 0x3B00, BACKSPACE = 0x0E08;
/** Buttons that come again while they are held, like the directions: A, and X while a name is typed. */
const HELD_AGAIN: readonly u16[] = [ENTER, BACKSPACE];
const UP = 0x4800, DOWN = 0x5000, LEFT = 0x4B00, RIGHT = 0x4D00;

interface ButtonKey {
    readonly button: number;
    readonly key: u16;
}

/** Buttons that give a key. F1 to F4 are the four command buttons at the right edge of the game's screen. */
const KEYS: readonly ButtonKey[] = [
    { button: 0, key: ENTER }, // A
    { button: 1, key: 0x011B }, // B: Esc
    { button: 2, key: F1 }, // X: F1; Backspace while the game waits for a name (option name_keys_move)
    { button: 3, key: 0x3C00 }, // Y: F2
    { button: 4, key: 0x3D00 }, // left shoulder: F3
    { button: 5, key: 0x3E00 }, // right shoulder: F4
    { button: 6, key: 0x4900 }, // left trigger: PgUp
    { button: 7, key: 0x5100 }, // right trigger: PgDn
    { button: 12, key: UP },
    { button: 13, key: DOWN },
    { button: 14, key: LEFT },
    { button: 15, key: RIGHT },
];
const DIRECTIONS: readonly u16[] = [UP, DOWN, LEFT, RIGHT];
/** Back or Select: fast-forward while it is held. */
const FAST_FORWARD = 8;
/** Start: the screen Controls. */
const START = 9;

/** The stick counts from here on. */
const STICK = 0.5;
/** The right stick, which looks around, from here on: it has no keys to press by mistake. */
const RIGHT_STICK = 0.25;
/** A direction that is held, or Enter, comes again after this many milliseconds, and then this often: as a key of most keyboards does, 30 times a second. */
const REPEAT_AFTER = 500;
const REPEAT_EVERY = 33;

export class GamepadKeys {
    #held: ReadonlySet<u16> = new Set();
    /** The direction pressed last, if it is still held, and when it comes again. */
    #repeating: { readonly key: u16; next: number } | undefined;
    /** When Enter, or Backspace from X while a name is typed, comes again, if it is held. A direction that is held with it goes on. */
    readonly #again = new Map<u16, number>();
    #fastForward = false;
    #arrows: u8 = 0;
    #cross: u8 = 0;
    #stick = 0;
    #look = 0;
    #start = { held: false, pressed: false };

    /** Is the button for it held? */
    public get fastForward(): boolean {
        return this.#fastForward;
    }

    /** The direction that is held, as a key; of several the one pressed last. 0: none. */
    public get direction(): u16 {
        return this.#repeating?.key ?? 0;
    }

    /** The directions that are held, as arrow keys (shared/arrows.ts): the stick can point between two. */
    public get arrows(): u8 {
        return this.#arrows;
    }

    /** Those of the cross alone. */
    public get cross(): u8 {
        return this.#cross;
    }

    /** Has Start been pressed since the last look? */
    public get startPressed(): boolean {
        return this.#start.pressed;
    }

    /** Where the right stick points, as stickWord, if it is pushed far enough. 0: it isn't. */
    public get look(): number {
        return this.#look;
    }

    /** Where the stick points, as stickWord, if it is pushed far enough and no arrow of the cross is held. 0: it isn't. */
    public get stick(): number {
        return this.#stick;
    }

    /**
     * Looks at the gamepads, once per frame of the browser. Returns the keys pressed since the last look. `repeat`: it comes again because it is
     * held. `now`: milliseconds. `typingName`: the name keyboard waits (InputRing.isTypingName), and X deletes the last letter with Backspace.
     */
    public poll(pads: readonly (Pad | null)[], now: number, typingName = false): { readonly key: u16; readonly repeat: boolean }[] {
        const held = new Set(pads.flatMap((pad) => (pad ? keysOf(pad) : [])).map((key) => (typingName && key === F1 ? BACKSPACE : key)));
        this.#fastForward = pads.some((pad) => pad?.buttons[FAST_FORWARD]?.pressed);
        const start = pads.some((pad) => pad?.buttons[START]?.pressed === true);
        this.#start = { held: start, pressed: start && !this.#start.held };
        const pressed = [...held].filter((key) => !this.#held.has(key)).map((key) => ({ key, repeat: false }));
        this.#held = held;
        this.#arrows = pads.reduce((arrows, pad) => arrows || (pad ? arrowsOf(pad) : 0), 0);
        this.#cross = pads.reduce((arrows, pad) => arrows || (pad ? crossOf(pad) : 0), 0);
        const stick = pads.find((pad) => pad && Math.max(Math.abs(pad.axes[0] ?? 0), Math.abs(pad.axes[1] ?? 0)) >= STICK);
        this.#stick = this.#cross === 0 && stick ? stickWord(stick.axes[0] ?? 0, stick.axes[1] ?? 0) : 0;
        const right = pads.find((pad) => pad && Math.max(Math.abs(pad.axes[2] ?? 0), Math.abs(pad.axes[3] ?? 0)) >= RIGHT_STICK);
        this.#look = right ? stickWord(right.axes[2] ?? 0, right.axes[3] ?? 0) : 0;

        const direction = pressed.find(({ key }) => DIRECTIONS.includes(key))?.key;
        if (direction !== undefined) {
            this.#repeating = { key: direction, next: now + REPEAT_AFTER };
        } else if (this.#repeating && !held.has(this.#repeating.key)) {
            this.#repeating = undefined;
        } else if (this.#repeating && now >= this.#repeating.next) {
            this.#repeating.next = now + REPEAT_EVERY;
            pressed.push({ key: this.#repeating.key, repeat: true });
        }
        for (const key of HELD_AGAIN) { // a held X deletes letter after letter
            const again = this.#again.get(key);
            if (!held.has(key)) {
                this.#again.delete(key);
            } else if (again === undefined) {
                this.#again.set(key, now + REPEAT_AFTER);
            } else if (now >= again) {
                this.#again.set(key, now + REPEAT_EVERY);
                pressed.push({ key, repeat: true });
            }
        }
        return pressed;
    }
}

/** The stick points between two directions if the smaller of its two values is at least this part of the other one: 22.5 degrees. */
const DIAGONAL = 0.414;

/** The arrows of the cross that are held. */
const crossOf = ({ buttons }: Pad): u8 => arrowsAmong(KEYS.filter(({ button }) => buttons[button]?.pressed).map(({ key }) => key));

function arrowsOf(pad: Pad): u8 {
    const { axes: [right = 0, down = 0] } = pad;
    const held = crossOf(pad);
    const [far, other] = [Math.max(Math.abs(right), Math.abs(down)), Math.min(Math.abs(right), Math.abs(down))];
    if (held !== 0 || far < STICK) {
        return held;
    }
    const counts = (value: number): boolean => Math.abs(value) === far || other >= DIAGONAL * far;
    return (counts(right) ? (right > 0 ? Arrow.right : Arrow.left) : 0) | (counts(down) ? (down > 0 ? Arrow.down : Arrow.up) : 0);
}

function keysOf(pad: Pad): u16[] {
    const keys = KEYS.filter(({ button }) => pad.buttons[button]?.pressed).map(({ key }) => key);
    const [right = 0, down = 0] = pad.axes;
    if (Math.max(Math.abs(right), Math.abs(down)) >= STICK) {
        keys.push(Math.abs(right) > Math.abs(down) ? (right > 0 ? RIGHT : LEFT) : (down > 0 ? DOWN : UP));
    }
    return keys;
}
