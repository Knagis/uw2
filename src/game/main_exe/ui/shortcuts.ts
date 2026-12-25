// Keys that the original doesn't have. Option `more_shortcuts`: keys that lead somewhere directly from the street (what they open is in port/shortcuts.ts), the letters in the menu of a battle,
// the numbers in a duel, and Space as Enter. And `own_keys`, with which any menu can give keys a meaning of its own.
import { g } from "../../gen/globals.ts";
import { Key, last_scan_code } from "../../kl/input/kbd.ts";
import { s16, type u8 } from "../../x86/int.ts";
import { opt } from "../options.ts";

export type Shortcut = "map" | "journal" | "items" | "options";

/** The keys as the game gets them. */
const SHORTCUTS: Readonly<Record<number, Shortcut>> = {
    0x4D: "map", 0x6D: "map", 0x4A: "journal", 0x6A: "journal", 0x49: "items", 0x69: "items", [Key.esc]: "options",
};

/** What this key opens, if the option is on. */
export const shortcut_of = (key: u8): Shortcut | undefined => (opt.more_shortcuts ? SHORTCUTS[key] : undefined);

/** M opens the map of the town, there the one of the world, and closes that. */
class MapKey {
    #pressed = false;

    /** The player has pressed this key in a map. True: it was M, so the map closes. */
    public closes(key: u8): boolean {
        this.#pressed = shortcut_of(key) === "map";
        return this.#pressed;
    }

    /** Was the last map closed with M? Forgets it. */
    public take(): boolean {
        const pressed = this.#pressed;
        this.#pressed = false;
        return pressed;
    }
}

/** @unsaved no snapshot is taken while a map is open */
export const map_key = new MapKey();

/** The letter that opens something closes it, too. */
class ClosingKey {
    #open: Shortcut | undefined;

    /** `run` shows what this shortcut opens. */
    public during<T>(shortcut: Shortcut, run: () => T): T {
        this.#open = shortcut;
        try {
            return run();
        } finally {
            this.#open = undefined;
        }
    }

    /** Is something open that its letter can close? */
    public get waits(): boolean {
        return opt.more_shortcuts && this.#open !== undefined;
    }

    /** The key that a menu or a list gets: Esc in place of that letter. */
    public translated(key: u8): u8 {
        return this.waits && shortcut_of(key) === this.#open ? Key.esc : key;
    }
}

/** @unsaved no snapshot is taken while something is open */
export const closing_key = new ClosingKey();

const SPACE = 0x20;

/** Option `more_shortcuts`: Space chooses like Enter, except where a name is typed. */
class SpaceKey {
    #typing = false;

    /** `run` lets the player type a name: there Space is a space. */
    public typing<T>(run: () => T): T {
        this.#typing = true;
        try {
            return run();
        } finally {
            this.#typing = false;
        }
    }

    /** The key that a menu, a list, the number pad or the blinking arrow gets: Enter in place of Space. */
    public translated(key: u8): u8 {
        return key === SPACE && opt.more_shortcuts && !this.#typing ? Key.enter : key;
    }
}

/** @unsaved no snapshot is taken while a name is typed */
export const space_key = new SpaceKey();

/** What a key does in a menu that gives it a meaning of its own. */
export interface OwnMeaning {
    /** The cursor goes to this item. */
    readonly item?: s16;
    /** Then it is as if this key had been pressed. 0: none. */
    readonly key: u8;
}

/** Keys that mean something only in the menu that is open now. */
class OwnKeys {
    #meaning: ((key: u8) => OwnMeaning | undefined) | undefined;
    #was_used = false;

    /** `run` shows a menu. `meaning` says what a key does there; undefined: the same as in all menus. */
    public during<T>(meaning: (key: u8) => OwnMeaning | undefined, run: () => T): T {
        this.#meaning = meaning;
        try {
            return run();
        } finally {
            this.#meaning = undefined;
        }
    }

    /** What this key means, that the player has just pressed. Undefined: the same as in all menus. */
    public meaning(key: u8): OwnMeaning | undefined {
        const meaning = this.#meaning?.(key);
        this.#was_used = meaning !== undefined;
        return meaning;
    }

    /** The last key that the player pressed in a menu was one of these. So right after a menu: has he chosen with such a key? */
    public get was_used(): boolean {
        return this.#was_used;
    }
}

/** @unsaved no snapshot is taken while a menu is open */
export const own_keys = new OwnKeys();

/** W, A, S and D by their place on the keyboard (Z Q S D on a French one): their scan codes, and the arrows that they are on maps. */
const WASD: Readonly<Record<number, u8>> = { 0x11: Key.up, 0x1E: Key.left, 0x1F: Key.down, 0x20: Key.right };

/**
 * Option `more_shortcuts`: W, A, S and D are the arrow keys where something moves on a map: the hero in the street, the fleet at sea, the place for going ashore, the Port Map and the Chart. Not in
 * menus, lists and battles, where letters are letters. `key`: as the game gets it, just read.
 */
export const map_arrow = (key: u8): u8 => (opt.more_shortcuts && key > SPACE && key < 0x7F ? WASD[last_scan_code()] ?? key : key);

const SCAN_CODE_OF_1 = 0x02; // above the letters; the others count up

/** The item of the number key that was just read, if the menu has so many. */
function numbered_item(): OwnMeaning | undefined {
    const item = s16(last_scan_code() - SCAN_CODE_OF_1);
    return opt.more_shortcuts && item >= 0 && item < g.menu_count ? { item, key: Key.enter } : undefined;
}

/**
 * `run` shows a menu in which the keys 1, 2, 3, ... above the letters choose an item at once, in every keyboard layout. Those of the number pad stay what they are in all menus: 2 and 8 move
 * the cursor.
 */
export const with_number_keys = <T>(run: () => T): T => own_keys.during(numbered_item, run);

const SMALL_LETTER = 0x20; // the bit that a letter has more than the capital one

/** `run` shows a menu in which a letter chooses an item at once: the first of `letters` (capital ones) the first item, and so on. One that is grey can't be chosen this way either. */
export const with_letters = <T>(letters: string, run: () => T): T => own_keys.during((key) => {
    const item = s16(letters.indexOf(String.fromCharCode(key & ~SMALL_LETTER)));
    return opt.more_shortcuts && item >= 0 ? { item, key: Key.enter } : undefined;
}, run);
