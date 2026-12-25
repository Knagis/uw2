// The texts in MESSAGE.DAT, MESSAGE2.DAT and MENU.DAT (formats.md, Text files). Each file starts with a table of 16-bit positions, high
// byte first.
import { g, G } from "../../gen/globals.ts";
import { file_read_at } from "../../kl/fileio/file.ts";
import { str_len } from "../../kl/str.ts";
import { text_columns } from "../../kl/text/console.ts";
import { text_vprintf } from "../../kl/text/printf.ts";
import { ds } from "../../machine/mem.ts";
import { withBuffer } from "../../machine/stack.ts";
import { noteText } from "../../machine/text_trace.ts";
import { mul16, s32, u16 } from "../../x86/int.ts";

const ENTRY_SIZE = 256; // what is read of an entry: more than the longest one has

/** From this number on a message is in MESSAGE2.DAT. */
const MESSAGE2_FIRST = 1000; // not a table size

/** Position of an entry in its file. */
function entry_position(fd: u16, entry: u16): u16 {
    return withBuffer(2, (p: u16) => {
        file_read_at(fd, p, 2, s32(mul16(entry, 2)));
        return u16((ds.rd8(p) << 8) | ds.rd8(p + 1));
    });
}

/** Reads a message and calls `use` with its address. */
function with_entry<T>(fd: u16, entry: u16, number: u16, use: (text: u16) => T): T {
    return withBuffer(ENTRY_SIZE, (text: u16) => {
        file_read_at(fd, text, ENTRY_SIZE, s32(entry_position(fd, entry)));
        noteText(text, ENTRY_SIZE, { kind: "message", number });
        return use(text);
    });
}

function print_entry(fd: u16, entry: u16, number: u16, args: readonly number[]): void {
    with_entry(fd, entry, number, (text) => text_vprintf(args, text));
}

/** How many columns a message of MESSAGE.DAT needs, if it has no values. The original never measures messages: it knows their lengths. */
export function message_columns(id: u16): u16 {
    return with_entry(g.message_dat_handle, id, id, text_columns);
}

/** Writes a message of MESSAGE.DAT. For `args` see text_vprintf. @addr 2DFF:5CAE */
export function text_vprint_message1(id: u16, args: readonly number[]): void {
    print_entry(g.message_dat_handle, id, id, args);
}

/** Writes a message of MESSAGE2.DAT, where the first one has the number 0. @addr 2DFF:5CFA */
export function text_vprint_message2(id: u16, args: readonly number[]): void {
    print_entry(g.message2_dat_handle, id, u16(id + MESSAGE2_FIRST), args);
}

/** Reads a message, numbered as for text_print_message, and calls `use` with its address. */
export function with_message<T>(id: u16, use: (text: u16) => T): T {
    return id < MESSAGE2_FIRST ? with_entry(g.message_dat_handle, id, id, use) : with_entry(g.message2_dat_handle, u16(id - MESSAGE2_FIRST), id, use);
}

/**
 * Writes a message: 0..999 from MESSAGE.DAT, from 1000 on from MESSAGE2.DAT. The values follow in the order of the message's %d, %s, ...:
 * numbers as they are, strings by their address, e.g. `text_print_message(0xD, port.name, price)`. Too many do no harm.
 * @addr 2DFF:5D46
 */
export function text_print_message(id: u16, ...args: number[]): void {
    if (id < MESSAGE2_FIRST) {
        text_vprint_message1(id, args);
    } else {
        text_vprint_message2(u16(id - MESSAGE2_FIRST), args);
    }
}

/**
 * Reads the items of a menu. Their texts go to `buf` (`max` bytes are read), their addresses to `items`, and width and number to
 * g.menu_item_width and g.menu_item_count.
 * @addr 2DFF:5D70
 */
export function menu_read_entry(id: u16, items: u16, buf: u16, max: u16): void {
    const fd = g.menu_dat_handle;
    const at = entry_position(fd, id);
    file_read_at(fd, G.menu_item_width, 1, s32(at));
    file_read_at(fd, G.menu_item_count, 1, s32(at + 1));
    file_read_at(fd, buf, max, s32(at + 2));
    let text = buf;
    for (let item = 0; item < g.menu_item_count; item++) {
        ds.wr16(items + 2 * item, text);
        const size = u16(str_len(text) + 1);
        noteText(text, size, { kind: "menu", menu: id, item });
        text = u16(text + size);
    }
}

/** menu_read_entry with a buffer of 256 bytes. @addr 2DFF:5E1A */
export function menu_load(id: u16, items: u16, buf: u16): void {
    menu_read_entry(id, items, buf, ENTRY_SIZE);
}
