// Option `auto_save`: the game is saved by itself when the hero sets sail, in slots 9 and 10 by turns (decomp repo, docs/port/autosave.md). Nobody notices it: no window, no random number,
// and the running game stays as it is, byte by byte. The file says which saved games these are and which one came last (save_slot_header_t.mark), so that counts also for the next visit and for
// a file that the player brings along.
import { G, g } from "../../gen/globals.ts";
import { ID_NONE } from "../../gen/limits.ts";
import { SaveSlotHeader } from "../../gen/types.ts";
import { file_close, file_open, NO_FILE } from "../../kl/fileio/file.ts";
import { host } from "../../machine/host.ts";
import { ds } from "../../machine/mem.ts";
import { withBuffer } from "../../machine/stack.ts";
import { AUTO_SLOTS, Mark } from "../../shared/save_file.ts";
import { u16, type u8 } from "../../x86/int.ts";
import { opt } from "../options.ts";
import { HEADERS_SIZE, read_headers, READ_AND_WRITE, write_headers, write_slot } from "./save.ts";

/**
 * g.prev_port of a game saved in a port, as the menu Save writes it (options_menu): when it is loaded, the town's doors are read again (`arrive` in port/walk.ts). They aren't part of the saved game, so
 * without that the hero would find the doors of the town that was loaded last.
 */
const SAVED_IN_PORT = 0x82;

/** Is this one of the two slots for automatic saves? */
const is_auto_slot = (slot: u8): boolean => (AUTO_SLOTS as readonly number[]).includes(slot);

/** Nothing happens without KOUKAI2.DAT. */
function with_save_file(body: (fd: u16) => void): void {
    const fd = file_open(G.str_koukai2_dat, READ_AND_WRITE);
    if (fd !== NO_FILE) {
        body(fd);
        file_close(fd);
    }
}

/** The list of the saved games, in a buffer. Afterwards the stack is as before, also below its end: the original sometimes uses what is left there. */
function with_headers(fd: u16, body: (headers: SaveSlotHeader) => void): void {
    withBuffer(HEADERS_SIZE, (buffer) => {
        const before = ds.readCopy(buffer, HEADERS_SIZE);
        const headers = new SaveSlotHeader(buffer);
        read_headers(fd, headers);
        body(headers);
        ds.write(buffer, before);
    });
}

/** From now on this one of AUTO_SLOTS is the one last written or loaded. */
function mark_last(headers: SaveSlotHeader, last: u8): void {
    for (const slot of AUTO_SLOTS) {
        const header = headers.at(slot);
        header.mark = slot === last ? header.mark | Mark.last : header.mark & ~Mark.last;
    }
}

/**
 * Saves the game now, if the option is on and 5 minutes have passed since the last automatic save or since a game was loaded: in an empty one of AUTO_SLOTS if there is one, else
 * not in the one written or loaded last.
 */
export function save_automatically(): void {
    if (!opt.auto_save || !host.saveDue) {
        return;
    }
    with_save_file((fd) => with_headers(fd, (headers) => {
        const [first, second] = AUTO_SLOTS;
        const is_empty = (slot: u8): boolean => ds.rd8(headers.at(slot).date) === 0;
        const slot = is_empty(first) ? first : is_empty(second) ? second : (headers.at(first).mark & Mark.last) === 0 ? first : second;
        const { year, month, day, tick } = g.resume_date, { prev_port } = g;
        g.prev_port = SAVED_IN_PORT;
        write_slot(fd, slot, headers, () => {
            headers.at(slot).mark = Mark.automatic;
            mark_last(headers, slot);
        });
        Object.assign(g.resume_date, { year, month, day, tick });
        g.prev_port = prev_port;
        host.setSaveDue(false);
    }));
}

/**
 * The player has loaded this slot. `headers`: the list of all. The next automatic save comes 5 minutes later, whichever it was. If it is one of
 * AUTO_SLOTS, it counts as the last one: a player who goes back to it twice still finds the older one, too. In a new game the first departure saves.
 */
export function auto_save_loaded(slot: u8, headers: SaveSlotHeader): void {
    const { mark } = headers.at(slot);
    host.setSaveDue(false);
    if ((mark & Mark.automatic) !== 0 && g.cur_port !== ID_NONE) {
        g.prev_port = SAVED_IN_PORT; // automatic saves written before 2026-12-19 lack it
    }
    if (opt.auto_save && is_auto_slot(slot) && (mark & Mark.last) === 0) {
        mark_last(headers, slot);
        with_save_file((fd) => write_headers(fd, headers));
    }
}
