// Which arrow keys are held together. The game hears of it with the key (Input.arrows), and once more when the player lets go of one of two.
import { Arrow, arrowsAmong, diagonalOf, isDiagonal, isLetterArrow, keyOf } from "../game/shared/arrows.ts";
import { LooksHere, stickWord } from "../game/shared/input_ring.ts";
import type { u16, u8 } from "../game/x86/int.ts";
import { isDirection } from "./keys.ts";

/** Nobody lets go of two keys at the same time. Only when one is held for so many milliseconds longer it counts alone. */
const TOGETHER_MS = 120;

export class HeldArrows {
    /** What the game has heard, and what is different since when. */
    #told: u8 = 0;
    #now: u8 = 0;
    #since = 0;

    /** The game has got a key with these. */
    public told(arrows: u8): void {
        this.#told = this.#now = arrows;
    }

    /** Call it once per frame with the arrows that are held. Returns a key if the game should hear that they are others now. `now`: milliseconds. */
    public changed(arrows: u8, now: number): u16 | undefined {
        if (arrows !== this.#now) {
            this.#now = arrows;
            this.#since = now;
        }
        if (arrows === 0 || arrows === this.#told || now - this.#since < TOGETHER_MS) {
            return undefined;
        }
        this.#told = arrows;
        return keyOf(arrows);
    }
}

/** Two arrows that are held together count as their corner only after so many milliseconds: who changes from one direction to another holds both for a moment. */
const CORNER_AFTER_MS = 200;

/** Two arrows held together, and since when. */
class Corner {
    #arrows: u8 = 0;
    #since = 0;

    /** The key of the corner between these arrows, if they are two that have been held together long enough. */
    public of(arrows: u8, now: number): u16 | undefined {
        if (arrows !== this.#arrows) {
            this.#arrows = arrows;
            this.#since = now;
        }
        return now - this.#since >= CORNER_AFTER_MS ? diagonalOf(arrows) : undefined;
    }
}

/** What the gamepad holds (gamepad.ts). */
export interface PadHeld {
    /** The direction pressed last that is still held, as a key; 0: none. */
    readonly direction: u16;
    /** The arrows of its cross that are held. */
    readonly cross: u8;
    /** Its stick (stickWord), if it is pushed and no arrow of the cross is held; else 0. */
    readonly stick: number;
}

/** Options that change which keys walk. */
export interface WayKeys {
    /** `town_diagonals`: 7, 9, 1 and 3 are directions, two arrows held together are their corner, and the stick says where it points. */
    readonly diagonals: boolean;
    /** `more_shortcuts`: W, A, S and D are arrows. */
    readonly letters: boolean;
}

/** Is this key a direction for walking? */
export const isWay = (word: u16, { diagonals, letters }: WayKeys): boolean => isDirection(word) || (diagonals && isDiagonal(word)) || (letters && isLetterArrow(word));

/** In which direction the hero walks on while keys are held: what InputRing.hold gets. The keyboard counts first. */
export class HeldWay {
    readonly #keys = new Corner();
    readonly #pad = new Corner();

    /** `keys`: those of the keyboard that are held, the one pressed last at the end. `now`: milliseconds. */
    public of(keys: readonly u16[], pad: PadHeld, options: WayKeys, now: number): { readonly direction: u16; readonly stick: number; readonly fromKeys: boolean } {
        const { diagonals } = options;
        const corner = this.#keys.of(diagonals ? arrowsAmong(keys, options.letters) : 0, now);
        const key = corner ?? keys.findLast((word) => isWay(word, options)) ?? 0;
        if (key !== 0) {
            return { direction: key, stick: 0, fromKeys: true };
        }
        const crossed = this.#pad.of(diagonals ? pad.cross : 0, now);
        return { direction: crossed ?? pad.direction, stick: diagonals && crossed === undefined && pad.direction !== 0 ? pad.stick : 0, fromKeys: false };
    }
}

/**
 * Does Shift with this key (KeyboardEvent.code: an arrow, or W A S D by their place) look around, where the game says that these keys do (`here`, Device.looksHere)? W A S D only with
 * `letters` (option `more_shortcuts`), and only in the street, where they walk; elsewhere Shift with them is what it always was, e.g. a capital letter in a name.
 */
export const looksWithShift = (code: string, here: LooksHere, letters: boolean): boolean =>
    code.startsWith("Arrow") ? here !== LooksHere.none : letters && here === LooksHere.letters;

/** Looking around with keys is as fast as with the stick pushed so far (LiveHost.look). */
const KEYS_LOOK = 0.6;

/** Where the player looks around (InputRing.lookAround): with these arrows of the keys, or else as the gamepad's right stick says (stickWord). 0: he doesn't. */
export function lookWord(keys: u8, stick: number): number {
    if (keys === 0) {
        return stick;
    }
    const right = keys & Arrow.right ? KEYS_LOOK : keys & Arrow.left ? -KEYS_LOOK : 0, down = keys & Arrow.down ? KEYS_LOOK : keys & Arrow.up ? -KEYS_LOOK : 0;
    return stickWord(right, down);
}
