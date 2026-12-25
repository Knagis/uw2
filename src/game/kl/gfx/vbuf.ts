// A drawing area in memory with four separate planes (the duel composes its pictures there). x and w count columns of 8 pixels.
// Pictures outside it have 4 bytes for every 8 pixels: planes 0, 1 and 2, and a mask. Nothing is checked.
import { ram } from "../../machine/mem.ts";
import { u16, type u8 } from "../../x86/int.ts";
import { C, CODE } from "./code_segment.ts";

/**
 * Chooses the area for the functions below: one segment per plane, bytes per row, number of rows (never used).
 * @addr 0000:229A
 */
export function gfx_vbuf_set(plane0: u16, plane1: u16, plane2: u16, plane3: u16, pitch: u16, height: u16): void {
    [plane0, plane1, plane2, plane3].forEach((seg, i) => ram.wr16(CODE, C.vbuf_planes + 2 * i, seg));
    ram.wr16(CODE, C.vbuf_pitch, pitch);
    ram.wr16(CODE, C.vbuf_height, height);
}

/** Segment of a plane of the current area. */
const plane_seg = (plane: u8): u16 => ram.rd16(CODE, C.vbuf_planes + 2 * plane);

/**
 * Calls `f` for every 8 pixels: `at` is their offset in each plane, `outside` that of the picture's 4 bytes. `pitch`:
 * columns in a row of the picture.
 */
function each_column(x: u16, y: u16, w: u16, h: u16, off: u16, pitch: u16, f: (at: u16, outside: u16) => void): void {
    const row_bytes = ram.rd16(CODE, C.vbuf_pitch);
    let start = u16(x + u16(y * row_bytes));
    let outside = off;
    for (let row = 0; row < h; row++) {
        for (let col = 0; col < w; col++) {
            f(u16(start + col), outside);
            outside = u16(outside + 4);
        }
        start = u16(start + row_bytes);
        outside = u16(outside + u16((pitch - w) * 4));
    }
}

/**
 * Draws a picture into the area, with its mask (1 = transparent). Plane 3 becomes 1 where the picture is transparent and the colour
 * there is 0.
 * @addr 0000:22C9
 */
export function gfx_vbuf_put_masked(x: u16, y: u16, w: u16, h: u16, off: u16, seg: u16, pitch: u16): void {
    each_column(x, y, w, h, off, pitch, (at, from) => {
        const mask = ram.rd8(seg, from + 3);
        let used: u8 = ~mask & 0xFF;
        for (let plane = 0; plane < 3; plane++) {
            const bits = (ram.rd8(plane_seg(plane), at) & mask) | ram.rd8(seg, from + plane);
            ram.wr8(plane_seg(plane), at, bits);
            used |= bits;
        }
        ram.wr8(plane_seg(3), at, ~used & 0xFF);
    });
}

/**
 * Draws the area onto a picture in memory; plane 3 is the mask (1 = the picture stays). The picture's fourth bytes become 0.
 * @addr 0000:234C
 */
export function gfx_vbuf_get(x: u16, y: u16, w: u16, h: u16, off: u16, seg: u16, pitch: u16): void {
    each_column(x, y, w, h, off, pitch, (at, to) => {
        const mask = ram.rd8(plane_seg(3), at);
        for (let plane = 0; plane < 3; plane++) {
            ram.wr8(seg, to + plane, (ram.rd8(seg, to + plane) & mask) | ram.rd8(plane_seg(plane), at));
        }
        ram.wr8(seg, to + 3, 0);
    });
}

/** Fills a rectangle of the area. Colour 8 makes it transparent. @addr 0000:23C7 */
export function gfx_vbuf_fill(x: u16, y: u16, w: u16, h: u16, color: u16): void {
    each_column(x, y, w, h, 0, 0, (at) => {
        for (let plane = 0; plane < 4; plane++) {
            ram.wr8(plane_seg(plane), at, color & (1 << plane) ? 0xFF : 0);
        }
    });
}

/**
 * Copies a picture into the area, all 4 planes as they are. The picture is exactly w columns wide; `unused` has no effect.
 * @addr 0000:2431
 */
export function gfx_vbuf_put(x: u16, y: u16, w: u16, h: u16, _unused: u16, off: u16, seg: u16): void {
    each_column(x, y, w, h, off, w, (at, from) => {
        for (let plane = 0; plane < 4; plane++) {
            ram.wr8(plane_seg(plane), at, ram.rd8(seg, from + plane));
        }
    });
}
