// The keyboard: turns the browser's key events into the words that the PC's BIOS would give the game, scan code << 8 | ASCII
// (decomp repo, docs/port/architecture.md 5.2). Only keys that the game uses are taken; everything else stays with the browser.
import type { u16 } from "../game/x86/int.ts";

/** Does this key move something: an arrow, or 8, 4, 6, 2 on the number pad? */
export const isDirection = (word: u16): boolean => [0x48, 0x4B, 0x4D, 0x50].includes(word >> 8);

/** F1 to F4, the keys of the game's four command buttons. */
export const isCommandKey = (word: u16): boolean => [0x3B, 0x3C, 0x3D, 0x3E].includes(word >> 8);

/** A key that opens something with the option `more_shortcuts`: M, J, I, Esc. */
export const isShortcut = (word: u16): boolean => [0x6D, 0x6A, 0x69].includes((word & 0xFF) | 0x20) || (word & 0xFF) === 0x1B;

/** What keyWord looks at in a KeyboardEvent. */
export interface KeyPress {
    /** Which key, by its place on the keyboard: "KeyA". */
    readonly code: string;
    /** What it types with the player's keyboard layout: "a", or a name such as "ArrowUp". */
    readonly key: string;
    readonly shiftKey: boolean;
    readonly ctrlKey: boolean;
    readonly altKey: boolean;
    readonly metaKey: boolean;
    getModifierState(name: string): boolean;
}

/** Neighbouring keys. */
interface Row {
    /** Scan code of the first; the others count up. */
    readonly first: number;
    readonly codes: readonly string[];
    /** What they type alone, and with Shift. */
    readonly plain: string;
    readonly shifted: string;
}

/** The keys of a US keyboard that type something. */
const ROWS: readonly Row[] = [
    {
        first: 0x02, plain: "1234567890-=", shifted: "!@#$%^&*()_+",
        codes: [..."1234567890"].map((digit) => `Digit${digit}`).concat("Minus", "Equal"),
    },
    { first: 0x10, plain: "qwertyuiop[]", shifted: "QWERTYUIOP{}", codes: letters("QWERTYUIOP").concat("BracketLeft", "BracketRight") },
    { first: 0x1E, plain: "asdfghjkl;'`", shifted: 'ASDFGHJKL:"~', codes: letters("ASDFGHJKL").concat("Semicolon", "Quote", "Backquote") },
    { first: 0x2B, plain: "\\zxcvbnm,./", shifted: "|ZXCVBNM<>?", codes: ["Backslash", ...letters("ZXCVBNM"), "Comma", "Period", "Slash"] },
    { first: 0x39, plain: " ", shifted: " ", codes: ["Space"] },
    { first: 0x56, plain: "\\", shifted: "|", codes: ["IntlBackslash"] },
];

function letters(row: string): string[] {
    return [...row].map((letter) => `Key${letter}`);
}

interface Typing {
    readonly scan: number;
    readonly plain: string;
    readonly shifted: string;
}

const TYPING: ReadonlyMap<string, Typing> = new Map(ROWS.flatMap(({ first, codes, plain, shifted }) =>
    codes.map((code, i): [string, Typing] => [code, { scan: first + i, plain: plain[i]!, shifted: shifted[i]! }])));

/** Keys that always give the same word. */
const FIXED: Readonly<Record<string, number>> = {
    Escape: 0x011B, Backspace: 0x0E08, Enter: 0x1C0D,
    F1: 0x3B00, F2: 0x3C00, F3: 0x3D00, F4: 0x3E00,
    ArrowUp: 0x4800, PageUp: 0x4900, ArrowLeft: 0x4B00, ArrowRight: 0x4D00, ArrowDown: 0x5000, PageDown: 0x5100, Delete: 0x5300,
    NumpadDivide: 0x352F, NumpadMultiply: 0x372A, NumpadSubtract: 0x4A2D, NumpadAdd: 0x4E2B, NumpadEnter: 0x1C0D,
};

/**
 * The number pad from scan code 0x47 on, without - and +, which are in FIXED. With Shift its keys are the arrows etc., which have the
 * same scan codes.
 */
const NUMBER_PAD = ["7", "8", "9", "-", "4", "5", "6", "+", "1", "2", "3", "0", "Decimal"].map((name) => `Numpad${name}`);
const PAD_TYPES = "789-456+1230.";

/** The BIOS word for a key press. Undefined: the game doesn't use this key, so leave it to the browser. */
export function keyWord(press: KeyPress): u16 | undefined {
    if (press.ctrlKey || press.altKey || press.metaKey) {
        return undefined;
    }
    const fixed = FIXED[press.code];
    if (fixed !== undefined) {
        return fixed;
    }
    const pad = NUMBER_PAD.indexOf(press.code);
    if (pad >= 0) {
        return (0x47 + pad) << 8 | (padMoves(press) ? 0 : PAD_TYPES.charCodeAt(pad));
    }
    const typing = TYPING.get(press.code);
    return typing && typing.scan << 8 | character(press, typing).charCodeAt(0);
}

/**
 * The game keeps NumLock on, so the number pad types digits whatever the light on the player's keyboard says; Shift gives the arrows.
 * Windows hides Shift in that case: then NumLock is on, but the key has the name of an arrow.
 */
function padMoves(press: KeyPress): boolean {
    return press.shiftKey || (press.getModifierState("NumLock") && press.key.length > 1 && press.key !== "Unidentified");
}

/** The character of the player's own layout, or that of a US keyboard if the game couldn't show it. */
function character(press: KeyPress, { plain, shifted }: Typing): string {
    if (press.key.length === 1 && press.key >= " " && press.key <= "~") {
        return press.key;
    }
    const isLetter = plain >= "a" && plain <= "z";
    const upper = press.shiftKey !== (isLetter && press.getModifierState("CapsLock"));
    return upper ? shifted : plain;
}
