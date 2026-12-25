// KOEI's LS11 archives, all *.LZW files (formats.md, "LS10 / LS11 archives"). An entry is a stream of bits. A code is a number of
// 1 bits, a 0 bit, and then as many bits again. Below 256 it's a byte, looked up in the archive's dictionary; from 256 on it says
// how far back to look for data that repeats, and the next code says how much.
//
// The file is read in steps of 1 KB. The state (position in the buffer, bits left) is in DGROUP, the buffer on the stack.
import { g } from "../../gen/globals.ts";
import { onEntryDecoded } from "../../machine/assets.ts";
import { dos } from "../../machine/dos.ts";
import { ds, ram } from "../../machine/mem.ts";
import { withBuffer } from "../../machine/stack.ts";
import { mul16, s16, s32, s8, u16, u32, u8 } from "../../x86/int.ts";
import { file_read, file_read_at, file_seek } from "../fileio/file.ts";

const END_OF_FILE = -1;
const BUFFER_SIZE = 0x400;

const DICTIONARY = 0x10; // in the file
const DICTIONARY_SIZE = 0x100;
const DIRECTORY = 0x110;
const DIRECTORY_ENTRY = 12; // three numbers, high byte first: packed size, size, position

/** @addr 2DFF:7828 */
export function ls11_bits_reset(): void {
    g.ls11_bitcount = 0;
    g.ls11_bitbuf = 0;
    g.ls11_buf_left = 0;
}

/** The next byte of the file, or -1. @addr 2DFF:7837 */
export function ls11_file_getc(): s16 {
    if (g.ls11_buf_left === 0) {
        g.ls11_buf_left = file_read(g.ls11_fd, g.ls11_buf, BUFFER_SIZE);
        if (s16(g.ls11_buf_left) <= 0) {
            return END_OF_FILE;
        }
        g.ls11_buf_ptr = g.ls11_buf;
    }
    return next_byte();
}

/** ls11_file_getc for files that are also read elsewhere in between: it keeps its own position. @addr 2DFF:7874 */
export function ls11_file_getc_tracked(): s16 {
    if (g.ls11_buf_left === 0) {
        g.ls11_buf_left = file_read_at(g.ls11_fd, g.ls11_buf, BUFFER_SIZE, s32(g.ls11_file_pos));
        if (s16(g.ls11_buf_left) <= 0) {
            return END_OF_FILE;
        }
        g.ls11_file_pos = u32(g.ls11_file_pos + g.ls11_buf_left);
        g.ls11_buf_ptr = g.ls11_buf;
    }
    return next_byte();
}

function next_byte(): u8 {
    g.ls11_buf_left = u16(g.ls11_buf_left - 1);
    const p = g.ls11_buf_ptr;
    g.ls11_buf_ptr = u16(p + 1);
    return ds.rd8(p);
}

/** The next n bits, highest first, or -1 at the end of the file. @addr 2DFF:78BD */
export function ls11_read_bits(n: u16): s16 {
    let value: u16 = 0;
    for (let left: u16 = n; left !== 0; left--) {
        if (g.ls11_bitcount === 0) {
            const byte = ls11_file_getc();
            if (byte === END_OF_FILE) {
                return END_OF_FILE;
            }
            g.ls11_bitbuf = u8(byte);
            g.ls11_bitcount = 8;
        }
        g.ls11_bitcount = u8(g.ls11_bitcount - 1);
        value = u16((value << 1) | (g.ls11_bitbuf >> 7));
        g.ls11_bitbuf = u8(g.ls11_bitbuf << 1);
    }
    return s16(value);
}

/** The next code, or -1 at the end of the file. @addr 2DFF:7912 */
export function ls11_read_code(): s16 {
    let high: u16 = 0;
    let length: u16 = 0;
    do {
        const bit = ls11_read_bits(1);
        if (bit === END_OF_FILE) {
            return END_OF_FILE;
        }
        high = u16((high << 1) | bit);
        length++;
    } while (high & 1);
    const low = ls11_read_bits(length);
    return low === END_OF_FILE ? END_OF_FILE : s16(high + low);
}

/** ls11_read_code with ls11_file_getc_tracked. At the end of the file it forgets the bits it has already read. @addr 0000:2BAA */
export function ls11_read_code_tracked(): s16 {
    let byte: u8 = g.ls11_bitbuf;
    let bits: s8 = s8(g.ls11_bitcount);
    const next_bit = (): s16 => {
        bits = s8(bits - 1);
        if (bits < 0) {
            const next = ls11_file_getc_tracked();
            if (next === END_OF_FILE) {
                return END_OF_FILE;
            }
            byte = u8(next);
            bits = 7;
        }
        const bit = byte >> 7;
        byte = u8(byte << 1);
        return bit;
    };

    let high: u16 = 0;
    let low: u16 = 0;
    let length: u16 = 0;
    do {
        const bit = next_bit();
        if (bit === END_OF_FILE) {
            return END_OF_FILE;
        }
        high = u16((high << 1) | bit);
        length++;
    } while (high & 1);
    for (; length !== 0; length--) {
        const bit = next_bit();
        if (bit === END_OF_FILE) {
            return END_OF_FILE;
        }
        low = u16((low << 1) | bit);
    }
    g.ls11_bitbuf = byte;
    g.ls11_bitcount = u8(bits);
    return s16(high + low);
}

/** Reads the archive's dictionary into `dict`, 256 bytes; the decoders need it. Returns dict. @addr 2DFF:795B */
export function ls11_read_dict(fd: u16, dict: u16): u16 {
    file_seek(fd, DICTIONARY, 0);
    file_read(fd, dict, DICTIONARY_SIZE);
    return dict;
}

/** Does exactly what ls11_read_dict does. @addr 2DFF:7CA6 */
export function ls11_read_dict_at(fd: u16, dict: u16): u16 {
    file_read_at(fd, dict, DICTIONARY_SIZE, DICTIONARY);
    return dict;
}

/**
 * Decodes an archive entry to seg:off. max_len = 0: all of it. Returns the size, without the few bytes that a repetition at the
 * end may write beyond it. @addr 2DFF:798A
 */
export function ls11_decode_far(fd: u16, seg: u16, off: u16, max_len: u16, entry: u16, dict: u16): u16 {
    return decode(fd, seg, off, max_len, entry, dict, (position) => {
        g.ls11_file_pos = position;
        file_seek(fd, s32(position), 0);
        return ls11_read_code;
    });
}

/** ls11_decode_far to a near pointer. @addr 2DFF:7B2F */
export function ls11_decode_near(fd: u16, dst: u16, max_len: u16, entry: u16, dict: u16): u16 {
    return decode(fd, ds.number, dst, max_len, entry, dict, (position) => {
        file_seek(fd, s32(position), 0);
        return ls11_read_code;
    });
}

/** ls11_decode_far with ls11_file_getc_tracked. @addr 2DFF:7CC3 */
export function ls11_decode_far_tracked(fd: u16, seg: u16, off: u16, max_len: u16, entry: u16, dict: u16): u16 {
    return decode(fd, seg, off, max_len, entry, dict, (position) => {
        g.ls11_file_pos = position;
        return ls11_read_code_tracked;
    });
}

/** What the three decoders share. `start` gets the position of the packed data and returns the function that reads its codes. */
function decode(
    fd: u16, seg: u16, off: u16, max_len: u16, entry: u16, dict: u16, start: (position: u32) => () => s16,
): u16 {
    return withBuffer(BUFFER_SIZE + DIRECTORY_ENTRY, (buffer) => {
        g.ls11_fd = fd;
        g.ls11_buf = buffer;

        const header = u16(buffer + BUFFER_SIZE);
        file_read_at(fd, header, DIRECTORY_ENTRY, s32(u16(mul16(entry, DIRECTORY_ENTRY) + DIRECTORY)));
        let size = big_endian(u16(header + 4));
        // the original compares only the lower half of the size, so the limit can fail for entries over 64 KB
        if (max_len !== 0 && u16(size) > max_len) {
            size = u32(max_len);
        }
        const read_code = start(big_endian(u16(header + 8)));
        ls11_bits_reset();
        const written = unpack(seg, off, s32(size), dict, read_code);
        onEntryDecoded(seg, off, written, { kind: "ls11", file: dos.nameOf(fd), entry, limit: max_len });
        return u16(size);
    });
}

const big_endian = (p: u16): u32 =>
    u32((ds.rd8(p) << 24) | (ds.rd8(p + 1) << 16) | (ds.rd8(p + 2) << 8) | ds.rd8(p + 3));

/**
 * Returns how many bytes it wrote: `size` or a few more. After the end of the file every code is -1, which writes the byte before
 * the dictionary.
 */
function unpack(seg: u16, off: u16, size: s32, dict: u16, read_code: () => s16): number {
    let written = 0;
    const put = (value: u8): void => ram.wr8(seg, off + written++, value);
    let left: s32 = size;
    do {
        const code = read_code();
        if (code < DICTIONARY_SIZE) {
            put(ds.rd8(dict + code));
            left = s32(left - 1);
        } else {
            const length = s16(read_code() + 3);
            const back = code - DICTIONARY_SIZE;
            for (let i = 0; i < length; i++) {
                put(ram.rd8(seg, off + written - back));
            }
            left = s32(left - length);
        }
    } while (left > 0);
    return written;
}
