// KOEI's packed pictures with 16 colours, the records of the GRAPH files (formats.md, "GRAPH pictures"). They are unpacked straight
// to the screen. Pixels come in units of 4 in a row, so a picture starts and ends at a multiple of 4. A unit is 16 bits: 4 bits
// for each plane, plane 0 lowest. The commands fill units with a pattern or copy some that are already on the screen.
import { g } from "../../gen/globals.ts";
import type { GraphPicture } from "../../machine/assets.ts";
import { gfxTrace } from "../../machine/gfx_trace.ts";
import { ram } from "../../machine/mem.ts";
import { fromPlanes, GAME_H, gameRow, SCREEN_W, screen, vga } from "../../machine/vga.ts";
import { mul16, type s16, shr16, u16, u32, type u8 } from "../../x86/int.ts";
import { C, CODE } from "./code_segment.ts";
import { vga_reset_gc } from "./registers.ts";

/** Returns the next byte of a packed picture; a far pointer in the original. */
export type FarReadByte = () => u8;

const UNITS_PER_ROW = SCREEN_W >> 2;
const FILL_TABLE = 8; // words

/** The planes for the two halves of a byte, in fill commands 1 to 6. */
const PLANE_PAIRS = [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3]] as const;

/** Number of a unit's first pixel. Units and pixels count from the left end of the game's first row. */
const first_pixel = (unit: u16): u32 => mul16(unit, 4);

/** Draws the 4 pixels from number `first` on; `color` gets 0..3. */
function put_unit(first: u32, color: (i: number) => number): void {
    vga.bitMask = first & 4 ? 0x0F : 0xF0; // this stays behind, and the sprite functions draw with it
    vga.planes = 15;
    for (let i = 0; i < 4; i++) {
        screen.put(first + i, gameRow(0), color(i));
    }
}

/** What a command leaves on the graphics card; `last`: the first pixel of its last unit. */
function leave(last: u32, chosen: u8): void {
    vga.chosen = chosen;
    vga.latch = screen.read8(last & ~7, gameRow(0)); // the half of them that bitMask keeps is as it was when it was read
}

/** Copies 1 to 16 units from the left, or from a few rows above. Returns how many. */
function copy_units(command: u8, at: u16): u16 {
    const n = (command & 15) + 1;
    const distance = ((command >> 4) & 3) + 1;
    const from = first_pixel(u16(at - (command & 0x40 ? distance * UNITS_PER_ROW : distance)));
    const to = first_pixel(at);
    for (let k = 0; k < n; k++) {
        put_unit(u32(to + 4 * k), (i) => screen.get(from + 4 * k + i, gameRow(0)));
    }
    leave(u32(to + 4 * (n - 1)), 4);
    return n;
}

/** The unit that a fill command repeats. */
function fill_pattern(command: u8, read_byte: FarReadByte): u16 {
    const kind = (command >> 3) & 15;
    if (kind === 0) {
        return 0;
    }
    if (kind >= FILL_TABLE) {
        return ram.rd16(CODE, C.graph_fills + 2 * (kind - FILL_TABLE));
    }
    const byte = read_byte();
    if (kind === 7) {
        return u16((byte << 8) | read_byte());
    }
    const [low, high] = PLANE_PAIRS[kind - 1]!;
    return u16(((byte & 15) << (4 * low)) | ((byte >> 4) << (4 * high)));
}

/**
 * The fill commands of gfx_graph_decode_screen: 1 to 8 equal units. Returns how many. Only a part of that function in the original;
 * its name comes from the table of pattern kinds in front of it.
 * @addr 0000:0E46
 */
export function pic_fill_handler_table(command: u8, at: u16, read_byte: FarReadByte): u16 {
    const n = (command & 7) + 1;
    const pattern = fill_pattern(command, read_byte);
    const colors = fromPlanes(pattern & 15, (pattern >> 4) & 15, (pattern >> 8) & 15, pattern >> 12);
    for (let k = 0; k < n; k++) {
        put_unit(u32(first_pixel(at) + 4 * k), (i) => (colors >> (12 - 4 * i)) & 15);
    }
    leave(u32(first_pixel(at) + 4 * (n - 1)), 8);
    return n;
}

/**
 * Draws a packed picture; see gfx_graph_draw. A command at the end of a row may reach beyond it.
 * @addr 0000:0B9C
 */
export function gfx_graph_decode_screen(x: u16, y: u16, read_byte: FarReadByte, picture?: GraphPicture): s16 {
    const read_word = (): u16 => {
        const low = read_byte();
        return u16(low | (read_byte() << 8));
    };
    const w = read_word();
    if (w === 0 || w > SCREEN_W) {
        return -1;
    }
    const h = read_word();
    if (h === 0 || u32(y + h) > GAME_H || u32(x + w) > SCREEN_W) {
        return -1;
    }
    vga_reset_gc();
    const units = shr16(w + 3, 2);
    gfxTrace?.({ kind: "pictureDecode", x: x & ~3, y: gameRow(y), w: mul16(units, 4), h, picture });

    if (g.pic_use_fill_table !== 0) {
        for (let i = 0; i < FILL_TABLE; i++) {
            ram.wr16(CODE, C.graph_fills + 2 * i, read_word());
        }
    }
    let row_start = u16(u16(y * UNITS_PER_ROW) + shr16(x, 2));
    for (let row = 0; row < h; row++) {
        let at = row_start;
        const end = u16(at + units);
        while (at < end) {
            const command = read_byte();
            at = u16(at + (command & 0x80 ? copy_units(command, at) : pic_fill_handler_table(command, at, read_byte)));
        }
        row_start = u16(row_start + UNITS_PER_ROW);
    }
    return 0;
}

/**
 * Draws a packed picture with its corner at pixel x, y; x is rounded down to a multiple of 4. `read_byte` gives its bytes one by
 * one. Returns -1 and draws nothing if it has no size or doesn't fit on the screen, else 0. `picture`, for the trace only, says
 * which one it is.
 * @addr 0000:0F88
 */
export function gfx_graph_draw(x: u16, y: u16, read_byte: FarReadByte, picture?: GraphPicture): s16 {
    g.pic_fill_handler = 0x0E46; // pic_fill_handler_table. The other one, for 8 colours, is never used
    g.pic_use_fill_table = 1;
    return gfx_graph_decode_screen(x, y, read_byte, picture);
}
