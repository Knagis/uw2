// COLONY.DAT: name and description of every discovery (formats.md).
import { G, g } from "../../gen/globals.ts";
import type { DiscoveryId } from "../../gen/ids.ts";
import { file_close, file_hook_nop, file_read_at } from "../../kl/fileio/file.ts";
import { noteText } from "../../machine/text_trace.ts";
import { imul16, s32, u16 } from "../../x86/int.ts";
import { file_open_or_exit } from "./files.ts";

/** One discovery: its name, the number of its picture in KAO.LZW, and from COLONY_TEXT on what is known about it. */
export const COLONY_RECORD_SIZE = 0x125;
export const COLONY_TEXT = 26;

/** @addr 2DFF:6D4E */
export function file_open_colony(): void {
    file_hook_nop();
    g.fh_colony = file_open_or_exit(G.str_colony_dat);
}

/** @addr 2DFF:6D60 */
export function file_close_colony(): void {
    file_hook_nop();
    file_close(g.fh_colony);
}

/** Reads the record of a discovery from the open file to `buf`, COLONY_RECORD_SIZE bytes. */
export function read_colony_record(file: u16, discovery: DiscoveryId, buf: u16): void {
    const from = u16(imul16(discovery, COLONY_RECORD_SIZE));
    file_read_at(file, buf, COLONY_RECORD_SIZE, s32(from));
    const note = (at: number, size: number): void => noteText(u16(buf + at), size, { kind: "file", file: "COLONY.DAT", from: from + at });
    note(0, COLONY_TEXT - 1);
    note(COLONY_TEXT, COLONY_RECORD_SIZE - COLONY_TEXT);
}

/** read_colony_record from the file of file_open_colony. @addr 2DFF:6D70 */
export function file_read_colony(discovery: DiscoveryId, buf: u16): void {
    read_colony_record(g.fh_colony, discovery, buf);
}
