// Filled areas. x_col and w_cols count columns of 8 pixels; x1..x2 and y1..y2 are pixels and include both ends. y = 0 is the
// game's first row.
import { gfxTrace } from "../../machine/gfx_trace.ts";
import { ds, ram } from "../../machine/mem.ts";
import { withBuffer } from "../../machine/stack.ts";
import { columnX, fromPlanes, gameRow, screen, SCREEN_H, SCREEN_W, vga } from "../../machine/vga.ts";
import { s16, u16, type u8 } from "../../x86/int.ts";
import { gfx_clip_rect } from "./clip.ts";
import { vga_rect_addr, vga_reset_gc } from "./registers.ts";

/** Fills with the current drawing registers. y counts from the top of the picture. */
function fill(x: number, y: number, w: number, h: number, color: u8): void {
    gfxTrace?.({ kind: "fill", x, y, w, h, color, planes: vga.planes });
    for (let line = y; line < y + h; line++) {
        for (let i = x; i < x + w; i++) {
            screen.put(i, line, color);
        }
    }
}

/** Black everywhere, also above and below the game's area. Always returns 0. @addr 0000:07F7 */
export function gfx_clear_screen(): s16 {
    vga_reset_gc();
    vga.byteIsColor = true;
    vga.chosen = 5;
    vga.planes = 15;
    fill(0, 0, SCREEN_W, SCREEN_H, 0);
    return 0;
}

/** Returns -1 and draws nothing if the rectangle isn't inside the screen, else 0. @addr 0000:0906 */
export function gfx_fill_rect(x_col: u16, y: u16, w_cols: u16, h: u16, color: u16): s16 {
    if (!vga_rect_addr(x_col, y, w_cols, h)) {
        return -1;
    }
    vga.byteIsColor = true;
    vga.chosen = 5;
    vga.planes = 15;
    fill(columnX(x_col), gameRow(y), columnX(w_cols), h, color & 15);
    return 0;
}

/** Needs x1 <= x2 and y1 <= y2 on the screen; nothing is checked. gfx_fill_rect_sorted takes care of it. @addr 0000:09AA */
export function gfx_fill_rect_px(x1: s16, y1: s16, x2: s16, y2: s16, color: u16): void {
    vga_reset_gc();
    vga.planes = 15;
    vga.fixedColor = color & 15;
    fill(x1, gameRow(y1), s16(x2 - x1 + 1), s16(y2 - y1 + 1), color & 15);
    // each row ends with a write to the byte of x2, or with an empty one if that is also the byte of x1; its bit mask stays
    const last = x1 >> 3 === x2 >> 3 ? (x1 >> 3) + 1 : x2 >> 3;
    vga.bitMask = x1 >> 3 === x2 >> 3 ? 0 : 0xFF & (0x7F80 >> (x2 & 7));
    vga.latch = screen.read8(columnX(last), gameRow(y2));
    vga.chosen = 8;
}

/** Like gfx_fill_rect_px with the corners in any order. @addr 0000:6F8A */
export function gfx_fill_rect_sorted(x1: s16, y1: s16, x2: s16, y2: s16, color: u16): void {
    const [left, right] = x1 < x2 ? [x1, x2] : [x2, x1];
    const [top, bottom] = y1 < y2 ? [y1, y2] : [y2, y1];
    if (left !== right && top !== bottom) {
        gfx_fill_rect_rows(left, top, right, bottom, color);
    } else {
        gfx_fill_rect_px(left, top, right, bottom, color);
    }
}

/** Fills row by row. @addr 0000:6F2B */
export function gfx_fill_rect_rows(x1: s16, y1: s16, x2: s16, y2: s16, color: u16): void {
    const [left, right] = x1 < x2 ? [x1, x2] : [x2, x1];
    const [top, bottom] = y1 < y2 ? [y1, y2] : [y2, y1];
    for (let y: s16 = top; y <= bottom; y++) {
        gfx_fill_rect_sorted(left, y, right, y, color);
    }
}

/**
 * Changes only the lowest `planes` bits of the colours; the others stay. The corners may be in any order, and only the part inside
 * the clip rectangle is filled.
 * @addr 1E5F:3A39
 */
export function gfx_fill_rect_planes_2(x1: s16, y1: s16, x2: s16, y2: s16, color: u16, planes: s16): void {
    withBuffer(8, (p: u16) => {
        const [px1, py1, px2, py2] = [p, u16(p + 2), u16(p + 4), u16(p + 6)];
        ds.wr16(px1, x1);
        ds.wr16(py1, y1);
        ds.wr16(px2, x2);
        ds.wr16(py2, y2);
        if (gfx_clip_rect(py1, px2, px1, py2) !== 0 || planes <= 0) {
            return;
        }
        const [left, top, right, bottom] = [ds.rds16(px1), ds.rds16(py1), ds.rds16(px2), ds.rds16(py2)];
        vga_reset_gc();
        vga.planes = ((1 << planes) - 1) & 15;
        fill(left, gameRow(top), s16(right - left + 1), s16(bottom - top + 1), color & 15);
    });
}

/** Colours 0..7; bit 3 of the colours on the screen stays. See gfx_fill_rect_planes_2. @addr 1E5F:3B9A */
export function gfx_fill_rect_3planes(x1: s16, y1: s16, x2: s16, y2: s16, color: u16): void {
    gfx_fill_rect_planes_2(x1, y1, x2, y2, color, 3);
}

/** See gfx_fill_rect_planes_2. @addr 1E5F:3BB5 */
export function gfx_fill_rect_planes(x1: s16, y1: s16, x2: s16, y2: s16, color: u16): void {
    gfx_fill_rect_planes_2(x1, y1, x2, y2, color, 4);
}

/**
 * Fills with a pattern of 8 x 8 pixels (4 bytes per row, one per plane). It is aligned to the screen, so neighbouring areas fit
 * together. Draws nothing if the rectangle isn't inside the screen.
 * @addr 0000:08A6
 */
export function gfx_fill_tile_far(x_col: u16, y: u16, w_cols: u16, h: u16, off: u16, seg: u16): void {
    if (!vga_rect_addr(x_col, y, w_cols, h)) {
        return;
    }
    gfxTrace?.({ kind: "tile", x: columnX(x_col), y: gameRow(y), w: columnX(w_cols), h, source: { seg, off }, size: 8 });
    vga.planes = 15;
    const [left, top] = [columnX(x_col), gameRow(y)];
    for (let i = 0; i < h; i++) {
        const row = u16(off + ((y + i) & 7) * 4);
        const colors = fromPlanes(ram.rd8(seg, row), ram.rd8(seg, row + 1), ram.rd8(seg, row + 2), ram.rd8(seg, row + 3));
        for (let col = 0; col < w_cols; col++) {
            screen.put8(left + columnX(col), top + i, colors);
        }
    }
}
