// Option `list_drag`: a list that is longer than its window is pulled up and down by its rows, as on a phone, and goes on for a while after a quick pull. Here is only how fast and how far;
// list.ts scrolls.
import { host } from "../../machine/host.ts";
import { s16, s32 } from "../../x86/int.ts";
import { ldiv, lmul } from "../../x86/longmath.ts";

/** So many pixels up or down, half a row, and it's a pull. A click or a tap may shake a little. */
const PULLS_FROM = 8;
/** What counts for the speed is the way in the last so many timer interrupts, a tenth of a second. A shorter time is taken for that long, a thirtieth. */
const LOOKS_BACK = 29, SHORTEST = 10;
/** One pixel, for speeds and places: they are counted in 65,536ths. A row has 16 pixels. */
const PIXEL = 0x10000, ROW_SHIFT = 20, HALF_ROW = 0x80000;
/** Pixels in a timer interrupt, a 291st of a second: from this speed on the list goes on by itself, and below the other one it stands: from 9 rows a second to under 4. */
const GOES_ON_FROM = 0x8000, STANDS_BELOW = 0x3400;
/** Each timer interrupt takes this part of the speed: after a third of a second a third of it is left. */
const SLOWS_BY = 95;

/** The mouse or a finger, which holds a row since it was pressed there. */
export class Hand {
    readonly #from: s16;
    /** Where it was at each of the last timer interrupts, up to LOOKS_BACK, and one from before that. */
    readonly #places: { readonly at: number; readonly y: s16 }[] = [];
    #pulls = false;

    public constructor(y: s16) {
        this.#from = y;
        this.moves_to(y);
    }

    /** Has it gone so far that it doesn't choose the row any more? */
    public get pulls(): boolean {
        return this.#pulls;
    }

    public moves_to(y: s16): void {
        this.#pulls ||= Math.abs(s16(y - this.#from)) >= PULLS_FROM;
        const places = this.#places, at = host.irq0;
        if (places.at(-1)?.at === at) {
            places.pop();
        }
        places.push({ at, y });
        while (places[1] && at - places[1].at >= LOOKS_BACK) {
            places.shift();
        }
    }

    /** How fast it is, down, in PIXEL. */
    public get speed(): s32 {
        const [first, last] = [this.#places[0]!, this.#places.at(-1)!];
        return ldiv(lmul(s16(last.y - first.y), PIXEL), Math.max(last.at - first.at, SHORTEST));
    }
}

/** A list that goes on by itself, slower and slower, after the hand has let go. */
export class Glide {
    #row: s16;
    /** How far the list is scrolled: `#row` is this without the pixels. */
    #place: s32;
    #speed: s32;
    #at = host.irq0;

    /** `row`: the first one in the window when the hand lets go. */
    public constructor(row: s16, speed: s32) {
        this.#row = row;
        this.#place = s32((row << ROW_SHIFT) + HALF_ROW);
        this.#speed = speed;
    }

    /** The first row in the window after the last call of `goes_to`. */
    public get row(): s16 {
        return this.#row;
    }

    public get goes_on(): boolean {
        return Math.abs(this.#speed) >= STANDS_BELOW;
    }

    /** The first row in the window now, also beyond the ends of the list. */
    public goes_to(): s16 {
        for (; this.#at < host.irq0 && this.goes_on; this.#at++) {
            this.#speed = s32(this.#speed - ldiv(this.#speed, SLOWS_BY));
            this.#place = s32(this.#place + this.#speed);
        }
        this.#row = s16(this.#place >> ROW_SHIFT);
        return this.#row;
    }
}

/** What the list does when the hand has let go; `row`: the first one in the window. The rows go on where they were pulled, so it's scrolled the other way. Undefined: it stands. */
export const glide_after = (hand: Hand, row: s16): Glide | undefined => (hand.pulls && Math.abs(hand.speed) >= GOES_ON_FROM ? new Glide(row, s32(-hand.speed)) : undefined);
