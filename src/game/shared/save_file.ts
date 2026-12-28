// KOUKAI2.DAT from the outside: is this really a file with the game's saved games, and which ones? For files that a player brings along. The
// game itself reads and writes it in main_exe/core/save.ts, and checks nothing.
import { G } from "../gen/globals.ts";
import { FAME, ID_NONE, PERSONS, PORTS, SAVE_HEADER_SIZE, SAVE_SLOT_SIZE, SAVE_SLOTS, STATE_BASE } from "../gen/limits.ts";
import { Person, Port } from "../gen/types.ts";
import { isExtras, readExtras, readSettings, writeExtras } from "./save_extras.ts";

export const SAVE_FILE = "KOUKAI2.DAT";
const FILE_SIZE = SAVE_HEADER_SIZE + SAVE_SLOTS * SAVE_SLOT_SIZE;

/** What the list at the start of the file has for each saved game (save_slot_header_t). */
const ENTRY = 15, ENTRY_PORT = 12, ENTRY_HERO = 13, ENTRY_MARK = 14;
/** save_slot_header_t.mark, which the original leaves 0: the game has been saved by itself (option `auto_save`); of AUTO_SLOTS, this is the one last written or loaded. */
export const Mark = { automatic: 1, last: 2 } as const;
/** Automatic saves go to these slots by turns. They count from 0 here: for the player they are 9 and 10. */
export const AUTO_SLOTS = [8, 9] as const;
const HEROES = FAME.count;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** Years in the game's memory count from here. */
const FIRST_YEAR = 1501;

export interface SavedSlot {
    /** 1 to 10, as in the game's own list. */
    readonly number: number;
    /** "May/17/1522" */
    readonly date: string;
    readonly hero: string;
    /** Undefined: at sea. */
    readonly port: string | undefined;
    /** The port has saved it by itself. */
    readonly automatic: boolean;
}

/** Has this file the size of a KOUKAI2.DAT? Behind the slots it may have what the port's options keep (save_extras.ts). */
export const hasSaveFileSize = (data: Uint8Array): boolean => data.length === FILE_SIZE || (data.length > FILE_SIZE && isExtras(data.subarray(FILE_SIZE)));

/** The page's settings that came with this file (save_extras.ts). Undefined: none, it isn't one that was downloaded from the page. */
export const settingsIn = (data: Uint8Array): unknown => readSettings(data.subarray(FILE_SIZE));

/** The same file with these settings of the page, or without any. If a later version of the port has written what is behind the slots, the file stays as it is. */
export function withSettings(data: Uint8Array, settings: object | undefined): Uint8Array {
    const extras = readExtras(data.subarray(FILE_SIZE));
    return extras ? Uint8Array.from([...data.subarray(0, FILE_SIZE), ...writeExtras(extras, settings)]) : data;
}

/**
 * The saved games in this file, or in words why it isn't one: "has 12 bytes instead of 319591". Every saved game is there twice, as a line in
 * the list and as the game's memory, and both must tell the same. Files of other releases have another size.
 */
export function readSaveFile(data: Uint8Array): SavedSlot[] | string {
    if (!hasSaveFileSize(data)) {
        return `has ${data.length} bytes instead of ${FILE_SIZE}`;
    }
    const slots: SavedSlot[] = [];
    for (let i = 0; i < SAVE_SLOTS; i++) {
        const entry = data.subarray(1 + i * ENTRY, 1 + (i + 1) * ENTRY);
        if (entry[0] === 0) {
            continue; // nothing saved there
        }
        const start = SAVE_HEADER_SIZE + i * SAVE_SLOT_SIZE;
        const game = data.subarray(start, start + SAVE_SLOT_SIZE);
        const slot = readSlot(i + 1, entry, game);
        if (!slot) {
            return `has the right size, but what it says about saved game ${i + 1} doesn't fit together`;
        }
        slots.push(slot);
    }
    return slots;
}

/** Is this a KOUKAI2.DAT with at least one saved game? */
export function hasSaves(data: Uint8Array | undefined): data is Uint8Array {
    const saves = data && readSaveFile(data);
    return typeof saves === "object" && saves.length > 0;
}

export const sameFile = (a: Uint8Array | undefined, b: Uint8Array | undefined): boolean => a !== undefined && a.length === b?.length && a.every((byte, i) => byte === b[i]);

/** In which of the slots for automatic saves, 9 and 10, does the file have a saved game of the player's own? The next automatic ones would overwrite it. */
export function ownSavesInAutoSlots(data: Uint8Array | undefined): number[] {
    return AUTO_SLOTS.filter((slot) => {
        const entry = data?.subarray(1 + slot * ENTRY, 1 + (slot + 1) * ENTRY);
        return entry && entry[0] !== 0 && (entry[ENTRY_MARK]! & Mark.automatic) === 0;
    }).map((slot) => slot + 1);
}

function readSlot(number: number, entry: Uint8Array, game: Uint8Array): SavedSlot | undefined {
    /** The byte or the text that the game had at this address of DGROUP. */
    const at = (address: number): number => game[address - STATE_BASE]!;
    const text = (address: number): string => zeroTerminated(game.subarray(address - STATE_BASE));

    const day = at(G.save_day) + 1;
    const date = `${MONTHS[at(G.save_month)]}/${String(day).padStart(2)}/${FIRST_YEAR + at(G.resume_date)}`;
    const port = entry[ENTRY_PORT]!, hero = entry[ENTRY_HERO]!;
    const fits = zeroTerminated(entry) === date && day <= 31 && port === at(G.cur_port) && hero === at(G.hero_id)
        && hero < HEROES && (port < PORTS.count || port === ID_NONE);
    return fits ? {
        number, date, hero: text(new Person(PERSONS.base).at(hero).given_name), port: port === ID_NONE ? undefined : text(new Port(PORTS.base).at(port).name),
        automatic: (entry[ENTRY_MARK]! & Mark.automatic) !== 0,
    } : undefined;
}

function zeroTerminated(bytes: Uint8Array): string {
    const end = bytes.indexOf(0);
    return String.fromCharCode(...bytes.subarray(0, end < 0 ? 12 : end));
}
