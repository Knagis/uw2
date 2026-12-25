// The pictures of the intro: OPGRAPH.LZW has 16 parts, each a table of packed pictures (decomp repo, docs/re/open_end.md section 3). A part is unpacked
// into a buffer of 64 KB with the LS11 decoder, and a picture of it into another one, in the layout that the blitters draw from.
import { OG, og } from "../gen/open_globals.ts";
import { ls11_decode_far_tracked } from "../kl/ls11/ls11.ts";
import { mem_get_seg } from "../kl/mem/mem.ts";
import { assets } from "../machine/assets.ts";
import { host } from "../machine/host.ts";
import { ram } from "../machine/mem.ts";
import { LOAD_SEG } from "../machine/mz.ts";
import { mul16, s16, shl16, u16, u32, u8 } from "../x86/int.ts";
import { PART_CLOCKS, PICTURE_CLOCKS } from "./pauses.ts";

/** Which part is in the buffer with this handle, for the time that unpacking its pictures takes. @unsaved OPEN.EXE has no snapshots */
const parts = new Map<u16, u16>();

/**
 * Unpacks part `part` of OPGRAPH.LZW into the buffer with this handle. The original computes a while (pauses.ts), and so does a live game; not a function
 * of the original.
 */
export function load_part(buffer: u16, part: u16): void {
    ls11_decode_far_tracked(og.opgraph_fd, mem_get_seg(s16(buffer)), 0, 0, part, OG.opgraph_dict);
    parts.set(buffer, part);
    host.busy(PART_CLOCKS[part] ?? 0);
}

/**
 * Unpacks picture `record` of the part in buffer `part` into buffer `picture`, `paras` paragraphs of 16 bytes into it; in the original's order of
 * mem_get_seg, and as slowly.
 */
export function unpack(part: u16, record: u16, picture: u16, paras: u16 = 0): void {
    const offset = op_record_offset(record, mem_get_seg(s16(part)));
    const pic_seg = u16(mem_get_seg(s16(picture)) + paras);
    op_decode_record(mem_get_seg(s16(part)), pic_seg, offset);
    host.busy(PICTURE_CLOCKS[parts.get(part) ?? 0]?.[record] ?? 0);
}

/**
 * Where a picture begins in a part: the part starts with a table of big-endian offsets, 4 bytes for each picture.
 * @addr OPEN:0000:4F08
 */
export function op_record_offset(record: u16, seg: u16): u32 {
    let at = shl16(record, 2);
    let offset = 0;
    for (let i = 0; i < 4; i++) {
        offset = u32(offset * 0x100 + ram.rd8(seg, at));
        at = (at + 1) & 0xFFFF;
    }
    return u32(offset);
}

/**
 * Unpacks the picture at `offset` in the part at `part_seg` to `pic_seg`:0, see gfx_graph_decode_buffer_open. Returns 0.
 * @addr OPEN:0000:46C7
 */
export function op_decode_record(part_seg: u16, pic_seg: u16, offset: u32): s16 {
    return gfx_graph_decode_buffer_open(u16(part_seg + (offset >>> 4)), u16(offset & 15), pic_seg, part_seg);
}

/** The fill patterns of the picture that is unpacked, in the code segment as in MAIN's gfx_graph_decode_screen. */
const FILLS = 0x0D6A;

/**
 * Unpacks a packed picture (formats.md, "GRAPH pictures") to `dest`:0, with 4 bytes for 8 pixels, one for each plane, as gfx_put_planar draws them. Like
 * gfx_graph_decode_screen, but always with a table of 8 fill patterns, and the rows follow each other without a gap: a picture of 4 pixels more than a
 * multiple of 8 begins its odd rows in the middle of a byte. A command at the end of a row may write beyond it; the next row writes over that. Returns 0.
 * `_part` isn't used.
 * @addr OPEN:0000:11A2
 */
export function gfx_graph_decode_buffer_open(seg: u16, off: u16, dest: u16, _part: u16): s16 {
    return graph_decode_buffer(seg, off, dest, FILLS);
}

/** gfx_graph_decode_buffer_open and END.EXE's copy of it, which keep the fill patterns at `fills` in their code segment. */
export function graph_decode_buffer(seg: u16, off: u16, dest: u16, fills: u16): s16 {
    const source = assets.find(seg, off);
    let at = off;
    const read = (): u8 => {
        const byte = ram.rd8(seg, at);
        at = u16(at + 1);
        return byte;
    };
    const width = read() | ((read() & 0x7F) << 8);
    const height = u16(read() | (read() << 8));
    let rows = height;
    const units = u16(width + 3) >> 2; // of 4 pixels
    for (let i = 0; i < 8; i++) {
        ram.wr16(LOAD_SEG, fills + 2 * i, u16(read() | (read() << 8)));
    }
    let unit: u16 = 0;
    do {
        const row_start = unit;
        let left = units;
        for (;;) {
            const command = read();
            const n = command & 0x80 ? copy_units(dest, command, unit, units) : fill_units(dest, command, unit, read, fills);
            unit = u16(unit + n);
            if (left <= n) {
                break;
            }
            left -= n;
        }
        unit = u16(row_start + units);
        rows = u16(rows - 1);
    } while (rows !== 0);
    if (source) {
        assets.loaded(dest, 0, mul16(u16(units * 2), height), { kind: "composed", layers: [source] });
    }
    return 0;
}

/** Where unit u is: its planes are the high (u even) or low halves of 4 bytes. */
const unit_at = (u: u16): u16 => u16(shl16(u >> 1, 2));

function get_unit(seg: u16, u: u16): u16 {
    const at = unit_at(u), shift = u & 1 ? 0 : 4;
    let value = 0;
    for (let plane = 0; plane < 4; plane++) {
        value |= ((ram.rd8(seg, at + plane) >> shift) & 15) << (4 * plane);
    }
    return u16(value);
}

/** A unit is 16 bits: 4 for each plane, plane 0 lowest. */
function put_unit(seg: u16, u: u16, value: u16): void {
    const at = unit_at(u), shift = u & 1 ? 0 : 4;
    for (let plane = 0; plane < 4; plane++) {
        const old = ram.rd8(seg, at + plane);
        ram.wr8(seg, at + plane, (old & ~(15 << shift) & 0xFF) | (((value >> (4 * plane)) & 15) << shift));
    }
}

/**
 * 1 to 16 units from a little to the left, or from a few rows above, one after the other. Returns how many. From rows above, the original takes the
 * 4 bytes of the unit there, but the same half of them as at `to`: in a picture with an odd number of units in a row, at an odd distance, that is the
 * half of the unit beside it. The game's own pictures never copy so.
 */
function copy_units(seg: u16, command: u8, to: u16, units: u16): u16 {
    const n = (command & 15) + 1;
    const distance = ((command >> 4) & 3) + 1;
    const from = command & 0x40 ? u16(((to - mul16(distance, units)) & 0xFFFE) | (to & 1)) : u16(to - distance);
    for (let k = 0; k < n; k++) {
        put_unit(seg, u16(to + k), get_unit(seg, u16(from + k)));
    }
    return n;
}

/** The planes for the two halves of a byte, in fill commands 1 to 6. */
const PLANE_PAIRS = [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3]] as const;

/** 1 to 8 units of one pattern: none (0), from the table (8 to 15), from the next byte (1 to 6) or from the next two (7). Returns how many. */
function fill_units(seg: u16, command: u8, to: u16, read: () => u8, fills: u16): u16 {
    const n = (command & 7) + 1;
    const kind = (command >> 3) & 15;
    let pattern = 0;
    if (kind >= 8) {
        pattern = ram.rd16(LOAD_SEG, fills + 2 * (kind - 8));
    } else if (kind === 7) {
        pattern = (read() << 8) | read();
    } else if (kind > 0) {
        const byte = read();
        const [low, high] = PLANE_PAIRS[kind - 1]!;
        pattern = ((byte & 15) << (4 * low)) | ((byte >> 4) << (4 * high));
    }
    for (let k = 0; k < n; k++) {
        put_unit(seg, u16(to + k), u16(pattern));
    }
    return n;
}
