// Functions of the drawing library that prepare the graphics card (crt_and_lowlevel.md, segment 0000 map).
import { GAME_H, Op, SCREEN_W, vga } from "../../machine/vga.ts";
import { type u16, u32, u8 } from "../../x86/int.ts";

/** The game counts columns of 8 pixels. */
const COLUMNS = SCREEN_W >> 3;

/** Back to plain drawing: every pixel written is simply replaced. @addr 0000:0118 */
export function vga_reset_gc(): void {
    vga.op = Op.copy;
    vga.fixedColor = -1;
    vga.byteIsColor = false;
    vga.bitMask = 0xFF;
    vga.chosen = 8;
}

/**
 * Is the rectangle not empty and inside the game's 640 x 400 pixels? x and w count columns of 8 pixels. If so, also
 * vga_reset_gc.
 * @addr 0000:012E
 */
export function vga_rect_addr(x_col: u16, y: u16, w_cols: u16, h: u16): boolean {
    const inside = w_cols > 0 && u32(x_col + w_cols) <= COLUMNS && h > 0 && u32(y + h) <= GAME_H;
    if (inside) {
        vga_reset_gc();
    }
    return inside;
}

/** Read and write only this bit of the colour numbers. 4 and more: nothing happens. @addr 0000:081E */
export function vga_select_plane(plane: u8): void {
    if (plane < 4) {
        vga.readPlane = plane;
        vga.planes = u8(1 << plane);
        vga.chosen = 4;
    }
}

/** vga_select_plane after a vga_reset_gc. Always returns 0. @addr 0000:0A3A */
export function vga_select_plane_c(plane: u16): u16 {
    const p = plane & 0xFF;
    if (p < 4) {
        vga_reset_gc();
        vga_select_plane(p);
    }
    return 0;
}

/**
 * Makes colour number n show palette entry n. The port has it no other way, so nothing is left to do.
 * @addr 0000:155A
 */
export function vga_set_identity_attr_palette(): void {}

/** Colour of the edge around the picture. @addr 0000:2AAC */
export function vga_set_border_color(color: u16): void {
    vga.border = color & 0xFF;
}
