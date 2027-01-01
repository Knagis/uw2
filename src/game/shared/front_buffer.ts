// The finished pictures on their way from the Worker to the page, in memory that both share. There is room for two: the Worker
// always writes the one that isn't shown, so the page never sees a half-drawn picture.
import type { dac, screen } from "../machine/vga.ts";

export const WIDTH = 640;
export const HEIGHT = 480;
/** 16 colours of red, green and blue, 0..63 each. */
const PALETTE_BYTES = 16 * 3;
const PICTURE_BYTES = WIDTH * HEIGHT;

/** A rectangle of the picture, in pixels. The game's windows begin and end at whole columns of 8 pixels. */
export interface Area {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
}
/** Rows of the picture above and below the game's own 400. They stay black, but for BELOW_WHEEL. */
export const BLACK_ROWS = 40;
/** Where option `wheel_position` writes the fleet's position: in the black rows, under the middle of the steering wheel. */
export const BELOW_WHEEL: Area = { left: 504, top: HEIGHT - BLACK_ROWS + 8, width: 96, height: 16 };

/** So many windows a picture can tell; more are never open at once at sea. */
const MOST_WINDOWS = 15;
const WINDOW_BYTES = (1 + MOST_WINDOWS) * 4;

/** What the player sees at one moment. */
export interface Picture {
    /** A colour number (0..15) per pixel, row by row. */
    readonly pixels: Uint8Array;
    /** The colours: red, green and blue of number 0, then of number 1, ... The levels are the VGA's, 0..63. */
    readonly palette: Uint8Array;
    /** Menus and other windows over the view at sea, for the page's clouds (window.ts, windows_now). None anywhere else. */
    readonly windows: readonly Area[];
}

/** The mouse pointer, for a page that shows it itself. */
export interface Pointer {
    /**
     * none: the PC has no mouse. hidden: the game has taken the pointer away for the moment, or the program that runs has none; so it is before the first picture. in picture: it is
     * drawn there already.
     */
    readonly state: "none" | "hidden" | "in picture" | "shown";
    /** 24 rows of 3 bytes: 1 where the picture behind it can be seen; then as many: 1 where it is white. */
    readonly image: Uint8Array;
    /** The place it points at is this many pixels right of and below its corner. */
    readonly hotSpot: number;
    /**
     * The pixel of the picture that is the point of the arrow, for the page's own pointer. In the original the arrows that show a way point with their upper left corner, like the plain one, and that is
     * nowhere near their point; only the steering wheel has its `hotSpot`. What the game gets as the place of the mouse isn't changed by this.
     */
    readonly tip: Tip;
}
export type Tip = readonly [x: number, y: number];
export const POINTER_SIZE = 24;
const POINTER_STATES: readonly Pointer["state"][] = ["hidden", "none", "in picture", "shown"];
const POINTER_BYTES = 2 * 3 * POINTER_SIZE;

// The shared words, then the pointer, then the two pictures, each with its palette and its windows behind it
const PICTURES = 0; // pictures so far; the newest is in place number (PICTURES & 1)
const SIGNS_OF_LIFE = 1; // counts every call of publish()
const POINTER_STATE = 2; // number in POINTER_STATES
const HOT_SPOT = 3;
const HOLDS_AT_ONCE = 4; // counts the hero's looks for the next key in a town, and the pictures while a window with held buttons is open
const TIP = 5; // x | y << 8
const WORDS = 6;
const PICTURES_AT = WORDS * 4 + POINTER_BYTES;
const PLACE_BYTES = PICTURE_BYTES + PALETTE_BYTES + WINDOW_BYTES;

/** One of the two places. */
interface Place extends Omit<Picture, "windows"> {
    /** How many there are, then one word for each: left | width << 7 | top << 14 | height << 23, the first two in columns of 8 pixels. */
    readonly windowWords: Uint32Array;
    readonly all: Uint32Array;
}
const packed = ({ left, top, width, height }: Area): number => (left >> 3 | width >> 3 << 7 | top << 14 | height << 23) >>> 0;
const unpacked = (word: number): Area => ({ left: (word & 0x7F) << 3, width: (word >>> 7 & 0x7F) << 3, top: word >>> 14 & 0x1FF, height: word >>> 23 });

export class FrontBuffer {
    public readonly memory: SharedArrayBuffer;
    readonly #words: Int32Array;
    readonly #places: readonly Place[];
    readonly #pointerImage: Uint8Array;
    #shown = -1;

    /** The page calls it without memory and gives the new buffer's memory to the Worker, which makes its FrontBuffer on that. */
    public constructor(memory = new SharedArrayBuffer(PICTURES_AT + 2 * PLACE_BYTES)) {
        this.memory = memory;
        this.#words = new Int32Array(memory, 0, WORDS);
        this.#pointerImage = new Uint8Array(memory, WORDS * 4, POINTER_BYTES);
        this.#places = [0, 1].map((n) => {
            const start = PICTURES_AT + n * PLACE_BYTES;
            return {
                pixels: new Uint8Array(memory, start, PICTURE_BYTES),
                palette: new Uint8Array(memory, start + PICTURE_BYTES, PALETTE_BYTES),
                windowWords: new Uint32Array(memory, start + PICTURE_BYTES + PALETTE_BYTES, 1 + MOST_WINDOWS),
                all: new Uint32Array(memory, start, PLACE_BYTES / 4),
            };
        });
    }

    // ------------------------------------------------------------ the Worker
    /**
     * Passes on what is on the graphics card now, unless the page has the same picture already. Returns whether it is a new one. `change`: what the page shouldn't see is taken out of its copy with
     * this. `windows`: see Picture.
     */
    public publish(card: typeof screen, colors: typeof dac, change?: (pixels: Uint8Array) => void, windows: readonly Area[] = []): boolean {
        const count = Atomics.load(this.#words, PICTURES);
        const newest = this.#places[count & 1]!, next = this.#places[(count + 1) & 1]!;
        next.pixels.set(card.readCopy());
        change?.(next.pixels);
        next.palette.set(colors.readCopy().subarray(0, PALETTE_BYTES));
        const words = windows.slice(0, MOST_WINDOWS).map(packed);
        next.windowWords.fill(0).set([words.length, ...words]);
        const isNew = !same(next.all, newest.all);
        if (isNew) {
            Atomics.store(this.#words, PICTURES, count + 1);
        }
        Atomics.add(this.#words, SIGNS_OF_LIFE, 1);
        return isNew;
    }

    /** Passes on the mouse pointer as it is now. If the page looks just while it changes, it sees half of it for one of its pictures. */
    public point({ state, image, hotSpot, tip: [x, y] }: Pointer): void {
        this.#pointerImage.set(image);
        Atomics.store(this.#words, HOT_SPOT, hotSpot);
        Atomics.store(this.#words, TIP, x | y << 8);
        Atomics.store(this.#words, POINTER_STATE, POINTER_STATES.indexOf(state));
    }

    /** The hero stands or walks in a town, and no window is open; or a window is open whose buttons go on while they are held (option `hold_less_more`). */
    public fingerHoldsHere(): void {
        Atomics.add(this.#words, HOLDS_AT_ONCE, 1);
    }

    // ------------------------------------------------------------ the page
    public get pointer(): Pointer {
        const tip = Atomics.load(this.#words, TIP);
        return { state: POINTER_STATES[Atomics.load(this.#words, POINTER_STATE)]!, image: this.#pointerImage, hotSpot: Atomics.load(this.#words, HOT_SPOT), tip: [tip & 0xFF, tip >> 8] };
    }

    /** Changes at least 7 times a second where a finger that touches the screen holds the left button at once: in the streets, and in a window with held buttons. */
    public get fingerHolds(): number {
        return Atomics.load(this.#words, HOLDS_AT_ONCE);
    }

    /** The newest picture, if it is another one than the last time (black at first). Use it at once: the memory is the Worker's. */
    public take(): Picture | undefined {
        const count = Atomics.load(this.#words, PICTURES);
        if (count === this.#shown) {
            return undefined;
        }
        this.#shown = count;
        const { pixels, palette, windowWords } = this.#places[count & 1]!;
        return { pixels, palette, windows: [...windowWords.subarray(1, 1 + windowWords[0]!)].map(unpacked) };
    }

    /** Changes about 60 times a second while the game runs. */
    public get signsOfLife(): number {
        return Atomics.load(this.#words, SIGNS_OF_LIFE);
    }
}

/** A loop, because every() takes three times as long and this runs 60 times a second. */
function same(a: Uint32Array, b: Uint32Array): boolean {
    for (let i = 0; i < a.length; i++) {
        if (a[i] !== b[i]) {
            return false;
        }
    }
    return true;
}
