// What the game writes on the screen, as text and with its origin: for a screen reader, a translation, a search, tests (decomp
// repo, docs/port/architecture.md 12.3 L2 and 12.4 P8). Read-only, like gfx_trace.ts.
//
// The game passes texts around as addresses, so the address says where a text comes from, and no caller has to. A name in a state
// table or a text in the program is known by its address alone. For a text that was read from a file or put together in a
// buffer, the function that did it calls noteText once; that is kept in the table of machine/assets.ts.
import { ITEMS, NOBLES, PERSONS, PORTS, SHIPS, type Table, WAITRESSES } from "../gen/limits.ts";
import { Item, Noble, Person, Port, Ship, Waitress } from "../gen/types.ts";
import type { u16, u8 } from "../x86/int.ts";
import { assets } from "./assets.ts";
import { ds } from "./mem.ts";

/** Which text it is, before anything is filled in. The same text always has the same source, so it can be the key of a translation. */
export type TextSource =
    /** A message. The number is that of text_print_message: from 1000 on it's number - 1000 in MESSAGE2.DAT, else in MESSAGE.DAT. */
    | { readonly kind: "message"; readonly number: u16 }
    /** An item of a menu in MENU.DAT. */
    | { readonly kind: "menu"; readonly menu: u16; readonly item: u16 }
    /** A story text: entry of SNR0.MES .. SNR6.MES. `line`: for an item of a menu, the line of the entry. */
    | { readonly kind: "story"; readonly script: u8; readonly entry: u16; readonly line?: u8 }
    /** A name in a state table, e.g. field "name" of port 3. */
    | { readonly kind: "name"; readonly of: string; readonly id: u8; readonly field: string }
    /** A text in the program: its address in DGROUP. It can also be a buffer between the texts, if nobody has called noteText for it. */
    | { readonly kind: "literal"; readonly address: u16 }
    /** Any other text in a file, e.g. ITEM.MES: where it begins there. */
    | { readonly kind: "file"; readonly file: string; readonly from: number }
    /** A text that the port adds for an option: its name in OUR_TEXTS (main_exe/core/our_texts.ts). */
    | { readonly kind: "ours"; readonly name: string };

/** What a text got for a %d or a %s. Texts come with their own source. */
export type TextArg = number | { readonly text: string; readonly source: TextSource | undefined };

export interface TextOrigin {
    /** Undefined: the game put the text together by itself, or the player typed it. */
    readonly source: TextSource | undefined;
    /** In the order of the template. */
    readonly args: readonly TextArg[];
}

/** A text appears on the screen. */
export interface TextShown extends TextOrigin {
    /** What can be read there: filled in, without colours and other escape sequences. "\n" starts a new line. */
    readonly text: string;
    /** Where it begins, in pixels of the whole 640 x 480 picture: the top left corner of the first character. */
    readonly x: number;
    readonly y: number;
}
export type TextListener = (shown: TextShown) => void;

/**
 * Called just before a text is drawn. While it's undefined, nothing is looked up or put together for it.
 * @unsaved listeners don't belong to the game
 */
export let textShown: TextListener | undefined;

/** Listen to all texts, or stop listening with undefined. */
export function setTextShown(listener: TextListener | undefined): void {
    textShown = listener;
}

/** The texts that appear while `run` runs. A listener, if there is one, hears them too. */
export function textsShownBy(run: () => void): TextShown[] {
    const shown: TextShown[] = [];
    const listener = textShown;
    textShown = (text) => {
        shown.push(text);
        listener?.(text);
    };
    try {
        run();
    } finally {
        textShown = listener;
    }
    return shown;
}

/** The end of the initialised data in MAIN.EXE's DGROUP. Behind it are buffers and the stack. */
const DATA_END = 0xBF31;

/** A field with a name in the records of a state table. */
interface NameField {
    readonly of: string;
    readonly table: Table;
    readonly field: string;
    readonly offset: number;
}

const NAMES: readonly NameField[] = [
    { of: "person", table: PERSONS, field: "given_name", offset: new Person(0).given_name },
    { of: "person", table: PERSONS, field: "family_name", offset: new Person(0).family_name },
    { of: "noble", table: NOBLES, field: "name", offset: new Noble(0).name },
    { of: "waitress", table: WAITRESSES, field: "name", offset: new Waitress(0).name },
    { of: "ship", table: SHIPS, field: "name", offset: new Ship(0).name },
    { of: "port", table: PORTS, field: "name", offset: new Port(0).name },
    { of: "item", table: ITEMS, field: "name", offset: new Item(0).name },
];

/** The name in a state table that begins at this address. */
function nameAt(p: u16): TextSource | undefined {
    for (const { of, table, field, offset } of NAMES) {
        const at = p - table.base - offset;
        if (at >= 0 && at < table.count * table.size && at % table.size === 0) {
            return { kind: "name", of, id: at / table.size, field };
        }
    }
    return undefined;
}

/** Says that these `size` bytes of DGROUP now hold a text from this source. `args`: what has already been filled in. */
export function noteText(p: u16, size: number, source: TextSource | undefined, args: readonly TextArg[] = []): void {
    assets.loaded(ds.number, p, size, { kind: "text", source, args });
}

/** Where the text at this address comes from. */
export function textOrigin(p: u16): TextOrigin {
    const loaded = assets.find(ds.number, p);
    if (loaded?.asset.kind === "text" && !loaded.modified) {
        return { source: loaded.asset.source, args: loaded.asset.args };
    }
    let source = nameAt(p); // a state table can also have been loaded from a file
    if (!source && loaded?.asset.kind === "file" && !loaded.modified) {
        source = { kind: "file", file: loaded.asset.file, from: loaded.from };
    }
    if (!source && !loaded && p < DATA_END) {
        source = { kind: "literal", address: p };
    }
    return { source, args: [] };
}

/** The text at this address as it can be read on the screen. */
export function plainText(p: u16): string {
    let raw = "";
    for (let c = ds.rd8(p); c !== 0; c = ds.rd8(p + raw.length)) {
        raw += String.fromCharCode(c);
    }
    const shown = raw
        .replace(/\x1B[^=BCFMRW]*(=.?.?|[BCFMR].?|W)?/gs, "") // escape sequences, see text_putc
        .replace(/[\x00-\x09\x0B-\x1F]/g, "");
    return new TextDecoder("shift_jis").decode(Uint8Array.from(shown, (c) => c.charCodeAt(0)));
}

/** Tells the listener, if there is one, that the text at this address is about to be drawn at x, y. Says nothing about pure colour changes. */
export function reportText(p: u16, x: number, y: number): void {
    const text = textShown && plainText(p);
    if (text) {
        textShown!({ ...textOrigin(p), text, x, y });
    }
}
