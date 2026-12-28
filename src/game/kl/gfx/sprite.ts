// The fleets on the sea map, and the strip of the screen under a pressed command button. These functions don't begin with
// vga_reset_gc, so they draw with the registers the last drawing function left.
import { gfxTrace } from "../../machine/gfx_trace.ts";
import { ram } from "../../machine/mem.ts";
import { columnX, gameRow, screen, vga } from "../../machine/vga.ts";
import { type s16, u16, type u8 } from "../../x86/int.ts";
import { C, CODE } from "./code_segment.ts";
import { vga_select_plane } from "./registers.ts";

/**
 * Draws a sprite of 32 x 32 pixels with colours 0..7. Every 16 pixels are 4 words: a mask (1 = transparent), then planes 0, 1
 * and 2. x counts columns of 8 pixels; nothing is checked.
 *
 * With plain registers the result is simply (mask ? old : 0) | sprite. It is written out plane by plane here because after some other
 * functions (gfx_fill_rect!) the registers are not plain and the original draws garbage. The game always draws the map view first.
 * `ours`, for options: this sprite in place of the one at seg:off, in the same form.
 * @addr 0000:248C
 */
export function gfx_put_sprite_masked(x_col: u16, y: s16, seg: u16, off: u16, ours?: Uint8Array): void {
    gfxTrace?.({ kind: "maskedSprite", x: columnX(x_col), y: gameRow(y), w: 32, h: 32, source: { seg, off }, ...(ours && { ours }) });
    const byte = (at: number): u8 => (ours ? ours[at - off] as u8 : ram.rd8(seg, at));
    let from: u16 = off;
    const change = (x: number, line: number, f: (old: u8, half: number) => u8): void => {
        // the processor reads both bytes before it writes them, so the card still holds the pixels of the second one
        vga.latch = screen.read8(x + 8, line);
        const [left, right] = [screen.readPlane(x, line, vga.readPlane), screen.readPlane(x + 8, line, vga.readPlane)];
        screen.writeByte(x, line, f(left, 0), vga.latch);
        screen.writeByte(x + 8, line, f(right, 1), vga.latch);
    };
    for (let row = 0; row < 32; row++) {
        for (let part = 0; part < 2; part++) {
            const [x, line, source] = [columnX(x_col) + part * 16, gameRow(y) + row, from];
            for (let plane = 0; plane < 4; plane++) {
                vga_select_plane(plane);
                change(x, line, (old, half) => old & byte(source + half));
                if (plane < 3) {
                    change(x, line, (old, half) => old | byte(source + 2 + plane * 2 + half));
                }
            }
            from = u16(from + 8);
        }
    }
}

/**
 * The strip at the right edge of the screen where the command buttons are, and its rows in memory: plane 0 (3 bytes), 1, 2,
 * 3.
 */
const STRIP = { x: 616, cols: 3, h: 80 } as const;

/** Calls `f` for every byte of the saved strip. */
function each_byte(y: s16, f: (at: u16, x: number, line: number, plane: u8) => void): void {
    let at: u16 = C.cmd_button_save;
    for (let row = 0; row < STRIP.h; row++) {
        for (let plane = 0; plane < 4; plane++) {
            for (let col = 0; col < STRIP.cols; col++) {
                f(at, STRIP.x + columnX(col), gameRow(y) + row, plane);
                at++;
            }
        }
    }
}

function trace_strip(y: s16, direction: "save" | "restore"): void {
    const memory = { seg: CODE, off: C.cmd_button_save };
    gfxTrace?.({ kind: "copyRect", x: STRIP.x, y: gameRow(y), w: columnX(STRIP.cols), h: STRIP.h, direction, memory, format: "planarRows" });
}

/**
 * Saves the 24 x 80 pixels at the right edge of the screen, from row y down. There is room for one such strip.
 * @addr 0000:28F9
 */
export function gfx_save_cmd_button(y: s16): void {
    trace_strip(y, "save");
    each_byte(y, (at, x, line, plane) => {
        vga_select_plane(plane);
        ram.wr8(CODE, at, screen.readPlane(x, line, plane));
    });
    vga.latch = screen.read8(STRIP.x + columnX(STRIP.cols - 1), gameRow(y) + STRIP.h - 1);
}

/** Puts the saved strip back, with the registers as they are: plain after a button was drawn. @addr 0000:2967 */
export function gfx_restore_cmd_button(y: s16): void {
    trace_strip(y, "restore");
    each_byte(y, (at, x, line, plane) => {
        vga_select_plane(plane);
        screen.writeByte(x, line, ram.rd8(CODE, at), vga.latch);
    });
}
