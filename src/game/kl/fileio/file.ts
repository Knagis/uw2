// KOEI's file functions (crt_and_lowlevel.md). Names and buffers are DS offsets, or segment and offset in the "far" ones.
// A disk error ends the program, except when opening or creating a file.
import { G } from "../../gen/globals.ts";
import { dos } from "../../machine/dos.ts";
import { DosFatal } from "../../machine/exit.ts";
import { ds } from "../../machine/mem.ts";
import { type s16, s32, type u16, u8 } from "../../x86/int.ts";
import { text_puts } from "../text/console.ts";

/** What file_open and file_create return if it didn't work: C's -1. */
export const NO_FILE: u16 = 0xFFFF;

function path_at(p: u16): string {
    let path = "";
    for (let c = ds.rd8(p); c !== 0; c = ds.rd8(p + path.length)) {
        path += String.fromCharCode(c);
    }
    return path;
}

/**
 * Beeps and hangs. The message says "disk error : cannot recover" in Japanese, which the English version can't draw: most of it looks
 * like whatever was drawn before. @addr 0000:0010
 */
export function file_fatal_disk_error(): never {
    text_puts(G.s_disk_error_fatal);
    throw new DosFatal("disk error: cannot recover");
}

/** Mode 0 = read, 1 = write, 2 = both; nothing checks it here. Returns a handle, or NO_FILE. @addr 0000:001C */
export function file_open(path: u16, _mode: u16): u16 {
    return dos.open(path_at(path)) ?? NO_FILE;
}

/** @addr 0000:0030 */
export function file_close(fd: u16): s16 {
    return dos.close(fd) ? 0 : file_fatal_disk_error();
}

/** Returns how many bytes it read: fewer than `count` at the end of the file. @addr 0000:0044 */
export function file_read(fd: u16, buf: u16, count: u16): u16 {
    return file_read_far(fd, ds.number, buf, count);
}

/** @addr 0000:005B */
export function file_read_far(fd: u16, seg: u16, off: u16, count: u16): u16 {
    return dos.read(fd, seg, off, count) ?? file_fatal_disk_error();
}

/** @addr 0000:0077 */
export function file_write(fd: u16, buf: u16, count: u16): u16 {
    return file_write_far(fd, ds.number, buf, count);
}

/** @addr 0000:008E */
export function file_write_far(fd: u16, seg: u16, off: u16, count: u16): u16 {
    return dos.write(fd, seg, off, count) ?? file_fatal_disk_error();
}

/** whence: 0 = from the start, 1 = from here, 2 = from the end. Returns the new position. @addr 0000:00AA */
export function file_seek(fd: u16, pos: s32, whence: u16): s32 {
    return s32(dos.seek(fd, pos, u8(whence)) ?? file_fatal_disk_error());
}

/** Creates an empty file. Returns a handle, or NO_FILE. @addr 0000:00C4 */
export function file_create(path: u16): u16 {
    return dos.create(path_at(path)) ?? NO_FILE;
}

/** Makes DOS write to the disk what it still keeps in memory. Here it never does, so there is nothing to do. @addr 0000:29F5 */
export function dos_disk_reset(): void {
    // see above
}

/** Called before files are opened. Perhaps it once asked for the right disk; now it does nothing. @addr 2DFF:77C6 */
export function file_hook_nop(): void {
    // empty in the original
}

/** Seeks and reads. Returns how many bytes it read. @addr 2DFF:77C9 */
export function file_read_at(fd: u16, buf: u16, count: u16, pos: s32): u16 {
    file_seek(fd, pos, 0);
    return file_read(fd, buf, count);
}

/** @addr 2DFF:77F7 */
export function file_read_far_at(fd: u16, seg: u16, off: u16, count: u16, pos: s32): u16 {
    file_seek(fd, pos, 0);
    return file_read_far(fd, seg, off, count);
}
