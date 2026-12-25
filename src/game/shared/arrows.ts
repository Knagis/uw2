// The four arrow keys as bits, for two that are held together (option `arrow_keys_steer`).
import type { u16, u8 } from "../x86/int.ts";

export const Arrow = { up: 1, right: 2, down: 4, left: 8 } as const;

/** The BIOS words of the arrow keys; those of the number pad have a character as well. */
const WORDS: Readonly<Record<number, u8>> = { 0x4800: Arrow.up, 0x4D00: Arrow.right, 0x5000: Arrow.down, 0x4B00: Arrow.left };
const UP_OR_DOWN = Arrow.up | Arrow.down, RIGHT_OR_LEFT = Arrow.right | Arrow.left;

/** W, A, S and D by their scan codes, as option `more_shortcuts` makes them arrows on maps: the game decides that, the page only needs to know which ones are held. */
const LETTERS: Readonly<Record<number, u8>> = { 0x11: Arrow.up, 0x1E: Arrow.left, 0x1F: Arrow.down, 0x20: Arrow.right };

/** Is this key an arrow? */
export const isArrow = (word: u16): boolean => WORDS[word] !== undefined;

/** Is this key W, A, S or D (with a character, in any layout)? */
export const isLetterArrow = (word: u16): boolean => LETTERS[word >> 8] !== undefined && (word & 0xFF) !== 0;

/** The arrow of an arrow key, or with `letters` of W, A, S and D; else 0. */
const arrowOf = (word: u16, letters: boolean): u8 => WORDS[word] ?? (letters && isLetterArrow(word) ? LETTERS[word >> 8]! : 0);

/** The arrows among the keys that are held, in the order in which they were pressed. Of two that contradict each other the last one counts. `letters`: W, A, S and D count too. */
export function arrowsAmong(words: Iterable<u16>, letters = false): u8 {
    let arrows: u8 = 0;
    for (const word of words) {
        const arrow = arrowOf(word, letters);
        const axis = arrow & UP_OR_DOWN ? UP_OR_DOWN : arrow & RIGHT_OR_LEFT ? RIGHT_OR_LEFT : 0;
        arrows = (arrows & ~axis) | arrow;
    }
    return arrows;
}

/** One of these arrows, as a key. */
export const keyOf = (arrows: u8): u16 => Number(Object.keys(WORDS).find((word) => arrows & WORDS[Number(word)]!) ?? 0);

/** 7, 9, 1 and 3 on the number pad, with NumLock on as the game keeps it: the corner between two arrows (option `town_diagonals`). */
const DIAGONALS: Readonly<Record<number, u8>> = {
    0x4737: Arrow.up | Arrow.left, 0x4939: Arrow.up | Arrow.right, 0x4F31: Arrow.down | Arrow.left, 0x5133: Arrow.down | Arrow.right,
};

/** Is this key 7, 9, 1 or 3 on the number pad? */
export const isDiagonal = (word: u16): boolean => DIAGONALS[word] !== undefined;

/** The key of the corner between two arrows, if they are two that don't contradict each other. */
export const diagonalOf = (arrows: u8): u16 | undefined => {
    const word = Object.keys(DIAGONALS).find((key) => DIAGONALS[Number(key)] === arrows);
    return word === undefined ? undefined : Number(word);
};

/** A stick points between two arrows if the smaller of its two values is at least this part of the other one: 22.5°. */
const BETWEEN = 0.414;

/** The arrows towards which a stick points, `right` and `down`: one, or two if it points between them. */
export function arrowsToward(right: number, down: number): u8 {
    const [far, near] = [Math.max(Math.abs(right), Math.abs(down)), Math.min(Math.abs(right), Math.abs(down))];
    if (far === 0) {
        return 0;
    }
    const counts = (value: number): boolean => Math.abs(value) === far || near >= BETWEEN * far;
    return (counts(right) && right !== 0 ? (right > 0 ? Arrow.right : Arrow.left) : 0) | (counts(down) && down !== 0 ? (down > 0 ? Arrow.down : Arrow.up) : 0);
}
